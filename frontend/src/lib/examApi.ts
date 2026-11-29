import { apiFetch } from './api';
import { isOfflineNow, TOC_HASH_STORAGE_PREFIX } from './offlineSession';
import type { TocItem } from './readerApi';
import type { ReviewQueueItem } from './studyApi';

export type ExamPhase = 'READING' | 'REVIEW_ONLY' | 'EXAM_DAY' | 'PAST';
export type MasteryLevel = 'SOLID' | 'FADING' | 'WEAK' | 'UNSTUDIED' | 'EMPTY';
export type ReadingPlanUnit = 'pages' | 'percent' | 'minutes' | 'none';

export interface ExamConfigDto {
  id: string;
  projectId: string;
  projectTitle: string;
  title: string | null;
  examDate: string;
  reviewOnlyDays: number;
  daysLeft: number;
  phase: ExamPhase;
  createdAt: string;
  updatedAt: string;
}

export interface MasterySummaryDto {
  avgRetrievability: number | null;
  level: MasteryLevel;
  totalCards: number;
  studiedCount: number;
  solidCount: number;
  fadingCount: number;
  weakCount: number;
  unstudiedCount: number;
}

export interface ChapterMasteryDto {
  key: string;
  label: string;
  pageNumber: number | null;
  sectionIndex: number | null;
  startMs: number | null;
  avgRetrievability: number | null;
  level: MasteryLevel;
  totalCards: number;
  studiedCount: number;
  solidCount: number;
  fadingCount: number;
  weakCount: number;
  unstudiedCount: number;
}

export interface ExamSourceOverviewDto {
  documentId: string;
  title: string;
  renderKind: string;
  status: string;
  planUnit: ReadingPlanUnit;
  remainingUnits: number | null;
  dailyTargetUnits: number | null;
  readingProgress: number | null;
  tocAvailable: boolean;
  mastery: MasterySummaryDto;
  chapters: ChapterMasteryDto[];
}

export interface ExamOverviewDto {
  exam: ExamConfigDto;
  todayLocal: string;
  readingDaysLeft: number;
  dueCardsCount: number;
  examExtraTotal: number;
  examExtraAtRiskTotal: number;
  examExtraRemainingToday: number | null;
  examExtraCapDaily: number | null;
  overallMastery: MasterySummaryDto;
  sources: ExamSourceOverviewDto[];
}

export interface ExamQueueItemDto extends ReviewQueueItem {
  examExtra: boolean;
  projectedRetrievability: number | null;
}

export interface ExamQueueDto {
  dueTotal: number;
  examExtraTotal: number;
  examExtraAtRiskTotal: number;
  examExtraRemainingToday: number | null;
  examExtraCapDaily: number | null;
  phase: ExamPhase;
  estimatedMinutes: number;
  documentCount: number;
  items: ExamQueueItemDto[];
}

export interface UpsertExamPayload {
  title?: string | null;
  examDate: string;
  reviewOnlyDays: number;
}

export interface TocEntryPayload {
  label: string;
  pageNumber?: number | null;
  sectionIndex?: number | null;
}

export const EXAM_REQUEST_TIMEOUT_MS = 15_000;
export const EXAMS_QUERY_KEY = ['study-exams'] as const;
export const EXAM_OVERVIEW_QUERY_PREFIX = ['exam-overview'] as const;
export const examOverviewQueryKey = (projectId: string) =>
  ['exam-overview', projectId] as const;

function assertPlainObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('invalid-exam-payload');
  }
  return value as Record<string, unknown>;
}

function isValidExamConfig(raw: unknown): raw is ExamConfigDto {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.projectId === 'string' &&
    typeof obj.examDate === 'string'
  );
}

export async function fetchExamsApi(): Promise<ExamConfigDto[]> {
  const res = await apiFetch<unknown>('/api/v1/exams', {
    timeoutMs: EXAM_REQUEST_TIMEOUT_MS,
  });
  if (!Array.isArray(res)) {
    throw new Error('invalid-exam-payload');
  }
  return res.filter(isValidExamConfig);
}

export async function fetchProjectExamApi(projectId: string): Promise<ExamConfigDto> {
  const res = await apiFetch<unknown>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/exam`,
    { timeoutMs: EXAM_REQUEST_TIMEOUT_MS }
  );
  if (!isValidExamConfig(res)) {
    throw new Error('invalid-exam-payload');
  }
  return res;
}

export async function upsertProjectExamApi(
  projectId: string,
  payload: UpsertExamPayload
): Promise<ExamConfigDto> {
  const res = await apiFetch<unknown>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/exam`,
    {
      method: 'PUT',
      json: payload,
      timeoutMs: EXAM_REQUEST_TIMEOUT_MS,
    }
  );
  if (!isValidExamConfig(res)) {
    throw new Error('invalid-exam-payload');
  }
  return res;
}

export async function deleteProjectExamApi(projectId: string): Promise<void> {
  await apiFetch<void>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/exam`,
    {
      method: 'DELETE',
      timeoutMs: EXAM_REQUEST_TIMEOUT_MS,
    }
  );
}

export async function fetchExamOverviewApi(projectId: string): Promise<ExamOverviewDto> {
  const res = await apiFetch<unknown>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/exam/overview`,
    { timeoutMs: EXAM_REQUEST_TIMEOUT_MS }
  );
  const obj = assertPlainObject(res);
  if (
    !isValidExamConfig(obj.exam) ||
    !Array.isArray(obj.sources) ||
    !obj.overallMastery ||
    typeof obj.overallMastery !== 'object'
  ) {
    throw new Error('invalid-exam-payload');
  }
  return res as ExamOverviewDto;
}

export async function fetchExamQueueApi(
  projectId: string,
  limit = 100
): Promise<ExamQueueDto> {
  const qs = new URLSearchParams({ limit: String(limit) });
  const res = await apiFetch<unknown>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/exam/queue?${qs.toString()}`,
    { timeoutMs: EXAM_REQUEST_TIMEOUT_MS }
  );
  const obj = assertPlainObject(res);
  if (!Array.isArray(obj.items)) {
    throw new Error('invalid-exam-payload');
  }
  return res as ExamQueueDto;
}

export async function saveDocumentTocApi(
  documentId: string,
  items: TocEntryPayload[]
): Promise<void> {
  await apiFetch<void>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/toc`,
    {
      method: 'PUT',
      json: { items },
      timeoutMs: EXAM_REQUEST_TIMEOUT_MS,
    }
  );
}

export function sanitizeTocItemsForSync(
  renderKind: string,
  toc: TocItem[]
): TocEntryPayload[] {
  const normalizedKind = (renderKind ?? '').trim().toLowerCase();
  if (normalizedKind !== 'pdf' && normalizedKind !== 'ebook') {
    return [];
  }
  const clean: TocEntryPayload[] = [];
  for (const item of toc) {
    if (clean.length >= 1000) {
      break;
    }
    const label = (item.label ?? '').trim().slice(0, 300);
    if (!label) {
      continue;
    }
    if (normalizedKind === 'pdf') {
      if (
        typeof item.pageNumber === 'number' &&
        Number.isFinite(item.pageNumber) &&
        item.pageNumber >= 1
      ) {
        clean.push({ label, pageNumber: Math.floor(item.pageNumber) });
      }
    } else if (
      typeof item.sectionIndex === 'number' &&
      Number.isFinite(item.sectionIndex) &&
      item.sectionIndex >= 0 &&
      item.sectionIndex <= 10_000
    ) {
      clean.push({ label, sectionIndex: Math.floor(item.sectionIndex) });
    }
  }
  return clean;
}

async function computeSha256Hex(text: string): Promise<string | null> {
  try {
    if (
      typeof globalThis.crypto === 'undefined' ||
      typeof globalThis.crypto.subtle?.digest !== 'function'
    ) {
      return null;
    }
    const data = new TextEncoder().encode(text);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(digest);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/**
 * Invia al server l'indice di primo livello estratto dal lettore PDF/ebook solo al cambio hash (F-163).
 * Non solleva mai eccezioni verso la UI e rispetta la separazione per userId in localStorage.
 */
export async function syncDocumentToc(
  userId: string,
  documentId: string,
  renderKind: string,
  toc: TocItem[]
): Promise<boolean> {
  if (!userId || !documentId || isOfflineNow()) {
    return false;
  }
  const clean = sanitizeTocItemsForSync(renderKind, toc);
  if (clean.length === 0) {
    return false;
  }

  const canonical = JSON.stringify(clean);
  const hash = await computeSha256Hex(canonical);
  const storageKey = `${TOC_HASH_STORAGE_PREFIX}${userId}:${documentId}`;

  if (hash && typeof window !== 'undefined') {
    try {
      if (window.localStorage.getItem(storageKey) === hash) {
        return false;
      }
    } catch {
      // Continua inviando al server (idempotente su toc_hash)
    }
  }

  try {
    await saveDocumentTocApi(documentId, clean);
    if (hash && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(storageKey, hash);
      } catch {
        // Ignora errori quota o modalità privata
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Formatta una data in YYYY-MM-DD nel fuso locale del browser (mai UTC via toISOString).
 */
export function formatLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function masteryBadgeClasses(level: MasteryLevel): string {
  switch (level) {
    case 'SOLID':
      return 'bg-success text-on-ink';
    case 'FADING':
      return 'bg-amber-tint text-amber-text';
    case 'WEAK':
      return 'bg-surface border border-danger-border text-danger';
    default:
      return 'bg-paper border border-border text-text-muted';
  }
}
