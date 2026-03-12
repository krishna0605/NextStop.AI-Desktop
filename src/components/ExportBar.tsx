import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface ExportBarProps {
  meetingId: string;
  onExportSuccess?: (message: string) => void;
}

export const ExportBar: React.FC<ExportBarProps> = ({ meetingId, onExportSuccess }) => {
  const [isExporting, setIsExporting] = useState<string | null>(null);
  const [notionConnected, setNotionConnected] = useState(false);
  const [_googleConnected, setGoogleConnected] = useState(false);
  const [emailDraft, setEmailDraft] = useState<any>(null);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailRecipients, setEmailRecipients] = useState('');

  useEffect(() => {
    checkStatuses();
  }, []);

  const checkStatuses = async () => {
    try {
      const statuses = await invoke<any[]>('get_integration_status');
      setNotionConnected(statuses.find((s: any) => s.provider === 'notion')?.connected || false);
      setGoogleConnected(statuses.find((s: any) => s.provider === 'google_calendar')?.connected || false);
    } catch (_) {}
  };

  const handleCopyMarkdown = async () => {
    try {
      setIsExporting('clipboard');
      const markdown = await invoke<string>('export_meeting_markdown', { meetingId });
      await navigator.clipboard.writeText(markdown);
      onExportSuccess?.('Meeting notes copied to clipboard!');
    } catch (e) {
      console.error('[ExportBar] Copy failed:', e);
    } finally {
      setIsExporting(null);
    }
  };

  const handleNotionExport = async () => {
    try {
      setIsExporting('notion');
      const result = await invoke<any>('export_to_notion', { meetingId });
      onExportSuccess?.(result.message || 'Exported to Notion!');
    } catch (e) {
      onExportSuccess?.(`❌ Notion export failed: ${e}`);
    } finally {
      setIsExporting(null);
    }
  };

  const handleDraftEmail = async () => {
    try {
      setIsExporting('email');
      const draft = await invoke<any>('generate_email_draft', { meetingId });
      setEmailDraft(draft);
      setShowEmailModal(true);
    } catch (e) {
      onExportSuccess?.(`❌ Email draft failed: ${e}`);
    } finally {
      setIsExporting(null);
    }
  };

  const handleSendEmail = async () => {
    if (!emailDraft) return;
    try {
      const recipients = emailRecipients.split(',').map(e => e.trim()).filter(Boolean);
      await invoke('open_mailto', {
        recipients,
        subject: emailDraft.subject,
        body: emailDraft.body,
      });
      setShowEmailModal(false);
      onExportSuccess?.('Email client opened with draft!');
    } catch (e) {
      onExportSuccess?.(`❌ Failed to open email: ${e}`);
    }
  };

  const handleReminder = async () => {
    try {
      await invoke('schedule_reminder', {
        title: 'Meeting Follow-up',
        message: 'Remember to review action items from your last meeting',
        delaySeconds: 3600, // 1 hour
      });
      onExportSuccess?.('🔔 Reminder set for 1 hour from now!');
    } catch (e) {
      onExportSuccess?.(`❌ Reminder failed: ${e}`);
    }
  };

  const buttons = [
    {
      id: 'clipboard',
      icon: '📋',
      label: 'Copy to Clipboard',
      onClick: handleCopyMarkdown,
      enabled: true,
    },
    {
      id: 'notion',
      icon: '📓',
      label: 'Push to Notion',
      onClick: handleNotionExport,
      enabled: notionConnected,
    },
    {
      id: 'email',
      icon: '✉️',
      label: 'Draft Email',
      onClick: handleDraftEmail,
      enabled: true,
    },
    {
      id: 'reminder',
      icon: '🔔',
      label: 'Set Reminder',
      onClick: handleReminder,
      enabled: true,
    },
  ];

  return (
    <>
      <div
        style={{
          background: 'linear-gradient(135deg, rgba(37, 99, 235, 0.15) 0%, rgba(139, 92, 246, 0.15) 100%)',
          borderRadius: '12px',
          border: '1px solid rgba(138, 180, 248, 0.15)',
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: '13px', fontWeight: 600, color: '#8ab4f8', marginRight: '8px' }}>
          🚀 Export
        </span>

        {buttons.map((btn) => (
          <button
            key={btn.id}
            onClick={btn.onClick}
            disabled={!btn.enabled || isExporting === btn.id}
            style={{
              padding: '8px 16px',
              borderRadius: '8px',
              border: btn.enabled
                ? '1px solid rgba(138, 180, 248, 0.3)'
                : '1px solid rgba(255, 255, 255, 0.06)',
              background: btn.enabled
                ? 'rgba(138, 180, 248, 0.1)'
                : 'rgba(255, 255, 255, 0.03)',
              color: btn.enabled ? '#8ab4f8' : '#444',
              fontSize: '12px',
              fontWeight: 500,
              cursor: btn.enabled ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.2s ease',
              opacity: isExporting === btn.id ? 0.7 : 1,
            }}
          >
            <span>{btn.icon}</span>
            <span>{isExporting === btn.id ? 'Working...' : btn.label}</span>
            {!btn.enabled && (
              <span
                style={{
                  fontSize: '9px',
                  background: 'rgba(255, 255, 255, 0.05)',
                  padding: '1px 4px',
                  borderRadius: '3px',
                  color: '#555',
                }}
              >
                Connect
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Email Draft Modal */}
      {showEmailModal && emailDraft && (
        <div
          style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0, 0, 0, 0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
          onClick={() => setShowEmailModal(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: '#1a1a2e',
              borderRadius: '16px',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              padding: '24px',
              width: '600px',
              maxHeight: '80vh',
              overflowY: 'auto',
              color: '#e0e0e0',
            }}
          >
            <h3 style={{ margin: '0 0 16px 0', fontSize: '16px', color: '#8ab4f8' }}>✉️ Draft Follow-Up Email</h3>
            
            <div style={{ marginBottom: '12px' }}>
              <label style={{ fontSize: '12px', color: '#888', display: 'block', marginBottom: '4px' }}>Recipients (comma-separated):</label>
              <input
                value={emailRecipients}
                onChange={e => setEmailRecipients(e.target.value)}
                placeholder="team@company.com, person@email.com"
                style={{
                  width: '100%',
                  padding: '10px',
                  background: 'rgba(0,0,0,0.3)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: '8px',
                  color: '#e0e0e0',
                  fontSize: '13px',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div style={{ marginBottom: '12px' }}>
              <label style={{ fontSize: '12px', color: '#888', display: 'block', marginBottom: '4px' }}>Subject:</label>
              <div style={{ padding: '8px 10px', background: 'rgba(0,0,0,0.2)', borderRadius: '6px', fontSize: '13px' }}>
                {emailDraft.subject}
              </div>
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ fontSize: '12px', color: '#888', display: 'block', marginBottom: '4px' }}>Body:</label>
              <pre style={{ padding: '12px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', fontSize: '12px', lineHeight: '1.5', whiteSpace: 'pre-wrap', maxHeight: '300px', overflowY: 'auto', margin: 0 }}>
                {emailDraft.body}
              </pre>
            </div>

            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setShowEmailModal(false)}
                style={{ padding: '10px 20px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'transparent', color: '#888', cursor: 'pointer', fontSize: '13px' }}
              >
                Cancel
              </button>
              <button
                onClick={handleSendEmail}
                disabled={!emailRecipients.trim()}
                style={{
                  padding: '10px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  background: emailRecipients.trim() ? 'linear-gradient(135deg, #8ab4f8, #bb86fc)' : 'rgba(255,255,255,0.05)',
                  color: '#fff',
                  cursor: emailRecipients.trim() ? 'pointer' : 'not-allowed',
                  fontSize: '13px',
                  fontWeight: 600,
                }}
              >
                Open in Email Client →
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
