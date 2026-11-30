import type { NormalizedRect, TextQuoteSelector } from '../readers/anchors/textQuoteAnchor';
import { apiFetch } from './api';
import type { ReadingPositionPayload } from './readerApi';
import type { CardItem } from './studyApi';

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export interface EbookHighlightLocator {
  kind: 'ebook';
  cfi: string;
  section?: number;
  chapterTitle?: string;
  [key: string]: unknown;
}

export interface PdfHighlightLocator {
  kind: 'pdf';
  page: number;
  quote: TextQuoteSelector;
  rects?: NormalizedRect[];
  [key: string]: unknown;
}

export interface MediaHighlightLocator {
  kind: 'media';
  start_ms: number;
  end_ms?: number;
  quote?: string;
  [key: string]: unknown;
}

export type HighlightLocator =
  | EbookHighlightLocator
  | PdfHighlightLocator
  | MediaHighlightLocator;

export interface HighlightItem {
  id: string;
  documentId: string;
  color: HighlightColor;
  locator: HighlightLocator;
  quote: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface NoteItem {
  id: string;
  documentId: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface SyncDeltaResponse {
  serverTime: string;
  hasMore: boolean;
  nextCursor?: string | null;
  highlights: HighlightItem[];
  notes: NoteItem[];
  positions: ReadingPositionPayload[];
  cards?: CardItem[];
}

export interface SyncOperationPayload {
  opId: string;
  entity: 'highlight' | 'note' | 'position' | 'card' | 'review';
  action: 'upsert' | 'delete' | 'submit';
  entityId?: string;
  documentId?: string;
  payload?: Record<string, unknown>;
  clientUpdatedAt: string;
}

export interface SyncPushResponse {
  serverTime: string;
  appliedOpIds: string[];
  highlights: HighlightItem[];
  notes: NoteItem[];
  positions: ReadingPositionPayload[];
  cards?: CardItem[];
}

export interface DocumentSearchHit {
  id: string;
  title: string;
  author: string | null;
  renderKind: string;
  originalFormat: string;
  snippet: string;
}

export interface HighlightSearchHit {
  id: string;
  documentId: string;
  documentTitle: string;
  color: HighlightColor;
  quote: string;
  note: string | null;
  locator: HighlightLocator;
}

export interface NoteSearchHit {
  id: string;
  documentId: string;
  documentTitle: string;
  body: string;
  createdAt: string;
}

export interface TranscriptSearchHit {
  id: string;
  documentId: string;
  documentTitle: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface GlobalSearchResponse {
  query: string;
  totalCount: number;
  documents: DocumentSearchHit[];
  highlights: HighlightSearchHit[];
  notes: NoteSearchHit[];
  transcripts: TranscriptSearchHit[];
}

export const HIGHLIGHT_SWATCHES: Record<
  HighlightColor,
  { solid: string; lightBg: string; darkBg: string; lightAlpha: number; darkAlpha: number }
> = {
  yellow: {
    solid: '#F2B544',
    lightBg: 'rgba(242,181,68,0.40)',
    darkBg: 'rgba(242,181,68,0.32)',
    lightAlpha: 0.4,
    darkAlpha: 0.32,
  },
  green: {
    solid: '#7CC47F',
    lightBg: 'rgba(124,196,127,0.35)',
    darkBg: 'rgba(124,196,127,0.28)',
    lightAlpha: 0.35,
    darkAlpha: 0.28,
  },
  blue: {
    solid: '#7FB2E5',
    lightBg: 'rgba(127,178,229,0.35)',
    darkBg: 'rgba(127,178,229,0.30)',
    lightAlpha: 0.35,
    darkAlpha: 0.3,
  },
  pink: {
    solid: '#EE9BBB',
    lightBg: 'rgba(238,155,187,0.35)',
    darkBg: 'rgba(238,155,187,0.28)',
    lightAlpha: 0.35,
    darkAlpha: 0.28,
  },
};

export function describeHighlightLocation(
  locator: HighlightLocator,
  pageFormatter?: (page: number) => string
): string {
  if (locator.kind === 'pdf') {
    return pageFormatter ? pageFormatter(locator.page) : `Pagina ${locator.page}`;
  }
  if (locator.kind === 'ebook') {
    if (typeof locator.chapterTitle === 'string' && locator.chapterTitle.trim()) {
      return locator.chapterTitle.trim();
    }
    if (typeof locator.section === 'number') {
      return `Capitolo ${locator.section + 1}`;
    }
    return 'Ebook';
  }
  if (locator.kind === 'media') {
    const totalSec = Math.floor(locator.start_ms / 1000);
    const min = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const sec = String(totalSec % 60).padStart(2, '0');
    return `${min}:${sec}`;
  }
  return '';
}

export async function fetchDocumentHighlightsApi(
  documentId: string,
  color?: HighlightColor
): Promise<HighlightItem[]> {
  const qs = color ? `?color=${encodeURIComponent(color)}` : '';
  const res = await apiFetch<HighlightItem[] | undefined>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/highlights${qs}`
  );
  return Array.isArray(res) ? res : [];
}

export async function fetchDocumentNotesApi(documentId: string): Promise<NoteItem[]> {
  const res = await apiFetch<NoteItem[] | undefined>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/notes`
  );
  return Array.isArray(res) ? res : [];
}

export async function pullSyncDeltaApi(
  since?: string,
  cursor?: string,
  limit?: number
): Promise<SyncDeltaResponse> {
  const params = new URLSearchParams();
  if (since && !cursor) {
    params.set('since', since);
  }
  if (cursor) {
    params.set('cursor', cursor);
  }
  if (typeof limit === 'number' && limit > 0) {
    params.set('limit', String(limit));
  }
  const qs = params.toString();
  return apiFetch<SyncDeltaResponse>(`/api/v1/sync${qs ? `?${qs}` : ''}`);
}

export async function pushSyncOperationsApi(
  operations: SyncOperationPayload[]
): Promise<SyncPushResponse> {
  return apiFetch<SyncPushResponse>('/api/v1/sync', {
    method: 'POST',
    json: { operations },
  });
}

export async function fetchGlobalSearch(
  query: string,
  types?: string[]
): Promise<GlobalSearchResponse> {
  const search = new URLSearchParams();
  search.set('q', query.trim());
  if (types && types.length > 0) {
    search.set('types', types.join(','));
  }
  const res = await apiFetch<Partial<GlobalSearchResponse> | undefined>(
    `/api/v1/search?${search.toString()}`
  );
  return {
    query: res?.query ?? query.trim(),
    totalCount: typeof res?.totalCount === 'number' ? res.totalCount : 0,
    documents: Array.isArray(res?.documents) ? res.documents : [],
    highlights: Array.isArray(res?.highlights) ? res.highlights : [],
    notes: Array.isArray(res?.notes) ? res.notes : [],
    transcripts: Array.isArray(res?.transcripts) ? res.transcripts : [],
  };
}

export function buildDocumentMarkdownExportUrl(documentId: string): string {
  return `/api/v1/documents/${encodeURIComponent(documentId)}/export.md`;
}
