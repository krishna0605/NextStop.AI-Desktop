import React, { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { AudioScrubber } from '../components/AudioScrubber';
import { SyncTranscript } from '../components/SyncTranscript';
import { SummaryEditor } from '../components/SummaryEditor';
import { TaskGrid } from '../components/TaskGrid';
import { ExportBar } from '../components/ExportBar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { type EntitlementSnapshot } from '@/lib/auth';
import { type UiMode } from '@/lib/uiMode';
import { buildParticipantVisualMap } from '@/lib/participantLabels';
import { ArrowLeft, Check, CheckCircle2, PencilLine, Radio, Users, X } from 'lucide-react';

interface ReviewViewProps {
  meetingId: string;
  onBack: () => void;
  uiMode?: UiMode;
  entitlementSnapshot?: EntitlementSnapshot | null;
  onOpenBillingWebsite?: () => void;
  onRefreshEntitlements?: () => void;
}

interface AudioDeviceInfo {
  name: string;
  is_default: boolean;
}

interface MeetingParticipant {
  id: string;
  participantIndex: number;
  defaultLabel: string;
  displayName?: string | null;
  label: string;
  sourceType: string;
  isOwner: boolean;
}

interface MeetingDetail {
  meeting: {
    id: string;
    title: string;
    startTime: string;
    endTime?: string | null;
    status: string;
    summary?: string | null;
    tags?: string[];
  };
  participants: MeetingParticipant[];
  transcriptChunks: Array<{
    id: string;
    startTimeMs: number;
    endTimeMs: number;
    speakerId: string;
    participantId?: string | null;
    content: string;
  }>;
  aiState?: {
    overallStatus: string;
    requestedTarget?: string | null;
    lastRunStartedAt?: string | null;
    lastRunCompletedAt?: string | null;
    cacheHit: boolean;
    costEstimate?: number | null;
    modelExtraction?: string | null;
    modelSynthesis?: string | null;
    modelEmbedding?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    gatewayHealth?: string | null;
    rolloutMode?: string | null;
    retryable?: boolean;
    userMessage?: string | null;
    correlationId?: string | null;
    capabilities?: Record<string, { enabled?: boolean; reason?: string | null; userMessage?: string | null }> | null;
    diagnosticsSummary?: {
      recentCriticalErrors?: number;
      recentWarnings?: number;
      queueHealth?: string;
      lastPolicySync?: string;
      featureFlagDenials?: number;
      rateLimitRejections?: number;
      quotaRejections?: number;
    } | null;
    updatedAt?: string;
  } | null;
  aiTargets?: Array<{
    target: string;
    status: string;
    artifactState: string;
    updatedAt: string;
    errorCode?: string | null;
    errorMessage?: string | null;
    lastRegeneratedAt?: string | null;
  }>;
  actionItems: any[];
  highlights: Array<{
    id: string;
    content: string;
    label?: string;
    createdAt?: string;
  }>;
  summaries: any[];
  synthesis?: {
    summaryShort: string;
    summaryFull: string;
    executiveBullets: string[];
    emailSubject?: string | null;
    emailBody?: string | null;
    extractionModel?: string | null;
    synthesisModel?: string | null;
    tokenEstimate?: number | null;
    extractionTokenEstimate?: number | null;
    synthesisTokenEstimate?: number | null;
    costEstimate?: number | null;
    createdAt?: string;
  } | null;
  decisions: Array<{
    id: string;
    content: string;
    confidence: number;
    createdAt?: string;
  }>;
  risks: Array<{
    id: string;
    content: string;
    confidence: number;
    createdAt?: string;
  }>;
  followUps: Array<{
    id: string;
    content: string;
    confidence: number;
    createdAt?: string;
  }>;
  memory?: {
    status: string;
    embeddingModel?: string | null;
    embeddingVersion?: string | null;
    artifactHash?: string | null;
    lastEmbeddedAt?: string | null;
    memoryContextUsedCount: number;
  } | null;
  relatedMeetings: Array<{
    id: string;
    meetingId: string;
    title: string;
    startTime?: string | null;
    similarityScore: number;
    matchReason: string;
    snippetSummary: string;
    snippetDecisions: string[];
    snippetRisks: string[];
    snippetFollowUps: string[];
    createdAt?: string;
  }>;
  linkedMeetings?: Array<{
    id: string;
    title: string;
    startTime?: string | null;
    summary?: string | null;
    tags?: string[];
  }>;
  files?: {
    archiveDir?: string | null;
    transcriptTxtPath?: string | null;
    audioPath?: string | null;
    markdownPath?: string | null;
    pdfPath?: string | null;
    metadataJsonPath?: string | null;
    updatedAt?: string;
  } | null;
}

interface AiJobStatus {
  id: string;
  meetingId: string;
  jobId: string;
  status: string;
  stage: string;
  submittedAt: string;
  updatedAt: string;
  completedAt?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  cacheHit: boolean;
  provider: string;
  mode: string;
  extractionModel?: string | null;
  synthesisModel?: string | null;
  tokenEstimate?: number | null;
  extractionTokenEstimate?: number | null;
  synthesisTokenEstimate?: number | null;
  costEstimate?: number | null;
  overallStatus?: string | null;
  requestedTarget?: string | null;
  aiState?: MeetingDetail['aiState'];
  aiTargets?: NonNullable<MeetingDetail['aiTargets']>;
  correlationId?: string | null;
  retryable?: boolean | null;
  userMessage?: string | null;
  gatewayHealth?: string | null;
  rolloutMode?: string | null;
}

export const ReviewView: React.FC<ReviewViewProps> = ({
  meetingId,
  onBack,
  uiMode = 'advanced',
  entitlementSnapshot,
  onOpenBillingWebsite,
  onRefreshEntitlements,
}) => {
  const pageScrollRef = useRef<HTMLDivElement | null>(null);
  const lastAutoMemoryMeetingRef = useRef<string | null>(null);
  const [meetingData, setMeetingData] = useState<MeetingDetail | null>(null);
  const [audioPath, setAudioPath] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [highlightedChunkId, setHighlightedChunkId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasNotion, setHasNotion] = useState(false);
  const [_hasGoogle, setHasGoogle] = useState(false);
  const [editingParticipantId, setEditingParticipantId] = useState<string | null>(null);
  const [participantDraft, setParticipantDraft] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [aiJob, setAiJob] = useState<AiJobStatus | null>(null);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [isMemoryLoading, setIsMemoryLoading] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [audioDevices, setAudioDevices] = useState<AudioDeviceInfo[]>([]);
  const [defaultAudioDevice, setDefaultAudioDevice] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);

  const suggestedTags = ['Engineering', 'Product', 'Sales', 'Leadership', 'Follow-up', 'Release'];

  const asText = (value: unknown, fallback = '') => {
    if (typeof value === 'string') {
      return value;
    }
    if (value === null || value === undefined) {
      return fallback;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    try {
      return JSON.stringify(value);
    } catch {
      return fallback;
    }
  };

  useEffect(() => {
    void loadData();
    void loadIntegrationStatus();
    void loadAiJobStatus();
    void loadAudioDevicePreferences();
    setDetailsOpen(false);
  }, [meetingId]);

  useEffect(() => {
    if (!aiJob || !['queued', 'processing'].includes(aiJob.status)) {
      return;
    }

    const interval = window.setInterval(() => {
      void loadAiJobStatus();
    }, 3000);

    return () => window.clearInterval(interval);
  }, [aiJob?.jobId, aiJob?.status]);

  useEffect(() => {
    let isActive = true;

    const participantListener = listen<{ meetingId?: string }>('participants_changed', (event) => {
      if (!isActive || event.payload?.meetingId !== meetingId) {
        return;
      }

      void loadData();
    });

    const meetingListener = listen<{ meetingId?: string }>('meetings_changed', (event) => {
      if (!isActive || event.payload?.meetingId !== meetingId) {
        return;
      }

      void loadData();
      void loadAiJobStatus();
    });

    return () => {
      isActive = false;
      void participantListener.then((unlisten) => unlisten());
      void meetingListener.then((unlisten) => unlisten());
    };
  }, [meetingId]);

  useEffect(() => {
    const scrollContainer = pageScrollRef.current;
    if (!scrollContainer) {
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      scrollContainer.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [meetingId, isLoading]);

  useEffect(() => {
    const hasSynthesis = Boolean(meetingData?.synthesis);
    const memoryStatus = meetingData?.memory?.status ?? 'missing';

    if (
      !meetingData ||
      isLoading ||
      !hasSynthesis ||
      isMemoryLoading ||
      memoryStatus !== 'missing' ||
      entitlementSnapshot?.meetingMemory.allowed === false
    ) {
      return;
    }

    if (lastAutoMemoryMeetingRef.current === meetingId) {
      return;
    }

    lastAutoMemoryMeetingRef.current = meetingId;
    setIsMemoryLoading(true);
    void invoke<MeetingDetail>('rebuild_meeting_memory', { meetingId })
      .then((detail) => {
        setMeetingData(detail);
      })
      .catch((error) => {
        console.error('[ReviewView] Failed to auto-build meeting memory:', error);
      })
      .finally(() => {
        setIsMemoryLoading(false);
      });
  }, [meetingId, meetingData, isLoading, isMemoryLoading, entitlementSnapshot?.meetingMemory.allowed]);

  const loadIntegrationStatus = async () => {
    try {
      const statuses = await invoke<any[]>('get_integration_status');
      for (const s of statuses) {
        if (s.provider === 'notion') setHasNotion(s.connected);
        if (s.provider === 'google_calendar') setHasGoogle(s.connected);
      }
    } catch (e) {
      console.error('[ReviewView] Failed to load integration status:', e);
    }
  };

  const loadAudioDevicePreferences = async () => {
    try {
      const [devices, currentDevice] = await Promise.all([
        invoke<AudioDeviceInfo[]>('get_audio_devices'),
        invoke<string | null>('get_audio_input_device'),
      ]);
      setAudioDevices(devices);
      const matchedSavedDevice = currentDevice
        ? devices.find((device) => device.name === currentDevice)?.name
        : '';
      const detectedDefaultDevice = devices.find((device) => device.is_default)?.name ?? '';
      setDefaultAudioDevice(matchedSavedDevice || detectedDefaultDevice || devices[0]?.name || '');
    } catch (error) {
      console.error('[ReviewView] Failed to load audio devices:', error);
      setAudioDevices([]);
      setDefaultAudioDevice('');
    }
  };

  const loadData = async () => {
    try {
      setIsLoading(true);
      const [detail, path] = await Promise.all([
        invoke<MeetingDetail>('get_meeting_detail', { meetingId }),
        invoke<string | null>('get_meeting_audio_path', { meetingId }),
      ]);
      setMeetingData(detail);
      if (path) {
        setAudioPath(convertFileSrc(path));
      }
    } catch (e) {
      console.error('[ReviewView] Failed to load:', e);
    } finally {
      setIsLoading(false);
    }
  };

  const loadAiJobStatus = async () => {
    try {
      setIsAiLoading(true);
      const nextJob = await invoke<AiJobStatus | null>('get_ai_job_status', { meetingId });
      setAiJob(nextJob);
    } catch (error) {
      console.error('[ReviewView] Failed to load AI job status:', error);
    } finally {
      setIsAiLoading(false);
    }
  };

  const handleSummaryChange = async (summary: string) => {
    try {
      await invoke('update_meeting_summary_cmd', { meetingId, summary });
    } catch (e) {
      console.error('[ReviewView] Failed to save summary:', e);
    }
  };

  const handleSeek = (timeMs: number) => {
    setCurrentTime(timeMs / 1000);
  };

  const beginParticipantEdit = (participant: MeetingParticipant) => {
    setEditingParticipantId(participant.id);
    setParticipantDraft(participant.displayName ?? participant.defaultLabel);
  };

  const cancelParticipantEdit = () => {
    setEditingParticipantId(null);
    setParticipantDraft('');
  };

  const saveParticipantName = async (participantId: string) => {
    try {
      await invoke('rename_meeting_participant', {
        meetingId,
        participantId,
        displayName: participantDraft,
      });
      await loadData();
      setEditingParticipantId(null);
      setParticipantDraft('');
      toast.success('Participant name updated');
    } catch (error) {
      toast.error(`Failed to update participant: ${error}`);
    }
  };

  const updateMeetingTags = async (nextTags: string[]) => {
    try {
      await invoke('update_meeting_tags', { meetingId, tags: nextTags });
      await loadData();
      toast.success('Meeting tags updated');
    } catch (error) {
      toast.error(`Failed to update tags: ${error}`);
    }
  };

  const currentTags = meetingData?.meeting.tags || [];

  const toggleTag = async (tag: string) => {
    const hasTag = currentTags.includes(tag);
    const nextTags = hasTag
      ? currentTags.filter((item) => item !== tag)
      : [...currentTags, tag];
    await updateMeetingTags(nextTags);
  };

  const addCustomTag = async () => {
    const trimmed = tagDraft.trim();
    if (!trimmed) {
      return;
    }
    if (currentTags.includes(trimmed)) {
      setTagDraft('');
      return;
    }
    await updateMeetingTags([...currentTags, trimmed]);
    setTagDraft('');
  };

  const saveAudioDevice = async (deviceName: string) => {
    try {
      await invoke('set_audio_input_device', { name: deviceName });
      setDefaultAudioDevice(deviceName);
      toast.success('Default mic updated for the next session');
    } catch (error) {
      toast.error(`Failed to update recording device: ${error}`);
    }
  };

  // ── Loading State ──
  if (isLoading) {
    return (
      <div className="h-full flex flex-col p-4 sm:p-6 gap-3 overflow-hidden">
        {/* Top bar skeleton */}
        <div className="flex items-center gap-3 shrink-0">
          <Skeleton className="h-9 w-20 bg-white/5 rounded-lg" />
          <Skeleton className="h-5 w-40 bg-white/5 rounded" />
          <Skeleton className="h-6 w-16 bg-white/5 rounded-full ml-auto" />
        </div>
        {/* Grid skeleton */}
        <div className="grid grid-cols-1 gap-3 flex-1 min-h-0 xl:grid-cols-2">
          <Skeleton className="bg-white/5 rounded-xl" />
          <Skeleton className="bg-white/5 rounded-xl" />
          <Skeleton className="bg-white/5 rounded-xl" />
          <Skeleton className="bg-white/5 rounded-xl" />
        </div>
      </div>
    );
  }

  if (!meetingData) {
    return (
      <div className="flex items-center justify-center h-full text-zinc-600 text-sm">
        Meeting not found
      </div>
    );
  }

  const isActive = meetingData.meeting.status === 'active';
  const participants = meetingData.participants || [];
  const synthesis = meetingData.synthesis;
  const effectiveAiState = meetingData.aiState ?? aiJob?.aiState ?? null;
  const effectiveAiTargets =
    meetingData.aiTargets && meetingData.aiTargets.length > 0
      ? meetingData.aiTargets
      : (aiJob?.aiTargets ?? []);
  const aiTargetMap = Object.fromEntries(
    effectiveAiTargets.map((target) => [target.target, target]),
  ) as Record<string, (typeof effectiveAiTargets)[number] | undefined>;
  const summaryTarget = aiTargetMap.summary;
  const tasksTarget = aiTargetMap.action_items;
  const draftTarget = aiTargetMap.email_draft;
  const memoryTarget = aiTargetMap.memory;
  const overallAiStatus = effectiveAiState?.overallStatus ?? aiJob?.overallStatus ?? aiJob?.status ?? 'not_started';
  const summaryStatusLabel = summaryTarget?.artifactState ?? (synthesis ? 'ready' : 'not_generated');
  const tasksStatusLabel =
    tasksTarget?.artifactState ?? ((meetingData.actionItems?.length || 0) > 0 ? 'ready' : 'not_generated');
  const draftStatusLabel = draftTarget?.artifactState ?? (synthesis?.emailBody ? 'ready' : 'not_generated');
  const memoryStatusLabel = memoryTarget?.artifactState ?? meetingData.memory?.status ?? 'not_generated';
  const failureMessage =
    summaryTarget?.errorMessage ||
    tasksTarget?.errorMessage ||
    draftTarget?.errorMessage ||
    memoryTarget?.errorMessage ||
    effectiveAiState?.errorMessage ||
    aiJob?.errorMessage ||
    null;
  const diagnosticsMessage =
    effectiveAiState?.userMessage ||
    aiJob?.userMessage ||
    failureMessage;
  const gatewayHealth = effectiveAiState?.gatewayHealth || aiJob?.gatewayHealth || 'healthy';
  const rolloutMode = effectiveAiState?.rolloutMode || aiJob?.rolloutMode || 'normal';
  const aiCapabilities = effectiveAiState?.capabilities ?? null;
  const diagnosticsSummary = effectiveAiState?.diagnosticsSummary ?? null;
  const participantVisualMap = buildParticipantVisualMap(
    participants.map((participant) => participant.id),
  );
  const aiAnalysisLocked = entitlementSnapshot?.aiAnalysis.allowed === false;
  const lockedSummaryMessage =
    entitlementSnapshot?.aiAnalysis.userMessage ||
    'Your current website plan does not include full AI review for this meeting yet.';
  const aiStatusTone =
    overallAiStatus === 'completed' || overallAiStatus === 'cached_complete'
      ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
      : overallAiStatus === 'failed' || overallAiStatus === 'partial_failure'
        ? 'border-red-500/20 bg-red-500/10 text-red-300'
        : 'border-sky-500/20 bg-sky-500/10 text-sky-200';

  const retryAiAnalysis = async () => {
    try {
      setIsAiLoading(true);
      await invoke('regenerate_ai_artifacts', { meetingId, target: 'all' });
      toast.success('Post-meeting AI analysis requeued');
      await loadAiJobStatus();
    } catch (error) {
      toast.error(`Failed to regenerate AI analysis: ${error}`);
    } finally {
      setIsAiLoading(false);
    }
  };

  const queueAiAnalysis = async () => {
    try {
      setIsAiLoading(true);
      await invoke('queue_post_meeting_analysis', { meetingId });
      toast.success('Post-meeting AI analysis queued');
      await loadAiJobStatus();
    } catch (error) {
      toast.error(`Failed to queue AI analysis: ${error}`);
    } finally {
      setIsAiLoading(false);
    }
  };

  const regenerateSummary = async () => {
    try {
      setIsAiLoading(true);
      await invoke('regenerate_ai_artifacts', { meetingId, target: 'summary' });
      toast.success('Summary regeneration queued');
      await loadAiJobStatus();
    } catch (error) {
      toast.error(`Failed to regenerate summary: ${error}`);
    } finally {
      setIsAiLoading(false);
    }
  };

  const regenerateTasks = async () => {
    try {
      setIsAiLoading(true);
      await invoke('regenerate_ai_artifacts', { meetingId, target: 'action_items' });
      toast.success('Task regeneration queued');
      await loadAiJobStatus();
    } catch (error) {
      toast.error(`Failed to regenerate tasks: ${error}`);
    } finally {
      setIsAiLoading(false);
    }
  };

  const generateDraft = async () => {
    try {
      setIsAiLoading(true);
      await invoke('generate_email_draft', { meetingId });
      toast.success('Email draft prepared for export');
      await loadData();
      await loadAiJobStatus();
    } catch (error) {
      toast.error(`Failed to generate email draft: ${error}`);
    } finally {
      setIsAiLoading(false);
    }
  };

  const refreshMemory = async () => {
    try {
      setIsMemoryLoading(true);
      const detail = await invoke<MeetingDetail>('get_related_meetings', { meetingId });
      setMeetingData(detail);
      toast.success('Related meeting memory refreshed');
    } catch (error) {
      toast.error(`Failed to refresh meeting memory: ${error}`);
    } finally {
      setIsMemoryLoading(false);
    }
  };

  const rebuildMemory = async () => {
    try {
      setIsMemoryLoading(true);
      const detail = await invoke<MeetingDetail>('rebuild_meeting_memory', { meetingId });
      setMeetingData(detail);
      toast.success('Meeting memory rebuilt');
    } catch (error) {
      toast.error(`Failed to rebuild meeting memory: ${error}`);
    } finally {
      setIsMemoryLoading(false);
    }
  };

  if (uiMode === 'simple') {
    return (
      <div
        ref={pageScrollRef}
        className="flex h-full min-h-0 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-none p-5 pb-24 sm:p-7 sm:pb-28"
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onBack} className="cursor-pointer gap-1.5 text-zinc-400 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
          <div className="min-w-0 flex-1">
              <p className="truncate text-xl font-semibold text-zinc-100 sm:text-2xl">
                {asText(meetingData.meeting.title, 'Untitled meeting')}
              </p>
            <p className="mt-1 text-sm text-zinc-500">
              {new Date(meetingData.meeting.startTime).toLocaleString()}
            </p>
          </div>
          <Badge className={isActive ? 'border-red-500/20 bg-red-500/10 text-red-400' : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400'}>
            {isActive ? 'Live' : 'Complete'}
          </Badge>
        </div>

        <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-base font-semibold text-zinc-100">Meeting Review</p>
              <p className="mt-2 text-sm leading-6 text-zinc-300">
                {aiAnalysisLocked
                  ? lockedSummaryMessage
                  : diagnosticsMessage ||
                    synthesis?.summaryShort ||
                    asText(meetingData.meeting.summary) ||
                    'AI is still preparing this meeting. Your transcript and local files are already saved.'}
              </p>
            </div>
            <Badge className={aiStatusTone}>
              {overallAiStatus.replace('_', ' ')}
            </Badge>
          </div>
          {aiAnalysisLocked ? (
            <div
              data-testid="review-premium-gate"
              className="mt-4 rounded-2xl border border-amber-500/20 bg-amber-500/10 px-4 py-4"
            >
              <p className="text-sm font-semibold text-amber-100">Premium feature locked</p>
              <p className="mt-2 text-sm leading-6 text-amber-50/80">
                Upgrade on the website to unlock full AI analysis, then refresh entitlements here without leaving your saved local meeting archive behind.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Button
                  variant="outline"
                  onClick={onOpenBillingWebsite}
                  className="cursor-pointer border-amber-300/30 bg-transparent text-amber-100 hover:bg-amber-300/10 hover:text-white"
                >
                  Upgrade On Website
                </Button>
                <Button
                  variant="ghost"
                  onClick={onRefreshEntitlements}
                  className="cursor-pointer text-amber-100 hover:text-white"
                >
                  Refresh Entitlements
                </Button>
              </div>
            </div>
          ) : null}
          <div className="mt-4" data-testid="review-export-bar">
            <ExportBar
              meetingId={meetingId}
              hasNotion={hasNotion}
              draftStatus={draftStatusLabel}
              draftSource={synthesis?.emailBody ? 'AI Draft' : 'Fallback / not generated'}
              variant="inline"
              notionAllowed={entitlementSnapshot?.notionExport.allowed ?? true}
              emailAllowed={entitlementSnapshot?.emailExport.allowed ?? true}
              pdfAllowed={entitlementSnapshot?.pdfExport.allowed ?? true}
              premiumGateMessage={entitlementSnapshot?.notionExport.userMessage}
              onOpenBillingWebsite={onOpenBillingWebsite}
              onRefreshEntitlements={onRefreshEntitlements}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <div className="brand-card-mixed rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Meeting Metadata</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.transcriptChunks?.length || 0} transcript lines
              </Badge>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Date</p>
                <p className="mt-2 text-sm text-zinc-200">{new Date(meetingData.meeting.startTime).toLocaleString()}</p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Recording Device</p>
                {audioDevices.length > 0 ? (
                  <select
                    value={defaultAudioDevice}
                    onChange={(event) => void saveAudioDevice(event.target.value)}
                    className="mt-2 h-9 w-full rounded-lg border border-white/[0.08] bg-zinc-950 px-3 text-sm text-zinc-200"
                  >
                    <option value="">Choose a default mic</option>
                    {audioDevices.map((device) => (
                      <option key={device.name} value={device.name}>
                        {device.name} {device.is_default ? '(Default)' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="mt-2 text-sm text-zinc-500">No audio devices available.</p>
                )}
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Local Archive</p>
                <p className="mt-2 break-all text-sm text-zinc-300">
                  {meetingData.files?.archiveDir || 'Archive will appear in Documents/NextStop AI/Meetings.'}
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Status</p>
                <p className="mt-2 text-sm text-zinc-300">
                  Transcript saved {meetingData.files?.transcriptTxtPath ? '• export files tracked' : '• archive pending'}
                </p>
              </div>
            </div>
          </div>

          <div
            data-testid="linked-meetings-section"
            className="brand-card-mixed rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4"
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Linked Meetings</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.linkedMeetings?.length || 0} linked
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.linkedMeetings || []).length > 0 ? (
                (meetingData.linkedMeetings || []).map((linkedMeeting) => (
                  <div key={linkedMeeting.id} className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                      <p className="text-sm font-medium text-zinc-100">{asText(linkedMeeting.title, 'Linked meeting')}</p>
                    <p className="mt-1 text-xs text-zinc-500">
                      {linkedMeeting.startTime ? new Date(linkedMeeting.startTime).toLocaleString() : 'Unknown date'}
                    </p>
                    {linkedMeeting.summary ? (
                      <p className="mt-2 text-sm leading-6 text-zinc-300">{asText(linkedMeeting.summary)}</p>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No prior meetings were explicitly linked to this session.</p>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Participants</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {participants.length}
              </Badge>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              {participants.length > 0 ? (
                participants.map((participant) => (
                  editingParticipantId === participant.id ? (
                    <div
                      key={participant.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-black/30 px-3 py-2"
                    >
                      <Input
                        value={participantDraft}
                        onChange={(event) => setParticipantDraft(event.target.value)}
                        placeholder={participant.defaultLabel}
                        className="h-8 w-[180px] border-white/[0.08] bg-zinc-950 text-sm text-zinc-200"
                      />
                      <Button
                        size="sm"
                        onClick={() => saveParticipantName(participant.id)}
                        className="h-8 gap-1 bg-white text-black hover:bg-zinc-200"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={cancelParticipantEdit}
                        className="h-8 gap-1 text-zinc-400 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <div
                      key={participant.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3"
                    >
                      <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-300">
                        {participant.label}
                      </Badge>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => beginParticipantEdit(participant)}
                        className="h-8 gap-1 text-zinc-400 hover:text-white"
                      >
                        <PencilLine className="h-3.5 w-3.5" />
                        Rename
                      </Button>
                    </div>
                  )
                ))
              ) : (
                <p className="text-sm text-zinc-500">Participants will appear once transcript data is available.</p>
              )}
            </div>
          </div>

          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Meeting Tags</p>
              <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                {currentTags.length} tag{currentTags.length === 1 ? '' : 's'}
              </Badge>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {suggestedTags.map((tag) => {
                const active = currentTags.includes(tag);
                return (
                  <Button
                    key={tag}
                    variant="outline"
                    onClick={() => void toggleTag(tag)}
                    className={`h-9 cursor-pointer rounded-full border-white/[0.08] px-4 text-sm ${
                      active
                        ? 'bg-sky-500/10 text-sky-200 hover:bg-sky-500/15'
                        : 'text-zinc-400 hover:bg-white/[0.04] hover:text-white'
                    }`}
                  >
                    {tag}
                  </Button>
                );
              })}
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <Input
                value={tagDraft}
                onChange={(event) => setTagDraft(event.target.value)}
                placeholder="Add custom tag"
                className="h-10 max-w-[220px] border-white/[0.08] bg-zinc-950 text-sm text-zinc-200"
              />
              <Button
                variant="outline"
                onClick={() => void addCustomTag()}
                className="h-10 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
              >
                Add Tag
              </Button>
            </div>
          </div>
        </div>

        {synthesis?.executiveBullets?.length ? (
          <div className="brand-card-mixed rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <p className="text-base font-semibold text-zinc-100">Key Takeaways</p>
            <div className="mt-4 space-y-3">
                  {synthesis.executiveBullets.map((bullet) => (
                    <div key={bullet} className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3 text-sm text-zinc-200">
                      {asText(bullet)}
                    </div>
                  ))}
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Action Items</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.actionItems?.length || 0}
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.actionItems || []).length > 0 ? (
                (meetingData.actionItems || []).map((item: any) => (
                  <div key={item.id} className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                    <p className="text-sm font-medium text-zinc-100">{asText(item.description, 'Action item')}</p>
                    <p className="mt-2 text-xs text-zinc-500">
                      {[asText(item.assignee), asText(item.dueDate)].filter(Boolean).join(' • ') || 'No owner or due date'}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No action items extracted yet.</p>
              )}
            </div>
          </div>

          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Decisions</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.decisions?.length || 0}
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.decisions || []).length > 0 ? (
                (meetingData.decisions || []).map((decision) => (
                    <div key={decision.id} className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3 text-sm text-zinc-200">
                      {asText(decision.content)}
                    </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No decisions detected yet.</p>
              )}
            </div>
          </div>

          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Risks</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.risks?.length || 0}
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.risks || []).length > 0 ? (
                (meetingData.risks || []).map((risk) => (
                    <div key={risk.id} className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3 text-sm text-zinc-200">
                      {asText(risk.content)}
                    </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No risks extracted yet.</p>
              )}
            </div>
          </div>

          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Follow-Ups</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.followUps?.length || 0}
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.followUps || []).length > 0 ? (
                (meetingData.followUps || []).map((item) => (
                    <div key={item.id} className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3 text-sm text-zinc-200">
                      {asText(item.content)}
                    </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No follow-up context extracted yet.</p>
              )}
            </div>
          </div>
        </div>

        <details
          className="brand-card-mixed rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4"
          open={detailsOpen}
          onToggle={(event) => setDetailsOpen((event.currentTarget as HTMLDetailsElement).open)}
        >
          <summary className="cursor-pointer list-none text-base font-semibold text-zinc-100">
            More details
          </summary>
          {detailsOpen ? (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              <AudioScrubber
                audioPath={audioPath}
                currentTime={currentTime}
                onTimeUpdate={setCurrentTime}
              />
              <div data-testid="review-transcript-section">
                <SyncTranscript
                  chunks={meetingData.transcriptChunks || []}
                  currentTimeMs={currentTime * 1000}
                  onSeek={handleSeek}
                  highlightedChunkId={highlightedChunkId}
                />
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-4">
              <p className="text-sm font-semibold text-white">Participants</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {participants.map((participant) => (
                  <Badge key={participant.id} className="border-white/[0.08] bg-white/[0.02] text-zinc-300">
                    {participant.label}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-black/20 px-4 py-4">
              <p className="text-sm font-semibold text-white">Tags</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {currentTags.length > 0 ? currentTags.map((tag) => (
                  <Badge key={tag} className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                    {tag}
                  </Badge>
                )) : <p className="text-sm text-zinc-500">No tags added yet.</p>}
              </div>
            </div>
          </div>
          ) : null}
        </details>

      </div>
    );
  }

  return (
    <div
      ref={pageScrollRef}
      className="flex h-full min-h-0 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-none p-5 pb-24 sm:p-7 sm:pb-28"
    >
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3 shrink-0">
        <Button variant="ghost" size="sm" onClick={onBack} className="text-zinc-400 hover:text-white gap-1.5 cursor-pointer">
          <ArrowLeft className="w-4 h-4" />
          Back
        </Button>
        <h2 className="flex-1 truncate text-xl font-semibold text-zinc-100 sm:text-2xl">
          Meeting Review
        </h2>
        {isActive ? (
          <Badge className="gap-1.5 rounded-full border-red-500/20 bg-red-500/10 px-4 py-1.5 text-sm font-semibold text-red-400 animate-pulse">
            <Radio className="w-3 h-3" />
            LIVE
          </Badge>
        ) : (
          <Badge className="gap-1.5 rounded-full border-emerald-500/20 bg-emerald-500/10 px-4 py-1.5 text-sm font-semibold text-emerald-400">
            <CheckCircle2 className="w-3 h-3" />
            Complete
          </Badge>
        )}
      </div>

      <div className="brand-card-blue shrink-0 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
        <div className="flex flex-wrap items-center gap-2 text-base font-semibold text-zinc-100">
          <Users className="h-5 w-5 text-zinc-500" />
          Participants
          <span className="text-sm font-normal text-zinc-500">
            {participants.length} detected in this meeting
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-3">
          {participants.length > 0 ? (
            participants.map((participant) => {
              const visual = participantVisualMap[participant.id];
              const badgeClassName =
                visual?.badgeClassName ?? 'border-zinc-700 bg-zinc-800 text-zinc-200';

              if (editingParticipantId === participant.id) {
                return (
                  <div
                    key={participant.id}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-black/30 px-3 py-2"
                  >
                    <Input
                      value={participantDraft}
                      onChange={(event) => setParticipantDraft(event.target.value)}
                      placeholder={participant.defaultLabel}
                      className="h-8 w-[180px] border-white/[0.08] bg-zinc-950 text-sm text-zinc-200"
                    />
                    <Button
                      size="sm"
                      onClick={() => saveParticipantName(participant.id)}
                      className="h-8 gap-1 bg-white text-black hover:bg-zinc-200"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Save
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={cancelParticipantEdit}
                      className="h-8 gap-1 text-zinc-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                      Cancel
                    </Button>
                  </div>
                );
              }

              return (
                <div
                  key={participant.id}
                  className="brand-subcard flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.08] bg-black/20 px-4 py-3"
                >
                  <Badge className={`border px-3 py-1 text-sm ${badgeClassName}`}>
                    {participant.label}
                  </Badge>
                  <span className="text-xs uppercase tracking-[0.18em] text-zinc-500">
                    {participant.isOwner ? 'Owner Mic' : 'Remote'}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => beginParticipantEdit(participant)}
                    className="h-9 gap-1 px-3 text-sm text-zinc-400 hover:text-white"
                  >
                    <PencilLine className="h-3.5 w-3.5" />
                    Rename
                  </Button>
                </div>
              );
            })
          ) : (
            <p className="text-base text-zinc-500">Participants will appear once transcript data is available.</p>
          )}
        </div>
      </div>

      <div className="brand-card-mixed shrink-0 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-base font-semibold text-zinc-100">Meeting Tags</p>
            <p className="mt-1 text-sm text-zinc-500">
              Tags help you route meetings to the right Notion page and give exported pages useful context.
            </p>
          </div>
          <Badge className="border-sky-500/20 bg-sky-500/10 px-3 py-1 text-sm text-sky-200">
            {currentTags.length} tag{currentTags.length === 1 ? '' : 's'}
          </Badge>
        </div>

        <div className="mt-4 flex flex-wrap gap-3">
          {suggestedTags.map((tag) => {
            const active = currentTags.includes(tag);
            return (
              <Button
                key={tag}
                variant="outline"
                onClick={() => void toggleTag(tag)}
                className={`brand-chip h-11 cursor-pointer rounded-full border-white/[0.08] px-4 text-sm ${
                  active
                    ? 'bg-sky-500/10 text-sky-200 hover:bg-sky-500/15'
                    : 'text-zinc-400 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                {tag}
              </Button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap gap-3">
          {currentTags.map((tag) => (
            <Badge
              key={`selected-${tag}`}
              className="border-sky-500/20 bg-sky-500/10 px-3 py-1.5 text-sm text-sky-200 shadow-[0_0_0_1px_rgba(248,222,79,0.04)]"
            >
              {tag}
            </Badge>
          ))}
          {currentTags.length === 0 && (
            <p className="text-base text-zinc-500">No tags added yet.</p>
          )}
        </div>

        <div className="mt-4 flex flex-wrap gap-3">
          <Input
            value={tagDraft}
            onChange={(event) => setTagDraft(event.target.value)}
            placeholder="Add custom tag"
            className="h-11 max-w-[240px] border-white/[0.08] bg-zinc-950 text-sm text-zinc-200"
          />
          <Button
            variant="outline"
            onClick={() => void addCustomTag()}
            className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
          >
            Add Tag
          </Button>
        </div>
      </div>

      <div className="brand-card-blue shrink-0 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-base font-semibold text-zinc-100">AI Status Rail</p>
            <p className="mt-1 text-sm text-zinc-500">
              Deepgram handles the transcript. The gateway preserves partial output and exposes target-level retries.
            </p>
          </div>
          <Badge className={aiStatusTone}>
            {overallAiStatus.replace('_', ' ')}
          </Badge>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto]">
          <div className="brand-subcard rounded-2xl border border-white/[0.08] bg-black/20 px-4 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {aiJob?.provider?.toUpperCase() || 'OPENAI'}
              </Badge>
              <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {aiJob?.mode === 'server_managed' ? 'Server-managed' : 'Post-meeting'}
              </Badge>
              {aiJob?.cacheHit && (
                <Badge className="border-amber-500/20 bg-amber-500/10 text-amber-200">Cache hit</Badge>
              )}
              {meetingData.memory && meetingData.memory.memoryContextUsedCount > 0 && (
                <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-200">
                  Context reused from {meetingData.memory.memoryContextUsedCount} meeting{meetingData.memory.memoryContextUsedCount === 1 ? '' : 's'}
                </Badge>
              )}
              <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                Summary {summaryStatusLabel.replace('_', ' ')}
              </Badge>
              <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                Tasks {tasksStatusLabel.replace('_', ' ')}
              </Badge>
              <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                Draft {draftStatusLabel.replace('_', ' ')}
              </Badge>
              <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                Memory {String(memoryStatusLabel).replace('_', ' ')}
              </Badge>
            </div>
            <p className="mt-3 text-sm text-zinc-300">
              {aiJob
                ? `Stage history: Queued -> Extracting -> Synthesizing -> Drafting -> Embedding -> Saved. Current stage: ${aiJob.stage}.`
                : 'This meeting has not been queued for post-meeting AI analysis yet.'}
            </p>
            {(effectiveAiState?.lastRunCompletedAt || aiJob?.updatedAt) && (
              <p className="mt-2 text-xs text-zinc-500">
                Last updated {new Date(effectiveAiState?.lastRunCompletedAt || aiJob?.updatedAt || '').toLocaleString()}
              </p>
            )}
            {(effectiveAiState?.modelExtraction || aiJob?.extractionModel || effectiveAiState?.modelSynthesis || aiJob?.synthesisModel || aiJob?.tokenEstimate || effectiveAiState?.costEstimate || aiJob?.costEstimate) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {(effectiveAiState?.modelExtraction || aiJob?.extractionModel) && (
                  <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                    Extract {effectiveAiState?.modelExtraction || aiJob?.extractionModel}
                  </Badge>
                )}
                {(effectiveAiState?.modelSynthesis || aiJob?.synthesisModel) && (
                  <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                    Synthesize {effectiveAiState?.modelSynthesis || aiJob?.synthesisModel}
                  </Badge>
                )}
                {aiJob?.tokenEstimate ? (
                  <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                    Tokens ~{aiJob.tokenEstimate}
                  </Badge>
                ) : null}
                {typeof (effectiveAiState?.costEstimate ?? aiJob?.costEstimate) === 'number' ? (
                  <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                    Cost ~${(effectiveAiState?.costEstimate ?? aiJob?.costEstimate ?? 0).toFixed(4)}
                  </Badge>
                ) : null}
              </div>
            )}
            {failureMessage && (
              <p className="mt-2 text-xs text-red-300">
                Failure note: {failureMessage}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                Gateway {gatewayHealth}
              </Badge>
              <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                Rollout {rolloutMode.replace('_', ' ')}
              </Badge>
              {aiCapabilities ? (
                <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                  Policy {Object.entries(aiCapabilities)
                    .filter(([, value]) => value?.enabled)
                    .map(([key]) => key.replace('_', ' '))
                    .join(', ')}
                </Badge>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-3 md:flex-col">
            <Button
              variant="outline"
              onClick={() => void loadAiJobStatus()}
              disabled={isAiLoading}
              className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
            >
              {isAiLoading ? 'Refreshing...' : 'Refresh Status'}
            </Button>
            <Button
              variant="outline"
              onClick={() => void retryAiAnalysis()}
              disabled={isAiLoading || !aiJob}
              className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
            >
              Retry All
            </Button>
            <Button
              variant="outline"
              onClick={() => setShowDiagnostics((value) => !value)}
              className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
            >
              {showDiagnostics ? 'Hide Diagnostics' : 'View Diagnostics'}
            </Button>
            <Button
              variant="outline"
              onClick={() => void regenerateSummary()}
              disabled={isAiLoading || !aiJob}
              className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
            >
              Regenerate Summary
            </Button>
            <Button
              variant="outline"
              onClick={() => void regenerateTasks()}
              disabled={isAiLoading || !aiJob}
              className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
            >
              Regenerate Tasks
            </Button>
            <Button
              variant="outline"
              onClick={() => void generateDraft()}
              disabled={isAiLoading || !aiJob}
              className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
            >
              Generate Draft
            </Button>
            <Button
              onClick={() => void (aiJob ? retryAiAnalysis() : queueAiAnalysis())}
              className="h-11 cursor-pointer rounded-xl bg-white text-black hover:bg-zinc-200"
            >
              {aiJob ? 'Queue Analysis Again' : 'Queue Analysis'}
            </Button>
          </div>
        </div>
        {showDiagnostics && (
          <div className="mt-4 rounded-2xl border border-white/[0.08] bg-black/20 px-4 py-4 text-sm text-zinc-300">
            <div className="grid gap-3 xl:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Diagnostics</p>
                <p>User-safe explanation: {diagnosticsMessage || 'No diagnostics message.'}</p>
                <p>Error code: {effectiveAiState?.errorCode || aiJob?.errorCode || 'none'}</p>
                <p>Retry guidance: {(effectiveAiState?.retryable ?? aiJob?.retryable) ? 'Retry is allowed.' : 'Retry is not recommended right now.'}</p>
                <p>Correlation id: {effectiveAiState?.correlationId || aiJob?.correlationId || 'not available'}</p>
              </div>
              <div className="space-y-2">
                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Gateway Snapshot</p>
                <p>Queue health: {diagnosticsSummary?.queueHealth || 'normal'}</p>
                <p>Recent gateway errors: {diagnosticsSummary?.recentCriticalErrors ?? 0} critical / {diagnosticsSummary?.recentWarnings ?? 0} warnings</p>
                <p>Feature-flag denials: {diagnosticsSummary?.featureFlagDenials ?? 0}</p>
                <p>Rate-limit rejections: {diagnosticsSummary?.rateLimitRejections ?? 0}</p>
                <p>Last policy sync: {diagnosticsSummary?.lastPolicySync ? new Date(diagnosticsSummary.lastPolicySync).toLocaleString() : 'unknown'}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="brand-card-mixed shrink-0 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-base font-semibold text-zinc-100">Final Summary</p>
            <p className="mt-1 text-sm text-zinc-500">
              Polished synthesis built on top of the extracted structure.
            </p>
          </div>
          <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
            {summaryStatusLabel.replace('_', ' ')}
          </Badge>
        </div>

        {synthesis ? (
          <div className="mt-4 grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
            <div className="brand-subcard rounded-2xl border border-white/[0.08] bg-black/20 px-4 py-4">
              <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Short Summary</p>
              <p className="mt-3 text-sm leading-6 text-zinc-200">{synthesis.summaryShort}</p>
              <p className="mt-5 text-xs uppercase tracking-[0.16em] text-zinc-500">Full Summary</p>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-zinc-300">{synthesis.summaryFull}</p>
            </div>
            <div className="brand-subcard rounded-2xl border border-white/[0.08] bg-black/20 px-4 py-4">
              <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Executive Bullets</p>
              <div className="mt-3 space-y-3">
                {synthesis.executiveBullets.length > 0 ? (
                  synthesis.executiveBullets.map((bullet) => (
                    <div key={bullet} className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-3 text-sm text-zinc-200">
                      {bullet}
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-zinc-500">No executive bullets generated yet.</p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-sm text-zinc-500">
            Queue or regenerate AI analysis to populate the synthesized summary layer.
          </p>
        )}
      </div>

      <div className="brand-card-blue shrink-0 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-base font-semibold text-zinc-100">Draft & Export</p>
            <p className="mt-1 text-sm text-zinc-500">
              Email drafts are request-based. If AI drafting is unavailable, export can still fall back cleanly.
            </p>
          </div>
          <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
            {draftStatusLabel.replace('_', ' ')}
          </Badge>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
            Source {synthesis?.emailBody ? 'AI Draft' : 'Fallback / not generated'}
          </Badge>
          <Badge variant="outline" className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
            Notion export always available
          </Badge>
        </div>
      </div>

      <div className="brand-card-blue shrink-0 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-base font-semibold text-zinc-100">Related Meeting Memory</p>
            <p className="mt-1 text-sm text-zinc-500">
              Semantic memory surfaces similar prior meetings so regenerated summaries can reuse context safely.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
              {meetingData.memory?.status ?? 'missing'}
            </Badge>
            {meetingData.memory?.embeddingModel && (
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.memory.embeddingModel}
              </Badge>
            )}
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto]">
          <div className="brand-subcard rounded-2xl border border-white/[0.08] bg-black/20 px-4 py-4">
            {meetingData.relatedMeetings.length > 0 ? (
              <div className="space-y-3">
                {meetingData.relatedMeetings.map((related) => (
                  <div key={related.id} className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-zinc-100">{related.title}</p>
                      <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                        Similarity {related.similarityScore.toFixed(2)}
                      </Badge>
                    </div>
                    <p className="mt-2 text-xs text-zinc-500">
                      {related.startTime ? new Date(related.startTime).toLocaleString() : 'Unknown date'} • {related.matchReason}
                    </p>
                    <p className="mt-3 text-sm leading-6 text-zinc-300">{related.snippetSummary || 'No summary snippet available.'}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {related.snippetDecisions.slice(0, 2).map((decision) => (
                        <Badge key={`${related.id}-decision-${decision}`} className="border-indigo-500/20 bg-indigo-500/10 text-indigo-200">
                          Decision: {decision}
                        </Badge>
                      ))}
                      {related.snippetRisks.slice(0, 2).map((risk) => (
                        <Badge key={`${related.id}-risk-${risk}`} className="border-amber-500/20 bg-amber-500/10 text-amber-200">
                          Risk: {risk}
                        </Badge>
                      ))}
                      {related.snippetFollowUps.slice(0, 2).map((item) => (
                        <Badge key={`${related.id}-follow-up-${item}`} className="border-emerald-500/20 bg-emerald-500/10 text-emerald-200">
                          Follow-up: {item}
                        </Badge>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : meetingData.memory?.status === 'ready' ? (
              <p className="text-sm text-zinc-500">No strongly related meetings found yet.</p>
            ) : (
              <p className="text-sm text-zinc-500">
                {isMemoryLoading ? 'Building semantic memory for this meeting...' : 'Memory not built yet.'}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-3 md:flex-col">
            <Button
              variant="outline"
              onClick={() => void refreshMemory()}
              disabled={isMemoryLoading}
              className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
            >
              {isMemoryLoading ? 'Refreshing...' : 'Refresh Memory'}
            </Button>
            <Button
              variant="outline"
              onClick={() => void rebuildMemory()}
              disabled={isMemoryLoading || !meetingData.synthesis}
              className="brand-chip h-11 cursor-pointer rounded-xl border-white/[0.08] px-4 text-sm text-zinc-300 hover:bg-white/[0.04] hover:text-white"
            >
              Rebuild Memory
            </Button>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3 overflow-x-hidden">
        {/* 4-quadrant grid */}
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {/* Top Left: Audio Player */}
          <AudioScrubber
            audioPath={audioPath}
            currentTime={currentTime}
            onTimeUpdate={setCurrentTime}
          />

          {/* Top Right: Summary */}
          <SummaryEditor
            meetingTitle={meetingData.meeting.title}
            meetingDate={meetingData.meeting.startTime}
            summaries={meetingData.summaries || []}
            editableSummary={meetingData.meeting.summary || ''}
            onSummaryChange={handleSummaryChange}
          />

          {/* Bottom Left: Transcript */}
          <SyncTranscript
            chunks={meetingData.transcriptChunks || []}
            currentTimeMs={currentTime * 1000}
            onSeek={handleSeek}
            highlightedChunkId={highlightedChunkId}
          />

          {/* Bottom Right: Tasks */}
          <TaskGrid
            actionItems={meetingData.actionItems || []}
            onItemHover={setHighlightedChunkId}
            onItemsChange={loadData}
          />
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Highlights</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.highlights?.length || 0}
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.highlights || []).length > 0 ? (
                (meetingData.highlights || []).map((highlight) => (
                  <div key={highlight.id} className="brand-subcard rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-zinc-100">{highlight.content}</p>
                      <Badge className="border-amber-500/20 bg-amber-500/10 text-amber-200">
                        {(highlight.label || 'important').replace('_', ' ')}
                      </Badge>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No AI highlights generated yet.</p>
              )}
            </div>
          </div>

          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Decisions</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.decisions?.length || 0}
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.decisions || []).length > 0 ? (
                (meetingData.decisions || []).map((decision) => (
                  <div key={decision.id} className="brand-subcard rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                    <p className="text-sm font-medium text-zinc-100">{decision.content}</p>
                    <p className="mt-2 text-xs text-zinc-500">
                      Confidence {(decision.confidence * 100).toFixed(0)}%
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No decisions detected yet.</p>
              )}
            </div>
          </div>

          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Risks</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.risks?.length || 0}
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.risks || []).length > 0 ? (
                (meetingData.risks || []).map((risk) => (
                  <div key={risk.id} className="brand-subcard rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                    <p className="text-sm font-medium text-zinc-100">{risk.content}</p>
                    <p className="mt-2 text-xs text-zinc-500">
                      Confidence {(risk.confidence * 100).toFixed(0)}%
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No risks or blockers extracted yet.</p>
              )}
            </div>
          </div>

          <div className="brand-card-blue rounded-2xl border border-white/[0.06] bg-white/[0.03] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-zinc-100">Follow-Ups</p>
              <Badge className="border-white/[0.08] bg-white/[0.02] text-zinc-400">
                {meetingData.followUps?.length || 0}
              </Badge>
            </div>
            <div className="mt-4 space-y-3">
              {(meetingData.followUps || []).length > 0 ? (
                (meetingData.followUps || []).map((item) => (
                  <div key={item.id} className="brand-subcard rounded-xl border border-white/[0.08] bg-black/20 px-4 py-3">
                    <p className="text-sm font-medium text-zinc-100">{item.content}</p>
                    <p className="mt-2 text-xs text-zinc-500">
                      Confidence {(item.confidence * 100).toFixed(0)}%
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-zinc-500">No follow-up context extracted yet.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      <ExportBar
        meetingId={meetingId}
        hasNotion={hasNotion}
        draftStatus={draftStatusLabel}
        draftSource={synthesis?.emailBody ? 'AI Draft' : 'Fallback / not generated'}
      />
    </div>
  );
};


