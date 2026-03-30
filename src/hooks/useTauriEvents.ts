/// useTauriEvents — Listens for Tauri backend events and updates store
import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { useAppStore } from '../store';

export function useTauriEvents() {
  const {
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
