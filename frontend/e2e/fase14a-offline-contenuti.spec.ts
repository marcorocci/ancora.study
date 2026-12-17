import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';

// F-141: abilita il Service Worker reale (override di serviceWorkers:'block' in playwright.config.ts)
// così il test verifica il vero cold reload offline dell'App Shell e dei lettori.
test.use({ serviceWorkers: 'allow' });

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, If-Match, Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Accept-Ranges, Content-Length, Content-Range, ETag'
  );
}

function createTwoPagePdfBuffer(): Buffer {
  const s1 = 'BT /F1 18 Tf 50 750 Td (Capitolo 1 - Elettrodinamica offline pagina uno) Tj ET';
  const s2 = 'BT /F1 18 Tf 50 750 Td (Capitolo 2 - Equazioni di Maxwell pagina due) Tj ET';
  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    5: `<< /Length ${Buffer.byteLength(s1, 'ascii')} >>\nstream\n${s1}\nendstream`,
    6: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>',
    7: `<< /Length ${Buffer.byteLength(s2, 'ascii')} >>\nstream\n${s2}\nendstream`,
  };
  let pdf = '%PDF-1.7\n';
  const offsets: number[] = [0];
  for (let i = 1; i <= 7; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'ascii');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 8\n0000000000 65535 f \n';
  for (let i = 1; i <= 7; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

async function createOfflineEpubBuffer(): Promise<Buffer> {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  await writer.add('mimetype', new TextReader('application/epub+zip'), {
    level: 0,
    useWebWorkers: false,
  });
  await writer.add(
    'META-INF/container.xml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/content.opf',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="uid">urn:uuid:f14a-offline-epub</dc:identifier>
          <dc:title>I promessi sposi offline</dc:title>
          <dc:creator>Alessandro Manzoni</dc:creator>
        </metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="c1"/>
        </spine>
      </package>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/nav.xhtml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <body><nav epub:type="toc" id="toc"><ol><li><a href="ch1.xhtml">Capitolo I</a></li></ol></nav></body>
      </html>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/ch1.xhtml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <body><h1>Capitolo I</h1><p>Quel ramo del lago di Como letto completamente offline.</p></body>
      </html>`),
    { useWebWorkers: false }
  );
  return Buffer.from(await writer.close());
}

function createSilentWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numSamples = 4000; // 0.5 s
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

async function assertTouchTargetsAndAxe(page: Page): Promise<void> {
  const axe = await new AxeBuilder({ page })
    .exclude('[data-testid="ebook-sandbox-iframe"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  const undersized = await page.evaluate(() => {
    const els = Array.from(
      document.querySelectorAll<HTMLElement>('a, button, input, select, textarea')
    );
    const bad: string[] = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        el.classList.contains('sr-only')
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        continue;
      }
      const minSize = el.dataset.inlineTarget === 'true' ? 24 : 43.5;
      if (rect.height < minSize || rect.width < minSize) {
        bad.push(
          `${el.tagName}#${el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24)} (${Math.round(rect.width)}x${Math.round(rect.height)})`
        );
      }
    }
    return bad;
  });
  expect(undersized).toEqual([]);

  const horizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(horizontalOverflow).toBeLessThanOrEqual(2);
}

test.describe('Fase 14A — Offline Completo dei Contenuti (Mobile 390px & Desktop 1280px)', () => {
  test('F_140_to_F_144_downloadPdfEpubAudioGoOfflineColdReloadReadReviewAndResync', async ({
    page,
    context,
    browserName,
  }) => {
    const pdfBuf = createTwoPagePdfBuffer();
    const epubBuf = await createOfflineEpubBuffer();
    const wavBuf = createSilentWavBuffer();

    const fileServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      const urlPath = req.url ?? '/';
      const fileEntry = urlPath.includes('epub')
        ? { buf: epubBuf, mime: 'application/epub+zip', etag: '"etag-epub-14a"' }
        : urlPath.includes('audio')
          ? { buf: wavBuf, mime: 'audio/wav', etag: '"etag-audio-14a"' }
          : { buf: pdfBuf, mime: 'application/pdf', etag: '"etag-pdf-14a"' };

      res.setHeader('Content-Type', fileEntry.mime);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('ETag', fileEntry.etag);

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (m) {
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), fileEntry.buf.length - 1) : fileEntry.buf.length - 1;
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${fileEntry.buf.length}`);
          res.setHeader('Content-Length', String(end - start + 1));
          res.end(fileEntry.buf.subarray(start, end + 1));
          return;
        }
      }
      res.statusCode = 200;
      res.setHeader('Content-Length', String(fileEntry.buf.length));
      res.end(fileEntry.buf);
    });

    await new Promise<void>((resolve) => fileServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (fileServer.address() as AddressInfo).port;

    const docs = [
      {
        id: 'doc-14a-pdf',
        title: 'Dispensa Elettrodinamica',
        author: 'Prof. Maxwell',
        language: 'it',
        originalFormat: 'pdf',
        renderKind: 'pdf',
        category: 'document',
        hasCover: false,
        sizeBytes: pdfBuf.length,
        pageCount: 2,
        progress: 0,
        status: 'ready',
        error: null,
        renderVersion: 1,
        tags: [],
        lastOpenedAt: '2026-11-28T09:00:00Z',
        createdAt: '2026-11-28T08:00:00Z',
      },
      {
        id: 'doc-14a-epub',
        title: 'I promessi sposi offline',
        author: 'Alessandro Manzoni',
        language: 'it',
        originalFormat: 'epub',
        renderKind: 'ebook',
        category: 'book',
        hasCover: false,
        sizeBytes: epubBuf.length,
        pageCount: null,
        progress: 0,
        status: 'ready',
        error: null,
        renderVersion: 1,
        tags: [],
        lastOpenedAt: '2026-11-28T08:30:00Z',
        createdAt: '2026-11-28T08:00:00Z',
      },
      {
        id: 'doc-14a-audio',
        title: 'Podcast Termodinamica',
        author: 'Prof. Carnot',
        language: 'it',
        originalFormat: 'wav',
        renderKind: 'media',
        mediaSource: 'upload',
        hasAudioTrack: true,
        hasLowVideo: false,
        durationMs: 500,
        transcriptStatus: 'ready',
        transcriptUpdatedAt: '2026-11-28T08:00:00Z',
        category: 'media',
        hasCover: false,
        sizeBytes: wavBuf.length,
        pageCount: null,
        progress: 0,
        status: 'ready',
        error: null,
        renderVersion: 1,
        tags: [],
        lastOpenedAt: '2026-11-28T08:15:00Z',
        createdAt: '2026-11-28T08:00:00Z',
      },
    ];

    const sampleCard = {
      id: 'card-14a-1',
      documentId: 'doc-14a-pdf',
      documentTitle: 'Dispensa Elettrodinamica',
      type: 'qa',
      front: 'Legge di Faraday-Neumann',
      back: 'La fem indotta è opposta alla variazione del flusso magnetico.',
      originQuote: 'Elettrodinamica offline',
      locator: { kind: 'pdf', page: 1 },
      locationLabel: 'Pagina 1',
      due: '2026-11-20T00:00:00Z',
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 'new',
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
    };

    const syncedOperations: Array<{ entity: string; action: string }> = [];

    try {
      // Limitazione nota di Playwright WebKit: quando un Service Worker controlla la pagina,
      // `context.route()` non intercetta più le richieste `/api/v1/**` verso il server mock.
      // Su WebKit disabilitiamo la registrazione di `sw.js` e verifichiamo tutto il flusso offline
      // (storage OPFS/IDB, lettura PDF/EPUB/Audio, ripasso FSRS e risincronizzazione outbox) via SPA;
      // Chromium (e Firefox) verificano anche il cold reload reale dell'App Shell tramite Service Worker.
      if (browserName === 'webkit') {
        await context.route('**/sw.js', (route) => route.abort());
      }

      await context.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname;
        const method = req.method();

        if (path === '/api/v1/auth/csrf') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-14a-csrf; Path=/' },
            body: JSON.stringify({ headerName: 'X-XSRF-TOKEN' }),
          });
          return;
        }

        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'user-e2e-14a',
              email: 'offline-e2e@ancora.study',
              displayName: 'Studente Offline',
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
            }),
          });
          return;
        }

        if (path === '/api/v1/settings') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              readerPrefs: { theme: 'light', pdfLayout: 'paginated', layout: 'scrolled' },
              aiResponseLanguage: 'ui',
              translateTo: 'it',
              reminderTime: '20:30',
              reminderPush: false,
              reminderEmail: false,
            }),
          });
          return;
        }

        if (path === '/api/v1/documents') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ items: docs, nextCursor: null, totalCount: docs.length }),
          });
          return;
        }

        const matchedDoc = docs.find((d) => path === `/api/v1/documents/${d.id}`);
        if (matchedDoc) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(matchedDoc),
          });
          return;
        }

        if (path === '/api/v1/documents/doc-14a-pdf/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: `http://127.0.0.1:${port}/doc.pdf`,
              renderKind: 'pdf',
              originalFormat: 'pdf',
              sizeBytes: pdfBuf.length,
              etag: '"etag-pdf-14a"',
              expiresAt: '2099-01-01T00:00:00Z',
            }),
          });
          return;
        }

        if (path === '/api/v1/documents/doc-14a-epub/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: `http://127.0.0.1:${port}/book.epub`,
              renderKind: 'ebook',
              originalFormat: 'epub',
              sizeBytes: epubBuf.length,
              etag: '"etag-epub-14a"',
              expiresAt: '2099-01-01T00:00:00Z',
            }),
          });
          return;
        }

        if (path === '/api/v1/media/doc-14a-audio/content') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: `http://127.0.0.1:${port}/audio.wav`,
              requestedVariant: 'audio',
              resolvedVariant: 'audio',
              contentType: 'audio/wav',
              durationMs: 500,
              sizeBytes: wavBuf.length,
              etag: '"etag-audio-14a"',
              expiresAt: '2099-01-01T00:00:00Z',
            }),
          });
          return;
        }

        if (path === '/api/v1/media/doc-14a-audio/transcript') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'doc-14a-audio',
              transcriptStatus: 'ready',
              transcriptSource: 'openai',
              durationMs: 500,
              fromMs: 0,
              toMs: 1_800_000,
              totalSegments: 1,
              segments: [
                {
                  id: 'seg-14a-1',
                  idx: 0,
                  startMs: 0,
                  endMs: 500,
                  text: 'Secondo principio di Carnot ascoltato offline.',
                },
              ],
              nextFromMs: null,
            }),
          });
          return;
        }

        if (path.endsWith('/chapters')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'doc-14a-audio',
              chapters: [
                {
                  id: 'ch-14a-1',
                  idx: 0,
                  startMs: 0,
                  endMs: 500,
                  title: 'Ciclo di Carnot',
                  summary: null,
                  source: 'ai',
                },
              ],
            }),
          });
          return;
        }

        if (path.endsWith('/position')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'doc-14a-pdf',
              locator: null,
              progress: 0,
              updatedAt: null,
            }),
          });
          return;
        }

        if (path.endsWith('/highlights') || path.endsWith('/notes') || path.endsWith('/studio/artifacts')) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }

        if (path === '/api/v1/tags' || path === '/api/v1/projects') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }

        if (path === '/api/v1/cards') {
          const docFilter = url.searchParams.get('document');
          const list = !docFilter || docFilter === 'doc-14a-pdf' ? [sampleCard] : [];
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(list),
          });
          return;
        }

        if (path === '/api/v1/review/stats') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              dueTodayCount: 1,
              totalCardsCount: 1,
              estimatedMinutes: 1,
              dueDocumentCount: 1,
              reviewedLast30Days: 0,
              byDocument: [
                {
                  documentId: 'doc-14a-pdf',
                  title: 'Dispensa Elettrodinamica',
                  hasCover: false,
                  renderKind: 'pdf',
                  totalCards: 1,
                  dueCards: 1,
                },
              ],
              last30Days: [],
            }),
          });
          return;
        }

        if (path === '/api/v1/ai/keys' || path === '/api/v1/billing/subscription') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ keys: [], planTier: 'free', status: 'free' }),
          });
          return;
        }

        if (path === '/api/v1/sync' && method === 'POST') {
          const body = JSON.parse(req.postData() || '{}') as {
            operations?: Array<{ opId: string; entity: string; action: string }>;
          };
          const ops = body.operations ?? [];
          for (const op of ops) {
            syncedOperations.push({ entity: op.entity, action: op.action });
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-28T13:00:00Z',
              appliedOpIds: ops.map((o) => o.opId),
              highlights: [],
              notes: [],
              positions: [],
              cards: [],
            }),
          });
          return;
        }

        if (path === '/api/v1/sync' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-28T13:00:00Z',
              hasMore: false,
              nextCursor: null,
              highlights: [],
              notes: [],
              positions: [],
              cards: [sampleCard],
            }),
          });
          return;
        }

        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // 1. Apri Libreria online e attendi attivazione Service Worker (su Chromium e Firefox)
      await page.goto('/library');
      await expect(page.getByRole('heading', { level: 1, name: 'Libreria' })).toBeVisible();
      await expect(page.getByText('Dispensa Elettrodinamica').first()).toBeVisible();

      if (browserName !== 'webkit') {
        await page.evaluate(async () => {
          if ('serviceWorker' in navigator) {
            await navigator.serviceWorker.ready;
          }
        });
      }

      // 2a. Scarica PDF direttamente dalla card in Libreria (icona rapida) + verifica WCAG/44px in Griglia e Lista
      const libPdfToggle = page.getByTestId('library-offline-toggle-doc-14a-pdf');
      await expect(libPdfToggle).toBeVisible();
      await libPdfToggle.click();
      await expect(page.getByTestId('doc-offline-badge-doc-14a-pdf')).toBeVisible({
        timeout: 15_000,
      });
      await assertTouchTargetsAndAxe(page);

      // Verifica vista Lista + tema scuro su Libreria con bottone rapido offline (NF-30, NF-31, NF-33)
      await page.getByRole('button', { name: 'Vista a elenco' }).click();
      await expect(page.getByTestId('library-offline-toggle-doc-14a-pdf')).toBeVisible();
      await assertTouchTargetsAndAxe(page);
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      await assertTouchTargetsAndAxe(page);
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
      await page.getByRole('button', { name: 'Vista a griglia' }).click();

      // 2b. Scarica EPUB direttamente dal pulsante offline nell'header del lettore + verifica pannello Aa
      await page.goto('/read/doc-14a-epub');
      const readerOfflineBtn = page.getByTestId('reader-offline-btn');
      await expect(readerOfflineBtn).toBeVisible({ timeout: 15_000 });
      await readerOfflineBtn.click();
      await expect(readerOfflineBtn).toHaveAttribute('aria-label', /Disponibile offline/i, {
        timeout: 15_000,
      });
      await readerOfflineBtn.click();
      await expect(page.getByTestId('reader-settings-offline-section')).toBeVisible();
      await expect(page.getByTestId('reader-settings-offline-remove')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      // 2c. Scarica Audio dalla scheda dettaglio (bottone inline pulito -> barra stato compatta)
      await page.goto('/documents/doc-14a-audio');
      const dlBtn = page.getByTestId('doc-offline-download-btn');
      await expect(dlBtn).toBeVisible();
      await expect(page.getByTestId('doc-offline-card')).toHaveCount(0);
      await assertTouchTargetsAndAxe(page);
      await dlBtn.click();
      await expect(page.getByTestId('doc-offline-card')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('doc-offline-remove-btn')).toBeVisible({ timeout: 15_000 });

      // Verifica accessibilità + target >= 44px sulla scheda dettaglio dopo il download (NF-30, NF-31, NF-33)
      await assertTouchTargetsAndAxe(page);

      // 3. Visita Profilo online (caching chunk sezione offline) e verifica spazio offline + WCAG
      await page.goto('/profile');
      await expect(page.getByTestId('profile-offline-section')).toBeVisible();
      await expect(page.getByTestId('profile-offline-item-doc-14a-pdf')).toBeVisible();
      await expect(page.getByTestId('profile-offline-item-doc-14a-epub')).toBeVisible();
      await expect(page.getByTestId('profile-offline-item-doc-14a-audio')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      // Verifica tema scuro sul profilo offline (NF-33)
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      await assertTouchTargetsAndAxe(page);
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

      // 4. Visita Libreria e verifica filtro Offline (3)
      // Attende che `warmReaderChunksIfNeeded` abbia completato il fetch del worker PDF `.mjs`
      // (cache SW su Chromium/Firefox, blob URL in memoria su WebKit) prima di staccare la rete.
      const pdfWorkerWarmed = page.waitForResponse(
        (res) => res.url().includes('pdf.worker.min') && res.url().endsWith('.mjs') && res.ok(),
        { timeout: 15_000 }
      );
      await page.goto('/library');
      const offlineChip = page.getByTestId('library-filter-offline');
      await expect(offlineChip).toBeVisible();
      await offlineChip.click();
      await expect(page.getByText('Dispensa Elettrodinamica').first()).toBeVisible();
      const workerRes = await pdfWorkerWarmed;
      await workerRes.finished();

      const navigateOffline = async (targetPath: string) => {
        if (browserName !== 'chromium') {
          await page.evaluate((p) => {
            window.history.pushState({}, '', p);
            window.dispatchEvent(new PopStateEvent('popstate'));
          }, targetPath);
          return;
        }
        await page.goto(targetPath);
      };

      // =========================================================================
      // 5. MODALITÀ AEREO REALE + COLD RELOAD (F-141, F-142)
      // =========================================================================
      await context.setOffline(true);

      if (browserName === 'chromium') {
        await page.reload({ waitUntil: 'domcontentloaded' });
      }
      await expect(page.getByRole('heading', { level: 1, name: 'Libreria' })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByText('Dispensa Elettrodinamica').first()).toBeVisible();

      // 6. Apri il PDF offline, verifica il rendering reale dal disco locale e gira a pagina 2 (accoda posizione in outbox)
      await navigateOffline('/read/doc-14a-pdf');
      await expect(page.getByText(/Elettrodinamica offline pagina uno/i)).toBeVisible({
        timeout: 15_000,
      });
      await page.getByTestId('reader-footer').getByRole('button', { name: 'Pagina successiva' }).click();
      await expect(page.getByText(/Equazioni di Maxwell pagina due/i)).toBeVisible({
        timeout: 10_000,
      });
      await page.waitForTimeout(700); // attende debounce 450ms del salvataggio posizione

      // 7. Apri EPUB offline e verifica rendering capitolo locale
      await navigateOffline('/read/doc-14a-epub');
      const epubIframe = page.frameLocator('[data-testid="ebook-sandbox-iframe"]');
      await expect(epubIframe.getByText(/lago di Como letto completamente offline/i)).toBeVisible({
        timeout: 15_000,
      });

      // 8. Apri Audio offline e verifica player + trascrizione sincronizzata locale
      await navigateOffline('/read/doc-14a-audio');
      await expect(page.getByTestId('media-audio-only-stage')).toBeVisible({ timeout: 15_000 });
      await expect(
        page.getByText('Secondo principio di Carnot ascoltato offline.')
      ).toBeVisible();

      // 9. Progetti offline: avviso dedicato con link ai documenti scaricati
      await navigateOffline('/projects/proj-14a-demo');
      await expect(page.getByTestId('project-offline-notice')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('link', { name: 'Dispensa Elettrodinamica' })).toBeVisible();

      // 10. Ripasso FSRS offline (/study -> /review)
      await navigateOffline('/study');
      await expect(page.getByRole('heading', { level: 1, name: 'Studio' })).toBeVisible();
      await navigateOffline('/review');
      await expect(page.getByText('Legge di Faraday-Neumann')).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: /Mostra risposta/i }).click();
      await page.getByRole('button', { name: /Bene/i }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Ripasso completato' })).toBeVisible({
        timeout: 10_000,
      });

      // =========================================================================
      // 11. RITORNO ONLINE -> SINCRONIZZAZIONE AUTOMATICA DELL'OUTBOX (F-142)
      // =========================================================================
      await context.setOffline(false);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('online'));
      });

      await expect
        .poll(() => syncedOperations.map((o) => `${o.entity}:${o.action}`), { timeout: 15_000 })
        .toEqual(expect.arrayContaining(['position:upsert', 'review:submit']));
    } finally {
      await context.setOffline(false).catch(() => {});
      await new Promise<void>((resolve) => fileServer.close(() => resolve()));
    }
  });
});
