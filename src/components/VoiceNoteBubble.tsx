'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { decryptBytes, formatVoiceDuration, type VoiceNotePayload } from '@/lib/e2ee';
import { getVoiceNoteUrl } from '@/app/actions/voiceNotes';

const DEFAULT_PEAKS = [
  0.25, 0.5, 0.8, 0.45, 0.9, 0.6, 0.35, 0.75, 0.95, 0.55, 0.4, 0.7,
  0.85, 0.5, 0.65, 0.9, 0.4, 0.75, 0.6, 0.8, 0.45, 0.6, 0.35, 0.25,
];

export function VoiceNoteBubble({
  chatId,
  payload,
  chatKey,
  isMine,
}: {
  chatId: string;
  payload: VoiceNotePayload;
  chatKey: CryptoKey | null;
  isMine: boolean;
}) {
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(payload.durationSec);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);
  const [loadError, setLoadError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedRef = useRef<boolean>(false);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      loadedRef.current = false;
    };
  }, []);

  const ensureAudioElement = (): HTMLAudioElement => {
    if (audioRef.current) return audioRef.current;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDurationSec(audio.duration);
      }
    });
    audio.addEventListener('timeupdate', () => {
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : payload.durationSec;
      setCurrentSec(audio.currentTime);
      setProgress(dur > 0 ? Math.min(1, audio.currentTime / dur) : 0);
    });
    audio.addEventListener('ended', () => {
      setPlaying(false);
      setProgress(0);
      setCurrentSec(0);
    });
    audio.addEventListener('pause', () => setPlaying(false));
    audio.addEventListener('play', () => setPlaying(true));
    audioRef.current = audio;
    return audio;
  };

  const loadIntoAudio = async (audio: HTMLAudioElement): Promise<boolean> => {
    if (loadedRef.current) return true;

    if (payload.encrypted && !chatKey) {
      setLoadError('Locked on another device');
      return false;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const res = await getVoiceNoteUrl(chatId, payload.path);
      if (res.error || !res.url) {
        setLoadError(res.error || 'Expired');
        return false;
      }

      const resp = await fetch(res.url);
      if (!resp.ok) {
        setLoadError('Could not load audio');
        return false;
      }

      const rawBytes = new Uint8Array(await resp.arrayBuffer());
      const audioBytes = payload.encrypted
        ? await decryptBytes(chatKey!, rawBytes)
        : rawBytes;

      const copy = new Uint8Array(audioBytes.byteLength);
      copy.set(audioBytes);
      const blob = new Blob([copy.buffer], { type: payload.mime || 'audio/webm' });
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;

      audio.src = url;
      audio.load();
      loadedRef.current = true;
      return true;
    } catch {
      setLoadError('Unable to play voice note');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const togglePlay = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (loading) return;
    // Create Audio element synchronously in user-gesture turn for iOS/Safari reliability
    const audio = ensureAudioElement();
    const ok = await loadIntoAudio(audio);
    if (!ok) return;

    if (audio.paused) {
      audio.playbackRate = speed;
      await audio.play().catch(() => setLoadError('Tap again to play'));
    } else {
      audio.pause();
    }
  };

  const cycleSpeed = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next: 1 | 1.5 | 2 = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  };

  const seekToBar = async (e: React.MouseEvent, idx: number, total: number) => {
    e.stopPropagation();
    const audio = ensureAudioElement();
    const ok = await loadIntoAudio(audio);
    if (!ok) return;
    const ratio = (idx + 0.5) / total;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationSec;
    if (dur > 0) {
      audio.currentTime = ratio * dur;
      setProgress(ratio);
      setCurrentSec(audio.currentTime);
    }
  };

  const bars = payload.peaks.length >= 12 ? payload.peaks.slice(0, 24) : DEFAULT_PEAKS;
  const displayTime = playing || currentSec > 0 ? formatVoiceDuration(currentSec) : formatVoiceDuration(durationSec);

  return (
    <div className="flex min-w-[215px] max-w-[265px] items-center gap-2.5 py-0.5">
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform duration-150 active:scale-90 ${
          isMine
            ? 'bg-on-primary/20 text-on-primary'
            : 'bg-primary text-on-primary'
        }`}
      >
        {loading ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
        ) : (
          <Icon name={playing ? 'pause' : 'play'} size={15} />
        )}
      </button>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex h-6 items-center gap-[2px]">
          {bars.map((peak, idx) => {
            const active = idx / bars.length <= progress;
            const heightPct = Math.max(20, Math.min(100, Math.round(peak * 100)));
            return (
              <button
                key={idx}
                type="button"
                onClick={(e) => seekToBar(e, idx, bars.length)}
                aria-label={`Seek voice note to ${Math.round(((idx + 1) / bars.length) * 100)}%`}
                className="flex h-full flex-1 items-center justify-center"
              >
                <span
                  className={`w-[2.5px] rounded-full transition-colors ${
                    isMine
                      ? active
                        ? 'bg-on-primary'
                        : 'bg-on-primary/40'
                      : active
                      ? 'bg-primary'
                      : 'bg-muted/35'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10.5px] font-semibold">
          <span className={isMine ? 'text-on-primary/85' : 'text-muted'}>
            {loadError ? loadError : displayTime}
          </span>
          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={`Playback speed ${speed}x`}
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold transition active:scale-95 ${
              isMine
                ? 'bg-on-primary/15 text-on-primary'
                : 'bg-surface-alt text-ink'
            }`}
          >
            {speed}×
          </button>
        </div>
      </div>
    </div>
  );
}
