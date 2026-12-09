import { AlertTriangle, ExternalLink, Pause, Play, RefreshCw } from 'lucide-react';
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { buildYouTubeWatchUrl, formatTimestampMs } from '../../lib/mediaApi';

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setPlaybackRate: (rate: number) => void;
  setPlaybackQuality?: (suggestedQuality: string) => void;
  getIframe?: () => HTMLIFrameElement;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        elementOrId: string | HTMLIFrameElement,
        options: {
          videoId?: string;
          host?: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (ev: { target: YTPlayerInstance }) => void;
            onStateChange?: (ev: { data: number; target: YTPlayerInstance }) => void;
            onError?: (ev: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface MediaPlaybackHandle {
  seekToMs: (ms: number) => void;
  play?: () => void;
  pause?: () => void;
  togglePlay?: () => void;
}

export interface YouTubeEmbeddedPlayerProps {
  videoId: string;
  title: string;
  initialTimeMs: number;
  durationMs: number | null;
  playbackRate: number;
  audioOnly: boolean;
  embedded?: boolean;
  stageHeightPx?: number | null;
  useNoCookie?: boolean;
  reloadNonce?: number;
  playAriaLabel: string;
  pauseAriaLabel: string;
  audioOnlyBadgeLabel: string;
  openOnYoutubeLabel: string;
  retryPlayerLabel: string;
  errorMessageForCode: (code: number | null) => string;
  onRetryReload?: () => void;
  onTimeUpdateMs: (ms: number) => void;
  onDurationMs: (ms: number) => void;
  onPlayingChange?: (playing: boolean) => void;
}

const YT_IFRAME_API_SRC = 'https://www.youtube.com/iframe_api';
let ytScriptPromise: Promise<boolean> | null = null;

/** Esclusivamente per i test unitari: azzera la promise condivisa dello script IFrame API. */
export function resetYouTubeIframeApiLoaderForTests(): void {
  ytScriptPromise = null;
}

function loadYouTubeIframeApi(): Promise<boolean> {
  if (typeof window === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.YT?.Player) {
    return Promise.resolve(true);
  }
  if (ytScriptPromise) {
    return ytScriptPromise;
  }
  ytScriptPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean, removeFailedScript: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      if (!ok) {
        ytScriptPromise = null;
        if (removeFailedScript) {
          document.querySelector(`script[src="${YT_IFRAME_API_SRC}"]`)?.remove();
        }
      }
      resolve(ok);
    };

    const timeout = setTimeout(() => {
      const ok = Boolean(window.YT?.Player);
      finish(ok, !ok);
    }, 4000);

    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      finish(Boolean(window.YT?.Player), false);
    };

    const existing = document.querySelector(`script[src="${YT_IFRAME_API_SRC}"]`);
    if (!existing) {
      const script = document.createElement('script');
      script.src = YT_IFRAME_API_SRC;
      script.async = true;
      script.onerror = () => finish(false, true);
      document.head.appendChild(script);
    }
  });
  return ytScriptPromise;
}

export function buildYouTubeEmbedSrc(
  videoId: string,
  startSeconds: number,
  useNoCookie: boolean
): string {
  const host = useNoCookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com';
  const params = new URLSearchParams({
    enablejsapi: '1',
    playsinline: '1',
    rel: '0',
    iv_load_policy: '3',
  });
  if (startSeconds > 0) {
    params.set('start', String(Math.floor(startSeconds)));
  }
  if (
    typeof window !== 'undefined' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
    window.location.origin &&
    window.location.origin !== 'null'
  ) {
    // ADR 0011: invia solo l'origin (mai window.location.href con UUID di documenti/progetti, NF-12)
    params.set('origin', window.location.origin);
    params.set('widget_referrer', window.location.origin);
  }
  return `${host}/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
}

/**
 * Player ufficiale YouTube IFrame Player API (F-70, F-77, ADR 0011):
 * - nessun download né proxy audio/video;
 * - <iframe> montato imperativamente dentro mountRef con referrerpolicy="strict-origin-when-cross-origin"
 *   impostato PRIMA della prima richiesta HTTP (compatibilità iOS Safari PWA e React 19);
 * - gestione onError (100/101/150/153/2/5), reset promise su fallimento, ripresa da latestTimeMsRef e link Apri su YouTube.
 */
export const YouTubeEmbeddedPlayer = forwardRef<MediaPlaybackHandle, YouTubeEmbeddedPlayerProps>(
  function YouTubeEmbeddedPlayer(
    {
      videoId,
      title,
      initialTimeMs,
      durationMs,
      playbackRate,
      audioOnly,
      embedded = false,
      stageHeightPx = null,
      useNoCookie = false,
      reloadNonce = 0,
      playAriaLabel,
      pauseAriaLabel,
      audioOnlyBadgeLabel,
      openOnYoutubeLabel,
      retryPlayerLabel,
      errorMessageForCode,
      onRetryReload,
      onTimeUpdateMs,
      onDurationMs,
      onPlayingChange,
    },
    ref
  ) {
    const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const iframeId = `ancora-yt-player-${reactId}`;
    const mountRef = useRef<HTMLDivElement | null>(null);
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const latestTimeMsRef = useRef<number>(initialTimeMs);
    const prevVideoIdRef = useRef<string>(videoId);
    const playbackRateRef = useRef<number>(playbackRate);
    const audioOnlyRef = useRef<boolean>(audioOnly);
    playbackRateRef.current = playbackRate;
    audioOnlyRef.current = audioOnly;

    const [apiReady, setApiReady] = useState(false);
    const [playing, setPlaying] = useState(false);
    const playingRef = useRef(false);
    playingRef.current = playing;
    const [localTimeMs, setLocalTimeMs] = useState(initialTimeMs);
    const [playerErrorCode, setPlayerErrorCode] = useState<number | null>(null);
    const [localReloadSeq, setLocalReloadSeq] = useState(0);

    if (prevVideoIdRef.current !== videoId) {
      prevVideoIdRef.current = videoId;
      latestTimeMsRef.current = initialTimeMs;
    }

    useImperativeHandle(
      ref,
      () => ({
        seekToMs: (ms: number) => {
          const clamped = Math.max(0, ms);
          latestTimeMsRef.current = clamped;
          setLocalTimeMs(clamped);
          onTimeUpdateMs(clamped);
          try {
            playerRef.current?.seekTo(clamped / 1000, true);
          } catch {
            // Ignora in ambienti senza IFrame API pronta
          }
        },
        play: () => {
          try {
            playerRef.current?.playVideo();
          } catch {
            // Ignora in ambienti senza IFrame API
          }
          playingRef.current = true;
          setPlaying(true);
          onPlayingChange?.(true);
        },
        pause: () => {
          try {
            playerRef.current?.pauseVideo();
          } catch {
            // Ignora in ambienti senza IFrame API
          }
          playingRef.current = false;
          setPlaying(false);
          onPlayingChange?.(false);
        },
        togglePlay: () => {
          if (playingRef.current) {
            try {
              playerRef.current?.pauseVideo();
            } catch {
              // Ignora in ambienti senza IFrame API
            }
            playingRef.current = false;
            setPlaying(false);
            onPlayingChange?.(false);
          } else {
            try {
              playerRef.current?.playVideo();
            } catch {
              // Ignora in ambienti senza IFrame API
            }
            playingRef.current = true;
            setPlaying(true);
            onPlayingChange?.(true);
          }
        },
      }),
      [onPlayingChange, onTimeUpdateMs]
    );

    useEffect(() => {
      let mounted = true;
      const mountEl = mountRef.current;
      if (!mountEl) {
        return;
      }

      setApiReady(false);
      setPlaying(false);
      setPlayerErrorCode(null);

      // Crea l'<iframe> imperativamente con referrerpolicy PRIMA di inserirlo nel DOM (evita Error 153 e conflitti React 19)
      mountEl.replaceChildren();
      const startSeconds = Math.floor(Math.max(0, latestTimeMsRef.current) / 1000);
      const iframe = document.createElement('iframe');
      iframe.id = iframeId;
      iframe.title = title || 'YouTube';
      iframe.className = 'w-full h-full border-0 block';
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      iframe.setAttribute(
        'allow',
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
      );
      iframe.allowFullscreen = true;
      iframe.src = buildYouTubeEmbedSrc(videoId, startSeconds, useNoCookie);
      mountEl.appendChild(iframe);

      void loadYouTubeIframeApi().then((loaded) => {
        if (!mounted || !loaded || !window.YT?.Player) {
          return;
        }
        try {
          const player = new window.YT.Player(iframe, {
            events: {
              onReady: (ev) => {
                if (!mounted) {
                  return;
                }
                playerRef.current = ev.target;
                setApiReady(true);
                setPlayerErrorCode(null);
                try {
                  ev.target.setPlaybackRate(playbackRateRef.current);
                  if (audioOnlyRef.current) {
                    ev.target.setPlaybackQuality?.('small');
                  }
                  const dur = ev.target.getDuration();
                  if (dur > 0) {
                    onDurationMs(Math.round(dur * 1000));
                  }
                } catch {
                  // Ignora eventuali restrizioni del player
                }
              },
              onStateChange: (ev) => {
                if (!mounted) {
                  return;
                }
                const nextPlaying = ev.data === 1;
                setPlaying(nextPlaying);
                onPlayingChange?.(nextPlaying);
              },
              onError: (ev) => {
                if (!mounted) {
                  return;
                }
                setPlaying(false);
                onPlayingChange?.(false);
                setPlayerErrorCode(typeof ev.data === 'number' ? ev.data : -1);
              },
            },
          });
          playerRef.current = player;
        } catch {
          if (mounted) {
            setPlayerErrorCode(-1);
          }
        }
      });

      return () => {
        mounted = false;
        try {
          playerRef.current?.destroy();
        } catch {
          // Ignora cleanup in ambienti test
        }
        playerRef.current = null;
        mountEl.replaceChildren();
      };
    }, [videoId, iframeId, useNoCookie, reloadNonce, localReloadSeq]);

    useEffect(() => {
      try {
        playerRef.current?.setPlaybackRate(playbackRate);
      } catch {
        // Ignora finché player non pronto
      }
    }, [playbackRate]);

    useEffect(() => {
      if (audioOnly) {
        try {
          playerRef.current?.setPlaybackQuality?.('small');
        } catch {
          // Ignora
        }
      }
    }, [audioOnly]);

    useEffect(() => {
      if (!playing) {
        return;
      }
      const timer = setInterval(() => {
        if (playerRef.current && apiReady) {
          const sec = playerRef.current.getCurrentTime();
          if (Number.isFinite(sec)) {
            const ms = Math.round(sec * 1000);
            latestTimeMsRef.current = ms;
            setLocalTimeMs(ms);
            onTimeUpdateMs(ms);
          }
        } else {
          setLocalTimeMs((prev) => {
            const next = prev + Math.round(250 * playbackRate);
            latestTimeMsRef.current = next;
            onTimeUpdateMs(next);
            return next;
          });
        }
      }, 250);
      return () => clearInterval(timer);
    }, [playing, apiReady, playbackRate, onTimeUpdateMs]);

    const effectiveDuration = durationMs && durationMs > 0 ? durationMs : 0;
    const pct =
      effectiveDuration > 0 ? Math.min(100, Math.round((localTimeMs / effectiveDuration) * 100)) : 0;
    const watchUrl = buildYouTubeWatchUrl(videoId, localTimeMs);

    return (
      <div
        data-testid="youtube-player-container"
        data-youtube-host={useNoCookie ? 'youtube-nocookie' : 'youtube'}
        style={
          typeof stageHeightPx === 'number' && stageHeightPx > 0
            ? { height: `${stageHeightPx}px` }
            : undefined
        }
        className={
          typeof stageHeightPx === 'number' && stageHeightPx > 0
            ? 'relative w-full bg-[#121417] overflow-hidden flex items-center justify-center'
            : embedded
              ? 'relative w-full aspect-video max-h-[224px] sidebar:max-h-[300px] desktop:max-h-[340px] bg-[#121417] overflow-hidden flex items-center justify-center'
              : 'relative w-full aspect-video max-h-[260px] sidebar:max-h-[360px] bg-[#121417] overflow-hidden flex items-center justify-center'
        }
      >
        <div
          ref={mountRef}
          className={
            audioOnly || playerErrorCode !== null
              ? 'opacity-0 pointer-events-none absolute inset-0'
              : 'w-full h-full'
          }
        />

        {playerErrorCode !== null ? (
          <div
            role="alert"
            data-testid="youtube-player-error-overlay"
            className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#121417] px-4 py-3 text-center"
            style={{ color: '#FFFFFF' }}
          >
            <div className="flex items-center gap-1.5 text-sm font-semibold leading-snug max-w-[360px]">
              <AlertTriangle size={17} strokeWidth={2} className="shrink-0 text-[#F2B544]" aria-hidden="true" />
              <span>{errorMessageForCode(playerErrorCode)}</span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-testid="youtube-player-retry-btn"
                onClick={() => {
                  setLocalReloadSeq((n) => n + 1);
                  onRetryReload?.();
                }}
                className="min-h-touch min-w-touch px-3.5 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer border border-white/25"
                style={{ backgroundColor: '#252A33', color: '#FFFFFF' }}
              >
                <RefreshCw size={15} strokeWidth={2} aria-hidden="true" />
                <span>{retryPlayerLabel}</span>
              </button>
              <a
                href={watchUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="youtube-player-error-external-link"
                className="min-h-touch min-w-touch px-3.5 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5 no-underline"
                style={{ backgroundColor: '#1F3A5F', color: '#FFFFFF' }}
              >
                <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
                <span>{openOnYoutubeLabel}</span>
              </a>
            </div>
          </div>
        ) : audioOnly ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-[#1F3A5F]/40 to-[#121417]/95 p-4">
            <span className="absolute left-4 top-3.5 right-4 text-xs text-on-ink-muted truncate">
              {`${audioOnlyBadgeLabel} · ${title}`}
            </span>

            <button
              type="button"
              aria-label={playing ? pauseAriaLabel : playAriaLabel}
              onClick={() => {
                if (apiReady && playerRef.current) {
                  if (playing) {
                    playerRef.current.pauseVideo();
                  } else {
                    playerRef.current.playVideo();
                  }
                } else {
                  setPlaying((p) => !p);
                }
              }}
              className="w-[56px] h-[56px] rounded-pill bg-surface/20 border-0 flex items-center justify-center text-on-ink cursor-pointer"
            >
              {playing ? (
                <Pause size={26} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <Play size={26} strokeWidth={2.2} aria-hidden="true" />
              )}
            </button>

            <div className="absolute left-4 right-4 bottom-3 flex flex-col gap-1.5">
              <div className="h-1 rounded-pill bg-surface/25 overflow-hidden">
                <div className="h-1 bg-amber" style={{ width: `${pct}%` }} />
              </div>
              <div className="flex justify-between text-xs text-on-ink tabular-nums">
                <span>{formatTimestampMs(localTimeMs)}</span>
                <span>{effectiveDuration > 0 ? formatTimestampMs(effectiveDuration) : 'YouTube'}</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }
);
