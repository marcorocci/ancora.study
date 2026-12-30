import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import type { DocumentItem, TagItem } from '../lib/libraryApi';
import { buildFileFingerprint, uploadFileMultipart } from '../lib/multipartUpload';
import { ThemeProvider } from '../theme/ThemeProvider';

const VERIFIED_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000022',
  email: 'elena@esempio.it',
  displayName: 'Elena',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 1024 * 1024,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-18T00:00:00Z',
};

const SAMPLE_DOC: DocumentItem = {
  id: '11111111-1111-1111-1111-111111111111',
  title: 'I promessi sposi',
  author: 'Alessandro Manzoni',
  language: 'it',
  originalFormat: 'epub',
  renderKind: 'ebook',
  category: 'book',
  hasCover: false,
  sizeBytes: 520_000,
  pageCount: null,
  progress: 0.03,
  status: 'ready',
  error: null,
  tags: [],
  lastOpenedAt: '2026-11-18T07:00:00Z',
  createdAt: '2026-11-18T06:00:00Z',
};

function renderAppAt(route: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider initialPreference="light">
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={VERIFIED_USER}>
            <MemoryRouter initialEntries={[route]}>
              <AppRoutes />
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 2 — Caricamento Multipart, Libreria, Tag e Scheda Dettaglio', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=lib-csrf-token';
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_10_multipartUploadSlicesChunksAndResumesFromCompletedPartsAfterFailure', async () => {
    const veryLongPdf = new File([new Uint8Array(8)], `${'capitolo_manuale_universitario_'.repeat(8)}.pdf`, {
      type: 'application/pdf',
      lastModified: 1763580000000,
    });
    const longFp = buildFileFingerprint(veryLongPdf);
    expect(longFp.length).toBeLessThanOrEqual(120);
    expect(buildFileFingerprint(veryLongPdf)).toBe(longFp);

    const fileBytes = new Uint8Array(12);
    fileBytes.fill(65);
    const file = new File([fileBytes], 'appunti.txt', {
      type: 'text/plain',
      lastModified: 1700000000000,
    });

    let initiateCalls = 0;
    const uploadedPartUrls: string[] = [];
    let completedBody: unknown = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/api/v1/uploads') && init?.method === 'POST') {
        initiateCalls++;
        if (initiateCalls === 1) {
          return new Response(
            JSON.stringify({
              uploadId: 'up-123',
              partSizeBytes: 6,
              totalParts: 2,
              resumed: false,
              completedParts: [],
              remainingParts: [
                { partNumber: 1, url: 'https://s3.test/part-1' },
                { partNumber: 2, url: 'https://s3.test/part-2-fail' },
              ],
              expiresAt: '2026-11-19T00:00:00Z',
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            uploadId: 'up-123',
            partSizeBytes: 6,
            totalParts: 2,
            resumed: true,
            completedParts: [{ partNumber: 1, etag: '"etag-part-1"' }],
            remainingParts: [{ partNumber: 2, url: 'https://s3.test/part-2-ok' }],
            expiresAt: '2026-11-19T00:00:00Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.startsWith('https://s3.test/part-1')) {
        uploadedPartUrls.push(url);
        return new Response(null, { status: 200, headers: { ETag: '"etag-part-1"' } });
      }

      if (url.startsWith('https://s3.test/part-2-fail')) {
        uploadedPartUrls.push(url);
        return new Response('Network Drop', { status: 503 });
      }

      if (url.startsWith('https://s3.test/part-2-ok')) {
        uploadedPartUrls.push(url);
        return new Response(null, { status: 200, headers: { ETag: '"etag-part-2"' } });
      }

      if (url.endsWith('/api/v1/uploads/up-123/complete')) {
        completedBody = JSON.parse(String(init?.body));
        return new Response(JSON.stringify(SAMPLE_DOC), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(null, { status: 204 });
    });

    // Primo tentativo: cade al blocco 2
    await expect(uploadFileMultipart(file)).rejects.toThrow(/blocco 2/);
    expect(uploadedPartUrls).toEqual(['https://s3.test/part-1', 'https://s3.test/part-2-fail']);

    // Secondo tentativo (ripresa): NON ricarica il blocco 1, invia solo il blocco 2 e chiude con entrambi!
    const progressEvents: boolean[] = [];
    const doc = await uploadFileMultipart(file, {
      onProgress: (p) => progressEvents.push(p.resumed),
    });

    expect(doc.id).toBe(SAMPLE_DOC.id);
    expect(progressEvents.some(Boolean)).toBe(true);
    expect(uploadedPartUrls).toEqual([
      'https://s3.test/part-1',
      'https://s3.test/part-2-fail',
      'https://s3.test/part-2-ok',
    ]);
    expect(completedBody).toEqual({
      parts: [
        { partNumber: 1, etag: '"etag-part-1"' },
        { partNumber: 2, etag: '"etag-part-2"' },
      ],
    });
  });

  it('F_13_F_14_librarySupportsGridAndListViewTagCrudAndFailedStatusDisplay', async () => {
    const tags: TagItem[] = [{ id: 'tag-1', name: 'Letteratura', documentCount: 1 }];
    const docs: DocumentItem[] = [
      { ...SAMPLE_DOC, tags: [{ id: 'tag-1', name: 'Letteratura' }] },
      {
        ...SAMPLE_DOC,
        id: '22222222-2222-2222-2222-222222222222',
        title: 'File Protetto',
        originalFormat: 'mobi',
        status: 'failed',
        error: 'Questo ebook contiene DRM.',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('/api/v1/tags') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { name: string };
        const created: TagItem = { id: 'tag-2', name: body.name, documentCount: 0 };
        tags.push(created);
        return new Response(JSON.stringify(created), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/v1/tags')) {
        return new Response(JSON.stringify(tags), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/v1/documents')) {
        const parsed = new URL(url, 'http://localhost');
        const tagFilter = parsed.searchParams.getAll('tag');
        const filtered =
          tagFilter.length > 0
            ? docs.filter((d) => tagFilter.every((tid) => d.tags.some((t) => t.id === tid)))
            : docs;
        return new Response(
          JSON.stringify({ items: filtered, nextCursor: null, totalCount: filtered.length }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify(VERIFIED_USER), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const user = userEvent.setup();
    renderAppAt('/library');

    expect(
      (await screen.findAllByRole('link', { name: /I promessi sposi/ })).length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Questo ebook contiene DRM/)).toBeInTheDocument();

    // Passa alla vista a elenco (F-13)
    await user.click(screen.getByRole('button', { name: 'Vista a elenco' }));
    expect(window.localStorage.getItem('ancora.library.view')).toBe('list');

    // Crea un nuovo tag (F-14)
    await user.click(screen.getByRole('button', { name: 'Gestisci tag' }));
    await user.type(screen.getByPlaceholderText(/Nuovo tag/), 'Esame');
    await user.click(screen.getByRole('button', { name: 'Crea' }));
    expect((await screen.findAllByText(/# Esame/)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Chiudi' }));

    // Filtra cliccando il chip # Letteratura (F-13)
    const firstChip = screen.getAllByRole('button', { name: '# Letteratura' })[0];
    expect(firstChip).toBeDefined();
    if (firstChip) {
      await user.click(firstChip);
    }
    await waitFor(() => {
      expect(screen.queryByText('File Protetto')).not.toBeInTheDocument();
    });
  });

  it('F_12_F_14_F_15_NF_34_documentDetailEditsMetadataAssignsTagsAndDeletesBook', async () => {
    let docState: DocumentItem = { ...SAMPLE_DOC };
    let deleted = false;
    const tags: TagItem[] = [{ id: 'tag-storia', name: 'Ottocento', documentCount: 0 }];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith(`/api/v1/documents/${SAMPLE_DOC.id}`) && init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body)) as {
          title: string;
          author: string;
          language: string;
        };
        docState = { ...docState, ...patch };
        return new Response(JSON.stringify(docState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith(`/api/v1/documents/${SAMPLE_DOC.id}/tags`) && init?.method === 'PUT') {
        docState = { ...docState, tags: [{ id: 'tag-storia', name: 'Ottocento' }] };
        return new Response(JSON.stringify(docState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith(`/api/v1/documents/${SAMPLE_DOC.id}`) && init?.method === 'DELETE') {
        deleted = true;
        return new Response(null, { status: 204 });
      }

      if (url.endsWith(`/api/v1/documents/${SAMPLE_DOC.id}`)) {
        return new Response(JSON.stringify(docState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/v1/tags')) {
        return new Response(JSON.stringify(tags), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/v1/documents')) {
        return new Response(
          JSON.stringify({
            items: deleted ? [] : [docState],
            nextCursor: null,
            totalCount: deleted ? 0 : 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify(VERIFIED_USER), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const user = userEvent.setup();
    renderAppAt(`/documents/${SAMPLE_DOC.id}`);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'I promessi sposi' })
    ).toBeInTheDocument();

    // Modifica metadati e lingua (F-12, NF-34)
    await user.click(screen.getByRole('button', { name: 'Modifica scheda' }));
    const titleInput = screen.getByLabelText('Titolo');
    await user.clear(titleInput);
    await user.type(titleInput, 'Storia della colonna infame');
    await user.selectOptions(screen.getByLabelText(/Lingua del testo/), 'en');
    await user.click(screen.getByRole('button', { name: 'Salva modifiche' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Storia della colonna infame' })
    ).toBeInTheDocument();
    expect(screen.getByText(/Inglese/)).toBeInTheDocument();

    // Assegna tag (F-14)
    await user.click(screen.getByRole('button', { name: '+ Tag' }));
    await user.click(screen.getByRole('checkbox', { name: '# Ottocento' }));
    await user.click(screen.getByRole('button', { name: 'Applica tag' }));
    expect(await within(screen.getByRole('main')).findByText('# Ottocento')).toBeInTheDocument();

    // Eliminazione libro con conferma (F-15)
    await user.click(screen.getByRole('button', { name: 'Elimina' }));
    await user.click(screen.getByRole('button', { name: 'Sì, elimina definitivamente' }));

    expect(await screen.findByText('La tua libreria è vuota')).toBeInTheDocument();
    expect(deleted).toBe(true);
  });

  it('F_10_addSheetHidesStaleZeroPercentProgressAndRetryButtonOnUnsupportedFormatWhileKeepingRetryOnNetworkFailure', async () => {
    let nextUploadMode: 'unsupported' | 'network-drop' = 'unsupported';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/api/v1/uploads') && init?.method === 'POST') {
        if (nextUploadMode === 'unsupported') {
          return new Response(
            JSON.stringify({
              code: 'unsupported-format',
              title: 'Formato non supportato',
              status: 400,
              detail:
                'Formato non accettato. Carica un documento (PDF, EPUB) oppure un video/audio (MP4, MP3).',
            }),
            { status: 400, headers: { 'Content-Type': 'application/problem+json' } }
          );
        }
        return new Response(
          JSON.stringify({
            uploadId: 'up-net',
            partSizeBytes: 6,
            totalParts: 1,
            resumed: false,
            completedParts: [],
            remainingParts: [{ partNumber: 1, url: 'https://s3.test/drop-1' }],
            expiresAt: '2026-12-31T00:00:00Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.startsWith('https://s3.test/drop-1')) {
        return new Response('Gateway Timeout', { status: 503 });
      }

      if (url.endsWith('/api/v1/tags')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('/api/v1/documents')) {
        return new Response(
          JSON.stringify({ items: [SAMPLE_DOC], nextCursor: null, totalCount: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/v1/projects')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      return new Response(JSON.stringify(VERIFIED_USER), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const user = userEvent.setup({ applyAccept: false });
    renderAppAt('/library?openAdd=1');

    const fileInput = await screen.findByTestId('library-file-input');

    // 1. Formato rifiutato (400 unsupported-format): niente barra "Caricamento in corso (0%)..." né "Riprendi caricamento"
    const badFile = new File([new Uint8Array([1, 2, 3])], 'archivio.exe', {
      type: 'application/octet-stream',
    });
    await user.upload(fileInput, badFile);

    expect(await screen.findByText(/Formato non accettato/)).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(/Caricamento in corso/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Riprendi caricamento' })
    ).not.toBeInTheDocument();

    // 2. Errore transitorio di rete (503 part-upload-failed): niente barra 0% bloccata, ma mostra "Riprendi caricamento"
    nextUploadMode = 'network-drop';
    const validPdf = new File([new Uint8Array([1, 2, 3, 4])], 'dispensa.pdf', {
      type: 'application/pdf',
    });
    await user.upload(fileInput, validPdf);

    expect(await screen.findByText(/Errore di rete durante l'invio/)).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Riprendi caricamento' })).toBeInTheDocument();
  });
});
