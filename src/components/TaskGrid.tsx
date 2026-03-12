import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface ActionItem {
  id: string;
  description: string;
  assignee?: string | null;
  dueDate?: string | null;
  status: string;
}

interface TaskGridProps {
  actionItems: ActionItem[];
  onItemHover?: (chunkId: string | null) => void;
  onItemsChange?: () => void;
}

export const TaskGrid: React.FC<TaskGridProps> = ({ actionItems, onItemHover, onItemsChange }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Partial<ActionItem>>({});

  const handleStatusToggle = async (item: ActionItem) => {
    const newStatus = item.status === 'done' ? 'pending' : 'done';
    try {
      await invoke('update_action_item', { id: item.id, status: newStatus });
      onItemsChange?.();
    } catch (e) {
      console.error('[TaskGrid] Failed to update status:', e);
    }
  };

  const startEditing = (item: ActionItem) => {
    setEditingId(item.id);
    setEditDraft({ ...item });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft({});
  };

  const getPriorityColor = (status: string) => {
    switch (status) {
      case 'done': return { bg: 'rgba(46, 160, 67, 0.15)', text: '#3fb950' };
      case 'rejected': return { bg: 'rgba(248, 81, 73, 0.15)', text: '#f85149' };
      default: return { bg: 'rgba(244, 162, 97, 0.15)', text: '#f4a261' };
    }
  };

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
        gap: '8px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
        <span style={{ fontSize: '14px', fontWeight: 600, color: '#8ab4f8' }}>✅ Action Items</span>
        <span
          style={{
            fontSize: '11px',
            color: '#666',
            background: 'rgba(255, 255, 255, 0.05)',
            padding: '2px 8px',
            borderRadius: '10px',
          }}
        >
          {actionItems.length}
        </span>
      </div>

      {actionItems.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#444', fontSize: '13px' }}>
          No action items detected
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {actionItems.map((item) => {
            const colors = getPriorityColor(item.status);
            const isDone = item.status === 'done';

            return (
              <div
                key={item.id}
                onMouseEnter={() => onItemHover?.(item.id)}
                onMouseLeave={() => onItemHover?.(null)}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  background: 'rgba(0, 0, 0, 0.15)',
                  border: `1px solid ${editingId === item.id ? 'rgba(138, 180, 248, 0.3)' : 'rgba(255, 255, 255, 0.04)'}`,
                  transition: 'all 0.15s ease',
                }}
              >
                {/* Checkbox */}
                <button
                  onClick={() => handleStatusToggle(item)}
                  style={{
                    width: '20px',
                    height: '20px',
                    borderRadius: '4px',
                    border: `2px solid ${isDone ? '#3fb950' : '#555'}`,
                    background: isDone ? 'rgba(46, 160, 67, 0.2)' : 'transparent',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '12px',
                    color: '#3fb950',
                    flexShrink: 0,
                    marginTop: '2px',
                  }}
                >
                  {isDone ? '✓' : ''}
                </button>

                {/* Content */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: '13px',
                      color: isDone ? '#666' : '#ddd',
                      textDecoration: isDone ? 'line-through' : 'none',
                      marginBottom: '4px',
                      lineHeight: '1.4',
                    }}
                  >
                    {item.description}
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {item.assignee && (
                      <span style={{ fontSize: '10px', color: '#8ab4f8', background: 'rgba(138, 180, 248, 0.1)', padding: '2px 6px', borderRadius: '4px' }}>
                        👤 {item.assignee}
                      </span>
                    )}
                    {item.dueDate && (
                      <span style={{ fontSize: '10px', color: '#f4a261', background: 'rgba(244, 162, 97, 0.1)', padding: '2px 6px', borderRadius: '4px' }}>
                        📅 {item.dueDate}
                      </span>
                    )}
                    <span
                      style={{
                        fontSize: '10px',
                        color: colors.text,
                        background: colors.bg,
                        padding: '2px 6px',
                        borderRadius: '4px',
                        fontWeight: 600,
                      }}
                    >
                      {item.status}
                    </span>
                  </div>
                </div>

                {/* Edit button */}
                <button
                  onClick={() => editingId === item.id ? cancelEdit() : startEditing(item)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#555',
                    cursor: 'pointer',
                    fontSize: '12px',
                    padding: '4px',
                    flexShrink: 0,
                  }}
                >
                  {editingId === item.id ? '✕' : '✎'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
