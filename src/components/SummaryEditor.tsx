import React, { useState, useEffect, useRef } from 'react';

interface SummaryEditorProps {
  meetingTitle: string;
  meetingDate: string;
  summaries: Array<{ summary: string; chunkIndex: number }>;
  editableSummary: string;
  onSummaryChange: (summary: string) => void;
}

export const SummaryEditor: React.FC<SummaryEditorProps> = ({
  meetingTitle,
  meetingDate,
  summaries,
  editableSummary,
  onSummaryChange,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(editableSummary);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraft(editableSummary);
  }, [editableSummary]);

  const handleDraftChange = (value: string) => {
    setDraft(value);
    // Debounced auto-save
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      onSummaryChange(value);
    }, 1000);
  };

  // Auto-grow textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = textareaRef.current.scrollHeight + 'px';
    }
  }, [draft, isEditing]);

  const combinedSummary = summaries.map((s) => s.summary).join(' ') || 'No AI summary generated yet.';

  return (
    <div
      style={{
        background: 'rgba(255, 255, 255, 0.03)',
        borderRadius: '12px',
        border: '1px solid rgba(255, 255, 255, 0.06)',
        padding: '16px',
        height: '100%',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      {/* Header */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          <span style={{ fontSize: '14px', fontWeight: 600, color: '#8ab4f8' }}>📝 Meeting Summary</span>
          <button
            onClick={() => setIsEditing(!isEditing)}
            style={{
              marginLeft: 'auto',
              fontSize: '11px',
              padding: '4px 10px',
              borderRadius: '6px',
              border: '1px solid rgba(138, 180, 248, 0.3)',
              background: isEditing ? 'rgba(138, 180, 248, 0.15)' : 'transparent',
              color: '#8ab4f8',
              cursor: 'pointer',
            }}
          >
            {isEditing ? '✓ Save' : '✎ Edit'}
          </button>
        </div>

        {/* Meeting info */}
        <h2 style={{ margin: '0 0 4px 0', fontSize: '16px', fontWeight: 600, color: '#e0e0e0' }}>
          {meetingTitle}
        </h2>
        <div style={{ fontSize: '12px', color: '#666' }}>
          📅 {new Date(meetingDate).toLocaleString()}
        </div>
      </div>

      {/* Summary content */}
      <div style={{ flex: 1 }}>
        {isEditing ? (
          <textarea
            ref={textareaRef}
            value={draft || combinedSummary}
            onChange={(e) => handleDraftChange(e.target.value)}
            style={{
              width: '100%',
              minHeight: '120px',
              background: 'rgba(0, 0, 0, 0.2)',
              border: '1px solid rgba(138, 180, 248, 0.2)',
              borderRadius: '8px',
              color: '#e0e0e0',
              fontSize: '13px',
              lineHeight: '1.6',
              padding: '12px',
              resize: 'vertical',
              outline: 'none',
              fontFamily: 'inherit',
              boxSizing: 'border-box',
            }}
            placeholder="Edit the meeting summary..."
          />
        ) : (
          <div
            style={{
              fontSize: '13px',
              lineHeight: '1.6',
              color: '#bbb',
              padding: '12px',
              background: 'rgba(0, 0, 0, 0.1)',
              borderRadius: '8px',
              minHeight: '80px',
            }}
          >
            {draft || combinedSummary}
          </div>
        )}
      </div>

      {/* AI-generated chunk summaries */}
      {summaries.length > 1 && (
        <div>
          <div style={{ fontSize: '11px', color: '#555', marginBottom: '6px', fontWeight: 600 }}>
            AI Chunk Summaries ({summaries.length}):
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {summaries.map((s, i) => (
              <div
                key={i}
                style={{
                  fontSize: '11px',
                  color: '#777',
                  padding: '6px 10px',
                  background: 'rgba(0, 0, 0, 0.1)',
                  borderRadius: '6px',
                  borderLeft: '2px solid rgba(138, 180, 248, 0.3)',
                }}
              >
                <span style={{ color: '#555', fontWeight: 600 }}>#{s.chunkIndex + 1}</span> {s.summary}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
