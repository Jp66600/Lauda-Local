import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Eye, EyeOff, Pause, Play, RotateCcw, RotateCw, Volume2, X } from 'lucide-react';
import type { MediaStreamResult, OutputSpeechSegment } from '../types';
import { api, buttonClass, primaryClass } from '../desktop';
import { formatSpokenClockRange, formatSpokenDuration } from '../accessibility';
import { MediaFileName } from './MediaFileName';
import {
  clampSeekTime,
  formatMediaClock,
  PLAYBACK_RATES,
  shouldHandleGlobalPlayShortcut,
} from './mediaSyncModel';

export interface MediaSyncHandle {
  seekTo(seconds: number, options?: { autoplay?: boolean }): void;
  togglePlay(): void;
  pause(): void;
  getCurrentTime(): number;
}

export interface FallbackClipState {
  index: number;
  start: number;
  end: number;
  speaker: string;
  url: string;
}

export interface UseMediaSyncOptions {
  dataPath: string;
  mediaAvailable?: boolean;
  onTimeUpdate?: (seconds: number) => void;
  onPlayStateChange?: (playing: boolean) => void;
  onStreamUnavailable?: (reason: string) => void;
}

export function useMediaSyncPlayer({
  dataPath,
  mediaAvailable,
  onTimeUpdate,
  onPlayStateChange,
  onStreamUnavailable,
}: UseMediaSyncOptions) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const pendingSeekRef = useRef<{ seconds: number; autoplay: boolean } | null>(null);
  const lastReportedTimeRef = useRef<number>(-1);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onPlayStateChangeRef = useRef(onPlayStateChange);
  const onStreamUnavailableRef = useRef(onStreamUnavailable);
  onTimeUpdateRef.current = onTimeUpdate;
  onPlayStateChangeRef.current = onPlayStateChange;
  onStreamUnavailableRef.current = onStreamUnavailable;

  const [streamInfo, setStreamInfo] = useState<MediaStreamResult | null>(null);
  const [loadingStream, setLoadingStream] = useState(false);
  const [streamError, setStreamError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  const reportTime = useCallback((seconds: number, force = false) => {
    const clean = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
    if (!force && Math.abs(clean - lastReportedTimeRef.current) < 0.03) return;
    lastReportedTimeRef.current = clean;
    setCurrentTime(clean);
    onTimeUpdateRef.current?.(clean);
  }, []);

  useEffect(() => {
    let cancelled = false;
    pendingSeekRef.current = null;
    lastReportedTimeRef.current = -1;
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setStreamError('');
    setStreamInfo(null);
    onTimeUpdateRef.current?.(0);
    onPlayStateChangeRef.current?.(false);

    if (!dataPath || mediaAvailable === false) {
      setLoadingStream(false);
      return;
    }

    const opener = api().openMediaStream;
    if (!opener) {
      setLoadingStream(false);
      setStreamError('Streaming contínuo indisponível nesta sessão; reprodução por trecho preservada.');
      onStreamUnavailableRef.current?.('Streaming contínuo indisponível nesta sessão.');
      return;
    }

    setLoadingStream(true);
    void opener(dataPath)
      .then(result => {
        if (cancelled) return;
        if (result?.ok && result.url) {
          setStreamInfo(result);
          setStreamError('');
        } else {
          const reason = result?.error || 'Mídia original indisponível para streaming contínuo.';
          setStreamInfo(null);
          setStreamError(reason);
          onStreamUnavailableRef.current?.(reason);
        }
      })
      .catch(error => {
        if (cancelled) return;
        const reason = error instanceof Error ? error.message : String(error);
        setStreamInfo(null);
        setStreamError(reason);
        onStreamUnavailableRef.current?.(reason);
      })
      .finally(() => {
        if (!cancelled) setLoadingStream(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dataPath, mediaAvailable]);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
  }, [playbackRate, streamInfo?.url]);

  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    const tick = () => {
      const el = mediaRef.current;
      if (el && !el.paused) {
        reportTime(el.currentTime);
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [playing, reportTime]);

  const seekTo = useCallback(
    (seconds: number, options?: { autoplay?: boolean }) => {
      const autoplay = options?.autoplay ?? true;
      const el = mediaRef.current;
      const knownDuration = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
      const target = clampSeekTime(seconds, knownDuration);
      if (!el || !streamInfo?.url || el.readyState === 0) {
        pendingSeekRef.current = { seconds: target, autoplay };
        reportTime(target, true);
        if (el && streamInfo?.url && autoplay) {
          void el.play().catch(() => {});
        }
        return;
      }
      el.currentTime = target;
      reportTime(target, true);
      if (autoplay) {
        void el.play().catch(() => {});
      }
    },
    [duration, reportTime, streamInfo?.url],
  );

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el || !streamInfo?.url || streamError) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [streamError, streamInfo?.url]);

  const pause = useCallback(() => {
    mediaRef.current?.pause();
  }, []);

  const skipBy = useCallback(
    (deltaSeconds: number) => {
      const el = mediaRef.current;
      const base = el ? el.currentTime : currentTime;
      const knownDuration = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
      const target = clampSeekTime(base + deltaSeconds, knownDuration);
      if (el && el.readyState > 0) {
        el.currentTime = target;
      } else {
        pendingSeekRef.current = { seconds: target, autoplay: !el?.paused };
      }
      reportTime(target, true);
    },
    [currentTime, duration, reportTime],
  );

  const handleLoadedMetadata = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setDuration(el.duration);
    }
    el.playbackRate = playbackRate;
    const pending = pendingSeekRef.current;
    if (pending) {
      pendingSeekRef.current = null;
      const clamped = clampSeekTime(pending.seconds, el.duration || 0);
      el.currentTime = clamped;
      reportTime(clamped, true);
      if (pending.autoplay) {
        void el.play().catch(() => {});
      }
    }
  }, [playbackRate, reportTime]);

  const handleMediaError = useCallback(() => {
    setPlaying(false);
    onPlayStateChangeRef.current?.(false);
    const reason = 'Formato incompatível para reprodução contínua direta; usando fallback por trecho.';
    setStreamError(reason);
    onStreamUnavailableRef.current?.(reason);
  }, []);

  return {
    mediaRef,
    streamInfo,
    loadingStream,
    streamError,
    playing,
    currentTime,
    duration,
    playbackRate,
    setPlaybackRate,
    seekTo,
    togglePlay,
    pause,
    skipBy,
    reportTime,
    setPlaying,
    setDuration,
    handleLoadedMetadata,
    handleMediaError,
    onPlayStateChangeRef,
  };
}

interface MediaSyncPlayerProps {
  dataPath: string;
  mediaAvailable?: boolean;
  segments: OutputSpeechSegment[];
  activeSegmentIndex: number;
  autoFollow: boolean;
  onAutoFollowChange(next: boolean): void;
  onTimeUpdate(seconds: number): void;
  onPlayStateChange?(playing: boolean): void;
  onStreamUnavailable?(reason: string): void;
  controllerRef?: React.MutableRefObject<MediaSyncHandle | null>;
  seekRequest?: { seconds: number; token: number; autoplay?: boolean } | null;
  fallbackClip?: FallbackClipState | null;
  loadingFallbackClip?: boolean;
  fallbackClipError?: string;
  onCloseFallbackClip?: () => void;
  onFallbackPlaybackRequested?: (index: number) => void;
}

export const MediaSyncPlayer: React.FC<MediaSyncPlayerProps> = ({
  dataPath,
  mediaAvailable,
  segments,
  activeSegmentIndex,
  autoFollow,
  onAutoFollowChange,
  onTimeUpdate,
  onPlayStateChange,
  onStreamUnavailable,
  controllerRef,
  seekRequest,
  fallbackClip,
  loadingFallbackClip,
  fallbackClipError,
  onCloseFallbackClip,
  onFallbackPlaybackRequested,
}) => {
  const speedId = useId();
  const sliderId = useId();
  const fallbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const [showVideoFrame, setShowVideoFrame] = useState(false);
  const lastSeekTokenRef = useRef<number | undefined>(undefined);

  const player = useMediaSyncPlayer({
    dataPath,
    mediaAvailable,
    onTimeUpdate,
    onPlayStateChange,
    onStreamUnavailable,
  });

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = {
      seekTo: player.seekTo,
      togglePlay: player.togglePlay,
      pause: player.pause,
      getCurrentTime: () => player.mediaRef.current?.currentTime ?? player.currentTime,
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, player.currentTime, player.mediaRef, player.pause, player.seekTo, player.togglePlay]);

  useEffect(() => {
    if (!seekRequest || seekRequest.token === lastSeekTokenRef.current) return;
    if (player.streamInfo?.url && !player.streamError) {
      lastSeekTokenRef.current = seekRequest.token;
      player.seekTo(seekRequest.seconds, { autoplay: seekRequest.autoplay ?? true });
    } else if (mediaAvailable === false || player.streamError) {
      if (segments.length > 0 || !player.loadingStream) {
        lastSeekTokenRef.current = seekRequest.token;
        player.seekTo(seekRequest.seconds, { autoplay: false });
        if (mediaAvailable !== false && onFallbackPlaybackRequested && segments.length > 0) {
          const idx = segments.findIndex(seg => seekRequest.seconds >= seg.start && seekRequest.seconds <= seg.end);
          if (idx >= 0) onFallbackPlaybackRequested(idx);
        }
      }
    }
  }, [
    mediaAvailable,
    onFallbackPlaybackRequested,
    player.loadingStream,
    player.seekTo,
    player.streamError,
    player.streamInfo?.url,
    seekRequest,
    segments,
  ]);

  useEffect(() => {
    if (!fallbackClip || !fallbackAudioRef.current) return;
    fallbackAudioRef.current.currentTime = 0;
    void fallbackAudioRef.current.play().catch(() => {});
  }, [fallbackClip?.url]);

  useEffect(() => {
    if (!player.streamInfo?.url || player.streamError || mediaAvailable === false) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== ' ' && event.code !== 'Space') return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      const hasOpenModal = Boolean(document.querySelector('dialog[open]'));
      if (!shouldHandleGlobalPlayShortcut(event.target, hasOpenModal)) return;
      event.preventDefault();
      player.togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mediaAvailable, player.streamError, player.streamInfo?.url, player.togglePlay]);

  const activeSeg = activeSegmentIndex >= 0 ? segments[activeSegmentIndex] : undefined;
  const maxDuration =
    player.duration > 0
      ? player.duration
      : segments.length > 0
        ? Math.max(...segments.map(seg => seg.end), 0)
        : 0;
  const sliderMax = maxDuration > 0 ? maxDuration : 100;
  const streamReady = Boolean(player.streamInfo?.url && !player.streamError && mediaAvailable !== false);

  const mediaProps = {
    ref: player.mediaRef as any,
    src: player.streamInfo?.url || undefined,
    preload: 'metadata' as const,
    onLoadedMetadata: player.handleLoadedMetadata,
    onDurationChange: () => {
      const d = player.mediaRef.current?.duration;
      if (typeof d === 'number' && Number.isFinite(d) && d > 0) player.setDuration(d);
    },
    onTimeUpdate: () => {
      if (player.mediaRef.current) player.reportTime(player.mediaRef.current.currentTime);
    },
    onSeeked: () => {
      if (player.mediaRef.current) player.reportTime(player.mediaRef.current.currentTime, true);
    },
    onPlay: () => {
      player.setPlaying(true);
      player.onPlayStateChangeRef.current?.(true);
    },
    onPause: () => {
      player.setPlaying(false);
      player.onPlayStateChangeRef.current?.(false);
    },
    onEnded: () => {
      player.setPlaying(false);
      player.onPlayStateChangeRef.current?.(false);
    },
    onError: player.handleMediaError,
  };

  return (
    <div data-testid="media-sync-sticky-shell" className="sticky -top-6 z-20 bg-lauda-canvas pt-2 pb-1">
      <section
        aria-label="Player contínuo sincronizado"
        className="space-y-2.5 rounded-xl border border-lauda-line bg-lauda-paper p-3 text-xs shadow-sm"
      >
      {player.streamInfo?.url && !player.streamError && (
        player.streamInfo.isVideo && showVideoFrame ? (
          <div className="overflow-hidden rounded-lg bg-black">
            <video
              {...mediaProps}
              controls
              className="max-h-56 w-full"
              aria-label={`Vídeo contínuo ${player.streamInfo.fileName || ''}`}
            />
          </div>
        ) : (
          <audio
            {...mediaProps}
            className="sr-only"
            aria-label={`Áudio contínuo ${player.streamInfo.fileName || ''}`}
          />
        )
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={primaryClass}
          disabled={!streamReady || player.loadingStream}
          aria-label={player.playing ? 'Pausar reprodução' : 'Reproduzir mídia'}
          title="Reproduzir ou pausar (Espaço)"
          onClick={player.togglePlay}
        >
          {player.playing ? <Pause aria-hidden="true" size={14} /> : <Play aria-hidden="true" size={14} />}
          {player.playing ? 'Pausar' : 'Reproduzir'}
        </button>

        <button
          type="button"
          className={buttonClass}
          disabled={!streamReady}
          aria-label="Voltar 5 segundos"
          onClick={() => player.skipBy(-5)}
        >
          <RotateCcw aria-hidden="true" size={13} />
          -5 s
        </button>

        <button
          type="button"
          className={buttonClass}
          disabled={!streamReady}
          aria-label="Avançar 5 segundos"
          onClick={() => player.skipBy(5)}
        >
          +5 s
          <RotateCw aria-hidden="true" size={13} />
        </button>

        <div className="flex min-w-44 flex-1 items-center gap-2">
          <label htmlFor={sliderId} className="sr-only">
            Posição da reprodução
          </label>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={sliderMax}
            step={0.1}
            value={Math.min(player.currentTime, sliderMax)}
            disabled={!streamReady}
            aria-label="Posição da reprodução"
            aria-valuetext={`${formatSpokenDuration(player.currentTime)} de ${formatSpokenDuration(maxDuration)}`}
            className="h-2 min-w-28 flex-1 cursor-pointer accent-teal-600 disabled:cursor-not-allowed disabled:opacity-40"
            onChange={event => {
              const target = Number(event.target.value);
              if (Number.isFinite(target)) {
                player.seekTo(target, { autoplay: player.playing });
              }
            }}
          />
          <span className="shrink-0 font-mono text-[11px] text-lauda-inkSoft">
            <span aria-hidden="true">
              {formatMediaClock(player.currentTime)} / {formatMediaClock(maxDuration)}
            </span>
            <span className="sr-only">
              {formatSpokenDuration(player.currentTime)} de {formatSpokenDuration(maxDuration)}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor={speedId} className="text-[11px] font-semibold text-lauda-inkSoft">
            Velocidade
          </label>
          <select
            id={speedId}
            aria-label="Velocidade de reprodução"
            className="min-h-8 rounded-lg border border-lauda-line bg-lauda-field px-2 py-1 text-xs font-semibold text-lauda-ink focus:border-lauda-accent focus:ring-2 focus:ring-lauda-accent/30"
            value={String(player.playbackRate)}
            disabled={!streamReady}
            onChange={event => player.setPlaybackRate(Number(event.target.value) || 1)}
          >
            {PLAYBACK_RATES.map(rate => (
              <option key={rate} value={String(rate)}>
                {rate}×
              </option>
            ))}
          </select>
        </div>

        {player.streamInfo?.isVideo && !player.streamError && (
          <button
            type="button"
            className={buttonClass}
            aria-pressed={showVideoFrame}
            onClick={() => {
              const resumeAt = player.mediaRef.current?.currentTime ?? player.currentTime;
              const wasPlaying = player.playing;
              setShowVideoFrame(v => !v);
              if (resumeAt > 0 || wasPlaying) {
                setTimeout(() => {
                  player.seekTo(resumeAt, { autoplay: wasPlaying });
                }, 0);
              }
            }}
          >
            {showVideoFrame ? <EyeOff aria-hidden="true" size={13} /> : <Eye aria-hidden="true" size={13} />}
            {showVideoFrame ? 'Ocultar vídeo' : 'Mostrar vídeo'}
          </button>
        )}

        {!autoFollow ? (
          <button
            type="button"
            className={primaryClass}
            onClick={() => onAutoFollowChange(true)}
          >
            Voltar a acompanhar
          </button>
        ) : (
          <button
            type="button"
            className={buttonClass}
            aria-pressed={true}
            title="A rolagem acompanha a fala ativa automaticamente. Role manualmente ou clique para pausar."
            onClick={() => onAutoFollowChange(false)}
          >
            Acompanhando
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-lauda-inkSoft">
        <span className="min-w-0 truncate">
          {player.loadingStream
            ? 'Preparando mídia local contínua...'
            : mediaAvailable === false
              ? 'Arquivo de mídia original não encontrado no disco.'
              : player.streamError
                ? player.streamError
                : activeSeg
                  ? `Fala ativa #${activeSegmentIndex + 1}${activeSeg.speaker ? ` · ${activeSeg.speaker}` : ''}`
                  : player.streamInfo?.fileName
                    ? <>Pronto: <MediaFileName name={player.streamInfo.fileName} /> (Espaço alterna Play/Pause)</>
                    : 'Clique em qualquer fala para ouvir a partir daquele instante.'}
        </span>
      </div>

      {(loadingFallbackClip || fallbackClipError || fallbackClip) && (
        <div
          role="region"
          aria-label="Fallback por trecho de áudio"
          className="space-y-1.5 rounded-lg border border-lauda-line bg-lauda-surface p-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            {fallbackClip ? (
              <p className="font-semibold text-lauda-ink">
                <Volume2 aria-hidden="true" size={13} className="mr-1 inline" />
                Trecho {fallbackClip.index + 1} ·{' '}
                <span aria-hidden="true">
                  {formatMediaClock(fallbackClip.start)} — {formatMediaClock(fallbackClip.end)}
                </span>
                <span className="sr-only">{formatSpokenClockRange(fallbackClip.start, fallbackClip.end)}</span>
                {' · '}
                {fallbackClip.speaker}
              </p>
            ) : (
              <p className="font-semibold text-lauda-ink">Reprodução do trecho</p>
            )}
            {onCloseFallbackClip && (
              <button
                type="button"
                className={buttonClass}
                aria-label="Fechar player do trecho"
                onClick={onCloseFallbackClip}
              >
                <X aria-hidden="true" size={13} />
                Fechar trecho
              </button>
            )}
          </div>
          {loadingFallbackClip && <p role="status">Carregando trecho de áudio...</p>}
          {fallbackClipError && <p role="status" className="text-lauda-danger">{fallbackClipError}</p>}
          {fallbackClip && (
            <audio
              ref={fallbackAudioRef}
              controls
              src={fallbackClip.url}
              className="w-full"
              aria-label={`Áudio do trecho ${fallbackClip.index + 1}`}
            />
          )}
        </div>
      )}
      </section>
    </div>
  );
};
