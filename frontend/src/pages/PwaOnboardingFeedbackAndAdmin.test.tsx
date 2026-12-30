import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import { ThemeProvider } from '../theme/ThemeProvider';
import AdminPage from './AdminPage';
import { PrivacyPage, TermsPage } from './LegalPages';
import OnboardingPage from './OnboardingPage';
import { ProfilePage } from './ProfilePage';
import ShareTargetPage from './ShareTargetPage';

const REGULAR_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000101',
  email: 'beta@ancora.study',
  displayName: 'Beta Tester',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 1024 * 1024,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: false,
  googleLinked: false,
  createdAt: '2026-11-19T08:00:00Z',
};

const ADMIN_USER: MeProfile = {
  ...REGULAR_USER,
  id: '00000000-0000-0000-0000-000000000001',
  email: 'admin@ancora.study',
  displayName: 'Admin Ancora',
  role: 'admin',
  onboardingCompleted: true,
};

function renderWithAppProviders(user: MeProfile, initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider initialPreference="light">
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={user}>
            <MemoryRouter initialEntries={[initialEntry]}>
              <Routes>
                <Route path="/welcome" element={<OnboardingPage />} />
                <Route path="/share-target" element={<ShareTargetPage />} />
                <Route path="/profile" element={<ProfilePage />} />
                <Route path="/admin" element={<AdminPage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route
                  path="/library"
                  element={<div data-testid="library-dest">Libreria destinazione</div>}
                />
                <Route
                  path="/documents/:id"
                  element={<div data-testid="doc-detail-dest">Dettaglio documento</div>}
                />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

function installMockShareIndexedDb(initialRecord: unknown) {
  let stored: unknown = initialRecord;
  const mockDb = {
    objectStoreNames: { contains: () => true },
    close: () => {},
    transaction: () => {
      const txObj: { oncomplete?: () => void; onerror?: () => void; objectStore: () => unknown } = {
        objectStore: () => ({
          get: () => {
            const req: { result?: unknown; onsuccess?: () => void } = { result: stored };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          delete: () => {
            stored = undefined;
            queueMicrotask(() => txObj.oncomplete?.());
          },
        }),
      };
      return txObj;
    },
  };
  const mockIndexedDb = {
    open: () => {
      const req: { result: unknown; onsuccess?: () => void; onerror?: () => void } = {
        result: mockDb,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };
  Object.defineProperty(globalThis, 'indexedDB', {
    value: mockIndexedDb,
    configurable: true,
    writable: true,
  });
  return () => {
    // @ts-expect-error cleanup mock indexedDB in jsdom
    delete globalThis.indexedDB;
  };
}

describe('Fase 8 — Primo avvio, Share Target PWA, Segnala un problema, Console Admin e Documenti Legali', () => {
  beforeEach(() => {
    localStorage.setItem('ancora.locale', 'it');
    document.cookie = 'XSRF-TOKEN=test-csrf';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_62_onboardingThreeStepsAndSkipPersistCompletion', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);

      if (url.endsWith('/api/v1/me/onboarding') && method === 'PUT') {
        return new Response(JSON.stringify({ onboardingCompleted: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify({ ...REGULAR_USER, onboardingCompleted: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderWithAppProviders(REGULAR_USER, '/welcome');

    expect(screen.getByTestId('onboarding-welcome-heading')).toHaveTextContent(
      'Benvenuto su Ancora, Beta'
    );
    expect(screen.getByText('1. Raccogli e sottolinea')).toBeInTheDocument();
    expect(screen.getByText('2. Capisci senza perdere il filo')).toBeInTheDocument();
    expect(screen.getByText('3. Ricorda nel tempo')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-sample-button')).toBeInTheDocument();

    await user.click(screen.getByTestId('onboarding-skip-button'));

    await waitFor(() => {
      expect(screen.getByTestId('library-dest')).toBeInTheDocument();
    });
    expect(calls.some((c) => c.startsWith('PUT ') && c.endsWith('/api/v1/me/onboarding'))).toBe(
      true
    );
  });

  it('F_61_shareTargetReadsSharedPdfFromIndexedDbAndUploadsToLibrary', async () => {
    const pdfBytes = new TextEncoder().encode('%PDF-1.4 shared pdf content').buffer;
    const cleanupIdb = installMockShareIndexedDb({
      fileRecord: {
        name: 'appunti-condivisi.pdf',
        type: 'application/pdf',
        bytes: pdfBytes,
      },
      receivedAt: Date.now(),
    });

    const uploadedUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      uploadedUrls.push(`${method} ${url}`);

      if (url.endsWith('/api/v1/uploads') && method === 'POST') {
        return new Response(
          JSON.stringify({
            uploadId: 'sess-1',
            partSizeBytes: 5 * 1024 * 1024,
            totalParts: 1,
            resumed: false,
            completedParts: [],
            remainingParts: [{ partNumber: 1, url: 'http://s3.local/part-1' }],
            expiresAt: '2026-11-19T12:00:00Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'http://s3.local/part-1' && method === 'PUT') {
        return new Response('', { status: 200, headers: { ETag: '"etag-1"' } });
      }
      if (url.endsWith('/api/v1/uploads/sess-1/complete') && method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'shared-doc-1',
            title: 'appunti-condivisi',
            author: null,
            format: 'pdf',
            sizeBytes: pdfBytes.byteLength,
            status: 'processing',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderWithAppProviders(REGULAR_USER, '/share-target?shared=1');

    await waitFor(() => {
      expect(screen.getByTestId('doc-detail-dest')).toBeInTheDocument();
    });
    expect(uploadedUrls).toContain('PUT http://s3.local/part-1');
    cleanupIdb();
  });

  it('F_63_profileReportProblemSubmitsCategoryBodyAndOptionalScreenshot', async () => {
    const user = userEvent.setup();
    let capturedFormData: FormData | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.endsWith('/api/v1/feedback') && method === 'POST') {
        capturedFormData = init?.body as FormData;
        return new Response(
          JSON.stringify({
            id: 'fb-101',
            category: 'blocking',
            status: 'new',
            hasScreenshot: true,
            createdAt: '2026-11-19T10:00:00Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/settings')) {
        return new Response(
          JSON.stringify({
            reminderPush: false,
            reminderEmail: false,
            defaultProvider: null,
            defaultModel: null,
            aiResponseLanguage: 'ui',
            translateTo: 'it',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/ai/keys')) {
        return new Response(
          JSON.stringify({ keys: [], defaultProvider: null, defaultModel: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/ai/usage')) {
        return new Response(
          JSON.stringify({ totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, byModel: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderWithAppProviders(REGULAR_USER, '/profile');

    await user.click(screen.getByTestId('profile-report-problem-button'));
    await user.click(screen.getByTestId('feedback-category-blocking'));
    await user.type(
      screen.getByTestId('feedback-body-input'),
      'La selezione salta su PDF scansionato'
    );

    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'schermata.png', {
      type: 'image/png',
    });
    await user.upload(screen.getByTestId('feedback-screenshot-input'), pngFile);

    await user.click(screen.getByTestId('feedback-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('profile-feedback-sent-banner')).toBeInTheDocument();
    });
    expect(capturedFormData).not.toBeNull();
    expect(capturedFormData!.get('category')).toBe('blocking');
    expect(capturedFormData!.get('body')).toBe('La selezione salta su PDF scansionato');
    expect((capturedFormData!.get('screenshot') as File).name).toBe('schermata.png');
  });

  it('F_90_to_F_94_nonAdminRedirectedAndAdminManagesMetricsUsersFeedbackJobsAndTakedowns', async () => {
    const user = userEvent.setup();

    // 1. Utente non-admin viene reindirizzato subito fuori da /admin
    const nonAdminView = renderWithAppProviders(REGULAR_USER, '/admin');
    expect(screen.getByTestId('library-dest')).toBeInTheDocument();
    nonAdminView.unmount();

    // 2. Admin vede metriche aggregate e opera su tutte le sezioni
    let userSuspended = false;
    let feedbackStatus: 'new' | 'in_progress' | 'closed' = 'new';
    let jobRetried = false;
    const takedowns: Array<{
      id: string;
      documentId: string;
      targetUserId: string;
      reporterEmail: string;
      reason: string;
      status: string;
      decision: string | null;
      decisionNote: string | null;
      contentHiddenAt: string | null;
      userNotifiedAt: string | null;
      createdAt: string;
      closedAt: string | null;
    }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.includes('/api/v1/admin/metrics')) {
        return new Response(
          JSON.stringify({
            totalUsers: 12,
            retention7dPercent: 50,
            dailyReviewsPerActiveUser: 14,
            documentsWithHighlightPercent: 62.5,
            onboardingCompletedPercent: 83.3,
            failedProcessingPercent: 0.8,
            openBlockingFeedbackCount: feedbackStatus === 'closed' ? 0 : 1,
            openFeedbackCount: feedbackStatus === 'closed' ? 0 : 1,
            failedJobsCount: jobRetried ? 0 : 1,
            openTakedownsCount: takedowns.filter((t) => !t.closedAt).length,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/admin/jobs')) {
        if (method === 'POST' && url.endsWith('/retry')) {
          jobRetried = true;
          return new Response(JSON.stringify({ id: 'job-1', status: 'queued' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            items: jobRetried
              ? []
              : [
                  {
                    id: 'job-1',
                    type: 'convert_document',
                    status: 'failed',
                    userId: REGULAR_USER.id,
                    documentId: '00000000-0000-0000-0000-000000000222',
                    documentFormat: 'docx',
                    attempts: 3,
                    maxAttempts: 3,
                    error: 'Pandoc timeout',
                    createdAt: '2026-11-19T09:00:00Z',
                    updatedAt: '2026-11-19T09:05:00Z',
                  },
                ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/admin/feedback')) {
        if (method === 'PATCH') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { status: typeof feedbackStatus };
          feedbackStatus = body.status;
          return new Response(
            JSON.stringify({
              id: 'fb-1',
              userId: REGULAR_USER.id,
              reporterEmail: REGULAR_USER.email,
              category: 'blocking',
              body: 'Errore su Android',
              hasScreenshot: true,
              page: '/library',
              platform: 'Android',
              status: feedbackStatus,
              createdAt: '2026-11-19T09:30:00Z',
              updatedAt: '2026-11-19T09:35:00Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'fb-1',
                userId: REGULAR_USER.id,
                reporterEmail: REGULAR_USER.email,
                category: 'blocking',
                body: 'Errore su Android',
                hasScreenshot: true,
                page: '/library',
                platform: 'Android',
                status: feedbackStatus,
                createdAt: '2026-11-19T09:30:00Z',
                updatedAt: '2026-11-19T09:35:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/admin/users')) {
        if (method === 'PATCH') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { status: string };
          userSuspended = body.status === 'suspended';
          return new Response(
            JSON.stringify({
              ...REGULAR_USER,
              status: userSuspended ? 'suspended' : 'active',
              lastActiveAt: '2026-11-19T09:00:00Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                id: ADMIN_USER.id,
                email: ADMIN_USER.email,
                role: 'admin',
                plan: 'free',
                status: 'active',
                emailVerified: true,
                onboardingCompleted: true,
                storageUsedBytes: 0,
                videoUsedBytes: 0,
                createdAt: '2026-11-19T08:00:00Z',
                lastActiveAt: '2026-11-19T10:00:00Z',
              },
              {
                id: REGULAR_USER.id,
                email: REGULAR_USER.email,
                role: 'user',
                plan: 'free',
                status: userSuspended ? 'suspended' : 'active',
                emailVerified: true,
                onboardingCompleted: true,
                storageUsedBytes: 10 * 1024 * 1024,
                videoUsedBytes: 0,
                createdAt: '2026-11-19T08:00:00Z',
                lastActiveAt: '2026-11-19T09:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/admin/audit')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'aud-1',
                adminId: ADMIN_USER.id,
                adminEmail: ADMIN_USER.email,
                action: 'user.suspend',
                targetType: 'user',
                targetId: REGULAR_USER.id,
                details: { status: 'suspended' },
                createdAt: '2026-11-19T10:01:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/admin/takedowns')) {
        if (method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            documentId: string;
            reporterEmail: string;
            reason: string;
          };
          const created = {
            id: 'td-1',
            documentId: body.documentId,
            targetUserId: REGULAR_USER.id,
            reporterEmail: body.reporterEmail,
            reason: body.reason,
            status: 'notified',
            decision: null,
            decisionNote: null,
            contentHiddenAt: '2026-11-19T10:02:00Z',
            userNotifiedAt: '2026-11-19T10:02:00Z',
            createdAt: '2026-11-19T10:02:00Z',
            closedAt: null,
          };
          takedowns.push(created);
          return new Response(JSON.stringify(created), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'PATCH') {
          const td0 = takedowns[0]!;
          td0.status = 'restored';
          td0.decision = 'restore';
          td0.closedAt = '2026-11-19T10:05:00Z';
          return new Response(JSON.stringify(td0), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ items: takedowns }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderWithAppProviders(ADMIN_USER, '/admin');

    await waitFor(() => {
      expect(screen.getByText('Panoramica della beta')).toBeInTheDocument();
      expect(screen.getByText('50%')).toBeInTheDocument();
    });

    // Riprova lavoro fallito dalla panoramica
    await user.click(screen.getByTestId('admin-retry-job-job-1'));
    await waitFor(() => {
      expect(screen.getByText('Nessun lavoro fallito in coda.')).toBeInTheDocument();
    });

    // Sospende utente nella tab Utenti
    await user.click(screen.getByTestId('admin-tab-users'));
    await waitFor(() => {
      expect(screen.getByTestId(`admin-toggle-user-${REGULAR_USER.id}`)).toBeInTheDocument();
    });
    await user.click(screen.getByTestId(`admin-toggle-user-${REGULAR_USER.id}`));
    await waitFor(() => {
      expect(screen.getByText('Sospeso')).toBeInTheDocument();
      expect(screen.getByTestId('admin-audit-row')).toBeInTheDocument();
    });

    // Aggiorna stato segnalazione in 1 tocco
    await user.click(screen.getByTestId('admin-tab-feedback'));
    await waitFor(() => {
      expect(screen.getByTestId('admin-feedback-fb-1-status-closed')).toBeInTheDocument();
    });
    await user.click(screen.getByTestId('admin-feedback-fb-1-status-closed'));
    await waitFor(() => {
      expect(screen.getByTestId('admin-feedback-fb-1-status-closed')).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    });

    // Registra e ripristina richiesta di rimozione (F-93)
    await user.click(screen.getByTestId('admin-tab-takedowns'));
    await user.type(
      screen.getByTestId('admin-takedown-doc-id'),
      '00000000-0000-0000-0000-000000000777'
    );
    await user.type(screen.getByTestId('admin-takedown-email'), 'diritti@editore.it');
    await user.type(screen.getByTestId('admin-takedown-reason'), 'Capitolo protetto');
    await user.click(screen.getByTestId('admin-takedown-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('admin-takedown-restore-td-1')).toBeInTheDocument();
    });
    await user.click(screen.getByTestId('admin-takedown-restore-td-1'));
    await waitFor(() => {
      expect(screen.queryByTestId('admin-takedown-restore-td-1')).not.toBeInTheDocument();
    });
  });

  it('F_90_F_04_adminDeleteUserConfirmationFlowPaidWarningsAndErrorHandling', async () => {
    const user = userEvent.setup();
    const deleteCalls: string[] = [];
    let failNextDelete = true;

    const users = [
      {
        id: ADMIN_USER.id,
        email: ADMIN_USER.email,
        role: 'admin',
        plan: 'free',
        planTier: 'free',
        status: 'active',
        emailVerified: true,
        onboardingCompleted: true,
        storageUsedBytes: 0,
        videoUsedBytes: 0,
        createdAt: '2026-11-19T08:00:00Z',
        lastActiveAt: '2026-11-19T10:00:00Z',
      },
      {
        id: '00000000-0000-0000-0000-000000000002',
        email: 'other-admin@ancora.study',
        role: 'admin',
        plan: 'pro',
        planTier: 'admin_comp',
        status: 'active',
        emailVerified: true,
        onboardingCompleted: true,
        storageUsedBytes: 0,
        videoUsedBytes: 0,
        createdAt: '2026-11-19T08:00:00Z',
        lastActiveAt: '2026-11-19T10:00:00Z',
      },
      {
        id: '00000000-0000-0000-0000-000000000201',
        email: 'test-unverified@ancora.study',
        role: 'user',
        plan: 'free',
        planTier: 'free',
        status: 'active',
        emailVerified: false,
        onboardingCompleted: false,
        storageUsedBytes: 5 * 1024 * 1024,
        videoUsedBytes: 0,
        createdAt: '2026-11-19T08:00:00Z',
        lastActiveAt: '2026-11-19T09:00:00Z',
      },
      {
        id: '00000000-0000-0000-0000-000000000202',
        email: 'paid-pro@ancora.study',
        role: 'user',
        plan: 'pro',
        planTier: 'pro_monthly',
        status: 'active',
        emailVerified: true,
        onboardingCompleted: true,
        storageUsedBytes: 20 * 1024 * 1024,
        videoUsedBytes: 0,
        createdAt: '2026-11-19T08:00:00Z',
        lastActiveAt: '2026-11-19T09:30:00Z',
      },
      {
        id: '00000000-0000-0000-0000-000000000203',
        email: 'pass-user@ancora.study',
        role: 'user',
        plan: 'pro',
        planTier: 'session_pass_90d',
        status: 'active',
        emailVerified: true,
        onboardingCompleted: true,
        storageUsedBytes: 10 * 1024 * 1024,
        videoUsedBytes: 0,
        createdAt: '2026-11-19T08:00:00Z',
        lastActiveAt: '2026-11-19T09:30:00Z',
      },
    ];
    const deletedIds = new Set<string>();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.includes('/api/v1/admin/metrics')) {
        return new Response(
          JSON.stringify({
            totalUsers: users.length - deletedIds.size,
            retention7dPercent: 50,
            dailyReviewsPerActiveUser: 10,
            documentsWithHighlightPercent: 50,
            onboardingCompletedPercent: 80,
            failedProcessingPercent: 0,
            openBlockingFeedbackCount: 0,
            openFeedbackCount: 0,
            failedJobsCount: 0,
            openTakedownsCount: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/admin/users/') && method === 'DELETE') {
        const id = url.split('/api/v1/admin/users/')[1]!;
        deleteCalls.push(id);
        if (failNextDelete) {
          failNextDelete = false;
          return new Response(
            JSON.stringify({
              title: 'Utente non trovato',
              detail: 'Errore simulato durante eliminazione.',
              code: 'user-not-found',
            }),
            { status: 404, headers: { 'Content-Type': 'application/problem+json' } }
          );
        }
        deletedIds.add(id);
        return new Response(null, { status: 204 });
      }
      if (url.includes('/api/v1/admin/users')) {
        const visible = users.filter((u) => !deletedIds.has(u.id));
        return new Response(JSON.stringify({ items: visible, totalCount: visible.length }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/admin/audit')) {
        return new Response(
          JSON.stringify({
            items: [...deletedIds].map((id) => ({
              id: `aud-del-${id}`,
              adminId: ADMIN_USER.id,
              adminEmail: ADMIN_USER.email,
              action: 'user.delete',
              targetType: 'user',
              targetId: id,
              details: { previousPlan: 'free' },
              createdAt: '2026-11-19T10:15:00Z',
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    renderWithAppProviders(ADMIN_USER, '/admin');

    await user.click(screen.getByTestId('admin-tab-users'));
    await waitFor(() => {
      expect(
        screen.getByTestId('admin-delete-user-00000000-0000-0000-0000-000000000201')
      ).toBeInTheDocument();
    });

    // Self e altri admin NON mostrano mai il pulsante Elimina
    expect(screen.queryByTestId(`admin-delete-user-${ADMIN_USER.id}`)).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('admin-delete-user-00000000-0000-0000-0000-000000000002')
    ).not.toBeInTheDocument();
    expect(screen.getByText(/email non verificata/i)).toBeInTheDocument();

    // 1. Verifica avviso Paddle su utente Pro mensile e avviso Pass Sessione
    await user.click(screen.getByTestId('admin-delete-user-00000000-0000-0000-0000-000000000202'));
    expect(screen.getByTestId('admin-delete-user-paid-warning')).toHaveTextContent(/Paddle/i);
    await user.click(screen.getByRole('button', { name: 'Annulla' }));

    await user.click(screen.getByTestId('admin-delete-user-00000000-0000-0000-0000-000000000203'));
    expect(screen.getByTestId('admin-delete-user-paid-warning')).toHaveTextContent(/Pass Sessione/i);
    await user.click(screen.getByRole('button', { name: 'Annulla' }));

    // 2. Apre conferma per l'account di test non verificato: bottone disabilitato finché email non combacia
    await user.click(screen.getByTestId('admin-delete-user-00000000-0000-0000-0000-000000000201'));
    expect(screen.queryByTestId('admin-delete-user-paid-warning')).not.toBeInTheDocument();
    const confirmInput = screen.getByTestId('admin-delete-user-confirm-input');
    const confirmBtn = screen.getByTestId('admin-delete-user-confirm-submit');
    expect(confirmBtn).toBeDisabled();

    await user.type(confirmInput, 'wrong@ancora.study');
    expect(confirmBtn).toBeDisabled();

    await user.clear(confirmInput);
    await user.type(confirmInput, '  TEST-UNVERIFIED@ancora.study ');
    expect(confirmBtn).toBeEnabled();

    // Primo tentativo restituisce errore 404 -> errore mostrato DENTRO la modale senza chiuderla
    await user.click(confirmBtn);
    await waitFor(() => {
      expect(screen.getByTestId('admin-delete-user-error')).toHaveTextContent(
        'Errore simulato durante eliminazione.'
      );
    });
    expect(screen.getByTestId('admin-delete-user-dialog')).toBeInTheDocument();

    // Riaprendo la modale su un altro account resetta input ed errore residuo
    await user.click(screen.getByRole('button', { name: 'Annulla' }));
    await user.click(screen.getByTestId('admin-delete-user-00000000-0000-0000-0000-000000000201'));
    expect(screen.queryByTestId('admin-delete-user-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('admin-delete-user-confirm-input')).toHaveValue('');

    // Secondo tentativo va a buon fine -> chiude dialog, mostra avviso e rimuove riga
    await user.type(
      screen.getByTestId('admin-delete-user-confirm-input'),
      'test-unverified@ancora.study'
    );
    await user.click(screen.getByTestId('admin-delete-user-confirm-submit'));

    await waitFor(() => {
      expect(screen.queryByTestId('admin-delete-user-dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('admin-delete-user-notice')).toHaveTextContent(
        'Account eliminato definitivamente.'
      );
      expect(
        screen.queryByTestId('admin-delete-user-00000000-0000-0000-0000-000000000201')
      ).not.toBeInTheDocument();
    });
    expect(deleteCalls).toEqual([
      '00000000-0000-0000-0000-000000000201',
      '00000000-0000-0000-0000-000000000201',
    ]);
  });

  it('NF_10_legalPagesRenderSubprocessorsTableRetentionScheduleAndTakedownPolicy', () => {
    const privacyView = renderWithAppProviders(REGULAR_USER, '/privacy');
    expect(screen.getByText('Fornitori e responsabili del trattamento')).toBeInTheDocument();
    expect(screen.getByText('Backup cifrati (restic)')).toBeInTheDocument();
    expect(screen.getByText('Registro d\'uso AI (senza testo)')).toBeInTheDocument();
    privacyView.unmount();

    renderWithAppProviders(REGULAR_USER, '/terms');
    expect(screen.getAllByText(/abuse@ancora\.study/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/entro 7 giorni/)).toBeInTheDocument();
  });
});
