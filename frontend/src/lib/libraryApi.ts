import { ApiError, apiFetch } from './api';

export interface TagSummary {
  id: string;
  name: string;
}

export interface TagItem {
  id: string;
  name: string;
  documentCount: number;
}

export interface DocumentItem {
  id: string;
  title: string;
  author: string | null;
  language: string | null;
  originalFormat: string;
  renderKind: 'pdf' | 'ebook' | 'media' | string;
  category: 'book' | 'document' | 'media' | string;
  hasCover: boolean;
  sizeBytes: number;
  pageCount: number | null;
  progress: number;
  readingLocator?: Record<string, unknown> | null;
  highlightCount?: number;
  noteCount?: number;
  cardCount?: number;
  status: 'uploaded' | 'processing' | 'ready' | 'failed' | string;
  error: string | null;
  mediaSource?: 'youtube' | 'upload' | 'url' | string | null;
  youtubeVideoId?: string | null;
  sourceUrl?: string | null;
  durationMs?: number | null;
  hasAudioTrack?: boolean;
  hasLowVideo?: boolean;
  transcriptStatus?: 'none' | 'pending' | 'ready' | 'failed' | string;
  transcriptSource?: string | null;
  transcriptUpdatedAt?: string | null;
  ocrStatus?: 'none' | 'recommended' | 'queued' | 'processing' | 'ready' | 'failed' | string;
  ocrLanguage?: string | null;
  ocrPagesMissingText?: number;
  ocrPagesDone?: number;
  ocrCancelRequested?: boolean;
  ocrError?: string | null;
  ocrCompletedAt?: string | null;
  renderVersion?: number;
  isSample?: boolean;
  tags: TagSummary[];
  lastOpenedAt: string | null;
  createdAt: string;
}

export interface DocumentPage {
  items: DocumentItem[];
  nextCursor: string | null;
  totalCount: number;
}

export type LibrarySort = 'last_read' | 'created_at' | 'title';
export type LibraryCategoryFilter = 'all' | 'book' | 'document' | 'media';

export interface ListDocumentsParams {
  q?: string;
  tagIds?: string[];
  format?: string;
  category?: LibraryCategoryFilter;
  includeGrouped?: boolean;
  sort?: LibrarySort;
  cursor?: string;
  limit?: number;
}

export interface PatchDocumentPayload {
  title?: string;
  author?: string;
  language?: string;
}

export type OcrLanguageCode =
  | 'ita+eng'
  | 'ita'
  | 'eng'
  | 'fra+eng'
  | 'deu+eng'
  | 'spa+eng'
  | 'hrv+srp_latn'
  | 'script-latn'
  | 'script-cyrl';

export const OCR_LANGUAGE_CODES: readonly OcrLanguageCode[] = [
  'ita+eng',
  'ita',
  'eng',
  'fra+eng',
  'deu+eng',
  'spa+eng',
  'hrv+srp_latn',
  'script-latn',
  'script-cyrl',
] as const;

export interface RequestOcrPayload {
  language?: OcrLanguageCode | string;
  force?: boolean;
}

export const LIBRARY_QUERY_KEY = ['documents'] as const;
export const TAGS_QUERY_KEY = ['tags'] as const;

export async function fetchDocuments(params: ListDocumentsParams = {}): Promise<DocumentPage> {
  const search = new URLSearchParams();
  if (params.q && params.q.trim()) {
    search.set('q', params.q.trim());
  }
  if (params.tagIds && params.tagIds.length > 0) {
    for (const tagId of params.tagIds) {
      search.append('tag', tagId);
    }
  }
  if (params.format && params.format !== 'all') {
    search.set('format', params.format);
  }
  if (params.category && params.category !== 'all') {
    search.set('category', params.category);
  }
  if (params.includeGrouped) {
    search.set('includeGrouped', 'true');
  }
  if (params.sort) {
    search.set('sort', params.sort);
  }
  if (params.cursor) {
    search.set('cursor', params.cursor);
  }
  if (params.limit) {
    search.set('limit', String(params.limit));
  }
  const qs = search.toString();
  const res = await apiFetch<Partial<DocumentPage> | undefined>(
    `/api/v1/documents${qs ? `?${qs}` : ''}`
  );
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    nextCursor: res?.nextCursor ?? null,
    totalCount: typeof res?.totalCount === 'number' ? res.totalCount : 0,
  };
}

export async function fetchDocument(id: string): Promise<DocumentItem> {
  return apiFetch<DocumentItem>(`/api/v1/documents/${encodeURIComponent(id)}`);
}

export async function patchDocument(
  id: string,
  payload: PatchDocumentPayload
): Promise<DocumentItem> {
  return apiFetch<DocumentItem>(`/api/v1/documents/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    json: payload,
  });
}

export async function assignDocumentTags(id: string, tagIds: string[]): Promise<DocumentItem> {
  return apiFetch<DocumentItem>(`/api/v1/documents/${encodeURIComponent(id)}/tags`, {
    method: 'PUT',
    json: { tagIds },
  });
}

export async function deleteDocument(id: string): Promise<void> {
  await apiFetch<void>(`/api/v1/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export interface CreateSampleDocumentPayload {
  locale?: 'it' | 'en' | string;
  completeOnboarding?: boolean;
}

export async function createSampleDocumentApi(
  payload: CreateSampleDocumentPayload = {}
): Promise<DocumentItem> {
  const res = await apiFetch<DocumentItem | undefined>('/api/v1/documents/sample', {
    method: 'POST',
    json: payload,
    timeoutMs: 15_000,
  });
  if (!res || typeof res.id !== 'string' || !res.id) {
    throw new ApiError(502, {
      code: 'invalid-sample-response',
      title: 'Risposta incompleta',
      detail: 'Il server non ha restituito un documento di esempio valido.',
    });
  }
  return res;
}

export async function requestDocumentOcr(
  id: string,
  payload: RequestOcrPayload = {}
): Promise<DocumentItem> {
  return apiFetch<DocumentItem>(`/api/v1/documents/${encodeURIComponent(id)}/ocr`, {
    method: 'POST',
    json: payload,
  });
}

export async function cancelDocumentOcr(id: string): Promise<DocumentItem> {
  return apiFetch<DocumentItem>(`/api/v1/documents/${encodeURIComponent(id)}/ocr`, {
    method: 'DELETE',
  });
}

export async function fetchTags(): Promise<TagItem[]> {
  const res = await apiFetch<TagItem[] | undefined>('/api/v1/tags');
  return Array.isArray(res) ? res : [];
}

export async function createTag(name: string): Promise<TagItem> {
  return apiFetch<TagItem>('/api/v1/tags', {
    method: 'POST',
    json: { name },
  });
}

export async function renameTag(id: string, name: string): Promise<TagItem> {
  return apiFetch<TagItem>(`/api/v1/tags/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    json: { name },
  });
}

export async function deleteTag(id: string): Promise<void> {
  await apiFetch<void>(`/api/v1/tags/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function formatBytesGb(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb === 0) {
    return '0';
  }
  if (gb < 0.01) {
    return '< 0.01';
  }
  return gb.toFixed(2).replace(/\.?0+$/, '');
}
