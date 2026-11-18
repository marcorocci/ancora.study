/**
 * Motore EPUB Canonical Fragment Identifier (IDPF EPUB CFI) e sanitizzazione
 * rigorosa dei capitoli ebook senza esecuzione di codice (F-22, F-31, NF-06).
 */

export interface ParsedEpubCfi {
  spineIndex: number;
  elementSteps: number[];
  charOffset: number;
}

/**
 * Costruisce un EPUB CFI canonico, es. `epubcfi(/6/4!/4/2:0)` per `spineIndex = 1`.
 * Secondo lo standard IDPF, i passi pari indicano elementi figli (1-based * 2):
 * `/6` è `<spine>` nel package `.opf`, `/(spineIndex + 1) * 2` è `<itemref>`.
 */
export function buildEpubCfi(
  spineIndex: number,
  elementSteps: number[] = [4, 2],
  charOffset = 0
): string {
  const spineStep = Math.max(1, Math.floor(spineIndex) + 1) * 2;
  const safeSteps =
    elementSteps.length > 0
      ? elementSteps.map((n) => Math.max(2, Math.floor(n)))
      : [4];
  const offset = Math.max(0, Math.floor(charOffset));
  return `epubcfi(/6/${spineStep}!/${safeSteps.join('/')}:${offset})`;
}

export function parseEpubCfi(cfi: string | null | undefined): ParsedEpubCfi | null {
  if (!cfi || typeof cfi !== 'string') {
    return null;
  }
  const trimmed = cfi.trim();
  const match = /^epubcfi\(\/6\/(\d+)!\/([0-9/]+)(?::(\d+))?(?:,[^)]+)?\)$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  const spineStep = Number.parseInt(match[1] ?? '2', 10);
  if (!Number.isFinite(spineStep) || spineStep < 2) {
    return null;
  }
  const spineIndex = Math.max(0, Math.floor(spineStep / 2) - 1);
  const rawSteps = (match[2] ?? '')
    .split('/')
    .filter(Boolean)
    .map((part) => Number.parseInt(part, 10))
    .filter((n) => Number.isFinite(n) && n >= 2);
  const charOffset = match[3] ? Number.parseInt(match[3], 10) : 0;

  return {
    spineIndex,
    elementSteps: rawSteps,
    charOffset: Number.isFinite(charOffset) ? charOffset : 0,
  };
}

/**
 * Calcola il percorso di passi pari dall'elemento `<html>` del capitolo fino a `targetEl`
 * e restituisce la stringa `epubcfi(...)`.
 */
export function computeElementCfi(
  chapterDoc: Document,
  targetEl: Element | null,
  spineIndex: number
): string {
  if (!targetEl || !chapterDoc.documentElement) {
    return buildEpubCfi(spineIndex, [4, 2], 0);
  }
  const steps: number[] = [];
  let current: Element | null = targetEl;
  while (current && current !== chapterDoc.documentElement) {
    const parentEl: Element | null = current.parentElement;
    if (!parentEl) {
      break;
    }
    let idx = 1;
    let sib = current.previousElementSibling;
    while (sib) {
      idx++;
      sib = sib.previousElementSibling;
    }
    steps.unshift(idx * 2);
    current = parentEl;
  }
  return buildEpubCfi(spineIndex, steps.length > 0 ? steps : [4], 0);
}

/**
 * Risolve un `ParsedEpubCfi` all'elemento corrispondente nel DOM del capitolo.
 */
export function resolveCfiElement(
  chapterDoc: Document,
  parsed: ParsedEpubCfi
): Element | null {
  if (!chapterDoc.documentElement) {
    return null;
  }
  let current: Element = chapterDoc.documentElement;
  for (const evenStep of parsed.elementSteps) {
    if (evenStep % 2 !== 0) {
      break;
    }
    const childIndex = Math.floor(evenStep / 2) - 1;
    const nextChild: Element | null = current.children.item(childIndex);
    if (!nextChild) {
      break;
    }
    current = nextChild;
  }
  return current === chapterDoc.documentElement ? chapterDoc.body : current;
}

const FORBIDDEN_TAGS = [
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'form',
  'meta',
  'link',
] as const;

/**
 * Sanitizza il markup XHTML/HTML di un capitolo rimuovendo qualsiasi elemento eseguibile,
 * gestore eventi `on*` o URL `javascript:`/`data:text/html` (NF-06).
 */
export function sanitizeBookBodyHtml(rawMarkup: string): {
  title: string | null;
  bodyHtml: string;
} {
  const parser = new DOMParser();
  let doc = parser.parseFromString(rawMarkup, 'application/xhtml+xml');
  if (doc.querySelector('parsererror')) {
    doc = parser.parseFromString(rawMarkup, 'text/html');
  }

  const titleEl = doc.querySelector('title') ?? doc.querySelector('h1, h2');
  const title = titleEl?.textContent?.trim() || null;

  for (const tag of FORBIDDEN_TAGS) {
    for (const node of Array.from(doc.querySelectorAll(tag))) {
      node.remove();
    }
  }

  const root = doc.body ?? doc.documentElement;
  if (!root) {
    return { title, bodyHtml: '<p></p>' };
  }

  for (const el of Array.from(root.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (
        name.startsWith('on') ||
        name === 'srcdoc' ||
        val.startsWith('javascript:') ||
        val.startsWith('vbscript:') ||
        val.startsWith('data:text/html')
      ) {
        el.removeAttribute(attr.name);
      }
    }
  }

  return {
    title,
    bodyHtml: root.innerHTML || '<p></p>',
  };
}
