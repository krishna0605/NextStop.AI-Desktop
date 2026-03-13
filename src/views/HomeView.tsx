import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import {
  BarChart3,
  ChevronRight,
  Clapperboard,
  FileText,
  ListChecks,
  type LucideIcon,
  Mic,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
  Star,
  Volume2,
} from 'lucide-react';

interface Meeting {
  id: string;
  title: string;
  date: string;
  status: string;
  taskCount: number;
  speakerCount: number;
}

interface HomeViewProps {
  onNavigateToReview: (meetingId: string) => void;
}

interface RecordingPreview {
  id: string;
  title: string;
  date: string;
  duration: string;
  participants: number;
  icon: LucideIcon;
  bubbles: number;
  extraCount?: number;
}

const featuredMeeting = {
  title: 'Q4 Product Strategy & Roadmap Sync',
  meta: 'Recorded Oct 24, 2023',
  duration: '42 mins',
  participants: '4 Participants',
  summary:
    'The team discussed the Q4 roadmap priorities focusing on the "AI Assist" feature launch. Key consensus reached on moving the beta test to November 15th. Engineering flagged potential latency issues with the new vector database integration.',
  actionItems: [
    'Update Figma prototypes for AI flow',
    'Schedule load testing for database',
    'Send brief to Marketing for launch',
  ],
  transcript: [
    {
      time: '00:12',
      speaker: 'Alex Chen',
      text: `"Alright everyone, let's look at the Q4 timeline. The main hurdle right now is the inference speed."`,
    },
    {
      time: '00:45',
      speaker: 'Sarah Miller',
      text: `"I've been monitoring the logs, and it seems the bottle-neck is actually the API middleware, not the model itself."`,
    },
    {
      time: '01:05',
      speaker: 'David Wang',
      text: `"If that's the case, we should be able to optimize the caching layer by the end of this sprint."`,
    },
  ],
};

const previousRecordings: RecordingPreview[] = [
  {
    id: '1',
    title: 'Weekly Design Critique',
    date: 'Oct 23, 2023',
    duration: '58 mins',
    participants: 2,
    icon: Clapperboard,
    bubbles: 2,
  },
  {
    id: '2',
    title: 'Client Onboarding: Global Corp',
    date: 'Oct 22, 2023',
    duration: '15 mins',
    participants: 6,
    icon: Mic,
    bubbles: 3,
    extraCount: 3,
  },
  {
    id: '3',
    title: 'Interview: Senior ML Engineer',
    date: 'Oct 21, 2023',
    duration: '45 mins',
    participants: 3,
    icon: Clapperboard,
    bubbles: 2,
  },
];

export const HomeView: React.FC<HomeViewProps> = ({ onNavigateToReview }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sliderValue, setSliderValue] = useState([33]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);

  useEffect(() => {
    invoke<Meeting[]>('list_meetings')
      .then(setMeetings)
      .catch(() => setMeetings([]));
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPreviousRecordings = previousRecordings.filter((recording) =>
    recording.title.toLowerCase().includes(normalizedQuery),
  );

  const filteredMeetings = meetings.filter((meeting) =>
    meeting.title.toLowerCase().includes(normalizedQuery),
  );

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
                  <span>{featuredMeeting.meta}</span>
                  <span className="h-1 w-1 rounded-full bg-zinc-700" />
                  <span>{featuredMeeting.duration}</span>
                  <span className="h-1 w-1 rounded-full bg-zinc-700" />
                  <span>{featuredMeeting.participants}</span>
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
              <button className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full bg-white text-black transition-colors hover:bg-zinc-200">
                <Play className="ml-1 h-[18px] w-[18px] fill-current" />
              </button>

              <div className="flex min-w-0 flex-1 items-center gap-4 xl:gap-6">
                <div className="flex-1">
                  <Slider
                    value={sliderValue}
                    onValueChange={(value) => {
                      if (Array.isArray(value)) setSliderValue(value);
                    }}
                    max={100}
                    step={1}
                    className="cursor-pointer [&_[data-slot=slider-track]]:h-[4px] [&_[data-slot=slider-track]]:bg-white/[0.08] [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:size-4 [&_[data-slot=slider-thumb]]:border-white [&_[data-slot=slider-thumb]]:bg-white"
                  />
                </div>

                <div className="flex shrink-0 items-center gap-4 text-zinc-400 xl:gap-6">
                  <span className="text-[13px] font-medium tracking-[0.18em]">
                    14:20 <span className="mx-1.5 text-zinc-600">/</span> 42:05
                  </span>
                  <Volume2 className="hidden h-[18px] w-[18px] xl:block" />
                  <Pencil className="hidden h-[18px] w-[18px] xl:block" />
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
                  {featuredMeeting.summary}
                </p>
              </div>

              <div>
                <div className="mb-5 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.22em] text-zinc-500">
                  <ListChecks className="h-4 w-4 text-zinc-400" />
                  Action Items
                </div>
                <div className="space-y-4">
                  {featuredMeeting.actionItems.map((item) => (
                    <div key={item} className="flex items-start gap-3">
                      <span className="mt-[4px] h-[22px] w-[22px] shrink-0 rounded-[6px] border border-white/[0.14]" />
                      <span className="text-[15px] leading-[1.6] text-zinc-300">{item}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-7 py-8">
              <div className="mb-5 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.22em] text-zinc-500">
                <FileText className="h-4 w-4 text-zinc-400" />
                Transcription Snippet
              </div>

              <div className="space-y-8">
                {featuredMeeting.transcript.map((entry) => (
                  <div key={`${entry.time}-${entry.speaker}`} className="grid gap-3 sm:grid-cols-[58px_minmax(0,1fr)] sm:gap-6">
                    <span className="text-[13px] font-medium tracking-[0.14em] text-zinc-500">{entry.time}</span>
                    <div>
                      <p className="text-[17px] font-semibold leading-none text-white">{entry.speaker}:</p>
                      <p className="mt-3 max-w-[58ch] text-[15px] leading-[1.72] text-zinc-400">{entry.text}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </motion.section>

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
            {filteredPreviousRecordings.map((recording) => {
              const Icon = recording.icon;

              return (
                <button
                  key={recording.id}
                  onClick={() => onNavigateToReview(recording.id)}
                  className="group flex min-h-[88px] w-full flex-col gap-4 rounded-[18px] border border-white/[0.06] bg-[#030303] px-5 py-4 text-left transition-colors hover:border-white/[0.12] hover:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-4">
                    <div className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-[14px] bg-[#111521]">
                      <Icon className="h-5 w-5 text-zinc-300" />
                    </div>

                    <div className="min-w-0">
                      <p className="truncate text-[17px] font-medium tracking-[-0.02em] text-white">
                        {recording.title}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-zinc-400">
                        <span>{recording.date}</span>
                        <span className="h-1 w-1 rounded-full bg-zinc-700" />
                        <span>{recording.duration}</span>
                        <span className="h-1 w-1 rounded-full bg-zinc-700" />
                        <span>{recording.participants} Participants</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-zinc-500">
                    <div className="hidden items-center gap-1.5 xl:flex">
                      {Array.from({ length: recording.bubbles }, (_, index) => (
                        <span key={index} className="h-8 w-8 rounded-full bg-[#242633]" />
                      ))}
                      {recording.extraCount ? (
                        <span className="flex h-8 min-w-8 items-center justify-center rounded-full bg-[#4a4d5e] px-2 text-[11px] font-semibold text-zinc-200">
                          +{recording.extraCount}
                        </span>
                      ) : null}
                    </div>
                    <ChevronRight className="h-5 w-5" />
                  </div>
                </button>
              );
            })}

            {filteredMeetings.map((meeting) => (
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
                    <p className="mt-1 text-[13px] text-zinc-400">{meeting.date}</p>
                  </div>
                </div>

                <ChevronRight className="h-5 w-5 text-zinc-500 transition-colors group-hover:text-zinc-300" />
              </button>
            ))}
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
          <span>Total Meetings: <span className="text-zinc-300">124</span></span>
          <span>Hours Analyzed: <span className="text-zinc-300">82.5</span></span>
        </div>
        <span>Last Sync: <span className="text-zinc-300">2 mins ago</span></span>
      </motion.footer>
    </div>
  );
};
