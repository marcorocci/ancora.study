/**
 * Ancore testuali stabili per i PDF basate sul W3C Web Annotation TextQuoteSelector (F-31):
 * { prefix, exact, suffix } + rettangoli normalizzati (0..1) per il disegno rapido.
 * Se i rettangoli non coincidono o lo zoom/dispositivo cambia, l'ancora si ricostruisce
 * sempre dalla citazione disambiguata da prefix e suffix.
 */

export interface TextQuoteSelector {
  prefix: string;
  exact: string;
  suffix: string;
}

export type NormalizedRect = [number, number, number, number];

export interface ResolvedTextRange {
  start: number;
  end: number;
}

export function buildTextQuoteSelector(
  pageText: string,
  startOffset: number,
  endOffset: number,
  contextLength = 32
): TextQuoteSelector {
  const safeStart = Math.max(0, Math.min(startOffset, pageText.length));
  const safeEnd = Math.max(safeStart, Math.min(endOffset, pageText.length));
  const prefixStart = Math.max(0, safeStart - contextLength);
  const suffixEnd = Math.min(pageText.length, safeEnd + contextLength);

  return {
    prefix: pageText.slice(prefixStart, safeStart),
    exact: pageText.slice(safeStart, safeEnd),
    suffix: pageText.slice(safeEnd, suffixEnd),
  };
}

function scorePrefixMatch(actualBefore: string, expectedPrefix: string): number {
  if (!expectedPrefix) {
    return 0;
  }
  let score = 0;
  const maxCheck = Math.min(actualBefore.length, expectedPrefix.length);
  for (let i = 1; i <= maxCheck; i++) {
    if (
      actualBefore.charCodeAt(actualBefore.length - i) ===
      expectedPrefix.charCodeAt(expectedPrefix.length - i)
    ) {
      score++;
    } else {
      break;
    }
  }
  return score;
}

function scoreSuffixMatch(actualAfter: string, expectedSuffix: string): number {
  if (!expectedSuffix) {
    return 0;
  }
  let score = 0;
  const maxCheck = Math.min(actualAfter.length, expectedSuffix.length);
  for (let i = 0; i < maxCheck; i++) {
    if (actualAfter.charCodeAt(i) === expectedSuffix.charCodeAt(i)) {
      score++;
    } else {
      break;
    }
  }
  return score;
}

/**
 * Ricostruisce l'intervallo [start, end] nel testo estratto della pagina PDF a partire
 * dal W3C TextQuoteSelector, disambiguando eventuali occorrenze duplicate tramite prefix/suffix
 * e tollerando differenze di spaziatura/a-capo tra motori o livelli di zoom.
 */
export function resolveTextQuoteSelector(
  pageText: string,
  selector: TextQuoteSelector | null | undefined
): ResolvedTextRange | null {
  if (!pageText || !selector || !selector.exact) {
    return null;
  }

  const exact = selector.exact;
  const prefix = selector.prefix ?? '';
  const suffix = selector.suffix ?? '';

  // 1. Ricerca esatta con punteggio di contesto prefix + suffix
  let bestCandidate: { start: number; end: number; score: number } | null = null;
  let searchFrom = 0;
  while (searchFrom <= pageText.length - exact.length) {
    const foundIdx = pageText.indexOf(exact, searchFrom);
    if (foundIdx === -1) {
      break;
    }
    const foundEnd = foundIdx + exact.length;
    const beforeSlice = pageText.slice(Math.max(0, foundIdx - prefix.length - 8), foundIdx);
    const afterSlice = pageText.slice(foundEnd, Math.min(pageText.length, foundEnd + suffix.length + 8));
    const score =
      scorePrefixMatch(beforeSlice, prefix) * 2 + scoreSuffixMatch(afterSlice, suffix) * 2;

    if (!bestCandidate || score > bestCandidate.score) {
      bestCandidate = { start: foundIdx, end: foundEnd, score };
    }
    searchFrom = foundIdx + 1;
  }

  if (bestCandidate) {
    return { start: bestCandidate.start, end: bestCandidate.end };
  }

  // 2. Ricostruzione tollerante agli spazi bianchi multipli / ritorni a capo
  const normChars: string[] = [];
  const normToOrigStart: number[] = [];
  const normToOrigEnd: number[] = [];
  let prevWasSpace = false;

  for (let i = 0; i < pageText.length; i++) {
    const ch = pageText[i]!;
    const isSpace = /\s/.test(ch);
    if (isSpace) {
      if (!prevWasSpace && normChars.length > 0) {
        normChars.push(' ');
        normToOrigStart.push(i);
        normToOrigEnd.push(i + 1);
      } else if (prevWasSpace && normToOrigEnd.length > 0) {
        normToOrigEnd[normToOrigEnd.length - 1] = i + 1;
      }
      prevWasSpace = true;
    } else {
      normChars.push(ch.toLowerCase());
      normToOrigStart.push(i);
      normToOrigEnd.push(i + 1);
      prevWasSpace = false;
    }
  }

  const normPage = normChars.join('');
  const normExact = exact.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normExact) {
    return null;
  }

  const normPrefix = prefix.replace(/\s+/g, ' ').toLowerCase();
  const normSuffix = suffix.replace(/\s+/g, ' ').toLowerCase();

  let bestNorm: { normStart: number; normEnd: number; score: number } | null = null;
  let normFrom = 0;
  while (normFrom <= normPage.length - normExact.length) {
    const idx = normPage.indexOf(normExact, normFrom);
    if (idx === -1) {
      break;
    }
    const endIdx = idx + normExact.length;
    const before = normPage.slice(Math.max(0, idx - normPrefix.length), idx);
    const after = normPage.slice(endIdx, Math.min(normPage.length, endIdx + normSuffix.length));
    const score = scorePrefixMatch(before, normPrefix) + scoreSuffixMatch(after, normSuffix);
    if (!bestNorm || score > bestNorm.score) {
      bestNorm = { normStart: idx, normEnd: endIdx, score };
    }
    normFrom = idx + 1;
  }

  if (!bestNorm) {
    return null;
  }

  const origStart = normToOrigStart[bestNorm.normStart];
  const origEnd = normToOrigEnd[bestNorm.normEnd - 1];
  if (typeof origStart !== 'number' || typeof origEnd !== 'number') {
    return null;
  }
  return { start: origStart, end: origEnd };
}

export interface MergedClientRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Unisce rettangoli contigui/sovrapposti sulla stessa riga visiva (senza attraversare spazi
 * tra colonne affiancate) ed elimina eventuali micro-sovrapposizioni verticali tra righe consecutive.
 */
export function mergeClientRectsByLine(
  rects: ReadonlyArray<MergedClientRect>,
  mode: 'pdf' | 'ebook' = 'pdf'
): MergedClientRect[] {
  const valid: MergedClientRect[] = [];
  for (const r of rects) {
    if (
      Number.isFinite(r.left) &&
      Number.isFinite(r.top) &&
      Number.isFinite(r.width) &&
      Number.isFinite(r.height) &&
      r.width > 0.5 &&
      r.height > 0.5
    ) {
      valid.push({
        left: r.left,
        top: r.top,
        right: r.left + r.width,
        bottom: r.top + r.height,
        width: r.width,
        height: r.height,
      });
    }
  }
  if (valid.length === 0) {
    return [];
  }

  // Passo 1: raggruppa in bande orizzontali in base alla sovrapposizione verticale
  valid.sort((a, b) => a.top - b.top || a.left - b.left);
  const bands: Array<{ top: number; bottom: number; items: MergedClientRect[] }> = [];

  for (const rect of valid) {
    let bestBand: (typeof bands)[number] | null = null;
    let bestOverlap = 0;
    for (const band of bands) {
      const bandH = band.bottom - band.top;
      const minH = Math.min(bandH, rect.height);
      const maxH = Math.max(bandH, rect.height);
      if (maxH > 2.2 * minH) {
        continue;
      }
      const overlapY = Math.min(band.bottom, rect.bottom) - Math.max(band.top, rect.top);
      if (overlapY >= 0.45 * minH && overlapY > bestOverlap) {
        bestOverlap = overlapY;
        bestBand = band;
      }
    }
    if (bestBand) {
      bestBand.items.push(rect);
      const count = bestBand.items.length;
      bestBand.top = (bestBand.top * (count - 1) + rect.top) / count;
      bestBand.bottom = (bestBand.bottom * (count - 1) + rect.bottom) / count;
    } else {
      bands.push({ top: rect.top, bottom: rect.bottom, items: [rect] });
    }
  }

  // Passo 2: dentro ogni banda ordina da sinistra a destra e fonde solo frammenti contigui/sovrapposti
  const merged: MergedClientRect[] = [];
  for (const band of bands) {
    band.items.sort((a, b) => a.left - b.left || a.right - b.right);
    let current = { ...band.items[0]! };
    for (let i = 1; i < band.items.length; i++) {
      const next = band.items[i]!;
      const minH = Math.min(current.height, next.height);
      const maxJoinGap = mode === 'pdf' ? Math.max(6, minH * 0.9) : Math.max(4, minH * 0.35);
      const horizGap = next.left - current.right;
      if (horizGap <= maxJoinGap) {
        const left = Math.min(current.left, next.left);
        const right = Math.max(current.right, next.right);
        const top = Math.min(current.top, next.top);
        const bottom = Math.max(current.bottom, next.bottom);
        current = {
          left,
          top,
          right,
          bottom,
          width: right - left,
          height: bottom - top,
        };
      } else {
        merged.push(current);
        current = { ...next };
      }
    }
    merged.push(current);
  }

  // Passo 3: tronca micro-sovrapposizioni verticali fra righe consecutive della stessa colonna
  merged.sort((a, b) => a.top - b.top || a.left - b.left);
  for (let i = 0; i < merged.length; i++) {
    const a = merged[i]!;
    for (let j = i + 1; j < merged.length; j++) {
      const b = merged[j]!;
      if (b.top >= a.bottom) {
        break;
      }
      const horizOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      if (horizOverlap <= 0.5) {
        continue;
      }
      const overlapY = a.bottom - b.top;
      const minH = Math.min(a.height, b.height);
      if (overlapY > 0 && overlapY < 0.4 * minH) {
        const midY = (a.bottom + b.top) / 2;
        a.bottom = midY;
        a.height = Math.max(0.5, a.bottom - a.top);
        b.top = midY;
        b.height = Math.max(0.5, b.bottom - b.top);
      }
    }
  }

  return merged.filter((r) => r.width > 0.5 && r.height > 0.5);
}

/**
 * Estrae i rettangoli visivi di un `Range` DOM camminando esclusivamente sui nodi `Text`
 * intersecati (evitando i rettangoli duplicati degli `Element` intermedi come `<span>`, `<em>`, `<p>`
 * emessi da `Range.getClientRects()` per specifica CSSOM View) e fondendoli per riga.
 */
export function extractMergedRangeClientRects(
  range: Range,
  options?: { mode?: 'pdf' | 'ebook' }
): MergedClientRect[] {
  const mode = options?.mode ?? 'pdf';
  if (range.collapsed) {
    return [];
  }
  const root = range.commonAncestorContainer;
  const doc =
    root.nodeType === Node.DOCUMENT_NODE ? (root as Document) : root.ownerDocument;
  if (!doc) {
    return [];
  }

  const rawRects: MergedClientRect[] = [];
  const subRange = doc.createRange();
  const collectSubRangeRects = (textNode: Text, start: number, end: number) => {
    if (end <= start) {
      return;
    }
    try {
      subRange.setStart(textNode, start);
      subRange.setEnd(textNode, end);
    } catch {
      return;
    }
    if (typeof subRange.getClientRects !== 'function') {
      return;
    }
    for (const r of Array.from(subRange.getClientRects())) {
      if (r.width > 0.5 && r.height > 0.5) {
        rawRects.push({
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        });
      }
    }
  };

  if (root.nodeType === Node.TEXT_NODE) {
    collectSubRangeRects(root as Text, range.startOffset, range.endOffset);
  } else if (typeof doc.createTreeWalker === 'function') {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const tn = node as Text;
      const len = tn.data.length;
      if (len > 0) {
        let subStart = 0;
        let subEnd = len;
        let include = true;
        if (tn === range.startContainer && tn === range.endContainer) {
          subStart = range.startOffset;
          subEnd = range.endOffset;
        } else if (tn === range.startContainer) {
          subStart = range.startOffset;
          subEnd = len;
        } else if (tn === range.endContainer) {
          subStart = 0;
          subEnd = range.endOffset;
        } else {
          try {
            if (typeof range.comparePoint === 'function') {
              include = range.comparePoint(tn, 0) === 0 && range.comparePoint(tn, len) === 0;
            } else if (typeof range.intersectsNode === 'function') {
              include = range.intersectsNode(tn);
            } else {
              include = false;
            }
          } catch {
            include = false;
          }
        }
        if (include && subEnd > subStart) {
          collectSubRangeRects(tn, subStart, subEnd);
        }
      }
      node = walker.nextNode();
    }
  } else if (typeof range.getClientRects === 'function') {
    for (const r of Array.from(range.getClientRects())) {
      if (r.width > 0.5 && r.height > 0.5) {
        rawRects.push({
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        });
      }
    }
  }

  return mergeClientRectsByLine(rawRects, mode);
}
