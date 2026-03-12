import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { NavSidebar } from './components/NavSidebar';
import { AudioSetupWizard } from './components/AudioSetupWizard';
import { AudioVisualizer } from './components/AudioVisualizer';
import { TranscriptPane } from './components/TranscriptPane';
import { InsightsPanel } from './components/InsightsPanel';
import { HomeView } from './views/HomeView';
import { ReviewView } from './views/ReviewView';
import { IntegrationsView } from './views/IntegrationsView';
import './App.css';

function App() {
  // Router state
  const [currentView, setCurrentView] = useState('home');
  const [reviewMeetingId, setReviewMeetingId] = useState<string | null>(null);

  // Live meeting state
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [setupComplete, setSetupComplete] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [apiKeyReady, setApiKeyReady] = useState(false);

  useEffect(() => {
    invoke<string | null>('get_api_key', { provider: 'deepgram' }).then(key => {
      if (key) {
        setApiKey(key);
        setApiKeyReady(true);
      }
    });
  }, []);

  const saveApiKey = async () => {
    if (!apiKey) return;
    try {
      await invoke('set_api_key', { provider: 'deepgram', key: apiKey });
      setApiKeyReady(true);
      addLog('✅ Deepgram API Key saved!');
    } catch (e) {
      addLog(`❌ Error saving API key: ${e}`);
    }
  };

  const addLog = (msg: string) => setLog((prev) => [...prev, msg]);

  const testCreateMeeting = async () => {
    try {
      const id = crypto.randomUUID();
      await invoke('create_meeting', {
        id,
        title: 'Meeting - ' + new Date().toLocaleTimeString(),
      });
      setMeetingId(id);
      addLog(`✅ Meeting created: ${id.slice(0, 8)}...`);
    } catch (e) {
      addLog(`❌ Error creating meeting: ${e}`);
    }
  };

  const startRecording = async () => {
    if (!meetingId) {
      addLog(`⚠️ Create a meeting first.`);
      return;
    }
    try {
      await invoke('start_audio_capture_to_disk', { meetingId });
      setIsRecording(true);
      addLog(`🎤 Recording started`);
    } catch (e) {
      addLog(`❌ Error starting capture: ${e}`);
    }
  };

  const stopRecording = async () => {
    try {
      await invoke('stop_audio_capture_to_disk');
      setIsRecording(false);
      // End the meeting and navigate to review
      if (meetingId) {
        try {
          await invoke('end_meeting', { meetingId });
        } catch (_) {}
        addLog(`🛑 Recording stopped — opening review...`);
        setReviewMeetingId(meetingId);
        setCurrentView('review');
        setMeetingId(null);
      }
    } catch (e) {
      addLog(`❌ Error stopping capture: ${e}`);
    }
  };

  const highlightLast30s = async () => {
    if (!meetingId) return;
    try {
      await invoke('add_manual_highlight', {
        meetingId,
        content: `Manual highlight at ${new Date().toLocaleTimeString()}`,
      });
      addLog(`💡 Highlight added`);
    } catch (e) {
      addLog(`❌ Error adding highlight: ${e}`);
    }
  };

  const handleNavigate = (view: string) => {
    if (view === 'review' && reviewMeetingId) {
      setCurrentView('review');
    } else {
      setCurrentView(view);
      if (view !== 'review') setReviewMeetingId(null);
    }
  };

  const handleNavigateToReview = (meetId: string) => {
    setReviewMeetingId(meetId);
    setCurrentView('review');
  };

  const renderContent = () => {
    // Review view
    if (currentView === 'review' && reviewMeetingId) {
      return (
        <ReviewView
          meetingId={reviewMeetingId}
          onBack={() => {
            setCurrentView('home');
            setReviewMeetingId(null);
          }}
        />
      );
    }

    // Home view
    if (currentView === 'home') {
      return <HomeView onNavigateToReview={handleNavigateToReview} />;
    }

    // Integrations view
    if (currentView === 'integrations') {
      return <IntegrationsView />;
    }

    // Settings view
    if (currentView === 'settings') {
      return (
        <div style={{ padding: '24px 32px' }}>
          <h1
            style={{
              margin: '0 0 24px 0',
              fontSize: '24px',
              fontWeight: 700,
              background: 'linear-gradient(135deg, #8ab4f8, #bb86fc)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            Settings
          </h1>

          {/* API Key */}
          <div
            style={{
              background: 'rgba(255, 255, 255, 0.03)',
              borderRadius: '12px',
              border: '1px solid rgba(255, 255, 255, 0.06)',
              padding: '20px',
              marginBottom: '16px',
            }}
          >
            <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: 600, color: '#e0e0e0' }}>
              🔑 Deepgram API Key
            </h3>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Enter Deepgram API Key"
                style={{
                  flex: 1,
                  padding: '10px 14px',
                  background: 'rgba(0, 0, 0, 0.2)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: '8px',
                  color: '#e0e0e0',
                  fontSize: '13px',
                  outline: 'none',
                }}
              />
              <button
                onClick={saveApiKey}
                style={{
                  padding: '10px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #8ab4f8, #bb86fc)',
                  color: '#fff',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Save
              </button>
            </div>
            {apiKeyReady && (
              <div style={{ marginTop: '8px', fontSize: '12px', color: '#3fb950' }}>
                ✓ API Key configured
              </div>
            )}
          </div>

          {/* Audio Setup */}
          <div
            style={{
              background: 'rgba(255, 255, 255, 0.03)',
              borderRadius: '12px',
              border: '1px solid rgba(255, 255, 255, 0.06)',
              padding: '20px',
            }}
          >
            <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: 600, color: '#e0e0e0' }}>
              🎤 Audio Devices
            </h3>
            <AudioSetupWizard onComplete={() => setSetupComplete(true)} />
          </div>
        </div>
      );
    }

    // Live Meeting view (default)
    return (
      <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', height: '100%', gap: '12px' }}>
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 0',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <h1
              style={{
                margin: 0,
                fontSize: '20px',
                fontWeight: 700,
                background: 'linear-gradient(135deg, #8ab4f8, #bb86fc)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }}
            >
              Dory AI
            </h1>
            {isRecording && (
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  color: '#ff4444',
                  background: 'rgba(255, 68, 68, 0.1)',
                  padding: '4px 10px',
                  borderRadius: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  animation: 'pulse 1.5s infinite',
                }}
              >
                <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', background: '#ff4444' }} />
                RECORDING
              </span>
            )}
          </div>
        </div>

        {/* API key warning */}
        {!apiKeyReady && (
          <div
            style={{
              background: 'rgba(244, 162, 97, 0.1)',
              border: '1px solid rgba(244, 162, 97, 0.2)',
              borderRadius: '8px',
              padding: '12px 16px',
              fontSize: '13px',
              color: '#f4a261',
              flexShrink: 0,
            }}
          >
            ⚠️ Configure your Deepgram API key in Settings before recording
          </div>
        )}

        {/* Controls */}
        <div style={{ display: 'flex', gap: '8px', flexShrink: 0, flexWrap: 'wrap' }}>
          <button
            onClick={testCreateMeeting}
            disabled={isRecording}
            style={{
              padding: '10px 18px',
              borderRadius: '8px',
              border: 'none',
              background: isRecording ? 'rgba(255,255,255,0.05)' : 'linear-gradient(135deg, #8ab4f8, #bb86fc)',
              color: '#fff',
              fontSize: '13px',
              fontWeight: 600,
              cursor: isRecording ? 'not-allowed' : 'pointer',
              opacity: isRecording ? 0.5 : 1,
            }}
          >
            + New Meeting
          </button>

          {!isRecording ? (
            <button
              onClick={startRecording}
              disabled={!meetingId || !apiKeyReady}
              style={{
                padding: '10px 18px',
                borderRadius: '8px',
                border: 'none',
                background: meetingId && apiKeyReady ? '#22c55e' : 'rgba(255,255,255,0.05)',
                color: '#fff',
                fontSize: '13px',
                fontWeight: 600,
                cursor: meetingId && apiKeyReady ? 'pointer' : 'not-allowed',
                opacity: meetingId && apiKeyReady ? 1 : 0.5,
              }}
            >
              ▶ Start Recording
            </button>
          ) : (
            <button
              onClick={stopRecording}
              style={{
                padding: '10px 18px',
                borderRadius: '8px',
                border: 'none',
                background: '#ef4444',
                color: '#fff',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              ⏹ Stop Recording
            </button>
          )}

          <button
            onClick={highlightLast30s}
            disabled={!isRecording}
            style={{
              padding: '10px 18px',
              borderRadius: '8px',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              background: isRecording ? 'rgba(244, 162, 97, 0.15)' : 'rgba(255,255,255,0.03)',
              color: isRecording ? '#f4a261' : '#555',
              fontSize: '13px',
              fontWeight: 500,
              cursor: isRecording ? 'pointer' : 'not-allowed',
              opacity: isRecording ? 1 : 0.5,
            }}
          >
            💡 Highlight Last 30s
          </button>
        </div>

        {/* Visualizer */}
        {isRecording && (
          <div style={{ flexShrink: 0 }}>
            <AudioVisualizer />
          </div>
        )}

        {/* 3-column live content */}
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: isRecording ? '1fr 1fr' : '1fr',
            gap: '12px',
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          {/* Transcript */}
          <div
            style={{
              background: 'rgba(255, 255, 255, 0.03)',
              borderRadius: '12px',
              border: '1px solid rgba(255, 255, 255, 0.06)',
              padding: '12px',
              overflowY: 'auto',
            }}
          >
            <h3 style={{ margin: '0 0 8px 0', fontSize: '13px', fontWeight: 600, color: '#8ab4f8' }}>
              📝 Live Transcript
            </h3>
            <TranscriptPane />
          </div>

          {/* AI Insights (visible when recording) */}
          {isRecording && meetingId && (
            <div
              style={{
                background: 'rgba(255, 255, 255, 0.03)',
                borderRadius: '12px',
                border: '1px solid rgba(255, 255, 255, 0.06)',
                padding: '12px',
                overflowY: 'auto',
              }}
            >
              <InsightsPanel meetingId={meetingId} />
            </div>
          )}
        </div>

        {/* Log */}
        {log.length > 0 && (
          <div
            style={{
              maxHeight: '80px',
              overflowY: 'auto',
              fontSize: '11px',
              color: '#555',
              padding: '8px',
              background: 'rgba(0, 0, 0, 0.2)',
              borderRadius: '6px',
              fontFamily: 'monospace',
              flexShrink: 0,
            }}
          >
            {log.slice(-5).map((l, i) => (
              <div key={i}>{l}</div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      style={{
        fontFamily: "'Inter', 'SF Pro Display', sans-serif",
        color: '#fff',
        background: 'linear-gradient(180deg, #0a0e17 0%, #111827 100%)',
        height: '100vh',
        display: 'flex',
        overflow: 'hidden',
      }}
    >
      <NavSidebar
        currentView={currentView}
        onNavigate={handleNavigate}
        isRecording={isRecording}
      />

      <main style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
        {renderContent()}
      </main>
    </div>
  );
}

export default App;
