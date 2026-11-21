import { ApiError, apiFetch } from './api';

export type AiProviderId = 'openrouter' | 'openai' | 'anthropic';

export type AiActionType =
  | 'explain'
  | 'summarize'
  | 'translate'
  | 'ask'
  | 'chapter_summary'
  | 'chapter_questions';

export interface ApiKeyInfo {
  provider: AiProviderId;
  last4: string;
  verifiedAt: string;
  updatedAt: string;
}

export interface AiKeysListDto {
  keys: ApiKeyInfo[];
  defaultProvider: AiProviderId | null;
  defaultModel: string | null;
}

export interface AiModelOption {
  id: string;
  name: string;
  provider: AiProviderId;
  inputCostPerMillionUsd: number;
  outputCostPerMillionUsd: number;
}

export interface AiModelsResponseDto {
  provider: AiProviderId;
  models: AiModelOption[];
}

export interface AiChapterEstimateDto {
  wordCount: number;
  chunkCount: number;
  chunked: boolean;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedCostUsd: number;
  provider: AiProviderId;
  model: string;
}

export interface AiStreamMetaDto {
  requestId: string;
  action: AiActionType;
  provider: AiProviderId;
  providerLabel: string;
  model: string;
  responseLanguage: string;
  passageUsed: string;
  chunkCount: number;
}

export interface AiStreamDoneDto {
  requestId: string;
  inputTokens: number;
  outputTokens: number;
  status: 'succeeded' | 'stopped' | 'failed';
}

export interface VisualSnipCapture {
  id: string;
  imageDataUrl: string;
  pageNumber: number;
  citation: string;
  pageContextText: string;
}

export interface AiActionPayload {
  documentId?: string;
  projectId?: string;
  projectScopeMode?: 'project_sources' | 'project_highlights';
  action: AiActionType;
  selection?: string;
  context?: string;
  chapterText?: string;
  chapterTitle?: string;
  question?: string;
  imageDataUrl?: string;
  targetLanguage?: string;
  responseLanguage?: string;
  locator?: Record<string, unknown>;
  provider?: AiProviderId;
  model?: string;
}

export interface ProposedCardDto {
  type: 'qa' | 'cloze';
  front: string;
  back: string;
}

export interface SuggestCardsResponseDto {
  provider: AiProviderId;
  model: string;
  responseLanguage: string;
  cards: ProposedCardDto[];
}

export interface TranslateSelectionPayload {
  documentId?: string;
  text: string;
  from?: string;
  to?: string;
}

export interface TranslateSelectionResponse {
  translation: string;
  definition: string | null;
  sourceLanguage: string;
  targetLanguage: string;
  engine: string;
  engineLabel: string;
  cached: boolean;
}

export interface AiModelUsageBreakdown {
  provider: string;
  model: string;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AiUsageSummaryDto {
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
}

export interface AiUsageFullDto extends AiUsageSummaryDto {
  byModel: AiModelUsageBreakdown[];
}

const sessionTranslationCache = new Map<string, TranslateSelectionResponse>();

export function clearClientTranslationCache(): void {
  sessionTranslationCache.clear();
}

export function fetchAiKeys(): Promise<AiKeysListDto> {
  return apiFetch<AiKeysListDto>('/api/v1/ai/keys');
}

export function saveAiKey(provider: AiProviderId, apiKey: string): Promise<ApiKeyInfo> {
  return apiFetch<ApiKeyInfo>(`/api/v1/ai/keys/${provider}`, {
    method: 'PUT',
    json: { apiKey },
  });
}

export function deleteAiKey(provider: AiProviderId): Promise<void> {
  return apiFetch<void>(`/api/v1/ai/keys/${provider}`, {
    method: 'DELETE',
  });
}

export function fetchAiModels(provider?: AiProviderId): Promise<AiModelsResponseDto> {
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
  return apiFetch<AiModelsResponseDto>(`/api/v1/ai/models${qs}`);
}

export function estimateChapterAi(payload: {
  documentId: string;
  action: 'chapter_summary' | 'chapter_questions';
  chapterText?: string;
  provider?: AiProviderId;
  model?: string;
}): Promise<AiChapterEstimateDto> {
  return apiFetch<AiChapterEstimateDto>('/api/v1/ai/estimate', {
    method: 'POST',
    json: payload,
  });
}

export function suggestFlashcards(payload: {
  documentId: string;
  highlightId?: string;
  quote: string;
  note?: string;
  context?: string;
  responseLanguage?: string;
  provider?: AiProviderId;
  model?: string;
}): Promise<SuggestCardsResponseDto> {
  return apiFetch<SuggestCardsResponseDto>('/api/v1/ai/cards/suggest', {
    method: 'POST',
    json: payload,
  });
}

export function fetchAiUsage(): Promise<AiUsageFullDto> {
  return apiFetch<AiUsageFullDto>('/api/v1/ai/usage');
}

export async function translateSelectionText(
  payload: TranslateSelectionPayload
): Promise<TranslateSelectionResponse> {
  const normText = payload.text.trim().replace(/\s+/g, ' ');
  const cacheKey = `${payload.documentId ?? ''}|${payload.from ?? ''}|${payload.to ?? ''}|${normText}`;
  const hit = sessionTranslationCache.get(cacheKey);
  if (hit) {
    return { ...hit, cached: true };
  }

  const res = await apiFetch<TranslateSelectionResponse>('/api/v1/translate', {
    method: 'POST',
    json: { ...payload, text: normText },
  });
  sessionTranslationCache.set(cacheKey, res);
  return res;
}

function readXsrfCookie(): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  for (const raw of document.cookie.split(';')) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('XSRF-TOKEN=')) {
      return decodeURIComponent(trimmed.slice('XSRF-TOKEN='.length));
    }
  }
  return null;
}

async function getOrFetchXsrfToken(): Promise<string | null> {
  const existing = readXsrfCookie();
  if (existing) {
    return existing;
  }
  await fetch('/api/v1/auth/csrf', { method: 'GET', credentials: 'include' });
  return readXsrfCookie();
}

export interface StreamCallbacks {
  onMeta?: (meta: AiStreamMetaDto) => void;
  onDelta: (delta: string) => void;
  onDone?: (done: AiStreamDoneDto) => void;
  onError?: (code: string, message: string) => void;
}

export async function streamAiAction(
  payload: AiActionPayload,
  callbacks: StreamCallbacks,
  signal: AbortSignal
): Promise<void> {
  const csrf = await getOrFetchXsrfToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (csrf) {
    headers['X-XSRF-TOKEN'] = csrf;
  }

  const response = await fetch('/api/v1/ai/actions', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    let errBody: Record<string, unknown> = {};
    try {
      errBody = (await response.json()) as Record<string, unknown>;
    } catch {
      errBody = {};
    }
    throw new ApiError(response.status, {
      code: typeof errBody.code === 'string' ? errBody.code : 'error',
      title: typeof errBody.title === 'string' ? errBody.title : 'Errore',
      detail: typeof errBody.detail === 'string' ? errBody.detail : undefined,
    });
  }

  if (!response.body) {
    const fullText = await response.text();
    processSseFrames(fullText, callbacks);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const normalized = buffer.replace(/\r\n/g, '\n');
      const lastBoundary = normalized.lastIndexOf('\n\n');
      if (lastBoundary >= 0) {
        const ready = normalized.slice(0, lastBoundary + 2);
        buffer = normalized.slice(lastBoundary + 2);
        processSseFrames(ready, callbacks);
      }
    }
    if (buffer.trim().length > 0) {
      processSseFrames(buffer.replace(/\r\n/g, '\n'), callbacks);
    }
  } finally {
    reader.releaseLock();
  }
}

function processSseFrames(chunk: string, callbacks: StreamCallbacks): void {
  const frames = chunk.split('\n\n');
  for (const frame of frames) {
    const trimmed = frame.trim();
    if (!trimmed) {
      continue;
    }
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) {
      continue;
    }
    const rawData = dataLines.join('\n');
    try {
      const parsed = JSON.parse(rawData) as Record<string, unknown>;
      if (eventName === 'meta') {
        callbacks.onMeta?.(parsed as unknown as AiStreamMetaDto);
      } else if (eventName === 'delta') {
        const delta = typeof parsed.delta === 'string' ? parsed.delta : '';
        if (delta) {
          callbacks.onDelta(delta);
        }
      } else if (eventName === 'done') {
        callbacks.onDone?.(parsed as unknown as AiStreamDoneDto);
      } else if (eventName === 'error') {
        callbacks.onError?.(
          typeof parsed.code === 'string' ? parsed.code : 'ai-error',
          typeof parsed.message === 'string' ? parsed.message : 'Errore AI'
        );
      }
    } catch {
      // Ignora righe commento o keep-alive non JSON
    }
  }
}

export function isLanguageDifferent(
  docLang: string | null | undefined,
  userTargetLang: string | null | undefined
): boolean {
  if (!docLang || !userTargetLang) {
    return false;
  }
  const normDoc = docLang.trim().toLowerCase().split(/[-_]/)[0];
  const normUser = userTargetLang.trim().toLowerCase().split(/[-_]/)[0];
  if (!normDoc || !normUser || normDoc === 'und' || normDoc === 'auto') {
    return false;
  }
  return normDoc !== normUser;
}
