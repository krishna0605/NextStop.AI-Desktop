import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import {
  BarChart3,
  ChevronRight,
  FileText,
  ListChecks,
  LoaderCircle,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Sparkles,
  Star,
  Volume2,
} from 'lucide-react';

interface MeetingListItem {
  id: string;
  title: string;
  startTime: string;
  endTime?: string | null;
  status: string;
  summary?: string | null;
  taskCount: number;
  speakerCount: number;
  chunkCount: number;
}

interface TranscriptChunk {
  id: string;
  startTimeMs: number;
  endTimeMs: number;
  speakerId: string;
  content: string;
}

interface ActionItem {
  id: string;
  description: string;
  assignee?: string | null;
  dueDate?: string | null;
  status: string;
}

interface MeetingDetail {
  meeting: {
    id: string;
    title: string;
    startTime: string;
    endTime?: string | null;
    status: string;
    summary?: string | null;
  };
  transcriptChunks: TranscriptChunk[];
  actionItems: ActionItem[];
  summaries: Array<{ id: string; chunkIndex: number; summary: string; createdAt: string }>;
}

interface HomeViewProps {
  onNavigateToReview: (meetingId: string) => void;
}

interface ParticipantRenamePayload {
  meetingId: string;
  participantId: string;
  label?: string | null;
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

function formatDurationClock(durationMs: number) {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

function formatTimestamp(timeMs: number) {
  const totalSeconds = Math.max(0, Math.floor(timeMs / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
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

export const HomeView: React.FC<HomeViewProps> = ({ onNavigateToReview }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sliderValue, setSliderValue] = useState([0]);
  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [featuredMeetingDetail, setFeaturedMeetingDetail] = useState<MeetingDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [lastLoadedAt, setLastLoadedAt] = useState<Date | null>(null);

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

  const featuredMeeting = filteredMeetings[0] ?? null;
  const previousMeetings = featuredMeeting
    ? filteredMeetings.filter((meeting) => meeting.id !== featuredMeeting.id)
    : filteredMeetings;

  useEffect(() => {
    if (!featuredMeeting) {
      setFeaturedMeetingDetail(null);
      setSliderValue([0]);
      return;
    }

    let cancelled = false;

    const loadFeaturedMeeting = async () => {
      try {
        const detail = await invoke<MeetingDetail>('get_meeting_detail', {
          meetingId: featuredMeeting.id,
        });

        if (!cancelled) {
          setFeaturedMeetingDetail(detail);
          setSliderValue([0]);
        }
      } catch (error) {
        console.error('[HomeView] Failed to load featured meeting detail:', error);
        if (!cancelled) {
          setFeaturedMeetingDetail(null);
        }
      }
    };

    void loadFeaturedMeeting();

    return () => {
      cancelled = true;
    };
  }, [featuredMeeting?.id]);

  useEffect(() => {
    if (!featuredMeeting) {
      return;
    }

    let isActive = true;

    const unlistenPromise = listen<ParticipantRenamePayload>('participants_changed', (event) => {
      const payload = event.payload;
      if (!isActive || !payload || payload.meetingId !== featuredMeeting.id) {
        return;
      }

      void invoke<MeetingDetail>('get_meeting_detail', {
        meetingId: featuredMeeting.id,
      })
        .then((detail) => {
          if (isActive) {
            setFeaturedMeetingDetail(detail);
          }
        })
        .catch((error) => {
          console.error('[HomeView] Failed to refresh participant labels:', error);
        });
    });

    return () => {
      isActive = false;
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [featuredMeeting?.id]);

  const totalDurationHours =
    meetings.reduce((total, meeting) => total + getMeetingDurationMs(meeting), 0) / 3600000;

  const featuredSummary =
    featuredMeeting?.summary ||
    featuredMeetingDetail?.meeting.summary ||
    featuredMeetingDetail?.summaries.map((item) => item.summary).join(' ') ||
    'No AI summary generated yet for this meeting.';

  const featuredActionItems = featuredMeetingDetail?.actionItems ?? [];
  const transcriptPreview = featuredMeetingDetail?.transcriptChunks.slice(0, 3) ?? [];
  const featuredDurationMs = featuredMeeting ? getMeetingDurationMs(featuredMeeting) : 0;
  const featuredProgress = sliderValue[0] ?? 0;
  const displayedCurrentTime = Math.round((featuredDurationMs * featuredProgress) / 100);

  return (
    <div className="flex h-full min-h-0 flex-col bg-black">
      <motion.header
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex shrink-0 flex-col gap-5 border-b border-white/[0.08] px-6 py-6 lg:px-10 xl:flex-row xl:items-center xl:justify-between"
      >
        <h1 className="text-[30px] font-semibold leading-none tracking-[-0.03em] text-white lg:text-[34px]">
          Recent History
        </h1>

        <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center xl:w-auto">
          <div className="relative min-w-0 flex-1 sm:w-[320px] xl:w-[322px]">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search recordings..."
              className="h-[46px] rounded-[14px] border-white/[0.08] bg-[#03050b] pl-11 pr-4 text-sm text-zinc-200 placeholder:text-zinc-600 [&:focus-visible]:ring-white/20"
            />
          </div>

          <Button className="h-[46px] rounded-[14px] bg-white px-6 text-sm font-semibold text-black hover:bg-zinc-200">
            <Plus className="h-4 w-4" />
            New Recording
          </Button>
        </div>
      </motion.header>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8 lg:px-10">
        {isLoading ? (
          <div className="flex min-h-[320px] items-center justify-center rounded-[22px] border border-white/[0.08] bg-[#04060c]">
            <div className="flex items-center gap-3 text-sm text-zinc-400">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              Loading recent meetings...
            </div>
          </div>
        ) : featuredMeeting ? (
          <motion.section
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="overflow-hidden rounded-[22px] border border-white/[0.08] bg-[#04060c]"
          >
            <div className="flex flex-col gap-5 border-b border-white/[0.06] px-7 py-6 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex min-w-0 items-start gap-5">
                <div className="flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-[16px] bg-[#121724]">
                  <BarChart3 className="h-6 w-6 text-zinc-200" />
                </div>

                <div className="min-w-0">
                  <h2 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.03em] text-white xl:text-[24px]">
                    {featuredMeeting.title}
                  </h2>
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-zinc-400">
                    <span>{formatMeetingDate(featuredMeeting.startTime)}</span>
                    <span className="h-1 w-1 rounded-full bg-zinc-700" />
                    <span>{formatDurationLabel(featuredDurationMs)}</span>
                    <span className="h-1 w-1 rounded-full bg-zinc-700" />
                    <span>{featuredMeeting.speakerCount} Participant{featuredMeeting.speakerCount === 1 ? '' : 's'}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end xl:self-auto">
                <button className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/[0.04] hover:text-white">
                  <Star className="h-5 w-5" />
                </button>
                <button className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/[0.04] hover:text-white">
                  <MoreHorizontal className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="border-b border-white/[0.06] px-7 py-5">
              <div className="flex flex-col gap-4 xl:flex-row xl:items-center">
                <button
                  onClick={() => onNavigateToReview(featuredMeeting.id)}
                  className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full bg-white text-black transition-colors hover:bg-zinc-200"
                >
                  <Play className="ml-1 h-[18px] w-[18px] fill-current" />
                </button>

                <div className="flex min-w-0 flex-1 items-center gap-4 xl:gap-6">
                  <div className="flex-1">
                    <Slider
                      value={sliderValue}
                      onValueChange={(value) => {
                        if (Array.isArray(value)) {
                          setSliderValue(value);
                        }
                      }}
                      max={100}
                      step={1}
                      className="cursor-pointer [&_[data-slot=slider-track]]:h-[4px] [&_[data-slot=slider-track]]:bg-white/[0.08] [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:size-4 [&_[data-slot=slider-thumb]]:border-white [&_[data-slot=slider-thumb]]:bg-white"
                    />
                  </div>

                  <div className="flex shrink-0 items-center gap-4 text-zinc-400 xl:gap-6">
                    <span className="text-[13px] font-medium tracking-[0.18em]">
                      {formatDurationClock(displayedCurrentTime)}
                      <span className="mx-1.5 text-zinc-600">/</span>
                      {formatDurationClock(featuredDurationMs)}
                    </span>
                    <Volume2 className="hidden h-[18px] w-[18px] xl:block" />
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[0.35fr_0.65fr]">
              <div className="border-b border-white/[0.06] px-7 py-8 lg:border-b-0 lg:border-r lg:border-white/[0.06]">
                <div className="mb-8">
                  <div className="mb-5 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.22em] text-zinc-500">
                    <Sparkles className="h-4 w-4 text-zinc-400" />
                    AI Summary
                  </div>
                  <p className="max-w-[30ch] text-[15px] leading-[1.72] text-zinc-300">
                    {featuredSummary}
                  </p>
                </div>

                <div>
                  <div className="mb-5 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.22em] text-zinc-500">
                    <ListChecks className="h-4 w-4 text-zinc-400" />
                    Action Items
                  </div>
                  <div className="space-y-4">
                    {featuredActionItems.length > 0 ? (
                      featuredActionItems.slice(0, 3).map((item) => (
                        <div key={item.id} className="flex items-start gap-3">
                          <span className="mt-[4px] h-[22px] w-[22px] shrink-0 rounded-[6px] border border-white/[0.14]" />
                          <span className="text-[15px] leading-[1.6] text-zinc-300">{item.description}</span>
                        </div>
                      ))
                    ) : (
                      <p className="text-[15px] leading-[1.6] text-zinc-500">No action items detected yet.</p>
                    )}
                  </div>
                </div>
              </div>

              <div className="px-7 py-8">
                <div className="mb-5 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.22em] text-zinc-500">
                  <FileText className="h-4 w-4 text-zinc-400" />
                  Transcription Snippet
                </div>

                <div className="space-y-8">
                  {transcriptPreview.length > 0 ? (
                    transcriptPreview.map((entry) => (
                      <div
                        key={entry.id}
                        className="grid gap-3 sm:grid-cols-[58px_minmax(0,1fr)] sm:gap-6"
                      >
                        <span className="text-[13px] font-medium tracking-[0.14em] text-zinc-500">
                          {formatTimestamp(entry.startTimeMs)}
                        </span>
                        <div>
                          <p className="text-[17px] font-semibold leading-none text-white">
                            {entry.speakerId}:
                          </p>
                          <p className="mt-3 max-w-[58ch] text-[15px] leading-[1.72] text-zinc-400">
                            {entry.content}
                          </p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="text-[15px] leading-[1.72] text-zinc-500">
                      Transcript will appear here after the meeting has captured a few chunks.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </motion.section>
        ) : (
          <div className="flex min-h-[320px] flex-col items-center justify-center rounded-[22px] border border-dashed border-white/[0.08] bg-[#04060c] px-6 text-center">
            <h2 className="text-xl font-semibold text-white">
              {meetings.length === 0 ? 'No meetings recorded yet' : 'No matching meetings found'}
            </h2>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-zinc-500">
              {meetings.length === 0
                ? 'Start a recording and your latest meetings, summaries, and transcript snippets will appear here automatically.'
                : 'Try a different search term to find a recording by title or summary.'}
            </p>
          </div>
        )}

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.12 }}
          className="mt-8"
        >
          <p className="mb-4 text-[12px] font-semibold uppercase tracking-[0.24em] text-zinc-500">
            Previous Recordings
          </p>

          <div className="space-y-4">
            {previousMeetings.map((meeting) => (
              <button
                key={meeting.id}
                onClick={() => onNavigateToReview(meeting.id)}
                className="group flex min-h-[88px] w-full flex-col gap-4 rounded-[18px] border border-white/[0.06] bg-[#030303] px-5 py-4 text-left transition-colors hover:border-white/[0.12] hover:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-4">
                  <div className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-[14px] bg-[#111521]">
                    <FileText className="h-5 w-5 text-zinc-300" />
                  </div>

                  <div className="min-w-0">
                    <p className="truncate text-[17px] font-medium tracking-[-0.02em] text-white">
                      {meeting.title}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-zinc-400">
                      <span>{formatMeetingDate(meeting.startTime).replace('Recorded ', '')}</span>
                      <span className="h-1 w-1 rounded-full bg-zinc-700" />
                      <span>{formatDurationLabel(getMeetingDurationMs(meeting))}</span>
                      <span className="h-1 w-1 rounded-full bg-zinc-700" />
                      <span>{meeting.speakerCount} participant{meeting.speakerCount === 1 ? '' : 's'}</span>
                    </p>
                  </div>
                </div>

                <ChevronRight className="h-5 w-5 text-zinc-500 transition-colors group-hover:text-zinc-300" />
              </button>
            ))}

            {!isLoading && previousMeetings.length === 0 && meetings.length > 1 && (
              <div className="rounded-[18px] border border-dashed border-white/[0.06] bg-[#030303] px-5 py-6 text-sm text-zinc-500">
                No additional recordings match the current filter.
              </div>
            )}
          </div>
        </motion.section>
      </div>

      <motion.footer
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.18 }}
        className="flex shrink-0 flex-col gap-3 border-t border-white/[0.08] px-6 py-5 text-[11px] font-semibold uppercase tracking-[0.22em] text-zinc-500 lg:flex-row lg:items-center lg:justify-between lg:px-10"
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
    </div>
  );
};
