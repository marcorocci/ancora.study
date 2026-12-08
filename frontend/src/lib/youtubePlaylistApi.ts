import { apiFetch } from './api';
import type { DocumentItem, TagSummary } from './libraryApi';
import type { ProjectColor, ProjectItem, ProjectSourceItem } from './projectsApi';

export const MAX_SUBTITLE_FILE_BYTES = 1_900_000;

export interface PlaylistPreviewItemDto {
  position: number;
  videoId: string;
  title: string;
  channelTitle: string;
  durationMs: number | null;
  alreadyInLibrary: boolean;
  existingDocumentId: string | null;
}

export interface YouTubePlaylistPreviewDto {
  playlistId: string;
  title: string;
  description: string | null;
  channelTitle: string;
  privacyStatus: 'public' | 'unlisted' | string;
  totalReportedItems: number;
  availableCount: number;
  alreadyInLibraryCount: number;
  skippedUnavailableCount: number;
  truncated: boolean;
  maxImportItems: number;
  confirmThreshold: number;
  totalDurationMs: number | null;
  items: PlaylistPreviewItemDto[];
}

export interface ImportYouTubePlaylistPayload {
  url: string;
  selectedVideoIds: string[];
  confirmLargeImport?: boolean;
  createProject?: boolean;
  targetProjectId?: string;
  projectTitle?: string;
  projectDescription?: string;
  projectColor?: ProjectColor;
  groupInProject?: boolean;
  autoTagName?: string;
}

export interface YouTubePlaylistImportResultDto {
  playlistId: string;
  project: ProjectItem | null;
  documents: DocumentItem[];
  createdCount: number;
  reusedCount: number;
  skippedUnavailableCount: number;
  appliedTag: TagSummary | null;
  captionsImportedCount?: number;
  captionsPendingOwnCount?: number;
}

export async function previewYouTubePlaylistApi(
  url: string,
  signal?: AbortSignal
): Promise<YouTubePlaylistPreviewDto> {
  return apiFetch<YouTubePlaylistPreviewDto>('/api/v1/media/youtube/playlist/preview', {
    method: 'POST',
    json: { url: url.trim() },
    signal,
    timeoutMs: 30_000,
  });
}

export async function importYouTubePlaylistApi(
  payload: ImportYouTubePlaylistPayload,
  signal?: AbortSignal
): Promise<YouTubePlaylistImportResultDto> {
  return apiFetch<YouTubePlaylistImportResultDto>('/api/v1/media/youtube/playlist/import', {
    method: 'POST',
    json: payload,
    signal,
    timeoutMs: 60_000,
  });
}

export function formatPlaylistDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) {
    return '';
  }
  const totalMinutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${mins} min`;
}

export interface SubtitleFileDescriptor {
  name: string;
  size: number;
}

export interface SubtitleMatchResult {
  fileIndex: number;
  filename: string;
  extension: 'srt' | 'vtt' | null;
  matchedDocumentId: string | null;
  matchReason: 'youtube_id' | 'title' | 'episode_number' | 'none';
  validationError: 'unsupported_ext' | 'empty_file' | 'file_too_large' | null;
}

const LANG_SUFFIX_RE =
  /\.(?:(?:it|en|fr|de|es|pt|ja|zh|ko|ru|nl|pl|auto|orig)(?:[-_](?:orig|auto|[a-z]{2,4}))?)$/i;
const EXPLICIT_EPISODE_RE =
  /(?:^|[\s._\-[\]()])(?:lezione|lez|lecture|lec|episodio|ep|part|parte|modulo|mod|cap|capitolo|unit|class|lesson)[\s._#-]*0*(\d{1,3})\b|\bs\d{1,2}e0*(\d{1,3})\b/i;
const LEADING_INDEX_RE = /^0*(\d{1,3})(?:[\s._\-:)]|$)/;
const NOISE_TOKENS_RE = /\b(?:19\d{2}|20\d{2}|480p|720p|1080p|2160p|4k)\b/gi;

function stripSubtitleExtAndLang(filename: string): {
  stem: string;
  ext: 'srt' | 'vtt' | null;
} {
  const trimmed = filename.trim();
  const match = /\.(srt|vtt)$/i.exec(trimmed);
  if (!match?.[1]) {
    return { stem: trimmed, ext: null };
  }
  const ext = match[1].toLowerCase() as 'srt' | 'vtt';
  let stem = trimmed.slice(0, match.index);
  // Rimuove suffissi lingua come .it.srt, .en.vtt, .it-orig.vtt
  for (let i = 0; i < 2; i++) {
    const next = stem.replace(LANG_SUFFIX_RE, '');
    if (next === stem) {
      break;
    }
    stem = next;
  }
  return { stem: stem.trim(), ext };
}

function normalizeForTitleMatch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(NOISE_TOKENS_RE, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractEpisodeNumber(raw: string): number | null {
  const cleaned = raw.replace(NOISE_TOKENS_RE, ' ').trim();
  const explicit = EXPLICIT_EPISODE_RE.exec(cleaned);
  const explicitVal = explicit?.[1] ?? explicit?.[2];
  if (explicitVal) {
    const num = Number.parseInt(explicitVal, 10);
    if (Number.isFinite(num) && num >= 1 && num <= 999) {
      return num;
    }
  }
  const leading = LEADING_INDEX_RE.exec(cleaned);
  if (leading?.[1]) {
    const num = Number.parseInt(leading[1], 10);
    if (Number.isFinite(num) && num >= 1 && num <= 999) {
      return num;
    }
  }
  return null;
}

function containsBoundedVideoId(filename: string, videoId: string): boolean {
  if (!videoId || videoId.length < 8) {
    return false;
  }
  let idx = filename.indexOf(videoId);
  while (idx >= 0) {
    const before = idx === 0 ? '' : filename.charAt(idx - 1);
    const after =
      idx + videoId.length >= filename.length ? '' : filename.charAt(idx + videoId.length);
    const beforeOk = before === '' || !/[A-Za-z0-9]/.test(before);
    const afterOk = after === '' || !/[A-Za-z0-9]/.test(after);
    if (beforeOk && afterOk) {
      return true;
    }
    idx = filename.indexOf(videoId, idx + 1);
  }
  return false;
}

/**
 * Matcher deterministico client-side tra file .srt/.vtt e sorgenti media di un Progetto (F-183):
 * 1) match esatto sul set chiuso di youtubeVideoId presenti nel progetto;
 * 2) titolo normalizzato univoco (senza suffissi lingua .it/.en/.it-orig);
 * 3) numero episodio/lezione non ambiguo (ignorando anni e risoluzioni).
 * Auto-assegna solo corrispondenze 1-a-1 non ambigue.
 */
export function matchSubtitleFilesToSources(
  files: SubtitleFileDescriptor[],
  sources: ProjectSourceItem[]
): SubtitleMatchResult[] {
  const mediaSources = sources.filter((s) => s.renderKind === 'media');
  const normalizedTitleByDocId = new Map<string, string>();
  const episodeNumberByDocId = new Map<string, number | null>();

  for (const src of mediaSources) {
    normalizedTitleByDocId.set(src.documentId, normalizeForTitleMatch(src.title));
    episodeNumberByDocId.set(src.documentId, extractEpisodeNumber(src.title));
  }

  const parsedFiles = files.map((file, idx) => {
    const { stem, ext } = stripSubtitleExtAndLang(file.name);
    let validationError: SubtitleMatchResult['validationError'] = null;
    if (!ext) {
      validationError = 'unsupported_ext';
    } else if (file.size <= 0) {
      validationError = 'empty_file';
    } else if (file.size > MAX_SUBTITLE_FILE_BYTES) {
      validationError = 'file_too_large';
    }
    return {
      fileIndex: idx,
      filename: file.name,
      ext,
      stem,
      normStem: normalizeForTitleMatch(stem),
      episodeNum: extractEpisodeNumber(stem),
      validationError,
    };
  });

  const results: SubtitleMatchResult[] = parsedFiles.map((f) => ({
    fileIndex: f.fileIndex,
    filename: f.filename,
    extension: f.ext,
    matchedDocumentId: null,
    matchReason: 'none',
    validationError: f.validationError,
  }));

  if (mediaSources.length === 0) {
    return results;
  }

  const assignedDocIds = new Set<string>();

  // Passo 1: match esatto contro il set chiuso dei youtubeVideoId del progetto
  for (const pf of parsedFiles) {
    if (pf.validationError) {
      continue;
    }
    const hits = mediaSources.filter(
      (s) =>
        s.youtubeVideoId &&
        !assignedDocIds.has(s.documentId) &&
        containsBoundedVideoId(pf.filename, s.youtubeVideoId)
    );
    if (hits.length === 1 && hits[0]) {
      assignedDocIds.add(hits[0].documentId);
      results[pf.fileIndex] = {
        ...results[pf.fileIndex]!,
        matchedDocumentId: hits[0].documentId,
        matchReason: 'youtube_id',
      };
    }
  }

  // Passo 2: match univoco su titolo normalizzato (lunghezza >= 6 car.)
  const titleCandidatesByDoc = new Map<string, number[]>();
  const titleMatchForFile = new Map<number, string>();
  for (const pf of parsedFiles) {
    if (pf.validationError || results[pf.fileIndex]!.matchedDocumentId || pf.normStem.length < 6) {
      continue;
    }
    const exactHits = mediaSources.filter((s) => {
      if (assignedDocIds.has(s.documentId)) {
        return false;
      }
      const normTitle = normalizedTitleByDocId.get(s.documentId) ?? '';
      return normTitle.length >= 6 && normTitle === pf.normStem;
    });
    const candidates =
      exactHits.length > 0
        ? exactHits
        : mediaSources.filter((s) => {
            if (assignedDocIds.has(s.documentId)) {
              return false;
            }
            const normTitle = normalizedTitleByDocId.get(s.documentId) ?? '';
            return (
              normTitle.length >= 6 &&
              (normTitle.includes(pf.normStem) || pf.normStem.includes(normTitle))
            );
          });
    if (candidates.length === 1 && candidates[0]) {
      const docId = candidates[0].documentId;
      titleMatchForFile.set(pf.fileIndex, docId);
      const list = titleCandidatesByDoc.get(docId) ?? [];
      list.push(pf.fileIndex);
      titleCandidatesByDoc.set(docId, list);
    }
  }
  for (const [fileIdx, docId] of titleMatchForFile.entries()) {
    if ((titleCandidatesByDoc.get(docId)?.length ?? 0) === 1 && !assignedDocIds.has(docId)) {
      assignedDocIds.add(docId);
      results[fileIdx] = {
        ...results[fileIdx]!,
        matchedDocumentId: docId,
        matchReason: 'title',
      };
    }
  }

  // Passo 3: numero episodio/lezione 1-a-1 non ambiguo
  const episodeCandidatesByDoc = new Map<string, number[]>();
  const episodeMatchForFile = new Map<number, string>();
  for (const pf of parsedFiles) {
    if (pf.validationError || results[pf.fileIndex]!.matchedDocumentId || pf.episodeNum === null) {
      continue;
    }
    const num = pf.episodeNum;
    const explicitTitleMatches = mediaSources.filter(
      (s) => !assignedDocIds.has(s.documentId) && episodeNumberByDocId.get(s.documentId) === num
    );
    let target: ProjectSourceItem | null = null;
    if (explicitTitleMatches.length === 1) {
      target = explicitTitleMatches[0] ?? null;
    } else if (explicitTitleMatches.length === 0 && num >= 1 && num <= mediaSources.length) {
      const positional = mediaSources[num - 1];
      if (positional && !assignedDocIds.has(positional.documentId)) {
        target = positional;
      }
    }
    if (target) {
      episodeMatchForFile.set(pf.fileIndex, target.documentId);
      const list = episodeCandidatesByDoc.get(target.documentId) ?? [];
      list.push(pf.fileIndex);
      episodeCandidatesByDoc.set(target.documentId, list);
    }
  }
  for (const [fileIdx, docId] of episodeMatchForFile.entries()) {
    if ((episodeCandidatesByDoc.get(docId)?.length ?? 0) === 1 && !assignedDocIds.has(docId)) {
      assignedDocIds.add(docId);
      results[fileIdx] = {
        ...results[fileIdx]!,
        matchedDocumentId: docId,
        matchReason: 'episode_number',
      };
    }
  }

  return results;
}

export async function readFileAsTextSafe(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Impossibile leggere il file selezionato.'));
    reader.readAsText(file, 'utf-8');
  });
}
