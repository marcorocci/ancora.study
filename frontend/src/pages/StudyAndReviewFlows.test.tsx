import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import {
  clearAllOfflineCachesForTest,
  getPendingOutboxCount,
} from '../lib/offlineSync';
import {
  autoBuildClozeFromQuote,
  buildCardReaderHref,
  type CardItem,
  formatCardDueBadge,
  formatFsrsInterval,
  parseClozeSegments,
  urlBase64ToUint8Array,
} from '../lib/studyApi';
import { SelectionToolbar } from '../readers/SelectionToolbar';
import { ThemeProvider } from '../theme/ThemeProvider';
import { ReviewSessionPage } from './ReviewSessionPage';
import { StudyPage } from './StudyPage';
import { UnsubscribeRemindersPage } from './UnsubscribeRemindersPage';

const TEST_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000099',
  email: 'studio@ancora.study',
  displayName: 'Marco Studio',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 1024,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-19T00:00:00Z',
};

function renderWithProviders(initialEntry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider initialPreference="light">
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={TEST_USER}>
            <MemoryRouter initialEntries={[initialEntry]}>
              <Routes>
                <Route path="/study" element={<StudyPage />} />
                <Route path="/review" element={<ReviewSessionPage />} />
                <Route path="/unsubscribe-reminders" element={<UnsubscribeRemindersPage />} />
                <Route path="/read/:id" element={<div data-testid="mock-reader">Lettore</div>} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 6 — Flashcard in 2 tocchi, Studio, Sessione FSRS, Coda Offline e Disiscrizione Email', () => {
  beforeEach(async () => {
    localStorage.setItem('ancora.locale', 'it');
    document.cookie = 'XSRF-TOKEN=test-csrf';
    await clearAllOfflineCachesForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('F_50_F_51_twoTapCardCreationFromSelectionAndClozeFormattingHelpers', async () => {
    const built = autoBuildClozeFromQuote('Il ponte congiunge le due rive');
    expect(built.front).toContain('{{c1::');
    expect(built.back.length).toBeGreaterThanOrEqual(4);

    const segments = parseClozeSegments('Il {{c1::ponte}} congiunge le {{due}} rive');
    expect(segments.filter((s) => s.isCloze).map((s) => s.text)).toEqual(['ponte', 'due']);

    expect(formatFsrsInterval(60, 'it')).toBe('< 1 min');
    expect(formatFsrsInterval(360, 'it')).toBe('6 min');
    expect(formatFsrsInterval(86400, 'it')).toBe('1 giorno');
    expect(formatFsrsInterval(86400, 'en')).toBe('1 day');
    expect(formatFsrsInterval(4 * 86400, 'it')).toBe('4 giorni');
    expect(formatFsrsInterval(4 * 86400, 'en')).toBe('4 days');

    const nowMs = Date.parse('2026-11-19T12:00:00Z');
    expect(formatCardDueBadge('2026-11-19T10:00:00Z', 'it', nowMs)).toEqual({
      label: 'oggi',
      isDueNow: true,
    });
    expect(formatCardDueBadge('2026-11-22T12:00:00Z', 'it', nowMs)).toEqual({
      label: 'tra 3 giorni',
      isDueNow: false,
    });

    const sampleCard: CardItem = {
      id: 'card-1',
      documentId: 'doc-1',
      documentTitle: 'I promessi sposi',
      highlightId: 'hl-7',
      type: 'qa',
      front: 'Domanda?',
      back: 'Risposta',
      originQuote: 'Citazione',
      locator: { kind: 'pdf', page: 5, quote: { prefix: '', exact: 'Citazione', suffix: '' } },
      locationLabel: 'Pagina 5',
      due: '2026-11-19T10:00:00Z',
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 'new',
      createdAt: '2026-11-19T10:00:00Z',
      updatedAt: '2026-11-19T10:00:00Z',
    };
    expect(buildCardReaderHref(sampleCard)).toBe('/read/doc-1?highlight=hl-7');
    expect(buildCardReaderHref({ ...sampleCard, highlightId: null })).toBe('/read/doc-1?page=5');
    expect(urlBase64ToUint8Array('AQID')).toEqual(new Uint8Array([1, 2, 3]));

    // Verifica F-51: al massimo 2 tocchi dalla selezione alla carta salvata
    const onSaveQuickCard = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(
      <I18nProvider initialLocale="it">
        <SelectionToolbar
          activeColor={null}
          existingNote={null}
          isExistingHighlight={false}
          selectedQuote="e il ponte che ivi congiunge le due rive"
          onSelectColor={vi.fn()}
          onSaveNote={vi.fn()}
          onSaveQuickCard={onSaveQuickCard}
          onDismiss={vi.fn()}
        />
      </I18nProvider>
    );

    // Tocco 1: apre il compositore Flashcard già precompilato
    await user.click(screen.getByTestId('selection-flashcard-button'));
    // Tocco 2: salva immediatamente la carta Cloze
    await user.click(screen.getByTestId('save-flashcard-button'));

    expect(onSaveQuickCard).toHaveBeenCalledTimes(1);
    expect(onSaveQuickCard.mock.calls[0]?.[0]).toBe('cloze');
  });

  it('F_52_F_53_F_55_studyPageDisplaysTodayDueTagFilterDocumentBreakdownAnd30DayChart', async () => {
    const last30 = Array.from({ length: 30 }, (_, idx) => ({
      date: new Date(Date.UTC(2026, 9, 20 + idx)).toISOString().slice(0, 10),
      count: idx === 29 ? 9 : idx % 3 === 0 ? 0 : 14,
    }));

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/tags')) {
        return new Response(
          JSON.stringify([{ id: 'tag-lett', name: 'Esame letteratura', documentCount: 2 }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/settings')) {
        return new Response(
          JSON.stringify({ reminderPush: true, reminderEmail: false, reminderTime: '20:30:00' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/review/stats')) {
        return new Response(
          JSON.stringify({
            dueTodayCount: 23,
            totalCardsCount: 63,
            estimatedMinutes: 8,
            dueDocumentCount: 2,
            reviewedLast30Days: 412,
            byDocument: [
              {
                documentId: 'doc-manzoni',
                title: 'I promessi sposi',
                hasCover: false,
                renderKind: 'ebook',
                totalCards: 48,
                dueCards: 12,
              },
              {
                documentId: 'doc-austen',
                title: 'Pride and Prejudice',
                hasCover: false,
                renderKind: 'pdf',
                totalCards: 15,
                dueCards: 11,
              },
            ],
            last30Days: last30,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const user = userEvent.setup();
    renderWithProviders('/study');

    expect(await screen.findByText('23 carte da ripassare')).toBeInTheDocument();
    expect(screen.getByText('Circa 8 minuti · da 2 contenuti')).toBeInTheDocument();
    expect(screen.getByText('I promessi sposi')).toBeInTheDocument();
    expect(screen.getByTestId('study-reviewed-30d-count')).toHaveTextContent('412 carte ripassate');
    expect(await screen.findByText('Promemoria ogni giorno alle 20:30')).toBeInTheDocument();

    // Selezionando un tag il pulsante Inizia ripasso punta alla sessione filtrata per tag (F-53)
    await user.click(screen.getByTestId('study-tag-tag-lett'));
    expect(screen.getByTestId('study-start-review')).toHaveAttribute('href', '/review?tag=tag-lett');
  });

  it('F_50_F_52_F_54_NF_25_reviewSessionRevealsClozeRatesFsrsAndQueuesOfflineReviews', async () => {
    const queueItems = [
      {
        card: {
          id: 'c-cloze-1',
          documentId: 'doc-1',
          documentTitle: 'I promessi sposi',
          highlightId: 'hl-99',
          type: 'cloze',
          front: 'Il {{c1::ponte}} congiunge le due rive.',
          back: 'ponte',
          originQuote: 'e il ponte, che ivi congiunge le due rive',
          locator: { kind: 'ebook', cfi: 'epubcfi(/6/14!/4/2/8)', chapterTitle: 'Capitolo I' },
          locationLabel: 'Capitolo I',
          due: '2026-11-19T10:00:00Z',
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 0,
          lapses: 0,
          state: 'new',
          createdAt: '2026-11-19T10:00:00Z',
          updatedAt: '2026-11-19T10:00:00Z',
        },
        intervals: { againSeconds: 60, hardSeconds: 360, goodSeconds: 86400, easySeconds: 345600 },
      },
      {
        card: {
          id: 'c-qa-2',
          documentId: 'doc-2',
          documentTitle: 'Pride and Prejudice',
          highlightId: null,
          type: 'qa',
          front: 'Chi è l’autrice di Pride and Prejudice?',
          back: 'Jane Austen',
          originQuote: 'By the Author of Sense and Sensibility',
          locator: { kind: 'pdf', page: 1, quote: { prefix: '', exact: 'Author', suffix: '' } },
          locationLabel: 'Pagina 1',
          due: '2026-11-19T10:00:00Z',
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 0,
          lapses: 0,
          state: 'new',
          createdAt: '2026-11-19T10:00:00Z',
          updatedAt: '2026-11-19T10:00:00Z',
        },
        intervals: { againSeconds: 60, hardSeconds: 360, goodSeconds: 86400, easySeconds: 345600 },
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/review/queue')) {
        return new Response(
          JSON.stringify({
            dueTotal: 2,
            estimatedMinutes: 1,
            documentCount: 2,
            items: queueItems,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/review/c-cloze-1')) {
        return new Response(
          JSON.stringify({
            card: { ...queueItems[0]!.card, reps: 1, state: 'learning' },
            reviewLogId: 'rev-1',
            reviewedAt: '2026-11-19T12:00:00Z',
            intervals: queueItems[0]!.intervals,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const user = userEvent.setup();
    renderWithProviders('/review');

    expect(await screen.findByTestId('review-card-source')).toHaveTextContent(
      'I promessi sposi · Capitolo I'
    );
    expect(screen.getByTestId('review-card-front')).toHaveTextContent('[…]');

    await user.click(screen.getByTestId('review-show-answer'));
    expect(screen.getByTestId('review-open-in-book')).toHaveAttribute(
      'href',
      '/read/doc-1?highlight=hl-99'
    );
    await user.click(screen.getByTestId('review-rate-3'));

    // Seconda carta (QA) valutata senza rete -> accodata in IndexedDB (NF-25)
    expect(await screen.findByTestId('review-card-source')).toHaveTextContent(
      'Pride and Prejudice · Pagina 1'
    );
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await user.click(screen.getByTestId('review-show-answer'));
    await user.click(screen.getByTestId('review-rate-4'));

    expect(await screen.findByTestId('review-session-completed')).toBeInTheDocument();
    await waitFor(async () => {
      expect(await getPendingOutboxCount(TEST_USER.id)).toBe(1);
    });
  });

  it('F_57_unsubscribeRemindersPageDisablesEmailInOneTap', async () => {
    let calledToken = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/reminders/unsubscribe')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { token?: string };
        calledToken = body.token ?? '';
        return new Response(JSON.stringify({ unsubscribed: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderWithProviders('/unsubscribe-reminders?token=user123.sig456');

    expect(
      await screen.findByRole('heading', { name: 'Promemoria via email disattivati' })
    ).toBeInTheDocument();
    expect(calledToken).toBe('user123.sig456');
  });
});
