import { buildSqliteDatabase, type SqliteIndexSpec, type SqliteTableRow, type SqliteTableSpec } from './sqlite3Writer.ts';
import { buildZipArchive } from './zipWriter.ts';

export type ConverterMode = 'auto' | 'markdown' | 'csv';
export type CsvDelimiterSetting = 'auto' | ',' | ';' | '\t';

export interface ParsedCardItem {
  kind: 'basic' | 'cloze';
  frontPlain: string;
  backPlain: string;
  frontHtml: string;
  backHtml: string;
  sortField: string;
  clozeOrdinals: number[];
  tags: string[];
}

export interface ParseFlashcardsOptions {
  mode: ConverterMode;
  csvDelimiter: CsvDelimiterSetting;
  hasHeader: boolean;
  globalTagsRaw: string;
}

export interface ParseFlashcardsResult {
  detectedMode: 'markdown' | 'csv';
  detectedDelimiter: ',' | ';' | '\t' | null;
  cards: ParsedCardItem[];
  totalAnkiCards: number;
  basicCount: number;
  clozeCount: number;
  skippedCount: number;
  truncatedByLimit: boolean;
  extraColumnsIgnored: number;
}

export const MAX_NOTES_PER_EXPORT = 2000;
export const MODEL_ID_CONVERTER_BASIC = 1701202600101;
export const MODEL_ID_CONVERTER_CLOZE = 1701202600102;

const FIELD_SEP = '\u001f';
const utf8 = new TextEncoder();

const ANKI_CSS =
  '.card{font-family:Georgia,"Noto Serif",serif;font-size:18px;line-height:1.55;color:#1E2228;background:#FAF8F3;text-align:left;padding:18px;max-width:680px;margin:0 auto}.nightMode.card,.nightMode .card{color:#E7E3DA;background:#121417}.cloze{font-weight:700;color:#1F3A5F}.nightMode .cloze{color:#8FB3E0}code{font-family:ui-monospace,monospace;font-size:.9em;padding:1px 5px;border-radius:4px;background:rgba(31,58,95,.09)}.nightMode code{background:rgba(143,179,224,.18)}';

const CLOZE_RE = /\{\{(?:c(\d+)::)?((?:(?!\}\})[\s\S])+?)\}\}/gi;
const EXPLICIT_CLOZE_RE = /\{\{c(\d+)::/gi;
const INLINE_TAG_RE = /(?:^|\s)#([\p{L}\p{N}_][\p{L}\p{N}_:-]{0,59})(?=\s|$)/gu;
const CURRENCY_PROSE_RE = /^\d+(?:[.,]\d+)?\s+\p{L}+/u;
const MATH_SYMBOL_RE = /[\\_^[\]{}=<>+\-*/()]/;
const HEADER_WORD_RE =
  /^(front|back|fronte|retro|question|answer|domanda|risposta|term|definition|termine|definizione|text|extra|tags?)$/;

/** SHA-1 sincrono puro TypeScript (conforme FIPS 180-4) usato per csum Anki, deckId e guid. */
export function sha1Bytes(input: Uint8Array): Uint8Array {
  const len = input.length;
  const bitLen = BigInt(len) * 8n;
  const padLen = ((len + 9 + 63) & ~63);
  const msg = new Uint8Array(padLen);
  msg.set(input, 0);
  msg[len] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(padLen - 8, Number((bitLen >> 32n) & 0xffffffffn), false);
  view.setUint32(padLen - 4, Number(bitLen & 0xffffffffn), false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Int32Array(80);

  for (let offset = 0; offset < padLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getInt32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i += 1) {
      const t = w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!;
      w[i] = (t << 1) | (t >>> 31);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i += 1) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (((a << 5) | (a >>> 27)) + f + e + k + w[i]!) | 0;
      e = d;
      d = c;
      c = (b << 30) | (b >>> 2);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0 >>> 0, false);
  outView.setUint32(4, h1 >>> 0, false);
  outView.setUint32(8, h2 >>> 0, false);
  outView.setUint32(12, h3 >>> 0, false);
  outView.setUint32(16, h4 >>> 0, false);
  return out;
}

export function ankiFieldChecksum(plainSortField: string): bigint {
  const hash = sha1Bytes(utf8.encode(plainSortField));
  const u32 =
    ((hash[0]! << 24) | (hash[1]! << 16) | (hash[2]! << 8) | hash[3]!) >>> 0;
  return BigInt(u32);
}

export function deterministicGuid(seed: string): string {
  let out = '';
  const bytes = sha1Bytes(utf8.encode(seed));
  for (let i = 0; i < 10; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function sanitizeDeckName(raw: string, fallback = 'Ancora Study'): string {
  const cleaned = raw
    .replace(/[\r\n\t\u0000]+/g, ' ')
    .replace(/"/g, '')
    .split('::')
    .map((seg) => seg.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('::')
    .slice(0, 120);
  return cleaned || fallback;
}

export function deterministicDeckId(deckName: string): bigint {
  if (deckName.toLowerCase() === 'default') return 1n;
  const hash = sha1Bytes(utf8.encode('ancora-conv-deck:' + deckName));
  let val = 0n;
  for (let i = 0; i < 6; i += 1) {
    val = (val << 8n) | BigInt(hash[i]!);
  }
  return 1000000000000n + (val % 8000000000000n);
}

export function sanitizeAnkiTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_:-]/gu, '')
    .slice(0, 60);
}

function parseTagsList(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const token of raw.split(/[\s,]+/)) {
    const clean = sanitizeAnkiTag(token);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeClozeSyntax(raw: string): string {
  let autoIndex = 1;
  return raw.replace(CLOZE_RE, (_m, explicitNum: string | undefined, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed) return _m;
    let num: number;
    if (explicitNum) {
      const parsed = Number.parseInt(explicitNum, 10);
      num = Number.isFinite(parsed) ? Math.max(1, Math.min(100, parsed)) : 1;
      autoIndex = Math.max(autoIndex, Math.min(100, num + 1));
    } else {
      num = Math.min(100, autoIndex);
      autoIndex = Math.min(100, autoIndex + 1);
    }
    return `{{c${num}::${trimmed}}}`;
  });
}

export function extractClozeOrdinals(normalized: string): number[] {
  const set = new Set<number>();
  EXPLICIT_CLOZE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EXPLICIT_CLOZE_RE.exec(normalized)) !== null) {
    const num = Number.parseInt(match[1] ?? '0', 10);
    if (num >= 1 && num <= 100) set.add(num - 1);
  }
  return Array.from(set).sort((a, b) => a - b);
}

function looksLikeCurrencyProse(expr: string): boolean {
  return CURRENCY_PROSE_RE.test(expr.trim()) && !MATH_SYMBOL_RE.test(expr);
}

/**
 * Pipeline sicura anti-corruzione:
 * 1) escapeHtml (protegge <, >, &, " prima di MathJax e Markdown)
 * 2) isola in placeholder `code`, $$display$$ e $inline$ (con guardia valuta)
 * 3) applica **bold** e *italic* solo sul testo protetto
 * 4) ripristina i placeholder e trasforma \n in <br>
 */
export function formatCardHtml(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return '';

  const tokens: string[] = [];
  const stash = (html: string): string => {
    const id = tokens.length;
    tokens.push(html);
    return `\uE000T${id}\uE001`;
  };

  let s = escapeHtml(normalized);

  // 1. Codice inline `...`
  s = s.replace(/`([^`\n]+?)`/g, (_m, inner: string) => stash(`<code>${inner}</code>`));
  // 2. MathJax display $$...$$
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => stash(`\\[${expr}\\]`));
  // 3. MathJax inline $...$ (con guardia valuta)
  s = s.replace(/(?<!\\)(?<!\$)\$([^$\n]+?)\$(?!\$)/g, (full, expr: string) => {
    if (looksLikeCurrencyProse(expr)) return full;
    return stash(`\\(${expr}\\)`);
  });

  // 4. Grassetto e corsivo Markdown solo fuori da code/math
  s = s.replace(/\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?!\*)/g, '$1<em>$2</em>');

  // 5. Ripristina placeholder
  s = s.replace(/\uE000T(\d+)\uE001/g, (_m, idx: string) => tokens[Number(idx)] ?? '');

  return s.replace(/\n/g, '<br>');
}

function splitOutsideClozeDoubleColon(line: string): [string, string] | null {
  let depth = 0;
  for (let i = 0; i < line.length - 3; i += 1) {
    if (line[i] === '{' && line[i + 1] === '{') {
      depth += 1;
      i += 1;
      continue;
    }
    if (line[i] === '}' && line[i + 1] === '}' && depth > 0) {
      depth -= 1;
      i += 1;
      continue;
    }
    if (depth === 0 && /\s/.test(line[i]!) && line[i + 1] === ':' && line[i + 2] === ':' && /\s/.test(line[i + 3]!)) {
      const left = line.slice(0, i).trim();
      const right = line.slice(i + 3).trim();
      if (left && right) return [left, right];
    }
  }
  return null;
}

function extractInlineTags(text: string): { cleanText: string; tags: string[] } {
  const found: string[] = [];
  const cleanText = text
    .replace(INLINE_TAG_RE, (_m, tag: string) => {
      const clean = sanitizeAnkiTag(tag);
      if (clean) found.push(clean);
      return ' ';
    })
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { cleanText, tags: found };
}

function mergeTags(globalTags: readonly string[], extra: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of [...globalTags, ...extra]) {
    const clean = sanitizeAnkiTag(t);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
}

function buildParsedCard(
  rawFront: string,
  rawBack: string,
  rowTags: readonly string[],
  globalTags: readonly string[]
): ParsedCardItem | null {
  const frontTrim = rawFront.trim();
  const backTrim = rawBack.trim();
  if (!frontTrim) return null;

  const clozeFront = normalizeClozeSyntax(frontTrim);
  const clozeOrds = extractClozeOrdinals(clozeFront);
  const tags = mergeTags(globalTags, rowTags);

  if (clozeOrds.length > 0) {
    const frontHtml = formatCardHtml(clozeFront);
    const backHtml = formatCardHtml(backTrim);
    return {
      kind: 'cloze',
      frontPlain: clozeFront,
      backPlain: backTrim,
      frontHtml,
      backHtml,
      sortField: stripHtml(frontHtml),
      clozeOrdinals: clozeOrds,
      tags,
    };
  }

  if (!backTrim) return null;
  const frontHtml = formatCardHtml(frontTrim);
  const backHtml = formatCardHtml(backTrim);
  return {
    kind: 'basic',
    frontPlain: frontTrim,
    backPlain: backTrim,
    frontHtml,
    backHtml,
    sortField: stripHtml(frontHtml),
    clozeOrdinals: [0],
    tags,
  };
}

/** Parser CSV/TSV RFC 4180 con gestione virgolette, escape "" e newline interni. */
export function parseDelimitedRows(raw: string, delimiter: ',' | ';' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i += 1;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
      i += 1;
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }

  row.push(field);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

function detectCsvStructure(normalized: string): { delimiter: ',' | ';' | '\t'; strong: boolean } {
  const candidates: Array<',' | ';' | '\t'> = ['\t', ';', ','];
  const sample = normalized.split('\n').slice(0, 25).join('\n');
  let best: ',' | ';' | '\t' = ',';
  let bestScore = -1;
  let strong = false;

  for (const delim of candidates) {
    const rows = parseDelimitedRows(sample, delim);
    if (rows.length === 0) continue;
    const multiColRows = rows.filter((r) => r.length >= 2);
    if (multiColRows.length === 0) continue;
    const firstCols = multiColRows[0]!.length;
    const consistent = multiColRows.filter((r) => r.length === firstCols).length;
    const allConsistent = multiColRows.length === rows.length && consistent === rows.length;
    const hasHeader = isLikelyHeaderRow(rows[0]!);
    const score =
      consistent * 10 +
      multiColRows.length * 2 +
      (firstCols <= 4 ? 5 : 0) +
      (hasHeader ? 20 : 0) +
      (delim !== ',' ? 4 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = delim;
      strong =
        hasHeader ||
        (allConsistent && rows.length >= 2 && firstCols >= 2 && firstCols <= 5) ||
        (delim !== ',' && allConsistent && firstCols >= 2);
    }
  }
  return { delimiter: best, strong };
}

function looksLikeMarkdown(normalized: string): boolean {
  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  let strongMdHits = 0;
  let clozeHits = 0;
  for (const line of lines.slice(0, 30)) {
    if (
      splitOutsideClozeDoubleColon(line) !== null ||
      /^(?:Q|D|A|R)\s*:\s*\S/i.test(line) ||
      /^#{1,3}\s+\S/.test(line)
    ) {
      strongMdHits += 1;
    } else if (/\{\{(?:c\d+::)?(?:(?!\}\})[\s\S])+?\}\}/.test(line)) {
      clozeHits += 1;
    }
  }
  if (strongMdHits > 0) return true;
  if (detectCsvStructure(normalized).strong) return false;
  return clozeHits > 0;
}

function parseMarkdownInput(
  normalized: string,
  globalTags: readonly string[]
): { cards: ParsedCardItem[]; skipped: number; truncated: boolean } {
  const cards: ParsedCardItem[] = [];
  let skipped = 0;
  let truncated = false;

  const pushCard = (frontRaw: string, backRaw: string, extraTags: string[]) => {
    const item = buildParsedCard(frontRaw, backRaw, extraTags, globalTags);
    if (!item) {
      skipped += 1;
      return;
    }
    if (cards.length >= MAX_NOTES_PER_EXPORT) {
      truncated = true;
      return;
    }
    cards.push(item);
  };

  const lines = normalized.split('\n');
  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Heading (# / ## / ###) + corpo successivo fino al prossimo heading o blocco vuoto separato
    const headingMatch = /^#{1,3}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const q = headingMatch[1]!.trim();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const nextTrim = lines[i]!.trim();
        if (/^#{1,3}\s+/.test(nextTrim)) break;
        if (!nextTrim && bodyLines.length > 0) {
          i += 1;
          break;
        }
        if (nextTrim) bodyLines.push(lines[i]!.trimEnd());
        i += 1;
      }
      const { cleanText, tags } = extractInlineTags(bodyLines.join('\n'));
      pushCard(q, cleanText, tags);
      continue;
    }

    // 2. Blocco Q: / A: oppure D: / R:
    const qaStart = /^(?:Q|D)\s*:\s*(.*)$/i.exec(trimmed);
    if (qaStart) {
      const qParts: string[] = [qaStart[1]!.trim()];
      const aParts: string[] = [];
      let inAnswer = false;
      i += 1;
      while (i < lines.length) {
        const cur = lines[i]!.trim();
        if (!cur) {
          i += 1;
          break;
        }
        if (/^(?:Q|D)\s*:/i.test(cur)) break;
        const ansMatch = /^(?:A|R)\s*:\s*(.*)$/i.exec(cur);
        if (ansMatch) {
          inAnswer = true;
          if (ansMatch[1]!.trim()) aParts.push(ansMatch[1]!.trim());
        } else if (inAnswer) {
          aParts.push(cur);
        } else {
          qParts.push(cur);
        }
        i += 1;
      }
      const qText = qParts.filter(Boolean).join('\n');
      const { cleanText: aText, tags } = extractInlineTags(aParts.join('\n'));
      pushCard(qText, aText, tags);
      continue;
    }

    // 3. Sintassi riga singola Fronte :: Retro (fuori da {{...}})
    const strippedBullet = trimmed.replace(/^[-*]\s+/, '');
    const splitPair = splitOutsideClozeDoubleColon(strippedBullet);
    if (splitPair) {
      const { cleanText: backClean, tags } = extractInlineTags(splitPair[1]);
      pushCard(splitPair[0], backClean, tags);
      i += 1;
      continue;
    }

    // 4. Riga Cloze pura {{c1::...}} o {{...}} (eventuale nota Extra dopo " // " o " | ")
    if (/\{\{(?:c\d+::)?(?:(?!\}\})[\s\S])+?\}\}/.test(strippedBullet)) {
      const { cleanText, tags } = extractInlineTags(strippedBullet);
      pushCard(cleanText, '', tags);
      i += 1;
      continue;
    }

    skipped += 1;
    i += 1;
  }

  return { cards, skipped, truncated };
}

function isLikelyHeaderRow(row: readonly string[]): boolean {
  const norm = row.map((c) => c.trim().toLowerCase());
  const matches = norm.filter((c) => HEADER_WORD_RE.test(c)).length;
  return matches >= 2 || (norm.length === 1 && HEADER_WORD_RE.test(norm[0] ?? ''));
}

export function parseFlashcardsInput(
  rawText: string,
  options: ParseFlashcardsOptions
): ParseFlashcardsResult {
  const cleanRaw = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const globalTags = parseTagsList(options.globalTagsRaw);
  const detectedMode: 'markdown' | 'csv' =
    options.mode === 'auto'
      ? looksLikeMarkdown(cleanRaw)
        ? 'markdown'
        : 'csv'
      : options.mode;

  let cards: ParsedCardItem[] = [];
  let skippedCount = 0;
  let truncatedByLimit = false;
  let extraColumnsIgnored = 0;
  let detectedDelimiter: ',' | ';' | '\t' | null = null;

  if (detectedMode === 'markdown') {
    const md = parseMarkdownInput(cleanRaw, globalTags);
    cards = md.cards;
    skippedCount = md.skipped;
    truncatedByLimit = md.truncated;
  } else {
    const delim =
      options.csvDelimiter === 'auto'
        ? detectCsvStructure(cleanRaw).delimiter
        : options.csvDelimiter;
    detectedDelimiter = delim;
    const rows = parseDelimitedRows(cleanRaw, delim);
    const startIdx = rows.length > 1 && options.hasHeader ? 1 : 0;

    for (let r = startIdx; r < rows.length; r += 1) {
      const cols = rows[r]!;
      if (cols.length > 3) extraColumnsIgnored += 1;
      const front = cols[0] ?? '';
      const back = cols[1] ?? '';
      const rowTags = cols[2] ? parseTagsList(cols[2]) : [];
      const item = buildParsedCard(front, back, rowTags, globalTags);
      if (!item) {
        skippedCount += 1;
        continue;
      }
      if (cards.length >= MAX_NOTES_PER_EXPORT) {
        truncatedByLimit = true;
        continue;
      }
      cards.push(item);
    }
  }

  let totalAnkiCards = 0;
  let basicCount = 0;
  let clozeCount = 0;
  for (const c of cards) {
    totalAnkiCards += c.clozeOrdinals.length;
    if (c.kind === 'cloze') clozeCount += 1;
    else basicCount += 1;
  }

  return {
    detectedMode,
    detectedDelimiter,
    cards,
    totalAnkiCards,
    basicCount,
    clozeCount,
    skippedCount,
    truncatedByLimit,
    extraColumnsIgnored,
  };
}

function buildModelsJson(deckId: number, nowSec: number): string {
  const latexPre =
    '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n';
  const field = (name: string, ord: number) => ({
    name,
    ord,
    sticky: false,
    rtl: false,
    font: 'Arial',
    size: 18,
    media: [],
  });
  const makeModel = (
    id: number,
    name: string,
    type: number,
    tName: string,
    qfmt: string,
    afmt: string,
    fNames: [string, string]
  ) => ({
    id,
    name,
    type,
    mod: nowSec,
    usn: -1,
    sortf: 0,
    did: deckId,
    tmpls: [{ name: tName, ord: 0, qfmt, afmt, bqfmt: '', bafmt: '', did: null, bfont: '', bsize: 0 }],
    flds: [field(fNames[0], 0), field(fNames[1], 1)],
    css: ANKI_CSS,
    latexPre,
    latexPost: '\\end{document}',
    latexsvg: false,
    req: [[0, 'any', [0]]],
    tags: [],
    vers: [],
  });

  return JSON.stringify({
    [String(MODEL_ID_CONVERTER_BASIC)]: makeModel(
      MODEL_ID_CONVERTER_BASIC,
      'Ancora Converter Basic',
      0,
      'Card 1',
      '{{Front}}',
      '{{FrontSide}}<hr id="answer">{{Back}}',
      ['Front', 'Back']
    ),
    [String(MODEL_ID_CONVERTER_CLOZE)]: makeModel(
      MODEL_ID_CONVERTER_CLOZE,
      'Ancora Converter Cloze',
      1,
      'Cloze',
      '{{cloze:Text}}',
      '{{cloze:Text}}<hr id="answer">{{Extra}}',
      ['Text', 'Extra']
    ),
  });
}

function buildDecksJson(deckId: number, deckName: string, nowSec: number): string {
  const singleDeck = (id: number, name: string, mod: number) => ({
    id,
    name,
    mod,
    usn: -1,
    lrnToday: [0, 0],
    revToday: [0, 0],
    newToday: [0, 0],
    timeToday: [0, 0],
    collapsed: false,
    browserCollapsed: false,
    desc: 'Generated locally with Ancora Study (https://ancora.study)',
    dyn: 0,
    conf: 1,
    extendNew: 0,
    extendRev: 0,
  });

  const decks: Record<string, unknown> = {
    '1': singleDeck(1, 'Default', deckId === 1 ? nowSec : 0),
  };
  if (deckId !== 1) {
    decks[String(deckId)] = singleDeck(deckId, deckName, nowSec);
  }
  return JSON.stringify(decks);
}

function buildDconfJson(): string {
  return JSON.stringify({
    '1': {
      id: 1,
      name: 'Default',
      mod: 0,
      usn: 0,
      maxTaken: 60,
      autoplay: true,
      timer: 0,
      replayq: true,
      new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
      rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
      lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
    },
  });
}

function buildConfJson(deckId: number): string {
  return JSON.stringify({
    activeDecks: [deckId],
    curDeck: deckId,
    newSpread: 0,
    collapseTime: 1200,
    timeLim: 0,
    estTimes: true,
    dueCounts: true,
    curModel: MODEL_ID_CONVERTER_BASIC,
    nextPos: 1,
    sortType: 'noteFld',
    sortBackwards: false,
    addToCur: true,
    dayLearnFirst: false,
  });
}

export function buildAnkiApkg(
  cards: readonly ParsedCardItem[],
  rawDeckName: string,
  nowMs: number = Date.now()
): Uint8Array {
  if (cards.length === 0) {
    throw new Error('No cards to export');
  }
  const deckName = sanitizeDeckName(rawDeckName);
  const deckIdBig = deterministicDeckId(deckName);
  const deckIdNum = Number(deckIdBig);
  const nowSec = Math.floor(nowMs / 1000);
  const nowMsBig = BigInt(nowMs);
  const nowSecBig = BigInt(nowSec);

  const colRows: SqliteTableRow[] = [
    {
      rowid: 1n,
      values: [
        null, // id (INTEGER PRIMARY KEY -> rowid)
        nowSecBig,
        nowMsBig,
        nowMsBig,
        11n,
        0n,
        0n,
        0n,
        buildConfJson(deckIdNum),
        buildModelsJson(deckIdNum, nowSec),
        buildDecksJson(deckIdNum, deckName, nowSec),
        buildDconfJson(),
        '{}',
      ],
    },
  ];

  const noteRows: SqliteTableRow[] = [];
  const cardRows: SqliteTableRow[] = [];
  const ixNotesUsn: Array<readonly bigint[]> = [];
  const ixNotesCsum: Array<readonly bigint[]> = [];
  const ixCardsUsn: Array<readonly bigint[]> = [];
  const ixCardsNid: Array<readonly bigint[]> = [];
  const ixCardsSched: Array<readonly bigint[]> = [];

  let nextNoteId = nowMsBig;
  let nextCardId = nowMsBig + 100000n;
  let dueOrder = 1n;
  const dupCounter = new Map<string, number>();

  for (const item of cards) {
    const noteId = nextNoteId++;
    const mid = BigInt(item.kind === 'cloze' ? MODEL_ID_CONVERTER_CLOZE : MODEL_ID_CONVERTER_BASIC);
    const flds = `${item.frontHtml}${FIELD_SEP}${item.backHtml}`;
    const dupKey = `${deckName}\0${item.kind}\0${flds}`;
    const occ = dupCounter.get(dupKey) ?? 0;
    dupCounter.set(dupKey, occ + 1);
    const guid = deterministicGuid(`${dupKey}\0#${occ}`);
    const tagsField = item.tags.length > 0 ? ` ${item.tags.join(' ')} ` : '';
    const csum = ankiFieldChecksum(item.sortField);

    noteRows.push({
      rowid: noteId,
      values: [null, guid, mid, nowSecBig, -1n, tagsField, flds, item.sortField, csum, 0n, ''],
    });
    ixNotesUsn.push([-1n, noteId]);
    ixNotesCsum.push([csum, noteId]);

    for (const ord of item.clozeOrdinals) {
      const cardId = nextCardId++;
      const due = dueOrder++;
      cardRows.push({
        rowid: cardId,
        values: [
          null,
          noteId,
          deckIdBig,
          BigInt(ord),
          nowSecBig,
          -1n,
          0n,
          0n,
          due,
          0n,
          0n,
          0n,
          0n,
          0n,
          0n,
          0n,
          0n,
          '{}',
        ],
      });
      ixCardsUsn.push([-1n, cardId]);
      ixCardsNid.push([noteId, cardId]);
      ixCardsSched.push([deckIdBig, 0n, due, cardId]);
    }
  }

  const tables: SqliteTableSpec[] = [
    {
      name: 'col',
      sql: 'CREATE TABLE col (id integer primary key,crt integer not null,mod integer not null,scm integer not null,ver integer not null,dty integer not null,usn integer not null,ls integer not null,conf text not null,models text not null,decks text not null,dconf text not null,tags text not null)',
      rows: colRows,
    },
    {
      name: 'notes',
      sql: 'CREATE TABLE notes (id integer primary key,guid text not null,mid integer not null,mod integer not null,usn integer not null,tags text not null,flds text not null,sfld text not null,csum integer not null,flags integer not null,data text not null)',
      rows: noteRows,
    },
    {
      name: 'cards',
      sql: 'CREATE TABLE cards (id integer primary key,nid integer not null,did integer not null,ord integer not null,mod integer not null,usn integer not null,type integer not null,queue integer not null,due integer not null,ivl integer not null,factor integer not null,reps integer not null,lapses integer not null,left integer not null,odue integer not null,odid integer not null,flags integer not null,data text not null)',
      rows: cardRows,
    },
    {
      name: 'revlog',
      sql: 'CREATE TABLE revlog (id integer primary key,cid integer not null,usn integer not null,ease integer not null,ivl integer not null,lastIvl integer not null,factor integer not null,time integer not null,type integer not null)',
      rows: [],
    },
    {
      name: 'graves',
      sql: 'CREATE TABLE graves (usn integer not null,oid integer not null,type integer not null)',
      rows: [],
    },
  ];

  const indexes: SqliteIndexSpec[] = [
    { name: 'ix_notes_usn', tableName: 'notes', sql: 'CREATE INDEX ix_notes_usn ON notes (usn)', entries: ixNotesUsn },
    { name: 'ix_cards_usn', tableName: 'cards', sql: 'CREATE INDEX ix_cards_usn ON cards (usn)', entries: ixCardsUsn },
    { name: 'ix_revlog_usn', tableName: 'revlog', sql: 'CREATE INDEX ix_revlog_usn ON revlog (usn)', entries: [] },
    { name: 'ix_cards_nid', tableName: 'cards', sql: 'CREATE INDEX ix_cards_nid ON cards (nid)', entries: ixCardsNid },
    { name: 'ix_cards_sched', tableName: 'cards', sql: 'CREATE INDEX ix_cards_sched ON cards (did, queue, due)', entries: ixCardsSched },
    { name: 'ix_revlog_cid', tableName: 'revlog', sql: 'CREATE INDEX ix_revlog_cid ON revlog (cid)', entries: [] },
    { name: 'ix_notes_csum', tableName: 'notes', sql: 'CREATE INDEX ix_notes_csum ON notes (csum)', entries: ixNotesCsum },
  ];

  const sqliteBytes = buildSqliteDatabase(tables, indexes);
  return buildZipArchive(
    [
      { name: 'collection.anki2', data: sqliteBytes },
      { name: 'media', data: utf8.encode('{}') },
    ],
    nowMs
  );
}

function sanitizeTsvCell(v: string): string {
  return v.replace(/\t/g, ' ').replace(/\r\n/g, '<br>').replace(/[\r\n]/g, ' ').trim();
}

/** Esportazione .tsv a 5 colonne compatibile con Anki 2.1.54+ (#tags column:5). */
export function buildAnkiTsv(cards: readonly ParsedCardItem[], rawDeckName: string): string {
  const deck = sanitizeTsvCell(sanitizeDeckName(rawDeckName));
  const lines = [
    '#separator:tab',
    '#html:true',
    '#notetype column:1',
    '#deck column:2',
    '#tags column:5',
  ];
  for (const c of cards) {
    const noteType = c.kind === 'cloze' ? 'Cloze' : 'Basic';
    lines.push(
      [
        noteType,
        deck,
        sanitizeTsvCell(c.frontHtml),
        sanitizeTsvCell(c.backHtml),
        sanitizeTsvCell(c.tags.join(' ')),
      ].join('\t')
    );
  }
  return `${lines.join('\n')}\n`;
}

export function buildSafeFilename(rawDeckName: string, ext: 'apkg' | 'tsv'): string {
  const slug = rawDeckName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'ancora-anki-deck'}.${ext}`;
}
