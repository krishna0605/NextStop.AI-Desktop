import { useState, useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { buildParticipantVisualMap } from '@/lib/participantLabels';

export interface TranscriptChunk {
  id: string;
  meeting_id: string;
  speaker_id: string;
  participant_id?: string | null;
  speaker_label?: string | null;
  content: string;
  is_final: boolean;
}

interface ParticipantRenamePayload {
  meetingId: string;
  participantId: string;
  label?: string | null;
}

interface TranscriptPaneProps {
  meetingId?: string | null;
}

export function TranscriptPane({ meetingId }: TranscriptPaneProps) {
  const [chunks, setChunks] = useState<TranscriptChunk[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setChunks([]);
  }, [meetingId]);

  useEffect(() => {
    if (!meetingId) {
      setChunks([]);
      return;
    }

    let unlisten: () => void;
    let unlistenParticipantRename: () => void;

    async function setupListener() {
      unlisten = await listen<TranscriptChunk>('live_transcript_update', (event) => {
        const newChunk = event.payload;
        if (!newChunk || newChunk.meeting_id !== meetingId) {
          return;
        }

        setChunks((prev) => {
          if (!newChunk.is_final) {
            const last = prev[prev.length - 1];
            if (
              last &&
              !last.is_final &&
              last.meeting_id === newChunk.meeting_id &&
              last.speaker_id === newChunk.speaker_id
            ) {
              return [...prev.slice(0, -1), newChunk];
            }
          } else {
            const last = prev[prev.length - 1];
            if (
              last &&
              !last.is_final &&
              last.meeting_id === newChunk.meeting_id &&
              last.speaker_id === newChunk.speaker_id
            ) {
              return [...prev.slice(0, -1), newChunk];
            }
          }
          return [...prev, newChunk];
        });
      });

      unlistenParticipantRename = await listen<ParticipantRenamePayload>(
        'participants_changed',
        (event) => {
          const payload = event.payload;
          if (!payload || payload.meetingId !== meetingId || !payload.label) {
            return;
          }

          setChunks((prev) =>
            prev.map((chunk) =>
              chunk.participant_id === payload.participantId
                ? { ...chunk, speaker_label: payload.label ?? chunk.speaker_label }
                : chunk,
            ),
          );
        },
      );
    }

    setupListener();
    return () => {
      if (unlisten) {
        unlisten();
      }
      if (unlistenParticipantRename) {
        unlistenParticipantRename();
      }
    };
  }, [meetingId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [chunks]);

  if (chunks.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/5">
          <span className="text-xs font-semibold uppercase tracking-[0.22em] text-zinc-600">
            Mic
          </span>
        </div>
        <p className="text-sm italic text-zinc-600">Waiting for participants to speak...</p>
      </div>
    );
  }

  const participantVisualMap = buildParticipantVisualMap(
    chunks.map((chunk) => chunk.speaker_label || chunk.speaker_id),
  );

  return (
    <ScrollArea className="h-full pr-2">
      <div ref={scrollRef} className="flex flex-col gap-3 pb-2">
        {chunks.map((chunk, idx) => {
          const displayLabel = chunk.speaker_label || chunk.speaker_id;
          const participant = participantVisualMap[displayLabel];
          const gradient = participant?.gradient ?? 'from-zinc-500 to-zinc-400';
          const initials = displayLabel.charAt(0).toUpperCase() || 'P';

          return (
            <div key={`${chunk.id}-${idx}`} className="flex items-end gap-2.5">
              <Avatar className="h-7 w-7 shrink-0">
                <AvatarFallback
                  className={`bg-gradient-to-br ${gradient} text-xs font-bold text-white`}
                >
                  {initials}
                </AvatarFallback>
              </Avatar>

              <div className="flex max-w-[80%] flex-col items-start gap-0.5">
                <span className="px-1 text-[10px] font-medium text-zinc-600">
                  {displayLabel}
                </span>
                <div
                  className={`rounded-2xl rounded-bl-sm bg-zinc-800/80 px-4 py-2.5 text-sm leading-relaxed text-zinc-200 ${
                    !chunk.is_final ? 'italic opacity-60' : ''
                  }`}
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
