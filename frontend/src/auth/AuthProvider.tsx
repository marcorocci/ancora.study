import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { LoadingState } from '../components/ui/ScreenStates';
import { useI18n, type Locale } from '../i18n/I18nProvider';
import { ApiError, apiDownloadBlob, apiFetch } from '../lib/api';
import {
  AUTH_BOOTSTRAP_TIMEOUT_MS,
  clearOfflineSession,
  clearTocHashCacheForUser,
  isOfflineNow,
  isServerUnreachableError,
  isValidMeProfilePayload,
  loadValidOfflineSession,
  resolveSafeReturnTo,
  saveOfflineSession,
} from '../lib/offlineSession';

export interface MeProfile {
  id: string;
  email: string;
  displayName: string | null;
  emailVerified: boolean;
  locale: string;
  role: string;
  plan: string;
  storageUsedBytes: number;
  storageQuotaBytes: number;
  videoUsedBytes: number;
  videoQuotaBytes: number;
  onboardingCompleted: boolean;
  googleLinked: boolean;
  githubLinked?: boolean;
  youtubeLinked?: boolean;
  youtubeChannelTitle?: string | null;
  transcriptionConsentGranted?: boolean;
  createdAt: string;
  planTier?: 'free' | 'pro_monthly' | 'pro_annual' | 'session_pass_90d' | 'admin_comp';
  planExpiresAt?: string | null;
  proAiAvailable?: boolean;
}

export interface RegisterPayload {
  email: string;
  password: string;
  ageConfirmed: boolean;
  termsAccepted: boolean;
  locale: Locale;
}

export interface LoginPayload {
  email: string;
  password: string;
}

interface AuthContextValue {
  user: MeProfile | null;
  isLoading: boolean;
  isOfflineSession: boolean;
  refreshUser: () => Promise<MeProfile | null>;
  register: (payload: RegisterPayload) => Promise<MeProfile>;
  login: (payload: LoginPayload) => Promise<MeProfile>;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  exportData: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  initialUser,
}: {
  children: ReactNode;
  initialUser?: MeProfile | null;
}) {
  const { setLocale } = useI18n();
  const queryClient = useQueryClient();
  const [user, setUserState] = useState<MeProfile | null>(initialUser ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(initialUser === undefined);
  const [isOfflineSession, setIsOfflineSession] = useState<boolean>(false);
  const currentUserIdRef = useRef<string | null>(initialUser?.id ?? null);
  const authEpochRef = useRef<number>(0);

  // Isolamento tra utenti sullo stesso dispositivo (NF-03): a ogni cambio di identità
  // si svuotano le cache in memoria prima che le pagine del nuovo utente le leggano.
  const setUser = useCallback(
    (next: MeProfile | null) => {
      const nextId = next?.id ?? null;
      if (currentUserIdRef.current !== nextId) {
        currentUserIdRef.current = nextId;
        queryClient.clear();
        void import('../lib/aiApi').then((mod) => mod.clearClientTranslationCache());
      }
      setUserState(next);
    },
    [queryClient]
  );

  const applyProfile = useCallback(
    (profile: MeProfile | null) => {
      setUser(profile);
      if (profile && (profile.locale === 'it' || profile.locale === 'en')) {
        setLocale(profile.locale);
      }
    },
    [setLocale, setUser]
  );

  const refreshUser = useCallback(async (): Promise<MeProfile | null> => {
    const epoch = ++authEpochRef.current;

    if (isOfflineNow()) {
      const cached = loadValidOfflineSession();
      if (epoch !== authEpochRef.current) {
        return null;
      }
      if (cached) {
        setIsOfflineSession(true);
        applyProfile(cached);
        setIsLoading(false);
        return cached;
      }
      setIsOfflineSession(false);
      setUser(null);
      setIsLoading(false);
      return null;
    }

    try {
      const profile = await apiFetch<MeProfile>('/api/v1/me', {
        timeoutMs: AUTH_BOOTSTRAP_TIMEOUT_MS,
      });
      if (epoch !== authEpochRef.current) {
        return null;
      }
      if (!isValidMeProfilePayload(profile)) {
        // Risposta non-JSON o captive portal (200 HTML): server irraggiungibile, prova sessione offline valida
        const cached = loadValidOfflineSession();
        if (cached) {
          setIsOfflineSession(true);
          applyProfile(cached);
          return cached;
        }
        setIsOfflineSession(false);
        setUser(null);
        return null;
      }
      saveOfflineSession(profile);
      setIsOfflineSession(false);
      applyProfile(profile);
      return profile;
    } catch (err) {
      if (epoch !== authEpochRef.current) {
        return null;
      }
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        // Fail-closed: cancella SOLO la sessione offline, mai l'outbox delle modifiche (F-144)
        clearOfflineSession();
        setIsOfflineSession(false);
        setUser(null);
        return null;
      }
      if (isServerUnreachableError(err)) {
        const cached = loadValidOfflineSession();
        if (cached) {
          setIsOfflineSession(true);
          applyProfile(cached);
          return cached;
        }
      }
      setIsOfflineSession(false);
      setUser(null);
      return null;
    } finally {
      if (epoch === authEpochRef.current) {
        setIsLoading(false);
      }
    }
  }, [applyProfile, setUser]);

  useEffect(() => {
    if (initialUser !== undefined) {
      return;
    }
    void refreshUser();
  }, [initialUser, refreshUser]);

  // Al ritorno della rete rivalida la sessione offline contro il server (fail-closed su 401/403)
  useEffect(() => {
    if (initialUser !== undefined || typeof window === 'undefined') {
      return;
    }
    const handleOnline = () => {
      void refreshUser();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [initialUser, refreshUser]);

  // NF-25 & F-141: attiva auto-sync IndexedDB e rimette in cache i chunk dei lettori dopo ogni rilascio
  useEffect(() => {
    const uid = user?.id ?? null;
    if (!uid) {
      return;
    }
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import('../lib/offlineSync').then((mod) => {
      if (!cancelled) {
        stop = mod.startOfflineAutoSync(uid);
      }
    });
    if (!isOfflineNow() && !isOfflineSession) {
      void import('../lib/offlineContentStore')
        .then((mod) => {
          if (!cancelled) {
            return mod.warmReaderChunksIfNeeded(uid);
          }
          return undefined;
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [isOfflineSession, user?.id]);

  const register = useCallback(
    async (payload: RegisterPayload) => {
      authEpochRef.current += 1;
      const profile = await apiFetch<MeProfile>('/api/v1/auth/register', {
        method: 'POST',
        json: payload,
      });
      saveOfflineSession(profile);
      setIsOfflineSession(false);
      applyProfile(profile);
      return profile;
    },
    [applyProfile]
  );

  const login = useCallback(
    async (payload: LoginPayload) => {
      authEpochRef.current += 1;
      const profile = await apiFetch<MeProfile>('/api/v1/auth/login', {
        method: 'POST',
        json: payload,
      });
      saveOfflineSession(profile);
      setIsOfflineSession(false);
      applyProfile(profile);
      return profile;
    },
    [applyProfile]
  );

  const logout = useCallback(async () => {
    authEpochRef.current += 1;
    const uid = currentUserIdRef.current;
    clearOfflineSession();
    if (uid) {
      clearTocHashCacheForUser(uid);
    }
    setIsOfflineSession(false);
    try {
      await apiFetch<void>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
    }
  }, [setUser]);

  const deleteAccount = useCallback(async () => {
    authEpochRef.current += 1;
    const uid = currentUserIdRef.current;
    await apiFetch<void>('/api/v1/me', { method: 'DELETE' });
    clearOfflineSession();
    if (uid) {
      clearTocHashCacheForUser(uid);
    }
    setIsOfflineSession(false);
    if (uid) {
      try {
        const mod = await import('../lib/offlineContentStore');
        await mod.purgeAllOfflineDataForUser(uid);
      } catch {
        // Non blocca la chiusura dell'account se lo storage del browser non è disponibile
      }
    }
    setUser(null);
  }, [setUser]);

  const exportData = useCallback(async () => {
    const blob = await apiDownloadBlob('/api/v1/me/export', 'POST');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ancora-export.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, []);

  const value = useMemo(
    () => ({
      user,
      isLoading,
      isOfflineSession,
      refreshUser,
      register,
      login,
      logout,
      deleteAccount,
      exportData,
    }),
    [user, isLoading, isOfflineSession, refreshUser, register, login, logout, deleteAccount, exportData]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function RequireAuth() {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="p-6 max-w-[680px] mx-auto">
        <LoadingState />
      </div>
    );
  }

  if (!user) {
    return (
      <Navigate
        to="/login"
        state={{ from: `${location.pathname}${location.search}` }}
        replace
      />
    );
  }

  return <Outlet />;
}

export function RedirectIfAuthenticated() {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="p-6 max-w-[400px] mx-auto">
        <LoadingState />
      </div>
    );
  }

  if (user) {
    return <Navigate to={resolveSafeReturnTo(location.state, '/')} replace />;
  }

  return <Outlet />;
}
