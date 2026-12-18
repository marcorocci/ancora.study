import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import {
  clearOfflineSession,
  loadValidOfflineSession,
  resolveSafeReturnTo,
  saveOfflineSession,
} from '../lib/offlineSession';
import { ThemeProvider } from '../theme/ThemeProvider';

const GUEST_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000009901',
  email: 'guest-demo-123@guest.ancora.invalid',
  displayName: 'Ospite demo',
  emailVerified: false,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 0,
  storageQuotaBytes: 0,
  videoUsedBytes: 0,
  videoQuotaBytes: 0,
  onboardingCompleted: true,
  googleLinked: false,
  githubLinked: false,
  isGuest: true,
  guestExpiresAt: new Date(Date.now() + 23 * 3_600_000).toISOString(),
  createdAt: '2026-12-18T10:00:00Z',
};

const REAL_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000009902',
  email: 'marco.studente@esempio.it',
  displayName: 'Marco Studente',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 1024,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: true,
  githubLinked: false,
  isGuest: false,
  guestExpiresAt: null,
  createdAt: '2026-12-10T10:00:00Z',
};

const ADMIN_USER: MeProfile = {
  ...REAL_USER,
  id: '00000000-0000-0000-0000-000000009903',
  email: 'admin@ancora.study',
  displayName: 'Admin Ancora',
  role: 'admin',
};

function LocationProbe() {
  const loc = useLocation();
  return (
    <div
      data-testid="location-probe"
      data-pathname={loc.pathname}
      data-state={JSON.stringify(loc.state)}
    />
  );
}

function renderRealApp(
  initialPath: string,
  initialUser: MeProfile | null,
  initialLocale?: 'it' | 'en'
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider initialPreference="light">
        <I18nProvider initialLocale={initialLocale}>
          <AuthProvider initialUser={initialUser}>
            <MemoryRouter initialEntries={[initialPath]}>
              <LocationProbe />
              <AppRoutes />
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('F-67 Sandbox Demo Ospite — DemoPage, GuestBanner, Guardie UX, Offline & Admin', () => {
  beforeEach(() => {
    localStorage.clear();
    clearOfflineSession();
    localStorage.setItem('ancora.locale', 'it');
    document.cookie = 'XSRF-TOKEN=guest-demo-csrf';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearOfflineSession();
  });

  it('offlineSession_neverSavesOrLoadsGuest_andExcludesDemoFromReturnTo', () => {
    saveOfflineSession(GUEST_USER);
    expect(loadValidOfflineSession()).toBeNull();

    // Anche in caso di manomissione manuale del localStorage, loadValidOfflineSession rifiuta un ospite
    localStorage.setItem(
      'ancora.offline.session.v1',
      JSON.stringify({ user: GUEST_USER, savedAt: Date.now() })
    );
    expect(loadValidOfflineSession()).toBeNull();

    expect(resolveSafeReturnTo({ from: '/demo' })).toBe('/library');
    expect(resolveSafeReturnTo({ from: '/demo?lang=en' })).toBe('/library');
    expect(resolveSafeReturnTo({ from: '/library?q=test' })).toBe('/library?q=test');
  });

  it('demoPage_rendersAnonymousEnglishViaQueryParam_andLaunchesGuestToReader', async () => {
    let guestLaunched = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/v1/system/status')) {
        return new Response(
          JSON.stringify({
            googleOAuthEnabled: true,
            githubOAuthEnabled: true,
            guestDemoEnabled: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/auth/guest') && method === 'POST') {
        guestLaunched = true;
        return new Response(
          JSON.stringify({
            profile: { ...GUEST_USER, locale: 'en' },
            sampleDocumentId: 'doc-sample-en-1',
            reused: false,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/me')) {
        return guestLaunched
          ? new Response(JSON.stringify({ ...GUEST_USER, locale: 'en' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          : new Response(null, { status: 401 });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const user = userEvent.setup();
    renderRealApp('/demo?lang=en', null);

    expect(
      await screen.findByRole('heading', { level: 1, name: /Try Ancora right now/i }, { timeout: 8000 })
    ).toBeInTheDocument();

    await user.click(screen.getByTestId('demo-launch-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveAttribute(
        'data-pathname',
        '/read/doc-sample-en-1'
      );
    });
  });

  it('demoPage_handlesAlreadyGuest_alreadySignedInRealUser_andDisabledState', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/system/status')) {
        return new Response(JSON.stringify({ guestDemoEnabled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    // 1. Disabilitata per anonimo -> CTA crea account gratuito
    const r1 = renderRealApp('/demo', null, 'it');
    expect(await screen.findByTestId('demo-disabled-state')).toBeInTheDocument();
    expect(screen.queryByTestId('demo-launch-button')).not.toBeInTheDocument();
    r1.unmount();

    // 2. Utente reale già autenticato -> nessuna chiamata POST /auth/guest, mostra CTA Libreria + Guida
    const r2 = renderRealApp('/demo', REAL_USER, 'it');
    expect(await screen.findByTestId('demo-already-signed-in')).toBeInTheDocument();
    expect(screen.getByText(/Marco Studente/)).toBeInTheDocument();
    r2.unmount();

    // 3. Ospite già attivo -> mostra pulsante Riprendi demo + Crea account
    renderRealApp('/demo', GUEST_USER, 'it');
    expect(await screen.findByTestId('demo-already-guest')).toBeInTheDocument();
    expect(screen.getByTestId('demo-resume-btn')).toBeInTheDocument();
  });

  it('guestBanner_createAccountRedirectsToRegisterWithNullState_andNoVerifyBannerAppears', async () => {
    let logoutCalled = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/v1/auth/logout') && method === 'POST') {
        logoutCalled = true;
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/v1/system/status')) {
        return new Response(
          JSON.stringify({
            googleOAuthEnabled: true,
            githubOAuthEnabled: true,
            guestDemoEnabled: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/documents')) {
        return new Response(JSON.stringify({ items: [], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/tags') || url.includes('/api/v1/projects')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const user = userEvent.setup();
    renderRealApp('/library', GUEST_USER, 'it');

    expect(await screen.findByTestId('guest-demo-banner')).toBeInTheDocument();
    // Nessun banner "verifica email" e nessun pulsante Nuovo Progetto per l'ospite
    expect(screen.queryByTestId('verify-email-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('library-header-new-project')).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-projects-section')).not.toBeInTheDocument();

    // Apre il foglio "+" -> mostra avviso upload disattivato per ospiti (niente file input o avviso email non verificata)
    await user.click(screen.getByRole('button', { name: /Aggiungi/i }));
    expect(await screen.findByTestId('library-guest-upload-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('library-file-input')).not.toBeInTheDocument();

    // Chiude il foglio modale prima di interagire con il GuestBanner esterno (Radix blocca pointer-events sul body)
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId('library-guest-upload-notice')).not.toBeInTheDocument();
    });

    // Clicca "Crea account" nel GuestBanner -> chiama logout e atterra pulito su /register con state null
    await user.click(screen.getByTestId('guest-banner-register-btn'));
    await waitFor(() => {
      expect(logoutCalled).toBe(true);
      expect(screen.getByTestId('location-probe')).toHaveAttribute('data-pathname', '/register');
      expect(screen.getByTestId('location-probe')).toHaveAttribute('data-state', 'null');
    });
  });

  it('profilePage_masksGuestEmail_avoidsNaNQuota_hidesByokAndShowsExitDemo', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/settings')) {
        return new Response(
          JSON.stringify({
            reminderPush: false,
            reminderEmail: false,
            aiResponseLanguage: 'ui',
            translateTo: 'it',
            defaultProvider: null,
            defaultModel: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderRealApp('/profile', GUEST_USER, 'it');

    expect(await screen.findByTestId('profile-guest-cta-card')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Ospite demo' })).toBeInTheDocument();
    // Mai mostrare l'email sintetica @guest.ancora.invalid né NaN%
    expect(document.body.textContent).not.toContain('@guest.ancora.invalid');
    expect(document.body.textContent).not.toContain('NaN');
    expect(screen.queryByTestId('profile-ai-key-openrouter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('profile-ai-usage-card')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Esci dalla demo/i })).toBeInTheDocument();
  });

  it('guestRestrictedPages_renderCleanCtaCards_andAdminShowsGuestDemoMetrics', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/admin/metrics')) {
        return new Response(
          JSON.stringify({
            retention7dPercent: 50,
            dailyReviewsPerActiveUser: 12,
            documentsWithHighlightPercent: 80,
            onboardingCompletedPercent: 85,
            failedProcessingPercent: 0,
            openBlockingFeedbackCount: 0,
            openFeedbackCount: 0,
            failedJobsCount: 0,
            openTakedownsCount: 0,
            proUsersCount: 2,
            sessionPassUsersCount: 1,
            monthlyProAiSpendUsd: 0.4,
            trialUsersCount: 3,
            todayTrialAiSpendUsd: 0.05,
            monthlyTrialAiSpendUsd: 0.25,
            guestDemoActiveCount: 7,
            guestDemoLaunchesLast30d: 42,
            guestDemoEngagedLast30d: 19,
            activationFunnel: {
              windowDays: 30,
              registeredCount: 10,
              emailVerifiedCount: 9,
              firstDocumentCount: 7,
              firstHighlightCount: 6,
              firstCardCount: 5,
              firstReviewCount: 4,
              mature48hCohortCount: 8,
              activatedWithin48hCount: 5,
              activation48hPercent: 62.5,
              mature7dCohortCount: 6,
              retainedDay7Count: 3,
              retentionDay7Percent: 50,
              sampleDocumentCount: 4,
              sampleEngagedCount: 2,
              sampleToOwnDocumentCount: 2,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/admin/')) {
        return new Response(JSON.stringify({ items: [], total: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const rBilling = renderRealApp('/billing', GUEST_USER, 'it');
    expect(await screen.findByTestId('billing-guest-blocked')).toBeInTheDocument();
    rBilling.unmount();

    const rShare = renderRealApp('/share-target', GUEST_USER, 'it');
    expect(await screen.findByTestId('share-guest-blocked')).toBeInTheDocument();
    rShare.unmount();

    const rExam = renderRealApp('/projects/00000000-0000-0000-0000-000000000099/exam', GUEST_USER, 'it');
    expect(await screen.findByTestId('exam-guest-blocked')).toBeInTheDocument();
    rExam.unmount();

    renderRealApp('/admin', ADMIN_USER, 'it');
    expect(await screen.findByTestId('admin-guest-demo-section')).toBeInTheDocument();
    expect(screen.getByTestId('admin-guest-demo-active')).toHaveTextContent('7');
    expect(screen.getByTestId('admin-guest-demo-launches')).toHaveTextContent('42');
    expect(screen.getByTestId('admin-guest-demo-engaged')).toHaveTextContent('19');
  });

  it('global401Handler_clearsGuestSessionWhenBackendReturnsGuestExpired', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify(GUEST_USER), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/documents')) {
        return new Response(
          JSON.stringify({
            status: 401,
            code: 'guest-session-expired',
            detail: 'La sessione demo temporanea è scaduta.',
          }),
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } }
        );
      }
      if (url.includes('/api/v1/system/status')) {
        return new Response(
          JSON.stringify({ googleOAuthEnabled: true, githubOAuthEnabled: true, guestDemoEnabled: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // Usa initialUser=undefined così AuthProvider registra il listener globale 401 come in produzione
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider>
              <MemoryRouter initialEntries={['/library']}>
                <LocationProbe />
                <AppRoutes />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    // Quando una chiamata autenticata dell'ospite riceve 401, l'handler globale azzera la sessione
    // e RequireAuth rimanda fuori dall'area autenticata
    await waitFor(() => {
      const path = screen.getByTestId('location-probe').getAttribute('data-pathname');
      expect(path === '/login' || path === '/demo').toBe(true);
    });
  });
});
