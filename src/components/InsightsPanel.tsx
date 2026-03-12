import React, { useState, useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { ActionItemCard } from './ActionItemCard';

interface ActionItem {
  id: string;
  description: string;
  assignee?: string | null;
  priority?: string | null;
  dueDate?: string | null;
  status: string;
}

interface InsightsData {
  summary: string;
  action_items: ActionItem[];
  highlights: string[];
}

interface InsightsPanelProps {
  meetingId: string | null;
}

export const InsightsPanel: React.FC<InsightsPanelProps> = ({ meetingId }) => {
  const [summary, setSummary] = useState<string>('');
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [highlights, setHighlights] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Listen for live insights updates
  useEffect(() => {
    const unlisten = listen<InsightsData>('live_insights_update', (event) => {
      console.log('[InsightsPanel] Received insights:', event.payload);
      const data = event.payload;

      if (data.summary) {
        setSummary(data.summary);
      }

      if (data.action_items && data.action_items.length > 0) {
        setActionItems((prev) => {
          const newItems = data.action_items.filter(
            (item) => !prev.some((p) => p.description === item.description)
          );
          return [...prev, ...newItems.map((item) => ({
            id: item.id || crypto.randomUUID(),
            description: item.description,
            assignee: item.assignee,
            priority: item.priority || 'Medium',
            dueDate: item.dueDate,
            status: item.status || 'pending',
          }))];
        });
      }

      if (data.highlights && data.highlights.length > 0) {
        setHighlights((prev) => {
          const newHighlights = data.highlights.filter((h) => !prev.includes(h));
          return [...prev, ...newHighlights];
        });
      }
    });

    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // Load existing insights when meeting changes
  useEffect(() => {
    if (!meetingId) return;

    setIsLoading(true);
    invoke<{ summaries: any[]; highlights: any[]; action_items: any[] }>('get_meeting_insights', { meetingId })
      .then((data) => {
        if (data.summaries && data.summaries.length > 0) {
          setSummary(data.summaries[data.summaries.length - 1].summary || '');
        }
        if (data.highlights) {
          setHighlights(data.highlights.map((h: any) => h.content));
        }
        if (data.action_items) {
          setActionItems(
            data.action_items.map((item: any) => ({
              id: item.id,
              description: item.description,
              assignee: item.assignee,
              priority: item.priority || 'Medium',
              dueDate: item.dueDate,
              status: item.status,
            }))
          );
        }
      })
      .catch((e) => console.error('[InsightsPanel] Failed to load insights:', e))
      .finally(() => setIsLoading(false));
  }, [meetingId]);

  const handleStatusChange = async (id: string, newStatus: string) => {
    try {
      await invoke('update_action_item', { id, status: newStatus });
      setActionItems((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, status: newStatus } : item
        )
      );
    } catch (e) {
      console.error('[InsightsPanel] Failed to update action item:', e);
    }
  };

  const hasContent = summary || actionItems.length > 0 || highlights.length > 0;

  return (
    <div
      style={{
        background: 'linear-gradient(135deg, #0f1923 0%, #0d1b2a 100%)',
        borderRadius: '12px',
        border: '1px solid rgba(255, 255, 255, 0.06)',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '16px 20px',
          borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        <span style={{ fontSize: '16px' }}>🧠</span>
        <h2
          style={{
            margin: 0,
            fontSize: '15px',
            fontWeight: 600,
            color: '#e0e0e0',
            letterSpacing: '0.3px',
          }}
        >
          AI Live Insights
        </h2>
        {isLoading && (
          <span
            style={{
              marginLeft: 'auto',
              fontSize: '11px',
              color: '#666',
              animation: 'pulse 1.5s infinite',
            }}
          >
            Loading...
          </span>
        )}
      </div>

      {/* Scrollable content */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '16px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '20px',
        }}
      >
        {!hasContent && !isLoading && (
          <div
            style={{
              textAlign: 'center',
              padding: '40px 20px',
              color: '#555',
              fontSize: '13px',
              lineHeight: '1.6',
            }}
          >
            <div style={{ fontSize: '32px', marginBottom: '12px', opacity: 0.5 }}>🧠</div>
            <div>AI insights will appear here as</div>
            <div>the meeting progresses.</div>
            <div
              style={{
                marginTop: '12px',
                fontSize: '11px',
                color: '#444',
              }}
            >
              Analysis triggers every ~2 mins or ~500 words
            </div>
          </div>
        )}

        {/* Summary Section */}
        {summary && (
          <div>
            <h3
              style={{
                fontSize: '12px',
                fontWeight: 600,
                color: '#8ab4f8',
                textTransform: 'uppercase',
                letterSpacing: '1px',
                margin: '0 0 10px 0',
              }}
            >
              📝 Meeting Summary
            </h3>
            <div
              style={{
                background: 'rgba(138, 180, 248, 0.06)',
                border: '1px solid rgba(138, 180, 248, 0.12)',
                borderRadius: '8px',
                padding: '12px 14px',
                fontSize: '13px',
                color: '#ccc',
                lineHeight: '1.6',
              }}
            >
              {summary}
            </div>
          </div>
        )}

        {/* Action Items Section */}
        {actionItems.length > 0 && (
          <div>
            <h3
              style={{
                fontSize: '12px',
                fontWeight: 600,
                color: '#f4a261',
                textTransform: 'uppercase',
                letterSpacing: '1px',
                margin: '0 0 10px 0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span>✅ Action Items</span>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 400,
                  color: '#666',
                  textTransform: 'none',
                  letterSpacing: '0',
                }}
              >
                {actionItems.filter((i) => i.status === 'done').length}/{actionItems.length}
              </span>
            </h3>
            {actionItems.map((item) => (
              <ActionItemCard
                key={item.id}
                id={item.id}
                description={item.description}
                assignee={item.assignee}
                priority={item.priority}
                dueDate={item.dueDate}
                status={item.status}
                onStatusChange={handleStatusChange}
              />
            ))}
          </div>
        )}

        {/* Highlights Section */}
        {highlights.length > 0 && (
          <div>
            <h3
              style={{
                fontSize: '12px',
                fontWeight: 600,
                color: '#ffd166',
                textTransform: 'uppercase',
                letterSpacing: '1px',
                margin: '0 0 10px 0',
              }}
            >
              💡 Key Highlights
            </h3>
            {highlights.map((highlight, idx) => (
              <div
                key={idx}
                style={{
                  background: 'rgba(255, 209, 102, 0.06)',
                  borderLeft: '3px solid #ffd166',
                  borderRadius: '0 8px 8px 0',
                  padding: '10px 14px',
                  marginBottom: '8px',
                  fontSize: '12px',
                  color: '#ccc',
                  lineHeight: '1.5',
                  fontStyle: 'italic',
                }}
              >
                "{highlight}"
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
