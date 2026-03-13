import { useState, useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';

export function AudioVisualizer() {
  const [micLevel, setMicLevel] = useState<number>(0);
  const [loopbackLevel, setLoopbackLevel] = useState<number>(0);

  useEffect(() => {
    let unlistenMic: () => void;
    let unlistenLoopback: () => void;

    async function setupListeners() {
      unlistenMic = await listen<number>('audio_level_mic', (event) => {
        // Clamp and scale RMS (usually 0.0 to 1.0 but highly peaked)
        setMicLevel(Math.min(event.payload * 5, 1.0));
      });

      unlistenLoopback = await listen<number>('audio_level_loopback', (event) => {
        setLoopbackLevel(Math.min(event.payload * 5, 1.0));
      });
    }

    setupListeners();

    return () => {
      if (unlistenMic) unlistenMic();
      if (unlistenLoopback) unlistenLoopback();
    };
  }, []);

  const renderBar = (level: number, color: string) => (
    <div style={{ width: '100%', height: '10px', background: '#333', borderRadius: '5px', overflow: 'hidden' }}>
      <div 
        style={{ 
          width: `${(level * 100).toFixed(0)}%`, 
          height: '100%', 
          background: color,
          transition: 'width 0.1s ease-out' 
        }} 
      />
    </div>
  );

  return (
    <div style={{ padding: '15px', background: '#222', borderRadius: '8px', marginBottom: '20px' }}>
      <h3 style={{ margin: '0 0 10px 0', fontSize: '14px', color: '#ccc' }}>Live Audio Visualizer</h3>
      
      <div style={{ marginBottom: '10px' }}>
        <p style={{ margin: '0 0 5px 0', fontSize: '12px' }}>Microphone (You)</p>
        {renderBar(micLevel, '#4CAF50')}
      </div>
      
      <div>
        <p style={{ margin: '0 0 5px 0', fontSize: '12px' }}>System Output (Others)</p>
        {renderBar(loopbackLevel, '#2196F3')}
      </div>
    </div>
  );
}


