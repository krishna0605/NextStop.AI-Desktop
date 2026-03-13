import React, { useRef, useEffect } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { FileText } from 'lucide-react';

const SPEAKER_PALETTE: Record<string, { bg: string; text: string }> = {
  'You':       { bg: 'bg-blue-500',    text: 'text-white' },
  'Others':    { bg: 'bg-purple-500',  text: 'text-white' },
  'Speaker 1': { bg: 'bg-orange-500',  text: 'text-white' },
  'Speaker 2': { bg: 'bg-teal-500',    text: 'text-white' },
  'Speaker 3': { bg: 'bg-rose-500',    text: 'text-white' },
};

const getSpeakerStyle = (speakerId: string) =>
  SPEAKER_PALETTE[speakerId] || { bg: 'bg-zinc-500', text: 'text-white' };

interface TranscriptChunk {
  id: string;
  startTimeMs: number;
  endTimeMs: number;
  speakerId: string;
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
                  const speakerStyle = getSpeakerStyle(chunk.speakerId);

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
                        <AvatarFallback className={`${speakerStyle.bg} ${speakerStyle.text} text-[10px] font-bold`}>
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


