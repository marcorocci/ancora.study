import { Pause, Play } from 'lucide-react';
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { formatTimestampMs } from '../../lib/mediaApi';

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setPlaybackRate: (rate: number) => void;
  setPlaybackQuality?: (suggestedQuality: string) => void;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        elementId: string,
        options: {
          videoId: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (ev: { target: YTPlayerInstance }) => void;
            onStateChange?: (ev: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface MediaPlaybackHandle {
  seekToMs: (ms: number) => void;
  pause?: () => void;
}

interface YouTubeEmbeddedPlayerProps {
  videoId: string;
  title: string;
  initialTimeMs: number;
  durationMs: number | null;
  playbackRate: number;
  audioOnly: boolean;
  embedded?: boolean;
  playAriaLabel: string;
  pauseAriaLabel: string;
  audioOnlyBadgeLabel: string;
  onTimeUpdateMs: (ms: number) => void;
  onDurationMs: (ms: number) => void;
  onPlayingChange?: (playing: boolean) => void;
}

let ytScriptPromise: Promise<boolean> | null = null;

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
    const timeout = setTimeout(() => resolve(Boolean(window.YT?.Player)), 4000);
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      prevCallback?.();
      resolve(true);
    };
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        clearTimeout(timeout);
        resolve(false);
      };
      document.head.appendChild(script);
    }
  });
  return ytScriptPromise;
}

/**
 * Player ufficiale YouTube IFrame Player API (F-70, F-77):
 * nessun download né proxy audio/video; adattamento qualità automatico o minimo in modalità Solo audio.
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
      playAriaLabel,
      pauseAriaLabel,
      audioOnlyBadgeLabel,
      onTimeUpdateMs,
      onDurationMs,
      onPlayingChange,
    },
    ref
  ) {
    const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const containerId = `ancora-yt-player-${reactId}`;
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const [apiReady, setApiReady] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [localTimeMs, setLocalTimeMs] = useState(initialTimeMs);

    useImperativeHandle(
      ref,
      () => ({
        seekToMs: (ms: number) => {
          const clamped = Math.max(0, ms);
          setLocalTimeMs(clamped);
          onTimeUpdateMs(clamped);
          playerRef.current?.seekTo(clamped / 1000, true);
        },
        pause: () => {
          try {
            playerRef.current?.pauseVideo();
          } catch {
            // Ignora in ambienti senza IFrame API
          }
          setPlaying(false);
          onPlayingChange?.(false);
        },
      }),
      [onPlayingChange, onTimeUpdateMs]
    );

    useEffect(() => {
      let mounted = true;
      void loadYouTubeIframeApi().then((loaded) => {
        if (!mounted || !loaded || !window.YT?.Player) {
          return;
        }
        const player = new window.YT.Player(containerId, {
          videoId,
          playerVars: {
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            iv_load_policy: 3,
            start: Math.floor(initialTimeMs / 1000),
          },
          events: {
            onReady: (ev) => {
              if (!mounted) {
                return;
              }
              playerRef.current = ev.target;
              setApiReady(true);
              ev.target.setPlaybackRate(playbackRate);
              if (audioOnly) {
                ev.target.setPlaybackQuality?.('small');
              }
              const dur = ev.target.getDuration();
              if (dur > 0) {
                onDurationMs(Math.round(dur * 1000));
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
          },
        });
        playerRef.current = player;
      });

      return () => {
        mounted = false;
        try {
          playerRef.current?.destroy();
        } catch {
          // Ignora cleanup in ambienti test
        }
        playerRef.current = null;
      };
    }, [videoId, containerId]);

    useEffect(() => {
      playerRef.current?.setPlaybackRate(playbackRate);
    }, [playbackRate]);

    useEffect(() => {
      if (audioOnly) {
        playerRef.current?.setPlaybackQuality?.('small');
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
            setLocalTimeMs(ms);
            onTimeUpdateMs(ms);
          }
        } else {
          setLocalTimeMs((prev) => {
            const next = prev + Math.round(250 * playbackRate);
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

    return (
      <div
        className={
          embedded
            ? 'relative w-full aspect-video max-h-[224px] sidebar:max-h-[300px] desktop:max-h-[340px] bg-[#121417] overflow-hidden flex items-center justify-center'
            : 'relative w-full aspect-video max-h-[260px] sidebar:max-h-[360px] bg-[#121417] overflow-hidden flex items-center justify-center'
        }
      >
        <div
          id={containerId}
          title={title}
          className={audioOnly ? 'opacity-0 pointer-events-none absolute inset-0' : 'w-full h-full'}
        />

        {(!apiReady || audioOnly) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-[#1F3A5F]/40 to-[#121417]/95 p-4">
            <span className="absolute left-4 top-3.5 right-4 text-xs text-on-ink-muted truncate">
              {audioOnly ? `${audioOnlyBadgeLabel} · ${title}` : title}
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
        )}
      </div>
    );
  }
);
