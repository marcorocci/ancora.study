export interface ProblemDetailPayload {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  code?: string;
  errors?: Record<string, string>;
  /** Fase 15: data di rinnovo del ciclo per pro-ai-budget-exceeded */
  periodEnd?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly fieldErrors: Record<string, string>;
  readonly periodEnd: string | null;

  constructor(status: number, payload: ProblemDetailPayload) {
    super(payload.detail ?? payload.title ?? `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = payload.code ?? 'error';
    this.title = payload.title ?? 'Errore';
    this.fieldErrors = payload.errors ?? {};
    this.periodEnd = typeof payload.periodEnd === 'string' ? payload.periodEnd : null;
  }
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const prefix = `${encodeURIComponent(name)}=`;
  const parts = document.cookie.split(';');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (part.startsWith(prefix)) {
      return decodeURIComponent(part.slice(prefix.length));
    }
  }
  return null;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

type UnauthorizedListener = (path: string, code: string) => void;
let onUnauthorizedListener: UnauthorizedListener | null = null;

/**
 * Registra un listener globale per risposte HTTP 401 a tab aperto (es. scadenza sandbox ospite 24h, F-67).
 */
export function setOnUnauthorizedHandler(listener: UnauthorizedListener | null): void {
  onUnauthorizedListener = listener;
}

async function ensureCsrfToken(): Promise<string | null> {
  const existing = readCookie('XSRF-TOKEN');
  if (existing) {
    return existing;
  }
  await fetch('/api/v1/auth/csrf', {
    method: 'GET',
    credentials: 'include',
  });
  return readCookie('XSRF-TOKEN');
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { json?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const { json, timeoutMs, signal: callerSignal, ...fetchRest } = options;
  const method = (fetchRest.method ?? 'GET').toUpperCase();
  const headers = new Headers(fetchRest.headers);

  if (json !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  if (MUTATING_METHODS.has(method)) {
    const csrfToken = await ensureCsrfToken();
    if (csrfToken) {
      headers.set('X-XSRF-TOKEN', csrfToken);
    }
  }

  let timeoutController: AbortController | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let effectiveSignal: AbortSignal | undefined = callerSignal ?? undefined;

  if (typeof timeoutMs === 'number' && timeoutMs > 0 && typeof AbortController !== 'undefined') {
    timeoutController = new AbortController();
    const ctrl = timeoutController;
    timeoutId = setTimeout(() => ctrl.abort(), timeoutMs);
    if (callerSignal) {
      if (callerSignal.aborted) {
        ctrl.abort();
      } else {
        callerSignal.addEventListener('abort', () => ctrl.abort(), { once: true });
      }
    }
    effectiveSignal = ctrl.signal;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...fetchRest,
      method,
      headers,
      credentials: 'include',
      signal: effectiveSignal,
      body: json !== undefined ? JSON.stringify(json) : fetchRest.body,
    });
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }

  if (!response.ok) {
    let payload: ProblemDetailPayload = {};
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('json')) {
      try {
        payload = (await response.json()) as ProblemDetailPayload;
      } catch {
        payload = {};
      }
    }
    const err = new ApiError(response.status, payload);
    if (
      response.status === 401 &&
      onUnauthorizedListener &&
      !path.startsWith('/api/v1/auth/login') &&
      !path.startsWith('/api/v1/auth/guest') &&
      !path.startsWith('/api/v1/me')
    ) {
      onUnauthorizedListener(path, err.code);
    }
    throw err;
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }
  return undefined as T;
}

export async function apiDownloadBlob(path: string, method = 'POST'): Promise<Blob> {
  const headers = new Headers();
  if (MUTATING_METHODS.has(method.toUpperCase())) {
    const csrfToken = await ensureCsrfToken();
    if (csrfToken) {
      headers.set('X-XSRF-TOKEN', csrfToken);
    }
  }

  const response = await fetch(path, {
    method,
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    throw new ApiError(response.status, { title: 'Export failed' });
  }
  return response.blob();
}
