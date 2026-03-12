import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface IntegrationCard {
  provider: string;
  connected: boolean;
  workspaceName?: string;
}

export const IntegrationsView: React.FC = () => {
  const [statuses, setStatuses] = useState<IntegrationCard[]>([]);
  const [notionId, setNotionId] = useState('');
  const [notionSecret, setNotionSecret] = useState('');
  const [googleId, setGoogleId] = useState('');
  const [googleSecret, setGoogleSecret] = useState('');
  const [notionDbs, setNotionDbs] = useState<any[]>([]);
  const [meetingDbId, setMeetingDbId] = useState('');
  const [tasksDbId, setTasksDbId] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    loadStatuses();
    // Handle OAuth callback from URL
    handleOAuthCallback();
  }, []);

  const loadStatuses = async () => {
    try {
      const data = await invoke<IntegrationCard[]>('get_integration_status');
      setStatuses(data);
    } catch (e) {
      console.error('[Integrations] Failed to load:', e);
    }
  };

  const handleOAuthCallback = () => {
    const hash = window.location.search || window.location.hash;
    const params = new URLSearchParams(hash.replace('#', '?').replace('?', ''));
    const code = params.get('code');
    
    if (code) {
      if (window.location.pathname.includes('notion')) {
        notionCallback(code);
      } else if (window.location.pathname.includes('google')) {
        googleCallback(code);
      }
    }
  };

  const showMessage = (msg: string) => {
    setMessage(msg);
    setTimeout(() => setMessage(null), 4000);
  };

  // ── Notion ──
  const saveNotionCredentials = async () => {
    try {
      await invoke('save_integration_credentials', {
        provider: 'notion', clientId: notionId, clientSecret: notionSecret,
      });
      showMessage('✅ Notion credentials saved! Click Connect to authorize.');
    } catch (e) {
      showMessage(`❌ Error: ${e}`);
    }
  };

  const connectNotion = async () => {
    try {
      const url = await invoke<string>('get_notion_oauth_url');
      window.open(url, '_blank');
    } catch (e) {
      showMessage(`❌ ${e}`);
    }
  };

  const notionCallback = async (code: string) => {
    try {
      const result = await invoke<any>('notion_oauth_callback', { code });
      showMessage(`✅ Connected to Notion: ${result.workspaceName || 'workspace'}`);
      loadStatuses();
      loadNotionDbs();
    } catch (e) {
      showMessage(`❌ Notion OAuth failed: ${e}`);
    }
  };

  const loadNotionDbs = async () => {
    try {
      const dbs = await invoke<any[]>('get_notion_databases');
      setNotionDbs(dbs);
    } catch (e) {
      console.error('[Integrations] Failed to load Notion DBs:', e);
    }
  };

  const saveNotionConfig = async () => {
    try {
      await invoke('set_notion_config', { meetingDbId, tasksDbId });
      showMessage('✅ Notion database configuration saved!');
    } catch (e) {
      showMessage(`❌ Error: ${e}`);
    }
  };

  // ── Google ──
  const saveGoogleCredentials = async () => {
    try {
      await invoke('save_integration_credentials', {
        provider: 'google', clientId: googleId, clientSecret: googleSecret,
      });
      showMessage('✅ Google credentials saved! Click Connect to authorize.');
    } catch (e) {
      showMessage(`❌ Error: ${e}`);
    }
  };

  const connectGoogle = async () => {
    try {
      const url = await invoke<string>('get_google_oauth_url');
      window.open(url, '_blank');
    } catch (e) {
      showMessage(`❌ ${e}`);
    }
  };

  const googleCallback = async (code: string) => {
    try {
      await invoke('google_oauth_callback', { code });
      showMessage('✅ Connected to Google Calendar!');
      loadStatuses();
    } catch (e) {
      showMessage(`❌ Google OAuth failed: ${e}`);
    }
  };

  const disconnectProvider = async (provider: string) => {
    try {
      await invoke('disconnect_integration', { provider });
      showMessage(`Disconnected ${provider}`);
      loadStatuses();
    } catch (e) {
      showMessage(`❌ Error: ${e}`);
    }
  };

  const notionStatus = statuses.find(s => s.provider === 'notion');
  const googleStatus = statuses.find(s => s.provider === 'google_calendar');

  const cardStyle: React.CSSProperties = {
    background: 'rgba(255, 255, 255, 0.03)',
    borderRadius: '12px',
    border: '1px solid rgba(255, 255, 255, 0.06)',
    padding: '20px',
    marginBottom: '16px',
  };

  const inputStyle: React.CSSProperties = {
    flex: 1,
    padding: '10px 14px',
    background: 'rgba(0, 0, 0, 0.2)',
    border: '1px solid rgba(255, 255, 255, 0.08)',
    borderRadius: '8px',
    color: '#e0e0e0',
    fontSize: '13px',
    outline: 'none',
    boxSizing: 'border-box' as const,
  };

  const btnStyle = (active: boolean): React.CSSProperties => ({
    padding: '10px 20px',
    borderRadius: '8px',
    border: 'none',
    background: active ? 'linear-gradient(135deg, #8ab4f8, #bb86fc)' : 'rgba(255,255,255,0.05)',
    color: '#fff',
    fontSize: '13px',
    fontWeight: 600,
    cursor: active ? 'pointer' : 'not-allowed',
    opacity: active ? 1 : 0.5,
  });

  return (
    <div style={{ padding: '24px 32px', height: '100%', overflowY: 'auto' }}>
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
        🔗 Integrations
      </h1>
      <p style={{ margin: '0 0 24px 0', fontSize: '13px', color: '#666' }}>
        Connect external services to export meeting data
      </p>

      {/* Toast */}
      {message && (
        <div
          style={{
            marginBottom: '16px',
            padding: '12px 16px',
            background: message.startsWith('✅')
              ? 'rgba(46, 160, 67, 0.15)'
              : 'rgba(248, 81, 73, 0.15)',
            border: `1px solid ${message.startsWith('✅') ? 'rgba(46, 160, 67, 0.3)' : 'rgba(248, 81, 73, 0.3)'}`,
            borderRadius: '8px',
            fontSize: '13px',
            color: message.startsWith('✅') ? '#3fb950' : '#f85149',
          }}
        >
          {message}
        </div>
      )}

      {/* ── Notion Card ── */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '24px' }}>📓</span>
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#e0e0e0' }}>Notion</h3>
              <span style={{ fontSize: '11px', color: '#666' }}>Export meeting notes + tasks to Notion databases</span>
            </div>
          </div>
          <span
            style={{
              fontSize: '11px',
              fontWeight: 600,
              color: notionStatus?.connected ? '#3fb950' : '#f85149',
              background: notionStatus?.connected ? 'rgba(46, 160, 67, 0.15)' : 'rgba(248, 81, 73, 0.15)',
              padding: '4px 10px',
              borderRadius: '6px',
            }}
          >
            {notionStatus?.connected ? `✓ Connected${notionStatus.workspaceName ? ` — ${notionStatus.workspaceName}` : ''}` : '● Not Connected'}
          </span>
        </div>

        {!notionStatus?.connected ? (
          <>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
              <input style={inputStyle} placeholder="Notion OAuth Client ID" value={notionId} onChange={e => setNotionId(e.target.value)} />
              <input style={inputStyle} type="password" placeholder="Notion OAuth Client Secret" value={notionSecret} onChange={e => setNotionSecret(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button style={btnStyle(!!notionId && !!notionSecret)} onClick={saveNotionCredentials} disabled={!notionId || !notionSecret}>Save Credentials</button>
              <button style={btnStyle(true)} onClick={connectNotion}>Connect Notion →</button>
            </div>
          </>
        ) : (
          <>
            {/* DB Config */}
            <div style={{ marginBottom: '12px' }}>
              <div style={{ fontSize: '12px', color: '#888', marginBottom: '6px', fontWeight: 600 }}>Select Databases:</div>
              <button onClick={loadNotionDbs} style={{ ...btnStyle(true), marginBottom: '8px', fontSize: '11px', padding: '6px 12px' }}>
                🔄 Load Databases
              </button>
              {notionDbs.length > 0 && (
                <div style={{ display: 'flex', gap: '8px', flexDirection: 'column' }}>
                  <select value={meetingDbId} onChange={e => setMeetingDbId(e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                    <option value="">Select Meeting Notes DB</option>
                    {notionDbs.map(db => <option key={db.id} value={db.id}>{db.title}</option>)}
                  </select>
                  <select value={tasksDbId} onChange={e => setTasksDbId(e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                    <option value="">Select Tasks DB</option>
                    {notionDbs.map(db => <option key={db.id} value={db.id}>{db.title}</option>)}
                  </select>
                  <button style={btnStyle(!!meetingDbId && !!tasksDbId)} onClick={saveNotionConfig} disabled={!meetingDbId || !tasksDbId}>
                    Save DB Configuration
                  </button>
                </div>
              )}
            </div>
            <button onClick={() => disconnectProvider('notion')} style={{ fontSize: '11px', background: 'none', border: 'none', color: '#f85149', cursor: 'pointer', padding: 0 }}>
              Disconnect Notion
            </button>
          </>
        )}
      </div>

      {/* ── Google Calendar Card ── */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '24px' }}>📅</span>
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#e0e0e0' }}>Google Calendar</h3>
              <span style={{ fontSize: '11px', color: '#666' }}>Schedule follow-up meetings from action items</span>
            </div>
          </div>
          <span
            style={{
              fontSize: '11px',
              fontWeight: 600,
              color: googleStatus?.connected ? '#3fb950' : '#f85149',
              background: googleStatus?.connected ? 'rgba(46, 160, 67, 0.15)' : 'rgba(248, 81, 73, 0.15)',
              padding: '4px 10px',
              borderRadius: '6px',
            }}
          >
            {googleStatus?.connected ? '✓ Connected' : '● Not Connected'}
          </span>
        </div>

        {!googleStatus?.connected ? (
          <>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
              <input style={inputStyle} placeholder="Google OAuth Client ID" value={googleId} onChange={e => setGoogleId(e.target.value)} />
              <input style={inputStyle} type="password" placeholder="Google OAuth Client Secret" value={googleSecret} onChange={e => setGoogleSecret(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button style={btnStyle(!!googleId && !!googleSecret)} onClick={saveGoogleCredentials} disabled={!googleId || !googleSecret}>Save Credentials</button>
              <button style={btnStyle(true)} onClick={connectGoogle}>Connect Google →</button>
            </div>
          </>
        ) : (
          <button onClick={() => disconnectProvider('google_calendar')} style={{ fontSize: '11px', background: 'none', border: 'none', color: '#f85149', cursor: 'pointer', padding: 0 }}>
            Disconnect Google Calendar
          </button>
        )}
      </div>

      {/* ── Email Card ── */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
          <span style={{ fontSize: '24px' }}>✉️</span>
          <div>
            <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#e0e0e0' }}>Follow-Up Emails</h3>
            <span style={{ fontSize: '11px', color: '#666' }}>Draft and send meeting follow-up emails</span>
          </div>
        </div>
        <div style={{ fontSize: '12px', color: '#888', padding: '8px 12px', background: 'rgba(0,0,0,0.1)', borderRadius: '6px' }}>
          ✓ Uses your default email client via <code style={{ color: '#8ab4f8' }}>mailto:</code> — no configuration needed.
          Click "Draft Email" on any meeting's review screen to generate and send.
        </div>
      </div>

      {/* ── Notifications Card ── */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
          <span style={{ fontSize: '24px' }}>🔔</span>
          <div>
            <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#e0e0e0' }}>OS Notifications</h3>
            <span style={{ fontSize: '11px', color: '#666' }}>Set reminders from action items</span>
          </div>
        </div>
        <div style={{ fontSize: '12px', color: '#888', padding: '8px 12px', background: 'rgba(0,0,0,0.1)', borderRadius: '6px' }}>
          ✓ Built-in — uses system notifications. Set reminders from any meeting's review screen.
        </div>
      </div>
    </div>
  );
};
