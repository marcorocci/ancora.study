import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import { isValidMeProfilePayload, loadValidOfflineSession, saveOfflineSession } from '../lib/offlineSession';
import { ThemeProvider } from '../theme/ThemeProvider';

const VERIFIED_NEW_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000101',
  email: 'elena.github@esempio.it',
  displayName: 'Elena Bianchi',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 0,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: false,
  googleLinked: false,
  githubLinked: true,
  createdAt: '2026-12-13T09:00:00Z',
};

function renderRealApp(initialPath: string, initialUser: MeProfile | null, strict = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={initialUser}>
            <MemoryRouter initialEntries={[initialPath]}>
              <AppRoutes />
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

describe('P0 Beta chiusa — OAuth Google+GitHub, Onboarding, Copertina->Lettore e Funnel Admin', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('ancora.locale', 'it');
    document.cookie = 'XSRF-TOKEN=test-csrf-p0';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_09_socialButtonsRenderAboveForm_guidedBySystemStatus_andDecodeOAuthErrors', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/system/status')) {
        return new Response(
          JSON.stringify({ googleOAuthEnabled: true, githubOAuthEnabled: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(null, { status: 204 });
    });

    renderRealApp('/login?oauthError=github-email-unverified&provider=github', null);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/users\.noreply\.github\.com/i);

    const googleBtn = await screen.findByTestId('oauth-google-btn');
    const githubBtn = await screen.findByTestId('oauth-github-btn');
    const emailInput = screen.getByLabelText('Email');

    // I pulsanti social precedono il campo email nel DOM
    expect(googleBtn.compareDocumentPosition(emailInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(githubBtn.compareDocumentPosition(emailInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('F_09_socialButtonsHideWhenDisabledInSystemStatus_andFallbackSafelyOn204', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ googleOAuthEnabled: false, githubOAuthEnabled: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const { unmount } = renderRealApp('/login', null);
    await waitFor(() => {
      expect(screen.queryByTestId('oauth-providers-group')).not.toBeInTheDocument();
    });
    unmount();

    // Ripiego sicuro su risposta 204: Google visibile, GitHub nascosto
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    renderRealApp('/login', null);
    expect(await screen.findByTestId('oauth-google-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('oauth-github-btn')).not.toBeInTheDocument();
  });

  it('F_09_F_64_completeGitHubSignup_andRegister_landOnWelcomeWithoutRedirectRace', async () => {
    let currentUser: MeProfile | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/github/pending')) {
        return new Response(
          JSON.stringify({ pending: true, email: 'elena.github@esempio.it', displayName: 'Elena' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/auth/github/complete')) {
        currentUser = VERIFIED_NEW_USER;
        return new Response(JSON.stringify(VERIFIED_NEW_USER), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/me')) {
        return currentUser
          ? new Response(JSON.stringify(currentUser), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          : new Response(null, { status: 401 });
      }
      return new Response(null, { status: 204 });
    });

    const user = userEvent.setup();
    renderRealApp('/register/complete-github', null);

    expect(await screen.findByText(/elena\.github@esempio\.it/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /almeno 14 anni/i }));
    await user.click(screen.getByRole('checkbox', { name: /termini d'uso/i }));
    await user.click(screen.getByRole('button', { name: 'Completa e inizia' }));

    expect(await screen.findByTestId('onboarding-root')).toBeInTheDocument();
  });

  it('F_64_onboardingFileSelectionHandsOffOnceInStrictMode_andOpensLibrarySheet', async () => {
    let uploadCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/v1/me/onboarding') && method === 'PUT') {
        return new Response(JSON.stringify({ ...VERIFIED_NEW_USER, onboardingCompleted: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify({ ...VERIFIED_NEW_USER, onboardingCompleted: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/uploads') && method === 'POST') {
        uploadCalls += 1;
        return new Response(
          JSON.stringify({
            status: 400,
            code: 'unsupported-format',
            detail: 'Formato di test controllato',
          }),
          { status: 400, headers: { 'Content-Type': 'application/problem+json' } }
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
    renderRealApp('/welcome', VERIFIED_NEW_USER, true);

    const fileInput = await screen.findByTestId('onboarding-file-input');
    const pdfFile = new File(['%PDF-1.4 test'], 'appunti.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, pdfFile);

    // Il foglio Aggiungi si apre subito in Libreria mostrando l'esito dell'upload (e 1 sola volta in StrictMode)
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Formato di test controllato')).toBeInTheDocument();
    });
    expect(uploadCalls).toBe(1);
  });

  it('F_64_onboardingUnverifiedShowsAlertAndCallsResend', async () => {
    let resendCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/verify/resend') && init?.method === 'POST') {
        resendCalls += 1;
        return new Response(null, { status: 204 });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const user = userEvent.setup();
    renderRealApp('/welcome', { ...VERIFIED_NEW_USER, emailVerified: false });

    expect(await screen.findByTestId('onboarding-unverified-alert')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-choose-file-button')).toBeDisabled();

    await user.click(screen.getByTestId('onboarding-resend-email-btn'));
    await waitFor(() => {
      expect(resendCalls).toBe(1);
      expect(screen.getByTestId('onboarding-resend-email-btn')).toBeDisabled();
    });
  });

  it('F_65_libraryCardOpensReaderForReady_detailForProcessingFailed_andProfileShowsGitHub', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/documents')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'doc-ready',
                title: 'Libro Pronto',
                author: 'Autore',
                language: 'it',
                originalFormat: 'pdf',
                renderKind: 'pdf',
                sizeBytes: 1000,
                pageCount: 10,
                status: 'ready',
                error: null,
                hasCover: false,
                progress: 0.2,
                tags: [],
                lastOpenedAt: null,
                createdAt: '2026-12-13T09:00:00Z',
              },
              {
                id: 'doc-proc',
                title: 'Libro In Coda',
                author: null,
                language: 'it',
                originalFormat: 'pdf',
                renderKind: 'pdf',
                sizeBytes: 1000,
                pageCount: null,
                status: 'processing',
                error: null,
                hasCover: false,
                progress: 0,
                tags: [],
                lastOpenedAt: null,
                createdAt: '2026-12-13T09:01:00Z',
              },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/tags') || url.includes('/api/v1/projects')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderRealApp('/library', { ...VERIFIED_NEW_USER, onboardingCompleted: true });

    const readyCard = await screen.findByTestId('library-card-open-doc-ready');
    expect(readyCard).toHaveAttribute('href', '/read/doc-ready');
    expect(screen.getByTestId('library-details-link-doc-ready')).toHaveAttribute(
      'href',
      '/documents/doc-ready'
    );

    const procCard = screen.getByTestId('library-card-open-doc-proc');
    expect(procCard).toHaveAttribute('href', '/documents/doc-proc');

    // Profilo offline vecchio senza githubLinked resta valido (ADR 0013 §3)
    const legacyProfile = { ...VERIFIED_NEW_USER };
    delete legacyProfile.githubLinked;
    expect(isValidMeProfilePayload(legacyProfile)).toBe(true);
    saveOfflineSession(legacyProfile);
    expect(loadValidOfflineSession()?.githubLinked).toBe(false);
  });

  it('F_95_adminOverviewRendersActivationFunnelMetrics', async () => {
    const adminUser: MeProfile = {
      ...VERIFIED_NEW_USER,
      role: 'admin',
      onboardingCompleted: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/admin/metrics')) {
        return new Response(
          JSON.stringify({
            totalUsers: 12,
            activeUsersLast7Days: 8,
            retention7dPercent: 50,
            dailyReviewsPerActiveUser: 11,
            documentsWithHighlightPercent: 60,
            onboardingCompletedPercent: 80,
            failedProcessingPercent: 0,
            openBlockingFeedbackCount: 0,
            openFeedbackCount: 0,
            failedJobsCount: 0,
            openTakedownsCount: 0,
            activationFunnel: {
              windowDays: 30,
              registeredCount: 10,
              emailVerifiedCount: 9,
              firstDocumentCount: 7,
              firstHighlightCount: 5,
              firstCardCount: 4,
              firstReviewCount: 3,
              mature48hCohortCount: 8,
              activatedWithin48hCount: 5,
              activation48hPercent: 62.5,
              mature7dCohortCount: 6,
              retainedDay7Count: 3,
              retentionDay7Percent: 50.0,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    renderRealApp('/admin', adminUser);

    expect(await screen.findByTestId('admin-activation-funnel')).toBeInTheDocument();
    expect(screen.getByTestId('admin-funnel-activation-48h')).toHaveTextContent('62.5%');
    expect(screen.getByTestId('admin-funnel-retention-7d')).toHaveTextContent('50%');
    expect(screen.getByText('5 su 8 nella coorte matura')).toBeInTheDocument();
  });
});
