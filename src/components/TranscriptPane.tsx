import { useState, useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';

export interface TranscriptChunk {
  id: string;
  meeting_id: string;
  speaker_id: string;
  content: string;
  is_final: boolean;
}

export function TranscriptPane() {
  const [chunks, setChunks] = useState<TranscriptChunk[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let unlisten: () => void;

    async function setupListener() {
      unlisten = await listen<TranscriptChunk>('live_transcript_update', (event) => {
        const newChunk = event.payload;
        console.log("[TranscriptPane] Received chunk: ", newChunk);

        setChunks((prev) => {
          if (!newChunk.is_final) {
            // Replace the last interim ONLY if it's from the SAME speaker, else append
            const last = prev[prev.length - 1];
            if (last && !last.is_final && last.speaker_id === newChunk.speaker_id) {
              return [...prev.slice(0, -1), newChunk];
            }
          } else {
            // If the incoming is final, and the last is interim from SAME speaker, pop the interim and append final
            const last = prev[prev.length - 1];
            if (last && !last.is_final && last.speaker_id === newChunk.speaker_id) {
                return [...prev.slice(0, -1), newChunk];
            }
          }
          
          return [...prev, newChunk];
        });
      });
    }

    setupListener();

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    // Auto-scroll to bottom
    if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [chunks]);

  return (
    <div style={{ background: '#222', borderRadius: '8px', padding: '15px', display: 'flex', flexDirection: 'column', height: '100%' }}>
      <h3 style={{ margin: '0 0 10px 0', fontSize: '14px', color: '#ccc' }}>Live Transcript</h3>
      
      <div 
        ref={scrollRef}
        style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}
      >
        {chunks.length === 0 ? (
            <p style={{ color: '#666', fontStyle: 'italic', fontSize: '13px' }}>Waiting for speech...</p>
        ) : (
            chunks.map((chunk, idx) => (
            <div key={`${chunk.id}-${idx}`} style={{ display: 'flex', gap: '8px' }}>
                <div style={{ flexShrink: 0, width: '70px', color: chunk.speaker_id === 'You' ? '#4CAF50' : '#FF9800', fontSize: '13px', fontWeight: 'bold' }}>
                {chunk.speaker_id}
                </div>
                <div style={{ color: chunk.is_final ? '#fff' : '#aaa', fontSize: '14px', flex: 1 }}>
                {chunk.content}
                </div>
            </div>
            ))
        )}
      </div>
    </div>
  );
}
