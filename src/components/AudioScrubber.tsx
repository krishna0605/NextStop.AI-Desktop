import React, { useRef, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Music, Play, Pause } from 'lucide-react';

interface AudioScrubberProps {
  audioPath: string | null;
  currentTime: number;
  onTimeUpdate: (time: number) => void;
  onPlayStateChange?: (playing: boolean) => void;
}

export const AudioScrubber: React.FC<AudioScrubberProps> = ({
  audioPath,
  currentTime,
  onTimeUpdate,
  onPlayStateChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [waveformData, setWaveformData] = useState<number[]>([]);

  // Generate a fake waveform from audio metadata
  useEffect(() => {
    if (duration > 0) {
      const bars = 200;
      const data: number[] = [];
      for (let i = 0; i < bars; i++) {
        data.push(0.15 + Math.abs(Math.sin(i * 0.3) * Math.cos(i * 0.17)) * 0.85);
      }
      setWaveformData(data);
    }
  }, [duration]);

  // Draw waveform on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || waveformData.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const width = rect.width;
    const height = rect.height;
    const barWidth = width / waveformData.length;
    const progress = duration > 0 ? currentTime / duration : 0;

    ctx.clearRect(0, 0, width, height);

    waveformData.forEach((val, i) => {
      const x = i * barWidth;
      const barH = val * height * 0.8;
      const y = (height - barH) / 2;
      const isPlayed = i / waveformData.length <= progress;

      ctx.fillStyle = isPlayed
        ? 'rgba(255, 255, 255, 0.6)'
        : 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(x + 0.5, y, Math.max(barWidth - 1, 1), barH);
    });

    // Playhead line
    const playheadX = progress * width;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, height);
    ctx.stroke();
  }, [waveformData, currentTime, duration]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const audio = audioRef.current;
    if (!canvas || !audio || !duration) return;

    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const seekTime = (clickX / rect.width) * duration;
    audio.currentTime = seekTime;
    onTimeUpdate(seekTime);
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      audio.pause();
    } else {
      audio.play().catch(console.error);
    }
    setIsPlaying(!isPlaying);
    onPlayStateChange?.(!isPlaying);
  };

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const sliderValue = duration > 0 ? [(currentTime / duration) * 100] : [0];

  return (
    <Card className="bg-[#1C1C1C] border-white/[0.06] h-full flex flex-col">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold text-white flex items-center gap-2">
          <Music className="w-4 h-4 text-zinc-400" /> Audio Player
        </CardTitle>
      </CardHeader>

      <CardContent className="flex-1 flex flex-col gap-3">
        {audioPath ? (
          <>
            <audio
              ref={audioRef}
              src={audioPath}
              onLoadedMetadata={() => {
                const audio = audioRef.current;
                if (audio) setDuration(audio.duration);
              }}
              onTimeUpdate={() => {
                const audio = audioRef.current;
                if (audio) onTimeUpdate(audio.currentTime);
              }}
              onEnded={() => {
                setIsPlaying(false);
                onPlayStateChange?.(false);
              }}
            />

            {/* Waveform Canvas */}
            <canvas
              ref={canvasRef}
              onClick={handleCanvasClick}
              className="w-full h-20 cursor-pointer rounded-lg bg-black/30"
            />

            {/* Controls */}
            <div className="flex items-center gap-3">
              <Button
                onClick={togglePlay}
                size="icon"
                className="w-9 h-9 rounded-full bg-white text-black hover:bg-zinc-200 cursor-pointer shrink-0"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
              </Button>

              <span className="text-xs text-zinc-500 font-mono shrink-0 w-20">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>

              <div className="flex-1">
                <Slider
                  value={sliderValue}
                  onValueChange={(val) => {
                    if (Array.isArray(val) && audioRef.current && duration) {
                      const seekTime = (val[0] / 100) * duration;
                      audioRef.current.currentTime = seekTime;
                      onTimeUpdate(seekTime);
                    }
                  }}
                  max={100}
                  step={0.1}
                  className="cursor-pointer"
                />
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-zinc-600">
            <span className="text-sm">No audio recording available</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
