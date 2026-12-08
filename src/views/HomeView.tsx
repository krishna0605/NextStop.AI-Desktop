import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { type AccountProfile } from '@/lib/auth';
import { CloudSyncBar } from './CloudSyncBar';
import {
  ChevronRight,
  Chrome,
  Link2,
  FileText,
  LoaderCircle,
  Play,
  Plus,
  Puzzle,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';

interface MeetingListItem {
  id: string;
  remoteMeetingId?: string | null;
  origin?: 'desktop' | 'cloud';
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

interface HomeViewProps {
  onNavigateToReview: (meetingId: string) => void;
  onGoogleSignIn?: () => void;
  variant?: 'home' | 'recordings';
  onStartSession?: () => void;
  onOpenGoogle?: () => void;
  onOpenNotion?: () => void;
  onOpenSettings?: () => void;
  googleConnected?: boolean;
  notionConnected?: boolean;
  aiReady?: boolean;
  accountProfile?: AccountProfile | null;
}

function formatMeetingDate(isoDate: string) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return 'Recorded recently';
  }

  return `Recorded ${date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })}`;
}

function getMeetingDurationMs(meeting: Pick<MeetingListItem, 'startTime' | 'endTime' | 'status'>) {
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
}

function formatDurationLabel(durationMs: number) {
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
}

function formatLastUpdated(date: Date | null) {
  if (!date) {
    return 'Not synced yet';
  }

  const deltaSeconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (deltaSeconds < 10) {
    return 'Just now';
  }
  if (deltaSeconds < 60) {
    return `${deltaSeconds}s ago`;
  }

  const deltaMinutes = Math.floor(deltaSeconds / 60);
  if (deltaMinutes < 60) {
    return `${deltaMinutes} min${deltaMinutes === 1 ? '' : 's'} ago`;
  }

  const deltaHours = Math.floor(deltaMinutes / 60);
  return `${deltaHours} hr${deltaHours === 1 ? '' : 's'} ago`;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onNavigateToReview,
  onGoogleSignIn,
  variant = 'home',
  onStartSession,
  onOpenGoogle,
  onOpenNotion,
  onOpenSettings,
  googleConnected = false,
  notionConnected = false,
  aiReady = false,
  accountProfile = null,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [lastLoadedAt, setLastLoadedAt] = useState<Date | null>(null);
  const [meetingPendingDelete, setMeetingPendingDelete] = useState<MeetingListItem | null>(null);
  const [deletingMeetingId, setDeletingMeetingId] = useState<string | null>(null);

  const loadMeetings = async () => {
    try {
      setIsLoading(true);
      const nextMeetings = await invoke<MeetingListItem[]>('get_all_meetings');
      setMeetings(nextMeetings);
      setLastLoadedAt(new Date());
    } catch (error) {
      console.error('[HomeView] Failed to load meetings:', error);
      setMeetings([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadMeetings();

    let isMounted = true;

    const unlistenPromise = listen('meetings_changed', () => {
      if (isMounted) {
        void loadMeetings();
      }
    });

    return () => {
      isMounted = false;
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredMeetings = meetings.filter((meeting) => {
    if (!normalizedQuery) {
      return true;
    }

    return (
      meeting.title.toLowerCase().includes(normalizedQuery) ||
      (meeting.summary ?? '').toLowerCase().includes(normalizedQuery)
    );
  });

  const totalDurationHours =
    meetings.reduce((total, meeting) => total + getMeetingDurationMs(meeting), 0) / 3600000;

  const deleteMeeting = async () => {
    if (!meetingPendingDelete) {
      return;
    }

    try {
      setDeletingMeetingId(meetingPendingDelete.id);
      await invoke('delete_meeting_permanently', { meetingId: meetingPendingDelete.id });
      toast.success(
        meetingPendingDelete.remoteMeetingId
          ? 'Meeting removed from this PC. It stays in your web Library.'
          : 'Meeting deleted permanently from this desktop app',
      );
      setMeetingPendingDelete(null);
      await loadMeetings();
    } catch (error) {
      toast.error(`Failed to delete meeting: ${error}`);
    } finally {
      setDeletingMeetingId(null);
    }
  };

  const getMeetingAiState = (meeting: MeetingListItem) => {
    const state = (meeting.aiOverallStatus || 'not_started').toLowerCase();

    if (state === 'completed' || state === 'cached_complete') {
      return {
        label: 'Ready',
        className: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300',
        body: 'AI summary, tasks, and review exports are ready.',
      };
    }

    if (state === 'queued' || state === 'processing') {
      return {
        label: 'Summarizing',
        className: 'border-sky-500/20 bg-sky-500/10 text-sky-200',
        body: 'AI is processing this meeting in the background.',
      };
    }

    if (state === 'partial_failure') {
      return {
        label: 'Partial',
        className: 'border-amber-500/20 bg-amber-500/10 text-amber-200',
        body: meeting.aiFailureMessage || 'Transcript is saved, but part of the AI analysis needs attention.',
      };
    }

    if (state === 'failed') {
      return {
        label: 'Failed',
        className: 'border-red-500/20 bg-red-500/10 text-red-300',
        body: meeting.aiFailureMessage || 'AI could not finish this meeting, but your local transcript and recording are still available.',
      };
    }

    if (meeting.status === 'active') {
      return {
        label: 'Recording',
        className: 'border-red-500/20 bg-red-500/10 text-red-300',
        body: 'This meeting is currently being recorded.',
      };
    }

    return {
      label: 'Not Started',
      className: 'border-zinc-500/20 bg-zinc-500/10 text-zinc-300',
      body: 'Recording is saved locally and AI will begin after the meeting ends.',
    };
  };

  const renderMeetingGrid = (compact = false) => {
    if (isLoading) {
      return (
        <div className="flex min-h-[280px] items-center justify-center rounded-[22px] border border-white/[0.08] bg-[#04060c]">
          <div className="flex items-center gap-3 text-sm text-zinc-400">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            Loading recent meetings...
          </div>
        </div>
      );
    }

    if (filteredMeetings.length === 0) {
      return (
        <div className="flex min-h-[280px] flex-col items-center justify-center rounded-[22px] border border-dashed border-white/[0.08] bg-[#04060c] px-6 text-center">
          <h2 className="text-xl font-semibold text-white">
            {meetings.length === 0 ? 'No meetings recorded yet' : 'No matching meetings found'}
          </h2>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-zinc-500">
            {meetings.length === 0
              ? 'Start a recording and your latest meetings will appear here automatically.'
              : 'Try a different search term to find a recording by title or summary.'}
          </p>
        </div>
      );
    }

    return (
      <motion.section initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
        <div className={`grid grid-cols-1 gap-4 ${compact ? 'xl:grid-cols-1 2xl:grid-cols-2' : 'md:grid-cols-2 2xl:grid-cols-3'}`}>
          {filteredMeetings.map((meeting) => {
            const aiState = getMeetingAiState(meeting);
            return (
              <div
                key={meeting.id}
                data-testid={`meeting-card-${meeting.id}`}
                className="brand-card-mixed group flex min-h-[190px] w-full flex-col justify-between rounded-[20px] border border-white/[0.06] bg-[#04060c] p-5 text-left transition-colors hover:bg-white/[0.02]"
              >
              <button
                onClick={() => onNavigateToReview(meeting.id)}
                className="flex flex-1 cursor-pointer flex-col justify-between text-left"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[14px] border border-white/[0.05] bg-[#111521] transition-colors duration-200 group-hover:border-[rgba(248,222,79,0.16)] group-hover:bg-[rgba(54,85,185,0.16)]">
                      <FileText className="h-5 w-5 text-zinc-300 transition-colors duration-200 group-hover:text-white" />
                    </div>
                    <div className="flex items-center gap-3">
                      {meeting.origin === 'cloud' && (
                        <Badge data-testid={`meeting-origin-${meeting.id}`} className="border-white/10 bg-white/[0.04] text-zinc-300">
                          From web
                        </Badge>
                      )}
                      <Badge data-testid={`meeting-ai-status-${meeting.id}`} className={aiState.className}>
                        {aiState.label}
                      </Badge>
                      <ChevronRight className="h-5 w-5 text-zinc-600 transition-colors duration-200 group-hover:text-[#f8de4f]" />
                    </div>
                  </div>

                  <p className="mt-4 line-clamp-1 text-[18px] font-semibold tracking-[-0.02em] text-white transition-colors duration-200 group-hover:text-white">
                    {meeting.title}
                  </p>
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-zinc-400 transition-colors duration-200 group-hover:text-zinc-300">
                    <span>{formatMeetingDate(meeting.startTime).replace('Recorded ', '')}</span>
                    <span className="h-1 w-1 rounded-full bg-zinc-700" />
                    <span>{formatDurationLabel(getMeetingDurationMs(meeting))}</span>
                    <span className="h-1 w-1 rounded-full bg-zinc-700" />
                    <span>{meeting.speakerCount} participant{meeting.speakerCount === 1 ? '' : 's'}</span>
                  </p>
                </div>

                <div className="mt-5">
                  {!!meeting.tags?.length && (
                    <div className="mb-3 flex flex-wrap gap-1.5">
                      {meeting.tags.slice(0, 3).map((tag) => (
                        <span
                          key={`${meeting.id}-${tag}`}
                          className="rounded-full border border-sky-500/20 bg-sky-500/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-sky-200"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="line-clamp-3 text-[13px] leading-[1.65] text-zinc-500">
                    {meeting.summary?.trim()
                      ? meeting.summary
                      : aiState.body}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                    <span>{meeting.taskCount} tasks</span>
                    <span>{meeting.chunkCount} segments</span>
                    <span>{meeting.summaryReady ? 'summary ready' : meeting.aiStage || meeting.status}</span>
                    <span>{meeting.linkedMeetingCount || 0} links</span>
                  </div>
                </div>
              </button>
              <div className="mt-4 flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setMeetingPendingDelete(meeting)}
                  className="cursor-pointer gap-2 border-red-500/20 bg-red-500/10 text-red-200 hover:bg-red-500/20 hover:text-red-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </Button>
              </div>
              </div>
            );
          })}
        </div>
      </motion.section>
    );
  };

  if (variant === 'home') {
    return (
      <div className="flex h-full min-h-0 flex-col bg-black">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mx-auto max-w-[1100px] space-y-6"
          >
            <div className="brand-card-blue rounded-[28px] border border-white/[0.06] bg-[#04060c] p-7 sm:p-9">
              <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                Unified Recording Flow
              </Badge>
              <h1 className="mt-4 text-3xl font-semibold tracking-[-0.04em] text-white sm:text-4xl">
                Welcome{accountProfile?.displayName ? `, ${accountProfile.displayName}` : ''} to NextStop AI
              </h1>
              <p className="mt-4 max-w-2xl text-sm leading-7 text-zinc-400 sm:text-base">
                Record meetings, end them once, and let NextStop save the session locally while AI prepares the review in the background. The recordings page becomes the single place to watch progress and open finished reviews.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Button
                  onClick={onStartSession}
                  className="h-12 cursor-pointer gap-2 rounded-2xl bg-white px-5 font-semibold text-black hover:bg-zinc-200"
                >
                  <Play className="h-4 w-4" />
                  Start Recording
                </Button>
                <Button
                  variant="outline"
                  onClick={onOpenGoogle}
                  className="h-12 cursor-pointer gap-2 rounded-2xl border-white/[0.08] text-zinc-200 hover:bg-white/[0.04]"
                >
                  <Chrome className="h-4 w-4" />
                  {googleConnected ? 'Open Google' : 'Connect Google'}
                </Button>
                <Button
                  variant="outline"
                  onClick={onOpenNotion}
                  className="h-12 cursor-pointer gap-2 rounded-2xl border-white/[0.08] text-zinc-200 hover:bg-white/[0.04]"
                >
                  <Puzzle className="h-4 w-4" />
                  {notionConnected ? 'Open Notion' : 'Connect Notion'}
                </Button>
              </div>
            </div>

            <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
              <div className="brand-card-mixed rounded-[24px] border border-white/[0.06] bg-[#04060c] p-6">
                <h2 className="text-lg font-semibold text-white">How it works</h2>
                <div className="mt-5 space-y-4">
                  {[
                    'Start a session and let NextStop AI capture the meeting locally.',
                    'End the session and return to Recordings while AI summarizes automatically.',
                    'Open the meeting review once it is ready and export it anywhere.',
                  ].map((step, index) => (
                    <div key={step} className="flex items-start gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-sky-500/20 bg-sky-500/10 text-sm font-semibold text-sky-200">
                        {index + 1}
                      </div>
                      <p className="pt-1 text-sm leading-6 text-zinc-400">{step}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="brand-card-blue rounded-[24px] border border-white/[0.06] bg-[#04060c] p-6">
                <h2 className="text-lg font-semibold text-white">Status</h2>
                <div className="mt-5 space-y-3">
                  {[
                    { label: 'Account', value: accountProfile ? 'Signed in' : 'Not signed in', ready: Boolean(accountProfile) },
                    { label: 'AI Pipeline', value: aiReady ? 'Ready' : 'Needs attention', ready: aiReady },
                    { label: 'Google', value: googleConnected ? 'Connected' : 'Not connected', ready: googleConnected },
                    { label: 'Notion', value: notionConnected ? 'Connected' : 'Not connected', ready: notionConnected },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-3"
                    >
                      <div>
                        <p className="text-sm font-medium text-white">{item.label}</p>
                        <p className="mt-1 text-xs text-zinc-500">{item.value}</p>
                      </div>
                      <Badge className={item.ready ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/20 bg-amber-500/10 text-amber-200'}>
                        {item.ready ? 'Ready' : 'Setup'}
                      </Badge>
                    </div>
                  ))}
                </div>
                <Button
                  variant="outline"
                  onClick={onOpenSettings}
                  className="mt-5 h-11 w-full cursor-pointer rounded-2xl border-white/[0.08] text-zinc-200 hover:bg-white/[0.04]"
                >
                  <ShieldCheck className="mr-2 h-4 w-4" />
                  Open Settings
                </Button>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <div className="brand-card-mixed rounded-[24px] border border-white/[0.06] bg-[#04060c] p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-sky-500/20 bg-sky-500/10">
                  <SlidersHorizontal className="h-5 w-5 text-sky-200" />
                </div>
                <h2 className="mt-5 text-lg font-semibold text-white">One clear workflow</h2>
                <div className="mt-4 space-y-3 text-sm leading-7 text-zinc-400">
                  <p>
                    The app now uses one consistent recording and review flow instead of asking you
                    to choose between multiple interface modes.
                  </p>
                  <p>
                    AI starts automatically after you end a meeting, so you do not need to queue,
                    retry, or manage analysis manually.
                  </p>
                  <p>
                    The result is a cleaner review page, faster navigation, and less cognitive
                    overhead for every meeting.
                  </p>
                </div>
              </div>

              <div className="brand-card-mixed rounded-[24px] border border-white/[0.06] bg-[#04060c] p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-500/20 bg-emerald-500/10">
                  <Link2 className="h-5 w-5 text-emerald-200" />
                </div>
                <h2 className="mt-5 text-lg font-semibold text-white">Integrations stay simple</h2>
                <div className="mt-4 space-y-3 text-sm leading-7 text-zinc-400">
                  <p>
                    Connect Google once to create a Meet link faster when you need to start a new
                    session.
                  </p>
                  <p>
                    Connect Notion once to keep your summaries, action items, and exports flowing to
                    the page you already use.
                  </p>
                  <p>
                    Exports are grouped around the finished meeting, so sharing the result feels
                    like the last step of the same workflow instead of a separate feature area.
                  </p>
                </div>
              </div>

              <div className="brand-card-mixed rounded-[24px] border border-white/[0.06] bg-[#04060c] p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-amber-500/20 bg-amber-500/10">
                  <Sparkles className="h-5 w-5 text-amber-200" />
                </div>
                <h2 className="mt-5 text-lg font-semibold text-white">What you get after a meeting</h2>
                <div className="mt-4 space-y-3 text-sm leading-7 text-zinc-400">
                  <p>NextStop turns the recording into a transcript, then organizes the important parts for you.</p>
                  <p>You will usually see a final summary, key takeaways, action items, decisions, risks, and follow-ups.</p>
                  <p>From there, you can review, copy, email, or sync the result wherever your team works.</p>
                </div>
              </div>
            </div>

            <div className="brand-card-blue rounded-[24px] border border-white/[0.06] bg-[#04060c] p-6 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold text-white">How the AI pipeline works</h2>
                  <p className="mt-2 max-w-2xl text-sm leading-7 text-zinc-400">
                    The app keeps the flow simple on the surface, but here is what happens behind the scenes after a meeting finishes.
                  </p>
                </div>
                <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                  Post-meeting only
                </Badge>
              </div>

              <div className="mt-6 grid gap-4 lg:grid-cols-4">
                {[
                  {
                    title: '1. Capture',
                    body: 'Your meeting audio is recorded locally and paired with the transcript.',
                  },
                  {
                    title: '2. Analyze',
                    body: 'The secure AI pipeline extracts highlights, decisions, tasks, risks, and follow-ups.',
                  },
                  {
                    title: '3. Synthesize',
                    body: 'A final summary is generated so the review page is easier to understand and share.',
                  },
                  {
                    title: '4. Export',
                    body: 'You can copy, email, or sync the final result into tools like Notion.',
                  },
                ].map((step) => (
                  <div
                    key={step.title}
                    className="rounded-[20px] border border-white/[0.06] bg-black/20 p-4"
                  >
                    <p className="text-sm font-semibold text-white">{step.title}</p>
                    <p className="mt-3 text-sm leading-6 text-zinc-400">{step.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </motion.section>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-black">
      <motion.header
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex shrink-0 flex-col gap-5 border-b border-white/[0.08] px-4 py-5 sm:px-6 lg:px-8 xl:flex-row xl:items-center xl:justify-between"
      >
        <h1 className="text-[28px] font-semibold leading-none tracking-[-0.03em] text-white lg:text-[32px]">
          Recordings
        </h1>

        <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center xl:w-auto">
          <div className="relative min-w-0 flex-1 sm:w-[280px] xl:w-[320px]">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search recordings..."
              className="h-[44px] rounded-[14px] border-white/[0.08] bg-[#03050b] pl-11 pr-4 text-sm text-zinc-200 placeholder:text-zinc-600 [&:focus-visible]:ring-white/20"
            />
          </div>

          <Button
            onClick={onStartSession}
            className="brand-float-button-gold h-[44px] rounded-[14px] border border-[rgba(248,222,79,0.12)] bg-white px-5 text-sm font-semibold text-black hover:bg-zinc-200"
          >
            <Plus className="h-4 w-4" />
            Start Session
          </Button>
        </div>
      </motion.header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
        {accountProfile && <CloudSyncBar onGoogleSignIn={onGoogleSignIn} />}
        {renderMeetingGrid()}
      </div>

      <motion.footer
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.18 }}
        className="flex shrink-0 flex-col gap-3 border-t border-white/[0.08] px-4 py-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-zinc-500 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8"
      >
        <div className="flex flex-wrap items-center gap-4 lg:gap-8">
          <span>
            Total Meetings: <span className="text-zinc-300">{meetings.length}</span>
          </span>
          <span>
            Hours Analyzed: <span className="text-zinc-300">{totalDurationHours.toFixed(1)}</span>
          </span>
        </div>
        <span>
          Last Sync: <span className="text-zinc-300">{formatLastUpdated(lastLoadedAt)}</span>
        </span>
      </motion.footer>

      <Dialog open={!!meetingPendingDelete} onOpenChange={(open) => !open && setMeetingPendingDelete(null)}>
        <DialogContent className="max-w-md border-white/10 bg-zinc-950">
          <DialogHeader>
            <DialogTitle className="text-white">Delete Meeting Permanently</DialogTitle>
            <DialogDescription className="text-zinc-400">
              This will permanently remove the meeting, transcript, highlights, summaries, action
              items, local audio files, and local export artifacts from this desktop app.
            </DialogDescription>
          </DialogHeader>

          {meetingPendingDelete && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-100">
              <p className="font-semibold">{meetingPendingDelete.title}</p>
              <p className="mt-1 text-xs text-red-100/80">
                This action cannot be undone.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setMeetingPendingDelete(null)}
              className="cursor-pointer text-zinc-500 hover:text-zinc-300"
            >
              Cancel
            </Button>
            <Button
              onClick={() => void deleteMeeting()}
              disabled={!meetingPendingDelete || deletingMeetingId === meetingPendingDelete?.id}
              className="cursor-pointer bg-red-600 text-white hover:bg-red-500 disabled:opacity-60"
            >
              {deletingMeetingId === meetingPendingDelete?.id ? 'Deleting...' : 'Delete Permanently'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
