import { useState, useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';

export interface TranscriptChunk {
  id: string;
  meeting_id: string;
  speaker_id: string;
  content: string;
  is_final: boolean;
}

const SPEAKER_COLORS: Record<string, string> = {
  'You': 'from-purple-500 to-pink-500',
  'Others': 'from-amber-500 to-orange-500',
  'Speaker 1': 'from-blue-500 to-cyan-500',
  'Speaker 2': 'from-emerald-500 to-teal-500',
  'Speaker 3': 'from-rose-500 to-red-500',
};

const getSpeakerGradient = (speakerId: string) =>
  SPEAKER_COLORS[speakerId] || 'from-zinc-500 to-zinc-400';

const isSelf = (speakerId: string) => speakerId === 'You';

export function TranscriptPane() {
  const [chunks, setChunks] = useState<TranscriptChunk[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let unlisten: () => void;

    async function setupListener() {
      unlisten = await listen<TranscriptChunk>('live_transcript_update', (event) => {
        const newChunk = event.payload;

        setChunks((prev) => {
          if (!newChunk.is_final) {
            const last = prev[prev.length - 1];
            if (last && !last.is_final && last.speaker_id === newChunk.speaker_id) {
              return [...prev.slice(0, -1), newChunk];
            }
          } else {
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
    return () => { if (unlisten) unlisten(); };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [chunks]);

  if (chunks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center gap-3">
        <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center">
          <span className="text-zinc-600 text-lg">🎤</span>
        </div>
        <p className="text-sm text-zinc-600 italic">Waiting for speech...</p>
      </div>
    );
  }

  return (
    <ScrollArea className="h-full pr-2">
      <div ref={scrollRef} className="flex flex-col gap-3 pb-2">
        {chunks.map((chunk, idx) => {
          const self = isSelf(chunk.speaker_id);
          const gradient = getSpeakerGradient(chunk.speaker_id);
          const initials = chunk.speaker_id.charAt(0).toUpperCase();

          return (
            <div
              key={`${chunk.id}-${idx}`}
              className={`flex gap-2.5 items-end ${self ? 'flex-row-reverse' : 'flex-row'}`}
            >
              {/* Speaker avatar */}
              <Avatar className="w-7 h-7 shrink-0">
                <AvatarFallback className={`bg-gradient-to-br ${gradient} text-white text-xs font-bold`}>
                  {initials}
                </AvatarFallback>
              </Avatar>

              {/* Bubble */}
              <div className={`max-w-[80%] flex flex-col gap-0.5 ${self ? 'items-end' : 'items-start'}`}>
                <span className="text-[10px] text-zinc-600 px-1 font-medium">
                  {chunk.speaker_id}
                </span>
                <div
                  className={`px-4 py-2.5 rounded-2xl text-sm leading-relaxed ${
                    self
                      ? 'bg-purple-500/20 text-purple-100 rounded-br-sm'
                      : 'bg-zinc-800/80 text-zinc-200 rounded-bl-sm'
                  } ${!chunk.is_final ? 'opacity-60 italic' : ''}`}
                >
                  {chunk.content}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </ScrollArea>
  );
}


