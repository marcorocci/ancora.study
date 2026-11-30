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

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, '');
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeLabel(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeZipPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/');
  const parts: string[] = [];
  for (const seg of normalized.split('/')) {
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

function resolveRelativePath(baseDir: string, relativeHref: string): string {
  const cleanHref = ((relativeHref.split('#')[0] ?? '').split('?')[0] ?? '').trim();
  const decoded = safeDecodeURIComponent(cleanHref);
  const combined = decoded.startsWith('/') ? decoded.slice(1) : `${baseDir}${decoded}`;
  return normalizeZipPath(combined);
}

function isExternalHref(rawHref: string): boolean {
  return /^(?:https?:|mailto:|tel:|javascript:|data:)/i.test(rawHref.trim());
}

function parseXmlOrHtml(
  parser: DOMParser,
  rawText: string,
  xmlMime: 'application/xml' | 'application/xhtml+xml'
): Document {
  const cleaned = stripBom(rawText);
  const xmlDoc = parser.parseFromString(cleaned, xmlMime);
  if (!xmlDoc.querySelector('parsererror')) {
    return xmlDoc;
  }
  return parser.parseFromString(cleaned, 'text/html');
}

function elementLocalName(el: Element): string {
  return (el.localName || el.tagName.split(':').pop() || '').toLowerCase();
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  const all =
    typeof root.getElementsByTagNameNS === 'function'
      ? Array.from(root.getElementsByTagNameNS('*', '*'))
      : Array.from(root.querySelectorAll('*'));
  return all.filter((el) => elementLocalName(el) === target);
}

function getDirectChildElementsByLocalName(parent: Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  return Array.from(parent.children).filter((child) => elementLocalName(child) === target);
}

function getEpubTypeTokens(el: Element): string[] {
  const rawValues: string[] = [];
  const nsVal = el.getAttributeNS('http://www.idpf.org/2007/ops', 'type');
  if (nsVal) {
    rawValues.push(nsVal);
  }
  const prefixed = el.getAttribute('epub:type');
  if (prefixed) {
    rawValues.push(prefixed);
  }
  for (const attr of Array.from(el.attributes)) {
    const ln = (attr.localName || attr.name.split(':').pop() || '').toLowerCase();
    if (ln === 'type' && attr.name.includes(':')) {
      rawValues.push(attr.value);
    }
  }
  return rawValues
    .join(' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function findTocNavElement(navDoc: Document): Element | null {
  const navs = getElementsByLocalName(navDoc, 'nav');
  if (navs.length === 0) {
    return navDoc.body ?? navDoc.documentElement;
  }
  const explicitToc = navs.find((nav) => {
    const epubTypes = getEpubTypeTokens(nav);
    if (epubTypes.includes('toc')) {
      return true;
    }
    const roleTokens = (nav.getAttribute('role') ?? '').toLowerCase().split(/\s+/);
    return roleTokens.includes('doc-toc');
  });
  if (explicitToc) {
    return explicitToc;
  }
  const idToc = navs.find((nav) => (nav.getAttribute('id') ?? '').toLowerCase() === 'toc');
  if (idToc) {
    return idToc;
  }
  const nonAuxiliary = navs.find((nav) => {
    const types = getEpubTypeTokens(nav);
    return (
      types.length === 0 ||
      !types.every(
        (tok) => tok === 'landmarks' || tok === 'page-list' || tok === 'lot' || tok === 'loi'
      )
    );
  });
  return nonAuxiliary ?? navs[0] ?? navDoc.body;
}

function findDirectLinkInLi(li: Element): Element | null {
  for (const child of Array.from(li.children)) {
    const ln = elementLocalName(child);
    if (ln === 'ol' || ln === 'ul') {
      continue;
    }
    if (ln === 'a' && child.hasAttribute('href')) {
      return child;
    }
    const nested = Array.from(child.querySelectorAll('a[href]')).find((a) => {
      let p: Element | null = a.parentElement;
      while (p && p !== li) {
        const pln = elementLocalName(p);
        if (pln === 'ol' || pln === 'ul') {
          return false;
        }
        p = p.parentElement;
      }
      return true;
    });
    if (nested) {
      return nested;
    }
  }
  return null;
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
  const entryMapLower = new Map<string, Entry>();
  for (const entry of entries) {
    if (!entry.directory) {
      const normName = normalizeZipPath(entry.filename);
      entryMap.set(normName, entry);
      entryMapLower.set(normName.toLowerCase(), entry);
    }
  }

  const findEntry = (rawPath: string): Entry | undefined => {
    const norm = normalizeZipPath(rawPath);
    const decoded = normalizeZipPath(safeDecodeURIComponent(rawPath));
    return (
      entryMap.get(norm) ??
      entryMap.get(decoded) ??
      entryMapLower.get(norm.toLowerCase()) ??
      entryMapLower.get(decoded.toLowerCase())
    );
  };

  const readEntryText = async (path: string): Promise<string | null> => {
    const entry = findEntry(path);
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
  const containerDoc = parseXmlOrHtml(parser, containerXml, 'application/xml');
  const rootfileEl = getElementsByLocalName(containerDoc, 'rootfile')[0] ?? null;
  const rootfilePath = normalizeZipPath(
    safeDecodeURIComponent(rootfileEl?.getAttribute('full-path')?.trim() ?? '')
  );
  const opfXml = rootfilePath ? await readEntryText(rootfilePath) : null;
  if (!opfXml) {
    await zipReader.close();
    throw new Error('Manifesto OPF non trovato nell’EPUB');
  }

  const lastSlash = rootfilePath.lastIndexOf('/');
  const opfDir = lastSlash >= 0 ? rootfilePath.slice(0, lastSlash + 1) : '';
  const opfDoc = parseXmlOrHtml(parser, opfXml, 'application/xml');

  const bookTitle =
    normalizeLabel(getElementsByLocalName(opfDoc, 'title')[0]?.textContent) || null;
  const bookAuthor =
    normalizeLabel(getElementsByLocalName(opfDoc, 'creator')[0]?.textContent) || null;

  interface ManifestItem {
    id: string;
    href: string;
    fullPath: string;
    mediaType: string;
    properties: string;
  }

  const manifestById = new Map<string, ManifestItem>();
  const pathToSpineIndex = new Map<string, number>();
  const lowerPathToSpineIndex = new Map<string, number>();

  for (const itemEl of getElementsByLocalName(opfDoc, 'item')) {
    const id = itemEl.getAttribute('id')?.trim() ?? '';
    const href = itemEl.getAttribute('href')?.trim() ?? '';
    if (!id || !href) {
      continue;
    }
    const fullPath = resolveRelativePath(opfDir, href);
    manifestById.set(id, {
      id,
      href,
      fullPath,
      mediaType: itemEl.getAttribute('media-type') ?? '',
      properties: itemEl.getAttribute('properties') ?? '',
    });
  }

  const spineItems: ManifestItem[] = [];
  const registerSpineItem = (item: ManifestItem) => {
    const idx = spineItems.length;
    pathToSpineIndex.set(item.fullPath, idx);
    lowerPathToSpineIndex.set(item.fullPath.toLowerCase(), idx);
    spineItems.push(item);
  };

  for (const refEl of getElementsByLocalName(opfDoc, 'itemref')) {
    const idref = refEl.getAttribute('idref')?.trim() ?? '';
    const item = manifestById.get(idref);
    if (item && findEntry(item.fullPath)) {
      registerSpineItem(item);
    }
  }

  if (spineItems.length === 0) {
    for (const item of manifestById.values()) {
      if (
        (item.mediaType.includes('html') || item.fullPath.toLowerCase().endsWith('.xhtml')) &&
        !item.properties.split(/\s+/).includes('nav') &&
        findEntry(item.fullPath)
      ) {
        registerSpineItem(item);
      }
    }
  }

  const lookupSpinePath = (candidate: string): number | null => {
    const norm = normalizeZipPath(candidate);
    const decoded = normalizeZipPath(safeDecodeURIComponent(candidate));
    const exact =
      pathToSpineIndex.get(norm) ??
      pathToSpineIndex.get(decoded) ??
      lowerPathToSpineIndex.get(norm.toLowerCase()) ??
      lowerPathToSpineIndex.get(decoded.toLowerCase());
    return exact !== undefined ? exact : null;
  };

  const resolveSpineIndex = (
    baseDir: string,
    rawHref: string,
    currentFilePath?: string
  ): number | null => {
    const trimmed = rawHref.trim();
    if (!trimmed || isExternalHref(trimmed)) {
      return null;
    }
    if (trimmed.startsWith('#')) {
      return currentFilePath ? lookupSpinePath(currentFilePath) : null;
    }
    const fromBase = lookupSpinePath(resolveRelativePath(baseDir, trimmed));
    if (fromBase !== null) {
      return fromBase;
    }
    if (baseDir !== opfDir) {
      const fromOpf = lookupSpinePath(resolveRelativePath(opfDir, trimmed));
      if (fromOpf !== null) {
        return fromOpf;
      }
    }
    const cleanTarget = normalizeZipPath(
      safeDecodeURIComponent((trimmed.split('#')[0] ?? '').split('?')[0] ?? '')
    ).toLowerCase();
    if (cleanTarget) {
      const suffix = `/${cleanTarget}`;
      const matchedIndices: number[] = [];
      for (const [spinePath, idx] of lowerPathToSpineIndex.entries()) {
        if (spinePath === cleanTarget || spinePath.endsWith(suffix)) {
          matchedIndices.push(idx);
        }
      }
      if (matchedIndices.length === 1) {
        return matchedIndices[0]!;
      }
    }
    return null;
  };

  // Estrazione leggera dell'indice (NF-22: scarica solo il file indice, mai i capitoli):
  // 1) nav.xhtml (EPUB 3), 2) toc.ncx (EPUB 2), 3) <guide><reference type="toc">
  const toc: TocItem[] = [];
  let tocCounter = 0;

  // 1) EPUB 3 Navigation Document (manifest item con properties="nav")
  const navItem = Array.from(manifestById.values()).find((it) =>
    it.properties.split(/\s+/).includes('nav')
  );
  if (navItem) {
    const navHtml = await readEntryText(navItem.fullPath);
    if (navHtml) {
      const navSlash = navItem.fullPath.lastIndexOf('/');
      const navDir = navSlash >= 0 ? navItem.fullPath.slice(0, navSlash + 1) : '';
      const navDoc = parseXmlOrHtml(parser, navHtml, 'application/xhtml+xml');
      const tocNav = findTocNavElement(navDoc);
      if (tocNav) {
        const topLists = Array.from(tocNav.querySelectorAll('ol, ul')).filter((listEl) => {
          let parent = listEl.parentElement;
          while (parent && parent !== tocNav) {
            const pln = elementLocalName(parent);
            if (pln === 'ol' || pln === 'ul' || pln === 'li') {
              return false;
            }
            parent = parent.parentElement;
          }
          return true;
        });

        const walkList = (listEl: Element, level: number) => {
          for (const child of Array.from(listEl.children)) {
            if (elementLocalName(child) !== 'li') {
              continue;
            }
            const anchor = findDirectLinkInLi(child);
            let added = false;
            if (anchor) {
              const rawHref = (anchor.getAttribute('href') ?? '').trim();
              const label = normalizeLabel(anchor.textContent);
              if (label && rawHref) {
                const secIdx = resolveSpineIndex(navDir, rawHref, navItem.fullPath);
                if (secIdx !== null) {
                  toc.push({
                    id: `toc-${tocCounter++}`,
                    label,
                    sectionIndex: secIdx,
                    href: rawHref,
                    level,
                  });
                  added = true;
                }
              }
            }
            const nextLevel = added ? level + 1 : level;
            for (const sub of Array.from(child.children)) {
              const sln = elementLocalName(sub);
              if (sln === 'ol' || sln === 'ul') {
                walkList(sub, nextLevel);
              }
            }
          }
        };

        for (const listEl of topLists) {
          walkList(listEl, 0);
        }

        if (toc.length === 0) {
          for (const a of Array.from(tocNav.querySelectorAll('a[href]'))) {
            const rawHref = (a.getAttribute('href') ?? '').trim();
            const label = normalizeLabel(a.textContent);
            if (!label || !rawHref) {
              continue;
            }
            const secIdx = resolveSpineIndex(navDir, rawHref, navItem.fullPath);
            if (secIdx !== null) {
              toc.push({
                id: `toc-${tocCounter++}`,
                label,
                sectionIndex: secIdx,
                href: rawHref,
                level: 0,
              });
            }
          }
        }
      }
    }
  }

  // 2) EPUB 2 NCX (toc.ncx via <spine toc="...">, media-type application/x-dtbncx+xml o file .ncx)
  if (toc.length === 0) {
    const spineEl = getElementsByLocalName(opfDoc, 'spine')[0] ?? null;
    const spineTocId = spineEl?.getAttribute('toc')?.trim() ?? '';
    let ncxPath: string | null = spineTocId ? (manifestById.get(spineTocId)?.fullPath ?? null) : null;
    if (!ncxPath) {
      const ncxManifestItem = Array.from(manifestById.values()).find(
        (it) =>
          it.mediaType.toLowerCase().includes('dtbncx') ||
          it.fullPath.toLowerCase().endsWith('.ncx')
      );
      ncxPath = ncxManifestItem?.fullPath ?? null;
    }
    if (!ncxPath) {
      for (const key of entryMap.keys()) {
        if (key.toLowerCase().endsWith('.ncx')) {
          ncxPath = key;
          break;
        }
      }
    }

    if (ncxPath) {
      const ncxXml = await readEntryText(ncxPath);
      if (ncxXml) {
        const ncxSlash = ncxPath.lastIndexOf('/');
        const ncxDir = ncxSlash >= 0 ? ncxPath.slice(0, ncxSlash + 1) : '';
        const ncxDoc = parseXmlOrHtml(parser, ncxXml, 'application/xml');
        const navMap = getElementsByLocalName(ncxDoc, 'navmap')[0] ?? null;

        const walkNavPoints = (container: Element, level: number) => {
          for (const np of getDirectChildElementsByLocalName(container, 'navpoint')) {
            const navLabelEl = getDirectChildElementsByLocalName(np, 'navlabel')[0] ?? null;
            const textEl = navLabelEl
              ? (getDirectChildElementsByLocalName(navLabelEl, 'text')[0] ?? null)
              : null;
            const label = normalizeLabel(textEl?.textContent ?? navLabelEl?.textContent);
            const contentEl = getDirectChildElementsByLocalName(np, 'content')[0] ?? null;
            const rawSrc = (contentEl?.getAttribute('src') ?? '').trim();

            let added = false;
            if (label && rawSrc) {
              const secIdx = resolveSpineIndex(ncxDir, rawSrc);
              if (secIdx !== null) {
                toc.push({
                  id: `toc-${tocCounter++}`,
                  label,
                  sectionIndex: secIdx,
                  href: rawSrc,
                  level,
                });
                added = true;
              }
            }
            walkNavPoints(np, added ? level + 1 : level);
          }
        };

        if (navMap) {
          walkNavPoints(navMap, 0);
        }
        if (toc.length === 0) {
          for (const np of getElementsByLocalName(ncxDoc, 'navpoint')) {
            const navLabelEl = getDirectChildElementsByLocalName(np, 'navlabel')[0] ?? null;
            const textEl = navLabelEl
              ? (getDirectChildElementsByLocalName(navLabelEl, 'text')[0] ?? null)
              : null;
            const label = normalizeLabel(textEl?.textContent ?? navLabelEl?.textContent);
            const contentEl = getDirectChildElementsByLocalName(np, 'content')[0] ?? null;
            const rawSrc = (contentEl?.getAttribute('src') ?? '').trim();
            if (!label || !rawSrc) {
              continue;
            }
            const secIdx = resolveSpineIndex(ncxDir, rawSrc);
            if (secIdx !== null) {
              toc.push({
                id: `toc-${tocCounter++}`,
                label,
                sectionIndex: secIdx,
                href: rawSrc,
                level: 0,
              });
            }
          }
        }
      }
    }
  }

  // 3) Fallback OPF <guide><reference type="toc" href="..."/> (pagina indice HTML)
  if (toc.length === 0) {
    const guideTocRef = getElementsByLocalName(opfDoc, 'reference').find(
      (refEl) => (refEl.getAttribute('type') ?? '').trim().toLowerCase() === 'toc'
    );
    const guideHref = guideTocRef?.getAttribute('href')?.trim() ?? '';
    if (guideHref && !isExternalHref(guideHref)) {
      const guidePath = resolveRelativePath(opfDir, guideHref);
      const guideHtml = await readEntryText(guidePath);
      if (guideHtml) {
        const guideSlash = guidePath.lastIndexOf('/');
        const guideDir = guideSlash >= 0 ? guidePath.slice(0, guideSlash + 1) : '';
        const guideDoc = parseXmlOrHtml(parser, guideHtml, 'application/xhtml+xml');
        const guideRoot = guideDoc.body ?? guideDoc.documentElement;
        if (guideRoot) {
          for (const a of Array.from(guideRoot.querySelectorAll('a[href]'))) {
            const rawHref = (a.getAttribute('href') ?? '').trim();
            const label = normalizeLabel(a.textContent);
            if (!label || !rawHref || rawHref.startsWith('#')) {
              continue;
            }
            const secIdx = resolveSpineIndex(guideDir, rawHref, guidePath);
            if (secIdx !== null) {
              toc.push({
                id: `toc-${tocCounter++}`,
                label,
                sectionIndex: secIdx,
                href: rawHref,
                level: 0,
              });
            }
          }
        }
      }
    }
  }

  const tocIsSynthetic = toc.length === 0;
  if (tocIsSynthetic) {
    spineItems.forEach((sp, idx) => {
      toc.push({
        id: `sp-${idx}`,
        label: `Capitolo ${idx + 1}`,
        sectionIndex: idx,
        href: sp.href,
        level: 0,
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
    const imgEntry = findEntry(entryPath);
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
        const resolvedImg = resolveRelativePath(chapDir, src);
        const blobUrl = await loadImageObjectUrl(resolvedImg);
        if (blobUrl) {
          img.setAttribute('src', blobUrl);
        } else {
          img.removeAttribute('src');
        }
      }
    }

    const tocMatch = tocIsSynthetic ? undefined : toc.find((t) => t.sectionIndex === clamped);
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
