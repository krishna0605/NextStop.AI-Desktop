import { Suspense, lazy, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrent } from "@tauri-apps/plugin-deep-link";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { AuthGate, type AuthGateRecoveryHint } from "./components/AuthGate";
import { NavSidebar } from "./components/NavSidebar";
import { ViewErrorBoundary } from "./components/ViewErrorBoundary";
import { Toaster } from "./components/ui/sonner";
import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card";
import { Button } from "./components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";
import { Badge } from "./components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select";
import { Switch } from "./components/ui/switch";
import { ScrollArea } from "./components/ui/scroll-area";
import { Separator } from "./components/ui/separator";
import { Alert, AlertDescription } from "./components/ui/alert";
import { TextGenerateEffect } from "./components/ui/text-generate-effect";
import {
  type AuthSessionHealth,
  type AuthStatus,
  type AuthViewState,
  type BillingStatus,
  type EntitlementSnapshot,
  toAccountProfile,
} from "./lib/auth";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  FileText,
  KeyRound,
  Lightbulb,
  Mic,
  Link2,
  Play,
  Search,
  Shield,
  Square,
  User as UserIcon,
  UserCircle,
} from "lucide-react";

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
  provider: "notion" | "google_calendar";
  connected: boolean;
  workspaceName?: string | null;
}

interface NotionDestination {
  id: string;
  title: string;
  kind: "page";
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

interface AuthActionResult {
  email: string;
  message: string;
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
  aiOverallStatus?: string;
  aiStage?: string | null;
  lastAiUpdatedAt?: string | null;
  aiFailureMessage?: string | null;
  linkedMeetingCount?: number;
  summaryReady?: boolean;
  tasksReady?: boolean;
  draftReady?: boolean;
  memoryReady?: boolean;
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
  capabilities?: Record<
    string,
    { enabled?: boolean; reason?: string | null; userMessage?: string | null }
  > | null;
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

interface SessionTemplatePreset {
  id: string;
  label: string;
  title: string;
  tag: string;
  mode: SessionMode;
}

type AiProviderId =
  | "deepgram"
  | "openai"
  | "openrouter"
  | "anthropic"
  | "gemini"
  | "groq"
  | "mistral"
  | "perplexity";

interface AiProviderDefinition {
  id: AiProviderId;
  label: string;
  description: string;
  placeholder: string;
  defaultModel: string;
  keyLabel: string;
  supportsFallback?: boolean;
}

type SessionMode =
  | "record_existing"
  | "instant_google_meet"
  | "quick_local_notes";

interface ActiveSessionMeta {
  mode: SessionMode;
  tags: string[];
  notionParentPageId?: string | null;
  notionParentPageTitle?: string | null;
  autoSyncToNotion: boolean;
  launchUrl?: string | null;
}

const SESSION_TAG_OPTIONS = [
  "Engineering",
  "Product",
  "Sales",
  "Leadership",
  "Follow-up",
  "Research",
];
const SESSION_MODE_LABELS: Record<SessionMode, string> = {
  record_existing: "Record Existing Meeting",
  instant_google_meet: "Instant Google Meet",
  quick_local_notes: "Quick Local Notes",
};
const AI_PROVIDER_DEFINITIONS: AiProviderDefinition[] = [
  {
    id: "deepgram",
    label: "Deepgram",
    description:
      "Used for live transcription and real-time meeting intelligence.",
    placeholder: "dg-...",
    defaultModel: "nova-3",
    keyLabel: "Transcription",
  },
  {
    id: "openai",
    label: "OpenAI",
    description:
      "Best for polished final summaries and flexible downstream workflows.",
    placeholder: "sk-...",
    defaultModel: "gpt-4o-mini",
    keyLabel: "LLM",
    supportsFallback: true,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    description:
      "Route across multiple models from one API key and use it as a fallback hub.",
    placeholder: "sk-or-...",
    defaultModel: "openai/gpt-4o-mini",
    keyLabel: "Router",
    supportsFallback: true,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    description:
      "Great for long-form reasoning, decisions, and careful post-meeting writing.",
    placeholder: "sk-ant-...",
    defaultModel: "claude-3-5-sonnet-latest",
    keyLabel: "LLM",
    supportsFallback: true,
  },
  {
    id: "gemini",
    label: "Google Gemini",
    description:
      "Useful if your team already relies on Google-first workflows.",
    placeholder: "AIza...",
    defaultModel: "gemini-1.5-pro",
    keyLabel: "LLM",
    supportsFallback: true,
  },
  {
    id: "groq",
    label: "Groq",
    description:
      "Fast inference for lightweight follow-ups and quick action extraction.",
    placeholder: "gsk_...",
    defaultModel: "llama-3.1-70b-versatile",
    keyLabel: "LLM",
    supportsFallback: true,
  },
  {
    id: "mistral",
    label: "Mistral",
    description:
      "Useful as an alternative open-model provider for summaries and drafting.",
    placeholder: "mistral-...",
    defaultModel: "mistral-large-latest",
    keyLabel: "LLM",
    supportsFallback: true,
  },
  {
    id: "perplexity",
    label: "Perplexity",
    description:
      "Good future option for search-aware drafting and research workflows.",
    placeholder: "pplx-...",
    defaultModel: "sonar-small-online",
    keyLabel: "Research",
    supportsFallback: true,
  },
];

function parseAuthDeepLink(url: string): {
  kind: "password_reset_complete" | null;
  status: string | null;
} {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "nextstop:" || parsed.host !== "auth") {
      return { kind: null, status: null };
    }

    if (parsed.pathname === "/recovery") {
      return {
        kind: "password_reset_complete",
        status: parsed.searchParams.get("status"),
      };
    }
  } catch (_) {
    // Ignore malformed deep links.
  }

  return { kind: null, status: null };
}

const AudioVisualizer = lazy(() =>
  import("./components/AudioVisualizer").then((module) => ({
    default: module.AudioVisualizer,
  })),
);
const TranscriptPane = lazy(() =>
  import("./components/TranscriptPane").then((module) => ({
    default: module.TranscriptPane,
  })),
);
const InsightsPanel = lazy(() =>
  import("./components/InsightsPanel").then((module) => ({
    default: module.InsightsPanel,
  })),
);
const HomeView = lazy(() =>
  import("./views/HomeView").then((module) => ({ default: module.HomeView })),
);
const ReviewView = lazy(() =>
  import("./views/ReviewView").then((module) => ({
    default: module.ReviewView,
  })),
);
const IntegrationsView = lazy(() =>
  import("./views/IntegrationsView").then((module) => ({
    default: module.IntegrationsView,
  })),
);
const GoogleView = lazy(() =>
  import("./views/GoogleView").then((module) => ({
    default: module.GoogleView,
  })),
);
const NotionView = lazy(() =>
  import("./views/NotionView").then((module) => ({
    default: module.NotionView,
  })),
);

const DEFAULT_PROVIDER_MODELS = AI_PROVIDER_DEFINITIONS.reduce(
  (acc, provider) => {
    acc[provider.id] = provider.defaultModel;
    return acc;
  },
  {} as Record<AiProviderId, string>,
);
const DEFAULT_MODEL_ROUTING = {
  liveIntelligence: "deepgram / nova-3",
  finalSummary: "openai / gpt-4o-mini",
  actionItems: "openrouter / openai/gpt-4o-mini",
  emailDrafts: "anthropic / claude-3-5-sonnet-latest",
};
const DEFAULT_RECORDING_DEFAULTS = {
  defaultTag: "Engineering",
  autoOpenReview: true,
  autoSyncToNotion: false,
};
const NONE_VALUE = "__none__";

function App() {
  const [authViewState, setAuthViewState] = useState<AuthViewState>("checking");
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authSessionHealth, setAuthSessionHealth] =
    useState<AuthSessionHealth | null>(null);
  const [authGateHint, setAuthGateHint] = useState<AuthGateRecoveryHint | null>(
    null,
  );
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(
    null,
  );
  const [entitlementSnapshot, setEntitlementSnapshot] =
    useState<EntitlementSnapshot | null>(null);
  const [isEntitlementRefreshing, setIsEntitlementRefreshing] = useState(false);
  const [currentView, setCurrentView] = useState("home");
  const [reviewMeetingId, setReviewMeetingId] = useState<string | null>(null);

  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [meetingTitle, setMeetingTitle] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [activeSessionMeta, setActiveSessionMeta] =
    useState<ActiveSessionMeta | null>(null);
  const [apiKeyReady, setApiKeyReady] = useState(false);
  const [deepgramKeyConfigured, setDeepgramKeyConfigured] = useState(false);
  const [deepgramKeyDraft, setDeepgramKeyDraft] = useState("");
  const [isUpdatingDeepgramKey, setIsUpdatingDeepgramKey] = useState(false);
  const [providerModels, setProviderModels] = useState<
    Record<AiProviderId, string>
  >(DEFAULT_PROVIDER_MODELS);
  const [fallbackProvider, setFallbackProvider] =
    useState<AiProviderId>("openrouter");
  const [modelRouting, setModelRouting] = useState(DEFAULT_MODEL_ROUTING);
  const [recordingDefaults, setRecordingDefaults] = useState(
    DEFAULT_RECORDING_DEFAULTS,
  );
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [_liveParticipants, setLiveParticipants] = useState<LiveParticipant[]>(
    [],
  );
  const [sessionLauncherOpen, setSessionLauncherOpen] = useState(false);
  const [sessionMode, setSessionMode] =
    useState<SessionMode>("record_existing");
  const [sessionTitleDraft, setSessionTitleDraft] = useState("");
  const [selectedSessionTag, setSelectedSessionTag] = useState("");
  const [customSessionTag, setCustomSessionTag] = useState("");
  const [availableNotionPages, setAvailableNotionPages] = useState<
    NotionDestination[]
  >([]);
  const [selectedNotionPageId, setSelectedNotionPageId] = useState("");
  const [selectedNotionPageTitle, setSelectedNotionPageTitle] = useState("");
  const [autoSyncToNotion, setAutoSyncToNotion] = useState(true);
  const [isPreparingSession, setIsPreparingSession] = useState(false);
  const [isLoadingSessionOptions, setIsLoadingSessionOptions] = useState(false);
  const [notionConnected, setNotionConnected] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [dashboardStats, setDashboardStats] =
    useState<RecordingDashboardStats | null>(null);
  const [dashboardSessions, setDashboardSessions] = useState<
    RecordingListItem[]
  >([]);
  const [dashboardSearchQuery, setDashboardSearchQuery] = useState("");
  const [isDashboardLoading, setIsDashboardLoading] = useState(false);
  const [sessionMeetingOptions, setSessionMeetingOptions] = useState<
    RecordingListItem[]
  >([]);
  const [linkedMeetingSearch, setLinkedMeetingSearch] = useState("");
  const [selectedLinkedMeetingIds, setSelectedLinkedMeetingIds] = useState<
    string[]
  >([]);
  const [aiGatewayUrl, setAiGatewayUrl] = useState("http://127.0.0.1:8787");
  const [aiPipelinePolicy, setAiPipelinePolicy] =
    useState<AiPipelinePolicy | null>(null);
  const [aiPipelineError, setAiPipelineError] = useState<string | null>(null);
  const accountProfile = toAccountProfile(authStatus);
  const contentSuspenseFallback = (
    <div className="flex h-full items-center justify-center bg-black text-white">
      <div className="space-y-3 text-center">
        <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white" />
        <p className="text-sm text-zinc-400">Loading screen...</p>
      </div>
    </div>
  );

  const pushAuthGateHint = (hint: Omit<AuthGateRecoveryHint, "key">) => {
    setAuthGateHint({
      key: Date.now(),
      ...hint,
    });
  };

  const loadAuthSessionHealth = async () => {
    try {
      const health = await invoke<AuthSessionHealth>("get_auth_session_health");
      setAuthSessionHealth(health);
      return health;
    } catch (error) {
      console.error("[Auth] Failed to load session health:", error);
      setAuthSessionHealth(null);
      return null;
    }
  };

  const loadBillingWorkspace = async () => {
    try {
      const [nextBillingStatus, nextEntitlements] = await Promise.all([
        invoke<BillingStatus>("get_billing_status"),
        invoke<EntitlementSnapshot>("get_entitlement_snapshot"),
      ]);
      setBillingStatus(nextBillingStatus);
      setEntitlementSnapshot(nextEntitlements);
      return {
        billingStatus: nextBillingStatus,
        entitlementSnapshot: nextEntitlements,
      };
    } catch (error) {
      console.error("[Billing] Failed to load billing workspace:", error);
      setBillingStatus(null);
      setEntitlementSnapshot(null);
      return null;
    }
  };

  useEffect(() => {
    let isActive = true;

    const bootstrap = async () => {
      try {
        const status = await invoke<AuthStatus>("get_auth_status");
        if (!isActive) {
          return;
        }

        setAuthStatus(status);
        setAuthViewState(status.authenticated ? "authenticated" : "signed_out");
        const health = await loadAuthSessionHealth();
        await loadBillingWorkspace();
        if (
          health?.state === "refresh_failed_reauth_required" &&
          status.authenticated
        ) {
          toast.warning(
            "This device needs you to sign in again to refresh the account session.",
          );
        }
      } catch (error) {
        if (!isActive) {
          return;
        }

        console.error("[Auth] Failed to bootstrap auth state:", error);
        setAuthStatus(null);
        setAuthSessionHealth(null);
        setAuthViewState("signed_out");
      }
    };

    void bootstrap();

    const processAuthDeepLink = (url: string) => {
      const { kind, status } = parseAuthDeepLink(url);
      if (kind !== "password_reset_complete") {
        return;
      }

      if (status === "success") {
        setAuthLoading(false);
        setAuthStatus(null);
        setAuthViewState("signed_out");
        pushAuthGateHint({
          mode: "sign_in",
          email: undefined,
          message:
            "Password updated successfully. Sign in with your new password.",
          tone: "success",
          resetCompleted: true,
        });
        return;
      }

      if (status === "error") {
        pushAuthGateHint({
          mode: "reset_request",
          email: undefined,
          message:
            "Password reset did not complete. Request a fresh recovery email and try again.",
          tone: "error",
        });
      }
    };

    const authConnectedPromise = listen<AuthStatus>(
      "auth_connected",
      (event) => {
        const payload = event.payload;
        if (!payload) {
          return;
        }

        setAuthLoading(false);
        setAuthStatus(payload);
        setAuthViewState(
          payload.authenticated ? "authenticated" : "signed_out",
        );
        setAuthGateHint(null);
        void loadAuthSessionHealth();
        void loadBillingWorkspace();
        toast.success("Signed in successfully");
      },
    );

    const authSignedOutPromise = listen("auth_signed_out", () => {
      setAuthLoading(false);
      setAuthStatus(null);
      setBillingStatus(null);
      setEntitlementSnapshot(null);
      setAuthSessionHealth({
        state: "signed_out",
        lastSyncAt: null,
        emailVerified: false,
        source: "signed_out",
        reauthRequired: false,
        email: null,
      });
      setAuthViewState("signed_out");
      setCurrentView("home");
      setReviewMeetingId(null);
      setMeetingId(null);
      setMeetingTitle(null);
      setActiveSessionMeta(null);
      setLiveParticipants([]);
      setIsRecording(false);
    });

    const authErrorPromise = listen<{ message?: string }>(
      "auth_error",
      (event) => {
        setAuthLoading(false);
        toast.error(event.payload?.message || "Authentication failed.");
      },
    );

    const authPasswordResetPromise = listen<AuthActionResult>(
      "auth_password_reset_completed",
      (event) => {
        setAuthLoading(false);
        setAuthStatus(null);
        setAuthViewState("signed_out");
        pushAuthGateHint({
          mode: "sign_in",
          email: event.payload?.email || undefined,
          message:
            event.payload?.message ||
            "Password updated successfully. Sign in with your new password.",
          tone: "success",
          resetCompleted: true,
        });
        toast.success(
          event.payload?.message || "Password updated successfully",
        );
      },
    );

    const authReauthRequiredPromise = listen<{ message?: string }>(
      "auth_reauthentication_required",
      (event) => {
        void loadAuthSessionHealth();
        toast.warning(
          event.payload?.message ||
            "This device needs you to sign in again before sensitive account actions continue.",
        );
      },
    );

    const entitlementsChangedPromise = listen("entitlements_changed", () => {
      void loadBillingWorkspace();
    });

    const authVerificationResentPromise = listen<AuthActionResult>(
      "auth_verification_resent",
      (event) => {
        if (!event.payload?.message) {
          return;
        }

        toast.success(event.payload.message);
      },
    );

    void getCurrent()
      .then((urls) => {
        urls?.forEach(processAuthDeepLink);
      })
      .catch(() => {});

    const authDeepLinkPromise = listen<string[]>("oauth-deep-link", (event) => {
      const urls = Array.isArray(event.payload) ? event.payload : [];
      urls.forEach(processAuthDeepLink);
    });

    return () => {
      isActive = false;
      void authConnectedPromise.then((unlisten) => unlisten());
      void authSignedOutPromise.then((unlisten) => unlisten());
      void authErrorPromise.then((unlisten) => unlisten());
      void authPasswordResetPromise.then((unlisten) => unlisten());
      void authReauthRequiredPromise.then((unlisten) => unlisten());
      void authVerificationResentPromise.then((unlisten) => unlisten());
      void entitlementsChangedPromise.then((unlisten) => unlisten());
      void authDeepLinkPromise.then((unlisten) => unlisten());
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
    const h = String(Math.floor(seconds / 3600)).padStart(2, "0");
    const m = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
    const s = String(seconds % 60).padStart(2, "0");
    return `${h}:${m}:${s}`;
  };

  const formatBytes = (bytes?: number | null) => {
    if (!bytes || bytes <= 0) {
      return "0 B";
    }

    const units = ["B", "KB", "MB", "GB", "TB"];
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
      return "No sessions yet";
    }

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "No sessions yet";
    }

    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  };

  const getMeetingDurationMs = (
    meeting: Pick<RecordingListItem, "startTime" | "endTime" | "status">,
  ) => {
    const start = new Date(meeting.startTime).getTime();
    const end = meeting.endTime ? new Date(meeting.endTime).getTime() : null;

    if (Number.isNaN(start)) {
      return 0;
    }

    if (end && !Number.isNaN(end)) {
      return Math.max(0, end - start);
    }

    if (meeting.status === "active") {
      return Math.max(0, Date.now() - start);
    }

    return 0;
  };

  const formatDurationLabel = (durationMs: number) => {
    if (durationMs <= 0) {
      return "0 mins";
    }

    const totalMinutes = Math.max(1, Math.round(durationMs / 60000));
    if (totalMinutes < 60) {
      return `${totalMinutes} mins`;
    }

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    if (minutes === 0) {
      return `${hours} hr${hours === 1 ? "" : "s"}`;
    }

    return `${hours} hr ${minutes} min`;
  };

  const formatShortDuration = (
    meeting: Pick<RecordingListItem, "startTime" | "endTime" | "status">,
  ) => formatDurationLabel(getMeetingDurationMs(meeting));

  useEffect(() => {
    if (authViewState !== "authenticated") {
      return;
    }

    void loadSettingsWorkspace();
    void loadBillingWorkspace();
  }, [authViewState]);

  useEffect(() => {
    if (authViewState !== "authenticated") {
      return;
    }

    const handleWindowFocus = () => {
      void loadBillingWorkspace();
    };

    window.addEventListener("focus", handleWindowFocus);
    return () => window.removeEventListener("focus", handleWindowFocus);
  }, [authViewState]);

  useEffect(() => {
    if (
      authViewState === "authenticated" &&
      (currentView === "meetings" || currentView === "settings")
    ) {
      void loadRecordingDashboard();
    }
  }, [authViewState, currentView]);

  useEffect(() => {
    if (authViewState !== "authenticated") {
      return;
    }

    const unlistenPromise = listen("meetings_changed", () => {
      if (currentView === "meetings" || currentView === "settings") {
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

    const unlistenPromise = listen<LiveTranscriptPayload>(
      "live_transcript_update",
      (event) => {
        const payload = event.payload;
        if (!isActive || !payload || payload.meeting_id !== meetingId) {
          return;
        }

        const nextParticipantId = payload.participant_id || payload.speaker_id;
        const nextLabel = payload.speaker_label || payload.speaker_id;

        setLiveParticipants((prev) => {
          if (
            prev.some((participant) => participant.id === nextParticipantId)
          ) {
            return prev.map((participant) =>
              participant.id === nextParticipantId
                ? { ...participant, label: nextLabel }
                : participant,
            );
          }

          return [...prev, { id: nextParticipantId, label: nextLabel }];
        });
      },
    );

    const renameUnlistenPromise = listen<ParticipantRenamePayload>(
      "participants_changed",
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
        deepgramConfigured,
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
        invoke<boolean>("has_api_key", { provider: "deepgram" }).catch(
          () => false,
        ),
        Promise.all(
          AI_PROVIDER_DEFINITIONS.map(
            async (provider) =>
              [
                provider.id,
                (await invoke<string | null>("get_app_preference", {
                  key: `ai_provider_model_${provider.id}`,
                })) ?? provider.defaultModel,
              ] as const,
          ),
        ),
        invoke<string | null>("get_app_preference", {
          key: "ai_fallback_provider",
        }),
        invoke<string | null>("get_app_preference", {
          key: "ai_model_live_intelligence",
        }),
        invoke<string | null>("get_app_preference", {
          key: "ai_model_final_summary",
        }),
        invoke<string | null>("get_app_preference", {
          key: "ai_model_action_items",
        }),
        invoke<string | null>("get_app_preference", {
          key: "ai_model_email_drafts",
        }),
        invoke<string | null>("get_app_preference", {
          key: "recording_default_tag",
        }),
        invoke<string | null>("get_app_preference", {
          key: "recording_default_auto_open_review",
        }),
        invoke<string | null>("get_app_preference", {
          key: "recording_default_auto_sync_notion",
        }),
        invoke<string | null>("get_app_preference", { key: "ai_gateway_url" }),
        invoke<AiPipelinePolicy>("get_ai_pipeline_policy").catch(
          () => null as unknown as AiPipelinePolicy,
        ),
        invoke<IntegrationStatus[]>("get_integration_status").catch(() => []),
      ]);

      const nextProviderModels = { ...DEFAULT_PROVIDER_MODELS };
      for (const [providerId, model] of providerModelPairs) {
        nextProviderModels[providerId] = model;
      }

      setProviderModels(nextProviderModels);
      setDeepgramKeyConfigured(deepgramConfigured);
      setDeepgramKeyDraft("");
      setApiKeyReady(deepgramConfigured);

      if (
        nextFallbackProvider &&
        AI_PROVIDER_DEFINITIONS.some(
          (provider) => provider.id === nextFallbackProvider,
        )
      ) {
        setFallbackProvider(nextFallbackProvider as AiProviderId);
      } else {
        setFallbackProvider("openrouter");
      }

      setModelRouting({
        liveIntelligence:
          nextLiveIntelligence || DEFAULT_MODEL_ROUTING.liveIntelligence,
        finalSummary: nextFinalSummary || DEFAULT_MODEL_ROUTING.finalSummary,
        actionItems: nextActionItems || DEFAULT_MODEL_ROUTING.actionItems,
        emailDrafts: nextEmailDrafts || DEFAULT_MODEL_ROUTING.emailDrafts,
      });

      setRecordingDefaults({
        defaultTag: nextDefaultTag || DEFAULT_RECORDING_DEFAULTS.defaultTag,
        autoOpenReview:
          nextAutoOpenReview == null
            ? DEFAULT_RECORDING_DEFAULTS.autoOpenReview
            : nextAutoOpenReview === "true",
        autoSyncToNotion:
          nextAutoSyncToNotion == null
            ? DEFAULT_RECORDING_DEFAULTS.autoSyncToNotion
            : nextAutoSyncToNotion === "true",
      });
      setAiGatewayUrl(nextAiGatewayUrl || "http://127.0.0.1:8787");
      setAiPipelinePolicy(nextAiPipelinePolicy || null);
      setAiPipelineError(null);
      setNotionConnected(
        Boolean(
          integrationStatuses.find((status) => status.provider === "notion")
            ?.connected,
        ),
      );
      setGoogleConnected(
        Boolean(
          integrationStatuses.find(
            (status) => status.provider === "google_calendar",
          )?.connected,
        ),
      );
    } catch (error) {
      console.error("[Settings] Failed to load AI workspace:", error);
      setAiPipelinePolicy(null);
      setAiPipelineError(String(error));
    }
  };

  const refreshAiPipelinePolicy = async (showToast = false) => {
    try {
      const policy = await invoke<AiPipelinePolicy>("get_ai_pipeline_policy");
      setAiPipelinePolicy(policy);
      setAiPipelineError(null);
      if (showToast) {
        toast.success("AI pipeline is connected");
      }
    } catch (error) {
      const message = String(error);
      setAiPipelinePolicy(null);
      setAiPipelineError(message);
      if (showToast) {
        toast.error(`AI pipeline test failed: ${message}`);
      }
    }
  };

  const refreshDeepgramKeyStatus = async () => {
    const configured = await invoke<boolean>("has_api_key", {
      provider: "deepgram",
    });
    setDeepgramKeyConfigured(configured);
    setApiKeyReady(configured);
    return configured;
  };

  const saveSettingsWorkspace = async () => {
    try {
      setIsSavingSettings(true);

      await Promise.all([
        ...AI_PROVIDER_DEFINITIONS.map((provider) =>
          invoke("set_app_preference", {
            key: `ai_provider_model_${provider.id}`,
            value: providerModels[provider.id] ?? provider.defaultModel,
          }),
        ),
        invoke("set_app_preference", {
          key: "ai_fallback_provider",
          value: fallbackProvider,
        }),
        invoke("set_app_preference", {
          key: "ai_model_live_intelligence",
          value: modelRouting.liveIntelligence,
        }),
        invoke("set_app_preference", {
          key: "ai_model_final_summary",
          value: modelRouting.finalSummary,
        }),
        invoke("set_app_preference", {
          key: "ai_model_action_items",
          value: modelRouting.actionItems,
        }),
        invoke("set_app_preference", {
          key: "ai_model_email_drafts",
          value: modelRouting.emailDrafts,
        }),
        invoke("set_app_preference", {
          key: "recording_default_tag",
          value: recordingDefaults.defaultTag,
        }),
        invoke("set_app_preference", {
          key: "recording_default_auto_open_review",
          value: String(recordingDefaults.autoOpenReview),
        }),
        invoke("set_app_preference", {
          key: "recording_default_auto_sync_notion",
          value: String(recordingDefaults.autoSyncToNotion),
        }),
        invoke("set_app_preference", {
          key: "ai_gateway_url",
          value: aiGatewayUrl.trim() || "http://127.0.0.1:8787",
        }),
      ]);

      setApiKeyReady(deepgramKeyConfigured);
      setAutoSyncToNotion(recordingDefaults.autoSyncToNotion);
      if (recordingDefaults.defaultTag.trim()) {
        setSelectedSessionTag(recordingDefaults.defaultTag.trim());
      }
      await refreshAiPipelinePolicy(false);
      toast.success("Settings saved");
    } catch (error) {
      toast.error(`Failed to save settings: ${error}`);
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleSaveDeepgramKey = async () => {
    const trimmed = deepgramKeyDraft.trim();
    if (!trimmed) {
      toast.warning("Enter a Deepgram API key to save.");
      return;
    }

    try {
      setIsUpdatingDeepgramKey(true);
      await invoke("set_api_key", { provider: "deepgram", key: trimmed });
      setDeepgramKeyDraft("");
      await refreshDeepgramKeyStatus();
      toast.success("Deepgram key stored securely on this device");
    } catch (error) {
      toast.error(`Failed to save Deepgram key: ${error}`);
    } finally {
      setIsUpdatingDeepgramKey(false);
    }
  };

  const handleClearDeepgramKey = async () => {
    try {
      setIsUpdatingDeepgramKey(true);
      await invoke("clear_api_key", { provider: "deepgram" });
      setDeepgramKeyDraft("");
      await refreshDeepgramKeyStatus();
      toast.success("Deepgram key removed from this device");
    } catch (error) {
      toast.error(`Failed to remove Deepgram key: ${error}`);
    } finally {
      setIsUpdatingDeepgramKey(false);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    try {
      setAuthLoading(true);
      setAuthGateHint(null);
      const status = await invoke<AuthStatus>("sign_in_with_password", {
        email,
        password,
      });
      setAuthStatus(status);
      setAuthViewState("authenticated");
      await loadAuthSessionHealth();
      await loadBillingWorkspace();
    } catch (error) {
      const message = `${error}`;
      if (message.toLowerCase().includes("verify your email")) {
        pushAuthGateHint({
          mode: "sign_in",
          email,
          message:
            "Verify your email before signing in. You can resend the verification email from this screen.",
          tone: "warning",
        });
      }
      toast.error(message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailSignUp = async (
    name: string,
    email: string,
    password: string,
  ) => {
    try {
      setAuthLoading(true);
      return await invoke<{
        verificationRequired: boolean;
        email: string;
        message: string;
      }>("sign_up_with_password", { name, email, password });
    } catch (error) {
      toast.error(`${error}`);
      throw error;
    } finally {
      setAuthLoading(false);
    }
  };

  const handlePasswordResetRequest = async (email: string) => {
    try {
      setAuthLoading(true);
      return await invoke<AuthActionResult>("request_password_reset", {
        email,
      });
    } catch (error) {
      toast.error(`${error}`);
      throw error;
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResendVerification = async (email: string) => {
    try {
      setAuthLoading(true);
      return await invoke<AuthActionResult>("resend_verification_email", {
        email,
      });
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
      await invoke("start_google_sign_in");
      toast.info("Continue the Google sign-in flow in your browser.");
    } catch (error) {
      setAuthLoading(false);
      toast.error(`${error}`);
    }
  };

  const handleSignOut = async (options?: {
    silentToast?: boolean;
    prefillEmail?: string | null;
    message?: string;
  }) => {
    try {
      if (options?.prefillEmail || options?.message) {
        pushAuthGateHint({
          mode: "sign_in",
          email: options.prefillEmail ?? undefined,
          message: options.message,
          tone: options?.message ? "warning" : "info",
        });
      } else {
        setAuthGateHint(null);
      }

      await invoke("sign_out");
      setBillingStatus(null);
      setEntitlementSnapshot(null);
      if (!options?.silentToast) {
        toast.info("Signed out");
      }
    } catch (error) {
      toast.error(`${error}`);
    }
  };

  const handleRefreshCurrentSession = async () => {
    try {
      setAuthLoading(true);
      const status = await invoke<AuthStatus>("refresh_auth_session");
      setAuthStatus(status);
      setAuthViewState(status.authenticated ? "authenticated" : "signed_out");
      await loadAuthSessionHealth();
      await loadBillingWorkspace();
      toast.success("Session refreshed");
    } catch (error) {
      await loadAuthSessionHealth();
      toast.error(`${error}`);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRefreshEntitlements = async () => {
    try {
      setIsEntitlementRefreshing(true);
      const snapshot = await invoke<EntitlementSnapshot>(
        "refresh_entitlements",
      );
      setEntitlementSnapshot(snapshot);
      await loadAuthSessionHealth();
      await loadBillingWorkspace();
      toast.success("Website plan and entitlements refreshed");
    } catch (error) {
      await loadAuthSessionHealth();
      await loadBillingWorkspace();
      toast.error(`${error}`);
    } finally {
      setIsEntitlementRefreshing(false);
    }
  };

  const handleOpenWebsiteBilling = async (
    section: "billing" | "account" = "billing",
  ) => {
    try {
      await invoke("open_website_billing_page", {
        section: section === "account" ? "account" : null,
      });
    } catch (error) {
      toast.error(`${error}`);
    }
  };

  const findNotionPageTitle = (pageId: string) =>
    availableNotionPages.find((page) => page.id === pageId)?.title ?? "";

  const loadRecordingDashboard = async () => {
    try {
      setIsDashboardLoading(true);
      const [stats, meetings, statuses] = await Promise.all([
        invoke<RecordingDashboardStats>("get_recording_dashboard_stats"),
        invoke<RecordingListItem[]>("get_all_meetings"),
        invoke<IntegrationStatus[]>("get_integration_status"),
      ]);

      setDashboardStats(stats);
      setDashboardSessions(meetings);
      setNotionConnected(
        Boolean(
          statuses.find((status) => status.provider === "notion")?.connected,
        ),
      );
      setGoogleConnected(
        Boolean(
          statuses.find((status) => status.provider === "google_calendar")
            ?.connected,
        ),
      );
    } catch (error) {
      console.error("[RecordingDashboard] Failed to load:", error);
      setDashboardStats(null);
      setDashboardSessions([]);
    } finally {
      setIsDashboardLoading(false);
    }
  };

  const openSessionLauncher = async (
    preset?: Partial<SessionTemplatePreset>,
  ) => {
    const defaultTitle = `Meeting - ${new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })}`;

    setSessionTitleDraft(preset?.title || defaultTitle);
    setSelectedSessionTag(preset?.tag || recordingDefaults.defaultTag || "");
    setCustomSessionTag("");
    setSessionMode(preset?.mode || "record_existing");
    setAutoSyncToNotion(recordingDefaults.autoSyncToNotion);
    setSelectedLinkedMeetingIds([]);
    setLinkedMeetingSearch("");
    setSessionLauncherOpen(true);
    setIsLoadingSessionOptions(true);

    try {
      const [statuses, destinations, notionConfig, meetings] =
        await Promise.all([
          invoke<IntegrationStatus[]>("get_integration_status"),
          invoke<NotionDestination[]>("list_notion_destinations").catch(
            () => [],
          ),
          invoke<NotionConfig>("get_notion_config").catch(
            () => ({}) as NotionConfig,
          ),
          invoke<RecordingListItem[]>("get_all_meetings").catch(() => []),
        ]);

      const notionStatus = statuses.find(
        (status) => status.provider === "notion",
      );
      const googleStatus = statuses.find(
        (status) => status.provider === "google_calendar",
      );
      const notionPages = destinations.filter(
        (destination) => destination.kind === "page",
      );
      const configuredPageId = notionConfig.parentPageId?.trim() ?? "";
      const resolvedPageId = notionPages.some(
        (page) => page.id === configuredPageId,
      )
        ? configuredPageId
        : notionPages.length === 1
          ? notionPages[0].id
          : "";

      setNotionConnected(Boolean(notionStatus?.connected));
      setGoogleConnected(Boolean(googleStatus?.connected));
      setAvailableNotionPages(notionPages);
      setSessionMeetingOptions(
        meetings.filter((meeting) => meeting.status !== "active"),
      );
      setSelectedNotionPageId(resolvedPageId);
      setSelectedNotionPageTitle(
        resolvedPageId
          ? (notionPages.find((page) => page.id === resolvedPageId)?.title ??
              "")
          : "",
      );
    } catch (error) {
      setNotionConnected(false);
      setGoogleConnected(false);
      setAvailableNotionPages([]);
      setSessionMeetingOptions([]);
      setSelectedNotionPageId("");
      setSelectedNotionPageTitle("");
      toast.error(`Failed to load session options: ${error}`);
    } finally {
      setIsLoadingSessionOptions(false);
    }
  };

  const startMeeting = async () => {
    if (!apiKeyReady) {
      toast.warning(
        "Live transcription needs a Deepgram API key. Add it in Settings; it will be stored securely on this device.",
      );
      return;
    }

    const title =
      sessionTitleDraft.trim() ||
      `Meeting - ${new Date().toLocaleTimeString()}`;
    const tags = [selectedSessionTag.trim(), customSessionTag.trim()].filter(
      (tag, index, items) => !!tag && items.indexOf(tag) === index,
    );
    let createdMeetingId: string | null = null;

    if (sessionMode === "instant_google_meet" && !googleConnected) {
      toast.error(
        "Connect Google Calendar before starting an instant Google Meet session.",
      );
      return;
    }

    try {
      setIsPreparingSession(true);
      const id = crypto.randomUUID();
      let meetLaunchUrl: string | null = null;

      await invoke("create_meeting", {
        id,
        title,
        sourceType:
          sessionMode === "instant_google_meet"
            ? "google_meet"
            : sessionMode === "quick_local_notes"
              ? "quick_notes"
              : "browser_tab",
      });
      createdMeetingId = id;

      if (tags.length > 0) {
        await invoke("update_meeting_tags", { meetingId: id, tags });
      }

      if (selectedLinkedMeetingIds.length > 0) {
        await invoke("set_meeting_context_links", {
          meetingId: id,
          linkedMeetingIds: selectedLinkedMeetingIds,
        });
      }

      if (sessionMode === "instant_google_meet") {
        const now = new Date();
        const end = new Date(now.getTime() + 30 * 60 * 1000);
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const calendarId =
          (
            (await invoke<string | null>("get_google_calendar_id").catch(
              () => null,
            )) || "primary"
          ).trim() || "primary";
        const result = await invoke<GoogleMeetLaunchResult>(
          "create_google_meet_event",
          {
            calendarId,
            title,
            description: tags.length ? `Tags: ${tags.join(", ")}` : "",
            startDatetime: now.toISOString(),
            endDatetime: end.toISOString(),
            timeZone,
            attendees: null,
          },
        );

        meetLaunchUrl =
          result.externalMeetUrl || result.externalEventUrl || null;
        if (meetLaunchUrl) {
          await invoke("open_external_url", { url: meetLaunchUrl });
        }
      }

      await invoke("start_audio_capture_to_disk", { meetingId: id });

      setMeetingId(id);
      setMeetingTitle(title);
      setLiveParticipants([]);
      setActiveSessionMeta({
        mode: sessionMode,
        tags,
        notionParentPageId: selectedNotionPageId || null,
        notionParentPageTitle: selectedNotionPageTitle || null,
        autoSyncToNotion: Boolean(
          autoSyncToNotion &&
          notionConnected &&
          entitlementSnapshot?.notionExport.allowed !== false &&
          selectedNotionPageId &&
          selectedNotionPageTitle,
        ),
        launchUrl: meetLaunchUrl,
      });
      setIsRecording(true);
      setSessionLauncherOpen(false);
      toast.success(
        sessionMode === "instant_google_meet"
          ? "Instant Google Meet launched and local recording started"
          : "Meeting session started",
      );
    } catch (error) {
      if (createdMeetingId) {
        try {
          await invoke("delete_meeting_permanently", {
            meetingId: createdMeetingId,
          });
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
      await invoke("stop_audio_capture_to_disk");
      setIsRecording(false);

      if (meetingId) {
        try {
          await invoke("end_meeting", { meetingId });
        } catch (_) {}

        const aiAnalysisAllowed =
          entitlementSnapshot?.aiAnalysis.allowed ?? true;
        const notionExportAllowed =
          entitlementSnapshot?.notionExport.allowed ?? true;

        if (aiAnalysisAllowed) {
          try {
            await invoke("queue_post_meeting_analysis", { meetingId });
            toast.success("Post-meeting AI analysis queued");
          } catch (error) {
            toast.error(
              `Meeting ended, but AI analysis could not be queued: ${error}`,
            );
          }
        } else {
          toast.info(
            entitlementSnapshot?.aiAnalysis.userMessage ||
              "Meeting ended. Your transcript is saved locally. Upgrade on the website to unlock AI review.",
          );
        }

        if (
          notionExportAllowed &&
          activeSessionMeta?.autoSyncToNotion &&
          activeSessionMeta.notionParentPageId &&
          activeSessionMeta.notionParentPageTitle
        ) {
          try {
            await invoke("export_to_notion", {
              meetingId,
              parentPageId: activeSessionMeta.notionParentPageId,
              parentPageTitle: activeSessionMeta.notionParentPageTitle,
              pageTitle: null,
            });
            toast.success("Meeting synced to Notion automatically");
          } catch (error) {
            toast.error(`Meeting ended, but Notion sync failed: ${error}`);
          }
        } else if (
          !notionExportAllowed &&
          activeSessionMeta?.autoSyncToNotion &&
          activeSessionMeta.notionParentPageId &&
          activeSessionMeta.notionParentPageTitle
        ) {
          toast.info(
            entitlementSnapshot?.notionExport.userMessage ||
              "Automatic Notion sync is available on paid website plans. Your local archive is still saved.",
          );
        }

        setCurrentView("meetings");
        if (aiAnalysisAllowed) {
          toast.info("Meeting ended. AI is summarizing it in the background.");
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
      await invoke("add_manual_highlight", {
        meetingId,
        content: `Manual highlight at ${new Date().toLocaleTimeString()}`,
      });
      toast.success("Highlight added");
    } catch (error) {
      toast.error(`Error: ${error}`);
    }
  };

  useEffect(() => {
    const trayActionPromise = listen<TrayActionPayload>(
      "tray_action",
      async (event) => {
        const action = event.payload?.action;
        if (!action) {
          return;
        }

        if (action === "open_settings") {
          openSettingsWorkspace();
          return;
        }

        if (action === "open_google") {
          setCurrentView("google");
          return;
        }

        if (action === "open_notion") {
          openNotionWorkspace();
          return;
        }

        if (action === "open_review_latest") {
          if (authViewState !== "authenticated") {
            toast.info("Sign in to open meeting review from the tray.");
            return;
          }

          try {
            const meetings =
              await invoke<RecordingListItem[]>("get_all_meetings");
            if (meetings.length > 0) {
              handleNavigateToReview(meetings[0].id);
            } else {
              setCurrentView("home");
              toast.info("No meetings available yet.");
            }
          } catch (error) {
            toast.error(`Failed to load meetings: ${error}`);
          }
          return;
        }

        if (
          action === "start_session" ||
          action === "start_instant_google_meet"
        ) {
          if (authViewState !== "authenticated") {
            toast.info("Sign in to start a session from the tray.");
            return;
          }

          setCurrentView("meetings");

          if (isRecording) {
            toast.info("A meeting is already recording.");
            return;
          }

          if (action === "start_instant_google_meet") {
            await openSessionLauncher({
              mode: "instant_google_meet",
              title: "Instant Google Meet",
              tag: recordingDefaults.defaultTag,
            });
            return;
          }

          await openSessionLauncher();
        }
      },
    );

    return () => {
      void trayActionPromise.then((unlisten) => unlisten());
    };
  }, [authViewState, isRecording, recordingDefaults.defaultTag]);

  const handleNavigate = (view: string) => {
    if (view === "review" && reviewMeetingId) {
      setCurrentView("review");
      return;
    }

    setCurrentView(view);
    if (view !== "review") {
      setReviewMeetingId(null);
    }
  };

  const handleNavigateToReview = (nextMeetingId: string) => {
    setReviewMeetingId(nextMeetingId);
    setCurrentView("review");
  };

  const openNotionWorkspace = () => {
    setCurrentView("notion");
  };

  const openSettingsWorkspace = () => {
    setCurrentView("settings");
  };

  const sessionLabel =
    meetingTitle || (meetingId ? "Active Meeting" : "No Active Meeting");
  const currentSessionTags = activeSessionMeta?.tags ?? [];
  const normalizedDashboardQuery = dashboardSearchQuery.trim().toLowerCase();
  const normalizedLinkedMeetingQuery = linkedMeetingSearch.trim().toLowerCase();
  const linkedMeetingOptions = sessionMeetingOptions.filter((meeting) => {
    if (selectedLinkedMeetingIds.includes(meeting.id)) {
      return false;
    }

    if (!normalizedLinkedMeetingQuery) {
      return true;
    }

    return (
      meeting.title.toLowerCase().includes(normalizedLinkedMeetingQuery) ||
      (meeting.summary ?? "")
        .toLowerCase()
        .includes(normalizedLinkedMeetingQuery)
    );
  });
  const filteredDashboardSessions = dashboardSessions.filter((session) => {
    if (!normalizedDashboardQuery) {
      return true;
    }

    return (
      session.title.toLowerCase().includes(normalizedDashboardQuery) ||
      (session.summary ?? "").toLowerCase().includes(normalizedDashboardQuery)
    );
  });

  const renderContent = () => {
    if (currentView === "review" && reviewMeetingId) {
      return (
        <ReviewView
          meetingId={reviewMeetingId}
          uiMode="simple"
          entitlementSnapshot={entitlementSnapshot}
          onOpenBillingWebsite={() => void handleOpenWebsiteBilling("billing")}
          onRefreshEntitlements={() => void handleRefreshEntitlements()}
          onBack={() => {
            setCurrentView("meetings");
            setReviewMeetingId(null);
          }}
        />
      );
    }

    if (currentView === "home") {
      return (
        <HomeView
          onNavigateToReview={handleNavigateToReview}
          variant="home"
          onStartSession={() => void openSessionLauncher()}
          onOpenGoogle={() => setCurrentView("google")}
          onOpenNotion={() => setCurrentView("notion")}
          onOpenSettings={() => setCurrentView("settings")}
          googleConnected={googleConnected}
          notionConnected={notionConnected}
          aiReady={
            Boolean(aiPipelinePolicy) &&
            aiPipelinePolicy?.gateway_status !== "missing_openai_key"
          }
          accountProfile={accountProfile}
        />
      );
    }

    if (currentView === "integrations") {
      return (
        <IntegrationsView
          onOpenGoogle={() => setCurrentView("google")}
          onOpenNotion={() => setCurrentView("notion")}
        />
      );
    }

    if (currentView === "google") {
      return (
        <GoogleView
          onNavigateToIntegrations={() => setCurrentView("integrations")}
        />
      );
    }

    if (currentView === "notion") {
      return (
        <NotionView
          onNavigateToIntegrations={() => setCurrentView("integrations")}
        />
      );
    }

    if (currentView === "meetings" && !isRecording) {
      return (
        <HomeView
          onNavigateToReview={handleNavigateToReview}
          variant="recordings"
          onGoogleSignIn={handleGoogleAuth}
          onStartSession={() => void openSessionLauncher()}
          onOpenGoogle={() => setCurrentView("google")}
          googleConnected={googleConnected}
          notionConnected={notionConnected}
          aiReady={
            Boolean(aiPipelinePolicy) &&
            aiPipelinePolicy?.gateway_status !== "missing_openai_key"
          }
          accountProfile={accountProfile}
        />
      );
    }

    if (currentView === "settings") {
      const aiPipelineReady =
        Boolean(aiPipelinePolicy) &&
        aiPipelinePolicy?.gateway_status !== "missing_openai_key";

      return (
        <ScrollArea className="h-full">
          <div className="relative mx-auto max-w-[1280px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
            >
              <h1 className="text-3xl font-bold tracking-tight text-white">
                Settings
              </h1>
              <p className="mt-1.5 text-sm text-zinc-500">
                Manage your AI workspace, connected apps, recording defaults,
                and privacy controls.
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
                        <p className="mt-1 text-xs text-zinc-600">
                          OpenAI runs through your gateway. Deepgram transcription
                          and any BYO provider keys are stored securely on this
                          device.
                        </p>
                    </div>
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Gateway Status
                      </p>
                      <p className="mt-3 text-lg font-semibold text-white">
                        {aiPipelineReady ? "Connected" : "Needs attention"}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        {aiPipelineError ||
                          "Desktop connects to your secure OpenAI gateway instead of storing the key locally."}
                      </p>
                    </div>
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Chat Models
                      </p>
                      <p className="mt-3 text-lg font-semibold text-white">
                        {aiPipelinePolicy?.allowed_chat_models.length || 0}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        {(aiPipelinePolicy?.allowed_chat_models || []).join(
                          ", ",
                        ) || "Waiting for gateway policy"}
                      </p>
                    </div>
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Memory
                      </p>
                      <p className="mt-3 text-lg font-semibold text-white">
                        {aiPipelinePolicy?.memory_enabled
                          ? "Review memory"
                          : "Post-meeting only"}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        {aiPipelinePolicy?.memory_enabled
                          ? `Embeddings use ${aiPipelinePolicy.embedding_model || aiPipelinePolicy.allowed_embedding_models?.[0] || "text-embedding-3-small"} with ${aiPipelinePolicy.backfill_mode || "progressive"} backfill on the ${aiPipelinePolicy.memory_ui_surface || "review"} surface.`
                          : "Final summaries, executive bullets, decisions, action items, risks, follow-ups, and AI email drafts are generated after the meeting ends to keep runtime cost controlled."}
                      </p>
                    </div>
                  </div>
                  <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                    <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                      Pipeline Summary
                    </p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-3">
                        <p className="text-sm font-medium text-white">
                          Regeneration
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          {(
                            aiPipelinePolicy?.allowed_regenerate_targets || [
                              "summary",
                              "action_items",
                              "email_draft",
                              "all",
                            ]
                          )
                            .map((target) =>
                              target === "all"
                                ? "Full rerun"
                                : target.replace("_", " "),
                            )
                            .join(", ")}
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-3">
                        <p className="text-sm font-medium text-white">
                          Failure behavior
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          {aiPipelinePolicy?.partial_output_behavior ===
                          "preserve"
                            ? "Preserve partial output"
                            : "Policy pending"}
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-3">
                        <p className="text-sm font-medium text-white">
                          Cache policy
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          Reuses unchanged meeting results to avoid duplicate
                          spend.
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-3">
                        <p className="text-sm font-medium text-white">
                          Cost visibility
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          Approximate meeting-level cost only, without raw token
                          math.
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2 text-[11px] text-zinc-500">
                      <span className="rounded-full border border-white/[0.08] px-2 py-1">
                        Extraction{" "}
                        {aiPipelinePolicy?.default_extraction_model ||
                          (aiPipelinePolicy?.allowed_chat_models || [])[0] ||
                          "gpt-4o-mini"}
                      </span>
                      <span className="rounded-full border border-white/[0.08] px-2 py-1">
                        Synthesis{" "}
                        {[
                          aiPipelinePolicy?.default_synthesis_model ||
                            "gpt-4o-mini",
                          aiPipelinePolicy?.escalation_model || "gpt-4o",
                        ].join(" -> ")}
                      </span>
                      <span className="rounded-full border border-white/[0.08] px-2 py-1">
                        Embeddings{" "}
                        {aiPipelinePolicy?.embedding_model ||
                          aiPipelinePolicy?.allowed_embedding_models?.[0] ||
                          "text-embedding-3-small"}
                      </span>
                      <span className="rounded-full border border-white/[0.08] px-2 py-1">
                        Backfill{" "}
                        {aiPipelinePolicy?.backfill_mode || "progressive"}
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Shield className="h-4 w-4 text-zinc-400" /> Integration
                    Health
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {[
                    {
                      label: "Deepgram",
                      value: apiKeyReady
                        ? "Stored securely and ready for transcription"
                        : "Needs a Deepgram API key",
                      ready: apiKeyReady,
                    },
                    {
                      label: "Notion",
                      value: notionConnected ? "Connected" : "Not connected",
                      ready: notionConnected,
                    },
                    {
                      label: "Google Meet",
                      value: googleConnected ? "Connected" : "Not connected",
                      ready: googleConnected,
                    },
                    {
                      label: "Audio Input",
                      value:
                        dashboardStats?.audioInputDevice || "Not configured",
                      ready: Boolean(dashboardStats?.audioInputDevice),
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3"
                    >
                      <div>
                        <p className="text-sm font-medium text-white">
                          {item.label}
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          {item.value}
                        </p>
                      </div>
                      <Badge
                        className={
                          item.ready
                            ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-300"
                            : "border-amber-500/20 bg-amber-500/10 text-amber-200"
                        }
                      >
                        {item.ready ? "Ready" : "Attention"}
                      </Badge>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.18 }}
            >
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Mic className="h-4 w-4 text-zinc-400" /> Deepgram
                    Transcription
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="brand-subcard flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                    <div>
                      <p className="text-sm font-semibold text-white">
                        {deepgramKeyConfigured
                          ? "Configured and stored securely on this device"
                          : "Not configured yet"}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        Live transcription uses your Deepgram key locally, but
                        the key itself is kept in secure OS storage instead of
                        config files.
                      </p>
                    </div>
                    <Badge
                      className={
                        deepgramKeyConfigured
                          ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-300"
                          : "border-amber-500/20 bg-amber-500/10 text-amber-200"
                      }
                    >
                      {deepgramKeyConfigured
                        ? "Securely stored"
                        : "Action needed"}
                    </Badge>
                  </div>

                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-zinc-400">
                      Deepgram API Key
                    </Label>
                    <Input
                      type="password"
                      value={deepgramKeyDraft}
                      onChange={(event) =>
                        setDeepgramKeyDraft(event.target.value)
                      }
                      placeholder={
                        deepgramKeyConfigured
                          ? "Enter a new Deepgram key to replace the current one"
                          : "Enter your Deepgram API key"
                      }
                      className="h-11 border-white/[0.06] bg-zinc-950 text-sm text-zinc-300"
                    />
                    <p className="text-xs text-zinc-600">
                      {deepgramKeyConfigured
                        ? "Leave the field blank unless you want to rotate the stored key."
                        : "The key is required before you can start a recording with live transcription."}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <Button
                      onClick={() => void handleSaveDeepgramKey()}
                      disabled={
                        isUpdatingDeepgramKey || !deepgramKeyDraft.trim()
                      }
                      className="cursor-pointer bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                    >
                      {isUpdatingDeepgramKey
                        ? "Saving..."
                        : deepgramKeyConfigured
                          ? "Replace Key"
                          : "Save Key"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => void handleClearDeepgramKey()}
                      disabled={isUpdatingDeepgramKey || !deepgramKeyConfigured}
                      className="cursor-pointer border-white/[0.06] text-zinc-300 hover:bg-white/[0.04] hover:text-white disabled:opacity-60"
                    >
                      Remove Key
                    </Button>
                  </div>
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
                    <KeyRound className="h-4 w-4 text-zinc-400" /> Managed AI
                    Access
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="brand-subcard flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                    <div>
                      <p className="text-sm font-semibold text-white">
                        Website-managed product path
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        Billing, plan upgrades, and entitlement changes now
                        happen on your website account. The desktop app reflects
                        that state here.
                      </p>
                    </div>
                    <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-300">
                      {billingStatus?.billingSource === "website_managed"
                        ? "Website-managed"
                        : "Sync pending"}
                    </Badge>
                  </div>

                  <div className="grid gap-4 xl:grid-cols-3">
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Current Plan
                      </p>
                      <p className="mt-3 text-2xl font-semibold text-white">
                        {(
                          billingStatus?.planTier ||
                          accountProfile?.planTier ||
                          "free"
                        ).toUpperCase()}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        Upgrades and renewals are controlled from your website
                        account.
                      </p>
                    </div>
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Billing Status
                      </p>
                      <p className="mt-3 text-lg font-semibold text-white">
                        {(billingStatus?.billingStatus || "free").replace(
                          /_/g,
                          " ",
                        )}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        {billingStatus?.renewalAt
                          ? `Renews ${new Date(billingStatus.renewalAt).toLocaleString()}`
                          : "Renewal date will appear after the website account syncs a paid plan."}
                      </p>
                    </div>
                    <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Entitlement Sync
                      </p>
                      <p className="mt-3 text-lg font-semibold text-white">
                        {entitlementSnapshot?.stale
                          ? "Needs refresh"
                          : "Up to date"}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        {billingStatus?.lastEntitlementSyncAt
                          ? `Last synced ${new Date(billingStatus.lastEntitlementSyncAt).toLocaleString()}`
                          : "Refresh after upgrading on the website to unlock paid desktop features."}
                      </p>
                    </div>
                  </div>

                  <div className="brand-subcard rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                    <p className="text-sm font-semibold text-white">
                      Managed access notes
                    </p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-3">
                        <p className="text-sm font-medium text-white">
                          AI analysis
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          {entitlementSnapshot?.aiAnalysis.userMessage ||
                            "Post-meeting AI analysis is enabled once the website account has the right plan."}
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-3">
                        <p className="text-sm font-medium text-white">
                          Exports & integrations
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          Notion, email, PDF, and advanced sync actions now
                          follow your website entitlement state instead of local
                          provider setup.
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-3">
                      <Button
                        variant="outline"
                        onClick={() => void handleOpenWebsiteBilling("billing")}
                        className="cursor-pointer border-white/[0.06] text-zinc-300 hover:bg-white/[0.04] hover:text-white"
                      >
                        Upgrade On Website
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => void handleOpenWebsiteBilling("account")}
                        className="cursor-pointer text-zinc-400 hover:text-white"
                      >
                        Manage Account On Website
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => void handleRefreshEntitlements()}
                        disabled={isEntitlementRefreshing}
                        className="cursor-pointer text-zinc-400 hover:text-white"
                      >
                        {isEntitlementRefreshing
                          ? "Refreshing..."
                          : "Refresh Entitlements"}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.24 }}
              className="grid grid-cols-1 gap-6"
            >
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Mic className="h-4 w-4 text-zinc-400" /> Recording Defaults
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-zinc-400">
                      Default Meeting Tag
                    </Label>
                    <Select
                      value={recordingDefaults.defaultTag}
                      onValueChange={(value) =>
                        setRecordingDefaults((prev) => ({
                          ...prev,
                          defaultTag:
                            value || DEFAULT_RECORDING_DEFAULTS.defaultTag,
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
                      <p className="text-sm font-medium text-white">
                        Open Review After Meeting
                      </p>
                      <p className="text-xs text-zinc-600">
                        Jump straight into Meeting Review when the session ends.
                      </p>
                    </div>
                    <Switch
                      checked={recordingDefaults.autoOpenReview}
                      onCheckedChange={(checked) =>
                        setRecordingDefaults((prev) => ({
                          ...prev,
                          autoOpenReview: checked,
                        }))
                      }
                      className="cursor-pointer"
                    />
                  </div>

                  <div className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-white">
                        Auto-sync to Notion
                      </p>
                      <p className="text-xs text-zinc-600">
                        Automatically push page-first exports when the meeting
                        ends, if your website plan includes Notion export.
                      </p>
                    </div>
                    <Switch
                      checked={recordingDefaults.autoSyncToNotion}
                      onCheckedChange={(checked) =>
                        setRecordingDefaults((prev) => ({
                          ...prev,
                          autoSyncToNotion: checked,
                        }))
                      }
                      disabled={
                        entitlementSnapshot?.notionExport.allowed === false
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
              className="grid grid-cols-1 gap-6 xl:grid-cols-2"
            >
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Shield className="h-4 w-4 text-zinc-400" /> Storage &
                    Privacy
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                        Recordings Stored
                      </p>
                      <p className="mt-2 text-lg font-semibold text-white">
                        {dashboardStats?.recordingsStored ?? 0}
                      </p>
                    </div>
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                        Hours Captured
                      </p>
                      <p className="mt-2 text-lg font-semibold text-white">
                        {dashboardStats?.hoursCaptured?.toFixed(1) ?? "0.0"} hrs
                      </p>
                    </div>
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                        Markdown Exports
                      </p>
                      <p className="mt-2 text-lg font-semibold text-white">
                        {formatBytes(dashboardStats?.notionExportBytes)}
                      </p>
                    </div>
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                        Database Size
                      </p>
                      <p className="mt-2 text-lg font-semibold text-white">
                        {formatBytes(dashboardStats?.databaseBytes)}
                      </p>
                    </div>
                  </div>

                  <div className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-white">
                        Data Collection
                      </p>
                      <p className="text-xs text-zinc-600">
                        Store transcripts locally for review and exports.
                      </p>
                    </div>
                    <Switch defaultChecked className="cursor-pointer" />
                  </div>
                  <div className="brand-subcard flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-white">
                        Anonymous Analytics
                      </p>
                      <p className="text-xs text-zinc-600">
                        Share anonymous app health signals to improve stability.
                      </p>
                    </div>
                    <Switch className="cursor-pointer" />
                  </div>
                </CardContent>
              </Card>

              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <UserIcon className="h-4 w-4 text-zinc-400" /> Account &
                    Billing
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col items-center gap-4 pt-2">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-zinc-700">
                    <UserIcon className="h-8 w-8 text-zinc-400" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-semibold text-white">
                      {accountProfile?.displayName || "NextStop User"}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {accountProfile?.email || "No account connected"}
                    </p>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                        {(
                          billingStatus?.planTier ||
                          accountProfile?.planTier ||
                          "free"
                        ).toUpperCase()}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-white/[0.08] bg-white/[0.03] text-zinc-400"
                      >
                        {(
                          billingStatus?.billingStatus ||
                          accountProfile?.accountStatus ||
                          "free"
                        ).replace(/_/g, " ")}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-white/[0.08] bg-white/[0.03] text-zinc-400"
                      >
                        {accountProfile?.emailVerified
                          ? "Email verified"
                          : "Email not verified"}
                      </Badge>
                    </div>
                  </div>
                  <div className="w-full rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                    <div className="mb-4 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-3 text-left">
                        <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                          Billing source
                        </p>
                        <p className="mt-2 text-sm text-zinc-200">
                          Website-managed
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/[0.06] bg-zinc-950/70 px-4 py-3 text-left">
                        <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">
                          Last entitlement sync
                        </p>
                        <p className="mt-2 text-sm text-zinc-200">
                          {billingStatus?.lastEntitlementSyncAt
                            ? new Date(
                                billingStatus.lastEntitlementSyncAt,
                              ).toLocaleString()
                            : "Not synced yet"}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-white">
                        Current Device Session
                      </p>
                      <Badge
                        className={
                          authSessionHealth?.state ===
                          "refresh_failed_reauth_required"
                            ? "border-amber-500/20 bg-amber-500/10 text-amber-200"
                            : authSessionHealth?.state === "cached_offline"
                              ? "border-sky-500/20 bg-sky-500/10 text-sky-200"
                              : "border-emerald-500/20 bg-emerald-500/10 text-emerald-300"
                        }
                      >
                        {(authSessionHealth?.state || "healthy").replace(
                          /_/g,
                          " ",
                        )}
                      </Badge>
                    </div>
                    <div className="mt-3 space-y-2 text-xs text-zinc-500">
                      <p>
                        Last auth refresh:{" "}
                        <span className="text-zinc-300">
                          {authSessionHealth?.lastSyncAt
                            ? new Date(
                                authSessionHealth.lastSyncAt,
                              ).toLocaleString()
                            : "Not available"}
                        </span>
                      </p>
                      <p>
                        Source:{" "}
                        <span className="text-zinc-300">
                          {authSessionHealth?.source || "signed_out"}
                        </span>
                      </p>
                      {authSessionHealth?.state ===
                      "refresh_failed_reauth_required" ? (
                        <p className="text-amber-200">
                          Reauthenticate this device to keep account access and
                          sync actions working.
                        </p>
                      ) : null}
                      {authSessionHealth?.state === "cached_offline" ? (
                        <p className="text-sky-200">
                          You are using cached account state because the latest
                          refresh could not reach the network.
                        </p>
                      ) : null}
                    </div>
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <Button
                        variant="outline"
                        onClick={() => void handleRefreshCurrentSession()}
                        disabled={authLoading}
                        className="w-full cursor-pointer border-white/[0.06] text-zinc-300 hover:bg-white/[0.04] hover:text-white"
                      >
                        Refresh Session
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          void handleSignOut({
                            silentToast: true,
                            prefillEmail: accountProfile?.email,
                            message:
                              "Sign in again to refresh the account session on this device.",
                          })
                        }
                        className="w-full cursor-pointer text-zinc-400 hover:text-white"
                      >
                        Reauthenticate
                      </Button>
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <Button
                        variant="outline"
                        onClick={() => void handleOpenWebsiteBilling("account")}
                        className="w-full cursor-pointer border-white/[0.06] text-zinc-300 hover:bg-white/[0.04] hover:text-white"
                      >
                        Manage On Website
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => void handleRefreshEntitlements()}
                        disabled={isEntitlementRefreshing}
                        className="w-full cursor-pointer text-zinc-400 hover:text-white"
                      >
                        {isEntitlementRefreshing
                          ? "Refreshing..."
                          : "Refresh Entitlements"}
                      </Button>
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
                      <p className="text-sm font-medium text-white">
                        Data Collection
                      </p>
                      <p className="text-xs text-zinc-600">
                        Store transcripts for 30 days
                      </p>
                    </div>
                    <Switch defaultChecked className="cursor-pointer" />
                  </div>
                  <Separator className="bg-white/[0.04]" />
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-medium text-white">
                        Anonymous Analytics
                      </p>
                      <p className="text-xs text-zinc-600">
                        Help improve the platform
                      </p>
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
                {isSavingSettings ? "Saving..." : "Save Settings"}
              </Button>
            </motion.div>
          </div>
        </ScrollArea>
      );
    }

    return (
      <div className="relative flex h-full flex-col">
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="relative flex flex-1 flex-col overflow-y-auto px-4 pb-8 pt-6 sm:px-6 lg:px-8">
            <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
              <div>
                <TextGenerateEffect
                  words="Recordings"
                  className="text-4xl font-bold tracking-tight text-white"
                />
                <p className="mt-1 max-w-2xl text-sm text-zinc-500">
                  Start a new session, then open any past meeting from the same
                  workspace without switching pages.
                </p>
              </div>

              <Button
                onClick={() => void openSessionLauncher()}
                disabled={!apiKeyReady}
                className="brand-float-button-gold h-16 cursor-pointer gap-2 rounded-2xl border border-[rgba(248,222,79,0.12)] bg-white px-8 text-base font-semibold text-black shadow-[0_20px_60px_rgba(0,0,0,0.35)] hover:bg-zinc-200 disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                Start Session
              </Button>
            </div>

            <div className="mb-6 max-w-[440px]">
              <div className="relative">
                <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <Input
                  value={dashboardSearchQuery}
                  onChange={(event) =>
                    setDashboardSearchQuery(event.target.value)
                  }
                  placeholder="Search recordings..."
                  className="h-12 rounded-[14px] border-white/[0.08] bg-[#03050b] pl-11 pr-4 text-sm text-zinc-200 placeholder:text-zinc-600 [&:focus-visible]:ring-white/20"
                />
              </div>
            </div>

            {isDashboardLoading ? (
              <div className="flex min-h-[280px] items-center justify-center rounded-[22px] border border-white/[0.08] bg-[#04060c]">
                <div className="flex items-center gap-3 text-sm text-zinc-400">
                  Loading recent meetings...
                </div>
              </div>
            ) : filteredDashboardSessions.length > 0 ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {filteredDashboardSessions.map((session) => (
                  <div
                    key={session.id}
                    className="brand-card-mixed group flex min-h-[200px] w-full flex-col justify-between rounded-[20px] border border-white/[0.06] bg-[#04060c] p-5 text-left transition-colors hover:bg-white/[0.02]"
                  >
                    <button
                      onClick={() => handleNavigateToReview(session.id)}
                      className="flex flex-1 cursor-pointer flex-col justify-between text-left"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[14px] border border-white/[0.05] bg-[#111521] transition-colors duration-200 group-hover:border-[rgba(248,222,79,0.16)] group-hover:bg-[rgba(54,85,185,0.16)]">
                            <FileText className="h-5 w-5 text-zinc-300 transition-colors duration-200 group-hover:text-white" />
                          </div>
                          <ChevronRight className="h-5 w-5 text-zinc-600 transition-colors duration-200 group-hover:text-[#f8de4f]" />
                        </div>

                        <p className="mt-4 line-clamp-1 text-[18px] font-semibold tracking-[-0.02em] text-white transition-colors duration-200 group-hover:text-white">
                          {session.title}
                        </p>
                        <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-zinc-400 transition-colors duration-200 group-hover:text-zinc-300">
                          <span>{formatSessionDate(session.startTime)}</span>
                          <span className="h-1 w-1 rounded-full bg-zinc-700" />
                          <span>{formatShortDuration(session)}</span>
                          <span className="h-1 w-1 rounded-full bg-zinc-700" />
                          <span>
                            {session.speakerCount} participant
                            {session.speakerCount === 1 ? "" : "s"}
                          </span>
                        </p>
                      </div>

                      <div className="mt-5">
                        {!!session.tags?.length && (
                          <div className="mb-3 flex flex-wrap gap-1.5">
                            {session.tags.slice(0, 3).map((tag) => (
                              <span
                                key={`${session.id}-${tag}`}
                                className="rounded-full border border-sky-500/20 bg-sky-500/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-sky-200"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="line-clamp-3 text-[13px] leading-[1.65] text-zinc-500">
                          {session.summary?.trim()
                            ? session.summary
                            : "No AI summary generated yet for this meeting."}
                        </p>
                        <div className="mt-4 flex flex-wrap items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                          <span>{session.taskCount} tasks</span>
                          <span>{session.chunkCount} segments</span>
                          <span>{session.status}</span>
                        </div>
                      </div>
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex min-h-[280px] flex-col items-center justify-center rounded-[22px] border border-dashed border-white/[0.08] bg-[#04060c] px-6 text-center">
                <h2 className="text-xl font-semibold text-white">
                  {dashboardSessions.length === 0
                    ? "No meetings recorded yet"
                    : "No matching meetings found"}
                </h2>
                <p className="mt-3 max-w-md text-sm leading-relaxed text-zinc-500">
                  {dashboardSessions.length === 0
                    ? "Start a recording and your latest meetings will appear here automatically."
                    : "Try a different search term to find a recording by title or summary."}
                </p>
              </div>
            )}

            {!apiKeyReady && (
              <Alert className="mb-4 border-amber-500/20 bg-amber-500/10">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <AlertDescription className="text-sm text-amber-400">
                  Live transcription needs a Deepgram API key. Add it in
                  Settings; it will be stored securely on this device.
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
                    <span className="font-semibold text-white">Summary:</span>{" "}
                    Session takeaways appear here as the meeting progresses.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                  <p className="text-xs text-zinc-400">
                    <span className="font-semibold text-white">Highlight:</span>{" "}
                    Important moments and risks are flagged here.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <UserCircle className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                  <p className="text-xs text-zinc-400">
                    <span className="font-semibold text-white">Action:</span>{" "}
                    Action items saved to this local session appear here.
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
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

  if (authViewState === "checking") {
    return (
      <div className="flex h-screen items-center justify-center bg-black text-white">
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white" />
          <p className="text-sm text-zinc-400">
            Checking your account session...
          </p>
        </div>
        <Toaster position="bottom-right" theme="dark" richColors />
      </div>
    );
  }

  if (authViewState === "signed_out") {
    return (
      <>
        <AuthGate
          loading={authLoading}
          onSignIn={handleEmailSignIn}
          onSignUp={handleEmailSignUp}
          onGoogleSignIn={handleGoogleAuth}
          onRequestPasswordReset={handlePasswordResetRequest}
          onResendVerification={handleResendVerification}
          recoveryHint={authGateHint}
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
          <ViewErrorBoundary
            title={
              currentView === "review"
                ? "Meeting review could not be opened"
                : "This screen could not be opened"
            }
            description={
              currentView === "review"
                ? "The meeting review hit a render problem. You can go back to recordings while we keep the rest of the app usable."
                : "This screen hit a render problem. You can move back to a stable area of the app."
            }
            onRecover={() => {
              setCurrentView("meetings");
              setReviewMeetingId(null);
            }}
            recoverLabel={
              currentView === "review"
                ? "Back To Recordings"
                : "Go To Recordings"
            }
          >
            <Suspense fallback={contentSuspenseFallback}>
              {renderContent()}
            </Suspense>
          </ViewErrorBoundary>
        </main>
      </div>

      <Dialog open={sessionLauncherOpen} onOpenChange={setSessionLauncherOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] border-white/10 bg-zinc-950 sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="text-white">Start Session</DialogTitle>
            <DialogDescription className="text-zinc-400">
              Set the title, team tag, meeting mode, and Notion destination
              before recording begins.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-2">
            <div className="space-y-2">
              <Label className="text-sm font-medium text-zinc-300">
                Session Type
              </Label>
              <div className="grid gap-3 md:grid-cols-3">
                {(Object.keys(SESSION_MODE_LABELS) as SessionMode[]).map(
                  (mode) => (
                    <button
                      key={mode}
                      onClick={() => setSessionMode(mode)}
                      className={`rounded-2xl border px-4 py-4 text-left transition-colors ${
                        sessionMode === mode
                          ? "border-sky-500/30 bg-sky-500/10 text-white"
                          : "border-white/[0.06] bg-[#111111] text-zinc-400 hover:bg-white/[0.03]"
                      }`}
                    >
                      <p className="text-sm font-semibold">
                        {SESSION_MODE_LABELS[mode]}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-zinc-500">
                        {mode === "instant_google_meet"
                          ? "Create a Google Meet, open it in the browser, and start local recording."
                          : mode === "record_existing"
                            ? "Join any existing conversation and capture it locally."
                            : "Start a quick local-only session for notes or voice capture."}
                      </p>
                    </button>
                  ),
                )}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-[1.2fr_0.8fr]">
              <div className="space-y-2">
                <Label className="text-sm font-medium text-zinc-300">
                  Meeting Title
                </Label>
                <Input
                  value={sessionTitleDraft}
                  onChange={(event) => setSessionTitleDraft(event.target.value)}
                  placeholder="Product Discussion"
                  className="h-11 border-white/[0.06] bg-[#090909] text-zinc-200"
                />
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-medium text-zinc-300">
                  Custom Tag
                </Label>
                <Input
                  value={customSessionTag}
                  onChange={(event) => setCustomSessionTag(event.target.value)}
                  placeholder="Leadership"
                  className="h-11 border-white/[0.06] bg-[#090909] text-zinc-200"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-medium text-zinc-300">
                Team Tag
              </Label>
              <div className="flex flex-wrap gap-2">
                {SESSION_TAG_OPTIONS.map((tag) => (
                  <button
                    key={tag}
                    onClick={() =>
                      setSelectedSessionTag((current) =>
                        current === tag ? "" : tag,
                      )
                    }
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] transition-colors ${
                      selectedSessionTag === tag
                        ? "border-sky-500/30 bg-sky-500/10 text-sky-200"
                        : "border-white/[0.06] bg-[#111111] text-zinc-400 hover:bg-white/[0.03]"
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-white/[0.06] bg-[#111111] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <Label className="text-sm font-medium text-zinc-300">
                    Linked Past Meetings
                  </Label>
                  <p className="mt-1 text-xs text-zinc-500">
                    Link earlier meetings so AI can use them as continuity
                    context for this session.
                  </p>
                </div>
                <Badge
                  variant="outline"
                  className="border-white/[0.08] bg-white/[0.02] text-zinc-400"
                >
                  {selectedLinkedMeetingIds.length} linked
                </Badge>
              </div>

              <Input
                value={linkedMeetingSearch}
                onChange={(event) => setLinkedMeetingSearch(event.target.value)}
                placeholder="Search previous meetings to link..."
                className="h-11 border-white/[0.06] bg-[#090909] text-zinc-200"
              />

              {selectedLinkedMeetingIds.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedLinkedMeetingIds.map((linkedMeetingId) => {
                    const linkedMeeting = sessionMeetingOptions.find(
                      (meeting) => meeting.id === linkedMeetingId,
                    );
                    if (!linkedMeeting) {
                      return null;
                    }

                    return (
                      <button
                        key={linkedMeetingId}
                        onClick={() =>
                          setSelectedLinkedMeetingIds((current) =>
                            current.filter(
                              (meetingId) => meetingId !== linkedMeetingId,
                            ),
                          )
                        }
                        className="rounded-full border border-sky-500/20 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/20"
                      >
                        {linkedMeeting.title} ×
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                {linkedMeetingOptions.slice(0, 8).map((meeting) => (
                  <button
                    key={meeting.id}
                    onClick={() =>
                      setSelectedLinkedMeetingIds((current) =>
                        current.includes(meeting.id)
                          ? current
                          : [...current, meeting.id],
                      )
                    }
                    className="w-full rounded-xl border border-white/[0.06] bg-[#090909] px-3 py-3 text-left transition-colors hover:bg-white/[0.03]"
                  >
                    <p className="text-sm font-medium text-white">
                      {meeting.title}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      {new Date(meeting.startTime).toLocaleString()} •{" "}
                      {meeting.aiOverallStatus?.replace(/_/g, " ") ||
                        "not started"}
                    </p>
                  </button>
                ))}
                {linkedMeetingOptions.length === 0 && (
                  <p className="rounded-xl border border-dashed border-white/[0.08] px-3 py-4 text-xs text-zinc-500">
                    {sessionMeetingOptions.length === 0
                      ? "Previous meetings will appear here once you have local recordings."
                      : "No previous meetings match this search yet."}
                  </p>
                )}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-[1.15fr_0.85fr]">
              <div className="space-y-2">
                <Label className="text-sm font-medium text-zinc-300">
                  Notion Destination
                </Label>
                <Select
                  value={selectedNotionPageId || NONE_VALUE}
                  onValueChange={(value) => {
                    const nextValue =
                      !value || value === NONE_VALUE ? "" : value;
                    setSelectedNotionPageId(nextValue);
                    setSelectedNotionPageTitle(
                      nextValue ? findNotionPageTitle(nextValue) : "",
                    );
                  }}
                  disabled={!notionConnected || isLoadingSessionOptions}
                >
                  <SelectTrigger className="h-11 border-white/[0.06] bg-[#090909] text-zinc-200">
                    <SelectValue
                      placeholder={
                        notionConnected
                          ? "Select a Notion page"
                          : "Connect Notion first"
                      }
                    >
                      {selectedNotionPageId
                        ? findNotionPageTitle(selectedNotionPageId)
                        : undefined}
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
                    ? entitlementSnapshot?.notionExport.allowed === false
                      ? "Connect the page now if you want, then upgrade on the website to unlock automatic Notion export."
                      : "If auto-sync is enabled, the finished meeting will export into this page."
                    : "Connect Notion to enable page routing and auto-sync."}
                </p>
              </div>

              <div className="space-y-3 rounded-2xl border border-white/[0.06] bg-[#111111] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">
                      Auto-sync to Notion
                    </p>
                    <p className="text-xs text-zinc-500">
                      Push the meeting page when the session ends.
                    </p>
                  </div>
                  <Switch
                    checked={autoSyncToNotion}
                    onCheckedChange={setAutoSyncToNotion}
                    disabled={
                      !notionConnected ||
                      entitlementSnapshot?.notionExport.allowed === false
                    }
                    className="cursor-pointer"
                  />
                </div>
                <p className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-3 text-xs text-zinc-500">
                  {entitlementSnapshot?.aiAnalysis.allowed === false
                    ? "When this session ends, NextStop saves the meeting locally and returns you to Recordings. Upgrade on the website to unlock AI summarization and premium exports."
                    : "When this session ends, NextStop saves the meeting locally, returns you to Recordings, and starts AI summarization automatically."}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#111111] px-4 py-3 text-xs text-zinc-500">
              {sessionMode === "instant_google_meet"
                ? googleConnected
                  ? "This will create a Google Meet that starts now, open it in the browser, and begin recording locally."
                  : "Google Calendar must be connected before you can use Instant Google Meet."
                : "This will create the local meeting record first, then begin recording and transcription."}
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
              {isPreparingSession ? "Starting..." : "Start Session"}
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
                  <span className="font-mono text-sm text-white">
                    {formatElapsed(elapsedTime)}
                  </span>
                  <Badge
                    variant="outline"
                    className="border-white/[0.08] bg-white/[0.02] text-zinc-400"
                  >
                    {
                      SESSION_MODE_LABELS[
                        activeSessionMeta?.mode ?? "record_existing"
                      ]
                    }
                  </Badge>
                </div>
                <p className="mt-2 truncate text-sm font-semibold text-white">
                  {sessionLabel}
                </p>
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
                    onClick={() =>
                      void invoke("open_external_url", {
                        url: activeSessionMeta.launchUrl,
                      })
                    }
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

      <Toaster position="bottom-right" theme="dark" richColors />
    </div>
  );
}

export default App;
