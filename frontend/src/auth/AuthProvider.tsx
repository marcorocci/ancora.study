import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { LoadingState } from '../components/ui/ScreenStates';
import { useI18n, type Locale } from '../i18n/I18nProvider';
import { ApiError, apiDownloadBlob, apiFetch } from '../lib/api';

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
  const [user, setUser] = useState<MeProfile | null>(initialUser ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(initialUser === undefined);

  const applyProfile = useCallback(
    (profile: MeProfile | null) => {
      setUser(profile);
      if (profile && (profile.locale === 'it' || profile.locale === 'en')) {
        setLocale(profile.locale);
      }
    },
    [setLocale]
  );

  const refreshUser = useCallback(async (): Promise<MeProfile | null> => {
    try {
      const profile = await apiFetch<MeProfile>('/api/v1/me');
      applyProfile(profile);
      return profile;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setUser(null);
        return null;
      }
      setUser(null);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [applyProfile]);

  useEffect(() => {
    if (initialUser !== undefined) {
      return;
    }
    void refreshUser();
  }, [initialUser, refreshUser]);

  // NF-25: attiva in background la sincronizzazione automatica IndexedDB al ritorno della rete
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
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [user?.id]);

  const register = useCallback(
    async (payload: RegisterPayload) => {
      const profile = await apiFetch<MeProfile>('/api/v1/auth/register', {
        method: 'POST',
        json: payload,
      });
      applyProfile(profile);
      return profile;
    },
    [applyProfile]
  );

  const login = useCallback(
    async (payload: LoginPayload) => {
      const profile = await apiFetch<MeProfile>('/api/v1/auth/login', {
        method: 'POST',
        json: payload,
      });
      applyProfile(profile);
      return profile;
    },
    [applyProfile]
  );

  const logout = useCallback(async () => {
    await apiFetch<void>('/api/v1/auth/logout', { method: 'POST' });
    setUser(null);
  }, []);

  const deleteAccount = useCallback(async () => {
    await apiFetch<void>('/api/v1/me', { method: 'DELETE' });
    setUser(null);
  }, []);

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
      refreshUser,
      register,
      login,
      logout,
      deleteAccount,
      exportData,
    }),
    [user, isLoading, refreshUser, register, login, logout, deleteAccount, exportData]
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
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  return <Outlet />;
}

export function RedirectIfAuthenticated() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="p-6 max-w-[400px] mx-auto">
        <LoadingState />
      </div>
    );
  }

  if (user) {
    return <Navigate to="/library" replace />;
  }

  return <Outlet />;
}
