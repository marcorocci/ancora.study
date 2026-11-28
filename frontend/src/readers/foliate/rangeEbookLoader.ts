import {
  BlobReader,
  BlobWriter,
  type Entry,
  HttpRangeReader,
  type Reader,
  TextWriter,
  ZipReader,
} from '@zip.js/zip.js';
import type { TocItem } from '../../lib/readerApi';
import { sanitizeBookBodyHtml } from './epubCfi';

export interface LoadedBookSection {
  index: number;
  title: string;
  bodyHtml: string;
}

export interface RangeEbookBook {
  title: string | null;
  author: string | null;
  sectionCount: number;
  toc: TocItem[];
  loadSection: (sectionIndex: number) => Promise<LoadedBookSection>;
  dispose: () => Promise<void>;
}

function resolveRelativePath(baseDir: string, relativeHref: string): string {
  const cleanHref = (relativeHref.split('#')[0] ?? '').split('?')[0] ?? '';
  const combined = `${baseDir}${cleanHref}`;
  const parts: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') {
      continue;
    }
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Apre un ebook tramite HTTP Range Request (zip.js + HttpRangeReader per EPUB e CBZ,
 * NF-22): all'apertura legge solo la central directory e il manifesto OPF senza scaricare
 * l'intero libro; ogni capitolo viene scaricato solo quando viene richiesto.
 */
export async function openRangeEbook(
  signedUrl: string,
  originalFormat: string
): Promise<RangeEbookBook> {
  const fmt = originalFormat.trim().toLowerCase();

  if (fmt === 'cbz') {
    return openRangeCbz(signedUrl);
  }
  if (fmt === 'fb2') {
    return openFb2(signedUrl);
  }
  if (fmt === 'mobi' || fmt === 'azw3') {
    return openPalmMobi(signedUrl);
  }
  // EPUB + tutti i formati convertiti in EPUB dalla pipeline (DOCX, ODT, RTF, TXT, MD, HTML)
  return openRangeEpub(signedUrl);
}

/**
 * Apre un ebook locale (OPFS o IndexedDB Blob) senza rete (F-141, Invariante 6, NF-06).
 * EPUB e CBZ vengono letti a richiesta tramite `BlobReader` senza caricare l'archivio intero in RAM;
 * FB2, MOBI e AZW3 vengono decodificati dal Blob locale attraverso la stessa sanitizzazione HTML.
 */
async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Errore lettura file locale'));
    reader.readAsArrayBuffer(blob);
  });
}

async function readBlobAsText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') {
    return blob.text();
  }
  return new TextDecoder('utf-8').decode(await readBlobAsArrayBuffer(blob));
}

export async function openLocalEbook(
  blob: Blob,
  originalFormat: string
): Promise<RangeEbookBook> {
  const fmt = originalFormat.trim().toLowerCase();

  if (fmt === 'cbz') {
    return openCbzFromReader(new BlobReader(blob));
  }
  if (fmt === 'fb2') {
    return openFb2FromXml(await readBlobAsText(blob));
  }
  if (fmt === 'mobi' || fmt === 'azw3') {
    return openPalmMobiFromBuffer(await readBlobAsArrayBuffer(blob));
  }
  return openEpubFromReader(new BlobReader(blob));
}

async function openRangeEpub(signedUrl: string): Promise<RangeEbookBook> {
  return openEpubFromReader(new HttpRangeReader(signedUrl));
}

async function openEpubFromReader(reader: Reader<unknown>): Promise<RangeEbookBook> {
  const zipReader = new ZipReader(reader, {
    useWebWorkers: typeof Worker !== 'undefined',
  });
  const entries = await zipReader.getEntries();
  const entryMap = new Map<string, Entry>();
  for (const entry of entries) {
    if (!entry.directory) {
      entryMap.set(entry.filename, entry);
    }
  }

  const readEntryText = async (path: string): Promise<string | null> => {
    const entry = entryMap.get(path);
    if (!entry || !entry.getData) {
      return null;
    }
    return entry.getData(new TextWriter('utf-8'));
  };

  const containerXml = await readEntryText('META-INF/container.xml');
  if (!containerXml) {
    await zipReader.close();
    throw new Error('EPUB privo di META-INF/container.xml');
  }

  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const rootfilePath =
    containerDoc.querySelector('rootfile')?.getAttribute('full-path')?.trim() ?? '';
  const opfXml = rootfilePath ? await readEntryText(rootfilePath) : null;
  if (!opfXml) {
    await zipReader.close();
    throw new Error('Manifesto OPF non trovato nell’EPUB');
  }

  const lastSlash = rootfilePath.lastIndexOf('/');
  const opfDir = lastSlash >= 0 ? rootfilePath.slice(0, lastSlash + 1) : '';
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const bookTitle =
    opfDoc.getElementsByTagNameNS('*', 'title').item(0)?.textContent?.trim() || null;
  const bookAuthor =
    opfDoc.getElementsByTagNameNS('*', 'creator').item(0)?.textContent?.trim() || null;

  interface ManifestItem {
    id: string;
    href: string;
    fullPath: string;
    mediaType: string;
    properties: string;
  }

  const manifestById = new Map<string, ManifestItem>();
  const pathToSpineIndex = new Map<string, number>();

  for (const itemEl of Array.from(opfDoc.querySelectorAll('manifest > item, item'))) {
    const id = itemEl.getAttribute('id') ?? '';
    const href = itemEl.getAttribute('href') ?? '';
    if (!id || !href) {
      continue;
    }
    const fullPath = resolveRelativePath(opfDir, decodeURIComponent(href));
    manifestById.set(id, {
      id,
      href,
      fullPath,
      mediaType: itemEl.getAttribute('media-type') ?? '',
      properties: itemEl.getAttribute('properties') ?? '',
    });
  }

  const spineItems: ManifestItem[] = [];
  for (const refEl of Array.from(opfDoc.querySelectorAll('spine > itemref, itemref'))) {
    const idref = refEl.getAttribute('idref') ?? '';
    const item = manifestById.get(idref);
    if (item && entryMap.has(item.fullPath)) {
      pathToSpineIndex.set(item.fullPath, spineItems.length);
      spineItems.push(item);
    }
  }

  if (spineItems.length === 0) {
    for (const item of manifestById.values()) {
      if (
        (item.mediaType.includes('html') || item.fullPath.endsWith('.xhtml')) &&
        !item.properties.includes('nav') &&
        entryMap.has(item.fullPath)
      ) {
        pathToSpineIndex.set(item.fullPath, spineItems.length);
        spineItems.push(item);
      }
    }
  }

  // Estrazione leggera dell'indice (nav.xhtml EPUB 3 oppure toc.ncx EPUB 2)
  const toc: TocItem[] = [];
  const navItem = Array.from(manifestById.values()).find((it) =>
    it.properties.split(/\s+/).includes('nav')
  );
  if (navItem) {
    const navHtml = await readEntryText(navItem.fullPath);
    if (navHtml) {
      const navSlash = navItem.fullPath.lastIndexOf('/');
      const navDir = navSlash >= 0 ? navItem.fullPath.slice(0, navSlash + 1) : '';
      const navDoc = parser.parseFromString(navHtml, 'application/xhtml+xml');
      const tocNav =
        navDoc.querySelector('nav[*|type="toc"], nav[id="toc"], nav') ?? navDoc.body;
      if (tocNav) {
        let idx = 0;
        for (const a of Array.from(tocNav.querySelectorAll('a[href]'))) {
          const rawHref = a.getAttribute('href') ?? '';
          const label = a.textContent?.trim() ?? '';
          if (!label) {
            continue;
          }
          const resolved = resolveRelativePath(navDir, decodeURIComponent(rawHref));
          const secIdx = pathToSpineIndex.get(resolved) ?? 0;
          toc.push({
            id: `toc-${idx++}`,
            label,
            sectionIndex: secIdx,
            href: rawHref,
          });
        }
      }
    }
  }

  if (toc.length === 0) {
    spineItems.forEach((sp, idx) => {
      toc.push({
        id: `sp-${idx}`,
        label: `Capitolo ${idx + 1}`,
        sectionIndex: idx,
        href: sp.href,
      });
    });
  }

  const createdBlobUrls: string[] = [];
  const blobByEntryPath = new Map<string, string>();
  const sectionCache = new Map<number, LoadedBookSection>();

  const loadImageObjectUrl = async (entryPath: string): Promise<string | null> => {
    const cached = blobByEntryPath.get(entryPath);
    if (cached) {
      return cached;
    }
    const imgEntry = entryMap.get(entryPath);
    if (!imgEntry || !imgEntry.getData) {
      return null;
    }
    const ext = entryPath.split('.').pop()?.toLowerCase() ?? 'png';
    const mime =
      ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'svg'
            ? 'image/svg+xml'
            : ext === 'gif'
              ? 'image/gif'
              : 'image/png';
    const blob = await imgEntry.getData(new BlobWriter(mime));
    const objUrl = URL.createObjectURL(blob);
    createdBlobUrls.push(objUrl);
    blobByEntryPath.set(entryPath, objUrl);
    return objUrl;
  };

  const loadSection = async (sectionIndex: number): Promise<LoadedBookSection> => {
    const clamped = Math.min(Math.max(0, sectionIndex), Math.max(0, spineItems.length - 1));
    const cached = sectionCache.get(clamped);
    if (cached) {
      return cached;
    }
    const spineItem = spineItems[clamped];
    if (!spineItem) {
      return { index: 0, title: bookTitle ?? 'Capitolo 1', bodyHtml: '<p></p>' };
    }

    // NF-22: scarica SOLO il capitolo corrente tramite Range request!
    const rawChapter = (await readEntryText(spineItem.fullPath)) ?? '<p></p>';
    const sanitized = sanitizeBookBodyHtml(rawChapter);

    const chapSlash = spineItem.fullPath.lastIndexOf('/');
    const chapDir = chapSlash >= 0 ? spineItem.fullPath.slice(0, chapSlash + 1) : '';
    const tempDoc = parser.parseFromString(`<body>${sanitized.bodyHtml}</body>`, 'text/html');

    for (const img of Array.from(tempDoc.querySelectorAll('img[src]'))) {
      const src = img.getAttribute('src') ?? '';
      if (src && !src.startsWith('data:') && !src.startsWith('blob:') && !src.startsWith('http')) {
        const resolvedImg = resolveRelativePath(chapDir, decodeURIComponent(src));
        const blobUrl = await loadImageObjectUrl(resolvedImg);
        if (blobUrl) {
          img.setAttribute('src', blobUrl);
        } else {
          img.removeAttribute('src');
        }
      }
    }

    const tocMatch = toc.find((t) => t.sectionIndex === clamped);
    const loaded: LoadedBookSection = {
      index: clamped,
      title: tocMatch?.label ?? sanitized.title ?? `Capitolo ${clamped + 1}`,
      bodyHtml: tempDoc.body.innerHTML,
    };
    sectionCache.set(clamped, loaded);
    return loaded;
  };

  const dispose = async () => {
    for (const url of createdBlobUrls) {
      URL.revokeObjectURL(url);
    }
    createdBlobUrls.length = 0;
    blobByEntryPath.clear();
    await zipReader.close();
  };

  return {
    title: bookTitle,
    author: bookAuthor,
    sectionCount: Math.max(1, spineItems.length),
    toc,
    loadSection,
    dispose,
  };
}

async function openRangeCbz(signedUrl: string): Promise<RangeEbookBook> {
  return openCbzFromReader(new HttpRangeReader(signedUrl));
}

async function openCbzFromReader(reader: Reader<unknown>): Promise<RangeEbookBook> {
  const zipReader = new ZipReader(reader, {
    useWebWorkers: typeof Worker !== 'undefined',
  });
  const entries = (await zipReader.getEntries())
    .filter((e) => !e.directory && /\.(png|jpe?g|webp|gif)$/i.test(e.filename))
    .sort((a, b) => a.filename.localeCompare(b.filename));

  const createdUrls: string[] = [];
  const pageUrls = new Map<number, string>();

  const toc: TocItem[] = entries.map((_e, idx) => ({
    id: `cbz-${idx}`,
    label: `Tavola ${idx + 1}`,
    sectionIndex: idx,
  }));

  return {
    title: null,
    author: null,
    sectionCount: Math.max(1, entries.length),
    toc,
    loadSection: async (index: number) => {
      const clamped = Math.min(Math.max(0, index), Math.max(0, entries.length - 1));
      const entry = entries[clamped];
      if (!entry || !entry.getData) {
        return { index: clamped, title: `Tavola ${clamped + 1}`, bodyHtml: '<p></p>' };
      }
      let objUrl = pageUrls.get(clamped);
      if (!objUrl) {
        const blob = await entry.getData(new BlobWriter('image/png'));
        objUrl = URL.createObjectURL(blob);
        createdUrls.push(objUrl);
        pageUrls.set(clamped, objUrl);
      }
      return {
        index: clamped,
        title: `Tavola ${clamped + 1}`,
        bodyHtml: `<figure style="margin:0;text-align:center"><img src="${objUrl}" alt="Tavola ${clamped + 1}" style="max-width:100%;height:auto;border-radius:4px"/></figure>`,
      };
    },
    dispose: async () => {
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
      await zipReader.close();
    },
  };
}

async function openFb2(signedUrl: string): Promise<RangeEbookBook> {
  const res = await fetch(signedUrl);
  const xml = await res.text();
  return openFb2FromXml(xml);
}

function openFb2FromXml(xml: string): RangeEbookBook {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const bookTitle = doc.querySelector('book-title')?.textContent?.trim() ?? null;
  const rawSections = Array.from(doc.querySelectorAll('body > section'));

  const sections: LoadedBookSection[] =
    rawSections.length > 0
      ? rawSections.map((sec, idx) => {
          const secTitle =
            sec.querySelector(':scope > title')?.textContent?.trim() ?? `Capitolo ${idx + 1}`;
          const sanitized = sanitizeBookBodyHtml(sec.innerHTML);
          return { index: idx, title: secTitle, bodyHtml: sanitized.bodyHtml };
        })
      : [
          {
            index: 0,
            title: bookTitle ?? ' Capitolo 1',
            bodyHtml: sanitizeBookBodyHtml(doc.querySelector('body')?.innerHTML ?? xml).bodyHtml,
          },
        ];

  return {
    title: bookTitle,
    author: null,
    sectionCount: sections.length,
    toc: sections.map((s) => ({ id: `fb2-${s.index}`, label: s.title, sectionIndex: s.index })),
    loadSection: async (idx) =>
      sections[Math.min(Math.max(0, idx), sections.length - 1)] ?? sections[0]!,
    dispose: async () => {},
  };
}

async function openPalmMobi(signedUrl: string): Promise<RangeEbookBook> {
  const res = await fetch(signedUrl);
  const buf = await res.arrayBuffer();
  return openPalmMobiFromBuffer(buf);
}

function openPalmMobiFromBuffer(buf: ArrayBuffer): RangeEbookBook {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);

  let titleEnd = 0;
  while (titleEnd < 32 && titleEnd < bytes.length && bytes[titleEnd] !== 0) {
    titleEnd++;
  }
  const palmTitle =
    titleEnd > 0
      ? new TextDecoder('utf-8').decode(bytes.subarray(0, titleEnd)).replace(/_/g, ' ').trim()
      : 'Libro';

  let textContent = palmTitle;
  if (bytes.length >= 96) {
    const numRecords = view.getUint16(76, false);
    if (numRecords >= 2 && 78 + 16 <= bytes.length) {
      const rec1Offset = view.getUint32(78 + 8, false);
      const rec1End = numRecords >= 3 ? view.getUint32(78 + 16, false) : bytes.length;
      if (rec1Offset < rec1End && rec1End <= bytes.length) {
        const rawSlice = bytes.subarray(rec1Offset, Math.min(rec1End, rec1Offset + 65536));
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(rawSlice);
        if (decoded.trim()) {
          textContent = decoded;
        }
      }
    }
  }

  const sanitized = sanitizeBookBodyHtml(
    textContent.includes('<') ? textContent : `<p>${escapeHtml(textContent)}</p>`
  );

  return {
    title: palmTitle,
    author: null,
    sectionCount: 1,
    toc: [{ id: 'mobi-0', label: palmTitle, sectionIndex: 0 }],
    loadSection: async () => ({
      index: 0,
      title: palmTitle,
      bodyHtml: sanitized.bodyHtml,
    }),
    dispose: async () => {},
  };
}
