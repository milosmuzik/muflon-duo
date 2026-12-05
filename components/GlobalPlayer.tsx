'use client';

import { useEffect, useRef, useState } from 'react';

interface GlobalPlayerProps {
  streamUrl: string;
  initialNowPlaying: string | null;
  initialTimeUtc: string | null;
}

export function GlobalPlayer({
  streamUrl,
  initialNowPlaying,
  initialTimeUtc,
}: GlobalPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [nowPlaying, setNowPlaying] = useState(initialNowPlaying);
  const [statusText, setStatusText] = useState<string>(
    initialTimeUtc ? `Logged at ${initialTimeUtc}` : 'Ready to stream'
  );

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      audio.pause();
      audio.src = '';
      setIsPlaying(false);
    } else {
      audio.src = streamUrl;
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setStatusText('Click Play again to start audio');
      }
    }
  };

  useEffect(() => {
    const sync = async () => {
      try {
        const res = await fetch('/api/sync-stream', { cache: 'no-store' });
        const data = await res.json();
        if (data.nowPlaying) {
          setNowPlaying(data.nowPlaying);
          const utcNow = new Date().toISOString().slice(11, 16) + ' UTC';
          setStatusText(`Live sync • ${utcNow}`);
        }
      } catch {
        // tiché selhání při výpadku sítě
      }
    };

    sync();
    const interval = setInterval(sync, 30000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div
      style={{
        backgroundColor: '#161618',
        border: '1px solid #facc15',
        borderRadius: 12,
        padding: 24,
        marginBottom: 32,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 20,
        flexWrap: 'wrap',
      }}
    >
      <audio ref={audioRef} preload="none" />

      <div style={{ flex: 1, minWidth: 220 }}>
        <div style={{ color: '#facc15', fontSize: 12, fontWeight: 700, letterSpacing: 1 }}>
          NOW PLAYING • LIVE STREAM
        </div>
        <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
          {nowPlaying || 'Connecting to stream metadata...'}
        </div>
        <div style={{ fontSize: 12, color: '#71717a', marginTop: 6 }}>{statusText}</div>
      </div>

      <button
        onClick={togglePlay}
        style={{
          backgroundColor: isPlaying ? '#27272a' : '#facc15',
          color: isPlaying ? '#facc15' : '#0b0b0c',
          border: '2px solid #facc15',
          borderRadius: 999,
          padding: '14px 28px',
          fontSize: 16,
          fontWeight: 800,
          cursor: 'pointer',
          letterSpacing: 0.5,
        }}
      >
        {isPlaying ? '■ STOP STREAM' : '▶ PLAY LIVE'}
      </button>
    </div>
  );
}
