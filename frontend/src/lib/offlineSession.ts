import type { MeProfile } from '../auth/AuthProvider';
import { ApiError } from './api';

/**
 * Snapshot minimo e non segreto della sessione autenticata per l'avvio offline (F-02, F-141, F-144).
 * Vive in localStorage (pochi byte, zero dipendenze Dexie nel bundle iniziale, NF-20).
 * Non salva mai password, cookie, chiavi API o token.
 */

const OFFLINE_SESSION_KEY = 'ancora.offlineSession.v1';
export const OFFLINE_SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 giorni, allineato a Spring Session (F-02)
export const AUTH_BOOTSTRAP_TIMEOUT_MS = 8_000;

interface StoredOfflineSession {
  version: 1;
  cachedAt: number;
  profile: MeProfile;
}

export function isValidMeProfilePayload(raw: unknown): raw is MeProfile {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  const validGuestFlag = obj.isGuest === undefined || typeof obj.isGuest === 'boolean';
  const validGuestExpiry =
    obj.guestExpiresAt === undefined ||
    obj.guestExpiresAt === null ||
    typeof obj.guestExpiresAt === 'string';
  return (
    typeof obj.id === 'string' &&
    obj.id.trim().length > 0 &&
    typeof obj.email === 'string' &&
    obj.email.trim().length > 0 &&
    typeof obj.emailVerified === 'boolean' &&
    typeof obj.plan === 'string' &&
    validGuestFlag &&
    validGuestExpiry
  );
}

function sanitizeProfileForOfflineCache(profile: MeProfile): MeProfile {
  return {
    id: profile.id,
    email: profile.email,
    displayName: profile.displayName ?? null,
    emailVerified: Boolean(profile.emailVerified),
    locale: profile.locale || 'it',
    role: profile.role || 'user',
    plan: profile.plan || 'free',
    storageUsedBytes: Number(profile.storageUsedBytes) || 0,
    storageQuotaBytes: Number(profile.storageQuotaBytes) || 0,
    videoUsedBytes: Number(profile.videoUsedBytes) || 0,
    videoQuotaBytes: Number(profile.videoQuotaBytes) || 0,
    onboardingCompleted: Boolean(profile.onboardingCompleted),
    googleLinked: Boolean(profile.googleLinked),
    githubLinked: Boolean(profile.githubLinked),
    youtubeLinked: Boolean(profile.youtubeLinked),
    youtubeChannelTitle: profile.youtubeChannelTitle ?? null,
    transcriptionConsentGranted: Boolean(profile.transcriptionConsentGranted),
    createdAt: profile.createdAt || '',
    planTier: profile.planTier,
    planExpiresAt: profile.planExpiresAt ?? null,
    proAiAvailable: Boolean(profile.proAiAvailable),
  };
}

export function saveOfflineSession(profile: MeProfile, nowMs = Date.now()): void {
  if (typeof window === 'undefined' || !isValidMeProfilePayload(profile)) {
    return;
  }
  // F-67: le sessioni ospite effimere 24h non vengono mai salvate in localStorage (evita resurrezione offline)
  if (profile.isGuest) {
    clearOfflineSession();
    return;
  }
  try {
    const record: StoredOfflineSession = {
      version: 1,
      cachedAt: nowMs,
      profile: sanitizeProfileForOfflineCache(profile),
    };
    window.localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify(record));
  } catch {
    // Ignora errori di quota o modalità privata restrittiva
  }
}

export function loadValidOfflineSession(nowMs = Date.now()): MeProfile | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(OFFLINE_SESSION_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredOfflineSession> | null;
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.cachedAt !== 'number' ||
      !Number.isFinite(parsed.cachedAt) ||
      !isValidMeProfilePayload(parsed.profile) ||
      parsed.profile.isGuest === true
    ) {
      clearOfflineSession();
      return null;
    }
    const ageMs = nowMs - parsed.cachedAt;
    if (ageMs < -60_000 || ageMs > OFFLINE_SESSION_MAX_AGE_MS) {
      clearOfflineSession();
      return null;
    }
    return parsed.profile;
  } catch {
    clearOfflineSession();
    return null;
  }
}

export function clearOfflineSession(): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.removeItem(OFFLINE_SESSION_KEY);
  } catch {
    // Ignora errori storage
  }
}

/**
 * Distingue un server irraggiungibile (rete spenta, timeout, 502/503/504, captive portal non-JSON)
 * da una sessione esplicitamente rifiutata dal server (401/403).
 */
export function isServerUnreachableError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504;
  }
  return true;
}

export function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export const TOC_HASH_STORAGE_PREFIX = 'ancora_toc_hash:';

/**
 * Rimuove tutte le chiavi cache degli hash indice di uno specifico utente (F-163, NF-03).
 * Raccoglie prima le chiavi in un array per non saltarne durante la mutazione di localStorage.
 */
export function clearTocHashCacheForUser(userId: string): void {
  if (!userId || typeof window === 'undefined') {
    return;
  }
  try {
    const prefix = `${TOC_HASH_STORAGE_PREFIX}${userId}:`;
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(prefix)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignora errori storage in modalità privata o quota esaurita
  }
}

/**
 * Valida il percorso di ritorno salvato in location.state.from dopo login, bloccando open redirect.
 */
export function resolveSafeReturnTo(state: unknown, fallback = '/library'): string {
  if (state && typeof state === 'object' && 'from' in state) {
    const raw = (state as { from?: unknown }).from;
    if (
      typeof raw === 'string' &&
      raw.startsWith('/') &&
      !raw.startsWith('//') &&
      !raw.startsWith('/login') &&
      !raw.startsWith('/register') &&
      !raw.startsWith('/demo')
    ) {
      return raw;
    }
  }
  return fallback;
}
