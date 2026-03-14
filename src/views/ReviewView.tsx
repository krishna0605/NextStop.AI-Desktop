import React, { useState, useEffect } from 'react';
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
import { buildParticipantVisualMap } from '@/lib/participantLabels';
import { ArrowLeft, Check, CheckCircle2, PencilLine, Radio, Users, X } from 'lucide-react';

interface ReviewViewProps {
  meetingId: string;
  onBack: () => void;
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
  actionItems: any[];
  summaries: any[];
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
}

export const ReviewView: React.FC<ReviewViewProps> = ({ meetingId, onBack }) => {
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

  const suggestedTags = ['Engineering', 'Product', 'Sales', 'Leadership', 'Follow-up', 'Release'];

  useEffect(() => {
    void loadData();
    void loadIntegrationStatus();
    void loadAiJobStatus();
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

    const unlistenPromise = listen<{ meetingId?: string }>('participants_changed', (event) => {
      if (!isActive || event.payload?.meetingId !== meetingId) {
        return;
      }

      void loadData();
    });

    return () => {
      isActive = false;
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [meetingId]);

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
  const participantVisualMap = buildParticipantVisualMap(
    participants.map((participant) => participant.id),
  );
  const aiStatusTone =
    aiJob?.status === 'completed'
      ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
      : aiJob?.status === 'failed'
        ? 'border-red-500/20 bg-red-500/10 text-red-300'
        : 'border-sky-500/20 bg-sky-500/10 text-sky-200';

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-5 pb-24 sm:p-7 sm:pb-28">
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
            <p className="text-base font-semibold text-zinc-100">AI Analysis</p>
            <p className="mt-1 text-sm text-zinc-500">
              Deepgram handles the transcript. OpenAI post-meeting analysis runs through the secure gateway.
            </p>
          </div>
          <Badge className={aiStatusTone}>
            {aiJob ? aiJob.status : 'Not started'}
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
            </div>
            <p className="mt-3 text-sm text-zinc-300">
              {aiJob
                ? `Stage: ${aiJob.stage}. Submitted ${new Date(aiJob.submittedAt).toLocaleString()}.`
                : 'This meeting has not been queued for post-meeting AI analysis yet.'}
            </p>
            {aiJob?.updatedAt && (
              <p className="mt-2 text-xs text-zinc-500">
                Last updated {new Date(aiJob.updatedAt).toLocaleString()}
              </p>
            )}
            {aiJob?.errorCode && (
              <p className="mt-2 text-xs text-red-300">
                Error: {aiJob.errorCode}
              </p>
            )}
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
              onClick={async () => {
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
              }}
              className="h-11 cursor-pointer rounded-xl bg-white text-black hover:bg-zinc-200"
            >
              Queue Analysis
            </Button>
          </div>
        </div>
      </div>

      {/* 4-quadrant grid */}
      <div className="grid grid-cols-1 gap-3 flex-1 min-h-0 overflow-y-auto xl:grid-cols-2 xl:overflow-hidden">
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

      <ExportBar meetingId={meetingId} hasNotion={hasNotion} />
    </div>
  );
};


