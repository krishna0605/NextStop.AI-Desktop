import React, { useRef, useEffect } from 'react';

const SPEAKER_COLORS: Record<string, string> = {
  'You': '#8ab4f8',
  'Others': '#bb86fc',
  'Speaker 1': '#f4a261',
  'Speaker 2': '#2a9d8f',
  'Speaker 3': '#e76f51',
};

interface TranscriptChunk {
  id: string;
  startTimeMs: number;
  endTimeMs: number;
  speakerId: string;
  content: string;
}

interface SyncTranscriptProps {
  chunks: TranscriptChunk[];
  currentTimeMs: number;
  onSeek: (timeMs: number) => void;
  highlightedChunkId?: string | null;
}

export const SyncTranscript: React.FC<SyncTranscriptProps> = ({
  chunks,
  currentTimeMs,
  onSeek,
  highlightedChunkId,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to active line
  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [currentTimeMs]);

  const getSpeakerColor = (speakerId: string) => {
    return SPEAKER_COLORS[speakerId] || '#888';
  };

  const getSpeakerInitial = (speakerId: string) => {
    return speakerId.charAt(0).toUpperCase();
  };

  return (
    <div
      ref={containerRef}
      style={{
        background: 'rgba(255, 255, 255, 0.03)',
        borderRadius: '12px',
        border: '1px solid rgba(255, 255, 255, 0.06)',
        padding: '16px',
        height: '100%',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <span style={{ fontSize: '14px', fontWeight: 600, color: '#8ab4f8' }}>📄 Transcript</span>
        <span style={{ fontSize: '11px', color: '#555' }}>{chunks.length} segments</span>
      </div>

      {chunks.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#444' }}>
          No transcript data available
        </div>
      ) : (
        chunks.map((chunk) => {
          const isActive =
            currentTimeMs >= chunk.startTimeMs && currentTimeMs <= chunk.endTimeMs;
          const isHighlighted = chunk.id === highlightedChunkId;
          const color = getSpeakerColor(chunk.speakerId);

          return (
            <div
              key={chunk.id}
              ref={isActive ? activeRef : undefined}
              onClick={() => onSeek(chunk.startTimeMs)}
              style={{
                display: 'flex',
                gap: '10px',
                padding: '8px 10px',
                borderRadius: '8px',
                cursor: 'pointer',
                background: isActive
                  ? 'rgba(138, 180, 248, 0.1)'
                  : isHighlighted
                  ? 'rgba(244, 162, 97, 0.12)'
                  : 'transparent',
                borderLeft: isActive ? `3px solid ${color}` : '3px solid transparent',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                if (!isActive) e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)';
              }}
              onMouseLeave={(e) => {
                if (!isActive && !isHighlighted) e.currentTarget.style.background = 'transparent';
                else if (isHighlighted) e.currentTarget.style.background = 'rgba(244, 162, 97, 0.12)';
              }}
            >
              {/* Speaker avatar */}
              <div
                style={{
                  width: '24px',
                  height: '24px',
                  borderRadius: '50%',
                  background: color,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#fff',
                  flexShrink: 0,
                  marginTop: '2px',
                }}
              >
                {getSpeakerInitial(chunk.speakerId)}
              </div>

              {/* Content */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 600, color }}>
                    {chunk.speakerId}
                  </span>
                  <span style={{ fontSize: '10px', color: '#555', fontFamily: 'monospace' }}>
                    {formatMs(chunk.startTimeMs)}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: '13px',
                    lineHeight: '1.5',
                    color: isActive ? '#e0e0e0' : '#999',
                    fontWeight: isActive ? 500 : 400,
                  }}
                >
                  {chunk.content}
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
};

function formatMs(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
