import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import type { DocumentItem } from '../lib/libraryApi';
import { clearAllOfflineCachesForTest } from '../lib/offlineSync';
import { buildAnkiExportUrl } from '../lib/studyApi';
import { ThemeProvider } from '../theme/ThemeProvider';
import { DocumentDetailPage } from './DocumentDetailPage';
import { StudyPage } from './StudyPage';

const TEST_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000120',
  email: 'fase12@ancora.study',
  displayName: 'Giulia Fase12',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 4096,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-26T00:00:00Z',
};

function renderPage(initialEntry: string) {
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
                <Route path="/documents/:id" element={<DocumentDetailPage />} />
                <Route path="/study" element={<StudyPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 12 — OCR PDF scansionati & Export Anki (.apkg / .tsv)', () => {
  beforeEach(async () => {
    localStorage.setItem('ancora.locale', 'it');
    document.cookie = 'XSRF-TOKEN=fase12-csrf';
    await clearAllOfflineCachesForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_123_buildAnkiExportUrlConstructsCleanQueryParametersForAllScopes', () => {
    expect(buildAnkiExportUrl()).toBe('/api/v1/cards/export?format=apkg');
    expect(buildAnkiExportUrl({ format: 'tsv', documentId: 'doc-1' })).toBe(
      '/api/v1/cards/export?format=tsv&document=doc-1'
    );
    expect(buildAnkiExportUrl({ format: 'apkg', tagId: 'tag-9' })).toBe(
      '/api/v1/cards/export?format=apkg&tag=tag-9'
    );
    expect(buildAnkiExportUrl({ format: 'apkg', projectId: 'proj-7' })).toBe(
      '/api/v1/cards/export?format=apkg&project=proj-7'
    );
  });

  it('F_120_to_F_123_documentDetailTriggersOcrWithSelectedLanguageAndShowsAnkiExportsInCardsTab', async () => {
    const user = userEvent.setup();
    const docId = 'doc-scan-12';
    let ocrRequestPayload: Record<string, unknown> | null = null;
    let currentDoc: DocumentItem = {
      id: docId,
      title: 'Dispensa Scansionata di Analisi',
      author: 'Prof. Verdi',
      language: 'it',
      originalFormat: 'pdf',
      renderKind: 'pdf',
      category: 'document',
      hasCover: false,
      sizeBytes: 2_500_000,
      pageCount: 24,
      progress: 0.1,
      status: 'ready',
      error: null,
      ocrStatus: 'recommended',
      ocrLanguage: 'ita+eng',
      ocrPagesMissingText: 24,
      ocrError: null,
      ocrCompletedAt: null,
      renderVersion: 1,
      tags: [],
      lastOpenedAt: '2026-11-26T08:00:00Z',
      createdAt: '2026-11-26T08:00:00Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.endsWith(`/api/v1/documents/${docId}`) && method === 'GET') {
        return new Response(JSON.stringify(currentDoc), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith(`/api/v1/documents/${docId}/ocr`) && method === 'POST') {
        ocrRequestPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        currentDoc = {
          ...currentDoc,
          ocrStatus: 'processing',
          ocrPagesDone: 6,
          ocrCancelRequested: false,
          ocrLanguage: String(ocrRequestPayload.language ?? 'ita+eng'),
        };
        return new Response(JSON.stringify(currentDoc), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith(`/api/v1/documents/${docId}/ocr`) && method === 'DELETE') {
        currentDoc = {
          ...currentDoc,
          ocrStatus: 'recommended',
          ocrPagesDone: 0,
          ocrCancelRequested: false,
        };
        return new Response(JSON.stringify(currentDoc), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/tags')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes(`/api/v1/documents/${docId}/highlights`)) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes(`/api/v1/documents/${docId}/notes`)) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/cards')) {
        return new Response(
          JSON.stringify([
            {
              id: 'card-12-a',
              documentId: docId,
              documentTitle: currentDoc.title,
              type: 'qa',
              front: 'Definizione di limite finito',
              back: 'Per ogni epsilon > 0 esiste delta > 0…',
              locator: { kind: 'pdf', page: 5 },
              locationLabel: 'Pagina 5',
              due: '2026-11-26T00:00:00Z',
              elapsedDays: 0,
              scheduledDays: 0,
              reps: 0,
              lapses: 0,
              state: 'new',
              createdAt: '2026-11-26T08:00:00Z',
              updatedAt: '2026-11-26T08:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderPage(`/documents/${docId}`);

    const banner = await screen.findByTestId('doc-ocr-recommended-banner');
    expect(banner.textContent).toContain('24');

    const langSelect = screen.getByTestId('doc-ocr-language-select');
    expect(langSelect.textContent).toContain('Balcanico latino');
    expect(langSelect.textContent).toContain('Alfabeto latino');
    expect(langSelect.textContent).toContain('Alfabeto cirillico');
    await user.selectOptions(langSelect, 'hrv+srp_latn');
    await user.click(screen.getByTestId('doc-ocr-start-btn'));

    await waitFor(() => {
      expect(ocrRequestPayload).toEqual({ language: 'hrv+srp_latn', force: false });
      const running = screen.getByTestId('doc-ocr-running-banner');
      expect(running.textContent).toContain('pagina 6 di 24');
    });

    // Annulla l'OCR in corso -> torna allo stato recommended
    await user.click(screen.getByTestId('doc-ocr-cancel-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('doc-ocr-recommended-banner')).toBeTruthy();
    });

    // Passa al tab Carte e verifica i link Anki .apkg e .tsv sul documento
    await user.click(screen.getByRole('tab', { name: /Carte/i }));
    const apkgLink = await screen.findByTestId('doc-export-anki-apkg');
    const tsvLink = screen.getByTestId('doc-export-anki-tsv');
    expect(apkgLink.getAttribute('href')).toBe(
      `/api/v1/cards/export?format=apkg&document=${docId}`
    );
    expect(tsvLink.getAttribute('href')).toBe(`/api/v1/cards/export?format=tsv&document=${docId}`);
  });

  it('F_123_F_124_studyPageUpdatesAnkiExportUrlsWhenFilteringByProjectOrTag', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/v1/review/stats')) {
        return new Response(
          JSON.stringify({
            dueTodayCount: 2,
            totalCardsCount: 8,
            estimatedMinutes: 3,
            dueDocumentCount: 1,
            reviewedLast30Days: 12,
            byDocument: [
              {
                documentId: 'doc-algo',
                title: 'Algoritmi',
                hasCover: false,
                renderKind: 'pdf',
                totalCards: 8,
                dueCards: 2,
              },
            ],
            last30Days: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('/api/v1/tags')) {
        return new Response(JSON.stringify([{ id: 'tag-algo', name: 'Algoritmi', documentCount: 1 }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/v1/projects')) {
        return new Response(
          JSON.stringify([
            {
              id: 'proj-algo',
              title: 'Esame Algoritmi',
              description: null,
              color: 'ink',
              lastActiveDocumentId: 'doc-algo',
              sources: [],
              createdAt: '2026-11-26T00:00:00Z',
              updatedAt: '2026-11-26T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('/api/v1/settings')) {
        return new Response(JSON.stringify({ reminderTime: '20:30' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderPage('/study');

    const apkgAll = await screen.findByTestId('study-export-anki-apkg');
    const tsvAll = screen.getByTestId('study-export-anki-tsv');
    expect(apkgAll.getAttribute('href')).toBe('/api/v1/cards/export?format=apkg');
    expect(tsvAll.getAttribute('href')).toBe('/api/v1/cards/export?format=tsv');

    // Filtra per Progetto
    await user.click(await screen.findByTestId('study-project-proj-algo'));
    await waitFor(() => {
      expect(screen.getByTestId('study-export-anki-apkg').getAttribute('href')).toBe(
        '/api/v1/cards/export?format=apkg&project=proj-algo'
      );
      expect(screen.getByTestId('study-export-anki-tsv').getAttribute('href')).toBe(
        '/api/v1/cards/export?format=tsv&project=proj-algo'
      );
    });

    // Filtra per Tag
    await user.click(await screen.findByTestId('study-tag-tag-algo'));
    await waitFor(() => {
      expect(screen.getByTestId('study-export-anki-apkg').getAttribute('href')).toBe(
        '/api/v1/cards/export?format=apkg&tag=tag-algo'
      );
      expect(screen.getByTestId('study-export-anki-tsv').getAttribute('href')).toBe(
        '/api/v1/cards/export?format=tsv&tag=tag-algo'
      );
    });
  });
});
