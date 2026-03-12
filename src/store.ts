/// Zustand state store for NextStop AI overlay
/// Manages AI mode, interview mode, session state, and UI state.

import { create } from 'zustand';

export type AiMode = 'Local' | 'OpenAI';
export type InterviewMode = 'Coding' | 'Behavioral' | 'SystemDesign' | 'Technical';
export type SessionStatus = 'idle' | 'recording' | 'paused';
export type GenerationPhase = 'idle' | 'analyzing' | 'generating' | 'drafting' | 'refining' | 'complete';

interface AppState {
  // AI Engine
  aiMode: AiMode;
  interviewMode: InterviewMode;

  // Session
  sessionStatus: SessionStatus;
  sessionStartTime: number | null;
  elapsedSeconds: number;

  // UI
  overlayVisible: boolean;
  compactMode: boolean;
  clickThrough: boolean;
  isDeepDive: boolean;

  // AI Response
  isGenerating: boolean;
  generationPhase: GenerationPhase;
  lastLatencyMs: number | null;

  // Auth
  isAuthenticated: boolean;
  userEmail: string | null;

  // Transcript
  transcriptEntries: TranscriptEntry[];
  detectedLanguage: string;
  userName: string;

  // Streaming transcript (real-time word-by-word)
  currentStreamingText: string;
  currentStreamingSpeaker: string;
  lastQuestionText: string;

  // Post-Interview Review
  reviewText: string;

  // Knowledge Base (cached on session start)
  knowledgeContext: string;

  // Triggering question for current answer
  lastTriggerQuestion: string;

  // Transcription active flag for UI indicator
  isTranscribing: boolean;

  // Full accumulated interviewer turn text (grows word by word for live display)
  accumulatedQuestion: string;

  // Live transcript bubble (single updating text from backend)
  liveTranscript: string;

  // Session Q&A history (scrollable during session, saved to TXT on end)
  sessionHistory: SessionEntry[];
  activeSessionEntryId: string | null;

  // Actions
  setAiMode: (mode: AiMode) => void;
  cycleAiMode: () => void;
  setInterviewMode: (mode: InterviewMode) => void;
  cycleInterviewMode: () => void;
  setOverlayVisible: (visible: boolean) => void;
  toggleCompact: () => void;
  setClickThrough: (enabled: boolean) => void;
  setIsDeepDive: (deep: boolean) => void;
  startSession: () => void;
  endSession: () => void;
  pauseSession: () => void;
  resumeSession: () => void;
  setElapsedSeconds: (seconds: number) => void;
  setIsGenerating: (generating: boolean) => void;
  setGenerationPhase: (phase: GenerationPhase) => void;
  setLastLatency: (ms: number) => void;
  setUserEmail: (email: string | null) => void;
  addTranscriptEntry: (entry: TranscriptEntry) => void;
  clearTranscript: () => void;
  setDetectedLanguage: (lang: string) => void;
  setUserName: (name: string) => void;
  setReviewText: (text: string) => void;
  clearReview: () => void;
  setKnowledgeContext: (ctx: string) => void;
  setLastTriggerQuestion: (q: string) => void;
  setIsTranscribing: (t: boolean) => void;
  // Accumulated full question text (from turn_buffer_update events)
  setAccumulatedQuestion: (q: string) => void;
  clearAccumulatedQuestion: () => void;
  setLiveTranscript: (text: string) => void;
  clearLiveTranscript: () => void;
  // Session history actions
  addSessionEntry: (question: string, questionType: string) => string;
  updateDraftAnswer: (id: string, answer: string) => void;
  updateSessionAnswer: (id: string, answer: string) => void;
  updateSessionPhase: (id: string, phase: SessionEntry['phase']) => void;
  clearSessionHistory: () => void;

  // Streaming transcript actions
  appendToCurrentTranscript: (token: string, speaker: string) => void;
  commitCurrentTranscript: () => void;
  setLastQuestion: (q: string) => void;
}

export interface TranscriptEntry {
  timestamp: string;
  speaker: 'interviewer' | 'you';
  text: string;
  isQuestion?: boolean;
}

export interface SessionEntry {
  id: string;
  timestamp: string;
  question: string;
  questionType: string;  // 'behavioral' | 'concept' | 'design' | 'coding'
  draftAnswer: string;
  refinedAnswer: string;
  phase: 'idle' | 'drafting' | 'refining' | 'complete';
}

const INTERVIEW_MODES: InterviewMode[] = ['Coding', 'Behavioral', 'SystemDesign', 'Technical'];

export const useAppStore = create<AppState>((set, get) => ({
  // Defaults
  aiMode: 'OpenAI',
  interviewMode: 'Behavioral',
  sessionStatus: 'idle',
  sessionStartTime: null,
  elapsedSeconds: 0,
  overlayVisible: false,
  compactMode: false,
  clickThrough: false,
  isDeepDive: false,
  isGenerating: false,
  generationPhase: 'idle',
  lastLatencyMs: null,
  isAuthenticated: false,
  userEmail: null,
  transcriptEntries: [],
  detectedLanguage: 'english',
  userName: 'Krishna',
  reviewText: '',
  knowledgeContext: '',
  lastTriggerQuestion: '',
  isTranscribing: false,
  accumulatedQuestion: '',
  liveTranscript: '',
  sessionHistory: [],
  activeSessionEntryId: null,
  currentStreamingText: '',
  currentStreamingSpeaker: '',
  lastQuestionText: '',

  // Actions
  setAiMode: (mode) => set({ aiMode: mode }),
  cycleAiMode: () => set((s) => ({ aiMode: s.aiMode === 'Local' ? 'OpenAI' : 'Local' })),
  setInterviewMode: (mode) => set({ interviewMode: mode }),
  cycleInterviewMode: () => {
    const current = get().interviewMode;
    const idx = INTERVIEW_MODES.indexOf(current);
    const next = INTERVIEW_MODES[(idx + 1) % INTERVIEW_MODES.length];
    set({ interviewMode: next });
  },
  setOverlayVisible: (visible) => set({ overlayVisible: visible }),
  toggleCompact: () => set((s) => ({ compactMode: !s.compactMode })),
  setClickThrough: (enabled) => set({ clickThrough: enabled }),
  setIsDeepDive: (deep) => set({ isDeepDive: deep }),
  startSession: () => set({
    sessionStatus: 'recording',
    sessionStartTime: Date.now(),
    elapsedSeconds: 0,
    transcriptEntries: [],
  }),
  endSession: () => set({
    sessionStatus: 'idle',
    sessionStartTime: null,
    isTranscribing: false,
  }),
  pauseSession: () => set({ sessionStatus: 'paused' }),
  resumeSession: () => set({ sessionStatus: 'recording' }),
  setElapsedSeconds: (seconds) => set({ elapsedSeconds: seconds }),
  setIsGenerating: (generating) => set({ isGenerating: generating }),
  setGenerationPhase: (phase) => set({ generationPhase: phase }),
  setLastLatency: (ms) => set({ lastLatencyMs: ms }),
  setUserEmail: (email) => set({
    userEmail: email,
    isAuthenticated: email !== null,
  }),
  addTranscriptEntry: (entry) => set((s) => ({
    transcriptEntries: [...s.transcriptEntries, entry],
  })),
  clearTranscript: () => set({ transcriptEntries: [] }),
  setDetectedLanguage: (lang) => set({ detectedLanguage: lang }),
  setUserName: (name) => set({ userName: name }),
  setReviewText: (text) => set({ reviewText: text }),
  clearReview: () => set({ reviewText: '' }),
  setKnowledgeContext: (ctx) => set({ knowledgeContext: ctx }),
  setLastTriggerQuestion: (q) => set({ lastTriggerQuestion: q }),
  setIsTranscribing: (t) => set({ isTranscribing: t }),
  setAccumulatedQuestion: (q) => set({ accumulatedQuestion: q }),
  clearAccumulatedQuestion: () => set({ accumulatedQuestion: '' }),
  setLiveTranscript: (text) => set({ liveTranscript: text }),
  clearLiveTranscript: () => set({ liveTranscript: '' }),

  // Session history
  addSessionEntry: (question, questionType) => {
    const id = `entry_${Date.now()}`;
    const timestamp = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const entry: SessionEntry = { id, timestamp, question, questionType, draftAnswer: '', refinedAnswer: '', phase: 'drafting' };
    set((s) => ({ sessionHistory: [...s.sessionHistory, entry], activeSessionEntryId: id }));
    return id;
  },
  updateDraftAnswer: (id, answer) => set((s) => ({
    sessionHistory: s.sessionHistory.map(e => e.id === id ? { ...e, draftAnswer: answer, phase: 'refining' } : e),
  })),
  updateSessionAnswer: (id, answer) => set((s) => ({
    sessionHistory: s.sessionHistory.map(e => e.id === id ? { ...e, refinedAnswer: answer, phase: 'complete' } : e),
  })),
  updateSessionPhase: (id, phase) => set((s) => ({
    sessionHistory: s.sessionHistory.map(e => e.id === id ? { ...e, phase } : e),
  })),
  clearSessionHistory: () => set({ sessionHistory: [], activeSessionEntryId: null }),

  // Streaming transcript
  appendToCurrentTranscript: (token, speaker) => set((s) => ({
    currentStreamingText: s.currentStreamingText + token,
    currentStreamingSpeaker: speaker !== 'pending' ? speaker : s.currentStreamingSpeaker,
  })),
  commitCurrentTranscript: () => set((s) => {
    if (!s.currentStreamingText.trim()) {
      return { currentStreamingText: '', currentStreamingSpeaker: '' };
    }
    return {
      currentStreamingText: '',
      currentStreamingSpeaker: '',
    };
  }),
  setLastQuestion: (q) => set({ lastQuestionText: q }),
}));
