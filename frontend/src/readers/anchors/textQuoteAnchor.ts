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
