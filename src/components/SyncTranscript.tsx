import React, { useRef, useEffect } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { buildParticipantVisualMap } from '@/lib/participantLabels';
import { FileText } from 'lucide-react';

interface TranscriptChunk {
  id: string;
  startTimeMs: number;
  endTimeMs: number;
  speakerId: string;
  participantId?: string | null;
  content: string;
}

interface SyncTranscriptProps {
  chunks: TranscriptChunk[];
  currentTimeMs: number;
  onSeek: (timeMs: number) => void;
  highlightedChunkId?: string | null;
}

function formatMs(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const SyncTranscript: React.FC<SyncTranscriptProps> = ({
  chunks,
  currentTimeMs,
  onSeek,
  highlightedChunkId,
}) => {
  const activeRef = useRef<HTMLDivElement>(null);
  const participantVisualMap = buildParticipantVisualMap(
    chunks.map((chunk) => chunk.participantId || chunk.speakerId),
  );

  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [currentTimeMs]);

  return (
    <TooltipProvider delay={200}>
      <Card className="glass-card border-white/[0.06] bg-white/[0.03] flex flex-col overflow-hidden">
        <CardHeader className="py-3 px-4 shrink-0 border-b border-white/5">
          <CardTitle className="text-sm font-semibold text-blue-400 flex items-center gap-2">
            <FileText className="w-4 h-4" />
            Transcript
            <span className="ml-auto text-xs text-zinc-600 font-normal">{chunks.length} segments</span>
          </CardTitle>
        </CardHeader>

        <CardContent className="p-2 flex-1 overflow-hidden">
          {chunks.length === 0 ? (
            <div className="flex items-center justify-center h-full text-zinc-600 text-sm">
              No transcript data available
            </div>
          ) : (
            <ScrollArea className="h-full">
              <div className="flex flex-col gap-0.5 pr-2">
                {chunks.map((chunk) => {
                  const isActive = currentTimeMs >= chunk.startTimeMs && currentTimeMs <= chunk.endTimeMs;
                  const isHighlighted = chunk.id === highlightedChunkId;
                  const participantKey = chunk.participantId || chunk.speakerId;
                  const participant = participantVisualMap[participantKey];
                  const gradient = participant?.gradient ?? 'from-zinc-500 to-zinc-400';

                  return (
                    <div
                      key={chunk.id}
                      ref={isActive ? activeRef : undefined}
                      onClick={() => onSeek(chunk.startTimeMs)}
                      className={`flex gap-2.5 px-3 py-2.5 rounded-lg cursor-pointer transition-colors duration-150 ${
                        isActive
                          ? 'bg-blue-500/10 border-l-2 border-blue-400'
                          : isHighlighted
                          ? 'bg-orange-500/10 border-l-2 border-orange-400'
                          : 'border-l-2 border-transparent hover:bg-white/[0.04]'
                      }`}
                    >
                      {/* Speaker Avatar */}
                      <Avatar className="w-6 h-6 shrink-0 mt-0.5">
                        <AvatarFallback
                          className={`bg-gradient-to-br ${gradient} text-[10px] font-bold text-white`}
                        >
                          {chunk.speakerId.charAt(0).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>

                      {/* Content */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className={`text-xs font-semibold ${isActive ? 'text-blue-300' : 'text-zinc-400'}`}>
                            {chunk.speakerId}
                          </span>
                          <Tooltip>
                            <TooltipTrigger>
                              <span className="text-[10px] text-zinc-600 font-mono cursor-default">
                                {formatMs(chunk.startTimeMs)}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>
                              Click to jump to {formatMs(chunk.startTimeMs)}
                            </TooltipContent>
                          </Tooltip>
                        </div>
                        <p className={`text-sm leading-relaxed ${isActive ? 'text-zinc-100 font-medium' : 'text-zinc-400'}`}>
                          {chunk.content}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </TooltipProvider>
  );
};


