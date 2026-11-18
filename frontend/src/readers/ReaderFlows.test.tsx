import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import type { DocumentItem } from '../lib/libraryApi';
import {
  fetchReaderPrefs,
  fetchReadingPosition,
  normalizeReaderPrefs,
  saveReaderPrefs,
  saveReadingPosition,
} from '../lib/readerApi';
import { ThemeProvider } from '../theme/ThemeProvider';
import {
  buildEpubCfi,
  computeElementCfi,
  parseEpubCfi,
  resolveCfiElement,
  sanitizeBookBodyHtml,
} from './foliate/epubCfi';
import { openRangeEbook } from './foliate/rangeEbookLoader';

const USER_READER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000077',
  email: 'lettore@esempio.it',
  displayName: 'Lettore',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 2048,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-18T00:00:00Z',
};

function extractHeader(headersInit: HeadersInit | undefined, name: string): string | null {
  if (!headersInit) {
    return null;
  }
  if (typeof (headersInit as Headers).get === 'function') {
    return (headersInit as Headers).get(name) ?? (headersInit as Headers).get(name.toLowerCase());
  }
  if (Array.isArray(headersInit)) {
    const found = headersInit.find(([k]) => k.toLowerCase() === name.toLowerCase());
    return found ? found[1] : null;
  }
  const rec = headersInit as Record<string, string>;
  for (const [k, v] of Object.entries(rec)) {
    if (k.toLowerCase() === name.toLowerCase()) {
      return v;
    }
  }
  return null;
}

function toBodyBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out;
}

function buildRangeResponse(
  bytes: Uint8Array,
  rangeHeader: string | null,
  onBytes?: (n: number) => void
): Response {
  if (rangeHeader) {
    const suffixMatch = /bytes=-(\d+)/.exec(rangeHeader);
    if (suffixMatch) {
      const suffixLen = Number.parseInt(suffixMatch[1] ?? '0', 10);
      const start = Math.max(0, bytes.byteLength - suffixLen);
      const end = bytes.byteLength - 1;
      const slice = toBodyBytes(bytes.subarray(start, end + 1));
      onBytes?.(slice.byteLength);
      return new Response(slice, {
        status: 206,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${bytes.byteLength}`,
          'Content-Length': String(slice.byteLength),
        },
      });
    }
    const rangeMatch = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1] ?? '0', 10);
      const rawEnd = rangeMatch[2]
        ? Number.parseInt(rangeMatch[2], 10)
        : bytes.byteLength - 1;
      const end = Math.min(bytes.byteLength - 1, rawEnd);
      const slice = toBodyBytes(bytes.subarray(start, end + 1));
      onBytes?.(slice.byteLength);
      return new Response(slice, {
        status: 206,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${bytes.byteLength}`,
          'Content-Length': String(slice.byteLength),
        },
      });
    }
  }
  onBytes?.(bytes.byteLength);
  return new Response(toBodyBytes(bytes), { status: 200 });
}

async function createMultiChapterEpubBytes(): Promise<Uint8Array> {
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
          <dc:identifier id="uid">urn:uuid:test-range-epub</dc:identifier>
          <dc:title>Trattato Range</dc:title>
          <dc:creator>Galileo</dc:creator>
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
        <body><p>Testo conciso del primo capitolo.</p></body>
      </html>`),
      { useWebWorkers: false }
    );
    // Secondo capitolo molto più grande (non compresso, level 0) per dimostrare che non viene scaricato all'apertura!
    const bigChapter2 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${'Secondo capitolo esteso. '.repeat(2500)}</p></body></html>`;
    await writer.add('OEBPS/ch2.xhtml', new TextReader(bigChapter2), {
      level: 0,
      useWebWorkers: false,
    });

  const zipBytes = await writer.close();
  return zipBytes;
}

describe('Fase 3 — Motore CFI, Sicurezza Ebook, HttpRangeReader, Preferenze e Progresso', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=reader-csrf';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_22_F_31_epubCfiBuildsParsesAndResolvesExactDomNode', () => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(
      '<html><head><title>Cap</title></head><body><main><p id="p1">Uno</p><p id="p2">Due</p></main></body></html>',
      'text/html'
    );
    const p2 = doc.getElementById('p2');
    const cfi = computeElementCfi(doc, p2, 2);
    expect(cfi).toBe('epubcfi(/6/6!/4/2/4:0)');

    const parsed = parseEpubCfi(cfi);
    expect(parsed).toEqual({
      spineIndex: 2,
      elementSteps: [4, 2, 4],
      charOffset: 0,
    });

    const resolved = parsed ? resolveCfiElement(doc, parsed) : null;
    expect(resolved?.id).toBe('p2');

    // Accetta anche CFI con intervallo di selezione (Fase 4 F-31)
    const rangeParsed = parseEpubCfi('epubcfi(/6/14!/4/2/8,/1:0,/1:54)');
    expect(rangeParsed?.spineIndex).toBe(6);
    expect(buildEpubCfi(0)).toBe('epubcfi(/6/2!/4/2:0)');
    expect(parseEpubCfi('non-valido')).toBeNull();
  });

  it('NF_06_sanitizeBookBodyHtmlRemovesScriptsIframesInlineHandlersAndDangerousUrls', () => {
    const dirty = `
      <html>
        <head><title>Capitolo Sicuro</title></head>
        <body>
          <script>window.hacked = true;</script>
          <iframe src="https://evil.example"></iframe>
          <p onclick="steal()" onmouseover="bad()">Testo legittimo</p>
          <a href="javascript:alert(1)">Link malevolo</a>
          <a href="#nota1">Nota interna</a>
        </body>
      </html>
    `;
    const res = sanitizeBookBodyHtml(dirty);
    expect(res.title).toBe('Capitolo Sicuro');
    expect(res.bodyHtml).toContain('Testo legittimo');
    expect(res.bodyHtml).toContain('#nota1');
    expect(res.bodyHtml).not.toContain('<script');
    expect(res.bodyHtml).not.toContain('<iframe');
    expect(res.bodyHtml).not.toContain('onclick');
    expect(res.bodyHtml).not.toContain('onmouseover');
    expect(res.bodyHtml).not.toContain('javascript:');
  });

  it('F_21_F_22_readerPrefsAndReadingPositionRoundTripAndClampSafely', async () => {
    const clamped = normalizeReaderPrefs({
      fontFamily: 'Georgia',
      fontSize: 99,
      lineHeight: 0.5,
      margin: 'wide',
      layout: 'scrolled',
      theme: 'sepia',
    });
    expect(clamped.fontSize).toBe(28);
    expect(clamped.lineHeight).toBe(1.35);
    expect(clamped.theme).toBe('sepia');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/settings') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { readerPrefs: unknown };
        return new Response(JSON.stringify({ readerPrefs: body.readerPrefs }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/settings')) {
        return new Response(JSON.stringify({ readerPrefs: clamped }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/position')) {
        return new Response(
          JSON.stringify({
            documentId: 'doc-1',
            locator: { kind: 'pdf', page: 7 },
            progress: 0.35,
            updatedAt: '2026-11-18T09:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(null, { status: 204 });
    });

    const loadedPrefs = await fetchReaderPrefs();
    expect(loadedPrefs.fontFamily).toBe('Georgia');

    const savedPrefs = await saveReaderPrefs(loadedPrefs);
    expect(savedPrefs.theme).toBe('sepia');

    const savedPos = await saveReadingPosition('doc-1', { kind: 'pdf', page: 7 }, 0.35);
    expect(savedPos.progress).toBe(0.35);

    const readPos = await fetchReadingPosition('doc-1');
    expect(readPos.locator).toEqual({ kind: 'pdf', page: 7 });
  });

  it('NF_22_openRangeEbookFetchesOnlyManifestAndRequestedChapterViaHttpRange', async () => {
    const epubBytes = await createMultiChapterEpubBytes();
    let totalRangeBytesTransferred = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const rangeHeader = extractHeader(init?.headers, 'Range');

      if (method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(epubBytes.byteLength),
          },
        });
      }

      if (rangeHeader) {
        return buildRangeResponse(epubBytes, rangeHeader, (n) => {
          totalRangeBytesTransferred += n;
        });
      }

      totalRangeBytesTransferred += epubBytes.byteLength;
      return new Response(toBodyBytes(epubBytes), { status: 200 });
    });

    const book = await openRangeEbook('https://garage.local/range-book.epub', 'epub');
    expect(book.title).toBe('Trattato Range');
    expect(book.sectionCount).toBe(2);
    expect(book.toc.map((t) => t.label)).toEqual(['Capitolo Primo', 'Capitolo Secondo']);

    const ch1 = await book.loadSection(0);
    expect(ch1.title).toBe('Capitolo Primo');
    expect(ch1.bodyHtml).toContain('Testo conciso del primo capitolo.');

    // NF-22: i byte scaricati per indice + Capitolo 1 sono una piccola frazione dell'intero EPUB (il Capitolo 2 da >60 KB NON è stato scaricato!)
    expect(totalRangeBytesTransferred).toBeLessThan(epubBytes.byteLength * 0.25);
    await book.dispose();
  });

  it('F_23_libraryDisplaysContinueReadingHeroAndProgressBarAndDetailLinksToReadRoute', async () => {
    const docInProgress: DocumentItem = {
      id: 'doc-prog-1',
      title: 'La Divina Commedia',
      author: 'Dante Alighieri',
      language: 'it',
      originalFormat: 'epub',
      renderKind: 'ebook',
      category: 'book',
      hasCover: false,
      sizeBytes: 120_000,
      pageCount: null,
      progress: 0.24,
      readingLocator: { kind: 'ebook', cfi: 'epubcfi(/6/4!/4/2:0)' },
      status: 'ready',
      error: null,
      tags: [],
      lastOpenedAt: '2026-11-18T08:30:00Z',
      createdAt: '2026-11-18T07:00:00Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/tags')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/documents/doc-prog-1')) {
        return new Response(JSON.stringify(docInProgress), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/documents')) {
        return new Response(
          JSON.stringify({ items: [docInProgress], nextCursor: null, totalCount: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify(USER_READER), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={USER_READER}>
              <MemoryRouter initialEntries={['/library']}>
                <AppRoutes />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    const continueCard = await screen.findByTestId('continue-reading-card');
    expect(continueCard).toHaveAttribute('href', '/read/doc-prog-1');
    expect(continueCard).toHaveTextContent('24%');
    expect(continueCard).toHaveTextContent('Riprendi');
  });

  it('F_21_F_24_readerPageLoadsEpubChangesThemeFontTocAndSavesPreferences', async () => {
    const epubBytes = await createMultiChapterEpubBytes();
    let savedPrefsPayload: unknown = null;

    const epubDoc: DocumentItem = {
      id: 'doc-epub-live',
      title: 'Trattato Range',
      author: 'Galileo',
      language: 'it',
      originalFormat: 'epub',
      renderKind: 'ebook',
      category: 'book',
      hasCover: false,
      sizeBytes: epubBytes.byteLength,
      pageCount: null,
      progress: 0,
      status: 'ready',
      error: null,
      tags: [],
      lastOpenedAt: null,
      createdAt: '2026-11-18T08:00:00Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.startsWith('https://garage.local/live.epub')) {
        if (method === 'HEAD') {
          return new Response(null, {
            status: 200,
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Length': String(epubBytes.byteLength),
            },
          });
        }
        const range = extractHeader(init?.headers, 'Range');
        return buildRangeResponse(epubBytes, range);
      }

      if (url.endsWith('/api/v1/documents/doc-epub-live')) {
        return new Response(JSON.stringify(epubDoc), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/documents/doc-epub-live/content-url')) {
        return new Response(
          JSON.stringify({
            url: 'https://garage.local/live.epub',
            renderKind: 'ebook',
            originalFormat: 'epub',
            sizeBytes: epubBytes.byteLength,
            expiresAt: '2026-11-18T10:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/documents/doc-epub-live/position')) {
        return new Response(
          JSON.stringify({
            documentId: 'doc-epub-live',
            locator: null,
            progress: 0,
            updatedAt: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/settings') && method === 'PUT') {
        savedPrefsPayload = JSON.parse(String(init?.body));
        return new Response(JSON.stringify(savedPrefsPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/settings')) {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });

    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={USER_READER}>
              <MemoryRouter initialEntries={['/read/doc-epub-live']}>
                <AppRoutes />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'Trattato Range' })).toBeInTheDocument();
    const iframe = await screen.findByTestId('ebook-sandbox-iframe');
    expect(iframe).toHaveAttribute('sandbox', 'allow-same-origin');
    expect((await screen.findAllByText(/Capitolo Primo/)).length).toBeGreaterThan(0);

    // Apre l'indice (TOC) e salta al Capitolo Secondo
    await user.click(screen.getByRole('button', { name: 'Indice' }));
    await user.click(await screen.findByRole('button', { name: 'Capitolo Secondo' }));

    // Apre impostazioni Aa e cambia tema in Seppia e layout in Scorrimento (F-21)
    await user.click(screen.getByRole('button', { name: 'Impostazioni del testo' }));
    await user.click(screen.getByRole('button', { name: 'Seppia' }));
    await user.click(screen.getByRole('button', { name: 'Scorrimento' }));
    await user.click(screen.getByRole('button', { name: 'Ingrandisci carattere' }));
    expect(savedPrefsPayload).toBeTruthy();
  });

  it('F_21_NF_06_openRangeEbookSupportsFb2CbzAndPalmMobiSafely', async () => {
    const cbzWriter = new ZipWriter(new Uint8ArrayWriter());
    await cbzWriter.add('001.png', new TextReader('PNGDATA1'), { level: 0, useWebWorkers: false });
    await cbzWriter.add('002.jpg', new TextReader('JPGDATA2'), { level: 0, useWebWorkers: false });
    const cbzBytes = await cbzWriter.close();

    const fb2Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <FictionBook>
        <description><title-info><book-title>Racconto FB2</book-title></title-info></description>
        <body>
          <section><title>Parte Prima</title><p>Contenuto sicuro FB2</p><script>bad()</script></section>
        </body>
      </FictionBook>`;

    const mobiBytes = new Uint8Array(160);
    const enc = new TextEncoder();
    mobiBytes.set(enc.encode('Manuale_MOBI'), 0);
    const dv = new DataView(mobiBytes.buffer);
    dv.setUint16(76, 2, false);
    dv.setUint32(78, 96, false);
    dv.setUint32(86, 112, false);
    mobiBytes.set(enc.encode('<p>Capitolo Palm</p>'), 112);

    if (typeof URL.createObjectURL !== 'function') {
      URL.createObjectURL = () => 'blob:mock-cbz';
      URL.revokeObjectURL = () => {};
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-cbz');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('.cbz')) {
        return buildRangeResponse(cbzBytes, extractHeader(init?.headers, 'Range'));
      }
      if (url.endsWith('.fb2')) {
        return new Response(fb2Xml, { status: 200 });
      }
      return new Response(mobiBytes, { status: 200 });
    });

    const fb2Book = await openRangeEbook('https://garage.local/book.fb2', 'fb2');
    expect(fb2Book.title).toBe('Racconto FB2');
    const fb2Sec = await fb2Book.loadSection(0);
    expect(fb2Sec.title).toBe('Parte Prima');
    expect(fb2Sec.bodyHtml).toContain('Contenuto sicuro FB2');
    expect(fb2Sec.bodyHtml).not.toContain('<script');
    await fb2Book.dispose();

    const cbzBook = await openRangeEbook('https://garage.local/comic.cbz', 'cbz');
    expect(cbzBook.sectionCount).toBe(2);
    const cbzSec = await cbzBook.loadSection(0);
    expect(cbzSec.bodyHtml).toContain('blob:mock-cbz');
    await cbzBook.dispose();

    const mobiBook = await openRangeEbook('https://garage.local/guide.mobi', 'mobi');
    expect(mobiBook.title).toBe('Manuale MOBI');
    const mobiSec = await mobiBook.loadSection(0);
    expect(mobiSec.bodyHtml).toContain('Capitolo Palm');
    await mobiBook.dispose();
  });
});
