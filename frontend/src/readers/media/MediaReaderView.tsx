import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Download,
  ExternalLink,
  FileUp,
  Headphones,
  HelpCircle,
  Highlighter,
  List as ListIcon,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Subtitles,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router';
import { useOptionalAuth } from '../../auth/AuthProvider';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { CheckboxField } from '../../components/ui/CheckboxField';
import { useI18n } from '../../i18n/I18nProvider';
import { describeAiError } from '../../lib/aiApi';
import { ApiError } from '../../lib/api';
import {
  HIGHLIGHT_SWATCHES,
  type HighlightItem,
  type MediaHighlightLocator,
} from '../../lib/annotationsApi';
import type { DocumentItem } from '../../lib/libraryApi';
import {
  buildYouTubeWatchUrl,
  estimateMediaTranscriptionApi,
  fetchMediaChaptersApi,
  fetchSignedMediaVariantApi,
  fetchTranscriptWindowApi,
  formatTimestampMs,
  isAudioOnlyFormat,
  type MediaChapterDto,
  saveManualTranscriptApi,
  searchMediaTranscriptApi,
  startMediaTranscriptionApi,
  suggestMediaChaptersApi,
  syncYouTubeCaptionsApi,
  type TranscribeEstimateOrStartDto,
  type TranscriptSegmentDto,
} from '../../lib/mediaApi';
import type { SelectionAnchorRect } from '../SelectionToolbar';
import { type MediaPlaybackHandle, YouTubeEmbeddedPlayer } from './YouTubeEmbeddedPlayer';

const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const MAX_TRANSCRIPT_FETCH_PAGES = 12;
const SUMMARY_TIMESTAMP_GROUP_MS = 20_000;
const DEFAULT_DESKTOP_PLAYER_HEIGHT = 300;
const MIN_DESKTOP_PLAYER_HEIGHT = 180;
const MAX_DESKTOP_PLAYER_HEIGHT = 560;
const PLAYER_HEIGHT_STORAGE_KEY = 'ancora.media.playerHeightPx';

function clampDesktopPlayerHeight(px: number, maxPx = MAX_DESKTOP_PLAYER_HEIGHT): number {
  return Math.max(MIN_DESKTOP_PLAYER_HEIGHT, Math.min(maxPx, Math.round(px)));
}

function readStoredDesktopPlayerHeight(): number {
  if (typeof window === 'undefined') {
    return DEFAULT_DESKTOP_PLAYER_HEIGHT;
  }
  try {
    const raw = window.localStorage.getItem(PLAYER_HEIGHT_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_DESKTOP_PLAYER_HEIGHT;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed)
      ? clampDesktopPlayerHeight(parsed)
      : DEFAULT_DESKTOP_PLAYER_HEIGHT;
  } catch {
    return DEFAULT_DESKTOP_PLAYER_HEIGHT;
  }
}

function persistDesktopPlayerHeight(px: number): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(PLAYER_HEIGHT_STORAGE_KEY, String(px));
  } catch {
    // Storage opzionale (es. navigazione privata)
  }
}

function mergeTranscriptSegments(
  prev: TranscriptSegmentDto[],
  incoming: TranscriptSegmentDto[]
): TranscriptSegmentDto[] {
  if (incoming.length === 0) {
    return prev;
  }
  const existingIds = new Set(prev.map((s) => s.id));
  const merged = [...prev];
  for (const seg of incoming) {
    if (!existingIds.has(seg.id)) {
      existingIds.add(seg.id);
      merged.push(seg);
    }
  }
  merged.sort((a, b) => a.startMs - b.startMs || a.idx - b.idx);
  return merged;
}

function formatSegmentsWithTimestamps(segs: TranscriptSegmentDto[]): string {
  if (segs.length === 0) {
    return '';
  }
  const blocks: string[] = [];
  let blockStartMs = -1;
  let blockText = '';
  for (const seg of segs) {
    const clean = seg.text.trim();
    if (!clean) {
      continue;
    }
    if (blockStartMs < 0) {
      blockStartMs = seg.startMs;
      blockText = clean;
    } else if (seg.startMs - blockStartMs < SUMMARY_TIMESTAMP_GROUP_MS && blockText.length < 420) {
      blockText = `${blockText} ${clean}`;
    } else {
      blocks.push(`[${formatTimestampMs(blockStartMs)}] ${blockText}`);
      blockStartMs = seg.startMs;
      blockText = clean;
    }
  }
  if (blockStartMs >= 0 && blockText) {
    blocks.push(`[${formatTimestampMs(blockStartMs)}] ${blockText}`);
  }
  return blocks.join('\n');
}

function highlightTranscriptMatch(text: string, rawQuery: string) {
  const clean = rawQuery.trim();
  if (clean.length < 2 || !text) {
    return text;
  }
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="rounded-[2px] px-0.5 text-inherit"
        style={{ backgroundColor: 'rgba(242, 181, 68, 0.45)' }}
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export interface MediaReaderHandle {
  seekToMs: (ms: number) => void;
  pause?: () => void;
  focusSearch?: () => void;
  getCurrentSeconds: () => number;
  getDurationSeconds: () => number;
  extractRangeText: (fromSeconds: number, toSeconds: number) => Promise<string>;
}

export interface LocalOfflineTranscriptData {
  transcriptStatus: string;
  transcriptSource: string | null;
  durationMs: number | null;
  segments: TranscriptSegmentDto[];
  chapters: MediaChapterDto[];
}

export interface MediaReaderViewProps {
  doc: DocumentItem;
  initialTimeMs: number;
  embedded?: boolean;
  hasOpenAiKey: boolean;
  hasAnyAiKey: boolean;
  aiKeysLoaded?: boolean;
  onRefreshAiKeys?: () => void;
  highlights: HighlightItem[];
  localBlob?: Blob | null;
  localMediaVariant?: 'audio' | 'low' | null;
  localTranscript?: LocalOfflineTranscriptData | null;
  isOffline?: boolean;
  offlineStatus?: 'idle' | 'downloading' | 'ready' | null;
  offlinePercent?: number | null;
  offlineSizeLabel?: string;
  onOfflineAction?: () => void;
  onOpenAnnotations: () => void;
  onOpenStudio?: () => void;
  onContentReady?: () => void;
  onChaptersReady?: (chapters: MediaChapterDto[]) => void;
  onDurationChange?: (durationMs: number) => void;
  onPositionChange: (locator: MediaHighlightLocator, progress: number) => void;
  onSelectPassage: (selection: {
    quote: string;
    locator: MediaHighlightLocator;
    anchorRect?: SelectionAnchorRect;
  }) => void;
  onSelectExistingHighlight: (
    highlight: HighlightItem,
    anchorRect?: SelectionAnchorRect
  ) => void;
  onSummarizeChapter: (chapterTitle: string, chapterTranscript: string) => void;
  onDocumentTranscriptReady?: () => void;
}

/**
 * Lettore video e audio con trascrizione sincronizzata a blocchi, modalità Solo audio Opus,
 * capitoli cliccabili, sottolineature/flashcard a minutaggio e avvio gpt-transcribe con stima costo
 * (Video.dc.html, F-70..F-80, NF-13, NF-20, NF-24, NF-26, NF-27, NF-30..NF-33).
 */
const MediaReaderView = forwardRef<MediaReaderHandle, MediaReaderViewProps>(function MediaReaderView(
  {
    doc,
    initialTimeMs,
    embedded = false,
    hasOpenAiKey,
    hasAnyAiKey,
    aiKeysLoaded = true,
    onRefreshAiKeys,
    highlights,
    localBlob = null,
    localMediaVariant = null,
    localTranscript = null,
    isOffline = false,
    offlineStatus = null,
    offlinePercent = null,
    offlineSizeLabel = '',
    onOfflineAction,
    onOpenAnnotations,
    onOpenStudio,
    onContentReady,
    onChaptersReady,
    onDurationChange,
    onPositionChange,
    onSelectPassage,
    onSelectExistingHighlight,
    onSummarizeChapter,
    onDocumentTranscriptReady,
  },
  ref
) {
  const { t, locale } = useI18n();
  const auth = useOptionalAuth();
  const youtubeLinked = Boolean(auth?.user?.youtubeLinked);
  const pasteTextareaId = useId();
  const transcriptSearchInputId = useId();
  const subtitleFileInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptSearchInputRef = useRef<HTMLInputElement | null>(null);
  const mediaElRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const ytRef = useRef<MediaPlaybackHandle | null>(null);
  const rootContainerRef = useRef<HTMLDivElement | null>(null);
  const transcriptContainerRef = useRef<HTMLElement | null>(null);
  const initialSeekAppliedRef = useRef(false);
  const lastSavedSecRef = useRef(-1);
  const loadingInitialTranscriptRef = useRef(false);
  const resizeDragRef = useRef<{ startY: number; startH: number } | null>(null);
  const resizeDragCleanupRef = useRef<(() => void) | null>(null);

  const isYouTube = doc.mediaSource === 'youtube' && Boolean(doc.youtubeVideoId);
  const nativeAudioFile = isAudioOnlyFormat(doc.originalFormat);
  const offlineLockedToAudioOnly =
    Boolean(isOffline && !isYouTube && !nativeAudioFile && localMediaVariant === 'audio');

  const [audioOnly, setAudioOnly] = useState<boolean>(
    nativeAudioFile || offlineLockedToAudioOnly
  );
  const [playerCollapsed, setPlayerCollapsed] = useState(false);
  const [playerHeightPx, setPlayerHeightPx] = useState<number>(readStoredDesktopPlayerHeight);
  const playerHeightPxRef = useRef<number>(playerHeightPx);
  playerHeightPxRef.current = playerHeightPx;
  const [isResizingPlayer, setIsResizingPlayer] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024
  );
  const [preferOriginalQuality, setPreferOriginalQuality] = useState(false);

  useEffect(() => {
    setPlayerCollapsed(false);
  }, [doc.id]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handleResize = () => setIsDesktopViewport(window.innerWidth >= 1024);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const updateResizedHeightFromClientY = useCallback((clientY: number) => {
    const drag = resizeDragRef.current;
    if (!drag || !Number.isFinite(clientY)) {
      return;
    }
    const rootHeight = rootContainerRef.current?.clientHeight ?? 0;
    const dynamicMax =
      rootHeight > 480
        ? Math.min(MAX_DESKTOP_PLAYER_HEIGHT, Math.max(240, rootHeight - 220))
        : MAX_DESKTOP_PLAYER_HEIGHT;
    const next = clampDesktopPlayerHeight(drag.startH + (clientY - drag.startY), dynamicMax);
    playerHeightPxRef.current = next;
    setPlayerHeightPx(next);
  }, []);

  const finishPlayerResizeDrag = useCallback(() => {
    resizeDragCleanupRef.current?.();
    resizeDragCleanupRef.current = null;
    if (!resizeDragRef.current) {
      return;
    }
    resizeDragRef.current = null;
    setIsResizingPlayer(false);
    persistDesktopPlayerHeight(playerHeightPxRef.current);
  }, []);

  const startPlayerResizeDrag = useCallback(
    (clientY: number) => {
      if (!Number.isFinite(clientY)) {
        return;
      }
      resizeDragCleanupRef.current?.();
      resizeDragCleanupRef.current = null;
      resizeDragRef.current = { startY: clientY, startH: playerHeightPxRef.current };
      if (typeof window !== 'undefined') {
        const handlePointerMove = (ev: PointerEvent) => {
          updateResizedHeightFromClientY(ev.clientY);
        };
        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', finishPlayerResizeDrag);
        window.addEventListener('pointercancel', finishPlayerResizeDrag);
        resizeDragCleanupRef.current = () => {
          window.removeEventListener('pointermove', handlePointerMove);
          window.removeEventListener('pointerup', finishPlayerResizeDrag);
          window.removeEventListener('pointercancel', finishPlayerResizeDrag);
        };
      }
      setIsResizingPlayer(true);
    },
    [finishPlayerResizeDrag, updateResizedHeightFromClientY]
  );

  useEffect(
    () => () => {
      resizeDragCleanupRef.current?.();
      resizeDragCleanupRef.current = null;
    },
    []
  );

  useEffect(() => {
    if (offlineLockedToAudioOnly && !audioOnly) {
      setAudioOnly(true);
    }
  }, [audioOnly, offlineLockedToAudioOnly]);

  const [localObjectUrl, setLocalObjectUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!localBlob || typeof URL.createObjectURL !== 'function') {
      setLocalObjectUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(localBlob);
    setLocalObjectUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [localBlob]);
  const [speedIdx, setSpeedIdx] = useState(2); // 1x
  const playbackRate = PLAYBACK_SPEEDS[speedIdx] ?? 1;

  const [playing, setPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(initialTimeMs);
  const [durationMs, setDurationMs] = useState<number>(doc.durationMs ?? 0);

  const [transcriptStatus, setTranscriptStatus] = useState<string>(doc.transcriptStatus ?? 'none');
  const [transcriptSource, setTranscriptSource] = useState<string | null>(
    doc.transcriptSource ?? null
  );
  const [segments, setSegments] = useState<TranscriptSegmentDto[]>([]);
  const [nextFromMs, setNextFromMs] = useState<number | null>(null);
  const [loadingMoreTranscript, setLoadingMoreTranscript] = useState(false);
  const [preparingSummary, setPreparingSummary] = useState(false);
  const [transcriptSearchQuery, setTranscriptSearchQuery] = useState('');
  const [remoteSearchHits, setRemoteSearchHits] = useState<TranscriptSegmentDto[] | null>(null);
  const [searchingTranscript, setSearchingTranscript] = useState(false);
  const segmentsRef = useRef<TranscriptSegmentDto[]>([]);
  segmentsRef.current = segments;
  const nextFromMsRef = useRef<number | null>(null);
  nextFromMsRef.current = nextFromMs;

  useEffect(() => {
    setTranscriptSearchQuery('');
    setRemoteSearchHits(null);
    setSearchingTranscript(false);
    setPreparingSummary(false);
  }, [doc.id]);

  const [chapters, setChapters] = useState<MediaChapterDto[]>([]);
  const [chaptersSheetOpen, setChaptersSheetOpen] = useState(false);
  const [suggestingChapters, setSuggestingChapters] = useState(false);

  const [pasteSheetOpen, setPasteSheetOpen] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [savingTranscript, setSavingTranscript] = useState(false);
  const [syncingYoutubeCaptions, setSyncingYoutubeCaptions] = useState(false);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [transcriptErrorCode, setTranscriptErrorCode] = useState<string | null>(null);

  const [youtubeHelpOpen, setYoutubeHelpOpen] = useState(false);
  const [youtubeNoCookie, setYoutubeNoCookie] = useState(false);
  const [youtubeReloadNonce, setYoutubeReloadNonce] = useState(0);

  const [transcribeSheetOpen, setTranscribeSheetOpen] = useState(false);
  const [estimate, setEstimate] = useState<TranscribeEstimateOrStartDto | null>(null);
  const [loadingEstimate, setLoadingEstimate] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [startingTranscribe, setStartingTranscribe] = useState(false);

  const activeVariant: 'audio' | 'low' | 'original' =
    audioOnly || nativeAudioFile || offlineLockedToAudioOnly
      ? 'audio'
      : preferOriginalQuality && !isOffline
        ? 'original'
        : 'low';

  // Regola video con solo audio scaricato (F-140, F-141):
  // - Online con solo audio locale: video in streaming normale; locale usato in modalità «Solo audio».
  // - Offline con solo audio locale: bloccato su Solo audio dal Blob locale.
  // - Con video 480p locale: usato sia per 'low' sia per 'audio' (salvo qualità originale online).
  const canServeActiveVariantLocally = Boolean(
    localObjectUrl &&
      !isYouTube &&
      ((localMediaVariant === 'audio' && activeVariant === 'audio') ||
        (localMediaVariant === 'low' && (activeVariant === 'low' || activeVariant === 'audio')))
  );

  const fallbackMediaStreamUrl = !isYouTube && !isOffline
    ? `/api/v1/media/${encodeURIComponent(doc.id)}/content?variant=${activeVariant}`
    : '';
  const [resolvedMediaStreamUrl, setResolvedMediaStreamUrl] = useState<string | null>(null);

  useEffect(() => {
    setResolvedMediaStreamUrl(null);
    if (isYouTube || canServeActiveVariantLocally || isOffline) {
      return;
    }
    let cancelled = false;
    void fetchSignedMediaVariantApi(doc.id, activeVariant)
      .then((res) => {
        if (!cancelled && typeof res?.url === 'string' && res.url.trim().length > 0) {
          setResolvedMediaStreamUrl(res.url.trim());
        }
      })
      .catch(() => {
        // Fallback silenzioso all'endpoint redirect 302
      });
    return () => {
      cancelled = true;
    };
  }, [activeVariant, canServeActiveVariantLocally, doc.id, isOffline, isYouTube]);

  const mediaStreamUrl = canServeActiveVariantLocally
    ? (localObjectUrl ?? '')
    : (resolvedMediaStreamUrl ?? fallbackMediaStreamUrl);

  const seekToMs = useCallback(
    (targetMs: number) => {
      const clamped = Math.max(0, targetMs);
      setCurrentTimeMs(clamped);
      if (isYouTube) {
        ytRef.current?.seekToMs(clamped);
      } else if (mediaElRef.current) {
        const el = mediaElRef.current;
        const targetSec = clamped / 1000;
        if (
          el.readyState >= 1 &&
          (!Number.isFinite(el.duration) || el.duration <= 0 || targetSec <= el.duration)
        ) {
          try {
            el.currentTime = targetSec;
          } catch {
            // Il seek viene applicato anche su loadedmetadata se il buffer non è ancora pronto
          }
        }
      }
      const effDur = durationMs > 0 ? durationMs : (doc.durationMs ?? 0);
      const prog = effDur > 0 ? Math.min(1, clamped / effDur) : 0;
      onPositionChange({ kind: 'media', start_ms: clamped }, prog);
    },
    [doc.durationMs, durationMs, isYouTube, onPositionChange]
  );

  const ensureSegmentsLoadedForRange = useCallback(
    async (startMs: number, endMs: number): Promise<TranscriptSegmentDto[]> => {
      let current = segmentsRef.current;
      let cursor = nextFromMsRef.current;
      if (isOffline || cursor === null || cursor >= endMs) {
        return current;
      }
      const effectiveTargetEnd = Number.isFinite(endMs)
        ? Math.min(endMs + 1000, 12 * 3_600_000)
        : 12 * 3_600_000;
      let pages = 0;
      while (cursor !== null && cursor < effectiveTargetEnd && pages < MAX_TRANSCRIPT_FETCH_PAGES) {
        pages += 1;
        const windowEnd = Math.min(effectiveTargetEnd, cursor + 3_600_000);
        const win = await fetchTranscriptWindowApi(doc.id, cursor, Math.max(windowEnd, cursor + 60_000), 1000);
        current = mergeTranscriptSegments(current, win.segments);
        const nextCursor = win.nextFromMs;
        if (nextCursor === null || nextCursor <= cursor) {
          cursor = null;
          break;
        }
        cursor = nextCursor;
      }
      segmentsRef.current = current;
      nextFromMsRef.current = cursor;
      setSegments(current);
      setNextFromMs(cursor);
      // Fallback: se il range richiesto inizia oltre l'ultima finestra caricata
      if (!current.some((s) => s.endMs >= startMs && s.startMs <= endMs) && startMs > 0) {
        const directWin = await fetchTranscriptWindowApi(doc.id, startMs, Math.max(startMs + 60_000, effectiveTargetEnd), 1000);
        current = mergeTranscriptSegments(current, directWin.segments);
        segmentsRef.current = current;
        setSegments(current);
      }
      return current;
    },
    [doc.id, isOffline]
  );

  const extractRangeText = useCallback(
    async (fromSeconds: number, toSeconds: number): Promise<string> => {
      const startMs = Math.max(0, Math.round(fromSeconds * 1000));
      const endMs = Math.max(startMs, Math.round(toSeconds * 1000));
      try {
        const loaded = await ensureSegmentsLoadedForRange(startMs, endMs);
        const inRange = loaded.filter((s) => s.endMs >= startMs && s.startMs <= endMs);
        if (inRange.length > 0) {
          return formatSegmentsWithTimestamps(inRange);
        }
        if (isOffline) {
          return '';
        }
        const win = await fetchTranscriptWindowApi(doc.id, startMs, endMs + 1000, 1000);
        return formatSegmentsWithTimestamps(win.segments);
      } catch {
        const fallback = segmentsRef.current.filter((s) => s.endMs >= startMs && s.startMs <= endMs);
        return formatSegmentsWithTimestamps(fallback);
      }
    },
    [doc.id, ensureSegmentsLoadedForRange, isOffline]
  );

  const focusTranscriptSearch = useCallback(() => {
    transcriptSearchInputRef.current?.focus();
    transcriptSearchInputRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, []);

  const pausePlayback = useCallback(() => {
    if (isYouTube) {
      ytRef.current?.pause?.();
    } else if (mediaElRef.current) {
      try {
        mediaElRef.current.pause();
      } catch {
        // Ignora in jsdom
      }
    }
    setPlaying(false);
  }, [isYouTube]);

  useImperativeHandle(
    ref,
    () => ({
      seekToMs,
      pause: pausePlayback,
      focusSearch: focusTranscriptSearch,
      getCurrentSeconds: () => Math.max(0, Math.floor(currentTimeMs / 1000)),
      getDurationSeconds: () => {
        const segMaxMs = segments.length > 0 ? segments[segments.length - 1]!.endMs : 0;
        const effectiveDur = Math.max(durationMs, doc.durationMs ?? 0, segMaxMs);
        return Math.max(0, Math.floor(effectiveDur / 1000));
      },
      extractRangeText,
    }),
    [currentTimeMs, doc.durationMs, durationMs, extractRangeText, focusTranscriptSearch, pausePlayback, seekToMs, segments]
  );

  // Caricamento iniziale da trascrizione locale (F-141) o a blocchi di minutaggio dal server (NF-24, F-79)
  const loadInitialTranscriptAndChapters = useCallback(async () => {
    if (localTranscript) {
      setTranscriptStatus(localTranscript.transcriptStatus);
      setTranscriptSource(localTranscript.transcriptSource);
      if (localTranscript.durationMs && localTranscript.durationMs > 0) {
        setDurationMs(localTranscript.durationMs);
        onDurationChange?.(localTranscript.durationMs);
      }
      setSegments(localTranscript.segments);
      setNextFromMs(null);
      setChapters(localTranscript.chapters);
      onChaptersReady?.(localTranscript.chapters);
      if (localTranscript.segments.length > 0) {
        onContentReady?.();
      }
      if (isOffline) {
        return;
      }
    }
    if (isOffline) {
      return;
    }
    loadingInitialTranscriptRef.current = true;
    try {
      const [win, chList] = await Promise.all([
        fetchTranscriptWindowApi(doc.id, 0, 1_800_000, 600),
        fetchMediaChaptersApi(doc.id),
      ]);
      setTranscriptStatus(win.transcriptStatus);
      setTranscriptSource(win.transcriptSource);
      if (win.durationMs && win.durationMs > 0) {
        setDurationMs(win.durationMs);
        onDurationChange?.(win.durationMs);
      }
      setSegments(win.segments);
      setNextFromMs(win.nextFromMs);
      setChapters(chList);
      onChaptersReady?.(chList);
      if (win.segments.length > 0) {
        onContentReady?.();
      }
    } catch {
      // Mantiene stato locale/documento iniziale
    } finally {
      loadingInitialTranscriptRef.current = false;
    }
  }, [doc.id, isOffline, localTranscript, onChaptersReady, onContentReady, onDurationChange]);

  useEffect(() => {
    void loadInitialTranscriptAndChapters();
  }, [loadInitialTranscriptAndChapters]);

  // ADR 0011: se la trascrizione diventa pronta dall'esterno (es. ProjectBatchSubtitlesModal) ricarica subito i segmenti
  useEffect(() => {
    if (
      !isOffline &&
      doc.transcriptStatus === 'ready' &&
      segments.length === 0 &&
      !loadingInitialTranscriptRef.current
    ) {
      void loadInitialTranscriptAndChapters();
    }
  }, [doc.transcriptStatus, isOffline, loadInitialTranscriptAndChapters, segments.length]);

  // Se ci sono ulteriori blocchi di minutaggio (es. lezione da 1-2 ore) carica il blocco che copre currentTimeMs
  const loadNextTranscriptBlock = useCallback(
    async (fromMs: number) => {
      if (loadingMoreTranscript) {
        return;
      }
      setLoadingMoreTranscript(true);
      try {
        const win = await fetchTranscriptWindowApi(doc.id, fromMs, fromMs + 1_800_000, 600);
        setSegments((prev) => {
          const existingIds = new Set(prev.map((s) => s.id));
          const merged = [...prev];
          for (const seg of win.segments) {
            if (!existingIds.has(seg.id)) {
              merged.push(seg);
            }
          }
          merged.sort((a, b) => a.startMs - b.startMs || a.idx - b.idx);
          return merged;
        });
        setNextFromMs(win.nextFromMs);
      } finally {
        setLoadingMoreTranscript(false);
      }
    },
    [doc.id, loadingMoreTranscript]
  );

  useEffect(() => {
    if (
      nextFromMs !== null &&
      !loadingMoreTranscript &&
      currentTimeMs + 120_000 >= nextFromMs
    ) {
      void loadNextTranscriptBlock(nextFromMs);
    }
  }, [currentTimeMs, loadingMoreTranscript, loadNextTranscriptBlock, nextFromMs]);

  // Polling automatico mentre gpt-transcribe elabora i pezzi audio (F-74)
  useEffect(() => {
    if (transcriptStatus !== 'pending') {
      return;
    }
    const timer = setInterval(() => {
      void fetchTranscriptWindowApi(doc.id, 0, 1_800_000, 600)
        .then((win) => {
          if (win.transcriptStatus !== 'pending') {
            setTranscriptStatus(win.transcriptStatus);
            setTranscriptSource(win.transcriptSource);
            setSegments(win.segments);
            setNextFromMs(win.nextFromMs);
            onDocumentTranscriptReady?.();
          }
        })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [doc.id, onDocumentTranscriptReady, transcriptStatus]);

  useEffect(() => {
    if (mediaElRef.current) {
      mediaElRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, activeVariant]);

  useEffect(() => {
    if (!initialSeekAppliedRef.current && initialTimeMs > 0) {
      initialSeekAppliedRef.current = true;
      setCurrentTimeMs(initialTimeMs);
      if (isYouTube) {
        ytRef.current?.seekToMs(initialTimeMs);
      } else if (mediaElRef.current) {
        const el = mediaElRef.current;
        const targetSec = initialTimeMs / 1000;
        if (
          el.readyState >= 1 &&
          (!Number.isFinite(el.duration) || el.duration <= 0 || targetSec <= el.duration)
        ) {
          try {
            el.currentTime = targetSec;
          } catch {
            // gestito in onLoadedMetadata
          }
        }
      }
    }
  }, [initialTimeMs, isYouTube]);

  const handleToggleAudioOnly = () => {
    if (nativeAudioFile || offlineLockedToAudioOnly) {
      return;
    }
    const resumeTimeSec = currentTimeMs / 1000;
    const wasPlaying = playing;
    setAudioOnly((prev) => !prev);
    setTimeout(() => {
      if (mediaElRef.current) {
        try {
          mediaElRef.current.currentTime = resumeTimeSec;
          mediaElRef.current.playbackRate = playbackRate;
          if (wasPlaying) {
            void mediaElRef.current.play().catch(() => {});
          }
        } catch {
          // ignora in jsdom
        }
      }
    }, 0);
  };

  const handleTimeUpdateFromNative = () => {
    const el = mediaElRef.current;
    if (!el) {
      return;
    }
    const ms = Math.max(0, Math.round(el.currentTime * 1000));
    setCurrentTimeMs(ms);
    const sec = Math.floor(ms / 1000);
    if (sec !== lastSavedSecRef.current && sec % 3 === 0) {
      lastSavedSecRef.current = sec;
      const effDur = durationMs > 0 ? durationMs : Math.round((el.duration || 0) * 1000);
      const prog = effDur > 0 ? Math.min(1, ms / effDur) : 0;
      onPositionChange({ kind: 'media', start_ms: ms }, prog);
    }
  };

  const activeSegmentId = useMemo(() => {
    for (let i = segments.length - 1; i >= 0; i--) {
      const s = segments[i]!;
      if (currentTimeMs >= s.startMs && currentTimeMs < Math.max(s.endMs, s.startMs + 500)) {
        return s.id;
      }
    }
    return null;
  }, [currentTimeMs, segments]);

  // Auto-scroll morbido del solo pannello trascrizione durante la riproduzione (mai durante selezione testo, sicuro in jsdom)
  useEffect(() => {
    if (!playing || !activeSegmentId || typeof window === 'undefined') {
      return;
    }
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) {
      return;
    }
    const container = transcriptContainerRef.current;
    if (!container) {
      return;
    }
    const activeEl = container.querySelector('[aria-current="true"]') as HTMLElement | null;
    if (!activeEl) {
      return;
    }
    const relTop = activeEl.offsetTop - container.offsetTop;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    if (relTop >= viewTop + 24 && relTop + activeEl.offsetHeight <= viewBottom - 24) {
      return;
    }
    const targetTop = Math.max(0, relTop - Math.round(container.clientHeight * 0.28));
    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)')?.matches;
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ top: targetTop, behavior: reducedMotion ? 'auto' : 'smooth' });
    } else {
      container.scrollTop = targetTop;
    }
  }, [activeSegmentId, playing]);

  const activeChapter = useMemo(() => {
    if (chapters.length === 0) {
      return null;
    }
    let chosen = chapters[0]!;
    for (const ch of chapters) {
      if (currentTimeMs >= ch.startMs) {
        chosen = ch;
      } else {
        break;
      }
    }
    return chosen;
  }, [chapters, currentTimeMs]);

  const highlightsBySegmentId = useMemo(() => {
    const map = new Map<string, HighlightItem>();
    for (const hl of highlights) {
      if (hl.locator.kind !== 'media') {
        continue;
      }
      const startMs = hl.locator.start_ms;
      for (const seg of segments) {
        if (
          (startMs >= seg.startMs && startMs < seg.endMs) ||
          (hl.quote && seg.text.includes(hl.quote))
        ) {
          map.set(seg.id, hl);
          break;
        }
      }
    }
    return map;
  }, [highlights, segments]);

  const handleTranscriptMouseUp = () => {
    if (typeof window === 'undefined') {
      return;
    }
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? '';
    if (!sel || sel.isCollapsed || text.length < 2) {
      return;
    }
    const anchorEl =
      sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    const focusEl =
      sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement;
    const startRow = anchorEl?.closest('[data-segment-start-ms]');
    const endRow = focusEl?.closest('[data-segment-end-ms]');
    if (!startRow && !endRow) {
      return;
    }

    const s1 = Number(startRow?.getAttribute('data-segment-start-ms') ?? currentTimeMs);
    const e1 = Number(startRow?.getAttribute('data-segment-end-ms') ?? s1 + 5000);
    const s2 = Number(endRow?.getAttribute('data-segment-start-ms') ?? s1);
    const e2 = Number(endRow?.getAttribute('data-segment-end-ms') ?? e1);

    const startMs = Math.max(0, Math.min(s1, s2));
    const endMs = Math.max(startMs + 500, Math.max(e1, e2));

    const rawRect = sel.rangeCount > 0 ? sel.getRangeAt(0).getBoundingClientRect() : null;
    const anchorRect: SelectionAnchorRect | undefined =
      rawRect && (rawRect.width > 0 || rawRect.height > 0)
        ? {
            top: rawRect.top,
            bottom: rawRect.bottom,
            left: rawRect.left,
            right: rawRect.right,
            width: rawRect.width,
            height: rawRect.height,
          }
        : undefined;

    onSelectPassage({
      quote: text,
      locator: {
        kind: 'media',
        start_ms: startMs,
        end_ms: endMs,
        quote: text,
      },
      anchorRect,
    });
  };

  const handleSubtitleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }
    setSavingTranscript(true);
    setTranscriptError(null);
    setTranscriptErrorCode(null);
    try {
      const content = await file.text();
      const fmt = file.name.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt';
      const win = await saveManualTranscriptApi(doc.id, fmt, content);
      setTranscriptStatus(win.transcriptStatus);
      setTranscriptSource(win.transcriptSource);
      setSegments(win.segments);
      setNextFromMs(win.nextFromMs);
      onDocumentTranscriptReady?.();
    } catch (err) {
      setTranscriptError(err instanceof ApiError ? err.message : t('states.errorDefault'));
      setTranscriptErrorCode(err instanceof ApiError ? err.code : null);
    } finally {
      setSavingTranscript(false);
    }
  };

  const handleSavePastedTranscript = async () => {
    if (!pastedText.trim()) {
      return;
    }
    setSavingTranscript(true);
    setTranscriptError(null);
    setTranscriptErrorCode(null);
    try {
      const win = await saveManualTranscriptApi(doc.id, 'pasted', pastedText);
      setTranscriptStatus(win.transcriptStatus);
      setTranscriptSource(win.transcriptSource);
      setSegments(win.segments);
      setNextFromMs(win.nextFromMs);
      setPastedText('');
      setPasteSheetOpen(false);
      onDocumentTranscriptReady?.();
    } catch (err) {
      setTranscriptError(err instanceof ApiError ? err.message : t('states.errorDefault'));
      setTranscriptErrorCode(err instanceof ApiError ? err.code : null);
    } finally {
      setSavingTranscript(false);
    }
  };

  const handleSyncYoutubeCaptions = async () => {
    if (syncingYoutubeCaptions || isOffline) {
      return;
    }
    setSyncingYoutubeCaptions(true);
    setTranscriptError(null);
    setTranscriptErrorCode(null);
    try {
      const win = await syncYouTubeCaptionsApi(doc.id);
      setTranscriptStatus(win.transcriptStatus);
      setTranscriptSource(win.transcriptSource);
      if (win.durationMs && win.durationMs > 0) {
        setDurationMs(win.durationMs);
        onDurationChange?.(win.durationMs);
      }
      setSegments(win.segments);
      setNextFromMs(win.nextFromMs);
      if (win.segments.length > 0) {
        onContentReady?.();
      }
      try {
        const freshChapters = await fetchMediaChaptersApi(doc.id);
        setChapters(freshChapters);
        onChaptersReady?.(freshChapters);
      } catch {
        // Non blocca il completamento se la lettura capitoli fallisce
      }
      onDocumentTranscriptReady?.();
    } catch (err) {
      setTranscriptError(err instanceof ApiError ? err.message : t('states.errorDefault'));
      setTranscriptErrorCode(err instanceof ApiError ? err.code : null);
    } finally {
      setSyncingYoutubeCaptions(false);
    }
  };

  const describeYoutubePlayerError = useCallback(
    (code: number | null): string => {
      if (code === 101 || code === 150) {
        return t('media.youtubeErrorEmbedDisabled');
      }
      if (code === 153) {
        return t('media.youtubeErrorConfig');
      }
      if (code === 100) {
        return t('media.youtubeErrorUnavailable');
      }
      return t('media.youtubeErrorGeneric');
    },
    [t]
  );

  const openTranscribeEstimateSheet = async () => {
    setTranscribeSheetOpen(true);
    setLoadingEstimate(true);
    setTranscriptError(null);
    try {
      const est = await estimateMediaTranscriptionApi(doc.id);
      setEstimate(est);
      setConsentChecked(est.consentGranted);
    } catch (err) {
      setTranscriptError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setLoadingEstimate(false);
    }
  };

  const handleConfirmStartTranscribe = async () => {
    if (!estimate) {
      return;
    }
    setStartingTranscribe(true);
    setTranscriptError(null);
    try {
      const started = await startMediaTranscriptionApi(
        doc.id,
        estimate.consentGranted || consentChecked
      );
      setTranscriptStatus(started.transcriptStatus);
      setTranscribeSheetOpen(false);
    } catch (err) {
      setTranscriptError(err instanceof ApiError ? describeAiError(err, t, locale) : t('states.errorDefault'));
    } finally {
      setStartingTranscribe(false);
    }
  };

  const handleSuggestChapters = async () => {
    setSuggestingChapters(true);
    setTranscriptError(null);
    try {
      const generated = await suggestMediaChaptersApi(doc.id);
      setChapters(generated);
      onChaptersReady?.(generated);
      onRefreshAiKeys?.();
    } catch (err) {
      setTranscriptError(err instanceof ApiError ? describeAiError(err, t, locale) : t('states.errorDefault'));
      onRefreshAiKeys?.();
    } finally {
      setSuggestingChapters(false);
    }
  };

  useEffect(() => {
    const trimmed = transcriptSearchQuery.trim();
    if (trimmed.length < 2 || isOffline || nextFromMs === null) {
      setRemoteSearchHits(null);
      setSearchingTranscript(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setSearchingTranscript(true);
    const timer = setTimeout(() => {
      void searchMediaTranscriptApi(doc.id, trimmed, controller.signal)
        .then((res) => {
          if (!cancelled) {
            setRemoteSearchHits(res.hits);
            setSearchingTranscript(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteSearchHits(null);
            setSearchingTranscript(false);
          }
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [doc.id, isOffline, nextFromMs, transcriptSearchQuery]);

  const trimmedTranscriptQuery = transcriptSearchQuery.trim();
  const isTranscriptSearchActive = trimmedTranscriptQuery.length >= 2;
  const displayedSegments = useMemo(() => {
    if (!isTranscriptSearchActive) {
      return segments;
    }
    if (remoteSearchHits !== null && !isOffline && nextFromMs !== null) {
      return remoteSearchHits;
    }
    const q = trimmedTranscriptQuery.toLowerCase();
    return segments.filter((s) => s.text.toLowerCase().includes(q));
  }, [
    isOffline,
    isTranscriptSearchActive,
    nextFromMs,
    remoteSearchHits,
    segments,
    trimmedTranscriptQuery,
  ]);

  const handleSummarizeCurrentChapter = () => {
    const start = activeChapter ? activeChapter.startMs : 0;
    const end =
      activeChapter?.endMs && activeChapter.endMs > start
        ? activeChapter.endMs
        : Number.MAX_SAFE_INTEGER;
    const title = activeChapter ? activeChapter.title : doc.title;

    const emitSummary = (allSegs: TranscriptSegmentDto[]) => {
      const chapterSegs = allSegs.filter((s) => s.endMs > start && s.startMs < end);
      const body = formatSegmentsWithTimestamps(chapterSegs.length > 0 ? chapterSegs : allSegs);
      onSummarizeChapter(title, body || doc.title);
    };

    if (isOffline || nextFromMs === null || nextFromMs >= end) {
      emitSummary(segments);
      return;
    }

    setPreparingSummary(true);
    void ensureSegmentsLoadedForRange(start, end)
      .then((loaded) => emitSummary(loaded))
      .catch(() => emitSummary(segmentsRef.current))
      .finally(() => setPreparingSummary(false));
  };

  const sourceSubtitle = useMemo(() => {
    const mediaLabel = isYouTube
      ? t('media.subtitleSource.youtube')
      : nativeAudioFile
        ? t('media.subtitleSource.uploadedAudio')
        : t('media.subtitleSource.uploadedVideo');
    const trLabel =
      transcriptStatus === 'ready'
        ? transcriptSource === 'gpt_transcribe'
          ? t('media.subtitleSource.gptTranscribe')
          : transcriptSource === 'youtube_oauth'
            ? t('media.subtitleSource.youtubeOfficial')
            : transcriptSource === 'subtitle_file'
              ? t('media.subtitleSource.subtitleFile')
              : t('media.subtitleSource.pasted')
        : transcriptStatus === 'pending'
          ? t('media.subtitleSource.transcribing')
          : t('media.subtitleSource.noTranscript');
    return `${mediaLabel} · ${trLabel}`;
  }, [isYouTube, nativeAudioFile, t, transcriptSource, transcriptStatus]);

  const speedLabel = `${String(playbackRate).replace('.', locale === 'it' ? ',' : '.')}×`;
  const effectiveDurationMs = durationMs > 0 ? durationMs : (doc.durationMs ?? 0);
  const progressPct =
    effectiveDurationMs > 0
      ? Math.min(100, Math.round((currentTimeMs / effectiveDurationMs) * 100))
      : 0;
  const desktopStageHeightPx =
    embedded && isDesktopViewport && !nativeAudioFile && !audioOnly ? playerHeightPx : null;
  const showDesktopResizeHandle =
    embedded && !nativeAudioFile && !audioOnly && !playerCollapsed;

  const handleTogglePlayPause = useCallback(() => {
    if (isYouTube) {
      ytRef.current?.togglePlay?.();
      return;
    }
    const el = mediaElRef.current;
    if (!el) {
      return;
    }
    if (playing) {
      el.pause();
    } else {
      void el.play().catch(() => {});
    }
  }, [isYouTube, playing]);

  const applyResizedHeight = useCallback((nextHeight: number) => {
    const clamped = clampDesktopPlayerHeight(nextHeight);
    playerHeightPxRef.current = clamped;
    setPlayerHeightPx(clamped);
    persistDesktopPlayerHeight(clamped);
  }, []);

  const summarizeActionLabel = activeChapter
    ? t('media.summarizeChapterButton')
    : nativeAudioFile
      ? t('media.summarizeAudioButton')
      : t('media.summarizeVideoButton');

  const transcriptContent = (
    <>
      {transcriptError && (
        <div
          role="alert"
          data-testid="media-transcript-error"
          className="m-2 p-3 rounded-lg bg-danger/10 border border-danger text-danger text-sm flex flex-col gap-2"
        >
          <span>{transcriptError}</span>
          {(transcriptErrorCode === 'youtube-reconnect-required' ||
            transcriptErrorCode === 'youtube-not-connected') && (
            <Link
              to="/profile"
              data-testid="media-transcript-error-profile-link"
              className="min-h-touch min-w-touch self-start px-3.5 rounded-lg bg-surface border border-danger text-danger font-semibold text-sm inline-flex items-center no-underline"
            >
              {t('media.openProfileForYoutube')}
            </Link>
          )}
        </div>
      )}

      {transcriptStatus === 'pending' ? (
        <div
          data-testid="media-transcribing-state"
          className="m-3 p-5 rounded-xl bg-surface border border-border flex flex-col items-center text-center gap-2.5"
        >
          <Loader2 size={24} strokeWidth={2} className="text-ink animate-spin" aria-hidden="true" />
          <strong className="text-base font-semibold text-text">
            {t('media.transcribingTitle')}
          </strong>
          <p className="m-0 text-sm text-text-muted leading-relaxed">
            {t('media.transcribingDescription')}
          </p>
        </div>
      ) : segments.length === 0 ? (
        <section
          data-testid="media-empty-transcript"
          className="m-3 p-5 rounded-xl bg-surface border border-border flex flex-col gap-3.5"
        >
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-lg font-semibold text-text">
              {t('media.emptyTranscriptTitle')}
            </h2>
            <p className="m-0 text-sm text-text-muted leading-relaxed">
              {isYouTube
                ? t('media.emptyTranscriptYoutubeHint')
                : t('media.emptyTranscriptUploadHint')}
            </p>
          </div>

          <input
            ref={subtitleFileInputRef}
            type="file"
            accept=".srt,.vtt,text/vtt,application/x-subrip"
            aria-label={t('media.uploadSubtitleFile')}
            onChange={(e) => void handleSubtitleFileUpload(e)}
            className="sr-only"
            tabIndex={-1}
          />

          <div className="flex flex-wrap gap-2">
            {isYouTube && !isOffline && youtubeLinked && (
              <Button
                type="button"
                variant="primary"
                data-testid="media-sync-youtube-captions-btn"
                disabled={syncingYoutubeCaptions || savingTranscript}
                onClick={() => void handleSyncYoutubeCaptions()}
              >
                {syncingYoutubeCaptions ? (
                  <Loader2 size={16} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Subtitles size={16} strokeWidth={2} aria-hidden="true" />
                )}
                <span>
                  {syncingYoutubeCaptions
                    ? t('media.syncingYoutubeCaptions')
                    : t('media.syncYoutubeCaptionsButton')}
                </span>
              </Button>
            )}

            <Button
              type="button"
              variant="secondary"
              data-testid="media-upload-subtitles-btn"
              disabled={savingTranscript || syncingYoutubeCaptions}
              onClick={() => subtitleFileInputRef.current?.click()}
            >
              <FileUp size={16} strokeWidth={2} aria-hidden="true" />
              <span>{t('media.uploadSubtitleFile')}</span>
            </Button>

            <Button
              type="button"
              variant="secondary"
              data-testid="media-paste-transcript-btn"
              disabled={savingTranscript || syncingYoutubeCaptions}
              onClick={() => setPasteSheetOpen(true)}
            >
              <span>{t('media.pasteTranscriptButton')}</span>
            </Button>

            {!isYouTube && (
              <Button
                type="button"
                variant="primary"
                data-testid="media-auto-transcribe-btn"
                disabled={!hasOpenAiKey}
                onClick={() => void openTranscribeEstimateSheet()}
              >
                <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
                <span>{t('media.transcribeWithAiButton')}</span>
              </Button>
            )}
          </div>

          {isYouTube && !isOffline && !youtubeLinked && (
            <div
              data-testid="media-connect-youtube-hint"
              className="p-3 rounded-lg bg-surface-muted border border-border flex flex-wrap items-center justify-between gap-2 text-xs text-text leading-relaxed"
            >
              <span className="flex-1 min-w-[200px]">
                {t('media.connectYoutubeForOwnVideosHint')}
              </span>
              <Link
                to="/profile"
                data-testid="media-connect-youtube-profile-link"
                className="min-h-touch min-w-touch px-3.5 rounded-lg bg-surface border border-border-strong text-ink font-semibold text-sm inline-flex items-center justify-center no-underline shrink-0"
              >
                {t('media.openProfileForYoutube')}
              </Link>
            </div>
          )}

          {!isYouTube && aiKeysLoaded && !hasOpenAiKey && (
            <p
              data-testid="media-missing-openai-hint"
              className="m-0 p-3 rounded-lg bg-surface-muted text-xs text-text leading-relaxed"
            >
              {t('media.missingOpenAiKeyHint')}{' '}
              <Link to="/profile" className="text-ink font-semibold underline">
                {t('ai.noKeyAction')}
              </Link>
            </p>
          )}
        </section>
      ) : (
        <>
          <div
            data-testid="media-transcript-toolbar"
            className="sticky top-0 z-10 pb-2 pt-0.5 bg-paper flex items-center gap-2"
          >
            <div className="flex-1 min-w-0 flex items-center gap-1.5 min-h-touch px-2.5 rounded-lg border border-border bg-surface focus-within:border-ink transition-colors">
              <Search size={15} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
              <label htmlFor={transcriptSearchInputId} className="sr-only">
                {t('media.searchTranscriptAria')}
              </label>
              <input
                ref={transcriptSearchInputRef}
                id={transcriptSearchInputId}
                data-testid="media-transcript-search-input"
                type="search"
                value={transcriptSearchQuery}
                onChange={(e) => setTranscriptSearchQuery(e.target.value)}
                placeholder={t('media.searchTranscriptPlaceholder')}
                className="flex-1 min-w-0 min-h-touch border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-muted"
              />
              {isTranscriptSearchActive && (
                <span
                  data-testid="media-transcript-search-count"
                  className="text-[11px] font-semibold text-ink tabular-nums shrink-0"
                >
                  {searchingTranscript
                    ? '…'
                    : t('media.searchTranscriptHits', { count: String(displayedSegments.length) })}
                </span>
              )}
              {transcriptSearchQuery.length > 0 && (
                <button
                  type="button"
                  data-testid="media-transcript-search-clear"
                  aria-label={t('media.searchTranscriptClearAria')}
                  onClick={() => setTranscriptSearchQuery('')}
                  className="min-w-touch min-h-touch -mr-1.5 inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
                >
                  <X size={15} strokeWidth={2} aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="media-summarize-chapter-btn"
              disabled={segments.length === 0 || preparingSummary}
              onClick={handleSummarizeCurrentChapter}
              title={summarizeActionLabel}
              className="min-h-touch min-w-touch px-2.5 sidebar:px-3 rounded-lg bg-surface hover:bg-surface-muted text-ink border border-border text-sm font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
            >
              {preparingSummary ? (
                <Loader2 size={15} strokeWidth={2} className="animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Sparkles size={15} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              )}
              <span className="whitespace-nowrap">
                {preparingSummary ? t('media.preparingSummary') : summarizeActionLabel}
              </span>
            </button>
          </div>

          {isTranscriptSearchActive && !searchingTranscript && displayedSegments.length === 0 ? (
            <p
              data-testid="media-transcript-search-empty"
              className="m-0 py-4 text-center text-sm text-text-muted"
            >
              {t('media.searchTranscriptNoHits')}
            </p>
          ) : (
            displayedSegments.map((seg) => {
              const isActive = seg.id === activeSegmentId;
              const matchedHighlight = highlightsBySegmentId.get(seg.id);
              const hlBg = matchedHighlight
                ? HIGHLIGHT_SWATCHES[matchedHighlight.color]?.lightBg ??
                  HIGHLIGHT_SWATCHES.yellow.lightBg
                : undefined;

              const handleJumpToSegment = () => {
                if (
                  isTranscriptSearchActive &&
                  !isOffline &&
                  nextFromMs !== null &&
                  seg.startMs >= nextFromMs
                ) {
                  void ensureSegmentsLoadedForRange(seg.startMs, seg.startMs + 300_000).catch(
                    () => {}
                  );
                }
                seekToMs(seg.startMs);
              };

              return (
                <div
                  key={seg.id}
                  data-testid={`transcript-segment-${seg.idx}`}
                  data-segment-start-ms={seg.startMs}
                  data-segment-end-ms={seg.endMs}
                  aria-current={isActive ? 'true' : undefined}
                  className={`flex items-start gap-2.5 px-2.5 py-2 rounded-md transition-colors ${
                    isActive
                      ? 'bg-ink-tint text-text ring-1 ring-border-strong'
                      : 'text-text hover:bg-surface-muted/70'
                  }`}
                >
                  <button
                    type="button"
                    data-testid={`transcript-jump-${seg.idx}`}
                    onClick={handleJumpToSegment}
                    aria-label={t('media.jumpToTimestampAria', {
                      time: formatTimestampMs(seg.startMs),
                    })}
                    className={`min-h-touch min-w-[52px] px-1.5 rounded-md bg-transparent border-0 text-left text-xs tabular-nums cursor-pointer shrink-0 flex items-center ${
                      isActive ? 'font-bold text-ink' : 'font-medium text-text-muted'
                    }`}
                  >
                    {formatTimestampMs(seg.startMs)}
                  </button>

                  <p
                    onClick={(e) => {
                      const sel = typeof window !== 'undefined' ? window.getSelection() : null;
                      if (sel && !sel.isCollapsed) {
                        return;
                      }
                      if (matchedHighlight) {
                        const rawRect = e.currentTarget.getBoundingClientRect();
                        const anchorRect: SelectionAnchorRect | undefined =
                          rawRect.width > 0 || rawRect.height > 0
                            ? {
                                top: rawRect.top,
                                bottom: rawRect.bottom,
                                left: rawRect.left,
                                right: rawRect.right,
                                width: rawRect.width,
                                height: rawRect.height,
                              }
                            : undefined;
                        onSelectExistingHighlight(matchedHighlight, anchorRect);
                      } else {
                        handleJumpToSegment();
                      }
                    }}
                    className="m-0 py-2 font-reading text-[17px] sidebar:text-lg leading-[1.65] flex-grow cursor-pointer"
                  >
                    {matchedHighlight ? (
                      <span className="rounded-xs px-0.5" style={{ backgroundColor: hlBg }}>
                        {isTranscriptSearchActive
                          ? highlightTranscriptMatch(seg.text, trimmedTranscriptQuery)
                          : seg.text}
                      </span>
                    ) : isTranscriptSearchActive ? (
                      highlightTranscriptMatch(seg.text, trimmedTranscriptQuery)
                    ) : (
                      seg.text
                    )}
                  </p>
                </div>
              );
            })
          )}

          {!isTranscriptSearchActive && nextFromMs !== null && (
            <div className="p-3 flex justify-center">
              <Button
                type="button"
                variant="secondary"
                data-testid="media-load-more-transcript"
                disabled={loadingMoreTranscript}
                onClick={() => void loadNextTranscriptBlock(nextFromMs)}
              >
                {loadingMoreTranscript ? t('states.loading') : t('media.loadMoreTranscript')}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );

  return (
    <div
      ref={rootContainerRef}
      data-testid="media-reader-root"
      className={
        embedded
          ? 'h-full flex-1 min-h-0 overflow-hidden flex flex-col bg-paper text-text'
          : 'min-h-screen flex flex-col bg-paper text-text'
      }
    >
      {/* Intestazione superiore 56px solo in modalità standalone /read/:id (nel Progetto usa l'header unificato) */}
      {!embedded && (
        <header className="h-[56px] shrink-0 flex items-center gap-1 px-2 bg-surface-muted border-b border-border">
          <Link
            to={`/documents/${encodeURIComponent(doc.id)}`}
            aria-label={t('reader.backToLibrary')}
            className="w-touch h-touch inline-flex items-center justify-center rounded-lg text-text hover:bg-surface no-underline shrink-0"
          >
            <ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
          </Link>

          <div className="flex-grow min-w-0 flex flex-col">
            <span className="text-base-sm font-semibold truncate">{doc.title}</span>
            <span className="text-xs text-text-muted truncate">{sourceSubtitle}</span>
          </div>

          {offlineStatus && onOfflineAction && (
            offlineStatus === 'ready' ? (
              <span
                data-testid="reader-offline-btn"
                title={t('offline.readerReadyAria', { size: offlineSizeLabel })}
                className="w-touch h-touch inline-flex items-center justify-center rounded-lg text-success shrink-0"
              >
                <CheckCircle2 size={20} strokeWidth={2} aria-hidden="true" />
                <span className="sr-only">
                  {t('offline.readerReadyAria', { size: offlineSizeLabel })}
                </span>
              </span>
            ) : (
              <button
                type="button"
                data-testid="reader-offline-btn"
                onClick={onOfflineAction}
                aria-label={
                  offlineStatus === 'downloading'
                    ? t('offline.quickCancelAria', {
                        title: doc.title,
                        percent: String(offlinePercent ?? 0),
                      })
                    : t('offline.quickDownloadAria', { title: doc.title })
                }
                title={
                  offlineStatus === 'downloading'
                    ? t('offline.quickCancelAria', {
                        title: doc.title,
                        percent: String(offlinePercent ?? 0),
                      })
                    : t('offline.quickDownloadAria', { title: doc.title })
                }
                className="w-touch h-touch inline-flex items-center justify-center rounded-lg bg-transparent border-0 text-text hover:bg-surface cursor-pointer shrink-0"
              >
                {offlineStatus === 'downloading' ? (
                  <Loader2 size={20} strokeWidth={2} className="animate-spin text-ink" aria-hidden="true" />
                ) : (
                  <Download size={20} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            )
          )}

          <button
            type="button"
            onClick={onOpenAnnotations}
            aria-label={t('reader.annotationsAria')}
            className="w-touch h-touch inline-flex items-center justify-center rounded-lg bg-transparent border-0 text-text hover:bg-surface cursor-pointer shrink-0"
          >
            <Highlighter size={20} strokeWidth={2} aria-hidden="true" />
          </button>

          {onOpenStudio && (
            <button
              type="button"
              data-testid="reader-ai-button"
              onClick={onOpenStudio}
              className="min-h-touch px-3 inline-flex items-center justify-center gap-1.5 rounded-md border-0 text-sm font-medium cursor-pointer shrink-0"
              style={{ backgroundColor: '#1F3A5F', color: '#FFFFFF' }}
            >
              <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
              <span>{t('ai.headerButton')}</span>
            </button>
          )}
        </header>
      )}

      {/* Corpo principale: nel Progetto stack verticale compatto; in standalone affiancato su desktop */}
      <div
        className={
          embedded
            ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
            : 'flex-grow min-h-0 flex flex-col sidebar:grid sidebar:grid-cols-[minmax(340px,460px)_1fr]'
        }
      >
        {/* Colonna Player + Barra controlli */}
        <div
          className={
            embedded
              ? 'shrink-0 flex flex-col bg-paper border-b border-border'
              : 'shrink-0 flex flex-col sidebar:border-r sidebar:border-border bg-paper'
          }
        >
          <div
            style={
              embedded && !playerCollapsed && desktopStageHeightPx !== null
                ? {
                    maxWidth: `${Math.max(720, Math.round(desktopStageHeightPx * (16 / 9)) + 40)}px`,
                  }
                : undefined
            }
            className={
              embedded && !playerCollapsed
                ? desktopStageHeightPx !== null
                  ? 'w-full mx-auto sidebar:px-5 sidebar:pt-3.5'
                  : 'w-full max-w-[720px] mx-auto sidebar:px-5 sidebar:pt-3.5'
                : undefined
            }
          >
            <section
              aria-label={t('media.playerRegionAria')}
              inert={embedded && playerCollapsed ? true : undefined}
              aria-hidden={embedded && playerCollapsed ? true : undefined}
              className={`${
                embedded && playerCollapsed
                  ? 'h-0 overflow-hidden opacity-0 pointer-events-none invisible'
                  : embedded
                    ? 'sidebar:rounded-xl overflow-hidden sidebar:shadow-card sidebar:border sidebar:border-border bg-[#121417]'
                    : 'bg-[#121417]'
              }${isResizingPlayer ? ' pointer-events-none select-none' : ''}`}
            >
              {isYouTube && doc.youtubeVideoId ? (
                isOffline ? (
                  <div
                    data-testid="media-youtube-offline-notice"
                    className={`${embedded ? 'h-[184px]' : 'h-[219px]'} px-6 flex flex-col items-center justify-center text-center gap-2 bg-[#121417] text-on-ink`}
                  >
                    <p className="m-0 text-base font-semibold">{t('offline.youtubeUnavailableTitle')}</p>
                    <p className="m-0 text-sm text-on-ink-muted max-w-[360px]">
                      {t('offline.youtubeUnavailableHint')}
                    </p>
                  </div>
                ) : (
                  <YouTubeEmbeddedPlayer
                    ref={ytRef}
                    videoId={doc.youtubeVideoId}
                    title={doc.title}
                    initialTimeMs={initialTimeMs}
                    durationMs={effectiveDurationMs}
                    playbackRate={playbackRate}
                    audioOnly={audioOnly}
                    embedded={embedded}
                    stageHeightPx={desktopStageHeightPx}
                    useNoCookie={youtubeNoCookie}
                    reloadNonce={youtubeReloadNonce}
                    playAriaLabel={t('media.playAria')}
                    pauseAriaLabel={t('media.pauseAria')}
                    audioOnlyBadgeLabel={t('media.audioOnly')}
                    openOnYoutubeLabel={t('media.openOnYoutubeButton')}
                    retryPlayerLabel={t('media.retryPlayerButton')}
                    errorMessageForCode={describeYoutubePlayerError}
                    onPlayingChange={setPlaying}
                    onTimeUpdateMs={(ms) => {
                      setCurrentTimeMs(ms);
                      const sec = Math.floor(ms / 1000);
                      if (sec !== lastSavedSecRef.current && sec % 4 === 0) {
                        lastSavedSecRef.current = sec;
                        const prog = effectiveDurationMs > 0 ? Math.min(1, ms / effectiveDurationMs) : 0;
                        onPositionChange({ kind: 'media', start_ms: ms }, prog);
                      }
                    }}
                    onDurationMs={(d) => {
                      setDurationMs(d);
                      if (d > 0) {
                        onDurationChange?.(d);
                      }
                    }}
                  />
                )
              ) : audioOnly || nativeAudioFile ? (
                <div
                  data-testid="media-audio-only-stage"
                  className={`relative ${embedded ? 'h-[184px]' : 'h-[219px]'} bg-gradient-to-b from-[#1F3A5F]/45 to-[#121417] flex items-center justify-center p-4`}
                >
                  <audio
                    ref={(el) => {
                      mediaElRef.current = el;
                    }}
                    data-testid="html5-audio-element"
                    src={mediaStreamUrl || undefined}
                    preload="metadata"
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        const durMs = Math.round(dur * 1000);
                        setDurationMs((prev) => Math.max(prev, durMs));
                        onDurationChange?.(durMs);
                      }
                      const targetSec = currentTimeMs / 1000;
                      if (
                        currentTimeMs > 0 &&
                        Math.abs(e.currentTarget.currentTime * 1000 - currentTimeMs) > 800 &&
                        (!Number.isFinite(dur) || dur <= 0 || targetSec <= dur)
                      ) {
                        e.currentTarget.currentTime = targetSec;
                      }
                      e.currentTarget.playbackRate = playbackRate;
                    }}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onTimeUpdate={handleTimeUpdateFromNative}
                  />

                  <div className="absolute left-5 top-4 right-5 text-xs text-on-ink-muted truncate">
                    {activeChapter ? activeChapter.title : t('media.audioOnlyActiveBadge')}
                  </div>

                  <button
                    type="button"
                    data-testid="media-play-toggle"
                    aria-label={playing ? t('media.pauseAria') : t('media.playAria')}
                    onClick={() => {
                      const el = mediaElRef.current;
                      if (!el) {
                        return;
                      }
                      if (playing) {
                        el.pause();
                      } else {
                        void el.play().catch(() => {});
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
                      <div className="h-1 bg-amber" style={{ width: `${progressPct}%` }} />
                    </div>
                    <div className="flex justify-between text-xs text-on-ink tabular-nums">
                      <span data-testid="media-current-time">{formatTimestampMs(currentTimeMs)}</span>
                      <span>{formatTimestampMs(effectiveDurationMs)}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="relative bg-[#121417]">
                  <video
                    ref={(el) => {
                      mediaElRef.current = el;
                    }}
                    data-testid="html5-video-element"
                    src={mediaStreamUrl || undefined}
                    controls
                    playsInline
                    preload="metadata"
                    style={
                      desktopStageHeightPx !== null
                        ? { height: `${desktopStageHeightPx}px` }
                        : undefined
                    }
                    className={`${
                      desktopStageHeightPx !== null
                        ? 'w-full object-contain mx-auto'
                        : embedded
                          ? 'w-full max-h-[224px] sidebar:max-h-[300px] desktop:max-h-[340px] mx-auto'
                          : 'w-full max-h-[240px] sidebar:max-h-[340px]'
                    } bg-[#121417] block`}
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        const durMs = Math.round(dur * 1000);
                        setDurationMs((prev) => Math.max(prev, durMs));
                        onDurationChange?.(durMs);
                      }
                      const targetSec = currentTimeMs / 1000;
                      if (
                        currentTimeMs > 0 &&
                        Math.abs(e.currentTarget.currentTime * 1000 - currentTimeMs) > 800 &&
                        (!Number.isFinite(dur) || dur <= 0 || targetSec <= dur)
                      ) {
                        e.currentTarget.currentTime = targetSec;
                      }
                      e.currentTarget.playbackRate = playbackRate;
                    }}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onTimeUpdate={handleTimeUpdateFromNative}
                  />
                  <span
                    data-testid="media-current-time"
                    className="sr-only"
                  >
                    {formatTimestampMs(currentTimeMs)}
                  </span>
                </div>
              )}
            </section>
          </div>

          {/* Barra controlli compatta: Capitoli · Velocità · Solo audio · Compatta video · Icone YouTube (target >= 44px NF-30) */}
          <div
            data-testid="media-player-controls-bar"
            className={
              embedded
                ? 'w-full max-w-[720px] mx-auto flex flex-wrap items-center gap-1.5 px-3 sidebar:px-5 py-2'
                : 'flex flex-wrap items-center gap-1.5 px-4 py-2 border-b border-border'
            }
          >
            <button
              type="button"
              data-testid="media-chapters-button"
              onClick={() => setChaptersSheetOpen(true)}
              className="min-h-touch min-w-[84px] flex-grow basis-[84px] max-w-full overflow-hidden flex items-center gap-1.5 px-2.5 bg-surface text-text border border-border rounded-lg text-sm font-medium cursor-pointer"
            >
              <ListIcon size={16} strokeWidth={2} className="shrink-0 text-ink" aria-hidden="true" />
              <span className="truncate">
                {activeChapter
                  ? `${t('media.chapterShort', { index: String(activeChapter.idx + 1) })} · ${activeChapter.title}`
                  : t('media.chaptersButton')}
              </span>
            </button>

            {embedded && playerCollapsed && (
              isYouTube && isOffline ? (
                <span
                  data-testid="media-collapsed-time-pill"
                  className="px-2.5 py-1 rounded-pill bg-surface-muted border border-border text-xs font-semibold text-ink tabular-nums shrink-0"
                >
                  {effectiveDurationMs > 0
                    ? `${formatTimestampMs(currentTimeMs)} / ${formatTimestampMs(effectiveDurationMs)}`
                    : formatTimestampMs(currentTimeMs)}
                </span>
              ) : (
                <div className="inline-flex items-center rounded-lg bg-ink-solid text-on-ink shrink-0">
                  <button
                    type="button"
                    data-testid="media-collapsed-play-toggle"
                    aria-label={playing ? t('media.pauseAria') : t('media.playAria')}
                    title={playing ? t('media.pauseAria') : t('media.playAria')}
                    onClick={handleTogglePlayPause}
                    className="min-h-touch min-w-touch inline-flex items-center justify-center bg-transparent text-on-ink border-0 cursor-pointer shrink-0"
                  >
                    {playing ? (
                      <Pause size={15} strokeWidth={2.3} aria-hidden="true" />
                    ) : (
                      <Play size={15} strokeWidth={2.3} aria-hidden="true" />
                    )}
                  </button>
                  <span
                    data-testid="media-collapsed-time-pill"
                    className="pr-2.5 text-xs font-semibold tabular-nums"
                  >
                    {effectiveDurationMs > 0
                      ? `${formatTimestampMs(currentTimeMs)} / ${formatTimestampMs(effectiveDurationMs)}`
                      : formatTimestampMs(currentTimeMs)}
                  </span>
                </div>
              )
            )}

            <button
              type="button"
              data-testid="media-speed-button"
              aria-label={t('media.speedAria', { speed: speedLabel })}
              onClick={() => setSpeedIdx((idx) => (idx + 1) % PLAYBACK_SPEEDS.length)}
              className="min-h-touch min-w-touch px-2.5 bg-surface text-text border border-border rounded-lg text-sm font-semibold cursor-pointer shrink-0 tabular-nums"
            >
              {speedLabel}
            </button>

            {!nativeAudioFile && (
              <button
                type="button"
                data-testid="media-audio-only-button"
                aria-pressed={audioOnly}
                aria-label={embedded && playerCollapsed ? t('media.audioOnly') : undefined}
                disabled={offlineLockedToAudioOnly}
                title={
                  offlineLockedToAudioOnly
                    ? t('offline.videoOfflineAudioOnlyHint')
                    : embedded && playerCollapsed
                      ? t('media.audioOnly')
                      : undefined
                }
                onClick={handleToggleAudioOnly}
                className={`${
                  embedded && playerCollapsed
                    ? 'w-touch h-touch justify-center'
                    : 'min-h-touch min-w-touch px-2.5 gap-1.5'
                } inline-flex items-center rounded-lg text-sm font-medium shrink-0 border ${
                  offlineLockedToAudioOnly
                    ? 'bg-ink-solid text-on-ink border-ink-solid opacity-75 cursor-not-allowed'
                    : audioOnly
                      ? 'bg-ink-solid text-on-ink border-ink-solid cursor-pointer'
                      : 'bg-surface text-text border-border cursor-pointer'
                }`}
              >
                <Headphones size={16} strokeWidth={2} aria-hidden="true" />
                {!(embedded && playerCollapsed) && (
                  <span className="whitespace-nowrap">{t('media.audioOnly')}</span>
                )}
              </button>
            )}

            {embedded && !nativeAudioFile && (
              <button
                type="button"
                data-testid="media-collapse-player-button"
                aria-pressed={playerCollapsed}
                aria-label={playerCollapsed ? t('media.expandPlayer') : t('media.collapsePlayer')}
                title={playerCollapsed ? t('media.expandPlayer') : t('media.collapsePlayer')}
                onClick={() => setPlayerCollapsed((v) => !v)}
                className={`min-h-touch min-w-touch inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg text-sm font-medium shrink-0 border cursor-pointer ${
                  playerCollapsed
                    ? 'bg-ink-solid text-on-ink border-ink-solid'
                    : 'bg-surface text-text border-border hover:bg-surface-muted'
                }`}
              >
                {playerCollapsed ? (
                  <ChevronDown size={16} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <ChevronUp size={16} strokeWidth={2} aria-hidden="true" />
                )}
                <span className="hidden sidebar:inline whitespace-nowrap">
                  {playerCollapsed ? t('media.expandPlayer') : t('media.collapsePlayer')}
                </span>
              </button>
            )}

            {isYouTube && doc.youtubeVideoId && !isOffline && (
              <>
                <a
                  href={buildYouTubeWatchUrl(doc.youtubeVideoId, currentTimeMs)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="media-open-youtube-btn"
                  aria-label={t('media.openOnYoutubeButton')}
                  title={t('media.openOnYoutubeButton')}
                  className="w-touch h-touch rounded-lg bg-surface text-ink border border-border hover:bg-surface-muted inline-flex items-center justify-center no-underline shrink-0"
                >
                  <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
                </a>
                <button
                  type="button"
                  data-testid="media-youtube-troubleshoot-btn"
                  aria-label={t('media.youtubeHelpButton')}
                  title={t('media.youtubeHelpButton')}
                  onClick={() => setYoutubeHelpOpen(true)}
                  className="w-touch h-touch rounded-lg bg-surface text-ink border border-border hover:bg-surface-muted inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  <HelpCircle size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </>
            )}
          </div>

          {!isYouTube && !nativeAudioFile && !audioOnly && doc.hasLowVideo && (
            <div
              className={
                embedded
                  ? 'w-full max-w-[720px] mx-auto px-3 sidebar:px-5 py-1.5 border-t border-border flex items-center justify-between text-xs text-text-muted'
                  : 'px-4 py-1.5 border-b border-border flex items-center justify-between text-xs text-text-muted'
              }
            >
              <span>
                {preferOriginalQuality ? t('media.playingOriginalQuality') : t('media.playing480pQuality')}
              </span>
              <button
                type="button"
                onClick={() => setPreferOriginalQuality((v) => !v)}
                className="min-h-touch px-2.5 bg-transparent border-0 text-ink font-semibold text-xs cursor-pointer"
              >
                {preferOriginalQuality ? t('media.use480pSaver') : t('media.useOriginalQuality')}
              </button>
            </div>
          )}

          {showDesktopResizeHandle && (
            <div
              role="separator"
              data-testid="media-player-resize-handle"
              tabIndex={0}
              aria-orientation="horizontal"
              aria-label={t('media.resizePlayerAria')}
              aria-valuemin={MIN_DESKTOP_PLAYER_HEIGHT}
              aria-valuemax={MAX_DESKTOP_PLAYER_HEIGHT}
              aria-valuenow={playerHeightPx}
              title={t('media.resizePlayerAria')}
              onPointerDown={(e) => {
                e.preventDefault();
                startPlayerResizeDrag(e.clientY);
                try {
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                } catch {
                  // Ignora in browser/test senza pointerId attivo
                }
              }}
              onPointerMove={(e) => {
                if (resizeDragRef.current) {
                  updateResizedHeightFromClientY(e.clientY);
                }
              }}
              onPointerUp={() => {
                finishPlayerResizeDrag();
              }}
              onPointerCancel={() => {
                finishPlayerResizeDrag();
              }}
              onDoubleClick={() => applyResizedHeight(DEFAULT_DESKTOP_PLAYER_HEIGHT)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  applyResizedHeight(playerHeightPxRef.current + 24);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  applyResizedHeight(playerHeightPxRef.current - 24);
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  applyResizedHeight(MIN_DESKTOP_PLAYER_HEIGHT);
                } else if (e.key === 'End') {
                  e.preventDefault();
                  applyResizedHeight(MAX_DESKTOP_PLAYER_HEIGHT);
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  applyResizedHeight(DEFAULT_DESKTOP_PLAYER_HEIGHT);
                }
              }}
              className="hidden sidebar:flex h-3 w-full items-center justify-center cursor-row-resize select-none touch-none group focus:outline-none hover:bg-surface-muted/70 transition-colors"
            >
              <span
                aria-hidden="true"
                className={`w-11 h-1 rounded-pill transition-colors ${
                  isResizingPlayer
                    ? 'bg-ink'
                    : 'bg-border-strong group-hover:bg-ink group-focus-visible:bg-ink'
                }`}
              />
            </div>
          )}
        </div>

        {/* Colonna Trascrizione sincronizzata a tutta altezza (senza footer inferiore) */}
        <div
          className={
            embedded
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'flex-grow min-h-0 flex flex-col'
          }
        >
          {embedded ? (
            <div
              ref={(el) => {
                transcriptContainerRef.current = el;
              }}
              role="region"
              aria-label={t('media.transcriptAria')}
              onMouseUp={handleTranscriptMouseUp}
              onTouchEnd={handleTranscriptMouseUp}
              className="flex-1 min-h-0 overflow-y-auto px-3 sidebar:px-6 py-3 sidebar:py-5 flex flex-col gap-1"
            >
              <div className="w-full max-w-[700px] mx-auto flex flex-col gap-1">
                {transcriptContent}
              </div>
            </div>
          ) : (
            <main
              ref={(el) => {
                transcriptContainerRef.current = el;
              }}
              aria-label={t('media.transcriptAria')}
              onMouseUp={handleTranscriptMouseUp}
              onTouchEnd={handleTranscriptMouseUp}
              className="flex-grow overflow-y-auto px-2.5 py-2 pb-6 flex flex-col gap-0.5"
            >
              {transcriptContent}
            </main>
          )}
        </div>
      </div>

      {/* Foglio Capitoli cliccabili + Proposta AI (F-79) */}
      <BottomSheet
        open={chaptersSheetOpen}
        onOpenChange={setChaptersSheetOpen}
        title={t('media.chaptersSheetTitle')}
        closeLabel={t('reader.close')}
      >
        <div className="flex flex-col gap-3">
          {segments.length > 0 && hasAnyAiKey && (
            <Button
              type="button"
              variant="secondary"
              data-testid="media-suggest-chapters-btn"
              disabled={suggestingChapters}
              onClick={() => void handleSuggestChapters()}
            >
              <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
              <span>
                {suggestingChapters
                  ? t('media.suggestingChapters')
                  : t('media.suggestChaptersWithAi')}
              </span>
            </Button>
          )}

          {chapters.length === 0 ? (
            <p className="m-0 text-sm text-text-muted py-2">{t('media.noChaptersYet')}</p>
          ) : (
            <div className="flex flex-col gap-1.5 max-h-[340px] overflow-y-auto">
              {chapters.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  data-testid={`media-chapter-item-${ch.idx}`}
                  onClick={() => {
                    seekToMs(ch.startMs);
                    setChaptersSheetOpen(false);
                  }}
                  className="min-h-touch p-3 rounded-lg bg-surface border border-border text-left flex flex-col gap-1 cursor-pointer hover:bg-surface-muted"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-base-sm font-semibold text-text">{ch.title}</span>
                    <span className="text-xs font-semibold text-ink tabular-nums">
                      {formatTimestampMs(ch.startMs)}
                    </span>
                  </div>
                  {ch.summary && (
                    <span className="text-xs text-text-muted leading-snug">{ch.summary}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* Foglio aiuto player YouTube su iPhone/iPad PWA (F-70, ADR 0011) */}
      {isYouTube && doc.youtubeVideoId && (
        <BottomSheet
          open={youtubeHelpOpen}
          onOpenChange={setYoutubeHelpOpen}
          title={t('media.youtubeHelpSheetTitle')}
          closeLabel={t('reader.close')}
        >
          <div data-testid="media-youtube-help-sheet" className="flex flex-col gap-3">
            <p className="m-0 text-sm text-text leading-relaxed">{t('media.youtubeHelpIntro')}</p>
            <p className="m-0 text-xs text-text-muted leading-relaxed">
              {t('media.youtubeHelpPipTip')}
            </p>
            <div className="flex flex-col gap-2">
              <a
                href={buildYouTubeWatchUrl(doc.youtubeVideoId, currentTimeMs)}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="media-youtube-help-open-link"
                className="min-h-touch w-full px-4 rounded-lg bg-ink-solid text-on-ink font-semibold text-sm inline-flex items-center justify-center gap-2 no-underline"
              >
                <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
                <span>
                  {currentTimeMs >= 1000
                    ? t('media.openOnYoutubeAtTime', { time: formatTimestampMs(currentTimeMs) })
                    : t('media.openOnYoutubeButton')}
                </span>
              </a>

              <Button
                type="button"
                variant="secondary"
                data-testid="media-reload-youtube-btn"
                onClick={() => {
                  setYoutubeReloadNonce((n) => n + 1);
                  setYoutubeHelpOpen(false);
                }}
              >
                <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
                <span>{t('media.reloadYoutubePlayerButton')}</span>
              </Button>

              <Button
                type="button"
                variant="secondary"
                data-testid="media-youtube-nocookie-btn"
                aria-pressed={youtubeNoCookie}
                onClick={() => {
                  setYoutubeNoCookie((v) => !v);
                  setYoutubeHelpOpen(false);
                }}
              >
                <span>
                  {youtubeNoCookie
                    ? t('media.youtubeNoCookieToggleOn')
                    : t('media.youtubeNoCookieToggleOff')}
                </span>
              </Button>
            </div>
            <p className="m-0 p-3 rounded-lg bg-surface-muted border border-border text-xs text-text-muted leading-relaxed">
              {t('media.youtubeHelpSafariTip')}
            </p>
          </div>
        </BottomSheet>
      )}

      {/* Foglio Incolla trascrizione con minutaggi (F-71) */}
      <BottomSheet
        open={pasteSheetOpen}
        onOpenChange={setPasteSheetOpen}
        title={t('media.pasteSheetTitle')}
        closeLabel={t('reader.close')}
      >
        <div className="flex flex-col gap-3">
          <label htmlFor={pasteTextareaId} className="text-xs text-text-muted leading-relaxed">
            {t('media.pasteSheetInstructions')}
          </label>
          <textarea
            id={pasteTextareaId}
            data-testid="media-paste-textarea"
            rows={7}
            value={pastedText}
            onChange={(e) => setPastedText(e.target.value)}
            placeholder={'00:00\nIntroduzione alla lezione\n01:15\nSecondo concetto chiave'}
            className="p-3 rounded-lg bg-surface border border-border-strong text-sm text-text font-sans"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPasteSheetOpen(false)}>
              {t('annotations.cancel')}
            </Button>
            <Button
              type="button"
              variant="primary"
              data-testid="media-save-pasted-btn"
              disabled={savingTranscript || !pastedText.trim()}
              onClick={() => void handleSavePastedTranscript()}
            >
              {t('media.saveTranscriptButton')}
            </Button>
          </div>
        </div>
      </BottomSheet>

      {/* Foglio Stima costo e consenso esplicito prima trascrizione gpt-transcribe (F-74, NF-13) */}
      <BottomSheet
        open={transcribeSheetOpen}
        onOpenChange={setTranscribeSheetOpen}
        title={t('media.transcribeSheetTitle')}
        closeLabel={t('reader.close')}
      >
        {loadingEstimate ? (
          <p className="m-0 py-4 text-sm text-text-muted">{t('states.loading')}</p>
        ) : estimate ? (
          <div className="flex flex-col gap-3.5">
            <div
              data-testid="media-transcribe-cost-box"
              className="p-3.5 rounded-lg bg-surface border border-border flex flex-col gap-1.5 text-sm"
            >
              <div className="flex justify-between">
                <span className="text-text-muted">{t('media.estimateDurationLabel')}</span>
                <strong className="text-text">{estimate.durationMinutes} min</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">{t('media.estimateRateLabel')}</span>
                <span className="text-text">${estimate.ratePerMinuteUsd} / min</span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-divider">
                <span className="font-semibold text-text">{t('media.estimateTotalLabel')}</span>
                <strong data-testid="media-estimated-cost-usd" className="text-ink">
                  ${estimate.estimatedCostUsd.toFixed(4)} USD
                </strong>
              </div>
              {estimate.billingSource === 'pro_included' && (
                <p
                  data-testid="media-transcribe-pro-included"
                  className="m-0 pt-1.5 border-t border-divider text-sm font-semibold text-success"
                >
                  {t('media.transcribeIncludedInPro', { minutes: estimate.proMinutesRemaining ?? 0 })}
                </p>
              )}
            </div>

            {!estimate.consentGranted && (
              <div className="p-2.5 rounded-lg bg-surface-muted border border-border">
                <CheckboxField
                  checked={consentChecked}
                  onCheckedChange={setConsentChecked}
                  label={t('media.firstTimeConsentCheckbox')}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setTranscribeSheetOpen(false)}
              >
                {t('annotations.cancel')}
              </Button>
              <Button
                type="button"
                variant="primary"
                data-testid="media-confirm-transcribe-btn"
                disabled={
                  startingTranscribe || (!estimate.consentGranted && !consentChecked)
                }
                onClick={() => void handleConfirmStartTranscribe()}
              >
                {startingTranscribe ? t('states.loading') : t('media.confirmTranscribeButton')}
              </Button>
            </div>
          </div>
        ) : null}
      </BottomSheet>
    </div>
  );
});

export default MediaReaderView;
