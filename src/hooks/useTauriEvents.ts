/// useTauriEvents — Listens for Tauri backend events and updates store
import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { useAppStore } from '../store';

export function useTauriEvents() {
  const {
    cycleAiMode,
    cycleInterviewMode,
    setIsGenerating,
    setLastLatency,
    addTranscriptEntry,
    setAiMode,
    setGenerationPhase,
    setDetectedLanguage,
    setLastQuestion,
    addSessionEntry,
    clearAccumulatedQuestion,
  } = useAppStore();

  useEffect(() => {
    const unlisten: Promise<() => void>[] = [];

    // ─── Hotkey Events ───

    // Ctrl+Shift+G → Switch AI mode (backend + frontend sync)
    unlisten.push(listen('hotkey_switch_mode', async () => {
      cycleAiMode();
      try {
        await invoke('switch_ai_mode');
      } catch (e) {
        console.warn('[NextStop] switch_ai_mode failed:', e);
      }
    }));

    // Ctrl+Shift+M → Switch interview mode
    unlisten.push(listen('hotkey_switch_interview_mode', async () => {
      cycleInterviewMode();
      try {
        const nextMode = useAppStore.getState().interviewMode.toLowerCase();
        await invoke('switch_interview_mode', { mode: nextMode });

        // Dynamically start/stop transcription based on new mode
        const state = useAppStore.getState();
        if (state.sessionStatus !== 'idle') {
          if (nextMode === 'coding') {
            try { await invoke('stop_transcription'); } catch (_) {}
            state.setIsTranscribing(false);
            console.log('[NextStop] ℹ️ Transcription stopped (switched to Coding mode)');
          } else if (!state.isTranscribing) {
            try {
              await invoke('start_transcription', { interviewMode: nextMode });
              state.setIsTranscribing(true);
              console.log('[NextStop] ✅ Transcription started (switched to', nextMode, 'mode)');
            } catch (e) {
              console.warn('[NextStop] start_transcription failed:', e);
            }
          }
        }
      } catch (e) {
        console.warn('[NextStop] switch_interview_mode failed:', e);
      }
    }));

    // Ctrl+Shift+J → Generate AI answer
    unlisten.push(listen('hotkey_generate_answer', async () => {
      const state = useAppStore.getState();
      if (state.isGenerating) return;

      setIsGenerating(true);
      setGenerationPhase('analyzing');

      const entryId = state.addSessionEntry(
        '📸 Analyze my screen and help me with it',
        state.interviewMode.toLowerCase()
      );

      const startTime = Date.now();
      try {
        // Phase 1: Analyzing — capture screenshot
        let screenshotB64 = '';
        try {
          screenshotB64 = await invoke<string>('take_screenshot');
        } catch (e) {
          console.warn('[NextStop] Screenshot capture failed:', e);
        }

        // Capture last 30s of audio if pipeline is running
        let audioB64 = '';
        try {
          audioB64 = await invoke<string>('get_audio_wav', { durationSecs: 30.0 });
        } catch (_) {
          // Audio not available — that's fine
        }

        // Phase 2: Generating — send to AI
        setGenerationPhase('generating');

        const result = await invoke<string>('router_generate', {
          transcript: 'Analyze what is on my screen and help me with it.',
          screenText: '',
          interviewMode: state.interviewMode.toLowerCase(),
          detectedLanguage: 'english',
          screenshotB64: screenshotB64 || null,
          audioB64: audioB64 || null,
          retrievalQuery: 'Analyze what is on my screen and help me with it.',
        });
        const finalAnswer = result || '';
        state.updateSessionAnswer(entryId, finalAnswer);
        setLastLatency(Date.now() - startTime);
      } catch (e) {
        const errMsg = `❌ Error: ${e}`;
        state.updateSessionAnswer(entryId, errMsg);
        console.error('[NextStop] router_generate failed:', e);
      } finally {
        setIsGenerating(false);
        setGenerationPhase('complete');
      }
    }));

    // Ctrl+Shift+S → Take screenshot
    unlisten.push(listen('hotkey_screenshot', async () => {
      try {
        await invoke('capture_screenshot');
        console.log('[NextStop] Screenshot captured');
      } catch (e) {
        console.warn('[NextStop] Screenshot failed:', e);
      }
    }));

    // Ctrl+Shift+N → Start session
    unlisten.push(listen('hotkey_start_session', async () => {
      const state = useAppStore.getState();
      if (state.sessionStatus === 'idle') {
        state.startSession();
        try {
          await invoke('start_session', {
            interviewMode: state.interviewMode.toLowerCase(),
          });
          // Start audio pipeline + transcription
          try { await invoke('start_audio_pipeline'); } catch (_) {}
          try { await invoke('start_auto_capture'); } catch (_) {}
          try { await invoke('start_transcription'); } catch (_) {}
        } catch (e) {
          console.warn('[NextStop] start_session failed:', e);
        }
      }
    }));

    // Ctrl+Shift+E → End session + generate review
    unlisten.push(listen('hotkey_end_session', async () => {
      const state = useAppStore.getState();
      if (state.sessionStatus !== 'idle') {
        // Capture transcript and answers before clearing state
        const transcriptText = state.transcriptEntries.map(e => `[${e.speaker}] ${e.text}`).join('\n');
        const answerText = state.sessionHistory.map(e => e.refinedAnswer || e.draftAnswer || '').filter(Boolean).join('\n');
        const durationMins = state.elapsedSeconds / 60;

        state.endSession();
        try {
          await invoke('end_session');
          // Stop audio pipeline + transcription
          try { await invoke('stop_audio_pipeline'); } catch (_) {}
          try { await invoke('stop_auto_capture'); } catch (_) {}
          try { await invoke('stop_transcription'); } catch (_) {}

          // Generate post-interview review (non-blocking)
          if (transcriptText.trim() || answerText.trim()) {
            invoke<string>('generate_review', {
              transcript: transcriptText,
              answers: answerText,
              durationMins: durationMins,
            }).then((review) => {
              useAppStore.getState().setReviewText(review);
            }).catch((e) => {
              console.warn('[NextStop] Review generation failed:', e);
            });
          }
        } catch (e) {
          console.warn('[NextStop] end_session failed:', e);
        }
      }
    }));

    // Ctrl+Shift+P → Pause/Resume session
    unlisten.push(listen('hotkey_pause_session', async () => {
      const state = useAppStore.getState();
      if (state.sessionStatus === 'recording') {
        state.pauseSession();
        try { await invoke('pause_session'); } catch (e) {
          console.warn('[NextStop] pause_session failed:', e);
        }
      } else if (state.sessionStatus === 'paused') {
        state.resumeSession();
        try { await invoke('resume_session'); } catch (e) {
          console.warn('[NextStop] resume_session failed:', e);
        }
      }
    }));

    // Ctrl+Shift+C → Toggle compact mode
    unlisten.push(listen('hotkey_toggle_compact', () => {
      useAppStore.getState().toggleCompact();
    }));

    // Ctrl+Shift+H → Toggle click-through
    unlisten.push(listen('hotkey_toggle_click_through', async () => {
      const state = useAppStore.getState();
      const newState = !state.clickThrough;
      state.setClickThrough(newState);
      try {
        await invoke('toggle_click_through', { enabled: newState });
      } catch (e) {
        console.warn('[NextStop] toggle_click_through failed:', e);
      }
    }));

    // ─── Backend → Frontend Events ───

    // AI streaming token (Refined Answer)
    unlisten.push(listen<{ id: string, text: string }>('ai_token', (event) => {
      const state = useAppStore.getState();
      const { id, text } = event.payload;

      const currentEntry = state.sessionHistory.find(e => e.id === id);
      if (!currentEntry) return;

      const newAnswer = (currentEntry.refinedAnswer || currentEntry.draftAnswer || '') + text;
      
      // Update the specific session entry
      state.updateSessionAnswer(id, newAnswer);
    }));

    // AI streaming token (Fast Draft)
    unlisten.push(listen<{ id: string, text: string }>('ai_draft_token', (event) => {
      const state = useAppStore.getState();
      const { id, text } = event.payload;

      const currentEntry = state.sessionHistory.find(e => e.id === id);
      if (!currentEntry) return;

      const newDraft = (currentEntry.draftAnswer || '') + text;
      state.updateDraftAnswer(id, newDraft);
    }));

    // AI done generating
    unlisten.push(listen<{ id: string }>('ai_done', (event) => {
      const state = useAppStore.getState();
      const { id } = event.payload;
      
      const currentEntry = state.sessionHistory.find(e => e.id === id);
      if (!currentEntry) return;

      // Update the specific entry to complete phase
      state.updateSessionPhase(id, 'complete');

      // Only globally clear generating if it was the active card finishing
      if (state.activeSessionEntryId === id) {
        setIsGenerating(false);
      }
    }));

    // Mode switched by backend (e.g., fallback)
    unlisten.push(listen<string>('mode_switched', (event) => {
      const mode = event.payload;
      if (mode === 'Local' || mode === 'OpenAI') {
        setAiMode(mode);
      }
    }));

    // Fallback triggered notification
    unlisten.push(listen<string>('fallback_triggered', (event) => {
      console.warn('[NextStop] Fallback triggered:', event.payload);
      addTranscriptEntry({
        timestamp: new Date().toLocaleTimeString(),
        speaker: 'you',
        text: `⚠️ ${event.payload}`,
      });
    }));

    // ── TWO-PHASE LIVE TRANSCRIPTION FLOW ──

    // 1. Live bubble updates (Phase 1)
    unlisten.push(listen<string>('live_transcript_update', (event) => {
      if (event.payload && event.payload.trim()) {
        const { setLiveTranscript, setAccumulatedQuestion } = useAppStore.getState();
        setLiveTranscript(event.payload.trim());
        setAccumulatedQuestion(event.payload.trim()); // also keep this for legacy components if needed
      }
    }));

    // 2. Live bubble clear (silence detected)
    unlisten.push(listen('live_transcript_clear', () => {
      const { clearLiveTranscript, clearAccumulatedQuestion } = useAppStore.getState();
      clearLiveTranscript();
      clearAccumulatedQuestion();
    }));

    // 3. Final commit to history (Phase 2)
    unlisten.push(listen<{ text: string; speaker: string }>('transcript_committed', (event) => {
      if (event.payload && event.payload.text && event.payload.text.trim()) {
        const { addTranscriptEntry } = useAppStore.getState();
        addTranscriptEntry({
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          speaker: 'interviewer',
          text: event.payload.text.trim(),
        });
      }
    }));

    // Detected language from transcription
    unlisten.push(listen<string>('transcript_language', (event) => {
      const lang = event.payload;
      if (lang && lang.trim()) {
        setDetectedLanguage(lang.trim());
      }
    }));

    // Panic shutdown — clean up frontend
    unlisten.push(listen('panic_shutdown', () => {
      console.warn('[NextStop] PANIC — shutting down');
    }));

    // Interviewer question detected — display question and auto-generate answer
    unlisten.push(listen<{ question: string; question_type?: string; context?: Array<{ question: string; answer: string }> }>('interviewer_question', async (event) => {
      const question = event.payload?.question;
      if (!question || !question.trim()) return;

      // Add question as a highlighted transcript entry
      addTranscriptEntry({
        timestamp: new Date().toLocaleTimeString(),
        speaker: 'interviewer',
        text: question.trim(),
        isQuestion: true,
      });

      setLastQuestion(question.trim());
      useAppStore.getState().setLastTriggerQuestion(question.trim());

      // Clear the live bubble — it's about to become a history card
      clearAccumulatedQuestion();

      const state = useAppStore.getState();
      if (state.isGenerating) {
        console.warn(`[NextStop] Skipping auto-answer for "${question}" because another generation is active.`);
        return;
      }

      // Add to scrollable session history immediately
      const questionType = event.payload?.question_type || 'concept';
      const sessionEntryId = addSessionEntry(question.trim(), questionType);

      setIsGenerating(true);
      setGenerationPhase('drafting');

      // Fire speculative fast draft immediately (non-blocking)
      invoke<string>('router_generate_draft', {
        transcript: question.trim(),
        interviewMode: state.interviewMode.toLowerCase(),
        detectedLanguage: state.detectedLanguage || 'english',
        requestId: sessionEntryId, // P0 Token Cross-Talk Fix
      }).catch(e => console.warn('[NextStop] Draft generation failed:', e));

      const startTime = Date.now();
      try {
        let screenshotB64 = '';
        if (state.interviewMode.toLowerCase() === 'coding') {
          try {
            screenshotB64 = await invoke<string>('take_screenshot');
          } catch (_) {}
        } else {
          console.log('[NextStop Performance] Skipped screenshot capture for non-coding mode');
        }

        setGenerationPhase('refining');
        console.log(`[NextStop Performance] [t_router_generate_enter] Calling router_generate at: ${Date.now()}`);

        // Build context from previous Q&A pairs
        const contextPairs = event.payload?.context || [];
        let contextBlock = '';
        if (contextPairs.length > 0) {
          contextBlock = 'Previous conversation:\n' +
            contextPairs.map(qa => `Q: ${qa.question}\nA: ${qa.answer}`).join('\n\n') +
            '\n\n';
        }

        // Inject knowledge base (resume + JD + projects) if available
        const kb = state.knowledgeContext || '';
        const kbBlock = kb ? `\nCANDIDATE PROFILE & BACKGROUND:\n${kb}\n\n` : '';

        const generationPrompt = state.isDeepDive
          ? `${kbBlock}${contextBlock}The interviewer just asked: "${question}"\n\nGive me a DEEP, COMPREHENSIVE answer (8-12 sentences) that I can use a reference. Focus heavily on technical depth. MUST follow this exact structure:\n- What API/service is called?\n- Where in the code does this happen (file names, function names)?\n- What are the error/consistency guardrails?\n- What is the retry/idempotency/rate-limit strategy?\n- What are the tradeoffs?\n\nIf evidence in the context is weak or missing, force the answer to state "I need more context" instead of guessing. Reference my actual experience from the PROFILE when relevant.`
          : `${kbBlock}${contextBlock}The interviewer just asked: "${question}"\n\nGive me a SHORT, NATURAL answer (3-4 sentences max) that I can speak out loud right now. No formatting, no headers, no bullet points — just a direct conversational answer in first person. Reference my actual experience from the PROFILE when relevant. If there is previous conversation context, use it to provide a relevant follow-up answer.`;

        const result = await invoke<string>('router_generate', {
          transcript: generationPrompt,
          screenText: '',
          interviewMode: state.interviewMode.toLowerCase(),
          detectedLanguage: state.detectedLanguage || 'english',
          screenshotB64: screenshotB64 || null,
          audioB64: null,
          retrievalQuery: question.trim(),
          requestId: sessionEntryId,
        });

        // Fallback for completion logic purely in store now. No more global buffers.
        setLastLatency(Date.now() - startTime);

        // Update session history entry with the generated answer
        useAppStore.getState().updateSessionAnswer(sessionEntryId, result);

        // Push Q&A to conversation history for follow-up context
        try {
          await invoke('push_conversation_answer', {
            question: question.trim(),
            answer: result,
          });
        } catch (_) {}

      } catch (e) {
        const errMsg = `❌ Error: ${e}`;
        // CRITICAL: Must complete the session entry or the bubble spins forever
        useAppStore.getState().updateSessionAnswer(sessionEntryId, errMsg);
        console.error('[NextStop] Auto-answer generation failed:', e);
      } finally {
        setIsGenerating(false);
        setGenerationPhase('idle');
      }
    }));

    return () => {
      unlisten.forEach(async (u) => (await u)());
    };
  }, []); // Mount once — handlers use getState() for reactive values
}
