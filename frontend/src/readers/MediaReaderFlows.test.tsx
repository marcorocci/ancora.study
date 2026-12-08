import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import type { DocumentItem } from '../lib/libraryApi';
import {
  buildYouTubeWatchUrl,
  formatTimestampMs,
  isAudioOnlyFormat,
  isMediaFilename,
  isSubtitleFilename,
  isYouTubeUrl,
} from '../lib/mediaApi';
import { buildCardReaderHref, type CardItem } from '../lib/studyApi';
import { PrivacyPage } from '../pages/LegalPages';
import { LibraryPage } from '../pages/LibraryPage';
import { ProfilePage } from '../pages/ProfilePage';
import { ThemeProvider } from '../theme/ThemeProvider';
import MediaReaderView from './media/MediaReaderView';
import {
  buildYouTubeEmbedSrc,
  resetYouTubeIframeApiLoaderForTests,
} from './media/YouTubeEmbeddedPlayer';

const TEST_USER: MeProfile = {
  id: 'u-media-1',
  email: 'marco@ancora.study',
  displayName: 'Marco',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 0,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 4.5 * 1024 * 1024 * 1024,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: true,
  youtubeLinked: true,
  youtubeChannelTitle: 'Canale Universitario Marco',
  transcriptionConsentGranted: false,
  createdAt: '2026-11-19T10:00:00Z',
};

const SAMPLE_MEDIA_DOC: DocumentItem = {
  id: 'doc-video-1',
  title: 'Lezione 3 · Domanda e offerta',
  author: 'Prof. Rossi',
  language: 'it',
  originalFormat: 'mp4',
  renderKind: 'media',
  category: 'media',
  hasCover: true,
  sizeBytes: 48_000_000,
  pageCount: null,
  progress: 0.25,
  status: 'ready',
  error: null,
  mediaSource: 'upload',
  durationMs: 3_600_000,
  hasAudioTrack: true,
  hasLowVideo: true,
  transcriptStatus: 'none',
  transcriptSource: null,
  tags: [],
  lastOpenedAt: null,
  createdAt: '2026-11-19T10:00:00Z',
};

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderWithProviders(ui: React.ReactNode, user: MeProfile | null = TEST_USER) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider initialLocale="it">
        <ThemeProvider>
          <AuthProvider initialUser={user}>
            <MemoryRouter>{ui}</MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('Fase 7 — Video, audio, trascrizioni, limiti pre-caricamento e canale YouTube', () => {
  it('F-70, F-72, F-78: helper mediaApi e link Apri nel video al secondo esatto', () => {
    expect(isMediaFilename('lezione.MP4')).toBe(true);
    expect(isMediaFilename('voce.opus')).toBe(true);
    expect(isMediaFilename('libro.epub')).toBe(false);
    expect(isAudioOnlyFormat('mp3')).toBe(true);
    expect(isAudioOnlyFormat('mp4')).toBe(false);
    expect(isSubtitleFilename('sub.srt')).toBe(true);
    expect(isSubtitleFilename('sub.VTT')).toBe(true);
    expect(isYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeUrl('https://cdn.example.org/lezione.mp4')).toBe(false);

    expect(formatTimestampMs(794_000)).toBe('13:14');
    expect(formatTimestampMs(3_723_000)).toBe('1:02:03');

    const mediaCard: CardItem = {
      id: 'c-1',
      documentId: 'doc-video-1',
      documentTitle: 'Lezione 3',
      highlightId: 'hl-99',
      type: 'qa',
      front: 'Domanda?',
      back: 'Risposta',
      locator: { kind: 'media', start_ms: 794_000, end_ms: 802_000 },
      locationLabel: '13:14',
      due: '2026-11-19T12:00:00Z',
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 'new',
      createdAt: '2026-11-19T10:00:00Z',
      updatedAt: '2026-11-19T10:00:00Z',
    };
    expect(buildCardReaderHref(mediaCard)).toBe('/read/doc-video-1?t=794000&highlight=hl-99');
  });

  it('NF-13: Informativa privacy cita esplicitamente invio audio a OpenAI solo su richiesta', () => {
    render(
      <I18nProvider initialLocale="it">
        <ThemeProvider>
          <MemoryRouter initialEntries={['/privacy']}>
            <Routes>
              <Route path="/privacy" element={<PrivacyPage />} />
            </Routes>
          </MemoryRouter>
        </ThemeProvider>
      </I18nProvider>
    );

    expect(
      screen.getByText(/Trascrizione dell'audio con OpenAI su tua richiesta/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/gpt-transcribe/i)).toBeInTheDocument();
  });

  it('F-72, F-70: Foglio Aggiungi blocca file oltre quota video prima del caricamento e importa link YouTube', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/tags')) {
        return jsonRes([]);
      }
      if (url.includes('/api/v1/documents')) {
        return jsonRes({ items: [], nextCursor: null, totalCount: 0 });
      }
      if (url.includes('/api/v1/media/youtube') && init?.method === 'POST') {
        return jsonRes(SAMPLE_MEDIA_DOC, 201);
      }
      if (url.includes('/api/v1/me')) {
        return jsonRes(TEST_USER);
      }
      return jsonRes({});
    });

    renderWithProviders(<LibraryPage />);

    const addBtns = await screen.findAllByRole('button', { name: /Aggiungi/i });
    fireEvent.click(addBtns[0]!);

    const fileInput = await screen.findByTestId('library-file-input');
    const oversizeForQuota = new File(['x'], 'lezione.mp4', { type: 'video/mp4' });
    Object.defineProperty(oversizeForQuota, 'size', { value: 700 * 1024 * 1024 });
    fireEvent.change(fileInput, { target: { files: [oversizeForQuota] } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/Spazio video e audio esaurito/i);
    expect(
      fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/v1/uploads'))
    ).toBe(false);

    const linkInput = screen.getByTestId('library-link-input');
    fireEvent.change(linkInput, {
      target: { value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    });
    fireEvent.click(screen.getByTestId('library-link-submit'));

    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/v1/media/youtube'))
      ).toBe(true);
    });

    fetchSpy.mockRestore();
  });

  it('F-74, F-75, F-76, F-77, F-79, NF-13: MediaReaderView gestisce mancanza chiave OpenAI, stima costo, consenso, capitoli e solo audio', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/transcript') && (!init?.method || init.method === 'GET')) {
        return jsonRes({
          documentId: 'doc-video-1',
          transcriptStatus: 'none',
          transcriptSource: null,
          durationMs: 3_600_000,
          fromMs: 0,
          toMs: 1_800_000,
          nextFromMs: null,
          totalSegments: 0,
          segments: [],
        });
      }
      if (url.includes('/transcript') && init?.method === 'POST') {
        return jsonRes({
          documentId: 'doc-video-1',
          transcriptStatus: 'ready',
          transcriptSource: 'pasted',
          durationMs: 3_600_000,
          fromMs: 0,
          toMs: 1_800_000,
          nextFromMs: null,
          totalSegments: 2,
          segments: [
            { id: 's-1', idx: 0, startMs: 0, endMs: 10_000, text: 'Introduzione alla domanda.' },
            {
              id: 's-2',
              idx: 1,
              startMs: 794_000,
              endMs: 802_000,
              text: 'Questo punto si chiama equilibrio di mercato.',
            },
          ],
        });
      }
      if (url.includes('/chapters/suggest')) {
        return jsonRes({
          documentId: 'doc-video-1',
          chapters: [
            {
              id: 'ch-1',
              idx: 0,
              startMs: 794_000,
              endMs: 3_600_000,
              title: 'Equilibrio di mercato',
              summary: 'Incontro tra domanda e offerta.',
              source: 'ai',
            },
          ],
        });
      }
      if (url.includes('/chapters')) {
        return jsonRes({ documentId: 'doc-video-1', chapters: [] });
      }
      if (url.includes('/transcribe?dryRun=true')) {
        return jsonRes({
          documentId: 'doc-video-1',
          dryRun: true,
          transcriptStatus: 'none',
          hasOpenAiKey: true,
          consentGranted: false,
          durationMs: 3_600_000,
          durationMinutes: 60,
          estimatedChunks: 4,
          ratePerMinuteUsd: 0.0045,
          estimatedCostUsd: 0.27,
          model: 'gpt-4o-transcribe',
        });
      }
      if (url.includes('/transcribe?dryRun=false')) {
        return jsonRes(
          {
            documentId: 'doc-video-1',
            dryRun: false,
            transcriptStatus: 'pending',
            hasOpenAiKey: true,
            consentGranted: true,
            durationMs: 3_600_000,
            durationMinutes: 60,
            estimatedChunks: 4,
            ratePerMinuteUsd: 0.0045,
            estimatedCostUsd: 0.27,
            model: 'gpt-4o-transcribe',
          },
          202
        );
      }
      return jsonRes({});
    });

    const onPos = vi.fn();
    const onSummarize = vi.fn();

    // 0. Finché aiKeys non ha risposto, non lampeggia l'avviso di chiave OpenAI mancante
    const { rerender } = renderWithProviders(
      <MediaReaderView
        doc={SAMPLE_MEDIA_DOC}
        initialTimeMs={0}
        hasOpenAiKey={false}
        hasAnyAiKey={false}
        aiKeysLoaded={false}
        highlights={[]}
        onOpenAnnotations={() => {}}
        onPositionChange={onPos}
        onSelectPassage={() => {}}
        onSelectExistingHighlight={() => {}}
        onSummarizeChapter={onSummarize}
      />
    );

    expect(await screen.findByTestId('media-auto-transcribe-btn')).toBeDisabled();
    expect(screen.queryByTestId('media-missing-openai-hint')).toBeNull();

    // 1. F-75: Senza chiave OpenAI (a caricamento completato) il pulsante è disattivato con messaggio chiaro
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider initialLocale="it">
          <ThemeProvider>
            <AuthProvider initialUser={TEST_USER}>
              <MemoryRouter>
                <MediaReaderView
                  doc={SAMPLE_MEDIA_DOC}
                  initialTimeMs={0}
                  hasOpenAiKey={false}
                  hasAnyAiKey={false}
                  aiKeysLoaded={true}
                  highlights={[]}
                  onOpenAnnotations={() => {}}
                  onPositionChange={onPos}
                  onSelectPassage={() => {}}
                  onSelectExistingHighlight={() => {}}
                  onSummarizeChapter={onSummarize}
                />
              </MemoryRouter>
            </AuthProvider>
          </ThemeProvider>
        </I18nProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('media-missing-openai-hint')).toBeInTheDocument();
    expect(screen.getByTestId('media-auto-transcribe-btn')).toBeDisabled();

    // 2. F-74 + NF-13: Con chiave OpenAI mostra stima $0.2700 USD e richiede consenso esplicito alla prima volta
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider initialLocale="it">
          <ThemeProvider>
            <AuthProvider initialUser={TEST_USER}>
              <MemoryRouter>
                <MediaReaderView
                  doc={SAMPLE_MEDIA_DOC}
                  initialTimeMs={0}
                  hasOpenAiKey={true}
                  hasAnyAiKey={true}
                  highlights={[]}
                  onOpenAnnotations={() => {}}
                  onPositionChange={onPos}
                  onSelectPassage={() => {}}
                  onSelectExistingHighlight={() => {}}
                  onSummarizeChapter={onSummarize}
                />
              </MemoryRouter>
            </AuthProvider>
          </ThemeProvider>
        </I18nProvider>
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByTestId('media-auto-transcribe-btn'));
    expect(await screen.findByTestId('media-estimated-cost-usd')).toHaveTextContent('$0.2700 USD');
    const confirmBtn = screen.getByTestId('media-confirm-transcribe-btn');
    expect(confirmBtn).toBeDisabled();

    // Incolliamo una trascrizione e verifichiamo salto al minuto, velocità, solo audio e capitoli AI
    fireEvent.click(screen.getByRole('button', { name: /Annulla/i }));
    fireEvent.click(screen.getByTestId('media-paste-transcript-btn'));
    fireEvent.change(await screen.findByTestId('media-paste-textarea'), {
      target: { value: '00:00\nIntroduzione\n13:14\nEquilibrio di mercato' },
    });
    fireEvent.click(screen.getByTestId('media-save-pasted-btn'));

    expect(await screen.findByTestId('transcript-segment-1')).toHaveTextContent(
      'Questo punto si chiama equilibrio di mercato.'
    );
    fireEvent.click(screen.getByTestId('transcript-jump-1'));
    expect(onPos).toHaveBeenCalledWith({ kind: 'media', start_ms: 794_000 }, expect.any(Number));

    // Velocità e Solo audio (Opus)
    fireEvent.click(screen.getByTestId('media-speed-button'));
    expect(screen.getByTestId('media-speed-button')).toHaveTextContent('1,25×');

    fireEvent.click(screen.getByTestId('media-audio-only-button'));
    expect(await screen.findByTestId('html5-audio-element')).toHaveAttribute(
      'src',
      '/api/v1/media/doc-video-1/content?variant=audio'
    );

    // Proponi capitoli con l'AI e Riassumi capitolo
    fireEvent.click(screen.getByTestId('media-chapters-button'));
    fireEvent.click(await screen.findByTestId('media-suggest-chapters-btn'));
    expect(await screen.findByTestId('media-chapter-item-0')).toHaveTextContent(
      'Equilibrio di mercato'
    );
    fireEvent.click(screen.getByTestId('media-chapter-item-0'));

    fireEvent.click(screen.getByTestId('media-summarize-chapter-btn'));
    expect(onSummarize).toHaveBeenCalledWith(
      'Equilibrio di mercato',
      expect.stringContaining('equilibrio di mercato')
    );

    fetchSpy.mockRestore();
  });

  it('NF-14: ProfilePage mostra il canale YouTube collegato e permette di scollegarlo revocando il token', async () => {
    let disconnected = false;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/integrations/youtube') && init?.method === 'DELETE') {
        disconnected = true;
        return new Response(null, { status: 204 });
      }
      if (url.includes('/api/v1/me')) {
        return jsonRes({
          ...TEST_USER,
          youtubeLinked: !disconnected,
          youtubeChannelTitle: null,
        });
      }
      if (url.includes('/api/v1/settings')) {
        return jsonRes({
          reminderPush: false,
          reminderEmail: false,
          aiResponseLanguage: 'ui',
          translateTo: 'it',
        });
      }
      if (url.includes('/api/v1/ai/keys')) {
        return jsonRes({ keys: [], defaultProvider: null, defaultModel: null });
      }
      if (url.includes('/api/v1/ai/usage')) {
        return jsonRes({
          totalRequests: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          byModel: [],
        });
      }
      return jsonRes({});
    });

    renderWithProviders(<ProfilePage />);

    expect(await screen.findByText('Canale Universitario Marco')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('profile-disconnect-youtube-btn'));

    await waitFor(() => {
      expect(disconnected).toBe(true);
    });
    expect(await screen.findByTestId('profile-connect-youtube-btn')).toBeInTheDocument();

    fetchSpy.mockRestore();
  });

  it('ADR 0011: buildYouTubeWatchUrl e buildYouTubeEmbedSrc generano URL sicuri con origin senza path privati', () => {
    expect(buildYouTubeWatchUrl('dQw4w9WgXcQ', 0)).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    );
    expect(buildYouTubeWatchUrl('dQw4w9WgXcQ', 950)).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    );
    expect(buildYouTubeWatchUrl('dQw4w9WgXcQ', 95_400)).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=95s'
    );

    const stdEmbed = buildYouTubeEmbedSrc('dQw4w9WgXcQ', 42, false);
    const stdUrl = new URL(stdEmbed);
    expect(stdUrl.origin).toBe('https://www.youtube.com');
    expect(stdUrl.pathname).toBe('/embed/dQw4w9WgXcQ');
    expect(stdUrl.searchParams.get('enablejsapi')).toBe('1');
    expect(stdUrl.searchParams.get('start')).toBe('42');
    expect(stdUrl.searchParams.get('origin')).toBe(window.location.origin);
    expect(stdUrl.searchParams.get('widget_referrer')).toBe(window.location.origin);

    const nocookieEmbed = buildYouTubeEmbedSrc('dQw4w9WgXcQ', 0, true);
    const nocookieUrl = new URL(nocookieEmbed);
    expect(nocookieUrl.origin).toBe('https://www.youtube-nocookie.com');
    expect(nocookieUrl.searchParams.has('start')).toBe(false);
  });

  it('ADR 0011 / F-71: MediaReaderView permette retry sottotitoli YouTube, gestisce reconnect-required e ricarica trascrizione su cambio esterno', async () => {
    const ytDoc: DocumentItem = {
      ...SAMPLE_MEDIA_DOC,
      id: 'doc-yt-retry-1',
      title: 'Lezione YouTube Personale',
      originalFormat: 'youtube',
      mediaSource: 'youtube',
      youtubeVideoId: 'dQw4w9WgXcQ',
      hasAudioTrack: false,
      hasLowVideo: false,
      transcriptStatus: 'none',
      transcriptSource: null,
    };

    let mode: 'ok' | 'reconnect' = 'ok';
    let transcriptReady = false;
    let chaptersFetchCount = 0;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/v1/media/doc-yt-retry-1/transcript/youtube') && method === 'POST') {
        if (mode === 'reconnect') {
          return new Response(
            JSON.stringify({
              type: 'https://ancora.study/problems/youtube-reconnect-required',
              code: 'youtube-reconnect-required',
              title: 'Ricollega YouTube',
              status: 422,
              detail: 'Autorizzazione YouTube scaduta: ricollega il tuo canale dal Profilo.',
            }),
            { status: 422, headers: { 'Content-Type': 'application/problem+json' } }
          );
        }
        transcriptReady = true;
        return jsonRes({
          documentId: 'doc-yt-retry-1',
          transcriptStatus: 'ready',
          transcriptSource: 'youtube_oauth',
          durationMs: 120_000,
          fromMs: 0,
          toMs: 1_800_000,
          nextFromMs: null,
          totalSegments: 1,
          segments: [
            {
              id: 'seg-yt-retry-1',
              idx: 0,
              startMs: 1_000,
              endMs: 9_000,
              text: 'Sottotitoli recuperati dal tuo canale YouTube.',
            },
          ],
        });
      }
      if (url.includes('/api/v1/media/doc-yt-retry-1/transcript') && method === 'GET') {
        return jsonRes({
          documentId: 'doc-yt-retry-1',
          transcriptStatus: transcriptReady ? 'ready' : 'none',
          transcriptSource: transcriptReady ? 'youtube_oauth' : null,
          durationMs: 120_000,
          fromMs: 0,
          toMs: 1_800_000,
          nextFromMs: null,
          totalSegments: transcriptReady ? 1 : 0,
          segments: transcriptReady
            ? [
                {
                  id: 'seg-yt-retry-1',
                  idx: 0,
                  startMs: 1_000,
                  endMs: 9_000,
                  text: 'Sottotitoli recuperati dal tuo canale YouTube.',
                },
              ]
            : [],
        });
      }
      if (url.includes('/api/v1/media/doc-yt-retry-1/chapters')) {
        chaptersFetchCount++;
        return jsonRes({
          documentId: 'doc-yt-retry-1',
          chapters: transcriptReady
            ? [
                {
                  id: 'ch-yt-sync-1',
                  idx: 0,
                  startMs: 0,
                  endMs: 120_000,
                  title: 'Introduzione dal canale',
                  summary: null,
                  source: 'youtube',
                },
              ]
            : [],
        });
      }
      return jsonRes({});
    });

    const onReady = vi.fn();
    const onChaptersReady = vi.fn();

    // 1. Errore 422 youtube-reconnect-required -> alert con link a /profile
    mode = 'reconnect';
    const view1 = renderWithProviders(
      <MediaReaderView
        doc={ytDoc}
        initialTimeMs={0}
        hasOpenAiKey={false}
        hasAnyAiKey={false}
        highlights={[]}
        onOpenAnnotations={() => {}}
        onPositionChange={() => {}}
        onSelectPassage={() => {}}
        onSelectExistingHighlight={() => {}}
        onSummarizeChapter={() => {}}
        onDocumentTranscriptReady={onReady}
        onChaptersReady={onChaptersReady}
      />
    );

    const syncBtn = await screen.findByTestId('media-sync-youtube-captions-btn');
    expect(screen.queryByTestId('media-connect-youtube-hint')).toBeNull();
    fireEvent.click(syncBtn);

    expect(await screen.findByTestId('media-transcript-error')).toHaveTextContent(
      /Autorizzazione YouTube scaduta/i
    );
    expect(screen.getByTestId('media-transcript-error-profile-link')).toHaveAttribute(
      'href',
      '/profile'
    );

    // 2. Retry riuscito -> segmenti renderizzati, capitoli ricaricati, callback invocato
    mode = 'ok';
    const chaptersBefore = chaptersFetchCount;
    fireEvent.click(screen.getByTestId('media-sync-youtube-captions-btn'));

    expect(await screen.findByTestId('transcript-segment-0')).toHaveTextContent(
      'Sottotitoli recuperati dal tuo canale YouTube.'
    );
    await waitFor(() => {
      expect(chaptersFetchCount).toBeGreaterThan(chaptersBefore);
      expect(onReady).toHaveBeenCalledTimes(1);
      expect(onChaptersReady).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ title: 'Introduzione dal canale' })])
      );
    });
    view1.unmount();

    // 3. Utente senza YouTube collegato -> hint con link /profile; aggiornamento esterno doc.transcriptStatus='ready' ricarica i segmenti
    transcriptReady = false;
    const unlinkedUser: MeProfile = { ...TEST_USER, youtubeLinked: false, youtubeChannelTitle: null };
    const { rerender } = renderWithProviders(
      <MediaReaderView
        doc={ytDoc}
        initialTimeMs={0}
        hasOpenAiKey={false}
        hasAnyAiKey={false}
        highlights={[]}
        onOpenAnnotations={() => {}}
        onPositionChange={() => {}}
        onSelectPassage={() => {}}
        onSelectExistingHighlight={() => {}}
        onSummarizeChapter={() => {}}
      />,
      unlinkedUser
    );

    expect(await screen.findByTestId('media-connect-youtube-hint')).toBeInTheDocument();
    expect(screen.getByTestId('media-connect-youtube-profile-link')).toHaveAttribute(
      'href',
      '/profile'
    );
    expect(screen.queryByTestId('media-sync-youtube-captions-btn')).toBeNull();

    // Simula completamento sync batch dal Progetto (doc.transcriptStatus passa a 'ready')
    transcriptReady = true;
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider initialLocale="it">
          <ThemeProvider>
            <AuthProvider initialUser={unlinkedUser}>
              <MemoryRouter>
                <MediaReaderView
                  doc={{ ...ytDoc, transcriptStatus: 'ready', transcriptSource: 'youtube_oauth' }}
                  initialTimeMs={0}
                  hasOpenAiKey={false}
                  hasAnyAiKey={false}
                  highlights={[]}
                  onOpenAnnotations={() => {}}
                  onPositionChange={() => {}}
                  onSelectPassage={() => {}}
                  onSelectExistingHighlight={() => {}}
                  onSummarizeChapter={() => {}}
                />
              </MemoryRouter>
            </AuthProvider>
          </ThemeProvider>
        </I18nProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('transcript-segment-0')).toHaveTextContent(
      'Sottotitoli recuperati dal tuo canale YouTube.'
    );

    fetchSpy.mockRestore();
  });

  it('ADR 0011 / F-70: YouTubeEmbeddedPlayer imposta referrerpolicy, gestisce onError + retry script, link esterno e foglio youtube-nocookie', async () => {
    const ytDoc: DocumentItem = {
      ...SAMPLE_MEDIA_DOC,
      id: 'doc-yt-player-1',
      title: 'Lezione PWA iOS',
      originalFormat: 'youtube',
      mediaSource: 'youtube',
      youtubeVideoId: 'dQw4w9WgXcQ',
      hasAudioTrack: false,
      hasLowVideo: false,
      transcriptStatus: 'none',
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/transcript')) {
        return jsonRes({
          documentId: 'doc-yt-player-1',
          transcriptStatus: 'none',
          transcriptSource: null,
          durationMs: 600_000,
          fromMs: 0,
          toMs: 1_800_000,
          nextFromMs: null,
          totalSegments: 0,
          segments: [],
        });
      }
      if (url.includes('/chapters')) {
        return jsonRes({ documentId: 'doc-yt-player-1', chapters: [] });
      }
      return jsonRes({});
    });

    // Fase 1: verifica pulizia script fallito su errore di rete IFrame API
    resetYouTubeIframeApiLoaderForTests();
    const prevYT = window.YT;
    delete window.YT;
    document.querySelectorAll('script[src="https://www.youtube.com/iframe_api"]').forEach((s) => s.remove());

    try {
      const firstMount = renderWithProviders(
        <MediaReaderView
          doc={ytDoc}
          initialTimeMs={45_000}
          hasOpenAiKey={false}
          hasAnyAiKey={false}
          highlights={[]}
          onOpenAnnotations={() => {}}
          onPositionChange={() => {}}
          onSelectPassage={() => {}}
          onSelectExistingHighlight={() => {}}
          onSummarizeChapter={() => {}}
        />
      );

      const iframe = firstMount.container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      expect(iframe?.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
      expect(iframe?.getAttribute('src')).toContain('https://www.youtube.com/embed/dQw4w9WgXcQ');
      expect(iframe?.getAttribute('src')).toContain('enablejsapi=1');
      expect(iframe?.getAttribute('src')).toContain('start=45');

      const injectedScript = document.querySelector<HTMLScriptElement>(
        'script[src="https://www.youtube.com/iframe_api"]'
      );
      expect(injectedScript).not.toBeNull();
      // Simula errore di rete dello script: deve rimuovere il tag fallito e azzerare la promise
      injectedScript?.onerror?.(new Event('error'));
      await waitFor(() => {
        expect(
          document.querySelector('script[src="https://www.youtube.com/iframe_api"]')
        ).toBeNull();
      });

      // Verifica link esterno con minutaggio e foglio aiuto youtube-nocookie
      expect(screen.getByTestId('media-open-youtube-btn')).toHaveAttribute(
        'href',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=45s'
      );
      expect(screen.getByTestId('youtube-player-container')).toHaveAttribute(
        'data-youtube-host',
        'youtube'
      );

      fireEvent.click(screen.getByTestId('media-youtube-troubleshoot-btn'));
      expect(await screen.findByTestId('media-youtube-help-sheet')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('media-youtube-nocookie-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('youtube-player-container')).toHaveAttribute(
          'data-youtube-host',
          'youtube-nocookie'
        );
      });
      const nocookieIframe = firstMount.container.querySelector('iframe');
      expect(nocookieIframe?.getAttribute('src')).toContain(
        'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
      );
      expect(nocookieIframe?.getAttribute('referrerpolicy')).toBe(
        'strict-origin-when-cross-origin'
      );

      firstMount.unmount();

      // Fase 2: simula onError 153 dal player YouTube -> overlay con Riprova qui -> onReady pulisce l'errore
      let callIndex = 0;
      window.YT = {
        Player: class MockYTPlayer {
          playVideo = vi.fn();
          pauseVideo = vi.fn();
          seekTo = vi.fn();
          getCurrentTime = () => 45;
          getDuration = () => 600;
          setPlaybackRate = vi.fn();
          destroy = vi.fn();
          constructor(
            _el: string | HTMLIFrameElement,
            opts: {
              events?: {
                onReady?: (ev: { target: MockYTPlayer }) => void;
                onError?: (ev: { data: number; target: MockYTPlayer }) => void;
              };
            }
          ) {
            const idx = callIndex++;
            queueMicrotask(() => {
              if (idx === 0) {
                opts.events?.onError?.({ data: 153, target: this });
              } else {
                opts.events?.onReady?.({ target: this });
              }
            });
          }
        },
      };

      renderWithProviders(
        <MediaReaderView
          doc={ytDoc}
          initialTimeMs={45_000}
          hasOpenAiKey={false}
          hasAnyAiKey={false}
          highlights={[]}
          onOpenAnnotations={() => {}}
          onPositionChange={() => {}}
          onSelectPassage={() => {}}
          onSelectExistingHighlight={() => {}}
          onSummarizeChapter={() => {}}
        />
      );

      expect(await screen.findByTestId('youtube-player-error-overlay')).toBeInTheDocument();
      expect(screen.getByTestId('youtube-player-error-external-link')).toHaveAttribute(
        'href',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=45s'
      );

      fireEvent.click(screen.getByTestId('youtube-player-retry-btn'));
      await waitFor(() => {
        expect(screen.queryByTestId('youtube-player-error-overlay')).toBeNull();
      });
    } finally {
      window.YT = prevYT;
      resetYouTubeIframeApiLoaderForTests();
      document.querySelectorAll('script[src="https://www.youtube.com/iframe_api"]').forEach((s) => s.remove());
      fetchSpy.mockRestore();
    }
  });

  it('ADR 0011: ProfilePage gestisce ?youtube=connected preservando altri query param e mostra ?youtube=error', async () => {
    let meCalls = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/me')) {
        meCalls++;
        return jsonRes(TEST_USER);
      }
      if (url.includes('/api/v1/settings')) {
        return jsonRes({
          reminderPush: false,
          reminderEmail: false,
          aiResponseLanguage: 'ui',
          translateTo: 'it',
        });
      }
      if (url.includes('/api/v1/ai/keys')) {
        return jsonRes({ keys: [], defaultProvider: null, defaultModel: null });
      }
      if (url.includes('/api/v1/ai/usage')) {
        return jsonRes({
          totalRequests: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          byModel: [],
        });
      }
      return jsonRes({});
    });

    function LocationSpy() {
      const loc = useLocation();
      return <span data-testid="test-location-search">{loc.search}</span>;
    }

    const renderProfileAt = (initialEntry: string) =>
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <I18nProvider initialLocale="it">
            <ThemeProvider>
              <AuthProvider initialUser={TEST_USER}>
                <MemoryRouter initialEntries={[initialEntry]}>
                  <Routes>
                    <Route
                      path="/profile"
                      element={
                        <>
                          <ProfilePage />
                          <LocationSpy />
                        </>
                      }
                    />
                  </Routes>
                </MemoryRouter>
              </AuthProvider>
            </ThemeProvider>
          </I18nProvider>
        </QueryClientProvider>
      );

    // 1. ?youtube=connected&billing=activated -> notice visibile, refreshUser chiamato, billing preservato
    const first = renderProfileAt('/profile?youtube=connected&billing=activated');
    expect(await screen.findByTestId('profile-youtube-notice')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('test-location-search')).toHaveTextContent('?billing=activated');
      expect(meCalls).toBeGreaterThanOrEqual(1);
    });
    first.unmount();

    // 2. ?youtube=error&reason=invalid-youtube-oauth-state -> alert visibile, param puliti
    renderProfileAt('/profile?youtube=error&reason=invalid-youtube-oauth-state');
    expect(await screen.findByTestId('profile-youtube-error')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('test-location-search')).toHaveTextContent('');
    });

    fetchSpy.mockRestore();
  });
});
