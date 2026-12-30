import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import {
  buildProjectMarkdownExportUrl,
  createProjectApi,
  createProjectNoteApi,
  deleteProjectApi,
  deleteProjectStudioArtifactApi,
  fetchProjectApi,
  fetchProjectNotebookApi,
  fetchProjectsApi,
  fetchProjectStudioArtifactsApi,
  patchProjectApi,
  patchProjectSourceApi,
  type ProjectItem,
  replaceProjectSourcesApi,
} from '../lib/projectsApi';
import { ThemeProvider } from '../theme/ThemeProvider';

const USER_PROJ: MeProfile = {
  id: '00000000-0000-0000-0000-000000000110',
  email: 'progetti@ancora.study',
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
  createdAt: '2026-11-21T00:00:00Z',
};

async function buildTinyEpub(title: string, chapterBody: string): Promise<Uint8Array> {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  await writer.add('mimetype', new TextReader('application/epub+zip'), {
    level: 0,
    useWebWorkers: false,
  });
  await writer.add(
    'META-INF/container.xml',
    new TextReader(
      `<?xml version="1.0" encoding="UTF-8"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`
    ),
    { level: 0, useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/content.opf',
    new TextReader(
      `<?xml version="1.0" encoding="UTF-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="uid">urn:uuid:1111</dc:identifier>
          <dc:title>${title}</dc:title>
          <dc:language>it</dc:language>
        </metadata>
        <manifest>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`
    ),
    { level: 0, useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/ch1.xhtml',
    new TextReader(
      `<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>${title}</title></head>
        <body><h1>${title}</h1><p>${chapterBody}</p></body>
      </html>`
    ),
    { level: 0, useWebWorkers: false }
  );
  return writer.close();
}

describe('Fase 10 — Progetti di Studio Multi-Sorgente (F-110..F-116)', () => {
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'XSRF-TOKEN=f10-csrf';
    window.localStorage.setItem('ancora.locale', 'it');
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1280,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: origInnerWidth,
    });
  });

  it('F_110_projectsApiCoversAllTypedEndpointsAndFallbacks', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? 'GET';

      if (url.endsWith('/api/v1/projects') && method === 'GET') {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/projects') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'p1', title: 'Nuovo', sources: [] }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/projects/p1') && method === 'GET') {
        return new Response(JSON.stringify({ id: 'p1', title: 'Nuovo', sources: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/projects/p1') && method === 'PATCH') {
        return new Response(JSON.stringify({ id: 'p1', title: 'Rinominato', sources: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/projects/p1/sources') && method === 'PUT') {
        return new Response(JSON.stringify({ id: 'p1', title: 'Rinominato', sources: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/projects/p1/sources/d1') && method === 'PATCH') {
        return new Response(JSON.stringify({ id: 'p1', title: 'Rinominato', sources: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/projects/p1/notebook') && method === 'GET') {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/projects/p1/notes') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'n1', body: 'Nota' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/projects/p1/studio/artifacts') && method === 'GET') {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });

    expect(await fetchProjectsApi()).toEqual([]);
    expect((await createProjectApi({ title: 'Nuovo', documentIds: ['d1'] })).id).toBe('p1');
    expect((await fetchProjectApi('p1')).id).toBe('p1');
    expect((await patchProjectApi('p1', { title: 'Rinominato' })).title).toBe('Rinominato');
    expect((await replaceProjectSourcesApi('p1', ['d1'])).id).toBe('p1');
    expect((await patchProjectSourceApi('p1', 'd1', { aiEnabled: false })).id).toBe('p1');
    expect(await fetchProjectNotebookApi('p1')).toEqual({
      projectId: 'p1',
      highlights: [],
      cards: [],
      notes: [],
    });
    expect((await createProjectNoteApi('p1', 'Nota')).id).toBe('n1');
    expect(await fetchProjectStudioArtifactsApi('p1')).toEqual([]);
    await deleteProjectStudioArtifactApi('p1', 'a1');
    await deleteProjectApi('p1');
    expect(buildProjectMarkdownExportUrl('p1')).toBe('/api/v1/projects/p1/export.md');
  });

  it('F_110_F_111_F_113_F_116_createsProjectFromLibrarySwitchesEpubSourcesInWorkspaceManagesNotesAndFiltersStudy', async () => {
    const epubOne = await buildTinyEpub('Manuale Algoritmi', 'Capitolo su Merge Sort e Alberi');
    const epubTwo = await buildTinyEpub('Appunti Grafi', 'Capitolo su Dijkstra e Bellman-Ford');

    const docs: Array<{
      id: string;
      title: string;
      author: string;
      language: string;
      originalFormat: string;
      renderKind: 'ebook' | 'media';
      status: 'uploaded' | 'processing' | 'ready' | 'failed';
      sizeBytes: number;
      pageCount: number | null;
      durationMs: number | null;
      hasCover: boolean;
      readingProgress: number;
      tags: Array<{ id: string; name: string }>;
      createdAt: string;
      updatedAt: string;
      category?: string;
      error?: string | null;
      progress?: number;
    }> = [
      {
        id: 'doc-1',
        title: 'Manuale Algoritmi',
        author: 'Cormen',
        language: 'it',
        originalFormat: 'epub',
        renderKind: 'ebook',
        status: 'ready',
        sizeBytes: epubOne.byteLength,
        pageCount: null,
        durationMs: null,
        hasCover: false,
        readingProgress: 0.3,
        tags: [{ id: 'tag-cs', name: 'informatica' }],
        createdAt: '2026-11-21T08:00:00Z',
        updatedAt: '2026-11-21T08:00:00Z',
      },
      {
        id: 'doc-2',
        title: 'Appunti Grafi',
        author: 'Rossi',
        language: 'it',
        originalFormat: 'epub',
        renderKind: 'ebook',
        status: 'ready',
        sizeBytes: epubTwo.byteLength,
        pageCount: null,
        durationMs: null,
        hasCover: false,
        readingProgress: 0.4,
        tags: [{ id: 'tag-cs', name: 'informatica' }],
        createdAt: '2026-11-21T08:05:00Z',
        updatedAt: '2026-11-21T08:05:00Z',
      },
    ];

    const projectsStore: ProjectItem[] = [];
    const projNotes: Array<{
      id: string;
      documentId: string | null;
      documentTitle: string | null;
      projectId: string | null;
      body: string;
      createdAt: string;
      updatedAt: string;
    }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      const path = url.pathname;
      const method = init?.method ?? 'GET';

      if (rawUrl.includes('garage.local/one.epub')) {
        const copy = new Uint8Array(epubOne.byteLength);
        copy.set(epubOne);
        return new Response(copy, {
          status: 200,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(copy.byteLength),
          },
        });
      }
      if (rawUrl.includes('garage.local/two.epub')) {
        const copy = new Uint8Array(epubTwo.byteLength);
        copy.set(epubTwo);
        return new Response(copy, {
          status: 200,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(copy.byteLength),
          },
        });
      }

      if (path === '/api/v1/tags') {
        return new Response(
          JSON.stringify([{ id: 'tag-cs', name: 'informatica', documentCount: 2 }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path === '/api/v1/documents' && method === 'GET') {
        return new Response(JSON.stringify({ items: docs, totalCount: docs.length }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/media/youtube' && method === 'POST') {
        const ytDoc: (typeof docs)[number] = {
          id: 'doc-yt-fly',
          title: 'Lezione YouTube Dijkstra',
          author: 'Prof. Rossi',
          language: 'it',
          originalFormat: 'youtube',
          renderKind: 'media',
          category: 'media',
          sizeBytes: 0,
          status: 'processing',
          error: null,
          progress: 0,
          pageCount: null,
          durationMs: 600000,
          hasCover: false,
          readingProgress: 0,
          tags: [{ id: 'tag-cs', name: 'informatica' }],
          createdAt: '2026-11-21T09:02:00Z',
          updatedAt: '2026-11-21T09:02:00Z',
        };
        docs.unshift(ytDoc);
        return new Response(JSON.stringify(ytDoc), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/me' && method === 'GET') {
        return new Response(JSON.stringify(USER_PROJ), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/projects' && method === 'GET') {
        return new Response(JSON.stringify(projectsStore), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/projects' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          title: string;
          description?: string;
          color?: ProjectItem['color'];
          documentIds?: string[];
        };
        const selected = (body.documentIds ?? [])
          .map((id) => docs.find((d) => d.id === id))
          .filter(Boolean) as typeof docs;
        const created: ProjectItem = {
          id: 'proj-cs',
          title: body.title,
          description: body.description ?? null,
          color: body.color ?? 'amber',
          lastActiveDocumentId: selected[0]?.id ?? null,
          sourceCount: selected.length,
          aiEnabledCount: selected.length,
          sources: selected.map((d, idx) => ({
            documentId: d.id,
            title: d.title,
            author: d.author,
            language: d.language,
            originalFormat: 'epub',
            renderKind: 'ebook',
            status: 'ready',
            pageCount: null,
            durationMs: null,
            hasCover: false,
            position: idx,
            aiEnabled: true,
            readingProgress: 0.3,
            addedAt: '2026-11-21T09:00:00Z',
          })),
          createdAt: '2026-11-21T09:00:00Z',
          updatedAt: '2026-11-21T09:00:00Z',
        };
        projectsStore.splice(0, projectsStore.length, created);
        return new Response(JSON.stringify(created), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/projects/proj-cs' && method === 'GET') {
        return new Response(JSON.stringify(projectsStore[0]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/projects/proj-cs' && method === 'PATCH') {
        const patch = JSON.parse(String(init?.body ?? '{}')) as {
          title?: string;
          description?: string;
          clearDescription?: boolean;
          color?: ProjectItem['color'];
        };
        const p = projectsStore[0]!;
        if (patch.title) {
          p.title = patch.title;
        }
        if (patch.clearDescription) {
          p.description = null;
        } else if (typeof patch.description === 'string') {
          p.description = patch.description;
        }
        if (patch.color) {
          p.color = patch.color;
        }
        return new Response(JSON.stringify(p), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/projects/proj-cs/sources' && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { documentIds: string[] };
        const p = projectsStore[0]!;
        const selected = (body.documentIds ?? [])
          .map((id) => docs.find((d) => d.id === id))
          .filter(Boolean) as typeof docs;
        p.sources = selected.map((d, idx) => ({
          documentId: d.id,
          title: d.title,
          author: d.author,
          language: d.language,
          originalFormat: d.originalFormat,
          renderKind: d.renderKind as 'ebook' | 'media',
          status: d.status,
          pageCount: null,
          durationMs: d.durationMs,
          hasCover: false,
          position: idx,
          aiEnabled: true,
          readingProgress: 0.3,
          addedAt: '2026-11-21T09:00:00Z',
        }));
        p.sourceCount = p.sources.length;
        p.aiEnabledCount = p.sources.length;
        return new Response(JSON.stringify(p), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path.startsWith('/api/v1/projects/proj-cs/sources/') && method === 'PATCH') {
        const targetId = path.split('/').pop()!;
        const patch = JSON.parse(String(init?.body ?? '{}')) as {
          aiEnabled?: boolean;
          markActive?: boolean;
        };
        const p = projectsStore[0]!;
        if (typeof patch.aiEnabled === 'boolean') {
          p.sources = p.sources.map((s) =>
            s.documentId === targetId ? { ...s, aiEnabled: patch.aiEnabled! } : s
          );
          p.aiEnabledCount = p.sources.filter((s) => s.aiEnabled).length;
        }
        if (patch.markActive) {
          p.lastActiveDocumentId = targetId;
        }
        return new Response(JSON.stringify(p), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/projects/proj-cs/notebook') {
        return new Response(
          JSON.stringify({
            projectId: 'proj-cs',
            highlights: [],
            cards: [],
            notes: projNotes,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path === '/api/v1/projects/proj-cs/notes' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { body: string };
        const n = {
          id: 'pn-1',
          documentId: null,
          documentTitle: null,
          projectId: 'proj-cs',
          body: body.body,
          createdAt: '2026-11-21T09:10:00Z',
          updatedAt: '2026-11-21T09:10:00Z',
        };
        projNotes.unshift(n);
        return new Response(JSON.stringify(n), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/notes/pn-1' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { body: string };
        return new Response(
          JSON.stringify({
            id: 'pn-1',
            body: body.body,
            updatedAt: '2026-11-21T09:12:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path === '/api/v1/notes/pn-1' && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }

      if (path === '/api/v1/projects/proj-cs/studio/artifacts') {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/documents/doc-1' || path === '/api/v1/documents/doc-2') {
        const found = docs.find((d) => path.endsWith(d.id))!;
        return new Response(JSON.stringify(found), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/documents/doc-1/content-url') {
        return new Response(
          JSON.stringify({
            url: 'https://garage.local/one.epub',
            renderKind: 'ebook',
            originalFormat: 'epub',
            sizeBytes: epubOne.byteLength,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path === '/api/v1/documents/doc-2/content-url') {
        return new Response(
          JSON.stringify({
            url: 'https://garage.local/two.epub',
            renderKind: 'ebook',
            originalFormat: 'epub',
            sizeBytes: epubTwo.byteLength,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path.endsWith('/position')) {
        return new Response(
          JSON.stringify({ locator: null, progress: 0.25, updatedAt: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path === '/api/v1/ai/keys') {
        return new Response(
          JSON.stringify({ keys: [], defaultProvider: null, defaultModel: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path === '/api/v1/settings' || path === '/api/v1/reader/preferences') {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (path === '/api/v1/sync') {
        return new Response(
          JSON.stringify({
            serverTime: '2026-11-21T09:15:00Z',
            hasMore: false,
            appliedOpIds: [],
            highlights: [],
            notes: [],
            positions: [],
            cards: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path === '/api/v1/review/stats') {
        return new Response(
          JSON.stringify({
            dueNow: 2,
            dueDocumentCount: 1,
            estimatedMinutes: 2,
            totalCards: 4,
            reviewedToday: 1,
            currentStreakDays: 2,
            documents: [],
            dailyReviews: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (path === '/api/v1/cards' || path.endsWith('/highlights') || path.endsWith('/notes')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(null, { status: 204 });
    });

    const user = userEvent.setup({ delay: null });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={USER_PROJ}>
              <MemoryRouter initialEntries={['/library']}>
                <AppRoutes />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    // 1. Verifica visibilità sezione Progetti in Home e pulsante + in sidebar, poi crea progetto
    expect(await screen.findByTestId('home-projects-section')).toBeVisible();
    expect(screen.getByTestId('sidebar-new-project')).toBeInTheDocument();
    const newProjBtn = await screen.findByTestId('library-new-project');
    await user.click(newProjBtn);

    expect(await screen.findByTestId('project-sources-modal')).toBeVisible();
    await user.type(screen.getByTestId('project-title-input'), 'Corso Algoritmi');
    await user.type(screen.getByTestId('project-description-input'), 'Manuale + appunti grafi');
    await user.click(screen.getByTestId('project-color-amber'));
    await user.click(await screen.findByTestId('project-picker-tag-tag-cs'));
    await user.click(await screen.findByTestId('project-select-tag-docs'));
    await user.click(screen.getByTestId('project-save-submit'));

    // 2. Entra automaticamente in /projects/proj-cs con 3 colonne attive e SENZA tab centrali ridondanti
    expect(await screen.findByTestId('reader-left-column')).toBeVisible();
    expect(screen.queryByTestId('project-center-tabs')).toBeNull();
    expect(screen.getByTestId('ai-desktop-sidebar')).toBeVisible();

    // 2b. Rinomina inline stile Google Docs + modifica colore/descrizione dal popover dell'header
    await user.click(screen.getByTestId('project-header-title-btn'));
    const titleInlineInput = screen.getByTestId('project-header-title-input');
    await user.clear(titleInlineInput);
    await user.type(titleInlineInput, 'Corso Algoritmi Avanzato{Enter}');
    expect(await screen.findByTestId('project-header-title-btn')).toHaveTextContent(
      'Corso Algoritmi Avanzato'
    );

    await user.click(screen.getByTestId('project-header-meta-btn'));
    expect(await screen.findByTestId('project-header-popover')).toBeVisible();
    await user.click(screen.getByTestId('project-popover-color-green'));
    const popDesc = screen.getByTestId('project-popover-desc-input');
    await user.clear(popDesc);
    await user.type(popDesc, 'Obiettivo: 30 e lode');
    await user.click(screen.getByTestId('project-popover-save-desc'));
    await waitFor(() => {
      expect(screen.queryByTestId('project-header-popover')).toBeNull();
    });

    // 2c. Caricamento sorgente al volo (link YouTube) direttamente da «Gestisci sorgenti»
    await user.click(screen.getByTestId('project-manage-sources-btn'));
    expect(await screen.findByTestId('project-sources-modal')).toBeVisible();
    await user.click(screen.getByTestId('project-toggle-link-btn'));
    await user.type(
      screen.getByTestId('project-link-url-input'),
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    );
    await user.click(screen.getByTestId('project-add-link-submit'));
    const newYtOption = await screen.findByTestId('project-source-option-doc-yt-fly');
    expect(newYtOption).toHaveAttribute('aria-checked', 'true');
    expect(newYtOption).toHaveTextContent('Elaborazione…');
    await user.click(screen.getByTestId('project-save-submit'));
    await waitFor(() => {
      expect(screen.queryByTestId('project-sources-modal')).toBeNull();
    });
    expect(await screen.findByTestId('project-source-open-doc-yt-fly')).toBeVisible();

    // 2d. Selettore vista Impaginato / Scorrimento nel footer (Opzione 4)
    const footerScrolledBtn = screen.getByTestId('footer-layout-scrolled');
    await user.click(footerScrolledBtn);
    expect(footerScrolledBtn).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByTestId('footer-layout-paginated'));
    expect(screen.getByTestId('footer-layout-paginated')).toHaveAttribute('aria-pressed', 'true');

    // Toggle [✓] su doc-2 nella colonna sinistra
    const aiToggle2 = screen.getByTestId('project-source-ai-toggle-doc-2');
    expect(aiToggle2).toHaveAttribute('aria-pressed', 'true');
    await user.click(aiToggle2);
    expect(aiToggle2).toHaveAttribute('aria-pressed', 'false');

    // Cambia sorgente al centro cliccando Appunti Grafi nella colonna sinistra senza smontare il pannello destro
    await user.click(screen.getByTestId('project-source-open-doc-2'));
    await waitFor(() => {
      expect(screen.getByTestId('project-source-open-doc-2')).toHaveAttribute(
        'aria-current',
        'true'
      );
    });

    // Passa a Indice nella colonna sinistra e torna a Sorgenti
    await user.click(screen.getByTestId('project-left-tab-toc'));
    await user.click(screen.getByTestId('project-left-tab-sources'));

    // 3. Quaderno del progetto: crea, modifica ed elimina una nota generale di progetto
    await user.click(await screen.findByTestId('studio-tab-notebook'));
    await user.type(screen.getByTestId('notebook-free-note-input'), 'Nota di progetto iniziale');
    await user.click(screen.getByRole('button', { name: /Aggiungi nota/i }));
    expect(await screen.findByText('Nota di progetto iniziale')).toBeVisible();

    await user.click(screen.getByTestId('notebook-edit-note-button'));
    const editArea = screen.getByTestId('notebook-edit-note-textarea');
    await user.clear(editArea);
    await user.type(editArea, 'Nota di progetto aggiornata');
    await user.click(screen.getByTestId('notebook-save-note-edit'));
    expect(await screen.findByText('Nota di progetto aggiornata')).toBeVisible();

    await user.click(screen.getByRole('button', { name: /Elimina nota/i }));
    await waitFor(() => {
      expect(screen.queryByText('Nota di progetto aggiornata')).not.toBeInTheDocument();
    });

    // 4. Torna in Libreria, attiva la vista Progetti e poi verifica il filtro in Studio FSRS
    await user.click(screen.getByRole('link', { name: /Libreria/i }));
    await user.click(await screen.findByTestId('library-filter-projects'));
    expect(
      await screen.findByRole('heading', { name: 'Corso Algoritmi Avanzato' })
    ).toBeVisible();

    await user.click(screen.getByRole('link', { name: /Studio/i }));
    const studyProjChip = await screen.findByTestId('study-project-proj-cs');
    expect(screen.queryByTestId('study-project-exam-link')).toBeNull();
    await user.click(studyProjChip);
    expect(studyProjChip).toHaveAttribute('aria-pressed', 'true');
    const examLink = screen.getByTestId('study-project-exam-link');
    expect(examLink).toHaveAttribute('href', '/projects/proj-cs/exam');
    expect(examLink).toHaveTextContent('Corso Algoritmi Avanzato');
    await user.click(screen.getByTestId('study-project-all'));
    expect(screen.queryByTestId('study-project-exam-link')).toBeNull();
  }, 45_000);

  it('ADR 0012: colonna Fonti Progetto gestisce master checkbox AI, Solo aperta e filtro Con trascrizione', async () => {
    const user = userEvent.setup();
    const batchPayloads: Array<Record<string, unknown>> = [];
    let currentSources = [
      {
        documentId: 'vid-a',
        title: 'Lezione 1 · Tango',
        author: 'Maestro',
        language: 'it',
        originalFormat: 'youtube',
        renderKind: 'media' as const,
        status: 'ready' as const,
        pageCount: null,
        durationMs: 300_000,
        hasCover: false,
        position: 0,
        aiEnabled: true,
        readingProgress: 0,
        addedAt: '2026-12-09T08:00:00Z',
        mediaSource: 'youtube',
        youtubeVideoId: 'dQw4w9WgXcQ',
        transcriptStatus: 'ready',
      },
      {
        documentId: 'vid-b',
        title: 'Lezione 2 · Senza sottotitoli',
        author: 'Maestro',
        language: 'it',
        originalFormat: 'youtube',
        renderKind: 'media' as const,
        status: 'ready' as const,
        pageCount: null,
        durationMs: 240_000,
        hasCover: false,
        position: 1,
        aiEnabled: true,
        readingProgress: 0,
        addedAt: '2026-12-09T08:01:00Z',
        mediaSource: 'youtube',
        youtubeVideoId: 'dQw4w9WgXc2',
        transcriptStatus: 'none',
      },
      ...Array.from({ length: 4 }, (_, idx) => ({
        documentId: `vid-extra-${idx + 3}`,
        title: `Lezione ${idx + 3} · Tecnica`,
        author: 'Maestro',
        language: 'it',
        originalFormat: 'youtube',
        renderKind: 'media' as const,
        status: 'ready' as const,
        pageCount: null,
        durationMs: 240_000,
        hasCover: false,
        position: idx + 2,
        aiEnabled: true,
        readingProgress: 0,
        addedAt: '2026-12-09T08:02:00Z',
        mediaSource: 'youtube',
        youtubeVideoId: `dQw4w9WgX0${idx + 3}`,
        transcriptStatus: idx < 2 ? 'ready' : 'none',
      })),
    ];

    const buildProject = () => ({
      id: 'proj-batch-1',
      title: 'Playlist 100 Video',
      description: null,
      color: 'ink',
      lastActiveDocumentId: 'vid-a',
      sourceCount: currentSources.length,
      aiEnabledCount: currentSources.filter((s) => s.aiEnabled).length,
      sources: currentSources,
      createdAt: '2026-12-09T08:00:00Z',
      updatedAt: '2026-12-09T08:05:00Z',
    });

    const jsonRes = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const path = new URL(rawUrl, 'http://localhost').pathname;
      const method = (init?.method ?? 'GET').toUpperCase();

      if (path === '/api/v1/me') return jsonRes(USER_PROJ);
      if (path === '/api/v1/projects' && method === 'GET') return jsonRes([buildProject()]);
      if (path === '/api/v1/projects/proj-batch-1' && method === 'GET') return jsonRes(buildProject());
      if (path === '/api/v1/projects/proj-batch-1/sources/ai-enabled' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          aiEnabled: boolean;
          documentIds?: string[];
          exclusive?: boolean;
        };
        batchPayloads.push(body);
        const ids = body.documentIds ? new Set(body.documentIds) : null;
        currentSources = currentSources.map((s) => {
          if (body.exclusive && ids) {
            return { ...s, aiEnabled: ids.has(s.documentId) };
          }
          if (!ids || ids.has(s.documentId)) {
            return { ...s, aiEnabled: body.aiEnabled };
          }
          return s;
        });
        return jsonRes(buildProject());
      }
      const singleSourcePatchMatch = /^\/api\/v1\/projects\/proj-batch-1\/sources\/([^/]+)$/.exec(
        path
      );
      if (singleSourcePatchMatch?.[1] && method === 'PATCH') {
        const targetId = singleSourcePatchMatch[1];
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          aiEnabled?: boolean;
          markActive?: boolean;
        };
        if (typeof body.aiEnabled === 'boolean') {
          currentSources = currentSources.map((s) =>
            s.documentId === targetId ? { ...s, aiEnabled: body.aiEnabled as boolean } : s
          );
        }
        return jsonRes({
          ...buildProject(),
          lastActiveDocumentId: body.markActive ? targetId : buildProject().lastActiveDocumentId,
        });
      }
      if (path === '/api/v1/projects/proj-batch-1/notebook') {
        return jsonRes({ projectId: 'proj-batch-1', highlights: [], cards: [], notes: [] });
      }
      if (path === '/api/v1/projects/proj-batch-1/studio/artifacts') return jsonRes([]);
      if (path === '/api/v1/exams') return jsonRes([]);
      if (path === '/api/v1/reader/prefs') {
        return jsonRes({ theme: 'light', layout: 'scrolled', pdfLayout: 'scrolled', fontFamily: 'serif', fontSize: 18, lineHeight: 1.6, margin: 'medium' });
      }
      if (path === '/api/v1/ai/keys') return jsonRes({ keys: [], defaultProvider: null, defaultModel: null });
      const docMatch = /^\/api\/v1\/documents\/(vid-[a-z0-9-]+)$/.exec(path);
      if (docMatch?.[1]) {
        const src = currentSources.find((s) => s.documentId === docMatch[1]) ?? currentSources[0]!;
        return jsonRes({
          id: src.documentId,
          title: src.title,
          author: src.author,
          language: src.language,
          originalFormat: 'youtube',
          renderKind: 'media',
          category: 'media',
          status: 'ready',
          mediaSource: 'youtube',
          youtubeVideoId: 'dQw4w9WgXcQ',
          transcriptStatus: src.transcriptStatus,
          durationMs: 300_000,
          sizeBytes: 0,
          progress: 0,
          createdAt: '2026-12-09T08:00:00Z',
          tags: [],
        });
      }
      if (path.endsWith('/transcript')) {
        return jsonRes({
          documentId: 'vid-a',
          transcriptStatus: 'ready',
          transcriptSource: 'pasted',
          durationMs: 300_000,
          fromMs: 0,
          toMs: 1_800_000,
          nextFromMs: null,
          totalSegments: 1,
          segments: [{ id: 's1', idx: 0, startMs: 0, endMs: 10_000, text: 'Camminata nel tango' }],
        });
      }
      if (path.endsWith('/chapters')) return jsonRes({ chapters: [] });
      if (path.endsWith('/position')) return jsonRes({ locator: null, progress: 0 });
      if (path.endsWith('/highlights') || path.endsWith('/notes') || path.endsWith('/cards')) {
        return jsonRes([]);
      }
      return jsonRes({});
    });

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
    window.dispatchEvent(new Event('resize'));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={USER_PROJ}>
              <MemoryRouter initialEntries={['/projects/proj-batch-1']}>
                <AppRoutes />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('project-sources-ai-counter')).toHaveTextContent(
      'Contesto AI · 6/6'
    );
    expect(screen.getByTestId('project-sources-toggle-all-ai')).toHaveAttribute(
      'aria-checked',
      'true'
    );

    // 1. Deseleziona tutte con 1 clic dal Master Checkbox
    await user.click(screen.getByTestId('project-sources-toggle-all-ai'));
    await waitFor(() => {
      expect(screen.getByTestId('project-sources-ai-counter')).toHaveTextContent(
        'Contesto AI · 0/6'
      );
    });
    expect(screen.getByTestId('project-sources-toggle-all-ai')).toHaveAttribute(
      'aria-checked',
      'false'
    );
    expect(batchPayloads[0]).toEqual({ aiEnabled: false });

    // 2. Solo aperta (toggle persistente ADR 0015) -> exclusive: true su vid-a, resta visibile e attivo
    await user.click(screen.getByTestId('project-sources-only-active-ai'));
    await waitFor(() => {
      expect(screen.getByTestId('project-sources-ai-counter')).toHaveTextContent(
        'Contesto AI · 1/6'
      );
    });
    expect(screen.getByTestId('project-sources-only-active-ai')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('project-sources-toggle-all-ai')).toHaveAttribute(
      'aria-checked',
      'mixed'
    );
    expect(batchPayloads[1]).toEqual({
      aiEnabled: true,
      documentIds: ['vid-a'],
      exclusive: true,
    });

    // 2b. Cambiando video verso vid-extra-3 con «Solo aperta» attivo, il contesto AI segue automaticamente vid-extra-3
    await user.click(screen.getByTestId('project-source-open-vid-extra-3'));
    await waitFor(() => {
      expect(batchPayloads).toHaveLength(3);
    });
    expect(batchPayloads[2]).toEqual({
      aiEnabled: true,
      documentIds: ['vid-extra-3'],
      exclusive: true,
    });
    expect(screen.getByTestId('project-source-ai-toggle-vid-extra-3')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('project-source-ai-toggle-vid-a')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('project-sources-only-active-ai')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    // 2c. Un clic manuale su una spunta disattiva automaticamente «Solo aperta»
    await user.click(screen.getByTestId('project-source-ai-toggle-vid-a'));
    await waitFor(() => {
      expect(screen.getByTestId('project-sources-ai-counter')).toHaveTextContent(
        'Contesto AI · 2/6'
      );
    });
    expect(screen.getByTestId('project-sources-only-active-ai')).toHaveAttribute(
      'aria-pressed',
      'false'
    );

    // 3. Filtro «Con trascrizione» (icona CC con >= 6 fonti e stati misti) nasconde vid-b
    await user.click(screen.getByTestId('project-sources-filter-transcript'));
    expect(screen.getByTestId('project-source-row-vid-a')).toBeVisible();
    expect(screen.queryByTestId('project-source-row-vid-b')).toBeNull();
  }, 30_000);
});
