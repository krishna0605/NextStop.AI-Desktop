import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { convertFileSrc } from '@tauri-apps/api/core';
import { AudioScrubber } from '../components/AudioScrubber';
import { SyncTranscript } from '../components/SyncTranscript';
import { SummaryEditor } from '../components/SummaryEditor';
import { TaskGrid } from '../components/TaskGrid';
import { ExportBar } from '../components/ExportBar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ArrowLeft, Radio, CheckCircle2 } from 'lucide-react';

interface ReviewViewProps {
  meetingId: string;
  onBack: () => void;
}

export const ReviewView: React.FC<ReviewViewProps> = ({ meetingId, onBack }) => {
  const [meetingData, setMeetingData] = useState<any>(null);
  const [audioPath, setAudioPath] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [highlightedChunkId, setHighlightedChunkId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasNotion, setHasNotion] = useState(false);
  const [_hasGoogle, setHasGoogle] = useState(false);

  useEffect(() => {
    loadData();
    loadIntegrationStatus();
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
        invoke<any>('get_meeting_detail', { meetingId }),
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

  return (
    <div className="h-full flex flex-col p-4 sm:p-6 gap-3 overflow-hidden">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3 shrink-0">
        <Button variant="ghost" size="sm" onClick={onBack} className="text-zinc-400 hover:text-white gap-1.5 cursor-pointer">
          <ArrowLeft className="w-4 h-4" />
          Back
        </Button>
        <h2 className="text-base font-semibold text-zinc-200 flex-1 truncate">
          Meeting Review
        </h2>
        {isActive ? (
          <Badge className="bg-red-500/10 text-red-400 border-red-500/20 gap-1.5 rounded-full px-3 text-xs font-semibold animate-pulse">
            <Radio className="w-3 h-3" />
            LIVE
          </Badge>
        ) : (
          <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 gap-1.5 rounded-full px-3 text-xs font-semibold">
            <CheckCircle2 className="w-3 h-3" />
            Complete
          </Badge>
        )}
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

      {/* Export Bar */}
      <div className="shrink-0">
        <ExportBar meetingId={meetingId} hasNotion={hasNotion} />
      </div>
    </div>
  );
};


