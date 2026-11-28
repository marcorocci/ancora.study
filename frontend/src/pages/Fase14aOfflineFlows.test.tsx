import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { DocumentOfflineCard } from '../components/offline/DocumentOfflineCard';
import { ProfileOfflineSection } from '../components/offline/ProfileOfflineSection';
import { I18nProvider } from '../i18n/I18nProvider';
import type { DocumentItem } from '../lib/libraryApi';
import {
  downloadDocumentOffline,
  resetOfflineStoreMemoryForTest,
} from '../lib/offlineContentStore';
import {
  clearAllOfflineCachesForTest,
  getPendingOutboxCount,
  putLocalCard,
  saveHighlightOfflineFirst,
} from '../lib/offlineSync';
import MediaReaderView from '../readers/media/MediaReaderView';
import { ThemeProvider } from '../theme/ThemeProvider';

const TEST_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000001410',
  email: 'ui-offline@ancora.study',
  displayName: 'Marco',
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
  createdAt: '2026-11-28T00:00:00Z',
};

function makeDoc(overrides: Partial<DocumentItem> = {}): DocumentItem {
  return {
    id: 'doc-ui-1',
    title: 'Analisi Matematica I',
    author: 'Pagani Salsa',
    language: 'it',
    originalFormat: 'pdf',
    renderKind: 'pdf',
    category: 'document',
    hasCover: false,
    sizeBytes: 2048,
    pageCount: 25,
    progress: 0.3,
    status: 'ready',
    error: null,
    renderVersion: 1,
    tags: [],
    lastOpenedAt: '2026-11-28T09:00:00Z',
    createdAt: '2026-11-28T08:00:00Z',
    ...overrides,
  };
}

function renderWithProviders(ui: React.ReactElement, route = '/library') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider initialPreference="light">
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={TEST_USER}>
            <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 14A — UI Offline: Scheda Documento, Libreria, Profilo, Ripasso e Media', () => {
  beforeEach(async () => {
    resetOfflineStoreMemoryForTest();
    await clearAllOfflineCachesForTest();
    document.cookie = 'XSRF-TOKEN=ui-14a-csrf';
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetOfflineStoreMemoryForTest();
  });

  it('F_140_F_143_documentOfflineCardHandlesPdfDownloadUpdateRemoveVideoVariantsAndYouTube', async () => {
    const user = userEvent.setup();
    const pdfDoc = makeDoc({ id: 'doc-card-pdf', sizeBytes: 1024 });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/card.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: 1024,
            etag: '"etag-card"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/card.pdf') {
        return new Response(new Uint8Array(1024), {
          status: 200,
          headers: { 'Content-Length': '1024', ETag: '"etag-card"' },
        });
      }
      if (url.includes('/api/v1/media/') && url.includes('/content')) {
        const isLow = url.includes('variant=low');
        return new Response(
          JSON.stringify({
            url: isLow ? 'https://s3.ancora.test/v480.mp4' : 'https://s3.ancora.test/audio.ogg',
            requestedVariant: isLow ? 'low' : 'audio',
            resolvedVariant: isLow ? 'low' : 'audio',
            contentType: isLow ? 'video/mp4' : 'audio/ogg',
            durationMs: 60_000,
            sizeBytes: isLow ? 4096 : 1024,
            etag: isLow ? '"etag-480"' : '"etag-aud"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/audio.ogg') {
        return new Response(new Uint8Array(1024), {
          status: 200,
          headers: { 'Content-Length': '1024', ETag: '"etag-aud"' },
        });
      }
      if (url === 'https://s3.ancora.test/v480.mp4') {
        return new Response(new Uint8Array(4096), {
          status: 200,
          headers: { 'Content-Length': '4096', ETag: '"etag-480"' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const { rerender } = renderWithProviders(
      <DocumentOfflineCard userId={TEST_USER.id} doc={pdfDoc} isOffline={false} />
    );

    // Stato idle: pulsante inline pulito senza riquadro pesante «Disponibilità offline»
    expect(screen.getByTestId('doc-offline-download-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('doc-offline-card')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('doc-offline-download-btn'));
    expect(await screen.findByTestId('doc-offline-remove-btn')).toBeInTheDocument();
    expect(screen.getByTestId('doc-offline-card')).toBeInTheDocument();

    // OCR rigenerato (renderVersion 2) -> badge aggiornamento + pulsante Aggiorna
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={TEST_USER}>
              <MemoryRouter>
                <DocumentOfflineCard
                  userId={TEST_USER.id}
                  doc={{ ...pdfDoc, renderVersion: 2 }}
                  isOffline={false}
                />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );
    expect(await screen.findByTestId('doc-offline-update-badge')).toBeInTheDocument();
    expect(screen.getByTestId('doc-offline-update-btn')).toBeInTheDocument();

    // Rimozione manuale -> torna al singolo pulsante inline senza riquadro
    await user.click(screen.getByTestId('doc-offline-remove-btn'));
    expect(await screen.findByTestId('doc-offline-download-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('doc-offline-card')).not.toBeInTheDocument();

    // Video caricato: opzione predefinita Audio + opzione Video 480p
    const videoDoc = makeDoc({
      id: 'doc-card-video',
      renderKind: 'media',
      originalFormat: 'mp4',
      mediaSource: 'upload',
      hasLowVideo: true,
      hasAudioTrack: true,
      transcriptStatus: 'none',
    });
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={TEST_USER}>
              <MemoryRouter>
                <DocumentOfflineCard userId={TEST_USER.id} doc={videoDoc} isOffline={false} />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );
    expect(await screen.findByTestId('doc-offline-download-btn')).toBeInTheDocument();
    expect(screen.getByTestId('doc-offline-download-480p-btn')).toBeInTheDocument();
    await user.click(screen.getByTestId('doc-offline-download-btn'));
    expect(await screen.findByTestId('doc-offline-switch-480p-btn')).toBeInTheDocument();

    // YouTube: mostra solo nota informativa, mai pulsante download (F-70)
    const ytDoc = makeDoc({
      id: 'doc-card-yt',
      renderKind: 'media',
      originalFormat: 'youtube',
      mediaSource: 'youtube',
      youtubeVideoId: 'abc12345678',
    });
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={TEST_USER}>
              <MemoryRouter>
                <DocumentOfflineCard userId={TEST_USER.id} doc={ytDoc} isOffline={false} />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );
    expect(screen.getByTestId('doc-offline-youtube-note')).toBeInTheDocument();
    expect(screen.queryByTestId('doc-offline-download-btn')).not.toBeInTheDocument();
  });

  it('F_140_libraryCardQuickOfflineDownloadAndRemoveWithoutOpeningDetail', async () => {
    const user = userEvent.setup();
    const pdfDoc = makeDoc({ id: 'doc-quick-pdf', title: 'Fisica II', sizeBytes: 1024 });
    const ytDoc = makeDoc({
      id: 'doc-quick-yt',
      title: 'Seminario YouTube',
      renderKind: 'media',
      originalFormat: 'youtube',
      mediaSource: 'youtube',
      youtubeVideoId: 'xyz98765432',
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/documents') && !url.includes('/content-url')) {
        return new Response(
          JSON.stringify({ items: [pdfDoc, ytDoc], nextCursor: null, totalCount: 2 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/content-url')) {
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/fisica2.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: 1024,
            etag: '"etag-f2"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/fisica2.pdf') {
        return new Response(new Uint8Array(1024), {
          status: 200,
          headers: { 'Content-Length': '1024', ETag: '"etag-f2"' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    renderWithProviders(<AppRoutes />, '/library');

    const toggleBtn = await screen.findByTestId('library-offline-toggle-doc-quick-pdf');
    expect(toggleBtn).toBeInTheDocument();
    expect(screen.queryByTestId('library-offline-toggle-doc-quick-yt')).not.toBeInTheDocument();

    // Download rapido direttamente dalla card in Libreria
    await user.click(toggleBtn);
    expect(await screen.findByTestId('doc-offline-badge-doc-quick-pdf')).toBeInTheDocument();
    expect(screen.getByTestId('library-filter-offline')).toBeInTheDocument();

    // Secondo clic rimuove la copia offline mentre si è online
    await user.click(screen.getByTestId('library-offline-toggle-doc-quick-pdf'));
    await waitFor(() => {
      expect(screen.queryByTestId('doc-offline-badge-doc-quick-pdf')).not.toBeInTheDocument();
    });
  });

  it('F_143_F_144_profileOfflineSectionShowsUsagePendingSyncAndClearsItems', async () => {
    const user = userEvent.setup();
    const doc1 = makeDoc({ id: 'doc-prof-1', title: 'Storia Moderna', sizeBytes: 2048 });
    const doc2 = makeDoc({ id: 'doc-prof-2', title: 'Chimica Organica', sizeBytes: 4096 });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        const size = url.includes('doc-prof-2') ? 4096 : 2048;
        return new Response(
          JSON.stringify({
            url: `https://s3.ancora.test/${size}.pdf`,
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: size,
            etag: `"etag-${size}"`,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://s3.ancora.test/')) {
        const size = url.includes('4096') ? 4096 : 2048;
        return new Response(new Uint8Array(size), {
          status: 200,
          headers: { 'Content-Length': String(size), ETag: `"etag-${size}"` },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await downloadDocumentOffline(TEST_USER.id, doc1);
    await downloadDocumentOffline(TEST_USER.id, doc2);

    // Accoda 1 modifica offline per verificare il contatore sync pendente
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    await saveHighlightOfflineFirst({
      userId: TEST_USER.id,
      documentId: doc1.id,
      color: 'blue',
      locator: { kind: 'pdf', page: 2, quote: { prefix: '', exact: 'Modifica in attesa', suffix: '' } },
      quote: 'Modifica in attesa di sync',
    });
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });

    renderWithProviders(<ProfileOfflineSection userId={TEST_USER.id} />);

    expect(await screen.findByTestId('profile-offline-item-doc-prof-1')).toBeInTheDocument();
    expect(screen.getByTestId('profile-offline-item-doc-prof-2')).toBeInTheDocument();
    expect(screen.getByTestId('profile-offline-sync-status')).toHaveTextContent('1');
    expect(screen.getByText(/non cifrati/i)).toBeInTheDocument();

    // Rimozione singolo elemento
    await user.click(screen.getByTestId('profile-offline-remove-doc-prof-1'));
    await waitFor(() => {
      expect(screen.queryByTestId('profile-offline-item-doc-prof-1')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('profile-offline-item-doc-prof-2')).toBeInTheDocument();

    // Rimozione di tutti i contenuti con conferma
    await user.click(screen.getByTestId('profile-offline-clear-all-btn'));
    await user.click(screen.getByTestId('profile-offline-confirm-clear-all'));
    await waitFor(() => {
      expect(screen.queryByTestId('profile-offline-item-doc-prof-2')).not.toBeInTheDocument();
    });
  });

  it('F_141_F_142_libraryOfflineFallbackAndOfflineFsrsReviewQueueWorkWithoutNetwork', async () => {
    const user = userEvent.setup();
    const doc = makeDoc({ id: 'doc-lib-off', title: 'Meccanica Razionale', sizeBytes: 1024 });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/meccanica.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: 1024,
            etag: '"etag-m"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/meccanica.pdf') {
        return new Response(new Uint8Array(1024), {
          status: 200,
          headers: { 'Content-Length': '1024', ETag: '"etag-m"' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await downloadDocumentOffline(TEST_USER.id, doc);
    await putLocalCard({
      id: 'card-off-1',
      userId: TEST_USER.id,
      documentId: doc.id,
      documentTitle: doc.title,
      type: 'qa',
      front: 'Cos’è il principio di minima azione?',
      back: 'Il moto reale rende stazionaria l’azione S.',
      locator: { kind: 'pdf', page: 4, quote: { prefix: '', exact: 'principio di minima azione', suffix: '' } },
      locationLabel: 'Pagina 4',
      due: '2026-11-20T00:00:00Z',
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 'new',
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
    });

    // Disattiva la rete: LibraryPage deve mostrare il documento offline senza chiamate API
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    const networkGuard = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Offline'));

    const { unmount } = renderWithProviders(<AppRoutes />, '/library');
    expect((await screen.findAllByText('Meccanica Razionale')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('library-header-new-project')).toBeDisabled();
    expect(networkGuard).not.toHaveBeenCalled();
    unmount();

    // Studio & Ripasso FSRS offline
    const { unmount: unmountStudy } = renderWithProviders(<AppRoutes />, '/study');
    expect(await screen.findByText(/Meccanica Razionale/)).toBeInTheDocument();
    unmountStudy();

    renderWithProviders(<AppRoutes />, '/review');
    expect(await screen.findByText('Cos’è il principio di minima azione?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Mostra risposta/i }));
    await user.click(screen.getByRole('button', { name: /Bene/i }));

    await waitFor(async () => {
      expect(await getPendingOutboxCount(TEST_USER.id)).toBe(1);
    });
  });

  it('F_70_F_141_mediaReaderLocksUploadedAudioOnlyOfflineAndBlocksYouTubeOffline', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:offline-audio');
    URL.revokeObjectURL = vi.fn();
    try {

    const videoDoc = makeDoc({
      id: 'doc-media-off',
      title: 'Lezione Elettromagnetismo',
      renderKind: 'media',
      originalFormat: 'mp4',
      mediaSource: 'upload',
      hasLowVideo: true,
      hasAudioTrack: true,
      durationMs: 120_000,
      transcriptStatus: 'ready',
    });

    const { unmount } = renderWithProviders(
      <MediaReaderView
        doc={videoDoc}
        initialTimeMs={0}
        hasOpenAiKey={false}
        hasAnyAiKey={false}
        highlights={[]}
        localBlob={new Blob([new Uint8Array(64)], { type: 'audio/ogg' })}
        localMediaVariant="audio"
        localTranscript={{
          transcriptStatus: 'ready',
          transcriptSource: 'openai',
          durationMs: 120_000,
          segments: [
            {
              id: 'seg-off-1',
              idx: 0,
              startMs: 0,
              endMs: 6000,
              text: 'Prima equazione di Maxwell dal disco locale.',
            },
          ],
          chapters: [
            {
              id: 'ch-1',
              idx: 0,
              startMs: 0,
              endMs: 60000,
              title: 'Equazioni di Maxwell',
              summary: null,
              source: 'ai',
            },
          ],
        }}
        isOffline={true}
        onOpenAnnotations={() => {}}
        onPositionChange={() => {}}
        onSelectPassage={() => {}}
        onSelectExistingHighlight={() => {}}
        onSummarizeChapter={() => {}}
      />
    );

    expect(screen.getByTestId('media-audio-only-stage')).toBeInTheDocument();
    expect(screen.queryByTestId('html5-video-element')).not.toBeInTheDocument();
    expect(
      screen.getByText('Prima equazione di Maxwell dal disco locale.')
    ).toBeInTheDocument();
    unmount();

    // YouTube offline: mostra l'avviso dedicato senza iframe (F-70)
    const ytDoc = makeDoc({
      id: 'doc-yt-off',
      title: 'Conferenza YouTube',
      renderKind: 'media',
      originalFormat: 'youtube',
      mediaSource: 'youtube',
      youtubeVideoId: 'dQw4w9WgXcQ',
      transcriptStatus: 'none',
    });

    renderWithProviders(
      <MediaReaderView
        doc={ytDoc}
        initialTimeMs={0}
        hasOpenAiKey={false}
        hasAnyAiKey={false}
        highlights={[]}
        isOffline={true}
        onOpenAnnotations={() => {}}
        onPositionChange={() => {}}
        onSelectPassage={() => {}}
        onSelectExistingHighlight={() => {}}
        onSummarizeChapter={() => {}}
      />
    );

    expect(screen.getByTestId('media-youtube-offline-notice')).toBeInTheDocument();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
