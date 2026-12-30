import * as Dialog from '@radix-ui/react-dialog';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  GitBranch,
  HelpCircle,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Pencil,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useOptionalAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { useAutoGrowTextarea } from '../components/ui/useAutoGrowTextarea';
import { useI18n } from '../i18n/I18nProvider';
import {
  type AiKeysListDto,
  type AiModelOption,
  type AiRequestProvider,
  describeAiError,
  fetchAiModels,
  PRO_BUDGET_EXCEEDED_CODE,
  resolveAiRequestProvider,
  TRIAL_BUDGET_EXCEEDED_CODE,
  type VisualSnipCapture,
} from '../lib/aiApi';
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
  buildProjectMarkdownExportUrl,
  deleteProjectStudioArtifactApi,
  fetchProjectStudioArtifactsApi,
  generateProjectStudioArtifactApi,
  type ProjectHighlightItem,
  type ProjectNotebookDto,
  type ProjectSourceItem,
} from '../lib/projectsApi';
import {
  type CardFormatOption,
  countStudioWords,
  deleteStudioArtifactApi,
  doesCitationMatchCurrentUnit,
  doesLocatorMatchCurrentUnit,
  estimateStudioCostUsd,
  extractNoteContextCitation,
  FEYNMAN_MAX_CHARS,
  FEYNMAN_MIN_CHARS,
  fetchStudioArtifactsApi,
  type FeynmanPayload,
  formatCurrentUnitCitation,
  formatFeynmanAsMarkdown,
  formatSummaryAsMarkdown,
  generateStudioArtifactApi,
  MAX_STUDIO_RANGE_MEDIA_SECONDS,
  MAX_STUDIO_RANGE_PAGES,
  MAX_STUDIO_RANGE_WORDS,
  type MindMapPayload,
  type MindmapDepthOption,
  type ParsedStudioCitation,
  parseStudioCitation,
  type QuizDifficultyOption,
  type QuizPayload,
  type StudioArtifactItem,
  type StudioProposedCard,
  type StudioRangeMode,
  type StudioToolKind,
  type SummaryPayload,
  type SummaryStyleOption,
} from '../lib/studioApi';
import type { ReaderLayout, ReaderTheme } from '../lib/readerApi';
import { buildAnkiExportUrl, type CardItem, type CardType } from '../lib/studyApi';
import {
  type ActiveChapterRangeInfo,
  AiPanelContent,
  type ConfirmAiCardOptions,
  type SaveAiNoteOptions,
  type TutorQuoteAttachment,
  type TutorScopeControl,
  type TutorScopeMode,
} from './AiPanel';
import { MathMarkdownText, preloadKatex } from './MathMarkdownText';
import { StudioMindMap } from './StudioMindMap';

interface PendingStudioJob {
  jobId: string;
  kind: StudioToolKind;
  rangeLabel: string;
  controller: AbortController;
}

export type WorkspaceRightTab = 'ai' | 'tutor' | 'notebook';

export interface ExternalRangePreset {
  token: string;
  mode: 'chapter' | 'range' | 'full_media';
  start: number;
  end: number;
  chapterTitle?: string;
  targetTab?: 'ai' | 'tutor';
}

type OpenStudioViewer =
  | { type: 'artifact'; artifactId: string }
  | { type: 'deck' }
  | { type: 'saved_cards' }
  | null;

type NotebookSectionFilter = 'all' | 'highlights' | 'cards' | 'notes';

const PROVIDER_DISPLAY: Record<AiRequestProvider, string> = {
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  pro: 'AI Pro',
  trial: 'AI Prova',
};

const STUDIO_TOOL_PREFS_STORAGE_KEY = 'ancora_studio_tool_prefs_v1';
const LONG_NOTE_CHAR_THRESHOLD = 240;
const LONG_NOTE_LINE_THRESHOLD = 4;
const LONG_CARD_CHAR_THRESHOLD = 160;

function isLongNotebookNote(cleanBody: string): boolean {
  const trimmed = cleanBody.trim();
  if (trimmed.length > LONG_NOTE_CHAR_THRESHOLD) {
    return true;
  }
  const nonEmptyLines = trimmed.split(/\r?\n/).filter((line) => line.trim().length > 0);
  return nonEmptyLines.length >= LONG_NOTE_LINE_THRESHOLD;
}

function isLongNotebookHighlight(quote: string, note?: string | null): boolean {
  const q = quote.trim();
  const n = (note ?? '').trim();
  if (isLongNotebookNote(q) || (n.length > 0 && isLongNotebookNote(n))) {
    return true;
  }
  return n.length > 0 && q.length + n.length > 260;
}

function isLongNotebookCard(front: string, back: string): boolean {
  const f = front.trim();
  const b = back.trim();
  if (f.length > LONG_CARD_CHAR_THRESHOLD || b.length > LONG_CARD_CHAR_THRESHOLD) {
    return true;
  }
  const backLines = b.split(/\r?\n/).filter((line) => line.trim().length > 0);
  return backLines.length >= LONG_NOTE_LINE_THRESHOLD;
}

function formatCollapsedNotePreview(cleanBody: string): string {
  return cleanBody
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\r?\n{2,}/g, ' · ')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface StoredStudioToolPrefs {
  summaryStyle: SummaryStyleOption;
  mindmapDepth: MindmapDepthOption;
  cardCount: 5 | 8 | 12;
  cardFormat: CardFormatOption;
  questionCount: 3 | 5 | 8;
  quizDifficulty: QuizDifficultyOption;
}

const DEFAULT_STUDIO_TOOL_PREFS: StoredStudioToolPrefs = {
  summaryStyle: 'deep',
  mindmapDepth: 'detailed',
  cardCount: 8,
  cardFormat: 'mixed',
  questionCount: 5,
  quizDifficulty: 'exam',
};

function readStoredStudioToolPrefs(): StoredStudioToolPrefs {
  if (typeof window === 'undefined') {
    return DEFAULT_STUDIO_TOOL_PREFS;
  }
  try {
    const raw = window.localStorage.getItem(STUDIO_TOOL_PREFS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_STUDIO_TOOL_PREFS;
    }
    const parsed = JSON.parse(raw) as Partial<StoredStudioToolPrefs>;
    return {
      summaryStyle:
        parsed.summaryStyle === 'essentials' || parsed.summaryStyle === 'formulas'
          ? parsed.summaryStyle
          : 'deep',
      mindmapDepth: parsed.mindmapDepth === 'overview' ? 'overview' : 'detailed',
      cardCount: parsed.cardCount === 5 || parsed.cardCount === 12 ? parsed.cardCount : 8,
      cardFormat:
        parsed.cardFormat === 'qa' || parsed.cardFormat === 'cloze' ? parsed.cardFormat : 'mixed',
      questionCount:
        parsed.questionCount === 3 || parsed.questionCount === 8 ? parsed.questionCount : 5,
      quizDifficulty: parsed.quizDifficulty === 'recall' ? 'recall' : 'exam',
    };
  } catch {
    return DEFAULT_STUDIO_TOOL_PREFS;
  }
}

export interface ProjectWorkspacePropsContext {
  projectId: string;
  projectTitle: string;
  sources: ProjectSourceItem[];
  notebook: ProjectNotebookDto;
  onAddProjectNote: (body: string) => Promise<void>;
  onJumpToProjectHighlight: (hl: ProjectHighlightItem) => void;
  onOpenProjectSource?: (documentId: string) => void;
}

export interface ReaderViewSettingsControl {
  theme: ReaderTheme;
  layout: ReaderLayout;
  onChangeTheme: (nextTheme: ReaderTheme) => void;
  onChangeLayout: (nextLayout: ReaderLayout) => void;
}

interface StudioWorkspacePanelProps {
  documentId: string;
  projectContext?: ProjectWorkspacePropsContext | null;
  readerViewControl?: ReaderViewSettingsControl | null;
  documentLanguage: string | null;
  renderKind: 'pdf' | 'ebook' | 'media';
  currentUnit: number;
  totalUnits: number;
  readerReadyTick?: number;
  chapterTitle: string;
  activeTab: WorkspaceRightTab;
  onChangeTab: (tab: WorkspaceRightTab) => void;
  externalRangePreset: ExternalRangePreset | null;
  activeChapterRange?: ActiveChapterRangeInfo | null;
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
  ocrStatus?: string | null;
  onTriggerOcrFromTutor?: () => void;
  initialAction?: 'explain' | 'suggest_cards' | 'chapter_summary' | null;
  actionTriggerId?: number;
  aiKeys: AiKeysListDto | null;
  onRefreshAiKeys?: () => void;
  defaultResponseLanguage: string;
  highlights: HighlightItem[];
  notes: NoteItem[];
  cards?: CardItem[];
  colorFilter: HighlightColor | 'all';
  onChangeColorFilter: (color: HighlightColor | 'all') => void;
  extractUnitRangeText: (fromUnit: number, toUnit: number) => Promise<string>;
  getActiveSectionText: () => string;
  getChapterSummaryText?: () => string;
  onJumpCitation: (target: ParsedStudioCitation) => void;
  onJumpToHighlight: (hl: HighlightItem) => void;
  onJumpToCard?: (card: CardItem) => void;
  onSaveAsNote: (
    noteBody: string,
    attachToSelection: boolean,
    options?: SaveAiNoteOptions
  ) => Promise<void>;
  onConfirmCard: (
    type: CardType,
    front: string,
    back: string,
    options?: ConfirmAiCardOptions
  ) => Promise<void>;
  onSaveStudioCard: (params: {
    type: CardType;
    front: string;
    back: string;
    citation: string;
    sourceDocumentId?: string | null;
  }) => Promise<void>;
  onUpdateCard?: (card: CardItem, front: string, back: string) => Promise<void>;
  onDeleteCard?: (cardId: string) => void;
  onAddFreeNote: (body: string) => Promise<void>;
  onUpdateFreeNote: (note: NoteItem, nextBody: string) => Promise<void>;
  onDeleteFreeNote: (noteId: string) => void;
  onUpdateHighlightNote: (
    hl: HighlightItem,
    nextNote: string,
    nextColor?: HighlightColor
  ) => Promise<void>;
  onDeleteHighlight: (highlightId: string) => void;
  notebookRevealSignal?: { token: number; target: 'highlights' | 'cards' | 'notes' } | null;
  onClose: () => void;
  hideCloseButton?: boolean;
  panelExpanded?: boolean;
  onTogglePanelExpanded?: () => void;
  isOffline?: boolean;
  feynmanVeilActive?: boolean;
  onRequestFeynmanVeil?: (covered: boolean) => void;
}

/**
 * Colonna destra snella + Modali centrate in stile NotebookLM (ADR 0002, F-100..F-107, NF-46):
 * - Tab `Studio AI` e `Quaderno` sempre montati in memoria (cambio scheda in 0 ms senza glitch o refresh)
 * - Popup modale centrato per `⚙️` Impostazioni Studio AI (Modello, Provider, Lingua risposta)
 * - Pillola dell'Ambito compatta su 1 riga espandibile al clic + cache dell'ambito estratto
 * - Flashcard salvate del libro sempre consultabili/modificabili nel lettore (Quaderno + Vista Mazzo)
 * - Note libere contestuali alla pagina corrente (`[p. X]` attivabile/disattivabile con badge cliccabile)
 */
export function StudioWorkspacePanel({
  documentId,
  projectContext = null,
  readerViewControl = null,
  documentLanguage,
  renderKind,
  currentUnit,
  totalUnits,
  readerReadyTick = 0,
  chapterTitle,
  activeTab,
  onChangeTab,
  externalRangePreset,
  activeChapterRange = null,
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
  ocrStatus = null,
  onTriggerOcrFromTutor,
  initialAction,
  actionTriggerId = 0,
  aiKeys,
  onRefreshAiKeys,
  defaultResponseLanguage,
  highlights,
  notes,
  cards = [],
  colorFilter,
  onChangeColorFilter,
  extractUnitRangeText,
  getActiveSectionText,
  getChapterSummaryText,
  onJumpCitation,
  onJumpToHighlight,
  onJumpToCard,
  onSaveAsNote,
  onConfirmCard,
  onSaveStudioCard,
  onUpdateCard,
  onDeleteCard,
  onAddFreeNote,
  onUpdateFreeNote,
  onDeleteFreeNote,
  onUpdateHighlightNote,
  onDeleteHighlight,
  notebookRevealSignal = null,
  onClose,
  hideCloseButton = false,
  panelExpanded = false,
  onTogglePanelExpanded,
  isOffline = false,
  feynmanVeilActive = false,
  onRequestFeynmanVeil,
}: StudioWorkspacePanelProps) {
  const { t, locale } = useI18n();
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const logout = auth?.logout;
  const isGuest = Boolean(user?.isGuest);
  const focusInputId = useId();
  const feynmanInputId = useId();
  const feynmanFocusInputId = useId();
  const freeNoteInputId = useId();
  const notebookSearchInputId = useId();
  const settingsModelSelectId = useId();
  const exportMenuId = useId();

  const keyList = Array.isArray(aiKeys?.keys) ? aiKeys.keys : [];
  const aiKeysLoaded = aiKeys !== null;
  // Fase 15 / 19: con Piano Pro o crediti di prova Studio AI funziona anche senza chiavi BYOK
  const activeProvider: AiRequestProvider | null = resolveAiRequestProvider(aiKeys);
  const hasAnyKey = keyList.length > 0 || activeProvider === 'pro' || activeProvider === 'trial';
  const providerDefaultModel =
    activeProvider === 'pro'
      ? (aiKeys?.proDefaultModel ?? null)
      : activeProvider === 'trial'
        ? (aiKeys?.trialDefaultModel ?? null)
        : (aiKeys?.defaultModel ?? null);
  const trialBudget = aiKeys?.trialBudget ?? null;
  const trialStatus = trialBudget?.status ?? null;
  const trialRemainingPct = trialBudget ? Math.max(0, 100 - trialBudget.usedPercent) : 0;

  const [availableModels, setAvailableModels] = useState<AiModelOption[]>([]);
  const [overrideModel, setOverrideModel] = useState<string>(providerDefaultModel ?? '');
  const [overrideReplyLang, setOverrideReplyLang] = useState<string>(
    defaultResponseLanguage || 'ui'
  );
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);

  // --- Stato Ambito AI (configurabile nel modale strumento) + Cache anti-refresh (F-101, F-115, NF-46) ---
  const [rangeMode, setRangeMode] = useState<StudioRangeMode>(() =>
    projectContext ? 'project_sources' : 'page'
  );
  const [rangeFrom, setRangeFrom] = useState<number>(() => Math.max(1, currentUnit));
  const [rangeTo, setRangeTo] = useState<number>(() => Math.max(1, currentUnit));
  const [chapterPresetTitle, setChapterPresetTitle] = useState<string | null>(null);
  const [extractedRangeText, setExtractedRangeText] = useState<string>('');
  const [extractingRange, setExtractingRange] = useState(
    () => !projectContext && Boolean(documentId)
  );
  const lastExtractedKeyRef = useRef<string>('');
  const hasExtractedTextRef = useRef<boolean>(false);
  const sharedRangeCacheRef = useRef<Map<string, string>>(new Map());

  // --- Stato Ambito dedicato al Tutor (Pillola Contesto stile NotebookLM, F-108, F-114, NF-46) ---
  const [tutorRangeMode, setTutorRangeMode] = useState<TutorScopeMode>(() =>
    projectContext ? 'project_sources' : 'page'
  );
  const [tutorRangeFrom, setTutorRangeFrom] = useState<number>(() => Math.max(1, currentUnit));
  const [tutorRangeTo, setTutorRangeTo] = useState<number>(() => Math.max(1, currentUnit));
  const [tutorChapterTitle, setTutorChapterTitle] = useState<string | null>(null);
  const [tutorPinnedChapter, setTutorPinnedChapter] = useState(false);
  const [tutorCustomText, setTutorCustomText] = useState<string>('');
  const [tutorCustomExtracting, setTutorCustomExtracting] = useState(false);

  // --- Stato Studio AI, Generazione in background stile NotebookLM & Modale «Studio Viewer» ---
  const [toolPrefs, setToolPrefs] = useState<StoredStudioToolPrefs>(() =>
    readStoredStudioToolPrefs()
  );
  const [configModalKind, setConfigModalKind] = useState<StudioToolKind | null>(null);
  const [focusDraft, setFocusDraft] = useState<string>('');
  const [artifacts, setArtifacts] = useState<StudioArtifactItem[]>([]);
  const [artifactsSourceFilter, setArtifactsSourceFilter] = useState<'all' | 'active'>('all');
  const [unreadArtifactIds, setUnreadArtifactIds] = useState<Record<string, boolean>>({});
  const [pendingJobs, setPendingJobs] = useState<PendingStudioJob[]>([]);
  const pendingJobsRef = useRef<PendingStudioJob[]>([]);
  const [openViewer, setOpenViewer] = useState<OpenStudioViewer>(null);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [studioErrorCode, setStudioErrorCode] = useState<string | null>(null);
  const [proposedDeck, setProposedDeck] = useState<StudioProposedCard[]>([]);
  const [proposedDeckRangeLabel, setProposedDeckRangeLabel] = useState<string>('');
  const [proposedDeckUnread, setProposedDeckUnread] = useState(false);
  const [savedAllCount, setSavedAllCount] = useState<number | null>(null);
  const [summarySavedIds, setSummarySavedIds] = useState<Record<string, boolean>>({});
  const [feynmanSavedIds, setFeynmanSavedIds] = useState<Record<string, boolean>>({});
  const [feynmanSavingNoteId, setFeynmanSavingNoteId] = useState<string | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, Record<string, number>>>({});
  const [feynmanOpen, setFeynmanOpen] = useState(false);
  const [feynmanDraft, setFeynmanDraft] = useState('');
  const [feynmanFocusDraft, setFeynmanFocusDraft] = useState('');
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const openViewerRef = useRef(openViewer);
  openViewerRef.current = openViewer;
  const onRequestFeynmanVeilRef = useRef(onRequestFeynmanVeil);
  onRequestFeynmanVeilRef.current = onRequestFeynmanVeil;

  // --- Stato Quaderno Inline: Filtri, Carte e Note contestuali (F-107, F-113) ---
  const [notebookSectionFilter, setNotebookSectionFilter] = useState<NotebookSectionFilter>('all');
  const [notebookSourceFilter, setNotebookSourceFilter] = useState<
    'all' | 'active' | 'project_notes'
  >('all');
  const [notebookSearchQuery, setNotebookSearchQuery] = useState('');
  const [onlyCurrentPage, setOnlyCurrentPage] = useState(false);
  const [attachNoteToCurrentUnit, setAttachNoteToCurrentUnit] = useState(() => !projectContext);
  const [freeNoteDraft, setFreeNoteDraft] = useState('');
  const [noteSavedToast, setNoteSavedToast] = useState(false);
  const freeNoteTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const noteSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteBody, setEditingNoteBody] = useState('');
  const [editingHlId, setEditingHlId] = useState<string | null>(null);
  const [editingHlNote, setEditingHlNote] = useState('');
  const [editingHlColor, setEditingHlColor] = useState<HighlightColor>('yellow');
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editingCardFront, setEditingCardFront] = useState('');
  const [editingCardBack, setEditingCardBack] = useState('');
  const [expandedNoteIds, setExpandedNoteIds] = useState<Record<string, boolean>>({});
  const [expandedHighlightIds, setExpandedHighlightIds] = useState<Record<string, boolean>>({});
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});
  const [collapsedNotebookSections, setCollapsedNotebookSections] = useState<{
    highlights: boolean;
    cards: boolean;
    notes: boolean;
  }>({ highlights: false, cards: false, notes: false });
  const notebookHighlightsBodyId = useId();
  const notebookCardsBodyId = useId();
  const notebookNotesBodyId = useId();
  const knownNoteIdsRef = useRef<Set<string>>(new Set());
  const expandNextCreatedNoteRef = useRef(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useAutoGrowTextarea(freeNoteTextareaRef, freeNoteDraft, {
    minHeightPx: 44,
    maxHeightPx: 168,
  });

  useEffect(() => {
    return () => {
      if (noteSavedTimerRef.current) {
        clearTimeout(noteSavedTimerRef.current);
      }
    };
  }, []);

  // Precarica KaTeX solo dopo che la prima pagina è già visibile (preserva NF-26 Slow 3G < 8s) o entrando in Tutor
  useEffect(() => {
    if (activeTab === 'tutor') {
      void preloadKatex();
      return;
    }
    if (readerReadyTick <= 0) {
      return;
    }
    const timer = setTimeout(() => {
      void preloadKatex();
    }, 1200);
    return () => clearTimeout(timer);
  }, [activeTab, readerReadyTick]);

  useEffect(() => {
    pendingJobsRef.current = pendingJobs;
  }, [pendingJobs]);

  useEffect(() => {
    return () => {
      for (const job of pendingJobsRef.current) {
        job.controller.abort();
      }
      onRequestFeynmanVeilRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'ai') {
      onRequestFeynmanVeilRef.current?.(false);
    }
  }, [activeTab]);

  useEffect(() => {
    onRequestFeynmanVeilRef.current?.(false);
  }, [documentId]);

  useEffect(() => {
    setOverrideModel(providerDefaultModel ?? '');
  }, [activeProvider, providerDefaultModel]);

  useEffect(() => {
    setOverrideReplyLang(defaultResponseLanguage || 'ui');
  }, [defaultResponseLanguage]);

  // Carica una sola volta i modelli del provider attivo per il popup ⚙️ e la chat contestuale
  useEffect(() => {
    if (!hasAnyKey || !activeProvider) {
      setAvailableModels([]);
      return;
    }
    let cancelled = false;
    fetchAiModels(activeProvider)
      .then((res) => {
        if (cancelled) {
          return;
        }
        const models = Array.isArray(res?.models) ? res.models : [];
        setAvailableModels(models);
        const first = models[0];
        setOverrideModel((prev) => {
          if (prev && models.some((m) => m.id === prev)) {
            return prev;
          }
          return providerDefaultModel || first?.id || '';
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeProvider, providerDefaultModel, hasAnyKey]);

  // Applica eventuale range pre-impostato dall'indice dei capitoli (colonna sinistra) o da Riassumi video:
  // se l'utente è in Tutor aggiorna direttamente il Contesto Tutor, altrimenti Studio!
  useEffect(() => {
    if (!externalRangePreset) {
      return;
    }
    if (externalRangePreset.targetTab === 'tutor') {
      if (externalRangePreset.mode === 'full_media') {
        setTutorRangeMode('full_media');
        setTutorChapterTitle(null);
        setTutorPinnedChapter(false);
        return;
      }
      setTutorRangeMode(externalRangePreset.mode);
      setTutorRangeFrom(externalRangePreset.start);
      setTutorRangeTo(externalRangePreset.end);
      setTutorChapterTitle(externalRangePreset.chapterTitle ?? null);
      setTutorPinnedChapter(externalRangePreset.mode === 'chapter');
      return;
    }
    setRangeMode(externalRangePreset.mode);
    setRangeFrom(externalRangePreset.start);
    setRangeTo(externalRangePreset.end);
    setChapterPresetTitle(externalRangePreset.chapterTitle ?? null);
  }, [externalRangePreset]);

  // Quando l'utente gira pagina in modalità "Pagina corrente", mantiene riallineati gli input
  useEffect(() => {
    if (rangeMode === 'page') {
      const safeUnit =
        renderKind === 'media' ? Math.floor(currentUnit / 60) : Math.max(1, currentUnit);
      setRangeFrom(safeUnit);
      setRangeTo(renderKind === 'media' ? safeUnit + 5 : safeUnit);
    }
  }, [currentUnit, rangeMode, renderKind]);

  useEffect(() => {
    if (tutorRangeMode === 'page') {
      const safeUnit =
        renderKind === 'media' ? Math.floor(currentUnit / 60) : Math.max(1, currentUnit);
      setTutorRangeFrom(safeUnit);
      setTutorRangeTo(renderKind === 'media' ? safeUnit + 5 : safeUnit);
    } else if (tutorRangeMode === 'chapter' && !tutorPinnedChapter && activeChapterRange) {
      setTutorRangeFrom(activeChapterRange.start);
      setTutorRangeTo(activeChapterRange.end);
      setTutorChapterTitle(activeChapterRange.title);
    }
  }, [activeChapterRange, currentUnit, renderKind, tutorPinnedChapter, tutorRangeMode]);

  const aiEnabledProjectSources = useMemo(
    () => (projectContext ? projectContext.sources.filter((s) => s.aiEnabled) : []),
    [projectContext]
  );

  const citationSources = useMemo(() => {
    if (!projectContext) {
      return undefined;
    }
    const enabled = aiEnabledProjectSources.map((s) => ({
      documentId: s.documentId,
      title: s.title,
    }));
    const rest = projectContext.sources
      .filter((s) => !s.aiEnabled)
      .map((s) => ({ documentId: s.documentId, title: s.title }));
    return [...enabled, ...rest];
  }, [aiEnabledProjectSources, projectContext]);

  // Caricamento iniziale non bloccante degli artefatti salvati (F-106, F-115, NF-26)
  useEffect(() => {
    lastExtractedKeyRef.current = '';
    hasExtractedTextRef.current = false;
  }, [documentId]);

  useEffect(() => {
    let cancelled = false;
    sharedRangeCacheRef.current.clear();
    if (projectContext?.projectId) {
      fetchProjectStudioArtifactsApi(projectContext.projectId)
        .then((items) => {
          if (!cancelled) {
            setArtifacts(items);
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
    if (!documentId) {
      return;
    }
    fetchStudioArtifactsApi(documentId)
      .then((items) => {
        if (!cancelled) {
          setArtifacts(items);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [documentId, projectContext?.projectId]);

  const computeScopeMeta = useCallback(
    (
      mode: StudioRangeMode,
      fromVal: number,
      toVal: number,
      chTitle: string | null,
      enforceStudioMediaDurationCap: boolean
    ): {
      label: string;
      apiStart: number | null;
      apiEnd: number | null;
      guardrailError: string | null;
    } => {
      if (mode === 'project_sources') {
        return {
          label: t('projects.modeProjectSources', {
            count: String(aiEnabledProjectSources.length),
          }),
          apiStart: null,
          apiEnd: null,
          guardrailError:
            aiEnabledProjectSources.length === 0 ? t('studio.emptyRangeHint') : null,
        };
      }
      if (mode === 'project_highlights') {
        return {
          label: t('projects.modeProjectHighlights'),
          apiStart: null,
          apiEnd: null,
          guardrailError:
            aiEnabledProjectSources.length === 0 ? t('studio.emptyRangeHint') : null,
        };
      }
      if (mode === 'highlights') {
        return {
          label: t('studio.modeHighlights', { count: highlights.length }),
          apiStart: null,
          apiEnd: null,
          guardrailError: null,
        };
      }

      if (renderKind === 'media') {
        const fmtSec = (s: number) => {
          const safe = Math.max(0, Math.floor(s));
          const hh = Math.floor(safe / 3600);
          const mm = Math.floor((safe % 3600) / 60);
          const ss = safe % 60;
          return hh > 0
            ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
            : `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
        };
        if (mode === 'full_media') {
          const effectiveTotalSec = totalUnits > 0 ? totalUnits : MAX_STUDIO_RANGE_MEDIA_SECONDS;
          const durationStr = totalUnits > 0 ? fmtSec(totalUnits) : '30:00';
          const tooLongForStudio =
            enforceStudioMediaDurationCap &&
            totalUnits > MAX_STUDIO_RANGE_MEDIA_SECONDS;
          return {
            label: t('studio.modeFullMediaLabel', { duration: durationStr }),
            apiStart: 0,
            apiEnd: Math.max(60, effectiveTotalSec),
            guardrailError: tooLongForStudio ? t('studio.guardrailFullMediaTooLong') : null,
          };
        }
        if (mode === 'page') {
          const startSec = Math.max(0, currentUnit - 60);
          const endSec = startSec + 300;
          return {
            label: `${fmtSec(startSec)}–${fmtSec(endSec)}`,
            apiStart: startSec,
            apiEnd: endSec,
            guardrailError: null,
          };
        }
        const startMin = Math.max(0, Math.round(fromVal));
        const endMin = Math.max(startMin, Math.round(toVal));
        const spanMin = endMin - startMin;
        const maxMinutes = Math.floor(MAX_STUDIO_RANGE_MEDIA_SECONDS / 60);
        const timeRangeLabel = `${startMin}:00–${endMin}:00`;
        return {
          label: mode === 'chapter' && chTitle ? `${chTitle} (${timeRangeLabel})` : timeRangeLabel,
          apiStart: startMin * 60,
          apiEnd: endMin * 60,
          guardrailError: spanMin > maxMinutes ? t('studio.guardrailTooManyMinutes') : null,
        };
      }

      if (mode === 'page') {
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

      const safeStart = Math.max(1, Math.round(fromVal));
      const safeEnd = Math.max(safeStart, Math.round(toVal));
      const span = safeEnd - safeStart + 1;
      const baseLabel =
        renderKind === 'pdf'
          ? safeStart === safeEnd
            ? `Pag. ${safeStart}`
            : `Pag. ${safeStart}–${safeEnd}`
          : safeStart === safeEnd
            ? `§ ${safeStart}`
            : `§ ${safeStart}–${safeEnd}`;
      const fullLabel = chTitle ? `${chTitle} (${baseLabel})` : baseLabel;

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
    },
    [aiEnabledProjectSources.length, currentUnit, highlights.length, renderKind, t, totalUnits]
  );

  const computedRangeMeta = useMemo(
    () => computeScopeMeta(rangeMode, rangeFrom, rangeTo, chapterPresetTitle, true),
    [chapterPresetTitle, computeScopeMeta, rangeFrom, rangeMode, rangeTo]
  );

  const tutorRangeMeta = useMemo(
    () => computeScopeMeta(tutorRangeMode, tutorRangeFrom, tutorRangeTo, tutorChapterTitle, false),
    [computeScopeMeta, tutorChapterTitle, tutorRangeFrom, tutorRangeMode, tutorRangeTo]
  );

  // Estrazione reattiva del testo del solo range selezionato (NF-46):
  // indipendente da activeTab e dotata di cache per azzerare glitch al cambio scheda!
  useEffect(() => {
    if (
      rangeMode === 'project_sources' ||
      rangeMode === 'project_highlights' ||
      !documentId
    ) {
      setExtractingRange(false);
      return;
    }
    if (computedRangeMeta.guardrailError) {
      lastExtractedKeyRef.current = '';
      hasExtractedTextRef.current = false;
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
      lastExtractedKeyRef.current = `hl:${highlights.length}:${joined.length}`;
      hasExtractedTextRef.current = joined.trim().length > 0;
      setExtractedRangeText(joined);
      setExtractingRange(false);
      return;
    }

    const startUnit =
      computedRangeMeta.apiStart ?? (renderKind === 'ebook' ? Math.max(0, currentUnit - 1) : 1);
    const endUnit = computedRangeMeta.apiEnd ?? startUnit;
    const unitCacheKey = `${documentId}|${renderKind}|${startUnit}|${endUnit}`;
    const extractionKey = `${unitCacheKey}|${rangeMode}`;

    if (lastExtractedKeyRef.current === extractionKey && hasExtractedTextRef.current) {
      setExtractingRange(false);
      return;
    }

    const cachedTxt = sharedRangeCacheRef.current.get(unitCacheKey);
    if (cachedTxt) {
      lastExtractedKeyRef.current = extractionKey;
      hasExtractedTextRef.current = true;
      setExtractedRangeText(cachedTxt);
      setExtractingRange(false);
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let loadingBadgeTimer: ReturnType<typeof setTimeout> | null = null;

    const runExtraction = (attempt: number) => {
      if (!hasExtractedTextRef.current) {
        setExtractingRange(true);
      } else {
        loadingBadgeTimer = setTimeout(() => {
          if (!cancelled) {
            setExtractingRange(true);
          }
        }, 180);
      }

      extractUnitRangeText(startUnit, endUnit)
        .then((txt) => {
          if (cancelled) {
            return;
          }
          if (loadingBadgeTimer) {
            clearTimeout(loadingBadgeTimer);
            loadingBadgeTimer = null;
          }
          if (txt.trim()) {
            sharedRangeCacheRef.current.set(unitCacheKey, txt);
            lastExtractedKeyRef.current = extractionKey;
            hasExtractedTextRef.current = true;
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
            const marked = `${marker}${activeDom}`;
            sharedRangeCacheRef.current.set(unitCacheKey, marked);
            lastExtractedKeyRef.current = extractionKey;
            hasExtractedTextRef.current = true;
            setExtractedRangeText(marked);
            setExtractingRange(false);
            return;
          }
          hasExtractedTextRef.current = false;
          setExtractedRangeText('');
          if (attempt < 5 && (totalUnits === 0 || readerReadyTick === 0 || attempt < 1)) {
            retryTimer = setTimeout(() => runExtraction(attempt + 1), 200);
          } else {
            lastExtractedKeyRef.current = extractionKey;
            setExtractingRange(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            if (loadingBadgeTimer) {
              clearTimeout(loadingBadgeTimer);
            }
            const fallback = getActiveSectionText();
            hasExtractedTextRef.current = fallback.trim().length > 0;
            setExtractedRangeText(fallback);
            setExtractingRange(false);
          }
        });
    };

    const timer = setTimeout(() => runExtraction(0), 60);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
      if (loadingBadgeTimer) {
        clearTimeout(loadingBadgeTimer);
      }
    };
  }, [
    computedRangeMeta.apiEnd,
    computedRangeMeta.apiStart,
    computedRangeMeta.guardrailError,
    currentUnit,
    documentId,
    extractUnitRangeText,
    getActiveSectionText,
    highlights,
    rangeMode,
    readerReadyTick,
    renderKind,
    totalUnits,
  ]);

  const tutorSharesStudioExtraction =
    tutorRangeMode !== 'highlights' &&
    rangeMode !== 'highlights' &&
    !tutorRangeMeta.guardrailError &&
    !computedRangeMeta.guardrailError &&
    tutorRangeMeta.apiStart === computedRangeMeta.apiStart &&
    tutorRangeMeta.apiEnd === computedRangeMeta.apiEnd;

  // Estrazione dedicata per il Tutor solo quando l'utente ha scelto un ambito diverso da Studio (es. Capitolo / Intervallo / Sottolineature)
  useEffect(() => {
    if (
      tutorRangeMode === 'project_sources' ||
      tutorRangeMode === 'project_highlights' ||
      !documentId
    ) {
      setTutorCustomExtracting(false);
      return;
    }
    if (tutorSharesStudioExtraction) {
      setTutorCustomExtracting(false);
      return;
    }
    if (tutorRangeMeta.guardrailError) {
      setTutorCustomText('');
      setTutorCustomExtracting(false);
      return;
    }
    if (tutorRangeMode === 'highlights') {
      const joined = highlights
        .map((hl) => {
          const loc = describeHighlightLocation(hl.locator, (p) => `p. ${p}`);
          const prefix = loc ? `[${loc}] ` : '';
          const noteSuffix = hl.note?.trim() ? ` (${hl.note.trim()})` : '';
          return `${prefix}${hl.quote}${noteSuffix}`;
        })
        .join('\n\n');
      setTutorCustomText(joined);
      setTutorCustomExtracting(false);
      return;
    }

    const startUnit =
      tutorRangeMeta.apiStart ?? (renderKind === 'ebook' ? Math.max(0, currentUnit - 1) : 1);
    const endUnit = tutorRangeMeta.apiEnd ?? startUnit;
    const unitCacheKey = `${documentId}|${renderKind}|${startUnit}|${endUnit}`;
    const cached = sharedRangeCacheRef.current.get(unitCacheKey);
    if (cached) {
      setTutorCustomText(cached);
      setTutorCustomExtracting(false);
      return;
    }

    let cancelled = false;
    setTutorCustomExtracting(true);
    extractUnitRangeText(startUnit, endUnit)
      .then((txt) => {
        if (cancelled) {
          return;
        }
        if (txt.trim()) {
          sharedRangeCacheRef.current.set(unitCacheKey, txt);
          setTutorCustomText(txt);
        } else {
          setTutorCustomText(getActiveSectionText());
        }
        setTutorCustomExtracting(false);
      })
      .catch(() => {
        if (!cancelled) {
          setTutorCustomText(getActiveSectionText());
          setTutorCustomExtracting(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    currentUnit,
    documentId,
    extractUnitRangeText,
    getActiveSectionText,
    highlights,
    renderKind,
    tutorRangeMeta.apiEnd,
    tutorRangeMeta.apiStart,
    tutorRangeMeta.guardrailError,
    tutorRangeMode,
    tutorSharesStudioExtraction,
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

  const effectiveTutorText = tutorSharesStudioExtraction ? extractedRangeText : tutorCustomText;
  const effectiveTutorExtracting = tutorSharesStudioExtraction
    ? extractingRange
    : tutorCustomExtracting;
  const tutorWordCount = useMemo(
    () => countStudioWords(effectiveTutorText),
    [effectiveTutorText]
  );
  const tutorWordGuardrail =
    tutorWordCount > MAX_STUDIO_RANGE_WORDS
      ? t('studio.guardrailTooManyWords', {
          words: tutorWordCount,
          max: MAX_STUDIO_RANGE_WORDS,
        })
      : null;
  const activeTutorGuardrailError = tutorRangeMeta.guardrailError ?? tutorWordGuardrail;

  const handleSelectTutorMode = useCallback(
    (nextMode: TutorScopeMode) => {
      if (nextMode === 'project_sources' || nextMode === 'project_highlights') {
        setTutorPinnedChapter(false);
        setTutorChapterTitle(null);
        setTutorRangeMode(nextMode);
        return;
      }
      if (nextMode === 'page' || nextMode === 'full_media') {
        setTutorPinnedChapter(false);
        setTutorChapterTitle(null);
        setTutorRangeMode(nextMode);
        return;
      }
      if (nextMode === 'chapter') {
        if (activeChapterRange) {
          setTutorPinnedChapter(false);
          setTutorChapterTitle(activeChapterRange.title);
          setTutorRangeFrom(activeChapterRange.start);
          setTutorRangeTo(activeChapterRange.end);
          setTutorRangeMode('chapter');
        }
        return;
      }
      if (nextMode === 'highlights') {
        setTutorPinnedChapter(false);
        setTutorChapterTitle(null);
        setTutorRangeMode('highlights');
        return;
      }
      if (tutorRangeMode !== 'range') {
        const start =
          renderKind === 'media' ? Math.floor(currentUnit / 60) : Math.max(1, currentUnit);
        const maxCap =
          renderKind === 'media'
            ? start + 10
            : totalUnits > 0
              ? Math.min(totalUnits, start + 4)
              : start + 4;
        setTutorPinnedChapter(false);
        setTutorChapterTitle(null);
        setTutorRangeFrom(start);
        setTutorRangeTo(maxCap);
        setTutorRangeMode('range');
      }
    },
    [activeChapterRange, currentUnit, renderKind, totalUnits, tutorRangeMode]
  );

  const handleChangeTutorRange = useCallback((nextFrom: number, nextTo: number) => {
    setTutorPinnedChapter(false);
    setTutorChapterTitle(null);
    setTutorRangeMode('range');
    setTutorRangeFrom(nextFrom);
    setTutorRangeTo(nextTo);
  }, []);

  const tutorScopeControl = useMemo<TutorScopeControl>(
    () => ({
      renderKind,
      mode: tutorRangeMode,
      label: tutorRangeMeta.label,
      wordCount: tutorWordCount,
      extracting: effectiveTutorExtracting,
      guardrailError: activeTutorGuardrailError,
      rangeFrom: tutorRangeFrom,
      rangeTo: tutorRangeTo,
      totalUnits,
      highlightsCount: highlights.length,
      activeChapterRange,
      projectId: projectContext?.projectId ?? null,
      projectAiEnabledCount: aiEnabledProjectSources.length,
      onSelectMode: handleSelectTutorMode,
      onChangeRange: handleChangeTutorRange,
    }),
    [
      activeChapterRange,
      activeTutorGuardrailError,
      aiEnabledProjectSources.length,
      effectiveTutorExtracting,
      handleChangeTutorRange,
      handleSelectTutorMode,
      highlights.length,
      projectContext?.projectId,
      renderKind,
      totalUnits,
      tutorRangeFrom,
      tutorRangeMeta.label,
      tutorRangeMode,
      tutorRangeTo,
      tutorWordCount,
    ]
  );

  const effectiveModel = overrideModel || providerDefaultModel || '';
  const activeModelVisionSupport: boolean | null = useMemo(() => {
    if (!effectiveModel) {
      return null;
    }
    const pool: AiModelOption[] = [
      ...availableModels,
      ...(aiKeys?.proModels ?? []),
      ...(aiKeys?.trialModels ?? []),
    ];
    const match = pool.find((m) => m.id === effectiveModel);
    return match && typeof match.vision === 'boolean' ? match.vision : null;
  }, [aiKeys?.proModels, aiKeys?.trialModels, availableModels, effectiveModel]);
  const estimatedCost = useMemo(
    () => estimateStudioCostUsd(rangeWordCount, activeProvider, effectiveModel),
    [activeProvider, effectiveModel, rangeWordCount]
  );

  const activeLangDisplay =
    overrideReplyLang === 'ui'
      ? locale === 'it'
        ? t('ai.langIt')
        : t('ai.langEn')
      : overrideReplyLang === 'content'
        ? documentLanguage || locale
        : overrideReplyLang === 'it'
          ? t('ai.langIt')
          : t('ai.langEn');

  const updateToolPrefs = useCallback((patch: Partial<StoredStudioToolPrefs>) => {
    setToolPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(STUDIO_TOOL_PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignora errori storage in navigazione privata
      }
      return next;
    });
  }, []);

  const getToolDisplayName = useCallback(
    (kind: StudioToolKind) =>
      kind === 'summary'
        ? t('studio.toolSummary')
        : kind === 'mindmap'
          ? t('studio.toolMindmap')
          : kind === 'flashcards'
            ? t('studio.toolFlashcards')
            : kind === 'feynman'
              ? t('studio.toolFeynman')
              : t('studio.toolQuiz'),
    [t]
  );

  const handleCancelPendingJob = useCallback((jobId: string) => {
    setPendingJobs((prev) => {
      const target = prev.find((j) => j.jobId === jobId);
      target?.controller.abort();
      return prev.filter((j) => j.jobId !== jobId);
    });
  }, []);

  const isProjectStudioScope =
    Boolean(projectContext) &&
    (rangeMode === 'project_sources' || rangeMode === 'project_highlights');

  // Generazione asincrona in background stile NotebookLM:
  // chiude subito il modale, mostra l'elemento in elaborazione tra i Materiali generati
  // e lo rende cliccabile al completamento senza aprire automaticamente la vista ampia.
  const handleGenerateStudioTool = useCallback(
    async (kind: StudioToolKind) => {
      if (
        !hasAnyKey ||
        !activeProvider ||
        activeGuardrailError ||
        (!isProjectStudioScope && rangeWordCount === 0)
      ) {
        return;
      }

      const rangeModeSnapshot = rangeMode;
      const rangeLabelSnapshot = computedRangeMeta.label;
      const apiStartSnapshot = computedRangeMeta.apiStart;
      const apiEndSnapshot = computedRangeMeta.apiEnd;
      const rangeTextSnapshot = extractedRangeText;
      const replyLangSnapshot = overrideReplyLang || 'ui';
      const providerSnapshot = activeProvider;
      const modelSnapshot = effectiveModel || undefined;
      const prefsSnapshot = { ...toolPrefs };
      const focusSnapshot = focusDraft.trim() || undefined;

      const controller = new AbortController();
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      setStudioError(null);
      setSavedAllCount(null);
      setConfigModalKind(null);
      setFocusDraft('');
      setPendingJobs((prev) => [
        { jobId, kind, rangeLabel: rangeLabelSnapshot, controller },
        ...prev,
      ]);

      try {
        const res =
          projectContext &&
          (rangeModeSnapshot === 'project_sources' ||
            rangeModeSnapshot === 'project_highlights')
            ? await generateProjectStudioArtifactApi(
                projectContext.projectId,
                {
                  kind,
                  scopeMode: rangeModeSnapshot,
                  rangeLabel: rangeLabelSnapshot,
                  responseLanguage: replyLangSnapshot,
                  provider: providerSnapshot,
                  model: modelSnapshot,
                  options: {
                    summaryStyle: prefsSnapshot.summaryStyle,
                    mindmapDepth: prefsSnapshot.mindmapDepth,
                    cardCount: prefsSnapshot.cardCount,
                    cardFormat: prefsSnapshot.cardFormat,
                    questionCount: prefsSnapshot.questionCount,
                    quizDifficulty: prefsSnapshot.quizDifficulty,
                    focusPrompt: focusSnapshot,
                  },
                },
                controller.signal
              )
            : await generateStudioArtifactApi(
                documentId,
                {
                  kind,
                  rangeMode: rangeModeSnapshot === 'full_media' ? 'range' : rangeModeSnapshot,
                  rangeLabel: rangeLabelSnapshot,
                  rangeStart: apiStartSnapshot,
                  rangeEnd: apiEndSnapshot,
                  rangeText: rangeTextSnapshot,
                  responseLanguage: replyLangSnapshot,
                  provider: providerSnapshot,
                  model: modelSnapshot,
                  options: {
                    summaryStyle: prefsSnapshot.summaryStyle,
                    mindmapDepth: prefsSnapshot.mindmapDepth,
                    cardCount: prefsSnapshot.cardCount,
                    cardFormat: prefsSnapshot.cardFormat,
                    questionCount: prefsSnapshot.questionCount,
                    quizDifficulty: prefsSnapshot.quizDifficulty,
                    focusPrompt: focusSnapshot,
                  },
                },
                controller.signal
              );

        if (controller.signal.aborted) {
          return;
        }

        if (kind === 'flashcards') {
          setProposedDeck(res.proposedCards ?? []);
          setProposedDeckRangeLabel(rangeLabelSnapshot);
          setProposedDeckUnread(true);
        } else if (res.artifact) {
          const created = res.artifact;
          setArtifacts((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
          setUnreadArtifactIds((prev) => ({ ...prev, [created.id]: true }));
        }
        setStudioErrorCode(null);
        if (providerSnapshot === 'trial') {
          onRefreshAiKeys?.();
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setStudioErrorCode(err instanceof ApiError ? err.code : null);
          setStudioError(err instanceof ApiError ? describeAiError(err, t, locale) : t('states.errorDefault'));
          if (providerSnapshot === 'trial' || (err instanceof ApiError && err.code.startsWith('trial-'))) {
            onRefreshAiKeys?.();
          }
        }
      } finally {
        setPendingJobs((prev) => prev.filter((j) => j.jobId !== jobId));
      }
    },
    [
      activeGuardrailError,
      activeProvider,
      computedRangeMeta.apiEnd,
      computedRangeMeta.apiStart,
      computedRangeMeta.label,
      documentId,
      effectiveModel,
      extractedRangeText,
      focusDraft,
      hasAnyKey,
      isProjectStudioScope,
      locale,
      onRefreshAiKeys,
      overrideReplyLang,
      projectContext,
      rangeMode,
      rangeWordCount,
      t,
      toolPrefs,
    ]
  );

  const isFeynmanRunning = useMemo(
    () => pendingJobs.some((j) => j.kind === 'feynman'),
    [pendingJobs]
  );

  const handleSubmitFeynman = useCallback(async () => {
    const trimmedExplanation = feynmanDraft.trim();
    if (
      !hasAnyKey ||
      !activeProvider ||
      activeGuardrailError ||
      (!isProjectStudioScope && rangeWordCount === 0) ||
      isFeynmanRunning ||
      trimmedExplanation.length < FEYNMAN_MIN_CHARS ||
      trimmedExplanation.length > FEYNMAN_MAX_CHARS
    ) {
      return;
    }

    const rangeModeSnapshot = rangeMode;
    const rangeLabelSnapshot = computedRangeMeta.label;
    const apiStartSnapshot = computedRangeMeta.apiStart;
    const apiEndSnapshot = computedRangeMeta.apiEnd;
    const rangeTextSnapshot = extractedRangeText;
    const replyLangSnapshot = overrideReplyLang || 'ui';
    const providerSnapshot = activeProvider;
    const modelSnapshot = effectiveModel || undefined;
    const focusSnapshot = feynmanFocusDraft.trim() || undefined;

    const controller = new AbortController();
    const jobId = `job-feynman-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    setStudioError(null);
    setStudioErrorCode(null);
    setSavedAllCount(null);
    onRequestFeynmanVeilRef.current?.(false);
    setPendingJobs((prev) => [
      { jobId, kind: 'feynman', rangeLabel: rangeLabelSnapshot, controller },
      ...prev,
    ]);

    try {
      const res =
        projectContext &&
        (rangeModeSnapshot === 'project_sources' ||
          rangeModeSnapshot === 'project_highlights')
          ? await generateProjectStudioArtifactApi(
              projectContext.projectId,
              {
                kind: 'feynman',
                scopeMode: rangeModeSnapshot,
                rangeLabel: rangeLabelSnapshot,
                responseLanguage: replyLangSnapshot,
                provider: providerSnapshot,
                model: modelSnapshot,
                options: {
                  studentExplanation: trimmedExplanation,
                  focusPrompt: focusSnapshot,
                },
              },
              controller.signal
            )
          : await generateStudioArtifactApi(
              documentId,
              {
                kind: 'feynman',
                rangeMode: rangeModeSnapshot === 'full_media' ? 'range' : rangeModeSnapshot,
                rangeLabel: rangeLabelSnapshot,
                rangeStart: apiStartSnapshot,
                rangeEnd: apiEndSnapshot,
                rangeText: rangeTextSnapshot,
                responseLanguage: replyLangSnapshot,
                provider: providerSnapshot,
                model: modelSnapshot,
                options: {
                  studentExplanation: trimmedExplanation,
                  focusPrompt: focusSnapshot,
                },
              },
              controller.signal
            );

      if (controller.signal.aborted) {
        return;
      }

      if (res.artifact) {
        const created = res.artifact;
        setFeynmanDraft('');
        setFeynmanFocusDraft('');
        setFeynmanOpen(false);
        setArtifacts((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
        if (activeTabRef.current === 'ai' && openViewerRef.current === null) {
          setOpenViewer({ type: 'artifact', artifactId: created.id });
        } else {
          setUnreadArtifactIds((prev) => ({ ...prev, [created.id]: true }));
        }
      }
      setStudioErrorCode(null);
      if (providerSnapshot === 'trial') {
        onRefreshAiKeys?.();
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        // Conserva intatta la bozza scritta dallo studente su errore rete/timeout/budget (Invariante 6, I1)
        setStudioErrorCode(err instanceof ApiError ? err.code : null);
        setStudioError(
          err instanceof ApiError ? describeAiError(err, t, locale) : t('states.errorDefault')
        );
        if (providerSnapshot === 'trial' || (err instanceof ApiError && err.code.startsWith('trial-'))) {
          onRefreshAiKeys?.();
        }
      }
    } finally {
      setPendingJobs((prev) => prev.filter((j) => j.jobId !== jobId));
    }
  }, [
    activeGuardrailError,
    activeProvider,
    computedRangeMeta.apiEnd,
    computedRangeMeta.apiStart,
    computedRangeMeta.label,
    documentId,
    effectiveModel,
    extractedRangeText,
    feynmanDraft,
    feynmanFocusDraft,
    hasAnyKey,
    isFeynmanRunning,
    isProjectStudioScope,
    locale,
    onRefreshAiKeys,
    overrideReplyLang,
    projectContext,
    rangeMode,
    rangeWordCount,
    t,
  ]);

  const handleDeleteArtifact = async (artifactId: string) => {
    const target = artifacts.find((a) => a.id === artifactId);
    setArtifacts((prev) => prev.filter((a) => a.id !== artifactId));
    setUnreadArtifactIds((prev) => {
      if (!prev[artifactId]) {
        return prev;
      }
      const next = { ...prev };
      delete next[artifactId];
      return next;
    });
    if (openViewer?.type === 'artifact' && openViewer.artifactId === artifactId) {
      setOpenViewer(null);
    }
    try {
      if (target?.projectId) {
        await deleteProjectStudioArtifactApi(target.projectId, artifactId);
      } else {
        await deleteStudioArtifactApi(target?.documentId || documentId, artifactId);
      }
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
    setProposedDeckUnread(false);
    setOpenViewer(null);
    for (const card of snapshot) {
      const parsedCit = parseStudioCitation(card.citation, citationSources);
      await onSaveStudioCard({
        type: card.type === 'cloze' ? 'cloze' : 'qa',
        front: card.front,
        back: card.back,
        citation: card.citation,
        sourceDocumentId: card.sourceDocumentId ?? parsedCit?.sourceDocumentId,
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
        const parsedCit = parseStudioCitation(q.citation, citationSources);
        cardsFromMistakes.push({
          type: 'qa',
          front: q.question,
          back: `${rightAnswer}${q.explanation ? ` — ${q.explanation}` : ''}`,
          citation: q.citation,
          sourceDocumentId: parsedCit?.sourceDocumentId ?? null,
        });
      }
    }
    if (cardsFromMistakes.length > 0) {
      setProposedDeck((prev) => [...cardsFromMistakes, ...prev]);
      setSavedAllCount(null);
      setOpenViewer({ type: 'deck' });
    }
  };

  const handleTurnFeynmanGapsIntoCards = (
    payload: FeynmanPayload,
    rangeLabel: string,
    sourcesForArtifact?: ReadonlyArray<{ documentId: string; title: string }>
  ) => {
    const rawGapCards = Array.isArray(payload.gapCards) ? payload.gapCards : [];
    const normalized: StudioProposedCard[] = [];
    for (const card of rawGapCards) {
      const front = card.front?.trim() ?? '';
      const back = card.back?.trim() ?? '';
      if (!front || !back) {
        continue;
      }
      const cit = card.citation ?? '';
      const parsedCit = parseStudioCitation(cit, sourcesForArtifact);
      normalized.push({
        type: card.type === 'cloze' && front.includes('{{c1::') ? 'cloze' : 'qa',
        front,
        back,
        citation: cit,
        sourceDocumentId: card.sourceDocumentId ?? parsedCit?.sourceDocumentId ?? null,
      });
    }
    if (normalized.length === 0) {
      return;
    }
    setProposedDeck((prev) => {
      const seen = new Set(
        prev.map((c) => `${c.front.trim()}|${c.back.trim()}|${(c.citation ?? '').trim()}`)
      );
      const additions: StudioProposedCard[] = [];
      for (const card of normalized) {
        const key = `${card.front.trim()}|${card.back.trim()}|${(card.citation ?? '').trim()}`;
        if (!seen.has(key)) {
          seen.add(key);
          additions.push(card);
        }
      }
      return [...additions, ...prev];
    });
    setProposedDeckRangeLabel(rangeLabel);
    setProposedDeckUnread(false);
    setSavedAllCount(null);
    setOpenViewer({ type: 'deck' });
  };

  const handleModalJumpCitation = (target: ParsedStudioCitation) => {
    setOpenViewer(null);
    const enrichedTarget =
      projectContext && !target.sourceDocumentId && activeModalArtifact?.documentId
        ? { ...target, sourceDocumentId: activeModalArtifact.documentId }
        : target;
    onJumpCitation(enrichedTarget);
  };

  const currentUnitContext = useMemo(
    () => formatCurrentUnitCitation(renderKind, currentUnit),
    [currentUnit, renderKind]
  );

  const handleSaveAsNoteWithAutoExpand = useCallback(
    async (noteBody: string, attachToSelection: boolean, options?: SaveAiNoteOptions) => {
      expandNextCreatedNoteRef.current = true;
      setCollapsedNotebookSections((prev) =>
        attachToSelection
          ? prev.highlights
            ? { ...prev, highlights: false }
            : prev
          : prev.notes
            ? { ...prev, notes: false }
            : prev
      );
      await onSaveAsNote(noteBody, attachToSelection, options);
    },
    [onSaveAsNote]
  );

  const submitNotebookFreeNote = async () => {
    const trimmed = freeNoteDraft.trim();
    if (!trimmed) {
      return;
    }
    setFreeNoteDraft('');
    expandNextCreatedNoteRef.current = true;
    setCollapsedNotebookSections((prev) => (prev.notes ? { ...prev, notes: false } : prev));
    if (projectContext && (!attachNoteToCurrentUnit || !documentId)) {
      await projectContext.onAddProjectNote(trimmed);
    } else {
      const alreadyPrefixed = /^\[(?:p\.|pag\.|page|§|\d{1,2}:\d{2})/i.test(trimmed);
      const finalBody =
        attachNoteToCurrentUnit && !alreadyPrefixed
          ? `${currentUnitContext.bracketTag} ${trimmed}`
          : trimmed;
      await onAddFreeNote(finalBody);
    }
    setNoteSavedToast(true);
    if (noteSavedTimerRef.current) {
      clearTimeout(noteSavedTimerRef.current);
    }
    noteSavedTimerRef.current = setTimeout(() => {
      noteSavedTimerRef.current = null;
      setNoteSavedToast(false);
    }, 1800);
  };

  const handleNotebookFreeNoteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitNotebookFreeNote();
  };

  const generalProjectNotesCount = useMemo(
    () =>
      projectContext ? projectContext.notebook.notes.filter((n) => !n.documentId).length : 0,
    [projectContext]
  );

  const baseNotebookHighlights = useMemo<
    Array<HighlightItem & { documentTitle?: string; renderKind?: 'pdf' | 'ebook' | 'media' }>
  >(() => {
    if (!projectContext) {
      return highlights;
    }
    if (notebookSourceFilter === 'project_notes') {
      return [];
    }
    const items = projectContext.notebook.highlights.map((h) => ({
      id: h.id,
      documentId: h.documentId,
      documentTitle: h.documentTitle,
      renderKind: h.renderKind,
      color: h.color,
      locator: h.locator,
      quote: h.quote,
      note: h.note ?? null,
      createdAt: h.createdAt,
      updatedAt: h.updatedAt,
    }));
    if (notebookSourceFilter === 'active' && documentId) {
      return items.filter((h) => h.documentId === documentId);
    }
    return items;
  }, [documentId, highlights, notebookSourceFilter, projectContext]);

  const activeBookCards = useMemo(() => {
    if (projectContext && notebookSourceFilter === 'project_notes') {
      return [];
    }
    const raw = projectContext ? projectContext.notebook.cards : cards;
    const valid = raw.filter((c) => !c.deletedAt);
    if (projectContext && notebookSourceFilter === 'active' && documentId) {
      return valid.filter((c) => c.documentId === documentId);
    }
    return valid;
  }, [cards, documentId, notebookSourceFilter, projectContext]);

  const baseNotebookNotes = useMemo<
    Array<NoteItem & { documentTitle?: string | null; projectId?: string | null }>
  >(() => {
    if (!projectContext) {
      return notes;
    }
    const mapped = projectContext.notebook.notes.map((n) => ({
      id: n.id,
      documentId: n.documentId ?? '',
      documentTitle: n.documentTitle ?? null,
      projectId: n.projectId ?? null,
      body: n.body,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    }));
    if (notebookSourceFilter === 'project_notes') {
      return mapped.filter((n) => !n.documentId);
    }
    if (notebookSourceFilter === 'active' && documentId) {
      return mapped.filter((n) => n.documentId === documentId);
    }
    return mapped;
  }, [documentId, notebookSourceFilter, notes, projectContext]);

  const normalizedNotebookSearch = notebookSearchQuery.trim().toLowerCase();

  const filteredHighlights = useMemo(() => {
    return baseNotebookHighlights.filter((h) => {
      if (colorFilter !== 'all' && h.color !== colorFilter) {
        return false;
      }
      if (onlyCurrentPage) {
        if (projectContext && documentId && h.documentId !== documentId) {
          return false;
        }
        if (!doesLocatorMatchCurrentUnit(h.locator, renderKind, currentUnit)) {
          return false;
        }
      }
      if (normalizedNotebookSearch) {
        const hay = `${h.quote} ${h.note ?? ''} ${h.documentTitle ?? ''}`.toLowerCase();
        if (!hay.includes(normalizedNotebookSearch)) {
          return false;
        }
      }
      return true;
    });
  }, [
    baseNotebookHighlights,
    colorFilter,
    currentUnit,
    documentId,
    normalizedNotebookSearch,
    onlyCurrentPage,
    projectContext,
    renderKind,
  ]);

  const filteredCards = useMemo(() => {
    return activeBookCards.filter((c) => {
      if (onlyCurrentPage) {
        if (projectContext && documentId && c.documentId !== documentId) {
          return false;
        }
        if (!doesLocatorMatchCurrentUnit(c.locator, renderKind, currentUnit)) {
          return false;
        }
      }
      if (normalizedNotebookSearch) {
        const hay = `${c.front} ${c.back} ${c.documentTitle ?? ''}`.toLowerCase();
        if (!hay.includes(normalizedNotebookSearch)) {
          return false;
        }
      }
      return true;
    });
  }, [
    activeBookCards,
    currentUnit,
    documentId,
    normalizedNotebookSearch,
    onlyCurrentPage,
    projectContext,
    renderKind,
  ]);

  const enrichedNotes = useMemo(
    () =>
      baseNotebookNotes.map((n) => ({
        note: n,
        ...extractNoteContextCitation(n.body, citationSources),
      })),
    [baseNotebookNotes, citationSources]
  );

  const filteredNotes = useMemo(() => {
    return enrichedNotes.filter((item) => {
      if (onlyCurrentPage) {
        if (projectContext && documentId && item.note.documentId !== documentId) {
          return false;
        }
        if (!doesCitationMatchCurrentUnit(item.citation, renderKind, currentUnit)) {
          return false;
        }
      }
      if (normalizedNotebookSearch) {
        const hay = `${item.note.body} ${item.note.documentTitle ?? ''}`.toLowerCase();
        if (!hay.includes(normalizedNotebookSearch)) {
          return false;
        }
      }
      return true;
    });
  }, [
    currentUnit,
    documentId,
    enrichedNotes,
    normalizedNotebookSearch,
    onlyCurrentPage,
    projectContext,
    renderKind,
  ]);

  const displayedArtifacts = useMemo(() => {
    if (!projectContext || !documentId || artifactsSourceFilter === 'all') {
      return artifacts;
    }
    return artifacts.filter(
      (art) =>
        art.documentId === documentId ||
        (Array.isArray(art.sourceDocumentIds) &&
          art.sourceDocumentIds.length === 1 &&
          art.sourceDocumentIds[0] === documentId)
    );
  }, [artifacts, artifactsSourceFilter, documentId, projectContext]);

  const exportScopedToActiveDoc = Boolean(
    projectContext && notebookSourceFilter === 'active' && documentId
  );

  // Auto-espande le note appena create nella sessione corrente senza espandere quelle storiche al caricamento
  useEffect(() => {
    const currentIds = new Set(baseNotebookNotes.map((n) => n.id));
    if (expandNextCreatedNoteRef.current) {
      const addedIds: string[] = [];
      for (const n of baseNotebookNotes) {
        if (!knownNoteIdsRef.current.has(n.id)) {
          addedIds.push(n.id);
        }
      }
      if (addedIds.length > 0) {
        expandNextCreatedNoteRef.current = false;
        setExpandedNoteIds((prev) => {
          const next = { ...prev };
          for (const idItem of addedIds) {
            next[idItem] = true;
          }
          return next;
        });
      }
    }
    knownNoteIdsRef.current = currentIds;
  }, [baseNotebookNotes]);

  useEffect(() => {
    setExportMenuOpen(false);
  }, [activeTab, documentId, notebookSourceFilter]);

  useEffect(() => {
    if (!notebookRevealSignal) {
      return;
    }
    const { target } = notebookRevealSignal;
    setCollapsedNotebookSections((prev) =>
      prev[target] ? { ...prev, [target]: false } : prev
    );
    setNotebookSectionFilter((prev) => {
      if (prev === 'all' || prev === target) {
        return prev;
      }
      if (target === 'highlights' && prev === 'notes') {
        return prev;
      }
      return 'all';
    });
  }, [notebookRevealSignal]);

  useEffect(() => {
    if (!exportMenuOpen) {
      return;
    }
    const handlePointerDownOutside = (ev: PointerEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(ev.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleEscapeCapture = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDownOutside);
    window.addEventListener('keydown', handleEscapeCapture, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownOutside);
      window.removeEventListener('keydown', handleEscapeCapture, true);
    };
  }, [exportMenuOpen]);

  const dueCardsCount = useMemo(() => {
    const nowIso = new Date().toISOString();
    return activeBookCards.filter((c) => !c.due || c.due <= nowIso).length;
  }, [activeBookCards]);

  const isProjectScopedReview = Boolean(projectContext && !exportScopedToActiveDoc);
  const practiceReviewHref = isProjectScopedReview
    ? `/review?project=${encodeURIComponent(projectContext!.projectId)}`
    : documentId
      ? `/review?document=${encodeURIComponent(documentId)}`
      : null;
  const canShowPracticeLink =
    dueCardsCount > 0 &&
    Boolean(practiceReviewHref) &&
    !(isOffline && isProjectScopedReview);

  const totalNotebookCount =
    baseNotebookHighlights.length + activeBookCards.length + baseNotebookNotes.length;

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

  const isInitialBootPending =
    !isProjectStudioScope &&
    rangeMode === 'page' &&
    rangeWordCount === 0 &&
    (extractingRange || totalUnits === 0);
  const gridButtonsDisabled = isOffline || isGuest || !hasAnyKey || isInitialBootPending;
  const confirmGenerateDisabled =
    isOffline ||
    isGuest ||
    !hasAnyKey ||
    Boolean(activeGuardrailError) ||
    (!isProjectStudioScope && (extractingRange || rangeWordCount === 0));

  const totalMaterialsCount =
    pendingJobs.length + (proposedDeck.length > 0 ? 1 : 0) + artifacts.length;

  const activeModalArtifact =
    openViewer?.type === 'artifact'
      ? artifacts.find((a) => a.id === openViewer.artifactId) ?? null
      : null;

  // Ricostruisce le sorgenti S1..Sn nell'ordine esatto salvato sull'artefatto (I2.2)
  const artifactCitationSources = useMemo(() => {
    if (!projectContext) {
      return citationSources;
    }
    const savedIds = activeModalArtifact?.sourceDocumentIds;
    if (!Array.isArray(savedIds) || savedIds.length === 0) {
      return citationSources;
    }
    const byId = new Map(projectContext.sources.map((s) => [s.documentId, s]));
    const ordered: Array<{ documentId: string; title: string }> = [];
    const seen = new Set<string>();
    for (const docId of savedIds) {
      const matched = byId.get(docId);
      if (matched) {
        ordered.push({ documentId: matched.documentId, title: matched.title });
        seen.add(matched.documentId);
      }
    }
    for (const s of projectContext.sources) {
      if (!seen.has(s.documentId)) {
        ordered.push({ documentId: s.documentId, title: s.title });
      }
    }
    return ordered.length > 0 ? ordered : citationSources;
  }, [activeModalArtifact?.sourceDocumentIds, citationSources, projectContext]);

  const viewerModalTitle =
    openViewer?.type === 'deck'
      ? t('studio.proposedDeckTitle', { count: proposedDeck.length })
      : openViewer?.type === 'saved_cards'
        ? t('studio.savedCardsModalTitle', { count: activeBookCards.length })
        : activeModalArtifact?.title ?? '';

  const viewerModalSubtitle =
    openViewer?.type === 'deck'
      ? proposedDeckRangeLabel || computedRangeMeta.label
      : openViewer?.type === 'saved_cards'
        ? chapterTitle
        : activeModalArtifact?.rangeLabel ?? '';

  const isViewerModalOpen =
    openViewer !== null &&
    (openViewer.type === 'deck' ||
      openViewer.type === 'saved_cards' ||
      activeModalArtifact !== null);

  const annotatedHighlights = useMemo(
    () => filteredHighlights.filter((h) => Boolean(h.note?.trim())),
    [filteredHighlights]
  );

  const totalNotesFilterCount =
    notebookSourceFilter === 'project_notes'
      ? filteredNotes.length
      : filteredNotes.length + annotatedHighlights.length;

  const showHighlightsSection =
    notebookSectionFilter === 'all' || notebookSectionFilter === 'highlights';
  const showCardsSection =
    notebookSectionFilter === 'all' || notebookSectionFilter === 'cards';
  const showNotesSection =
    notebookSectionFilter === 'all' || notebookSectionFilter === 'notes';

  const renderNotebookHighlightCard = (
    hl: HighlightItem & { documentTitle?: string; renderKind?: 'pdf' | 'ebook' | 'media' }
  ) => {
    const isEditingHl = editingHlId === hl.id;
    const activeSwatchColor = isEditingHl ? editingHlColor : hl.color;
    const swatch = HIGHLIGHT_SWATCHES[activeSwatchColor]?.solid ?? HIGHLIGHT_SWATCHES.yellow.solid;
    const locLabel = describeHighlightLocation(hl.locator, (p) =>
      t('reader.searchPageResult', { page: p })
    );
    const fullHlLoc =
      projectContext && hl.documentTitle
        ? `${hl.documentTitle}${locLabel ? ` · ${locLabel}` : ''}`
        : locLabel;
    const isLongHl = isLongNotebookHighlight(hl.quote, hl.note);
    const isHlExpanded =
      !isLongHl ||
      normalizedNotebookSearch.length > 0 ||
      Boolean(expandedHighlightIds[hl.id]);

    const triggerJumpHighlight = () => {
      if (projectContext && hl.documentTitle !== undefined) {
        projectContext.onJumpToProjectHighlight({
          id: hl.id,
          documentId: hl.documentId,
          documentTitle: hl.documentTitle,
          renderKind: hl.renderKind ?? renderKind,
          color: hl.color,
          locator: hl.locator,
          quote: hl.quote,
          note: hl.note ?? null,
          createdAt: hl.createdAt,
          updatedAt: hl.updatedAt,
        });
      } else {
        onJumpToHighlight(hl);
      }
    };

    return (
      <div
        key={hl.id}
        data-testid="notebook-highlight-card"
        className="p-2.5 rounded-lg bg-surface border border-border flex flex-col gap-1.5"
      >
        {/* Riga 1: colore + posizione cliccabile | icone Modifica / Elimina */}
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={triggerJumpHighlight}
            className="min-h-touch flex-grow min-w-0 flex items-center gap-2 text-left bg-transparent border-0 px-0.5 cursor-pointer text-text-muted hover:text-ink"
          >
            <span
              aria-hidden="true"
              className="w-3 h-3 rounded-full shrink-0"
              style={{ borderRadius: '9999px', backgroundColor: swatch }}
            />
            <span className="text-[11px] font-semibold truncate">
              {fullHlLoc || t('annotations.tabHighlights', { count: 1 })}
            </span>
          </button>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              data-testid="notebook-edit-highlight-button"
              aria-label={`${t('annotations.editNoteAria')} · ${fullHlLoc}`}
              onClick={() => {
                setEditingHlId(hl.id);
                setEditingHlNote(hl.note ?? '');
                setEditingHlColor(hl.color);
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
        </div>

        {/* Riga 2 (fratello, 0 button annidati): citazione e nota a 100% larghezza */}
        <button
          type="button"
          onClick={triggerJumpHighlight}
          className="w-full min-h-touch flex flex-col gap-1.5 text-left bg-transparent border-0 px-0.5 py-0.5 cursor-pointer text-text"
        >
          <span
            data-testid={
              !isHlExpanded && isLongNotebookNote(hl.quote)
                ? 'notebook-highlight-collapsed-quote'
                : undefined
            }
            className={`font-serif text-xs leading-relaxed break-words ${
              !isHlExpanded ? 'line-clamp-3' : ''
            }`}
          >
            «{hl.quote}»
          </span>
          {!isEditingHl && hl.note && (
            <span
              data-testid={
                !isHlExpanded ? 'notebook-highlight-collapsed-preview' : undefined
              }
              className={`text-xs text-text p-1.5 rounded bg-surface-muted w-full break-words ${
                !isHlExpanded ? 'line-clamp-3' : 'whitespace-pre-wrap'
              }`}
            >
              {isHlExpanded ? hl.note : formatCollapsedNotePreview(hl.note)}
            </span>
          )}
        </button>

        {!isEditingHl && isLongHl && normalizedNotebookSearch.length === 0 && (
          <button
            type="button"
            data-testid="notebook-highlight-toggle-expand"
            aria-expanded={isHlExpanded}
            onClick={() =>
              setExpandedHighlightIds((prev) => ({
                ...prev,
                [hl.id]: !isHlExpanded,
              }))
            }
            className="self-start min-h-touch min-w-touch px-2 -mt-1 inline-flex items-center gap-1 rounded-md bg-transparent border-0 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
          >
            {isHlExpanded ? (
              <>
                <ChevronUp size={14} strokeWidth={2} aria-hidden="true" />
                <span>{t('studio.collapseNoteButton')}</span>
              </>
            ) : (
              <>
                <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                <span>{t('studio.expandNoteButton')}</span>
              </>
            )}
          </button>
        )}

        {isEditingHl && (
          <div className="flex flex-col gap-2 pt-1.5 border-t border-border">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-medium text-text-muted mr-auto">
                {t('annotations.highlightLabel')}
              </span>
              {(['yellow', 'green', 'blue', 'pink'] as HighlightColor[]).map((col) => {
                const selected = editingHlColor === col;
                return (
                  <button
                    key={col}
                    type="button"
                    data-testid={`notebook-edit-hl-color-${col}`}
                    aria-label={t(`annotations.colorButtonAria.${col}`)}
                    aria-pressed={selected}
                    onClick={() => setEditingHlColor(col)}
                    className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-full bg-transparent border-0 cursor-pointer"
                  >
                    <span
                      className="w-5 h-5 rounded-full block transition-transform shrink-0"
                      style={{
                        borderRadius: '9999px',
                        backgroundColor: HIGHLIGHT_SWATCHES[col].solid,
                        boxShadow: selected ? '0 0 0 2px var(--color-ink)' : 'none',
                        transform: selected ? 'scale(1.12)' : 'scale(1)',
                      }}
                    />
                  </button>
                );
              })}
            </div>

            <textarea
              rows={2}
              data-testid="notebook-edit-hl-textarea"
              aria-label={t('annotations.notePlaceholder')}
              value={editingHlNote}
              onChange={(e) => setEditingHlNote(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void onUpdateHighlightNote(hl, editingHlNote, editingHlColor);
                  setExpandedHighlightIds((prev) => ({ ...prev, [hl.id]: true }));
                  setEditingHlId(null);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingHlId(null);
                }
              }}
              className="p-2.5 rounded-md border border-border-strong bg-paper text-base sidebar:text-xs text-text resize-y"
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
                data-testid="notebook-save-hl-edit"
                onClick={() => {
                  void onUpdateHighlightNote(hl, editingHlNote, editingHlColor);
                  setExpandedHighlightIds((prev) => ({ ...prev, [hl.id]: true }));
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
  };

  return (
    <div
      className={`flex flex-col gap-3 flex-1 min-h-0 h-full overflow-hidden relative text-text ${
        panelExpanded ? 'max-w-[820px] w-full mx-auto' : ''
      }`}
    >
      {/* Barra superiore a 3 tab senza duplicazioni: Studio | Tutor | Quaderno + Espandi + ⚙️ + Chiudi */}
      <div className="flex items-center gap-1 pb-2 border-b border-border shrink-0">
        <div
          role="tablist"
          aria-label={t('ai.panelAria')}
          className="flex-grow min-w-0 grid grid-cols-3 gap-1 p-1 rounded-lg bg-surface-muted"
        >
          <button
            type="button"
            role="tab"
            data-testid="studio-tab-ai"
            aria-selected={activeTab === 'ai'}
            onClick={() => onChangeTab('ai')}
            className={`min-h-touch px-1.5 rounded-md border-0 text-xs truncate cursor-pointer ${
              activeTab === 'ai'
                ? 'bg-surface text-text font-semibold shadow-raised'
                : 'bg-transparent text-text-muted font-medium'
            }`}
          >
            {t('studio.tabStudioShort')}
          </button>

          <button
            type="button"
            role="tab"
            data-testid="studio-tab-tutor"
            aria-selected={activeTab === 'tutor'}
            onClick={() => onChangeTab('tutor')}
            className={`min-h-touch px-1.5 rounded-md border-0 text-xs inline-flex items-center justify-center gap-1 truncate cursor-pointer ${
              activeTab === 'tutor'
                ? 'bg-surface text-text font-semibold shadow-raised'
                : 'bg-transparent text-text-muted font-medium'
            }`}
          >
            <span className="truncate">{t('studio.tabTutor')}</span>
            {activeSnip && (
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full shrink-0"
                style={{ borderRadius: '9999px', backgroundColor: '#F2B544' }}
              />
            )}
          </button>

          <button
            type="button"
            role="tab"
            data-testid="studio-tab-notebook"
            aria-selected={activeTab === 'notebook'}
            onClick={() => onChangeTab('notebook')}
            className={`min-h-touch px-1.5 rounded-md border-0 text-xs truncate cursor-pointer ${
              activeTab === 'notebook'
                ? 'bg-surface text-text font-semibold shadow-raised'
                : 'bg-transparent text-text-muted font-medium'
            }`}
          >
            {totalNotebookCount > 0
              ? `${t('studio.tabNotebookShort')} (${totalNotebookCount})`
              : t('studio.tabNotebookShort')}
          </button>
        </div>

        {onTogglePanelExpanded && (
          <button
            type="button"
            data-testid="studio-panel-expand-toggle"
            aria-label={panelExpanded ? t('studio.restorePanelAria') : t('studio.expandPanelAria')}
            title={panelExpanded ? t('studio.restorePanelAria') : t('studio.expandPanelAria')}
            aria-pressed={panelExpanded}
            onClick={onTogglePanelExpanded}
            className={`min-w-touch min-h-touch inline-flex items-center justify-center rounded-md border-0 cursor-pointer shrink-0 ${
              panelExpanded
                ? 'bg-surface-muted text-ink'
                : 'bg-transparent text-text-muted hover:text-text'
            }`}
          >
            {panelExpanded ? (
              <Minimize2 size={17} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Maximize2 size={17} strokeWidth={2} aria-hidden="true" />
            )}
          </button>
        )}

        <button
          type="button"
          data-testid="studio-ai-settings-toggle"
          aria-label={t('studio.aiOptionsAria')}
          aria-haspopup="dialog"
          aria-expanded={aiSettingsOpen}
          onClick={() => setAiSettingsOpen(true)}
          className={`min-w-touch min-h-touch inline-flex items-center justify-center rounded-md border-0 cursor-pointer shrink-0 ${
            aiSettingsOpen
              ? 'bg-surface-muted text-ink'
              : 'bg-transparent text-text-muted hover:text-text'
          }`}
        >
          <Settings2 size={17} strokeWidth={2} aria-hidden="true" />
        </button>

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

      {/* --- TAB 1: STUDIO (Solo generatori e materiali generati, zero duplicazioni) --- */}
      <div
        className={
          activeTab === 'ai'
            ? 'flex flex-col gap-3 flex-1 min-h-0 overflow-y-auto pr-0.5 relative'
            : 'hidden'
        }
      >
        {/* Stato offline: AI e Studio AI richiedono connessione (F-142) */}
        {isOffline && activeTab === 'ai' && (
          <div
            role="status"
            data-testid="studio-offline-banner"
            className="p-3 rounded-lg bg-surface-muted border border-border text-xs text-text-muted leading-relaxed shrink-0"
          >
            {t('offline.aiRequiresOnline')}
          </div>
        )}

        {/* Barra discreta residuo prova AI gratuita in Studio (F-192) */}
        {!isOffline && activeProvider === 'trial' && trialBudget?.enabled && activeTab === 'ai' && (
          <div
            data-testid="studio-trial-bar"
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

        {/* Avviso dedicato alla sandbox ospite (F-67, ADR 0016): esempi pronti cliccabili, nuove chiamate disattivate */}
        {!isOffline && isGuest && activeTab === 'ai' && (
          <div
            data-testid="studio-guest-ai-notice"
            className="p-3.5 rounded-lg bg-surface-muted border border-border flex flex-col gap-2.5 shrink-0"
          >
            <strong className="text-sm font-semibold text-text">{t('demo.aiDisabledTitle')}</strong>
            <p className="m-0 text-xs leading-relaxed text-text-muted">
              {t('demo.aiDisabledStudioDesc')}
            </p>
            <Button
              type="button"
              variant="primary"
              data-testid="studio-guest-register-cta"
              className="self-start text-sm"
              onClick={() => void logout?.({ redirectTo: '/register' })}
            >
              {t('demo.createFreeAccountButton')}
            </Button>
          </div>
        )}

        {/* Stato senza chiave BYOK né crediti attivi visibile subito anche in Studio (F-48, F-192) */}
        {!isOffline && !isGuest && aiKeysLoaded && !hasAnyKey && activeTab === 'ai' && (
          <div
            data-testid="ai-no-key-banner"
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

        {/* Eventuale pillola compatta su 1 riga quando l'utente ha pre-selezionato un capitolo dall'Indice */}
        {chapterPresetTitle && (
          <div
            data-testid="studio-active-scope-chip"
            className="pl-3 pr-1 py-0.5 rounded-xl bg-surface-muted border border-border flex items-center justify-between gap-2 shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink min-w-0 truncate">
              <Sparkles size={13} strokeWidth={2} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{computedRangeMeta.label}</span>
            </span>
            <button
              type="button"
              aria-label={t('studio.resetScopeAria')}
              title={t('studio.resetScopeAria')}
              onClick={() => {
                setChapterPresetTitle(null);
                setRangeMode(!documentId && projectContext ? 'project_sources' : 'page');
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
            >
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* 1. Griglia compatta 2x2 dei Generatori Studio: clic apre la Modale di Configurazione dedicata (F-102..F-105) */}
        <section aria-label={t('studio.toolsHeading')} className="flex flex-col gap-2 shrink-0">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                {
                  kind: 'summary' as const,
                  icon: FileText,
                  title: t('studio.toolSummary'),
                  sub:
                    toolPrefs.summaryStyle === 'essentials'
                      ? t('studio.summaryStyleEssentials')
                      : toolPrefs.summaryStyle === 'formulas'
                        ? t('studio.summaryStyleFormulas')
                        : t('studio.summaryStyleDeep'),
                },
                {
                  kind: 'mindmap' as const,
                  icon: GitBranch,
                  title: t('studio.toolMindmap'),
                  sub:
                    toolPrefs.mindmapDepth === 'overview'
                      ? t('studio.mindmapDepthOverview')
                      : t('studio.mindmapDepthDetailed'),
                },
                {
                  kind: 'flashcards' as const,
                  icon: Layers,
                  title: t('studio.toolFlashcards'),
                  sub: `${t('studio.cardCountBadge', { count: toolPrefs.cardCount })} · ${
                    toolPrefs.cardFormat === 'qa'
                      ? t('studio.cardFormatQa')
                      : toolPrefs.cardFormat === 'cloze'
                        ? t('studio.cardFormatCloze')
                        : t('studio.cardFormatMixed')
                  }`,
                },
                {
                  kind: 'quiz' as const,
                  icon: HelpCircle,
                  title: t('studio.toolQuiz'),
                  sub: `${t('studio.quizCountBadge', { count: toolPrefs.questionCount })} · ${
                    toolPrefs.quizDifficulty === 'recall'
                      ? t('studio.quizDiffShortRecall')
                      : t('studio.quizDiffShortExam')
                  }`,
                },
              ] as const
            ).map((tool) => {
              const Icon = tool.icon;
              const isRunning = pendingJobs.some((j) => j.kind === tool.kind);
              return (
                <button
                  key={tool.kind}
                  type="button"
                  data-testid={`studio-gen-${tool.kind}`}
                  aria-haspopup="dialog"
                  disabled={gridButtonsDisabled}
                  onClick={() => {
                    setStudioError(null);
                    setConfigModalKind(tool.kind);
                  }}
                  className="min-h-touch p-2.5 rounded-xl border border-border bg-surface hover:bg-surface-muted text-left flex flex-col gap-0.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-text">
                    {isRunning ? (
                      <Loader2 size={15} className="animate-spin text-ink shrink-0" />
                    ) : (
                      <Icon size={15} strokeWidth={2} className="text-ink shrink-0" />
                    )}
                    <span className="truncate">{tool.title}</span>
                  </span>
                  <span className="text-[11px] text-text-muted leading-snug line-clamp-1">
                    {tool.sub}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Pulsante Verifica Feynman («Spiegalo tu al libro», F-170..F-174) */}
          <button
            type="button"
            data-testid="studio-gen-feynman"
            aria-expanded={feynmanOpen}
            disabled={gridButtonsDisabled}
            onClick={() => {
              setStudioError(null);
              if (feynmanOpen) {
                setFeynmanOpen(false);
                onRequestFeynmanVeilRef.current?.(false);
              } else {
                setFeynmanOpen(true);
                if (documentId) {
                  onRequestFeynmanVeilRef.current?.(true);
                }
              }
            }}
            className={`min-h-touch min-w-touch w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              feynmanOpen
                ? 'border-ink bg-surface-muted'
                : 'border-border bg-surface hover:bg-surface-muted'
            }`}
          >
            <span className="min-w-0 flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-text">
                {isFeynmanRunning ? (
                  <Loader2 size={15} className="animate-spin text-ink shrink-0" aria-hidden="true" />
                ) : (
                  <Brain size={15} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{t('studio.toolFeynman')}</span>
              </span>
              <span className="text-[11px] text-text-muted leading-snug line-clamp-1">
                {t('studio.toolFeynmanSub')}
              </span>
            </span>
            <EyeOff size={15} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
          </button>

          {/* Compositore inline Verifica Feynman con velo anti-sbirciata e preservazione bozza (F-170, B3, B6, I1) */}
          {feynmanOpen && (
            <section
              data-testid="studio-feynman-composer"
              aria-label={t('studio.toolFeynman')}
              className="p-3 rounded-xl border border-ink bg-surface flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-text min-w-0 truncate">
                  <Brain size={15} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                  <span className="truncate">{t('studio.feynmanComposerTitle')}</span>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {documentId && (
                    <button
                      type="button"
                      data-testid="studio-feynman-veil-toggle"
                      aria-pressed={feynmanVeilActive}
                      onClick={() => onRequestFeynmanVeilRef.current?.(!feynmanVeilActive)}
                      className="min-h-touch min-w-touch px-2.5 rounded-lg border border-border bg-surface-muted text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {feynmanVeilActive ? (
                        <>
                          <Eye size={14} strokeWidth={2} aria-hidden="true" />
                          <span>{t('studio.feynmanShowText')}</span>
                        </>
                      ) : (
                        <>
                          <EyeOff size={14} strokeWidth={2} aria-hidden="true" />
                          <span>{t('studio.feynmanHideText')}</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="studio-feynman-close"
                    aria-label={t('reader.close')}
                    onClick={() => {
                      setFeynmanOpen(false);
                      onRequestFeynmanVeilRef.current?.(false);
                    }}
                    className="min-h-touch min-w-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer"
                  >
                    <X size={16} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <StudioScopeSelector
                projectContext={projectContext}
                aiEnabledCount={aiEnabledProjectSources.length}
                documentId={documentId}
                renderKind={renderKind}
                currentUnit={currentUnit}
                totalUnits={totalUnits}
                highlightsCount={highlights.length}
                rangeMode={rangeMode}
                rangeFrom={rangeFrom}
                rangeTo={rangeTo}
                isProjectStudioScope={isProjectStudioScope}
                rangeLabel={computedRangeMeta.label}
                extractingRange={extractingRange}
                rangeWordCount={rangeWordCount}
                estimatedCost={estimatedCost}
                activeGuardrailError={activeGuardrailError}
                currentModeLabel={currentModeLabel}
                fromFieldLabel={fromFieldLabel}
                toFieldLabel={toFieldLabel}
                onSelectMode={(nextMode) => {
                  setChapterPresetTitle(null);
                  setRangeMode(nextMode);
                }}
                onStartRangeMode={() => {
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
                onChangeFrom={(val) => {
                  setChapterPresetTitle(null);
                  setRangeMode('range');
                  setRangeFrom(val);
                  if (val > rangeTo) {
                    setRangeTo(val);
                  }
                }}
                onChangeTo={(val) => {
                  setChapterPresetTitle(null);
                  setRangeMode('range');
                  setRangeTo(val);
                }}
                onQuickSpan={(delta) => {
                  const start = Math.max(1, rangeFrom);
                  const cap = totalUnits > 0 ? Math.min(totalUnits, start + delta) : start + delta;
                  setRangeTo(cap);
                }}
              />

              <div className="flex flex-col gap-1.5">
                <label htmlFor={feynmanInputId} className="text-xs font-semibold text-text">
                  {t('studio.feynmanInputLabel')}
                </label>
                <textarea
                  id={feynmanInputId}
                  data-testid="studio-feynman-input"
                  rows={5}
                  maxLength={FEYNMAN_MAX_CHARS}
                  value={feynmanDraft}
                  onChange={(e) => setFeynmanDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSubmitFeynman();
                    }
                  }}
                  placeholder={t('studio.feynmanInputPlaceholder')}
                  className="w-full p-2.5 rounded-lg bg-paper border border-border-strong text-base sidebar:text-xs leading-relaxed text-text placeholder:text-text-muted resize-y"
                />
                <div className="flex items-center justify-between gap-2 text-[11px] text-text-muted">
                  <span>
                    {feynmanDraft.trim().length < FEYNMAN_MIN_CHARS
                      ? t('studio.feynmanMinCharsHint', { min: FEYNMAN_MIN_CHARS })
                      : t('studio.feynmanShortcutHint')}
                  </span>
                  <span className="tabular-nums shrink-0">
                    {feynmanDraft.trim().length}/{FEYNMAN_MAX_CHARS}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={feynmanFocusInputId} className="text-[11px] font-medium text-text-muted">
                  {t('studio.feynmanFocusLabel')}
                </label>
                <input
                  id={feynmanFocusInputId}
                  data-testid="studio-feynman-focus-input"
                  type="text"
                  maxLength={300}
                  value={feynmanFocusDraft}
                  onChange={(e) => setFeynmanFocusDraft(e.target.value)}
                  placeholder={t('studio.feynmanFocusPlaceholder')}
                  className="min-h-touch min-w-touch px-2.5 rounded-lg bg-paper border border-border text-base sidebar:text-xs text-text placeholder:text-text-muted"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border">
                <span className="text-[11px] text-text-muted">
                  {activeProvider
                    ? PROVIDER_DISPLAY[activeProvider]
                    : aiKeysLoaded
                      ? t('ai.noKeyBadge')
                      : '…'}{' '}
                  · {activeLangDisplay}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    className="min-w-touch"
                    onClick={() => {
                      setFeynmanOpen(false);
                      onRequestFeynmanVeilRef.current?.(false);
                    }}
                  >
                    {t('studio.cancelInlineEdit')}
                  </Button>
                  <Button
                    variant="primary"
                    data-testid="studio-feynman-submit"
                    className="min-w-touch"
                    disabled={
                      confirmGenerateDisabled ||
                      isFeynmanRunning ||
                      feynmanDraft.trim().length < FEYNMAN_MIN_CHARS ||
                      feynmanDraft.trim().length > FEYNMAN_MAX_CHARS
                    }
                    onClick={() => void handleSubmitFeynman()}
                  >
                    <span>
                      {isFeynmanRunning
                        ? t('studio.feynmanEvaluatingButton')
                        : t('studio.feynmanSubmitButton')}
                    </span>
                  </Button>
                </div>
              </div>
            </section>
          )}

          {studioError && (
            <div
              role="alert"
              data-testid="studio-error-banner"
              className="p-2.5 rounded-lg border border-danger-border bg-surface text-danger text-xs flex flex-col gap-2"
            >
              <span>{studioError}</span>
              {(studioErrorCode === PRO_BUDGET_EXCEEDED_CODE ||
                studioErrorCode === TRIAL_BUDGET_EXCEEDED_CODE) && (
                <div className="flex flex-wrap gap-3">
                  {studioErrorCode === TRIAL_BUDGET_EXCEEDED_CODE && aiKeys?.proCheckoutEnabled && (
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

          {savedAllCount !== null && (
            <div
              role="status"
              data-testid="studio-saved-all-banner"
              className="p-2.5 rounded-lg border border-border bg-surface-muted text-xs font-semibold text-ink flex items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-1.5">
                <Check size={15} strokeWidth={2} aria-hidden="true" />
                <span>{t('studio.savedAllFeedback', { count: savedAllCount })}</span>
              </span>
              <button
                type="button"
                onClick={() => onChangeTab('notebook')}
                className="min-h-touch px-2.5 rounded-md bg-surface border border-border text-xs font-semibold text-ink cursor-pointer shrink-0"
              >
                {t('studio.openInNotebookLink')}
              </button>
            </div>
          )}
        </section>

        {/* 2. Sezione unificata «Materiali generati» stile NotebookLM:
             - elementi in lavorazione non cliccabili con spinner (studio-generating-item)
             - mazzo carte proposto e artefatti pronti cliccabili per aprire studio-viewer-modal */}
        {totalMaterialsCount > 0 ? (
          <section data-testid="studio-materials-list" className="flex flex-col gap-1.5 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-xs font-semibold text-text-muted">
                {projectContext
                  ? t('projects.projectArtifactsHeading', { count: totalMaterialsCount })
                  : t('studio.artifactsHeading', { count: totalMaterialsCount })}
              </span>

              {projectContext && documentId && artifacts.length > 1 && (
                <div className="flex items-center gap-1">
                  <Chip
                    data-testid="studio-artifacts-filter-all"
                    active={artifactsSourceFilter === 'all'}
                    onClick={() => setArtifactsSourceFilter('all')}
                  >
                    {t('studio.artifactsFilterAll')}
                  </Chip>
                  <Chip
                    data-testid="studio-artifacts-filter-active"
                    active={artifactsSourceFilter === 'active'}
                    onClick={() => setArtifactsSourceFilter('active')}
                  >
                    {t('studio.artifactsFilterActive')}
                  </Chip>
                </div>
              )}
            </div>

            {pendingJobs.map((job) => {
              const toolLabel = getToolDisplayName(job.kind);
              return (
                <div
                  key={job.jobId}
                  data-testid="studio-generating-item"
                  data-tool-kind={job.kind}
                  aria-busy="true"
                  className="rounded-xl border border-border-strong bg-surface-muted flex items-center justify-between gap-2 pl-3 pr-1 py-1.5"
                >
                  <span className="min-w-0 flex-grow flex items-center gap-2.5 py-1">
                    <Loader2
                      size={16}
                      strokeWidth={2}
                      className="animate-spin text-ink shrink-0"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex flex-col">
                      <span className="text-xs font-semibold text-text truncate">
                        {t('studio.generatingItemTitle', { tool: toolLabel })}
                      </span>
                      <span className="text-[11px] text-text-muted truncate">
                        {t('studio.generatingItemSub', { range: job.rangeLabel })}
                      </span>
                    </span>
                  </span>

                  <button
                    type="button"
                    data-testid="studio-cancel-generation"
                    aria-label={t('studio.cancelGenerationAria', { tool: toolLabel })}
                    title={t('studio.cancelGenerationAria', { tool: toolLabel })}
                    onClick={() => handleCancelPendingJob(job.jobId)}
                    className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-danger cursor-pointer shrink-0"
                  >
                    <X size={15} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              );
            })}

            {proposedDeck.length > 0 && (
              <div
                data-testid="studio-deck-summary-row"
                className="p-2 rounded-xl border border-amber bg-surface flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  data-testid="studio-open-deck-modal"
                  onClick={() => {
                    setProposedDeckUnread(false);
                    setOpenViewer({ type: 'deck' });
                  }}
                  className="min-h-touch flex-grow min-w-0 flex items-center gap-2 bg-transparent border-0 text-left cursor-pointer text-text px-1"
                >
                  <Layers size={16} className="text-ink shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-grow flex flex-col">
                    <span className="text-xs font-semibold truncate inline-flex items-center gap-1.5">
                      <span className="truncate">
                        {t('studio.proposedDeckTitle', { count: proposedDeck.length })}
                      </span>
                      {proposedDeckUnread && (
                        <span
                          data-testid="studio-unread-dot"
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ borderRadius: '9999px', backgroundColor: '#F2B544' }}
                        />
                      )}
                    </span>
                    <span className="text-[11px] text-ink font-medium truncate">
                      {proposedDeckRangeLabel
                        ? `${proposedDeckRangeLabel} · ${t('studio.reviewDeckButton')}`
                        : t('studio.reviewDeckButton')}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSaveAllProposedCards()}
                  className="min-h-touch px-3 rounded-md border-0 text-xs font-semibold cursor-pointer shrink-0"
                  style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                >
                  {t('studio.saveAllCards', { count: proposedDeck.length })}
                </button>
              </div>
            )}

            {displayedArtifacts.length === 0 && artifacts.length > 0 && (
              <p className="m-0 text-xs text-text-muted py-1.5">
                {t('studio.emptyArtifactsForFilter')}
              </p>
            )}

            {displayedArtifacts.map((art) => {
              const KindIcon =
                art.kind === 'mindmap'
                  ? GitBranch
                  : art.kind === 'quiz'
                    ? HelpCircle
                    : art.kind === 'feynman'
                      ? Brain
                      : FileText;
              const isUnread = Boolean(unreadArtifactIds[art.id]);
              return (
                <div
                  key={art.id}
                  data-testid="studio-artifact-card"
                  className={`rounded-xl border bg-surface hover:bg-surface-muted flex items-center gap-1 px-2 py-1 ${
                    isUnread ? 'border-amber' : 'border-border'
                  }`}
                >
                  <button
                    type="button"
                    data-testid="studio-open-artifact-modal"
                    title={t('studio.openViewerAria', { title: art.title })}
                    onClick={() => {
                      if (isUnread) {
                        setUnreadArtifactIds((prev) => {
                          const next = { ...prev };
                          delete next[art.id];
                          return next;
                        });
                      }
                      setOpenViewer({ type: 'artifact', artifactId: art.id });
                    }}
                    className="min-h-touch flex-grow min-w-0 flex items-center gap-2.5 text-left bg-transparent border-0 cursor-pointer text-text px-1"
                  >
                    <KindIcon size={16} strokeWidth={2} className="text-ink shrink-0" />
                    <span className="min-w-0 flex-grow flex flex-col">
                      <span className="text-xs font-semibold truncate inline-flex items-center gap-1.5">
                        <span className="truncate">{art.title}</span>
                        {isUnread && (
                          <span
                            data-testid="studio-unread-dot"
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ borderRadius: '9999px', backgroundColor: '#F2B544' }}
                          />
                        )}
                      </span>
                      <span className="text-[11px] text-text-muted truncate">
                        {art.rangeLabel}
                      </span>
                    </span>
                    <Maximize2
                      size={14}
                      strokeWidth={2}
                      className="text-text-muted shrink-0"
                      aria-hidden="true"
                    />
                  </button>

                  {!isGuest && (
                    <button
                      type="button"
                      data-testid="studio-delete-artifact"
                      aria-label={t('studio.deleteArtifactAria', { title: art.title })}
                      onClick={() => void handleDeleteArtifact(art.id)}
                      className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-danger cursor-pointer shrink-0"
                    >
                      <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </section>
        ) : (
          hasAnyKey && (
            <div className="p-3 rounded-xl border border-border bg-surface-muted text-xs text-text-muted leading-relaxed shrink-0">
              {t('studio.emptyArtifactsHint')}
            </div>
          )
        )}
      </div>

      {/* --- TAB 2: TUTOR CONTESTUALE & SNIPPING TOOL MATEMATICO/VISIVO (Decisioni 1A & 2A, F-108) --- */}
      <div
        data-testid="studio-tutor-view"
        className={
          activeTab === 'tutor'
            ? 'flex flex-col flex-1 min-h-0 overflow-hidden relative'
            : 'hidden'
        }
      >
        <AiPanelContent
          documentId={documentId}
          documentLanguage={documentLanguage}
          chapterTitle={chapterTitle}
          currentUnitLabel={tutorRangeMeta.label}
          currentUnitTag={currentUnitContext.bracketTag}
          tutorScope={tutorScopeControl}
          selectedQuote={selectedQuote}
          attachedQuote={attachedQuote}
          onClearSelection={onClearSelection}
          onRestoreQuote={onRestoreQuote}
          onJumpToQuote={onJumpToQuote}
          activeSnip={activeSnip}
          onClearSnip={onClearSnip}
          onStartSnip={renderKind === 'pdf' && Boolean(documentId) ? onStartSnip : undefined}
          onEditSnip={renderKind === 'pdf' && Boolean(documentId) ? onEditSnip : undefined}
          onRestoreSnip={onRestoreSnip}
          onCaptureCurrentPage={
            renderKind === 'pdf' && Boolean(documentId) ? onCaptureCurrentPage : undefined
          }
          activeModelVisionSupport={activeModelVisionSupport}
          ocrStatus={ocrStatus}
          onTriggerOcrFromTutor={onTriggerOcrFromTutor}
          onJumpToSnipPage={(pageNum) =>
            onJumpCitation({ kind: 'page', page: pageNum, label: `p. ${pageNum}` })
          }
          citationSources={citationSources}
          onJumpCitation={onJumpCitation}
          initialAction={initialAction}
          actionTriggerId={actionTriggerId}
          aiKeys={aiKeys}
          onRefreshAiKeys={onRefreshAiKeys}
          defaultResponseLanguage={overrideReplyLang}
          externalModel={effectiveModel}
          externalReplyLang={overrideReplyLang}
          getActiveSectionText={() => effectiveTutorText || getActiveSectionText()}
          getChapterSummaryText={getChapterSummaryText ?? getActiveSectionText}
          onSaveAsNote={handleSaveAsNoteWithAutoExpand}
          onConfirmCard={onConfirmCard}
          onClose={onClose}
          hideHeader
          compactStudioMode
          isTabActive={activeTab === 'tutor'}
          isOffline={isOffline}
        />
      </div>

      {/* --- TAB 3: QUADERNO INLINE (Unica casa di Sottolineature, Carte salvate e Note, zero duplicazioni) --- */}
      <div
        data-testid="studio-notebook-view"
        className={
          activeTab === 'notebook'
            ? 'flex flex-col gap-2.5 flex-1 min-h-0 overflow-hidden relative'
            : 'hidden'
        }
      >
        {/* Testata fissa Quaderno: selettore fonte (se Progetto) + menu compatto «Esporta ▾» sempre fisso a destra */}
        {(projectContext || documentId) && (
          <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-border shrink-0 relative z-20">
            {projectContext ? (
              <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
                <Chip
                  data-testid="notebook-source-all"
                  active={notebookSourceFilter === 'all'}
                  onClick={() => setNotebookSourceFilter('all')}
                >
                  {t('projects.notebookAllSources')}
                </Chip>
                {documentId && (
                  <Chip
                    data-testid="notebook-source-active"
                    active={notebookSourceFilter === 'active'}
                    onClick={() => setNotebookSourceFilter('active')}
                  >
                    {t('projects.notebookActiveSourceOnly')}
                  </Chip>
                )}
                {generalProjectNotesCount > 0 && (
                  <Chip
                    data-testid="notebook-source-project-notes"
                    active={notebookSourceFilter === 'project_notes'}
                    onClick={() => setNotebookSourceFilter('project_notes')}
                  >
                    {t('projects.notebookProjectNotesOnly', {
                      count: String(generalProjectNotesCount),
                    })}
                  </Chip>
                )}
              </div>
            ) : (
              <span className="min-h-touch inline-flex items-center text-xs font-semibold text-text-muted truncate">
                {t('annotations.panelTitle')}
              </span>
            )}

            <div ref={exportMenuRef} className="relative shrink-0">
              <button
                type="button"
                data-testid="notebook-export-menu-button"
                aria-expanded={exportMenuOpen}
                aria-controls={exportMenuId}
                title={t('studio.notebookExportMenuAria')}
                onClick={() => setExportMenuOpen((v) => !v)}
                className={`min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center gap-1 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                  exportMenuOpen
                    ? 'border-ink bg-surface-muted text-ink'
                    : 'border-border bg-surface text-text hover:bg-surface-muted'
                }`}
              >
                <FileDown size={15} strokeWidth={2} aria-hidden="true" />
                <span>{t('studio.notebookExportButton')}</span>
                <ChevronDown
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                  className={exportMenuOpen ? 'rotate-180' : undefined}
                />
              </button>

              {exportMenuOpen && (
                <div
                  id={exportMenuId}
                  data-testid="notebook-export-menu"
                  role="region"
                  aria-label={t('studio.notebookExportMenuAria')}
                  className="absolute right-0 top-full mt-1.5 z-30 w-[236px] max-w-[calc(100vw-2rem)] rounded-xl border border-border-strong bg-paper shadow-floating p-1.5 flex flex-col gap-1"
                >
                  <span className="px-2.5 pt-1 pb-0.5 text-[11px] font-semibold text-text-muted">
                    {projectContext && !exportScopedToActiveDoc
                      ? t('studio.notebookExportScopeProject')
                      : t('studio.notebookExportScopeDocument')}
                  </span>
                  <a
                    data-testid={
                      projectContext && !exportScopedToActiveDoc
                        ? 'export-project-markdown-link'
                        : 'export-doc-markdown-link'
                    }
                    href={
                      projectContext && !exportScopedToActiveDoc
                        ? buildProjectMarkdownExportUrl(projectContext.projectId)
                        : buildDocumentMarkdownExportUrl(documentId)
                    }
                    download
                    title={
                      projectContext && !exportScopedToActiveDoc
                        ? t('projects.exportProjectMd')
                        : t('annotations.exportMarkdown')
                    }
                    onClick={() => setExportMenuOpen(false)}
                    className="min-h-touch px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left no-underline text-text hover:bg-surface-muted transition-colors"
                  >
                    <FileDown size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex flex-col">
                      <span className="text-xs font-semibold text-text">
                        {t('studio.notebookExportMarkdownTitle')}
                      </span>
                      <span className="text-[11px] text-text-muted">
                        {t('studio.notebookExportMarkdownSub')}
                      </span>
                    </span>
                  </a>
                  {activeBookCards.length > 0 && (
                    <a
                      data-testid={
                        projectContext && !exportScopedToActiveDoc
                          ? 'export-project-anki-link'
                          : 'export-doc-anki-link'
                      }
                      href={buildAnkiExportUrl(
                        projectContext && !exportScopedToActiveDoc
                          ? { format: 'apkg', projectId: projectContext.projectId }
                          : { format: 'apkg', documentId }
                      )}
                      download
                      title={
                        projectContext && !exportScopedToActiveDoc
                          ? t('ankiExport.notebookProjectAria')
                          : t('ankiExport.notebookDocumentAria')
                      }
                      onClick={() => setExportMenuOpen(false)}
                      className="min-h-touch px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left no-underline text-text hover:bg-surface-muted transition-colors"
                    >
                      <Layers size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex flex-col">
                        <span className="text-xs font-semibold text-text">
                          {t('studio.notebookExportAnkiTitle')}
                        </span>
                        <span className="text-[11px] text-text-muted">
                          {t('studio.notebookExportAnkiSub', { count: activeBookCards.length })}
                        </span>
                      </span>
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-3.5 flex-1 min-h-0 overflow-y-auto pr-0.5 relative">
        {/* Ricerca rapida nel Quaderno (sottolineature, carte e note) */}
        {(totalNotebookCount > 0 || notebookSearchQuery.length > 0) && (
          <div className="flex items-center gap-1.5 min-h-touch px-2.5 rounded-lg border border-border bg-surface focus-within:border-ink transition-colors">
            <Search size={14} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
            <label htmlFor={notebookSearchInputId} className="sr-only">
              {t('studio.notebookSearchAria')}
            </label>
            <input
              id={notebookSearchInputId}
              data-testid="notebook-search-input"
              type="search"
              value={notebookSearchQuery}
              onChange={(e) => setNotebookSearchQuery(e.target.value)}
              placeholder={t('studio.notebookSearchPlaceholder')}
              className="flex-1 min-w-0 min-h-touch border-0 bg-transparent text-xs text-text outline-none placeholder:text-text-muted"
            />
            {notebookSearchQuery.length > 0 && (
              <button
                type="button"
                data-testid="notebook-search-clear"
                aria-label={t('studio.notebookSearchClearAria')}
                onClick={() => setNotebookSearchQuery('')}
                className="min-w-touch min-h-touch -mr-1.5 inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
              >
                <X size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {/* Filtri categoria (contatori allineati ai filtri attivi) + filtro rapido Posizione */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip
            active={notebookSectionFilter === 'all'}
            onClick={() => setNotebookSectionFilter('all')}
          >
            {t('studio.filterAllItems')}
          </Chip>
          <Chip
            active={notebookSectionFilter === 'highlights'}
            data-testid="notebook-filter-highlights"
            onClick={() => {
              setNotebookSectionFilter('highlights');
              setCollapsedNotebookSections((prev) =>
                prev.highlights ? { ...prev, highlights: false } : prev
              );
            }}
          >
            {t('studio.filterHighlightsChip', { count: filteredHighlights.length })}
          </Chip>
          <Chip
            active={notebookSectionFilter === 'cards'}
            data-testid="notebook-filter-cards"
            onClick={() => {
              setNotebookSectionFilter('cards');
              setCollapsedNotebookSections((prev) => (prev.cards ? { ...prev, cards: false } : prev));
            }}
          >
            {t('studio.filterCardsChip', { count: filteredCards.length })}
          </Chip>
          <Chip
            active={notebookSectionFilter === 'notes'}
            data-testid="notebook-filter-notes"
            onClick={() => {
              setNotebookSectionFilter('notes');
              setCollapsedNotebookSections((prev) => (prev.notes ? { ...prev, notes: false } : prev));
            }}
          >
            {t('studio.filterNotesChip', { count: totalNotesFilterCount })}
          </Chip>
          {documentId && notebookSourceFilter !== 'project_notes' && (
            <Chip
              active={onlyCurrentPage}
              data-testid="notebook-filter-current-page"
              onClick={() => setOnlyCurrentPage((v) => !v)}
            >
              <MapPin size={12} strokeWidth={2} aria-hidden="true" />
              <span>
                {renderKind === 'media'
                  ? t('studio.filterCurrentMediaOnly', { unit: currentUnitContext.shortLabel })
                  : t('studio.filterCurrentPageOnly', { unit: currentUnitContext.shortLabel })}
              </span>
            </Chip>
          )}
        </div>

        {/* Sottolineature */}
        {showHighlightsSection &&
          notebookSourceFilter !== 'project_notes' &&
          (() => {
            const isHighlightsBodyOpen =
              normalizedNotebookSearch.length > 0 || !collapsedNotebookSections.highlights;
            return (
              <div className="flex flex-col gap-2">
                {normalizedNotebookSearch.length > 0 ? (
                  <span className="text-xs font-semibold text-text-muted py-1">
                    {t('annotations.tabHighlights', { count: filteredHighlights.length })}
                  </span>
                ) : (
                  <button
                    type="button"
                    data-testid="notebook-section-toggle-highlights"
                    aria-expanded={isHighlightsBodyOpen}
                    aria-controls={notebookHighlightsBodyId}
                    title={
                      isHighlightsBodyOpen
                        ? t('studio.toggleSectionCollapseTitle')
                        : t('studio.toggleSectionExpandTitle')
                    }
                    onClick={() =>
                      setCollapsedNotebookSections((prev) => ({
                        ...prev,
                        highlights: !prev.highlights,
                      }))
                    }
                    className="self-start min-h-touch min-w-touch -ml-1.5 px-1.5 inline-flex items-center gap-1 rounded-md bg-transparent border-0 text-xs font-semibold text-text-muted hover:text-text hover:bg-surface-muted cursor-pointer"
                  >
                    {isHighlightsBodyOpen ? (
                      <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                    )}
                    <span>{t('annotations.tabHighlights', { count: filteredHighlights.length })}</span>
                  </button>
                )}

                {isHighlightsBodyOpen && (
                  <div id={notebookHighlightsBodyId} className="flex flex-col gap-2">
                    {(baseNotebookHighlights.length > 0 || colorFilter !== 'all') && (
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
                              className="w-3 h-3 rounded-full inline-block shrink-0"
                              style={{
                                borderRadius: '9999px',
                                backgroundColor: HIGHLIGHT_SWATCHES[col].solid,
                              }}
                            />
                            <span>{t(`annotations.colors.${col}`)}</span>
                          </Chip>
                        ))}
                      </div>
                    )}

                    {filteredHighlights.length === 0 ? (
                      <p className="m-0 text-xs text-text-muted py-1.5">
                        {normalizedNotebookSearch
                          ? t('studio.notebookNoSearchMatches')
                          : baseNotebookHighlights.length === 0
                            ? t('annotations.emptyHighlights')
                            : t('annotations.emptyColorHighlights')}
                      </p>
                    ) : (
                      filteredHighlights.map((hl) => renderNotebookHighlightCard(hl))
                    )}
                  </div>
                )}
              </div>
            );
          })()}

        {/* Flashcard salvate del libro / progetto (sempre consultabili e modificabili nel lettore!) */}
        {showCardsSection &&
          notebookSourceFilter !== 'project_notes' &&
          (notebookSectionFilter === 'cards' || filteredCards.length > 0) &&
          (() => {
            const isCardsBodyOpen =
              normalizedNotebookSearch.length > 0 || !collapsedNotebookSections.cards;
            return (
              <div className="pt-2 border-t border-border flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {normalizedNotebookSearch.length > 0 ? (
                    <span className="text-xs font-semibold text-text-muted py-1">
                      {t('studio.filterCardsChip', { count: filteredCards.length })}
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-testid="notebook-section-toggle-cards"
                      aria-expanded={isCardsBodyOpen}
                      aria-controls={notebookCardsBodyId}
                      title={
                        isCardsBodyOpen
                          ? t('studio.toggleSectionCollapseTitle')
                          : t('studio.toggleSectionExpandTitle')
                      }
                      onClick={() =>
                        setCollapsedNotebookSections((prev) => ({
                          ...prev,
                          cards: !prev.cards,
                        }))
                      }
                      className="min-h-touch min-w-touch -ml-1.5 px-1.5 inline-flex items-center gap-1 rounded-md bg-transparent border-0 text-xs font-semibold text-text-muted hover:text-text hover:bg-surface-muted cursor-pointer"
                    >
                      {isCardsBodyOpen ? (
                        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                      )}
                      <span>{t('studio.filterCardsChip', { count: filteredCards.length })}</span>
                    </button>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeBookCards.length > 0 && (
                      <button
                        type="button"
                        data-testid="notebook-open-saved-cards-modal"
                        onClick={() => setOpenViewer({ type: 'saved_cards' })}
                        className="min-h-touch px-2.5 rounded-md bg-transparent border-0 text-xs font-semibold text-ink cursor-pointer inline-flex items-center gap-1 hover:bg-surface-muted"
                      >
                        <Maximize2 size={13} strokeWidth={2} aria-hidden="true" />
                        <span>{t('studio.reviewDeckButton')}</span>
                      </button>
                    )}
                    {canShowPracticeLink && practiceReviewHref && (
                      <Link
                        to={practiceReviewHref}
                        data-testid="notebook-start-review-link"
                        title={
                          isProjectScopedReview
                            ? t('studio.notebookPracticeProjectAria', { count: dueCardsCount })
                            : t('studio.notebookPracticeDocumentAria', { count: dueCardsCount })
                        }
                        className="min-h-touch px-3 rounded-md bg-ink-solid text-on-ink hover:bg-ink-hover text-xs font-semibold no-underline inline-flex items-center gap-1 transition-colors"
                      >
                        <span>{t('studio.notebookPracticeCardsButton', { count: dueCardsCount })}</span>
                        <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </div>

                {isCardsBodyOpen && (
                  <div id={notebookCardsBodyId} className="flex flex-col gap-2">
                    {filteredCards.length === 0 ? (
                      <p className="m-0 text-xs text-text-muted py-1">{t('studio.emptyBookCards')}</p>
                    ) : (
                      filteredCards.map((card, cardIdx) => {
                        const isEditingC = editingCardId === card.id;
                        const isLongCard = isLongNotebookCard(card.front, card.back);
                        const isCardExpanded =
                          !isLongCard ||
                          normalizedNotebookSearch.length > 0 ||
                          Boolean(expandedCardIds[card.id]);
                        const cardLocLabel =
                          card.locationLabel ||
                          describeHighlightLocation(card.locator, (p) =>
                            t('reader.searchPageResult', { page: p })
                          );
                        const displayCardLoc =
                          projectContext && card.documentTitle
                            ? `${card.documentTitle}${cardLocLabel ? ` · ${cardLocLabel}` : ''}`
                            : cardLocLabel;

                        return (
                          <div
                            key={card.id}
                            data-testid="notebook-card-item"
                            className="p-2.5 rounded-lg bg-surface border border-border flex flex-col gap-2"
                          >
                            {isEditingC ? (
                              <div className="flex flex-col gap-2">
                                <input
                                  type="text"
                                  data-testid="notebook-edit-card-front"
                                  aria-label={`${t('ai.cardFrontLabel')} ${cardIdx + 1}`}
                                  value={editingCardFront}
                                  onChange={(e) => setEditingCardFront(e.target.value)}
                                  className="min-h-touch px-2.5 rounded-md border border-border-strong bg-paper text-xs font-semibold text-text"
                                />
                                <textarea
                                  rows={2}
                                  data-testid="notebook-edit-card-back"
                                  aria-label={`${t('ai.cardBackLabel')} ${cardIdx + 1}`}
                                  value={editingCardBack}
                                  onChange={(e) => setEditingCardBack(e.target.value)}
                                  className="p-2 rounded-md border border-border-strong bg-paper text-xs text-text resize-none"
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingCardId(null)}
                                    className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                                  >
                                    {t('studio.cancelInlineEdit')}
                                  </button>
                                  <button
                                    type="button"
                                    data-testid="notebook-save-card-edit"
                                    disabled={!editingCardFront.trim() || !editingCardBack.trim()}
                                    onClick={() => {
                                      void onUpdateCard?.(
                                        card,
                                        editingCardFront.trim(),
                                        editingCardBack.trim()
                                      );
                                      setExpandedCardIds((prev) => ({ ...prev, [card.id]: true }));
                                      setEditingCardId(null);
                                    }}
                                    className="min-h-touch px-3 rounded-md bg-ink-solid text-on-ink border-0 text-xs font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    {t('studio.saveInlineEdit')}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-col gap-1">
                                {/* Riga 1: posizione cliccabile | icone Modifica / Elimina */}
                                <div className="flex items-center justify-between gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => onJumpToCard?.(card)}
                                    className="min-h-touch flex-grow min-w-0 flex items-center text-left bg-transparent border-0 px-0.5 cursor-pointer text-[11px] font-semibold text-ink truncate"
                                  >
                                    <span className="truncate">
                                      {displayCardLoc
                                        ? `${displayCardLoc} ↗`
                                        : t('studio.filterCardsChip', { count: cardIdx + 1 })}
                                    </span>
                                  </button>

                                  <div className="flex items-center shrink-0">
                                    {onUpdateCard && (
                                      <button
                                        type="button"
                                        data-testid="notebook-edit-card-button"
                                        aria-label={`${t('studio.editCardAria')} ${cardIdx + 1}`}
                                        onClick={() => {
                                          setEditingCardId(card.id);
                                          setEditingCardFront(card.front);
                                          setEditingCardBack(card.back);
                                        }}
                                        className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
                                      >
                                        <Pencil size={15} strokeWidth={2} aria-hidden="true" />
                                      </button>
                                    )}

                                    {onDeleteCard && (
                                      <Button
                                        variant="ghost"
                                        iconOnly
                                        aria-label={`${t('studio.deleteCardAria')} ${cardIdx + 1}`}
                                        onClick={() => onDeleteCard(card.id)}
                                      >
                                        <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                                      </Button>
                                    )}
                                  </div>
                                </div>

                                {/* Riga 2 (fratello, 0 button annidati): fronte e retro a 100% larghezza */}
                                <button
                                  type="button"
                                  onClick={() => onJumpToCard?.(card)}
                                  className="w-full min-h-touch flex flex-col gap-1 text-left bg-transparent border-0 px-0.5 py-0.5 cursor-pointer text-text"
                                >
                                  <span
                                    className={`text-xs font-semibold text-text leading-snug break-words ${
                                      !isCardExpanded ? 'line-clamp-3' : 'whitespace-pre-wrap'
                                    }`}
                                  >
                                    {card.front}
                                  </span>
                                  <span
                                    data-testid={
                                      !isCardExpanded ? 'notebook-card-collapsed-back' : undefined
                                    }
                                    className={`text-xs text-text-muted leading-relaxed break-words ${
                                      !isCardExpanded ? 'line-clamp-3' : 'whitespace-pre-wrap'
                                    }`}
                                  >
                                    {card.back}
                                  </span>
                                </button>

                                {isLongCard && normalizedNotebookSearch.length === 0 && (
                                  <button
                                    type="button"
                                    data-testid="notebook-card-toggle-expand"
                                    aria-expanded={isCardExpanded}
                                    onClick={() =>
                                      setExpandedCardIds((prev) => ({
                                        ...prev,
                                        [card.id]: !isCardExpanded,
                                      }))
                                    }
                                    className="self-start min-h-touch min-w-touch px-2 -mt-1 inline-flex items-center gap-1 rounded-md bg-transparent border-0 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                                  >
                                    {isCardExpanded ? (
                                      <>
                                        <ChevronUp size={14} strokeWidth={2} aria-hidden="true" />
                                        <span>{t('studio.collapseNoteButton')}</span>
                                      </>
                                    ) : (
                                      <>
                                        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                                        <span>{t('studio.expandNoteButton')}</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })()}

        {/* Nel solo filtro «Note (N)», mostra anche le sottolineature che hanno una nota allegata */}
        {notebookSectionFilter === 'notes' &&
          notebookSourceFilter !== 'project_notes' &&
          annotatedHighlights.length > 0 && (
            <div
              data-testid="notebook-passage-notes-section"
              className="flex flex-col gap-2"
            >
              <span className="text-xs font-semibold text-text-muted py-1">
                {t('studio.passageNotesHeading', { count: annotatedHighlights.length })}
              </span>
              <div className="flex flex-col gap-2">
                {annotatedHighlights.map((hl) => renderNotebookHighlightCard(hl))}
              </div>
            </div>
          )}

        {/* Note libere (elenco scorrevole; il composer resta sempre fissato in basso!) */}
        {showNotesSection &&
          (() => {
            const isNotesBodyOpen =
              normalizedNotebookSearch.length > 0 || !collapsedNotebookSections.notes;
            return (
              <div className="pt-2 border-t border-border flex flex-col gap-2.5">
                {normalizedNotebookSearch.length > 0 ? (
                  <span className="text-xs font-semibold text-text-muted py-1">
                    {t('annotations.tabNotes', { count: filteredNotes.length })}
                  </span>
                ) : (
                  <button
                    type="button"
                    data-testid="notebook-section-toggle-notes"
                    aria-expanded={isNotesBodyOpen}
                    aria-controls={notebookNotesBodyId}
                    title={
                      isNotesBodyOpen
                        ? t('studio.toggleSectionCollapseTitle')
                        : t('studio.toggleSectionExpandTitle')
                    }
                    onClick={() =>
                      setCollapsedNotebookSections((prev) => ({
                        ...prev,
                        notes: !prev.notes,
                      }))
                    }
                    className="self-start min-h-touch min-w-touch -ml-1.5 px-1.5 inline-flex items-center gap-1 rounded-md bg-transparent border-0 text-xs font-semibold text-text-muted hover:text-text hover:bg-surface-muted cursor-pointer"
                  >
                    {isNotesBodyOpen ? (
                      <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                    )}
                    <span>{t('annotations.tabNotes', { count: filteredNotes.length })}</span>
                  </button>
                )}

                {isNotesBodyOpen && (
                  <div id={notebookNotesBodyId} className="flex flex-col gap-2.5">
                    {filteredNotes.length === 0 ? (
                      <p className="m-0 text-xs text-text-muted py-1">
                        {normalizedNotebookSearch
                          ? t('studio.notebookNoSearchMatches')
                          : t('documentDetail.tabs.emptyNotes')}
                      </p>
                    ) : (
                      filteredNotes.map(({ note: n, citation, cleanBody }, noteIdx) => {
                        const isEditing = editingNoteId === n.id;
                        const isLongNote = isLongNotebookNote(cleanBody);
                        const isNoteExpanded =
                          !isLongNote ||
                          normalizedNotebookSearch.length > 0 ||
                          Boolean(expandedNoteIds[n.id]);
                        const noteSourceSubtitle = projectContext
                          ? n.documentTitle || t('projects.noteScopeProject')
                          : t('studio.freeNoteLabel');
                        const noteHeaderLabel = citation
                          ? projectContext && n.documentTitle
                            ? `${n.documentTitle} · ${citation.label}`
                            : citation.label
                          : noteSourceSubtitle;
                        return (
                          <div
                            key={n.id}
                            data-testid="notebook-note-card"
                            className="p-2.5 rounded-lg bg-surface border border-border flex flex-col gap-1.5"
                          >
                            {isEditing ? (
                              <NotebookNoteEditForm
                                headerLabel={noteHeaderLabel}
                                ariaLabel={`${t('annotations.editNoteAria')} ${noteIdx + 1}`}
                                value={editingNoteBody}
                                onChange={setEditingNoteBody}
                                onCancel={() => setEditingNoteId(null)}
                                onSave={() => {
                                  void onUpdateFreeNote(n, editingNoteBody.trim());
                                  setExpandedNoteIds((prev) => ({ ...prev, [n.id]: true }));
                                  setEditingNoteId(null);
                                }}
                              />
                            ) : (
                              <>
                                {/* Riga 1: badge fonte/citazione o etichetta a sinistra | Modifica / Elimina a destra */}
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="min-w-0 flex-1 flex items-center">
                                    {citation ? (
                                      <button
                                        type="button"
                                        data-testid="notebook-note-page-badge"
                                        onClick={() =>
                                          onJumpCitation(
                                            !citation.sourceDocumentId && n.documentId
                                              ? { ...citation, sourceDocumentId: n.documentId }
                                              : citation
                                          )
                                        }
                                        className="min-h-touch min-w-touch max-w-full px-2.5 inline-flex items-center gap-1 rounded-md border border-border bg-surface-muted text-[11px] font-semibold text-ink cursor-pointer"
                                      >
                                        <MapPin size={12} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                                        <span className="truncate">
                                          {projectContext && n.documentTitle
                                            ? `${n.documentTitle} · ${citation.label}`
                                            : citation.label}{' '}
                                          ↗
                                        </span>
                                      </button>
                                    ) : projectContext && n.documentId && n.documentTitle && projectContext.onOpenProjectSource ? (
                                      <button
                                        type="button"
                                        data-testid="notebook-note-source-jump"
                                        aria-label={t('studio.openSourceNoteAria', { title: n.documentTitle })}
                                        onClick={() => projectContext.onOpenProjectSource?.(n.documentId)}
                                        className="min-h-touch min-w-touch max-w-full px-2.5 inline-flex items-center gap-1 rounded-md border border-border bg-surface-muted text-[11px] font-semibold text-ink cursor-pointer"
                                      >
                                        <MapPin size={12} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                                        <span className="truncate">{n.documentTitle} ↗</span>
                                      </button>
                                    ) : (
                                      <span className="text-[11px] font-medium text-text-muted truncate px-0.5">
                                        {noteSourceSubtitle}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center shrink-0">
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
                                </div>

                                {/* Riga 2: anteprima compatta 3 righe su note lunghe chiuse, oppure corpo Markdown completo */}
                                <div className="w-full min-w-0 px-0.5">
                                  {isNoteExpanded ? (
                                    <MathMarkdownText
                                      text={cleanBody}
                                      className="text-xs"
                                      citationSources={citationSources}
                                      onJumpCitation={onJumpCitation}
                                    />
                                  ) : (
                                    <p
                                      data-testid="notebook-note-collapsed-preview"
                                      className="m-0 text-xs leading-relaxed text-text line-clamp-3 break-words"
                                    >
                                      {formatCollapsedNotePreview(cleanBody)}
                                    </p>
                                  )}
                                </div>

                                {isLongNote && normalizedNotebookSearch.length === 0 && (
                                  <button
                                    type="button"
                                    data-testid="notebook-note-toggle-expand"
                                    aria-expanded={isNoteExpanded}
                                    onClick={() =>
                                      setExpandedNoteIds((prev) => ({
                                        ...prev,
                                        [n.id]: !isNoteExpanded,
                                      }))
                                    }
                                    className="self-start min-h-touch min-w-touch px-2 -mt-1 inline-flex items-center gap-1 rounded-md bg-transparent border-0 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                                  >
                                    {isNoteExpanded ? (
                                      <>
                                        <ChevronUp size={14} strokeWidth={2} aria-hidden="true" />
                                        <span>{t('studio.collapseNoteButton')}</span>
                                      </>
                                    ) : (
                                      <>
                                        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                                        <span>{t('studio.expandNoteButton')}</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Composer Quaderno fissato in basso (parità visiva col Tutor: auto-grow, 16px mobile, Ctrl+Invio) */}
        <div className="pt-2.5 border-t border-border shrink-0">
          <form
            data-testid="notebook-composer"
            onSubmit={(e) => void handleNotebookFreeNoteSubmit(e)}
            className="rounded-2xl border border-border-strong bg-paper focus-within:border-ink px-3 py-2 flex flex-col gap-1.5 shadow-card transition-colors"
          >
            <label htmlFor={freeNoteInputId} className="sr-only">
              {t('annotations.freeNotePlaceholder')}
            </label>
            <textarea
              ref={freeNoteTextareaRef}
              id={freeNoteInputId}
              data-testid="notebook-free-note-input"
              rows={1}
              value={freeNoteDraft}
              onChange={(e) => setFreeNoteDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void submitNotebookFreeNote();
                }
              }}
              placeholder={t('annotations.freeNotePlaceholder')}
              className="w-full min-h-touch py-1.5 px-0.5 border-0 bg-transparent text-base sidebar:text-sm leading-snug text-text placeholder:text-text-muted focus:outline-none resize-none"
            />

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5 min-w-0">
                {documentId ? (
                  <button
                    type="button"
                    data-testid="notebook-note-context-toggle"
                    title={t('studio.noteContextToggleAria')}
                    aria-pressed={attachNoteToCurrentUnit}
                    onClick={() => setAttachNoteToCurrentUnit((v) => !v)}
                    className={`min-h-touch px-2.5 rounded-pill border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer max-w-full ${
                      attachNoteToCurrentUnit
                        ? 'bg-surface-muted border-ink text-ink font-semibold'
                        : 'bg-surface border-border text-text-muted'
                    }`}
                  >
                    <MapPin size={13} strokeWidth={2} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">
                      {attachNoteToCurrentUnit
                        ? t('studio.noteContextActive', { unit: currentUnitContext.shortLabel })
                        : projectContext
                          ? t('projects.noteScopeProject')
                          : t('studio.noteContextDetached')}
                    </span>
                  </button>
                ) : (
                  projectContext && (
                    <span className="text-xs text-text-muted inline-flex items-center gap-1.5 truncate">
                      <MapPin size={13} strokeWidth={2} aria-hidden="true" className="shrink-0" />
                      <span className="truncate">{t('projects.noteScopeProject')}</span>
                    </span>
                  )
                )}

                {noteSavedToast && (
                  <span
                    role="status"
                    data-testid="notebook-note-saved-toast"
                    className="text-xs font-semibold text-success inline-flex items-center gap-1 shrink-0"
                  >
                    <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                    <span>{t('annotations.noteSavedFeedback')}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden sidebar:inline text-[11px] text-text-muted select-none">
                  {t('annotations.noteShortcutHint')}
                </span>
                <button
                  type="submit"
                  data-testid="notebook-submit-note"
                  aria-label={t('annotations.addFreeNote')}
                  title={t('annotations.addFreeNote')}
                  disabled={!freeNoteDraft.trim()}
                  className="w-11 h-11 min-w-touch min-h-touch inline-flex items-center justify-center rounded-full bg-ink-solid text-on-ink border-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0 transition-opacity"
                  style={{ borderRadius: '9999px' }}
                >
                  <ArrowUp size={18} strokeWidth={2.25} aria-hidden="true" />
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* --- MODALE DI CONFIGURAZIONE E CONFERMA PER OGNI AZIONE STUDIO (OPZIONE B) --- */}
      <Dialog.Root
        open={configModalKind !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setConfigModalKind(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-overlay z-[60]" />
          <Dialog.Content
            data-testid="studio-tool-config-modal"
            className="fixed z-[70] left-3 right-3 bottom-3 top-auto sidebar:left-1/2 sidebar:right-auto sidebar:bottom-auto sidebar:top-1/2 sidebar:w-[min(92vw,520px)] sidebar:-translate-x-1/2 sidebar:-translate-y-1/2 max-h-[88vh] overflow-y-auto bg-paper text-text border border-border-strong rounded-2xl shadow-floating p-5 flex flex-col gap-4 focus:outline-none"
          >
            {configModalKind && (
              <>
                <div className="flex items-start justify-between gap-3 pb-2.5 border-b border-border">
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <Dialog.Title className="m-0 text-lg font-bold text-text">
                      {t('studio.configModalTitle', {
                        tool: getToolDisplayName(configModalKind),
                      })}
                    </Dialog.Title>
                    <Dialog.Description className="m-0 text-xs text-text-muted leading-snug">
                      {t('studio.configModalSubtitle')}
                    </Dialog.Description>
                  </div>

                  <Dialog.Close asChild>
                    <Button variant="ghost" iconOnly aria-label={t('reader.close')}>
                      <X size={19} strokeWidth={2} aria-hidden="true" />
                    </Button>
                  </Dialog.Close>
                </div>

                {/* 1. Controllo e ritocco rapido dell'Ambito pagine o Progetto direttamente nel modale */}
                <StudioScopeSelector
                  projectContext={projectContext}
                  aiEnabledCount={aiEnabledProjectSources.length}
                  documentId={documentId}
                  renderKind={renderKind}
                  currentUnit={currentUnit}
                  totalUnits={totalUnits}
                  highlightsCount={highlights.length}
                  rangeMode={rangeMode}
                  rangeFrom={rangeFrom}
                  rangeTo={rangeTo}
                  isProjectStudioScope={isProjectStudioScope}
                  rangeLabel={computedRangeMeta.label}
                  extractingRange={extractingRange}
                  rangeWordCount={rangeWordCount}
                  estimatedCost={estimatedCost}
                  activeGuardrailError={activeGuardrailError}
                  currentModeLabel={currentModeLabel}
                  fromFieldLabel={fromFieldLabel}
                  toFieldLabel={toFieldLabel}
                  onSelectMode={(nextMode) => {
                    setChapterPresetTitle(null);
                    setRangeMode(nextMode);
                  }}
                  onStartRangeMode={() => {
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
                  onChangeFrom={(val) => {
                    setChapterPresetTitle(null);
                    setRangeMode('range');
                    setRangeFrom(val);
                    if (val > rangeTo) {
                      setRangeTo(val);
                    }
                  }}
                  onChangeTo={(val) => {
                    setChapterPresetTitle(null);
                    setRangeMode('range');
                    setRangeTo(val);
                  }}
                  onQuickSpan={(delta) => {
                    const start = Math.max(1, rangeFrom);
                    const cap = totalUnits > 0 ? Math.min(totalUnits, start + delta) : start + delta;
                    setRangeTo(cap);
                  }}
                />

                {/* 2. Opzioni didattiche specifiche per lo strumento selezionato */}
                {configModalKind === 'summary' && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-text">
                      {t('studio.summaryStyleLabel')}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'essentials' as const, label: t('studio.summaryStyleEssentials') },
                          { id: 'deep' as const, label: t('studio.summaryStyleDeep') },
                          { id: 'formulas' as const, label: t('studio.summaryStyleFormulas') },
                        ] as const
                      ).map((opt) => (
                        <Chip
                          key={opt.id}
                          data-testid={`studio-opt-summary-${opt.id}`}
                          active={toolPrefs.summaryStyle === opt.id}
                          onClick={() => updateToolPrefs({ summaryStyle: opt.id })}
                        >
                          {opt.label}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}

                {configModalKind === 'mindmap' && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-text">
                      {t('studio.mindmapDepthLabel')}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'overview' as const, label: t('studio.mindmapDepthOverview') },
                          { id: 'detailed' as const, label: t('studio.mindmapDepthDetailed') },
                        ] as const
                      ).map((opt) => (
                        <Chip
                          key={opt.id}
                          data-testid={`studio-opt-mindmap-${opt.id}`}
                          active={toolPrefs.mindmapDepth === opt.id}
                          onClick={() => updateToolPrefs({ mindmapDepth: opt.id })}
                        >
                          {opt.label}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}

                {configModalKind === 'flashcards' && (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-semibold text-text">
                        {t('studio.cardCountLabel')}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {([5, 8, 12] as const).map((cnt) => (
                          <Chip
                            key={cnt}
                            data-testid={`studio-opt-cards-count-${cnt}`}
                            active={toolPrefs.cardCount === cnt}
                            onClick={() => updateToolPrefs({ cardCount: cnt })}
                          >
                            {t('studio.cardCountBadge', { count: cnt })}
                          </Chip>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-semibold text-text">
                        {t('studio.cardFormatLabel')}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { id: 'mixed' as const, label: t('studio.cardFormatMixed') },
                            { id: 'qa' as const, label: t('studio.cardFormatQa') },
                            { id: 'cloze' as const, label: t('studio.cardFormatCloze') },
                          ] as const
                        ).map((opt) => (
                          <Chip
                            key={opt.id}
                            data-testid={`studio-opt-cards-format-${opt.id}`}
                            active={toolPrefs.cardFormat === opt.id}
                            onClick={() => updateToolPrefs({ cardFormat: opt.id })}
                          >
                            {opt.label}
                          </Chip>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {configModalKind === 'quiz' && (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-semibold text-text">
                        {t('studio.quizCountLabel')}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {([3, 5, 8] as const).map((cnt) => (
                          <Chip
                            key={cnt}
                            data-testid={`studio-opt-quiz-count-${cnt}`}
                            active={toolPrefs.questionCount === cnt}
                            onClick={() => updateToolPrefs({ questionCount: cnt })}
                          >
                            {t('studio.quizCountBadge', { count: cnt })}
                          </Chip>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-semibold text-text">
                        {t('studio.quizDiffLabel')}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { id: 'recall' as const, label: t('studio.quizDiffRecall') },
                            { id: 'exam' as const, label: t('studio.quizDiffExam') },
                          ] as const
                        ).map((opt) => (
                          <Chip
                            key={opt.id}
                            data-testid={`studio-opt-quiz-diff-${opt.id}`}
                            active={toolPrefs.quizDifficulty === opt.id}
                            onClick={() => updateToolPrefs({ quizDifficulty: opt.id })}
                          >
                            {opt.label}
                          </Chip>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 3. Focus su misura opzionale (solo per questa generazione) */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={focusInputId} className="text-xs font-semibold text-text">
                    {t('studio.focusLabel')}
                  </label>
                  <textarea
                    id={focusInputId}
                    data-testid="studio-tool-focus-input"
                    rows={2}
                    maxLength={300}
                    value={focusDraft}
                    onChange={(e) => setFocusDraft(e.target.value)}
                    placeholder={t('studio.focusPlaceholder')}
                    className="p-2.5 rounded-lg bg-surface border border-border-strong text-xs text-text resize-none"
                  />
                </div>

                {studioError && (
                  <div
                    role="alert"
                    className="p-2.5 rounded-lg border border-danger-border bg-surface text-danger text-xs"
                  >
                    {studioError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <span className="text-[11px] text-text-muted">
                    {activeProvider
                      ? PROVIDER_DISPLAY[activeProvider]
                      : aiKeysLoaded
                        ? t('ai.noKeyBadge')
                        : '…'}{' '}
                    · {activeLangDisplay}
                  </span>

                  <div className="flex items-center gap-2">
                    <Button variant="secondary" onClick={() => setConfigModalKind(null)}>
                      {t('studio.cancelInlineEdit')}
                    </Button>
                    <Button
                      variant="primary"
                      data-testid="studio-tool-confirm-generate"
                      disabled={confirmGenerateDisabled}
                      onClick={() => void handleGenerateStudioTool(configModalKind)}
                    >
                      <span>
                        {t('studio.confirmGenerateButton', {
                          tool: getToolDisplayName(configModalKind),
                        })}
                      </span>
                    </Button>
                  </div>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* --- POPUP MODALE CENTRATO «IMPOSTAZIONI STUDIO AI» (⚙️) --- */}
      <Dialog.Root open={aiSettingsOpen} onOpenChange={setAiSettingsOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-overlay z-[60]" />
          <Dialog.Content
            data-testid="studio-ai-settings-modal"
            className="fixed z-[70] left-3 right-3 bottom-3 top-auto sidebar:left-1/2 sidebar:right-auto sidebar:bottom-auto sidebar:top-1/2 sidebar:w-[min(92vw,440px)] sidebar:-translate-x-1/2 sidebar:-translate-y-1/2 bg-paper text-text border border-border-strong rounded-2xl shadow-floating p-5 flex flex-col gap-4 focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 pb-2.5 border-b border-border">
              <div className="flex flex-col gap-0.5 min-w-0">
                <Dialog.Title className="m-0 text-lg font-bold text-text">
                  {t('studio.aiSettingsTitle')}
                </Dialog.Title>
                <Dialog.Description className="m-0 text-xs text-text-muted leading-snug">
                  {t('studio.aiSettingsDescription')}
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <Button variant="ghost" iconOnly aria-label={t('reader.close')}>
                  <X size={19} strokeWidth={2} aria-hidden="true" />
                </Button>
              </Dialog.Close>
            </div>

            {readerViewControl && (
              <div className="flex flex-col gap-3 pb-3 border-b border-border">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-text">{t('reader.themeLabel')}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'light', label: t('reader.themeLight') },
                        { id: 'sepia', label: t('reader.themeSepia') },
                        { id: 'dark', label: t('reader.themeDark') },
                      ] as Array<{ id: ReaderTheme; label: string }>
                    ).map((opt) => (
                      <Chip
                        key={opt.id}
                        data-testid={`studio-settings-theme-${opt.id}`}
                        className="min-w-touch"
                        active={readerViewControl.theme === opt.id}
                        onClick={() => readerViewControl.onChangeTheme(opt.id)}
                      >
                        {opt.label}
                      </Chip>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-text">{t('reader.layoutLabel')}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'paginated', label: t('reader.layoutPaginated') },
                        { id: 'scrolled', label: t('reader.layoutScrolled') },
                      ] as Array<{ id: ReaderLayout; label: string }>
                    ).map((opt) => (
                      <Chip
                        key={opt.id}
                        data-testid={`studio-settings-layout-${opt.id}`}
                        className="min-w-touch"
                        active={readerViewControl.layout === opt.id}
                        onClick={() => readerViewControl.onChangeLayout(opt.id)}
                      >
                        {opt.label}
                      </Chip>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-surface border border-border">
              <span
                data-testid="ai-provider-badge"
                className="text-xs font-semibold text-text px-2.5 py-1 rounded-pill bg-surface-muted border border-border"
              >
                {isGuest
                  ? t('demo.guestBadge')
                  : activeProvider
                    ? t('ai.providerBadge', { provider: PROVIDER_DISPLAY[activeProvider] })
                    : aiKeysLoaded
                      ? t('ai.noKeyBadge')
                      : '…'}
              </span>
              {isGuest ? (
                <button
                  type="button"
                  onClick={() => {
                    setAiSettingsOpen(false);
                    void logout?.({ redirectTo: '/register' });
                  }}
                  className="min-h-touch px-2.5 inline-flex items-center text-xs font-semibold text-ink underline bg-transparent border-0 cursor-pointer"
                >
                  {t('demo.createFreeAccountButton')}
                </button>
              ) : (
                <Link
                  to="/profile"
                  onClick={() => setAiSettingsOpen(false)}
                  className="min-h-touch px-2.5 inline-flex items-center text-xs font-semibold text-ink underline"
                >
                  {t('studio.manageApiKeysLink')}
                </Link>
              )}
            </div>

            {hasAnyKey && availableModels.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={settingsModelSelectId}
                  className="text-xs font-semibold text-text"
                >
                  {t('profile.defaultModelLabel')}
                </label>
                <select
                  id={settingsModelSelectId}
                  data-testid="ai-panel-model-select"
                  value={effectiveModel}
                  onChange={(e) => setOverrideModel(e.target.value)}
                  className="min-h-touch w-full px-3 rounded-lg border border-border-strong bg-surface text-sm text-text"
                >
                  {availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-text">
                {t('ai.responseLanguageLabel')}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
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
                    active={overrideReplyLang === opt.value}
                    onClick={() => setOverrideReplyLang(opt.value)}
                  >
                    {opt.label}
                  </Chip>
                ))}
              </div>
            </div>

            <p className="m-0 text-xs text-text-muted leading-relaxed">
              {t('ai.privacyFooter', { lang: activeLangDisplay })}
            </p>

            <div className="flex justify-end pt-1">
              <Button variant="primary" onClick={() => setAiSettingsOpen(false)}>
                {t('studio.doneButton')}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* --- MODALE AMPIA CENTRATA «STUDIO VIEWER» IN STILE NOTEBOOKLM --- */}
      <Dialog.Root
        open={isViewerModalOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setOpenViewer(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-overlay z-[60]" />
          <Dialog.Content
            aria-describedby={undefined}
            data-testid="studio-viewer-modal"
            className="fixed z-[70] left-2 right-2 bottom-2 top-auto sidebar:left-1/2 sidebar:right-auto sidebar:bottom-auto sidebar:top-1/2 sidebar:w-[min(92vw,880px)] sidebar:-translate-x-1/2 sidebar:-translate-y-1/2 max-h-[88vh] bg-paper text-text border border-border-strong rounded-2xl shadow-floating p-5 sidebar:p-6 flex flex-col gap-4 focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-border shrink-0">
              <div className="min-w-0 flex flex-col gap-0.5">
                <Dialog.Title className="m-0 text-lg sidebar:text-xl font-bold text-text truncate">
                  {viewerModalTitle}
                </Dialog.Title>
                <span className="text-xs text-text-muted">{viewerModalSubtitle}</span>
              </div>

              <Dialog.Close asChild>
                <Button variant="ghost" iconOnly aria-label={t('studio.closeViewerAria')}>
                  <X size={20} strokeWidth={2} aria-hidden="true" />
                </Button>
              </Dialog.Close>
            </div>

            <div className="overflow-y-auto pr-1 flex flex-col gap-4">
              {openViewer?.type === 'deck' && (
                <section data-testid="studio-proposed-deck" className="flex flex-col gap-3.5">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setProposedDeck([]);
                        setOpenViewer(null);
                      }}
                      className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                    >
                      {t('studio.discardAllCards')}
                    </button>
                    <button
                      type="button"
                      data-testid="studio-save-all-cards"
                      onClick={() => void handleSaveAllProposedCards()}
                      className="min-h-touch px-4 rounded-md border-0 text-xs font-semibold cursor-pointer"
                      style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                    >
                      {t('studio.saveAllCards', { count: proposedDeck.length })}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {proposedDeck.map((card, idx) => {
                      const rawCitTarget = parseStudioCitation(card.citation, citationSources);
                      const citTarget =
                        rawCitTarget && !rawCitTarget.sourceDocumentId && card.sourceDocumentId
                          ? { ...rawCitTarget, sourceDocumentId: card.sourceDocumentId }
                          : rawCitTarget;
                      return (
                        <div
                          key={`deck-card-${idx}`}
                          className="p-3.5 rounded-xl bg-surface border border-border flex flex-col gap-2.5"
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
                                onClick={() => handleModalJumpCitation(citTarget)}
                                className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer"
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
                            className="min-h-touch px-3 rounded-md border border-border-strong bg-paper text-sm font-medium text-text"
                          />
                          <textarea
                            rows={3}
                            aria-label={`${t('ai.cardBackLabel')} ${idx + 1}`}
                            value={card.back}
                            onChange={(e) => {
                              const v = e.target.value;
                              setProposedDeck((prev) =>
                                prev.map((c, i) => (i === idx ? { ...c, back: v } : c))
                              );
                            }}
                            className="p-2.5 rounded-md border border-border-strong bg-paper text-sm text-text resize-none"
                          />
                          <div className="flex justify-end gap-2 mt-auto">
                            <button
                              type="button"
                              onClick={() => {
                                const nextLen = proposedDeck.length - 1;
                                setProposedDeck((prev) => prev.filter((_, i) => i !== idx));
                                if (nextLen <= 0) {
                                  setOpenViewer(null);
                                }
                              }}
                              className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                            >
                              {t('ai.discardCard')}
                            </button>
                            <button
                              type="button"
                              data-testid="studio-save-single-card"
                              onClick={() => {
                                const nextLen = proposedDeck.length - 1;
                                void onSaveStudioCard({
                                  type: card.type === 'cloze' ? 'cloze' : 'qa',
                                  front: card.front,
                                  back: card.back,
                                  citation: card.citation,
                                  sourceDocumentId:
                                    card.sourceDocumentId ?? citTarget?.sourceDocumentId,
                                });
                                setProposedDeck((prev) => prev.filter((_, i) => i !== idx));
                                if (nextLen <= 0) {
                                  setOpenViewer(null);
                                }
                              }}
                              className="min-h-touch px-3.5 rounded-md border-0 text-xs font-semibold cursor-pointer"
                              style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                            >
                              {t('ai.saveCardButton')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {openViewer?.type === 'saved_cards' && (
                <SavedBookCardsModalBody
                  cards={activeBookCards}
                  renderKind={renderKind}
                  currentUnit={currentUnit}
                  currentUnitLabel={currentUnitContext.shortLabel}
                  isProjectMode={Boolean(projectContext)}
                  onJumpToCard={(card) => {
                    setOpenViewer(null);
                    onJumpToCard?.(card);
                  }}
                  onUpdateCard={onUpdateCard}
                  onDeleteCard={onDeleteCard}
                />
              )}

              {activeModalArtifact?.kind === 'summary' && (
                <SummaryArtifactBody
                  payload={activeModalArtifact.payload as SummaryPayload}
                  rangeLabel={activeModalArtifact.rangeLabel}
                  saved={Boolean(summarySavedIds[activeModalArtifact.id])}
                  citationSources={artifactCitationSources}
                  onJumpCitation={handleModalJumpCitation}
                  onSaveAsNote={async () => {
                    const md = formatSummaryAsMarkdown(
                      activeModalArtifact.payload as SummaryPayload,
                      activeModalArtifact.rangeLabel
                    );
                    await handleSaveAsNoteWithAutoExpand(md, false, {
                      scope: activeModalArtifact.projectId ? 'project' : 'document',
                      documentId: activeModalArtifact.documentId,
                    });
                    setSummarySavedIds((prev) => ({ ...prev, [activeModalArtifact.id]: true }));
                  }}
                />
              )}

              {activeModalArtifact?.kind === 'mindmap' && (
                <StudioMindMap
                  payload={activeModalArtifact.payload as MindMapPayload}
                  rangeLabel={activeModalArtifact.rangeLabel}
                  citationSources={artifactCitationSources}
                  onJumpCitation={handleModalJumpCitation}
                  onSaveAsMarkdownNote={(md) =>
                    handleSaveAsNoteWithAutoExpand(md, false, {
                      scope: activeModalArtifact.projectId ? 'project' : 'document',
                      documentId: activeModalArtifact.documentId,
                    })
                  }
                />
              )}

              {activeModalArtifact?.kind === 'quiz' && (
                <QuizArtifactBody
                  payload={activeModalArtifact.payload as QuizPayload}
                  answers={quizAnswers[activeModalArtifact.id] ?? {}}
                  citationSources={artifactCitationSources}
                  onSelectOption={(questionId, optionIdx) =>
                    setQuizAnswers((prev) => ({
                      ...prev,
                      [activeModalArtifact.id]: {
                        ...(prev[activeModalArtifact.id] ?? {}),
                        [questionId]: optionIdx,
                      },
                    }))
                  }
                  onJumpCitation={handleModalJumpCitation}
                  onTurnMistakesIntoCards={() =>
                    handleTurnQuizMistakesIntoCards(
                      activeModalArtifact.payload as QuizPayload,
                      quizAnswers[activeModalArtifact.id] ?? {}
                    )
                  }
                />
              )}

              {activeModalArtifact?.kind === 'feynman' && (
                <FeynmanArtifactBody
                  payload={activeModalArtifact.payload as FeynmanPayload}
                  saved={Boolean(feynmanSavedIds[activeModalArtifact.id])}
                  savingNote={feynmanSavingNoteId === activeModalArtifact.id}
                  saveNoteDisabled={isOffline && Boolean(projectContext) && !documentId}
                  citationSources={artifactCitationSources}
                  onJumpCitation={handleModalJumpCitation}
                  onSaveAsNote={async () => {
                    if (feynmanSavingNoteId === activeModalArtifact.id) {
                      return;
                    }
                    setFeynmanSavingNoteId(activeModalArtifact.id);
                    try {
                      const md = formatFeynmanAsMarkdown(
                        activeModalArtifact.payload as FeynmanPayload,
                        activeModalArtifact.rangeLabel
                      );
                      await handleSaveAsNoteWithAutoExpand(md, false, {
                        scope: activeModalArtifact.projectId ? 'project' : 'document',
                        documentId: activeModalArtifact.documentId,
                      });
                      setFeynmanSavedIds((prev) => ({ ...prev, [activeModalArtifact.id]: true }));
                    } catch (err) {
                      setStudioError(
                        err instanceof ApiError
                          ? describeAiError(err, t, locale)
                          : t('states.errorDefault')
                      );
                    } finally {
                      setFeynmanSavingNoteId(null);
                    }
                  }}
                  onTurnGapsIntoCards={() =>
                    handleTurnFeynmanGapsIntoCards(
                      activeModalArtifact.payload as FeynmanPayload,
                      activeModalArtifact.rangeLabel,
                      artifactCitationSources
                    )
                  }
                />
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function SavedBookCardsModalBody({
  cards,
  renderKind,
  currentUnit,
  currentUnitLabel,
  isProjectMode = false,
  onJumpToCard,
  onUpdateCard,
  onDeleteCard,
}: {
  cards: CardItem[];
  renderKind: 'pdf' | 'ebook' | 'media';
  currentUnit: number;
  currentUnitLabel: string;
  isProjectMode?: boolean;
  onJumpToCard: (card: CardItem) => void;
  onUpdateCard?: (card: CardItem, front: string, back: string) => Promise<void>;
  onDeleteCard?: (cardId: string) => void;
}) {
  const { t } = useI18n();
  const [pageOnly, setPageOnly] = useState(false);
  const [hideBacks, setHideBacks] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [frontDraft, setFrontDraft] = useState('');
  const [backDraft, setBackDraft] = useState('');

  const visibleCards = useMemo(() => {
    if (!pageOnly) {
      return cards;
    }
    return cards.filter((c) => doesLocatorMatchCurrentUnit(c.locator, renderKind, currentUnit));
  }, [cards, currentUnit, pageOnly, renderKind]);

  return (
    <div data-testid="studio-saved-cards-modal-view" className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip active={!pageOnly} onClick={() => setPageOnly(false)}>
            {t('studio.filterAllItems')} ({cards.length})
          </Chip>
          <Chip active={pageOnly} onClick={() => setPageOnly((v) => !v)}>
            {t('studio.filterCurrentPageOnly', { unit: currentUnitLabel })}
          </Chip>
        </div>

        <button
          type="button"
          data-testid="studio-toggle-card-backs"
          onClick={() => {
            setHideBacks((v) => !v);
            setRevealedIds({});
          }}
          className="min-h-touch px-3 rounded-lg border border-border bg-surface text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer"
        >
          {hideBacks ? (
            <>
              <Eye size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('studio.showCardBacks')}</span>
            </>
          ) : (
            <>
              <EyeOff size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('studio.hideCardBacks')}</span>
            </>
          )}
        </button>
      </div>

      {visibleCards.length === 0 ? (
        <p className="m-0 text-sm text-text-muted py-4 text-center">{t('studio.emptyBookCards')}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleCards.map((card, idx) => {
            const baseLocLabel =
              card.locationLabel ||
              describeHighlightLocation(card.locator, (p) =>
                t('reader.searchPageResult', { page: p })
              );
            const locLabel =
              isProjectMode && card.documentTitle
                ? `${card.documentTitle}${baseLocLabel ? ` · ${baseLocLabel}` : ''}`
                : baseLocLabel;
            const isEditing = editingId === card.id;
            const isBackVisible = !hideBacks || Boolean(revealedIds[card.id]);

            return (
              <div
                key={card.id}
                className="p-3.5 rounded-xl bg-surface border border-border flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    {card.type === 'cloze'
                      ? t('annotations.cardTypeCloze')
                      : t('annotations.cardTypeQa')}
                  </span>

                  <div className="flex items-center gap-1">
                    {locLabel && (
                      <button
                        type="button"
                        onClick={() => onJumpToCard(card)}
                        className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer"
                      >
                        {locLabel} ↗
                      </button>
                    )}
                    {onUpdateCard && !isEditing && (
                      <button
                        type="button"
                        aria-label={`${t('studio.editCardAria')} ${idx + 1}`}
                        onClick={() => {
                          setEditingId(card.id);
                          setFrontDraft(card.front);
                          setBackDraft(card.back);
                        }}
                        className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer"
                      >
                        <Pencil size={15} strokeWidth={2} aria-hidden="true" />
                      </button>
                    )}
                    {onDeleteCard && (
                      <Button
                        variant="ghost"
                        iconOnly
                        aria-label={`${t('studio.deleteCardAria')} ${idx + 1}`}
                        onClick={() => onDeleteCard(card.id)}
                      >
                        <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>

                {isEditing ? (
                  <div className="flex flex-col gap-2">
                    <input
                      type="text"
                      aria-label={`${t('ai.cardFrontLabel')} ${idx + 1}`}
                      value={frontDraft}
                      onChange={(e) => setFrontDraft(e.target.value)}
                      className="min-h-touch px-3 rounded-md border border-border-strong bg-paper text-sm font-medium text-text"
                    />
                    <textarea
                      rows={3}
                      aria-label={`${t('ai.cardBackLabel')} ${idx + 1}`}
                      value={backDraft}
                      onChange={(e) => setBackDraft(e.target.value)}
                      className="p-2.5 rounded-md border border-border-strong bg-paper text-sm text-text resize-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                      >
                        {t('studio.cancelInlineEdit')}
                      </button>
                      <button
                        type="button"
                        disabled={!frontDraft.trim() || !backDraft.trim()}
                        onClick={() => {
                          void onUpdateCard?.(card, frontDraft.trim(), backDraft.trim());
                          setEditingId(null);
                        }}
                        className="min-h-touch px-3.5 rounded-md bg-ink-solid text-on-ink border-0 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {t('studio.saveInlineEdit')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <strong className="text-sm font-semibold text-text leading-snug">
                      {card.front}
                    </strong>
                    {isBackVisible ? (
                      <p className="m-0 p-2.5 rounded-lg bg-paper border border-border text-xs text-text leading-relaxed whitespace-pre-wrap">
                        {card.back}
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedIds((prev) => ({ ...prev, [card.id]: true }))
                        }
                        className="min-h-touch px-3 rounded-lg border border-dashed border-border-strong bg-surface-muted text-xs font-medium text-ink cursor-pointer"
                      >
                        {t('studio.revealBackHint')}
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SummaryArtifactBody({
  payload,
  saved,
  citationSources,
  onJumpCitation,
  onSaveAsNote,
}: {
  payload: SummaryPayload;
  rangeLabel: string;
  saved: boolean;
  citationSources?: Array<{ documentId: string; title: string }>;
  onJumpCitation: (target: ParsedStudioCitation) => void;
  onSaveAsNote: () => Promise<void>;
}) {
  const { t } = useI18n();
  const points = Array.isArray(payload.keyPoints) ? payload.keyPoints : [];
  const terms = Array.isArray(payload.keyTerms) ? payload.keyTerms : [];

  return (
    <div data-testid="studio-summary-view" className="flex flex-col gap-4">
      {payload.overview && (
        <div className="text-sm sidebar:text-base leading-relaxed text-text font-reading p-3.5 rounded-xl bg-surface border border-border">
          <MathMarkdownText
            text={payload.overview}
            citationSources={citationSources}
            onJumpCitation={onJumpCitation}
          />
        </div>
      )}

      {points.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            {t('studio.keyPointsHeading')}
          </span>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {points.map((pt, idx) => {
              const target = parseStudioCitation(pt.citation, citationSources);
              return (
                <div
                  key={`kp-${idx}`}
                  className="p-3 rounded-xl bg-surface border border-border flex items-start justify-between gap-2.5"
                >
                  <div className="min-w-0 flex flex-col gap-1">
                    <strong className="text-sm font-semibold text-text">{pt.heading}</strong>
                    <MathMarkdownText
                      text={pt.detail}
                      className="text-xs text-text-muted"
                      citationSources={citationSources}
                      onJumpCitation={onJumpCitation}
                    />
                  </div>
                  {target && (
                    <button
                      type="button"
                      data-testid="studio-citation-jump"
                      onClick={() => onJumpCitation(target)}
                      className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer shrink-0"
                    >
                      {target.label}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {terms.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            {t('studio.keyTermsHeading')}
          </span>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {terms.map((kt, idx) => {
              const target = parseStudioCitation(kt.citation, citationSources);
              return (
                <div
                  key={`kt-${idx}`}
                  className="p-2.5 rounded-xl bg-surface border border-border flex items-center justify-between gap-2"
                >
                  <span className="text-xs text-text leading-relaxed">
                    <strong>{kt.term}:</strong> {kt.definition}
                  </span>
                  {target && (
                    <button
                      type="button"
                      data-testid="studio-citation-jump"
                      onClick={() => onJumpCitation(target)}
                      className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer shrink-0"
                    >
                      {target.label}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          data-testid="studio-summary-save-note"
          onClick={() => void onSaveAsNote()}
          className="min-h-touch px-4 inline-flex items-center gap-1.5 rounded-md border border-ink bg-surface text-ink text-xs font-semibold cursor-pointer"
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
  citationSources,
  onSelectOption,
  onJumpCitation,
  onTurnMistakesIntoCards,
}: {
  payload: QuizPayload;
  answers: Record<string, number>;
  citationSources?: Array<{ documentId: string; title: string }>;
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
    <div data-testid="studio-quiz-view" className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between text-xs font-medium text-text-muted">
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
        const citTarget = parseStudioCitation(q.citation, citationSources);

        return (
          <div
            key={q.id}
            data-testid={`studio-quiz-question-${qIdx}`}
            className="p-3.5 rounded-xl bg-surface border border-border flex flex-col gap-2.5"
          >
            <div className="text-sm font-semibold text-text leading-snug">
              <MathMarkdownText text={`${qIdx + 1}. ${q.question}`} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {(q.options ?? []).map((opt, optIdx) => {
                const isSelected = chosen === optIdx;
                const isRightOption = optIdx === q.correctIndex;
                let borderClass = 'border-border bg-paper text-text hover:bg-surface-muted';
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
                    className={`min-h-touch px-3.5 py-2.5 rounded-lg border text-left text-xs cursor-pointer flex items-center justify-between gap-2 ${borderClass}`}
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
              <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                <div className="text-xs text-text-muted leading-relaxed min-w-0">
                  <MathMarkdownText
                    text={`${isCorrect ? '✓ ' : ''}${q.explanation}`}
                    citationSources={citationSources}
                    onJumpCitation={onJumpCitation}
                  />
                </div>
                {citTarget && (
                  <button
                    type="button"
                    data-testid="studio-citation-jump"
                    onClick={() => onJumpCitation(citTarget)}
                    className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer shrink-0"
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
            className="min-h-touch min-w-touch px-4 rounded-md border-0 text-xs font-semibold cursor-pointer"
            style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
          >
            {t('studio.quizTurnMistakesIntoCards', { count: wrongCount })}
          </button>
        </div>
      )}
    </div>
  );
}

interface StudioScopeSelectorProps {
  projectContext: ProjectWorkspacePropsContext | null;
  aiEnabledCount: number;
  documentId: string;
  renderKind: 'pdf' | 'ebook' | 'media';
  currentUnit: number;
  totalUnits: number;
  highlightsCount: number;
  rangeMode: StudioRangeMode;
  rangeFrom: number;
  rangeTo: number;
  isProjectStudioScope: boolean;
  rangeLabel: string;
  extractingRange: boolean;
  rangeWordCount: number;
  estimatedCost: string;
  activeGuardrailError: string | null;
  currentModeLabel: string;
  fromFieldLabel: string;
  toFieldLabel: string;
  onSelectMode: (nextMode: StudioRangeMode) => void;
  onStartRangeMode: () => void;
  onChangeFrom: (val: number) => void;
  onChangeTo: (val: number) => void;
  onQuickSpan: (delta: number) => void;
}

function StudioScopeSelector({
  projectContext,
  aiEnabledCount,
  documentId,
  renderKind,
  totalUnits,
  highlightsCount,
  rangeMode,
  rangeFrom,
  rangeTo,
  isProjectStudioScope,
  rangeLabel,
  extractingRange,
  rangeWordCount,
  estimatedCost,
  activeGuardrailError,
  currentModeLabel,
  fromFieldLabel,
  toFieldLabel,
  onSelectMode,
  onStartRangeMode,
  onChangeFrom,
  onChangeTo,
  onQuickSpan,
}: StudioScopeSelectorProps) {
  const { t } = useI18n();
  // Ogni istanza genera ID univoci (previene duplicate-id WCAG tra compositore inline e modale, B6)
  const rangeFromId = useId();
  const rangeToId = useId();

  return (
    <div className="p-3 rounded-xl bg-surface border border-border flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-semibold text-text">{t('studio.rangeTitle')}</span>
        <span
          data-testid="studio-modal-range-preview"
          className="text-xs font-semibold text-ink tabular-nums"
        >
          {isProjectStudioScope ? (
            rangeLabel
          ) : (
            <>
              {rangeLabel} ·{' '}
              {extractingRange
                ? t('studio.extractingRange')
                : t('studio.wordsAndCost', {
                    words: rangeWordCount,
                    cost: estimatedCost,
                  })}
            </>
          )}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {projectContext && (
          <>
            <Chip
              data-testid="studio-mode-project-sources"
              active={rangeMode === 'project_sources'}
              onClick={() => onSelectMode('project_sources')}
            >
              {t('projects.modeProjectSources', {
                count: String(aiEnabledCount),
              })}
            </Chip>
            <Chip
              data-testid="studio-mode-project-highlights"
              active={rangeMode === 'project_highlights'}
              onClick={() => onSelectMode('project_highlights')}
            >
              {t('projects.modeProjectHighlights')}
            </Chip>
          </>
        )}

        {documentId && (
          <>
            <Chip active={rangeMode === 'page'} onClick={() => onSelectMode('page')}>
              {currentModeLabel}
            </Chip>
            {renderKind === 'media' && (
              <Chip
                data-testid="studio-mode-full-media"
                active={rangeMode === 'full_media'}
                onClick={() => onSelectMode('full_media')}
              >
                {t('studio.modeFullMedia')}
              </Chip>
            )}
            <Chip
              active={rangeMode === 'range' || rangeMode === 'chapter'}
              onClick={onStartRangeMode}
            >
              {t('studio.modeRange')}
            </Chip>
            <Chip active={rangeMode === 'highlights'} onClick={() => onSelectMode('highlights')}>
              {t('studio.modeHighlights', { count: highlightsCount })}
            </Chip>
          </>
        )}
      </div>

      {documentId && (rangeMode === 'range' || rangeMode === 'chapter') && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <label htmlFor={rangeFromId} className="text-xs text-text-muted">
            {fromFieldLabel}
          </label>
          <input
            id={rangeFromId}
            data-testid="studio-modal-range-from"
            type="number"
            min={renderKind === 'media' ? 0 : 1}
            max={totalUnits > 0 && renderKind !== 'media' ? totalUnits : undefined}
            value={rangeFrom}
            onChange={(e) => {
              const val = Number.parseInt(e.target.value || '1', 10);
              if (Number.isFinite(val)) {
                onChangeFrom(val);
              }
            }}
            className="min-h-touch min-w-touch w-16 px-2 text-center rounded-md border border-border-strong bg-paper text-xs font-semibold text-text"
          />

          <label htmlFor={rangeToId} className="text-xs text-text-muted">
            {toFieldLabel}
          </label>
          <input
            id={rangeToId}
            data-testid="studio-modal-range-to"
            type="number"
            min={renderKind === 'media' ? 0 : 1}
            max={totalUnits > 0 && renderKind !== 'media' ? totalUnits : undefined}
            value={rangeTo}
            onChange={(e) => {
              const val = Number.parseInt(e.target.value || '1', 10);
              if (Number.isFinite(val)) {
                onChangeTo(val);
              }
            }}
            className="min-h-touch min-w-touch w-16 px-2 text-center rounded-md border border-border-strong bg-paper text-xs font-semibold text-text"
          />

          {renderKind !== 'media' && (
            <>
              <button
                type="button"
                onClick={() => onQuickSpan(4)}
                className="min-h-touch min-w-touch px-2.5 rounded-md border border-border bg-paper text-xs font-medium text-text cursor-pointer"
              >
                {t('studio.presetPlus5')}
              </button>
              <button
                type="button"
                onClick={() => onQuickSpan(9)}
                className="min-h-touch min-w-touch px-2.5 rounded-md border border-border bg-paper text-xs font-medium text-text cursor-pointer"
              >
                {t('studio.presetPlus10')}
              </button>
            </>
          )}
        </div>
      )}

      {activeGuardrailError && (
        <div
          role="alert"
          data-testid="studio-range-guardrail"
          className="p-2.5 rounded-lg border border-danger-border bg-paper text-danger text-xs leading-relaxed"
        >
          {activeGuardrailError}
        </div>
      )}

      {isProjectStudioScope && !activeGuardrailError && (
        <p className="m-0 text-xs text-text-muted leading-relaxed">
          {t('projects.projectScopeHint')}
        </p>
      )}

      {!isProjectStudioScope &&
        !activeGuardrailError &&
        !extractingRange &&
        rangeWordCount === 0 && (
          <p className="m-0 text-xs text-text-muted leading-relaxed">
            {t('studio.emptyRangeHint')}
          </p>
        )}
    </div>
  );
}

function FeynmanArtifactBody({
  payload,
  saved,
  savingNote,
  saveNoteDisabled,
  citationSources,
  onJumpCitation,
  onSaveAsNote,
  onTurnGapsIntoCards,
}: {
  payload: FeynmanPayload;
  saved: boolean;
  savingNote: boolean;
  saveNoteDisabled: boolean;
  citationSources?: Array<{ documentId: string; title: string }>;
  onJumpCitation: (target: ParsedStudioCitation) => void;
  onSaveAsNote: () => Promise<void>;
  onTurnGapsIntoCards: () => void;
}) {
  const { t } = useI18n();
  const accurate = Array.isArray(payload.accuratePoints) ? payload.accuratePoints : [];
  const imprecisions = Array.isArray(payload.imprecisions) ? payload.imprecisions : [];
  const omissions = Array.isArray(payload.omissions) ? payload.omissions : [];
  const gapCards = Array.isArray(payload.gapCards) ? payload.gapCards : [];
  const hasGaps = imprecisions.length > 0 || omissions.length > 0;

  return (
    <div data-testid="studio-feynman-view" className="flex flex-col gap-4">
      {payload.studentExplanation && (
        <details className="rounded-xl bg-surface-muted border border-border px-3.5 py-2.5">
          <summary className="text-xs font-semibold text-text cursor-pointer select-none min-h-touch inline-flex items-center">
            {t('studio.feynmanYourExplanationHeading')}
          </summary>
          <p className="m-0 pt-2 text-xs leading-relaxed text-text whitespace-pre-wrap border-t border-border mt-2">
            {payload.studentExplanation}
          </p>
        </details>
      )}

      {payload.overview && (
        <div className="text-sm sidebar:text-base leading-relaxed text-text font-reading p-3.5 rounded-xl bg-surface border border-border">
          <MathMarkdownText
            text={payload.overview}
            citationSources={citationSources}
            onJumpCitation={onJumpCitation}
          />
        </div>
      )}

      {/* 1. Concetti centrati (bg-success text-on-ink: 5,82:1 WCAG AA in chiaro e scuro) */}
      <section data-testid="feynman-section-accurate" className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill bg-success text-on-ink text-xs font-semibold">
            <CheckCircle2 size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>{t('studio.feynmanAccurateHeading', { count: accurate.length })}</span>
          </span>
        </div>
        {accurate.length === 0 ? (
          <p className="m-0 text-xs text-text-muted">{t('studio.feynmanEmptyAccurate')}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {accurate.map((pt, idx) => {
              const target = parseStudioCitation(pt.citation, citationSources);
              return (
                <div
                  key={`feynman-acc-${idx}`}
                  className="p-3 rounded-xl bg-surface border border-border flex items-start justify-between gap-2.5"
                >
                  <div className="min-w-0 flex flex-col gap-1">
                    <strong className="text-sm font-semibold text-text">{pt.concept}</strong>
                    <MathMarkdownText
                      text={pt.detail}
                      className="text-xs text-text-muted"
                      citationSources={citationSources}
                      onJumpCitation={onJumpCitation}
                    />
                  </div>
                  {target && (
                    <button
                      type="button"
                      data-testid="studio-citation-jump"
                      onClick={() => onJumpCitation(target)}
                      className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer shrink-0"
                    >
                      {target.label} ↗
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Imprecisioni o ambiguità terminologiche (bg-amber-tint text-amber-text: 7,00:1 WCAG AA) */}
      {imprecisions.length > 0 && (
        <section data-testid="feynman-section-imprecisions" className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill bg-amber-tint text-amber-text text-xs font-semibold">
              <AlertTriangle size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>{t('studio.feynmanImprecisionsHeading', { count: imprecisions.length })}</span>
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {imprecisions.map((imp, idx) => {
              const target = parseStudioCitation(imp.citation, citationSources);
              return (
                <div
                  key={`feynman-imp-${idx}`}
                  className="p-3 rounded-xl bg-surface border border-amber flex items-start justify-between gap-2.5"
                >
                  <div className="min-w-0 flex flex-col gap-1.5">
                    <p className="m-0 text-xs text-text-muted">
                      <strong className="text-text">{t('studio.feynmanClaimLabel')}:</strong>{' '}
                      {imp.studentClaim}
                    </p>
                    <div className="text-xs text-text">
                      <strong className="text-text">{t('studio.feynmanCorrectionLabel')}:</strong>{' '}
                      <MathMarkdownText
                        text={imp.correction}
                        className="text-xs text-text inline"
                        citationSources={citationSources}
                        onJumpCitation={onJumpCitation}
                      />
                    </div>
                  </div>
                  {target && (
                    <button
                      type="button"
                      data-testid="studio-citation-jump"
                      onClick={() => onJumpCitation(target)}
                      className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer shrink-0"
                    >
                      {target.label} ↗
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Passaggi chiave omessi (bg-surface border-danger-border text-danger: >= 7,8:1 chiaro/scuro) */}
      {omissions.length > 0 && (
        <section data-testid="feynman-section-omissions" className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill bg-surface border border-danger-border text-danger text-xs font-semibold">
              <XCircle size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>{t('studio.feynmanOmissionsHeading', { count: omissions.length })}</span>
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {omissions.map((om, idx) => {
              const target = parseStudioCitation(om.citation, citationSources);
              return (
                <div
                  key={`feynman-om-${idx}`}
                  className="p-3 rounded-xl bg-surface border border-danger-border flex items-start justify-between gap-2.5"
                >
                  <div className="min-w-0 flex flex-col gap-1">
                    <strong className="text-sm font-semibold text-text">{om.concept}</strong>
                    <MathMarkdownText
                      text={om.detail}
                      className="text-xs text-text-muted"
                      citationSources={citationSources}
                      onJumpCitation={onJumpCitation}
                    />
                  </div>
                  {target && (
                    <button
                      type="button"
                      data-testid="studio-citation-jump"
                      onClick={() => onJumpCitation(target)}
                      className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border bg-surface-muted text-xs font-semibold text-ink cursor-pointer shrink-0"
                    >
                      {target.label} ↗
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!hasGaps && (
        <div
          data-testid="feynman-no-gaps-banner"
          className="p-3 rounded-xl bg-surface border border-border flex items-center gap-2.5 text-xs text-text"
        >
          <span className="w-6 h-6 rounded-full bg-success text-on-ink inline-flex items-center justify-center shrink-0">
            <Check size={14} strokeWidth={2.5} aria-hidden="true" />
          </span>
          <span>{t('studio.feynmanNoGapsFeedback')}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border">
        <button
          type="button"
          data-testid="studio-feynman-save-note"
          disabled={saveNoteDisabled || savingNote}
          onClick={() => void onSaveAsNote()}
          className="min-h-touch min-w-touch px-4 inline-flex items-center gap-1.5 rounded-md border border-ink bg-surface text-ink text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saved ? (
            <>
              <Check size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('ai.savedAsNoteFeedback')}</span>
            </>
          ) : (
            <>
              <Pencil size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('studio.feynmanSaveAsNote')}</span>
            </>
          )}
        </button>

        {gapCards.length > 0 && (
          <button
            type="button"
            data-testid="studio-feynman-gaps-to-cards"
            onClick={onTurnGapsIntoCards}
            className="min-h-touch min-w-touch px-4 rounded-md border-0 text-xs font-semibold cursor-pointer"
            style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
          >
            {t('studio.feynmanCreateGapCards', { count: gapCards.length })}
          </button>
        )}
      </div>
    </div>
  );
}

function NotebookNoteEditForm({
  headerLabel,
  ariaLabel,
  value,
  onChange,
  onCancel,
  onSave,
}: {
  headerLabel: string;
  ariaLabel: string;
  value: string;
  onChange: (next: string) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useAutoGrowTextarea(textareaRef, value, {
    minHeightPx: 140,
    maxHeightPx: 360,
  });

  return (
    <div className="flex flex-col gap-2">
      {headerLabel && (
        <span className="text-[11px] font-semibold text-text-muted truncate px-0.5">
          {headerLabel}
        </span>
      )}
      <textarea
        ref={textareaRef}
        rows={6}
        data-testid="notebook-edit-note-textarea"
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && value.trim()) {
            e.preventDefault();
            onSave();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        className="w-full p-2.5 rounded-md border border-border-strong bg-paper text-base sidebar:text-xs text-text leading-relaxed resize-y"
      />
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
        >
          {t('studio.cancelInlineEdit')}
        </button>
        <button
          type="button"
          data-testid="notebook-save-note-edit"
          disabled={!value.trim()}
          onClick={onSave}
          className="min-h-touch px-3 rounded-md bg-ink-solid text-on-ink border-0 text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          {t('studio.saveInlineEdit')}
        </button>
      </div>
    </div>
  );
}

export default StudioWorkspacePanel;
