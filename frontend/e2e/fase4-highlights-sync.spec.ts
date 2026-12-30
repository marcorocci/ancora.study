import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Accept-Ranges, Content-Length, Content-Range, ETag'
  );
}

async function createManzoniEpubBuffer(): Promise<Buffer> {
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
          <dc:identifier id="uid">urn:uuid:f4-manzoni-epub</dc:identifier>
          <dc:title>I promessi sposi</dc:title>
          <dc:creator>Alessandro Manzoni</dc:creator>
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
              <li><a href="ch1.xhtml">Capitolo I</a></li>
              <li><a href="ch2.xhtml">Capitolo II</a></li>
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
        <head><title>Capitolo I</title></head>
        <body>
          <h1>Capitolo I</h1>
          <p id="p-como">Quel ramo del lago di Como, che volge a mezzogiorno, vien a prender corso e <em id="em-fiume">figura di fiume</em>, tra un promontorio a destra e un'ampia costiera.</p>
        </body>
      </html>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/ch2.xhtml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Capitolo II</title></head>
        <body>
          <h1>Capitolo II</h1>
          <p id="p-abbondio">Don Abbondio tornava bel bello dalla passeggiata verso casa.</p>
        </body>
      </html>`),
    { useWebWorkers: false }
  );

  const bytes = await writer.close();
  return Buffer.from(bytes);
}

function createZoomTestPdfBuffer(): Buffer {
  const stream =
    'BT /F1 20 Tf 56 740 Td (Principio di indeterminazione quantistica) Tj 0 -34 Td (Fine del paragrafo.) Tj ET';
  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>',
    5: `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`,
  };

  const offsets: number[] = [0];
  let pdf = '%PDF-1.7\n';
  for (let i = 1; i <= 5; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'ascii');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

/**
 * PDF sintetico OCR-style multi-parola su 2 colonne (interleaved nel content stream):
 * - Colonna 1 riga 2 termina con una parola corta a corpo ridotto ("ora." 7pt su riga 14pt),
 *   riproducendo il caso reale `ocrmypdf`/Tesseract textonly_pdf=1;
 * - Colonna 2 giace sulle stesse Y con gutter di ~140pt subito dopo nel DOM.
 */
function createOcrTwoColumnPdfBuffer(): Buffer {
  // Ogni parola nel proprio blocco BT...ET (identico all'output parola-per-parola di ocrmypdf/Tesseract)
  const word = (x: number, y: number, size: number, txt: string) =>
    `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${txt}) Tj ET`;
  const stream = [
    // Riga 1 Colonna 1 (y = 740)
    word(56, 740, 14, 'Studio'),
    word(102, 740, 14, 'attivo'),
    word(144, 740, 14, 'del'),
    word(170, 740, 14, 'testo'),
    // Riga 1 Colonna 2 (y = 740, subito dopo nel DOM con gutter > 130pt)
    word(340, 740, 14, 'Colonna'),
    word(400, 740, 14, 'destra'),
    word(448, 740, 14, 'uno.'),
    // Riga 2 Colonna 1 (y = 718): parola finale corta OCR a corpo dimezzato ("ora.", 7pt su riga 14pt)
    word(56, 718, 14, 'fino'),
    word(88, 718, 14, 'alla'),
    word(118, 718, 14, 'fine'),
    word(148, 718, 7, 'ora.'),
    // Riga 2 Colonna 2 (y = 718, subito dopo "ora." nel DOM!)
    word(340, 718, 14, 'Colonna'),
    word(400, 718, 14, 'destra'),
    word(448, 718, 14, 'due.'),
    // Riga 3 Colonna 1 (y = 682, paragrafo successivo sotto)
    word(56, 682, 14, 'Secondo'),
    word(114, 682, 14, 'paragrafo'),
    word(178, 682, 14, 'sotto.'),
  ].join('\n');
  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>',
    5: `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`,
  };

  const offsets: number[] = [0];
  let pdf = '%PDF-1.7\n';
  for (let i = 1; i <= 5; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'ascii');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

async function assertTouchTargetsAndAxe(page: Page): Promise<void> {
  const boxes = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('a, button, input, select, textarea'));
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

test.describe('Fase 4 — Sottolineature, Ancore Stabili, Coda Offline Telefono -> PC e Ricerca Globale', () => {
  test('F_30_to_F_35_NF_24_NF_25_offlineHighlightAndNoteOnPhoneSyncToPcAndStayAnchoredAfterFontChange', async ({
    browser,
    browserName,
  }) => {
    const epubBuffer = await createManzoniEpubBuffer();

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
          res.statusCode = 206;
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Range', `bytes ${start}-${end}/${epubBuffer.byteLength}`);
          res.setHeader('Content-Length', String(slice.byteLength));
          res.end(slice);
          return;
        }
      }
      res.statusCode = 200;
      res.setHeader('Content-Length', String(epubBuffer.byteLength));
      res.end(epubBuffer);
    });

    await new Promise<void>((resolve) => rangeServer.listen(0, '127.0.0.1', resolve));
    const port = (rangeServer.address() as AddressInfo).port;
    const epubSignedUrl = `http://127.0.0.1:${port}/manzoni.epub`;

    interface StoredServerHighlight {
      id: string;
      documentId: string;
      color: string;
      locator: Record<string, unknown>;
      quote: string;
      note: string | null;
      createdAt: string;
      updatedAt: string;
      deletedAt?: string | null;
    }

    interface StoredServerNote {
      id: string;
      documentId: string;
      body: string;
      createdAt: string;
      updatedAt: string;
      deletedAt?: string | null;
    }

    const serverHighlights = new Map<string, StoredServerHighlight>();
    const serverNotes = new Map<string, StoredServerNote>();
    let serverReaderPrefs: Record<string, unknown> = {};
    let phoneSimulatedOffline = false;
    const idleSyncPayloadSizes: number[] = [];

    const attachRoutes = async (targetPage: Page, isPhone: boolean) => {
      await targetPage.route('**/api/v1/**', async (route) => {
        if (isPhone && phoneSimulatedOffline) {
          await route.abort('internetdisconnected');
          return;
        }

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
              id: '00000000-0000-0000-0000-000000000411',
              email: 'manzoni@esempio.it',
              displayName: 'Alessandro',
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

        const docObj = {
          id: 'epub-manzoni',
          title: 'I promessi sposi',
          author: 'Alessandro Manzoni',
          language: 'it',
          originalFormat: 'epub',
          renderKind: 'ebook',
          category: 'book',
          hasCover: false,
          sizeBytes: epubBuffer.byteLength,
          pageCount: null,
          progress: 0.12,
          highlightCount: serverHighlights.size,
          noteCount: serverNotes.size,
          status: 'ready',
          error: null,
          tags: [],
          lastOpenedAt: '2026-11-18T10:00:00Z',
          createdAt: '2026-11-18T09:00:00Z',
        };

        if (path === '/api/v1/documents') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ items: [docObj], nextCursor: null, totalCount: 1 }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-manzoni') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(docObj),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-manzoni/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: epubSignedUrl,
              renderKind: 'ebook',
              originalFormat: 'epub',
              sizeBytes: epubBuffer.byteLength,
              expiresAt: '2026-11-18T12:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-manzoni/position') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'epub-manzoni',
              locator: null,
              progress: 0.12,
              updatedAt: null,
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-manzoni/highlights') {
          const colorFilter = reqUrl.searchParams.get('color');
          const list = Array.from(serverHighlights.values()).filter(
            (h) => !h.deletedAt && (!colorFilter || h.color === colorFilter)
          );
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(list),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-manzoni/notes') {
          const list = Array.from(serverNotes.values()).filter((n) => !n.deletedAt);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(list),
          });
          return;
        }
        if (path === '/api/v1/sync' && method === 'POST') {
          const body = route.request().postDataJSON() as {
            operations: Array<{
              opId: string;
              entity: string;
              action: string;
              entityId: string;
              documentId: string;
              clientUpdatedAt: string;
              payload?: Record<string, unknown>;
            }>;
          };
          const touchedHl: StoredServerHighlight[] = [];
          const touchedNotes: StoredServerNote[] = [];

          for (const op of body.operations) {
            if (op.entity === 'highlight' && op.action === 'upsert' && op.payload) {
              const saved: StoredServerHighlight = {
                id: op.entityId,
                documentId: op.documentId,
                color: String(op.payload.color ?? 'yellow'),
                locator: (op.payload.locator as Record<string, unknown>) ?? {},
                quote: String(op.payload.quote ?? ''),
                note: (op.payload.note as string | null) ?? null,
                createdAt: op.clientUpdatedAt,
                updatedAt: op.clientUpdatedAt,
              };
              serverHighlights.set(saved.id, saved);
              touchedHl.push(saved);
            } else if (op.entity === 'note' && op.action === 'upsert' && op.payload) {
              const savedNote: StoredServerNote = {
                id: op.entityId,
                documentId: op.documentId,
                body: String(op.payload.body ?? ''),
                createdAt: op.clientUpdatedAt,
                updatedAt: op.clientUpdatedAt,
              };
              serverNotes.set(savedNote.id, savedNote);
              touchedNotes.push(savedNote);
            }
          }

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: new Date().toISOString(),
              appliedOpIds: body.operations.map((o) => o.opId),
              highlights: touchedHl,
              notes: touchedNotes,
              positions: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/sync' && method === 'GET') {
          const since = reqUrl.searchParams.get('since');
          const highlightsList = since
            ? Array.from(serverHighlights.values()).filter((h) => h.updatedAt > since)
            : Array.from(serverHighlights.values());
          const notesList = since
            ? Array.from(serverNotes.values()).filter((n) => n.updatedAt > since)
            : Array.from(serverNotes.values());
          const payloadStr = JSON.stringify({
            serverTime: new Date().toISOString(),
            hasMore: false,
            highlights: highlightsList,
            notes: notesList,
            positions: [],
          });
          if (since && highlightsList.length === 0 && notesList.length === 0) {
            idleSyncPayloadSizes.push(Buffer.byteLength(payloadStr, 'utf8'));
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: payloadStr,
          });
          return;
        }
        if (path === '/api/v1/search' && method === 'GET') {
          const q = (reqUrl.searchParams.get('q') ?? '').toLowerCase();
          const hlHits = Array.from(serverHighlights.values())
            .filter(
              (h) =>
                !h.deletedAt &&
                (h.quote.toLowerCase().includes(q) ||
                  (h.note ?? '').toLowerCase().includes(q))
            )
            .map((h) => ({
              id: h.id,
              documentId: h.documentId,
              documentTitle: 'I promessi sposi',
              color: h.color,
              quote: h.quote,
              note: h.note,
              locator: h.locator,
            }));
          const noteHits = Array.from(serverNotes.values())
            .filter((n) => !n.deletedAt && n.body.toLowerCase().includes(q))
            .map((n) => ({
              id: n.id,
              documentId: n.documentId,
              documentTitle: 'I promessi sposi',
              body: n.body,
              createdAt: n.createdAt,
            }));
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              query: q,
              totalCount: hlHits.length + noteHits.length,
              documents: [],
              highlights: hlHits,
              notes: noteHits,
              transcripts: [],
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

    let phonePage: Page | null = null;
    let pcPage: Page | null = null;

    try {
      // --- FASE A: TELEFONO (390 × 844) Apre il libro, va OFFLINE e crea sottolineatura + nota ---
      phonePage = await phoneContext.newPage();
      await attachRoutes(phonePage, true);

      await phonePage.goto('/read/epub-manzoni');
      const phoneIframe = phonePage.frameLocator('[data-testid="ebook-sandbox-iframe"]');
      await expect(phoneIframe.locator('#em-fiume')).toBeVisible();

      // Disattiva la rete su iPhone (NF-25)
      phoneSimulatedOffline = true;
      if (browserName === 'webkit') {
        await phonePage.evaluate(() => window.dispatchEvent(new Event('offline')));
      } else {
        await phoneContext.setOffline(true);
      }

      // Seleziona «figura di fiume» nel capitolo ebook (F-30)
      await phoneIframe.locator('#em-fiume').evaluate((el) => {
        const doc = el.ownerDocument;
        const range = doc.createRange();
        range.selectNodeContents(el);
        const sel = doc.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });

      await expect(phonePage.getByTestId('selection-toolbar')).toBeVisible();
      await assertTouchTargetsAndAxe(phonePage);

      // Sceglie Giallo e allega una nota ancorata mentre è offline
      await phonePage.getByTestId('highlight-color-yellow').click();
      await phonePage.getByRole('button', { name: 'Nota', exact: true }).click();
      await phonePage
        .getByPlaceholder('Scrivi una nota su questo passaggio…')
        .fill('Confine tra lago e Adda');
      await phonePage.getByRole('button', { name: 'Salva nota' }).click();

      // Aggiunge anche una nota libera sul libro mentre è offline dal Quaderno unificato (F-33)
      await phonePage.getByRole('button', { name: 'Sottolineature e note' }).click();
      await phonePage
        .getByPlaceholder('Aggiungi una nota libera su questo libro…')
        .fill('Ripassare don Abbondio');
      await phonePage.getByRole('button', { name: 'Aggiungi nota' }).click();
      await expect(phonePage.getByText('Ripassare don Abbondio')).toBeVisible();
      await phonePage.getByRole('button', { name: 'Chiudi' }).click();

      // Finché la rete è assente il server non ha ancora ricevuto nulla, ma IndexedDB mostra tutto!
      expect(serverHighlights.size).toBe(0);
      expect(serverNotes.size).toBe(0);
      await expect(phoneIframe.locator('[data-highlight-id]').first()).toBeAttached();

      // F-31: cambia carattere (Literata -> Georgia) e dimensione (+2 px) e verifica che la sottolineatura resti allineata!
      await phonePage.getByRole('button', { name: 'Impostazioni del testo' }).click();
      await phonePage.getByRole('button', { name: 'Georgia' }).click();
      await phonePage.getByRole('button', { name: 'Ingrandisci carattere' }).click();
      await phonePage.getByRole('button', { name: 'Ingrandisci carattere' }).click();
      await phonePage.getByRole('button', { name: 'Chiudi' }).click();

      const phoneAlignment = await phoneIframe.locator('body').evaluate((body) => {
        const em = body.querySelector('#em-fiume')!.getBoundingClientRect();
        const hlEls = Array.from(body.querySelectorAll('[data-highlight-id]'));
        const rects = hlEls.map((el) => el.getBoundingClientRect());
        const hlLeft = Math.min(...rects.map((r) => r.left));
        const hlTop = Math.min(...rects.map((r) => r.top));
        const hlRight = Math.max(...rects.map((r) => r.right));
        return {
          emTop: em.top,
          emLeft: em.left,
          hlTop,
          hlLeft,
          hlWidth: hlRight - hlLeft,
        };
      });
      expect(phoneAlignment.hlWidth).toBeGreaterThan(20);
      expect(Math.abs(phoneAlignment.hlTop - phoneAlignment.emTop)).toBeLessThanOrEqual(5);
      expect(Math.abs(phoneAlignment.hlLeft - phoneAlignment.emLeft)).toBeLessThanOrEqual(5);

      // --- FASE B: RITORNO DELLA RETE SU TELEFONO -> coda IndexedDB inviata a POST /api/v1/sync ---
      const syncPushPromise = phonePage.waitForResponse(
        (res) => res.url().endsWith('/api/v1/sync') && res.request().method() === 'POST'
      );
      phoneSimulatedOffline = false;
      if (browserName !== 'webkit') {
        await phoneContext.setOffline(false);
      }
      await phonePage.evaluate(() => window.dispatchEvent(new Event('online')));
      await syncPushPromise;

      expect(serverHighlights.size).toBe(1);
      expect(serverNotes.size).toBe(1);

      // --- FASE C: PC DESKTOP (1280 × 800) Cerca globalmente, salta al punto esatto e verifica allineamento ---
      pcPage = await pcContext.newPage();
      await attachRoutes(pcPage, false);

      await pcPage.goto('/search');
      await pcPage.getByRole('searchbox').fill('figura');
      await expect(pcPage.getByText('Sottolineature · 1')).toBeVisible();
      await assertTouchTargetsAndAxe(pcPage);

      // F-35: un tocco sul risultato di ricerca apre il libro al punto esatto!
      await pcPage.locator('[data-testid^="search-highlight-hit-"]').first().click();

      const pcIframe = pcPage.frameLocator('[data-testid="ebook-sandbox-iframe"]');
      await expect(pcIframe.locator('#em-fiume')).toBeVisible();
      await expect(pcIframe.locator('[data-highlight-id]').first()).toBeAttached();

      const readPcAlignment = () =>
        pcIframe.locator('body').evaluate((body) => {
          const em = body.querySelector('#em-fiume')!.getBoundingClientRect();
          const hlEls = Array.from(body.querySelectorAll('[data-highlight-id]'));
          const rects = hlEls.map((el) => el.getBoundingClientRect());
          return {
            emTop: em.top,
            emLeft: em.left,
            hlTop: Math.min(...rects.map((r) => r.top)),
            hlLeft: Math.min(...rects.map((r) => r.left)),
          };
        });

      await expect
        .poll(async () => {
          const a = await readPcAlignment();
          return Math.abs(a.hlTop - a.emTop) <= 5 && Math.abs(a.hlLeft - a.emLeft) <= 5;
        })
        .toBe(true);

      const pcAlignment = await readPcAlignment();
      expect(Math.abs(pcAlignment.hlTop - pcAlignment.emTop)).toBeLessThanOrEqual(5);
      expect(Math.abs(pcAlignment.hlLeft - pcAlignment.emLeft)).toBeLessThanOrEqual(5);

      // Verifica pannello sottolineature, filtro colore, note libere ed esportazione Markdown (F-32..F-34)
      await pcPage.getByRole('button', { name: 'Sottolineature e note' }).click();
      await pcPage.getByRole('button', { name: 'Verde' }).click();
      await expect(
        pcPage.getByText('Nessuna sottolineatura di questo colore.')
      ).toBeVisible();
      await pcPage.getByRole('button', { name: 'Giallo' }).click();
      await expect(pcPage.getByText('Confine tra lago e Adda')).toBeVisible();
      await assertTouchTargetsAndAxe(pcPage);

      if (idleSyncPayloadSizes.length > 0) {
        expect(Math.max(...idleSyncPayloadSizes)).toBeLessThan(1024);
      }
    } finally {
      await phonePage?.unrouteAll({ behavior: 'ignoreErrors' });
      await pcPage?.unrouteAll({ behavior: 'ignoreErrors' });
      await phoneContext.setOffline(false).catch(() => {});
      await phoneContext.close();
      await pcContext.close();
      rangeServer.closeAllConnections();
      await new Promise<void>((resolve) => rangeServer.close(() => resolve()));
    }
  });

  test('F_30_F_31_pdfHighlightTextQuoteSelectorStaysAlignedAfterZoomChange', async ({
    page,
  }) => {
    const pdfBuffer = createZoomTestPdfBuffer();

    const pdfServer = createServer((req, res) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(pdfBuffer.byteLength));
      res.end(pdfBuffer);
    });

    await new Promise<void>((resolve) => pdfServer.listen(0, '127.0.0.1', resolve));
    const port = (pdfServer.address() as AddressInfo).port;
    const pdfUrl = `http://127.0.0.1:${port}/zoom-anchor.pdf`;

    const savedPdfHighlights: Array<Record<string, unknown>> = [];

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
              id: '00000000-0000-0000-0000-000000000412',
              email: 'heisenberg@esempio.it',
              displayName: 'Werner',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: pdfBuffer.byteLength,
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
        if (path === '/api/v1/settings') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
          return;
        }
        if (path === '/api/v1/documents/pdf-zoom') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'pdf-zoom',
              title: 'Meccanica Quantistica',
              author: 'Werner Heisenberg',
              language: 'it',
              originalFormat: 'pdf',
              renderKind: 'pdf',
              category: 'document',
              hasCover: false,
              sizeBytes: pdfBuffer.byteLength,
              pageCount: 1,
              progress: 0,
              status: 'ready',
              error: null,
              tags: [],
              lastOpenedAt: null,
              createdAt: '2026-11-18T09:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-zoom/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: pdfUrl,
              renderKind: 'pdf',
              originalFormat: 'pdf',
              sizeBytes: pdfBuffer.byteLength,
              expiresAt: '2026-11-18T12:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-zoom/position') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'pdf-zoom',
              locator: null,
              progress: 0,
              updatedAt: null,
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-zoom/highlights') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(savedPdfHighlights),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-zoom/notes') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/sync' && method === 'POST') {
          const body = route.request().postDataJSON() as {
            operations: Array<{
              opId: string;
              entityId: string;
              documentId: string;
              clientUpdatedAt: string;
              payload: Record<string, unknown>;
            }>;
          };
          for (const op of body.operations) {
            savedPdfHighlights.push({
              id: op.entityId,
              documentId: op.documentId,
              color: op.payload.color,
              locator: op.payload.locator,
              quote: op.payload.quote,
              note: op.payload.note ?? null,
              createdAt: op.clientUpdatedAt,
              updatedAt: op.clientUpdatedAt,
            });
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: new Date().toISOString(),
              appliedOpIds: body.operations.map((o) => o.opId),
              highlights: savedPdfHighlights,
              notes: [],
              positions: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/sync') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: new Date().toISOString(),
              hasMore: false,
              highlights: [],
              notes: [],
              positions: [],
            }),
          });
          return;
        }
        await route.fulfill({ status: 204 });
      });

      await page.goto('/read/pdf-zoom');
      const textLayer = page.getByTestId('pdf-text-layer-1');
      await expect(textLayer).toContainText('indeterminazione');
      await expect(textLayer).toContainText('Fine del paragrafo.');

      // Anti-regressione selezione da destra a sinistra (anche con doppio-clic + trascina partendo fuori dalla fine di una riga corta sotto una riga più lunga):
      // deve selezionare fino all'ultimo carattere ("paragrafo.") senza troncare gli ultimi caratteri né saltare alla riga sopra!
      const secondLineBox = await textLayer.evaluate((layer) => {
        const spans = Array.from(layer.querySelectorAll('span'));
        const sp = spans.find((s) => (s.textContent ?? '').includes('Fine del paragrafo.'))!;
        const r = sp.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
      });
      const lineMidY = (secondLineBox.top + secondLineBox.bottom) / 2;

      // 1. Trascinamento singolo da 18 px fuori dal bordo destro verso l'interno della frase
      await page.mouse.move(secondLineBox.right + 18, lineMidY);
      await page.mouse.down();
      await page.mouse.move(secondLineBox.left + secondLineBox.width * 0.35, lineMidY, {
        steps: 8,
      });
      await page.mouse.up();
      const rtlDragSelected = await page.evaluate(() =>
        (window.getSelection()?.toString() ?? '').trim()
      );
      expect(rtlDragSelected).toMatch(/paragrafo\.$/);
      expect(rtlDragSelected).not.toContain('quantistica');
      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      await page.getByRole('button', { name: 'Chiudi menu selezione' }).click();

      // 2. Doppio clic + trascina da 18 px fuori dal bordo destro verso l'interno della frase
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
      await page.mouse.move(secondLineBox.right + 18, lineMidY);
      await page.mouse.down();
      await page.mouse.up();
      await page.mouse.down();
      await page.mouse.move(secondLineBox.left + secondLineBox.width * 0.35, lineMidY, {
        steps: 8,
      });
      await page.mouse.up();
      const rtlDblDragSelected = await page.evaluate(() =>
        (window.getSelection()?.toString() ?? '').trim()
      );
      expect(rtlDblDragSelected).toMatch(/paragrafo\.$/);
      expect(rtlDblDragSelected).not.toContain('quantistica');
      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      await page.getByRole('button', { name: 'Chiudi menu selezione' }).click();

      // Seleziona la parola «indeterminazione» nel layer di testo PDF
      await textLayer.evaluate((layer) => {
        const spans = Array.from(layer.querySelectorAll('span'));
        const targetSpan = spans.find((s) => (s.textContent ?? '').includes('indeterminazione'))!;
        const textNode = targetSpan.firstChild!;
        const fullStr = textNode.textContent ?? '';
        const start = fullStr.indexOf('indeterminazione');
        const range = document.createRange();
        range.setStart(textNode, start);
        range.setEnd(textNode, start + 'indeterminazione'.length);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        layer.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });

      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      await page.getByTestId('highlight-color-blue').click();
      await page.getByRole('button', { name: 'Chiudi menu selezione' }).click();

      const hlLocator = page.getByTestId('pdf-highlight-layer-1').locator('[data-highlight-id]');
      await expect(hlLocator).toBeVisible();

      const measureAlignment = async () =>
        page.evaluate(() => {
          const layer = document.querySelector('[data-testid="pdf-text-layer-1"]')!;
          const spans = Array.from(layer.querySelectorAll('span'));
          const targetSpan = spans.find((s) =>
            (s.textContent ?? '').includes('indeterminazione')
          )!;
          const textNode = targetSpan.firstChild!;
          const start = (textNode.textContent ?? '').indexOf('indeterminazione');
          const r = document.createRange();
          r.setStart(textNode, start);
          r.setEnd(textNode, start + 'indeterminazione'.length);
          const wordRect = r.getBoundingClientRect();

          const hlEl = document.querySelector(
            '[data-testid="pdf-highlight-layer-1"] [data-highlight-id]'
          )!;
          const hlRect = hlEl.getBoundingClientRect();

          return {
            wordLeft: wordRect.left,
            wordTop: wordRect.top,
            wordWidth: wordRect.width,
            hlLeft: hlRect.left,
            hlTop: hlRect.top,
            hlWidth: hlRect.width,
          };
        });

      const at100 = await measureAlignment();
      expect(Math.abs(at100.hlLeft - at100.wordLeft)).toBeLessThanOrEqual(6);
      expect(Math.abs(at100.hlTop - at100.wordTop)).toBeLessThanOrEqual(6);

      // F-31: aumenta lo zoom al 130% e verifica che la sottolineatura resti ancorata alla parola!
      await page.getByRole('button', { name: 'Impostazioni del testo' }).click();
      await page.getByRole('button', { name: 'Aumenta zoom' }).click();
      await page.getByRole('button', { name: 'Aumenta zoom' }).click();
      await page.getByRole('button', { name: 'Chiudi' }).click();

      await expect
        .poll(async () => {
          const m = await measureAlignment();
          return (
            m.hlWidth > at100.hlWidth * 1.15 &&
            Math.abs(m.hlLeft - m.wordLeft) <= 6 &&
            Math.abs(m.hlTop - m.wordTop) <= 6
          );
        })
        .toBe(true);

      const at130 = await measureAlignment();
      expect(Math.abs(at130.hlLeft - at130.wordLeft)).toBeLessThanOrEqual(6);
      expect(Math.abs(at130.hlTop - at130.wordTop)).toBeLessThanOrEqual(6);

      await assertTouchTargetsAndAxe(page);
    } finally {
      await new Promise<void>((resolve) => pdfServer.close(() => resolve()));
    }
  });

  test('F_30_F_31_F_122_ocrMultiWordTwoColumnPdfSelectsThroughShortFinalWordAndPreservesFocusShortcuts', async ({
    page,
  }) => {
    const pdfBuffer = createOcrTwoColumnPdfBuffer();
    const pdfServer = createServer((req, res) => {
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
        res.setHeader('Content-Length', String(pdfBuffer.byteLength));
        res.end();
        return;
      }
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number.parseInt(match[1] ?? '0', 10);
          const end = match[2]
            ? Math.min(Number.parseInt(match[2], 10), pdfBuffer.byteLength - 1)
            : pdfBuffer.byteLength - 1;
          const slice = pdfBuffer.subarray(start, end + 1);
          res.statusCode = 206;
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Range', `bytes ${start}-${end}/${pdfBuffer.byteLength}`);
          res.setHeader('Content-Length', String(slice.byteLength));
          res.end(slice);
          return;
        }
      }
      res.statusCode = 200;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(pdfBuffer.byteLength));
      res.end(pdfBuffer);
    });

    await new Promise<void>((resolve) => pdfServer.listen(0, '127.0.0.1', resolve));
    const port = (pdfServer.address() as AddressInfo).port;
    const savedHighlights: Array<Record<string, unknown>> = [];

    try {
      await page.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname;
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
              id: '00000000-0000-0000-0000-000000000499',
              email: 'ocr@ancora.test',
              displayName: 'Marco OCR',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: pdfBuffer.byteLength,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 0,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-12-30T00:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/settings') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
          return;
        }
        if (path === '/api/v1/ai/keys') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              keys: [
                {
                  provider: 'openrouter',
                  last4: '9a1b',
                  verifiedAt: '2026-12-30T08:00:00Z',
                  updatedAt: '2026-12-30T08:00:00Z',
                },
              ],
              defaultProvider: 'openrouter',
              defaultModel: 'openai/gpt-4o-mini',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-ocr-2col') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'pdf-ocr-2col',
              title: 'Dispensa OCR 2 Colonne',
              author: 'Autore Test',
              language: 'it',
              originalFormat: 'pdf',
              renderKind: 'pdf',
              category: 'document',
              hasCover: false,
              sizeBytes: pdfBuffer.byteLength,
              pageCount: 1,
              progress: 0,
              status: 'ready',
              error: null,
              tags: [],
              ocrStatus: 'completed',
              lastOpenedAt: null,
              createdAt: '2026-12-30T10:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-ocr-2col/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: `http://127.0.0.1:${port}/ocr-2col.pdf`,
              renderKind: 'pdf',
              originalFormat: 'pdf',
              sizeBytes: pdfBuffer.byteLength,
              expiresAt: '2026-12-30T14:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-ocr-2col/position') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'pdf-ocr-2col',
              locator: null,
              progress: 0,
              updatedAt: null,
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-ocr-2col/highlights') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(savedHighlights),
          });
          return;
        }
        if (path === '/api/v1/documents/pdf-ocr-2col/notes') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/sync' && method === 'POST') {
          const body = route.request().postDataJSON() as {
            operations: Array<{
              opId: string;
              entityId: string;
              documentId: string;
              clientUpdatedAt: string;
              payload: Record<string, unknown>;
            }>;
          };
          for (const op of body.operations) {
            savedHighlights.push({
              id: op.entityId,
              documentId: op.documentId,
              color: op.payload.color,
              locator: op.payload.locator,
              quote: op.payload.quote,
              note: op.payload.note ?? null,
              createdAt: op.clientUpdatedAt,
              updatedAt: op.clientUpdatedAt,
            });
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: new Date().toISOString(),
              appliedOpIds: body.operations.map((o) => o.opId),
              highlights: savedHighlights,
              notes: [],
              positions: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/sync') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: new Date().toISOString(),
              hasMore: false,
              highlights: [],
              notes: [],
              positions: [],
            }),
          });
          return;
        }
        await route.fulfill({ status: 204 });
      });

      await page.goto('/read/pdf-ocr-2col');
      const textLayer = page.getByTestId('pdf-text-layer-1');
      await expect(textLayer).toContainText('Studio');
      await expect(textLayer).toContainText('ora.');
      await expect(textLayer).toContainText('Colonna');

      // Verifica che la hit-box della parola finale corta OCR ("ora.", 7pt) sia stata normalizzata
      // all'altezza della riga (14pt) e che la selezione LTR fino a 28px oltre il bordo destro
      // includa "ora." fino al punto finale senza invadere la Colonna 2!
      const boxes = await textLayer.evaluate((layer) => {
        const findRect = (word: string) => {
          const sp = Array.from(layer.querySelectorAll('span')).find(
            (s) => s.textContent === word
          )!;
          const r = sp.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height };
        };
        return {
          studio: findRect('Studio'),
          attivo: findRect('attivo'),
          fino: findRect('fino'),
          ora: findRect('ora.'),
        };
      });

      expect(boxes.ora.height).toBeGreaterThanOrEqual(boxes.fino.height * 0.8);

      const line2MidY = (boxes.fino.top + boxes.fino.bottom) / 2;
      await page.mouse.move(boxes.fino.left + 1, line2MidY);
      await page.mouse.down();
      await page.mouse.move(boxes.ora.right + 28, line2MidY, { steps: 12 });
      await page.mouse.up();

      const ltrSelected = await page.evaluate(() =>
        (window.getSelection()?.toString() ?? '').replace(/\s+/g, ' ').trim()
      );
      expect(ltrSelected).toBe('fino alla fine ora.');
      expect(ltrSelected).not.toContain('Colonna');
      expect(ltrSelected).not.toContain('Secondo');
      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      // Opacità di gruppo sul text layer (evita parole/spazi più scuri per doppia sovrapposizione ::selection)
      const layerOpacity = await textLayer.evaluate((el) =>
        Number.parseFloat(window.getComputedStyle(el).opacity)
      );
      expect(layerOpacity).toBeGreaterThan(0.15);
      expect(layerOpacity).toBeLessThan(0.5);
      await page.getByRole('button', { name: 'Chiudi menu selezione' }).click();

      // Anti-regressione drag diagonale multi-riga attraverso lo spazio vuoto tra riga 1 e riga 2:
      // non deve scatenare dragstart/pointercancel né perdere "ora." alla fine della riga 2!
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
      const line1StartY = (boxes.studio.top + boxes.studio.bottom) / 2;
      await page.mouse.move(boxes.studio.left + 1, line1StartY);
      await page.mouse.down();
      await page.mouse.move(boxes.ora.right + 28, line2MidY, { steps: 14 });
      await page.mouse.up();

      const diagSelected = await page.evaluate(() =>
        (window.getSelection()?.toString() ?? '').replace(/\s+/g, ' ').trim()
      );
      expect(diagSelected).toMatch(/^Studio attivo del testo/);
      expect(diagSelected).toMatch(/fino alla fine ora\.$/);
      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      await page.getByRole('button', { name: 'Chiudi menu selezione' }).click();

      // Verifica selezione RTL dal gutter della Colonna 1: resta in Colonna 1 fino al punto finale
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
      await page.mouse.move(boxes.ora.right + 16, line2MidY);
      await page.mouse.down();
      await page.mouse.move(boxes.fino.left + 6, line2MidY, { steps: 10 });
      await page.mouse.up();

      const rtlSelected = await page.evaluate(() =>
        (window.getSelection()?.toString() ?? '').replace(/\s+/g, ' ').trim()
      );
      expect(rtlSelected).toMatch(/alla fine ora\.$/);
      expect(rtlSelected).not.toContain('Colonna');
      expect(rtlSelected).not.toContain('testo');
      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      await page.getByRole('button', { name: 'Chiudi menu selezione' }).click();

      // Su desktop (pannello Tutor affiancato): verifica trasferimento focus dal composer al PDF + scorciatoia "1"
      const vp = page.viewportSize();
      if ((vp?.width ?? 0) >= 1024) {
        await page.evaluate(() => window.getSelection()?.removeAllRanges());
        const tutorTab = page.getByRole('tab', { name: 'Tutor' });
        if (!(await tutorTab.isVisible())) {
          await page.getByTestId('reader-ai-button').click();
        }
        await tutorTab.click();
        const tutorInput = page.getByTestId('ai-question-input');
        await expect(tutorInput).toBeVisible();
        await tutorInput.click();
        await expect(tutorInput).toBeFocused();

        // Rimisura dopo l'eventuale apertura del pannello Tutor (il foglio PDF può ridimensionarsi)
        await page.waitForTimeout(250);
        const line1Boxes = await textLayer.evaluate((layer) => {
          const findRect = (word: string) => {
            const sp = Array.from(layer.querySelectorAll('span')).find(
              (s) => s.textContent === word
            )!;
            const r = sp.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          };
          return { studio: findRect('Studio'), attivo: findRect('attivo') };
        });

        const line1MidY = (line1Boxes.studio.top + line1Boxes.studio.bottom) / 2;
        await page.mouse.move(line1Boxes.studio.left + 1, line1MidY);
        await page.mouse.down();
        await page.mouse.move(line1Boxes.attivo.right + 6, line1MidY, { steps: 8 });
        await page.mouse.up();

        await expect(page.getByTestId('selection-toolbar')).toBeVisible();
        await page.keyboard.press('1');

        await expect(
          page.getByTestId('pdf-highlight-layer-1').locator('[data-highlight-id]').first()
        ).toBeVisible();
        expect(await tutorInput.inputValue()).toBe('');

        // Regressione PDF: selezione nuova -> Nota / Flashcard NON deve sparire dopo il debounce selectionchange (150ms)
        await page.getByRole('button', { name: 'Chiudi menu selezione' }).click();
        await page.mouse.move(line1Boxes.studio.left + 1, line1MidY);
        await page.mouse.down();
        await page.mouse.move(line1Boxes.attivo.right + 6, line1MidY, { steps: 8 });
        await page.mouse.up();

        await expect(page.getByTestId('selection-toolbar')).toBeVisible();
        await page.getByTestId('selection-note-button').click();
        await page.waitForTimeout(350);
        await expect(page.getByTestId('selection-toolbar')).toBeVisible();
        await expect(page.getByTestId('selection-note-textarea')).toBeVisible();
        await expect(page.getByTestId('selection-note-textarea')).toBeFocused();
        await page.getByTestId('selection-note-textarea').fill('Nota salvata direttamente da PDF');
        await page.getByTestId('save-note-button').click();
        await expect(page.getByTestId('reader-action-toast')).toContainText(
          'Nota salvata nel Quaderno'
        );
        await page.getByTestId('reader-action-toast-open').click();
        await expect(page.getByTestId('studio-notebook-view')).toContainText(
          'Nota salvata direttamente da PDF'
        );

        // Il filtro «Note (N)» include anche le sottolineature con commento e consente di cambiarne il colore in modifica
        await expect(page.getByTestId('notebook-filter-notes')).toContainText('(1)');
        await page.getByTestId('notebook-filter-notes').click();
        await expect(page.getByTestId('notebook-passage-notes-section')).toContainText(
          'Nota salvata direttamente da PDF'
        );
        await page
          .getByTestId('notebook-passage-notes-section')
          .getByTestId('notebook-edit-highlight-button')
          .first()
          .click();
        await page.getByTestId('notebook-edit-hl-color-green').click();
        await expect(page.getByTestId('notebook-edit-hl-color-green')).toHaveAttribute(
          'aria-pressed',
          'true'
        );
        await page.getByTestId('notebook-edit-hl-textarea').fill('Nota PDF aggiornata in verde');
        await page.getByTestId('notebook-save-hl-edit').click();
        await expect(page.getByTestId('notebook-passage-notes-section')).toContainText(
          'Nota PDF aggiornata in verde'
        );

        // Stessa verifica per Flashcard su PDF (autoFocus sull'input non deve far chiudere il popup)
        await page.mouse.move(line1Boxes.studio.left + 1, line1MidY);
        await page.mouse.down();
        await page.mouse.move(line1Boxes.attivo.right + 6, line1MidY, { steps: 8 });
        await page.mouse.up();

        await expect(page.getByTestId('selection-toolbar')).toBeVisible();
        await page.getByTestId('selection-flashcard-button').click();
        await page.waitForTimeout(350);
        await expect(page.getByTestId('quick-card-composer')).toBeVisible();
        await expect(page.getByTestId('quick-card-front')).toBeFocused();
        await page.getByTestId('save-flashcard-button').click();
        await expect(page.getByTestId('reader-action-toast')).toContainText(
          'Flashcard salvata nel Quaderno'
        );
      }

      await assertTouchTargetsAndAxe(page);
    } finally {
      await new Promise<void>((resolve) => pdfServer.close(() => resolve()));
    }
  });
});
