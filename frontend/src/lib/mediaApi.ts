import { apiFetch } from './api';
import type { DocumentItem } from './libraryApi';

export interface YouTubeStatusDto {
  connected: boolean;
  channelId: string | null;
  channelTitle: string | null;
}

export interface TranscriptSegmentDto {
  id: string;
  idx: number;
  startMs: number;
  endMs: number;
  text: string;
}

export interface TranscriptWindowDto {
  documentId: string;
  transcriptStatus: 'none' | 'pending' | 'ready' | 'failed' | string;
  transcriptSource: string | null;
  durationMs: number | null;
  fromMs: number;
  toMs: number;
  nextFromMs: number | null;
  totalSegments: number;
  segments: TranscriptSegmentDto[];
}

export interface TranscribeEstimateOrStartDto {
  documentId: string;
  dryRun: boolean;
  transcriptStatus: string;
  hasOpenAiKey: boolean;
  consentGranted: boolean;
  durationMs: number;
  durationMinutes: number;
  estimatedChunks: number;
  ratePerMinuteUsd: number;
  estimatedCostUsd: number;
  model: string;
  canUseProCredits?: boolean;
  billingSource?: 'byok' | 'pro_included' | null;
  proMinutesRemaining?: number | null;
}

export interface MediaChapterDto {
  id: string;
  idx: number;
  startMs: number;
  endMs: number | null;
  title: string;
  summary: string | null;
  source: 'youtube' | 'ai' | 'manual' | string;
}

export interface MediaChaptersDto {
  documentId: string;
  chapters: MediaChapterDto[];
}

export interface SignedMediaVariantDto {
  url: string;
  requestedVariant: 'original' | 'low' | 'audio';
  resolvedVariant: 'original' | 'low' | 'audio';
  contentType: string;
  durationMs: number | null;
  expiresAt: string;
  sizeBytes?: number | null;
  etag?: string | null;
}

export const MEDIA_EXTENSIONS = ['mp4', 'webm', 'mov', 'mp3', 'm4a', 'wav', 'ogg', 'opus'] as const;
export const SUBTITLE_EXTENSIONS = ['srt', 'vtt'] as const;
export const MAX_MEDIA_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB (F-72)
export const MAX_MEDIA_DURATION_SECONDS = 7200; // 2 ore (F-72)

export function isMediaFilename(filename: string): boolean {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) {
    return false;
  }
  const ext = filename.slice(dot + 1).trim().toLowerCase();
  return (MEDIA_EXTENSIONS as readonly string[]).includes(ext);
}

export function isAudioOnlyFormat(format: string): boolean {
  const lower = format.trim().toLowerCase();
  return lower === 'mp3' || lower === 'm4a' || lower === 'wav' || lower === 'ogg' || lower === 'opus';
}

export function isSubtitleFilename(filename: string): boolean {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) {
    return false;
  }
  const ext = filename.slice(dot + 1).trim().toLowerCase();
  return (SUBTITLE_EXTENSIONS as readonly string[]).includes(ext);
}

const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YT_PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{2,128}$/;

export type YouTubeUrlClassification =
  | { kind: 'not_youtube' }
  | { kind: 'single_video'; videoId: string }
  | { kind: 'playlist_only'; playlistId: string }
  | { kind: 'video_and_playlist'; videoId: string; playlistId: string }
  | { kind: 'unsupported_special_playlist'; listId: string }
  | { kind: 'invalid_youtube' };

function isUnsupportedSpecialPlaylistId(listId: string): boolean {
  const upper = listId.trim().toUpperCase();
  return (
    upper === 'WL' ||
    upper === 'LL' ||
    upper === 'LM' ||
    upper === 'HL' ||
    upper.startsWith('RD') ||
    upper.startsWith('FL') ||
    upper.startsWith('UL')
  );
}

export function classifyYouTubeUrl(rawUrl: string): YouTubeUrlClassification {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { kind: 'not_youtube' };
  }
  try {
    const u = new URL(trimmed);
    const h = u.hostname.toLowerCase();
    const isShort = h === 'youtu.be' || h.endsWith('.youtu.be');
    const isMain =
      h === 'youtube.com' ||
      h.endsWith('.youtube.com') ||
      h === 'youtube-nocookie.com' ||
      h.endsWith('.youtube-nocookie.com');
    if (!isShort && !isMain) {
      return { kind: 'not_youtube' };
    }

    let videoId: string | null = null;
    const vParam = u.searchParams.get('v')?.trim() ?? '';
    if (YT_VIDEO_ID_RE.test(vParam)) {
      videoId = vParam;
    } else if (isShort) {
      const seg = u.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
      if (YT_VIDEO_ID_RE.test(seg)) {
        videoId = seg;
      }
    } else {
      for (const prefix of ['/embed/', '/shorts/', '/live/', '/v/']) {
        if (u.pathname.startsWith(prefix)) {
          const seg = u.pathname.slice(prefix.length).split('/')[0] ?? '';
          if (seg.toLowerCase() !== 'videoseries' && YT_VIDEO_ID_RE.test(seg)) {
            videoId = seg;
            break;
          }
        }
      }
    }

    const listParam = u.searchParams.get('list')?.trim() ?? '';
    const hasList = YT_PLAYLIST_ID_RE.test(listParam);
    const specialList = hasList && isUnsupportedSpecialPlaylistId(listParam);

    if (videoId && (!hasList || specialList)) {
      return { kind: 'single_video', videoId };
    }
    if (!videoId && specialList) {
      return { kind: 'unsupported_special_playlist', listId: listParam };
    }
    if (videoId && hasList) {
      return { kind: 'video_and_playlist', videoId, playlistId: listParam };
    }
    if (hasList) {
      return { kind: 'playlist_only', playlistId: listParam };
    }
    return { kind: 'invalid_youtube' };
  } catch {
    return { kind: 'not_youtube' };
  }
}

export function isYouTubeUrl(rawUrl: string): boolean {
  return classifyYouTubeUrl(rawUrl).kind !== 'not_youtube';
}

export function buildYouTubeWatchUrl(videoId: string, timeMs = 0): string {
  const trimmed = videoId.trim();
  const safeId = YT_VIDEO_ID_RE.test(trimmed) ? trimmed : encodeURIComponent(trimmed);
  const sec = Math.max(0, Math.floor(timeMs / 1000));
  return sec > 0
    ? `https://www.youtube.com/watch?v=${safeId}&t=${sec}s`
    : `https://www.youtube.com/watch?v=${safeId}`;
}

export function formatTimestampMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Legge la durata di un file multimediale locale prima di avviare l'upload (F-72).
 * Se il browser non può decodificare i metadati entro 1,5 s restituisce null senza bloccare.
 */
export async function probeClientMediaDurationSeconds(file: File): Promise<number | null> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  return new Promise((resolve) => {
    let settled = false;
    const blobUrl = URL.createObjectURL(file);
    const el = document.createElement(file.type.startsWith('audio/') ? 'audio' : 'video');
    el.preload = 'metadata';

    const finish = (val: number | null) => {
      if (settled) {
        return;
      }
      settled = true;
      el.removeAttribute('src');
      URL.revokeObjectURL(blobUrl);
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), 1500);
    el.onloadedmetadata = () => {
      clearTimeout(timer);
      const d = el.duration;
      finish(Number.isFinite(d) && d > 0 ? Math.ceil(d) : null);
    };
    el.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    el.src = blobUrl;
  });
}

export async function startYouTubeConnectApi(): Promise<string> {
  const res = await apiFetch<{ authorizationUrl: string }>('/api/v1/integrations/youtube', {
    method: 'POST',
  });
  return res.authorizationUrl;
}

export async function disconnectYouTubeApi(): Promise<void> {
  await apiFetch<void>('/api/v1/integrations/youtube', {
    method: 'DELETE',
  });
}

export async function addYouTubeVideoApi(url: string, title?: string): Promise<DocumentItem> {
  return apiFetch<DocumentItem>('/api/v1/media/youtube', {
    method: 'POST',
    json: { url: url.trim(), title: title?.trim() || undefined },
  });
}

export async function importDirectMediaUrlApi(payload: {
  url: string;
  title?: string;
  subtitleFormat?: string;
  subtitleContent?: string;
}): Promise<DocumentItem> {
  return apiFetch<DocumentItem>('/api/v1/media/url', {
    method: 'POST',
    json: payload,
  });
}

export async function fetchTranscriptWindowApi(
  documentId: string,
  fromMs = 0,
  toMs = 1_800_000,
  limit = 600
): Promise<TranscriptWindowDto> {
  const qs = new URLSearchParams({
    fromMs: String(fromMs),
    toMs: String(toMs),
    limit: String(limit),
  });
  return apiFetch<TranscriptWindowDto>(
    `/api/v1/media/${encodeURIComponent(documentId)}/transcript?${qs.toString()}`
  );
}

export interface TranscriptSearchDto {
  documentId: string;
  query: string;
  hits: TranscriptSegmentDto[];
}

export async function searchMediaTranscriptApi(
  documentId: string,
  query: string,
  signal?: AbortSignal
): Promise<TranscriptSearchDto> {
  const qs = new URLSearchParams({ q: query });
  const res = await apiFetch<Partial<TranscriptSearchDto> | undefined>(
    `/api/v1/media/${encodeURIComponent(documentId)}/transcript/search?${qs.toString()}`,
    { signal }
  );
  return {
    documentId: res?.documentId ?? documentId,
    query: res?.query ?? query,
    hits: Array.isArray(res?.hits) ? res.hits : [],
  };
}

export async function saveManualTranscriptApi(
  documentId: string,
  format: 'srt' | 'vtt' | 'pasted' | 'auto',
  content: string
): Promise<TranscriptWindowDto> {
  return apiFetch<TranscriptWindowDto>(
    `/api/v1/media/${encodeURIComponent(documentId)}/transcript`,
    {
      method: 'POST',
      json: { format, content },
    }
  );
}

export async function syncYouTubeCaptionsApi(
  documentId: string,
  signal?: AbortSignal
): Promise<TranscriptWindowDto> {
  return apiFetch<TranscriptWindowDto>(
    `/api/v1/media/${encodeURIComponent(documentId)}/transcript/youtube`,
    {
      method: 'POST',
      json: {},
      signal,
      timeoutMs: 35_000,
    }
  );
}

export async function estimateMediaTranscriptionApi(
  documentId: string
): Promise<TranscribeEstimateOrStartDto> {
  return apiFetch<TranscribeEstimateOrStartDto>(
    `/api/v1/media/${encodeURIComponent(documentId)}/transcribe?dryRun=true`,
    {
      method: 'POST',
    }
  );
}

export async function startMediaTranscriptionApi(
  documentId: string,
  consentConfirmed: boolean,
  force = false
): Promise<TranscribeEstimateOrStartDto> {
  return apiFetch<TranscribeEstimateOrStartDto>(
    `/api/v1/media/${encodeURIComponent(documentId)}/transcribe?dryRun=false`,
    {
      method: 'POST',
      json: { consentConfirmed, force },
    }
  );
}

export async function fetchMediaChaptersApi(documentId: string): Promise<MediaChapterDto[]> {
  const res = await apiFetch<Partial<MediaChaptersDto> | undefined>(
    `/api/v1/media/${encodeURIComponent(documentId)}/chapters`
  );
  return Array.isArray(res?.chapters) ? res.chapters : [];
}

export async function suggestMediaChaptersApi(documentId: string): Promise<MediaChapterDto[]> {
  const res = await apiFetch<Partial<MediaChaptersDto> | undefined>(
    `/api/v1/media/${encodeURIComponent(documentId)}/chapters/suggest`,
    {
      method: 'POST',
      json: {},
    }
  );
  return Array.isArray(res?.chapters) ? res.chapters : [];
}

export async function fetchSignedMediaVariantApi(
  documentId: string,
  variant: 'original' | 'low' | 'audio',
  intent?: 'offline'
): Promise<SignedMediaVariantDto> {
  const intentParam = intent ? `&intent=${encodeURIComponent(intent)}` : '';
  return apiFetch<SignedMediaVariantDto>(
    `/api/v1/media/${encodeURIComponent(documentId)}/content?variant=${encodeURIComponent(variant)}&redirect=false${intentParam}`
  );
}
