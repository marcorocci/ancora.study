/**
 * Motore EPUB Canonical Fragment Identifier (IDPF EPUB CFI 3.0) per posizione e
 * ancore di sottolineatura ad intervallo esatto, più sanitizzazione capitoli (F-22, F-31, NF-06).
 */

export interface ParsedEpubCfi {
  spineIndex: number;
  elementSteps: number[];
  charOffset: number;
}

/**
 * Costruisce un EPUB CFI puntuale, es. `epubcfi(/6/4!/4/2:0)` per `spineIndex = 1`.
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
    .filter((n) => Number.isFinite(n) && n >= 1);
  const evenSteps = rawSteps.filter((n) => n % 2 === 0);
  const charOffset = match[3] ? Number.parseInt(match[3], 10) : 0;

  return {
    spineIndex,
    elementSteps: evenSteps,
    charOffset: Number.isFinite(charOffset) ? charOffset : 0,
  };
}

function getElementStepsBetween(ancestor: Element, target: Element): number[] {
  const steps: number[] = [];
  let current: Element | null = target;
  while (current && current !== ancestor) {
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
  return steps;
}

function findFirstTextNode(node: Node | null): Text | null {
  if (!node) {
    return null;
  }
  if (node.nodeType === Node.TEXT_NODE) {
    return node as Text;
  }
  for (const child of Array.from(node.childNodes)) {
    const found = findFirstTextNode(child);
    if (found) {
      return found;
    }
  }
  return null;
}

function findLastTextNode(node: Node | null): Text | null {
  if (!node) {
    return null;
  }
  if (node.nodeType === Node.TEXT_NODE) {
    return node as Text;
  }
  const children = Array.from(node.childNodes);
  for (let i = children.length - 1; i >= 0; i--) {
    const found = findLastTextNode(children[i] ?? null);
    if (found) {
      return found;
    }
  }
  return null;
}

function normalizeRangeBoundary(
  container: Node,
  offset: number,
  isEnd: boolean
): { node: Node; offset: number } {
  if (container.nodeType === Node.TEXT_NODE) {
    return { node: container, offset };
  }
  const children = Array.from(container.childNodes);
  if (!isEnd) {
    for (let i = Math.max(0, offset); i < children.length; i++) {
      const tn = findFirstTextNode(children[i] ?? null);
      if (tn) {
        return { node: tn, offset: 0 };
      }
    }
    const fallback = findLastTextNode(container);
    if (fallback) {
      return { node: fallback, offset: fallback.data.length };
    }
  } else {
    for (let i = Math.min(children.length, offset) - 1; i >= 0; i--) {
      const tn = findLastTextNode(children[i] ?? null);
      if (tn) {
        return { node: tn, offset: tn.data.length };
      }
    }
    const fallback = findFirstTextNode(container);
    if (fallback) {
      return { node: fallback, offset: 0 };
    }
  }
  return { node: container, offset };
}

function encodeBoundaryRelative(
  ancestor: Element,
  rawContainer: Node,
  rawOffset: number,
  isEnd: boolean
): string {
  const normalized = normalizeRangeBoundary(rawContainer, rawOffset, isEnd);
  const container = normalized.node;
  const offset = normalized.offset;

  if (container.nodeType === Node.TEXT_NODE) {
    const parentEl = container.parentElement ?? ancestor;
    const elSteps = getElementStepsBetween(ancestor, parentEl);
    // Passo dispari IDPF: 2 * (numero di Element precedenti nella stessa lista childNodes) + 1
    let precedingElements = 0;
    let accumulatedTextOffset = Math.max(0, offset);
    let prev: ChildNode | null = container.previousSibling;
    while (prev) {
      if (prev.nodeType === Node.ELEMENT_NODE) {
        precedingElements++;
      } else if (
        prev.nodeType === Node.TEXT_NODE &&
        prev.nextSibling &&
        prev.nextSibling.nodeType === Node.TEXT_NODE
      ) {
        // Se ci fossero due nodi di testo adiacenti senza elemento intermedio, somma l'offset
        accumulatedTextOffset += prev.textContent?.length ?? 0;
      }
      prev = prev.previousSibling;
    }
    const oddTextStep = precedingElements * 2 + 1;
    const allSteps = [...elSteps, oddTextStep];
    return `/${allSteps.join('/')}:${accumulatedTextOffset}`;
  }

  const asEl = container instanceof Element ? container : ancestor;
  const elSteps = getElementStepsBetween(ancestor, asEl);
  if (elSteps.length === 0) {
    return `/1:0`;
  }
  return `/${elSteps.join('/')}:0`;
}

function resolveBoundaryRelative(
  baseEl: Element,
  subpath: string
): { node: Node; offset: number } | null {
  const clean = subpath.trim();
  const colonIdx = clean.indexOf(':');
  const stepPart = colonIdx >= 0 ? clean.slice(0, colonIdx) : clean;
  const rawOffset =
    colonIdx >= 0 ? Number.parseInt(clean.slice(colonIdx + 1), 10) : 0;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  const steps = stepPart
    .split('/')
    .filter(Boolean)
    .map((s) => Number.parseInt(s, 10));

  let currentEl: Element = baseEl;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if (!Number.isFinite(step) || step < 1) {
      return null;
    }
    if (step % 2 === 0) {
      const childEl = currentEl.children.item(Math.floor(step / 2) - 1);
      if (!childEl) {
        return null;
      }
      currentEl = childEl;
    } else {
      // Passo dispari: slot di testo dopo (step - 1) / 2 elementi figli
      const targetPrecedingElements = Math.floor((step - 1) / 2);
      let seenElements = 0;
      const matchingTextNodes: Text[] = [];
      for (const child of Array.from(currentEl.childNodes)) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          seenElements++;
        } else if (
          child.nodeType === Node.TEXT_NODE &&
          seenElements === targetPrecedingElements
        ) {
          matchingTextNodes.push(child as Text);
        }
      }
      if (matchingTextNodes.length === 0) {
        return { node: currentEl, offset: 0 };
      }
      let remaining = offset;
      for (const tn of matchingTextNodes) {
        const len = tn.data.length;
        if (remaining <= len) {
          return { node: tn, offset: remaining };
        }
        remaining -= len;
      }
      const lastTn = matchingTextNodes[matchingTextNodes.length - 1]!;
      return { node: lastTn, offset: lastTn.data.length };
    }
  }

  const clampedElOffset = Math.min(offset, currentEl.childNodes.length);
  return { node: currentEl, offset: clampedElOffset };
}

/**
 * Costruisce un EPUB CFI di intervallo standard IDPF a partire da una selezione `Range`
 * (es. `epubcfi(/6/4!/4/2/4,/1:12,/1:36)`, F-31).
 */
export function computeRangeCfi(
  chapterDoc: Document,
  range: Range,
  spineIndex: number
): string {
  const docEl = chapterDoc.documentElement;
  if (!docEl) {
    return buildEpubCfi(spineIndex);
  }
  const rawCommon = range.commonAncestorContainer;
  const commonEl: Element =
    rawCommon.nodeType === Node.ELEMENT_NODE
      ? (rawCommon as Element)
      : (rawCommon.parentElement ?? chapterDoc.body ?? docEl);

  const parentSteps = getElementStepsBetween(docEl, commonEl);
  const parentPath = parentSteps.length > 0 ? `/${parentSteps.join('/')}` : '/4';
  const startRel = encodeBoundaryRelative(
    commonEl,
    range.startContainer,
    range.startOffset,
    false
  );
  const endRel = encodeBoundaryRelative(
    commonEl,
    range.endContainer,
    range.endOffset,
    true
  );
  const spineStep = Math.max(1, Math.floor(spineIndex) + 1) * 2;

  return `epubcfi(/6/${spineStep}!${parentPath},${startRel},${endRel})`;
}

/**
 * Risolve un EPUB CFI di intervallo (`epubcfi(/6/4!/4/2/4,/1:0,/1:25)`) in un `Range` DOM vivo
 * senza mutare i nodi del capitolo, così l'ancora resta esatta dopo cambi di carattere, dimensione e margini (F-31).
 */
export function resolveRangeCfi(
  chapterDoc: Document,
  cfi: string | null | undefined
): { spineIndex: number; range: Range } | null {
  if (!cfi || !chapterDoc.documentElement) {
    return null;
  }
  const trimmed = cfi.trim();
  const rangeMatch = /^epubcfi\(\/6\/(\d+)!([^,]+),([^,]+),([^)]+)\)$/i.exec(trimmed);
  if (!rangeMatch) {
    const point = parseEpubCfi(trimmed);
    if (!point) {
      return null;
    }
    const el = resolveCfiElement(chapterDoc, point);
    if (!el) {
      return null;
    }
    const fallbackRange = chapterDoc.createRange();
    fallbackRange.selectNodeContents(el);
    return { spineIndex: point.spineIndex, range: fallbackRange };
  }

  const spineStep = Number.parseInt(rangeMatch[1] ?? '2', 10);
  const spineIndex = Math.max(0, Math.floor(spineStep / 2) - 1);
  const parentPath = rangeMatch[2] ?? '/4';
  const startSubpath = rangeMatch[3] ?? '/1:0';
  const endSubpath = rangeMatch[4] ?? '/1:0';

  const parentSteps = parentPath
    .split('/')
    .filter(Boolean)
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isFinite(n) && n % 2 === 0);

  let commonEl: Element = chapterDoc.documentElement;
  for (const step of parentSteps) {
    const next = commonEl.children.item(Math.floor(step / 2) - 1);
    if (!next) {
      return null;
    }
    commonEl = next;
  }

  const resolvedStart = resolveBoundaryRelative(commonEl, startSubpath);
  const resolvedEnd = resolveBoundaryRelative(commonEl, endSubpath);
  if (!resolvedStart || !resolvedEnd) {
    return null;
  }

  try {
    const range = chapterDoc.createRange();
    range.setStart(resolvedStart.node, resolvedStart.offset);
    range.setEnd(resolvedEnd.node, resolvedEnd.offset);
    return { spineIndex, range };
  } catch {
    return null;
  }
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
  const steps = getElementStepsBetween(chapterDoc.documentElement, targetEl);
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
  const cleanMarkup = rawMarkup.replace(/^\uFEFF/, '');
  const parser = new DOMParser();
  let doc = parser.parseFromString(cleanMarkup, 'application/xhtml+xml');
  if (doc.querySelector('parsererror')) {
    doc = parser.parseFromString(cleanMarkup, 'text/html');
  }

  const headTitle =
    doc.querySelector('title')?.textContent?.replace(/\s+/g, ' ').trim() || null;
  const headingTitle =
    doc.querySelector('h1, h2')?.textContent?.replace(/\s+/g, ' ').trim() || null;
  const title = headTitle || headingTitle;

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
