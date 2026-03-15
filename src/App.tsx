import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { AuthGate } from './components/AuthGate';
import { NavSidebar } from './components/NavSidebar';
import { AudioSetupWizard } from './components/AudioSetupWizard';
import { AudioVisualizer } from './components/AudioVisualizer';
import { TranscriptPane } from './components/TranscriptPane';
import { InsightsPanel } from './components/InsightsPanel';
import { HomeView } from './views/HomeView';
import { ReviewView } from './views/ReviewView';
import { IntegrationsView } from './views/IntegrationsView';
import { GoogleView } from './views/GoogleView';
import { NotionView } from './views/NotionView';
import { SimpleSettingsView } from './views/SimpleSettingsView';
import { Toaster } from './components/ui/sonner';
import { Card, CardContent, CardHeader, CardTitle } from './components/ui/card';
import { Button } from './components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { Badge } from './components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select';
import { Switch } from './components/ui/switch';
import { ScrollArea } from './components/ui/scroll-area';
import { Separator } from './components/ui/separator';
import { Alert, AlertDescription } from './components/ui/alert';
import { TextGenerateEffect } from './components/ui/text-generate-effect';
import { type AuthStatus, type AuthViewState, toAccountProfile } from './lib/auth';
import { DEFAULT_UI_MODE, type UiMode } from './lib/uiMode';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Chrome,
  Eye,
  EyeOff,
  KeyRound,
  Lightbulb,
  Mic,
  Link2,
  Play,
  Shield,
  Square,
  User as UserIcon,
  UserCircle,
} from 'lucide-react';

interface LiveTranscriptPayload {
  id: string;
  meeting_id: string;
  speaker_id: string;
  participant_id?: string | null;
  speaker_label?: string | null;
  content: string;
  is_final: boolean;
}

interface LiveParticipant {
  id: string;
  label: string;
}

interface ParticipantRenamePayload {
  meetingId: string;
  participantId: string;
  label?: string | null;
}

interface IntegrationStatus {
  provider: 'notion' | 'google_calendar';
  connected: boolean;
  workspaceName?: string | null;
}

interface NotionDestination {
  id: string;
  title: string;
  kind: 'page';
  url?: string | null;
}

interface NotionConfig {
  parentPageId?: string | null;
  parentPageTitle?: string | null;
}

interface GoogleMeetLaunchResult {
  externalMeetUrl?: string | null;
  externalEventUrl?: string | null;
  message?: string;
}

interface RecordingDashboardStats {
  localStorageBytes: number;
  audioStorageBytes: number;
  exportStorageBytes: number;
  notionExportBytes: number;
  databaseBytes: number;
  totalStorageBytes?: number | null;
  freeStorageBytes?: number | null;
  recordingsStored: number;
  hoursCaptured: number;
  lastSessionAt?: string | null;
  connectedApps: number;
  audioInputDevice?: string | null;
}

interface RecordingListItem {
  id: string;
  title: string;
  startTime: string;
  endTime?: string | null;
  status: string;
  summary?: string | null;
  tags?: string[];
  taskCount: number;
  speakerCount: number;
  chunkCount: number;
}

interface AiPipelinePolicy {
  mode: string;
  provider: string;
  post_meeting_only: boolean;
  allowed_chat_models: string[];
  allowed_embedding_models: string[];
  features: string[];
  cost_mode: string;
  regenerate_enabled: boolean;
  gateway_status?: string | null;
  memory_enabled?: boolean;
  embedding_model?: string | null;
  memory_ui_surface?: string | null;
  backfill_mode?: string | null;
  allowed_regenerate_targets?: string[];
  default_extraction_model?: string | null;
  default_synthesis_model?: string | null;
  escalation_model?: string | null;
  partial_output_behavior?: string | null;
  gateway_health?: string | null;
  rollout_mode?: string | null;
  capabilities?: Record<string, { enabled?: boolean; reason?: string | null; userMessage?: string | null }> | null;
  diagnostics_summary?: {
    recentCriticalErrors?: number;
    recentWarnings?: number;
    queueHealth?: string;
    lastPolicySync?: string;
    featureFlagDenials?: number;
    rateLimitRejections?: number;
    quotaRejections?: number;
  } | null;
  rate_limit_policy?: {
    window_seconds?: number;
    max_requests?: number;
    scope?: string;
  } | null;
  idempotency_enabled?: boolean | null;
  ui_capabilities?: {
    summary_regenerate?: boolean;
    tasks_regenerate?: boolean;
    draft_generate?: boolean;
    memory_refresh?: boolean;
    memory_rebuild?: boolean;
  } | null;
}

interface TrayActionPayload {
  action?: string;
}

interface UiPreferences {
  mode: UiMode;
}

interface SessionTemplatePreset {
  id: string;
  label: string;
  title: string;
  tag: string;
  mode: SessionMode;
}

type AiProviderId =
  | 'deepgram'
  | 'openai'
  | 'openrouter'
  | 'anthropic'
  | 'gemini'
  | 'groq'
  | 'mistral'
  | 'perplexity';

interface AiProviderDefinition {
  id: AiProviderId;
  label: string;
  description: string;
  placeholder: string;
  defaultModel: string;
  keyLabel: string;
  supportsFallback?: boolean;
}

type SessionMode = 'record_existing' | 'instant_google_meet' | 'quick_local_notes';

interface ActiveSessionMeta {
  mode: SessionMode;
  tags: string[];
  notionParentPageId?: string | null;
  notionParentPageTitle?: string | null;
  autoSyncToNotion: boolean;
  launchUrl?: string | null;
}

const PARTICIPANT_BADGES = [
  'border-blue-500/20 bg-blue-500/15 text-blue-200',
  'border-emerald-500/20 bg-emerald-500/15 text-emerald-200',
  'border-rose-500/20 bg-rose-500/15 text-rose-200',
  'border-amber-500/20 bg-amber-500/15 text-amber-200',
  'border-violet-500/20 bg-violet-500/15 text-violet-200',
  'border-sky-500/20 bg-sky-500/15 text-sky-200',
];
const SESSION_TAG_OPTIONS = ['Engineering', 'Product', 'Sales', 'Leadership', 'Follow-up', 'Research'];
const SESSION_MODE_LABELS: Record<SessionMode, string> = {
  record_existing: 'Record Existing Meeting',
  instant_google_meet: 'Instant Google Meet',
  quick_local_notes: 'Quick Local Notes',
};
const SESSION_TEMPLATE_PRESETS: SessionTemplatePreset[] = [
  { id: 'engineering', label: 'Engineering Sync', title: 'Engineering Sync', tag: 'Engineering', mode: 'record_existing' },
  { id: 'product', label: 'Product Review', title: 'Product Review', tag: 'Product', mode: 'record_existing' },
  { id: 'client', label: 'Client Call', title: 'Client Call', tag: 'Sales', mode: 'instant_google_meet' },
  { id: 'one-on-one', label: '1:1', title: '1:1 Check-in', tag: 'Leadership', mode: 'record_existing' },
  { id: 'quick-notes', label: 'Quick Notes', title: 'Quick Notes', tag: 'Research', mode: 'quick_local_notes' },
];
const AI_PROVIDER_DEFINITIONS: AiProviderDefinition[] = [
  {
    id: 'deepgram',
    label: 'Deepgram',
    description: 'Used for live transcription and real-time meeting intelligence.',
    placeholder: 'dg-...',
    defaultModel: 'nova-3',
    keyLabel: 'Transcription',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    description: 'Best for polished final summaries and flexible downstream workflows.',
    placeholder: 'sk-...',
    defaultModel: 'gpt-4o-mini',
    keyLabel: 'LLM',
    supportsFallback: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    description: 'Route across multiple models from one API key and use it as a fallback hub.',
    placeholder: 'sk-or-...',
    defaultModel: 'openai/gpt-4o-mini',
    keyLabel: 'Router',
    supportsFallback: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    description: 'Great for long-form reasoning, decisions, and careful post-meeting writing.',
    placeholder: 'sk-ant-...',
    defaultModel: 'claude-3-5-sonnet-latest',
    keyLabel: 'LLM',
    supportsFallback: true,
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    description: 'Useful if your team already relies on Google-first workflows.',
    placeholder: 'AIza...',
    defaultModel: 'gemini-1.5-pro',
    keyLabel: 'LLM',
    supportsFallback: true,
  },
  {
    id: 'groq',
    label: 'Groq',
    description: 'Fast inference for lightweight follow-ups and quick action extraction.',
    placeholder: 'gsk_...',
    defaultModel: 'llama-3.1-70b-versatile',
    keyLabel: 'LLM',
    supportsFallback: true,
  },
  {
    id: 'mistral',
    label: 'Mistral',
    description: 'Useful as an alternative open-model provider for summaries and drafting.',
    placeholder: 'mistral-...',
    defaultModel: 'mistral-large-latest',
    keyLabel: 'LLM',
    supportsFallback: true,
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    description: 'Good future option for search-aware drafting and research workflows.',
    placeholder: 'pplx-...',
    defaultModel: 'sonar-small-online',
    keyLabel: 'Research',
    supportsFallback: true,
  },
];
const DEFAULT_PROVIDER_KEYS = AI_PROVIDER_DEFINITIONS.reduce(
  (acc, provider) => {
    acc[provider.id] = '';
    return acc;
  },
  {} as Record<AiProviderId, string>,
);
const DEFAULT_PROVIDER_MODELS = AI_PROVIDER_DEFINITIONS.reduce(
  (acc, provider) => {
    acc[provider.id] = provider.defaultModel;
    return acc;
  },
  {} as Record<AiProviderId, string>,
);
const DEFAULT_PROVIDER_VISIBILITY = AI_PROVIDER_DEFINITIONS.reduce(
  (acc, provider) => {
    acc[provider.id] = false;
    return acc;
  },
  {} as Record<AiProviderId, boolean>,
);
const DEFAULT_MODEL_ROUTING = {
  liveIntelligence: 'deepgram / nova-3',
  finalSummary: 'openai / gpt-4o-mini',
  actionItems: 'openrouter / openai/gpt-4o-mini',
  emailDrafts: 'anthropic / claude-3-5-sonnet-latest',
};
const DEFAULT_RECORDING_DEFAULTS = {
  defaultTag: 'Engineering',
  autoOpenReview: true,
  autoSyncToNotion: false,
};
const NONE_VALUE = '__none__';

function App() {
  const [authViewState, setAuthViewState] = useState<AuthViewState>('checking');
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [currentView, setCurrentView] = useState('home');
  const [reviewMeetingId, setReviewMeetingId] = useState<string | null>(null);
  const [uiMode, setUiMode] = useState<UiMode>(DEFAULT_UI_MODE);

  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [meetingTitle, setMeetingTitle] = useState<string | null>(null);
  const [_setupComplete, setSetupComplete] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [activeSessionMeta, setActiveSessionMeta] = useState<ActiveSessionMeta | null>(null);
  const [apiKeyReady, setApiKeyReady] = useState(false);
  const [providerKeys, setProviderKeys] = useState<Record<AiProviderId, string>>(DEFAULT_PROVIDER_KEYS);
  const [providerModels, setProviderModels] = useState<Record<AiProviderId, string>>(DEFAULT_PROVIDER_MODELS);
  const [showProviderKeys, setShowProviderKeys] = useState<Record<AiProviderId, boolean>>(DEFAULT_PROVIDER_VISIBILITY);
  const [selectedSettingsProvider, setSelectedSettingsProvider] = useState<AiProviderId>('openrouter');
  const [fallbackProvider, setFallbackProvider] = useState<AiProviderId>('openrouter');
  const [modelRouting, setModelRouting] = useState(DEFAULT_MODEL_ROUTING);
  const [recordingDefaults, setRecordingDefaults] = useState(DEFAULT_RECORDING_DEFAULTS);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [liveParticipants, setLiveParticipants] = useState<LiveParticipant[]>([]);
  const [sessionLauncherOpen, setSessionLauncherOpen] = useState(false);
  const [sessionMode, setSessionMode] = useState<SessionMode>('record_existing');
  const [sessionTitleDraft, setSessionTitleDraft] = useState('');
  const [selectedSessionTag, setSelectedSessionTag] = useState('');
  const [customSessionTag, setCustomSessionTag] = useState('');
  const [availableNotionPages, setAvailableNotionPages] = useState<NotionDestination[]>([]);
  const [selectedNotionPageId, setSelectedNotionPageId] = useState('');
  const [selectedNotionPageTitle, setSelectedNotionPageTitle] = useState('');
  const [autoSyncToNotion, setAutoSyncToNotion] = useState(true);
  const [openReviewAfterFinish, setOpenReviewAfterFinish] = useState(true);
  const [isPreparingSession, setIsPreparingSession] = useState(false);
  const [isLoadingSessionOptions, setIsLoadingSessionOptions] = useState(false);
  const [notionConnected, setNotionConnected] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [dashboardStats, setDashboardStats] = useState<RecordingDashboardStats | null>(null);
  const [dashboardSessions, setDashboardSessions] = useState<RecordingListItem[]>([]);
  const [isDashboardLoading, setIsDashboardLoading] = useState(false);
  const [aiGatewayUrl, setAiGatewayUrl] = useState('http://127.0.0.1:8787');
  const [aiPipelinePolicy, setAiPipelinePolicy] = useState<AiPipelinePolicy | null>(null);
  const [aiPipelineError, setAiPipelineError] = useState<string | null>(null);
  const [isTestingAiPipeline, setIsTestingAiPipeline] = useState(false);
  const accountProfile = toAccountProfile(authStatus);

  useEffect(() => {
    let isActive = true;

    const bootstrap = async () => {
      try {
        const status = await invoke<AuthStatus>('get_auth_status');
        if (!isActive) {
          return;
        }

        setAuthStatus(status);
        setAuthViewState(status.authenticated ? 'authenticated' : 'signed_out');
      } catch (error) {
        if (!isActive) {
          return;
        }

        console.error('[Auth] Failed to bootstrap auth state:', error);
        setAuthStatus(null);
        setAuthViewState('signed_out');
      }
    };

    void bootstrap();

    const authConnectedPromise = listen<AuthStatus>('auth_connected', (event) => {
      const payload = event.payload;
      if (!payload) {
        return;
      }

      setAuthLoading(false);
      setAuthStatus(payload);
      setAuthViewState(payload.authenticated ? 'authenticated' : 'signed_out');
      toast.success('Signed in successfully');
    });

    const authSignedOutPromise = listen('auth_signed_out', () => {
      setAuthLoading(false);
      setAuthStatus(null);
      setAuthViewState('signed_out');
      setCurrentView('home');
      setReviewMeetingId(null);
      setMeetingId(null);
      setMeetingTitle(null);
      setActiveSessionMeta(null);
      setLiveParticipants([]);
      setIsRecording(false);
    });

    const authErrorPromise = listen<{ message?: string }>('auth_error', (event) => {
      setAuthLoading(false);
      toast.error(event.payload?.message || 'Authentication failed.');
    });

    return () => {
      isActive = false;
      void authConnectedPromise.then((unlisten) => unlisten());
      void authSignedOutPromise.then((unlisten) => unlisten());
      void authErrorPromise.then((unlisten) => unlisten());
    };
  }, []);

  useEffect(() => {
    let isMounted = true;

    const loadUiPreferences = async () => {
      try {
        const preferences = await invoke<UiPreferences>('get_ui_preferences');
        if (isMounted) {
          setUiMode(preferences.mode === 'advanced' ? 'advanced' : DEFAULT_UI_MODE);
        }
      } catch (error) {
        console.error('[UI Mode] Failed to load UI preferences:', error);
        if (isMounted) {
          setUiMode(DEFAULT_UI_MODE);
        }
      }
    };

    void loadUiPreferences();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (isRecording) {
      interval = setInterval(() => setElapsedTime((time) => time + 1), 1000);
    } else {
      setElapsedTime(0);
    }

    return () => clearInterval(interval);
  }, [isRecording]);

  const formatElapsed = (seconds: number) => {
    const h = String(Math.floor(seconds / 3600)).padStart(2, '0');
    const m = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
    const s = String(seconds % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  };

  const formatBytes = (bytes?: number | null) => {
    if (!bytes || bytes <= 0) {
      return '0 B';
    }

    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unitIndex = 0;

    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }

    return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
  };

  const formatSessionDate = (value?: string | null) => {
    if (!value) {
      return 'No sessions yet';
    }

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return 'No sessions yet';
    }

    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  };

  const getMeetingDurationMs = (meeting: Pick<RecordingListItem, 'startTime' | 'endTime' | 'status'>) => {
    const start = new Date(meeting.startTime).getTime();
    const end = meeting.endTime ? new Date(meeting.endTime).getTime() : null;

    if (Number.isNaN(start)) {
      return 0;
    }

    if (end && !Number.isNaN(end)) {
      return Math.max(0, end - start);
    }

    if (meeting.status === 'active') {
      return Math.max(0, Date.now() - start);
    }

    return 0;
  };

  const formatDurationLabel = (durationMs: number) => {
    if (durationMs <= 0) {
      return '0 mins';
    }

    const totalMinutes = Math.max(1, Math.round(durationMs / 60000));
    if (totalMinutes < 60) {
      return `${totalMinutes} mins`;
    }

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    if (minutes === 0) {
      return `${hours} hr${hours === 1 ? '' : 's'}`;
    }

    return `${hours} hr ${minutes} min`;
  };

  const formatShortDuration = (meeting: Pick<RecordingListItem, 'startTime' | 'endTime' | 'status'>) =>
    formatDurationLabel(getMeetingDurationMs(meeting));

  useEffect(() => {
    if (authViewState !== 'authenticated') {
      return;
    }

    void loadSettingsWorkspace();
  }, [authViewState]);

  useEffect(() => {
    if (authViewState === 'authenticated' && (currentView === 'meetings' || currentView === 'settings')) {
      void loadRecordingDashboard();
    }
  }, [authViewState, currentView]);

  useEffect(() => {
    if (authViewState !== 'authenticated') {
      return;
    }

    const unlistenPromise = listen('meetings_changed', () => {
      if (currentView === 'meetings' || currentView === 'settings') {
        void loadRecordingDashboard();
      }
    });

    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [authViewState, currentView]);

  useEffect(() => {
    if (!meetingId) {
      setLiveParticipants([]);
      return;
    }

    let isActive = true;

    const unlistenPromise = listen<LiveTranscriptPayload>('live_transcript_update', (event) => {
      const payload = event.payload;
      if (!isActive || !payload || payload.meeting_id !== meetingId) {
        return;
      }

      const nextParticipantId = payload.participant_id || payload.speaker_id;
      const nextLabel = payload.speaker_label || payload.speaker_id;

      setLiveParticipants((prev) => {
        if (prev.some((participant) => participant.id === nextParticipantId)) {
          return prev.map((participant) =>
            participant.id === nextParticipantId
              ? { ...participant, label: nextLabel }
              : participant,
          );
        }

        return [...prev, { id: nextParticipantId, label: nextLabel }];
      });
    });

    const renameUnlistenPromise = listen<ParticipantRenamePayload>(
      'participants_changed',
      (event) => {
        const payload = event.payload;
        if (
          !isActive ||
          !payload ||
          payload.meetingId !== meetingId ||
          !payload.label
        ) {
          return;
        }

        setLiveParticipants((prev) =>
          prev.map((participant) =>
            participant.id === payload.participantId
              ? { ...participant, label: payload.label ?? participant.label }
              : participant,
          ),
        );
      },
    );

    return () => {
      isActive = false;
      void unlistenPromise.then((unlisten) => unlisten());
      void renameUnlistenPromise.then((unlisten) => unlisten());
    };
  }, [meetingId]);

  const loadSettingsWorkspace = async () => {
    try {
      const [
        providerKeyPairs,
        providerModelPairs,
        nextFallbackProvider,
        nextLiveIntelligence,
        nextFinalSummary,
        nextActionItems,
        nextEmailDrafts,
        nextDefaultTag,
        nextAutoOpenReview,
        nextAutoSyncToNotion,
        nextAiGatewayUrl,
        nextAiPipelinePolicy,
        integrationStatuses,
      ] = await Promise.all([
        Promise.all(
          AI_PROVIDER_DEFINITIONS.map(async (provider) => [
            provider.id,
            provider.id === 'openai'
              ? ''
              : (await invoke<string | null>('get_api_key', { provider: provider.id })) ?? '',
          ] as const),
        ),
        Promise.all(
          AI_PROVIDER_DEFINITIONS.map(async (provider) => [
            provider.id,
            (await invoke<string | null>('get_app_preference', {
              key: `ai_provider_model_${provider.id}`,
            })) ?? provider.defaultModel,
          ] as const),
        ),
        invoke<string | null>('get_app_preference', { key: 'ai_fallback_provider' }),
        invoke<string | null>('get_app_preference', { key: 'ai_model_live_intelligence' }),
        invoke<string | null>('get_app_preference', { key: 'ai_model_final_summary' }),
        invoke<string | null>('get_app_preference', { key: 'ai_model_action_items' }),
        invoke<string | null>('get_app_preference', { key: 'ai_model_email_drafts' }),
        invoke<string | null>('get_app_preference', { key: 'recording_default_tag' }),
        invoke<string | null>('get_app_preference', { key: 'recording_default_auto_open_review' }),
        invoke<string | null>('get_app_preference', { key: 'recording_default_auto_sync_notion' }),
        invoke<string | null>('get_app_preference', { key: 'ai_gateway_url' }),
        invoke<AiPipelinePolicy>('get_ai_pipeline_policy').catch(() => null as unknown as AiPipelinePolicy),
        invoke<IntegrationStatus[]>('get_integration_status').catch(() => []),
      ]);

      const nextProviderKeys = { ...DEFAULT_PROVIDER_KEYS };
      for (const [providerId, key] of providerKeyPairs) {
        nextProviderKeys[providerId] = key;
      }

      const nextProviderModels = { ...DEFAULT_PROVIDER_MODELS };
      for (const [providerId, model] of providerModelPairs) {
        nextProviderModels[providerId] = model;
      }

      setProviderKeys(nextProviderKeys);
      setProviderModels(nextProviderModels);
      setApiKeyReady(Boolean(nextProviderKeys.deepgram.trim()));

      if (nextFallbackProvider && AI_PROVIDER_DEFINITIONS.some((provider) => provider.id === nextFallbackProvider)) {
        setFallbackProvider(nextFallbackProvider as AiProviderId);
      } else {
        setFallbackProvider('openrouter');
      }

      setModelRouting({
        liveIntelligence: nextLiveIntelligence || DEFAULT_MODEL_ROUTING.liveIntelligence,
        finalSummary: nextFinalSummary || DEFAULT_MODEL_ROUTING.finalSummary,
        actionItems: nextActionItems || DEFAULT_MODEL_ROUTING.actionItems,
        emailDrafts: nextEmailDrafts || DEFAULT_MODEL_ROUTING.emailDrafts,
      });

      setRecordingDefaults({
        defaultTag: nextDefaultTag || DEFAULT_RECORDING_DEFAULTS.defaultTag,
        autoOpenReview:
          nextAutoOpenReview == null
            ? DEFAULT_RECORDING_DEFAULTS.autoOpenReview
            : nextAutoOpenReview === 'true',
        autoSyncToNotion:
          nextAutoSyncToNotion == null
            ? DEFAULT_RECORDING_DEFAULTS.autoSyncToNotion
            : nextAutoSyncToNotion === 'true',
      });
      setAiGatewayUrl(nextAiGatewayUrl || 'http://127.0.0.1:8787');
      setAiPipelinePolicy(nextAiPipelinePolicy || null);
      setAiPipelineError(null);
      setNotionConnected(Boolean(integrationStatuses.find((status) => status.provider === 'notion')?.connected));
      setGoogleConnected(Boolean(integrationStatuses.find((status) => status.provider === 'google_calendar')?.connected));
    } catch (error) {
      console.error('[Settings] Failed to load AI workspace:', error);
      setAiPipelinePolicy(null);
      setAiPipelineError(String(error));
    }
  };

  const refreshAiPipelinePolicy = async (showToast = false) => {
    try {
      setIsTestingAiPipeline(true);
      const policy = await invoke<AiPipelinePolicy>('get_ai_pipeline_policy');
      setAiPipelinePolicy(policy);
      setAiPipelineError(null);
      if (showToast) {
        toast.success('AI pipeline is connected');
      }
    } catch (error) {
      const message = String(error);
      setAiPipelinePolicy(null);
      setAiPipelineError(message);
      if (showToast) {
        toast.error(`AI pipeline test failed: ${message}`);
      }
    } finally {
      setIsTestingAiPipeline(false);
    }
  };

  const changeUiMode = async (nextMode: UiMode) => {
    const normalizedMode = nextMode === 'advanced' ? 'advanced' : 'simple';
    const previousMode = uiMode;
    setUiMode(normalizedMode);

    try {
      const response = await invoke<UiPreferences>('set_ui_preferences', { mode: normalizedMode });
      setUiMode(response.mode === 'advanced' ? 'advanced' : 'simple');
      toast.success(`${response.mode === 'advanced' ? 'Advanced' : 'Simple'} mode enabled`);
    } catch (error) {
      setUiMode(previousMode);
      toast.error(`Failed to switch UI mode: ${error}`);
    }
  };

  const saveSettingsWorkspace = async () => {
    try {
      setIsSavingSettings(true);

      await Promise.all([
        ...AI_PROVIDER_DEFINITIONS.map((provider) =>
          provider.id === 'openai'
            ? Promise.resolve()
            : invoke('set_api_key', {
                provider: provider.id,
                key: providerKeys[provider.id] ?? '',
              }),
        ),
        ...AI_PROVIDER_DEFINITIONS.map((provider) =>
          invoke('set_app_preference', {
            key: `ai_provider_model_${provider.id}`,
            value: providerModels[provider.id] ?? provider.defaultModel,
          }),
        ),
        invoke('set_app_preference', { key: 'ai_fallback_provider', value: fallbackProvider }),
        invoke('set_app_preference', {
          key: 'ai_model_live_intelligence',
          value: modelRouting.liveIntelligence,
        }),
        invoke('set_app_preference', {
          key: 'ai_model_final_summary',
          value: modelRouting.finalSummary,
        }),
        invoke('set_app_preference', {
          key: 'ai_model_action_items',
          value: modelRouting.actionItems,
        }),
        invoke('set_app_preference', {
          key: 'ai_model_email_drafts',
          value: modelRouting.emailDrafts,
        }),
        invoke('set_app_preference', {
          key: 'recording_default_tag',
          value: recordingDefaults.defaultTag,
        }),
        invoke('set_app_preference', {
          key: 'recording_default_auto_open_review',
          value: String(recordingDefaults.autoOpenReview),
        }),
        invoke('set_app_preference', {
          key: 'recording_default_auto_sync_notion',
          value: String(recordingDefaults.autoSyncToNotion),
        }),
        invoke('set_app_preference', {
          key: 'ai_gateway_url',
          value: aiGatewayUrl.trim() || 'http://127.0.0.1:8787',
        }),
      ]);

      setApiKeyReady(Boolean((providerKeys.deepgram ?? '').trim()));
      setAutoSyncToNotion(recordingDefaults.autoSyncToNotion);
      setOpenReviewAfterFinish(recordingDefaults.autoOpenReview);
      if (recordingDefaults.defaultTag.trim()) {
        setSelectedSessionTag(recordingDefaults.defaultTag.trim());
      }
      await refreshAiPipelinePolicy(false);
      toast.success('Settings saved');
    } catch (error) {
      toast.error(`Failed to save settings: ${error}`);
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    try {
      setAuthLoading(true);
      const status = await invoke<AuthStatus>('sign_in_with_password', { email, password });
      setAuthStatus(status);
      setAuthViewState('authenticated');
    } catch (error) {
      toast.error(`${error}`);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailSignUp = async (name: string, email: string, password: string) => {
    try {
      setAuthLoading(true);
      return await invoke<{
        verificationRequired: boolean;
        email: string;
        message: string;
      }>('sign_up_with_password', { name, email, password });
    } catch (error) {
      toast.error(`${error}`);
      throw error;
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleAuth = async () => {
    try {
      setAuthLoading(true);
      await invoke('start_google_sign_in');
      toast.info('Continue the Google sign-in flow in your browser.');
    } catch (error) {
      setAuthLoading(false);
      toast.error(`${error}`);
    }
  };

  const handleSignOut = async () => {
    try {
      await invoke('sign_out');
      toast.info('Signed out');
    } catch (error) {
      toast.error(`${error}`);
    }
  };

  const findNotionPageTitle = (pageId: string) =>
    availableNotionPages.find((page) => page.id === pageId)?.title ?? '';

  const loadRecordingDashboard = async () => {
    try {
      setIsDashboardLoading(true);
      const [stats, meetings, statuses] = await Promise.all([
        invoke<RecordingDashboardStats>('get_recording_dashboard_stats'),
        invoke<RecordingListItem[]>('get_all_meetings'),
        invoke<IntegrationStatus[]>('get_integration_status'),
      ]);

      setDashboardStats(stats);
      setDashboardSessions(meetings.slice(0, 5));
      setNotionConnected(Boolean(statuses.find((status) => status.provider === 'notion')?.connected));
      setGoogleConnected(Boolean(statuses.find((status) => status.provider === 'google_calendar')?.connected));
    } catch (error) {
      console.error('[RecordingDashboard] Failed to load:', error);
      setDashboardStats(null);
      setDashboardSessions([]);
    } finally {
      setIsDashboardLoading(false);
    }
  };

  const openSessionLauncher = async (preset?: Partial<SessionTemplatePreset>) => {
    const defaultTitle = `Meeting - ${new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })}`;

    setSessionTitleDraft(preset?.title || defaultTitle);
    setSelectedSessionTag(preset?.tag || recordingDefaults.defaultTag || '');
    setCustomSessionTag('');
    setSessionMode(preset?.mode || 'record_existing');
    setAutoSyncToNotion(recordingDefaults.autoSyncToNotion);
    setOpenReviewAfterFinish(recordingDefaults.autoOpenReview);
    setSessionLauncherOpen(true);
    setIsLoadingSessionOptions(true);

    try {
      const [statuses, destinations, notionConfig] = await Promise.all([
        invoke<IntegrationStatus[]>('get_integration_status'),
        invoke<NotionDestination[]>('list_notion_destinations').catch(() => []),
        invoke<NotionConfig>('get_notion_config').catch(() => ({} as NotionConfig)),
      ]);

      const notionStatus = statuses.find((status) => status.provider === 'notion');
      const googleStatus = statuses.find((status) => status.provider === 'google_calendar');
      const notionPages = destinations.filter((destination) => destination.kind === 'page');
      const configuredPageId = notionConfig.parentPageId?.trim() ?? '';
      const resolvedPageId = notionPages.some((page) => page.id === configuredPageId)
        ? configuredPageId
        : notionPages.length === 1
          ? notionPages[0].id
          : '';

      setNotionConnected(Boolean(notionStatus?.connected));
      setGoogleConnected(Boolean(googleStatus?.connected));
      setAvailableNotionPages(notionPages);
      setSelectedNotionPageId(resolvedPageId);
      setSelectedNotionPageTitle(
        resolvedPageId
          ? notionPages.find((page) => page.id === resolvedPageId)?.title ?? ''
          : '',
      );
    } catch (error) {
      setNotionConnected(false);
      setGoogleConnected(false);
      setAvailableNotionPages([]);
      setSelectedNotionPageId('');
      setSelectedNotionPageTitle('');
      toast.error(`Failed to load session options: ${error}`);
    } finally {
      setIsLoadingSessionOptions(false);
    }
  };

  const startMeeting = async () => {
    if (!apiKeyReady) {
      toast.warning('Configure your Deepgram API key in Settings first.');
      return;
    }

    const title = sessionTitleDraft.trim() || `Meeting - ${new Date().toLocaleTimeString()}`;
    const tags = [selectedSessionTag.trim(), customSessionTag.trim()]
      .filter((tag, index, items) => !!tag && items.indexOf(tag) === index);
    let createdMeetingId: string | null = null;

    if (sessionMode === 'instant_google_meet' && !googleConnected) {
      toast.error('Connect Google Calendar before starting an instant Google Meet session.');
      return;
    }

    try {
      setIsPreparingSession(true);
      const id = crypto.randomUUID();
      let meetLaunchUrl: string | null = null;

      await invoke('create_meeting', { id, title });
      createdMeetingId = id;

      if (tags.length > 0) {
        await invoke('update_meeting_tags', { meetingId: id, tags });
      }

      if (sessionMode === 'instant_google_meet') {
        const now = new Date();
        const end = new Date(now.getTime() + 30 * 60 * 1000);
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const calendarId =
          ((await invoke<string | null>('get_google_calendar_id').catch(() => null)) || 'primary').trim() ||
          'primary';
        const result = await invoke<GoogleMeetLaunchResult>('create_google_meet_event', {
          calendarId,
          title,
          description: tags.length ? `Tags: ${tags.join(', ')}` : '',
          startDatetime: now.toISOString(),
          endDatetime: end.toISOString(),
          timeZone,
          attendees: null,
        });

        meetLaunchUrl = result.externalMeetUrl || result.externalEventUrl || null;
        if (meetLaunchUrl) {
          await invoke('open_external_url', { url: meetLaunchUrl });
        }
      }

      await invoke('start_audio_capture_to_disk', { meetingId: id });

      setMeetingId(id);
      setMeetingTitle(title);
      setLiveParticipants([]);
      setActiveSessionMeta({
        mode: sessionMode,
        tags,
        notionParentPageId: selectedNotionPageId || null,
        notionParentPageTitle: selectedNotionPageTitle || null,
        autoSyncToNotion: Boolean(
          autoSyncToNotion && notionConnected && selectedNotionPageId && selectedNotionPageTitle,
        ),
        launchUrl: meetLaunchUrl,
      });
      setIsRecording(true);
      setSessionLauncherOpen(false);
      toast.success(
        sessionMode === 'instant_google_meet'
          ? 'Instant Google Meet launched and local recording started'
          : 'Meeting session started',
      );
    } catch (error) {
      if (createdMeetingId) {
        try {
          await invoke('delete_meeting_permanently', { meetingId: createdMeetingId });
        } catch (_) {}
      }
      setMeetingId(null);
      setMeetingTitle(null);
      setLiveParticipants([]);
      setIsRecording(false);
      setActiveSessionMeta(null);
      toast.error(`Error: ${error}`);
    } finally {
      setIsPreparingSession(false);
    }
  };

  const stopMeeting = async () => {
    try {
      await invoke('stop_audio_capture_to_disk');
      setIsRecording(false);

      if (meetingId) {
        try {
          await invoke('end_meeting', { meetingId });
        } catch (_) {}

        try {
          await invoke('queue_post_meeting_analysis', { meetingId });
          toast.success('Post-meeting AI analysis queued');
        } catch (error) {
          toast.error(`Meeting ended, but AI analysis could not be queued: ${error}`);
        }

        if (
          activeSessionMeta?.autoSyncToNotion &&
          activeSessionMeta.notionParentPageId &&
          activeSessionMeta.notionParentPageTitle
        ) {
          try {
            await invoke('export_to_notion', {
              meetingId,
              parentPageId: activeSessionMeta.notionParentPageId,
              parentPageTitle: activeSessionMeta.notionParentPageTitle,
              pageTitle: null,
            });
            toast.success('Meeting synced to Notion automatically');
          } catch (error) {
            toast.error(`Meeting ended, but Notion sync failed: ${error}`);
          }
        }

        if (openReviewAfterFinish) {
          setReviewMeetingId(meetingId);
          setCurrentView('review');
          toast.info('Meeting ended. Opening review...');
        } else {
          setCurrentView('meetings');
          toast.info('Meeting ended and saved locally');
        }
        setMeetingId(null);
        setMeetingTitle(null);
        setActiveSessionMeta(null);
        setLiveParticipants([]);
      }
    } catch (error) {
      toast.error(`Error: ${error}`);
    }
  };

  const highlightLast30s = async () => {
    if (!meetingId) {
      return;
    }

    try {
      await invoke('add_manual_highlight', {
        meetingId,
        content: `Manual highlight at ${new Date().toLocaleTimeString()}`,
      });
      toast.success('Highlight added');
    } catch (error) {
      toast.error(`Error: ${error}`);
    }
  };

  const openGoogleWorkspace = () => {
    setCurrentView('google');
    toast.info('Use the Google workspace to create a Meet and schedule it in your calendar.');
  };

  useEffect(() => {
    const trayActionPromise = listen<TrayActionPayload>('tray_action', async (event) => {
      const action = event.payload?.action;
      if (!action) {
        return;
      }

      if (action === 'open_settings') {
        openSettingsWorkspace();
        return;
      }

      if (action === 'open_google') {
        setCurrentView('google');
        return;
      }

      if (action === 'open_notion') {
        openNotionWorkspace();
        return;
      }

      if (action === 'open_review_latest') {
        if (authViewState !== 'authenticated') {
          toast.info('Sign in to open meeting review from the tray.');
          return;
        }

        try {
          const meetings = await invoke<RecordingListItem[]>('get_all_meetings');
          if (meetings.length > 0) {
            handleNavigateToReview(meetings[0].id);
          } else {
            setCurrentView('home');
            toast.info('No meetings available yet.');
          }
        } catch (error) {
          toast.error(`Failed to load meetings: ${error}`);
        }
        return;
      }

      if (action === 'start_session' || action === 'start_instant_google_meet') {
        if (authViewState !== 'authenticated') {
          toast.info('Sign in to start a session from the tray.');
          return;
        }

        setCurrentView('meetings');

        if (isRecording) {
          toast.info('A meeting is already recording.');
          return;
        }

        if (action === 'start_instant_google_meet') {
          await openSessionLauncher({
            mode: 'instant_google_meet',
            title: 'Instant Google Meet',
            tag: recordingDefaults.defaultTag,
          });
          return;
        }

        await openSessionLauncher();
      }
    });

    return () => {
      void trayActionPromise.then((unlisten) => unlisten());
    };
  }, [authViewState, isRecording, recordingDefaults.defaultTag]);

  const handleNavigate = (view: string) => {
    if (view === 'review' && reviewMeetingId) {
      setCurrentView('review');
      return;
    }

    setCurrentView(view);
    if (view !== 'review') {
      setReviewMeetingId(null);
    }
  };

  const handleNavigateToReview = (nextMeetingId: string) => {
    setReviewMeetingId(nextMeetingId);
    setCurrentView('review');
  };

  const openNotionWorkspace = () => {
    setCurrentView('notion');
  };

  const openSettingsWorkspace = () => {
    setCurrentView('settings');
  };

  const sessionLabel = meetingTitle || (meetingId ? 'Active Meeting' : 'No Active Meeting');
  const currentSessionTags = activeSessionMeta?.tags ?? [];

  const renderContent = () => {
    if (currentView === 'review' && reviewMeetingId) {
      return (
        <ReviewView
          meetingId={reviewMeetingId}
          uiMode={uiMode}
          onBack={() => {
            setCurrentView(uiMode === 'simple' ? 'meetings' : 'home');
            setReviewMeetingId(null);
          }}
        />
      );
    }

    if (currentView === 'home') {
      return (
        <HomeView
          onNavigateToReview={handleNavigateToReview}
          uiMode={uiMode}
          variant="home"
          onStartSession={() => void openSessionLauncher()}
          onOpenGoogle={() => setCurrentView('google')}
          onOpenNotion={() => setCurrentView('notion')}
          onOpenSettings={() => setCurrentView('settings')}
          googleConnected={googleConnected}
          notionConnected={notionConnected}
          aiReady={Boolean(aiPipelinePolicy) && aiPipelinePolicy?.gateway_status !== 'missing_openai_key'}
          accountProfile={accountProfile}
        />
      );
    }

    if (currentView === 'integrations') {
      return (
        <IntegrationsView
          onOpenGoogle={() => setCurrentView('google')}
          onOpenNotion={() => setCurrentView('notion')}
        />
      );
    }

    if (currentView === 'google') {
      return <GoogleView uiMode={uiMode} onNavigateToIntegrations={() => setCurrentView('integrations')} />;
    }

    if (currentView === 'notion') {
      return <NotionView uiMode={uiMode} onNavigateToIntegrations={() => setCurrentView('integrations')} />;
    }

    if (currentView === 'meetings' && uiMode === 'simple') {
      return (
        <HomeView
          onNavigateToReview={handleNavigateToReview}
          uiMode={uiMode}
          variant="recordings"
          onStartSession={() => void openSessionLauncher()}
          onOpenGoogle={() => setCurrentView('google')}
          googleConnected={googleConnected}
          notionConnected={notionConnected}
          aiReady={Boolean(aiPipelinePolicy) && aiPipelinePolicy?.gateway_status !== 'missing_openai_key'}
          accountProfile={accountProfile}
        />
      );
    }

    if (currentView === 'settings') {
      if (uiMode === 'simple') {
        return (
          <SimpleSettingsView
            uiMode={uiMode}
            onModeChange={(mode) => void changeUiMode(mode)}
            accountProfile={accountProfile}
            aiReady={Boolean(aiPipelinePolicy) && aiPipelinePolicy?.gateway_status !== 'missing_openai_key'}
            googleConnected={googleConnected}
            notionConnected={notionConnected}
            audioInputDevice={dashboardStats?.audioInputDevice}
            onRefreshPipeline={() => void refreshAiPipelinePolicy(true)}
          />
        );
      }

      const selectedProvider =
        AI_PROVIDER_DEFINITIONS.find((provider) => provider.id === selectedSettingsProvider) ??
        AI_PROVIDER_DEFINITIONS[0];
      const selectedProviderManaged = selectedProvider.id === 'openai';
      const selectedProviderConfigured = selectedProviderManaged
        ? Boolean(aiPipelinePolicy)
        : Boolean((providerKeys[selectedProvider.id] ?? '').trim());
      const selectedProviderVisible = showProviderKeys[selectedProvider.id];
      const aiPipelineReady = Boolean(aiPipelinePolicy) && aiPipelinePolicy?.gateway_status !== 'missing_openai_key';

      return (
        <ScrollArea className="h-full">
          <div className="relative mx-auto max-w-[1280px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
            >
              <h1 className="text-3xl font-bold tracking-tight text-white">Settings</h1>
              <p className="mt-1.5 text-sm text-zinc-500">
                Manage the server-managed AI pipeline, local transcription, recording defaults, storage, and integration health.
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_0.9fr]"
            >
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <KeyRound className="h-4 w-4 text-zinc-400" /> AI Pipeline
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Runtime
                      </p>
                      <p className="mt-3 text-2xl font-semibold text-white">
                        Server-managed
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">OpenAI runs through your gateway. Deepgram remains local for transcription.</p>
                    </div>
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Gateway Status
                      </p>
                      <p className="mt-3 text-lg font-semibold text-white">
                        {aiPipelineReady ? 'Connected' : 'Needs attention'}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">{aiPipelineError || 'Desktop connects to your secure OpenAI gateway instead of storing the key locally.'}</p>
                    </div>
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Chat Models
                      </p>
                      <p className="mt-3 text-lg font-semibold text-white">
                        {aiPipelinePolicy?.allowed_chat_models.length || 0}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        {(aiPipelinePolicy?.allowed_chat_models || []).join(', ') || 'Waiting for gateway policy'}
                      </p>
                    </div>
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Memory
                      </p>
                      <p className="mt-3 text-lg font-semibold text-white">
                        {aiPipelinePolicy?.memory_enabled ? 'Review memory' : 'Post-meeting only'}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        {aiPipelinePolicy?.memory_enabled
                          ? `Embeddings use ${(aiPipelinePolicy.embedding_model || aiPipelinePolicy.allowed_embedding_models?.[0] || 'text-embedding-3-small')} with ${aiPipelinePolicy.backfill_mode || 'progressive'} backfill on the ${aiPipelinePolicy.memory_ui_surface || 'review'} surface.`
                          : 'Final summaries, executive bullets, decisions, action items, risks, follow-ups, and AI email drafts are generated after the meeting ends to keep runtime cost controlled.'}
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-4 xl:grid-cols-[1fr_auto]">
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <Label className="text-xs uppercase tracking-[0.16em] text-zinc-500">Gateway URL</Label>
                      <Input
                        value={aiGatewayUrl}
                        onChange={(event) => setAiGatewayUrl(event.target.value)}
                        placeholder="http://127.0.0.1:8787"
                        className="mt-3 h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300"
                      />
                      <p className="mt-2 text-xs text-zinc-600">
                        Finished meetings are submitted here for secure OpenAI processing.
                      </p>
                      <p className="mt-3 text-xs text-zinc-500">
                        Features enabled: {(aiPipelinePolicy?.features || []).join(', ') || 'Waiting for gateway policy'}
                      </p>
                      <div className="mt-3 space-y-2 text-xs text-zinc-500">
                        <p>
                          Regeneration: {(aiPipelinePolicy?.allowed_regenerate_targets || ['summary', 'action_items', 'email_draft', 'all'])
                            .map((target) => target === 'all' ? 'Full rerun' : target.replace('_', ' '))
                            .join(', ')}
                        </p>
                        <p>
                          Failure behavior: {aiPipelinePolicy?.partial_output_behavior === 'preserve' ? 'Preserve partial output' : 'Policy pending'}
                        </p>
                        <p>Cache policy: Reuses unchanged meeting results</p>
                        <p>Cost visibility: Approximate meeting-level cost</p>
                        <p>Gateway health: {aiPipelinePolicy?.gateway_health || 'unknown'}</p>
                        <p>Rollout mode: {(aiPipelinePolicy?.rollout_mode || 'normal').replace('_', ' ')}</p>
                        <p>Rate limits: {aiPipelinePolicy?.rate_limit_policy?.max_requests || 120} req / {aiPipelinePolicy?.rate_limit_policy?.window_seconds || 60}s</p>
                        <p>Idempotency: {aiPipelinePolicy?.idempotency_enabled ? 'Replay protection enabled' : 'Unavailable'}</p>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-zinc-500">
                        <span className="rounded-full border border-white/[0.08] px-2 py-1">
                          Extraction {aiPipelinePolicy?.default_extraction_model || (aiPipelinePolicy?.allowed_chat_models || [])[0] || 'gpt-4o-mini'}
                        </span>
                        <span className="rounded-full border border-white/[0.08] px-2 py-1">
                          Synthesis hybrid {[aiPipelinePolicy?.default_synthesis_model || 'gpt-4o-mini', aiPipelinePolicy?.escalation_model || 'gpt-4o'].join(' -> ')}
                        </span>
                        <span className="rounded-full border border-white/[0.08] px-2 py-1">
                          Embeddings {aiPipelinePolicy?.embedding_model || aiPipelinePolicy?.allowed_embedding_models?.[0] || 'text-embedding-3-small'}
                        </span>
                        <span className="rounded-full border border-white/[0.08] px-2 py-1">
                          Backfill {aiPipelinePolicy?.backfill_mode || 'progressive'}
                        </span>
                        <span className="rounded-full border border-white/[0.08] px-2 py-1">
                          Gateway {(aiPipelinePolicy?.gateway_health || 'unknown').replace('_', ' ')}
                        </span>
                      </div>
                    </div>
                    <div className="brand-subcard flex flex-col justify-between rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <div>
                        <p className="text-sm font-semibold text-white">Test Pipeline</p>
                        <p className="mt-1 text-xs text-zinc-600">
                          Validates device auth, gateway reachability, and the current OpenAI policy.
                        </p>
                      </div>
                      <Button
                        onClick={() => void refreshAiPipelinePolicy(true)}
                        disabled={isTestingAiPipeline}
                        className="mt-4 h-11 cursor-pointer rounded-xl bg-white text-black hover:bg-zinc-200"
                      >
                        {isTestingAiPipeline ? 'Testing...' : 'Test AI Pipeline'}
                      </Button>
                    </div>
                  </div>
                  <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                    <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Diagnostics</p>
                    <div className="mt-3 space-y-2 text-sm text-zinc-300">
                      <p>
                        Recent gateway errors: {aiPipelinePolicy?.diagnostics_summary?.recentCriticalErrors ?? 0} critical / {aiPipelinePolicy?.diagnostics_summary?.recentWarnings ?? 0} warnings
                      </p>
                      <p>Queue health: {aiPipelinePolicy?.diagnostics_summary?.queueHealth || 'normal'}</p>
                      <p>
                        Last policy sync:{' '}
                        {aiPipelinePolicy?.diagnostics_summary?.lastPolicySync
                          ? new Date(aiPipelinePolicy.diagnostics_summary.lastPolicySync).toLocaleString()
                          : 'unknown'}
                      </p>
                      <p>Feature-flag denials: {aiPipelinePolicy?.diagnostics_summary?.featureFlagDenials ?? 0}</p>
                      <p>Rate-limit rejections: {aiPipelinePolicy?.diagnostics_summary?.rateLimitRejections ?? 0}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Shield className="h-4 w-4 text-zinc-400" /> Integration Health
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {[
                    { label: 'Deepgram', value: apiKeyReady ? 'Ready for transcription' : 'Needs API key', ready: apiKeyReady },
                    { label: 'Notion', value: notionConnected ? 'Connected' : 'Not connected', ready: notionConnected },
                    { label: 'Google Meet', value: googleConnected ? 'Connected' : 'Not connected', ready: googleConnected },
                    { label: 'Audio Input', value: dashboardStats?.audioInputDevice || 'Not configured', ready: Boolean(dashboardStats?.audioInputDevice) },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3"
                    >
                      <div>
                        <p className="text-sm font-medium text-white">{item.label}</p>
                        <p className="mt-1 text-xs text-zinc-500">{item.value}</p>
                      </div>
                      <Badge className={item.ready ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/20 bg-amber-500/10 text-amber-200'}>
                        {item.ready ? 'Ready' : 'Attention'}
                      </Badge>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
            >
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-4">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <KeyRound className="h-4 w-4 text-zinc-400" /> Bring Your Own AI
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="brand-subcard flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                    <div>
                      <p className="text-sm font-semibold text-white">Fallback Provider</p>
                      <p className="mt-1 text-xs text-zinc-600">Used when built-in credits or the primary path are unavailable.</p>
                    </div>
                    <Select value={fallbackProvider} onValueChange={(value) => setFallbackProvider(value as AiProviderId)}>
                      <SelectTrigger className="h-11 w-[220px] border-white/[0.06] bg-zinc-950 text-sm text-zinc-300">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {AI_PROVIDER_DEFINITIONS.filter((provider) => provider.supportsFallback).map((provider) => (
                          <SelectItem key={provider.id} value={provider.id}>
                            {provider.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid gap-4 xl:grid-cols-[0.42fr_0.58fr]">
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <Label className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                        Provider
                      </Label>
                      <Select
                        value={selectedSettingsProvider}
                        onValueChange={(value) => setSelectedSettingsProvider(value as AiProviderId)}
                      >
                        <SelectTrigger className="mt-2 h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {AI_PROVIDER_DEFINITIONS.map((provider) => (
                            <SelectItem key={provider.id} value={provider.id}>
                              {provider.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <div className="brand-subcard mt-4 rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-4">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-white">{selectedProvider.label}</p>
                          <Badge
                            className={
                              selectedProviderConfigured
                                ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                                : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                            }
                          >
                            {selectedProviderConfigured ? 'Configured' : 'Not set'}
                          </Badge>
                        </div>
                        <p className="mt-2 text-xs leading-6 text-zinc-500">{selectedProvider.description}</p>
                        <div className="mt-4 flex flex-wrap gap-2">
                          <Badge variant="outline" className="border-white/[0.08] bg-white/[0.03] text-zinc-400">
                            {selectedProvider.keyLabel}
                          </Badge>
                          {selectedProviderManaged && (
                            <Badge className="border-amber-500/20 bg-amber-500/10 text-amber-200">
                              Server-managed
                            </Badge>
                          )}
                          {selectedProvider.supportsFallback && (
                            <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                              Fallback-ready
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-white">{selectedProvider.label} Configuration</p>
                          <p className="mt-1 text-xs text-zinc-600">
                            {selectedProviderManaged
                              ? 'OpenAI is managed by your secure gateway in production. The desktop app never stores the production OpenAI key locally.'
                              : 'Connect one provider at a time here. You can switch providers from the selector whenever you want.'}
                          </p>
                        </div>
                        <Badge variant="outline" className="border-white/[0.08] bg-white/[0.03] text-zinc-400">
                          {selectedProvider.id}
                        </Badge>
                      </div>

                        <div className="mt-5 space-y-4">
                          {selectedProviderManaged ? (
                            <>
                              <div className="space-y-2">
                                <Label className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                                  Runtime Mode
                                </Label>
                                <Input
                                  value={aiPipelineReady ? 'Server-managed' : 'Needs gateway connection'}
                                  disabled
                                  className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-400"
                                />
                              </div>
                              <div className="space-y-2">
                                <Label className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                                  Allowed Models
                                </Label>
                                <Input
                                  value={(aiPipelinePolicy?.allowed_chat_models || []).join(', ')}
                                  disabled
                                  placeholder="Waiting for gateway policy"
                                  className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-400"
                                />
                              </div>
                              <div className="brand-subcard rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-4">
                                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">How it works</p>
                                <p className="mt-2 text-sm leading-6 text-zinc-400">
                                  The production OpenAI key stays on your gateway. This desktop app only receives policy and job status, never the raw key.
                                </p>
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="space-y-2">
                                <Label className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                                  API Key
                                </Label>
                                <div className="relative">
                                  <Input
                                    type={selectedProviderVisible ? 'text' : 'password'}
                                    value={providerKeys[selectedProvider.id]}
                                    onChange={(event) => {
                                      const nextValue = event.target.value;
                                      setProviderKeys((prev) => ({ ...prev, [selectedProvider.id]: nextValue }));
                                    }}
                                    placeholder={selectedProvider.placeholder}
                                    className="h-11 border-white/[0.06] bg-zinc-950 pr-12 text-sm text-zinc-300"
                                  />
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() =>
                                      setShowProviderKeys((prev) => ({
                                        ...prev,
                                        [selectedProvider.id]: !prev[selectedProvider.id],
                                      }))
                                    }
                                    className="absolute right-1 top-1/2 h-9 w-9 -translate-y-1/2 cursor-pointer text-zinc-500 hover:text-white"
                                  >
                                    {selectedProviderVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                  </Button>
                                </div>
                              </div>

                              <div className="space-y-2">
                                <Label className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                                  Default Model
                                </Label>
                                <Input
                                  value={providerModels[selectedProvider.id]}
                                  onChange={(event) =>
                                    setProviderModels((prev) => ({
                                      ...prev,
                                      [selectedProvider.id]: event.target.value,
                                    }))
                                  }
                                  placeholder={selectedProvider.defaultModel}
                                  className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300"
                                />
                              </div>

                              <div className="brand-subcard rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-4">
                                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">How it works</p>
                                <p className="mt-2 text-sm leading-6 text-zinc-400">
                                  Save the provider you want to use. Then choose which model handles summaries, action items, and drafts in the routing section below.
                                </p>
                              </div>
                            </>
                          )}
                        </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.24 }}
              className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_0.9fr]"
            >
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Activity className="h-4 w-4 text-zinc-400" /> Model Routing
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-zinc-400">Live Intelligence</Label>
                    <Input
                      value={modelRouting.liveIntelligence}
                      onChange={(event) =>
                        setModelRouting((prev) => ({ ...prev, liveIntelligence: event.target.value }))
                      }
                      className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-zinc-400">Final Summary</Label>
                    <Input
                      value={modelRouting.finalSummary}
                      onChange={(event) =>
                        setModelRouting((prev) => ({ ...prev, finalSummary: event.target.value }))
                      }
                      className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-zinc-400">Action Items</Label>
                    <Input
                      value={modelRouting.actionItems}
                      onChange={(event) =>
                        setModelRouting((prev) => ({ ...prev, actionItems: event.target.value }))
                      }
                      className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-zinc-400">Email Drafts</Label>
                    <Input
                      value={modelRouting.emailDrafts}
                      onChange={(event) =>
                        setModelRouting((prev) => ({ ...prev, emailDrafts: event.target.value }))
                      }
                      className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300"
                    />
                  </div>
                </CardContent>
              </Card>

              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Mic className="h-4 w-4 text-zinc-400" /> Recording Defaults
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-zinc-400">Default Meeting Tag</Label>
                    <Select
                      value={recordingDefaults.defaultTag}
                      onValueChange={(value) =>
                        setRecordingDefaults((prev) => ({
                          ...prev,
                          defaultTag: value || DEFAULT_RECORDING_DEFAULTS.defaultTag,
                        }))
                      }
                    >
                      <SelectTrigger className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SESSION_TAG_OPTIONS.map((tag) => (
                          <SelectItem key={tag} value={tag}>
                            {tag}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-white">Open Review After Meeting</p>
                      <p className="text-xs text-zinc-600">Jump straight into Meeting Review when the session ends.</p>
                    </div>
                    <Switch
                      checked={recordingDefaults.autoOpenReview}
                      onCheckedChange={(checked) =>
                        setRecordingDefaults((prev) => ({ ...prev, autoOpenReview: checked }))
                      }
                      className="cursor-pointer"
                    />
                  </div>

                  <div className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-white">Auto-sync to Notion</p>
                      <p className="text-xs text-zinc-600">Automatically push page-first exports when the meeting ends.</p>
                    </div>
                    <Switch
                      checked={recordingDefaults.autoSyncToNotion}
                      onCheckedChange={(checked) =>
                        setRecordingDefaults((prev) => ({ ...prev, autoSyncToNotion: checked }))
                      }
                      className="cursor-pointer"
                    />
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.28 }}
            >
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-4">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Mic className="h-4 w-4 text-zinc-400" /> Audio Setup Wizard
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                    <AudioSetupWizard onComplete={() => setSetupComplete(true)} />
                    <div className="brand-subcard flex flex-col items-center justify-center gap-3 rounded-xl border border-white/[0.06] bg-[#111111] p-6">
                      <Activity className="h-10 w-10 text-zinc-700" />
                      <p className="text-xs italic text-zinc-600">
                        Waveform will appear here during test
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.32 }}
              className="grid grid-cols-1 gap-6 xl:grid-cols-2"
            >
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Shield className="h-4 w-4 text-zinc-400" /> Storage & Privacy
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Recordings Stored</p>
                      <p className="mt-2 text-lg font-semibold text-white">{dashboardStats?.recordingsStored ?? 0}</p>
                    </div>
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Hours Captured</p>
                      <p className="mt-2 text-lg font-semibold text-white">{dashboardStats?.hoursCaptured?.toFixed(1) ?? '0.0'} hrs</p>
                    </div>
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Markdown Exports</p>
                      <p className="mt-2 text-lg font-semibold text-white">{formatBytes(dashboardStats?.notionExportBytes)}</p>
                    </div>
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Database Size</p>
                      <p className="mt-2 text-lg font-semibold text-white">{formatBytes(dashboardStats?.databaseBytes)}</p>
                    </div>
                  </div>

                  <div className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-white">Data Collection</p>
                      <p className="text-xs text-zinc-600">Store transcripts locally for review and exports.</p>
                    </div>
                    <Switch defaultChecked className="cursor-pointer" />
                  </div>
                  <div className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-white">Anonymous Analytics</p>
                      <p className="text-xs text-zinc-600">Share anonymous app health signals to improve stability.</p>
                    </div>
                    <Switch className="cursor-pointer" />
                  </div>
                </CardContent>
              </Card>

              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <UserIcon className="h-4 w-4 text-zinc-400" /> User Profile
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col items-center gap-4 pt-2">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-zinc-700">
                    <UserIcon className="h-8 w-8 text-zinc-400" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-semibold text-white">
                      {accountProfile?.displayName || 'NextStop User'}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {accountProfile?.email || 'No account connected'}
                    </p>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                        {(accountProfile?.planTier || 'free').toUpperCase()}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-white/[0.08] bg-white/[0.03] text-zinc-400"
                      >
                        {(accountProfile?.accountStatus || 'active').replace('_', ' ')}
                      </Badge>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => void handleSignOut()}
                    className="w-full cursor-pointer border-white/[0.06] text-zinc-400 hover:bg-white/[0.04] hover:text-white"
                  >
                    Sign Out
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => void handleSignOut()}
                    className="w-full cursor-pointer text-zinc-500 hover:text-white"
                  >
                    Switch Account
                  </Button>
                </CardContent>
              </Card>

              <Card className="brand-card-blue bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Shield className="h-4 w-4 text-zinc-400" /> Privacy Center
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-0">
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-medium text-white">Data Collection</p>
                      <p className="text-xs text-zinc-600">Store transcripts for 30 days</p>
                    </div>
                    <Switch defaultChecked className="cursor-pointer" />
                  </div>
                  <Separator className="bg-white/[0.04]" />
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-medium text-white">Anonymous Analytics</p>
                      <p className="text-xs text-zinc-600">Help improve the platform</p>
                    </div>
                    <Switch className="cursor-pointer" />
                  </div>
                  <p className="pt-2 text-[10px] text-zinc-700">
                    Last security audit: Jan 12, 2024
                  </p>
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.3 }}
              className="flex justify-end gap-3 pt-2"
            >
              <Button
                variant="ghost"
                onClick={() => void loadSettingsWorkspace()}
                className="cursor-pointer text-zinc-500 hover:text-zinc-300"
              >
                Discard Changes
              </Button>
              <Button
                onClick={() => void saveSettingsWorkspace()}
                disabled={isSavingSettings}
                className="cursor-pointer bg-white px-6 font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
              >
                {isSavingSettings ? 'Saving...' : 'Save Settings'}
              </Button>
            </motion.div>
          </div>
        </ScrollArea>
      );
    }

    return (
      <div className="relative flex h-full flex-col">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.04] bg-[#0D0D0D] px-4 py-3 sm:px-6">
          <div className="flex items-center gap-4">
            {isRecording && (
              <Badge className="gap-2 rounded-md border-red-500/20 bg-red-500/15 px-3 py-1.5 text-[11px] font-bold text-red-400">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                  <span className="inline-flex h-2 w-2 rounded-full bg-red-500" />
                </span>
                LIVE
              </Badge>
            )}
            <span className="text-sm text-zinc-400">Session: {sessionLabel}</span>
          </div>

          <div className="flex items-center gap-4">
            {isRecording && (
              <span className="font-mono text-sm text-white">{formatElapsed(elapsedTime)}</span>
            )}
            <Badge
              variant="outline"
              className="border-white/[0.08] bg-white/[0.02] text-zinc-300"
            >
              Local Storage
            </Badge>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="relative flex flex-1 flex-col overflow-y-auto px-4 pb-8 pt-6 sm:px-6 lg:px-8">
            <div className="mb-4">
              <TextGenerateEffect
                words="Meeting Session"
                className="text-4xl font-bold tracking-tight text-white"
              />
              <p className="mt-1 max-w-2xl text-sm text-zinc-500">
                Start the session from a preflight launcher so title, team tag, Notion destination,
                and meeting mode are set before recording begins.
              </p>
            </div>

            <div className="mb-6 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              {[
                {
                  label: 'Local Storage Used',
                  value: dashboardStats
                    ? dashboardStats.totalStorageBytes
                      ? `${formatBytes(dashboardStats.localStorageBytes)} / ${formatBytes(dashboardStats.totalStorageBytes)}`
                      : formatBytes(dashboardStats.localStorageBytes)
                    : isDashboardLoading
                      ? 'Loading...'
                      : '0 B',
                  helper: 'App data footprint',
                },
                {
                  label: 'Saved Recordings',
                  value: dashboardStats ? `${dashboardStats.recordingsStored}` : isDashboardLoading ? 'Loading...' : '0',
                  helper: 'Stored on this desktop',
                },
                {
                  label: 'Hours Captured',
                  value: dashboardStats ? `${dashboardStats.hoursCaptured.toFixed(1)} hrs` : isDashboardLoading ? 'Loading...' : '0 hrs',
                  helper: 'Across local meetings',
                },
                {
                  label: 'Last Session',
                  value: dashboardStats ? formatSessionDate(dashboardStats.lastSessionAt) : isDashboardLoading ? 'Loading...' : 'No sessions yet',
                  helper: 'Most recent recording',
                },
                {
                  label: 'Connected Apps',
                  value: dashboardStats ? `${dashboardStats.connectedApps} / 2 ready` : isDashboardLoading ? 'Loading...' : '0 / 2 ready',
                  helper: 'Google and Notion',
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="brand-recording-card rounded-2xl border border-white/[0.06] bg-[#111111] px-4 py-4"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                    {item.label}
                  </p>
                  <p className="mt-3 text-xl font-semibold text-white">{item.value}</p>
                  <p className="mt-1 text-xs text-zinc-600">{item.helper}</p>
                </div>
              ))}
            </div>

            <div className="mb-6 grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
              <Card className="brand-recording-card border-white/[0.06] bg-[#111111]">
                <CardHeader className="pb-4">
                  <CardTitle className="text-base font-semibold text-white">Session Control</CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="flex flex-wrap items-center gap-3">
                    <Badge
                      variant="outline"
                      className="h-10 rounded-xl border-white/10 bg-white/[0.03] px-4 text-sm text-zinc-300"
                    >
                      {isRecording ? 'Live controls are in the bottom island' : 'Use the floating Start Session button'}
                    </Badge>

                    <Button
                      onClick={openGoogleWorkspace}
                      variant="outline"
                      className="brand-chip h-10 cursor-pointer gap-2 rounded-xl border-white/10 text-sm text-zinc-300 hover:bg-white/[0.06]"
                    >
                      <Chrome className="h-3.5 w-3.5" />
                      Google Workspace
                    </Button>

                    <Button
                      onClick={highlightLast30s}
                      disabled={!isRecording}
                      variant="outline"
                      className="brand-chip h-10 cursor-pointer gap-2 rounded-xl border-white/10 text-sm text-zinc-400 hover:bg-white/[0.06] disabled:opacity-30"
                    >
                      <Lightbulb className="h-3.5 w-3.5" />
                      Smart Highlight
                    </Button>
                  </div>

                  <div className="brand-recording-subcard rounded-2xl border border-white/[0.06] bg-black/20 p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                      Quick Templates
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {SESSION_TEMPLATE_PRESETS.map((template) => (
                        <Button
                          key={template.id}
                          variant="outline"
                          size="sm"
                          onClick={() => void openSessionLauncher(template)}
                          className="brand-chip cursor-pointer rounded-full border-white/[0.06] bg-[#121212] text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                        >
                          {template.label}
                        </Button>
                      ))}
                    </div>
                    <p className="mt-3 text-xs text-zinc-600">
                      Use a template to prefill the title, tag, and meeting mode before you launch the session.
                    </p>
                  </div>

                  <div className="brand-recording-subcard rounded-2xl border border-white/[0.06] bg-black/20 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                          Participants
                        </p>
                        <p className="mt-1 text-sm text-zinc-300">
                          {liveParticipants.length > 0
                            ? `${liveParticipants.length} people detected in this session`
                            : 'Participants will appear here once voices are detected'}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {liveParticipants.map((participant, index) => (
                          <span
                            key={participant.id}
                            className={`rounded-full border px-3 py-1 text-xs font-medium ${
                              PARTICIPANT_BADGES[index % PARTICIPANT_BADGES.length]
                            }`}
                          >
                            {participant.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <div className="space-y-6">
                <Card className="brand-recording-card border-white/[0.06] bg-[#111111]">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base font-semibold text-white">System Health</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {[
                      { label: 'Mic Device', value: dashboardStats?.audioInputDevice || 'Not configured', ready: Boolean(dashboardStats?.audioInputDevice) },
                      { label: 'Deepgram', value: apiKeyReady ? 'Ready' : 'Needs API key', ready: apiKeyReady },
                      { label: 'Notion', value: notionConnected ? 'Connected' : 'Not connected', ready: notionConnected },
                      { label: 'Google Meet', value: googleConnected ? 'Connected' : 'Not connected', ready: googleConnected },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="brand-recording-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3"
                      >
                        <div>
                          <p className="text-sm font-medium text-white">{item.label}</p>
                          <p className="mt-1 text-xs text-zinc-500">{item.value}</p>
                        </div>
                        <Badge
                          className={
                            item.ready
                              ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                              : 'border-amber-500/20 bg-amber-500/10 text-amber-200'
                          }
                        >
                          {item.ready ? 'Ready' : 'Attention'}
                        </Badge>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card className="brand-recording-card border-white/[0.06] bg-[#111111]">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base font-semibold text-white">Storage Breakdown</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="rounded-full bg-white/[0.06] p-1">
                      <div
                        className="h-2 rounded-full bg-gradient-to-r from-sky-400 to-emerald-300"
                        style={{
                          width: `${
                            dashboardStats?.totalStorageBytes
                              ? Math.min(100, (dashboardStats.localStorageBytes / dashboardStats.totalStorageBytes) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="brand-recording-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                        <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Audio Files</p>
                        <p className="mt-2 text-sm font-semibold text-white">{formatBytes(dashboardStats?.audioStorageBytes)}</p>
                      </div>
                      <div className="brand-recording-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                        <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Markdown Exports</p>
                        <p className="mt-2 text-sm font-semibold text-white">{formatBytes(dashboardStats?.notionExportBytes)}</p>
                      </div>
                      <div className="brand-recording-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                        <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Database</p>
                        <p className="mt-2 text-sm font-semibold text-white">{formatBytes(dashboardStats?.databaseBytes)}</p>
                      </div>
                      <div className="brand-recording-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                        <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Free Disk</p>
                        <p className="mt-2 text-sm font-semibold text-white">{formatBytes(dashboardStats?.freeStorageBytes)}</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>

            <div className="mb-6 grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
              <Card className="brand-recording-card border-white/[0.06] bg-[#111111]">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base font-semibold text-white">Recent Sessions</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {dashboardSessions.length > 0 ? (
                    dashboardSessions.slice(0, 4).map((session) => (
                      <button
                        key={session.id}
                        onClick={() => handleNavigateToReview(session.id)}
                        className="brand-recording-subcard flex w-full cursor-pointer items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3 text-left transition-colors hover:bg-white/[0.03]"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-white">{session.title}</p>
                          <p className="mt-1 text-xs text-zinc-500">
                            {formatSessionDate(session.startTime)} · {formatShortDuration(session)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {!!session.tags?.length && (
                            <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                              {session.tags[0]}
                            </Badge>
                          )}
                          <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                            {session.status}
                          </Badge>
                        </div>
                      </button>
                    ))
                  ) : (
                    <div className="rounded-xl border border-dashed border-white/[0.08] bg-black/20 px-4 py-6 text-center">
                      <p className="text-sm text-zinc-400">
                        {isDashboardLoading ? 'Loading recent sessions...' : 'No recorded sessions yet.'}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="brand-recording-card border-white/[0.06] bg-[#111111]">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base font-semibold text-white">Workspace Snapshot</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="brand-recording-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                      Current Session
                    </p>
                    <p className="mt-2 text-sm text-zinc-300">
                      {isRecording
                        ? `Recording ${sessionLabel} with ${currentSessionTags.length || 0} tag${currentSessionTags.length === 1 ? '' : 's'}`
                        : 'No active recording. Use Start Session or one of the templates above.'}
                    </p>
                  </div>
                  <div className="brand-recording-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                      Auto-sync Readiness
                    </p>
                    <p className="mt-2 text-sm text-zinc-300">
                      {notionConnected
                        ? 'Notion is ready for page-first export after the meeting ends.'
                        : 'Connect Notion if you want sessions to land directly in your workspace.'}
                    </p>
                  </div>
                  <div className="brand-recording-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                      Google Meet Launch
                    </p>
                    <p className="mt-2 text-sm text-zinc-300">
                      {googleConnected
                        ? 'Instant Google Meet can launch a browser meeting and local recording together.'
                        : 'Connect Google if you want one-click instant Meet sessions.'}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>

            {!apiKeyReady && (
              <Alert className="mb-4 border-amber-500/20 bg-amber-500/10">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <AlertDescription className="text-sm text-amber-400">
                  Configure your Deepgram API key in Settings before starting a meeting.
                </AlertDescription>
              </Alert>
            )}

            {isRecording && (
              <div className="mb-4 shrink-0">
                <AudioVisualizer />
              </div>
            )}

            <div className="min-h-0 flex-1">
              <TranscriptPane meetingId={meetingId} />
            </div>
          </div>

          {isRecording && meetingId && (
            <div className="hidden w-[320px] shrink-0 overflow-y-auto border-l border-white/[0.04] bg-[#0F0F0F] p-5 xl:block">
              <p className="mb-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Live Insights
              </p>

              <div className="mb-6 space-y-4">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <p className="text-xs text-zinc-400">
                    <span className="font-semibold text-white">Summary:</span> Session takeaways
                    appear here as the meeting progresses.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                  <p className="text-xs text-zinc-400">
                    <span className="font-semibold text-white">Highlight:</span> Important moments
                    and risks are flagged here.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <UserCircle className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                  <p className="text-xs text-zinc-400">
                    <span className="font-semibold text-white">Action:</span> Action items saved
                    to this local session appear here.
                  </p>
                </div>
              </div>

              <Separator className="mb-4 bg-white/[0.04]" />

              <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Session Status
              </p>
              <div className="mb-6 flex flex-wrap gap-1.5">
                <Badge
                  variant="outline"
                  className="rounded-md border-white/[0.08] bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400"
                >
                  Meeting Row Created
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-white/[0.08] bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400"
                >
                  Saving Transcript Locally
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-white/[0.08] bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400"
                >
                  Insights Attached to Session
                </Badge>
              </div>

              <div className="mt-6">
                <InsightsPanel meetingId={meetingId} />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const isTauriDesktop =
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);

  if (authViewState === 'checking') {
    return (
      <div className="flex h-screen items-center justify-center bg-black text-white">
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white" />
          <p className="text-sm text-zinc-400">Checking your account session...</p>
        </div>
        <Toaster position="bottom-right" theme="dark" richColors />
      </div>
    );
  }

  if (authViewState === 'signed_out') {
    return (
      <>
        <AuthGate
          loading={authLoading}
          onSignIn={handleEmailSignIn}
          onSignUp={handleEmailSignUp}
          onGoogleSignIn={handleGoogleAuth}
        />
        <Toaster position="bottom-right" theme="dark" richColors />
      </>
    );
  }

  return (
    <div className="relative flex h-screen overflow-hidden bg-black font-sans text-white antialiased selection:bg-white/20">
      <NavSidebar
        currentView={currentView}
        onNavigate={handleNavigate}
        uiMode={uiMode}
        onModeChange={(mode) => void changeUiMode(mode)}
        isRecording={isRecording}
      />

      <div className="flex min-w-0 flex-1 flex-col bg-black">
        {isTauriDesktop && (
          <div
            data-tauri-drag-region
            className="flex h-8 shrink-0 items-center justify-between bg-transparent px-4 select-none"
          >
            <div data-tauri-drag-region className="h-full flex-1" />
          </div>
        )}

        <main className="relative z-10 h-full min-w-0 flex-1 overflow-hidden">
          {renderContent()}
        </main>
      </div>

      <Dialog open={sessionLauncherOpen} onOpenChange={setSessionLauncherOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] border-white/10 bg-zinc-950 sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="text-white">Start Session</DialogTitle>
            <DialogDescription className="text-zinc-400">
              Set the title, team tag, meeting mode, and Notion destination before recording begins.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-2">
            <div className="space-y-2">
              <Label className="text-sm font-medium text-zinc-300">Session Type</Label>
              <div className="grid gap-3 md:grid-cols-3">
                {(Object.keys(SESSION_MODE_LABELS) as SessionMode[]).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => setSessionMode(mode)}
                    className={`rounded-2xl border px-4 py-4 text-left transition-colors ${
                      sessionMode === mode
                        ? 'border-sky-500/30 bg-sky-500/10 text-white'
                        : 'border-white/[0.06] bg-[#111111] text-zinc-400 hover:bg-white/[0.03]'
                    }`}
                  >
                    <p className="text-sm font-semibold">{SESSION_MODE_LABELS[mode]}</p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-500">
                      {mode === 'instant_google_meet'
                        ? 'Create a Google Meet, open it in the browser, and start local recording.'
                        : mode === 'record_existing'
                          ? 'Join any existing conversation and capture it locally.'
                          : 'Start a quick local-only session for notes or voice capture.'}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-[1.2fr_0.8fr]">
              <div className="space-y-2">
                <Label className="text-sm font-medium text-zinc-300">Meeting Title</Label>
                <Input
                  value={sessionTitleDraft}
                  onChange={(event) => setSessionTitleDraft(event.target.value)}
                  placeholder="Product Discussion"
                  className="h-11 border-white/[0.06] bg-[#090909] text-zinc-200"
                />
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-medium text-zinc-300">Custom Tag</Label>
                <Input
                  value={customSessionTag}
                  onChange={(event) => setCustomSessionTag(event.target.value)}
                  placeholder="Leadership"
                  className="h-11 border-white/[0.06] bg-[#090909] text-zinc-200"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-medium text-zinc-300">Team Tag</Label>
              <div className="flex flex-wrap gap-2">
                {SESSION_TAG_OPTIONS.map((tag) => (
                  <button
                    key={tag}
                    onClick={() => setSelectedSessionTag((current) => (current === tag ? '' : tag))}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] transition-colors ${
                      selectedSessionTag === tag
                        ? 'border-sky-500/30 bg-sky-500/10 text-sky-200'
                        : 'border-white/[0.06] bg-[#111111] text-zinc-400 hover:bg-white/[0.03]'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-[1.15fr_0.85fr]">
              <div className="space-y-2">
                <Label className="text-sm font-medium text-zinc-300">Notion Destination</Label>
                <Select
                  value={selectedNotionPageId || NONE_VALUE}
                  onValueChange={(value) => {
                    const nextValue = !value || value === NONE_VALUE ? '' : value;
                    setSelectedNotionPageId(nextValue);
                    setSelectedNotionPageTitle(nextValue ? findNotionPageTitle(nextValue) : '');
                  }}
                  disabled={!notionConnected || isLoadingSessionOptions}
                >
                  <SelectTrigger className="h-11 border-white/[0.06] bg-[#090909] text-zinc-200">
                    <SelectValue placeholder={notionConnected ? 'Select a Notion page' : 'Connect Notion first'}>
                      {selectedNotionPageId ? findNotionPageTitle(selectedNotionPageId) : undefined}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>No page selected</SelectItem>
                    {availableNotionPages.map((page) => (
                      <SelectItem key={page.id} value={page.id}>
                        {page.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-zinc-600">
                  {notionConnected
                    ? 'If auto-sync is enabled, the finished meeting will export into this page.'
                    : 'Connect Notion to enable page routing and auto-sync.'}
                </p>
              </div>

              <div className="space-y-3 rounded-2xl border border-white/[0.06] bg-[#111111] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">Auto-sync to Notion</p>
                    <p className="text-xs text-zinc-500">Push the meeting page when the session ends.</p>
                  </div>
                  <Switch
                    checked={autoSyncToNotion}
                    onCheckedChange={setAutoSyncToNotion}
                    disabled={!notionConnected}
                    className="cursor-pointer"
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">Open Review After Finish</p>
                    <p className="text-xs text-zinc-500">Jump straight into Meeting Review when you end.</p>
                  </div>
                  <Switch
                    checked={openReviewAfterFinish}
                    onCheckedChange={setOpenReviewAfterFinish}
                    className="cursor-pointer"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#111111] px-4 py-3 text-xs text-zinc-500">
              {sessionMode === 'instant_google_meet'
                ? googleConnected
                  ? 'This will create a Google Meet that starts now, open it in the browser, and begin recording locally.'
                  : 'Google Calendar must be connected before you can use Instant Google Meet.'
                : 'This will create the local meeting record first, then begin recording and transcription.'}
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setSessionLauncherOpen(false)}
              className="cursor-pointer text-zinc-500 hover:text-zinc-300"
            >
              Cancel
            </Button>
            <Button
              onClick={() => void startMeeting()}
              disabled={isPreparingSession || isLoadingSessionOptions}
              className="cursor-pointer bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
            >
              {isPreparingSession ? 'Starting...' : 'Start Session'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isRecording && meetingId && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-40 w-full max-w-[720px] -translate-x-1/2 px-4">
          <div className="brand-recording-card pointer-events-auto rounded-[24px] border border-white/[0.08] bg-black/85 px-5 py-4 shadow-[0_20px_80px_rgba(0,0,0,0.45)] backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="gap-2 border-red-500/20 bg-red-500/15 text-red-300">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                      <span className="inline-flex h-2 w-2 rounded-full bg-red-500" />
                    </span>
                    Recording
                  </Badge>
                  <span className="font-mono text-sm text-white">{formatElapsed(elapsedTime)}</span>
                  <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                    {SESSION_MODE_LABELS[activeSessionMeta?.mode ?? 'record_existing']}
                  </Badge>
                </div>
                <p className="mt-2 truncate text-sm font-semibold text-white">{sessionLabel}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {currentSessionTags.map((tag) => (
                    <Badge
                      key={`active-session-tag-${tag}`}
                      className="border-sky-500/20 bg-sky-500/10 text-sky-200"
                    >
                      {tag}
                    </Badge>
                  ))}
                  {activeSessionMeta?.notionParentPageTitle && (
                    <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-200">
                      Notion: {activeSessionMeta.notionParentPageTitle}
                    </Badge>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {activeSessionMeta?.launchUrl && (
                  <Button
                    variant="outline"
                    onClick={() => void invoke('open_external_url', { url: activeSessionMeta.launchUrl })}
                    className="brand-chip h-9 cursor-pointer gap-2 border-white/10 text-zinc-300 hover:bg-white/[0.06]"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Open Meet
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={highlightLast30s}
                  className="brand-chip h-9 cursor-pointer gap-2 border-white/10 text-zinc-300 hover:bg-white/[0.06]"
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  Highlight
                </Button>
                <Button
                  onClick={stopMeeting}
                  className="h-9 cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200"
                >
                  <Square className="h-3.5 w-3.5" />
                  End
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {authViewState === 'authenticated' && currentView === 'meetings' && uiMode === 'advanced' && !isRecording && (
        <div className="pointer-events-none fixed bottom-6 right-6 z-30">
          <Button
            onClick={() => void openSessionLauncher()}
            disabled={!apiKeyReady}
            className="brand-float-button-gold pointer-events-auto h-14 cursor-pointer gap-2 rounded-2xl border border-[rgba(248,222,79,0.12)] bg-white px-6 text-sm font-semibold text-black shadow-[0_20px_60px_rgba(0,0,0,0.35)] hover:bg-zinc-200 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            Start Session
          </Button>
        </div>
      )}

      <Toaster position="bottom-right" theme="dark" richColors />
    </div>
  );
}

export default App;
