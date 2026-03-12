import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { convertFileSrc } from '@tauri-apps/api/core';
import { AudioScrubber } from '../components/AudioScrubber';
import { SyncTranscript } from '../components/SyncTranscript';
import { SummaryEditor } from '../components/SummaryEditor';
import { TaskGrid } from '../components/TaskGrid';
import { ExportBar } from '../components/ExportBar';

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
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    loadData();
  }, [meetingId]);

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

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3000);
  };

  if (isLoading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#666' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '32px', marginBottom: '12px', animation: 'pulse 1.5s infinite' }}>📊</div>
          Loading meeting data...
        </div>
      </div>
    );
  }

  if (!meetingData) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#666' }}>
        Meeting not found
      </div>
    );
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: '16px', gap: '12px', overflow: 'hidden' }}>
      {/* Top bar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
        <button
          onClick={onBack}
          style={{
            background: 'rgba(255, 255, 255, 0.05)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '8px',
            padding: '6px 12px',
            color: '#888',
            cursor: 'pointer',
            fontSize: '13px',
          }}
        >
          ← Back
        </button>
        <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: '#e0e0e0', flex: 1 }}>
          Meeting Review
        </h2>
        <span
          style={{
            fontSize: '11px',
            color: meetingData.meeting.status === 'active' ? '#ff4444' : '#3fb950',
            background: meetingData.meeting.status === 'active'
              ? 'rgba(255, 68, 68, 0.1)'
              : 'rgba(46, 160, 67, 0.1)',
            padding: '4px 10px',
            borderRadius: '6px',
            fontWeight: 600,
          }}
        >
          {meetingData.meeting.status === 'active' ? '● LIVE' : '✓ Complete'}
        </span>
      </div>

      {/* 4-quadrant grid */}
      <div
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gridTemplateRows: '1fr 1fr',
          gap: '12px',
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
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
      <div style={{ flexShrink: 0 }}>
        <ExportBar meetingId={meetingId} onExportSuccess={showToast} />
      </div>

      {/* Toast notification */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            background: 'rgba(46, 160, 67, 0.9)',
            color: '#fff',
            padding: '12px 20px',
            borderRadius: '10px',
            fontSize: '13px',
            fontWeight: 500,
            boxShadow: '0 4px 20px rgba(0, 0, 0, 0.3)',
            zIndex: 1000,
            animation: 'slideUp 0.3s ease',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
};
