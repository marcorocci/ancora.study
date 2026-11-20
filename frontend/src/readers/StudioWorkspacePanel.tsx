import {
  Check,
  ChevronDown,
  ChevronRight,
  FileDown,
  FileText,
  GitBranch,
  HelpCircle,
  Layers,
  Loader2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { useI18n } from '../i18n/I18nProvider';
import type { AiKeysListDto, AiProviderId } from '../lib/aiApi';
import { ApiError } from '../lib/api';
import {
  buildDocumentMarkdownExportUrl,
  describeHighlightLocation,
  HIGHLIGHT_SWATCHES,
  type HighlightColor,
  type HighlightItem,
  type NoteItem,
} from '../lib/annotationsApi';
import {
  countStudioWords,
  deleteStudioArtifactApi,
  estimateStudioCostUsd,
  fetchStudioArtifactsApi,
  formatSummaryAsMarkdown,
  generateStudioArtifactApi,
  MAX_STUDIO_RANGE_MEDIA_SECONDS,
  MAX_STUDIO_RANGE_PAGES,
  MAX_STUDIO_RANGE_WORDS,
  type MindMapPayload,
  type ParsedStudioCitation,
  parseStudioCitation,
  type QuizPayload,
  type StudioArtifactItem,
  type StudioProposedCard,
  type StudioRangeMode,
  type StudioToolKind,
  type SummaryPayload,
} from '../lib/studioApi';
import type { CardType } from '../lib/studyApi';
import { AiPanelContent } from './AiPanel';
import { StudioMindMap } from './StudioMindMap';

export type WorkspaceRightTab = 'ai' | 'notebook';

export interface ExternalRangePreset {
  token: string;
  mode: 'chapter' | 'range';
  start: number;
  end: number;
  chapterTitle?: string;
}

interface StudioWorkspacePanelProps {
  documentId: string;
  documentLanguage: string | null;
  renderKind: 'pdf' | 'ebook' | 'media';
  currentUnit: number;
  totalUnits: number;
  readerReadyTick?: number;
  chapterTitle: string;
  activeTab: WorkspaceRightTab;
  onChangeTab: (tab: WorkspaceRightTab) => void;
  externalRangePreset: ExternalRangePreset | null;
  selectedQuote: string | null;
  initialAction?: 'explain' | 'suggest_cards' | 'chapter_summary' | null;
  aiKeys: AiKeysListDto | null;
  defaultResponseLanguage: string;
  highlights: HighlightItem[];
  notes: NoteItem[];
  colorFilter: HighlightColor | 'all';
  onChangeColorFilter: (color: HighlightColor | 'all') => void;
  extractUnitRangeText: (fromUnit: number, toUnit: number) => Promise<string>;
  getActiveSectionText: () => string;
  onJumpCitation: (target: ParsedStudioCitation) => void;
  onJumpToHighlight: (hl: HighlightItem) => void;
  onSaveAsNote: (noteBody: string, attachToSelection: boolean) => Promise<void>;
  onConfirmCard: (type: CardType, front: string, back: string) => Promise<void>;
  onSaveStudioCard: (params: {
    type: CardType;
    front: string;
    back: string;
    citation: string;
  }) => Promise<void>;
  onAddFreeNote: (body: string) => Promise<void>;
  onUpdateFreeNote: (note: NoteItem, nextBody: string) => Promise<void>;
  onDeleteFreeNote: (noteId: string) => void;
  onUpdateHighlightNote: (hl: HighlightItem, nextNote: string) => Promise<void>;
  onDeleteHighlight: (highlightId: string) => void;
  onClose: () => void;
  hideCloseButton?: boolean;
}

const PROVIDER_NAMES: Record<AiProviderId, string> = {
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};

/**
 * Colonna destra unificata del Workspace di lettura (ADR 0002, F-100..F-107, NF-46):
 * - Tab `Studio AI`: selettore esplicito del range (mai l'intero libro), contatore parole/costo,
 *   generatori 1-clic (Riassunto, Mappa interattiva, Mazzo Carte, Mini-Quiz) + streaming selezione.
 * - Tab `Quaderno`: sottolineature con filtro colore e note modificabili inline senza popup.
 */
export function StudioWorkspacePanel({
  documentId,
  documentLanguage,
  renderKind,
  currentUnit,
  totalUnits,
  readerReadyTick = 0,
  chapterTitle,
  activeTab,
  onChangeTab,
  externalRangePreset,
  selectedQuote,
  initialAction,
  aiKeys,
  defaultResponseLanguage,
  highlights,
  notes,
  colorFilter,
  onChangeColorFilter,
  extractUnitRangeText,
  getActiveSectionText,
  onJumpCitation,
  onJumpToHighlight,
  onSaveAsNote,
  onConfirmCard,
  onSaveStudioCard,
  onAddFreeNote,
  onUpdateFreeNote,
  onDeleteFreeNote,
  onUpdateHighlightNote,
  onDeleteHighlight,
  onClose,
  hideCloseButton = false,
}: StudioWorkspacePanelProps) {
  const { t } = useI18n();
  const rangeFromId = useId();
  const rangeToId = useId();
  const freeNoteInputId = useId();

  const keyList = Array.isArray(aiKeys?.keys) ? aiKeys.keys : [];
  const hasAnyKey = keyList.length > 0;
  const activeProvider: AiProviderId | null =
    aiKeys?.defaultProvider ?? keyList[0]?.provider ?? null;
  const activeModel = aiKeys?.defaultModel ?? '';

  // --- Stato Selettore Range (F-101, NF-46) ---
  const [rangeMode, setRangeMode] = useState<StudioRangeMode>('page');
  const [rangeFrom, setRangeFrom] = useState<number>(() => Math.max(1, currentUnit));
  const [rangeTo, setRangeTo] = useState<number>(() => Math.max(1, currentUnit));
  const [chapterPresetTitle, setChapterPresetTitle] = useState<string | null>(null);
  const [extractedRangeText, setExtractedRangeText] = useState<string>('');
  const [extractingRange, setExtractingRange] = useState(false);

  // --- Stato Studio AI & Artefatti ---
  const [artifacts, setArtifacts] = useState<StudioArtifactItem[]>([]);
  const [expandedArtifactIds, setExpandedArtifactIds] = useState<Record<string, boolean>>({});
  const [generatingKind, setGeneratingKind] = useState<StudioToolKind | null>(null);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [proposedDeck, setProposedDeck] = useState<StudioProposedCard[]>([]);
  const [savedAllCount, setSavedAllCount] = useState<number | null>(null);
  const [summarySavedIds, setSummarySavedIds] = useState<Record<string, boolean>>({});

  // Stato risposte quiz per artifactId -> questionId -> optionIndex
  const [quizAnswers, setQuizAnswers] = useState<Record<string, Record<string, number>>>({});

  // --- Stato Quaderno Inline (F-107) ---
  const [freeNoteDraft, setFreeNoteDraft] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteBody, setEditingNoteBody] = useState('');
  const [editingHlId, setEditingHlId] = useState<string | null>(null);
  const [editingHlNote, setEditingHlNote] = useState('');

  // Applica eventuale range pre-impostato dall'indice dei capitoli (colonna sinistra)
  useEffect(() => {
    if (!externalRangePreset) {
      return;
    }
    setRangeMode(externalRangePreset.mode);
    setRangeFrom(externalRangePreset.start);
    setRangeTo(externalRangePreset.end);
    setChapterPresetTitle(externalRangePreset.chapterTitle ?? null);
  }, [externalRangePreset]);

  // Quando l'utente gira pagina in modalità "Pagina corrente", mantiene riallineati gli input di default
  useEffect(() => {
    if (rangeMode === 'page') {
      const safeUnit = renderKind === 'media' ? Math.floor(currentUnit / 60) : Math.max(1, currentUnit);
      setRangeFrom(safeUnit);
      setRangeTo(renderKind === 'media' ? safeUnit + 5 : safeUnit);
    }
  }, [currentUnit, rangeMode, renderKind]);

  // Caricamento iniziale non bloccante degli artefatti salvati (F-106, NF-26)
  useEffect(() => {
    if (!documentId) {
      return;
    }
    let cancelled = false;
    fetchStudioArtifactsApi(documentId)
      .then((items) => {
        if (cancelled) {
          return;
        }
        setArtifacts(items);
        if (items[0]) {
          setExpandedArtifactIds({ [items[0].id]: true });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  // Calcola etichetta e limiti numerici da inviare a StudioAiService
  const computedRangeMeta = useMemo(() => {
    if (rangeMode === 'highlights') {
      return {
        label: t('studio.modeHighlights', { count: highlights.length }),
        apiStart: null as number | null,
        apiEnd: null as number | null,
        guardrailError: null as string | null,
      };
    }

    if (renderKind === 'media') {
      if (rangeMode === 'page') {
        const startSec = Math.max(0, currentUnit - 60);
        const endSec = startSec + 300;
        const fmt = (s: number) =>
          `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
        return {
          label: `${fmt(startSec)}–${fmt(endSec)}`,
          apiStart: startSec,
          apiEnd: endSec,
          guardrailError: null,
        };
      }
      const startMin = Math.max(0, Math.round(rangeFrom));
      const endMin = Math.max(startMin, Math.round(rangeTo));
      const spanMin = endMin - startMin;
      const maxMinutes = Math.floor(MAX_STUDIO_RANGE_MEDIA_SECONDS / 60);
      return {
        label: `${startMin}:00–${endMin}:00`,
        apiStart: startMin * 60,
        apiEnd: endMin * 60,
        guardrailError: spanMin > maxMinutes ? t('studio.guardrailTooManyMinutes') : null,
      };
    }

    if (rangeMode === 'page') {
      const unitNum = Math.max(1, currentUnit);
      const label =
        renderKind === 'pdf'
          ? t('reader.searchPageResult', { page: unitNum })
          : `§ ${unitNum}`;
      const apiIdx = renderKind === 'ebook' ? unitNum - 1 : unitNum;
      return {
        label,
        apiStart: apiIdx,
        apiEnd: apiIdx,
        guardrailError: null,
      };
    }

    const safeStart = Math.max(1, Math.round(rangeFrom));
    const safeEnd = Math.max(safeStart, Math.round(rangeTo));
    const span = safeEnd - safeStart + 1;
    const baseLabel =
      renderKind === 'pdf'
        ? safeStart === safeEnd
          ? `Pag. ${safeStart}`
          : `Pag. ${safeStart}–${safeEnd}`
        : safeStart === safeEnd
          ? `§ ${safeStart}`
          : `§ ${safeStart}–${safeEnd}`;
    const fullLabel = chapterPresetTitle ? `${chapterPresetTitle} (${baseLabel})` : baseLabel;

    return {
      label: fullLabel,
      apiStart: renderKind === 'ebook' ? safeStart - 1 : safeStart,
      apiEnd: renderKind === 'ebook' ? safeEnd - 1 : safeEnd,
      guardrailError:
        span > MAX_STUDIO_RANGE_PAGES
          ? t('studio.guardrailTooManyPages', {
              max: MAX_STUDIO_RANGE_PAGES,
              span,
            })
          : null,
    };
  }, [chapterPresetTitle, currentUnit, highlights.length, rangeFrom, rangeMode, rangeTo, renderKind, t]);

  // Estrazione reattiva del testo del solo range selezionato (NF-46: mai l'intero libro!)
  useEffect(() => {
    if (activeTab !== 'ai') {
      return;
    }
    if (computedRangeMeta.guardrailError) {
      setExtractedRangeText('');
      setExtractingRange(false);
      return;
    }

    if (rangeMode === 'highlights') {
      const joined = highlights
        .map((hl) => {
          const loc = describeHighlightLocation(hl.locator, (p) => `p. ${p}`);
          const prefix = loc ? `[${loc}] ` : '';
          const noteSuffix = hl.note?.trim() ? ` (${hl.note.trim()})` : '';
          return `${prefix}${hl.quote}${noteSuffix}`;
        })
        .join('\n\n');
      setExtractedRangeText(joined);
      setExtractingRange(false);
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const runExtraction = (attempt: number) => {
      setExtractingRange(true);
      const startUnit =
        computedRangeMeta.apiStart ?? (renderKind === 'ebook' ? Math.max(0, currentUnit - 1) : 1);
      const endUnit = computedRangeMeta.apiEnd ?? startUnit;
      extractUnitRangeText(startUnit, endUnit)
        .then((txt) => {
          if (cancelled) {
            return;
          }
          if (txt.trim()) {
            setExtractedRangeText(txt);
            setExtractingRange(false);
            return;
          }
          const activeDom = getActiveSectionText();
          if (activeDom.trim()) {
            const marker =
              renderKind === 'pdf'
                ? `[p. ${Math.max(1, currentUnit)}] `
                : renderKind === 'ebook'
                  ? `[§ ${Math.max(1, currentUnit)}] `
                  : '[00:00] ';
            setExtractedRangeText(`${marker}${activeDom}`);
            setExtractingRange(false);
            return;
          }
          setExtractedRangeText('');
          if (attempt < 5 && (totalUnits === 0 || readerReadyTick === 0 || attempt < 2)) {
            retryTimer = setTimeout(() => runExtraction(attempt + 1), 300);
          } else {
            setExtractingRange(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setExtractedRangeText(getActiveSectionText());
            setExtractingRange(false);
          }
        });
    };

    const timer = setTimeout(() => runExtraction(0), 80);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
    };
  }, [
    activeTab,
    computedRangeMeta.apiEnd,
    computedRangeMeta.apiStart,
    computedRangeMeta.guardrailError,
    currentUnit,
    extractUnitRangeText,
    getActiveSectionText,
    highlights,
    rangeMode,
    readerReadyTick,
    renderKind,
    totalUnits,
  ]);

  const rangeWordCount = useMemo(
    () => countStudioWords(extractedRangeText),
    [extractedRangeText]
  );

  const wordGuardrailError =
    rangeWordCount > MAX_STUDIO_RANGE_WORDS
      ? t('studio.guardrailTooManyWords', {
          words: rangeWordCount,
          max: MAX_STUDIO_RANGE_WORDS,
        })
      : null;

  const activeGuardrailError = computedRangeMeta.guardrailError ?? wordGuardrailError;
  const estimatedCost = useMemo(
    () => estimateStudioCostUsd(rangeWordCount, activeProvider, activeModel),
    [activeModel, activeProvider, rangeWordCount]
  );

  const handleGenerateStudioTool = useCallback(
    async (kind: StudioToolKind) => {
      if (!hasAnyKey || !activeProvider || activeGuardrailError || rangeWordCount === 0) {
        return;
      }
      setStudioError(null);
      setSavedAllCount(null);
      setGeneratingKind(kind);

      try {
        const res = await generateStudioArtifactApi(documentId, {
          kind,
          rangeMode,
          rangeLabel: computedRangeMeta.label,
          rangeStart: computedRangeMeta.apiStart,
          rangeEnd: computedRangeMeta.apiEnd,
          rangeText: extractedRangeText,
          responseLanguage: defaultResponseLanguage || 'ui',
          provider: activeProvider,
          model: activeModel || undefined,
        });

        if (kind === 'flashcards') {
          setProposedDeck(res.proposedCards ?? []);
        } else if (res.artifact) {
          const created = res.artifact;
          setArtifacts((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
          setExpandedArtifactIds((prev) => ({ ...prev, [created.id]: true }));
        }
      } catch (err) {
        setStudioError(err instanceof ApiError ? err.message : t('states.errorDefault'));
      } finally {
        setGeneratingKind(null);
      }
    },
    [
      activeGuardrailError,
      activeModel,
      activeProvider,
      computedRangeMeta.apiEnd,
      computedRangeMeta.apiStart,
      computedRangeMeta.label,
      defaultResponseLanguage,
      documentId,
      extractedRangeText,
      hasAnyKey,
      rangeMode,
      rangeWordCount,
      t,
    ]
  );

  const handleDeleteArtifact = async (artifactId: string) => {
    setArtifacts((prev) => prev.filter((a) => a.id !== artifactId));
    try {
      await deleteStudioArtifactApi(documentId, artifactId);
    } catch {
      // Mantiene rimozione ottimistica
    }
  };

  const handleSaveAllProposedCards = async () => {
    if (proposedDeck.length === 0) {
      return;
    }
    const snapshot = [...proposedDeck];
    setProposedDeck([]);
    for (const card of snapshot) {
      await onSaveStudioCard({
        type: card.type === 'cloze' ? 'cloze' : 'qa',
        front: card.front,
        back: card.back,
        citation: card.citation,
      });
    }
    setSavedAllCount(snapshot.length);
  };

  const handleTurnQuizMistakesIntoCards = (quiz: QuizPayload, answers: Record<string, number>) => {
    const cardsFromMistakes: StudioProposedCard[] = [];
    for (const q of quiz.questions ?? []) {
      const chosen = answers[q.id];
      if (typeof chosen === 'number' && chosen !== q.correctIndex) {
        const rightAnswer = q.options[q.correctIndex] ?? '';
        cardsFromMistakes.push({
          type: 'qa',
          front: q.question,
          back: `${rightAnswer}${q.explanation ? ` — ${q.explanation}` : ''}`,
          citation: q.citation,
        });
      }
    }
    if (cardsFromMistakes.length > 0) {
      setProposedDeck((prev) => [...cardsFromMistakes, ...prev]);
      setSavedAllCount(null);
    }
  };

  const handleNotebookFreeNoteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = freeNoteDraft.trim();
    if (!trimmed) {
      return;
    }
    setFreeNoteDraft('');
    await onAddFreeNote(trimmed);
  };

  const filteredHighlights =
    colorFilter === 'all' ? highlights : highlights.filter((h) => h.color === colorFilter);
  const totalNotebookCount = highlights.length + notes.length;

  const currentModeLabel =
    renderKind === 'pdf'
      ? t('studio.modeCurrentPage')
      : renderKind === 'ebook'
        ? t('studio.modeCurrentSection')
        : t('studio.modeCurrentWindow');

  const fromFieldLabel =
    renderKind === 'pdf'
      ? t('studio.fromPageLabel')
      : renderKind === 'ebook'
        ? t('studio.fromSectionLabel')
        : t('studio.fromMinuteLabel');
  const toFieldLabel =
    renderKind === 'pdf'
      ? t('studio.toPageLabel')
      : renderKind === 'ebook'
        ? t('studio.toSectionLabel')
        : t('studio.toMinuteLabel');

  const toolDisabled =
    !hasAnyKey ||
    generatingKind !== null ||
    extractingRange ||
    Boolean(activeGuardrailError) ||
    rangeWordCount === 0;

  return (
    <div className="flex flex-col gap-3.5 h-full text-text">
      {/* Barra superiore unificata: Tab Studio AI / Quaderno + Provider + Chiudi */}
      <div className="flex items-center gap-1.5 pb-2 border-b border-border">
        <div
          role="tablist"
          aria-label={t('ai.panelAria')}
          className="flex-grow grid grid-cols-2 gap-1 p-1 rounded-lg bg-surface-muted"
        >
          <button
            type="button"
            role="tab"
            data-testid="studio-tab-ai"
            aria-selected={activeTab === 'ai'}
            onClick={() => onChangeTab('ai')}
            className={`min-h-touch px-2.5 rounded-md border-0 text-xs cursor-pointer ${
              activeTab === 'ai'
                ? 'bg-surface text-text font-semibold shadow-raised'
                : 'bg-transparent text-text-muted font-medium'
            }`}
          >
            {t('studio.tabStudioAi')}
          </button>
          <button
            type="button"
            role="tab"
            data-testid="studio-tab-notebook"
            aria-selected={activeTab === 'notebook'}
            onClick={() => onChangeTab('notebook')}
            className={`min-h-touch px-2.5 rounded-md border-0 text-xs cursor-pointer ${
              activeTab === 'notebook'
                ? 'bg-surface text-text font-semibold shadow-raised'
                : 'bg-transparent text-text-muted font-medium'
            }`}
          >
            {t('studio.tabNotebook', { count: totalNotebookCount })}
          </button>
        </div>

        <span
          data-testid="ai-provider-badge"
          className="hidden sm:inline-flex text-[11px] text-text-muted px-2 py-1 border border-border rounded-pill shrink-0"
        >
          {activeProvider
            ? t('ai.providerBadge', { provider: PROVIDER_NAMES[activeProvider] })
            : t('ai.noKeyBadge')}
        </span>

        {!hideCloseButton && (
          <button
            type="button"
            aria-label={t('ai.closePanelAria')}
            onClick={onClose}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text cursor-pointer shrink-0"
          >
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        )}
      </div>

      {activeTab === 'ai' ? (
        <div className="flex flex-col gap-4 overflow-y-auto pr-0.5">
          {/* 1. Selettore esplicito del Range AI con Guardrail NF-46 */}
          <section
            aria-label={t('studio.rangeTitle')}
            data-testid="studio-range-selector"
            className="p-3 rounded-xl bg-surface-muted border border-border flex flex-col gap-2.5"
          >
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-semibold text-text">{t('studio.rangeTitle')}</span>
              <span className="text-[11px] text-text-muted">{t('studio.rangeSubtitle')}</span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <Chip
                active={rangeMode === 'page'}
                onClick={() => {
                  setChapterPresetTitle(null);
                  setRangeMode('page');
                }}
              >
                {currentModeLabel}
              </Chip>
              <Chip
                active={rangeMode === 'range' || rangeMode === 'chapter'}
                onClick={() => {
                  if (rangeMode !== 'range' && rangeMode !== 'chapter') {
                    const start =
                      renderKind === 'media'
                        ? Math.floor(currentUnit / 60)
                        : Math.max(1, currentUnit);
                    const maxCap =
                      renderKind === 'media'
                        ? start + 10
                        : totalUnits > 0
                          ? Math.min(totalUnits, start + 4)
                          : start + 4;
                    setRangeFrom(start);
                    setRangeTo(maxCap);
                    setRangeMode('range');
                  }
                }}
              >
                {t('studio.modeRange')}
              </Chip>
              <Chip
                active={rangeMode === 'highlights'}
                onClick={() => {
                  setChapterPresetTitle(null);
                  setRangeMode('highlights');
                }}
              >
                {t('studio.modeHighlights', { count: highlights.length })}
              </Chip>
            </div>

            {(rangeMode === 'range' || rangeMode === 'chapter') && (
              <div className="flex flex-col gap-2 pt-1">
                {chapterPresetTitle && (
                  <span className="text-xs font-medium text-ink">
                    {t('studio.chapterBadge', { title: chapterPresetTitle })}
                  </span>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={rangeFromId} className="text-xs text-text-muted">
                    {fromFieldLabel}
                  </label>
                  <input
                    id={rangeFromId}
                    data-testid="studio-range-from"
                    type="number"
                    min={renderKind === 'media' ? 0 : 1}
                    max={totalUnits > 0 && renderKind !== 'media' ? totalUnits : undefined}
                    value={rangeFrom}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value || '1', 10);
                      setChapterPresetTitle(null);
                      setRangeMode('range');
                      if (Number.isFinite(val)) {
                        setRangeFrom(val);
                        if (val > rangeTo) {
                          setRangeTo(val);
                        }
                      }
                    }}
                    className="min-h-touch min-w-touch w-16 px-2 text-center rounded-md border border-border-strong bg-surface text-xs font-semibold text-text"
                  />

                  <label htmlFor={rangeToId} className="text-xs text-text-muted">
                    {toFieldLabel}
                  </label>
                  <input
                    id={rangeToId}
                    data-testid="studio-range-to"
                    type="number"
                    min={renderKind === 'media' ? 0 : 1}
                    max={totalUnits > 0 && renderKind !== 'media' ? totalUnits : undefined}
                    value={rangeTo}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value || '1', 10);
                      setChapterPresetTitle(null);
                      setRangeMode('range');
                      if (Number.isFinite(val)) {
                        setRangeTo(val);
                      }
                    }}
                    className="min-h-touch min-w-touch w-16 px-2 text-center rounded-md border border-border-strong bg-surface text-xs font-semibold text-text"
                  />

                  {renderKind !== 'media' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const start = Math.max(1, rangeFrom);
                          const cap = totalUnits > 0 ? Math.min(totalUnits, start + 4) : start + 4;
                          setRangeTo(cap);
                        }}
                        className="min-h-touch min-w-touch px-2.5 rounded-md border border-border bg-surface text-xs font-medium text-text cursor-pointer"
                      >
                        {t('studio.presetPlus5')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const start = Math.max(1, rangeFrom);
                          const cap = totalUnits > 0 ? Math.min(totalUnits, start + 9) : start + 9;
                          setRangeTo(cap);
                        }}
                        className="min-h-touch min-w-touch px-2.5 rounded-md border border-border bg-surface text-xs font-medium text-text cursor-pointer"
                      >
                        {t('studio.presetPlus10')}
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Contatore live parole + stima costo + avviso guardrail */}
            <div
              data-testid="studio-range-preview"
              className="pt-1 border-t border-border flex flex-wrap items-center justify-between gap-1.5 text-xs"
            >
              <span className="font-semibold text-ink">{computedRangeMeta.label}</span>
              <span className="text-text-muted tabular-nums">
                {extractingRange
                  ? t('studio.extractingRange')
                  : t('studio.wordsAndCost', {
                      words: rangeWordCount,
                      cost: estimatedCost,
                    })}
              </span>
            </div>

            {activeGuardrailError && (
              <div
                role="alert"
                data-testid="studio-range-guardrail"
                className="p-2.5 rounded-lg border border-danger-border bg-surface text-danger text-xs leading-relaxed"
              >
                {activeGuardrailError}
              </div>
            )}

            {!activeGuardrailError && !extractingRange && rangeWordCount === 0 && (
              <p className="m-0 text-xs text-text-muted leading-relaxed">
                {t('studio.emptyRangeHint')}
              </p>
            )}
          </section>

          {/* 2. Griglia Generatori Studio Attivo (F-102..F-105) */}
          <section aria-label={t('studio.toolsHeading')} className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-text-muted">
              {t('studio.toolsHeading')}
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    kind: 'summary' as const,
                    icon: FileText,
                    title: t('studio.toolSummary'),
                    sub: t('studio.toolSummarySub'),
                  },
                  {
                    kind: 'mindmap' as const,
                    icon: GitBranch,
                    title: t('studio.toolMindmap'),
                    sub: t('studio.toolMindmapSub'),
                  },
                  {
                    kind: 'flashcards' as const,
                    icon: Layers,
                    title: t('studio.toolFlashcards'),
                    sub: t('studio.toolFlashcardsSub'),
                  },
                  {
                    kind: 'quiz' as const,
                    icon: HelpCircle,
                    title: t('studio.toolQuiz'),
                    sub: t('studio.toolQuizSub'),
                  },
                ] as const
              ).map((tool) => {
                const Icon = tool.icon;
                const isRunning = generatingKind === tool.kind;
                return (
                  <button
                    key={tool.kind}
                    type="button"
                    data-testid={`studio-gen-${tool.kind}`}
                    disabled={toolDisabled}
                    onClick={() => void handleGenerateStudioTool(tool.kind)}
                    className="min-h-touch p-3 rounded-xl border border-border bg-surface hover:bg-surface-muted text-left flex flex-col gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-text">
                      {isRunning ? (
                        <Loader2 size={16} className="animate-spin text-ink shrink-0" />
                      ) : (
                        <Icon size={16} strokeWidth={2} className="text-ink shrink-0" />
                      )}
                      <span className="truncate">{tool.title}</span>
                    </span>
                    <span className="text-[11px] text-text-muted leading-snug">{tool.sub}</span>
                  </button>
                );
              })}
            </div>

            {studioError && (
              <div
                role="alert"
                className="p-2.5 rounded-lg border border-danger-border bg-surface text-danger text-xs"
              >
                {studioError}
              </div>
            )}

            {savedAllCount !== null && (
              <div
                role="status"
                data-testid="studio-saved-all-banner"
                className="p-2.5 rounded-lg border border-border bg-surface-muted text-xs font-semibold text-ink flex items-center gap-1.5"
              >
                <Check size={15} strokeWidth={2} aria-hidden="true" />
                <span>{t('studio.savedAllFeedback', { count: savedAllCount })}</span>
              </div>
            )}
          </section>

          {/* 3. Mazzo Flashcard proposte inline con Salva tutte (F-104, F-46) */}
          {proposedDeck.length > 0 && (
            <section
              data-testid="studio-proposed-deck"
              className="p-3 rounded-xl bg-surface-muted border border-border flex flex-col gap-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-text">
                  {t('studio.proposedDeckTitle', { count: proposedDeck.length })}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setProposedDeck([])}
                    className="min-h-touch px-2.5 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                  >
                    {t('studio.discardAllCards')}
                  </button>
                  <button
                    type="button"
                    data-testid="studio-save-all-cards"
                    onClick={() => void handleSaveAllProposedCards()}
                    className="min-h-touch px-3 rounded-md border-0 text-xs font-semibold cursor-pointer"
                    style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                  >
                    {t('studio.saveAllCards', { count: proposedDeck.length })}
                  </button>
                </div>
              </div>

              {proposedDeck.map((card, idx) => {
                const citTarget = parseStudioCitation(card.citation);
                return (
                  <div
                    key={`deck-card-${idx}`}
                    className="p-2.5 rounded-lg bg-surface border border-border flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                        {card.type === 'cloze'
                          ? t('annotations.cardTypeCloze')
                          : t('annotations.cardTypeQa')}
                      </span>
                      {citTarget && (
                        <button
                          type="button"
                          data-testid="studio-citation-jump"
                          onClick={() => onJumpCitation(citTarget)}
                          className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer"
                        >
                          {citTarget.label}
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      aria-label={`${t('ai.cardFrontLabel')} ${idx + 1}`}
                      value={card.front}
                      onChange={(e) => {
                        const v = e.target.value;
                        setProposedDeck((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, front: v } : c))
                        );
                      }}
                      className="min-h-touch px-2.5 rounded-md border border-border-strong bg-paper text-xs font-medium text-text"
                    />
                    <textarea
                      rows={2}
                      aria-label={`${t('ai.cardBackLabel')} ${idx + 1}`}
                      value={card.back}
                      onChange={(e) => {
                        const v = e.target.value;
                        setProposedDeck((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, back: v } : c))
                        );
                      }}
                      className="p-2 rounded-md border border-border-strong bg-paper text-xs text-text resize-none"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setProposedDeck((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                      >
                        {t('ai.discardCard')}
                      </button>
                      <button
                        type="button"
                        data-testid="studio-save-single-card"
                        onClick={() => {
                          void onSaveStudioCard({
                            type: card.type === 'cloze' ? 'cloze' : 'qa',
                            front: card.front,
                            back: card.back,
                            citation: card.citation,
                          });
                          setProposedDeck((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        className="min-h-touch px-3 rounded-md border-0 text-xs font-semibold cursor-pointer"
                        style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                      >
                        {t('ai.saveCardButton')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          )}

          {/* 4. Artefatti Studio salvati per il libro: Riassunti, Mappe, Quiz (F-102, F-103, F-105, F-106) */}
          {artifacts.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <span className="text-xs font-semibold text-text-muted">
                {t('studio.artifactsHeading', { count: artifacts.length })}
              </span>

              {artifacts.map((art) => {
                const expanded = Boolean(expandedArtifactIds[art.id]);
                return (
                  <article
                    key={art.id}
                    data-testid="studio-artifact-card"
                    className="rounded-xl border border-border bg-surface overflow-hidden flex flex-col"
                  >
                    <div className="flex items-center gap-1 p-2 bg-surface-muted border-b border-border">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedArtifactIds((prev) => ({
                            ...prev,
                            [art.id]: !prev[art.id],
                          }))
                        }
                        className="min-h-touch flex-grow min-w-0 px-2 flex items-center gap-2 text-left bg-transparent border-0 cursor-pointer text-text"
                      >
                        {expanded ? (
                          <ChevronDown size={16} className="shrink-0 text-text-muted" />
                        ) : (
                          <ChevronRight size={16} className="shrink-0 text-text-muted" />
                        )}
                        <div className="min-w-0 flex flex-col">
                          <span className="text-xs font-semibold truncate">{art.title}</span>
                          <span className="text-[11px] text-text-muted truncate">
                            {art.rangeLabel}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        data-testid="studio-delete-artifact"
                        aria-label={t('studio.deleteArtifactAria', { title: art.title })}
                        onClick={() => void handleDeleteArtifact(art.id)}
                        className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-danger cursor-pointer shrink-0"
                      >
                        <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>

                    {expanded && (
                      <div className="p-3 flex flex-col gap-3">
                        {art.kind === 'summary' && (
                          <SummaryArtifactBody
                            payload={art.payload as SummaryPayload}
                            rangeLabel={art.rangeLabel}
                            saved={Boolean(summarySavedIds[art.id])}
                            onJumpCitation={onJumpCitation}
                            onSaveAsNote={async () => {
                              const md = formatSummaryAsMarkdown(
                                art.payload as SummaryPayload,
                                art.rangeLabel
                              );
                              await onSaveAsNote(md, false);
                              setSummarySavedIds((prev) => ({ ...prev, [art.id]: true }));
                            }}
                          />
                        )}

                        {art.kind === 'mindmap' && (
                          <StudioMindMap
                            payload={art.payload as MindMapPayload}
                            rangeLabel={art.rangeLabel}
                            onJumpCitation={onJumpCitation}
                            onSaveAsMarkdownNote={(md) => onSaveAsNote(md, false)}
                          />
                        )}

                        {art.kind === 'quiz' && (
                          <QuizArtifactBody
                            payload={art.payload as QuizPayload}
                            answers={quizAnswers[art.id] ?? {}}
                            onSelectOption={(questionId, optionIdx) =>
                              setQuizAnswers((prev) => ({
                                ...prev,
                                [art.id]: {
                                  ...(prev[art.id] ?? {}),
                                  [questionId]: optionIdx,
                                },
                              }))
                            }
                            onJumpCitation={onJumpCitation}
                            onTurnMistakesIntoCards={() =>
                              handleTurnQuizMistakesIntoCards(
                                art.payload as QuizPayload,
                                quizAnswers[art.id] ?? {}
                              )
                            }
                          />
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          )}

          {/* 5. Streaming su selezione e domande contestuali (F-42..F-49) */}
          <div className="pt-2 border-t border-border">
            <span className="block text-xs font-semibold text-text-muted mb-2">
              {t('studio.contextualAskHeading')}
            </span>
            <AiPanelContent
              documentId={documentId}
              documentLanguage={documentLanguage}
              chapterTitle={chapterTitle}
              selectedQuote={selectedQuote}
              initialAction={initialAction}
              aiKeys={aiKeys}
              defaultResponseLanguage={defaultResponseLanguage}
              getActiveSectionText={() => extractedRangeText || getActiveSectionText()}
              onSaveAsNote={onSaveAsNote}
              onConfirmCard={onConfirmCard}
              onClose={onClose}
              hideHeader
            />
          </div>
        </div>
      ) : (
        /* --- TAB QUADERNO INLINE SENZA POPUP (F-32..F-34, F-107) --- */
        <div
          data-testid="studio-notebook-view"
          className="flex flex-col gap-3.5 overflow-y-auto pr-0.5 flex-grow"
        >
          {/* Filtro colore sottolineature */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip active={colorFilter === 'all'} onClick={() => onChangeColorFilter('all')}>
              {t('annotations.filterAll')}
            </Chip>
            {(['yellow', 'green', 'blue', 'pink'] as HighlightColor[]).map((col) => (
              <Chip
                key={col}
                active={colorFilter === col}
                onClick={() => onChangeColorFilter(col)}
              >
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full inline-block"
                  style={{ backgroundColor: HIGHLIGHT_SWATCHES[col].solid }}
                />
                <span>{t(`annotations.colors.${col}`)}</span>
              </Chip>
            ))}
          </div>

          {/* Elenco sottolineature con modifica nota inline */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-text-muted">
              {t('annotations.tabHighlights', { count: filteredHighlights.length })}
            </span>

            {filteredHighlights.length === 0 ? (
              <p className="m-0 text-xs text-text-muted py-2">
                {highlights.length === 0
                  ? t('annotations.emptyHighlights')
                  : t('annotations.emptyColorHighlights')}
              </p>
            ) : (
              filteredHighlights.map((hl) => {
                const swatch =
                  HIGHLIGHT_SWATCHES[hl.color]?.solid ?? HIGHLIGHT_SWATCHES.yellow.solid;
                const locLabel = describeHighlightLocation(hl.locator, (p) =>
                  t('reader.searchPageResult', { page: p })
                );
                const isEditingHl = editingHlId === hl.id;

                return (
                  <div
                    key={hl.id}
                    className="p-2.5 rounded-lg bg-surface border border-border flex flex-col gap-2"
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => onJumpToHighlight(hl)}
                        className="min-h-touch flex-grow flex gap-2 text-left bg-transparent border-0 p-1 cursor-pointer text-text"
                      >
                        <span
                          aria-hidden="true"
                          className="w-1 shrink-0 rounded-xs self-stretch"
                          style={{ backgroundColor: swatch }}
                        />
                        <span className="flex flex-col gap-1 min-w-0">
                          <span className="font-serif text-xs leading-relaxed">«{hl.quote}»</span>
                          {!isEditingHl && hl.note && (
                            <span className="text-xs text-text p-1.5 rounded bg-surface-muted">
                              {hl.note}
                            </span>
                          )}
                          <span className="text-[11px] text-text-muted">{locLabel}</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        aria-label={`${t('annotations.editNoteAria')} · ${locLabel}`}
                        onClick={() => {
                          setEditingHlId(hl.id);
                          setEditingHlNote(hl.note ?? '');
                        }}
                        className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
                      >
                        <Pencil size={15} strokeWidth={2} aria-hidden="true" />
                      </button>

                      <Button
                        variant="ghost"
                        iconOnly
                        aria-label={t('annotations.deleteHighlight')}
                        onClick={() => onDeleteHighlight(hl.id)}
                      >
                        <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                      </Button>
                    </div>

                    {isEditingHl && (
                      <div className="flex flex-col gap-2 pt-1 border-t border-border">
                        <textarea
                          rows={2}
                          aria-label={t('annotations.notePlaceholder')}
                          value={editingHlNote}
                          onChange={(e) => setEditingHlNote(e.target.value)}
                          className="p-2 rounded-md border border-border-strong bg-paper text-xs text-text resize-none"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingHlId(null)}
                            className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                          >
                            {t('studio.cancelInlineEdit')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void onUpdateHighlightNote(hl, editingHlNote);
                              setEditingHlId(null);
                            }}
                            className="min-h-touch px-3 rounded-md bg-ink-solid text-on-ink border-0 text-xs font-semibold cursor-pointer"
                          >
                            {t('studio.saveInlineEdit')}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Note libere con creazione e modifica inline */}
          <div className="pt-2 border-t border-border flex flex-col gap-2.5">
            <span className="text-xs font-semibold text-text-muted">
              {t('annotations.tabNotes', { count: notes.length })}
            </span>

            <form onSubmit={(e) => void handleNotebookFreeNoteSubmit(e)} className="flex flex-col gap-2">
              <label htmlFor={freeNoteInputId} className="sr-only">
                {t('annotations.freeNotePlaceholder')}
              </label>
              <textarea
                id={freeNoteInputId}
                data-testid="notebook-free-note-input"
                rows={2}
                value={freeNoteDraft}
                onChange={(e) => setFreeNoteDraft(e.target.value)}
                placeholder={t('annotations.freeNotePlaceholder')}
                className="p-2.5 rounded-lg bg-surface border border-border-strong text-xs text-text resize-none"
              />
              <div className="flex justify-end">
                <Button type="submit" variant="primary" disabled={!freeNoteDraft.trim()}>
                  {t('annotations.addFreeNote')}
                </Button>
              </div>
            </form>

            {notes.length === 0 ? (
              <p className="m-0 text-xs text-text-muted py-1">
                {t('documentDetail.tabs.emptyNotes')}
              </p>
            ) : (
              notes.map((n, noteIdx) => {
                const isEditing = editingNoteId === n.id;
                return (
                  <div
                    key={n.id}
                    data-testid="notebook-note-card"
                    className="p-2.5 rounded-lg bg-surface border border-border flex flex-col gap-2"
                  >
                    {isEditing ? (
                      <>
                        <textarea
                          rows={3}
                          data-testid="notebook-edit-note-textarea"
                          aria-label={`${t('annotations.editNoteAria')} ${noteIdx + 1}`}
                          value={editingNoteBody}
                          onChange={(e) => setEditingNoteBody(e.target.value)}
                          className="p-2 rounded-md border border-border-strong bg-paper text-xs text-text resize-none"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingNoteId(null)}
                            className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                          >
                            {t('studio.cancelInlineEdit')}
                          </button>
                          <button
                            type="button"
                            data-testid="notebook-save-note-edit"
                            disabled={!editingNoteBody.trim()}
                            onClick={() => {
                              void onUpdateFreeNote(n, editingNoteBody.trim());
                              setEditingNoteId(null);
                            }}
                            className="min-h-touch px-3 rounded-md bg-ink-solid text-on-ink border-0 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {t('studio.saveInlineEdit')}
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-start justify-between gap-1.5">
                        <p className="m-0 text-xs text-text whitespace-pre-wrap leading-relaxed py-1 flex-grow min-w-0">
                          {n.body}
                        </p>
                        <button
                          type="button"
                          data-testid="notebook-edit-note-button"
                          aria-label={`${t('annotations.editNoteAria')} ${noteIdx + 1}`}
                          onClick={() => {
                            setEditingNoteId(n.id);
                            setEditingNoteBody(n.body);
                          }}
                          className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
                        >
                          <Pencil size={15} strokeWidth={2} aria-hidden="true" />
                        </button>
                        <Button
                          variant="ghost"
                          iconOnly
                          aria-label={t('annotations.deleteNoteAria')}
                          onClick={() => onDeleteFreeNote(n.id)}
                        >
                          <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="mt-auto pt-2 border-t border-border flex justify-end">
            <a
              href={buildDocumentMarkdownExportUrl(documentId)}
              download
              className="min-h-touch px-3.5 rounded-lg bg-surface text-text border border-border-strong no-underline text-xs font-semibold inline-flex items-center gap-2 hover:bg-surface-muted"
            >
              <FileDown size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('annotations.exportMarkdown')}</span>
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryArtifactBody({
  payload,
  saved,
  onJumpCitation,
  onSaveAsNote,
}: {
  payload: SummaryPayload;
  rangeLabel: string;
  saved: boolean;
  onJumpCitation: (target: ParsedStudioCitation) => void;
  onSaveAsNote: () => Promise<void>;
}) {
  const { t } = useI18n();
  const points = Array.isArray(payload.keyPoints) ? payload.keyPoints : [];
  const terms = Array.isArray(payload.keyTerms) ? payload.keyTerms : [];

  return (
    <div data-testid="studio-summary-view" className="flex flex-col gap-3">
      {payload.overview && (
        <p className="m-0 text-xs leading-relaxed text-text font-reading">{payload.overview}</p>
      )}

      {points.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            {t('studio.keyPointsHeading')}
          </span>
          {points.map((pt, idx) => {
            const target = parseStudioCitation(pt.citation);
            return (
              <div
                key={`kp-${idx}`}
                className="p-2.5 rounded-lg bg-surface-muted flex items-start justify-between gap-2"
              >
                <div className="min-w-0 flex flex-col gap-0.5">
                  <strong className="text-xs font-semibold text-text">{pt.heading}</strong>
                  <span className="text-xs text-text-muted leading-relaxed">{pt.detail}</span>
                </div>
                {target && (
                  <button
                    type="button"
                    data-testid="studio-citation-jump"
                    onClick={() => onJumpCitation(target)}
                    className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center rounded-md border border-border bg-surface text-xs font-semibold text-ink cursor-pointer shrink-0"
                  >
                    {target.label}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {terms.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            {t('studio.keyTermsHeading')}
          </span>
          {terms.map((kt, idx) => {
            const target = parseStudioCitation(kt.citation);
            return (
              <div
                key={`kt-${idx}`}
                className="p-2 rounded-lg border border-border flex items-center justify-between gap-2"
              >
                <span className="text-xs text-text leading-snug">
                  <strong>{kt.term}:</strong> {kt.definition}
                </span>
                {target && (
                  <button
                    type="button"
                    data-testid="studio-citation-jump"
                    onClick={() => onJumpCitation(target)}
                    className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer shrink-0"
                  >
                    {target.label}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => void onSaveAsNote()}
          className="min-h-touch px-3.5 inline-flex items-center gap-1.5 rounded-md border border-ink bg-surface text-ink text-xs font-semibold cursor-pointer"
        >
          {saved ? (
            <>
              <Check size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('ai.savedAsNoteFeedback')}</span>
            </>
          ) : (
            <>
              <Pencil size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('studio.saveSummaryAsNote')}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function QuizArtifactBody({
  payload,
  answers,
  onSelectOption,
  onJumpCitation,
  onTurnMistakesIntoCards,
}: {
  payload: QuizPayload;
  answers: Record<string, number>;
  onSelectOption: (questionId: string, optionIdx: number) => void;
  onJumpCitation: (target: ParsedStudioCitation) => void;
  onTurnMistakesIntoCards: () => void;
}) {
  const { t } = useI18n();
  const questions = Array.isArray(payload.questions) ? payload.questions : [];
  let answeredCount = 0;
  let correctCount = 0;
  let wrongCount = 0;

  for (const q of questions) {
    const chosen = answers[q.id];
    if (typeof chosen === 'number') {
      answeredCount++;
      if (chosen === q.correctIndex) {
        correctCount++;
      } else {
        wrongCount++;
      }
    }
  }

  return (
    <div data-testid="studio-quiz-view" className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs text-text-muted">
        <span>
          {t('studio.quizProgress', {
            answered: answeredCount,
            total: questions.length,
            correct: correctCount,
          })}
        </span>
      </div>

      {questions.map((q, qIdx) => {
        const chosen = answers[q.id];
        const hasAnswered = typeof chosen === 'number';
        const isCorrect = hasAnswered && chosen === q.correctIndex;
        const citTarget = parseStudioCitation(q.citation);

        return (
          <div
            key={q.id}
            data-testid={`studio-quiz-question-${qIdx}`}
            className="p-2.5 rounded-lg bg-surface-muted border border-border flex flex-col gap-2"
          >
            <span className="text-xs font-semibold text-text leading-snug">
              {qIdx + 1}. {q.question}
            </span>

            <div className="flex flex-col gap-1.5">
              {(q.options ?? []).map((opt, optIdx) => {
                const isSelected = chosen === optIdx;
                const isRightOption = optIdx === q.correctIndex;
                let borderClass = 'border-border bg-surface text-text';
                if (hasAnswered) {
                  if (isRightOption) {
                    borderClass = 'border-ink-solid bg-surface font-semibold text-ink';
                  } else if (isSelected) {
                    borderClass = 'border-danger bg-surface text-danger';
                  }
                }

                return (
                  <button
                    key={`${q.id}-opt-${optIdx}`}
                    type="button"
                    data-testid={`quiz-option-${qIdx}-${optIdx}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelectOption(q.id, optIdx)}
                    className={`min-h-touch px-3 py-2 rounded-md border text-left text-xs cursor-pointer flex items-center justify-between gap-2 ${borderClass}`}
                  >
                    <span>{opt}</span>
                    {hasAnswered && isRightOption && (
                      <span className="text-[11px] font-semibold shrink-0">
                        ✓ {t('studio.quizCorrectBadge')}
                      </span>
                    )}
                    {hasAnswered && isSelected && !isRightOption && (
                      <span className="text-[11px] font-semibold shrink-0">
                        {t('studio.quizWrongBadge')}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {hasAnswered && (
              <div className="pt-1.5 border-t border-border flex items-center justify-between gap-2">
                <span className="text-xs text-text-muted leading-relaxed">
                  {isCorrect ? '✓ ' : ''}
                  {q.explanation}
                </span>
                {citTarget && (
                  <button
                    type="button"
                    data-testid="studio-citation-jump"
                    onClick={() => onJumpCitation(citTarget)}
                    className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center rounded-md border border-border bg-surface text-xs font-semibold text-ink cursor-pointer shrink-0"
                  >
                    {citTarget.label}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {wrongCount > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="studio-quiz-mistakes-to-cards"
            onClick={onTurnMistakesIntoCards}
            className="min-h-touch px-3.5 rounded-md border-0 text-xs font-semibold cursor-pointer"
            style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
          >
            {t('studio.quizTurnMistakesIntoCards', { count: wrongCount })}
          </button>
        </div>
      )}
    </div>
  );
}

export default StudioWorkspacePanel;
