import * as Dialog from '@radix-ui/react-dialog';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Crop,
  Layers,
  MapPin,
  Maximize2,
  Pencil,
  Quote,
  RotateCcw,
  ScanText,
  Square,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router';
import { useOptionalAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { useI18n } from '../i18n/I18nProvider';
import {
  type AiActionType,
  type AiChapterEstimateDto,
  type AiKeysListDto,
  type AiModelOption,
  type AiRequestProvider,
  describeAiError,
  estimateChapterAi,
  fetchAiModels,
  PRO_BUDGET_EXCEEDED_CODE,
  TRIAL_BUDGET_EXCEEDED_CODE,
  resolveAiRequestProvider,
  type ProposedCardDto,
  streamAiAction,
  suggestFlashcards,
  type VisualSnipCapture,
} from '../lib/aiApi';
import { ApiError } from '../lib/api';
import type { HighlightLocator } from '../lib/annotationsApi';
import {
  extractNoteContextCitation,
  type ParsedStudioCitation,
} from '../lib/studioApi';
import type { CardType } from '../lib/studyApi';
import { MathMarkdownText } from './MathMarkdownText';

export type TutorScopeMode =
  | 'page'
  | 'chapter'
  | 'full_media'
  | 'range'
  | 'highlights'
  | 'project_sources'
  | 'project_highlights';

export interface TutorQuoteAttachment {
  id: string;
  quote: string;
  locator: HighlightLocator;
  existingHighlightId?: string;
  documentId?: string;
  locationLabel?: string;
}

export interface SaveAiNoteOptions {
  scope?: 'document' | 'project';
  documentId?: string | null;
  unitCitation?: string;
  quoteAttachment?: TutorQuoteAttachment | null;
}

export interface ConfirmAiCardOptions {
  attachedToSelection?: boolean;
  scope?: 'document' | 'project';
  documentId?: string | null;
  citation?: string | null;
  parsedCitation?: ParsedStudioCitation | null;
  originQuote?: string | null;
  quoteAttachment?: TutorQuoteAttachment | null;
}

export interface ActiveChapterRangeInfo {
  title: string;
  start: number;
  end: number;
}

export interface TutorScopeControl {
  renderKind: 'pdf' | 'ebook' | 'media';
  mode: TutorScopeMode;
  label: string;
  wordCount: number;
  extracting: boolean;
  guardrailError: string | null;
  rangeFrom: number;
  rangeTo: number;
  totalUnits: number;
  highlightsCount: number;
  activeChapterRange: ActiveChapterRangeInfo | null;
  projectId?: string | null;
  projectAiEnabledCount?: number;
  onSelectMode: (mode: TutorScopeMode) => void;
  onChangeRange: (from: number, to: number) => void;
}

interface TutorTurn {
  id: string;
  prompt: string;
  response: string;
  snipImageUrl?: string;
  snipCapture?: VisualSnipCapture;
  quote?: string;
  quoteAttachment?: TutorQuoteAttachment;
  citation?: string;
  scope?: 'document' | 'project';
  documentId?: string;
  savedAsNote?: boolean;
}

const MAX_HISTORY_SNIP_TURNS = 4;

function trimHistorySnipMemory(turns: TutorTurn[]): TutorTurn[] {
  let keptImages = 0;
  const result = new Array<TutorTurn>(turns.length);
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!;
    if (turn.snipImageUrl || turn.snipCapture) {
      if (keptImages < MAX_HISTORY_SNIP_TURNS) {
        keptImages += 1;
        result[i] = turn;
      } else {
        result[i] = {
          ...turn,
          snipImageUrl: undefined,
          snipCapture: undefined,
        };
      }
    } else {
      result[i] = turn;
    }
  }
  return result;
}

interface AiPanelProps {
  documentId: string;
  documentLanguage: string | null;
  chapterTitle: string;
  currentUnitLabel?: string;
  currentUnitTag?: string;
  tutorScope?: TutorScopeControl;
  selectedQuote: string | null;
  attachedQuote?: TutorQuoteAttachment | null;
  onClearSelection?: () => void;
  onRestoreQuote?: (quote: TutorQuoteAttachment) => void;
  onJumpToQuote?: (quote: TutorQuoteAttachment) => void;
  activeSnip?: VisualSnipCapture | null;
  onClearSnip?: () => void;
  onStartSnip?: () => void;
  onEditSnip?: (snip: VisualSnipCapture) => void;
  onRestoreSnip?: (snip: VisualSnipCapture) => void;
  onCaptureCurrentPage?: () => Promise<VisualSnipCapture | null>;
  activeModelVisionSupport?: boolean | null;
  ocrStatus?: string | null;
  onTriggerOcrFromTutor?: () => void;
  onJumpToSnipPage?: (pageNumber: number) => void;
  citationSources?: ReadonlyArray<{ documentId: string; title: string }>;
  onJumpCitation?: (citation: ParsedStudioCitation) => void;
  initialAction?: 'explain' | 'suggest_cards' | 'chapter_summary' | null;
  actionTriggerId?: number;
  aiKeys: AiKeysListDto | null;
  onRefreshAiKeys?: () => void;
  defaultResponseLanguage: string;
  getActiveSectionText: () => string;
  getChapterSummaryText?: () => string;
  onSaveAsNote: (
    noteBody: string,
    attachToSelection: boolean,
    options?: SaveAiNoteOptions
  ) => Promise<void>;
  onConfirmCard?: (
    type: CardType,
    front: string,
    back: string,
    options?: ConfirmAiCardOptions
  ) => Promise<void>;
  onClose: () => void;
  hideHeader?: boolean;
  compactStudioMode?: boolean;
  isTabActive?: boolean;
  externalModel?: string;
  externalReplyLang?: string;
  isOffline?: boolean;
}

const PROVIDER_NAMES: Record<AiRequestProvider, string> = {
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  pro: 'AI Pro',
  trial: 'AI Prova',
};

function isQuoteLongFallback(quote: string): boolean {
  if (quote.length > 100) {
    return true;
  }
  const lineBreaks = quote.match(/\n/g)?.length ?? 0;
  return lineBreaks >= 2;
}

function ComposerQuoteAttachment({
  quote,
  headingLabel,
  locationLabel,
  locationJumpAria,
  onJumpLocation,
  ariaLabel,
  expandLabel,
  collapseLabel,
  closeAriaLabel,
  isModalView,
  onClear,
}: {
  quote: string;
  headingLabel: string;
  locationLabel?: string;
  locationJumpAria?: string;
  onJumpLocation?: () => void;
  ariaLabel: string;
  expandLabel: string;
  collapseLabel: string;
  closeAriaLabel: string;
  isModalView: boolean;
  onClear?: () => void;
}) {
  const textId = useId();
  const textRef = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(() => isQuoteLongFallback(quote));

  useEffect(() => {
    setExpanded(false);
  }, [quote]);

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) {
      setCanExpand(isQuoteLongFallback(quote));
      return;
    }
    const measure = () => {
      if (expanded) {
        return;
      }
      if (el.clientHeight <= 0) {
        setCanExpand(isQuoteLongFallback(quote));
      } else {
        setCanExpand(el.scrollHeight > el.clientHeight + 1);
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, quote]);

  return (
    <div
      data-testid={isModalView ? undefined : 'ai-passage-used'}
      aria-label={ariaLabel}
      className="flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-surface-muted border border-border"
    >
      <div className="flex flex-col gap-0.5 min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <span className="text-[11px] font-semibold text-text-muted">{headingLabel}</span>
            {locationLabel && onJumpLocation && (
              <button
                type="button"
                data-testid={isModalView ? undefined : 'ai-passage-jump-location'}
                title={locationJumpAria}
                onClick={onJumpLocation}
                className="min-h-touch min-w-touch px-1.5 -my-2 inline-flex items-center rounded-md bg-transparent border-0 text-[11px] font-semibold text-ink hover:underline cursor-pointer shrink-0"
              >
                <span>{locationLabel}</span>
                <span aria-hidden="true">&nbsp;↗</span>
              </button>
            )}
          </div>
          {(canExpand || expanded) && (
            <button
              type="button"
              data-testid={
                isModalView ? 'ai-passage-expand-toggle-modal' : 'ai-passage-expand-toggle'
              }
              aria-expanded={expanded}
              aria-controls={textId}
              onClick={() => setExpanded((v) => !v)}
              className="min-h-touch min-w-touch px-2 -my-2 inline-flex items-center gap-1 rounded-md bg-transparent border-0 text-[11px] font-semibold text-ink hover:underline cursor-pointer shrink-0"
            >
              <span>{expanded ? collapseLabel : expandLabel}</span>
              {expanded ? (
                <ChevronUp size={13} strokeWidth={2} aria-hidden="true" />
              ) : (
                <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
              )}
            </button>
          )}
        </div>
        <div
          id={textId}
          ref={textRef}
          className={
            expanded
              ? 'font-reading text-xs leading-snug italic text-text max-h-40 overflow-y-auto whitespace-pre-wrap break-words pr-1'
              : 'font-reading text-xs leading-snug italic text-text line-clamp-2 break-words'
          }
        >
          «{quote}»
        </div>
      </div>
      {onClear && (
        <button
          type="button"
          aria-label={closeAriaLabel}
          onClick={onClear}
          className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0 -mr-1.5 -my-1"
        >
          <X size={15} strokeWidth={2} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Tutor AI contestuale & multimodale (F-42..F-49, F-108, NF-11):
 * supporta selezione testuale, pagina corrente e ritagli visivi 2x DPI (Snipping Tool)
 * con rendering matematico KaTeX locale, cronologia multi-turno ed espansione in modale ampia.
 */
export function AiPanelContent({
  documentId,
  documentLanguage,
  chapterTitle,
  currentUnitLabel: _currentUnitLabel,
  currentUnitTag,
  tutorScope,
  selectedQuote,
  attachedQuote = null,
  onClearSelection,
  onRestoreQuote,
  onJumpToQuote,
  activeSnip = null,
  onClearSnip,
  onStartSnip,
  onEditSnip,
  onRestoreSnip,
  onCaptureCurrentPage,
  activeModelVisionSupport,
  ocrStatus = null,
  onTriggerOcrFromTutor,
  onJumpToSnipPage,
  citationSources,
  onJumpCitation,
  initialAction,
  actionTriggerId = 0,
  aiKeys,
  onRefreshAiKeys,
  defaultResponseLanguage,
  getActiveSectionText,
  getChapterSummaryText,
  onSaveAsNote,
  onConfirmCard,
  onClose,
  hideHeader = false,
  compactStudioMode = false,
  isTabActive = true,
  externalModel,
  externalReplyLang,
  isOffline = false,
}: AiPanelProps) {
  const { t, locale } = useI18n();
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const logout = auth?.logout;
  const isGuest = Boolean(user?.isGuest);
  const inlineQuestionInputId = useId();
  const modalQuestionInputId = useId();
  const inlineRangeFromId = useId();
  const inlineRangeToId = useId();
  const modalRangeFromId = useId();
  const modalRangeToId = useId();
  const modelSelectId = useId();

  const abortRef = useRef<AbortController | null>(null);
  const autoRanRef = useRef<string | null>(null);
  const lastFocusedSnipIdRef = useRef<string | null>(null);
  const lastFocusedQuoteIdRef = useRef<string | null>(null);
  const capturingPageRef = useRef(false);
  const inlineScrollRef = useRef<HTMLDivElement | null>(null);
  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const inlineInputRef = useRef<HTMLTextAreaElement | null>(null);
  const modalInputRef = useRef<HTMLTextAreaElement | null>(null);

  const keyList = Array.isArray(aiKeys?.keys) ? aiKeys.keys : [];
  const aiKeysLoaded = aiKeys !== null;
  // Fase 15 / 19: con Piano Pro o crediti di prova l'AI funziona anche senza chiavi BYOK
  const activeProvider: AiRequestProvider | null = resolveAiRequestProvider(aiKeys);
  const hasAnyKey = keyList.length > 0 || activeProvider === 'pro' || activeProvider === 'trial';
  const providerDefaultModel =
    activeProvider === 'pro'
      ? (aiKeys?.proDefaultModel ?? undefined)
      : activeProvider === 'trial'
        ? (aiKeys?.trialDefaultModel ?? undefined)
        : (aiKeys?.defaultModel ?? undefined);
  const trialBudget = aiKeys?.trialBudget ?? null;
  const trialStatus = trialBudget?.status ?? null;
  const trialRemainingPct = trialBudget ? Math.max(0, 100 - trialBudget.usedPercent) : 0;

  const [models, setModels] = useState<AiModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(providerDefaultModel ?? '');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [replyLangMode, setReplyLangMode] = useState<string>(defaultResponseLanguage || 'ui');

  const [passageUsed, setPassageUsed] = useState<string>(selectedQuote ?? '');
  const [history, setHistory] = useState<TutorTurn[]>([]);
  const [promptBubble, setPromptBubble] = useState<string | null>(null);
  const [activeStreamAction, setActiveStreamAction] = useState<AiActionType | null>(null);
  const [activeStreamSnipUrl, setActiveStreamSnipUrl] = useState<string | undefined>(undefined);
  const [activeStreamSnipCapture, setActiveStreamSnipCapture] = useState<
    VisualSnipCapture | undefined
  >(undefined);
  const [activeStreamQuote, setActiveStreamQuote] = useState<string | undefined>(undefined);
  const [activeStreamQuoteAttachment, setActiveStreamQuoteAttachment] = useState<
    TutorQuoteAttachment | undefined
  >(undefined);
  const [activeStreamCitation, setActiveStreamCitation] = useState<string | undefined>(undefined);
  const [activeStreamScope, setActiveStreamScope] = useState<'document' | 'project'>('document');
  const [activeStreamDocId, setActiveStreamDocId] = useState<string | undefined>(undefined);
  const [responseText, setResponseText] = useState<string>('');
  const [streaming, setStreaming] = useState(false);
  const [capturingPage, setCapturingPage] = useState(false);
  const [wasStopped, setWasStopped] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noteSavedFeedback, setNoteSavedFeedback] = useState(false);
  const [questionDraft, setQuestionDraft] = useState('');
  const [selectedPresetChip, setSelectedPresetChip] = useState<string | null>(null);
  const [contextDrawerOpen, setContextDrawerOpen] = useState(false);
  const [expandedModalOpen, setExpandedModalOpen] = useState(false);
  const [zoomImage, setZoomImage] = useState<{ src: string; pageNumber?: number } | null>(null);

  const [pendingChapterRun, setPendingChapterRun] = useState<{
    action: 'chapter_summary' | 'chapter_questions';
    estimate: AiChapterEstimateDto;
    chapterText: string;
  } | null>(null);

  const [suggestingCards, setSuggestingCards] = useState(false);
  const [proposedCards, setProposedCards] = useState<
    Array<
      ProposedCardDto & {
        clientId: string;
        meta: {
          attachedToSelection: boolean;
          scope: 'document' | 'project';
          documentId: string | null;
          citation: string | null;
          parsedCitation: ParsedStudioCitation | null;
          originQuote: string | null;
          quoteAttachment: TutorQuoteAttachment | null;
        };
      }
    >
  >([]);
  const [savingCardIds, setSavingCardIds] = useState<Record<string, boolean>>({});
  const proposedCardSeqRef = useRef(0);

  useEffect(() => {
    if (selectedQuote) {
      setPassageUsed(selectedQuote);
    } else if (!activeSnip) {
      setPassageUsed('');
    }
  }, [activeSnip, selectedQuote]);

  useEffect(() => {
    setSelectedPresetChip(null);
  }, [activeSnip?.id, selectedQuote]);

  // Sincronizza l'altezza dinamica della textarea del composer (sempre >= 44px per NF-30, max 128px)
  useEffect(() => {
    for (const el of [inlineInputRef.current, modalInputRef.current]) {
      if (!el) {
        continue;
      }
      el.style.height = 'auto';
      const nextHeight = Math.min(Math.max(el.scrollHeight, 44), 144);
      el.style.height = `${nextHeight}px`;
    }
  }, [expandedModalOpen, questionDraft]);

  // Decisione 2A: appena arriva un nuovo ritaglio dallo Snipping Tool, porta subito a fuoco il campo domanda
  useEffect(() => {
    if (!activeSnip || lastFocusedSnipIdRef.current === activeSnip.id) {
      return;
    }
    lastFocusedSnipIdRef.current = activeSnip.id;
    const timer = setTimeout(() => {
      if (expandedModalOpen) {
        modalInputRef.current?.focus();
      } else {
        inlineInputRef.current?.focus();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [activeSnip, expandedModalOpen]);

  // Appena l'utente clicca «Chiedi» sulla selezione (o «Riusa citazione»), porta subito a fuoco il composer senza auto-inviare
  useEffect(() => {
    if (!attachedQuote || (!isTabActive && !expandedModalOpen)) {
      return;
    }
    if (lastFocusedQuoteIdRef.current === attachedQuote.id) {
      return;
    }
    lastFocusedQuoteIdRef.current = attachedQuote.id;
    const timer = setTimeout(() => {
      if (expandedModalOpen) {
        modalInputRef.current?.focus();
      } else {
        inlineInputRef.current?.focus();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [attachedQuote, expandedModalOpen, isTabActive]);

  useEffect(() => {
    setReplyLangMode(externalReplyLang || defaultResponseLanguage || 'ui');
  }, [defaultResponseLanguage, externalReplyLang]);

  useEffect(() => {
    if (externalModel !== undefined && externalModel !== '') {
      setSelectedModel(externalModel);
    }
  }, [externalModel]);

  useEffect(() => {
    setSelectedModel(providerDefaultModel ?? '');
  }, [activeProvider, providerDefaultModel]);

  useEffect(() => {
    if (compactStudioMode || !hasAnyKey || !activeProvider) {
      setModels([]);
      return;
    }
    let cancelled = false;
    fetchAiModels(activeProvider)
      .then((res) => {
        if (cancelled) {
          return;
        }
        const list = Array.isArray(res?.models) ? res.models : [];
        setModels(list);
        const firstModel = list[0];
        setSelectedModel((prev) => {
          if (prev && list.some((m) => m.id === prev)) {
            return prev;
          }
          return providerDefaultModel ?? firstModel?.id ?? '';
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeProvider, providerDefaultModel, compactStudioMode, hasAnyKey]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const effectiveModelVisionSupport: boolean | null = (() => {
    if (activeModelVisionSupport !== undefined) {
      return activeModelVisionSupport;
    }
    const targetId = selectedModel || providerDefaultModel || '';
    if (!targetId) {
      return null;
    }
    const pool: AiModelOption[] = [
      ...models,
      ...(aiKeys?.proModels ?? []),
      ...(aiKeys?.trialModels ?? []),
    ];
    const match = pool.find((m) => m.id === targetId);
    return match && typeof match.vision === 'boolean' ? match.vision : null;
  })();

  const scrollConversationToBottom = useCallback(() => {
    const scrollEl = expandedModalOpen ? modalScrollRef.current : inlineScrollRef.current;
    if (scrollEl) {
      scrollEl.scrollTop = scrollEl.scrollHeight;
    }
  }, [expandedModalOpen]);

  const executeStreaming = useCallback(
    async (
      action: AiActionType,
      bubbleLabel: string,
      opts: {
        question?: string;
        chapterText?: string;
        selectionOverride?: string;
        imageDataUrl?: string;
        snipCapture?: VisualSnipCapture;
        quoteText?: string;
        quoteAttachment?: TutorQuoteAttachment;
        contextOverride?: string;
        citationBadge?: string;
      } = {}
    ) => {
      if (!hasAnyKey || !activeProvider) {
        return;
      }

      // Archivia eventuale risposta completata precedente nella cronologia multi-turno (con cap base64 per RAM)
      if (promptBubble && responseText.trim()) {
        const prevTurn: TutorTurn = {
          id: `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          prompt: promptBubble,
          response: responseText.trim(),
          snipImageUrl: activeStreamSnipUrl,
          snipCapture: activeStreamSnipCapture,
          quote: activeStreamQuote,
          quoteAttachment: activeStreamQuoteAttachment,
          citation: activeStreamCitation,
          scope: activeStreamScope,
          documentId: activeStreamDocId,
          savedAsNote: noteSavedFeedback,
        };
        setHistory((prev) => trimHistorySnipMemory([...prev.slice(-9), prevTurn]));
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const sectionText = opts.contextOverride ?? opts.chapterText ?? getActiveSectionText();
      const isChapter = action === 'chapter_summary' || action === 'chapter_questions';
      const isProjectMultiScope =
        !isChapter &&
        Boolean(
          tutorScope?.projectId &&
            (tutorScope.mode === 'project_sources' || tutorScope.mode === 'project_highlights')
        );
      const fallbackPageExcerpt = sectionText.slice(0, 10_000).trim();
      const effectiveSnipCapture = opts.snipCapture ?? activeSnip ?? undefined;
      const effectiveImage = opts.imageDataUrl ?? effectiveSnipCapture?.imageDataUrl;
      const leadingTsMatch = /^\[(\d{1,2}:\d{2}(?::\d{2})?)\]/.exec(sectionText.trim());
      const resolvedUnitCitation =
        opts.citationBadge ??
        effectiveSnipCapture?.citation ??
        (leadingTsMatch?.[1] ? `[${leadingTsMatch[1]}]` : undefined) ??
        (!isProjectMultiScope ? currentUnitTag : undefined);

      const effectiveSelection =
        opts.selectionOverride ??
        (effectiveImage
          ? `[${t('studio.snipBadgeLabel')} ${resolvedUnitCitation ?? ''}]`.trim()
          : selectedQuote ?? (compactStudioMode ? fallbackPageExcerpt : undefined));

      setErrorText(null);
      setErrorCode(null);
      setNoteSavedFeedback(false);
      setWasStopped(false);
      setResponseText('');
      setPromptBubble(bubbleLabel);
      setActiveStreamAction(action);
      setActiveStreamSnipUrl(effectiveImage);
      setActiveStreamSnipCapture(effectiveSnipCapture);
      setActiveStreamQuote(effectiveImage ? undefined : opts.quoteText);
      setActiveStreamQuoteAttachment(effectiveImage ? undefined : opts.quoteAttachment);
      setActiveStreamCitation(resolvedUnitCitation);
      setActiveStreamScope(isProjectMultiScope ? 'project' : 'document');
      setActiveStreamDocId(opts.quoteAttachment?.documentId || documentId || undefined);
      setStreaming(true);
      setTimeout(() => scrollConversationToBottom(), 0);

      let accumulated = '';
      try {
        await streamAiAction(
          {
            documentId: documentId || undefined,
            projectId: isProjectMultiScope ? (tutorScope?.projectId ?? undefined) : undefined,
            projectScopeMode: isProjectMultiScope
              ? (tutorScope?.mode as 'project_sources' | 'project_highlights')
              : undefined,
            action,
            selection: isChapter ? undefined : effectiveSelection,
            context: isChapter
              ? undefined
              : effectiveImage
                ? sectionText || activeSnip?.pageContextText
                : sectionText,
            chapterText: isChapter ? sectionText : undefined,
            chapterTitle: chapterTitle || undefined,
            question: opts.question,
            imageDataUrl: isChapter ? undefined : effectiveImage,
            responseLanguage: replyLangMode,
            provider: activeProvider,
            model: selectedModel || undefined,
          },
          {
            onMeta: (meta) => {
              if (meta.passageUsed && !effectiveImage) {
                setPassageUsed(meta.passageUsed);
              }
            },
            onDelta: (delta) => {
              accumulated += delta;
              setResponseText(accumulated);
            },
            onDone: (done) => {
              if (done.status === 'stopped') {
                setWasStopped(true);
              }
              if (activeProvider === 'trial') {
                onRefreshAiKeys?.();
              }
            },
            onError: (_code, msg) => {
              setErrorText(msg);
              if (activeProvider === 'trial') {
                onRefreshAiKeys?.();
              }
            },
          },
          controller.signal
        );
      } catch (err) {
        if (controller.signal.aborted) {
          setWasStopped(true);
        } else if (err instanceof ApiError) {
          setErrorCode(err.code);
          setErrorText(describeAiError(err, t, locale));
          if (activeProvider === 'trial' || err.code.startsWith('trial-')) {
            onRefreshAiKeys?.();
          }
        } else {
          setErrorCode(null);
          setErrorText(t('states.errorDefault'));
        }
      } finally {
        if (abortRef.current === controller) {
          setStreaming(false);
        }
      }
    },
    [
      activeProvider,
      activeSnip,
      activeStreamCitation,
      activeStreamDocId,
      activeStreamQuote,
      activeStreamQuoteAttachment,
      activeStreamScope,
      activeStreamSnipCapture,
      activeStreamSnipUrl,
      chapterTitle,
      compactStudioMode,
      currentUnitTag,
      documentId,
      getActiveSectionText,
      hasAnyKey,
      locale,
      noteSavedFeedback,
      onRefreshAiKeys,
      promptBubble,
      replyLangMode,
      responseText,
      scrollConversationToBottom,
      selectedModel,
      selectedQuote,
      t,
      tutorScope?.mode,
      tutorScope?.projectId,
    ]
  );

  const handleStop = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setWasStopped(true);
  };

  const handleClearConversation = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setHistory([]);
    setPromptBubble(null);
    setActiveStreamAction(null);
    setActiveStreamSnipUrl(undefined);
    setActiveStreamSnipCapture(undefined);
    setActiveStreamQuote(undefined);
    setActiveStreamQuoteAttachment(undefined);
    setResponseText('');
    setErrorText(null);
    setErrorCode(null);
    setWasStopped(false);
    setNoteSavedFeedback(false);
    setProposedCards([]);
  };

  const chapterBubbleLabel = (action: 'chapter_summary' | 'chapter_questions') =>
    action === 'chapter_summary' &&
    tutorScope?.renderKind === 'media' &&
    !tutorScope?.activeChapterRange
      ? t('ai.actions.video_summary')
      : t(`ai.actions.${action}`);

  const handleChapterActionClick = async (action: 'chapter_summary' | 'chapter_questions') => {
    if (!hasAnyKey || !activeProvider) {
      return;
    }
    setErrorText(null);
    const chapterText = (getChapterSummaryText ?? getActiveSectionText)();
    try {
      const estimate = await estimateChapterAi({
        documentId,
        action,
        chapterText: chapterText || undefined,
        provider: activeProvider,
        model: selectedModel || undefined,
      });
      if (estimate.chunked) {
        setPendingChapterRun({ action, estimate, chapterText });
        return;
      }
    } catch {
      // Se la stima fallisce avvia direttamente l'azione
    }
    await executeStreaming(action, chapterBubbleLabel(action), { chapterText });
  };

  const handleSuggestCards = useCallback(
    async (customQuote?: string) => {
      const effectiveQuoteAttachment = attachedQuote ?? activeStreamQuoteAttachment ?? null;
      const attachedToSelection = Boolean(
        customQuote || selectedQuote || activeStreamQuoteAttachment
      );
      const sourceText = customQuote ?? selectedQuote ?? responseText.trim();
      const targetDocId =
        effectiveQuoteAttachment?.documentId ||
        (!attachedToSelection ? activeStreamDocId : undefined) ||
        documentId;
      if (!hasAnyKey || !activeProvider || !sourceText || !targetDocId) {
        return;
      }
      const streamScope: 'document' | 'project' = attachedToSelection
        ? 'document'
        : activeStreamScope;
      const responseCitation = !attachedToSelection
        ? extractNoteContextCitation(responseText, citationSources).citation
        : null;
      const fallbackCitation = attachedToSelection
        ? (effectiveQuoteAttachment?.locationLabel
            ? `[${effectiveQuoteAttachment.locationLabel}]`
            : (activeStreamCitation ?? currentUnitTag ?? null))
        : (activeStreamCitation ??
          (responseCitation ? `[${responseCitation.label}]` : null) ??
          (streamScope === 'document' ? (currentUnitTag ?? null) : null));
      const fallbackParsedCitation = !attachedToSelection && !activeStreamCitation
        ? responseCitation
        : null;

      setErrorText(null);
      setSuggestingCards(true);
      try {
        const res = await suggestFlashcards({
          documentId: targetDocId,
          quote: sourceText.slice(0, 4000),
          context: getActiveSectionText(),
          responseLanguage: replyLangMode,
          provider: activeProvider,
          model: selectedModel || undefined,
        });
        const batchId = ++proposedCardSeqRef.current;
        setProposedCards(
          res.cards.map((card, idx) => ({
            ...card,
            clientId: `ai-card-${batchId}-${idx}`,
            meta: {
              attachedToSelection,
              scope: streamScope,
              documentId: targetDocId,
              citation: fallbackCitation,
              parsedCitation: fallbackParsedCitation,
              originQuote: (effectiveQuoteAttachment?.quote ?? sourceText).slice(0, 500),
              quoteAttachment: effectiveQuoteAttachment,
            },
          }))
        );
        if (activeProvider === 'trial') {
          onRefreshAiKeys?.();
        }
      } catch (err) {
        setErrorCode(err instanceof ApiError ? err.code : null);
        setErrorText(err instanceof ApiError ? describeAiError(err, t, locale) : t('states.errorDefault'));
        if (activeProvider === 'trial' || (err instanceof ApiError && err.code.startsWith('trial-'))) {
          onRefreshAiKeys?.();
        }
      } finally {
        setSuggestingCards(false);
      }
    },
    [
      activeProvider,
      activeStreamCitation,
      activeStreamDocId,
      activeStreamQuoteAttachment,
      activeStreamScope,
      attachedQuote,
      citationSources,
      currentUnitTag,
      documentId,
      getActiveSectionText,
      hasAnyKey,
      locale,
      onRefreshAiKeys,
      replyLangMode,
      responseText,
      selectedModel,
      selectedQuote,
      t,
    ]
  );

  useEffect(() => {
    if (!hasAnyKey || !initialAction || !isTabActive) {
      return;
    }
    if (initialAction === 'chapter_summary') {
      const chTok = `chapter_summary:${chapterTitle}:${actionTriggerId}`;
      if (autoRanRef.current === chTok) {
        return;
      }
      autoRanRef.current = chTok;
      void handleChapterActionClick('chapter_summary');
      return;
    }
    if (!selectedQuote) {
      return;
    }
    const token = `${initialAction}:${selectedQuote}:${actionTriggerId}`;
    if (autoRanRef.current === token) {
      return;
    }
    autoRanRef.current = token;
    if (initialAction === 'suggest_cards') {
      void handleSuggestCards(selectedQuote);
    } else if (initialAction === 'explain') {
      void executeStreaming('explain', t('ai.actions.explain'), {
        selectionOverride: selectedQuote,
      });
    }
  }, [
    actionTriggerId,
    chapterTitle,
    executeStreaming,
    handleSuggestCards,
    hasAnyKey,
    initialAction,
    isTabActive,
    selectedQuote,
    t,
  ]);

  const focusActiveComposer = (cursorPos?: number) => {
    const target = expandedModalOpen ? modalInputRef.current : inlineInputRef.current;
    if (!target) {
      return;
    }
    target.focus();
    if (typeof cursorPos === 'number') {
      try {
        target.setSelectionRange(cursorPos, cursorPos);
      } catch {
        // Ignora se non supportato
      }
    }
  };

  const togglePromptChip = (chipId: string, promptTemplate: string) => {
    if (!hasAnyKey || streaming) {
      return;
    }
    if (selectedPresetChip === chipId) {
      setSelectedPresetChip(null);
      setQuestionDraft('');
      setTimeout(() => focusActiveComposer(0), 0);
      return;
    }
    setSelectedPresetChip(chipId);
    setQuestionDraft(promptTemplate);
    setTimeout(() => focusActiveComposer(promptTemplate.length), 0);
  };

  const handleSnipPresetClick = (preset: 'math' | 'figure' | 'code' | 'translate') => {
    if (!activeSnip || !hasAnyKey || streaming) {
      return;
    }
    const promptMap = {
      math: t('studio.snipPromptMath'),
      figure: t('studio.snipPromptFigure'),
      code: t('studio.snipPromptCode'),
      translate: t('studio.snipPromptTranslate'),
    } as const;

    togglePromptChip(`snip:${preset}`, promptMap[preset]);
  };

  const handleQuickTextAction = (act: 'explain' | 'summarize' | 'translate') => {
    if (!hasAnyKey || streaming) {
      return;
    }
    const promptMap = {
      explain: t('studio.tutorPromptExplain'),
      summarize: t('studio.tutorPromptSummarize'),
      translate: t('studio.tutorPromptTranslate'),
    } as const;

    togglePromptChip(`text:${act}`, promptMap[act]);
  };

  const submitQuestionDraft = () => {
    const q = questionDraft.trim();
    if (!q || !hasAnyKey || streaming || capturingPage || tutorScope?.guardrailError) {
      return;
    }
    const fallbackRangeExcerpt = getActiveSectionText().slice(0, 12_000).trim();
    const historyTail =
      history.length > 0
        ? `\n\n Conversazione precedente:\n${history
            .slice(-2)
            .map((h) => `D: ${h.prompt}\nR: ${h.response.slice(0, 600)}`)
            .join('\n\n')}`
        : '';

    if (activeSnip) {
      if (effectiveModelVisionSupport === false) {
        setErrorCode('model-vision-unsupported');
        setErrorText(t('studio.tutorModelNoVisionError'));
        return;
      }
      const snipToSend = activeSnip;
      const hasExpandedScope = Boolean(tutorScope && tutorScope.mode !== 'page' && fallbackRangeExcerpt);
      const snipPageTxt = snipToSend.pageContextText.trim();
      const baseSnipContext = hasExpandedScope
        ? snipPageTxt && !fallbackRangeExcerpt.includes(snipPageTxt)
          ? `${fallbackRangeExcerpt}\n\n${snipPageTxt}`
          : fallbackRangeExcerpt
        : snipPageTxt || fallbackRangeExcerpt;

      setQuestionDraft('');
      setSelectedPresetChip(null);
      // Auto-consumo solo del ritaglio visivo all'invio (mai di selectedQuote, preservato per Salva come nota)
      onClearSnip?.();
      void executeStreaming('ask', q, {
        question: q,
        imageDataUrl: snipToSend.imageDataUrl,
        snipCapture: snipToSend,
        contextOverride: `${baseSnipContext}${historyTail}`.trim(),
        citationBadge: snipToSend.citation,
      });
      return;
    }

    const isProjectScope = Boolean(
      tutorScope?.projectId &&
        (tutorScope.mode === 'project_sources' || tutorScope.mode === 'project_highlights')
    );

    // Fallback Vision automatico su pagina PDF scansionata (senza testo OCR): non inviare mai chapterTitle!
    if (
      !selectedQuote &&
      !isProjectScope &&
      !fallbackRangeExcerpt &&
      compactStudioMode &&
      tutorScope?.renderKind === 'pdf' &&
      tutorScope.mode === 'page' &&
      onCaptureCurrentPage
    ) {
      if (effectiveModelVisionSupport === false) {
        setErrorCode('model-vision-unsupported');
        setErrorText(t('studio.tutorModelNoVisionError'));
        return;
      }
      if (tutorScope.extracting || capturingPageRef.current) {
        return;
      }
      capturingPageRef.current = true;
      setCapturingPage(true);
      setErrorText(null);
      setErrorCode(null);
      void onCaptureCurrentPage()
        .then((captured) => {
          if (!captured) {
            setErrorCode('range-empty');
            setErrorText(t('studio.tutorEmptyScopeError'));
            return;
          }
          setQuestionDraft('');
          setSelectedPresetChip(null);
          void executeStreaming('ask', q, {
            question: q,
            imageDataUrl: captured.imageDataUrl,
            snipCapture: captured,
            contextOverride: `${captured.pageContextText}${historyTail}`.trim(),
            citationBadge: captured.citation,
          });
        })
        .catch(() => {
          setErrorCode('range-empty');
          setErrorText(t('studio.tutorEmptyScopeError'));
        })
        .finally(() => {
          capturingPageRef.current = false;
          setCapturingPage(false);
        });
      return;
    }

    const quoteToSend = attachedQuote ?? null;
    const explicitQuoteText = quoteToSend?.quote ?? selectedQuote ?? null;
    const effectiveSel =
      explicitQuoteText ??
      (isProjectScope
        ? tutorScope?.label || 'Progetto'
        : compactStudioMode
          ? fallbackRangeExcerpt
          : '');
    if (!effectiveSel) {
      if (compactStudioMode) {
        setErrorCode('range-empty');
        setErrorText(t('studio.tutorEmptyScopeError'));
      }
      return;
    }
    setQuestionDraft('');
    setSelectedPresetChip(null);
    // In modalità Tutor del lettore, auto-consuma la citazione allegata all'invio (come il ritaglio visivo):
    // citazione e locator restano sul turno per cronologia, «Salva come nota» e «Riusa citazione».
    if (compactStudioMode && explicitQuoteText && onClearSelection) {
      onClearSelection();
    }
    void executeStreaming('ask', q, {
      question: q,
      selectionOverride: effectiveSel,
      quoteText: explicitQuoteText ?? undefined,
      quoteAttachment: quoteToSend ?? undefined,
      citationBadge: quoteToSend?.locationLabel ? `[${quoteToSend.locationLabel}]` : undefined,
      contextOverride: `${fallbackRangeExcerpt}${historyTail}`.trim(),
    });
  };

  const handleAskSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitQuestionDraft();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitQuestionDraft();
    }
  };

  const handleSaveReplyAsNote = async () => {
    const cleanReply = responseText.trim();
    if (!cleanReply) {
      return;
    }
    if (activeStreamQuoteAttachment) {
      await onSaveAsNote(cleanReply, true, {
        scope: 'document',
        documentId: activeStreamQuoteAttachment.documentId ?? activeStreamDocId ?? (documentId || null),
        unitCitation: activeStreamCitation,
        quoteAttachment: activeStreamQuoteAttachment,
      });
      setNoteSavedFeedback(true);
      return;
    }
    if (selectedQuote) {
      await onSaveAsNote(cleanReply, true);
      setNoteSavedFeedback(true);
      return;
    }
    const alreadyPrefixed = /^\[[^\]\n]{2,90}\]/.test(cleanReply);
    const citationPrefix =
      activeStreamScope === 'document' && activeStreamCitation && !alreadyPrefixed
        ? `${activeStreamCitation} `
        : '';
    await onSaveAsNote(`${citationPrefix}${cleanReply}`, false, {
      scope: activeStreamScope,
      documentId: activeStreamDocId ?? (documentId || null),
      unitCitation: activeStreamCitation,
    });
    setNoteSavedFeedback(true);
  };

  const handleSaveTurnAsNote = async (turnId: string) => {
    const target = history.find((h) => h.id === turnId);
    if (!target || target.savedAsNote) {
      return;
    }
    if (target.quoteAttachment) {
      await onSaveAsNote(target.response, true, {
        scope: 'document',
        documentId: target.quoteAttachment.documentId ?? target.documentId ?? (documentId || null),
        unitCitation: target.citation,
        quoteAttachment: target.quoteAttachment,
      });
      setHistory((prev) =>
        prev.map((h) => (h.id === turnId ? { ...h, savedAsNote: true } : h))
      );
      return;
    }
    const targetScope = target.scope ?? 'document';
    const alreadyPrefixed = /^\[[^\]\n]{2,90}\]/.test(target.response.trim());
    const prefix =
      targetScope === 'document' && target.citation && !alreadyPrefixed
        ? `${target.citation} `
        : '';
    await onSaveAsNote(`${prefix}${target.response}`, false, {
      scope: targetScope,
      documentId: target.documentId ?? (documentId || null),
      unitCitation: target.citation,
    });
    setHistory((prev) =>
      prev.map((h) => (h.id === turnId ? { ...h, savedAsNote: true } : h))
    );
  };

  const activeLangDisplay =
    replyLangMode === 'ui'
      ? locale === 'it'
        ? t('ai.langIt')
        : t('ai.langEn')
      : replyLangMode === 'content'
        ? documentLanguage || locale
        : replyLangMode === 'it'
          ? t('ai.langIt')
          : t('ai.langEn');

  const hasScopeGuardrail = Boolean(tutorScope?.guardrailError);
  const canComposeQuestion =
    !isOffline &&
    !isGuest &&
    hasAnyKey &&
    !hasScopeGuardrail &&
    (compactStudioMode || Boolean(selectedQuote) || Boolean(activeSnip));
  const canRunQuickActions = canComposeQuestion && !streaming && !capturingPage;

  const isScannedPdfPageVisionReady = Boolean(
    compactStudioMode &&
      !isOffline &&
      !isGuest &&
      hasAnyKey &&
      tutorScope?.renderKind === 'pdf' &&
      tutorScope.mode === 'page' &&
      !tutorScope.extracting &&
      tutorScope.wordCount === 0 &&
      !selectedQuote &&
      !activeSnip &&
      onCaptureCurrentPage
  );
  const isChapterStream =
    activeStreamAction === 'chapter_summary' || activeStreamAction === 'chapter_questions';
  const composerQuoteText = compactStudioMode
    ? selectedQuote || (isChapterStream ? passageUsed : '')
    : passageUsed;

  const renderTutorBody = (isModalView: boolean) => {
    const qInputId = isModalView ? modalQuestionInputId : inlineQuestionInputId;
    const qRef = isModalView ? modalInputRef : inlineInputRef;
    const scrollAreaRef = isModalView ? modalScrollRef : inlineScrollRef;
    const rFromId = isModalView ? modalRangeFromId : inlineRangeFromId;
    const rToId = isModalView ? modalRangeToId : inlineRangeToId;
    const isContextOpen = contextDrawerOpen || Boolean(tutorScope?.guardrailError);

    const scopeCurrentModeLabel =
      tutorScope?.renderKind === 'ebook'
        ? t('studio.modeCurrentSection')
        : tutorScope?.renderKind === 'media'
          ? t('studio.modeCurrentWindow')
          : t('studio.modeCurrentPage');
    const scopeFromLabel =
      tutorScope?.renderKind === 'ebook'
        ? t('studio.fromSectionLabel')
        : tutorScope?.renderKind === 'media'
          ? t('studio.fromMinuteLabel')
          : t('studio.fromPageLabel');
    const scopeToLabel =
      tutorScope?.renderKind === 'ebook'
        ? t('studio.toSectionLabel')
        : tutorScope?.renderKind === 'media'
          ? t('studio.toMinuteLabel')
          : t('studio.toPageLabel');

    return (
      <div className="flex flex-col gap-3 flex-1 min-h-0">
        {/* Barra strumenti superiore del Tutor: Pillola Contesto stile NotebookLM + Ritaglia ✂️ + Pulisci + Espandi ⤢ */}
        {compactStudioMode && (
          <div className="flex flex-col gap-2 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                {tutorScope && (
                  <button
                    type="button"
                    data-testid={isModalView ? 'tutor-context-pill-modal' : 'tutor-context-pill'}
                    title={t('studio.tutorContextPillTitle')}
                    aria-expanded={isContextOpen}
                    onClick={() => setContextDrawerOpen((v) => !v)}
                    className={`min-h-touch px-2.5 rounded-pill border text-xs inline-flex items-center gap-1 cursor-pointer max-w-[200px] transition-colors ${
                      tutorScope.guardrailError
                        ? 'border-danger bg-surface text-danger font-semibold'
                        : isContextOpen || tutorScope.mode !== 'page'
                          ? 'border-ink bg-surface-muted text-ink font-semibold'
                          : 'border-border bg-surface hover:bg-surface-muted text-text font-medium'
                    }`}
                  >
                    <MapPin size={13} strokeWidth={2} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{tutorScope.label}</span>
                    {isContextOpen ? (
                      <ChevronUp size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />
                    ) : (
                      <ChevronDown size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />
                    )}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1">
                {(history.length > 0 || responseText || errorText) && (
                  <button
                    type="button"
                    aria-label={t('studio.tutorClearChatAria')}
                    title={t('studio.tutorClearChatAria')}
                    onClick={handleClearConversation}
                    className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer"
                  >
                    <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}

                {!isModalView && (
                  <button
                    type="button"
                    data-testid="tutor-expand-modal-button"
                    title={t('studio.tutorExpandAria')}
                    onClick={() => setExpandedModalOpen(true)}
                    className="min-h-touch px-2.5 inline-flex items-center gap-1 rounded-md border border-border bg-surface hover:bg-surface-muted text-xs font-medium text-text cursor-pointer"
                  >
                    <Maximize2 size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{t('studio.tutorExpandShort')}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Selettore compatto del Contesto Tutor (chiuso di default, si apre al clic sulla pillola) */}
            {tutorScope && isContextOpen && (
              <section
                aria-label={t('studio.tutorContextHeading')}
                data-testid={isModalView ? 'tutor-context-drawer-modal' : 'tutor-context-drawer'}
                className="p-3 rounded-xl bg-surface-muted border border-border flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-text">
                    {t('studio.tutorContextHeading')}
                  </span>
                  <span
                    data-testid={isModalView ? undefined : 'tutor-context-words'}
                    className="text-[11px] font-semibold text-ink tabular-nums"
                  >
                    {tutorScope.extracting
                      ? t('studio.extractingRange')
                      : tutorScope.mode === 'project_sources' ||
                          tutorScope.mode === 'project_highlights'
                        ? tutorScope.label
                        : `${tutorScope.label} · ${t('studio.wordsShort', {
                            words: tutorScope.wordCount,
                          })}`}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {tutorScope.projectId && (
                    <>
                      <Chip
                        data-testid={isModalView ? undefined : 'tutor-mode-project-sources'}
                        active={tutorScope.mode === 'project_sources'}
                        onClick={() => tutorScope.onSelectMode('project_sources')}
                      >
                        {t('projects.modeProjectSources', {
                          count: String(tutorScope.projectAiEnabledCount ?? 0),
                        })}
                      </Chip>
                      <Chip
                        data-testid={isModalView ? undefined : 'tutor-mode-project-highlights'}
                        active={tutorScope.mode === 'project_highlights'}
                        onClick={() => tutorScope.onSelectMode('project_highlights')}
                      >
                        {t('projects.modeProjectHighlights')}
                      </Chip>
                    </>
                  )}

                  {documentId && (
                    <>
                      <Chip
                        data-testid={isModalView ? undefined : 'tutor-mode-page'}
                        active={tutorScope.mode === 'page'}
                        onClick={() => tutorScope.onSelectMode('page')}
                      >
                        {scopeCurrentModeLabel}
                      </Chip>

                      {tutorScope.renderKind === 'media' && (
                        <Chip
                          data-testid={isModalView ? undefined : 'tutor-mode-full-media'}
                          active={tutorScope.mode === 'full_media'}
                          onClick={() => tutorScope.onSelectMode('full_media')}
                        >
                          {t('studio.modeFullMedia')}
                        </Chip>
                      )}

                      {(tutorScope.activeChapterRange !== null ||
                        tutorScope.mode === 'chapter') && (
                        <Chip
                          data-testid={isModalView ? undefined : 'tutor-mode-chapter'}
                          active={tutorScope.mode === 'chapter'}
                          onClick={() => tutorScope.onSelectMode('chapter')}
                        >
                          {t('studio.modeCurrentChapter')}
                        </Chip>
                      )}

                      <Chip
                        data-testid={isModalView ? undefined : 'tutor-mode-range'}
                        active={tutorScope.mode === 'range'}
                        onClick={() => tutorScope.onSelectMode('range')}
                      >
                        {t('studio.modeRange')}
                      </Chip>

                      <Chip
                        data-testid={isModalView ? undefined : 'tutor-mode-highlights'}
                        active={tutorScope.mode === 'highlights'}
                        onClick={() => tutorScope.onSelectMode('highlights')}
                      >
                        {t('studio.modeHighlights', { count: tutorScope.highlightsCount })}
                      </Chip>
                    </>
                  )}
                </div>

                {(tutorScope.mode === 'project_sources' ||
                  tutorScope.mode === 'project_highlights') && (
                  <p className="m-0 text-[11px] text-text-muted leading-snug">
                    {t('projects.projectScopeHint')}
                  </p>
                )}

                {tutorScope.mode === 'range' && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <label htmlFor={rFromId} className="text-xs text-text-muted">
                      {scopeFromLabel}
                    </label>
                    <input
                      id={rFromId}
                      data-testid={isModalView ? undefined : 'tutor-range-from'}
                      type="number"
                      min={tutorScope.renderKind === 'media' ? 0 : 1}
                      max={
                        tutorScope.totalUnits > 0 && tutorScope.renderKind !== 'media'
                          ? tutorScope.totalUnits
                          : undefined
                      }
                      value={tutorScope.rangeFrom}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value || '1', 10);
                        if (Number.isFinite(val)) {
                          tutorScope.onChangeRange(val, Math.max(val, tutorScope.rangeTo));
                        }
                      }}
                      className="min-h-touch min-w-touch w-16 px-2 text-center rounded-md border border-border-strong bg-paper text-xs font-semibold text-text"
                    />

                    <label htmlFor={rToId} className="text-xs text-text-muted">
                      {scopeToLabel}
                    </label>
                    <input
                      id={rToId}
                      data-testid={isModalView ? undefined : 'tutor-range-to'}
                      type="number"
                      min={tutorScope.renderKind === 'media' ? 0 : 1}
                      max={
                        tutorScope.totalUnits > 0 && tutorScope.renderKind !== 'media'
                          ? tutorScope.totalUnits
                          : undefined
                      }
                      value={tutorScope.rangeTo}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value || '1', 10);
                        if (Number.isFinite(val)) {
                          tutorScope.onChangeRange(tutorScope.rangeFrom, val);
                        }
                      }}
                      className="min-h-touch min-w-touch w-16 px-2 text-center rounded-md border border-border-strong bg-paper text-xs font-semibold text-text"
                    />

                    {tutorScope.renderKind !== 'media' && (
                      <>
                        <button
                          type="button"
                          data-testid={isModalView ? undefined : 'tutor-preset-plus3'}
                          onClick={() => {
                            const start = Math.max(1, tutorScope.rangeFrom);
                            const cap =
                              tutorScope.totalUnits > 0
                                ? Math.min(tutorScope.totalUnits, start + 2)
                                : start + 2;
                            tutorScope.onChangeRange(start, cap);
                          }}
                          className="min-h-touch min-w-touch px-2.5 rounded-md border border-border bg-paper text-xs font-medium text-text cursor-pointer"
                        >
                          {t('studio.presetPlus3')}
                        </button>
                        <button
                          type="button"
                          data-testid={isModalView ? undefined : 'tutor-preset-plus5'}
                          onClick={() => {
                            const start = Math.max(1, tutorScope.rangeFrom);
                            const cap =
                              tutorScope.totalUnits > 0
                                ? Math.min(tutorScope.totalUnits, start + 4)
                                : start + 4;
                            tutorScope.onChangeRange(start, cap);
                          }}
                          className="min-h-touch min-w-touch px-2.5 rounded-md border border-border bg-paper text-xs font-medium text-text cursor-pointer"
                        >
                          {t('studio.presetPlus5')}
                        </button>
                      </>
                    )}
                  </div>
                )}

                {tutorScope.guardrailError && (
                  <div
                    role="alert"
                    data-testid={isModalView ? undefined : 'tutor-context-guardrail'}
                    className="p-2.5 rounded-lg border border-danger-border bg-paper text-danger text-xs leading-relaxed"
                  >
                    {tutorScope.guardrailError}
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* Area scorrevole: Avvisi di stato + Conversazione */}
        <div
          ref={scrollAreaRef}
          className="flex flex-col gap-3 flex-1 min-h-0 overflow-y-auto pr-0.5 relative"
        >
          {/* Stato offline: il Tutor AI richiede connessione (F-142) */}
          {isOffline && (
            <div
              role="status"
              data-testid={!isModalView && isTabActive ? 'tutor-offline-banner' : undefined}
              className="p-3 rounded-lg bg-surface-muted border border-border text-xs text-text-muted leading-relaxed shrink-0"
            >
              {t('offline.aiRequiresOnline')}
            </div>
          )}

          {/* Barra discreta residuo prova AI gratuita (F-192) */}
          {!isOffline && activeProvider === 'trial' && trialBudget?.enabled && (
            <div
              data-testid={!isModalView && isTabActive ? 'ai-trial-bar' : undefined}
              className="px-3 py-2 rounded-lg bg-surface-muted border border-border flex flex-col gap-1 shrink-0"
            >
              <span className="text-xs font-medium text-text">
                {t('ai.trialBarLabel', { pct: trialRemainingPct })}
              </span>
              <div
                className="h-1 rounded-pill bg-divider overflow-hidden"
                role="progressbar"
                aria-label={t('ai.trialBarLabel', { pct: trialRemainingPct })}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.max(0, trialBudget.usedPercent))}
              >
                <div
                  className="h-1 rounded-pill bg-ink-solid"
                  style={{ width: `${Math.min(100, Math.max(0, trialBudget.usedPercent))}%` }}
                />
              </div>
            </div>
          )}

          {/* Avviso dedicato alla sandbox ospite (F-67, ADR 0016) */}
          {!isOffline && isGuest && (
            <div
              data-testid={!isModalView && isTabActive ? 'tutor-guest-ai-notice' : undefined}
              className="p-3.5 rounded-lg bg-surface-muted border border-border flex flex-col gap-2.5 shrink-0"
            >
              <strong className="text-sm font-semibold text-text">
                {t('demo.aiDisabledTitle')}
              </strong>
              <p className="m-0 text-xs leading-relaxed text-text-muted">
                {t('demo.aiDisabledTutorDesc')}
              </p>
              <Button
                type="button"
                variant="primary"
                data-testid={!isModalView && isTabActive ? 'tutor-guest-register-cta' : undefined}
                className="self-start text-sm"
                onClick={() => void logout?.({ redirectTo: '/register' })}
              >
                {t('demo.createFreeAccountButton')}
              </Button>
            </div>
          )}

          {/* Stato senza chiave BYOK né crediti attivi (F-48, F-192) */}
          {!isOffline && !isGuest && aiKeysLoaded && !hasAnyKey && (
            <div
              data-testid={!isModalView && isTabActive ? 'ai-no-key-banner' : undefined}
              className="p-3.5 rounded-lg bg-surface-muted border border-border flex flex-col gap-2.5 shrink-0"
            >
              <strong className="text-sm font-semibold text-text">
                {trialStatus === 'email_unverified'
                  ? t('ai.trialVerifyTitle')
                  : trialStatus === 'exhausted' || trialStatus === 'already_claimed'
                    ? t('ai.trialExhaustedTitle')
                    : trialStatus === 'daily_limit_reached'
                      ? t('ai.trialDailyLimitTitle')
                      : trialStatus === 'global_cap_reached'
                        ? t('ai.trialPausedTitle')
                        : t('ai.noKeyTitle')}
              </strong>
              <p className="m-0 text-xs leading-relaxed text-text-muted">
                {trialStatus === 'email_unverified'
                  ? t('ai.trialVerifyDesc')
                  : trialStatus === 'exhausted' || trialStatus === 'already_claimed'
                    ? t('ai.trialExhaustedDesc')
                    : trialStatus === 'daily_limit_reached'
                      ? t('ai.trialDailyLimitDesc')
                      : trialStatus === 'global_cap_reached'
                        ? t('ai.trialPausedDesc')
                        : t('ai.noKeyDescription')}
              </p>
              <div className="flex flex-wrap gap-2">
                {aiKeys?.proCheckoutEnabled &&
                  (trialStatus === 'exhausted' ||
                    trialStatus === 'already_claimed' ||
                    trialStatus === 'daily_limit_reached' ||
                    trialStatus === 'global_cap_reached') && (
                    <Button variant="primary" asChild className="self-start text-sm">
                      <Link to="/billing" className="no-underline">
                        {t('ai.trialUpgradeCta')}
                      </Link>
                    </Button>
                  )}
                <Button
                  variant={
                    aiKeys?.proCheckoutEnabled &&
                    (trialStatus === 'exhausted' ||
                      trialStatus === 'already_claimed' ||
                      trialStatus === 'daily_limit_reached' ||
                      trialStatus === 'global_cap_reached')
                      ? 'secondary'
                      : 'primary'
                  }
                  asChild
                  className="self-start text-sm"
                >
                  <Link to="/profile" className="no-underline">
                    {t('ai.noKeyAction')}
                  </Link>
                </Button>
              </div>
            </div>
          )}

          {/* Avviso pagina PDF scansionata senza OCR: fallback Vision automatico + scorciatoia OCR */}
          {isScannedPdfPageVisionReady && (
            <div
              role="status"
              data-testid={isModalView ? undefined : 'tutor-scanned-vision-notice'}
              className="p-3 rounded-xl bg-surface-muted border border-border flex flex-wrap items-center justify-between gap-2 shrink-0"
            >
              <span className="text-xs text-text leading-snug min-w-0 flex-1">
                {t('studio.tutorScannedPageVisionNotice', {
                  page: String(Math.max(1, tutorScope?.rangeFrom ?? 1)),
                })}
              </span>
              {ocrStatus === 'recommended' && onTriggerOcrFromTutor && (
                <button
                  type="button"
                  data-testid={isModalView ? undefined : 'tutor-trigger-ocr-btn'}
                  onClick={() => {
                    if (isModalView) {
                      setExpandedModalOpen(false);
                    }
                    onTriggerOcrFromTutor();
                  }}
                  className="min-h-touch px-3 rounded-lg border border-ink bg-surface hover:bg-surface-muted text-ink text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <ScanText size={14} strokeWidth={2} aria-hidden="true" />
                  <span>{t('studio.tutorScannedPageRunOcr')}</span>
                </button>
              )}
            </div>
          )}

          {compactStudioMode ? (
            history.length === 0 &&
            !responseText &&
            !streaming &&
            !activeSnip &&
            !composerQuoteText &&
            !isScannedPdfPageVisionReady ? (
              <div className="p-3 rounded-xl bg-surface-muted border border-border shrink-0">
                <p className="m-0 text-xs text-text-muted leading-relaxed">
                  {onStartSnip ? t('studio.tutorEmptyHintPdf') : t('studio.tutorEmptyHintText')}
                </p>
              </div>
            ) : null
          ) : (
            !activeSnip &&
            !composerQuoteText && (
              <p className="m-0 text-xs text-text-muted leading-relaxed">{t('ai.noSelectionHint')}</p>
            )
          )}

          {/* Avviso costo stimato per capitolo lungo (F-43) */}
          {pendingChapterRun && (
            <div
              role="alert"
              data-testid={isModalView ? undefined : 'ai-chapter-cost-warning'}
              className="p-3.5 rounded-lg border border-border-strong bg-surface flex flex-col gap-2 shrink-0"
            >
              <span className="text-sm font-semibold">
                {t('ai.chunkWarningTitle', {
                  words: String(pendingChapterRun.estimate.wordCount),
                  chunks: String(pendingChapterRun.estimate.chunkCount),
                })}
              </span>
              <p className="m-0 text-xs text-text-muted leading-relaxed">
                {t('ai.chunkWarningBody', {
                  chunks: String(pendingChapterRun.estimate.chunkCount),
                  model: pendingChapterRun.estimate.model,
                  cost: String(pendingChapterRun.estimate.estimatedCostUsd),
                })}
              </p>
              <div className="flex gap-2 justify-end">
                <Button
                  variant="secondary"
                  onClick={() => setPendingChapterRun(null)}
                  className="text-xs"
                >
                  {t('ai.cancelChunkedRun')}
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    const run = pendingChapterRun;
                    setPendingChapterRun(null);
                    void executeStreaming(run.action, chapterBubbleLabel(run.action), {
                      chapterText: run.chapterText,
                    });
                  }}
                  className="text-xs"
                >
                  {t('ai.confirmChunkedRun')}
                </Button>
              </div>
            </div>
          )}

          {/* Cronologia turni precedenti nella sessione Tutor */}
          {history.map((turn) => (
            <div key={turn.id} className="flex flex-col gap-2 pt-1 border-b border-border pb-3 shrink-0">
              <div className="self-end max-w-[88%] px-3.5 py-2 rounded-xl bg-ink-solid text-on-ink text-xs font-medium leading-snug flex flex-col gap-1.5">
                {turn.snipImageUrl && (
                  <button
                    type="button"
                    aria-label={t('studio.snipZoomAria')}
                    onClick={() =>
                      setZoomImage({
                        src: turn.snipImageUrl!,
                        pageNumber: turn.snipCapture?.pageNumber,
                      })
                    }
                    className="self-start min-h-touch min-w-touch p-1 rounded bg-white border-0 cursor-pointer"
                  >
                    <img
                      src={turn.snipImageUrl}
                      alt=""
                      className="max-h-20 w-auto object-contain rounded-xs"
                    />
                  </button>
                )}
                {!turn.snipImageUrl && turn.quote && (
                  <div
                    className="px-2.5 py-1.5 rounded-lg flex flex-col gap-1"
                    style={{ backgroundColor: 'rgba(255,255,255,0.12)' }}
                  >
                    {turn.quoteAttachment?.locationLabel && onJumpToQuote && (
                      <button
                        type="button"
                        title={t('studio.quoteJumpAria', {
                          location: turn.quoteAttachment.locationLabel,
                        })}
                        onClick={() => {
                          if (isModalView) {
                            setExpandedModalOpen(false);
                          }
                          onJumpToQuote(turn.quoteAttachment!);
                        }}
                        className="self-start min-h-touch min-w-touch -my-2 -ml-1 px-1 rounded bg-transparent border-0 text-[11px] font-semibold text-on-ink underline cursor-pointer"
                      >
                        <span>{turn.quoteAttachment.locationLabel}</span>
                        <span aria-hidden="true">&nbsp;↗</span>
                      </button>
                    )}
                    <span className="font-reading italic text-[11px] leading-snug line-clamp-2 break-words opacity-95">
                      «{turn.quote}»
                    </span>
                  </div>
                )}
                <span>{turn.prompt}</span>
              </div>

              <MathMarkdownText
                text={turn.response}
                className={isModalView ? 'text-sm' : 'text-base-sm'}
                citationSources={citationSources}
                onJumpCitation={
                  onJumpCitation
                    ? (cit) => {
                        if (isModalView) {
                          setExpandedModalOpen(false);
                        }
                        onJumpCitation(cit);
                      }
                    : undefined
                }
              />

              <div className="flex flex-wrap items-center gap-2 justify-start">
                <button
                  type="button"
                  onClick={() => void handleSaveTurnAsNote(turn.id)}
                  className="min-h-touch px-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-surface text-xs font-medium text-ink cursor-pointer"
                >
                  {turn.savedAsNote ? (
                    <>
                      <Check size={14} strokeWidth={2} aria-hidden="true" />
                      <span>{t('ai.savedAsNoteFeedback')}</span>
                    </>
                  ) : (
                    <>
                      <Pencil size={14} strokeWidth={2} aria-hidden="true" />
                      <span>{t('ai.saveAsNoteButton')}</span>
                    </>
                  )}
                </button>
                {turn.snipCapture && onRestoreSnip && (
                  <button
                    type="button"
                    data-testid={isModalView ? undefined : 'tutor-reuse-snip-button'}
                    onClick={() => {
                      onRestoreSnip(turn.snipCapture!);
                      setTimeout(() => focusActiveComposer(), 40);
                    }}
                    className="min-h-touch px-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-surface hover:bg-surface-muted text-xs font-medium text-text cursor-pointer"
                  >
                    <Crop size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{t('studio.snipReuseButton')}</span>
                  </button>
                )}
                {turn.quoteAttachment && onRestoreQuote && (
                  <button
                    type="button"
                    data-testid={isModalView ? undefined : 'tutor-reuse-quote-button'}
                    onClick={() => {
                      onRestoreQuote(turn.quoteAttachment!);
                      setTimeout(() => focusActiveComposer(), 40);
                    }}
                    className="min-h-touch px-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-surface hover:bg-surface-muted text-xs font-medium text-text cursor-pointer"
                  >
                    <Quote size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{t('studio.quoteReuseButton')}</span>
                  </button>
                )}
              </div>
            </div>
          ))}

          {/* Turno corrente in streaming o appena completato (F-44) */}
          {promptBubble && (
            <div className="self-end max-w-[88%] px-3.5 py-2.5 rounded-xl bg-ink-solid text-on-ink text-sm leading-snug shrink-0 flex flex-col gap-1.5">
              {activeStreamSnipUrl && (
                <button
                  type="button"
                  data-testid={isModalView ? undefined : 'tutor-active-bubble-snip'}
                  aria-label={t('studio.snipZoomAria')}
                  onClick={() =>
                    setZoomImage({
                      src: activeStreamSnipUrl,
                      pageNumber: activeStreamSnipCapture?.pageNumber,
                    })
                  }
                  className="self-start min-h-touch min-w-touch p-1 rounded bg-white border-0 cursor-pointer"
                >
                  <img
                    src={activeStreamSnipUrl}
                    alt=""
                    className="max-h-20 w-auto object-contain rounded-xs"
                  />
                </button>
              )}
              {!activeStreamSnipUrl && activeStreamQuote && (
                <div
                  data-testid={isModalView ? undefined : 'tutor-active-bubble-quote'}
                  className="px-2.5 py-1.5 rounded-lg flex flex-col gap-1"
                  style={{ backgroundColor: 'rgba(255,255,255,0.12)' }}
                >
                  {activeStreamQuoteAttachment?.locationLabel && onJumpToQuote && (
                    <button
                      type="button"
                      title={t('studio.quoteJumpAria', {
                        location: activeStreamQuoteAttachment.locationLabel,
                      })}
                      onClick={() => {
                        if (isModalView) {
                          setExpandedModalOpen(false);
                        }
                        onJumpToQuote(activeStreamQuoteAttachment);
                      }}
                      className="self-start min-h-touch min-w-touch -my-2 -ml-1 px-1 rounded bg-transparent border-0 text-[11px] font-semibold text-on-ink underline cursor-pointer"
                    >
                      <span>{activeStreamQuoteAttachment.locationLabel}</span>
                      <span aria-hidden="true">&nbsp;↗</span>
                    </button>
                  )}
                  <span className="font-reading italic text-xs leading-snug line-clamp-2 break-words opacity-95">
                    «{activeStreamQuote}»
                  </span>
                </div>
              )}
              <span>{promptBubble}</span>
            </div>
          )}

          {(streaming || capturingPage || responseText || errorText) && (
            <div className="flex flex-col gap-2.5 shrink-0">
              {errorText && (
                <div
                  role="alert"
                  data-testid={isModalView ? undefined : 'ai-error-banner'}
                  className="p-3 rounded-md border border-danger-border bg-surface text-danger text-xs flex flex-col gap-2"
                >
                  <span>{errorText}</span>
                  {(errorCode === PRO_BUDGET_EXCEEDED_CODE || errorCode === TRIAL_BUDGET_EXCEEDED_CODE) && (
                    <div className="flex flex-wrap gap-3">
                      {errorCode === TRIAL_BUDGET_EXCEEDED_CODE && aiKeys?.proCheckoutEnabled && (
                        <Link to="/billing" className="self-start text-ink font-semibold underline">
                          {t('ai.trialUpgradeCta')}
                        </Link>
                      )}
                      <Link to="/profile" className="self-start text-ink font-semibold underline">
                        {t('ai.proBudgetExceededAction')}
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {responseText ? (
                <MathMarkdownText
                  testId={isModalView ? 'ai-stream-output-modal' : 'ai-stream-output'}
                  text={responseText}
                  className={isModalView ? 'text-sm' : 'text-base-sm'}
                  citationSources={citationSources}
                  onJumpCitation={
                    onJumpCitation
                      ? (cit) => {
                          if (isModalView) {
                            setExpandedModalOpen(false);
                          }
                          onJumpCitation(cit);
                        }
                      : undefined
                  }
                />
              ) : capturingPage ? (
                <span className="text-xs text-text-muted">{t('studio.tutorCapturingPage')}</span>
              ) : (
                streaming && <span className="text-xs text-text-muted">{t('ai.generating')}</span>
              )}

              {wasStopped && (
                <span className="text-xs font-medium text-text-muted">{t('ai.stoppedBadge')}</span>
              )}

              {!streaming && responseText && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid={isModalView ? undefined : 'ai-save-as-note-button'}
                    onClick={() => void handleSaveReplyAsNote()}
                    className="min-h-touch px-3.5 inline-flex items-center gap-1.5 rounded-md border border-ink bg-surface text-ink text-xs font-semibold cursor-pointer"
                  >
                    {noteSavedFeedback ? (
                      <>
                        <Check size={15} strokeWidth={2} aria-hidden="true" />
                        <span>{t('ai.savedAsNoteFeedback')}</span>
                      </>
                    ) : (
                      <>
                        <Pencil size={15} strokeWidth={2} aria-hidden="true" />
                        <span>{t('ai.saveAsNoteButton')}</span>
                      </>
                    )}
                  </button>

                  {activeStreamSnipCapture && onRestoreSnip && !activeSnip && (
                    <button
                      type="button"
                      data-testid={isModalView ? undefined : 'tutor-reuse-snip-button'}
                      onClick={() => {
                        onRestoreSnip(activeStreamSnipCapture);
                        setTimeout(() => focusActiveComposer(), 40);
                      }}
                      className="min-h-touch px-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-surface hover:bg-surface-muted text-xs font-medium text-text cursor-pointer"
                    >
                      <Crop size={14} strokeWidth={2} aria-hidden="true" />
                      <span>{t('studio.snipReuseButton')}</span>
                    </button>
                  )}

                  {activeStreamQuoteAttachment && onRestoreQuote && !attachedQuote && (
                    <button
                      type="button"
                      data-testid={isModalView ? undefined : 'tutor-reuse-quote-button'}
                      onClick={() => {
                        onRestoreQuote(activeStreamQuoteAttachment);
                        setTimeout(() => focusActiveComposer(), 40);
                      }}
                      className="min-h-touch px-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-surface hover:bg-surface-muted text-xs font-medium text-text cursor-pointer"
                    >
                      <Quote size={14} strokeWidth={2} aria-hidden="true" />
                      <span>{t('studio.quoteReuseButton')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid={isModalView ? undefined : 'ai-suggest-cards-button'}
                    disabled={suggestingCards}
                    onClick={() => void handleSuggestCards()}
                    className="min-h-touch px-3.5 inline-flex items-center gap-1.5 rounded-md border-0 text-xs font-semibold cursor-pointer"
                    style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                  >
                    <Layers size={15} strokeWidth={2} aria-hidden="true" />
                    <span>
                      {suggestingCards ? t('ai.suggestingCards') : t('ai.suggestCardsButton')}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Proposte di flashcard modificabili/scartabili senza salvataggio automatico (F-46) */}
          {proposedCards.length > 0 && (
            <div
              data-testid={isModalView ? undefined : 'ai-proposed-cards'}
              className="flex flex-col gap-2.5 p-3 rounded-lg bg-surface-muted border border-border shrink-0"
            >
              <span className="text-xs font-semibold text-text-muted">
                {t('ai.proposedCardsTitle')}
              </span>
              {proposedCards.map((card, index) => {
                const isSavingCard = Boolean(savingCardIds[card.clientId]);
                const canSaveCard =
                  !isSavingCard && Boolean(card.front.trim()) && Boolean(card.back.trim());
                return (
                <div
                  key={card.clientId}
                  className="p-2.5 rounded-md bg-surface border border-border flex flex-col gap-2"
                >
                  <input
                    type="text"
                    aria-label={`${t('ai.cardFrontLabel')} ${index + 1}`}
                    value={card.front}
                    onChange={(e) => {
                      const val = e.target.value;
                      setProposedCards((prev) =>
                        prev.map((c) => (c.clientId === card.clientId ? { ...c, front: val } : c))
                      );
                    }}
                    className="min-h-touch px-2.5 rounded-md border border-border-strong bg-paper text-xs font-medium text-text"
                  />
                  <textarea
                    rows={2}
                    aria-label={`${t('ai.cardBackLabel')} ${index + 1}`}
                    value={card.back}
                    onChange={(e) => {
                      const val = e.target.value;
                      setProposedCards((prev) =>
                        prev.map((c) => (c.clientId === card.clientId ? { ...c, back: val } : c))
                      );
                    }}
                    className="p-2 rounded-md border border-border-strong bg-paper text-xs text-text resize-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={isSavingCard}
                      onClick={() =>
                        setProposedCards((prev) =>
                          prev.filter((c) => c.clientId !== card.clientId)
                        )
                      }
                      className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer disabled:opacity-50"
                    >
                      {t('ai.discardCard')}
                    </button>
                    <button
                      type="button"
                      data-testid={isModalView ? undefined : 'ai-confirm-card-button'}
                      disabled={!canSaveCard}
                      onClick={() => {
                        if (!canSaveCard) {
                          return;
                        }
                        const normalizedType: CardType = card.type === 'cloze' ? 'cloze' : 'qa';
                        const trimmedFront = card.front.trim();
                        const trimmedBack = card.back.trim();
                        const inlineCit = extractNoteContextCitation(
                          `${trimmedFront} ${trimmedBack}`,
                          citationSources
                        ).citation;
                        const confirmOptions: ConfirmAiCardOptions = {
                          attachedToSelection: card.meta.attachedToSelection,
                          scope: card.meta.scope,
                          documentId: card.meta.documentId,
                          citation: inlineCit ? `[${inlineCit.label}]` : card.meta.citation,
                          parsedCitation: inlineCit ?? card.meta.parsedCitation,
                          originQuote: card.meta.originQuote,
                          quoteAttachment: card.meta.quoteAttachment,
                        };
                        setSavingCardIds((prev) => ({ ...prev, [card.clientId]: true }));
                        setErrorText(null);
                        void (async () => {
                          try {
                            if (onConfirmCard) {
                              await onConfirmCard(
                                normalizedType,
                                trimmedFront,
                                trimmedBack,
                                confirmOptions
                              );
                            } else {
                              await onSaveAsNote(
                                `Q: ${trimmedFront}\nA: ${trimmedBack}`,
                                Boolean(selectedQuote)
                              );
                            }
                            setProposedCards((prev) =>
                              prev.filter((c) => c.clientId !== card.clientId)
                            );
                          } catch (err) {
                            setErrorCode(err instanceof ApiError ? err.code : null);
                            setErrorText(
                              err instanceof ApiError
                                ? describeAiError(err, t, locale)
                                : t('states.errorDefault')
                            );
                          } finally {
                            setSavingCardIds((prev) => {
                              if (!prev[card.clientId]) {
                                return prev;
                              }
                              const next = { ...prev };
                              delete next[card.clientId];
                              return next;
                            });
                          }
                        })();
                      }}
                      className="min-h-touch px-3 rounded-md border-0 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                    >
                      {onConfirmCard ? t('ai.saveCardButton') : t('ai.saveCardAsNote')}
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Barra inferiore fissata: Suggerimenti che compilano il composer + Composer multimodale unificato */}
        <div className="pt-2.5 border-t border-border flex flex-col gap-2 shrink-0 relative">
          {activeSnip ? (
            /* 4 chip di suggerimento neutri (nessuno preselezionato): compilano la textarea senza inviare */
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  {
                    id: 'translate' as const,
                    testId: 'tutor-snip-action-translate',
                    label: t('studio.snipActionTranslate'),
                  },
                  {
                    id: 'math' as const,
                    testId: 'tutor-snip-action-math',
                    label: t('studio.snipActionMath'),
                  },
                  {
                    id: 'figure' as const,
                    testId: 'tutor-snip-action-figure',
                    label: t('studio.snipActionFigure'),
                  },
                  {
                    id: 'code' as const,
                    testId: 'tutor-snip-action-code',
                    label: t('studio.snipActionCode'),
                  },
                ] as const
              ).map((chip) => {
                const isSelected = selectedPresetChip === `snip:${chip.id}`;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    data-testid={isModalView ? undefined : chip.testId}
                    aria-pressed={isSelected}
                    disabled={!hasAnyKey || streaming || capturingPage}
                    onClick={() => handleSnipPresetClick(chip.id)}
                    className={`min-h-touch px-3 rounded-pill border text-xs cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      isSelected
                        ? 'border-ink-solid bg-ink-solid text-on-ink font-semibold'
                        : 'border-border bg-surface hover:bg-surface-muted text-text font-medium'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(['explain', 'summarize', 'translate'] as const).map((act) => {
                const isSelected = selectedPresetChip === `text:${act}`;
                return (
                  <button
                    key={act}
                    type="button"
                    data-testid={isModalView ? undefined : `ai-action-${act}`}
                    aria-pressed={isSelected}
                    disabled={!canRunQuickActions}
                    onClick={() => handleQuickTextAction(act)}
                    className={`min-h-touch px-3 rounded-pill border text-xs cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      isSelected
                        ? 'border-ink-solid bg-ink-solid text-on-ink font-semibold'
                        : 'border-border bg-surface hover:bg-surface-muted text-text font-medium'
                    }`}
                  >
                    {t(`ai.actions.${act}`)}
                  </button>
                );
              })}
              {!compactStudioMode &&
                (['chapter_summary', 'chapter_questions'] as const).map((act) => (
                  <button
                    key={act}
                    type="button"
                    data-testid={`ai-action-${act}`}
                    disabled={!hasAnyKey || streaming}
                    onClick={() => void handleChapterActionClick(act)}
                    className="min-h-touch px-3 rounded-pill border border-border bg-surface hover:bg-surface-muted text-xs font-medium text-text cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {t(`ai.actions.${act}`)}
                  </button>
                ))}
            </div>
          )}

          <form
            data-testid={isModalView ? 'tutor-composer-modal' : 'tutor-composer'}
            onSubmit={handleAskSubmit}
            className="rounded-2xl border border-border-strong bg-paper focus-within:border-ink px-2.5 py-2 flex flex-col gap-2 shadow-card relative transition-colors"
          >
            {/* Allegato compatto dentro il composer: Ritaglio visivo oppure Citazione testuale */}
            {activeSnip ? (
              <div
                data-testid={isModalView ? undefined : 'tutor-snip-preview'}
                aria-label={t('studio.tutorAttachedSnipAria')}
                className="flex items-center gap-2 p-1.5 rounded-xl bg-surface-muted border border-amber"
              >
                <button
                  type="button"
                  data-testid={isModalView ? undefined : 'tutor-snip-zoom-btn'}
                  aria-label={t('studio.snipZoomAria')}
                  onClick={() =>
                    setZoomImage({
                      src: activeSnip.imageDataUrl,
                      pageNumber: activeSnip.pageNumber,
                    })
                  }
                  className="relative w-14 h-14 min-w-touch min-h-touch shrink-0 rounded-lg bg-white border border-border p-1 inline-flex items-center justify-center overflow-hidden cursor-pointer group"
                >
                  <img
                    src={activeSnip.imageDataUrl}
                    alt={t('studio.snipImageAlt', { page: activeSnip.pageNumber })}
                    className="max-w-full max-h-full object-contain"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded bg-paper/90 text-text inline-flex items-center justify-center opacity-80 group-hover:opacity-100"
                  >
                    <ZoomIn size={11} strokeWidth={2} />
                  </span>
                </button>

                <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <span className="text-xs font-semibold text-ink truncate">
                    {activeSnip.isFullPageAutoVision
                      ? t('studio.tutorAutoPageVisionBadge', { page: activeSnip.pageNumber })
                      : t('studio.snipPreviewTitle')}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {onJumpToSnipPage && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isModalView) {
                            setExpandedModalOpen(false);
                          }
                          onJumpToSnipPage(activeSnip.pageNumber);
                        }}
                        className="min-h-touch min-w-touch px-2 rounded-md border border-border bg-surface text-xs font-semibold text-ink cursor-pointer"
                      >
                        p. {activeSnip.pageNumber} ↗
                      </button>
                    )}
                    {onEditSnip && activeSnip.rect && !activeSnip.isFullPageAutoVision && (
                      <button
                        type="button"
                        data-testid={isModalView ? undefined : 'tutor-edit-snip'}
                        aria-label={t('studio.snipEditAria')}
                        onClick={() => {
                          if (isModalView) {
                            setExpandedModalOpen(false);
                          }
                          onEditSnip(activeSnip);
                        }}
                        className="min-h-touch min-w-touch px-2.5 rounded-md border border-border bg-surface hover:bg-surface-muted text-xs font-medium text-text cursor-pointer"
                      >
                        {t('studio.snipEditButton')}
                      </button>
                    )}
                  </div>
                </div>

                {onClearSnip && (
                  <button
                    type="button"
                    data-testid={isModalView ? undefined : 'tutor-clear-snip'}
                    aria-label={t('studio.snipClearAria')}
                    onClick={onClearSnip}
                    className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
                  >
                    <X size={16} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </div>
            ) : composerQuoteText ? (
              <ComposerQuoteAttachment
                quote={composerQuoteText}
                headingLabel={
                  activeStreamAction === 'chapter_summary' ||
                  activeStreamAction === 'chapter_questions'
                    ? tutorScope?.renderKind === 'media' && !tutorScope?.activeChapterRange
                      ? t('ai.basedOnVideo')
                      : t('ai.basedOnChapter')
                    : attachedQuote?.locationLabel && !onJumpToQuote
                      ? t('ai.basedOnPassageWithLoc', { location: attachedQuote.locationLabel })
                      : t('ai.basedOnPassage')
                }
                locationLabel={
                  attachedQuote && attachedQuote.quote === composerQuoteText
                    ? attachedQuote.locationLabel
                    : undefined
                }
                locationJumpAria={
                  attachedQuote?.locationLabel
                    ? t('studio.quoteJumpAria', { location: attachedQuote.locationLabel })
                    : undefined
                }
                onJumpLocation={
                  attachedQuote && onJumpToQuote
                    ? () => {
                        if (isModalView) {
                          setExpandedModalOpen(false);
                        }
                        onJumpToQuote(attachedQuote);
                      }
                    : undefined
                }
                ariaLabel={t('studio.tutorAttachedQuoteAria')}
                expandLabel={t('studio.quoteExpand')}
                collapseLabel={t('studio.quoteCollapse')}
                closeAriaLabel={t('annotations.closeSelection')}
                isModalView={isModalView}
                onClear={
                  onClearSelection
                    ? () => {
                        setPassageUsed('');
                        onClearSelection();
                      }
                    : undefined
                }
              />
            ) : null}

            <div className="flex items-end gap-1.5">
              {onStartSnip && !isOffline && !isGuest && (
                <button
                  type="button"
                  data-testid={isModalView ? 'tutor-composer-snip-modal' : 'tutor-composer-snip'}
                  aria-label={t('studio.snipComposerButtonAria')}
                  title={t('studio.snipButtonLabel')}
                  disabled={streaming || capturingPage}
                  onClick={() => {
                    if (isModalView) {
                      setExpandedModalOpen(false);
                    }
                    onStartSnip();
                  }}
                  className="w-11 h-11 min-w-touch min-h-touch inline-flex items-center justify-center rounded-full border border-border bg-surface hover:bg-surface-muted text-ink cursor-pointer shrink-0 disabled:opacity-40"
                  style={{ borderRadius: '9999px' }}
                >
                  <Crop size={17} strokeWidth={2} aria-hidden="true" />
                </button>
              )}

              <label htmlFor={qInputId} className="sr-only">
                {t('ai.askLabel')}
              </label>
              <textarea
                ref={qRef}
                id={qInputId}
                rows={1}
                data-testid={isModalView ? 'ai-question-input-modal' : 'ai-question-input'}
                disabled={!canComposeQuestion}
                value={questionDraft}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setQuestionDraft(nextVal);
                  if (!nextVal.trim()) {
                    setSelectedPresetChip(null);
                  }
                }}
                onKeyDown={handleComposerKeyDown}
                placeholder={
                  activeSnip ? t('studio.snipQuestionPlaceholder') : t('ai.askPlaceholder')
                }
                className="flex-grow min-w-0 min-h-touch max-h-36 py-2.5 px-1 border-0 bg-transparent text-base sidebar:text-sm leading-snug text-text placeholder:text-text-muted focus:outline-none resize-none overflow-y-auto disabled:opacity-50"
              />
              {streaming ? (
                <button
                  type="button"
                  data-testid={isModalView ? 'ai-stop-button-modal' : 'ai-stop-button'}
                  aria-label={t('ai.stopButton')}
                  title={t('ai.stopButton')}
                  onClick={handleStop}
                  className="w-11 h-11 min-w-touch min-h-touch inline-flex items-center justify-center rounded-full border-2 border-danger bg-surface text-danger hover:bg-surface-muted cursor-pointer shrink-0 transition-colors"
                  style={{ borderRadius: '9999px' }}
                >
                  <Square size={15} fill="currentColor" strokeWidth={2} aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="submit"
                  data-testid={isModalView ? 'ai-send-question-modal' : 'ai-send-question'}
                  aria-label={t('ai.sendQuestionAria')}
                  title={t('ai.sendQuestionAria')}
                  disabled={!canComposeQuestion || capturingPage || !questionDraft.trim()}
                  className="w-11 h-11 min-w-touch min-h-touch inline-flex items-center justify-center rounded-full bg-ink-solid text-on-ink border-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0 transition-opacity"
                  style={{ borderRadius: '9999px' }}
                >
                  <ArrowUp size={18} strokeWidth={2.25} aria-hidden="true" />
                </button>
              )}
            </div>
          </form>

          {!compactStudioMode && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-text-muted mr-1">
                  {t('ai.responseLanguageLabel')}:
                </span>
                {(
                  [
                    { value: 'ui', label: t('ai.langUi') },
                    { value: 'content', label: t('ai.langContent') },
                    { value: 'it', label: t('ai.langIt') },
                    { value: 'en', label: t('ai.langEn') },
                  ] as const
                ).map((opt) => (
                  <Chip
                    key={opt.value}
                    active={replyLangMode === opt.value}
                    onClick={() => setReplyLangMode(opt.value)}
                  >
                    {opt.label}
                  </Chip>
                ))}
              </div>

              <span className="text-xs text-text-muted leading-snug">
                {t('ai.privacyFooter', { lang: activeLangDisplay })}
              </span>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3 h-full min-h-0 flex-1 relative text-text">
      {!hideHeader && (
        <div className="flex items-center gap-2 shrink-0">
          <h2 className="m-0 text-lg font-semibold flex-grow">{t('ai.panelTitle')}</h2>
          <span
            data-testid="ai-provider-badge"
            className="text-xs text-text-muted px-2.5 py-1 border border-border rounded-pill"
          >
            {activeProvider
              ? t('ai.providerBadge', { provider: PROVIDER_NAMES[activeProvider] })
              : aiKeysLoaded
                ? t('ai.noKeyBadge')
                : '…'}
          </span>
          <button
            type="button"
            aria-label={t('ai.closePanelAria')}
            onClick={onClose}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text cursor-pointer"
          >
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      )}

      {!compactStudioMode && hasAnyKey && models.length > 0 && (
        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor={modelSelectId} className="text-xs font-medium text-text-muted shrink-0">
            {t('profile.defaultModelLabel')}
          </label>
          <select
            id={modelSelectId}
            data-testid="ai-panel-model-select"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="min-h-touch flex-grow min-w-0 px-2.5 rounded-md border border-border-strong bg-surface text-xs text-text"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {renderTutorBody(false)}

      {/* Modale ampia centrata «Tutor Espanso» (⤢ Espandi, Decisione 1A) */}
      <Dialog.Root open={expandedModalOpen} onOpenChange={setExpandedModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-overlay z-[60]" />
          <Dialog.Content
            aria-describedby={undefined}
            data-testid="tutor-expanded-modal"
            className="fixed z-[70] left-2 right-2 bottom-2 top-auto sidebar:left-1/2 sidebar:right-auto sidebar:bottom-auto sidebar:top-1/2 sidebar:w-[min(92vw,880px)] sidebar:-translate-x-1/2 sidebar:-translate-y-1/2 h-[85vh] max-h-[88vh] bg-paper text-text border border-border-strong rounded-2xl shadow-floating p-5 sidebar:p-6 flex flex-col gap-3 focus:outline-none"
          >
            <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-border shrink-0">
              <div className="min-w-0 flex flex-col gap-0.5">
                <Dialog.Title className="m-0 text-lg font-bold text-text">
                  {t('studio.tutorModalTitle')}
                </Dialog.Title>
                <span className="text-xs text-text-muted truncate">{chapterTitle}</span>
              </div>
              <Dialog.Close asChild>
                <Button variant="ghost" iconOnly aria-label={t('reader.close')}>
                  <X size={20} strokeWidth={2} aria-hidden="true" />
                </Button>
              </Dialog.Close>
            </div>

            {expandedModalOpen && renderTutorBody(true)}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Lightbox ingrandimento ritaglio visivo (z-[80], sopra la modale espansa z-[70]) */}
      <Dialog.Root
        open={Boolean(zoomImage)}
        onOpenChange={(open) => {
          if (!open) {
            setZoomImage(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-overlay z-[75]" />
          <Dialog.Content
            aria-describedby={undefined}
            data-testid="tutor-snip-lightbox"
            className="fixed z-[80] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(94vw,920px)] max-h-[90vh] bg-paper text-text border border-border-strong rounded-2xl shadow-floating p-4 flex flex-col gap-3 focus:outline-none"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-border shrink-0">
              <Dialog.Title className="m-0 text-sm font-semibold text-text">
                {t('studio.snipLightboxTitle', { page: zoomImage?.pageNumber ?? 1 })}
              </Dialog.Title>
              <Dialog.Close asChild>
                <Button variant="ghost" iconOnly aria-label={t('studio.snipLightboxCloseAria')}>
                  <X size={20} strokeWidth={2} aria-hidden="true" />
                </Button>
              </Dialog.Close>
            </div>
            {zoomImage && (
              <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center rounded-xl bg-white p-2 border border-border">
                <img
                  src={zoomImage.src}
                  alt={t('studio.snipImageAlt', { page: zoomImage.pageNumber ?? 1 })}
                  className="max-h-[74vh] w-auto max-w-full object-contain"
                />
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
