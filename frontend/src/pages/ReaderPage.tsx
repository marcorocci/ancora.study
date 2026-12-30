import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderKanban,
  GraduationCap,
  Hand,
  Highlighter,
  List as ListIcon,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  RefreshCw,
  Rows2,
  ScanText,
  Search,
  Sparkles,
  Subtitles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  lazy,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { GuestBanner } from '../components/auth/GuestBanner';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import { useTheme } from '../theme/ThemeProvider';
import {
  type AiKeysListDto,
  fetchAiKeys,
  isLanguageDifferent,
  translateSelectionText,
  type VisualSnipCapture,
} from '../lib/aiApi';
import { ApiError, apiFetch } from '../lib/api';
import {
  type HighlightColor,
  type HighlightItem,
  type HighlightLocator,
  type NoteItem,
} from '../lib/annotationsApi';
import {
  type ChapterMasteryDto,
  EXAMS_QUERY_KEY,
  examOverviewQueryKey,
  fetchExamOverviewApi,
  fetchExamsApi,
  masteryBadgeClasses,
  syncDocumentToc,
} from '../lib/examApi';
import {
  cancelDocumentOcr,
  type DocumentItem,
  fetchDocument,
  LIBRARY_QUERY_KEY,
  type OcrLanguageCode,
  requestDocumentOcr,
} from '../lib/libraryApi';
import {
  formatOcrEstimate,
  isValidOcrLanguageCode,
  OCR_MAIN_LANGUAGE_CODES,
  OCR_OTHER_LANGUAGE_CODES,
  readLastOcrLanguage,
  saveLastOcrLanguage,
} from '../lib/ocrPrefs';
import { formatTimestampMs, type MediaChapterDto } from '../lib/mediaApi';
import {
  deleteCardOfflineFirst,
  deleteHighlightOfflineFirst,
  deleteNoteOfflineFirst,
  ensureOutboxFlushed,
  loadCardsOfflineFirst,
  loadHighlightsOfflineFirst,
  loadLocalReadingPosition,
  loadNotesOfflineFirst,
  loadReaderPrefsOfflineFirst,
  loadReadingPositionOfflineFirst,
  peekLocalBookStudyItems,
  saveCardOfflineFirst,
  saveHighlightOfflineFirst,
  saveNoteOfflineFirst,
  saveReaderPrefsOfflineFirst,
  saveReadingPositionOfflineFirst,
  subscribeToAnnotationSync,
} from '../lib/offlineSync';
import { isOfflineNow } from '../lib/offlineSession';
import {
  DEFAULT_READER_PREFS,
  type EbookReadingLocator,
  fetchReaderPrefs,
  fetchReadingPosition,
  fetchSignedContentUrl,
  type PdfReadingLocator,
  type ReaderFontFamily,
  type ReaderLayout,
  type ReaderMargin,
  type ReaderPrefs,
  type ReaderTheme,
  type ReadingLocator,
  saveReaderPrefs,
  saveReadingPosition,
  type TocItem,
} from '../lib/readerApi';
import {
  batchPatchProjectSourcesAiApi,
  createProjectNoteApi,
  fetchProjectApi,
  fetchProjectNotebookApi,
  type ProjectColor,
  type ProjectHighlightItem,
  type ProjectItem,
  type ProjectNotebookDto,
  PROJECTS_QUERY_KEY,
  patchProjectApi,
  patchProjectSourceApi,
} from '../lib/projectsApi';
import { type ParsedStudioCitation, parseStudioCitation } from '../lib/studioApi';
import { type CardItem, type CardType, STUDY_STATS_QUERY_KEY } from '../lib/studyApi';
import type {
  ConfirmAiCardOptions,
  SaveAiNoteOptions,
  TutorQuoteAttachment,
} from '../readers/AiPanel';
import type { EbookReaderHandle } from '../readers/foliate/EbookReaderView';
import type {
  LocalOfflineTranscriptData,
  MediaReaderHandle,
} from '../readers/media/MediaReaderView';
import type { PdfFitMode, PdfReaderHandle, PdfSearchMatch } from '../readers/pdf/PdfReaderView';
import {
  pickReaderOpeningRecall,
  ReaderOpeningSheet,
  type ReaderRecallSnippet,
} from '../readers/ReaderLoadingFeedback';
import { type SelectionAnchorRect, SelectionToolbar } from '../readers/SelectionToolbar';
import type {
  ExternalRangePreset,
  ProjectWorkspacePropsContext,
  ReaderViewSettingsControl,
  WorkspaceRightTab,
} from '../readers/StudioWorkspacePanel';

const LazyPdfReader = lazy(() => import('../readers/pdf/PdfReaderView'));
const LazyEbookReader = lazy(() => import('../readers/foliate/EbookReaderView'));
const LazyMediaReader = lazy(() => import('../readers/media/MediaReaderView'));
const LazyStudioWorkspacePanel = lazy(() => import('../readers/StudioWorkspacePanel'));
const LazyProjectSourcesModal = lazy(() =>
  import('../components/projects/ProjectSourcesModal').then((m) => ({
    default: m.ProjectSourcesModal,
  }))
);
const LazyProjectBatchSubtitlesModal = lazy(
  () => import('../components/projects/ProjectBatchSubtitlesModal')
);

const PROJECT_DOT_HEX: Record<ProjectColor, string> = {
  ink: '#1F3A5F',
  amber: '#F2B544',
  green: '#2E7D5B',
  blue: '#3B76B8',
  pink: '#C2547A',
};

const PROJECT_COLOR_ORDER: ProjectColor[] = ['ink', 'amber', 'green', 'blue', 'pink'];

const PROJECT_COLOR_LABELS: Record<ProjectColor, { it: string; en: string }> = {
  ink: { it: 'Blu inchiostro', en: 'Ink blue' },
  amber: { it: 'Ambra', en: 'Amber' },
  green: { it: 'Verde', en: 'Green' },
  blue: { it: 'Azzurro', en: 'Blue' },
  pink: { it: 'Rosa', en: 'Rose' },
};

function extractHrefFragment(href?: string): string | null {
  if (!href) {
    return null;
  }
  const hashIdx = href.indexOf('#');
  if (hashIdx < 0) {
    return null;
  }
  const frag = href.slice(hashIdx + 1).trim();
  return frag || null;
}

function computeEbookTocEndSection(
  toc: TocItem[],
  tocIndex: number,
  startSectionIndex: number
): number {
  const startSecOneBased = startSectionIndex + 1;
  const currentLevel = toc[tocIndex]?.level ?? 0;
  let maxChildSection = startSectionIndex;
  for (let i = tocIndex + 1; i < toc.length; i++) {
    const candidate = toc[i];
    if (!candidate || typeof candidate.sectionIndex !== 'number') {
      continue;
    }
    const candidateLevel = candidate.level ?? 0;
    if (candidateLevel <= currentLevel) {
      if (candidate.sectionIndex > startSectionIndex) {
        return Math.min(candidate.sectionIndex, startSecOneBased + 24);
      }
      break;
    }
    if (candidate.sectionIndex > maxChildSection) {
      maxChildSection = candidate.sectionIndex;
    }
  }
  if (maxChildSection > startSectionIndex) {
    return Math.min(maxChildSection + 1, startSecOneBased + 24);
  }
  return startSecOneBased;
}

type PendingCrossSourceJump = {
  docId: string;
  action:
    | { kind: 'citation'; target: ParsedStudioCitation }
    | { kind: 'locator'; locator: HighlightLocator };
};

const CHROME_PALETTES = {
  light: {
    bg: '#FAF8F3',
    bar: '#F4F1EA',
    text: '#1E2228',
    quiet: '#5B6470',
    border: '#E4DED3',
  },
  sepia: {
    bg: '#F4ECD8',
    bar: '#EAE0C8',
    text: '#2B2118',
    quiet: '#5A4A3A',
    border: '#D5C8AD',
  },
  dark: {
    bg: '#121417',
    bar: '#181B1F',
    text: '#E7E3DA',
    quiet: '#A3ACB7',
    border: '#2C3137',
  },
} as const;

const MIN_RIGHT_PANEL_WIDTH = 360;
const DEFAULT_RIGHT_PANEL_WIDTH = 384;
const MAX_RIGHT_PANEL_WIDTH = 680;
const MIN_CENTER_READER_WIDTH = 440;
const RIGHT_PANEL_WIDTH_STORAGE_KEY = 'ancora_right_panel_width_v1';

function readSavedRightPanelWidth(): number | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(RIGHT_PANEL_WIDTH_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    if (
      Number.isFinite(parsed) &&
      parsed >= MIN_RIGHT_PANEL_WIDTH &&
      parsed <= MAX_RIGHT_PANEL_WIDTH
    ) {
      return parsed;
    }
  } catch {
    // Ignora errori storage
  }
  return null;
}

function saveRightPanelWidth(width: number | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (width === null) {
      window.localStorage.removeItem(RIGHT_PANEL_WIDTH_STORAGE_KEY);
    } else {
      window.localStorage.setItem(RIGHT_PANEL_WIDTH_STORAGE_KEY, String(Math.round(width)));
    }
  } catch {
    // Ignora errori quota storage
  }
}

function getRightPanelMaxWidth(viewportWidth: number, isLeftPanelOpen: boolean): number {
  const leftWidth = isLeftPanelOpen ? 264 : 0;
  return Math.min(
    MAX_RIGHT_PANEL_WIDTH,
    Math.max(MIN_RIGHT_PANEL_WIDTH, viewportWidth - leftWidth - MIN_CENTER_READER_WIDTH)
  );
}

function clampRightPanelWidth(
  rawWidth: number,
  viewportWidth: number,
  isLeftPanelOpen: boolean
): number {
  const maxWidth = getRightPanelMaxWidth(viewportWidth, isLeftPanelOpen);
  return Math.min(maxWidth, Math.max(MIN_RIGHT_PANEL_WIDTH, Math.round(rawWidth)));
}

function getOnlyActiveStorageKey(projectId: string): string {
  return `ancora_project_only_active_ai_${projectId}`;
}

function readFollowActiveSourcePref(projectId: string): boolean {
  if (!projectId || typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(getOnlyActiveStorageKey(projectId)) === '1';
  } catch {
    return false;
  }
}

function writeFollowActiveSourcePref(projectId: string, enabled: boolean): void {
  if (!projectId || typeof window === 'undefined') {
    return;
  }
  try {
    if (enabled) {
      window.localStorage.setItem(getOnlyActiveStorageKey(projectId), '1');
    } else {
      window.localStorage.removeItem(getOnlyActiveStorageKey(projectId));
    }
  } catch {
    // Ignora errori quota storage
  }
}

export function resolveActiveTocIndex(params: {
  renderKind: 'pdf' | 'ebook' | 'media';
  toc: ReadonlyArray<TocItem>;
  mediaChapters: ReadonlyArray<Pick<MediaChapterDto, 'startMs'>>;
  currentPdfPage: number;
  currentEbookSection: number;
  currentMediaSeconds: number;
}): number {
  if (params.renderKind === 'media') {
    const curMs = Math.max(0, params.currentMediaSeconds) * 1000;
    let bestIdx = -1;
    let bestVal = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < params.mediaChapters.length; i++) {
      const start = params.mediaChapters[i]?.startMs;
      if (typeof start === 'number' && start <= curMs && start >= bestVal) {
        bestVal = start;
        bestIdx = i;
      }
    }
    return bestIdx;
  }
  if (params.renderKind === 'pdf') {
    let bestIdx = -1;
    let bestVal = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < params.toc.length; i++) {
      const p = params.toc[i]?.pageNumber;
      if (typeof p === 'number' && p <= params.currentPdfPage && p >= bestVal) {
        bestVal = p;
        bestIdx = i;
      }
    }
    return bestIdx;
  }
  let bestIdx = -1;
  let bestVal = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < params.toc.length; i++) {
    const s = params.toc[i]?.sectionIndex;
    if (typeof s === 'number' && s <= params.currentEbookSection && s >= bestVal) {
      bestVal = s;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function formatCompactQuoteLocation(locator: HighlightLocator): string | undefined {
  if (locator.kind === 'pdf') {
    return `p. ${locator.page}`;
  }
  if (locator.kind === 'ebook') {
    if (typeof locator.chapterTitle === 'string' && locator.chapterTitle.trim()) {
      const clean = locator.chapterTitle.trim();
      return clean.length > 28 ? `${clean.slice(0, 27)}…` : clean;
    }
    if (typeof locator.section === 'number') {
      return `§ ${locator.section + 1}`;
    }
    return undefined;
  }
  if (locator.kind === 'media') {
    return formatTimestampMs(locator.start_ms);
  }
  return undefined;
}

export function ReaderPage() {
  const { id: routeDocId = '', projectId = '' } = useParams();
  const isProjectMode = Boolean(projectId);
  const [searchParams, setSearchParams] = useSearchParams();
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;
  const { t, locale } = useI18n();
  const { resolvedTheme } = useTheme();
  const { user, isOfflineSession } = useAuth();
  const queryClient = useQueryClient();

  const mobileSearchInputId = useId();
  const desktopSearchInputId = useId();
  const projectSourcesFilterId = useId();
  const pageJumpId = useId();
  const projectPopoverDescId = useId();

  const pdfRef = useRef<PdfReaderHandle | null>(null);
  const ebookRef = useRef<EbookReaderHandle | null>(null);
  const mediaRef = useRef<MediaReaderHandle | null>(null);
  const readerMainRef = useRef<HTMLElement | null>(null);
  const rightPanelAsideRef = useRef<HTMLElement | null>(null);
  const rightPanelResizeDragRef = useRef<{
    startX: number;
    startWidth: number;
    latestWidth: number;
    onMove: (ev: PointerEvent) => void;
    onUp: () => void;
  } | null>(null);
  const desktopSearchInputRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const desktopTocListRef = useRef<HTMLDivElement | null>(null);
  const mobileTocListRef = useRef<HTMLDivElement | null>(null);
  const aaPopoverRef = useRef<HTMLElement | null>(null);
  const aaToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const projectMetaPopoverRef = useRef<HTMLElement | null>(null);
  const projectMetaBtnRef = useRef<HTMLButtonElement | null>(null);
  const projectTitleInputRef = useRef<HTMLInputElement | null>(null);
  const projectMutationSeqRef = useRef<number>(0);
  const projectNotebookSeqRef = useRef<number>(0);
  const mediaChapterTextRef = useRef<string>('');
  const pendingSaveRef = useRef<{ locator: ReadingLocator; progress: number } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mobileZoomTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledDeepLinkHighlightRef = useRef<string | null>(null);
  const pendingCrossSourceJumpRef = useRef<PendingCrossSourceJump | null>(null);
  const prevActiveDocIdRef = useRef<string>('');
  const userChoseFitModeRef = useRef(false);
  const userHasMovedRef = useRef(false);

  const [project, setProject] = useState<ProjectItem | null>(null);
  const [projectNotebook, setProjectNotebook] = useState<ProjectNotebookDto>({
    projectId: projectId || '',
    highlights: [],
    cards: [],
    notes: [],
  });
  const [activeProjectDocId, setActiveProjectDocId] = useState<string>('');
  const [sourceLoading, setSourceLoading] = useState<boolean>(false);
  const [leftColumnTab, setLeftColumnTab] = useState<'sources' | 'toc'>('sources');
  const [projectSourceFilterQuery, setProjectSourceFilterQuery] = useState<string>('');
  const [onlyReadyTranscriptSources, setOnlyReadyTranscriptSources] = useState<boolean>(false);
  const [followActiveSource, setFollowActiveSource] = useState<boolean>(false);
  const followActiveSourceRef = useRef<boolean>(false);
  followActiveSourceRef.current = followActiveSource;
  const [sourcesModalOpen, setSourcesModalOpen] = useState<boolean>(false);
  const [batchSubtitlesOpen, setBatchSubtitlesOpen] = useState<boolean>(false);
  const [editingProjectTitle, setEditingProjectTitle] = useState<boolean>(false);
  const [projectTitleDraft, setProjectTitleDraft] = useState<string>('');
  const [projectMetaOpen, setProjectMetaOpen] = useState<boolean>(false);
  const [projectDescDraft, setProjectDescDraft] = useState<string>('');
  const [savingProjectMeta, setSavingProjectMeta] = useState<boolean>(false);

  const id = isProjectMode ? activeProjectDocId : routeDocId;
  const activeDocIdRef = useRef<string>('');
  activeDocIdRef.current = id;

  const [doc, setDoc] = useState<DocumentItem | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [contentSizeBytes, setContentSizeBytes] = useState(0);
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_READER_PREFS);
  const [initialLocator, setInitialLocator] = useState<ReadingLocator | null>(null);
  const [progress, setProgress] = useState(0);
  const [locationLabel, setLocationLabel] = useState('');
  const [currentPdfPage, setCurrentPdfPage] = useState(1);
  const [pdfTotalPages, setPdfTotalPages] = useState(0);
  const [currentEbookSection, setCurrentEbookSection] = useState(0);
  const [currentEbookCfi, setCurrentEbookCfi] = useState('');
  const [currentMediaSeconds, setCurrentMediaSeconds] = useState(0);
  const [resolvedMediaDurationMs, setResolvedMediaDurationMs] = useState(0);
  const [readerReadyTick, setReaderReadyTick] = useState(0);
  const [pageJumpValue, setPageJumpValue] = useState('1');
  const [zoomScale, setZoomScale] = useState(1);
  const [pdfFitMode, setPdfFitMode] = useState<PdfFitMode>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'fit-page' : 'fit-width'
  );
  const [handMode, setHandMode] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [mobileZoomPillVisible, setMobileZoomPillVisible] = useState(false);

  const [toc, setToc] = useState<TocItem[]>([]);
  const [mediaChapters, setMediaChapters] = useState<MediaChapterDto[]>([]);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [ocrBannerDismissedForDocId, setOcrBannerDismissedForDocId] = useState<string | null>(null);
  const [ocrStarting, setOcrStarting] = useState(false);
  const [ocrCancelling, setOcrCancelling] = useState(false);
  const [ocrErrorMessage, setOcrErrorMessage] = useState<string | null>(null);
  const [ocrRefreshReady, setOcrRefreshReady] = useState(false);
  const [readerOcrLang, setReaderOcrLang] = useState<OcrLanguageCode>(() =>
    readLastOcrLanguage(locale)
  );
  const readerOcrLangTouchedRef = useRef(false);
  const [pdfReloadSeq, setPdfReloadSeq] = useState(0);

  // Stato mobile sheets (< 1024 px) e popover/colonne desktop (>= 1024 px, ADR 0002 / F-100 / ADR 0003)
  const [isThreeColumnDesktop, setIsThreeColumnDesktop] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024
  );
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [leftPanelOpen, setLeftPanelOpen] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      (isProjectMode ? window.innerWidth >= 1024 : window.innerWidth >= 1200)
  );
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024
  );
  const [rightPanelWidthPx, setRightPanelWidthPx] = useState<number | null>(() =>
    readSavedRightPanelWidth()
  );
  const [isResizingRightPanel, setIsResizingRightPanel] = useState<boolean>(false);
  const [rightPanelExpanded, setRightPanelExpanded] = useState<boolean>(false);
  const [rightPanelTab, setRightPanelTab] = useState<WorkspaceRightTab>('ai');
  const [externalRangePreset, setExternalRangePreset] = useState<ExternalRangePreset | null>(null);

  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [colorFilter, setColorFilter] = useState<HighlightColor | 'all'>('all');

  const [highlights, setHighlights] = useState<HighlightItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [cards, setCards] = useState<CardItem[]>([]);

  const [pendingSelection, setPendingSelection] = useState<{
    quote: string;
    locator: HighlightLocator;
    anchorRect?: SelectionAnchorRect;
  } | null>(null);
  const [editingHighlight, setEditingHighlight] = useState<HighlightItem | null>(null);
  const [editingHighlightRect, setEditingHighlightRect] = useState<SelectionAnchorRect | null>(null);

  const [mobileAiSheetOpen, setMobileAiSheetOpen] = useState(false);
  const [aiSelectionContext, setAiSelectionContext] = useState<TutorQuoteAttachment | null>(null);
  const [aiInitialAction, setAiInitialAction] = useState<
    'explain' | 'suggest_cards' | 'chapter_summary' | null
  >(null);
  const [aiActionTriggerId, setAiActionTriggerId] = useState(0);
  const [snipMode, setSnipMode] = useState(false);
  const [activeSnip, setActiveSnip] = useState<VisualSnipCapture | null>(null);
  const [editingSnipRect, setEditingSnipRect] = useState<{
    pageNumber: number;
    rect: [number, number, number, number];
  } | null>(null);
  const [feynmanVeilRequested, setFeynmanVeilRequested] = useState(false);
  const [citationSpotlightLabel, setCitationSpotlightLabel] = useState<string | null>(null);
  const citationSpotlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [readerActionToast, setReaderActionToast] = useState<{
    message: string;
    openNotebook?: 'highlights' | 'cards' | 'notes';
  } | null>(null);
  const readerActionToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notebookRevealSignal, setNotebookRevealSignal] = useState<{
    token: number;
    target: 'highlights' | 'cards' | 'notes';
  } | null>(null);
  const [aiKeys, setAiKeys] = useState<AiKeysListDto | null>(null);
  const [userTranslateTo, setUserTranslateTo] = useState<string>(locale);
  const [userAiResponseLang, setUserAiResponseLang] = useState<string>('ui');

  const [pdfSearchQuery, setPdfSearchQuery] = useState('');
  const [pdfMatches, setPdfMatches] = useState<PdfSearchMatch[]>([]);
  const [pdfSearching, setPdfSearching] = useState(false);
  const [pdfSearchRan, setPdfSearchRan] = useState(false);

  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState(false);
  const [networkOffline, setNetworkOffline] = useState<boolean>(() => isOfflineNow());
  const [localBlob, setLocalBlob] = useState<Blob | null>(null);
  const [localMediaVariant, setLocalMediaVariant] = useState<'audio' | 'low' | null>(null);
  const [localTranscript, setLocalTranscript] = useState<LocalOfflineTranscriptData | null>(null);
  const [offlineEvictedNotice, setOfflineEvictedNotice] = useState(false);
  const [offlineUnavailableNotice, setOfflineUnavailableNotice] = useState(false);
  const [offlineProjectBlocked, setOfflineProjectBlocked] = useState(false);
  const [offlineFallbackDocs, setOfflineFallbackDocs] = useState<
    Array<{ documentId: string; title: string }>
  >([]);
  const [readerOfflineRecord, setReaderOfflineRecord] = useState<{
    status: string;
    sizeBytes: number;
    sizeLabel: string;
    mediaVariant: 'audio' | 'low' | null;
  } | null>(null);
  const [readerOfflineProgress, setReaderOfflineProgress] = useState<number | null>(null);
  const [readerOfflineRemoving, setReaderOfflineRemoving] = useState(false);
  const offlineToggleBtnRef = useRef<HTMLButtonElement | null>(null);

  const isOffline = networkOffline || isOfflineSession;
  const userId = user?.id ?? '';

  const openSessionCounterRef = useRef(0);
  const projectNotebookRef = useRef(projectNotebook);
  projectNotebookRef.current = projectNotebook;
  const [openingRecallState, setOpeningRecallState] = useState<{
    recall: ReaderRecallSnippet | null;
    reveal: boolean;
  }>({ recall: null, reveal: false });

  // Prepara e blocca una sola «Ancora di memoria» passiva per ogni apertura del documento (rivelata oltre 200 ms, zero rete)
  useEffect(() => {
    let cancelled = false;
    openSessionCounterRef.current += 1;
    const seedOffset = openSessionCounterRef.current;
    const effectiveLocale: 'it' | 'en' = locale === 'en' ? 'en' : 'it';
    const badgeLabels = {
      card: t('reader.recallBadgeCard'),
      note: t('reader.recallBadgeNote'),
      highlight: t('reader.recallBadgeHighlight'),
      tip: t('reader.recallBadgeTip'),
    };
    setOpeningRecallState({ recall: null, reveal: false });

    let localStudy: {
      cards: CardItem[];
      notes: NoteItem[];
      highlights: HighlightItem[];
    } | null = null;

    if (userId && id) {
      void peekLocalBookStudyItems(userId, id).then((res) => {
        if (!cancelled) {
          localStudy = res;
        }
      });
    }

    const timer = setTimeout(() => {
      if (cancelled) {
        return;
      }
      const nb = projectNotebookRef.current;
      const cardsPool =
        localStudy && localStudy.cards.length > 0
          ? localStudy.cards
          : id
            ? nb.cards.filter((c) => c.documentId === id)
            : [];
      const notesPool = localStudy ? localStudy.notes : [];
      const highlightsPool =
        localStudy && localStudy.highlights.length > 0
          ? localStudy.highlights
          : id
            ? nb.highlights.filter((h) => h.documentId === id)
            : [];
      const recall = pickReaderOpeningRecall({
        cards: cardsPool,
        notes: notesPool,
        highlights: highlightsPool,
        locale: effectiveLocale,
        badgeLabels,
        seedKey: id || projectId || 'reader',
        seedOffset,
      });
      setOpeningRecallState({ recall, reveal: true });
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, locale, projectId, t, userId]);

  const loadingPageLabelTemplate = useCallback(
    (page: number) => t('reader.loadingPagePill', { page: String(page) }),
    [t]
  );

  // F-160..F-163: stato Modalità Esame del progetto (via GET /exams per zero 404/402 in console)
  const projectExamsQuery = useQuery({
    queryKey: EXAMS_QUERY_KEY,
    queryFn: async () => {
      try {
        return await fetchExamsApi();
      } catch {
        return [];
      }
    },
    enabled: isProjectMode && Boolean(projectId) && !isOffline,
    retry: false,
  });

  const activeProjectExam = useMemo(
    () => (projectExamsQuery.data ?? []).find((e) => e.projectId === projectId) ?? null,
    [projectExamsQuery.data, projectId]
  );

  const projectExamOverviewQuery = useQuery({
    queryKey: examOverviewQueryKey(projectId),
    queryFn: async () => {
      try {
        return await fetchExamOverviewApi(projectId);
      } catch {
        return null;
      }
    },
    enabled:
      isProjectMode &&
      Boolean(projectId) &&
      user?.plan === 'pro' &&
      Boolean(activeProjectExam) &&
      !isOffline,
    retry: false,
  });

  const handleTocReadyForDoc = useCallback(
    (targetDocId: string, targetRenderKind: string, items: TocItem[]) => {
      if (targetDocId === activeDocIdRef.current) {
        setToc(items);
      }
      if (userId && (targetRenderKind === 'pdf' || targetRenderKind === 'ebook')) {
        void syncDocumentToc(userId, targetDocId, targetRenderKind, items).then((updated) => {
          if (updated && isProjectMode && projectId) {
            void queryClient.invalidateQueries({ queryKey: examOverviewQueryKey(projectId) });
          }
        });
      }
    },
    [isProjectMode, projectId, queryClient, userId]
  );

  // F-163 / B5 / I8: abbina il termometro solo alla prima voce dell'Indice per chiave (PDF/ebook)
  const tocMasteryByIndex = useMemo(() => {
    const map = new Map<number, ChapterMasteryDto>();
    if (!isProjectMode || user?.plan !== 'pro' || !doc || doc.renderKind === 'media') {
      return map;
    }
    const srcOverview = projectExamOverviewQuery.data?.sources.find(
      (s) => s.documentId === doc.id
    );
    if (!srcOverview || srcOverview.chapters.length === 0) {
      return map;
    }
    if (doc.renderKind === 'pdf') {
      const byPage = new Map<number, ChapterMasteryDto>();
      for (const ch of srcOverview.chapters) {
        if (typeof ch.pageNumber === 'number' && !byPage.has(ch.pageNumber)) {
          byPage.set(ch.pageNumber, ch);
        }
      }
      const seenPages = new Set<number>();
      toc.forEach((item, idx) => {
        if (typeof item.pageNumber === 'number' && !seenPages.has(item.pageNumber)) {
          seenPages.add(item.pageNumber);
          const matched = byPage.get(item.pageNumber);
          if (matched && matched.totalCards > 0 && matched.level !== 'EMPTY') {
            map.set(idx, matched);
          }
        }
      });
    } else if (doc.renderKind === 'ebook') {
      const bySection = new Map<number, ChapterMasteryDto>();
      for (const ch of srcOverview.chapters) {
        if (typeof ch.sectionIndex === 'number' && !bySection.has(ch.sectionIndex)) {
          bySection.set(ch.sectionIndex, ch);
        }
      }
      const seenSections = new Set<number>();
      toc.forEach((item, idx) => {
        if (typeof item.sectionIndex === 'number' && !seenSections.has(item.sectionIndex)) {
          seenSections.add(item.sectionIndex);
          const matched = bySection.get(item.sectionIndex);
          if (matched && matched.totalCards > 0 && matched.level !== 'EMPTY') {
            map.set(idx, matched);
          }
        }
      });
    }
    return map;
  }, [doc, isProjectMode, projectExamOverviewQuery.data, toc, user?.plan]);

  useEffect(() => {
    const onOnline = () => setNetworkOffline(false);
    const onOffline = () => setNetworkOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // F-140: stato download offline sul lettore singolo (caricamento dinamico per NF-20)
  useEffect(() => {
    if (!userId || !doc?.id || isProjectMode || doc.status !== 'ready') {
      setReaderOfflineRecord(null);
      setReaderOfflineProgress(null);
      return;
    }
    const targetDocId = doc.id;
    let cancelled = false;
    let unsub: (() => void) | undefined;

    const syncOfflineStatus = async () => {
      try {
        const mod = await import('../lib/offlineContentStore');
        const active = mod.getActiveDownloadProgress(userId, targetDocId);
        const stored = await mod.getOfflineDocument(userId, targetDocId);
        if (cancelled) {
          return;
        }
        setReaderOfflineProgress(active ? active.percent : null);
        setReaderOfflineRecord(
          stored
            ? {
                status: stored.status,
                sizeBytes: stored.sizeBytes,
                sizeLabel: mod.formatOfflineBytes(stored.sizeBytes),
                mediaVariant: stored.mediaVariant,
              }
            : null
        );
        if (!unsub) {
          unsub = mod.subscribeToOfflineStore(() => {
            void syncOfflineStatus();
          });
        }
      } catch {
        // Ignora errori storage locale
      }
    };

    void syncOfflineStatus();
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [doc?.id, doc?.status, isProjectMode, userId]);

  const isDocYouTube =
    doc?.mediaSource === 'youtube' || doc?.originalFormat?.toLowerCase() === 'youtube';
  const isReaderOfflineReady = readerOfflineRecord?.status === 'ready';
  const isReaderOfflineDownloading = readerOfflineProgress !== null;
  const canShowReaderOfflineBtn =
    Boolean(
      userId && !user?.isGuest && doc && !isProjectMode && doc.status === 'ready' && !isDocYouTube
    ) && (isReaderOfflineReady || isReaderOfflineDownloading || !isOffline);

  const handleReaderOfflineHeaderAction = useCallback(async () => {
    if (!userId || !doc || isProjectMode || doc.status !== 'ready' || isDocYouTube) {
      return;
    }
    if (isReaderOfflineDownloading) {
      const mod = await import('../lib/offlineContentStore');
      mod.cancelOfflineDownload(userId, doc.id);
      return;
    }
    if (isReaderOfflineReady) {
      setSettingsOpen((v) => {
        if (!v) {
          setPendingSelection(null);
          setEditingHighlight(null);
          setEditingHighlightRect(null);
        }
        return !v;
      });
      return;
    }
    if (isOffline) {
      return;
    }
    try {
      const mod = await import('../lib/offlineContentStore');
      await mod.downloadDocumentOffline(userId, doc, {
        mediaVariant: doc.renderKind === 'media' ? 'audio' : undefined,
      });
    } catch {
      // Gestito tramite stato dello store locale (es. annullamento / rete)
    }
  }, [
    doc,
    isDocYouTube,
    isOffline,
    isProjectMode,
    isReaderOfflineDownloading,
    isReaderOfflineReady,
    userId,
  ]);

  const handleReaderOfflineRemove = useCallback(async () => {
    if (!userId || !doc || isOffline || readerOfflineRemoving) {
      return;
    }
    setReaderOfflineRemoving(true);
    try {
      const mod = await import('../lib/offlineContentStore');
      await mod.removeOfflineDocument(userId, doc.id);
    } finally {
      setReaderOfflineRemoving(false);
    }
  }, [doc, isOffline, readerOfflineRemoving, userId]);

  const mutateProjectNotebook = useCallback(
    (updater: (prev: ProjectNotebookDto) => ProjectNotebookDto) => {
      projectNotebookSeqRef.current += 1;
      setProjectNotebook(updater);
    },
    []
  );

  const refreshProjectNotebook = useCallback(async () => {
    if (!projectId) {
      return;
    }
    try {
      if (userId) {
        const flushed = await ensureOutboxFlushed(userId);
        if (!flushed) {
          return;
        }
      }
      const seq = ++projectNotebookSeqRef.current;
      const nb = await fetchProjectNotebookApi(projectId);
      if (projectNotebookSeqRef.current === seq) {
        setProjectNotebook(nb);
      }
    } catch {
      // Mantiene stato corrente del quaderno progetto
    }
  }, [projectId, userId]);

  const refreshAnnotations = useCallback(
    async (immediateSecondary = false) => {
      if (!id || !userId) {
        if (!id) {
          setHighlights([]);
          setNotes([]);
          setCards([]);
        }
        return;
      }
      const hlList = await loadHighlightsOfflineFirst(userId, id);
      setHighlights(hlList);

      const loadNotesAndCards = async () => {
        const [noteList, cardList] = await Promise.all([
          loadNotesOfflineFirst(userId, id),
          loadCardsOfflineFirst(userId, id),
        ]);
        setNotes(noteList);
        setCards(cardList);
        if (isProjectMode) {
          void refreshProjectNotebook();
        }
      };

      if (immediateSecondary) {
        await loadNotesAndCards();
        return undefined;
      }
      const timer = setTimeout(() => {
        void loadNotesAndCards();
      }, 120);
      return () => clearTimeout(timer);
    },
    [id, isProjectMode, refreshProjectNotebook, userId]
  );

  useEffect(() => {
    if (loading) {
      return;
    }
    let cleanupTimer: (() => void) | undefined;
    void refreshAnnotations(false).then((fn) => {
      cleanupTimer = fn;
    });
    const unsub = subscribeToAnnotationSync(() => {
      void refreshAnnotations(true);
    });
    return () => {
      cleanupTimer?.();
      unsub();
    };
  }, [loading, refreshAnnotations]);

  useEffect(() => {
    const onResize = () => {
      const nextWidth = window.innerWidth;
      setViewportWidth(nextWidth);
      setIsThreeColumnDesktop(nextWidth >= 1024);
      if (nextWidth < 1024) {
        setRightPanelExpanded(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isRightPanelVisibleDesktop = isThreeColumnDesktop && rightPanelOpen && !focusMode;
  const isRightPanelExpandedActive = isRightPanelVisibleDesktop && rightPanelExpanded;
  const rightPanelMaxWidth = getRightPanelMaxWidth(viewportWidth, leftPanelOpen);
  const effectiveRightPanelWidth =
    rightPanelWidthPx !== null
      ? clampRightPanelWidth(rightPanelWidthPx, viewportWidth, leftPanelOpen)
      : DEFAULT_RIGHT_PANEL_WIDTH;

  useEffect(() => {
    const mainEl = readerMainRef.current as (HTMLElement & { inert?: boolean }) | null;
    if (!mainEl) {
      return;
    }
    mainEl.inert = isRightPanelExpandedActive;
  }, [isRightPanelExpandedActive]);

  const finishRightPanelResizeDrag = useCallback((commit: boolean) => {
    const active = rightPanelResizeDragRef.current;
    if (!active) {
      return;
    }
    rightPanelResizeDragRef.current = null;
    window.removeEventListener('pointermove', active.onMove);
    window.removeEventListener('pointerup', active.onUp);
    window.removeEventListener('pointercancel', active.onUp);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    setIsResizingRightPanel(false);
    if (commit) {
      saveRightPanelWidth(active.latestWidth);
    }
  }, []);

  useEffect(() => {
    return () => {
      finishRightPanelResizeDrag(false);
    };
  }, [finishRightPanelResizeDrag]);

  const handleRightPanelResizerPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) {
        return;
      }
      if (!Number.isFinite(e.clientX)) {
        return;
      }
      e.preventDefault();
      finishRightPanelResizeDrag(false);
      const startWidth =
        rightPanelAsideRef.current?.getBoundingClientRect().width || effectiveRightPanelWidth;
      const startX = e.clientX;
      const onMove = (ev: PointerEvent) => {
        if (!Number.isFinite(ev.clientX)) {
          return;
        }
        const drag = rightPanelResizeDragRef.current;
        if (!drag) {
          return;
        }
        const delta = drag.startX - ev.clientX;
        const clamped = clampRightPanelWidth(
          drag.startWidth + delta,
          window.innerWidth,
          leftPanelOpen
        );
        drag.latestWidth = clamped;
        setRightPanelWidthPx(clamped);
      };
      const onUp = () => {
        finishRightPanelResizeDrag(true);
      };
      rightPanelResizeDragRef.current = {
        startX,
        startWidth,
        latestWidth: clampRightPanelWidth(startWidth, window.innerWidth, leftPanelOpen),
        onMove,
        onUp,
      };
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      setIsResizingRightPanel(true);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [effectiveRightPanelWidth, finishRightPanelResizeDrag, leftPanelOpen]
  );

  const handleResetRightPanelWidth = useCallback(() => {
    setRightPanelWidthPx(null);
    saveRightPanelWidth(null);
  }, []);

  const handleRightPanelResizerKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = clampRightPanelWidth(
          effectiveRightPanelWidth + 24,
          viewportWidth,
          leftPanelOpen
        );
        setRightPanelWidthPx(next);
        saveRightPanelWidth(next);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const next = clampRightPanelWidth(
          effectiveRightPanelWidth - 24,
          viewportWidth,
          leftPanelOpen
        );
        setRightPanelWidthPx(next);
        saveRightPanelWidth(next);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setRightPanelWidthPx(MIN_RIGHT_PANEL_WIDTH);
        saveRightPanelWidth(MIN_RIGHT_PANEL_WIDTH);
      } else if (e.key === 'End') {
        e.preventDefault();
        setRightPanelWidthPx(rightPanelMaxWidth);
        saveRightPanelWidth(rightPanelMaxWidth);
      } else if (e.key === 'Enter' || e.key === '0') {
        e.preventDefault();
        handleResetRightPanelWidth();
      }
    },
    [
      effectiveRightPanelWidth,
      handleResetRightPanelWidth,
      leftPanelOpen,
      rightPanelMaxWidth,
      viewportWidth,
    ]
  );

  const setFollowActiveSourceAndPersist = useCallback(
    (next: boolean) => {
      followActiveSourceRef.current = next;
      setFollowActiveSource(next);
      if (projectId) {
        writeFollowActiveSourcePref(projectId, next);
      }
    },
    [projectId]
  );

  const reconcileFollowActiveSource = useCallback(
    (projData: ProjectItem, activeDocId: string) => {
      const savedPref = readFollowActiveSourcePref(projData.id);
      if (!savedPref) {
        followActiveSourceRef.current = false;
        setFollowActiveSource(false);
        return;
      }
      if (projData.sources.length <= 1) {
        setFollowActiveSourceAndPersist(false);
        return;
      }
      const activeSrc = projData.sources.find((s) => s.documentId === activeDocId);
      const matchesExclusiveActive = Boolean(
        activeSrc && activeSrc.aiEnabled && projData.aiEnabledCount === 1
      );
      if (matchesExclusiveActive) {
        followActiveSourceRef.current = true;
        setFollowActiveSource(true);
      } else {
        setFollowActiveSourceAndPersist(false);
      }
    },
    [setFollowActiveSourceAndPersist]
  );

  // Blocca lo scroll esterno di html/body mentre si è nel lettore (zero doppio slide su mobile)
  useEffect(() => {
    const shouldLock = !loading && !fatalError;
    if (!shouldLock || typeof document === 'undefined') {
      return;
    }
    document.documentElement.classList.add('ancora-reader-lock');
    document.body.classList.add('ancora-reader-lock');
    return () => {
      document.documentElement.classList.remove('ancora-reader-lock');
      document.body.classList.remove('ancora-reader-lock');
    };
  }, [fatalError, loading]);

  // Ripristina o imposta il default intelligente di fitMode / zoom per il PDF corrente
  useEffect(() => {
    if (!id) {
      return;
    }
    const defaultFit: PdfFitMode =
      isThreeColumnDesktop && prefs.pdfLayout === 'paginated' ? 'fit-page' : 'fit-width';
    try {
      const raw = window.localStorage.getItem(`ancora.pdf.view.${id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { fitMode?: string; zoomScale?: number };
        const savedFit: PdfFitMode =
          parsed.fitMode === 'fit-page' || parsed.fitMode === 'fit-width'
            ? parsed.fitMode
            : defaultFit;
        const savedZoom =
          typeof parsed.zoomScale === 'number' && Number.isFinite(parsed.zoomScale)
            ? Math.min(3.5, Math.max(0.5, parsed.zoomScale))
            : 1;
        userChoseFitModeRef.current = true;
        setPdfFitMode(savedFit);
        setZoomScale(savedZoom);
        return;
      }
    } catch {
      // Ignora errori storage
    }
    userChoseFitModeRef.current = false;
    setPdfFitMode(defaultFit);
    setZoomScale(1);
  }, [id, isThreeColumnDesktop, prefs.pdfLayout]);

  useEffect(() => {
    return () => {
      if (mobileZoomTimerRef.current) {
        clearTimeout(mobileZoomTimerRef.current);
      }
    };
  }, []);

  // Pre-carica il chunk del Quaderno/Studio su mobile dopo la prima pagina così resta usabile anche offline (NF-25) senza competere con NF-26
  useEffect(() => {
    if (loading || isThreeColumnDesktop || readerReadyTick === 0) {
      return;
    }
    void import('../readers/StudioWorkspacePanel').catch(() => {});
  }, [isThreeColumnDesktop, loading, readerReadyTick]);

  const persistPdfView = useCallback(
    (nextFit: PdfFitMode, nextZoom: number) => {
      if (!id || typeof window === 'undefined') {
        return;
      }
      try {
        window.localStorage.setItem(
          `ancora.pdf.view.${id}`,
          JSON.stringify({ fitMode: nextFit, zoomScale: Number(nextZoom.toFixed(2)) })
        );
      } catch {
        // Ignora errori quota storage
      }
    },
    [id]
  );

  const flashMobileZoomPill = useCallback(() => {
    if (isThreeColumnDesktop) {
      return;
    }
    setMobileZoomPillVisible(true);
    if (mobileZoomTimerRef.current) {
      clearTimeout(mobileZoomTimerRef.current);
    }
    mobileZoomTimerRef.current = setTimeout(() => {
      mobileZoomTimerRef.current = null;
      setMobileZoomPillVisible(false);
    }, 2800);
  }, [isThreeColumnDesktop]);

  const handleSetPdfFitMode = useCallback(
    (nextFit: PdfFitMode) => {
      setRightPanelExpanded(false);
      userChoseFitModeRef.current = true;
      setPdfFitMode(nextFit);
      setZoomScale(1);
      persistPdfView(nextFit, 1);
    },
    [persistPdfView]
  );

  const handleSetZoomScale = useCallback(
    (nextScale: number, showMobileFeedback = false) => {
      setRightPanelExpanded(false);
      const clamped = Math.min(3.5, Math.max(0.5, Number(nextScale.toFixed(2))));
      setZoomScale(clamped);
      persistPdfView(pdfFitMode, clamped);
      if (showMobileFeedback) {
        flashMobileZoomPill();
      }
    },
    [flashMobileZoomPill, pdfFitMode, persistPdfView]
  );

  // Chiude il popover leggero Aa su desktop cliccando ovunque fuori dal popover stesso
  useEffect(() => {
    if (!settingsOpen || !isThreeColumnDesktop) {
      return;
    }
    const onPointerDownOutside = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) {
        return;
      }
      if (
        aaPopoverRef.current?.contains(target) ||
        aaToggleBtnRef.current?.contains(target) ||
        offlineToggleBtnRef.current?.contains(target)
      ) {
        return;
      }
      setSettingsOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDownOutside);
    return () => document.removeEventListener('pointerdown', onPointerDownOutside);
  }, [isThreeColumnDesktop, settingsOpen]);

  // Chiude il popover leggero Dettagli Progetto cliccando fuori
  useEffect(() => {
    if (!projectMetaOpen || !isThreeColumnDesktop) {
      return;
    }
    const onPointerDownOutside = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) {
        return;
      }
      if (
        projectMetaPopoverRef.current?.contains(target) ||
        projectMetaBtnRef.current?.contains(target)
      ) {
        return;
      }
      setProjectMetaOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDownOutside);
    return () => document.removeEventListener('pointerdown', onPointerDownOutside);
  }, [isThreeColumnDesktop, projectMetaOpen]);

  const refreshAiKeys = useCallback(() => {
    if (!userId || isOffline) {
      return;
    }
    void fetchAiKeys()
      .then((res) => {
        setAiKeys(res);
      })
      .catch(() => {});
  }, [isOffline, userId]);

  useEffect(() => {
    if (!userId || isOffline) {
      return;
    }
    let cancelled = false;
    void fetchAiKeys()
      .then((res) => {
        if (!cancelled) {
          setAiKeys(res);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAiKeys((prev) => prev ?? { keys: [], defaultProvider: null, defaultModel: null });
        }
      });
    void apiFetch<{ translateTo?: string; aiResponseLanguage?: string }>('/api/v1/settings')
      .then((s) => {
        if (cancelled) {
          return;
        }
        if (s.translateTo) {
          setUserTranslateTo(s.translateTo);
        }
        if (s.aiResponseLanguage) {
          setUserAiResponseLang(s.aiResponseLanguage);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOffline, userId]);

  const flushPendingPosition = useCallback(
    (docId: string) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const pending = pendingSaveRef.current;
      if (!pending || !docId) {
        return;
      }
      pendingSaveRef.current = null;
      const savePromise = userId
        ? saveReadingPositionOfflineFirst({
            userId,
            documentId: docId,
            locator: pending.locator,
            progress: pending.progress,
          })
        : saveReadingPosition(docId, pending.locator, pending.progress);
      void savePromise
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
          void queryClient.invalidateQueries({ queryKey: ['document', docId] });
        })
        .catch(() => {});
    },
    [queryClient, userId]
  );

  const schedulePositionSave = useCallback(
    (locator: ReadingLocator, nextProgress: number) => {
      userHasMovedRef.current = true;
      pendingSaveRef.current = { locator, progress: nextProgress };
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        flushPendingPosition(id);
      }, 450);
    },
    [id, flushPendingPosition]
  );

  const applyResolvedSource = useCallback(
    (
      targetDocId: string,
      docData: DocumentItem,
      posData: { locator: ReadingLocator | null; progress: number },
      nextSignedUrl: string | null,
      nextSizeBytes: number,
      nextLocalBlob: Blob | null,
      nextLocalVariant: 'audio' | 'low' | null,
      nextLocalTranscript: LocalOfflineTranscriptData | null
    ) => {
      const pendingJump =
        pendingCrossSourceJumpRef.current?.docId === targetDocId
          ? pendingCrossSourceJumpRef.current
          : null;

      let effectiveLocator: ReadingLocator | null = posData.locator;
      if (pendingJump?.action.kind === 'citation') {
        const cit = pendingJump.action.target;
        if (cit.kind === 'page') {
          effectiveLocator = { kind: 'pdf', page: cit.page };
        } else if (cit.kind === 'section') {
          effectiveLocator = { kind: 'ebook', cfi: '', section: cit.sectionIndex };
        } else if (cit.kind === 'media') {
          effectiveLocator = { kind: 'media', start_ms: cit.seconds * 1000 };
        }
      } else if (pendingJump?.action.kind === 'locator') {
        const loc = pendingJump.action.locator;
        if (loc.kind === 'pdf') {
          effectiveLocator = { kind: 'pdf', page: loc.page };
        } else if (loc.kind === 'ebook') {
          effectiveLocator = { kind: 'ebook', cfi: loc.cfi, section: loc.section };
        } else if (loc.kind === 'media') {
          effectiveLocator = { kind: 'media', start_ms: loc.start_ms };
        }
      } else {
        // I5: applica deep link (?page=, ?section=, ?t=) prima del mount del lettore senza race
        const sp = searchParamsRef.current;
        const requestedDoc = sp.get('doc');
        const matchesDoc = !requestedDoc || requestedDoc === targetDocId;
        if (matchesDoc) {
          const urlPage = sp.get('page');
          const urlSection = sp.get('section');
          const urlTimeMs = sp.get('t');
          if (docData.renderKind === 'pdf' && urlPage) {
            const parsedPage = Number.parseInt(urlPage, 10);
            if (Number.isFinite(parsedPage) && parsedPage >= 1) {
              effectiveLocator = { kind: 'pdf', page: parsedPage };
            }
          } else if (docData.renderKind === 'ebook' && urlSection) {
            const parsedSection = Number.parseInt(urlSection, 10);
            if (Number.isFinite(parsedSection) && parsedSection >= 0) {
              effectiveLocator = { kind: 'ebook', cfi: '', section: parsedSection };
            }
          } else if (docData.renderKind === 'media' && urlTimeMs) {
            const parsedMs = Number.parseInt(urlTimeMs, 10);
            if (Number.isFinite(parsedMs) && parsedMs >= 0) {
              effectiveLocator = { kind: 'media', start_ms: parsedMs };
            }
          }
        }
      }

      setDoc(docData);
      setSignedUrl(nextSignedUrl);
      setLocalBlob(nextLocalBlob);
      setLocalMediaVariant(nextLocalVariant);
      setLocalTranscript(nextLocalTranscript);
      setContentSizeBytes(nextSizeBytes || docData.sizeBytes || 0);
      setInitialLocator(effectiveLocator);
      setProgress(posData.progress);
      setLocationLabel('');
      setPdfTotalPages(0);
      setToc([]);
      setMediaChapters([]);
      setResolvedMediaDurationMs(docData.durationMs ?? 0);
      if (effectiveLocator?.kind === 'pdf') {
        setCurrentPdfPage(effectiveLocator.page);
        setPageJumpValue(String(effectiveLocator.page));
      } else {
        setCurrentPdfPage(1);
        setPageJumpValue('1');
      }
      if (effectiveLocator?.kind === 'ebook') {
        setCurrentEbookCfi(effectiveLocator.cfi ?? '');
        setCurrentEbookSection(
          typeof effectiveLocator.section === 'number' ? effectiveLocator.section : 0
        );
      } else {
        setCurrentEbookCfi('');
        setCurrentEbookSection(0);
      }
      if (effectiveLocator?.kind === 'media' && typeof effectiveLocator.start_ms === 'number') {
        setCurrentMediaSeconds(Math.floor(effectiveLocator.start_ms / 1000));
      } else {
        setCurrentMediaSeconds(0);
      }
    },
    []
  );

  const applySourceDataToState = useCallback(
    async (targetDocId: string, isCancelled: () => boolean) => {
      userHasMovedRef.current = false;
      setOfflineEvictedNotice(false);
      setOfflineUnavailableNotice(false);

      // F-141: se il contenuto è già scaricato sul dispositivo, apre SUBITO dal file locale
      // senza attendere la rete; online rinfresca metadati/posizione in background solo se l'utente non si è mosso.
      if (userId) {
        try {
          const storeMod = await import('../lib/offlineContentStore');
          const resolved = await storeMod.resolveOfflineBinary(userId, targetDocId);
          if (isCancelled()) {
            return null;
          }
          if (resolved.status === 'ready') {
            const [localPos, storedTr] = await Promise.all([
              loadLocalReadingPosition(userId, targetDocId),
              resolved.record.document.renderKind === 'media'
                ? storeMod.loadOfflineTranscript(userId, targetDocId)
                : Promise.resolve(null),
            ]);
            if (isCancelled()) {
              return resolved.record.document;
            }
            const fallbackLocator =
              localPos?.locator ??
              ((resolved.record.document.readingLocator as ReadingLocator | null | undefined) ?? null);
            const fallbackProgress = localPos?.progress ?? resolved.record.document.progress ?? 0;

            applyResolvedSource(
              targetDocId,
              resolved.record.document,
              { locator: fallbackLocator, progress: fallbackProgress },
              null,
              resolved.record.sizeBytes,
              resolved.blob,
              resolved.record.mediaVariant,
              storedTr
                ? {
                    transcriptStatus: storedTr.transcriptStatus,
                    transcriptSource: storedTr.transcriptSource,
                    durationMs: storedTr.durationMs,
                    segments: storedTr.segments,
                    chapters: storedTr.chapters,
                  }
                : null
            );

            // Rinfresco leggero in background se siamo online
            if (!isOfflineNow()) {
              void Promise.all([
                fetchDocument(targetDocId).catch(() => null),
                fetchReadingPosition(targetDocId).catch(() => null),
              ]).then(([freshDoc, freshPos]) => {
                if (isCancelled()) {
                  return;
                }
                if (freshDoc) {
                  setDoc(freshDoc);
                }
                if (
                  freshPos?.locator &&
                  !userHasMovedRef.current &&
                  (!localPos?.updatedAt || (freshPos.updatedAt && freshPos.updatedAt > localPos.updatedAt))
                ) {
                  setInitialLocator(freshPos.locator);
                  setProgress(freshPos.progress);
                  if (freshPos.locator.kind === 'pdf') {
                    pdfRef.current?.goToPage(freshPos.locator.page);
                  } else if (freshPos.locator.kind === 'ebook' && freshPos.locator.cfi) {
                    ebookRef.current?.jumpToCfi(freshPos.locator.cfi);
                  } else if (freshPos.locator.kind === 'media') {
                    mediaRef.current?.seekToMs(freshPos.locator.start_ms);
                  }
                }
              });
            }
            return resolved.record.document;
          }
          if (resolved.status === 'evicted') {
            setOfflineEvictedNotice(true);
            if (isOfflineNow()) {
              setDoc(resolved.record.document);
              setLocalBlob(null);
              setSignedUrl(null);
              return null;
            }
          }
        } catch {
          // Prosegue sul flusso online standard
        }
      }

      if (isOfflineNow()) {
        setOfflineUnavailableNotice(true);
        return null;
      }

      const [docData, posData] = await Promise.all([
        fetchDocument(targetDocId),
        userId ? loadReadingPositionOfflineFirst(userId, targetDocId) : fetchReadingPosition(targetDocId),
      ]);
      const isMediaDoc = docData.renderKind === 'media';
      const isReadyForSignedUrl = docData.status === 'ready';
      const urlData =
        isMediaDoc || !isReadyForSignedUrl ? null : await fetchSignedContentUrl(targetDocId);
      if (isCancelled()) {
        return docData;
      }

      applyResolvedSource(
        targetDocId,
        docData,
        posData,
        urlData ? urlData.url : null,
        urlData?.sizeBytes || docData.sizeBytes || 0,
        null,
        null,
        null
      );
      return docData;
    },
    [applyResolvedSource, userId]
  );

  // Avvio lettore singolo (/read/:id)
  useEffect(() => {
    if (isProjectMode) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFatalError(false);
    setOfflineProjectBlocked(false);

    const prefsPromise = userId
      ? loadReaderPrefsOfflineFirst(userId)
      : fetchReaderPrefs().catch(() => ({ ...DEFAULT_READER_PREFS }));

    Promise.all([prefsPromise, applySourceDataToState(routeDocId, () => cancelled)])
      .then(([prefsData]) => {
        if (cancelled) {
          return;
        }
        setPrefs(prefsData);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setFatalError(true);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      flushPendingPosition(routeDocId);
    };
  }, [applySourceDataToState, flushPendingPosition, isProjectMode, routeDocId, userId]);

  // Avvio workspace Progetto multi-sorgente (/projects/:projectId, F-111; offline fuori ambito 14A)
  useEffect(() => {
    if (!isProjectMode || !projectId) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFatalError(false);
    setOfflineProjectBlocked(false);
    setLeftColumnTab('sources');
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      setLeftPanelOpen(true);
      setRightPanelOpen(true);
    }

    if (isOfflineNow()) {
      setOfflineProjectBlocked(true);
      if (userId) {
        void import('../lib/offlineContentStore')
          .then((mod) => mod.listOfflineDocuments(userId))
          .then((list) => {
            if (!cancelled) {
              setOfflineFallbackDocs(
                list
                  .filter((d) => d.status === 'ready')
                  .map((d) => ({ documentId: d.documentId, title: d.document.title }))
              );
            }
          })
          .catch(() => {})
          .finally(() => {
            if (!cancelled) {
              setLoading(false);
            }
          });
      } else {
        setLoading(false);
      }
      return () => {
        cancelled = true;
      };
    }

    const requestedDocParam = searchParams.get('doc');

    const loadInitialProject = async () => {
      if (userId) {
        await ensureOutboxFlushed(userId);
      }
      return Promise.all([
        fetchProjectApi(projectId),
        fetchProjectNotebookApi(projectId),
        userId ? loadReaderPrefsOfflineFirst(userId) : fetchReaderPrefs(),
      ]);
    };

    loadInitialProject()
      .then(async ([projData, nbData, prefsData]) => {
        if (cancelled) {
          return;
        }
        setProject(projData);
        mutateProjectNotebook(() => nbData);
        setPrefs(prefsData);

        const initialDocId =
          (requestedDocParam &&
          projData.sources.some((s) => s.documentId === requestedDocParam)
            ? requestedDocParam
            : null) ??
          (projData.lastActiveDocumentId &&
          projData.sources.some((s) => s.documentId === projData.lastActiveDocumentId)
            ? projData.lastActiveDocumentId
            : null) ??
          projData.sources[0]?.documentId ??
          '';

        prevActiveDocIdRef.current = initialDocId;
        setActiveProjectDocId(initialDocId);
        reconcileFollowActiveSource(projData, initialDocId);

        if (initialDocId) {
          await applySourceDataToState(initialDocId, () => cancelled);
        } else {
          setDoc(null);
          setSignedUrl(null);
          setLocalBlob(null);
        }
        if (!cancelled) {
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          if (isOfflineNow()) {
            setOfflineProjectBlocked(true);
          } else {
            setFatalError(true);
          }
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (prevActiveDocIdRef.current) {
        flushPendingPosition(prevActiveDocIdRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applySourceDataToState, flushPendingPosition, isProjectMode, projectId, userId]);

  // Cambio sorgente al centro nel Progetto senza smontare la colonna destra Studio/Tutor/Quaderno
  useEffect(() => {
    if (!isProjectMode || loading) {
      return;
    }
    if (!activeProjectDocId) {
      prevActiveDocIdRef.current = '';
      setDoc(null);
      setSignedUrl(null);
      setHighlights([]);
      setNotes([]);
      setCards([]);
      setSourceLoading(false);
      return;
    }
    if (prevActiveDocIdRef.current === activeProjectDocId && doc?.id === activeProjectDocId) {
      setSourceLoading(false);
      return;
    }
    let cancelled = false;
    prevActiveDocIdRef.current = activeProjectDocId;
    setSourceLoading(true);
    applySourceDataToState(activeProjectDocId, () => cancelled)
      .then(() => {
        if (!cancelled) {
          setSourceLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSourceLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectDocId, applySourceDataToState, doc?.id, isProjectMode, loading]);

  const handleSelectProjectSource = useCallback(
    (nextDocId: string) => {
      if (!isProjectMode || !projectId || !nextDocId) {
        return;
      }
      setRightPanelExpanded(false);
      if (nextDocId === activeProjectDocId && doc?.id === nextDocId) {
        return;
      }
      if (activeProjectDocId) {
        flushPendingPosition(activeProjectDocId);
      }
      setPendingSelection(null);
      setEditingHighlight(null);
      setEditingHighlightRect(null);
      setAiSelectionContext(null);
      setActiveSnip(null);
      setAiInitialAction(null);
      setSnipMode(false);
      setPdfMatches([]);
      setPdfSearchRan(false);
      setReaderReadyTick(0);
      setSourceLoading(true);
      setActiveProjectDocId(nextDocId);

      const seq = ++projectMutationSeqRef.current;
      const shouldFollowActive = followActiveSourceRef.current;

      if (shouldFollowActive) {
        setProject((prev) => {
          if (!prev) {
            return prev;
          }
          const nextSources = prev.sources.map((s) => ({
            ...s,
            aiEnabled: s.documentId === nextDocId,
          }));
          return {
            ...prev,
            lastActiveDocumentId: nextDocId,
            sources: nextSources,
            aiEnabledCount: nextSources.filter((s) => s.aiEnabled).length,
          };
        });

        void (async () => {
          try {
            const exclusiveUpdated = await batchPatchProjectSourcesAiApi(projectId, {
              aiEnabled: true,
              documentIds: [nextDocId],
              exclusive: true,
            });
            if (projectMutationSeqRef.current !== seq) {
              return;
            }
            setProject(exclusiveUpdated);
            const activeUpdated = await patchProjectSourceApi(projectId, nextDocId, {
              markActive: true,
            });
            if (projectMutationSeqRef.current === seq) {
              setProject(activeUpdated);
            }
            void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
          } catch {
            if (projectMutationSeqRef.current === seq) {
              void fetchProjectApi(projectId)
                .then((fresh) => {
                  if (projectMutationSeqRef.current === seq) {
                    setProject(fresh);
                  }
                })
                .catch(() => {});
            }
          }
        })();
        return;
      }

      void patchProjectSourceApi(projectId, nextDocId, { markActive: true })
        .then((updated) => {
          if (projectMutationSeqRef.current === seq) {
            setProject(updated);
          }
          void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
        })
        .catch(() => {});
    },
    [activeProjectDocId, doc?.id, flushPendingPosition, isProjectMode, projectId, queryClient]
  );

  const handleToggleProjectSourceAi = useCallback(
    async (sourceDocId: string, nextEnabled: boolean) => {
      if (!projectId) {
        return;
      }
      if (followActiveSourceRef.current) {
        setFollowActiveSourceAndPersist(false);
      }
      const seq = ++projectMutationSeqRef.current;
      setProject((prev) => {
        if (!prev) {
          return prev;
        }
        const nextSources = prev.sources.map((s) =>
          s.documentId === sourceDocId ? { ...s, aiEnabled: nextEnabled } : s
        );
        return {
          ...prev,
          sources: nextSources,
          aiEnabledCount: nextSources.filter((s) => s.aiEnabled).length,
        };
      });
      try {
        const updated = await patchProjectSourceApi(projectId, sourceDocId, {
          aiEnabled: nextEnabled,
        });
        if (projectMutationSeqRef.current === seq) {
          setProject(updated);
        }
        void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      } catch {
        if (projectMutationSeqRef.current === seq) {
          void fetchProjectApi(projectId)
            .then((fresh) => {
              if (projectMutationSeqRef.current === seq) {
                setProject(fresh);
              }
            })
            .catch(() => {});
        }
      }
    },
    [projectId, queryClient, setFollowActiveSourceAndPersist]
  );

  const handleBatchToggleProjectSourcesAi = useCallback(
    async (payload: { aiEnabled: boolean; documentIds?: string[]; exclusive?: boolean }) => {
      if (!projectId) {
        return;
      }
      const seq = ++projectMutationSeqRef.current;
      const idSet = payload.documentIds ? new Set(payload.documentIds) : null;
      setProject((prev) => {
        if (!prev) {
          return prev;
        }
        const nextSources = prev.sources.map((s) => {
          if (payload.exclusive && idSet) {
            return { ...s, aiEnabled: idSet.has(s.documentId) };
          }
          if (!idSet || idSet.has(s.documentId)) {
            return { ...s, aiEnabled: payload.aiEnabled };
          }
          return s;
        });
        return {
          ...prev,
          sources: nextSources,
          aiEnabledCount: nextSources.filter((s) => s.aiEnabled).length,
        };
      });
      try {
        const updated = await batchPatchProjectSourcesAiApi(projectId, payload);
        if (projectMutationSeqRef.current === seq) {
          setProject(updated);
        }
        void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      } catch {
        if (projectMutationSeqRef.current === seq) {
          void fetchProjectApi(projectId)
            .then((fresh) => {
              if (projectMutationSeqRef.current === seq) {
                setProject(fresh);
              }
            })
            .catch(() => {});
        }
      }
    },
    [projectId, queryClient]
  );

  const handleToggleFollowActiveSource = useCallback(() => {
    if (!projectId || !id) {
      return;
    }
    if (followActiveSourceRef.current) {
      setFollowActiveSourceAndPersist(false);
      return;
    }
    setFollowActiveSourceAndPersist(true);
    const activeSrc = project?.sources.find((s) => s.documentId === id);
    const alreadyExclusiveActive = Boolean(
      activeSrc && activeSrc.aiEnabled && project?.aiEnabledCount === 1
    );
    if (!alreadyExclusiveActive) {
      void handleBatchToggleProjectSourcesAi({
        aiEnabled: true,
        documentIds: [id],
        exclusive: true,
      });
    }
  }, [
    handleBatchToggleProjectSourcesAi,
    id,
    project,
    projectId,
    setFollowActiveSourceAndPersist,
  ]);

  // Polling leggero se una sorgente appena caricata al volo nel progetto è ancora in elaborazione
  useEffect(() => {
    if (!isProjectMode || !projectId || loading) {
      return;
    }
    const activeNotReady =
      doc !== null && (doc.status === 'uploaded' || doc.status === 'processing');
    const anySourceNotReady = Boolean(
      project?.sources.some((s) => s.status === 'uploaded' || s.status === 'processing')
    );
    if (!activeNotReady && !anySourceNotReady) {
      return;
    }
    let cancelled = false;
    const timer = setInterval(() => {
      void fetchProjectApi(projectId)
        .then(async (freshProj) => {
          if (cancelled) {
            return;
          }
          setProject(freshProj);
          if (activeProjectDocId) {
            const activeSrc = freshProj.sources.find((s) => s.documentId === activeProjectDocId);
            if (activeSrc?.status === 'ready' && (!doc || doc.status !== 'ready')) {
              await applySourceDataToState(activeProjectDocId, () => cancelled);
            }
          }
        })
        .catch(() => {});
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    activeProjectDocId,
    applySourceDataToState,
    doc,
    isProjectMode,
    loading,
    project?.sources,
    projectId,
  ]);

  const startInlineProjectTitleEdit = useCallback(() => {
    if (!project) {
      return;
    }
    setProjectTitleDraft(project.title);
    setProjectMetaOpen(false);
    setEditingProjectTitle(true);
    requestAnimationFrame(() => {
      projectTitleInputRef.current?.focus();
      projectTitleInputRef.current?.select();
    });
  }, [project]);

  const commitInlineProjectTitleEdit = useCallback(async () => {
    setEditingProjectTitle(false);
    if (!project) {
      return;
    }
    const clean = projectTitleDraft.trim();
    if (!clean || clean === project.title) {
      setProjectTitleDraft(project.title);
      return;
    }
    setProject((prev) => (prev ? { ...prev, title: clean } : prev));
    try {
      const updated = await patchProjectApi(project.id, { title: clean });
      setProject(updated);
      void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
    } catch {
      void fetchProjectApi(project.id)
        .then((fresh) => setProject(fresh))
        .catch(() => {});
    }
  }, [project, projectTitleDraft, queryClient]);

  const handleQuickChangeProjectColor = useCallback(
    async (nextColor: ProjectColor) => {
      if (!project || project.color === nextColor) {
        return;
      }
      setProject((prev) => (prev ? { ...prev, color: nextColor } : prev));
      try {
        const updated = await patchProjectApi(project.id, { color: nextColor });
        setProject(updated);
        void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      } catch {
        void fetchProjectApi(project.id)
          .then((fresh) => setProject(fresh))
          .catch(() => {});
      }
    },
    [project, queryClient]
  );

  const handleSaveProjectPopoverDescription = useCallback(async () => {
    if (!project || savingProjectMeta) {
      return;
    }
    setSavingProjectMeta(true);
    const clean = projectDescDraft.trim();
    try {
      const updated = await patchProjectApi(project.id, {
        description: clean || undefined,
        clearDescription: clean.length === 0,
      });
      setProject(updated);
      setProjectMetaOpen(false);
      void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
    } catch {
      // Mantiene il popover aperto se la rete fallisce
    } finally {
      setSavingProjectMeta(false);
    }
  }, [project, projectDescDraft, queryClient, savingProjectMeta]);

  const triggerCitationSpotlight = useCallback((label: string) => {
    const clean = label.trim();
    if (!clean) {
      return;
    }
    setCitationSpotlightLabel(clean);
    if (citationSpotlightTimerRef.current) {
      clearTimeout(citationSpotlightTimerRef.current);
    }
    citationSpotlightTimerRef.current = setTimeout(() => {
      citationSpotlightTimerRef.current = null;
      setCitationSpotlightLabel(null);
    }, 3600);
  }, []);

  const showReaderToast = useCallback(
    (message: string, openNotebook?: 'highlights' | 'cards' | 'notes') => {
      setReaderActionToast({ message, openNotebook });
      if (readerActionToastTimerRef.current) {
        clearTimeout(readerActionToastTimerRef.current);
      }
      readerActionToastTimerRef.current = setTimeout(() => {
        readerActionToastTimerRef.current = null;
        setReaderActionToast(null);
      }, 3200);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (citationSpotlightTimerRef.current) {
        clearTimeout(citationSpotlightTimerRef.current);
      }
      if (readerActionToastTimerRef.current) {
        clearTimeout(readerActionToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setFeynmanVeilRequested(false);
    setAiSelectionContext(null);
    setActiveSnip(null);
    setAiInitialAction(null);
  }, [id, projectId]);

  // Salto cross-sorgente: completa il posizionamento appena la nuova sorgente è pronta nel lettore
  useEffect(() => {
    const pending = pendingCrossSourceJumpRef.current;
    if (!pending || pending.docId !== id || sourceLoading || readerReadyTick <= 0) {
      return;
    }
    pendingCrossSourceJumpRef.current = null;
    const timer = setTimeout(() => {
      if (pending.action.kind === 'citation') {
        const target = pending.action.target;
        if (target.kind === 'page') {
          pdfRef.current?.goToPage(target.page);
          setCurrentPdfPage(target.page);
        } else if (target.kind === 'section') {
          ebookRef.current?.goToSection(target.sectionIndex);
          setCurrentEbookSection(target.sectionIndex);
        } else if (target.kind === 'media') {
          mediaRef.current?.seekToMs(target.seconds * 1000);
          setCurrentMediaSeconds(target.seconds);
        }
        triggerCitationSpotlight(target.label);
      } else {
        const loc = pending.action.locator;
        if (loc.kind === 'pdf') {
          pdfRef.current?.goToPage(loc.page);
        } else if (loc.kind === 'ebook') {
          if (loc.cfi) {
            ebookRef.current?.jumpToCfi(loc.cfi);
          } else if (typeof loc.section === 'number') {
            ebookRef.current?.goToSection(loc.section);
          }
        } else if (loc.kind === 'media') {
          mediaRef.current?.seekToMs(loc.start_ms);
        }
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [id, readerReadyTick, sourceLoading, triggerCitationSpotlight]);

  const jumpToHighlightLocator = useCallback(
    (hl: HighlightItem) => {
      setRightPanelExpanded(false);
      if (isProjectMode && hl.documentId && hl.documentId !== id) {
        pendingCrossSourceJumpRef.current = {
          docId: hl.documentId,
          action: { kind: 'locator', locator: hl.locator },
        };
        handleSelectProjectSource(hl.documentId);
        return;
      }
      if (hl.locator.kind === 'pdf') {
        pdfRef.current?.goToPage(hl.locator.page);
        setInitialLocator({ kind: 'pdf', page: hl.locator.page });
      } else if (hl.locator.kind === 'ebook') {
        ebookRef.current?.jumpToCfi(hl.locator.cfi);
        setInitialLocator({ kind: 'ebook', cfi: hl.locator.cfi, section: hl.locator.section });
      } else if (hl.locator.kind === 'media') {
        mediaRef.current?.seekToMs(hl.locator.start_ms);
        setInitialLocator({ kind: 'media', start_ms: hl.locator.start_ms });
      }
    },
    [handleSelectProjectSource, id, isProjectMode]
  );

  const handleJumpProjectHighlight = useCallback(
    (hl: ProjectHighlightItem) => {
      setRightPanelExpanded(false);
      if (hl.documentId && hl.documentId !== id) {
        pendingCrossSourceJumpRef.current = {
          docId: hl.documentId,
          action: { kind: 'locator', locator: hl.locator },
        };
        handleSelectProjectSource(hl.documentId);
      } else {
        jumpToHighlightLocator({
          id: hl.id,
          documentId: hl.documentId,
          color: hl.color,
          locator: hl.locator,
          quote: hl.quote,
          note: hl.note ?? null,
          createdAt: hl.createdAt,
          updatedAt: hl.updatedAt,
        });
      }
      if (!isThreeColumnDesktop) {
        setMobileAiSheetOpen(false);
      }
    },
    [handleSelectProjectSource, id, isThreeColumnDesktop, jumpToHighlightLocator]
  );

  const handleJumpStudioCitation = useCallback(
    (target: ParsedStudioCitation) => {
      setRightPanelExpanded(false);
      setFeynmanVeilRequested(false);
      if (isProjectMode && target.sourceDocumentId && target.sourceDocumentId !== id) {
        pendingCrossSourceJumpRef.current = {
          docId: target.sourceDocumentId,
          action: { kind: 'citation', target },
        };
        handleSelectProjectSource(target.sourceDocumentId);
        if (!isThreeColumnDesktop) {
          setMobileAiSheetOpen(false);
        }
        return;
      }
      if (target.kind === 'page') {
        pdfRef.current?.goToPage(target.page);
        setCurrentPdfPage(target.page);
      } else if (target.kind === 'section') {
        ebookRef.current?.goToSection(target.sectionIndex);
        setCurrentEbookSection(target.sectionIndex);
      } else if (target.kind === 'media') {
        mediaRef.current?.seekToMs(target.seconds * 1000);
        setCurrentMediaSeconds(target.seconds);
      }
      triggerCitationSpotlight(target.label);
      if (!isThreeColumnDesktop) {
        setMobileAiSheetOpen(false);
      }
    },
    [handleSelectProjectSource, id, isProjectMode, isThreeColumnDesktop, triggerCitationSpotlight]
  );

  useEffect(() => {
    const deepHighlightId = searchParams.get('highlight');
    const deepPage = searchParams.get('page');
    const deepSection = searchParams.get('section');
    const deepCfi = searchParams.get('cfi');
    const deepTimeMs = searchParams.get('t');
    const deepKey =
      deepHighlightId ??
      (deepTimeMs
        ? `t:${deepTimeMs}`
        : deepPage
          ? `p:${deepPage}`
          : deepSection
            ? `s:${deepSection}`
            : deepCfi
              ? `c:${deepCfi}`
              : null);
    if (!deepKey || loading || handledDeepLinkHighlightRef.current === deepKey) {
      return;
    }

    if (deepHighlightId && !deepTimeMs) {
      if (highlights.length === 0) {
        return;
      }
      const target = highlights.find((h) => h.id === deepHighlightId);
      if (!target) {
        return;
      }
      handledDeepLinkHighlightRef.current = deepKey;
      const timer = setTimeout(() => {
        jumpToHighlightLocator(target);
        const next = new URLSearchParams(searchParams);
        next.delete('highlight');
        setSearchParams(next, { replace: true });
      }, 180);
      return () => clearTimeout(timer);
    }

    handledDeepLinkHighlightRef.current = deepKey;
    const timer = setTimeout(() => {
      if (deepTimeMs) {
        const parsedMs = Number.parseInt(deepTimeMs, 10);
        if (Number.isFinite(parsedMs) && parsedMs >= 0) {
          mediaRef.current?.seekToMs(parsedMs);
          setInitialLocator({ kind: 'media', start_ms: parsedMs });
        }
      } else if (deepPage) {
        const parsedPage = Number.parseInt(deepPage, 10);
        if (Number.isFinite(parsedPage) && parsedPage >= 1) {
          pdfRef.current?.goToPage(parsedPage);
          setInitialLocator({ kind: 'pdf', page: parsedPage });
        }
      } else if (deepSection) {
        const parsedSection = Number.parseInt(deepSection, 10);
        if (Number.isFinite(parsedSection) && parsedSection >= 0) {
          ebookRef.current?.goToSection(parsedSection);
          setInitialLocator({ kind: 'ebook', cfi: '', section: parsedSection });
        }
      } else if (deepCfi) {
        ebookRef.current?.jumpToCfi(deepCfi);
        setInitialLocator({ kind: 'ebook', cfi: deepCfi });
      }
      const next = new URLSearchParams(searchParams);
      next.delete('page');
      next.delete('section');
      next.delete('cfi');
      next.delete('t');
      next.delete('highlight');
      setSearchParams(next, { replace: true });
    }, 120);
    return () => clearTimeout(timer);
  }, [highlights, jumpToHighlightLocator, loading, searchParams, setSearchParams]);

  // Rinnovo automatico URL firmato ogni 4 minuti prima della scadenza dei 5 minuti (NF-05)
  // Saltato se stiamo leggendo dal Blob locale o se siamo offline (F-141)
  useEffect(() => {
    if (
      !id ||
      loading ||
      fatalError ||
      localBlob ||
      isOffline ||
      doc?.renderKind === 'media' ||
      (doc && doc.status !== 'ready')
    ) {
      return;
    }
    const timer = setInterval(() => {
      void fetchSignedContentUrl(id)
        .then((fresh) => setSignedUrl(fresh.url))
        .catch(() => {});
    }, 240_000);
    return () => clearInterval(timer);
  }, [id, loading, fatalError, localBlob, isOffline, doc]);

  // Polling leggero mentre l'OCR gira in background sul PDF aperto (Fase 12, ADR 0004, ADR 0017)
  useEffect(() => {
    setOcrRefreshReady(false);
    setOcrErrorMessage(null);
    readerOcrLangTouchedRef.current = false;
  }, [id]);

  useEffect(() => {
    if (readerOcrLangTouchedRef.current) {
      return;
    }
    if (isValidOcrLanguageCode(doc?.ocrLanguage)) {
      setReaderOcrLang(doc.ocrLanguage);
    } else {
      setReaderOcrLang(readLastOcrLanguage(locale));
    }
  }, [doc?.id, doc?.ocrLanguage, locale]);

  const handleReaderOcrLangChange = useCallback((next: OcrLanguageCode) => {
    readerOcrLangTouchedRef.current = true;
    setReaderOcrLang(next);
    saveLastOcrLanguage(next);
  }, []);

  const docRenderKind = doc?.renderKind;
  const docOcrStatus = doc?.ocrStatus;
  const docRenderVersion = doc?.renderVersion ?? 1;

  useEffect(() => {
    if (
      !id ||
      loading ||
      fatalError ||
      isOffline ||
      docRenderKind !== 'pdf' ||
      (docOcrStatus !== 'queued' && docOcrStatus !== 'processing')
    ) {
      return;
    }
    const prevVersion = docRenderVersion;
    const timer = setInterval(() => {
      void fetchDocument(id)
        .then((fresh) => {
          setDoc(fresh);
          if (fresh.ocrStatus === 'ready' && (fresh.renderVersion ?? 1) > prevVersion) {
            setOcrRefreshReady(true);
            void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
          } else if (fresh.ocrStatus !== 'queued' && fresh.ocrStatus !== 'processing') {
            void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
          }
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [id, loading, fatalError, isOffline, docRenderKind, docOcrStatus, docRenderVersion, queryClient]);

  const handleStartReaderOcr = useCallback(async () => {
    if (!id || !doc || ocrStarting || isOffline) {
      return;
    }
    setOcrStarting(true);
    setOcrErrorMessage(null);
    saveLastOcrLanguage(readerOcrLang);
    try {
      const updated = await requestDocumentOcr(id, {
        language: readerOcrLang,
        force: false,
      });
      setDoc(updated);
      setOcrBannerDismissedForDocId(null);
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
    } catch (err) {
      setOcrErrorMessage(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setOcrStarting(false);
    }
  }, [id, doc, ocrStarting, isOffline, readerOcrLang, queryClient, t]);

  const handleCancelReaderOcr = useCallback(async () => {
    if (!id || !doc || ocrCancelling || isOffline) {
      return;
    }
    setOcrCancelling(true);
    setOcrErrorMessage(null);
    try {
      const updated = await cancelDocumentOcr(id);
      setDoc(updated);
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
    } catch (err) {
      setOcrErrorMessage(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setOcrCancelling(false);
    }
  }, [id, doc, ocrCancelling, isOffline, queryClient, t]);

  const handleTriggerOcrFromTutor = useCallback(() => {
    setOcrBannerDismissedForDocId(null);
    setOcrErrorMessage(null);
    if (!isThreeColumnDesktop) {
      setMobileAiSheetOpen(false);
    }
    setTimeout(() => {
      const el = document.querySelector<HTMLSelectElement>(
        '[data-testid="reader-ocr-language-select"]'
      );
      el?.focus();
    }, 60);
  }, [isThreeColumnDesktop]);

  const handleRefreshPdfAfterOcr = useCallback(async () => {
    if (!id) {
      return;
    }
    try {
      const freshUrl = await fetchSignedContentUrl(id);
      setInitialLocator({ kind: 'pdf', page: Math.max(1, currentPdfPage) });
      setSignedUrl(freshUrl.url);
      setContentSizeBytes(freshUrl.sizeBytes || doc?.sizeBytes || 0);
      setPdfReloadSeq((seq) => seq + 1);
      setOcrRefreshReady(false);
    } catch {
      // Mantiene la sessione corrente se il refresh URL fallisce temporaneamente
    }
  }, [id, currentPdfPage, doc?.sizeBytes]);

  // Navigazione da tastiera completa (Calibre / Readwise) condivisa con l'iframe EPUB
  const handleReaderKeyAction = useCallback(
    (ev: {
      key: string;
      code?: string;
      ctrlKey?: boolean;
      metaKey?: boolean;
      shiftKey?: boolean;
      altKey?: boolean;
      preventDefault?: () => void;
    }) => {
      const isPdfActive = Boolean(
        doc && doc.renderKind !== 'media' && (doc.renderKind === 'pdf' || doc.originalFormat === 'pdf')
      );
      const activeLayoutNow: ReaderLayout = isPdfActive ? prefs.pdfLayout : prefs.layout;

      if (ev.key === 'Escape') {
        if (snipMode || pendingSelection || editingHighlight || settingsOpen || projectMetaOpen) {
          setSnipMode(false);
          setPendingSelection(null);
          setEditingHighlight(null);
          setEditingHighlightRect(null);
          setSettingsOpen(false);
          setProjectMetaOpen(false);
        } else if (
          rightPanelExpanded &&
          typeof document !== 'undefined' &&
          !document.querySelector('[role="dialog"]') &&
          !document.querySelector('[data-testid="notebook-export-menu"]')
        ) {
          setRightPanelExpanded(false);
        } else if (focusMode) {
          setFocusMode(false);
        }
        return;
      }

      // Ctrl/Cmd + F o '/' su PDF apre la ricerca nel documento
      if (
        isPdfActive &&
        (((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') ||
          (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === '/'))
      ) {
        ev.preventDefault?.();
        if (isThreeColumnDesktop) {
          setFocusMode(false);
          setLeftPanelOpen(true);
          if (isProjectMode) {
            setLeftColumnTab('toc');
          }
          requestAnimationFrame(() => desktopSearchInputRef.current?.focus());
        } else {
          setTocOpen(true);
          if (isProjectMode) {
            setLeftColumnTab('toc');
          }
          requestAnimationFrame(() => mobileSearchInputRef.current?.focus());
        }
        return;
      }

      if (ev.ctrlKey || ev.metaKey || ev.altKey) {
        return;
      }

      // Quando è aperta la SelectionToolbar, le scorciatoie 1-4 / N / C appartengono alla toolbar
      if (pendingSelection || editingHighlight) {
        return;
      }

      if (ev.key === 'f' || ev.key === 'F') {
        ev.preventDefault?.();
        setFocusMode((v) => {
          if (!v) {
            setRightPanelExpanded(false);
          }
          return !v;
        });
        return;
      }

      if (isPdfActive && (ev.key === 's' || ev.key === 'S')) {
        ev.preventDefault?.();
        setRightPanelExpanded(false);
        setHandMode(false);
        setSettingsOpen(false);
        setSnipMode((v) => !v);
        return;
      }

      if (isRightPanelExpandedActive) {
        return;
      }

      if (isPdfActive && (ev.key === '+' || ev.key === '=')) {
        ev.preventDefault?.();
        handleSetZoomScale(zoomScale + 0.15);
        return;
      }
      if (isPdfActive && ev.key === '-') {
        ev.preventDefault?.();
        handleSetZoomScale(zoomScale - 0.15);
        return;
      }
      if (isPdfActive && ev.key === '0') {
        ev.preventDefault?.();
        handleSetZoomScale(1);
        return;
      }

      if (doc?.renderKind === 'media') {
        return;
      }

      if (
        ev.key === 'ArrowRight' ||
        ev.key === 'PageDown' ||
        ev.key === 'j' ||
        ev.key === 'J' ||
        (ev.code === 'Space' && !ev.shiftKey && activeLayoutNow === 'paginated' && zoomScale <= 1.03)
      ) {
        if (ev.code === 'Space') {
          ev.preventDefault?.();
        }
        pdfRef.current?.nextPage();
        ebookRef.current?.nextPage();
      } else if (
        ev.key === 'ArrowLeft' ||
        ev.key === 'PageUp' ||
        ev.key === 'k' ||
        ev.key === 'K' ||
        (ev.code === 'Space' && ev.shiftKey && activeLayoutNow === 'paginated' && zoomScale <= 1.03)
      ) {
        if (ev.code === 'Space') {
          ev.preventDefault?.();
        }
        pdfRef.current?.prevPage();
        ebookRef.current?.prevPage();
      }
    },
    [
      doc,
      editingHighlight,
      focusMode,
      handleSetZoomScale,
      isProjectMode,
      isRightPanelExpandedActive,
      isThreeColumnDesktop,
      pendingSelection,
      prefs.layout,
      prefs.pdfLayout,
      projectMetaOpen,
      rightPanelExpanded,
      settingsOpen,
      snipMode,
      zoomScale,
    ]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="separator"]')) {
        return;
      }
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        if (e.key === 'Escape' && projectMetaPopoverRef.current?.contains(target)) {
          setProjectMetaOpen(false);
        }
        return;
      }
      if (e.code === 'Space' && target?.closest('button, a, video, audio, [role="button"]')) {
        return;
      }
      handleReaderKeyAction({
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        preventDefault: () => e.preventDefault(),
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleReaderKeyAction]);

  const updatePrefs = useCallback(
    (patch: Partial<ReaderPrefs>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        if (userId) {
          void saveReaderPrefsOfflineFirst(userId, next).catch(() => {});
        } else {
          void saveReaderPrefs(next).catch(() => {});
        }
        return next;
      });
      if (patch.pdfLayout && isThreeColumnDesktop && !userChoseFitModeRef.current) {
        setPdfFitMode(patch.pdfLayout === 'paginated' ? 'fit-page' : 'fit-width');
        setZoomScale(1);
      }
    },
    [isThreeColumnDesktop, userId]
  );

  const bumpReaderReady = useCallback(() => {
    setReaderReadyTick((n) => n + 1);
  }, []);

  const handleMediaChaptersReady = useCallback((chapters: MediaChapterDto[]) => {
    setMediaChapters(chapters);
  }, []);

  const handleMediaDurationChange = useCallback((nextDurationMs: number) => {
    if (nextDurationMs > 0) {
      setResolvedMediaDurationMs(nextDurationMs);
    }
  }, []);

  const handlePdfLocation = useCallback(
    (locator: PdfReadingLocator, nextProg: number, label: string, total: number) => {
      setProgress(nextProg);
      setLocationLabel(label);
      setCurrentPdfPage(locator.page);
      setPdfTotalPages((prev) => {
        if (prev === 0 && total > 0) {
          setReaderReadyTick((n) => n + 1);
        }
        return total;
      });
      setPageJumpValue(String(locator.page));
      schedulePositionSave(locator, nextProg);
    },
    [schedulePositionSave]
  );

  const handleEbookLocation = useCallback(
    (locator: EbookReadingLocator, nextProg: number, chapLabel: string) => {
      setProgress(nextProg);
      setLocationLabel(chapLabel);
      setCurrentEbookCfi(locator.cfi ?? '');
      if (typeof locator.section === 'number') {
        setCurrentEbookSection(locator.section);
      }
      schedulePositionSave(locator, nextProg);
    },
    [schedulePositionSave]
  );

  const pageLabelTemplate = useCallback(
    (page: number, total: number) => t('reader.pageOfTotal', { page, total }),
    [t]
  );

  const clearNativeReaderSelection = useCallback(() => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignora errori selezione in ambienti non standard
    }
    try {
      const iframe = document.querySelector<HTMLIFrameElement>(
        '[data-testid="ebook-sandbox-iframe"]'
      );
      iframe?.contentDocument?.getSelection()?.removeAllRanges();
    } catch {
      // Ignora errori cross-origin
    }
  }, []);

  const handleSelectionCapture = useCallback(
    (sel: { quote: string; locator: HighlightLocator; anchorRect?: SelectionAnchorRect }) => {
      setEditingHighlight(null);
      setEditingHighlightRect(null);
      setPendingSelection(sel);
    },
    []
  );

  const handleSelectionClear = useCallback(() => {
    if (typeof document !== 'undefined') {
      const toolbarEl = document.querySelector('[data-testid="selection-toolbar"]');
      if (
        toolbarEl &&
        ((document.activeElement instanceof Node && toolbarEl.contains(document.activeElement)) ||
          toolbarEl.querySelector('form'))
      ) {
        return;
      }
    }
    setPendingSelection(null);
  }, []);

  const upsertProjectNotebookHighlight = useCallback(
    (saved: HighlightItem) => {
      if (!isProjectMode) {
        return;
      }
      const matchedSource = project?.sources.find((s) => s.documentId === saved.documentId);
      const title =
        saved.documentId === doc?.id ? doc.title : (matchedSource?.title ?? doc?.title ?? '');
      const rk: 'pdf' | 'ebook' | 'media' =
        saved.documentId === doc?.id
          ? doc.renderKind === 'media'
            ? 'media'
            : doc.renderKind === 'pdf' || doc.originalFormat === 'pdf'
              ? 'pdf'
              : 'ebook'
          : matchedSource?.renderKind === 'media'
            ? 'media'
            : matchedSource?.renderKind === 'pdf' || matchedSource?.originalFormat === 'pdf'
              ? 'pdf'
              : 'ebook';
      const item: ProjectHighlightItem = {
        id: saved.id,
        documentId: saved.documentId,
        documentTitle: title,
        renderKind: rk,
        color: saved.color,
        locator: saved.locator,
        quote: saved.quote,
        note: saved.note ?? null,
        createdAt: saved.createdAt,
        updatedAt: saved.updatedAt,
      };
      mutateProjectNotebook((prev) => ({
        ...prev,
        highlights: [item, ...prev.highlights.filter((h) => h.id !== saved.id)],
      }));
    },
    [doc, isProjectMode, mutateProjectNotebook, project?.sources]
  );

  const handleHighlightClick = useCallback(
    (hl: HighlightItem, anchorRect?: SelectionAnchorRect) => {
      setPendingSelection(null);
      setEditingHighlight(hl);
      setEditingHighlightRect(anchorRect ?? null);
    },
    []
  );

  const handleSelectHighlightColor = async (color: HighlightColor) => {
    if (!userId || !id) {
      return;
    }
    if (editingHighlight) {
      const updated = await saveHighlightOfflineFirst({
        userId,
        id: editingHighlight.id,
        documentId: id,
        color,
        locator: editingHighlight.locator,
        quote: editingHighlight.quote,
        note: editingHighlight.note,
        createdAt: editingHighlight.createdAt,
      });
      setHighlights((prev) => prev.map((h) => (h.id === updated.id ? updated : h)));
      setEditingHighlight(updated);
      if (isProjectMode) {
        upsertProjectNotebookHighlight(updated);
        void refreshProjectNotebook();
      }
      return;
    }
    if (!pendingSelection) {
      return;
    }
    const created = await saveHighlightOfflineFirst({
      userId,
      documentId: id,
      color,
      locator: pendingSelection.locator,
      quote: pendingSelection.quote,
    });
    const anchorRect = pendingSelection.anchorRect ?? null;
    setHighlights((prev) => [...prev.filter((h) => h.id !== created.id), created]);
    setPendingSelection(null);
    setEditingHighlight(created);
    setEditingHighlightRect(anchorRect);
    clearNativeReaderSelection();
    if (isProjectMode) {
      upsertProjectNotebookHighlight(created);
      void refreshProjectNotebook();
    }
  };

  const handleSaveHighlightNote = async (
    noteText: string,
    selectedColor: HighlightColor
  ) => {
    if (!userId || !id) {
      return;
    }
    if (editingHighlight) {
      const updated = await saveHighlightOfflineFirst({
        userId,
        id: editingHighlight.id,
        documentId: id,
        color: selectedColor,
        locator: editingHighlight.locator,
        quote: editingHighlight.quote,
        note: noteText,
        createdAt: editingHighlight.createdAt,
      });
      setHighlights((prev) => prev.map((h) => (h.id === updated.id ? updated : h)));
      setEditingHighlight(null);
      setEditingHighlightRect(null);
      clearNativeReaderSelection();
      showReaderToast(t('annotations.noteSavedToast'), 'highlights');
      if (isProjectMode) {
        upsertProjectNotebookHighlight(updated);
        void refreshProjectNotebook();
      }
      return;
    }
    if (!pendingSelection) {
      return;
    }
    const created = await saveHighlightOfflineFirst({
      userId,
      documentId: id,
      color: selectedColor,
      locator: pendingSelection.locator,
      quote: pendingSelection.quote,
      note: noteText,
    });
    setHighlights((prev) => [...prev.filter((h) => h.id !== created.id), created]);
    setPendingSelection(null);
    clearNativeReaderSelection();
    showReaderToast(t('annotations.noteSavedToast'), 'highlights');
    if (isProjectMode) {
      upsertProjectNotebookHighlight(created);
      void refreshProjectNotebook();
    }
  };

  const handleUpdateInlineHighlightNote = async (
    hl: HighlightItem,
    nextNote: string,
    nextColor?: HighlightColor
  ) => {
    const targetDocId = hl.documentId || id;
    if (!userId || !targetDocId) {
      return;
    }
    const updated = await saveHighlightOfflineFirst({
      userId,
      id: hl.id,
      documentId: targetDocId,
      color: nextColor ?? hl.color,
      locator: hl.locator,
      quote: hl.quote,
      note: nextNote,
      createdAt: hl.createdAt,
    });
    if (targetDocId === id) {
      setHighlights((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    }
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        highlights: prev.highlights.map((h) =>
          h.id === updated.id
            ? { ...h, color: updated.color, note: updated.note, updatedAt: updated.updatedAt }
            : h
        ),
      }));
    }
  };

  const handleDeleteActiveHighlight = async () => {
    if (!userId || !editingHighlight) {
      return;
    }
    const targetId = editingHighlight.id;
    setEditingHighlight(null);
    setHighlights((prev) => prev.filter((h) => h.id !== targetId));
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        highlights: prev.highlights.filter((h) => h.id !== targetId),
      }));
    }
    await deleteHighlightOfflineFirst(userId, targetId);
  };

  const getActiveSectionText = useCallback((): string => {
    return (
      mediaChapterTextRef.current ||
      pdfRef.current?.getActiveText() ||
      ebookRef.current?.getActiveText() ||
      ''
    );
  }, []);

  const extractUnitRangeText = useCallback(
    async (fromUnit: number, toUnit: number): Promise<string> => {
      if (doc?.renderKind === 'media') {
        return (await mediaRef.current?.extractRangeText(fromUnit, toUnit)) ?? '';
      }
      if (doc?.renderKind === 'pdf' || doc?.originalFormat === 'pdf') {
        return (await pdfRef.current?.extractRangeText(fromUnit, toUnit)) ?? '';
      }
      return (await ebookRef.current?.extractRangeText(fromUnit, toUnit)) ?? '';
    },
    [doc?.originalFormat, doc?.renderKind]
  );

  const openStudioTab = useCallback(
    (tab: WorkspaceRightTab) => {
      setRightPanelTab(tab);
      if (isThreeColumnDesktop) {
        setFocusMode(false);
        setRightPanelOpen(true);
      } else {
        setMobileAiSheetOpen(true);
      }
    },
    [isThreeColumnDesktop]
  );

  const toggleStudioTab = useCallback(
    (tab: WorkspaceRightTab) => {
      if (isThreeColumnDesktop) {
        if (rightPanelOpen && rightPanelTab === tab) {
          setRightPanelExpanded(false);
          setRightPanelOpen(false);
        } else {
          setFocusMode(false);
          setRightPanelTab(tab);
          setRightPanelOpen(true);
        }
      } else {
        setRightPanelTab(tab);
        setMobileAiSheetOpen((v) => !v);
      }
    },
    [isThreeColumnDesktop, rightPanelOpen, rightPanelTab]
  );

  const closeStudioPanel = useCallback(() => {
    if (isThreeColumnDesktop) {
      setRightPanelExpanded(false);
      setRightPanelOpen(false);
    } else {
      setMobileAiSheetOpen(false);
    }
  }, [isThreeColumnDesktop]);

  const handleStartSnipMode = useCallback(() => {
    setRightPanelExpanded(false);
    setFeynmanVeilRequested(false);
    setSettingsOpen(false);
    setHandMode(false);
    setPendingSelection(null);
    setEditingHighlight(null);
    setEditingHighlightRect(null);
    setEditingSnipRect(null);
    if (!isThreeColumnDesktop) {
      setMobileAiSheetOpen(false);
    }
    setSnipMode(true);
  }, [isThreeColumnDesktop]);

  const handleEditSnip = useCallback(
    (snip: VisualSnipCapture) => {
      if (!snip.rect) {
        handleStartSnipMode();
        return;
      }
      setRightPanelExpanded(false);
      setFeynmanVeilRequested(false);
      setSettingsOpen(false);
      setHandMode(false);
      setPendingSelection(null);
      setEditingHighlight(null);
      setEditingHighlightRect(null);
      if (!isThreeColumnDesktop) {
        setMobileAiSheetOpen(false);
      }
      if (pdfRef.current && snip.pageNumber !== currentPdfPage) {
        pdfRef.current.goToPage(snip.pageNumber);
      }
      setEditingSnipRect({ pageNumber: snip.pageNumber, rect: snip.rect });
      setSnipMode(true);
    },
    [currentPdfPage, handleStartSnipMode, isThreeColumnDesktop]
  );

  const handleRestoreSnip = useCallback((snip: VisualSnipCapture) => {
    setAiSelectionContext(null);
    setActiveSnip({ ...snip, id: `snip-reuse-${snip.pageNumber}-${Date.now()}` });
  }, []);

  const handleRestoreQuote = useCallback((quote: TutorQuoteAttachment) => {
    setActiveSnip(null);
    setAiInitialAction(null);
    setAiSelectionContext({
      ...quote,
      id: `quote-reuse-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    });
  }, []);

  const handleJumpToQuote = useCallback(
    (quote: TutorQuoteAttachment) => {
      jumpToHighlightLocator({
        id: quote.existingHighlightId ?? quote.id,
        documentId: quote.documentId || id,
        color: 'yellow',
        locator: quote.locator,
        quote: quote.quote,
        note: null,
        createdAt: '',
        updatedAt: '',
      });
      if (!isThreeColumnDesktop) {
        setMobileAiSheetOpen(false);
      }
    },
    [id, isThreeColumnDesktop, jumpToHighlightLocator]
  );

  const handleCaptureCurrentPdfPage = useCallback(async (): Promise<VisualSnipCapture | null> => {
    if (!pdfRef.current || typeof pdfRef.current.captureCurrentPageImage !== 'function') {
      return null;
    }
    return pdfRef.current.captureCurrentPageImage();
  }, []);

  const handleSnipCapture = useCallback(
    (snip: VisualSnipCapture) => {
      setSnipMode(false);
      setEditingSnipRect(null);
      setPendingSelection(null);
      setEditingHighlight(null);
      setAiSelectionContext(null);
      setAiInitialAction(null);
      setActiveSnip(snip);
      setRightPanelTab('tutor');
      if (isThreeColumnDesktop) {
        setFocusMode(false);
        setRightPanelOpen(true);
      } else {
        setMobileAiSheetOpen(true);
      }
    },
    [isThreeColumnDesktop]
  );

  const openAiFromSelection = (mode: 'attach' | 'suggest_cards') => {
    const attachmentId = `quote-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const active: TutorQuoteAttachment | null = editingHighlight
      ? {
          id: attachmentId,
          quote: editingHighlight.quote,
          locator: editingHighlight.locator,
          existingHighlightId: editingHighlight.id,
          documentId: editingHighlight.documentId || id || undefined,
          locationLabel: formatCompactQuoteLocation(editingHighlight.locator),
        }
      : pendingSelection
        ? {
            id: attachmentId,
            quote: pendingSelection.quote,
            locator: pendingSelection.locator,
            documentId: id || undefined,
            locationLabel: formatCompactQuoteLocation(pendingSelection.locator),
          }
        : null;
    setActiveSnip(null);
    setAiSelectionContext(active);
    setAiInitialAction(mode === 'suggest_cards' ? 'suggest_cards' : null);
    if (mode === 'suggest_cards') {
      setAiActionTriggerId((n) => n + 1);
    }
    setPendingSelection(null);
    setEditingHighlight(null);
    setEditingHighlightRect(null);
    clearNativeReaderSelection();
    setRightPanelTab('tutor');
    if (isThreeColumnDesktop) {
      setFocusMode(false);
      setRightPanelOpen(true);
    } else {
      setMobileAiSheetOpen(true);
    }
  };

  const handleAddProjectLevelNote = useCallback(
    async (body: string) => {
      if (!projectId || !body.trim()) {
        return;
      }
      const created = await createProjectNoteApi(projectId, body.trim());
      mutateProjectNotebook((prev) => ({
        ...prev,
        notes: [created, ...prev.notes.filter((n) => n.id !== created.id)],
      }));
    },
    [mutateProjectNotebook, projectId]
  );

  const handleSaveAiResponseAsNote = async (
    noteBody: string,
    attachToSelection: boolean,
    options?: SaveAiNoteOptions
  ) => {
    if (!userId) {
      return;
    }
    const targetAttachment = options?.quoteAttachment ?? aiSelectionContext;
    const targetAttachDocId = targetAttachment?.documentId || options?.documentId || id;
    if (attachToSelection && targetAttachment && targetAttachDocId) {
      const existing =
        (targetAttachment.existingHighlightId
          ? highlights.find((h) => h.id === targetAttachment.existingHighlightId)
          : undefined) ??
        highlights.find(
          (h) =>
            h.documentId === targetAttachDocId &&
            h.quote === targetAttachment.quote &&
            h.locator.kind === targetAttachment.locator.kind
        );
      const mergedNote = existing?.note?.trim()
        ? `${existing.note.trim()}\n\n${noteBody}`
        : noteBody;
      const saved = await saveHighlightOfflineFirst({
        userId,
        id: existing?.id,
        documentId: targetAttachDocId,
        color: existing?.color ?? 'yellow',
        locator: targetAttachment.locator,
        quote: targetAttachment.quote,
        note: mergedNote,
        createdAt: existing?.createdAt,
      });
      if (targetAttachDocId === id) {
        setHighlights((prev) => [...prev.filter((h) => h.id !== saved.id), saved]);
      }
      if (aiSelectionContext && aiSelectionContext.id === targetAttachment.id) {
        setAiSelectionContext({
          ...aiSelectionContext,
          existingHighlightId: saved.id,
        });
      }
      if (isProjectMode) {
        upsertProjectNotebookHighlight(saved);
        void refreshProjectNotebook();
      }
      return;
    }

    const targetDocId = options?.documentId || id;
    if (isProjectMode && projectId && (options?.scope === 'project' || !targetDocId)) {
      await handleAddProjectLevelNote(noteBody);
      return;
    }
    if (!targetDocId) {
      return;
    }
    const freeNote = await saveNoteOfflineFirst({
      userId,
      documentId: targetDocId,
      body: noteBody,
    });
    if (targetDocId === id) {
      setNotes((prev) => [freeNote, ...prev.filter((n) => n.id !== freeNote.id)]);
    }
    if (isProjectMode) {
      const targetDocTitle =
        project?.sources.find((s) => s.documentId === targetDocId)?.title ??
        (targetDocId === id ? (doc?.title ?? null) : null);
      mutateProjectNotebook((prev) => ({
        ...prev,
        notes: [
          {
            id: freeNote.id,
            documentId: freeNote.documentId,
            documentTitle: targetDocTitle,
            projectId: null,
            body: freeNote.body,
            createdAt: freeNote.createdAt,
            updatedAt: freeNote.updatedAt,
          },
          ...prev.notes.filter((n) => n.id !== freeNote.id),
        ],
      }));
    }
  };

  const resolveCardTargetAndLocator = (params: {
    front: string;
    citation?: string | null;
    parsedCitation?: ParsedStudioCitation | null;
    sourceDocumentId?: string | null;
    preferCitationSource?: boolean;
    preferActiveSnip?: boolean;
  }): {
    targetDocId: string;
    targetTitle: string;
    locator: HighlightLocator;
  } | null => {
    const citationSources = project
      ? [
          ...project.sources.filter((s) => s.aiEnabled),
          ...project.sources.filter((s) => !s.aiEnabled),
        ].map((s) => ({ documentId: s.documentId, title: s.title }))
      : undefined;
    const parsed =
      params.parsedCitation ?? parseStudioCitation(params.citation, citationSources);
    const targetDocId = params.preferCitationSource
      ? parsed?.sourceDocumentId ||
        params.sourceDocumentId ||
        id ||
        project?.sources[0]?.documentId ||
        ''
      : params.sourceDocumentId ||
        parsed?.sourceDocumentId ||
        id ||
        project?.sources[0]?.documentId ||
        '';
    if (!targetDocId) {
      return null;
    }

    const matchedSource = project?.sources.find((s) => s.documentId === targetDocId);
    const targetTitle =
      targetDocId === doc?.id ? doc.title : (matchedSource?.title ?? doc?.title ?? '');
    const targetRenderKind: 'pdf' | 'ebook' | 'media' =
      targetDocId === doc?.id
        ? doc.renderKind === 'media'
          ? 'media'
          : doc.renderKind === 'pdf' || doc.originalFormat === 'pdf'
            ? 'pdf'
            : 'ebook'
        : matchedSource
          ? matchedSource.renderKind === 'media'
            ? 'media'
            : matchedSource.renderKind === 'pdf' || matchedSource.originalFormat === 'pdf'
              ? 'pdf'
              : 'ebook'
          : 'pdf';

    let locator: HighlightLocator;
    if (
      params.preferActiveSnip &&
      activeSnip &&
      targetRenderKind === 'pdf' &&
      targetDocId === id &&
      !parsed
    ) {
      locator = {
        kind: 'pdf',
        page: Math.max(1, activeSnip.pageNumber),
        quote: { prefix: '', exact: params.front, suffix: '' },
        rects: [],
      };
    } else if (targetRenderKind === 'media') {
      const startSec =
        parsed?.kind === 'media'
          ? parsed.seconds
          : targetDocId === id
            ? currentMediaSeconds
            : 0;
      const safeStartMs = Number.isFinite(startSec)
        ? Math.max(0, Math.round(startSec * 1000))
        : 0;
      locator = {
        kind: 'media',
        start_ms: safeStartMs,
        quote: params.front,
      };
    } else if (targetRenderKind === 'pdf') {
      const targetPage =
        parsed?.kind === 'page'
          ? parsed.page
          : targetDocId === id
            ? Math.max(1, currentPdfPage)
            : 1;
      locator = {
        kind: 'pdf',
        page: Math.max(1, targetPage),
        quote: { prefix: '', exact: params.front, suffix: '' },
        rects: [],
      };
    } else {
      const secIdx =
        parsed?.kind === 'section'
          ? parsed.sectionIndex
          : targetDocId === id
            ? Math.max(0, currentEbookSection)
            : 0;
      const safeSecIdx = Math.max(0, secIdx);
      const spineStep = (safeSecIdx + 1) * 2;
      const validCurrentCfi =
        targetDocId === id && currentEbookCfi.startsWith('epubcfi(') ? currentEbookCfi : null;
      locator = {
        kind: 'ebook',
        cfi: validCurrentCfi ?? `epubcfi(/6/${spineStep}!/4/2)`,
        section: safeSecIdx,
        chapterTitle: targetDocId === id ? locationLabel || undefined : undefined,
      };
    }

    return { targetDocId, targetTitle, locator };
  };

  const handleSaveQuickCardFromSelection = async (
    cardType: CardType,
    front: string,
    back: string
  ) => {
    if (!userId || !id || !doc) {
      return;
    }
    const sourceQuote = editingHighlight?.quote ?? pendingSelection?.quote ?? '';
    const baseLocator = editingHighlight?.locator ?? pendingSelection?.locator;
    if (!baseLocator) {
      return;
    }
    const enrichedLocator =
      baseLocator.kind === 'ebook' && locationLabel && !baseLocator.chapterTitle
        ? { ...baseLocator, chapterTitle: locationLabel }
        : baseLocator;

    const saved = await saveCardOfflineFirst({
      userId,
      documentId: id,
      documentTitle: doc.title,
      highlightId: editingHighlight?.id ?? null,
      type: cardType,
      front,
      back,
      originQuote: sourceQuote,
      locator: enrichedLocator,
    });
    setCards((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        cards: [saved, ...prev.cards.filter((c) => c.id !== saved.id)],
      }));
    }
    setPendingSelection(null);
    setEditingHighlight(null);
    setEditingHighlightRect(null);
    clearNativeReaderSelection();
    showReaderToast(t('annotations.cardSavedToast'), 'cards');
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ['document', id] });
  };

  const handleConfirmAiCard = async (
    cardType: CardType,
    front: string,
    back: string,
    options?: ConfirmAiCardOptions
  ) => {
    if (!userId) {
      return;
    }

    const activeSelection =
      options?.attachedToSelection !== false &&
      id &&
      (!options?.documentId || options.documentId === id)
        ? (options?.quoteAttachment ??
          aiSelectionContext ??
          (editingHighlight
            ? {
                quote: editingHighlight.quote,
                locator: editingHighlight.locator,
                existingHighlightId: editingHighlight.id,
              }
            : pendingSelection
              ? {
                  quote: pendingSelection.quote,
                  locator: pendingSelection.locator,
                }
              : null))
        : null;

    if (activeSelection && id && doc) {
      const enrichedLocator =
        activeSelection.locator.kind === 'ebook' &&
        locationLabel &&
        !activeSelection.locator.chapterTitle
          ? { ...activeSelection.locator, chapterTitle: locationLabel }
          : activeSelection.locator;

      const saved = await saveCardOfflineFirst({
        userId,
        documentId: id,
        documentTitle: doc.title,
        highlightId: activeSelection.existingHighlightId ?? null,
        type: cardType,
        front,
        back,
        originQuote: activeSelection.quote,
        locator: enrichedLocator,
      });
      setCards((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
      if (isProjectMode) {
        mutateProjectNotebook((prev) => ({
          ...prev,
          cards: [saved, ...prev.cards.filter((c) => c.id !== saved.id)],
        }));
      }
      void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['document', id] });
      return;
    }

    const resolved = resolveCardTargetAndLocator({
      front,
      citation: options?.citation,
      parsedCitation: options?.parsedCitation,
      sourceDocumentId: options?.documentId,
      preferCitationSource: options?.scope === 'project',
      preferActiveSnip: true,
    });
    if (!resolved) {
      return;
    }

    const originQuote =
      options?.originQuote?.trim() ||
      (options?.citation ? `${front} ${options.citation}` : front);

    const saved = await saveCardOfflineFirst({
      userId,
      documentId: resolved.targetDocId,
      documentTitle: resolved.targetTitle,
      highlightId: null,
      type: cardType,
      front,
      back,
      originQuote,
      locator: resolved.locator,
    });
    if (resolved.targetDocId === id) {
      setCards((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
    }
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        cards: [saved, ...prev.cards.filter((c) => c.id !== saved.id)],
      }));
    }
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ['document', resolved.targetDocId] });
  };

  const handleSaveStudioCard = async (params: {
    type: CardType;
    front: string;
    back: string;
    citation: string;
    sourceDocumentId?: string | null;
  }) => {
    if (!userId) {
      return;
    }
    const resolved = resolveCardTargetAndLocator({
      front: params.front,
      citation: params.citation,
      sourceDocumentId: params.sourceDocumentId,
    });
    if (!resolved) {
      return;
    }

    const saved = await saveCardOfflineFirst({
      userId,
      documentId: resolved.targetDocId,
      documentTitle: resolved.targetTitle,
      highlightId: null,
      type: params.type,
      front: params.front,
      back: params.back,
      originQuote: params.citation ? `${params.front} ${params.citation}` : params.front,
      locator: resolved.locator,
    });
    if (resolved.targetDocId === id) {
      setCards((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
    }
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        cards: [saved, ...prev.cards.filter((c) => c.id !== saved.id)],
      }));
    }
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ['document', resolved.targetDocId] });
  };

  const handleUpdateBookCard = async (card: CardItem, nextFront: string, nextBack: string) => {
    const targetDocId = card.documentId || id;
    if (!userId || !targetDocId) {
      return;
    }
    const updated = await saveCardOfflineFirst({
      userId,
      id: card.id,
      documentId: targetDocId,
      documentTitle: card.documentTitle || doc?.title || '',
      highlightId: card.highlightId ?? null,
      type: card.type,
      front: nextFront,
      back: nextBack,
      originQuote: card.originQuote ?? null,
      locator: card.locator,
    });
    if (targetDocId === id) {
      setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    }
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === updated.id ? updated : c)),
      }));
    }
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
  };

  const handleDeleteBookCard = (cardId: string) => {
    if (!userId) {
      return;
    }
    setCards((prev) => prev.filter((c) => c.id !== cardId));
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        cards: prev.cards.filter((c) => c.id !== cardId),
      }));
    }
    void deleteCardOfflineFirst(userId, cardId);
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
  };

  const jumpToBookCard = useCallback(
    (card: CardItem) => {
      setRightPanelExpanded(false);
      if (isProjectMode && card.documentId && card.documentId !== id) {
        pendingCrossSourceJumpRef.current = {
          docId: card.documentId,
          action: { kind: 'locator', locator: card.locator },
        };
        handleSelectProjectSource(card.documentId);
        return;
      }
      if (card.locator.kind === 'pdf') {
        pdfRef.current?.goToPage(card.locator.page);
        setInitialLocator({ kind: 'pdf', page: card.locator.page });
      } else if (card.locator.kind === 'ebook') {
        ebookRef.current?.jumpToCfi(card.locator.cfi);
        setInitialLocator({
          kind: 'ebook',
          cfi: card.locator.cfi,
          section: card.locator.section,
        });
      } else if (card.locator.kind === 'media') {
        mediaRef.current?.seekToMs(card.locator.start_ms);
        setInitialLocator({ kind: 'media', start_ms: card.locator.start_ms });
      }
    },
    [handleSelectProjectSource, id, isProjectMode]
  );

  const handleDismissReaderOverlays = useCallback(() => {
    setPendingSelection(null);
    setEditingHighlight(null);
    setEditingHighlightRect(null);
    setSettingsOpen(false);
    clearNativeReaderSelection();
  }, [clearNativeReaderSelection]);

  const handleCreateFreeNote = async (body: string) => {
    if (!userId || !body.trim()) {
      return;
    }
    if (!id && isProjectMode) {
      await handleAddProjectLevelNote(body);
      return;
    }
    if (!id) {
      return;
    }
    const created = await saveNoteOfflineFirst({
      userId,
      documentId: id,
      body: body.trim(),
    });
    setNotes((prev) => [created, ...prev.filter((n) => n.id !== created.id)]);
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        notes: [
          {
            id: created.id,
            documentId: created.documentId,
            documentTitle: doc?.title ?? null,
            projectId: null,
            body: created.body,
            createdAt: created.createdAt,
            updatedAt: created.updatedAt,
          },
          ...prev.notes.filter((n) => n.id !== created.id),
        ],
      }));
    }
  };

  const handleUpdateFreeNote = async (note: NoteItem, nextBody: string) => {
    if (!userId || !nextBody.trim()) {
      return;
    }
    const targetDocId = note.documentId || '';
    if (!targetDocId && isProjectMode) {
      const updated = await apiFetch<{
        id: string;
        body: string;
        updatedAt: string;
      }>(`/api/v1/notes/${encodeURIComponent(note.id)}`, {
        method: 'PATCH',
        json: { body: nextBody.trim() },
      });
      mutateProjectNotebook((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === note.id ? { ...n, body: updated.body, updatedAt: updated.updatedAt } : n
        ),
      }));
      return;
    }
    const resolvedDocId = targetDocId || id;
    if (!resolvedDocId) {
      return;
    }
    const updated = await saveNoteOfflineFirst({
      userId,
      id: note.id,
      documentId: resolvedDocId,
      body: nextBody.trim(),
      createdAt: note.createdAt,
    });
    if (resolvedDocId === id) {
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    }
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === updated.id ? { ...n, body: updated.body, updatedAt: updated.updatedAt } : n
        ),
      }));
    }
  };

  const handleDeleteFreeNote = (noteId: string) => {
    if (!userId) {
      return;
    }
    const projNote = isProjectMode
      ? projectNotebook.notes.find((n) => n.id === noteId)
      : undefined;
    setNotes((prev) => prev.filter((x) => x.id !== noteId));
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        notes: prev.notes.filter((x) => x.id !== noteId),
      }));
    }
    if (projNote && !projNote.documentId) {
      void apiFetch<void>(`/api/v1/notes/${encodeURIComponent(noteId)}`, {
        method: 'DELETE',
      }).catch(() => {});
      return;
    }
    void deleteNoteOfflineFirst(userId, noteId);
  };

  const handleDeleteHighlightById = (highlightId: string) => {
    if (!userId) {
      return;
    }
    setHighlights((prev) => prev.filter((x) => x.id !== highlightId));
    if (isProjectMode) {
      mutateProjectNotebook((prev) => ({
        ...prev,
        highlights: prev.highlights.filter((x) => x.id !== highlightId),
      }));
    }
    void deleteHighlightOfflineFirst(userId, highlightId);
  };

  const projectWorkspaceContext = useMemo<ProjectWorkspacePropsContext | null>(() => {
    if (!isProjectMode || !project) {
      return null;
    }
    return {
      projectId: project.id,
      projectTitle: project.title,
      sources: project.sources,
      notebook: projectNotebook,
      onAddProjectNote: handleAddProjectLevelNote,
      onJumpToProjectHighlight: handleJumpProjectHighlight,
      onOpenProjectSource: handleSelectProjectSource,
    };
  }, [
    handleAddProjectLevelNote,
    handleJumpProjectHighlight,
    handleSelectProjectSource,
    isProjectMode,
    project,
    projectNotebook,
  ]);

  const handlePdfSearchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pdfRef.current || !pdfSearchQuery.trim()) {
      return;
    }
    setPdfSearching(true);
    setPdfSearchRan(false);
    try {
      const found = await pdfRef.current.searchInDocument(pdfSearchQuery);
      setPdfMatches(found);
      setPdfSearchRan(true);
    } finally {
      setPdfSearching(false);
    }
  };

  const handlePageJumpSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageJumpValue, 10);
    if (Number.isFinite(parsed)) {
      setRightPanelExpanded(false);
      pdfRef.current?.goToPage(parsed);
    }
  };

  const activeChapterRange = useMemo(() => {
    if (!doc) {
      return null;
    }
    if (doc.renderKind === 'media') {
      if (mediaChapters.length === 0) {
        return null;
      }
      const curMs = currentMediaSeconds * 1000;
      let matchedIdx = 0;
      for (let i = 0; i < mediaChapters.length; i++) {
        if (mediaChapters[i]!.startMs <= curMs) {
          matchedIdx = i;
        } else {
          break;
        }
      }
      const ch = mediaChapters[matchedIdx]!;
      const effDurMs = Math.max(0, resolvedMediaDurationMs || (doc.durationMs ?? 0));
      const rawEndMs =
        ch.endMs && ch.endMs > ch.startMs
          ? ch.endMs
          : (mediaChapters[matchedIdx + 1]?.startMs ??
            Math.max(ch.startMs + 60_000, effDurMs));
      const startMin = Math.max(0, Math.floor(ch.startMs / 60_000));
      const endMin = Math.min(startMin + 30, Math.max(startMin + 1, Math.ceil(rawEndMs / 60_000)));
      return {
        title: ch.title,
        start: startMin,
        end: endMin,
      };
    }
    if (toc.length === 0) {
      return null;
    }
    const isPdfDoc = doc.renderKind === 'pdf' || doc.originalFormat === 'pdf';
    if (isPdfDoc) {
      let matchedIdx = -1;
      for (let i = 0; i < toc.length; i++) {
        const p = toc[i]?.pageNumber;
        if (typeof p === 'number' && p <= currentPdfPage) {
          matchedIdx = i;
        }
      }
      if (matchedIdx < 0) {
        return null;
      }
      const item = toc[matchedIdx]!;
      const startPage = Math.max(1, item.pageNumber ?? 1);
      const nextItem = toc[matchedIdx + 1];
      const totalPagesCap = pdfTotalPages || (doc.pageCount ?? 0);
      const rawEnd =
        nextItem && typeof nextItem.pageNumber === 'number' && nextItem.pageNumber > startPage
          ? nextItem.pageNumber - 1
          : totalPagesCap > 0
            ? Math.min(totalPagesCap, startPage + 9)
            : startPage + 9;
      return {
        title: item.label,
        start: startPage,
        end: Math.max(startPage, Math.min(rawEnd, startPage + 24)),
      };
    }

    let matchedIdx = -1;
    for (let i = 0; i < toc.length; i++) {
      const s = toc[i]?.sectionIndex;
      if (typeof s === 'number' && s <= currentEbookSection) {
        matchedIdx = i;
      }
    }
    if (matchedIdx < 0) {
      return null;
    }
    const item = toc[matchedIdx]!;
    const startSecIndex = item.sectionIndex ?? 0;
    const startSecOneBased = startSecIndex + 1;
    const endSecOneBased = computeEbookTocEndSection(toc, matchedIdx, startSecIndex);
    return {
      title: item.label,
      start: startSecOneBased,
      end: Math.max(startSecOneBased, endSecOneBased),
    };
  }, [
    currentEbookSection,
    currentMediaSeconds,
    currentPdfPage,
    doc,
    mediaChapters,
    pdfTotalPages,
    resolvedMediaDurationMs,
    toc,
  ]);

  const activeTocIndex = useMemo(() => {
    if (!doc) {
      return -1;
    }
    const kind: 'pdf' | 'ebook' | 'media' =
      doc.renderKind === 'media'
        ? 'media'
        : doc.renderKind === 'pdf' || doc.originalFormat === 'pdf'
          ? 'pdf'
          : 'ebook';
    return resolveActiveTocIndex({
      renderKind: kind,
      toc,
      mediaChapters,
      currentPdfPage,
      currentEbookSection,
      currentMediaSeconds,
    });
  }, [currentEbookSection, currentMediaSeconds, currentPdfPage, doc, mediaChapters, toc]);

  useEffect(() => {
    if (activeTocIndex < 0) {
      return;
    }
    const desktopVisible =
      isThreeColumnDesktop &&
      leftPanelOpen &&
      !focusMode &&
      (!isProjectMode || leftColumnTab === 'toc');
    const mobileVisible =
      !isThreeColumnDesktop && tocOpen && (!isProjectMode || leftColumnTab === 'toc');
    if (!desktopVisible && !mobileVisible) {
      return;
    }
    const rafId = requestAnimationFrame(() => {
      const container = desktopVisible ? desktopTocListRef.current : mobileTocListRef.current;
      const activeEl = container?.querySelector<HTMLElement>('[data-toc-active="true"]');
      if (activeEl && typeof activeEl.scrollIntoView === 'function') {
        const reducedMotion =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        activeEl.scrollIntoView({
          block: 'nearest',
          behavior: reducedMotion ? 'auto' : 'smooth',
        });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    activeTocIndex,
    focusMode,
    isProjectMode,
    isThreeColumnDesktop,
    leftColumnTab,
    leftPanelOpen,
    tocOpen,
  ]);

  const handleApplyMediaChapterRangeToStudio = (chapterIndex: number) => {
    const ch = mediaChapters[chapterIndex];
    if (!ch || !doc) {
      return;
    }
    const targetTab: 'ai' | 'tutor' =
      (rightPanelOpen || mobileAiSheetOpen) && rightPanelTab === 'tutor' ? 'tutor' : 'ai';
    const effDurMs = Math.max(0, resolvedMediaDurationMs || (doc.durationMs ?? 0));
    const rawEndMs =
      ch.endMs && ch.endMs > ch.startMs
        ? ch.endMs
        : (mediaChapters[chapterIndex + 1]?.startMs ?? Math.max(ch.startMs + 60_000, effDurMs));
    const startMin = Math.max(0, Math.floor(ch.startMs / 60_000));
    const endMin = Math.min(startMin + 30, Math.max(startMin + 1, Math.ceil(rawEndMs / 60_000)));
    mediaRef.current?.seekToMs(ch.startMs);
    setExternalRangePreset({
      token: `${ch.id}-${Date.now()}`,
      mode: 'chapter',
      start: startMin,
      end: endMin,
      chapterTitle: ch.title,
      targetTab,
    });
    openStudioTab(targetTab);
  };

  const handleApplyTocRangeToStudio = (tocIndex: number) => {
    const item = toc[tocIndex];
    if (!item || !doc) {
      return;
    }
    const targetTab: 'ai' | 'tutor' =
      (rightPanelOpen || mobileAiSheetOpen) && rightPanelTab === 'tutor' ? 'tutor' : 'ai';
    const isPdfDoc = doc.renderKind === 'pdf' || doc.originalFormat === 'pdf';
    if (isPdfDoc && typeof item.pageNumber === 'number') {
      const startPage = Math.max(1, item.pageNumber);
      const nextItem = toc[tocIndex + 1];
      const rawEnd =
        nextItem && typeof nextItem.pageNumber === 'number' && nextItem.pageNumber > startPage
          ? nextItem.pageNumber - 1
          : pdfTotalPages > 0
            ? Math.min(pdfTotalPages, startPage + 9)
            : startPage + 9;
      const cappedEnd = Math.min(rawEnd, startPage + 24);
      pdfRef.current?.goToPage(startPage);
      setExternalRangePreset({
        token: `${item.id}-${Date.now()}`,
        mode: 'chapter',
        start: startPage,
        end: Math.max(startPage, cappedEnd),
        chapterTitle: item.label,
        targetTab,
      });
      openStudioTab(targetTab);
      return;
    }
    if (!isPdfDoc && typeof item.sectionIndex === 'number') {
      const startSecOneBased = item.sectionIndex + 1;
      const endSecOneBased = computeEbookTocEndSection(toc, tocIndex, item.sectionIndex);
      ebookRef.current?.goToSection(item.sectionIndex, extractHrefFragment(item.href));
      setExternalRangePreset({
        token: `${item.id}-${Date.now()}`,
        mode: 'chapter',
        start: startSecOneBased,
        end: Math.max(startSecOneBased, endSecOneBased),
        chapterTitle: item.label,
        targetTab,
      });
      openStudioTab(targetTab);
    }
  };

  // Velo anti-sbirciata Verifica Feynman (F-170, Invariante 5, B1, B2, B3): derivato puro mai bloccante
  const showFeynmanVeil =
    feynmanVeilRequested &&
    Boolean(doc) &&
    doc?.status === 'ready' &&
    !focusMode &&
    !snipMode &&
    (isThreeColumnDesktop
      ? rightPanelOpen && rightPanelTab === 'ai'
      : mobileAiSheetOpen && rightPanelTab === 'ai');

  useEffect(() => {
    if (!showFeynmanVeil) {
      return;
    }
    mediaRef.current?.pause?.();
    setPendingSelection(null);
    setEditingHighlight(null);
    setEditingHighlightRect(null);
    clearNativeReaderSelection();
  }, [clearNativeReaderSelection, showFeynmanVeil]);

  const renderFeynmanVeil = (positionClassName: string) =>
    showFeynmanVeil ? (
      <div
        data-testid="reader-feynman-veil"
        role="region"
        aria-label={t('studio.feynmanVeilTitle')}
        className={`absolute ${positionClassName} z-30 bg-paper text-text flex flex-col items-center justify-center p-6 text-center select-none`}
      >
        <div className="max-w-sm rounded-2xl bg-surface border border-border p-5 shadow-floating flex flex-col items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-surface-muted border border-border flex items-center justify-center text-ink">
            <EyeOff size={20} strokeWidth={2} aria-hidden="true" />
          </div>
          <h2 className="m-0 text-base font-bold text-text">{t('studio.feynmanVeilTitle')}</h2>
          <p className="m-0 text-xs leading-relaxed text-text-muted">
            {t('studio.feynmanVeilBody')}
          </p>
          <button
            type="button"
            data-testid="reader-feynman-reveal-btn"
            onClick={() => setFeynmanVeilRequested(false)}
            className="min-h-touch min-w-touch px-4 rounded-xl border border-border-strong bg-surface-muted text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Eye size={15} strokeWidth={2} aria-hidden="true" />
            <span>{t('studio.feynmanShowText')}</span>
          </button>
        </div>
      </div>
    ) : null;

  const renderCitationSpotlight = (topClassName: string) =>
    citationSpotlightLabel ? (
      <div
        className={`pointer-events-none absolute ${topClassName} inset-x-0 z-20 flex justify-center px-3`}
      >
        <div
          role="status"
          data-testid="reader-citation-spotlight"
          className="bg-ink-solid text-on-ink shadow-floating rounded-pill px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 motion-reduce:animate-none"
        >
          <MapPin size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>{t('studio.citationSpotlightLabel', { location: citationSpotlightLabel })}</span>
        </div>
      </div>
    ) : null;

  if (loading) {
    return (
      <main className="min-h-screen bg-paper text-text flex items-center justify-center p-4">
        <ReaderOpeningSheet
          theme={doc?.renderKind === 'media' ? resolvedTheme : prefs.theme}
          title={doc?.title ?? project?.title}
          openingLabel={t('reader.openingBook')}
          recall={openingRecallState.recall}
          revealRecall={openingRecallState.reveal}
        />
      </main>
    );
  }

  if (offlineProjectBlocked) {
    return (
      <main
        data-testid="project-offline-notice"
        className="min-h-screen bg-paper text-text flex items-center justify-center p-6"
      >
        <section className="w-full max-w-[480px] p-6 bg-surface border border-border rounded-xl shadow-card flex flex-col gap-4">
          <h1 className="m-0 font-reading text-2xl font-semibold text-text">
            {t('offline.projectOnlineOnlyTitle')}
          </h1>
          <p className="m-0 text-base text-text-muted leading-relaxed">
            {t('offline.projectOnlineOnlyHint')}
          </p>
          {offlineFallbackDocs.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="m-0 text-sm font-semibold text-text">
                {t('offline.projectOfflineSourcesHeading')}
              </p>
              <ul className="m-0 p-0 list-none flex flex-col gap-1.5">
                {offlineFallbackDocs.map((item) => (
                  <li key={item.documentId}>
                    <Link
                      to={`/read/${encodeURIComponent(item.documentId)}`}
                      className="min-h-touch px-3 rounded-lg border border-border bg-paper text-ink font-medium text-base-sm flex items-center no-underline hover:bg-surface-muted"
                    >
                      {item.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Button variant="primary" asChild>
            <Link to="/library" className="no-underline">
              {t('reader.backToLibrary')}
            </Link>
          </Button>
        </section>
      </main>
    );
  }

  if (offlineUnavailableNotice || (offlineEvictedNotice && isOffline)) {
    return (
      <main
        data-testid="reader-offline-unavailable"
        className="min-h-screen bg-paper text-text flex items-center justify-center p-6"
      >
        <section className="w-full max-w-[460px] p-6 bg-surface border border-border rounded-xl shadow-card flex flex-col gap-4">
          <h1 className="m-0 font-reading text-2xl font-semibold text-text">
            {offlineEvictedNotice
              ? t('offline.evictedTitle')
              : t('offline.notDownloadedTitle')}
          </h1>
          <p className="m-0 text-base text-text-muted leading-relaxed">
            {offlineEvictedNotice
              ? t('offline.evictedHint')
              : t('offline.notDownloadedHint')}
          </p>
          <Button variant="primary" asChild>
            <Link to="/library" className="no-underline">
              {t('reader.backToLibrary')}
            </Link>
          </Button>
        </section>
      </main>
    );
  }

  const isMedia = doc?.renderKind === 'media';
  if (
    fatalError ||
    (isProjectMode ? !project : !doc || (!isMedia && !signedUrl && !localBlob))
  ) {
    return (
      <main className="min-h-screen bg-paper text-text flex items-center justify-center p-6">
        <ErrorState onRetry={() => window.location.reload()} />
      </main>
    );
  }

  const deepParamTimeMs = Number.parseInt(searchParams.get('t') ?? '', 10);
  const initialMediaTimeMs =
    Number.isFinite(deepParamTimeMs) && deepParamTimeMs >= 0
      ? deepParamTimeMs
      : initialLocator?.kind === 'media' && typeof initialLocator.start_ms === 'number'
        ? initialLocator.start_ms
        : 0;
  // Fase 15: i crediti Pro inclusi sbloccano Capitoli AI e trascrizione anche senza chiavi BYOK
  const proModeAllowsIncluded = aiKeys?.aiBillingMode !== 'byok';
  const hasOpenAiKey =
    Boolean(aiKeys?.keys?.some((k) => k.provider === 'openai')) ||
    (Boolean(aiKeys?.proTranscriptionAvailable) && proModeAllowsIncluded);
  const hasAnyAiKey =
    Boolean(aiKeys?.keys && aiKeys.keys.length > 0) ||
    (Boolean(aiKeys?.proIncludedAvailable) && proModeAllowsIncluded) ||
    Boolean(aiKeys?.trialAiAvailable);
  const isPdf = Boolean(doc) && !isMedia && (doc!.renderKind === 'pdf' || doc!.originalFormat === 'pdf');
  const activeRenderKind: 'pdf' | 'ebook' | 'media' = isMedia
    ? 'media'
    : isPdf
      ? 'pdf'
      : 'ebook';
  const currentStudioUnit = !doc
    ? 1
    : isMedia
      ? currentMediaSeconds
      : isPdf
        ? currentPdfPage
        : currentEbookSection + 1;
  const effectiveMediaDurationMs =
    isMedia && doc ? Math.max(0, resolvedMediaDurationMs || (doc.durationMs ?? 0)) : 0;
  const totalStudioUnits = !doc
    ? 0
    : isMedia
      ? Math.max(0, Math.floor(effectiveMediaDurationMs / 1000))
      : isPdf
        ? pdfTotalPages || (doc.pageCount ?? 0)
        : ebookRef.current?.getSectionCount() ?? Math.max(1, toc.length);

  const effectiveChromeTheme: ReaderTheme = isMedia ? resolvedTheme : prefs.theme;
  const palette = CHROME_PALETTES[effectiveChromeTheme];
  const percentInt = Math.min(100, Math.max(0, Math.round(progress * 100)));
  const sourceProgressLabel = isMedia
    ? effectiveMediaDurationMs > 0
      ? `${formatTimestampMs(currentMediaSeconds * 1000)} / ${formatTimestampMs(effectiveMediaDurationMs)}`
      : currentMediaSeconds > 0
        ? formatTimestampMs(currentMediaSeconds * 1000)
        : null
    : t('reader.percentOfBook', { percent: percentInt });
  const activeLayout: ReaderLayout = isPdf ? prefs.pdfLayout : prefs.layout;
  const readerViewControl: ReaderViewSettingsControl | null =
    doc && !isMedia
      ? {
          theme: prefs.theme,
          layout: activeLayout,
          onChangeTheme: (nextTheme) => updatePrefs({ theme: nextTheme }),
          onChangeLayout: (nextLayout) =>
            updatePrefs(isPdf ? { pdfLayout: nextLayout } : { layout: nextLayout }),
        }
      : null;

  const renderReaderSettingsControls = () => (
    <div className="flex flex-col gap-4">
      {!isMedia && (
        <>
          <div className="flex flex-col gap-1.5">
        <span className="text-base-sm font-semibold text-text">{t('reader.themeLabel')}</span>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: 'light', label: t('reader.themeLight') },
              { id: 'sepia', label: t('reader.themeSepia') },
              { id: 'dark', label: t('reader.themeDark') },
            ] as Array<{ id: ReaderTheme; label: string }>
          ).map((opt) => (
            <Button
              key={opt.id}
              variant={prefs.theme === opt.id ? 'primary' : 'secondary'}
              onClick={() => updatePrefs({ theme: opt.id })}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-base-sm font-semibold text-text">{t('reader.layoutLabel')}</span>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: 'paginated', label: t('reader.layoutPaginated') },
              { id: 'scrolled', label: t('reader.layoutScrolled') },
            ] as Array<{ id: ReaderLayout; label: string }>
          ).map((opt) => (
            <Button
              key={opt.id}
              variant={activeLayout === opt.id ? 'primary' : 'secondary'}
              onClick={() => updatePrefs(isPdf ? { pdfLayout: opt.id } : { layout: opt.id })}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      {isPdf ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-base-sm font-semibold text-text">
              {t('reader.fitModeLabel')}
            </span>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant={pdfFitMode === 'fit-width' ? 'primary' : 'secondary'}
                data-testid="reader-fit-width-btn"
                onClick={() => handleSetPdfFitMode('fit-width')}
              >
                {t('reader.fitWidthLabel')}
              </Button>
              <Button
                variant={pdfFitMode === 'fit-page' ? 'primary' : 'secondary'}
                data-testid="reader-fit-page-btn"
                onClick={() => handleSetPdfFitMode('fit-page')}
              >
                {t('reader.fitPageLabel')}
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-base-sm font-semibold text-text">Zoom</span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                iconOnly
                aria-label={t('reader.zoomOutAria')}
                onClick={() => handleSetZoomScale(zoomScale - 0.15)}
              >
                <Minus size={18} strokeWidth={2} aria-hidden="true" />
              </Button>
              <Button variant="secondary" onClick={() => handleSetZoomScale(1)}>
                {Math.round(zoomScale * 100)}%
              </Button>
              <Button
                variant="secondary"
                iconOnly
                aria-label={t('reader.zoomInAria')}
                onClick={() => handleSetZoomScale(zoomScale + 0.15)}
              >
                <Plus size={18} strokeWidth={2} aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <span className="text-base-sm font-semibold text-text">
              {t('reader.fontFamilyLabel')}
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'Literata', label: 'Literata' },
                  { id: 'Inter', label: 'Inter' },
                  { id: 'Georgia', label: 'Georgia' },
                  { id: 'system', label: t('reader.fontSystem') },
                ] as Array<{ id: ReaderFontFamily; label: string }>
              ).map((opt) => (
                <Button
                  key={opt.id}
                  variant={prefs.fontFamily === opt.id ? 'primary' : 'secondary'}
                  onClick={() => updatePrefs({ fontFamily: opt.id })}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-base-sm font-semibold text-text">
              {t('reader.fontSizeLabel')} ({prefs.fontSize} px)
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                iconOnly
                aria-label={t('reader.decreaseFontAria')}
                onClick={() => updatePrefs({ fontSize: Math.max(15, prefs.fontSize - 1) })}
              >
                <Minus size={18} strokeWidth={2} aria-hidden="true" />
              </Button>
              <Button
                variant="secondary"
                iconOnly
                aria-label={t('reader.increaseFontAria')}
                onClick={() => updatePrefs({ fontSize: Math.min(28, prefs.fontSize + 1) })}
              >
                <Plus size={18} strokeWidth={2} aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-base-sm font-semibold text-text">
              {t('reader.lineHeightLabel')} ({prefs.lineHeight})
            </span>
            <div className="grid grid-cols-3 gap-2">
              {[1.45, 1.65, 1.85].map((lh) => (
                <Button
                  key={lh}
                  variant={prefs.lineHeight === lh ? 'primary' : 'secondary'}
                  onClick={() => updatePrefs({ lineHeight: lh })}
                >
                  {lh}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-base-sm font-semibold text-text">
              {t('reader.marginLabel')}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'narrow', label: t('reader.marginNarrow') },
                  { id: 'medium', label: t('reader.marginMedium') },
                  { id: 'wide', label: t('reader.marginWide') },
                ] as Array<{ id: ReaderMargin; label: string }>
              ).map((opt) => (
                <Button
                  key={opt.id}
                  variant={prefs.margin === opt.id ? 'primary' : 'secondary'}
                  onClick={() => updatePrefs({ margin: opt.id })}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
        </>
      )}

      {!isProjectMode && doc && isReaderOfflineReady && (
        <div
          data-testid="reader-settings-offline-section"
          className={`${isMedia ? '' : 'pt-3 border-t border-divider '}flex flex-col gap-2`}
        >
          <div className="flex items-center gap-2 text-sm font-medium text-text">
            <CheckCircle2
              size={16}
              strokeWidth={2}
              className="text-success shrink-0"
              aria-hidden="true"
            />
            <span>
              {t('offline.readyStatus', { size: readerOfflineRecord?.sizeLabel ?? '' })}
            </span>
          </div>
          {!isOffline && (
            <Button
              type="button"
              variant="ghost"
              data-testid="reader-settings-offline-remove"
              disabled={readerOfflineRemoving}
              onClick={() => void handleReaderOfflineRemove()}
              className="w-full justify-center text-danger border border-border"
            >
              <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
              <span>{t('offline.removeButton')}</span>
            </Button>
          )}
        </div>
      )}
    </div>
  );

  const renderProjectSourcesList = (closeMobileSheetOnSelect: boolean) => {
    if (!project) {
      return null;
    }
    return (
      <div className="flex flex-col gap-2">

        {project.sources.some((s) => s.renderKind === 'media') ? (
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              variant="secondary"
              data-testid="project-manage-sources-btn"
              title={t('projects.manageSourcesButton')}
              onClick={() => {
                if (closeMobileSheetOnSelect) {
                  setTocOpen(false);
                }
                setSourcesModalOpen(true);
              }}
              className="w-full min-w-0 justify-center px-2 text-xs"
            >
              <Plus size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{t('projects.manageSourcesShort')}</span>
            </Button>

            <Button
              variant="secondary"
              data-testid="project-batch-subtitles-btn"
              title={t('playlist.batchSubtitlesButton')}
              onClick={() => {
                if (closeMobileSheetOnSelect) {
                  setTocOpen(false);
                }
                setBatchSubtitlesOpen(true);
              }}
              className="w-full min-w-0 justify-center px-2 text-xs"
            >
              <Subtitles size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{t('projects.batchSubtitlesShort')}</span>
            </Button>
          </div>
        ) : (
          <Button
            variant="secondary"
            data-testid="project-manage-sources-btn"
            onClick={() => {
              if (closeMobileSheetOnSelect) {
                setTocOpen(false);
              }
              setSourcesModalOpen(true);
            }}
            className="w-full justify-center text-xs"
          >
            <Plus size={15} strokeWidth={2} aria-hidden="true" />
            <span>{t('projects.manageSourcesButton')}</span>
          </Button>
        )}

        {project.sources.length === 0 ? (
          <p className="m-0 text-xs text-text-muted py-2">
            {t('projects.emptyProjectDeskDescription')}
          </p>
        ) : (
          (() => {
            const normalizedFilter = projectSourceFilterQuery.trim().toLowerCase();
            const mediaSources = project.sources.filter((s) => s.renderKind === 'media');
            const hasMixedTranscriptStates =
              mediaSources.some((s) => s.transcriptStatus === 'ready') &&
              mediaSources.some((s) => s.transcriptStatus !== 'ready');
            const showSourcesSearchBar =
              project.sources.length >= 6 ||
              projectSourceFilterQuery.length > 0 ||
              onlyReadyTranscriptSources;
            const showTranscriptFilterBtn =
              showSourcesSearchBar &&
              (hasMixedTranscriptStates || onlyReadyTranscriptSources);
            const isSourceFilterActive =
              normalizedFilter.length > 0 || onlyReadyTranscriptSources;
            const visibleProjectSources = project.sources.filter((src) => {
              if (
                onlyReadyTranscriptSources &&
                src.renderKind === 'media' &&
                src.transcriptStatus !== 'ready'
              ) {
                return false;
              }
              if (normalizedFilter) {
                const hay = `${src.title} ${src.author ?? ''}`.toLowerCase();
                if (!hay.includes(normalizedFilter)) {
                  return false;
                }
              }
              return true;
            });
            const targetSourcesForToggle = isSourceFilterActive
              ? visibleProjectSources
              : project.sources;
            const allTargetAiEnabled =
              targetSourcesForToggle.length > 0 &&
              targetSourcesForToggle.every((s) => s.aiEnabled);
            const someTargetAiEnabled = targetSourcesForToggle.some((s) => s.aiEnabled);
            const activeSourceInProject = project.sources.find((s) => s.documentId === id);
            const showOnlyActiveBtn = Boolean(
              activeSourceInProject && project.sources.length > 1
            );

            return (
              <div className="flex flex-col gap-1.5">
                {showSourcesSearchBar && (
                  <div className="flex items-center gap-1.5">
                    <div className="flex-1 min-w-0 flex items-center gap-1.5 min-h-touch px-2.5 rounded-lg border border-border bg-paper focus-within:border-ink">
                      <Search
                        size={14}
                        strokeWidth={2}
                        className="text-text-muted shrink-0"
                        aria-hidden="true"
                      />
                      <label htmlFor={projectSourcesFilterId} className="sr-only">
                        {t('projects.filterSourcesAria')}
                      </label>
                      <input
                        id={projectSourcesFilterId}
                        data-testid="project-sources-filter-input"
                        type="search"
                        value={projectSourceFilterQuery}
                        onChange={(e) => setProjectSourceFilterQuery(e.target.value)}
                        placeholder={t('projects.filterSourcesPlaceholder')}
                        className="flex-1 min-w-0 min-h-touch border-0 bg-transparent text-xs text-text outline-none placeholder:text-text-muted"
                      />
                      {projectSourceFilterQuery.length > 0 && (
                        <button
                          type="button"
                          aria-label={t('reader.close')}
                          onClick={() => setProjectSourceFilterQuery('')}
                          className="min-w-touch min-h-touch -mr-1.5 inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
                        >
                          <X size={14} strokeWidth={2} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {showTranscriptFilterBtn && (
                      <button
                        type="button"
                        data-testid="project-sources-filter-transcript"
                        aria-pressed={onlyReadyTranscriptSources}
                        aria-label={t('projects.filterSourcesWithTranscript')}
                        title={t('projects.filterSourcesWithTranscript')}
                        onClick={() => setOnlyReadyTranscriptSources((v) => !v)}
                        className={`min-w-touch min-h-touch inline-flex items-center justify-center rounded-lg border cursor-pointer shrink-0 transition-colors ${
                          onlyReadyTranscriptSources
                            ? 'bg-ink-solid text-on-ink border-transparent'
                            : 'bg-paper text-text-muted hover:text-text border-border'
                        }`}
                      >
                        <Subtitles size={16} strokeWidth={2} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}

                {project.sources.length > 1 && (
                  <div className="flex items-center justify-between gap-1 border-b border-divider pb-0.5">
                    <button
                      type="button"
                      role="checkbox"
                      data-testid="project-sources-toggle-all-ai"
                      aria-checked={
                        allTargetAiEnabled
                          ? 'true'
                          : someTargetAiEnabled
                            ? 'mixed'
                            : 'false'
                      }
                      title={
                        allTargetAiEnabled
                          ? t('projects.deselectAllSourcesAi')
                          : t('projects.selectAllSourcesAi')
                      }
                      disabled={targetSourcesForToggle.length === 0}
                      onClick={() => {
                        if (followActiveSourceRef.current) {
                          setFollowActiveSourceAndPersist(false);
                        }
                        void handleBatchToggleProjectSourcesAi({
                          aiEnabled: !allTargetAiEnabled,
                          documentIds: isSourceFilterActive
                            ? targetSourcesForToggle.map((s) => s.documentId)
                            : undefined,
                        });
                      }}
                      className="flex-1 min-w-0 min-h-touch pr-1.5 pl-0 bg-transparent border-0 inline-flex items-center cursor-pointer text-left disabled:opacity-50"
                    >
                      <span
                        aria-hidden="true"
                        className="pl-[1px] w-touch inline-flex items-center justify-center shrink-0"
                      >
                        <span
                          data-testid="project-sources-master-checkbox-box"
                          className={`w-[18px] h-[18px] rounded inline-flex items-center justify-center border transition-colors ${
                            allTargetAiEnabled
                              ? 'bg-ink-solid border-ink-solid text-on-ink'
                              : someTargetAiEnabled
                                ? 'bg-surface-muted border-ink text-ink'
                                : 'bg-paper border-border-strong text-transparent'
                          }`}
                        >
                          {allTargetAiEnabled ? (
                            <Check size={12} strokeWidth={3} aria-hidden="true" />
                          ) : someTargetAiEnabled ? (
                            <Minus size={12} strokeWidth={3} aria-hidden="true" />
                          ) : null}
                        </span>
                      </span>
                      <span
                        data-testid="project-sources-ai-counter"
                        className="text-[11px] font-semibold text-text-muted tabular-nums truncate"
                      >
                        {t('projects.aiSourcesCounter', {
                          enabled: String(project.aiEnabledCount),
                          total: String(project.sources.length),
                        })}
                      </span>
                      <span className="sr-only">
                        {' — '}
                        {allTargetAiEnabled
                          ? t('projects.deselectAllSourcesAi')
                          : t('projects.selectAllSourcesAi')}
                      </span>
                    </button>

                    {showOnlyActiveBtn && (
                      <button
                        type="button"
                        data-testid="project-sources-only-active-ai"
                        aria-pressed={followActiveSource}
                        title={t('projects.onlyActiveSourceAiTitle')}
                        onClick={handleToggleFollowActiveSource}
                        className={`min-h-touch min-w-touch px-2 rounded-md border text-[11px] font-semibold cursor-pointer shrink-0 transition-colors ${
                          followActiveSource
                            ? 'bg-ink-solid text-on-ink border-ink-solid'
                            : 'bg-transparent text-ink border-transparent hover:bg-surface-muted'
                        }`}
                      >
                        {t('projects.onlyActiveSourceAi')}
                      </button>
                    )}
                  </div>
                )}

                {visibleProjectSources.length === 0 ? (
                  <p className="m-0 text-xs text-text-muted py-2">
                    {t('projects.noMatchingSourcesFilter')}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {visibleProjectSources.map((src) => {
                      const isActive = src.documentId === id;
                      const SourceIcon =
                        src.renderKind === 'media'
                          ? Video
                          : src.renderKind === 'pdf' || src.originalFormat === 'pdf'
                            ? FileText
                            : BookOpen;
                      return (
                        <div
                          key={src.documentId}
                          data-testid={`project-source-row-${src.documentId}`}
                          className={`flex items-center rounded-xl border transition-colors ${
                            isActive
                              ? 'border-ink bg-surface-muted'
                              : 'border-border bg-surface hover:bg-surface-muted'
                          }`}
                        >
                          <button
                            type="button"
                            data-testid={`project-source-ai-toggle-${src.documentId}`}
                            aria-label={t('projects.aiEnabledCheckboxAria', { title: src.title })}
                            aria-pressed={src.aiEnabled}
                            onClick={() =>
                              void handleToggleProjectSourceAi(src.documentId, !src.aiEnabled)
                            }
                            className="min-w-touch min-h-touch inline-flex items-center justify-center bg-transparent border-0 cursor-pointer shrink-0"
                          >
                            <span
                              aria-hidden="true"
                              className={`w-[18px] h-[18px] rounded inline-flex items-center justify-center border ${
                                src.aiEnabled
                                  ? 'bg-ink-solid border-ink-solid text-on-ink'
                                  : 'bg-paper border-border-strong text-transparent'
                              }`}
                            >
                              {src.aiEnabled && (
                                <Check size={12} strokeWidth={3} aria-hidden="true" />
                              )}
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid={`project-source-open-${src.documentId}`}
                            aria-current={isActive ? 'true' : undefined}
                            onClick={() => {
                              handleSelectProjectSource(src.documentId);
                              if (closeMobileSheetOnSelect) {
                                setTocOpen(false);
                              }
                            }}
                            className="min-h-touch flex-grow min-w-0 pr-2.5 py-1.5 bg-transparent border-0 text-left flex items-center justify-between gap-1.5 cursor-pointer text-text"
                          >
                            <span className="min-w-0 flex items-center gap-1.5">
                              <SourceIcon
                                size={14}
                                strokeWidth={2}
                                aria-hidden="true"
                                className={isActive ? 'text-ink shrink-0' : 'text-text-muted shrink-0'}
                              />
                              <span className="min-w-0 flex flex-col">
                                <span
                                  className={`text-xs truncate ${
                                    isActive ? 'font-semibold text-ink' : 'font-medium text-text'
                                  }`}
                                >
                                  {src.title}
                                </span>
                                {src.renderKind === 'media' && src.status === 'ready' && (
                                  <span
                                    data-testid={`project-source-transcript-badge-${src.documentId}`}
                                    className={`text-[10px] truncate ${
                                      src.transcriptStatus === 'ready'
                                        ? 'text-success font-medium'
                                        : 'text-text-muted'
                                    }`}
                                  >
                                    {src.transcriptStatus === 'ready'
                                      ? t('playlist.transcriptReadyShort')
                                      : t('playlist.transcriptMissingShort')}
                                  </span>
                                )}
                              </span>
                            </span>

                            {src.status !== 'ready' ? (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-pill bg-amber-tint text-amber-text shrink-0">
                                {t('projects.sourceProcessingBadge')}
                              </span>
                            ) : (
                              isActive && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-pill bg-paper border border-border text-ink shrink-0">
                                  {t('projects.activeSourceBadge')}
                                </span>
                              )
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()
        )}
      </div>
    );
  };

  const readerMainRect = (() => {
    const r = readerMainRef.current?.getBoundingClientRect();
    return r && r.width > 0
      ? {
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
          width: r.width,
          height: r.height,
        }
      : null;
  })();

  const showChromeBars = chromeVisible && !focusMode;
  const showMobileZoomPill =
    !isThreeColumnDesktop &&
    isPdf &&
    !settingsOpen &&
    !snipMode &&
    !pendingSelection &&
    !editingHighlight &&
    !mobileAiSheetOpen &&
    !tocOpen &&
    (showChromeBars || mobileZoomPillVisible);

  return (
    <div
      data-testid="reader-shell"
      data-reader-theme={effectiveChromeTheme}
      className="ancora-reader-shell relative"
      style={{ backgroundColor: palette.bg, color: palette.text }}
    >
      <GuestBanner compact />
      {/* Barra superiore: Desktop completo / Mobile Opzione A pulito (← · Titolo largo · Indice · Aa · AI) */}
      {showChromeBars && (
        <header
          className="min-h-[56px] px-2 sidebar:px-5 py-1 flex items-center gap-1 border-b shrink-0"
          style={{ backgroundColor: palette.bar, borderColor: palette.border }}
        >
          <Link
            to="/library"
            onClick={() => {
              if (id) {
                flushPendingPosition(id);
              }
            }}
            aria-label={t('reader.backToLibrary')}
            className="min-w-touch min-h-touch px-2 inline-flex items-center justify-center gap-1 rounded-md no-underline font-medium shrink-0"
            style={{ color: palette.text }}
          >
            <ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
            <span className="hidden sidebar:inline text-base-sm">{t('nav.library')}</span>
          </Link>

          <div className="flex-grow min-w-0 flex items-center gap-1 px-1">
            {isProjectMode && project ? (
              isThreeColumnDesktop ? (
                <>
                  <button
                    ref={projectMetaBtnRef}
                    type="button"
                    data-testid="project-header-meta-btn"
                    aria-label={t('projects.projectInfoPopoverAria')}
                    title={t('projects.projectInfoPopoverAria')}
                    aria-expanded={projectMetaOpen}
                    onClick={() => {
                      setSettingsOpen(false);
                      setProjectDescDraft(project.description ?? '');
                      setProjectMetaOpen((v) => !v);
                    }}
                    className={`min-w-touch min-h-touch shrink-0 inline-flex items-center justify-center rounded-md border-0 bg-transparent cursor-pointer ${
                      effectiveChromeTheme === 'dark' ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-3.5 h-3.5 rounded-full shadow-xs ring-2 ring-black/10"
                      style={{
                        borderRadius: '9999px',
                        backgroundColor: PROJECT_DOT_HEX[project.color] ?? PROJECT_DOT_HEX.ink,
                      }}
                    />
                  </button>

                  <div className="min-w-0 flex-grow flex flex-col justify-center gap-[2px]">
                    <h1 className="m-0 text-base font-semibold leading-snug min-w-0 flex items-center">
                      {editingProjectTitle ? (
                        <input
                          ref={projectTitleInputRef}
                          data-testid="project-header-title-input"
                          data-inline-target="true"
                          type="text"
                          maxLength={200}
                          aria-label={t('projects.titleLabel')}
                          value={projectTitleDraft}
                          onChange={(e) => setProjectTitleDraft(e.target.value)}
                          onBlur={() => void commitInlineProjectTitleEdit()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitInlineProjectTitleEdit();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditingProjectTitle(false);
                              setProjectTitleDraft(project.title);
                            }
                          }}
                          className="h-7 min-w-[28px] w-full max-w-[380px] px-1.5 rounded-md border text-base font-semibold leading-snug outline-none"
                          style={{
                            backgroundColor: palette.bg,
                            color: palette.text,
                            borderColor: effectiveChromeTheme === 'dark' ? '#8FB3E0' : '#1F3A5F',
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          data-testid="project-header-title-btn"
                          data-inline-target="true"
                          title={t('projects.renameInlineHint')}
                          onClick={startInlineProjectTitleEdit}
                          className={`h-7 min-w-[28px] max-w-full px-1.5 rounded-md border border-transparent inline-flex items-center gap-1.5 bg-transparent text-left text-base font-semibold leading-snug cursor-text ${
                            effectiveChromeTheme === 'dark'
                              ? 'hover:border-white/25 hover:bg-white/[0.07]'
                              : effectiveChromeTheme === 'sepia'
                                ? 'hover:border-[#B7A686] hover:bg-black/[0.05]'
                                : 'hover:border-[#C9C1B2] hover:bg-black/[0.04]'
                          }`}
                          style={{ color: palette.text }}
                        >
                          <span className="truncate">{project.title}</span>
                          <Pencil
                            size={13}
                            strokeWidth={2}
                            aria-hidden="true"
                            className="opacity-55 shrink-0"
                          />
                        </button>
                      )}
                    </h1>
                    <span
                      data-testid="project-header-subtitle"
                      className="pl-[7px] text-xs leading-tight truncate"
                      style={{ color: palette.quiet }}
                    >
                      {doc
                        ? [doc.title, locationLabel, sourceProgressLabel]
                            .filter(Boolean)
                            .join(' · ')
                        : t('projects.sourcesCountBadge', { count: project.sources.length })}
                    </span>
                  </div>
                </>
              ) : (
                <div className="min-w-0 flex-grow flex flex-col">
                  <h1 className="m-0 text-base font-semibold truncate flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{
                        borderRadius: '9999px',
                        backgroundColor: PROJECT_DOT_HEX[project.color] ?? PROJECT_DOT_HEX.ink,
                      }}
                    />
                    <span className="truncate">{project.title}</span>
                  </h1>
                  <span
                    data-testid="project-header-subtitle"
                    className="text-xs truncate"
                    style={{ color: palette.quiet }}
                  >
                    {doc
                      ? [doc.title, locationLabel, sourceProgressLabel]
                          .filter(Boolean)
                          .join(' · ')
                      : t('projects.sourcesCountBadge', { count: project.sources.length })}
                  </span>
                </div>
              )
            ) : (
              doc && (
                <div className="min-w-0 flex-grow flex flex-col">
                  <h1 className="m-0 text-base font-semibold truncate">{doc.title}</h1>
                  <span
                    data-testid="reader-header-subtitle"
                    className="text-xs truncate"
                    style={{ color: palette.quiet }}
                  >
                    {[doc.author, locationLabel, sourceProgressLabel]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              )
            )}
          </div>

          {/* Ingresso unico canonico Modalità Esame nell'header (F-160..F-165, NF-30 >= 44px):
              ghost discreto se nessun esame è configurato, pillola countdown se attivo */}
          {isProjectMode &&
            project &&
            (() => {
              const hasActiveExam = Boolean(activeProjectExam);
              const examLabel = activeProjectExam
                ? activeProjectExam.phase === 'EXAM_DAY' || activeProjectExam.daysLeft === 0
                  ? t('projects.examHeaderToday')
                  : activeProjectExam.daysLeft > 0
                    ? t('projects.examHeaderCountdown', {
                        days: String(activeProjectExam.daysLeft),
                      })
                    : t('projects.examHeaderButton')
                : t('projects.examHeaderButton');
              const examTooltip =
                activeProjectExam && activeProjectExam.daysLeft > 0
                  ? t('projects.examHeaderCountdownAria', {
                      days: String(activeProjectExam.daysLeft),
                    })
                  : t('projects.examHeaderAria');
              const examStyle = hasActiveExam
                ? effectiveChromeTheme === 'dark'
                  ? {
                      backgroundColor: 'rgba(143, 179, 224, 0.16)',
                      borderColor: '#8FB3E0',
                      color: '#8FB3E0',
                    }
                  : effectiveChromeTheme === 'sepia'
                    ? {
                        backgroundColor: '#DFD2B5',
                        borderColor: '#1F3A5F',
                        color: '#1F3A5F',
                      }
                    : {
                        backgroundColor: '#E8EDF4',
                        borderColor: '#1F3A5F',
                        color: '#1F3A5F',
                      }
                : {
                    backgroundColor: 'transparent',
                    borderColor: 'transparent',
                    color: palette.quiet,
                  };
              return (
                <Link
                  to={`/projects/${encodeURIComponent(project.id)}/exam`}
                  data-testid="project-header-exam-link"
                  data-exam-active={hasActiveExam ? 'true' : 'false'}
                  onClick={() => {
                    if (id) {
                      flushPendingPosition(id);
                    }
                  }}
                  title={examTooltip}
                  className={`min-w-touch min-h-touch px-2 sidebar:px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md border text-xs no-underline shrink-0 transition-colors ${
                    hasActiveExam ? 'font-semibold' : 'font-medium hover:bg-border/60'
                  }`}
                  style={examStyle}
                >
                  <GraduationCap size={18} strokeWidth={2} aria-hidden="true" />
                  <span className="sr-only sidebar:not-sr-only sidebar:whitespace-nowrap">
                    {examLabel}
                  </span>
                </Link>
              );
            })()}

          {/* Controlli rapidi PDF su Desktop: Adatta pagina/larghezza + Zoom + Strumento Mano */}
          {isPdf && isThreeColumnDesktop && !settingsOpen && (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                data-testid="header-pdf-fit-toggle"
                title={
                  pdfFitMode === 'fit-page' ? t('reader.fitWidthLabel') : t('reader.fitPageLabel')
                }
                onClick={() =>
                  handleSetPdfFitMode(pdfFitMode === 'fit-page' ? 'fit-width' : 'fit-page')
                }
                className="min-w-touch min-h-touch px-2.5 inline-flex items-center justify-center rounded-md border text-xs font-medium cursor-pointer bg-transparent"
                style={{ color: palette.text, borderColor: palette.border }}
              >
                {pdfFitMode === 'fit-page' ? t('reader.fitPageLabel') : t('reader.fitWidthLabel')}
              </button>

              <button
                type="button"
                aria-label={t('reader.zoomOutAria')}
                onClick={() => handleSetZoomScale(zoomScale - 0.15)}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
                style={{ color: palette.text }}
              >
                <Minus size={18} strokeWidth={2} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleSetZoomScale(1)}
                className="min-w-touch min-h-touch px-1.5 inline-flex items-center justify-center rounded-md bg-transparent border-0 text-sm font-semibold cursor-pointer tabular-nums"
                style={{ color: palette.text }}
              >
                {Math.round(zoomScale * 100)}%
              </button>
              <button
                type="button"
                aria-label={t('reader.zoomInAria')}
                onClick={() => handleSetZoomScale(zoomScale + 0.15)}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
                style={{ color: palette.text }}
              >
                <Plus size={18} strokeWidth={2} aria-hidden="true" />
              </button>

              <button
                type="button"
                data-testid="reader-hand-tool-toggle"
                aria-label={handMode ? t('reader.selectToolAria') : t('reader.handToolAria')}
                title={handMode ? t('reader.selectToolAria') : t('reader.handToolAria')}
                aria-pressed={handMode}
                onClick={() => {
                  setRightPanelExpanded(false);
                  setSnipMode(false);
                  setHandMode((v) => !v);
                }}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md border-0 cursor-pointer"
                style={{
                  backgroundColor: handMode ? '#1F3A5F' : 'transparent',
                  color: handMode ? '#FFFFFF' : palette.text,
                }}
              >
                {handMode ? (
                  <Hand size={18} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <MousePointer2 size={18} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </div>
          )}

          {/* Su Desktop: Ritaglia (PDF) e Cerca (PDF e Trascrizione Video); su Mobile resta pulito per 360px (NF-30) */}
          {isThreeColumnDesktop && isPdf && !user?.isGuest && !isOffline && (
            <button
              type="button"
              data-testid="reader-snip-button"
              aria-label={t('studio.snipHeaderAria')}
              title={t('studio.snipHeaderAria')}
              aria-pressed={snipMode}
              onClick={() => {
                setRightPanelExpanded(false);
                setSettingsOpen(false);
                setHandMode(false);
                setPendingSelection(null);
                setEditingHighlight(null);
                setEditingHighlightRect(null);
                setSnipMode((v) => !v);
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md border-0 cursor-pointer shrink-0"
              style={{
                backgroundColor: snipMode ? '#F2B544' : 'transparent',
                color: snipMode ? '#1E2228' : palette.text,
              }}
            >
              <Crop size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          {isThreeColumnDesktop && (isPdf || isMedia) && (
            <button
              type="button"
              aria-label={isMedia ? t('media.searchTranscriptAria') : t('reader.searchInBookAria')}
              onClick={() => {
                if (isMedia) {
                  setRightPanelExpanded(false);
                  mediaRef.current?.focusSearch?.();
                  return;
                }
                setLeftPanelOpen(true);
                if (isProjectMode) {
                  setLeftColumnTab('toc');
                }
                requestAnimationFrame(() => {
                  desktopSearchInputRef.current?.focus();
                });
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer shrink-0"
              style={{ color: palette.text }}
            >
              <Search size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            aria-label={t('reader.tocAriaLabel')}
            aria-expanded={isThreeColumnDesktop ? leftPanelOpen : tocOpen}
            onClick={() => {
              if (isThreeColumnDesktop) {
                setLeftPanelOpen((v) => !v);
              } else {
                setTocOpen(true);
              }
            }}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer shrink-0"
            style={{ color: palette.text }}
          >
            <ListIcon size={20} strokeWidth={2} aria-hidden="true" />
          </button>

          {doc && !isMedia && (
            <button
              ref={aaToggleBtnRef}
              type="button"
              aria-label={t('reader.textSettingsAria')}
              aria-expanded={settingsOpen}
              onClick={() =>
                setSettingsOpen((v) => {
                  if (!v) {
                    setPendingSelection(null);
                    setEditingHighlight(null);
                    setEditingHighlightRect(null);
                    clearNativeReaderSelection();
                  }
                  return !v;
                })
              }
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 font-serif text-lg font-semibold cursor-pointer shrink-0"
              style={{ color: palette.text }}
            >
              Aa
            </button>
          )}

          {doc && canShowReaderOfflineBtn && (
            <button
              ref={offlineToggleBtnRef}
              type="button"
              data-testid="reader-offline-btn"
              aria-label={
                isReaderOfflineDownloading
                  ? t('offline.quickCancelAria', {
                      title: doc.title,
                      percent: String(readerOfflineProgress ?? 0),
                    })
                  : isReaderOfflineReady
                    ? t('offline.readerReadyAria', {
                        size: readerOfflineRecord?.sizeLabel ?? '',
                      })
                    : t('offline.quickDownloadAria', { title: doc.title })
              }
              title={
                isReaderOfflineDownloading
                  ? t('offline.quickCancelAria', {
                      title: doc.title,
                      percent: String(readerOfflineProgress ?? 0),
                    })
                  : isReaderOfflineReady
                    ? t('offline.readerReadyAria', {
                        size: readerOfflineRecord?.sizeLabel ?? '',
                      })
                    : t('offline.quickDownloadAria', { title: doc.title })
              }
              onClick={() => void handleReaderOfflineHeaderAction()}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer shrink-0"
              style={{
                color: isReaderOfflineReady
                  ? effectiveChromeTheme === 'dark'
                    ? '#6EE7B7'
                    : '#2E6F40'
                  : palette.text,
              }}
            >
              {isReaderOfflineDownloading ? (
                <Loader2 size={19} strokeWidth={2} className="animate-spin" aria-hidden="true" />
              ) : isReaderOfflineReady ? (
                <CheckCircle2 size={19} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Download size={19} strokeWidth={2} aria-hidden="true" />
              )}
            </button>
          )}

          {isThreeColumnDesktop && (
            <button
              type="button"
              data-testid="reader-focus-mode-btn"
              aria-label={t('reader.focusModeEnterAria')}
              title={t('reader.focusModeEnterAria')}
              onClick={() => {
                setRightPanelExpanded(false);
                setFocusMode(true);
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer shrink-0"
              style={{ color: palette.text }}
            >
              <Maximize2 size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          {(isThreeColumnDesktop || isMedia) && (
            <button
              type="button"
              aria-label={t('reader.annotationsAria')}
              aria-expanded={
                isThreeColumnDesktop
                  ? rightPanelOpen && rightPanelTab === 'notebook'
                  : mobileAiSheetOpen && rightPanelTab === 'notebook'
              }
              onClick={() => {
                if (isThreeColumnDesktop) {
                  if (rightPanelOpen && rightPanelTab === 'notebook') {
                    setRightPanelExpanded(false);
                    setRightPanelOpen(false);
                  } else {
                    setRightPanelTab('notebook');
                    setRightPanelOpen(true);
                  }
                } else if (mobileAiSheetOpen && rightPanelTab === 'notebook') {
                  setMobileAiSheetOpen(false);
                } else {
                  setRightPanelTab('notebook');
                  setMobileAiSheetOpen(true);
                }
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer shrink-0"
              style={{ color: palette.text }}
            >
              <Highlighter size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            data-testid="reader-ai-button"
            aria-expanded={
              isThreeColumnDesktop
                ? rightPanelOpen && (rightPanelTab === 'ai' || rightPanelTab === 'tutor')
                : mobileAiSheetOpen
            }
            onClick={() => {
              setAiInitialAction(null);
              if (isThreeColumnDesktop) {
                if (rightPanelOpen && (rightPanelTab === 'ai' || rightPanelTab === 'tutor')) {
                  setRightPanelExpanded(false);
                  setRightPanelOpen(false);
                } else {
                  setRightPanelTab('ai');
                  setRightPanelOpen(true);
                }
              } else {
                setRightPanelTab('ai');
                setMobileAiSheetOpen((v) => !v);
              }
            }}
            className="min-h-touch min-w-touch px-3 inline-flex items-center justify-center gap-1.5 rounded-md border-0 text-sm font-medium cursor-pointer shrink-0"
            style={{ backgroundColor: '#1F3A5F', color: '#FFFFFF' }}
          >
            <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
            <span>{t('ai.headerButton')}</span>
          </button>
        </header>
      )}

      {/* WORKSPACE A 3 COLONNE SU DESKTOP (>= 1024 px, ADR 0002 / F-100 / ADR 0003) */}
      <div className="flex-grow min-h-0 flex items-stretch overflow-hidden">
        {/* COLONNA 1 (Sinistra, collassabile senza popup) */}
        {isThreeColumnDesktop && leftPanelOpen && !focusMode && (
          <aside
            aria-label={t('studio.leftPanelAria')}
            data-testid="reader-left-column"
            tabIndex={0}
            className="w-[264px] xl:w-[284px] shrink-0 bg-surface text-text border-r border-border p-3.5 flex flex-col gap-3 overflow-y-auto"
          >
            {isProjectMode && project ? (
              <div className="flex items-center gap-1 pb-1.5 border-b border-border">
                <div className="flex-grow min-w-0 grid grid-cols-2 gap-1 p-1 rounded-lg bg-surface-muted">
                  <button
                    type="button"
                    data-testid="project-left-tab-sources"
                    aria-pressed={leftColumnTab === 'sources'}
                    onClick={() => setLeftColumnTab('sources')}
                    className={`min-h-touch px-2 rounded-md border-0 text-xs truncate cursor-pointer ${
                      leftColumnTab === 'sources'
                        ? 'bg-surface text-text font-semibold shadow-raised'
                        : 'bg-transparent text-text-muted font-medium'
                    }`}
                  >
                    {t('projects.leftTabSources', { count: project.sources.length })}
                  </button>
                  <button
                    type="button"
                    data-testid="project-left-tab-toc"
                    aria-pressed={leftColumnTab === 'toc'}
                    onClick={() => setLeftColumnTab('toc')}
                    className={`min-h-touch px-2 rounded-md border-0 text-xs truncate cursor-pointer ${
                      leftColumnTab === 'toc'
                        ? 'bg-surface text-text font-semibold shadow-raised'
                        : 'bg-transparent text-text-muted font-medium'
                    }`}
                  >
                    {t('projects.leftTabToc')}
                  </button>
                </div>

                <button
                  type="button"
                  aria-label={t('studio.closeLeftPanelAria')}
                  onClick={() => setLeftPanelOpen(false)}
                  className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer shrink-0"
                >
                  <X size={17} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-border">
                <span className="text-sm font-semibold text-text">{t('reader.tocTitle')}</span>
                <button
                  type="button"
                  aria-label={t('studio.closeLeftPanelAria')}
                  onClick={() => setLeftPanelOpen(false)}
                  className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text-muted hover:text-text cursor-pointer"
                >
                  <X size={17} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            )}

            {isProjectMode && leftColumnTab === 'sources' ? (
              renderProjectSourcesList(false)
            ) : (
              <>
                {/* Ricerca inline nel testo PDF (zero modale su desktop) */}
                {isPdf && (
                  <div className="flex flex-col gap-2 pb-2.5 border-b border-border">
                    <form
                      onSubmit={(e) => void handlePdfSearchSubmit(e)}
                      className="flex items-center gap-1.5"
                    >
                      <label htmlFor={desktopSearchInputId} className="sr-only">
                        {t('reader.searchSheetTitle')}
                      </label>
                      <input
                        ref={desktopSearchInputRef}
                        id={desktopSearchInputId}
                        type="search"
                        value={pdfSearchQuery}
                        onChange={(e) => setPdfSearchQuery(e.target.value)}
                        placeholder={t('reader.searchPlaceholder')}
                        className="flex-grow min-w-0 min-h-touch px-2.5 rounded-lg bg-paper border border-border-strong text-xs text-text"
                      />
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={pdfSearching}
                        className="px-3 text-xs"
                      >
                        {t('reader.searchButton')}
                      </Button>
                    </form>

                    {pdfSearchRan && pdfMatches.length === 0 ? (
                      <p className="m-0 text-xs text-text-muted py-1">
                        {t('reader.searchNoMatches')}
                      </p>
                    ) : (
                      pdfMatches.length > 0 && (
                        <div className="flex flex-col gap-1.5 max-h-[210px] overflow-y-auto pr-0.5">
                          {pdfMatches.map((m) => (
                            <button
                              key={`desk-match-${m.pageNumber}`}
                              type="button"
                              onClick={() => {
                                setRightPanelExpanded(false);
                                pdfRef.current?.goToPage(m.pageNumber);
                              }}
                              className="min-h-touch p-2.5 rounded-lg bg-surface-muted border border-border text-left flex flex-col gap-0.5 cursor-pointer hover:bg-paper"
                            >
                              <span className="text-xs font-semibold text-ink">
                                {t('reader.searchPageResult', { page: m.pageNumber })}
                              </span>
                              <span className="text-xs text-text line-clamp-2">{m.snippet}</span>
                            </button>
                          ))}
                        </div>
                      )
                    )}
                  </div>
                )}

                {/* Indice dei capitoli con pre-impostazione range Studio AI a 1 clic */}
                <div ref={desktopTocListRef} className="flex flex-col gap-1">
                  {isMedia ? (
                    mediaChapters.length === 0 ? (
                      <p className="m-0 text-xs text-text-muted py-2">{t('media.noChaptersYet')}</p>
                    ) : (
                      mediaChapters.map((ch, chIdx) => {
                        const isActiveChapter = chIdx === activeTocIndex;
                        return (
                          <div
                            key={ch.id}
                            className={`flex items-center gap-1 rounded-lg border pr-1 transition-colors ${
                              isActiveChapter
                                ? 'bg-ink-tint border-ink border-l-[3px] border-l-ink'
                                : 'border-border bg-surface hover:bg-surface-muted'
                            }`}
                          >
                            <button
                              type="button"
                              data-testid={`project-media-chapter-${ch.idx}`}
                              data-toc-active={isActiveChapter ? 'true' : undefined}
                              aria-current={isActiveChapter ? 'location' : undefined}
                              onClick={() => {
                                setRightPanelExpanded(false);
                                mediaRef.current?.seekToMs(ch.startMs);
                              }}
                              className={`min-h-touch flex-grow min-w-0 px-2.5 bg-transparent border-0 text-left text-xs flex items-center justify-between gap-1.5 cursor-pointer ${
                                isActiveChapter ? 'text-ink font-semibold' : 'text-text'
                              }`}
                            >
                              <span
                                className={`truncate ${isActiveChapter ? 'font-semibold' : 'font-medium'}`}
                              >
                                {ch.title}
                              </span>
                              <span className="text-[11px] text-ink font-semibold shrink-0 tabular-nums">
                                {formatTimestampMs(ch.startMs)}
                              </span>
                            </button>
                            <button
                              type="button"
                              data-testid={`media-chapter-use-range-${ch.idx}`}
                              aria-label={`${t('studio.useChapterRange')}: ${ch.title}`}
                              title={t('studio.useChapterRange')}
                              onClick={() => handleApplyMediaChapterRangeToStudio(chIdx)}
                              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-ink cursor-pointer shrink-0"
                            >
                              <Sparkles size={14} strokeWidth={2} aria-hidden="true" />
                            </button>
                          </div>
                        );
                      })
                    )
                  ) : toc.length === 0 ? (
                    <p className="m-0 text-xs text-text-muted py-2">{t('reader.tocEmpty')}</p>
                  ) : (
                    toc.map((item, tocIdx) => {
                      const chMastery = tocMasteryByIndex.get(tocIdx);
                      const isActiveToc = tocIdx === activeTocIndex;
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center gap-1 rounded-lg border pr-1 transition-colors ${
                            isActiveToc
                              ? 'bg-ink-tint border-ink border-l-[3px] border-l-ink'
                              : 'border-border bg-surface hover:bg-surface-muted'
                          }`}
                        >
                          <button
                            type="button"
                            data-toc-active={isActiveToc ? 'true' : undefined}
                            aria-current={isActiveToc ? 'location' : undefined}
                            onClick={() => {
                              setRightPanelExpanded(false);
                              if (isPdf && typeof item.pageNumber === 'number') {
                                pdfRef.current?.goToPage(item.pageNumber);
                              } else if (typeof item.sectionIndex === 'number') {
                                ebookRef.current?.goToSection(
                                  item.sectionIndex,
                                  extractHrefFragment(item.href)
                                );
                              }
                            }}
                            style={
                              item.level && item.level > 0
                                ? { paddingLeft: `${10 + Math.min(item.level, 3) * 12}px` }
                                : undefined
                            }
                            className={`min-h-touch flex-grow min-w-0 px-2.5 bg-transparent border-0 text-left text-xs flex items-center justify-between gap-1.5 cursor-pointer ${
                              isActiveToc ? 'text-ink font-semibold' : 'text-text'
                            }`}
                          >
                            <span
                              className={`truncate ${
                                isActiveToc
                                  ? 'font-semibold text-ink'
                                  : item.level && item.level > 0
                                    ? 'font-normal text-text-muted'
                                    : 'font-medium'
                              }`}
                            >
                              {item.label}
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              {chMastery && (
                                <span
                                  data-testid={`toc-mastery-badge-${tocIdx}`}
                                  className={`px-1.5 py-0.5 rounded-pill text-[10px] font-semibold whitespace-nowrap ${masteryBadgeClasses(chMastery.level)}`}
                                >
                                  {t(`exam.levels.${chMastery.level}`)}
                                  {chMastery.avgRetrievability !== null
                                    ? ` ${Math.round(chMastery.avgRetrievability * 100)}%`
                                    : ''}
                                </span>
                              )}
                              {typeof item.pageNumber === 'number' && (
                                <span
                                  className={`text-[11px] shrink-0 tabular-nums ${
                                    isActiveToc ? 'font-semibold text-ink' : 'text-text-muted'
                                  }`}
                                >
                                  {item.pageNumber}
                                </span>
                              )}
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid={`toc-use-range-${tocIdx}`}
                            aria-label={`${t('studio.useChapterRange')}: ${item.label}`}
                            title={t('studio.useChapterRange')}
                            onClick={() => handleApplyTocRangeToStudio(tocIdx)}
                            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-ink cursor-pointer shrink-0"
                          >
                            <Sparkles size={14} strokeWidth={2} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </aside>
        )}

        {/* Wrapper centro + divisore verticale + pannello destro (mantiene <main> montato anche quando il pannello destro è espanso) */}
        <div className="flex-1 min-w-0 min-h-0 flex items-stretch relative overflow-hidden">
          {/* COLONNA 2 (Centro: superficie di lettura unica in RAM + SelectionToolbar) */}
          <main
            ref={readerMainRef}
            aria-hidden={isRightPanelExpandedActive || undefined}
            className={`flex-grow min-w-0 min-h-0 flex flex-col relative ${
              isResizingRightPanel ? 'pointer-events-none select-none' : ''
            }`}
          >
          {focusMode && (
            <button
              type="button"
              data-testid="reader-exit-focus-btn"
              title={t('reader.focusModeExitAria')}
              onClick={() => setFocusMode(false)}
              className={`fixed ${user?.isGuest ? 'top-14' : 'top-3'} right-4 z-30 min-h-touch min-w-touch px-3.5 rounded-pill border border-border-strong bg-surface/95 text-text shadow-floating inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer`}
            >
              <Minimize2 size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('reader.focusModeExitLabel')}</span>
            </button>
          )}
          {isProjectMode && project && project.sources.length === 0 ? (
            <div
              data-testid="project-empty-desk"
              className="flex-grow min-h-0 flex flex-col items-center justify-center p-6 text-center gap-3"
            >
              <div className="w-12 h-12 rounded-2xl bg-surface border border-border flex items-center justify-center text-ink">
                <FolderKanban size={24} strokeWidth={2} aria-hidden="true" />
              </div>
              <h2 className="m-0 text-lg font-bold text-text">
                {t('projects.emptyProjectDeskTitle')}
              </h2>
              <p className="m-0 text-sm text-text-muted max-w-md leading-relaxed">
                {t('projects.emptyProjectDeskDescription')}
              </p>
              <Button
                variant="primary"
                data-testid="project-empty-add-sources"
                onClick={() => setSourcesModalOpen(true)}
              >
                <Plus size={16} strokeWidth={2} aria-hidden="true" />
                <span>{t('projects.manageSourcesButton')}</span>
              </Button>
            </div>
          ) : !sourceLoading && doc && (doc.status === 'uploaded' || doc.status === 'processing') ? (
            <div
              data-testid="project-source-processing"
              className="flex-grow min-h-0 flex flex-col items-center justify-center p-6 text-center gap-3"
            >
              <Loader2 size={28} strokeWidth={2} className="animate-spin text-ink" aria-hidden="true" />
              <h2 className="m-0 text-lg font-bold text-text">{doc.title}</h2>
              <p className="m-0 text-sm text-text-muted max-w-md leading-relaxed">
                {t('documentDetail.processingBanner')}
              </p>
            </div>
          ) : !sourceLoading && doc && doc.status === 'failed' ? (
            <div className="flex-grow min-h-0 flex flex-col items-center justify-center p-6 text-center gap-2">
              <h2 className="m-0 text-lg font-bold text-danger">
                {t('documentDetail.failedBannerTitle')}
              </h2>
              {doc.error && (
                <p className="m-0 text-sm text-text-muted max-w-md">{doc.error}</p>
              )}
            </div>
          ) : sourceLoading || !doc || (!isMedia && !signedUrl && !localBlob) ? (
            <div className="flex-grow min-h-0 flex items-center justify-center p-4">
              <ReaderOpeningSheet
                theme={effectiveChromeTheme}
                title={doc?.title ?? project?.title}
                openingLabel={t('reader.openingBook')}
                recall={openingRecallState.recall}
                revealRecall={openingRecallState.reveal}
              />
            </div>
          ) : (
            <div className="flex-grow min-h-0 flex flex-col relative overflow-hidden">
              {renderCitationSpotlight('top-3')}
              {renderFeynmanVeil('inset-0')}
              {isPdf && doc.status === 'ready' && ocrRefreshReady && (
                <div
                  role="status"
                  data-testid="reader-ocr-ready-banner"
                  className="shrink-0 px-3 py-2 bg-surface border-b border-border flex flex-wrap items-center justify-between gap-2 text-sm text-text"
                >
                  <span className="inline-flex items-center gap-2 font-medium">
                    <ScanText size={16} strokeWidth={2} className="text-success shrink-0" aria-hidden="true" />
                    <span>{t('ocr.readyReaderBanner')}</span>
                  </span>
                  <Button
                    type="button"
                    variant="primary"
                    data-testid="reader-ocr-refresh-btn"
                    onClick={() => void handleRefreshPdfAfterOcr()}
                  >
                    <RefreshCw size={15} strokeWidth={2} aria-hidden="true" />
                    <span>{t('ocr.refreshPdfButton')}</span>
                  </Button>
                </div>
              )}

              {isPdf &&
                !user?.isGuest &&
                !isOffline &&
                doc.status === 'ready' &&
                !ocrRefreshReady &&
                doc.ocrStatus === 'recommended' &&
                ocrBannerDismissedForDocId !== doc.id && (
                  <div
                    data-testid="reader-ocr-recommended-banner"
                    className="shrink-0 px-3 py-2 bg-surface-muted border-b border-border flex flex-col gap-1.5 text-sm text-text"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <ScanText size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                        <span>
                          {t('ocr.readerRecommendedBanner', {
                            pages: String(Math.max(1, doc.ocrPagesMissingText ?? 1)),
                          })}
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 max-w-full min-w-0">
                        <select
                          aria-label={t('ocr.languageLabel')}
                          data-testid="reader-ocr-language-select"
                          value={readerOcrLang}
                          disabled={ocrStarting}
                          onChange={(e) =>
                            handleReaderOcrLangChange(e.target.value as OcrLanguageCode)
                          }
                          className="min-h-touch max-w-full min-w-0 flex-1 sm:flex-initial px-2.5 rounded-lg bg-surface border border-border-strong text-sm text-text"
                        >
                          <optgroup label={t('ocr.languageGroupMain')}>
                            {OCR_MAIN_LANGUAGE_CODES.map((code) => (
                              <option key={code} value={code}>
                                {t(`ocr.languages.${code}`)}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label={t('ocr.languageGroupOther')}>
                            {OCR_OTHER_LANGUAGE_CODES.map((code) => (
                              <option key={code} value={code}>
                                {t(`ocr.languages.${code}`)}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        <Button
                          type="button"
                          variant="primary"
                          data-testid="reader-ocr-start-btn"
                          disabled={ocrStarting}
                          onClick={() => void handleStartReaderOcr()}
                        >
                          <span>
                            {ocrStarting
                              ? t('ocr.startingButton')
                              : t('ocr.startWithEstimate', {
                                  estimate: formatOcrEstimate(
                                    doc.ocrPagesMissingText ?? doc.pageCount ?? 1,
                                    readerOcrLang
                                  ),
                                })}
                          </span>
                        </Button>
                        <button
                          type="button"
                          aria-label={t('ocr.dismissBannerAria')}
                          onClick={() => setOcrBannerDismissedForDocId(doc.id)}
                          className="w-touch h-touch inline-flex items-center justify-center rounded-lg text-text-muted hover:text-text hover:bg-surface cursor-pointer border-0 bg-transparent shrink-0"
                        >
                          <X size={16} strokeWidth={2} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    {ocrErrorMessage && (
                      <p role="alert" data-testid="reader-ocr-error" className="m-0 text-xs text-danger">
                        {ocrErrorMessage}
                      </p>
                    )}
                  </div>
                )}

              {isPdf &&
                !user?.isGuest &&
                !isOffline &&
                doc.status === 'ready' &&
                !ocrRefreshReady &&
                doc.ocrStatus === 'failed' &&
                ocrBannerDismissedForDocId !== doc.id && (
                  <div
                    role="alert"
                    data-testid="reader-ocr-failed-banner"
                    className="shrink-0 px-3 py-2 bg-surface border-b border-danger flex flex-col gap-1.5 text-sm text-text"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 min-w-0 text-danger">
                        <AlertTriangle size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                        <span className="text-text">
                          <strong className="font-semibold text-danger">{t('ocr.failedTitle')}</strong>
                          {doc.ocrError ? ` — ${doc.ocrError}` : ''}
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 max-w-full min-w-0">
                        <select
                          aria-label={t('ocr.languageLabel')}
                          data-testid="reader-ocr-language-select"
                          value={readerOcrLang}
                          disabled={ocrStarting}
                          onChange={(e) =>
                            handleReaderOcrLangChange(e.target.value as OcrLanguageCode)
                          }
                          className="min-h-touch max-w-full min-w-0 flex-1 sm:flex-initial px-2.5 rounded-lg bg-surface border border-border-strong text-sm text-text"
                        >
                          <optgroup label={t('ocr.languageGroupMain')}>
                            {OCR_MAIN_LANGUAGE_CODES.map((code) => (
                              <option key={code} value={code}>
                                {t(`ocr.languages.${code}`)}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label={t('ocr.languageGroupOther')}>
                            {OCR_OTHER_LANGUAGE_CODES.map((code) => (
                              <option key={code} value={code}>
                                {t(`ocr.languages.${code}`)}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        <Button
                          type="button"
                          variant="secondary"
                          data-testid="reader-ocr-retry-btn"
                          disabled={ocrStarting}
                          onClick={() => void handleStartReaderOcr()}
                        >
                          <RefreshCw size={15} strokeWidth={2} aria-hidden="true" />
                          <span>{ocrStarting ? t('ocr.startingButton') : t('ocr.retryButton')}</span>
                        </Button>
                        <button
                          type="button"
                          aria-label={t('ocr.dismissBannerAria')}
                          onClick={() => setOcrBannerDismissedForDocId(doc.id)}
                          className="w-touch h-touch inline-flex items-center justify-center rounded-lg text-text-muted hover:text-text hover:bg-surface-muted cursor-pointer border-0 bg-transparent shrink-0"
                        >
                          <X size={16} strokeWidth={2} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    {ocrErrorMessage && (
                      <p role="alert" data-testid="reader-ocr-error" className="m-0 text-xs text-danger">
                        {ocrErrorMessage}
                      </p>
                    )}
                  </div>
                )}

              {isPdf &&
                !user?.isGuest &&
                doc.status === 'ready' &&
                !ocrRefreshReady &&
                (doc.ocrStatus === 'queued' || doc.ocrStatus === 'processing') && (() => {
                  const totalPages = Math.max(1, doc.pageCount ?? doc.ocrPagesMissingText ?? 1);
                  const pagesDone = Math.min(totalPages, Math.max(0, doc.ocrPagesDone ?? 0));
                  const showProgress = doc.ocrStatus === 'processing' && pagesDone > 0;
                  const pct = Math.min(100, Math.round((pagesDone / totalPages) * 100));
                  const cancelling = Boolean(doc.ocrCancelRequested) || ocrCancelling;
                  return (
                    <div
                      role="status"
                      data-testid="reader-ocr-running-banner"
                      className="shrink-0 px-3 py-2 bg-surface-muted border-b border-border flex flex-col gap-1.5 text-sm text-text"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <Loader2 size={15} strokeWidth={2} className="text-ink animate-spin shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {showProgress
                              ? t('ocr.processingProgressTitle', {
                                  done: String(pagesDone),
                                  total: String(totalPages),
                                })
                              : doc.ocrStatus === 'processing'
                                ? t('ocr.processingTitle')
                                : t('ocr.queuedTitle')}
                          </span>
                        </span>
                        <Button
                          type="button"
                          variant="secondary"
                          data-testid="reader-ocr-cancel-btn"
                          disabled={isOffline || cancelling}
                          onClick={() => void handleCancelReaderOcr()}
                        >
                          <X size={14} strokeWidth={2} aria-hidden="true" />
                          <span>{cancelling ? t('ocr.cancellingButton') : t('ocr.cancelButton')}</span>
                        </Button>
                      </div>
                      {showProgress && (
                        <div
                          role="progressbar"
                          aria-valuenow={pagesDone}
                          aria-valuemin={0}
                          aria-valuemax={totalPages}
                          aria-label={t('ocr.processingProgressTitle', {
                            done: String(pagesDone),
                            total: String(totalPages),
                          })}
                          className="w-full h-1.5 rounded-pill bg-border overflow-hidden"
                        >
                          <div
                            className="h-full bg-ink-solid transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}
                      {ocrErrorMessage && (
                        <p role="alert" data-testid="reader-ocr-error" className="m-0 text-xs text-danger">
                          {ocrErrorMessage}
                        </p>
                      )}
                    </div>
                  );
                })()}

              <Suspense
                fallback={
                  isMedia ? (
                    <LoadingState />
                  ) : (
                    <div className="flex-grow min-h-0 flex items-center justify-center p-4">
                      <ReaderOpeningSheet
                        theme={effectiveChromeTheme}
                        title={doc?.title}
                        openingLabel={t('reader.openingBook')}
                        recall={openingRecallState.recall}
                        revealRecall={openingRecallState.reveal}
                      />
                    </div>
                  )
                }
              >
                {isMedia ? (
                  <LazyMediaReader
                    key={id}
                    ref={mediaRef}
                    doc={doc}
                    initialTimeMs={initialMediaTimeMs}
                    embedded={true}
                    hasOpenAiKey={hasOpenAiKey}
                    hasAnyAiKey={hasAnyAiKey}
                    aiKeysLoaded={aiKeys !== null}
                    onRefreshAiKeys={refreshAiKeys}
                    highlights={highlights}
                    localBlob={localBlob}
                    localMediaVariant={localMediaVariant}
                    localTranscript={localTranscript}
                    isOffline={isOffline}
                    onOpenAnnotations={() => toggleStudioTab('notebook')}
                    onOpenStudio={() => {
                      setAiInitialAction(null);
                      toggleStudioTab('ai');
                    }}
                    onContentReady={bumpReaderReady}
                    onChaptersReady={handleMediaChaptersReady}
                    onDurationChange={handleMediaDurationChange}
                    onPositionChange={(loc, nextProg) => {
                      setProgress(nextProg);
                      setCurrentMediaSeconds(Math.floor(loc.start_ms / 1000));
                      schedulePositionSave(loc, nextProg);
                    }}
                    onSelectPassage={handleSelectionCapture}
                    onSelectExistingHighlight={handleHighlightClick}
                    onSummarizeChapter={(chapTitle, chapText) => {
                      setLocationLabel(chapTitle);
                      mediaChapterTextRef.current = chapText;
                      setAiSelectionContext(null);
                      setExternalRangePreset(
                        activeChapterRange
                          ? {
                              token: `media-sum-${Date.now()}`,
                              mode: 'chapter',
                              start: activeChapterRange.start,
                              end: activeChapterRange.end,
                              chapterTitle: activeChapterRange.title,
                              targetTab: 'tutor',
                            }
                          : {
                              token: `media-sum-${Date.now()}`,
                              mode: 'full_media',
                              start: 0,
                              end: Math.max(1, Math.ceil(totalStudioUnits / 60)),
                              targetTab: 'tutor',
                            }
                      );
                      setAiInitialAction('chapter_summary');
                      setAiActionTriggerId((n) => n + 1);
                      openStudioTab('tutor');
                    }}
                    onDocumentTranscriptReady={() => {
                      void fetchDocument(id)
                        .then((fresh) => setDoc(fresh))
                        .catch(() => {});
                      if (isProjectMode && projectId) {
                        void fetchProjectApi(projectId)
                          .then((freshProject) => setProject(freshProject))
                          .catch(() => {});
                        void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
                      }
                    }}
                  />
                ) : isPdf ? (
                  <LazyPdfReader
                    key={`${id}-${pdfReloadSeq}`}
                    ref={pdfRef}
                    signedUrl={signedUrl}
                    localBlob={localBlob}
                    sizeBytes={contentSizeBytes}
                    layout={prefs.pdfLayout}
                    theme={prefs.theme}
                    zoomScale={zoomScale}
                    fitMode={pdfFitMode}
                    handMode={handMode}
                    initialPage={initialLocator?.kind === 'pdf' ? initialLocator.page : 1}
                    highlights={highlights}
                    onLocationChange={handlePdfLocation}
                    onTocReady={(items) => handleTocReadyForDoc(doc.id, 'pdf', items)}
                    onContentReady={bumpReaderReady}
                    onToggleChrome={() => setChromeVisible((v) => !v)}
                    onZoomScaleChange={(next, src) =>
                      handleSetZoomScale(next, src === 'pinch' || src === 'double-tap')
                    }
                    hasActiveOverlay={Boolean(pendingSelection || editingHighlight || settingsOpen)}
                    onDismissActiveOverlay={handleDismissReaderOverlays}
                    onSelectionCapture={handleSelectionCapture}
                    onSelectionClear={handleSelectionClear}
                    onHighlightClick={handleHighlightClick}
                    snipMode={snipMode}
                    activeSnip={activeSnip}
                    editingSnipRect={editingSnipRect}
                    snipHintLabel={t('studio.snipOverlayHint')}
                    snipAdjustHintLabel={t('studio.snipOverlayAdjustHint')}
                    snipConfirmLabel={t('studio.snipConfirmButton')}
                    snipRedrawLabel={t('studio.snipRedrawButton')}
                    snipCancelLabel={t('annotations.cancel')}
                    snipHandleResizeLabel={(handle) => t('studio.snipHandleResizeAria', { handle })}
                    snipMoveBoxLabel={t('studio.snipMoveBoxAria')}
                    onCancelSnip={() => {
                      setSnipMode(false);
                      setEditingSnipRect(null);
                    }}
                    onSnipCapture={handleSnipCapture}
                    prevPageAria={t('reader.prevPageAria')}
                    nextPageAria={t('reader.nextPageAria')}
                    documentTitle={doc.title}
                    openingLabel={t('reader.openingBook')}
                    loadingPageLabelTemplate={loadingPageLabelTemplate}
                    openingRecall={openingRecallState.recall}
                    revealOpeningRecall={openingRecallState.reveal}
                    pageLabelTemplate={pageLabelTemplate}
                    errorLabel={t('reader.loadError')}
                  />
                ) : (
                  <LazyEbookReader
                    key={id}
                    ref={ebookRef}
                    signedUrl={signedUrl}
                    localBlob={localBlob}
                    originalFormat={doc.originalFormat}
                    documentTitle={doc.title}
                    documentLanguage={doc.language}
                    prefs={prefs}
                    initialLocator={initialLocator?.kind === 'ebook' ? initialLocator : null}
                    highlights={highlights}
                    onLocationChange={handleEbookLocation}
                    onTocReady={(items) => handleTocReadyForDoc(doc.id, 'ebook', items)}
                    onContentReady={bumpReaderReady}
                    onToggleChrome={() => setChromeVisible((v) => !v)}
                    hasActiveOverlay={Boolean(pendingSelection || editingHighlight || settingsOpen)}
                    onDismissActiveOverlay={handleDismissReaderOverlays}
                    onSelectionCapture={handleSelectionCapture}
                    onSelectionClear={handleSelectionClear}
                    onHighlightClick={handleHighlightClick}
                    onForwardKeyDown={handleReaderKeyAction}
                    prevPageAria={t('reader.prevPageAria')}
                    nextPageAria={t('reader.nextPageAria')}
                    openingLabel={t('reader.openingBook')}
                    loadingChapterLabel={t('reader.loadingChapterPill')}
                    openingRecall={openingRecallState.recall}
                    revealOpeningRecall={openingRecallState.reveal}
                    errorLabel={t('reader.loadError')}
                  />
                )}
              </Suspense>
            </div>
          )}

          {doc && (pendingSelection || editingHighlight) && (
            <SelectionToolbar
              activeColor={editingHighlight?.color ?? null}
              existingNote={editingHighlight?.note ?? null}
              isExistingHighlight={Boolean(editingHighlight)}
              highlightId={editingHighlight?.id ?? null}
              selectedQuote={editingHighlight?.quote ?? pendingSelection?.quote ?? ''}
              anchorRect={
                editingHighlight ? editingHighlightRect : pendingSelection?.anchorRect ?? null
              }
              containerRect={readerMainRect}
              showTranslateButton={
                !isOffline && !user?.isGuest && isLanguageDifferent(doc.language, userTranslateTo || locale)
              }
              onSelectColor={(c) => void handleSelectHighlightColor(c)}
              onSaveNote={(txt, fallback) => void handleSaveHighlightNote(txt, fallback)}
              onSaveQuickCard={handleSaveQuickCardFromSelection}
              onDeleteHighlight={
                editingHighlight ? () => void handleDeleteActiveHighlight() : undefined
              }
              onTranslate={() =>
                translateSelectionText({
                  documentId: id,
                  text: editingHighlight?.quote ?? pendingSelection?.quote ?? '',
                  from: doc.language ?? undefined,
                  to: userTranslateTo || locale,
                })
              }
              onAskAi={() => openAiFromSelection('attach')}
              onSuggestCards={user?.isGuest ? undefined : () => openAiFromSelection('suggest_cards')}
              onDismiss={() => {
                setPendingSelection(null);
                setEditingHighlight(null);
                setEditingHighlightRect(null);
                clearNativeReaderSelection();
              }}
            />
          )}

          {readerActionToast && (
            <div className="pointer-events-none absolute bottom-4 inset-x-0 z-30 flex justify-center px-3">
              <div
                role="status"
                aria-live="polite"
                data-testid="reader-action-toast"
                className="pointer-events-auto bg-ink-solid text-on-ink shadow-floating rounded-pill pl-4 pr-2 py-1 text-xs font-medium inline-flex items-center gap-2"
              >
                <CheckCircle2 size={15} strokeWidth={2.2} aria-hidden="true" style={{ color: '#F2B544' }} />
                <span>{readerActionToast.message}</span>
                {readerActionToast.openNotebook && (
                  <button
                    type="button"
                    data-testid="reader-action-toast-open"
                    onClick={() => {
                      const target = readerActionToast.openNotebook!;
                      setReaderActionToast(null);
                      setNotebookRevealSignal({ token: Date.now(), target });
                      openStudioTab('notebook');
                    }}
                    className="min-h-touch min-w-touch px-2.5 rounded-pill border-0 text-xs font-semibold cursor-pointer"
                    style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                  >
                    {t('annotations.openNotebookAction')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Pillola Zoom PDF rapida su Mobile (visibile sul foglio senza coprirlo col BottomSheet Aa) */}
          {showMobileZoomPill && (
            <div
              role="group"
              data-testid="mobile-pdf-zoom-pill"
              aria-label={t('reader.zoomControlsAria')}
              className="fixed right-3 bottom-[74px] z-20 inline-flex items-center rounded-pill border shadow-floating px-1"
              style={{
                backgroundColor: palette.bar,
                borderColor: palette.border,
                color: palette.text,
              }}
            >
              <button
                type="button"
                aria-label={t('reader.zoomOutAria')}
                onClick={() => handleSetZoomScale(zoomScale - 0.2, true)}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-full bg-transparent border-0 cursor-pointer"
                style={{ color: palette.text }}
              >
                <Minus size={18} strokeWidth={2} aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="mobile-pdf-zoom-reset"
                onClick={() => handleSetZoomScale(1, true)}
                className="min-w-touch min-h-touch px-2 inline-flex items-center justify-center rounded-full bg-transparent border-0 text-xs font-semibold tabular-nums cursor-pointer"
                style={{ color: palette.text }}
              >
                {Math.round(zoomScale * 100)}%
              </button>
              <button
                type="button"
                aria-label={t('reader.zoomInAria')}
                onClick={() => handleSetZoomScale(zoomScale + 0.2, true)}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-full bg-transparent border-0 cursor-pointer"
                style={{ color: palette.text }}
              >
                <Plus size={18} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          )}
        </main>

          {/* Divisore verticale trascinabile desktop (0 px di larghezza nel layout a riposo, range 360-680 px) */}
          {isRightPanelVisibleDesktop && !isRightPanelExpandedActive && (
            <div className="w-0 relative z-20 shrink-0 overflow-visible">
              <div
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label={t('studio.resizePanelAria')}
                aria-valuemin={MIN_RIGHT_PANEL_WIDTH}
                aria-valuemax={rightPanelMaxWidth}
                aria-valuenow={effectiveRightPanelWidth}
                title={t('studio.resizePanelTitle')}
                data-testid="right-panel-resizer"
                data-inline-target="true"
                onPointerDown={handleRightPanelResizerPointerDown}
                onDoubleClick={handleResetRightPanelWidth}
                onKeyDown={handleRightPanelResizerKeyDown}
                className="group absolute inset-y-0 -left-1.5 w-3 cursor-col-resize touch-none flex items-center justify-center focus-visible:outline-2 focus-visible:outline-ink focus-visible:outline-offset-[-2px]"
              >
                <span
                  aria-hidden="true"
                  className={`w-1 h-12 rounded-full transition-colors ${
                    isResizingRightPanel
                      ? 'bg-ink'
                      : 'bg-transparent group-hover:bg-border-strong group-focus-visible:bg-ink'
                  }`}
                />
              </div>
            </div>
          )}

          {/* COLONNA 3 (Destra: Studio | Tutor | Quaderno condiviso a livello di Progetto o Libro) */}
          {isRightPanelVisibleDesktop && (
            <aside
              ref={rightPanelAsideRef}
              aria-label={t('ai.panelAria')}
              data-testid="ai-desktop-sidebar"
              data-expanded={isRightPanelExpandedActive ? 'true' : 'false'}
              style={
                !isRightPanelExpandedActive && rightPanelWidthPx !== null
                  ? { width: `${effectiveRightPanelWidth}px` }
                  : undefined
              }
              className={
                isRightPanelExpandedActive
                  ? 'absolute inset-0 z-20 min-h-0 bg-surface text-text border-l border-border p-4 overflow-hidden flex flex-col'
                  : 'w-[384px] min-h-0 relative shrink-0 bg-surface text-text border-l border-border p-4 overflow-hidden flex flex-col'
              }
            >
              <Suspense fallback={<LoadingState />}>
                <LazyStudioWorkspacePanel
                  key={isProjectMode ? projectId : id}
                  documentId={id}
                  projectContext={projectWorkspaceContext}
                  readerViewControl={readerViewControl}
                  documentLanguage={doc?.language ?? null}
                  renderKind={activeRenderKind}
                  currentUnit={currentStudioUnit}
                  totalUnits={totalStudioUnits}
                  readerReadyTick={readerReadyTick}
                  chapterTitle={locationLabel || doc?.title || project?.title || ''}
                  activeTab={rightPanelTab}
                  onChangeTab={setRightPanelTab}
                  externalRangePreset={externalRangePreset}
                  activeChapterRange={activeChapterRange}
                  selectedQuote={aiSelectionContext?.quote ?? null}
                  attachedQuote={aiSelectionContext}
                  onClearSelection={() => setAiSelectionContext(null)}
                  onRestoreQuote={handleRestoreQuote}
                  onJumpToQuote={handleJumpToQuote}
                  activeSnip={activeSnip}
                  onClearSnip={() => setActiveSnip(null)}
                  onStartSnip={isPdf && !user?.isGuest ? handleStartSnipMode : undefined}
                  onEditSnip={isPdf && !user?.isGuest ? handleEditSnip : undefined}
                  onRestoreSnip={handleRestoreSnip}
                  onCaptureCurrentPage={isPdf ? handleCaptureCurrentPdfPage : undefined}
                  ocrStatus={doc?.ocrStatus ?? null}
                  onTriggerOcrFromTutor={
                    isPdf && !user?.isGuest && !isOffline ? handleTriggerOcrFromTutor : undefined
                  }
                  initialAction={aiInitialAction}
                  actionTriggerId={aiActionTriggerId}
                  aiKeys={aiKeys}
                  onRefreshAiKeys={refreshAiKeys}
                  defaultResponseLanguage={userAiResponseLang}
                  highlights={highlights}
                  notes={notes}
                  cards={cards}
                  colorFilter={colorFilter}
                  onChangeColorFilter={setColorFilter}
                  extractUnitRangeText={extractUnitRangeText}
                  getActiveSectionText={getActiveSectionText}
                  getChapterSummaryText={getActiveSectionText}
                  onJumpCitation={handleJumpStudioCitation}
                  onJumpToHighlight={jumpToHighlightLocator}
                  onJumpToCard={jumpToBookCard}
                  onSaveAsNote={handleSaveAiResponseAsNote}
                  onConfirmCard={handleConfirmAiCard}
                  onSaveStudioCard={handleSaveStudioCard}
                  onUpdateCard={handleUpdateBookCard}
                  onDeleteCard={handleDeleteBookCard}
                  onAddFreeNote={handleCreateFreeNote}
                  onUpdateFreeNote={handleUpdateFreeNote}
                  onDeleteFreeNote={handleDeleteFreeNote}
                  onUpdateHighlightNote={handleUpdateInlineHighlightNote}
                  onDeleteHighlight={handleDeleteHighlightById}
                  notebookRevealSignal={notebookRevealSignal}
                  onClose={closeStudioPanel}
                  hideCloseButton={settingsOpen && isThreeColumnDesktop}
                  panelExpanded={isRightPanelExpandedActive}
                  onTogglePanelExpanded={() => setRightPanelExpanded((v) => !v)}
                  isOffline={isOffline}
                  feynmanVeilActive={showFeynmanVeil}
                  onRequestFeynmanVeil={setFeynmanVeilRequested}
                />
              </Suspense>
            </aside>
          )}
        </div>
      </div>

      {/* Popover leggeri Desktop fuori da <main> così restano interattivi anche con pannello destro espanso */}
      {projectMetaOpen && isThreeColumnDesktop && isProjectMode && project && (
        <section
          ref={projectMetaPopoverRef}
          aria-label={t('projects.projectInfoPopoverTitle')}
          data-testid="project-header-popover"
          className={`fixed ${user?.isGuest ? 'top-[108px]' : 'top-[60px]'} left-14 z-30 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl bg-surface text-text border border-border-strong shadow-floating p-4 flex flex-col gap-3.5`}
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
            <span className="text-sm font-semibold text-text">
              {t('projects.projectInfoPopoverTitle')}
            </span>
            <button
              type="button"
              aria-label={t('reader.close')}
              onClick={() => setProjectMetaOpen(false)}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text cursor-pointer"
            >
              <X size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-text">{t('projects.colorLabel')}</span>
            <div role="group" aria-label={t('projects.colorLabel')} className="flex items-center gap-1.5">
              {PROJECT_COLOR_ORDER.map((c) => {
                const selected = project.color === c;
                return (
                  <button
                    key={c}
                    type="button"
                    data-testid={`project-popover-color-${c}`}
                    aria-label={
                      locale === 'it' ? PROJECT_COLOR_LABELS[c].it : PROJECT_COLOR_LABELS[c].en
                    }
                    aria-pressed={selected}
                    onClick={() => void handleQuickChangeProjectColor(c)}
                    className={`min-w-touch min-h-touch inline-flex items-center justify-center rounded-full cursor-pointer border transition-colors ${
                      selected
                        ? 'border-ink bg-surface-muted'
                        : 'border-transparent bg-transparent hover:bg-surface-muted'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-6 h-6 rounded-full inline-flex items-center justify-center"
                      style={{ backgroundColor: PROJECT_DOT_HEX[c] }}
                    >
                      {selected && <Check size={13} strokeWidth={2.8} className="text-white" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={projectPopoverDescId} className="text-xs font-semibold text-text">
              {t('projects.descriptionLabel')}
            </label>
            <textarea
              id={projectPopoverDescId}
              data-testid="project-popover-desc-input"
              rows={2}
              maxLength={600}
              value={projectDescDraft}
              onChange={(e) => setProjectDescDraft(e.target.value)}
              placeholder={t('projects.descriptionPlaceholder')}
              className="min-h-touch p-2.5 rounded-lg border border-border-strong bg-paper text-sm text-text resize-none outline-none focus:border-ink"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              data-testid="project-popover-manage-sources"
              onClick={() => {
                setProjectMetaOpen(false);
                setSourcesModalOpen(true);
              }}
            >
              {t('projects.manageSourcesButton')}
            </Button>

            <Button
              type="button"
              variant="primary"
              data-testid="project-popover-save-desc"
              disabled={savingProjectMeta}
              onClick={() => void handleSaveProjectPopoverDescription()}
            >
              {t('studio.saveInlineEdit')}
            </Button>
          </div>
        </section>
      )}

      {settingsOpen && isThreeColumnDesktop && doc && (!isMedia || isReaderOfflineReady) && (
        <section
          ref={aaPopoverRef}
          aria-label={t('reader.settingsTitle')}
          data-testid="reader-aa-popover"
          className={`fixed ${user?.isGuest ? 'top-[108px]' : 'top-[60px]'} right-4 z-30 w-[340px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-120px)] overflow-y-auto rounded-xl bg-surface text-text border border-border-strong shadow-floating p-4 flex flex-col gap-3.5`}
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
            <span className="text-sm font-semibold text-text">{t('reader.settingsTitle')}</span>
            <button
              type="button"
              aria-label={t('reader.close')}
              onClick={() => setSettingsOpen(false)}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text cursor-pointer"
            >
              <X size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
          {renderReaderSettingsControls()}
        </section>
      )}

      {/* Barra inferiore con avanzamento, salto pagina e comandi al pollice su mobile */}
      {showChromeBars && doc && !isMedia && (
        <footer
          data-testid="reader-footer"
          className="h-[64px] px-2 sidebar:px-5 py-1.5 border-t flex flex-col justify-center gap-1 shrink-0"
          style={{ backgroundColor: palette.bar, borderColor: palette.border }}
        >
          <div
            role="progressbar"
            aria-label={t('reader.percentOfBook', { percent: percentInt })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percentInt}
            className="h-1 rounded-pill overflow-hidden"
            style={{ backgroundColor: palette.border }}
          >
            <div
              className="h-full transition-all"
              style={{ width: `${percentInt}%`, backgroundColor: '#F2B544' }}
            />
          </div>

          <div className="flex items-center justify-between gap-1 sidebar:gap-2">
            <button
              type="button"
              aria-label={t('reader.prevPageAria')}
              onClick={() => {
                setRightPanelExpanded(false);
                pdfRef.current?.prevPage();
                ebookRef.current?.prevPage();
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer shrink-0"
              style={{ color: palette.text }}
            >
              <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
            </button>

            <div className="flex items-center justify-center gap-1 sidebar:gap-2 min-w-0">
              {isPdf && pdfTotalPages > 0 ? (
                <form onSubmit={handlePageJumpSubmit} className="flex items-center gap-1 text-xs">
                  <label
                    htmlFor={pageJumpId}
                    className="sr-only sidebar:not-sr-only"
                    style={{ color: palette.quiet }}
                  >
                    {t('reader.jumpToPageLabel')}
                  </label>
                  <input
                    id={pageJumpId}
                    type="number"
                    min={1}
                    max={pdfTotalPages}
                    value={pageJumpValue}
                    onChange={(e) => setPageJumpValue(e.target.value)}
                    className="ancora-no-spinner min-w-touch min-h-touch w-11 sidebar:w-16 text-center rounded-md border px-1 text-base sidebar:text-sm tabular-nums"
                    style={{
                      backgroundColor: palette.bg,
                      color: palette.text,
                      borderColor: palette.border,
                    }}
                  />
                  <span className="whitespace-nowrap tabular-nums" style={{ color: palette.quiet }}>
                    / {pdfTotalPages}
                  </span>
                </form>
              ) : (
                <span className="text-xs truncate" style={{ color: palette.quiet }}>
                  {[
                    locationLabel,
                    t('reader.percentOfBook', { percent: percentInt }),
                    highlights.length > 0
                      ? t('reader.highlightsCount', { count: highlights.length })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}

              <div
                role="group"
                aria-label={t('reader.layoutLabel')}
                className="inline-flex items-center gap-0.5 shrink-0"
              >
                <button
                  type="button"
                  data-testid="footer-layout-paginated"
                  aria-label={t('reader.footerPaginatedAria')}
                  title={t('reader.layoutPaginated')}
                  aria-pressed={activeLayout === 'paginated'}
                  onClick={() => {
                    setRightPanelExpanded(false);
                    updatePrefs(isPdf ? { pdfLayout: 'paginated' } : { layout: 'paginated' });
                  }}
                  className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md border cursor-pointer transition-colors"
                  style={{
                    backgroundColor: activeLayout === 'paginated' ? '#1F3A5F' : 'transparent',
                    color: activeLayout === 'paginated' ? '#FFFFFF' : palette.text,
                    borderColor: activeLayout === 'paginated' ? '#1F3A5F' : palette.border,
                  }}
                >
                  <FileText size={16} strokeWidth={2} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  data-testid="footer-layout-scrolled"
                  aria-label={t('reader.footerScrolledAria')}
                  title={t('reader.layoutScrolled')}
                  aria-pressed={activeLayout === 'scrolled'}
                  onClick={() => {
                    setRightPanelExpanded(false);
                    updatePrefs(isPdf ? { pdfLayout: 'scrolled' } : { layout: 'scrolled' });
                  }}
                  className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md border cursor-pointer transition-colors"
                  style={{
                    backgroundColor: activeLayout === 'scrolled' ? '#1F3A5F' : 'transparent',
                    color: activeLayout === 'scrolled' ? '#FFFFFF' : palette.text,
                    borderColor: activeLayout === 'scrolled' ? '#1F3A5F' : palette.border,
                  }}
                >
                  <Rows2 size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              {/* Comandi al pollice su mobile (mantengono l'header mobile pulito e leggibile) */}
              {!isThreeColumnDesktop && isPdf && !user?.isGuest && !isOffline && (
                <button
                  type="button"
                  data-testid="reader-snip-button"
                  aria-label={t('studio.snipHeaderAria')}
                  title={t('studio.snipHeaderAria')}
                  aria-pressed={snipMode}
                  onClick={() => {
                    setSettingsOpen(false);
                    setHandMode(false);
                    setPendingSelection(null);
                    setEditingHighlight(null);
                    setEditingHighlightRect(null);
                    setSnipMode((v) => !v);
                  }}
                  className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md border-0 cursor-pointer shrink-0"
                  style={{
                    backgroundColor: snipMode ? '#F2B544' : 'transparent',
                    color: snipMode ? '#1E2228' : palette.text,
                  }}
                >
                  <Crop size={18} strokeWidth={2} aria-hidden="true" />
                </button>
              )}

              {!isThreeColumnDesktop && (
                <button
                  type="button"
                  aria-label={t('reader.annotationsAria')}
                  aria-expanded={mobileAiSheetOpen && rightPanelTab === 'notebook'}
                  onClick={() => {
                    setRightPanelTab('notebook');
                    setMobileAiSheetOpen((v) => !v);
                  }}
                  className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer shrink-0"
                  style={{ color: palette.text }}
                >
                  <Highlighter size={18} strokeWidth={2} aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="button"
              aria-label={t('reader.nextPageAria')}
              onClick={() => {
                setRightPanelExpanded(false);
                pdfRef.current?.nextPage();
                ebookRef.current?.nextPage();
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer shrink-0"
              style={{ color: palette.text }}
            >
              <ChevronRight size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </footer>
      )}

      {/* --- FOGLI DAL BASSO SU TELEFONO / SCHERMI < 1024 px (Quaderno & Studio unificati, Indice+Cerca) --- */}
      {!isThreeColumnDesktop && (
        <>
          <BottomSheet
            open={mobileAiSheetOpen}
            onOpenChange={setMobileAiSheetOpen}
            title={
              rightPanelTab === 'notebook'
                ? t('annotations.panelTitle')
                : t('studio.tabStudioAi')
            }
            closeLabel={
              rightPanelTab === 'notebook' ? t('reader.close') : t('ai.closePanelAria')
            }
          >
            {mobileAiSheetOpen && (
              <div className="h-[72dvh] max-h-[75dvh] flex flex-col overflow-hidden pr-0.5 relative">
                <Suspense fallback={<LoadingState />}>
                  <LazyStudioWorkspacePanel
                    key={isProjectMode ? projectId : id}
                    documentId={id}
                    projectContext={projectWorkspaceContext}
                    readerViewControl={readerViewControl}
                    documentLanguage={doc?.language ?? null}
                    renderKind={activeRenderKind}
                    currentUnit={currentStudioUnit}
                    totalUnits={totalStudioUnits}
                    readerReadyTick={readerReadyTick}
                    chapterTitle={locationLabel || doc?.title || project?.title || ''}
                    activeTab={rightPanelTab}
                    onChangeTab={setRightPanelTab}
                    externalRangePreset={externalRangePreset}
                    activeChapterRange={activeChapterRange}
                    selectedQuote={aiSelectionContext?.quote ?? null}
                    attachedQuote={aiSelectionContext}
                    onClearSelection={() => setAiSelectionContext(null)}
                    onRestoreQuote={handleRestoreQuote}
                    onJumpToQuote={handleJumpToQuote}
                    activeSnip={activeSnip}
                    onClearSnip={() => setActiveSnip(null)}
                    onStartSnip={isPdf && !user?.isGuest ? handleStartSnipMode : undefined}
                    onEditSnip={isPdf && !user?.isGuest ? handleEditSnip : undefined}
                    onRestoreSnip={handleRestoreSnip}
                    onCaptureCurrentPage={isPdf ? handleCaptureCurrentPdfPage : undefined}
                    ocrStatus={doc?.ocrStatus ?? null}
                    onTriggerOcrFromTutor={
                      isPdf && !user?.isGuest && !isOffline ? handleTriggerOcrFromTutor : undefined
                    }
                    initialAction={aiInitialAction}
                    actionTriggerId={aiActionTriggerId}
                    aiKeys={aiKeys}
                    onRefreshAiKeys={refreshAiKeys}
                    defaultResponseLanguage={userAiResponseLang}
                    highlights={highlights}
                    notes={notes}
                    cards={cards}
                    colorFilter={colorFilter}
                    onChangeColorFilter={setColorFilter}
                    extractUnitRangeText={extractUnitRangeText}
                    getActiveSectionText={getActiveSectionText}
                    getChapterSummaryText={getActiveSectionText}
                    onJumpCitation={handleJumpStudioCitation}
                    onJumpToHighlight={(hl) => {
                      jumpToHighlightLocator(hl);
                      setMobileAiSheetOpen(false);
                    }}
                    onJumpToCard={(c) => {
                      jumpToBookCard(c);
                      setMobileAiSheetOpen(false);
                    }}
                    onSaveAsNote={handleSaveAiResponseAsNote}
                    onConfirmCard={handleConfirmAiCard}
                    onSaveStudioCard={handleSaveStudioCard}
                    onUpdateCard={handleUpdateBookCard}
                    onDeleteCard={handleDeleteBookCard}
                    onAddFreeNote={handleCreateFreeNote}
                    onUpdateFreeNote={handleUpdateFreeNote}
                    onDeleteFreeNote={handleDeleteFreeNote}
                    onUpdateHighlightNote={handleUpdateInlineHighlightNote}
                    onDeleteHighlight={handleDeleteHighlightById}
                    notebookRevealSignal={notebookRevealSignal}
                    onClose={closeStudioPanel}
                    hideCloseButton
                    isOffline={isOffline}
                    feynmanVeilActive={showFeynmanVeil}
                    onRequestFeynmanVeil={setFeynmanVeilRequested}
                  />
                </Suspense>
              </div>
            )}
          </BottomSheet>

          <BottomSheet
            open={tocOpen}
            onOpenChange={setTocOpen}
            title={
              isProjectMode && project
                ? t('projects.leftTabSources', { count: project.sources.length })
                : t('reader.tocTitle')
            }
            closeLabel={t('reader.close')}
          >
            <div className="flex flex-col gap-2.5 max-h-[68dvh] overflow-y-auto pr-0.5">
              {isProjectMode && project && (
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-surface-muted shrink-0">
                  <button
                    type="button"
                    aria-pressed={leftColumnTab === 'sources'}
                    onClick={() => setLeftColumnTab('sources')}
                    className={`min-h-touch px-2.5 rounded-md border-0 text-xs cursor-pointer ${
                      leftColumnTab === 'sources'
                        ? 'bg-surface text-text font-semibold shadow-raised'
                        : 'bg-transparent text-text-muted font-medium'
                    }`}
                  >
                    {t('projects.leftTabSources', { count: project.sources.length })}
                  </button>
                  <button
                    type="button"
                    aria-pressed={leftColumnTab === 'toc'}
                    onClick={() => setLeftColumnTab('toc')}
                    className={`min-h-touch px-2.5 rounded-md border-0 text-xs cursor-pointer ${
                      leftColumnTab === 'toc'
                        ? 'bg-surface text-text font-semibold shadow-raised'
                        : 'bg-transparent text-text-muted font-medium'
                    }`}
                  >
                    {t('projects.leftTabToc')}
                  </button>
                </div>
              )}

              {isProjectMode && leftColumnTab === 'sources' ? (
                renderProjectSourcesList(true)
              ) : (
                <>
                  {/* Ricerca integrata nel foglio Indice su mobile (Opzione A) */}
                  {isPdf && (
                    <div className="flex flex-col gap-2 pb-2.5 border-b border-border shrink-0">
                      <form
                        onSubmit={(e) => void handlePdfSearchSubmit(e)}
                        className="flex items-center gap-2"
                      >
                        <label htmlFor={mobileSearchInputId} className="sr-only">
                          {t('reader.searchSheetTitle')}
                        </label>
                        <input
                          ref={mobileSearchInputRef}
                          id={mobileSearchInputId}
                          type="search"
                          value={pdfSearchQuery}
                          onChange={(e) => setPdfSearchQuery(e.target.value)}
                          placeholder={t('reader.searchPlaceholder')}
                          className="flex-grow min-w-0 min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text"
                        />
                        <Button type="submit" variant="primary" disabled={pdfSearching}>
                          {t('reader.searchButton')}
                        </Button>
                      </form>

                      {pdfSearchRan && pdfMatches.length === 0 ? (
                        <p className="m-0 text-base-sm text-text-muted py-1">
                          {t('reader.searchNoMatches')}
                        </p>
                      ) : (
                        pdfMatches.length > 0 && (
                          <div className="flex flex-col gap-1.5 max-h-[220px] overflow-y-auto">
                            {pdfMatches.map((m) => (
                              <button
                                key={`match-${m.pageNumber}`}
                                type="button"
                                onClick={() => {
                                  pdfRef.current?.goToPage(m.pageNumber);
                                  setTocOpen(false);
                                }}
                                className="min-h-touch p-3 rounded-lg bg-surface border border-border text-left flex flex-col gap-1 cursor-pointer hover:bg-surface-muted"
                              >
                                <span className="text-xs font-semibold text-ink">
                                  {t('reader.searchPageResult', { page: m.pageNumber })}
                                </span>
                                <span className="text-base-sm text-text line-clamp-2">
                                  {m.snippet}
                                </span>
                              </button>
                            ))}
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {isMedia ? (
                    mediaChapters.length === 0 ? (
                      <p className="m-0 text-base-sm text-text-muted py-3">
                        {t('media.noChaptersYet')}
                      </p>
                    ) : (
                      <div ref={mobileTocListRef} className="flex flex-col gap-1">
                        {mediaChapters.map((ch, chIdx) => {
                          const isActiveChapter = chIdx === activeTocIndex;
                          return (
                            <button
                              key={ch.id}
                              type="button"
                              data-testid={`mobile-project-media-chapter-${ch.idx}`}
                              data-toc-active={isActiveChapter ? 'true' : undefined}
                              aria-current={isActiveChapter ? 'location' : undefined}
                              onClick={() => {
                                mediaRef.current?.seekToMs(ch.startMs);
                                setTocOpen(false);
                              }}
                              className={`min-h-touch px-3 rounded-md border text-left text-base flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                isActiveChapter
                                  ? 'bg-ink-tint border-ink border-l-[3px] border-l-ink text-ink font-semibold'
                                  : 'bg-surface hover:bg-surface-muted border-border text-text'
                              }`}
                            >
                              <span className="truncate">{ch.title}</span>
                              <span className="text-sm font-semibold text-ink shrink-0 tabular-nums">
                                {formatTimestampMs(ch.startMs)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )
                  ) : toc.length === 0 ? (
                    <p className="m-0 text-base-sm text-text-muted py-3">{t('reader.tocEmpty')}</p>
                  ) : (
                    <div ref={mobileTocListRef} className="flex flex-col gap-1">
                      {toc.map((item, tocIdx) => {
                        const chMastery = tocMasteryByIndex.get(tocIdx);
                        const isActiveToc = tocIdx === activeTocIndex;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            data-toc-active={isActiveToc ? 'true' : undefined}
                            aria-current={isActiveToc ? 'location' : undefined}
                            onClick={() => {
                              if (isPdf && typeof item.pageNumber === 'number') {
                                pdfRef.current?.goToPage(item.pageNumber);
                              } else if (typeof item.sectionIndex === 'number') {
                                ebookRef.current?.goToSection(
                                  item.sectionIndex,
                                  extractHrefFragment(item.href)
                                );
                              }
                              setTocOpen(false);
                            }}
                            style={
                              item.level && item.level > 0
                                ? { paddingLeft: `${12 + Math.min(item.level, 3) * 14}px` }
                                : undefined
                            }
                            className={`min-h-touch px-3 rounded-md border text-left text-base flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              isActiveToc
                                ? 'bg-ink-tint border-ink border-l-[3px] border-l-ink text-ink font-semibold'
                                : 'bg-surface hover:bg-surface-muted border-border text-text'
                            }`}
                          >
                            <span
                              className={`truncate ${
                                isActiveToc
                                  ? 'text-ink font-semibold'
                                  : item.level && item.level > 0
                                    ? 'text-text-muted'
                                    : ''
                              }`}
                            >
                              {item.label}
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              {chMastery && (
                                <span
                                  data-testid={`mobile-toc-mastery-badge-${tocIdx}`}
                                  className={`px-2 py-0.5 rounded-pill text-xs font-semibold whitespace-nowrap ${masteryBadgeClasses(chMastery.level)}`}
                                >
                                  {t(`exam.levels.${chMastery.level}`)}
                                  {chMastery.avgRetrievability !== null
                                    ? ` ${Math.round(chMastery.avgRetrievability * 100)}%`
                                    : ''}
                                </span>
                              )}
                              {typeof item.pageNumber === 'number' && (
                                <span
                                  className={`text-sm shrink-0 tabular-nums ${
                                    isActiveToc ? 'font-semibold text-ink' : 'text-text-muted'
                                  }`}
                                >
                                  {item.pageNumber}
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </BottomSheet>

          {doc && (!isMedia || isReaderOfflineReady) && (
            <BottomSheet
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
              title={t('reader.settingsTitle')}
              closeLabel={t('reader.close')}
            >
              <div className="max-h-[70dvh] overflow-y-auto pr-1">
                {renderReaderSettingsControls()}
              </div>
            </BottomSheet>
          )}
        </>
      )}

      {/* Modale selezione e gestione sorgenti del progetto (lazy) */}
      {isProjectMode && project && sourcesModalOpen && (
        <Suspense fallback={null}>
          <LazyProjectSourcesModal
            open={sourcesModalOpen}
            onOpenChange={setSourcesModalOpen}
            initialProject={project}
            onSaved={(updatedProject) => {
              setProject(updatedProject);
              void refreshProjectNotebook();
              if (updatedProject.sources.length === 0) {
                setFollowActiveSourceAndPersist(false);
                setActiveProjectDocId('');
              } else if (
                !updatedProject.sources.some((s) => s.documentId === activeProjectDocId)
              ) {
                const nextId =
                  updatedProject.lastActiveDocumentId ?? updatedProject.sources[0]!.documentId;
                reconcileFollowActiveSource(updatedProject, nextId);
                handleSelectProjectSource(nextId);
              } else {
                reconcileFollowActiveSource(updatedProject, activeProjectDocId);
              }
            }}
          />
        </Suspense>
      )}

      {/* Modale abbinamento sottotitoli multipli .srt / .vtt (lazy, F-182) */}
      {isProjectMode && project && batchSubtitlesOpen && (
        <Suspense fallback={null}>
          <LazyProjectBatchSubtitlesModal
            open={batchSubtitlesOpen}
            onOpenChange={setBatchSubtitlesOpen}
            sources={project.sources}
            onCompleted={() => {
              if (projectId) {
                void fetchProjectApi(projectId)
                  .then((freshProject) => setProject(freshProject))
                  .catch(() => {});
              }
              if (id) {
                void fetchDocument(id)
                  .then((fresh) => setDoc(fresh))
                  .catch(() => {});
              }
              void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
              void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

export default ReaderPage;
