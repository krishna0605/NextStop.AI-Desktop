import React from 'react';

interface ActionItemCardProps {
  id: string;
  description: string;
  assignee?: string | null;
  priority?: string | null;
  dueDate?: string | null;
  status: string;
  onStatusChange: (id: string, status: string) => void;
}

const priorityColors: Record<string, string> = {
  High: '#ff4444',
  Medium: '#ffaa33',
  Low: '#44cc44',
};

export const ActionItemCard: React.FC<ActionItemCardProps> = ({
  id,
  description,
  assignee,
  priority,
  dueDate,
  status,
  onStatusChange,
}) => {
  const isDone = status === 'done';
  const priorityColor = priorityColors[priority || 'Medium'] || '#888';

  return (
    <div
      style={{
        background: isDone ? 'rgba(68, 204, 68, 0.08)' : 'rgba(255, 255, 255, 0.04)',
        border: `1px solid ${isDone ? 'rgba(68, 204, 68, 0.2)' : 'rgba(255, 255, 255, 0.08)'}`,
        borderRadius: '8px',
        padding: '12px',
        marginBottom: '8px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '10px',
        transition: 'all 0.2s ease',
        opacity: isDone ? 0.6 : 1,
      }}
    >
      {/* Checkbox */}
      <input
        type="checkbox"
        checked={isDone}
        onChange={() => onStatusChange(id, isDone ? 'pending' : 'done')}
        style={{
          marginTop: '3px',
          width: '16px',
          height: '16px',
          accentColor: '#4CAF50',
          cursor: 'pointer',
          flexShrink: 0,
        }}
      />

      <div style={{ flex: 1, minWidth: 0 }}>
        {/* Description */}
        <div
          style={{
            fontSize: '13px',
            color: '#e0e0e0',
            textDecoration: isDone ? 'line-through' : 'none',
            lineHeight: '1.4',
            wordBreak: 'break-word',
          }}
        >
          {description}
        </div>

        {/* Meta row */}
        <div
          style={{
            display: 'flex',
            gap: '8px',
            marginTop: '6px',
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          {/* Priority badge */}
          {priority && (
            <span
              style={{
                fontSize: '10px',
                fontWeight: 700,
                color: priorityColor,
                background: `${priorityColor}18`,
                padding: '2px 6px',
                borderRadius: '4px',
                textTransform: 'uppercase',
                letterSpacing: '0.5px',
              }}
            >
              {priority}
            </span>
          )}

          {/* Assignee */}
          {assignee && (
            <span
              style={{
                fontSize: '11px',
                color: '#8ab4f8',
                display: 'flex',
                alignItems: 'center',
                gap: '3px',
              }}
            >
              👤 {assignee}
            </span>
          )}

          {/* Due date */}
          {dueDate && (
            <span
              style={{
                fontSize: '11px',
                color: '#aaa',
              }}
            >
              📅 {dueDate}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
