import { apiFetch } from './api';
import type { HighlightLocator } from './annotationsApi';

export type CardType = 'qa' | 'cloze';

export interface CardItem {
  id: string;
  documentId: string;
  documentTitle: string;
  highlightId?: string | null;
  type: CardType;
  front: string;
  back: string;
  originQuote?: string | null;
  locator: HighlightLocator;
  locationLabel: string;
  due: string;
  stability?: number | null;
  difficulty?: number | null;
  step?: number | null;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: 'new' | 'learning' | 'review' | 'relearning' | string;
  lastReview?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface RatingIntervalsDto {
  againSeconds: number;
  hardSeconds: number;
  goodSeconds: number;
  easySeconds: number;
}

export interface ReviewQueueItem {
  card: CardItem;
  intervals: RatingIntervalsDto;
}

export interface ReviewQueueDto {
  dueTotal: number;
  estimatedMinutes: number;
  documentCount: number;
  items: ReviewQueueItem[];
}

export interface SubmitReviewResult {
  card: CardItem;
  reviewLogId: string;
  reviewedAt: string;
  intervals: RatingIntervalsDto;
}

export interface DocumentCardSummaryDto {
  documentId: string;
  title: string;
  hasCover: boolean;
  renderKind: string;
  totalCards: number;
  dueCards: number;
}

export interface DailyReviewCountDto {
  date: string;
  count: number;
}

export interface ReviewStatsDto {
  dueTodayCount: number;
  totalCardsCount: number;
  estimatedMinutes: number;
  dueDocumentCount: number;
  reviewedLast30Days: number;
  byDocument: DocumentCardSummaryDto[];
  last30Days: DailyReviewCountDto[];
}

export interface PushSubscriptionDto {
  id: string;
  endpoint: string;
  createdAt: string;
}

export const STUDY_STATS_QUERY_KEY = ['study-stats'] as const;

export async function fetchCardsApi(params: {
  documentId?: string;
  tagId?: string;
  projectId?: string;
} = {}): Promise<CardItem[]> {
  const qs = new URLSearchParams();
  if (params.documentId) {
    qs.set('document', params.documentId);
  }
  if (params.tagId) {
    qs.set('tag', params.tagId);
  }
  if (params.projectId) {
    qs.set('project', params.projectId);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await apiFetch<CardItem[] | undefined>(`/api/v1/cards${suffix}`);
  return Array.isArray(res) ? res : [];
}

export async function createCardApi(payload: {
  id?: string;
  documentId: string;
  highlightId?: string | null;
  type: CardType;
  front: string;
  back: string;
  originQuote?: string | null;
  locator: HighlightLocator;
  clientUpdatedAt?: string;
}): Promise<CardItem> {
  return apiFetch<CardItem>('/api/v1/cards', {
    method: 'POST',
    json: payload,
  });
}

export async function patchCardApi(
  cardId: string,
  payload: {
    type?: CardType;
    front?: string;
    back?: string;
    originQuote?: string | null;
    locator?: HighlightLocator;
    clientUpdatedAt?: string;
  }
): Promise<CardItem> {
  return apiFetch<CardItem>(`/api/v1/cards/${encodeURIComponent(cardId)}`, {
    method: 'PATCH',
    json: payload,
  });
}

export async function deleteCardApi(cardId: string): Promise<void> {
  await apiFetch<void>(`/api/v1/cards/${encodeURIComponent(cardId)}`, {
    method: 'DELETE',
  });
}

export async function fetchReviewQueueApi(params: {
  documentId?: string;
  tagId?: string;
  projectId?: string;
  limit?: number;
} = {}): Promise<ReviewQueueDto> {
  const qs = new URLSearchParams();
  if (params.documentId) {
    qs.set('document', params.documentId);
  }
  if (params.tagId) {
    qs.set('tag', params.tagId);
  }
  if (params.projectId) {
    qs.set('project', params.projectId);
  }
  if (params.limit) {
    qs.set('limit', String(params.limit));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await apiFetch<Partial<ReviewQueueDto> | undefined>(
    `/api/v1/review/queue${suffix}`
  );
  return {
    dueTotal: typeof res?.dueTotal === 'number' ? res.dueTotal : 0,
    estimatedMinutes: typeof res?.estimatedMinutes === 'number' ? res.estimatedMinutes : 0,
    documentCount: typeof res?.documentCount === 'number' ? res.documentCount : 0,
    items: Array.isArray(res?.items) ? res.items : [],
  };
}

export async function submitReviewApi(
  cardId: string,
  payload: {
    id?: string;
    rating: 1 | 2 | 3 | 4;
    durationMs: number;
    reviewedAt?: string;
  }
): Promise<SubmitReviewResult> {
  return apiFetch<SubmitReviewResult>(`/api/v1/review/${encodeURIComponent(cardId)}`, {
    method: 'POST',
    json: payload,
  });
}

export async function fetchReviewStatsApi(
  tagId?: string | null,
  projectId?: string | null
): Promise<ReviewStatsDto> {
  const qs = new URLSearchParams();
  if (tagId) {
    qs.set('tag', tagId);
  }
  if (projectId) {
    qs.set('project', projectId);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await apiFetch<Partial<ReviewStatsDto> | undefined>(
    `/api/v1/review/stats${suffix}`
  );
  return {
    dueTodayCount: typeof res?.dueTodayCount === 'number' ? res.dueTodayCount : 0,
    totalCardsCount: typeof res?.totalCardsCount === 'number' ? res.totalCardsCount : 0,
    estimatedMinutes: typeof res?.estimatedMinutes === 'number' ? res.estimatedMinutes : 0,
    dueDocumentCount: typeof res?.dueDocumentCount === 'number' ? res.dueDocumentCount : 0,
    reviewedLast30Days: typeof res?.reviewedLast30Days === 'number' ? res.reviewedLast30Days : 0,
    byDocument: Array.isArray(res?.byDocument) ? res.byDocument : [],
    last30Days: Array.isArray(res?.last30Days) ? res.last30Days : [],
  };
}

export async function fetchVapidPublicKeyApi(): Promise<string> {
  const res = await apiFetch<{ publicKey: string }>('/api/v1/push/vapid-public-key');
  return res.publicKey;
}

export async function registerPushSubscriptionApi(payload: {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}): Promise<PushSubscriptionDto> {
  return apiFetch<PushSubscriptionDto>('/api/v1/push/subscriptions', {
    method: 'POST',
    json: payload,
  });
}

export async function deletePushSubscriptionApi(id: string): Promise<void> {
  await apiFetch<void>(`/api/v1/push/subscriptions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function unsubscribeEmailRemindersApi(token: string): Promise<boolean> {
  const res = await apiFetch<{ unsubscribed: boolean }>('/api/v1/reminders/unsubscribe', {
    method: 'POST',
    json: { token },
  });
  return Boolean(res?.unsubscribed);
}

/**
 * Formatta un intervallo FSRS in secondi per i 4 pulsanti della sessione (Ripasso.dc.html righe 54-57).
 */
export function formatFsrsInterval(seconds: number, locale: 'it' | 'en'): string {
  if (seconds < 90) {
    return '< 1 min';
  }
  if (seconds < 3600) {
    return `${Math.max(1, Math.round(seconds / 60))} min`;
  }
  if (seconds < 86400) {
    const hours = Math.max(1, Math.round(seconds / 3600));
    return locale === 'it' ? `${hours} h` : `${hours}h`;
  }
  const days = Math.max(1, Math.round(seconds / 86400));
  if (days === 1) {
    return locale === 'it' ? '1 giorno' : '1 day';
  }
  return locale === 'it' ? `${days} giorni` : `${days} days`;
}

/**
 * Formatta il badge di scadenza per il tab Carte nel dettaglio libro (Dettaglio.dc.html righe 87-91).
 */
export function formatCardDueBadge(
  dueIso: string,
  locale: 'it' | 'en',
  nowMs: number = Date.now()
): { label: string; isDueNow: boolean } {
  const dueMs = Date.parse(dueIso);
  if (!Number.isFinite(dueMs) || dueMs <= nowMs) {
    return { label: locale === 'it' ? 'oggi' : 'today', isDueNow: true };
  }
  const diffDays = Math.max(1, Math.ceil((dueMs - nowMs) / 86_400_000));
  if (diffDays === 1) {
    return { label: locale === 'it' ? 'domani' : 'tomorrow', isDueNow: false };
  }
  return {
    label: locale === 'it' ? `tra ${diffDays} giorni` : `in ${diffDays} days`,
    isDueNow: false,
  };
}

/**
 * Costruisce automaticamente una carta Cloze pronta da salvare a partire dal passaggio selezionato,
 * così servono al massimo 2 tocchi dalla selezione alla carta salvata (F-51).
 */
export function autoBuildClozeFromQuote(quote: string): { front: string; back: string } {
  const cleaned = quote.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return { front: '', back: '' };
  }
  const wordRegex = /[\p{L}\p{N}]{4,}/gu;
  const matches = Array.from(cleaned.matchAll(wordRegex));
  const chosen = matches.length > 0 ? matches[Math.floor(matches.length / 2)] : null;
  if (!chosen || chosen.index === undefined) {
    const firstWord = cleaned.split(' ')[0] ?? cleaned;
    return {
      front: `{{c1::${firstWord}}}${cleaned.slice(firstWord.length)}`,
      back: firstWord,
    };
  }
  const targetWord = chosen[0];
  const idx = chosen.index;
  const front = `${cleaned.slice(0, idx)}{{c1::${targetWord}}}${cleaned.slice(idx + targetWord.length)}`;
  return { front, back: targetWord };
}

export interface ClozeSegment {
  text: string;
  isCloze: boolean;
}

export function parseClozeSegments(front: string): ClozeSegment[] {
  const pattern = /\{\{(?:c\d+::)?([^}]+)\}\}/gi;
  const segments: ClozeSegment[] = [];
  let lastIndex = 0;
  for (const match of front.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ text: front.slice(lastIndex, start), isCloze: false });
    }
    segments.push({ text: (match[1] ?? '').trim(), isCloze: true });
    lastIndex = start + match[0].length;
  }
  if (lastIndex < front.length) {
    segments.push({ text: front.slice(lastIndex), isCloze: false });
  }
  return segments.length > 0 ? segments : [{ text: front, isCloze: false }];
}

export type AnkiExportFormat = 'apkg' | 'tsv';

/**
 * Costruisce l'URL di download diretto per l'esportazione verso Anki Desktop / AnkiDroid
 * in formato nativo .apkg o .tsv, filtrabile per libro, #tag o Progetto (Fase 12, ADR 0004).
 */
export function buildAnkiExportUrl(params: {
  format?: AnkiExportFormat;
  documentId?: string | null;
  tagId?: string | null;
  projectId?: string | null;
} = {}): string {
  const qs = new URLSearchParams();
  qs.set('format', params.format ?? 'apkg');
  if (params.documentId) {
    qs.set('document', params.documentId);
  }
  if (params.tagId) {
    qs.set('tag', params.tagId);
  }
  if (params.projectId) {
    qs.set('project', params.projectId);
  }
  return `/api/v1/cards/export?${qs.toString()}`;
}

/**
 * Costruisce il link "Apri nel libro" sul passaggio di origine (F-54).
 */
export function buildCardReaderHref(card: CardItem): string {
  const base = `/read/${encodeURIComponent(card.documentId)}`;
  if (card.locator?.kind === 'media' && typeof card.locator.start_ms === 'number') {
    const qs = new URLSearchParams({ t: String(Math.max(0, Math.floor(card.locator.start_ms))) });
    if (card.highlightId) {
      qs.set('highlight', card.highlightId);
    }
    return `${base}?${qs.toString()}`;
  }
  if (card.highlightId) {
    return `${base}?highlight=${encodeURIComponent(card.highlightId)}`;
  }
  if (card.locator?.kind === 'pdf' && typeof card.locator.page === 'number') {
    return `${base}?page=${encodeURIComponent(String(card.locator.page))}`;
  }
  if (card.locator?.kind === 'ebook' && typeof card.locator.cfi === 'string') {
    return `${base}?cfi=${encodeURIComponent(card.locator.cfi)}`;
  }
  return base;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}
