import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { I18nProvider } from '../i18n/I18nProvider';
import {
  clearOfflineSession,
  loadValidOfflineSession,
  OFFLINE_SESSION_MAX_AGE_MS,
  saveOfflineSession,
} from '../lib/offlineSession';
import {
  clearAllOfflineCachesForTest,
  getPendingOutboxCount,
  saveHighlightOfflineFirst,
} from '../lib/offlineSync';
import { ThemeProvider } from '../theme/ThemeProvider';
import { AuthProvider, type MeProfile, useAuth } from './AuthProvider';

const TEST_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000001401',
  email: 'offline@ancora.study',
  displayName: 'Giulia Offline',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 2048,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-28T00:00:00Z',
};

function renderBootApp(route = '/library') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider initialPreference="light">
        <I18nProvider initialLocale="it">
          <AuthProvider>
            <MemoryRouter initialEntries={[route]}>
              <AppRoutes />
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 14A — Bootstrap Autenticazione Offline, Fail-Closed e Pulizia Logout/Eliminazione', () => {
  beforeEach(async () => {
    clearOfflineSession();
    await clearAllOfflineCachesForTest();
    document.cookie = 'XSRF-TOKEN=auth-14a-csrf';
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearOfflineSession();
  });

  it('F_141_bootsIntoAppOfflineWhenCachedSessionIsWithin30DaysAndRedirectsWhenExpired', async () => {
    saveOfflineSession(TEST_USER);
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });

    const { unmount } = renderBootApp('/library');
    expect(await screen.findByRole('heading', { level: 1, name: 'Libreria' })).toBeInTheDocument();
    unmount();

    // Sessione scaduta (> 30 giorni): blocca l'avvio offline e rimanda a /login
    saveOfflineSession(TEST_USER, Date.now() - OFFLINE_SESSION_MAX_AGE_MS - 60_000);
    renderBootApp('/library');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Accedi al tuo account' })
    ).toBeInTheDocument();
    expect(loadValidOfflineSession()).toBeNull();
  });

  it('F_144_failClosedOn401And403ClearsOnlyOfflineSessionAndPreservesOutbox', async () => {
    saveOfflineSession(TEST_USER);
    // Accoda una sottolineatura pendente in outbox mentre offline
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    await saveHighlightOfflineFirst({
      userId: TEST_USER.id,
      documentId: 'doc-outbox-1',
      color: 'yellow',
      locator: { kind: 'pdf', page: 3, quote: { prefix: '', exact: 'Sottolineatura preziosa', suffix: '' } },
      quote: 'Sottolineatura preziosa da non perdere su 401',
    });
    expect(await getPendingOutboxCount(TEST_USER.id)).toBe(1);

    // Torna online ma il server risponde 401
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ title: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const { unmount } = renderBootApp('/library');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Accedi al tuo account' })
    ).toBeInTheDocument();
    expect(loadValidOfflineSession()).toBeNull();
    // Invariante 5: l'outbox NON è stato svuotato su 401
    expect(await getPendingOutboxCount(TEST_USER.id)).toBe(1);
    unmount();

    // Stesso comportamento su 403
    saveOfflineSession(TEST_USER);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ title: 'Forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    renderBootApp('/library');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Accedi al tuo account' })
    ).toBeInTheDocument();
    expect(loadValidOfflineSession()).toBeNull();
    expect(await getPendingOutboxCount(TEST_USER.id)).toBe(1);
  });

  it('F_141_fallsBackToCachedSessionOn503CaptivePortalHtmlAndAbortTimeout', async () => {
    const scenarios: Array<{ label: string; mock: () => Promise<Response> }> = [
      {
        label: 'HTTP 503',
        mock: async () => new Response('Service Unavailable', { status: 503 }),
      },
      {
        label: 'Captive portal 200 HTML',
        mock: async () =>
          new Response('<html><body>Accedi al Wi-Fi del treno</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          }),
      },
      {
        label: 'Timeout AbortError',
        mock: async () => {
          throw new DOMException('The operation was aborted', 'AbortError');
        },
      },
    ];

    for (const sc of scenarios) {
      saveOfflineSession(TEST_USER);
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/v1/me')) {
          return sc.mock();
        }
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      });

      const { unmount } = renderBootApp('/library');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Libreria' }),
        `Scenario ${sc.label} dovrebbe avviare in sessione offline`
      ).toBeInTheDocument();
      unmount();
    }
  });

  it('F_04_F_144_logoutClearsSessionKeepingOutboxWhileDeleteAccountPurgesEverything', async () => {
    saveOfflineSession(TEST_USER);
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    await saveHighlightOfflineFirst({
      userId: TEST_USER.id,
      documentId: 'doc-keep-1',
      color: 'green',
      locator: { kind: 'pdf', page: 5, quote: { prefix: '', exact: 'Resta in outbox', suffix: '' } },
      quote: 'Resta in outbox dopo Esci',
    });
    expect(await getPendingOutboxCount(TEST_USER.id)).toBe(1);

    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/logout')) {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/v1/me') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify(TEST_USER), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });

    let auth: ReturnType<typeof useAuth> | null = null;
    function Probe() {
      auth = useAuth();
      return <span data-testid="auth-email">{auth.user?.email ?? 'ospite'}</span>;
    }

    const client = new QueryClient();
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={TEST_USER}>
            <Probe />
          </AuthProvider>
        </I18nProvider>
      </QueryClientProvider>
    );

    // 1. Logout: invalida subito la sessione offline ma mantiene intatto l'outbox
    await act(async () => {
      await auth!.logout();
    });
    expect(screen.getByTestId('auth-email')).toHaveTextContent('ospite');
    expect(loadValidOfflineSession()).toBeNull();
    expect(await getPendingOutboxCount(TEST_USER.id)).toBe(1);
    unmount();

    // 2. Eliminazione account (F-04): purga anche outbox e archivio offline
    saveOfflineSession(TEST_USER);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={TEST_USER}>
            <Probe />
          </AuthProvider>
        </I18nProvider>
      </QueryClientProvider>
    );

    await act(async () => {
      await auth!.deleteAccount();
    });
    await waitFor(async () => {
      expect(await getPendingOutboxCount(TEST_USER.id)).toBe(0);
    });
    expect(loadValidOfflineSession()).toBeNull();
  });
});
