import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { DeleteProjectConfirmDialog } from '../components/projects/DeleteProjectConfirmDialog';
import { ProjectBatchSubtitlesModal } from '../components/projects/ProjectBatchSubtitlesModal';
import { YouTubePlaylistImportModal } from '../components/projects/YouTubePlaylistImportModal';
import { I18nProvider } from '../i18n/I18nProvider';
import { classifyYouTubeUrl } from '../lib/mediaApi';
import type { ProjectItem, ProjectSourceItem } from '../lib/projectsApi';
import {
  formatPlaylistDuration,
  MAX_SUBTITLE_FILE_BYTES,
  matchSubtitleFilesToSources,
} from '../lib/youtubePlaylistApi';
import { ThemeProvider } from '../theme/ThemeProvider';

const USER_F18: MeProfile = {
  id: '00000000-0000-0000-0000-000000000180',
  email: 'playlist@ancora.study',
  displayName: 'Marco',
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
  createdAt: '2026-12-04T00:00:00Z',
};

function makeSource(overrides: Partial<ProjectSourceItem> & { documentId: string; title: string }): ProjectSourceItem {
  return {
    author: 'Canale Universitario',
    language: 'it',
    originalFormat: 'youtube',
    renderKind: 'media',
    status: 'ready',
    hasCover: true,
    pageCount: null,
    durationMs: 600_000,
    position: 0,
    aiEnabled: true,
    readingProgress: 0,
    addedAt: '2026-12-04T09:00:00Z',
    mediaSource: 'youtube',
    youtubeVideoId: 'dQw4w9WgXcQ',
    transcriptStatus: 'none',
    transcriptSource: null,
    groupedInProject: true,
    ...overrides,
  };
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderWithProviders(ui: React.ReactElement, initialRoute = '/library') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={[initialRoute]}>
            <AuthProvider>{ui}</AuthProvider>
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 18 — Importazione Playlist YouTube & Sottotitoli Multipli (F-180..F-184)', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=f18-csrf';
    window.localStorage.setItem('ancora.locale', 'it');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_180_classifyYouTubeUrlDistinguishesSinglePlaylistMixedSpecialAndNonYouTube', () => {
    expect(classifyYouTubeUrl('https://www.youtube.com/playlist?list=PL1234567890abcdef')).toEqual({
      kind: 'playlist_only',
      playlistId: 'PL1234567890abcdef',
    });
    expect(
      classifyYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef')
    ).toEqual({
      kind: 'video_and_playlist',
      videoId: 'dQw4w9WgXcQ',
      playlistId: 'PL1234567890abcdef',
    });
    expect(classifyYouTubeUrl('https://youtu.be/dQw4w9WgXcQ?list=PLshortList123456')).toEqual({
      kind: 'video_and_playlist',
      videoId: 'dQw4w9WgXcQ',
      playlistId: 'PLshortList123456',
    });
    expect(classifyYouTubeUrl('https://music.youtube.com/playlist?list=OLAK5uy_1234567890')).toEqual({
      kind: 'playlist_only',
      playlistId: 'OLAK5uy_1234567890',
    });
    expect(classifyYouTubeUrl('https://www.youtube.com/playlist?list=WL')).toEqual({
      kind: 'unsupported_special_playlist',
      listId: 'WL',
    });
    expect(classifyYouTubeUrl('https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ')).toEqual({
      kind: 'unsupported_special_playlist',
      listId: 'RDdQw4w9WgXcQ',
    });
    // Video valido accompagnato da lista speciale -> importabile come video singolo
    expect(
      classifyYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ')
    ).toEqual({
      kind: 'single_video',
      videoId: 'dQw4w9WgXcQ',
    });
    expect(classifyYouTubeUrl('https://evil-youtube.com/playlist?list=PL1234567890')).toEqual({
      kind: 'not_youtube',
    });
    expect(formatPlaylistDuration(90 * 60_000)).toBe('1h 30m');
    expect(formatPlaylistDuration(12 * 60_000)).toBe('12 min');
    expect(formatPlaylistDuration(0)).toBe('');
  });

  it('F_182_matchSubtitleFilesToSourcesHandlesExactIdEpisodeNumberLanguageStrippingAmbiguityAndLimits', () => {
    const sources: ProjectSourceItem[] = [
      makeSource({
        documentId: 'doc-1',
        title: 'Analisi 1 - Lezione 1 Introduzione',
        youtubeVideoId: 'dQw4w9WgXcQ',
        position: 0,
      }),
      makeSource({
        documentId: 'doc-5',
        title: 'Analisi 1 - Lezione 5 Teorema di Bolzano',
        youtubeVideoId: 'abc123XYZ89',
        position: 1,
      }),
      makeSource({
        documentId: 'doc-dup-a',
        title: 'Seminario Integrali Parte A',
        youtubeVideoId: 'semAAA11111',
        position: 2,
      }),
      makeSource({
        documentId: 'doc-dup-b',
        title: 'Seminario Integrali Parte B',
        youtubeVideoId: 'semBBB22222',
        position: 3,
      }),
    ];

    const results = matchSubtitleFilesToSources(
      [
        { name: 'Qualsiasi titolo [dQw4w9WgXcQ].it.srt', size: 1200 },
        { name: 'Analisi 1 - Lezione 05.en.vtt', size: 1500 },
        { name: 'Seminario Integrali.srt', size: 900 }, // ambiguo tra Parte A e Parte B -> null
        { name: 'appunti.txt', size: 500 }, // estensione non valida
        { name: 'vuoto.srt', size: 0 }, // file vuoto
        { name: 'enorme.vtt', size: MAX_SUBTITLE_FILE_BYTES + 1 }, // oltre 1.9 MB
      ],
      sources
    );

    expect(results[0]).toMatchObject({
      extension: 'srt',
      matchedDocumentId: 'doc-1',
      matchReason: 'youtube_id',
      validationError: null,
    });
    expect(results[1]).toMatchObject({
      extension: 'vtt',
      matchedDocumentId: 'doc-5',
      matchReason: 'episode_number',
      validationError: null,
    });
    expect(results[2]).toMatchObject({
      extension: 'srt',
      matchedDocumentId: null,
      matchReason: 'none',
      validationError: null,
    });
    expect(results[3]?.validationError).toBe('unsupported_ext');
    expect(results[4]?.validationError).toBe('empty_file');
    expect(results[5]?.validationError).toBe('file_too_large');
  });

  it('F_180_youtubePlaylistImportModalHandlesMixedChoiceRangeAndLargeConfirmationGate', async () => {
    const user = userEvent.setup();
    const previewItems = Array.from({ length: 18 }, (_, i) => ({
      position: i + 1,
      videoId: `vidMod${String(i + 1).padStart(5, '0')}`,
      title: `Lezione ${i + 1}`,
      channelTitle: 'Prof Bianchi',
      durationMs: 600_000,
      alreadyInLibrary: i === 0,
      existingDocumentId: i === 0 ? 'doc-existing-1' : null,
    }));

    const captured: {
      body: {
        selectedVideoIds?: string[];
        confirmLargeImport?: boolean;
        createProject?: boolean;
      } | null;
    } = { body: null };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/v1/me')) {
        return jsonRes(USER_F18);
      }
      if (url.endsWith('/api/v1/media/youtube/playlist/preview')) {
        return jsonRes({
          playlistId: 'PLtestModal18',
          title: 'Corso Algebra Lineare',
          description: null,
          channelTitle: 'Prof Bianchi',
          privacyStatus: 'unlisted',
          totalReportedItems: 18,
          availableCount: 18,
          alreadyInLibraryCount: 1,
          skippedUnavailableCount: 0,
          truncated: false,
          maxImportItems: 100,
          confirmThreshold: 15,
          totalDurationMs: 18 * 600_000,
          items: previewItems,
        });
      }
      if (url.endsWith('/api/v1/media/youtube/playlist/import')) {
        captured.body = JSON.parse(String(init?.body ?? '{}'));
        return jsonRes(
          {
            playlistId: 'PLtestModal18',
            project: {
              id: 'proj-algebra',
              title: 'Corso Algebra Lineare',
              description: null,
              color: 'ink',
              lastActiveDocumentId: 'doc-1',
              sourceCount: 18,
              groupedSourceCount: 17,
              youtubePlaylistId: 'PLtestModal18',
              sources: [],
              createdAt: '2026-12-04T10:00:00Z',
              updatedAt: '2026-12-04T10:00:00Z',
            },
            documents: [],
            createdCount: 17,
            reusedCount: 1,
            skippedUnavailableCount: 0,
            appliedTag: null,
          },
          201
        );
      }
      return jsonRes({});
    });

    const onImportedPlaylist = vi.fn();
    renderWithProviders(
      <YouTubePlaylistImportModal
        open={true}
        onOpenChange={vi.fn()}
        url="https://www.youtube.com/watch?v=vidMod00001&list=PLtestModal18"
        hasSingleVideoOption={true}
        onImportedPlaylist={onImportedPlaylist}
      />
    );

    // Step 1: scelta tra solo questo video e intera playlist
    const fullBtn = await screen.findByTestId('playlist-choose-full');
    await user.click(fullBtn);

    // Step 2: preview caricata con 18 video -> pulsante importa disabilitato finché non si conferma
    const submitBtn = await screen.findByTestId('playlist-import-submit');
    expect(submitBtn).toBeDisabled();

    // Testa intervallo 1..16 (resta > 15 quindi richiede conferma)
    const fromInput = screen.getByTestId('playlist-range-from');
    const toInput = screen.getByTestId('playlist-range-to');
    await user.clear(fromInput);
    await user.type(fromInput, '1');
    await user.clear(toInput);
    await user.type(toInput, '16');
    await user.click(screen.getByTestId('playlist-apply-range'));

    expect(submitBtn).toBeDisabled();
    await user.click(screen.getByTestId('playlist-confirm-large-checkbox'));
    expect(submitBtn).not.toBeDisabled();

    await user.click(submitBtn);
    await waitFor(() => expect(onImportedPlaylist).toHaveBeenCalledTimes(1));
    expect(captured.body).toMatchObject({
      confirmLargeImport: true,
      createProject: true,
    });
    expect(captured.body?.selectedVideoIds).toHaveLength(16);
  });

  it('F_182_projectBatchSubtitlesModalAutoMatchesAndUploadsSequentially', async () => {
    const user = userEvent.setup();
    const putUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/v1/me')) {
        return jsonRes(USER_F18);
      }
      if (url.includes('/transcript') && init?.method === 'POST') {
        putUrls.push(url);
        return jsonRes({
          documentId: 'doc-1',
          transcriptStatus: 'ready',
          transcriptSource: 'manual_srt',
          durationMs: 600_000,
          fromMs: 0,
          toMs: 1_800_000,
          nextFromMs: null,
          totalSegments: 2,
          segments: [],
        });
      }
      return jsonRes({});
    });

    const sources: ProjectSourceItem[] = [
      makeSource({ documentId: 'doc-1', title: 'Lezione 1 - Limiti', youtubeVideoId: 'vidOne11111' }),
      makeSource({ documentId: 'doc-2', title: 'Lezione 2 - Derivate', youtubeVideoId: 'vidTwo22222' }),
    ];
    const onCompleted = vi.fn();

    renderWithProviders(
      <ProjectBatchSubtitlesModal
        open={true}
        onOpenChange={vi.fn()}
        sources={sources}
        onCompleted={onCompleted}
      />
    );

    const file1 = new File(
      ['1\n00:00:00,000 --> 00:00:04,000\nPrima lezione sui limiti.\n'],
      'Lezione 01 [vidOne11111].it.srt',
      { type: 'text/plain' }
    );
    const file2 = new File(
      ['WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nSeconda lezione sulle derivate.\n'],
      'Corso - Lezione 02.vtt',
      { type: 'text/vtt' }
    );

    const fileInput = screen.getByTestId('batch-subtitles-file-input') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [file1, file2] } });

    const saveBtn = await screen.findByTestId('batch-subtitles-submit');
    expect(saveBtn).not.toBeDisabled();
    await user.click(saveBtn);

    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith(2));
    expect(putUrls).toEqual([
      '/api/v1/media/doc-1/transcript',
      '/api/v1/media/doc-2/transcript',
    ]);
  });

  it('F_184_deleteProjectConfirmDialogHidesCleanupOptionWhenZeroGroupedAndDefaultsOffOtherwise', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonRes(USER_F18));

    const baseProject: ProjectItem = {
      id: 'proj-del-1',
      title: 'Corso Chimica',
      description: null,
      color: 'green',
      lastActiveDocumentId: null,
      sourceCount: 2,
      aiEnabledCount: 2,
      groupedSourceCount: 0,
      sources: [],
      createdAt: '2026-12-04T09:00:00Z',
      updatedAt: '2026-12-04T09:00:00Z',
    };

    const onConfirm = vi.fn();
    const { rerender } = renderWithProviders(
      <DeleteProjectConfirmDialog
        project={baseProject}
        deleting={false}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />
    );

    expect(screen.queryByTestId('delete-project-cleanup-videos-checkbox')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('delete-project-confirm-submit'));
    expect(onConfirm).toHaveBeenCalledWith('proj-del-1', false);

    // Con groupedSourceCount > 0 la spunta compare ed è OFF di default
    onConfirm.mockClear();
    const groupedProject: ProjectItem = { ...baseProject, groupedSourceCount: 4 };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <I18nProvider>
            <MemoryRouter>
              <AuthProvider>
                <DeleteProjectConfirmDialog
                  project={groupedProject}
                  deleting={false}
                  onOpenChange={vi.fn()}
                  onConfirm={onConfirm}
                />
              </AuthProvider>
            </MemoryRouter>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    const checkbox = await screen.findByTestId('delete-project-cleanup-videos-checkbox');
    expect(checkbox).toHaveAttribute('aria-checked', 'false');
    await user.click(checkbox);
    expect(checkbox).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByTestId('delete-project-confirm-submit'));
    expect(onConfirm).toHaveBeenCalledWith('proj-del-1', true);
  });

  it('F_181_libraryPageKeepsHomeProjectsAndQuickEpisodesVisibleWhenAllItemsAreGrouped', async () => {
    const user = userEvent.setup();
    const groupedProject: ProjectItem = {
      id: 'proj-only-grouped',
      title: 'Corso Analisi 1',
      description: null,
      color: 'ink',
      lastActiveDocumentId: 'doc-ep-1',
      sourceCount: 2,
      aiEnabledCount: 2,
      groupedSourceCount: 2,
      youtubePlaylistId: 'PLanalisi001',
      sources: [
        makeSource({ documentId: 'doc-ep-1', title: 'Lezione 1 - Limiti', transcriptStatus: 'ready' }),
        makeSource({ documentId: 'doc-ep-2', title: 'Lezione 2 - Continuità', transcriptStatus: 'none' }),
      ],
      createdAt: '2026-12-04T09:00:00Z',
      updatedAt: '2026-12-04T09:00:00Z',
    };

    const requestedDocUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/v1/me')) {
        return jsonRes(USER_F18);
      }
      if (url.endsWith('/api/v1/projects')) {
        return jsonRes([groupedProject]);
      }
      if (url.endsWith('/api/v1/tags')) {
        return jsonRes([]);
      }
      if (url.includes('/api/v1/documents')) {
        requestedDocUrls.push(url);
        if (url.includes('includeGrouped=true')) {
          return jsonRes({
            items: [
              {
                id: 'doc-ep-1',
                title: 'Lezione 1 - Limiti',
                author: 'Canale Universitario',
                language: 'it',
                originalFormat: 'youtube',
                renderKind: 'media',
                category: 'media',
                hasCover: false,
                sizeBytes: 0,
                pageCount: null,
                progress: 0,
                status: 'ready',
                error: null,
                mediaSource: 'youtube',
                youtubeVideoId: 'dQw4w9WgXcQ',
                transcriptStatus: 'ready',
                tags: [],
                lastOpenedAt: null,
                createdAt: '2026-12-04T09:00:00Z',
              },
            ],
            nextCursor: null,
            totalCount: 1,
          });
        }
        return jsonRes({ items: [], nextCursor: null, totalCount: 0 });
      }
      return jsonRes({});
    });

    renderWithProviders(<AppRoutes />, '/library');

    // Anche con 0 documenti standalone, home-projects-section resta visibile!
    expect(await screen.findByTestId('home-projects-section')).toBeInTheDocument();
    expect(screen.getByTestId('home-project-card-proj-only-grouped')).toBeInTheDocument();
    expect(screen.getByTestId('library-only-grouped-state')).toBeInTheDocument();

    // Foglio rapido episodi sulla card progetto
    await user.click(screen.getByTestId('project-episodes-btn-proj-only-grouped'));
    expect(await screen.findByTestId('project-quick-episodes-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('quick-episode-link-doc-ep-1')).toHaveAttribute(
      'href',
      '/projects/proj-only-grouped?doc=doc-ep-1'
    );

    // Chiudi foglio e premi il toggle "Episodi dei progetti" -> carica con includeGrouped=true
    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('library-toggle-grouped'));
    await waitFor(() => {
      expect(requestedDocUrls.some((u) => u.includes('includeGrouped=true'))).toBe(true);
    });
    expect((await screen.findAllByText('Lezione 1 - Limiti')).length).toBeGreaterThan(0);
  });

  it('F_181_projectWorkspaceEmbedsMediaReaderWithoutDuplicateChromeAndSyncsTranscriptAndChapters', async () => {
    const user = userEvent.setup();
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1280,
    });

    try {
      let transcriptStatus: 'none' | 'ready' = 'none';
      const buildProject = (): ProjectItem => ({
        id: 'proj-yt-embedded',
        title: 'Corso Analisi 1',
        description: null,
        color: 'ink',
        lastActiveDocumentId: 'doc-yt-ep1',
        sourceCount: 1,
        aiEnabledCount: 1,
        groupedSourceCount: 1,
        youtubePlaylistId: 'PLanalisiEmb01',
        sources: [
          makeSource({
            documentId: 'doc-yt-ep1',
            title: 'Lezione 1 - Limiti notevoli',
            durationMs: 600_000,
            transcriptStatus,
            transcriptSource: transcriptStatus === 'ready' ? 'pasted' : null,
          }),
        ],
        createdAt: '2026-12-04T09:00:00Z',
        updatedAt: '2026-12-04T09:00:00Z',
      });

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/v1/me')) {
          return jsonRes(USER_F18);
        }
        if (url.endsWith('/api/v1/settings')) {
          return jsonRes({
            locale: 'it',
            readerPrefs: { theme: 'light', layout: 'paginated', pdfLayout: 'paginated' },
            translateTo: 'it',
            aiResponseLanguage: 'ui',
          });
        }
        if (url.endsWith('/api/v1/ai/keys')) {
          return jsonRes({ keys: [], defaultProvider: 'openrouter', defaultModel: 'openai/gpt-4o-mini' });
        }
        if (url.endsWith('/api/v1/exams') || url.endsWith('/api/v1/tags')) {
          return jsonRes([]);
        }
        if (url.endsWith('/api/v1/reader/preferences')) {
          return jsonRes({
            theme: 'light',
            fontFamily: 'Literata',
            fontSize: 18,
            lineHeight: 1.65,
            margin: 'medium',
            layout: 'paginated',
            pdfLayout: 'paginated',
          });
        }
        if (url.endsWith('/api/v1/projects/proj-yt-embedded')) {
          return jsonRes(buildProject());
        }
        if (url.endsWith('/api/v1/projects/proj-yt-embedded/notebook')) {
          return jsonRes({
            projectId: 'proj-yt-embedded',
            highlights: [],
            cards: [],
            notes: [],
          });
        }
        if (url.endsWith('/api/v1/projects/proj-yt-embedded/studio/artifacts')) {
          return jsonRes([]);
        }
        if (url.endsWith('/api/v1/documents/doc-yt-ep1')) {
          return jsonRes({
            id: 'doc-yt-ep1',
            title: 'Lezione 1 - Limiti notevoli',
            author: 'Canale Universitario',
            language: 'it',
            originalFormat: 'youtube',
            renderKind: 'media',
            category: 'media',
            hasCover: false,
            sizeBytes: 0,
            pageCount: null,
            progress: 0,
            status: 'ready',
            error: null,
            mediaSource: 'youtube',
            youtubeVideoId: 'dQw4w9WgXcQ',
            durationMs: 600_000,
            transcriptStatus,
            transcriptSource: transcriptStatus === 'ready' ? 'pasted' : null,
            tags: [],
            lastOpenedAt: null,
            createdAt: '2026-12-04T09:00:00Z',
          });
        }
        if (url.endsWith('/api/v1/documents/doc-yt-ep1/position')) {
          return jsonRes({ documentId: 'doc-yt-ep1', locator: null, progress: 0 });
        }
        if (
          url.endsWith('/api/v1/documents/doc-yt-ep1/highlights') ||
          url.endsWith('/api/v1/documents/doc-yt-ep1/notes') ||
          url.includes('/api/v1/cards')
        ) {
          return jsonRes([]);
        }
        if (url.includes('/api/v1/media/doc-yt-ep1/chapters')) {
          return jsonRes({
            documentId: 'doc-yt-ep1',
            chapters: [
              {
                id: 'ch-yt-1',
                idx: 0,
                startMs: 90_000,
                endMs: 300_000,
                title: 'Limite notevole del seno',
                summary: null,
                source: 'youtube',
              },
            ],
          });
        }
        if (url.includes('/api/v1/media/doc-yt-ep1/transcript')) {
          if (method === 'POST') {
            transcriptStatus = 'ready';
            return jsonRes({
              documentId: 'doc-yt-ep1',
              transcriptStatus: 'ready',
              transcriptSource: 'pasted',
              durationMs: 600_000,
              fromMs: 0,
              toMs: 1_800_000,
              nextFromMs: null,
              totalSegments: 1,
              segments: [
                {
                  id: 'seg-yt-1',
                  idx: 0,
                  startMs: 0,
                  endMs: 12_000,
                  text: 'Introduzione ai limiti notevoli.',
                },
              ],
            });
          }
          return jsonRes({
            documentId: 'doc-yt-ep1',
            transcriptStatus,
            transcriptSource: transcriptStatus === 'ready' ? 'pasted' : null,
            durationMs: 600_000,
            fromMs: 0,
            toMs: 1_800_000,
            nextFromMs: null,
            totalSegments: transcriptStatus === 'ready' ? 1 : 0,
            segments:
              transcriptStatus === 'ready'
                ? [
                    {
                      id: 'seg-yt-1',
                      idx: 0,
                      startMs: 0,
                      endMs: 12_000,
                      text: 'Introduzione ai limiti notevoli.',
                    },
                  ]
                : [],
          });
        }
        return jsonRes({});
      });

      renderWithProviders(<AppRoutes />, '/projects/proj-yt-embedded');

      const mediaRoot = await screen.findByTestId('media-reader-root');
      expect(mediaRoot).toBeInTheDocument();
      // Nessun secondo <header> né <main> annidato dentro MediaReaderView embedded
      expect(mediaRoot.querySelector('header')).toBeNull();
      expect(mediaRoot.querySelector('main')).toBeNull();
      // Un solo pulsante AI e un solo pulsante Quaderno nell'intera pagina
      expect(screen.getAllByTestId('reader-ai-button')).toHaveLength(1);
      expect(screen.getAllByRole('button', { name: 'Sottolineature e note' })).toHaveLength(1);
      expect(screen.getAllByRole('link', { name: 'Torna alla libreria' })).toHaveLength(1);

      // Il sottotitolo dell'header Progetto mostra il minutaggio video e NON "% del libro"
      const subtitle = screen.getByTestId('project-header-subtitle');
      expect(subtitle).toHaveTextContent('Lezione 1 - Limiti notevoli · 00:00 / 10:00');
      expect(subtitle).not.toHaveTextContent('del libro');

      // Incollando una trascrizione nel lettore il badge della sorgente nella colonna sinistra si aggiorna subito
      expect(screen.getByTestId('project-source-transcript-badge-doc-yt-ep1')).toHaveTextContent(
        /Senza trascrizione/i
      );
      await user.click(screen.getByTestId('media-paste-transcript-btn'));
      await user.type(
        await screen.findByTestId('media-paste-textarea'),
        '00:00\nIntroduzione ai limiti notevoli.'
      );
      await user.click(screen.getByTestId('media-save-pasted-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('project-source-transcript-badge-doc-yt-ep1')).toHaveTextContent(
          /Trascrizione pronta/i
        );
      });

      // La scheda Indice della colonna sinistra mostra i capitoli del video (non stato vuoto PDF)
      await user.click(screen.getByTestId('project-left-tab-toc'));
      expect(await screen.findByTestId('project-media-chapter-0')).toHaveTextContent(
        'Limite notevole del seno'
      );
      expect(screen.getByTestId('project-media-chapter-0')).toHaveTextContent('01:30');
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
    }
  });

  it('Opzione A — Video YouTube standalone /read/:id su desktop usa Workspace 3 colonne, Compatta video e capitolo -> Studio AI', async () => {
    const user = userEvent.setup();
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1280,
    });

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/api/v1/me')) {
          return jsonRes(USER_F18);
        }
        if (url.endsWith('/api/v1/settings')) {
          return jsonRes({
            locale: 'it',
            readerPrefs: {},
            defaultProvider: null,
            defaultModel: null,
            aiResponseLanguage: 'ui',
            translateTo: 'it',
          });
        }
        if (url.endsWith('/api/v1/ai/keys')) {
          return jsonRes({ keys: [], defaultProvider: null, defaultModel: null });
        }
        if (url.endsWith('/api/v1/documents/doc-yt-standalone')) {
          return jsonRes({
            id: 'doc-yt-standalone',
            title: 'Il video con Meloni e Mattarella',
            author: 'Marco Rocci',
            language: 'it',
            originalFormat: 'youtube',
            renderKind: 'media',
            category: 'media',
            hasCover: false,
            sizeBytes: 0,
            pageCount: null,
            progress: 0,
            status: 'ready',
            error: null,
            mediaSource: 'youtube',
            youtubeVideoId: 'dQw4w9WgXcQ',
            durationMs: 191_000,
            transcriptStatus: 'ready',
            transcriptSource: 'youtube_oauth',
            tags: [],
            lastOpenedAt: null,
            createdAt: '2026-12-07T18:00:00Z',
          });
        }
        if (url.endsWith('/api/v1/documents/doc-yt-standalone/position')) {
          return jsonRes({ documentId: 'doc-yt-standalone', locator: null, progress: 0 });
        }
        if (
          url.endsWith('/api/v1/documents/doc-yt-standalone/highlights') ||
          url.endsWith('/api/v1/documents/doc-yt-standalone/notes') ||
          url.includes('/api/v1/cards') ||
          url.includes('/api/v1/studio/artifacts')
        ) {
          return jsonRes([]);
        }
        if (url.includes('/api/v1/media/doc-yt-standalone/chapters')) {
          return jsonRes({
            documentId: 'doc-yt-standalone',
            chapters: [
              {
                id: 'ch-standalone-1',
                idx: 0,
                startMs: 0,
                endMs: 191_000,
                title: 'Il video con Meloni e Mattarella',
                summary: null,
                source: 'youtube',
              },
            ],
          });
        }
        if (url.includes('/api/v1/media/doc-yt-standalone/transcript')) {
          return jsonRes({
            documentId: 'doc-yt-standalone',
            transcriptStatus: 'ready',
            transcriptSource: 'youtube_oauth',
            durationMs: 191_000,
            fromMs: 0,
            toMs: 1_800_000,
            nextFromMs: null,
            totalSegments: 1,
            segments: [
              {
                id: 'seg-clean-1',
                idx: 0,
                startMs: 1_160,
                endMs: 8_050,
                text: "stai scorrendo Facebook e a un certo punto ti compare un video, c'è Giorgia Meloni.",
              },
            ],
          });
        }
        return jsonRes({});
      });

      renderWithProviders(<AppRoutes />, '/read/doc-yt-standalone');

      const mediaRoot = await screen.findByTestId('media-reader-root');
      expect(mediaRoot).toBeInTheDocument();
      // Workspace 3 colonne unificato: shell unica, colonna destra Studio AI aperta di default, nessun doppio header/main
      expect(screen.getByTestId('reader-shell')).toBeInTheDocument();
      expect(screen.getByTestId('ai-desktop-sidebar')).toBeInTheDocument();
      expect(mediaRoot.querySelector('header')).toBeNull();
      expect(mediaRoot.querySelector('main')).toBeNull();
      expect(screen.getAllByTestId('reader-ai-button')).toHaveLength(1);

      // Sottotitolo header mostra autore e minutaggio 00:00 / 03:11 (mai "% del libro")
      const headerSub = screen.getByTestId('reader-header-subtitle');
      expect(headerSub).toHaveTextContent('Marco Rocci · 00:00 / 03:11');
      expect(headerSub).not.toHaveTextContent('del libro');

      // Pulsante Compatta video collassa lo stage senza smontarlo e mostra la pillola minutaggio
      const collapseBtn = screen.getByTestId('media-collapse-player-button');
      expect(collapseBtn).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByTestId('media-collapsed-time-pill')).toBeNull();

      await user.click(collapseBtn);
      expect(collapseBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('media-collapsed-time-pill')).toHaveTextContent('00:00 / 03:11');

      await user.click(collapseBtn);
      expect(collapseBtn).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByTestId('media-collapsed-time-pill')).toBeNull();

      // Colonna sinistra Indice con capitolo video e pulsante ✨ per pre-impostare il range Studio AI
      expect(await screen.findByTestId('project-media-chapter-0')).toHaveTextContent(
        'Il video con Meloni e Mattarella'
      );
      const useRangeBtn = screen.getByTestId('media-chapter-use-range-0');
      await user.click(useRangeBtn);
      expect(screen.getByTestId('ai-desktop-sidebar')).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
    }
  });

  it('ADR0011_projectBatchSubtitlesModalSyncsYouTubeCaptionsSequentiallyAndHandlesMixedOutcomes', async () => {
    const user = userEvent.setup();
    const calledUrls: string[] = [];
    const linkedUser: MeProfile = {
      ...USER_F18,
      youtubeLinked: true,
      youtubeChannelTitle: 'Canale Marco',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/v1/me')) {
        return jsonRes(linkedUser);
      }
      if (url.endsWith('/transcript/youtube') && init?.method === 'POST') {
        calledUrls.push(url);
        if (url.includes('/doc-yt-1/')) {
          return jsonRes({
            documentId: 'doc-yt-1',
            transcriptStatus: 'ready',
            transcriptSource: 'youtube_oauth',
            durationMs: 600_000,
            fromMs: 0,
            toMs: 1_800_000,
            nextFromMs: null,
            totalSegments: 1,
            segments: [
              { id: 's-1', idx: 0, startMs: 0, endMs: 5000, text: 'Prima lezione pronta.' },
            ],
          });
        }
        if (url.includes('/doc-yt-2/')) {
          return new Response(
            JSON.stringify({
              type: 'https://ancora.study/problems/youtube-video-not-owned',
              code: 'youtube-video-not-owned',
              title: 'Altro canale',
              status: 422,
              detail: 'Video pubblicato su un altro canale.',
            }),
            { status: 422, headers: { 'Content-Type': 'application/problem+json' } }
          );
        }
        return new Response(
          JSON.stringify({
            type: 'https://ancora.study/problems/youtube-captions-not-found',
            code: 'youtube-captions-not-found',
            title: 'Nessun sottotitolo',
            status: 422,
            detail: 'Nessuna traccia sottotitoli disponibile.',
          }),
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } }
        );
      }
      return jsonRes({});
    });

    const sources: ProjectSourceItem[] = [
      makeSource({ documentId: 'doc-yt-1', title: 'Lezione 1 Propria', youtubeVideoId: 'vidOwn00001' }),
      makeSource({ documentId: 'doc-yt-2', title: 'Lezione 2 Esterna', youtubeVideoId: 'vidExt00002' }),
      makeSource({ documentId: 'doc-yt-3', title: 'Lezione 3 Senza Sub', youtubeVideoId: 'vidNoSub003' }),
    ];
    const onCompleted = vi.fn();

    renderWithProviders(
      <ProjectBatchSubtitlesModal
        open={true}
        onOpenChange={vi.fn()}
        sources={sources}
        onCompleted={onCompleted}
      />
    );

    const syncBtn = await screen.findByTestId('batch-youtube-sync-btn');
    await user.click(syncBtn);

    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith(1));
    expect(calledUrls).toEqual([
      '/api/v1/media/doc-yt-1/transcript/youtube',
      '/api/v1/media/doc-yt-2/transcript/youtube',
      '/api/v1/media/doc-yt-3/transcript/youtube',
    ]);
    expect(await screen.findByTestId('batch-youtube-sync-summary')).toHaveTextContent(
      /Sottotitoli scaricati da YouTube per 1 video/i
    );
    expect(screen.getByTestId('batch-youtube-row-doc-yt-1')).toHaveTextContent(/Scaricati/i);
    expect(screen.getByTestId('batch-youtube-row-doc-yt-2')).toHaveTextContent(/Altro canale/i);
    expect(screen.getByTestId('batch-youtube-row-doc-yt-3')).toHaveTextContent(
      /Nessun sottotitolo/i
    );
  });

  it('ADR0011_projectBatchSubtitlesModalStopsOnQuotaExceededAndShowsConnectLinkWhenUnlinked', async () => {
    const user = userEvent.setup();
    const calledUrls: string[] = [];
    let linked = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/v1/me')) {
        return jsonRes({
          ...USER_F18,
          youtubeLinked: linked,
          youtubeChannelTitle: linked ? 'Canale Marco' : null,
        });
      }
      if (url.endsWith('/transcript/youtube') && init?.method === 'POST') {
        calledUrls.push(url);
        if (url.includes('/doc-q-1/')) {
          return jsonRes({
            documentId: 'doc-q-1',
            transcriptStatus: 'ready',
            transcriptSource: 'youtube_oauth',
            durationMs: 600_000,
            fromMs: 0,
            toMs: 1_800_000,
            nextFromMs: null,
            totalSegments: 1,
            segments: [],
          });
        }
        return new Response(
          JSON.stringify({
            type: 'https://ancora.study/problems/youtube-quota-exceeded',
            code: 'youtube-quota-exceeded',
            title: 'Quota YouTube esaurita',
            status: 503,
            detail: 'Quota giornaliera API YouTube temporaneamente esaurita.',
          }),
          { status: 503, headers: { 'Content-Type': 'application/problem+json' } }
        );
      }
      return jsonRes({});
    });

    const sources: ProjectSourceItem[] = [
      makeSource({ documentId: 'doc-q-1', title: 'Video 1', youtubeVideoId: 'vidQ0000001' }),
      makeSource({ documentId: 'doc-q-2', title: 'Video 2', youtubeVideoId: 'vidQ0000002' }),
      makeSource({ documentId: 'doc-q-3', title: 'Video 3', youtubeVideoId: 'vidQ0000003' }),
    ];
    const onCompleted = vi.fn();

    const first = renderWithProviders(
      <ProjectBatchSubtitlesModal
        open={true}
        onOpenChange={vi.fn()}
        sources={sources}
        onCompleted={onCompleted}
      />
    );

    const syncBtn = await screen.findByTestId('batch-youtube-sync-btn');
    await user.click(syncBtn);

    expect(await screen.findByTestId('batch-youtube-sync-alert')).toHaveTextContent(
      /Quota giornaliera API YouTube/i
    );
    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith(1));
    // Video 3 non deve essere chiamato dopo lo stop per 503 quotaExceeded
    expect(calledUrls).toEqual([
      '/api/v1/media/doc-q-1/transcript/youtube',
      '/api/v1/media/doc-q-2/transcript/youtube',
    ]);
    expect(screen.getByTestId('batch-youtube-row-doc-q-3')).toHaveTextContent(/Interrotto/i);
    first.unmount();

    // Utente senza canale YouTube collegato -> link /profile, nessun pulsante sync
    linked = false;
    renderWithProviders(
      <ProjectBatchSubtitlesModal
        open={true}
        onOpenChange={vi.fn()}
        sources={sources}
        onCompleted={vi.fn()}
      />
    );
    expect(await screen.findByTestId('batch-youtube-connect-profile-link')).toHaveAttribute(
      'href',
      '/profile'
    );
    expect(screen.queryByTestId('batch-youtube-sync-btn')).toBeNull();
  });
});
