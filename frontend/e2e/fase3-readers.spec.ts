import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';

/** Pausa tra due tocchi distinti, oltre la finestra del doppio click dei browser (~500 ms). */
const DOUBLE_CLICK_INTERVAL_MS = 650;

/**
 * Costruisce un PDF 1.7 valido a 2 pagine di esattamente 200 MiB (209.715.200 byte) in memoria virtuale (0 byte su disco).
 * Gli oggetti di catalogo, indice (Outlines) e testo delle Pagine 1 e 2 risiedono nei primi ~1,2 KB,
 * mentre la tabella xref risiede negli ultimi ~350 byte: un lettore conforme a NF-21/NF-26 scarica
 * soltanto il primo e l'ultimo blocco da 64 KB via HTTP 206 Range senza toccare i ~199,9 MB centrali.
 */
function createVirtual200MbPdf() {
  const TOTAL_SIZE = 200 * 1024 * 1024; // 209.715.200 byte (200 MiB esatti)
  const stream1 = 'BT /F1 22 Tf 56 750 Td (Prima pagina su Slow 3G) Tj ET';
  const stream2 = 'BT /F1 22 Tf 56 750 Td (Seconda pagina quantistica) Tj ET';

  const objMap: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R /Outlines 9 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    6: `<< /Length ${Buffer.byteLength(stream1, 'ascii')} >>\nstream\n${stream1}\nendstream`,
    7: `<< /Length ${Buffer.byteLength(stream2, 'ascii')} >>\nstream\n${stream2}\nendstream`,
    9: '<< /Type /Outlines /First 10 0 R /Last 11 0 R /Count 2 >>',
    10: '<< /Title (Capitolo 1 - Apertura rapida) /Parent 9 0 R /Next 11 0 R /Dest [3 0 R /XYZ 0 842 null] >>',
    11: '<< /Title (Capitolo 2 - Fisica quantistica) /Parent 9 0 R /Prev 10 0 R /Dest [4 0 R /XYZ 0 842 null] >>',
  };

  const offsets: number[] = new Array(12).fill(0);
  let headStr = '%PDF-1.7\n';
  for (const objNum of [1, 2, 3, 4, 5, 6, 7, 9, 10, 11]) {
    offsets[objNum] = Buffer.byteLength(headStr, 'ascii');
    headStr += `${objNum} 0 obj\n${objMap[objNum]}\nendobj\n`;
  }

  offsets[8] = Buffer.byteLength(headStr, 'ascii');
  const buildObj8Header = (padLen: number) =>
    `8 0 obj\n<< /Length ${String(padLen).padStart(10, ' ')} >>\nstream\n`;

  const endObj8 = '\nendstream\nendobj\n';
  let xrefStr = 'xref\n0 12\n0000000000 65535 f \n';
  for (let i = 1; i <= 11; i++) {
    xrefStr += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  const buildTrailer = (xrefOffset: number) =>
    `trailer\n<< /Size 12 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const provisionalTailAfterObj8 = xrefStr + buildTrailer(209714000);
  const xrefOffset = TOTAL_SIZE - Buffer.byteLength(provisionalTailAfterObj8, 'ascii');
  const tailBuf = Buffer.from(endObj8 + xrefStr + buildTrailer(xrefOffset), 'ascii');

  const sampleHeadLen = Buffer.byteLength(headStr + buildObj8Header(0), 'ascii');
  const padLen = TOTAL_SIZE - sampleHeadLen - tailBuf.byteLength;
  const headBuf = Buffer.from(headStr + buildObj8Header(padLen), 'ascii');

  return {
    totalSize: TOTAL_SIZE,
    sliceRange(start: number, endInclusive: number): Buffer {
      const len = endInclusive - start + 1;
      const out = Buffer.alloc(len, 0x20);
      if (start < headBuf.byteLength) {
        const srcEnd = Math.min(headBuf.byteLength, endInclusive + 1);
        headBuf.copy(out, 0, start, srcEnd);
      }
      const tailStartInFile = TOTAL_SIZE - tailBuf.byteLength;
      if (endInclusive >= tailStartInFile) {
        const overlapStart = Math.max(start, tailStartInFile);
        const overlapEnd = Math.min(TOTAL_SIZE, endInclusive + 1);
        tailBuf.copy(
          out,
          overlapStart - start,
          overlapStart - tailStartInFile,
          overlapEnd - tailStartInFile
        );
      }
      return out;
    },
  };
}

async function createTestEpubBuffer(): Promise<Buffer> {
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
          <dc:identifier id="uid">urn:uuid:e2e-sync-epub</dc:identifier>
          <dc:title>Dialogo sopra i due massimi sistemi</dc:title>
          <dc:creator>Galileo Galilei</dc:creator>
        </metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="c1"/>
          <itemref idref="c2"/>
        </spine>
      </package>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/nav.xhtml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <body>
          <nav epub:type="toc" id="toc">
            <ol>
              <li><a href="ch1.xhtml">Capitolo Primo</a></li>
              <li><a href="ch2.xhtml">Capitolo Secondo</a></li>
            </ol>
          </nav>
        </body>
      </html>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/ch1.xhtml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Capitolo Primo</title></head>
        <body>
          <script>window.parent.__evilBookScriptExecuted = true;</script>
          <h1>Capitolo Primo</h1>
          <p id="p-inizio" onclick="window.parent.__evilBookScriptExecuted = true">Inizio sul telefono nella giornata prima.</p>
        </body>
      </html>`),
    { useWebWorkers: false }
  );
  const bigChapter2 = `<?xml version="1.0" encoding="UTF-8"?>
    <html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>Capitolo Secondo</title></head>
      <body>
        <h1>Capitolo Secondo</h1>
        <p id="p-ripresa">Ripresa esatta sul PC dal medesimo punto.</p>
        <p>${'Approfondimento astronomico esteso non compresso. '.repeat(2200)}</p>
      </body>
    </html>`;
  await writer.add('OEBPS/ch2.xhtml', new TextReader(bigChapter2), {
    level: 0,
    useWebWorkers: false,
  });

  const bytes = await writer.close();
  return Buffer.from(bytes);
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Accept-Ranges, Content-Length, Content-Range, ETag'
  );
}

/**
 * Invia un buffer emulando le condizioni di rete "Slow 3G" (RTT ~350 ms + banda ~500 kbps = 62,5 KB/s).
 */
function streamWithSlow3G(req: IncomingMessage, res: ServerResponse, payload: Buffer): void {
  const RTT_MS = 350;
  const BYTES_PER_TICK = 16384; // 16 KB ogni 260 ms ≈ 63 KB/s (504 kbps Slow 3G)
  const TICK_MS = 260;

  let offset = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const cleanup = () => {
    closed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  req.on('close', cleanup);
  res.on('close', cleanup);

  timer = setTimeout(() => {
    if (closed || res.writableEnded) {
      return;
    }
    res.flushHeaders();
    const pump = () => {
      if (closed || res.writableEnded) {
        return;
      }
      const nextEnd = Math.min(payload.byteLength, offset + BYTES_PER_TICK);
      const chunk = payload.subarray(offset, nextEnd);
      offset = nextEnd;
      if (offset >= payload.byteLength) {
        res.end(chunk);
        return;
      }
      res.write(chunk);
      timer = setTimeout(pump, TICK_MS);
    };
    pump();
  }, RTT_MS);
}

async function assertTouchTargetsAndAxe(page: Page): Promise<void> {
  const boxes = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('a, button, input, select'));
    return els
      .filter((el) => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          !el.classList.contains('sr-only') &&
          rect.width > 0 &&
          rect.height > 0
        );
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          label: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 32),
          width: r.width,
          height: r.height,
        };
      });
  });

  expect(boxes.length).toBeGreaterThan(0);
  for (const b of boxes) {
    expect(b.height, `Altezza < 44px per <${b.tag}> "${b.label}"`).toBeGreaterThanOrEqual(43.5);
    expect(b.width, `Larghezza < 44px per <${b.tag}> "${b.label}"`).toBeGreaterThanOrEqual(43.5);
  }

  const axe = await new AxeBuilder({ page })
    .exclude('[data-testid="ebook-sandbox-iframe"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
}

test.describe('Fase 3 — Lettori PDF/Ebook, Range Slow 3G (200 MB < 8 s) e Sync Telefono -> PC', () => {
  test('F_20_NF_20_NF_21_NF_26_slow3G200MbPdfShowsFirstPageUnder8SecondsViaRangeRequests', async ({
    page,
  }) => {
    const virtualPdf = createVirtual200MbPdf();
    let pdfRangeRequests = 0;
    let pdfUnrangedGets = 0;
    let totalPdfBytesSent = 0;

    const rangeServer = createServer((req, res) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method === 'HEAD') {
        res.statusCode = 200;
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(virtualPdf.totalSize));
        res.end();
        return;
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number.parseInt(match[1] ?? '0', 10);
          const rawEnd = match[2]
            ? Number.parseInt(match[2], 10)
            : Math.min(virtualPdf.totalSize - 1, start + 65535);
          const end = Math.min(virtualPdf.totalSize - 1, rawEnd);
          const slice = virtualPdf.sliceRange(start, end);

          pdfRangeRequests += 1;
          totalPdfBytesSent += slice.byteLength;

          res.statusCode = 206;
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Range', `bytes ${start}-${end}/${virtualPdf.totalSize}`);
          res.setHeader('Content-Length', String(slice.byteLength));
          streamWithSlow3G(req, res, slice);
          return;
        }
      }

      pdfUnrangedGets += 1;
      res.statusCode = 416;
      res.end();
    });

    await new Promise<void>((resolve) => rangeServer.listen(0, '127.0.0.1', resolve));
    const port = (rangeServer.address() as AddressInfo).port;
    const pdfSignedUrl = `http://127.0.0.1:${port}/200mb-linearized.pdf`;

    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const requestedJsUrls: string[] = [];
    page.on('request', (req) => {
      const u = req.url();
      if (u.includes('/assets/') && (u.endsWith('.js') || u.endsWith('.mjs'))) {
        requestedJsUrls.push(u);
      }
    });

    let savedLocator: unknown = null;
    let savedProgress = 0;

    const pdfDocItem = {
      id: 'pdf-200mb',
      title: 'Manuale Linearizzato 200 MB',
      author: 'Enrico Fermi',
      language: 'it',
      originalFormat: 'pdf',
      renderKind: 'pdf',
      category: 'book',
      hasCover: false,
      sizeBytes: virtualPdf.totalSize,
      pageCount: 2,
      progress: 0,
      readingLocator: null,
      status: 'ready',
      error: null,
      tags: [],
      lastOpenedAt: null,
      createdAt: '2026-11-18T08:00:00Z',
    };

    try {
      await page.route('**/api/v1/**', async (route) => {
        const reqUrl = new URL(route.request().url());
        const path = reqUrl.pathname;
        const method = route.request().method();

        if (path === '/api/v1/auth/csrf') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ headerName: 'X-XSRF-TOKEN' }),
          });
          return;
        }
        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-0000-0000-000000000091',
              email: 'marco@esempio.it',
              displayName: 'Marco',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: virtualPdf.totalSize,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 0,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-11-18T00:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/tags') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/settings') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
          return;
        }
        if (path === '/api/v1/documents') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              items: [{ ...pdfDocItem, progress: savedProgress, readingLocator: savedLocator }],
              nextCursor: null,
              totalCount: 1,
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-200mb') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ...pdfDocItem,
              progress: savedProgress,
              readingLocator: savedLocator,
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-200mb/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: pdfSignedUrl,
              renderKind: 'pdf',
              originalFormat: 'pdf',
              sizeBytes: virtualPdf.totalSize,
              expiresAt: '2026-11-18T11:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-200mb/position' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'pdf-200mb',
              locator: savedLocator,
              progress: savedProgress,
              updatedAt: null,
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-200mb/position' && method === 'PUT') {
          const body = route.request().postDataJSON() as { locator: unknown; progress: number };
          savedLocator = body.locator;
          savedProgress = body.progress;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'pdf-200mb',
              locator: savedLocator,
              progress: savedProgress,
              updatedAt: new Date().toISOString(),
            }),
          });
          return;
        }
        await route.fulfill({ status: 204 });
      });

      // 1. Verifica NF-20: sulla Libreria nessun chunk dei lettori viene scaricato all'avvio!
      await page.goto('/library');
      await expect(page.getByRole('link', { name: /Manuale Linearizzato 200 MB/ })).toBeVisible();
      const readerChunksOnLibrary = requestedJsUrls.filter((u) =>
        /PdfReaderView|EbookReaderView|pdf\.worker/i.test(u)
      );
      expect(readerChunksOnLibrary).toEqual([]);

      await page.getByRole('link', { name: /Manuale Linearizzato 200 MB/ }).click();
      await expect(page.getByRole('link', { name: 'Leggi ora' })).toBeVisible();

      // 2. Avvia cronometro su Slow 3G (500 kbps, 350 ms RTT) per il PDF da 200 MB (NF-21, NF-26 < 8 s)
      const startTimeMs = Date.now();
      await page.getByRole('link', { name: 'Leggi ora' }).click();

      await expect(page.getByTestId('pdf-reader-viewport')).toHaveAttribute(
        'data-first-page-ready',
        'true',
        { timeout: 8000 }
      );
      const elapsedMs = Date.now() - startTimeMs;

      // NF-26: prima pagina visibile entro 8 secondi su Slow 3G!
      expect(elapsedMs).toBeLessThan(8000);
      expect(elapsedMs).toBeGreaterThanOrEqual(700);

      // NF-21: solo richieste parziali HTTP 206 (< 0,25% dei 200 MB totali!)
      expect(pdfUnrangedGets).toBe(0);
      expect(pdfRangeRequests).toBeGreaterThanOrEqual(2);
      expect(totalPdfBytesSent).toBeLessThan(512 * 1024);

      const canvasMetrics = await page.getByTestId('pdf-page-canvas').evaluate((el) => {
        const c = el as HTMLCanvasElement;
        return { width: c.width, height: c.height };
      });
      expect(canvasMetrics.width).toBeGreaterThan(200);
      expect(canvasMetrics.height).toBeGreaterThan(200);

      await assertTouchTargetsAndAxe(page);

      // 2b. Verifica geometrica anti-regressione:
      // - Su mobile (390 px): lo zoom PDF deve permettere di scorrere fino al bordo sinistro (scrollLeft = 0 → pageRect.left >= viewportRect.left) e destro!
      // - Su desktop (1280 px): le frecce laterali NON devono stare incollate ai pannelli adiacenti (>= 28 px di aria) né sovrapporsi al foglio in fit-page!
      const viewportWidth = page.viewportSize()?.width ?? 1280;
      if (viewportWidth < 1024) {
        const zoomPill = page.getByTestId('mobile-pdf-zoom-pill');
        await expect(zoomPill).toBeVisible();
        const zoomInBtn = zoomPill.getByRole('button', { name: 'Aumenta zoom' });
        for (let i = 0; i < 4; i++) {
          await zoomInBtn.click();
        }
        await expect(page.getByTestId('mobile-pdf-zoom-reset')).toHaveText('180%');

        await expect
          .poll(async () => {
            return page.getByTestId('pdf-reader-viewport').evaluate((el) => el.scrollWidth - el.clientWidth);
          })
          .toBeGreaterThan(120);

        // Scroll completamente a sinistra (inizio documento): il bordo sinistro del foglio deve essere 100% visibile (MAI bloccato fuori a sinistra!)
        const leftEdgeCheck = await page.getByTestId('pdf-reader-viewport').evaluate((el) => {
          el.scrollLeft = 0;
          const vRect = el.getBoundingClientRect();
          const pRect = el.querySelector('[data-pdf-page]')!.getBoundingClientRect();
          return {
            viewportLeft: vRect.left,
            pageLeft: pRect.left,
            pageWidth: pRect.width,
            scrollLeft: el.scrollLeft,
          };
        });
        expect(leftEdgeCheck.pageWidth).toBeGreaterThan(550);
        expect(leftEdgeCheck.pageLeft).toBeGreaterThanOrEqual(leftEdgeCheck.viewportLeft);

        // Scroll completamente a destra: anche il bordo destro del foglio deve essere 100% raggiungibile
        const rightEdgeCheck = await page.getByTestId('pdf-reader-viewport').evaluate((el) => {
          el.scrollLeft = el.scrollWidth;
          const vRect = el.getBoundingClientRect();
          const pRect = el.querySelector('[data-pdf-page]')!.getBoundingClientRect();
          return {
            viewportRight: vRect.right,
            pageRight: pRect.right,
            scrollLeft: el.scrollLeft,
          };
        });
        expect(rightEdgeCheck.scrollLeft).toBeGreaterThan(100);
        expect(rightEdgeCheck.pageRight).toBeLessThanOrEqual(rightEdgeCheck.viewportRight + 1);

        // Ripristino zoom a 100%
        await page.getByTestId('mobile-pdf-zoom-reset').click();
        await expect(page.getByTestId('mobile-pdf-zoom-reset')).toHaveText('100%');
        await expect
          .poll(async () => {
            return page.getByTestId('pdf-reader-viewport').evaluate((el) => el.scrollWidth - el.clientWidth);
          })
          .toBeLessThanOrEqual(2);
      } else {
        // Su desktop Pagina 1: la freccia '>' deve avere almeno 28 px dal pannello destro Studio/Tutor ed essere fuori dal foglio PDF
        const edgeNext = page.getByTestId('pdf-edge-next');
        await expect(edgeNext).toBeVisible();
        const page1Geometry = await page.evaluate(() => {
          const nextRect = document.querySelector('[data-testid="pdf-edge-next"]')!.getBoundingClientRect();
          const rightPanel = document.querySelector('[data-testid="ai-desktop-sidebar"]')!.getBoundingClientRect();
          const pageRect = document.querySelector('[data-pdf-page]')!.getBoundingClientRect();
          return {
            gapToRightPanel: rightPanel.left - nextRect.right,
            gapToSheet: nextRect.left - pageRect.right,
          };
        });
        expect(page1Geometry.gapToRightPanel).toBeGreaterThanOrEqual(26);
        expect(page1Geometry.gapToSheet).toBeGreaterThanOrEqual(6);
      }

      // 3. Verifica ricerca nel testo PDF e salto alla Pagina 2 (F-20)
      // Su desktop (>= 1024px) c'è il pulsante rapido Cerca nell'header; su mobile (Opzione A) la ricerca è integrata in Indice
      if (viewportWidth >= 1024) {
        await page.getByRole('button', { name: 'Cerca nel documento' }).click();
      } else {
        await page.getByRole('button', { name: 'Indice' }).click();
      }
      await page.getByRole('searchbox', { name: 'Cerca nel documento' }).fill('quantistica');
      await page.getByRole('button', { name: 'Trova', exact: true }).click();
      await expect(page.getByRole('button', { name: /Pagina 2/ })).toBeVisible();
      await assertTouchTargetsAndAxe(page);
      await page.getByRole('button', { name: /Pagina 2/ }).click();

      await expect(page.getByLabel('Vai a pagina')).toHaveValue('2');

      // Su desktop Pagina 2 (con pannello Indice sinistro aperto): verifica distanza della freccia '<' dal pannello sinistro + zoom desktop senza taglio a sinistra
      if (viewportWidth >= 1024) {
        const edgePrev = page.getByTestId('pdf-edge-prev');
        await expect(edgePrev).toBeVisible();
        const page2Geometry = await page.evaluate(() => {
          const prevRect = document.querySelector('[data-testid="pdf-edge-prev"]')!.getBoundingClientRect();
          const leftPanel = document.querySelector('[data-testid="reader-left-column"]')!.getBoundingClientRect();
          const pageRect = document.querySelector('[data-pdf-page]')!.getBoundingClientRect();
          return {
            gapToLeftPanel: prevRect.left - leftPanel.right,
            gapToSheet: pageRect.left - prevRect.right,
          };
        });
        expect(page2Geometry.gapToLeftPanel).toBeGreaterThanOrEqual(26);
        expect(page2Geometry.gapToSheet).toBeGreaterThanOrEqual(6);

        // Zoom desktop 190%: anche con overflow orizzontale il bordo sinistro del foglio resta 100% raggiungibile a scrollLeft = 0!
        const headerZoomIn = page.locator('header').getByRole('button', { name: 'Aumenta zoom' });
        for (let i = 0; i < 6; i++) {
          await headerZoomIn.click();
        }
        await expect
          .poll(async () => {
            return page.getByTestId('pdf-reader-viewport').evaluate((el) => el.scrollWidth - el.clientWidth);
          })
          .toBeGreaterThan(80);
        const desktopZoomLeft = await page.getByTestId('pdf-reader-viewport').evaluate((el) => {
          el.scrollLeft = 0;
          const vRect = el.getBoundingClientRect();
          const pRect = el.querySelector('[data-pdf-page]')!.getBoundingClientRect();
          return { viewportLeft: vRect.left, pageLeft: pRect.left };
        });
        expect(desktopZoomLeft.pageLeft).toBeGreaterThanOrEqual(desktopZoomLeft.viewportLeft);
      }

      expect(consoleErrors).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => rangeServer.close(() => resolve()));
    }
  });

  test('F_21_F_22_F_23_F_24_NF_06_NF_22_NF_30_NF_31_ebookRangeTouchPrefsAndPhoneToPcSync', async ({
    browser,
    browserName,
  }) => {
    const epubBuffer = await createTestEpubBuffer();
    let epubRangeRequests = 0;
    let epubBytesSent = 0;

    const rangeServer = createServer((req, res) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method === 'HEAD') {
        res.statusCode = 200;
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', 'application/epub+zip');
        res.setHeader('Content-Length', String(epubBuffer.byteLength));
        res.end();
        return;
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const suffixMatch = /bytes=-(\d+)/.exec(rangeHeader);
        if (suffixMatch) {
          const suffixLen = Number.parseInt(suffixMatch[1] ?? '0', 10);
          const start = Math.max(0, epubBuffer.byteLength - suffixLen);
          const end = epubBuffer.byteLength - 1;
          const slice = epubBuffer.subarray(start, end + 1);
          epubRangeRequests += 1;
          epubBytesSent += slice.byteLength;
          res.statusCode = 206;
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Range', `bytes ${start}-${end}/${epubBuffer.byteLength}`);
          res.setHeader('Content-Length', String(slice.byteLength));
          res.end(slice);
          return;
        }
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number.parseInt(match[1] ?? '0', 10);
          const rawEnd = match[2] ? Number.parseInt(match[2], 10) : epubBuffer.byteLength - 1;
          const end = Math.min(epubBuffer.byteLength - 1, rawEnd);
          const slice = epubBuffer.subarray(start, end + 1);
          epubRangeRequests += 1;
          epubBytesSent += slice.byteLength;
          res.statusCode = 206;
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Range', `bytes ${start}-${end}/${epubBuffer.byteLength}`);
          res.setHeader('Content-Length', String(slice.byteLength));
          res.end(slice);
          return;
        }
      }

      epubBytesSent += epubBuffer.byteLength;
      res.statusCode = 200;
      res.setHeader('Content-Length', String(epubBuffer.byteLength));
      res.end(epubBuffer);
    });

    await new Promise<void>((resolve) => rangeServer.listen(0, '127.0.0.1', resolve));
    const port = (rangeServer.address() as AddressInfo).port;
    const epubSignedUrl = `http://127.0.0.1:${port}/dialogo.epub`;

    // Stato condiviso lato server tra Telefono (390x844) e PC (1280x800)
    let serverReaderPrefs: Record<string, unknown> = {};
    let serverLocator: Record<string, unknown> | null = null;
    let serverProgress = 0;

    const attachSharedApiRoutes = async (targetPage: Page) => {
      await targetPage.route('**/api/v1/**', async (route) => {
        const reqUrl = new URL(route.request().url());
        const path = reqUrl.pathname;
        const method = route.request().method();

        if (path === '/api/v1/auth/csrf') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ headerName: 'X-XSRF-TOKEN' }),
          });
          return;
        }
        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-0000-0000-000000000092',
              email: 'galileo@esempio.it',
              displayName: 'Galileo',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: epubBuffer.byteLength,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 0,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-11-18T00:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/tags') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/settings' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ readerPrefs: serverReaderPrefs }),
          });
          return;
        }
        if (path === '/api/v1/settings' && method === 'PUT') {
          const body = route.request().postDataJSON() as { readerPrefs?: Record<string, unknown> };
          if (body.readerPrefs) {
            serverReaderPrefs = body.readerPrefs;
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ readerPrefs: serverReaderPrefs }),
          });
          return;
        }

        const currentDoc = {
          id: 'epub-sync',
          title: 'Dialogo sopra i due massimi sistemi',
          author: 'Galileo Galilei',
          language: 'it',
          originalFormat: 'epub',
          renderKind: 'ebook',
          category: 'book',
          hasCover: false,
          sizeBytes: epubBuffer.byteLength,
          pageCount: null,
          progress: serverProgress,
          readingLocator: serverLocator,
          status: 'ready',
          error: null,
          tags: [],
          lastOpenedAt: '2026-11-18T09:00:00Z',
          createdAt: '2026-11-18T08:00:00Z',
        };

        if (path === '/api/v1/documents') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ items: [currentDoc], nextCursor: null, totalCount: 1 }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-sync') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(currentDoc),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-sync/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: epubSignedUrl,
              renderKind: 'ebook',
              originalFormat: 'epub',
              sizeBytes: epubBuffer.byteLength,
              expiresAt: '2026-11-18T11:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-sync/position' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'epub-sync',
              locator: serverLocator,
              progress: serverProgress,
              updatedAt: serverLocator ? '2026-11-18T09:15:00Z' : null,
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-sync/position' && method === 'PUT') {
          const body = route.request().postDataJSON() as {
            locator: Record<string, unknown>;
            progress: number;
          };
          serverLocator = body.locator;
          serverProgress = body.progress;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'epub-sync',
              locator: serverLocator,
              progress: serverProgress,
              updatedAt: '2026-11-18T09:15:00Z',
            }),
          });
          return;
        }
        await route.fulfill({ status: 204 });
      });
    };

    const phoneContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'it-IT',
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    });
    const pcContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: 'it-IT',
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    });

    try {
      // --- SESSIONE 1: TELEFONO (390 × 844) ---
      const phonePage = await phoneContext.newPage();
      await attachSharedApiRoutes(phonePage);

      await phonePage.goto('/read/epub-sync');
      const phoneIframe = phonePage.frameLocator('[data-testid="ebook-sandbox-iframe"]');
      await expect(phoneIframe.getByText(/Inizio sul telefono/)).toBeVisible();

      // NF-06: nessun <script> o handler inline del libro è stato eseguito!
      if (browserName === 'webkit') {
        const cspContent = await phonePage
          .getByTestId('ebook-sandbox-iframe')
          .evaluate(
            (el) =>
              (el as HTMLIFrameElement).contentDocument
                ?.querySelector('meta[http-equiv="Content-Security-Policy"]')
                ?.getAttribute('content') ?? ''
          );
        expect(cspContent).toContain("script-src 'none'");
      } else {
        await expect(phonePage.getByTestId('ebook-sandbox-iframe')).toHaveAttribute(
          'sandbox',
          'allow-same-origin'
        );
      }
      const evilExecuted = await phonePage.evaluate(
        () => (window as unknown as Record<string, unknown>).__evilBookScriptExecuted
      );
      expect(evilExecuted).toBeUndefined();

      // NF-22: all'apertura del Capitolo 1 il Capitolo 2 (~110 KB non compresso) NON è stato scaricato!
      expect(epubRangeRequests).toBeGreaterThanOrEqual(2);
      expect(epubBytesSent).toBeLessThan(epubBuffer.byteLength * 0.25);

      await assertTouchTargetsAndAxe(phonePage);

      // Verifica matematica assenza doppio scroll verticale sulla pagina esterna (mobile 390x844)
      const mobileOuterOverflow = await phonePage.evaluate(() => ({
        scrollH: document.documentElement.scrollHeight,
        clientH: document.documentElement.clientHeight,
        bodyLocked: document.body.classList.contains('ancora-reader-lock'),
      }));
      expect(mobileOuterOverflow.bodyLocked).toBe(true);
      expect(mobileOuterOverflow.scrollH).toBeLessThanOrEqual(mobileOuterOverflow.clientH + 1);

      // F-24: tocco al centro su telefono nasconde e rimostra le barre di controllo
      const iframeBox = await phonePage.getByTestId('ebook-sandbox-iframe').boundingBox();
      expect(iframeBox).not.toBeNull();
      const centerX = iframeBox!.x + iframeBox!.width / 2;
      const centerY = iframeBox!.y + iframeBox!.height / 2;
      await phonePage.mouse.click(centerX, centerY);
      await expect(phonePage.getByRole('link', { name: 'Torna alla libreria' })).toBeHidden();
      // Due click entro la finestra del doppio click (~500 ms) diventano un dblclick su WebKit, che il
      // lettore tratta di proposito come doppio tocco (selezione parola) annullando il cambio barre.
      // Si simula quindi un secondo tocco distinto, come farebbe un utente reale.
      await phonePage.waitForTimeout(DOUBLE_CLICK_INTERVAL_MS);
      await phonePage.mouse.click(centerX, centerY);
      await expect(phonePage.getByRole('link', { name: 'Torna alla libreria' })).toBeVisible();

      // Avanza al Capitolo Secondo e attende salvataggio posizione CFI (F-22, F-24)
      const savePosPromise = phonePage.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/documents/epub-sync/position') &&
          res.request().method() === 'PUT'
      );
      await phonePage.getByRole('button', { name: 'Indice' }).click();
      await phonePage.getByRole('button', { name: 'Capitolo Secondo' }).click();
      await expect(phoneIframe.getByText(/Ripresa esatta sul PC/)).toBeVisible();
      await savePosPromise;

      // F-21 & NF-31 & NF-33: verifica temi Scuro e Seppia + carattere Georgia e salvataggio su server
      await phonePage.getByRole('button', { name: 'Impostazioni del testo' }).click();
      await phonePage.getByRole('button', { name: 'Scuro' }).click();
      await assertTouchTargetsAndAxe(phonePage);

      const savePrefsPromise = phonePage.waitForResponse(
        (res) => res.url().endsWith('/api/v1/settings') && res.request().method() === 'PUT'
      );
      await phonePage.getByRole('button', { name: 'Seppia' }).click();
      await savePrefsPromise;
      await phonePage.getByRole('button', { name: 'Georgia' }).click();
      await phonePage.getByRole('button', { name: 'Chiudi' }).click();
      await assertTouchTargetsAndAxe(phonePage);

      expect(String(serverLocator?.cfi ?? '')).toContain('epubcfi(/6/4!');
      expect(serverProgress).toBeGreaterThan(0.45);

      // --- SESSIONE 2: PC DESKTOP (1280 × 800) ---
      const pcPage = await pcContext.newPage();
      await attachSharedApiRoutes(pcPage);

      await pcPage.goto('/library');
      // F-23: card "Continua a leggere" visibile in Libreria con percentuale sincronizzata
      const continueCard = pcPage.getByTestId('continue-reading-card');
      await expect(continueCard).toBeVisible();
      await expect(continueCard).toContainText('Riprendi');
      await assertTouchTargetsAndAxe(pcPage);

      await continueCard.click();

      // F-21 & F-22: sul PC il libro si apre direttamente col tema Seppia e al Capitolo Secondo!
      await expect(pcPage.getByTestId('reader-shell')).toHaveAttribute(
        'data-reader-theme',
        'sepia'
      );
      const pcIframe = pcPage.frameLocator('[data-testid="ebook-sandbox-iframe"]');
      await expect(pcIframe.getByText(/Ripresa esatta sul PC/)).toBeVisible();

      // Verifica che le frecce laterali EPUB su desktop stiano almeno a 28 px dai pannelli adiacenti e fuori dalla colonna di testo
      await expect(pcPage.getByTestId('ebook-edge-prev')).toBeVisible();
      await expect(pcPage.getByTestId('ebook-edge-next')).toBeVisible();
      const epubArrowGeometry = await pcPage.evaluate(() => {
        const prevRect = document.querySelector('[data-testid="ebook-edge-prev"]')!.getBoundingClientRect();
        const nextRect = document.querySelector('[data-testid="ebook-edge-next"]')!.getBoundingClientRect();
        const leftPanel = document.querySelector('[data-testid="reader-left-column"]')!.getBoundingClientRect();
        const rightPanel = document.querySelector('[data-testid="ai-desktop-sidebar"]')!.getBoundingClientRect();
        const iframe = document.querySelector<HTMLIFrameElement>('[data-testid="ebook-sandbox-iframe"]')!;
        const iframeRect = iframe.getBoundingClientRect();
        const pEl = iframe.contentDocument!.querySelector('#p-ripresa')!;
        const textRect = pEl.getBoundingClientRect();
        return {
          gapToLeftPanel: prevRect.left - leftPanel.right,
          gapToRightPanel: rightPanel.left - nextRect.right,
          textLeftInWindow: iframeRect.left + textRect.left,
          prevRight: prevRect.right,
          textRightInWindow: iframeRect.left + textRect.right,
          nextLeft: nextRect.left,
        };
      });
      expect(epubArrowGeometry.gapToLeftPanel).toBeGreaterThanOrEqual(26);
      expect(epubArrowGeometry.gapToRightPanel).toBeGreaterThanOrEqual(26);
      expect(epubArrowGeometry.textLeftInWindow).toBeGreaterThanOrEqual(epubArrowGeometry.prevRight + 4);
      expect(epubArrowGeometry.nextLeft).toBeGreaterThanOrEqual(epubArrowGeometry.textRightInWindow + 4);

      await assertTouchTargetsAndAxe(pcPage);
    } finally {
      rangeServer.closeAllConnections();
      await phoneContext.unrouteAll({ behavior: 'ignoreErrors' });
      await pcContext.unrouteAll({ behavior: 'ignoreErrors' });
      await phoneContext.close();
      await pcContext.close();
      await new Promise<void>((resolve) => rangeServer.close(() => resolve()));
    }
  });
});
