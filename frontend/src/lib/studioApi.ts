import type { AiRequestProvider } from './aiApi';
import type { HighlightLocator } from './annotationsApi';
import { apiFetch } from './api';

/**
 * Client API e utilità per il Workspace Studio AI delimitato per range (F-101..F-106, NF-46):
 * - Riassunto strutturato con citazioni cliccabili (`summary`)
 * - Mappa concettuale interattiva nativa (`mindmap`)
 * - Mini-quiz interattivo (`quiz`)
 * - Mazzo di flashcard proposte (`flashcards`, F-46)
 */

export const MAX_STUDIO_RANGE_PAGES = 25;
export const MAX_STUDIO_RANGE_MEDIA_SECONDS = 1800; // 30 minuti
export const MAX_STUDIO_RANGE_WORDS = 15_000;

export type StudioToolKind = 'summary' | 'mindmap' | 'quiz' | 'flashcards';
export type StudioArtifactKind = 'summary' | 'mindmap' | 'quiz';
export type StudioRangeMode =
  | 'page'
  | 'range'
  | 'chapter'
  | 'highlights'
  | 'selection'
  | 'project_sources'
  | 'project_highlights';

export interface SummaryKeyPoint {
  heading: string;
  detail: string;
  citation: string;
}

export interface SummaryTerm {
  term: string;
  definition: string;
  citation: string;
}

export interface SummaryPayload {
  title: string;
  overview: string;
  keyPoints: SummaryKeyPoint[];
  keyTerms: SummaryTerm[];
}

export interface MindMapChildNode {
  id: string;
  label: string;
  detail: string;
  citation: string;
}

export interface MindMapBranch {
  id: string;
  label: string;
  summary: string;
  citation: string;
  children: MindMapChildNode[];
}

export interface MindMapPayload {
  rootLabel: string;
  branches: MindMapBranch[];
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  citation: string;
}

export interface QuizPayload {
  title: string;
  questions: QuizQuestion[];
}

export interface StudioArtifactItem {
  id: string;
  documentId: string | null;
  projectId?: string | null;
  sourceDocumentIds?: string[] | null;
  kind: StudioArtifactKind;
  title: string;
  rangeMode: StudioRangeMode;
  rangeLabel: string;
  rangeStart: number | null;
  rangeEnd: number | null;
  payload: SummaryPayload | MindMapPayload | QuizPayload;
  provider: string;
  model: string;
  wordCount: number;
  inputTokens: number;
  outputTokens: number;
  createdAt: string;
}

export interface StudioProposedCard {
  type: 'qa' | 'cloze';
  front: string;
  back: string;
  citation: string;
  sourceDocumentId?: string | null;
}

export type SummaryStyleOption = 'essentials' | 'deep' | 'formulas';
export type MindmapDepthOption = 'overview' | 'detailed';
export type CardFormatOption = 'mixed' | 'qa' | 'cloze';
export type QuizDifficultyOption = 'recall' | 'exam';

export interface StudioToolOptions {
  summaryStyle?: SummaryStyleOption;
  mindmapDepth?: MindmapDepthOption;
  cardCount?: number;
  cardFormat?: CardFormatOption;
  questionCount?: number;
  quizDifficulty?: QuizDifficultyOption;
  focusPrompt?: string;
}

export interface StudioGenerateRequestPayload {
  kind: StudioToolKind;
  rangeMode: StudioRangeMode;
  rangeLabel: string;
  rangeStart?: number | null;
  rangeEnd?: number | null;
  rangeText: string;
  responseLanguage?: string;
  provider?: AiRequestProvider;
  model?: string;
  options?: StudioToolOptions;
}

export interface StudioGenerateResponseDto {
  kind: StudioToolKind;
  artifact: StudioArtifactItem | null;
  proposedCards: StudioProposedCard[];
  provider: string;
  model: string;
  responseLanguage: string;
  wordCount: number;
  inputTokens: number;
  outputTokens: number;
}

export async function fetchStudioArtifactsApi(documentId: string): Promise<StudioArtifactItem[]> {
  const res = await apiFetch<StudioArtifactItem[] | { items?: StudioArtifactItem[] }>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/studio/artifacts`
  );
  if (Array.isArray(res)) {
    return res;
  }
  return Array.isArray(res?.items) ? res.items : [];
}

export function generateStudioArtifactApi(
  documentId: string,
  payload: StudioGenerateRequestPayload,
  signal?: AbortSignal
): Promise<StudioGenerateResponseDto> {
  return apiFetch<StudioGenerateResponseDto>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/studio/generate`,
    {
      method: 'POST',
      json: payload,
      signal,
    }
  );
}

export function deleteStudioArtifactApi(documentId: string, artifactId: string): Promise<void> {
  return apiFetch<void>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/studio/artifacts/${encodeURIComponent(artifactId)}`,
    { method: 'DELETE' }
  );
}

export function countStudioWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

export function estimateStudioCostUsd(
  wordCount: number,
  provider: AiRequestProvider | null,
  model: string
): string {
  if (wordCount <= 0) {
    return '0.000';
  }
  const low = model.toLowerCase();
  let inPerM = 2.5;
  let outPerM = 10.0;
  if (low.includes('mini') || low.includes('flash')) {
    inPerM = 0.15;
    outPerM = 0.6;
  } else if (low.includes('haiku')) {
    inPerM = 0.8;
    outPerM = 4.0;
  } else if (provider === 'anthropic' || low.includes('sonnet') || low.includes('claude')) {
    inPerM = 3.0;
    outPerM = 15.0;
  }
  const inTokens = Math.ceil(wordCount * 1.45) + 220;
  const outTokens = 750;
  const usd = (inTokens * inPerM + outTokens * outPerM) / 1_000_000;
  return usd < 0.001 ? '<0.001' : usd.toFixed(3);
}

export type ParsedStudioCitation =
  | {
      kind: 'page';
      page: number;
      label: string;
      sourceIndex?: number;
      sourceTitle?: string;
      sourceDocumentId?: string;
    }
  | {
      kind: 'section';
      sectionIndex: number;
      label: string;
      sourceIndex?: number;
      sourceTitle?: string;
      sourceDocumentId?: string;
    }
  | {
      kind: 'media';
      seconds: number;
      label: string;
      sourceIndex?: number;
      sourceTitle?: string;
      sourceDocumentId?: string;
    };

function parseBareUnitCitation(unitRaw: string): ParsedStudioCitation | null {
  const clean = unitRaw.trim();
  const pageMatch = /^(?:p\.|pag\.|page)\s*(\d+)$/i.exec(clean);
  if (pageMatch?.[1]) {
    const p = Number.parseInt(pageMatch[1], 10);
    if (Number.isFinite(p) && p >= 1) {
      return { kind: 'page', page: p, label: `p. ${p}` };
    }
  }
  const secMatch = /^§\s*(\d+)$/i.exec(clean);
  if (secMatch?.[1]) {
    const s = Number.parseInt(secMatch[1], 10);
    if (Number.isFinite(s) && s >= 1) {
      return { kind: 'section', sectionIndex: s - 1, label: `§ ${s}` };
    }
  }
  const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(clean);
  if (timeMatch?.[1] && timeMatch[2]) {
    const a = Number.parseInt(timeMatch[1], 10);
    const b = Number.parseInt(timeMatch[2], 10);
    const c = timeMatch[3] ? Number.parseInt(timeMatch[3], 10) : null;
    const totalSec = c !== null ? a * 3600 + b * 60 + c : a * 60 + b;
    return { kind: 'media', seconds: totalSec, label: clean };
  }
  return null;
}

/**
 * Estrae il bersaglio di salto da una citazione testuale `[p. 14]`, `[§ 2]`, `[13:14]`
 * oppure multi-sorgente `[S1 · Cormen, p. 164]` / `[Cormen, p. 164]`.
 */
export function parseStudioCitation(
  raw: string | undefined | null,
  sources?: ReadonlyArray<{ documentId: string; title: string }>
): ParsedStudioCitation | null {
  if (!raw) {
    return null;
  }
  const clean = raw.trim().replace(/^\[|]$/g, '').trim();
  const direct = parseBareUnitCitation(clean);
  if (direct) {
    return direct;
  }

  const multiMatch =
    /^(?:S(\d+)\s*[·:-]?\s*)?(?:(.+?),\s*)?((?:p\.|pag\.|page|§)\s*\d+|\d{1,2}:\d{2}(?::\d{2})?)$/i.exec(
      clean
    );
  if (!multiMatch?.[3]) {
    return null;
  }
  const unitParsed = parseBareUnitCitation(multiMatch[3]);
  if (!unitParsed) {
    return null;
  }

  const sourceIndex = multiMatch[1] ? Number.parseInt(multiMatch[1], 10) : undefined;
  const rawTitle = multiMatch[2]?.trim() || undefined;
  let resolvedDocId: string | undefined;
  let resolvedTitle = rawTitle;

  if (sources && sources.length > 0) {
    if (sourceIndex !== undefined && sourceIndex >= 1 && sourceIndex <= sources.length) {
      const matched = sources[sourceIndex - 1];
      if (matched) {
        resolvedDocId = matched.documentId;
        resolvedTitle = resolvedTitle || matched.title;
      }
    } else if (rawTitle) {
      const low = rawTitle.toLowerCase();
      const matched = sources.find(
        (s) => s.title.toLowerCase().includes(low) || low.includes(s.title.toLowerCase())
      );
      if (matched) {
        resolvedDocId = matched.documentId;
        resolvedTitle = matched.title;
      }
    }
  }

  const shortTitle =
    resolvedTitle && resolvedTitle.length > 26
      ? `${resolvedTitle.slice(0, 26).trim()}…`
      : resolvedTitle;
  const prefixLabel = shortTitle ?? (sourceIndex !== undefined ? `S${sourceIndex}` : undefined);
  const fullLabel = prefixLabel ? `${prefixLabel} · ${unitParsed.label}` : unitParsed.label;

  return {
    ...unitParsed,
    label: fullLabel,
    ...(sourceIndex !== undefined ? { sourceIndex } : {}),
    ...(resolvedTitle ? { sourceTitle: resolvedTitle } : {}),
    ...(resolvedDocId ? { sourceDocumentId: resolvedDocId } : {}),
  };
}

export function formatMindMapAsMarkdown(payload: MindMapPayload, rangeLabel: string): string {
  const lines: string[] = [`# ${payload.rootLabel} (${rangeLabel})`, ''];
  for (const br of payload.branches ?? []) {
    const cit = br.citation ? ` ${br.citation}` : '';
    const sum = br.summary ? ` — ${br.summary}` : '';
    lines.push(`- **${br.label}**${sum}${cit}`);
    for (const ch of br.children ?? []) {
      const chCit = ch.citation ? ` ${ch.citation}` : '';
      const det = ch.detail ? `: ${ch.detail}` : '';
      lines.push(`  - ${ch.label}${det}${chCit}`);
    }
  }
  return lines.join('\n');
}

export function formatSummaryAsMarkdown(payload: SummaryPayload, rangeLabel: string): string {
  const lines: string[] = [`# ${payload.title} (${rangeLabel})`, '', payload.overview, ''];
  if (payload.keyPoints?.length) {
    lines.push('## Punti chiave');
    for (const kp of payload.keyPoints) {
      lines.push(`- **${kp.heading}**: ${kp.detail} ${kp.citation ?? ''}`.trim());
    }
    lines.push('');
  }
  if (payload.keyTerms?.length) {
    lines.push('## Glossario essenziale');
    for (const kt of payload.keyTerms) {
      lines.push(`- **${kt.term}** — ${kt.definition} ${kt.citation ?? ''}`.trim());
    }
  }
  return lines.join('\n');
}

export function formatCurrentUnitCitation(
  renderKind: 'pdf' | 'ebook' | 'media',
  currentUnit: number
): { bracketTag: string; shortLabel: string; target: ParsedStudioCitation } {
  if (renderKind === 'media') {
    const sec = Math.max(0, Math.floor(currentUnit));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    const label = `${mm}:${ss}`;
    return {
      bracketTag: `[${label}]`,
      shortLabel: label,
      target: { kind: 'media', seconds: sec, label },
    };
  }
  if (renderKind === 'ebook') {
    const secNum = Math.max(1, Math.round(currentUnit));
    const label = `§ ${secNum}`;
    return {
      bracketTag: `[${label}]`,
      shortLabel: label,
      target: { kind: 'section', sectionIndex: secNum - 1, label },
    };
  }
  const page = Math.max(1, Math.round(currentUnit));
  const label = `p. ${page}`;
  return {
    bracketTag: `[${label}]`,
    shortLabel: label,
    target: { kind: 'page', page, label },
  };
}

/**
 * Riconosce un riferimento contestuale `[p. 15]`, `[§ 3]` o `[12:30]` all'inizio o nel corpo
 * di una nota libera, restituendo il bersaglio cliccabile e il testo pulito per la lettura.
 */
export function extractNoteContextCitation(body: string): {
  citation: ParsedStudioCitation | null;
  cleanBody: string;
} {
  const trimmed = body ?? '';
  const leadingMatch = /^\[((?:p\.|pag\.|page|§)\s*\d+|\d{1,2}:\d{2}(?::\d{2})?)\]\s*/i.exec(
    trimmed
  );
  if (leadingMatch?.[1]) {
    const parsed = parseStudioCitation(leadingMatch[1]);
    if (parsed) {
      const rest = trimmed.slice(leadingMatch[0].length).trim();
      return {
        citation: parsed,
        cleanBody: rest || trimmed,
      };
    }
  }

  const inlineBracket = /\[((?:p\.|pag\.|page|§)\s*\d+|\d{1,2}:\d{2}(?::\d{2})?)\]/i.exec(trimmed);
  if (inlineBracket?.[1]) {
    const parsed = parseStudioCitation(inlineBracket[1]);
    if (parsed) {
      return { citation: parsed, cleanBody: trimmed };
    }
  }

  const headerRange = /\((?:Pag\.|p\.)\s*(\d+)(?:[–-]\d+)?\)/i.exec(trimmed);
  if (headerRange?.[1]) {
    const p = Number.parseInt(headerRange[1], 10);
    if (Number.isFinite(p) && p >= 1) {
      return {
        citation: { kind: 'page', page: p, label: `p. ${p}` },
        cleanBody: trimmed,
      };
    }
  }

  return { citation: null, cleanBody: trimmed };
}

export function doesLocatorMatchCurrentUnit(
  locator: HighlightLocator,
  renderKind: 'pdf' | 'ebook' | 'media',
  currentUnit: number
): boolean {
  if (renderKind === 'pdf' && locator.kind === 'pdf') {
    return locator.page === Math.max(1, Math.round(currentUnit));
  }
  if (renderKind === 'ebook' && locator.kind === 'ebook') {
    return (locator.section ?? 0) === Math.max(0, Math.round(currentUnit) - 1);
  }
  if (renderKind === 'media' && locator.kind === 'media') {
    const locSec = Math.floor(locator.start_ms / 1000);
    return Math.abs(locSec - currentUnit) <= 120;
  }
  return false;
}

export function doesCitationMatchCurrentUnit(
  citation: ParsedStudioCitation | null,
  renderKind: 'pdf' | 'ebook' | 'media',
  currentUnit: number
): boolean {
  if (!citation) {
    return false;
  }
  if (renderKind === 'pdf' && citation.kind === 'page') {
    return citation.page === Math.max(1, Math.round(currentUnit));
  }
  if (renderKind === 'ebook' && citation.kind === 'section') {
    return citation.sectionIndex === Math.max(0, Math.round(currentUnit) - 1);
  }
  if (renderKind === 'media' && citation.kind === 'media') {
    return Math.abs(citation.seconds - currentUnit) <= 120;
  }
  return false;
}
