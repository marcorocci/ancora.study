import { apiFetch } from './api';

export type ReaderTheme = 'light' | 'dark' | 'sepia';
export type ReaderLayout = 'paginated' | 'scrolled';
export type ReaderFontFamily = 'Literata' | 'Inter' | 'Georgia' | 'system';
export type ReaderMargin = 'narrow' | 'medium' | 'wide';

export interface ReaderPrefs {
  fontFamily: ReaderFontFamily;
  fontSize: number;
  lineHeight: number;
  margin: ReaderMargin;
  layout: ReaderLayout;
  theme: ReaderTheme;
  pdfLayout: ReaderLayout;
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  fontFamily: 'Literata',
  fontSize: 19,
  lineHeight: 1.65,
  margin: 'medium',
  layout: 'paginated',
  theme: 'light',
  pdfLayout: 'paginated',
};

export interface PdfReadingLocator {
  kind: 'pdf';
  page: number;
  [key: string]: unknown;
}

export interface EbookReadingLocator {
  kind: 'ebook';
  cfi: string;
  section?: number;
  fraction?: number;
  [key: string]: unknown;
}

export interface MediaReadingLocator {
  kind: 'media';
  start_ms: number;
  end_ms?: number;
  quote?: string;
  [key: string]: unknown;
}

export type ReadingLocator = PdfReadingLocator | EbookReadingLocator | MediaReadingLocator;

export interface ReadingPositionPayload {
  documentId: string;
  locator: ReadingLocator | null;
  progress: number;
  updatedAt: string | null;
}

export interface SignedContentUrlPayload {
  url: string;
  renderKind: string;
  originalFormat: string;
  sizeBytes: number;
  expiresAt: string;
  etag?: string | null;
}

export interface TocItem {
  id: string;
  label: string;
  sectionIndex?: number;
  pageNumber?: number;
  href?: string;
  level?: number;
}

interface SettingsApiResponse {
  readerPrefs?: Partial<ReaderPrefs> | null;
}

export function normalizeReaderPrefs(raw?: Partial<ReaderPrefs> | null): ReaderPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_READER_PREFS };
  }
  const fontFamily: ReaderFontFamily =
    raw.fontFamily === 'Inter' || raw.fontFamily === 'Georgia' || raw.fontFamily === 'system'
      ? raw.fontFamily
      : 'Literata';
  const fontSize =
    typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
      ? Math.min(28, Math.max(15, Math.round(raw.fontSize)))
      : DEFAULT_READER_PREFS.fontSize;
  const lineHeight =
    typeof raw.lineHeight === 'number' && Number.isFinite(raw.lineHeight)
      ? Math.min(2.0, Math.max(1.35, Number(raw.lineHeight.toFixed(2))))
      : DEFAULT_READER_PREFS.lineHeight;
  const margin: ReaderMargin =
    raw.margin === 'narrow' || raw.margin === 'wide' ? raw.margin : 'medium';
  const layout: ReaderLayout = raw.layout === 'scrolled' ? 'scrolled' : 'paginated';
  const theme: ReaderTheme =
    raw.theme === 'dark' || raw.theme === 'sepia' ? raw.theme : 'light';
  const pdfLayout: ReaderLayout = raw.pdfLayout === 'scrolled' ? 'scrolled' : 'paginated';

  return {
    fontFamily,
    fontSize,
    lineHeight,
    margin,
    layout,
    theme,
    pdfLayout,
  };
}

export async function fetchReaderPrefs(): Promise<ReaderPrefs> {
  const res = await apiFetch<SettingsApiResponse | undefined>('/api/v1/settings');
  return normalizeReaderPrefs(res?.readerPrefs);
}

export async function saveReaderPrefs(prefs: ReaderPrefs): Promise<ReaderPrefs> {
  const res = await apiFetch<SettingsApiResponse | undefined>('/api/v1/settings', {
    method: 'PUT',
    json: { readerPrefs: prefs },
  });
  return normalizeReaderPrefs(res?.readerPrefs ?? prefs);
}

export async function fetchSignedContentUrl(
  documentId: string,
  intent?: 'offline'
): Promise<SignedContentUrlPayload> {
  const qs = intent ? `?intent=${encodeURIComponent(intent)}` : '';
  return apiFetch<SignedContentUrlPayload>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/content-url${qs}`
  );
}

export async function fetchReadingPosition(
  documentId: string
): Promise<ReadingPositionPayload> {
  const res = await apiFetch<Partial<ReadingPositionPayload> | undefined>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/position`
  );
  return {
    documentId,
    locator: (res?.locator as ReadingLocator | null | undefined) ?? null,
    progress: typeof res?.progress === 'number' ? res.progress : 0,
    updatedAt: res?.updatedAt ?? null,
  };
}

export async function saveReadingPosition(
  documentId: string,
  locator: ReadingLocator,
  progress: number,
  clientUpdatedAt?: string
): Promise<ReadingPositionPayload> {
  const clamped = Math.min(1, Math.max(0, Number(progress.toFixed(4))));
  return apiFetch<ReadingPositionPayload>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/position`,
    {
      method: 'PUT',
      json: {
        locator,
        progress: clamped,
        clientUpdatedAt,
      },
    }
  );
}
