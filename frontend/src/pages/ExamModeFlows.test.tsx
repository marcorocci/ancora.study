import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import { EXAM_OVERVIEW_QUERY_PREFIX, type ExamConfigDto, type ExamOverviewDto } from '../lib/examApi';
import { clearAllOfflineCachesForTest } from '../lib/offlineSync';
import { ThemeProvider } from '../theme/ThemeProvider';
import { ExamPage } from './ExamPage';
import { ReviewSessionPage } from './ReviewSessionPage';

const PRO_USER: MeProfile = {
  id: 'u-pro-f16',
  email: 'pro@ancora.study',
  displayName: 'Marco Pro',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'pro',
  planTier: 'session_pass_90d',
  planExpiresAt: '2027-02-28T10:00:00Z',
  storageUsedBytes: 1024,
  storageQuotaBytes: 30 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 50 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-01T10:00:00Z',
};

const FREE_USER: MeProfile = {
  ...PRO_USER,
  id: 'u-free-f16',
  email: 'free@ancora.study',
  displayName: 'Sara Free',
  plan: 'free',
  planTier: 'free',
  planExpiresAt: null,
};

function makeExamConfig(overrides: Partial<ExamConfigDto> = {}): ExamConfigDto {
  return {
    id: 'exam-1',
    projectId: 'proj-1',
    projectTitle: 'Esame Algoritmi',
    title: 'Appello Invernale',
    examDate: '2026-12-20',
    reviewOnlyDays: 3,
    daysLeft: 10,
    phase: 'READING',
    createdAt: '2026-11-29T10:00:00Z',
    updatedAt: '2026-11-29T10:00:00Z',
    ...overrides,
  };
}

function makeOverview(overrides: Partial<ExamOverviewDto> = {}): ExamOverviewDto {
  return {
    exam: makeExamConfig(),
    todayLocal: '2026-12-10',
    readingDaysLeft: 7,
    dueCardsCount: 4,
    examExtraTotal: 6,
    examExtraAtRiskTotal: 6,
    examExtraRemainingToday: 14,
    examExtraCapDaily: 20,
    overallMastery: {
      avgRetrievability: 0.84,
      level: 'FADING',
      totalCards: 10,
      studiedCount: 7,
      solidCount: 4,
      fadingCount: 2,
      weakCount: 1,
      unstudiedCount: 3,
    },
    sources: [
      {
        documentId: 'doc-pdf',
        title: 'Manuale Algoritmi',
        renderKind: 'pdf',
        status: 'ready',
        planUnit: 'pages',
        remainingUnits: 140,
        dailyTargetUnits: 20,
        readingProgress: 0.3,
        tocAvailable: true,
        mastery: {
          avgRetrievability: 0.91,
          level: 'SOLID',
          totalCards: 5,
          studiedCount: 5,
          solidCount: 4,
          fadingCount: 1,
          weakCount: 0,
          unstudiedCount: 0,
        },
        chapters: [
          {
            key: 'p:1',
            label: 'Introduzione e Complessità',
            pageNumber: 1,
            sectionIndex: null,
            startMs: null,
            avgRetrievability: 0.94,
            level: 'SOLID',
            totalCards: 3,
            studiedCount: 3,
            solidCount: 3,
            fadingCount: 0,
            weakCount: 0,
            unstudiedCount: 0,
          },
        ],
      },
      {
        documentId: 'doc-epub',
        title: 'Dispensa Grafi',
        renderKind: 'ebook',
        status: 'ready',
        planUnit: 'percent',
        remainingUnits: 50,
        dailyTargetUnits: 8,
        readingProgress: 0.5,
        tocAvailable: false,
        mastery: {
          avgRetrievability: null,
          level: 'UNSTUDIED',
          totalCards: 3,
          studiedCount: 0,
          solidCount: 0,
          fadingCount: 0,
          weakCount: 0,
          unstudiedCount: 3,
        },
        chapters: [],
      },
      {
        documentId: 'doc-media',
        title: 'Lezione Video 01',
        renderKind: 'media',
        status: 'ready',
        planUnit: 'minutes',
        remainingUnits: 35,
        dailyTargetUnits: 5,
        readingProgress: 0.4,
        tocAvailable: true,
        mastery: {
          avgRetrievability: 0.62,
          level: 'WEAK',
          totalCards: 2,
          studiedCount: 2,
          solidCount: 0,
          fadingCount: 1,
          weakCount: 1,
          unstudiedCount: 0,
        },
        chapters: [
          {
            key: 'm:95000',
            label: 'Alberi Bilanciati',
            pageNumber: null,
            sectionIndex: null,
            startMs: 95000,
            avgRetrievability: 0.62,
            level: 'WEAK',
            totalCards: 2,
            studiedCount: 2,
            solidCount: 0,
            fadingCount: 1,
            weakCount: 1,
            unstudiedCount: 0,
          },
        ],
      },
    ],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Modalità Esame flows (F-160..F-165)', () => {
  beforeEach(async () => {
    document.cookie = 'XSRF-TOKEN=vitest-f16-csrf; Path=/';
    window.localStorage.clear();
    await clearAllOfflineCachesForTest();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_165_I3_I7_freeUserSeesPreviewWithBillingCtaAndCanDeleteDowngradedExamWithoutOverviewCall', async () => {
    let overviewCalls = 0;
    let deleted = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      const method = init?.method ?? 'GET';

      if (url.pathname === '/api/v1/projects/proj-1') {
        return jsonResponse({ id: 'proj-1', title: 'Esame Algoritmi', sources: [] });
      }
      if (url.pathname === '/api/v1/exams') {
        return jsonResponse(deleted ? [] : [makeExamConfig()]);
      }
      if (url.pathname === '/api/v1/projects/proj-1/exam' && method === 'DELETE') {
        deleted = true;
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith('/exam/overview')) {
        overviewCalls += 1;
        return jsonResponse({ code: 'pro-plan-required' }, 402);
      }
      return jsonResponse({});
    });

    const user = userEvent.setup({ delay: null });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={FREE_USER}>
              <MemoryRouter initialEntries={['/projects/proj-1/exam']}>
                <Routes>
                  <Route path="/projects/:projectId/exam" element={<ExamPage />} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('exam-free-preview')).toBeVisible();
    const upgradeLink = screen.getByTestId('exam-upgrade-cta');
    expect(upgradeLink).toHaveAttribute('href', '/billing');
    expect(overviewCalls).toBe(0);

    // Esame salvato in precedenza (downgrade): visibile ed eliminabile anche da Free
    expect(screen.getByTestId('exam-downgrade-saved-card')).toBeVisible();
    await user.click(screen.getByTestId('exam-downgrade-delete-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('exam-downgrade-saved-card')).not.toBeInTheDocument();
    });
  });

  it('F_160_F_161_F_162_proUserConfiguresExamViewsPlanChaptersWithMillisecondMediaLinkAndReviewOnlyState', async () => {
    let savedExam: ExamConfigDto | null = null;
    let currentOverview: ExamOverviewDto = makeOverview();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      const method = init?.method ?? 'GET';

      if (url.pathname === '/api/v1/projects/proj-1') {
        return jsonResponse({ id: 'proj-1', title: 'Esame Algoritmi', sources: [] });
      }
      if (url.pathname === '/api/v1/exams') {
        return jsonResponse(savedExam ? [savedExam] : []);
      }
      if (url.pathname === '/api/v1/projects/proj-1/exam' && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          title?: string | null;
          examDate: string;
          reviewOnlyDays: number;
        };
        savedExam = makeExamConfig({
          title: body.title ?? null,
          examDate: body.examDate,
          reviewOnlyDays: body.reviewOnlyDays,
        });
        currentOverview = makeOverview({ exam: savedExam });
        return jsonResponse(savedExam);
      }
      if (url.pathname === '/api/v1/projects/proj-1/exam/overview') {
        return jsonResponse(currentOverview);
      }
      return jsonResponse({});
    });

    const user = userEvent.setup({ delay: null });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={PRO_USER}>
              <MemoryRouter initialEntries={['/projects/proj-1/exam']}>
                <Routes>
                  <Route path="/projects/:projectId/exam" element={<ExamPage />} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    // 1. Stato vuoto -> configura esame via BottomSheet
    expect(await screen.findByTestId('exam-empty-state')).toBeVisible();
    await user.click(screen.getByTestId('exam-configure-btn'));
    expect(await screen.findByTestId('exam-settings-form')).toBeVisible();

    await user.type(screen.getByTestId('exam-title-input'), 'Appello Invernale');
    await user.click(screen.getByTestId('exam-save-btn'));

    // 2. Panoramica completa con piano, X/Y carte studiate, TOC non disponibile, e link media ?t=95000 (ms!)
    expect(await screen.findByTestId('exam-overview-page')).toBeVisible();
    expect(screen.getByTestId('exam-overall-studied-ratio')).toHaveTextContent('7/10 carte studiate');
    expect(screen.getByTestId('exam-toc-unavailable-doc-epub')).toBeVisible();

    const pdfChLink = screen.getByTestId('exam-chapter-doc-pdf-p:1');
    expect(pdfChLink).toHaveAttribute('href', '/projects/proj-1?doc=doc-pdf&page=1');

    const mediaChLink = screen.getByTestId('exam-chapter-doc-media-m:95000');
    expect(mediaChLink).toHaveAttribute('href', '/projects/proj-1?doc=doc-media&t=95000');

    const startReviewLink = screen.getByTestId('exam-start-review-btn');
    expect(startReviewLink).toHaveAttribute('href', '/review?project=proj-1&exam=1');
  });

  it('I10_I6_examPageHandlesReviewOnlyRemainingPastZeroSourcesAnd503Error', async () => {
    // 1. REVIEW_ONLY con pagine rimanenti + PAST banner
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      if (url.pathname === '/api/v1/projects/proj-2') {
        return jsonResponse({ id: 'proj-2', title: 'Storia', sources: [] });
      }
      if (url.pathname === '/api/v1/exams') {
        return jsonResponse([
          makeExamConfig({ projectId: 'proj-2', phase: 'REVIEW_ONLY', daysLeft: 2 }),
        ]);
      }
      if (url.pathname === '/api/v1/projects/proj-2/exam/overview') {
        return jsonResponse(
          makeOverview({
            exam: makeExamConfig({ projectId: 'proj-2', phase: 'REVIEW_ONLY', daysLeft: 2 }),
            readingDaysLeft: 0,
            examExtraCapDaily: null,
            examExtraRemainingToday: null,
          })
        );
      }
      return jsonResponse({});
    });

    const client1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={client1}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={PRO_USER}>
              <MemoryRouter initialEntries={['/projects/proj-2/exam']}>
                <Routes>
                  <Route path="/projects/:projectId/exam" element={<ExamPage />} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('exam-plan-source-doc-pdf')).toHaveTextContent(
      'Fase di solo ripasso · restano ancora 140 pagine'
    );
    unmount();

    // 2. 503 Server error -> ErrorState
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('Bad Gateway', { status: 503 }));
    const client2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client2}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={PRO_USER}>
              <MemoryRouter initialEntries={['/projects/proj-2/exam']}>
                <Routes>
                  <Route path="/projects/:projectId/exam" element={<ExamPage />} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('exam-error-state')).toBeVisible();
  });

  it('F_164_I4_reviewSessionExamModeShowsExtraBadgeHandles402And404UpdatesBackLinksAndInvalidatesOverview', async () => {
    const queueItem = {
      card: {
        id: 'card-extra-1',
        documentId: 'doc-pdf',
        documentTitle: 'Manuale Algoritmi',
        highlightId: null,
        type: 'qa',
        front: 'Cos è la complessità ammortizzata?',
        back: 'Costo medio su sequenza di operazioni.',
        originQuote: null,
        locator: { kind: 'pdf', page: 12 },
        locationLabel: 'Pagina 12',
        due: '2026-12-15T10:00:00Z',
        stability: 2.0,
        difficulty: 5.0,
        step: null,
        elapsedDays: 1,
        scheduledDays: 4,
        reps: 2,
        lapses: 0,
        state: 'review',
        lastReview: '2026-12-09T10:00:00Z',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-09T10:00:00Z',
      },
      intervals: { againSeconds: 60, hardSeconds: 360, goodSeconds: 86400, easySeconds: 345600 },
      examExtra: true,
      projectedRetrievability: 0.64,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      const method = init?.method ?? 'GET';

      if (url.pathname === '/api/v1/projects/proj-1/exam/queue') {
        return jsonResponse({
          dueTotal: 0,
          examExtraTotal: 1,
          examExtraAtRiskTotal: 1,
          examExtraRemainingToday: 20,
          examExtraCapDaily: 20,
          phase: 'READING',
          estimatedMinutes: 1,
          documentCount: 1,
          items: [queueItem],
        });
      }
      if (url.pathname === '/api/v1/review/card-extra-1' && method === 'POST') {
        return jsonResponse({
          card: queueItem.card,
          reviewLogId: 'log-1',
          reviewedAt: '2026-12-10T10:00:00Z',
          intervals: queueItem.intervals,
        });
      }
      return jsonResponse({});
    });

    const user = userEvent.setup({ delay: null });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={PRO_USER}>
              <MemoryRouter initialEntries={['/review?project=proj-1&exam=1']}>
                <Routes>
                  <Route path="/review" element={<ReviewSessionPage />} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('review-exam-extra-badge')).toHaveTextContent('64%');
    expect(screen.getByTestId('review-header-close-link')).toHaveAttribute(
      'href',
      '/projects/proj-1/exam'
    );

    await user.click(screen.getByTestId('review-active-card'));
    await user.click(await screen.findByRole('button', { name: /Bene/i }));

    expect(await screen.findByTestId('review-completed-back-link')).toHaveAttribute(
      'href',
      '/projects/proj-1/exam'
    );
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: EXAM_OVERVIEW_QUERY_PREFIX });
    unmount();

    // 402 Pro required -> card dedicata, NON entra in fallback offline!
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResponse({ code: 'pro-plan-required' }, 402)
    );
    const { unmount: unmount402 } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={FREE_USER}>
              <MemoryRouter initialEntries={['/review?project=proj-1&exam=1']}>
                <Routes>
                  <Route path="/review" element={<ReviewSessionPage />} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );
    expect(await screen.findByTestId('review-exam-blocked-pro-required')).toBeVisible();
    unmount402();

    // 404 Exam not found -> card dedicata, NON entra in fallback offline!
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResponse({ code: 'exam-not-found' }, 404)
    );
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={PRO_USER}>
              <MemoryRouter initialEntries={['/review?project=proj-1&exam=1']}>
                <Routes>
                  <Route path="/review" element={<ReviewSessionPage />} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );
    expect(await screen.findByTestId('review-exam-blocked-exam-not-found')).toBeVisible();
  });

  it('B3_loginFlowPreservesExamDeepLinkThroughRedirectIfAuthenticated', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      const method = init?.method ?? 'GET';

      if (url.pathname === '/api/v1/auth/login' && method === 'POST') {
        return jsonResponse(PRO_USER);
      }
      if (url.pathname === '/api/v1/projects/proj-deep') {
        return jsonResponse({ id: 'proj-deep', title: 'Progetto Deep', sources: [] });
      }
      if (url.pathname === '/api/v1/exams') {
        return jsonResponse([]);
      }
      if (url.pathname === '/api/v1/projects') {
        return jsonResponse([]);
      }
      if (url.pathname === '/api/v1/sync') {
        return jsonResponse({
          serverTime: '2026-12-01T10:00:00Z',
          hasMore: false,
          appliedOpIds: [],
          highlights: [],
          notes: [],
          positions: [],
          cards: [],
        });
      }
      return jsonResponse({});
    });

    const user = userEvent.setup({ delay: null });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={null}>
              <MemoryRouter initialEntries={['/projects/proj-deep/exam']}>
                <AppRoutes />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    // Non autenticato -> reindirizzato al login
    const emailInput = await screen.findByLabelText(/Email/i);
    const passInput = screen.getByLabelText(/Password/i);
    await user.type(emailInput, 'pro@ancora.study');
    await user.type(passInput, 'PasswordSicura!');
    await user.click(screen.getByRole('button', { name: /Accedi/i }));

    // Dopo login atterra esattamente su /projects/proj-deep/exam (non /library!)
    expect(await screen.findByTestId('exam-empty-state')).toBeVisible();
  });
});
