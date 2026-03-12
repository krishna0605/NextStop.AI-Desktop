import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface MeetingData {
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

interface MeetingCardProps {
  meeting: MeetingData;
  onClick: (id: string) => void;
}

const MeetingCard: React.FC<MeetingCardProps> = ({ meeting, onClick }) => {
  const date = new Date(meeting.startTime);
  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateStr = date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  const isActive = meeting.status === 'active';

  return (
    <div
      onClick={() => onClick(meeting.id)}
      style={{
        background: isActive
          ? 'rgba(138, 180, 248, 0.08)'
          : 'rgba(255, 255, 255, 0.03)',
        border: `1px solid ${isActive ? 'rgba(138, 180, 248, 0.2)' : 'rgba(255, 255, 255, 0.06)'}`,
        borderRadius: '12px',
        padding: '16px 20px',
        cursor: 'pointer',
        transition: 'all 0.2s ease',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.06)';
        e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.12)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = isActive
          ? 'rgba(138, 180, 248, 0.08)'
          : 'rgba(255, 255, 255, 0.03)';
        e.currentTarget.style.borderColor = isActive
          ? 'rgba(138, 180, 248, 0.2)'
          : 'rgba(255, 255, 255, 0.06)';
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
          <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600, color: '#e0e0e0' }}>
            {meeting.title}
          </h3>
          {isActive && (
            <span
              style={{
                fontSize: '10px',
                fontWeight: 700,
                color: '#ff4444',
                background: 'rgba(255, 68, 68, 0.1)',
                padding: '2px 6px',
                borderRadius: '4px',
                animation: 'pulse 1.5s infinite',
              }}
            >
              LIVE
            </span>
          )}
        </div>
        <div style={{ fontSize: '12px', color: '#888', display: 'flex', gap: '12px' }}>
          <span>📅 {dateStr}</span>
          <span>🕐 {timeStr}</span>
        </div>
        {meeting.summary && (
          <div
            style={{
              fontSize: '12px',
              color: '#666',
              marginTop: '8px',
              lineHeight: '1.4',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '400px',
            }}
          >
            {meeting.summary}
          </div>
        )}
      </div>

      {/* Stats badges */}
      <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
        {meeting.taskCount > 0 && (
          <span
            style={{
              fontSize: '11px',
              color: '#f4a261',
              background: 'rgba(244, 162, 97, 0.1)',
              padding: '4px 8px',
              borderRadius: '6px',
              fontWeight: 500,
            }}
          >
            ✅ {meeting.taskCount}
          </span>
        )}
        {meeting.speakerCount > 0 && (
          <span
            style={{
              fontSize: '11px',
              color: '#8ab4f8',
              background: 'rgba(138, 180, 248, 0.1)',
              padding: '4px 8px',
              borderRadius: '6px',
              fontWeight: 500,
            }}
          >
            👤 {meeting.speakerCount}
          </span>
        )}
        <span
          style={{
            fontSize: '18px',
            color: '#444',
            marginLeft: '4px',
          }}
        >
          →
        </span>
      </div>
    </div>
  );
};

interface HomeViewProps {
  onNavigateToReview: (meetingId: string) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({ onNavigateToReview }) => {
  const [meetings, setMeetings] = useState<MeetingData[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadMeetings();
  }, []);

  const loadMeetings = async () => {
    try {
      setIsLoading(true);
      const data = await invoke<MeetingData[]>('get_all_meetings');
      setMeetings(data);
    } catch (e) {
      console.error('[HomeView] Failed to load meetings:', e);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSearch = async (query: string) => {
    setSearchQuery(query);
    if (!query.trim()) {
      setSearchResults(null);
      return;
    }
    try {
      const results = await invoke<any[]>('search_meetings', { query });
      setSearchResults(results);
    } catch (e) {
      console.error('[HomeView] Search failed:', e);
    }
  };

  const displayList = searchResults ?? meetings;

  return (
    <div style={{ padding: '24px 32px', height: '100%', overflowY: 'auto' }}>
      {/* Header */}
      <div style={{ marginBottom: '24px' }}>
        <h1
          style={{
            margin: '0 0 4px 0',
            fontSize: '24px',
            fontWeight: 700,
            background: 'linear-gradient(135deg, #8ab4f8, #bb86fc)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}
        >
          Meeting History
        </h1>
        <p style={{ margin: 0, fontSize: '13px', color: '#666' }}>
          {meetings.length} meetings recorded
        </p>
      </div>

      {/* Search */}
      <div style={{ marginBottom: '20px' }}>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => handleSearch(e.target.value)}
          placeholder="🔍 Search transcripts, summaries, meeting titles..."
          style={{
            width: '100%',
            padding: '12px 16px',
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '10px',
            color: '#e0e0e0',
            fontSize: '14px',
            outline: 'none',
            boxSizing: 'border-box',
            transition: 'border-color 0.2s',
          }}
          onFocus={(e) => (e.target.style.borderColor = 'rgba(138, 180, 248, 0.4)')}
          onBlur={(e) => (e.target.style.borderColor = 'rgba(255, 255, 255, 0.08)')}
        />
      </div>

      {/* Meeting List */}
      {isLoading ? (
        <div style={{ textAlign: 'center', padding: '40px', color: '#666' }}>
          Loading meetings...
        </div>
      ) : displayList.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 20px',
            color: '#555',
            fontSize: '14px',
          }}
        >
          <div style={{ fontSize: '48px', marginBottom: '16px', opacity: 0.4 }}>🎤</div>
          <div style={{ fontWeight: 600, marginBottom: '8px' }}>No meetings yet</div>
          <div style={{ color: '#444', fontSize: '13px' }}>
            Start your first meeting from the Live tab
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {searchResults && (
            <div style={{ fontSize: '12px', color: '#666', marginBottom: '8px' }}>
              {searchResults.length} result{searchResults.length !== 1 ? 's' : ''} for "{searchQuery}"
            </div>
          )}
          {displayList.map((meeting: any) => (
            <MeetingCard
              key={meeting.id}
              meeting={meeting}
              onClick={onNavigateToReview}
            />
          ))}
        </div>
      )}
    </div>
  );
};
