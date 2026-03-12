import React, { useRef, useEffect, useState } from 'react';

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

  // Generate a fake waveform from audio metadata (real waveform would require decoding)
  useEffect(() => {
    if (duration > 0) {
      const bars = 200;
      const data: number[] = [];
      for (let i = 0; i < bars; i++) {
        // Pseudo-random but deterministic waveform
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
        ? 'rgba(138, 180, 248, 0.8)'
        : 'rgba(255, 255, 255, 0.15)';
      ctx.fillRect(x + 0.5, y, Math.max(barWidth - 1, 1), barH);
    });

    // Playhead line
    const playheadX = progress * width;
    ctx.strokeStyle = '#8ab4f8';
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

  return (
    <div
      style={{
        background: 'rgba(255, 255, 255, 0.03)',
        borderRadius: '12px',
        border: '1px solid rgba(255, 255, 255, 0.06)',
        padding: '16px',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span style={{ fontSize: '14px', fontWeight: 600, color: '#8ab4f8' }}>🎵 Audio Player</span>
      </div>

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

          {/* Waveform */}
          <canvas
            ref={canvasRef}
            onClick={handleCanvasClick}
            style={{
              width: '100%',
              height: '80px',
              cursor: 'pointer',
              borderRadius: '8px',
              background: 'rgba(0, 0, 0, 0.2)',
            }}
          />

          {/* Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <button
              onClick={togglePlay}
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '50%',
                border: 'none',
                background: 'linear-gradient(135deg, #8ab4f8, #bb86fc)',
                color: '#fff',
                fontSize: '14px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {isPlaying ? '⏸' : '▶'}
            </button>

            <span style={{ fontSize: '12px', color: '#888', fontFamily: 'monospace' }}>
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>

            {/* Progress bar */}
            <div
              style={{
                flex: 1,
                height: '4px',
                background: 'rgba(255, 255, 255, 0.08)',
                borderRadius: '2px',
                overflow: 'hidden',
                cursor: 'pointer',
              }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const audio = audioRef.current;
                if (!audio || !duration) return;
                const seekTime = ((e.clientX - rect.left) / rect.width) * duration;
                audio.currentTime = seekTime;
                onTimeUpdate(seekTime);
              }}
            >
              <div
                style={{
                  width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, #8ab4f8, #bb86fc)',
                  borderRadius: '2px',
                  transition: 'width 0.1s linear',
                }}
              />
            </div>
          </div>
        </>
      ) : (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#444' }}>
          <span>No audio recording available</span>
        </div>
      )}
    </div>
  );
};
