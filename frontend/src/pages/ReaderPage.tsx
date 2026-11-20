import { useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  FileDown,
  Highlighter,
  List as ListIcon,
  Minus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  lazy,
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
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import {
  type AiKeysListDto,
  fetchAiKeys,
  isLanguageDifferent,
  translateSelectionText,
  type VisualSnipCapture,
} from '../lib/aiApi';
import { apiFetch } from '../lib/api';
import {
  buildDocumentMarkdownExportUrl,
  describeHighlightLocation,
  HIGHLIGHT_SWATCHES,
  type HighlightColor,
  type HighlightItem,
  type HighlightLocator,
  type NoteItem,
} from '../lib/annotationsApi';
import { type DocumentItem, fetchDocument, LIBRARY_QUERY_KEY } from '../lib/libraryApi';
import {
  deleteCardOfflineFirst,
  deleteHighlightOfflineFirst,
  deleteNoteOfflineFirst,
  loadCardsOfflineFirst,
  loadHighlightsOfflineFirst,
  loadNotesOfflineFirst,
  saveCardOfflineFirst,
  saveHighlightOfflineFirst,
  saveNoteOfflineFirst,
  subscribeToAnnotationSync,
} from '../lib/offlineSync';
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
import { type ParsedStudioCitation, parseStudioCitation } from '../lib/studioApi';
import { type CardItem, type CardType, STUDY_STATS_QUERY_KEY } from '../lib/studyApi';
import type { EbookReaderHandle } from '../readers/foliate/EbookReaderView';
import type { MediaReaderHandle } from '../readers/media/MediaReaderView';
import type { PdfReaderHandle, PdfSearchMatch } from '../readers/pdf/PdfReaderView';
import { SelectionToolbar } from '../readers/SelectionToolbar';
import type {
  ExternalRangePreset,
  WorkspaceRightTab,
} from '../readers/StudioWorkspacePanel';

const LazyPdfReader = lazy(() => import('../readers/pdf/PdfReaderView'));
const LazyEbookReader = lazy(() => import('../readers/foliate/EbookReaderView'));
const LazyMediaReader = lazy(() => import('../readers/media/MediaReaderView'));
const LazyStudioWorkspacePanel = lazy(() => import('../readers/StudioWorkspacePanel'));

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

type AnnotationSheetTab = 'highlights' | 'notes';

export function ReaderPage() {
  const { id = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const mobileSearchInputId = useId();
  const desktopSearchInputId = useId();
  const pageJumpId = useId();
  const freeNoteId = useId();

  const pdfRef = useRef<PdfReaderHandle | null>(null);
  const ebookRef = useRef<EbookReaderHandle | null>(null);
  const mediaRef = useRef<MediaReaderHandle | null>(null);
  const desktopSearchInputRef = useRef<HTMLInputElement | null>(null);
  const aaPopoverRef = useRef<HTMLElement | null>(null);
  const aaToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const mediaChapterTextRef = useRef<string>('');
  const pendingSaveRef = useRef<{ locator: ReadingLocator; progress: number } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledDeepLinkHighlightRef = useRef<string | null>(null);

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
  const [readerReadyTick, setReaderReadyTick] = useState(0);
  const [pageJumpValue, setPageJumpValue] = useState('1');
  const [zoomScale, setZoomScale] = useState(1);

  const [toc, setToc] = useState<TocItem[]>([]);
  const [chromeVisible, setChromeVisible] = useState(true);

  // Stato mobile sheets (< 1024 px) e popover/colonne desktop (>= 1024 px, ADR 0002 / F-100)
  const [isThreeColumnDesktop, setIsThreeColumnDesktop] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024
  );
  const [leftPanelOpen, setLeftPanelOpen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1200
  );
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024
  );
  const [rightPanelTab, setRightPanelTab] = useState<WorkspaceRightTab>('ai');
  const [externalRangePreset, setExternalRangePreset] = useState<ExternalRangePreset | null>(null);

  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [annotationTab, setAnnotationTab] = useState<AnnotationSheetTab>('highlights');
  const [colorFilter, setColorFilter] = useState<HighlightColor | 'all'>('all');

  const [highlights, setHighlights] = useState<HighlightItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [cards, setCards] = useState<CardItem[]>([]);
  const [freeNoteDraft, setFreeNoteDraft] = useState('');

  const [pendingSelection, setPendingSelection] = useState<{
    quote: string;
    locator: HighlightLocator;
  } | null>(null);
  const [editingHighlight, setEditingHighlight] = useState<HighlightItem | null>(null);

  const [mobileAiSheetOpen, setMobileAiSheetOpen] = useState(false);
  const [aiSelectionContext, setAiSelectionContext] = useState<{
    quote: string;
    locator: HighlightLocator;
    existingHighlightId?: string;
  } | null>(null);
  const [aiInitialAction, setAiInitialAction] = useState<
    'explain' | 'suggest_cards' | 'chapter_summary' | null
  >(null);
  const [aiActionTriggerId, setAiActionTriggerId] = useState(0);
  const [snipMode, setSnipMode] = useState(false);
  const [activeSnip, setActiveSnip] = useState<VisualSnipCapture | null>(null);
  const [aiKeys, setAiKeys] = useState<AiKeysListDto | null>(null);
  const [userTranslateTo, setUserTranslateTo] = useState<string>(locale);
  const [userAiResponseLang, setUserAiResponseLang] = useState<string>('ui');

  const [pdfSearchQuery, setPdfSearchQuery] = useState('');
  const [pdfMatches, setPdfMatches] = useState<PdfSearchMatch[]>([]);
  const [pdfSearching, setPdfSearching] = useState(false);
  const [pdfSearchRan, setPdfSearchRan] = useState(false);

  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState(false);

  const userId = user?.id ?? '';

  const refreshAnnotations = useCallback(
    async (immediateSecondary = false) => {
      if (!id || !userId) {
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
      };

      if (immediateSecondary) {
        await loadNotesAndCards();
        return undefined;
      }
      const timer = setTimeout(
        () => {
          void loadNotesAndCards();
        },
        doc?.renderKind === 'media' ? 2800 : 120
      );
      return () => clearTimeout(timer);
    },
    [doc?.renderKind, id, userId]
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
      setIsThreeColumnDesktop(window.innerWidth >= 1024);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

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
        aaToggleBtnRef.current?.contains(target)
      ) {
        return;
      }
      setSettingsOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDownOutside);
    return () => document.removeEventListener('pointerdown', onPointerDownOutside);
  }, [isThreeColumnDesktop, settingsOpen]);

  useEffect(() => {
    if (!userId || loading) {
      return;
    }
    void fetchAiKeys()
      .then((res) => setAiKeys(res))
      .catch(() => {});
    void apiFetch<{ translateTo?: string; aiResponseLanguage?: string }>('/api/v1/settings')
      .then((s) => {
        if (s.translateTo) {
          setUserTranslateTo(s.translateTo);
        }
        if (s.aiResponseLanguage) {
          setUserAiResponseLang(s.aiResponseLanguage);
        }
      })
      .catch(() => {});
  }, [loading, userId]);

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
      void saveReadingPosition(docId, pending.locator, pending.progress)
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
          void queryClient.invalidateQueries({ queryKey: ['document', docId] });
        })
        .catch(() => {});
    },
    [queryClient]
  );

  const schedulePositionSave = useCallback(
    (locator: ReadingLocator, nextProgress: number) => {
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

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFatalError(false);

    Promise.all([fetchDocument(id), fetchReadingPosition(id), fetchReaderPrefs()])
      .then(async ([docData, posData, prefsData]) => {
        const isMediaDoc = docData.renderKind === 'media';
        const urlData = isMediaDoc ? null : await fetchSignedContentUrl(id);
        if (cancelled) {
          return;
        }
        setDoc(docData);
        setSignedUrl(urlData ? urlData.url : null);
        setContentSizeBytes(urlData?.sizeBytes || docData.sizeBytes || 0);
        setInitialLocator(posData.locator);
        setProgress(posData.progress);
        setPrefs(prefsData);
        if (posData.locator?.kind === 'pdf') {
          setCurrentPdfPage(posData.locator.page);
          setPageJumpValue(String(posData.locator.page));
        } else if (posData.locator?.kind === 'ebook') {
          setCurrentEbookCfi(posData.locator.cfi ?? '');
          if (typeof posData.locator.section === 'number') {
            setCurrentEbookSection(posData.locator.section);
          }
        } else if (posData.locator?.kind === 'media' && typeof posData.locator.start_ms === 'number') {
          setCurrentMediaSeconds(Math.floor(posData.locator.start_ms / 1000));
        }
        if (docData.renderKind === 'media') {
          setRightPanelOpen(false);
        }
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
      flushPendingPosition(id);
    };
  }, [id, flushPendingPosition]);

  const jumpToHighlightLocator = useCallback((hl: HighlightItem) => {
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
  }, []);

  const handleJumpStudioCitation = useCallback(
    (target: ParsedStudioCitation) => {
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
      if (!isThreeColumnDesktop) {
        setMobileAiSheetOpen(false);
      }
    },
    [isThreeColumnDesktop]
  );

  useEffect(() => {
    const deepHighlightId = searchParams.get('highlight');
    const deepPage = searchParams.get('page');
    const deepCfi = searchParams.get('cfi');
    const deepTimeMs = searchParams.get('t');
    const deepKey =
      deepHighlightId ??
      (deepTimeMs
        ? `t:${deepTimeMs}`
        : deepPage
          ? `p:${deepPage}`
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
      } else if (deepCfi) {
        ebookRef.current?.jumpToCfi(deepCfi);
        setInitialLocator({ kind: 'ebook', cfi: deepCfi });
      }
      const next = new URLSearchParams(searchParams);
      next.delete('page');
      next.delete('cfi');
      next.delete('t');
      next.delete('highlight');
      setSearchParams(next, { replace: true });
    }, 120);
    return () => clearTimeout(timer);
  }, [highlights, jumpToHighlightLocator, loading, searchParams, setSearchParams]);

  // Rinnovo automatico URL firmato ogni 4 minuti prima della scadenza dei 5 minuti (NF-05)
  useEffect(() => {
    if (!id || loading || fatalError || doc?.renderKind === 'media') {
      return;
    }
    const timer = setInterval(() => {
      void fetchSignedContentUrl(id)
        .then((fresh) => setSignedUrl(fresh.url))
        .catch(() => {});
    }, 240_000);
    return () => clearInterval(timer);
  }, [id, loading, fatalError, doc?.renderKind]);

  // Navigazione da tastiera (frecce sinistra / destra / Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === 'Escape') {
        setSnipMode(false);
        setPendingSelection(null);
        setEditingHighlight(null);
        setSettingsOpen(false);
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        pdfRef.current?.nextPage();
        ebookRef.current?.nextPage();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        pdfRef.current?.prevPage();
        ebookRef.current?.prevPage();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const updatePrefs = (patch: Partial<ReaderPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      void saveReaderPrefs(next).catch(() => {});
      return next;
    });
  };

  const bumpReaderReady = useCallback(() => {
    setReaderReadyTick((n) => n + 1);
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

  const handleSelectionCapture = useCallback(
    (sel: { quote: string; locator: HighlightLocator }) => {
      setEditingHighlight(null);
      setPendingSelection(sel);
    },
    []
  );

  const handleHighlightClick = useCallback((hl: HighlightItem) => {
    setPendingSelection(null);
    setEditingHighlight(hl);
  }, []);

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
    setHighlights((prev) => [...prev.filter((h) => h.id !== created.id), created]);
    setPendingSelection(null);
    setEditingHighlight(created);
  };

  const handleSaveHighlightNote = async (
    noteText: string,
    fallbackColor: HighlightColor
  ) => {
    if (!userId || !id) {
      return;
    }
    if (editingHighlight) {
      const updated = await saveHighlightOfflineFirst({
        userId,
        id: editingHighlight.id,
        documentId: id,
        color: editingHighlight.color,
        locator: editingHighlight.locator,
        quote: editingHighlight.quote,
        note: noteText,
        createdAt: editingHighlight.createdAt,
      });
      setHighlights((prev) => prev.map((h) => (h.id === updated.id ? updated : h)));
      setEditingHighlight(null);
      return;
    }
    if (!pendingSelection) {
      return;
    }
    const created = await saveHighlightOfflineFirst({
      userId,
      documentId: id,
      color: fallbackColor,
      locator: pendingSelection.locator,
      quote: pendingSelection.quote,
      note: noteText,
    });
    setHighlights((prev) => [...prev.filter((h) => h.id !== created.id), created]);
    setPendingSelection(null);
  };

  const handleUpdateInlineHighlightNote = async (hl: HighlightItem, nextNote: string) => {
    if (!userId || !id) {
      return;
    }
    const updated = await saveHighlightOfflineFirst({
      userId,
      id: hl.id,
      documentId: id,
      color: hl.color,
      locator: hl.locator,
      quote: hl.quote,
      note: nextNote,
      createdAt: hl.createdAt,
    });
    setHighlights((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
  };

  const handleDeleteActiveHighlight = async () => {
    if (!userId || !editingHighlight) {
      return;
    }
    const targetId = editingHighlight.id;
    setEditingHighlight(null);
    setHighlights((prev) => prev.filter((h) => h.id !== targetId));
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
        setRightPanelOpen(true);
      } else if (tab === 'ai' || tab === 'tutor') {
        setMobileAiSheetOpen(true);
      } else {
        setAnnotationsOpen(true);
      }
    },
    [isThreeColumnDesktop]
  );

  const toggleStudioTab = useCallback(
    (tab: WorkspaceRightTab) => {
      if (isThreeColumnDesktop) {
        if (rightPanelOpen && rightPanelTab === tab) {
          setRightPanelOpen(false);
        } else {
          setRightPanelTab(tab);
          setRightPanelOpen(true);
        }
      } else if (tab === 'ai' || tab === 'tutor') {
        setRightPanelTab(tab);
        setMobileAiSheetOpen((v) => !v);
      } else {
        setAnnotationsOpen((v) => !v);
      }
    },
    [isThreeColumnDesktop, rightPanelOpen, rightPanelTab]
  );

  const closeStudioPanel = useCallback(() => {
    if (isThreeColumnDesktop) {
      setRightPanelOpen(false);
    } else {
      setMobileAiSheetOpen(false);
    }
  }, [isThreeColumnDesktop]);

  const handleStartSnipMode = useCallback(() => {
    setSettingsOpen(false);
    setPendingSelection(null);
    setEditingHighlight(null);
    if (!isThreeColumnDesktop) {
      setMobileAiSheetOpen(false);
    }
    setSnipMode(true);
  }, [isThreeColumnDesktop]);

  const handleSnipCapture = useCallback(
    (snip: VisualSnipCapture) => {
      setSnipMode(false);
      setPendingSelection(null);
      setEditingHighlight(null);
      setAiInitialAction(null);
      setActiveSnip(snip);
      setRightPanelTab('tutor');
      if (isThreeColumnDesktop) {
        setRightPanelOpen(true);
      } else {
        setMobileAiSheetOpen(true);
      }
    },
    [isThreeColumnDesktop]
  );

  const openAiFromSelection = (mode: 'explain' | 'suggest_cards') => {
    const active = editingHighlight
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
        : null;
    setActiveSnip(null);
    setAiSelectionContext(active);
    setAiInitialAction(mode);
    setAiActionTriggerId((n) => n + 1);
    setPendingSelection(null);
    setEditingHighlight(null);
    setRightPanelTab('tutor');
    if (isThreeColumnDesktop) {
      setRightPanelOpen(true);
    } else {
      setMobileAiSheetOpen(true);
    }
  };

  const handleSaveAiResponseAsNote = async (noteBody: string, attachToSelection: boolean) => {
    if (!userId || !id) {
      return;
    }
    if (attachToSelection && aiSelectionContext) {
      const existing = aiSelectionContext.existingHighlightId
        ? highlights.find((h) => h.id === aiSelectionContext.existingHighlightId)
        : undefined;
      const mergedNote = existing?.note?.trim()
        ? `${existing.note.trim()}\n\n${noteBody}`
        : noteBody;
      const saved = await saveHighlightOfflineFirst({
        userId,
        id: existing?.id,
        documentId: id,
        color: existing?.color ?? 'yellow',
        locator: aiSelectionContext.locator,
        quote: aiSelectionContext.quote,
        note: mergedNote,
        createdAt: existing?.createdAt,
      });
      setHighlights((prev) => [...prev.filter((h) => h.id !== saved.id), saved]);
      setAiSelectionContext({
        quote: saved.quote,
        locator: saved.locator,
        existingHighlightId: saved.id,
      });
      return;
    }
    const freeNote = await saveNoteOfflineFirst({
      userId,
      documentId: id,
      body: noteBody,
    });
    setNotes((prev) => [freeNote, ...prev.filter((n) => n.id !== freeNote.id)]);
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
    setPendingSelection(null);
    setEditingHighlight(null);
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ['document', id] });
  };

  const handleConfirmAiCard = async (cardType: CardType, front: string, back: string) => {
    if (!userId || !id || !doc || !aiSelectionContext) {
      return;
    }
    const enrichedLocator =
      aiSelectionContext.locator.kind === 'ebook' &&
      locationLabel &&
      !aiSelectionContext.locator.chapterTitle
        ? { ...aiSelectionContext.locator, chapterTitle: locationLabel }
        : aiSelectionContext.locator;

    const saved = await saveCardOfflineFirst({
      userId,
      documentId: id,
      documentTitle: doc.title,
      highlightId: aiSelectionContext.existingHighlightId ?? null,
      type: cardType,
      front,
      back,
      originQuote: aiSelectionContext.quote,
      locator: enrichedLocator,
    });
    setCards((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ['document', id] });
  };

  const handleSaveStudioCard = async (params: {
    type: CardType;
    front: string;
    back: string;
    citation: string;
  }) => {
    if (!userId || !id || !doc) {
      return;
    }
    const parsed = parseStudioCitation(params.citation);
    let locator: HighlightLocator;
    if (doc.renderKind === 'media') {
      const startSec = parsed?.kind === 'media' ? parsed.seconds : currentMediaSeconds;
      locator = {
        kind: 'media',
        start_ms: Math.max(0, startSec * 1000),
        quote: params.front,
      };
    } else if (doc.renderKind === 'pdf' || doc.originalFormat === 'pdf') {
      const targetPage = parsed?.kind === 'page' ? parsed.page : Math.max(1, currentPdfPage);
      locator = {
        kind: 'pdf',
        page: targetPage,
        quote: { prefix: '', exact: params.front, suffix: '' },
        rects: [],
      };
    } else {
      const secIdx =
        parsed?.kind === 'section' ? parsed.sectionIndex : Math.max(0, currentEbookSection);
      const spineStep = (secIdx + 1) * 2;
      locator = {
        kind: 'ebook',
        cfi: currentEbookCfi || `epubcfi(/6/${spineStep}!/4/2)`,
        section: secIdx,
        chapterTitle: locationLabel || undefined,
      };
    }

    const saved = await saveCardOfflineFirst({
      userId,
      documentId: id,
      documentTitle: doc.title,
      highlightId: null,
      type: params.type,
      front: params.front,
      back: params.back,
      originQuote: params.citation ? `${params.front} ${params.citation}` : params.front,
      locator,
    });
    setCards((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ['document', id] });
  };

  const handleUpdateBookCard = async (card: CardItem, nextFront: string, nextBack: string) => {
    if (!userId || !id || !doc) {
      return;
    }
    const updated = await saveCardOfflineFirst({
      userId,
      id: card.id,
      documentId: id,
      documentTitle: doc.title,
      highlightId: card.highlightId ?? null,
      type: card.type,
      front: nextFront,
      back: nextBack,
      originQuote: card.originQuote ?? null,
      locator: card.locator,
    });
    setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
  };

  const handleDeleteBookCard = (cardId: string) => {
    if (!userId) {
      return;
    }
    setCards((prev) => prev.filter((c) => c.id !== cardId));
    void deleteCardOfflineFirst(userId, cardId);
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
  };

  const jumpToBookCard = useCallback((card: CardItem) => {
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
  }, []);

  const handleDismissReaderOverlays = useCallback(() => {
    setPendingSelection(null);
    setEditingHighlight(null);
    setSettingsOpen(false);
  }, []);

  const handleCreateFreeNote = async (body: string) => {
    if (!userId || !id || !body.trim()) {
      return;
    }
    const created = await saveNoteOfflineFirst({
      userId,
      documentId: id,
      body: body.trim(),
    });
    setNotes((prev) => [created, ...prev.filter((n) => n.id !== created.id)]);
  };

  const handleUpdateFreeNote = async (note: NoteItem, nextBody: string) => {
    if (!userId || !id || !nextBody.trim()) {
      return;
    }
    const updated = await saveNoteOfflineFirst({
      userId,
      id: note.id,
      documentId: id,
      body: nextBody.trim(),
      createdAt: note.createdAt,
    });
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
  };

  const handleDeleteFreeNote = (noteId: string) => {
    if (!userId) {
      return;
    }
    setNotes((prev) => prev.filter((x) => x.id !== noteId));
    void deleteNoteOfflineFirst(userId, noteId);
  };

  const handleDeleteHighlightById = (highlightId: string) => {
    if (!userId) {
      return;
    }
    setHighlights((prev) => prev.filter((x) => x.id !== highlightId));
    void deleteHighlightOfflineFirst(userId, highlightId);
  };

  const handleAddFreeNoteForm = async (e: FormEvent) => {
    e.preventDefault();
    if (!freeNoteDraft.trim()) {
      return;
    }
    const text = freeNoteDraft.trim();
    setFreeNoteDraft('');
    await handleCreateFreeNote(text);
  };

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
      pdfRef.current?.goToPage(parsed);
    }
  };

  const activeChapterRange = useMemo(() => {
    if (!doc || toc.length === 0 || doc.renderKind === 'media') {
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
    const startSecOneBased = (item.sectionIndex ?? 0) + 1;
    const nextItem = toc[matchedIdx + 1];
    const endSecOneBased =
      nextItem &&
      typeof nextItem.sectionIndex === 'number' &&
      nextItem.sectionIndex > (item.sectionIndex ?? 0)
        ? Math.min(nextItem.sectionIndex, startSecOneBased + 24)
        : startSecOneBased;
    return {
      title: item.label,
      start: startSecOneBased,
      end: Math.max(startSecOneBased, endSecOneBased),
    };
  }, [currentEbookSection, currentPdfPage, doc, pdfTotalPages, toc]);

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
      const nextItem = toc[tocIndex + 1];
      const endSecOneBased =
        nextItem && typeof nextItem.sectionIndex === 'number' && nextItem.sectionIndex > item.sectionIndex
          ? Math.min(nextItem.sectionIndex, startSecOneBased + 24)
          : startSecOneBased;
      ebookRef.current?.goToSection(item.sectionIndex);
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

  if (loading) {
    return (
      <main className="min-h-screen bg-paper text-text flex items-center justify-center p-6">
        <LoadingState />
      </main>
    );
  }

  const isMedia = doc?.renderKind === 'media';
  if (fatalError || !doc || (!isMedia && !signedUrl)) {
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
  const hasOpenAiKey = Boolean(aiKeys?.keys?.some((k) => k.provider === 'openai'));
  const hasAnyAiKey = Boolean(aiKeys?.keys && aiKeys.keys.length > 0);
  const isPdf = !isMedia && (doc.renderKind === 'pdf' || doc.originalFormat === 'pdf');
  const activeRenderKind: 'pdf' | 'ebook' | 'media' = isMedia
    ? 'media'
    : isPdf
      ? 'pdf'
      : 'ebook';
  const currentStudioUnit = isMedia
    ? currentMediaSeconds
    : isPdf
      ? currentPdfPage
      : currentEbookSection + 1;
  const totalStudioUnits = isMedia
    ? Math.max(0, Math.floor((doc.durationMs ?? 0) / 1000))
    : isPdf
      ? pdfTotalPages || (doc.pageCount ?? 0)
      : ebookRef.current?.getSectionCount() ?? Math.max(1, toc.length);

  if (isMedia) {
    const filteredMediaHighlights =
      colorFilter === 'all'
        ? highlights
        : highlights.filter((h) => h.color === colorFilter);

    return (
      <div className="min-h-screen flex flex-col bg-paper text-text">
        <div className="flex-grow min-h-0 flex items-stretch">
          <div className="flex-grow min-w-0">
            <Suspense fallback={<LoadingState />}>
              <LazyMediaReader
                ref={mediaRef}
                doc={doc}
                initialTimeMs={initialMediaTimeMs}
                hasOpenAiKey={hasOpenAiKey}
                hasAnyAiKey={hasAnyAiKey}
                highlights={highlights}
                onOpenAnnotations={() => toggleStudioTab('notebook')}
                onOpenStudio={() => {
                  setAiInitialAction(null);
                  toggleStudioTab('ai');
                }}
                onContentReady={bumpReaderReady}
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
                  setAiInitialAction('chapter_summary');
                  setAiActionTriggerId((n) => n + 1);
                  openStudioTab('tutor');
                }}
                onDocumentTranscriptReady={() => {
                  void fetchDocument(id)
                    .then((fresh) => setDoc(fresh))
                    .catch(() => {});
                }}
              />
            </Suspense>

            {(pendingSelection || editingHighlight) && (
              <SelectionToolbar
                activeColor={editingHighlight?.color ?? null}
                existingNote={editingHighlight?.note ?? null}
                isExistingHighlight={Boolean(editingHighlight)}
                selectedQuote={editingHighlight?.quote ?? pendingSelection?.quote ?? ''}
                showTranslateButton={isLanguageDifferent(doc.language, userTranslateTo || locale)}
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
                onAskAi={() => openAiFromSelection('explain')}
                onSuggestCards={() => openAiFromSelection('suggest_cards')}
                onDismiss={() => {
                  setPendingSelection(null);
                  setEditingHighlight(null);
                }}
              />
            )}
          </div>

          {rightPanelOpen && isThreeColumnDesktop && (
            <aside
              aria-label={t('ai.panelAria')}
              data-testid="ai-desktop-sidebar"
              className="w-[380px] xl:w-[420px] shrink-0 bg-surface text-text border-l border-border p-4 overflow-hidden flex flex-col"
            >
              <Suspense fallback={<LoadingState />}>
                <LazyStudioWorkspacePanel
                  documentId={id}
                  documentLanguage={doc.language}
                  renderKind="media"
                  currentUnit={currentStudioUnit}
                  totalUnits={totalStudioUnits}
                  readerReadyTick={readerReadyTick}
                  chapterTitle={locationLabel || doc.title}
                  activeTab={rightPanelTab}
                  onChangeTab={setRightPanelTab}
                  externalRangePreset={externalRangePreset}
                  activeChapterRange={activeChapterRange}
                  selectedQuote={
                    aiSelectionContext?.quote ??
                    editingHighlight?.quote ??
                    pendingSelection?.quote ??
                    null
                  }
                  onClearSelection={() => setAiSelectionContext(null)}
                  initialAction={aiInitialAction}
                  actionTriggerId={aiActionTriggerId}
                  aiKeys={aiKeys}
                  defaultResponseLanguage={userAiResponseLang}
                  highlights={highlights}
                  notes={notes}
                  cards={cards}
                  colorFilter={colorFilter}
                  onChangeColorFilter={setColorFilter}
                  extractUnitRangeText={extractUnitRangeText}
                  getActiveSectionText={getActiveSectionText}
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
                  onClose={closeStudioPanel}
                />
              </Suspense>
            </aside>
          )}
        </div>

        {!isThreeColumnDesktop && (
          <BottomSheet
            open={mobileAiSheetOpen}
            onOpenChange={setMobileAiSheetOpen}
            title={t('studio.tabStudioAi')}
            closeLabel={t('ai.closePanelAria')}
          >
            {mobileAiSheetOpen && (
              <div className="max-h-[75vh] overflow-y-auto pr-1">
                <Suspense fallback={<LoadingState />}>
                  <LazyStudioWorkspacePanel
                    documentId={id}
                    documentLanguage={doc.language}
                    renderKind="media"
                    currentUnit={currentStudioUnit}
                    totalUnits={totalStudioUnits}
                    readerReadyTick={readerReadyTick}
                    chapterTitle={locationLabel || doc.title}
                    activeTab={rightPanelTab}
                    onChangeTab={setRightPanelTab}
                    externalRangePreset={externalRangePreset}
                    activeChapterRange={activeChapterRange}
                    selectedQuote={aiSelectionContext?.quote ?? null}
                    initialAction={aiInitialAction}
                    aiKeys={aiKeys}
                    defaultResponseLanguage={userAiResponseLang}
                    highlights={highlights}
                    notes={notes}
                    cards={cards}
                    colorFilter={colorFilter}
                    onChangeColorFilter={setColorFilter}
                    extractUnitRangeText={extractUnitRangeText}
                    getActiveSectionText={getActiveSectionText}
                    onJumpCitation={handleJumpStudioCitation}
                    onJumpToHighlight={jumpToHighlightLocator}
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
                    onClose={closeStudioPanel}
                    hideCloseButton
                  />
                </Suspense>
              </div>
            )}
          </BottomSheet>
        )}

        {!isThreeColumnDesktop && (
          <BottomSheet
            open={annotationsOpen}
            onOpenChange={setAnnotationsOpen}
            title={t('annotations.panelTitle')}
            closeLabel={t('reader.close')}
          >
            <div className="flex flex-col gap-3 max-h-[72vh] overflow-y-auto pr-1">
              {filteredMediaHighlights.length === 0 ? (
                <p className="m-0 text-base-sm text-text-muted py-3">
                  {t('annotations.emptyHighlights')}
                </p>
              ) : (
                filteredMediaHighlights.map((hl) => {
                  const swatch =
                    HIGHLIGHT_SWATCHES[hl.color]?.solid ?? HIGHLIGHT_SWATCHES.yellow.solid;
                  const locLabel = describeHighlightLocation(hl.locator);
                  return (
                    <button
                      key={hl.id}
                      type="button"
                      onClick={() => {
                        jumpToHighlightLocator(hl);
                        setAnnotationsOpen(false);
                      }}
                      className="min-h-touch flex gap-2.5 p-2.5 rounded-lg bg-surface border border-border text-left cursor-pointer text-text"
                    >
                      <span
                        aria-hidden="true"
                        className="w-1 shrink-0 rounded-xs"
                        style={{ backgroundColor: swatch }}
                      />
                      <span className="flex flex-col gap-1 min-w-0">
                        <span className="font-serif text-base-sm leading-snug">«{hl.quote}»</span>
                        {hl.note && (
                          <span className="text-xs text-text p-1.5 rounded bg-surface-muted">
                            {hl.note}
                          </span>
                        )}
                        <span className="text-xs text-text-muted">{locLabel}</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </BottomSheet>
        )}
      </div>
    );
  }

  const palette = CHROME_PALETTES[prefs.theme];
  const percentInt = Math.min(100, Math.max(0, Math.round(progress * 100)));
  const activeLayout: ReaderLayout = isPdf ? prefs.pdfLayout : prefs.layout;
  const filteredHighlights =
    colorFilter === 'all' ? highlights : highlights.filter((h) => h.color === colorFilter);

  const renderReaderSettingsControls = () => (
    <div className="flex flex-col gap-4">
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
        <div className="flex items-center justify-between gap-2">
          <span className="text-base-sm font-semibold text-text">Zoom</span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              iconOnly
              aria-label={t('reader.zoomOutAria')}
              onClick={() => setZoomScale((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
            >
              <Minus size={18} strokeWidth={2} aria-hidden="true" />
            </Button>
            <Button variant="secondary" onClick={() => setZoomScale(1)}>
              {Math.round(zoomScale * 100)}%
            </Button>
            <Button
              variant="secondary"
              iconOnly
              aria-label={t('reader.zoomInAria')}
              onClick={() => setZoomScale((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
            >
              <Plus size={18} strokeWidth={2} aria-hidden="true" />
            </Button>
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
    </div>
  );

  return (
    <div
      data-testid="reader-shell"
      data-reader-theme={prefs.theme}
      className="h-screen h-dvh max-h-screen max-h-dvh w-full flex flex-col overflow-hidden relative"
      style={{ backgroundColor: palette.bg, color: palette.text }}
    >
      {/* Barra superiore del lettore */}
      {chromeVisible && (
        <header
          className="min-h-[56px] px-2 sidebar:px-5 py-1 flex items-center gap-1 border-b shrink-0"
          style={{ backgroundColor: palette.bar, borderColor: palette.border }}
        >
          <Link
            to="/library"
            onClick={() => flushPendingPosition(id)}
            aria-label={t('reader.backToLibrary')}
            className="min-w-touch min-h-touch px-2 inline-flex items-center justify-center gap-1 rounded-md no-underline font-medium"
            style={{ color: palette.text }}
          >
            <ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
            <span className="hidden sidebar:inline text-base-sm">{t('nav.library')}</span>
          </Link>

          <div className="flex-grow min-w-0 flex flex-col px-1">
            <h1 className="m-0 text-base font-semibold truncate">{doc.title}</h1>
            <span className="text-xs truncate" style={{ color: palette.quiet }}>
              {[doc.author, locationLabel, t('reader.percentOfBook', { percent: percentInt })]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>

          {/* Controlli rapidi zoom PDF in barra (nascosti quando il popover Aa è aperto per evitare pulsanti omonimi) */}
          {isPdf && !(settingsOpen && isThreeColumnDesktop) && (
            <div className="hidden sidebar:flex items-center gap-1">
              <button
                type="button"
                aria-label={t('reader.zoomOutAria')}
                onClick={() => setZoomScale((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
                style={{ color: palette.text }}
              >
                <Minus size={18} strokeWidth={2} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setZoomScale(1)}
                className="min-w-touch min-h-touch px-2 inline-flex items-center justify-center rounded-md bg-transparent border-0 text-sm font-semibold cursor-pointer"
                style={{ color: palette.text }}
              >
                {Math.round(zoomScale * 100)}%
              </button>
              <button
                type="button"
                aria-label={t('reader.zoomInAria')}
                onClick={() => setZoomScale((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
                style={{ color: palette.text }}
              >
                <Plus size={18} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          )}

          {isPdf && (
            <>
              <button
                type="button"
                data-testid="reader-snip-button"
                aria-label={t('studio.snipHeaderAria')}
                title={t('studio.snipHeaderAria')}
                aria-pressed={snipMode}
                onClick={() => {
                  setSettingsOpen(false);
                  setPendingSelection(null);
                  setEditingHighlight(null);
                  setSnipMode((v) => !v);
                }}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md border-0 cursor-pointer"
                style={{
                  backgroundColor: snipMode ? '#F2B544' : 'transparent',
                  color: snipMode ? '#1E2228' : palette.text,
                }}
              >
                <Crop size={20} strokeWidth={2} aria-hidden="true" />
              </button>

              <button
                type="button"
                aria-label={t('reader.searchInBookAria')}
                onClick={() => {
                  if (isThreeColumnDesktop) {
                    setLeftPanelOpen(true);
                    requestAnimationFrame(() => {
                      desktopSearchInputRef.current?.focus();
                    });
                  } else {
                    setSearchOpen(true);
                  }
                }}
                className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
                style={{ color: palette.text }}
              >
                <Search size={20} strokeWidth={2} aria-hidden="true" />
              </button>
            </>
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
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
            style={{ color: palette.text }}
          >
            <ListIcon size={20} strokeWidth={2} aria-hidden="true" />
          </button>

          <button
            ref={aaToggleBtnRef}
            type="button"
            aria-label={t('reader.textSettingsAria')}
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 font-serif text-lg font-semibold cursor-pointer"
            style={{ color: palette.text }}
          >
            Aa
          </button>

          <button
            type="button"
            aria-label={t('reader.annotationsAria')}
            aria-expanded={
              isThreeColumnDesktop
                ? rightPanelOpen && rightPanelTab === 'notebook'
                : annotationsOpen
            }
            onClick={() => {
              if (isThreeColumnDesktop) {
                if (rightPanelOpen && rightPanelTab === 'notebook') {
                  setRightPanelOpen(false);
                } else {
                  setRightPanelTab('notebook');
                  setRightPanelOpen(true);
                }
              } else {
                setAnnotationsOpen(true);
              }
            }}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
            style={{ color: palette.text }}
          >
            <Highlighter size={20} strokeWidth={2} aria-hidden="true" />
          </button>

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
            className="min-h-touch px-3 inline-flex items-center justify-center gap-1.5 rounded-md border-0 text-sm font-medium cursor-pointer"
            style={{ backgroundColor: '#1F3A5F', color: '#FFFFFF' }}
          >
            <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
            <span>{t('ai.headerButton')}</span>
          </button>
        </header>
      )}

      {/* WORKSPACE A 3 COLONNE SU DESKTOP (>= 1024 px, ADR 0002 / F-100):
          Colonna 1 (Sinistra): Ricerca inline + Indice capitoli
          Colonna 2 (Centro): Libro + Popover leggero Aa
          Colonna 3 (Destra): Studio AI + Quaderno inline */}
      <div className="flex-grow min-h-0 flex items-stretch overflow-hidden">
        {/* COLONNA 1 (Sinistra, collassabile senza popup) */}
        {isThreeColumnDesktop && leftPanelOpen && (
          <aside
            aria-label={t('studio.leftPanelAria')}
            data-testid="reader-left-column"
            tabIndex={0}
            className="w-[256px] xl:w-[276px] shrink-0 bg-surface text-text border-r border-border p-3.5 flex flex-col gap-3 overflow-y-auto"
          >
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
                  <Button type="submit" variant="primary" disabled={pdfSearching} className="px-3 text-xs">
                    {t('reader.searchButton')}
                  </Button>
                </form>

                {pdfSearchRan && pdfMatches.length === 0 ? (
                  <p className="m-0 text-xs text-text-muted py-1">{t('reader.searchNoMatches')}</p>
                ) : (
                  pdfMatches.length > 0 && (
                    <div className="flex flex-col gap-1.5 max-h-[210px] overflow-y-auto pr-0.5">
                      {pdfMatches.map((m) => (
                        <button
                          key={`desk-match-${m.pageNumber}`}
                          type="button"
                          onClick={() => pdfRef.current?.goToPage(m.pageNumber)}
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
            <div className="flex flex-col gap-1">
              {toc.length === 0 ? (
                <p className="m-0 text-xs text-text-muted py-2">{t('reader.tocEmpty')}</p>
              ) : (
                toc.map((item, tocIdx) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-1 rounded-lg border border-border bg-surface hover:bg-surface-muted pr-1"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isPdf && typeof item.pageNumber === 'number') {
                          pdfRef.current?.goToPage(item.pageNumber);
                        } else if (typeof item.sectionIndex === 'number') {
                          ebookRef.current?.goToSection(item.sectionIndex);
                        }
                      }}
                      className="min-h-touch flex-grow min-w-0 px-2.5 bg-transparent border-0 text-left text-xs text-text flex items-center justify-between gap-1.5 cursor-pointer"
                    >
                      <span className="truncate font-medium">{item.label}</span>
                      {typeof item.pageNumber === 'number' && (
                        <span className="text-[11px] text-text-muted shrink-0 tabular-nums">
                          {item.pageNumber}
                        </span>
                      )}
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
                ))
              )}
            </div>
          </aside>
        )}

        {/* COLONNA 2 (Centro: superficie di lettura + SelectionToolbar + Popover Aa non modale) */}
        <main className="flex-grow min-w-0 min-h-0 flex flex-col relative">
          <Suspense fallback={<LoadingState />}>
            {isPdf ? (
              <LazyPdfReader
                ref={pdfRef}
                signedUrl={signedUrl!}
                sizeBytes={contentSizeBytes}
                layout={prefs.pdfLayout}
                theme={prefs.theme}
                zoomScale={zoomScale}
                initialPage={initialLocator?.kind === 'pdf' ? initialLocator.page : 1}
                highlights={highlights}
                onLocationChange={handlePdfLocation}
                onTocReady={setToc}
                onContentReady={bumpReaderReady}
                onToggleChrome={() => setChromeVisible((v) => !v)}
                hasActiveOverlay={Boolean(pendingSelection || editingHighlight || settingsOpen)}
                onDismissActiveOverlay={handleDismissReaderOverlays}
                onSelectionCapture={handleSelectionCapture}
                onHighlightClick={handleHighlightClick}
                snipMode={snipMode}
                snipHintLabel={t('studio.snipOverlayHint')}
                snipCancelLabel={t('annotations.cancel')}
                onCancelSnip={() => setSnipMode(false)}
                onSnipCapture={handleSnipCapture}
                pageLabelTemplate={pageLabelTemplate}
                errorLabel={t('reader.loadError')}
              />
            ) : (
              <LazyEbookReader
                ref={ebookRef}
                signedUrl={signedUrl!}
                originalFormat={doc.originalFormat}
                documentTitle={doc.title}
                documentLanguage={doc.language}
                prefs={prefs}
                initialLocator={initialLocator?.kind === 'ebook' ? initialLocator : null}
                highlights={highlights}
                onLocationChange={handleEbookLocation}
                onTocReady={setToc}
                onContentReady={bumpReaderReady}
                onToggleChrome={() => setChromeVisible((v) => !v)}
                hasActiveOverlay={Boolean(pendingSelection || editingHighlight || settingsOpen)}
                onDismissActiveOverlay={handleDismissReaderOverlays}
                onSelectionCapture={handleSelectionCapture}
                onHighlightClick={handleHighlightClick}
                errorLabel={t('reader.loadError')}
              />
            )}
          </Suspense>

          {/* Popover leggero ancorato Aa su desktop (zero velo modale, F-100) */}
          {settingsOpen && isThreeColumnDesktop && (
            <section
              ref={aaPopoverRef}
              aria-label={t('reader.settingsTitle')}
              data-testid="reader-aa-popover"
              className="fixed top-[60px] right-4 z-30 w-[340px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-80px)] overflow-y-auto rounded-xl bg-surface text-text border border-border-strong shadow-floating p-4 flex flex-col gap-3.5"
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

          {(pendingSelection || editingHighlight) && (
            <SelectionToolbar
              activeColor={editingHighlight?.color ?? null}
              existingNote={editingHighlight?.note ?? null}
              isExistingHighlight={Boolean(editingHighlight)}
              selectedQuote={editingHighlight?.quote ?? pendingSelection?.quote ?? ''}
              showTranslateButton={isLanguageDifferent(doc.language, userTranslateTo || locale)}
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
              onAskAi={() => openAiFromSelection('explain')}
              onSuggestCards={() => openAiFromSelection('suggest_cards')}
              onDismiss={() => {
                setPendingSelection(null);
                setEditingHighlight(null);
              }}
            />
          )}
        </main>

        {/* COLONNA 3 (Destra: Studio | Tutor | Quaderno inline senza duplicazioni) */}
        {isThreeColumnDesktop && rightPanelOpen && (
          <aside
            aria-label={t('ai.panelAria')}
            data-testid="ai-desktop-sidebar"
            className="w-[384px] xl:w-[424px] min-h-0 relative shrink-0 bg-surface text-text border-l border-border p-4 overflow-hidden flex flex-col"
          >
            <Suspense fallback={<LoadingState />}>
              <LazyStudioWorkspacePanel
                documentId={id}
                documentLanguage={doc.language}
                renderKind={activeRenderKind}
                currentUnit={currentStudioUnit}
                totalUnits={totalStudioUnits}
                readerReadyTick={readerReadyTick}
                chapterTitle={locationLabel || doc.title}
                activeTab={rightPanelTab}
                onChangeTab={setRightPanelTab}
                externalRangePreset={externalRangePreset}
                activeChapterRange={activeChapterRange}
                selectedQuote={
                  aiSelectionContext?.quote ??
                  editingHighlight?.quote ??
                  pendingSelection?.quote ??
                  null
                }
                onClearSelection={() => setAiSelectionContext(null)}
                activeSnip={activeSnip}
                onClearSnip={() => setActiveSnip(null)}
                onStartSnip={isPdf ? handleStartSnipMode : undefined}
                initialAction={aiInitialAction}
                actionTriggerId={aiActionTriggerId}
                aiKeys={aiKeys}
                defaultResponseLanguage={userAiResponseLang}
                highlights={highlights}
                notes={notes}
                cards={cards}
                colorFilter={colorFilter}
                onChangeColorFilter={setColorFilter}
                extractUnitRangeText={extractUnitRangeText}
                getActiveSectionText={getActiveSectionText}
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
                onClose={closeStudioPanel}
                hideCloseButton={settingsOpen && isThreeColumnDesktop}
              />
            </Suspense>
          </aside>
        )}
      </div>

      {/* Barra inferiore con avanzamento e salto pagina (altezza bloccata h-[64px], zero oscillazioni) */}
      {chromeVisible && (
        <footer
          data-testid="reader-footer"
          className="h-[64px] px-3 sidebar:px-5 py-1.5 border-t flex flex-col justify-center gap-1 shrink-0"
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

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label={t('reader.prevPageAria')}
              onClick={() => {
                pdfRef.current?.prevPage();
                ebookRef.current?.prevPage();
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
              style={{ color: palette.text }}
            >
              <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
            </button>

            {isPdf && pdfTotalPages > 0 ? (
              <form onSubmit={handlePageJumpSubmit} className="flex items-center gap-2 text-xs">
                <label htmlFor={pageJumpId} style={{ color: palette.quiet }}>
                  {t('reader.jumpToPageLabel')}
                </label>
                <input
                  id={pageJumpId}
                  type="number"
                  min={1}
                  max={pdfTotalPages}
                  value={pageJumpValue}
                  onChange={(e) => setPageJumpValue(e.target.value)}
                  className="min-w-touch min-h-touch w-16 text-center rounded-md border px-2 text-sm"
                  style={{
                    backgroundColor: palette.bg,
                    color: palette.text,
                    borderColor: palette.border,
                  }}
                />
                <span style={{ color: palette.quiet }}>/ {pdfTotalPages}</span>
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

            <button
              type="button"
              aria-label={t('reader.nextPageAria')}
              onClick={() => {
                pdfRef.current?.nextPage();
                ebookRef.current?.nextPage();
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
              style={{ color: palette.text }}
            >
              <ChevronRight size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </footer>
      )}

      {/* --- FOGLI DAL BASSO SU TELEFONO / SCHERMI < 1024 px (continuità mobile NF-30) --- */}
      {!isThreeColumnDesktop && (
        <>
          <BottomSheet
            open={mobileAiSheetOpen}
            onOpenChange={setMobileAiSheetOpen}
            title={t('studio.tabStudioAi')}
            closeLabel={t('ai.closePanelAria')}
          >
            {mobileAiSheetOpen && (
              <div className="h-[72vh] max-h-[75vh] flex flex-col overflow-hidden pr-0.5 relative">
                <Suspense fallback={<LoadingState />}>
                  <LazyStudioWorkspacePanel
                    documentId={id}
                    documentLanguage={doc.language}
                    renderKind={activeRenderKind}
                    currentUnit={currentStudioUnit}
                    totalUnits={totalStudioUnits}
                    readerReadyTick={readerReadyTick}
                    chapterTitle={locationLabel || doc.title}
                    activeTab={rightPanelTab}
                    onChangeTab={setRightPanelTab}
                    externalRangePreset={externalRangePreset}
                    activeChapterRange={activeChapterRange}
                    selectedQuote={
                      aiSelectionContext?.quote ??
                      editingHighlight?.quote ??
                      pendingSelection?.quote ??
                      null
                    }
                    onClearSelection={() => setAiSelectionContext(null)}
                    activeSnip={activeSnip}
                    onClearSnip={() => setActiveSnip(null)}
                    onStartSnip={isPdf ? handleStartSnipMode : undefined}
                    initialAction={aiInitialAction}
                    actionTriggerId={aiActionTriggerId}
                    aiKeys={aiKeys}
                    defaultResponseLanguage={userAiResponseLang}
                    highlights={highlights}
                    notes={notes}
                    cards={cards}
                    colorFilter={colorFilter}
                    onChangeColorFilter={setColorFilter}
                    extractUnitRangeText={extractUnitRangeText}
                    getActiveSectionText={getActiveSectionText}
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
                    onClose={closeStudioPanel}
                    hideCloseButton
                  />
                </Suspense>
              </div>
            )}
          </BottomSheet>

          <BottomSheet
            open={annotationsOpen}
            onOpenChange={setAnnotationsOpen}
            title={t('annotations.panelTitle')}
            closeLabel={t('reader.close')}
          >
            <div className="flex flex-col gap-3 max-h-[72vh] overflow-y-auto pr-1">
              <div className="grid grid-cols-2 gap-1 p-1 bg-surface-muted rounded-lg">
                <button
                  type="button"
                  onClick={() => setAnnotationTab('highlights')}
                  className={`min-h-touch rounded-md border-0 text-base-sm cursor-pointer ${
                    annotationTab === 'highlights'
                      ? 'bg-surface text-text font-semibold shadow-raised'
                      : 'bg-transparent text-text-muted font-medium'
                  }`}
                >
                  {t('annotations.tabHighlights', { count: highlights.length })}
                </button>
                <button
                  type="button"
                  onClick={() => setAnnotationTab('notes')}
                  className={`min-h-touch rounded-md border-0 text-base-sm cursor-pointer ${
                    annotationTab === 'notes'
                      ? 'bg-surface text-text font-semibold shadow-raised'
                      : 'bg-transparent text-text-muted font-medium'
                  }`}
                >
                  {t('annotations.tabNotes', { count: notes.length })}
                </button>
              </div>

              {annotationTab === 'highlights' ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Chip active={colorFilter === 'all'} onClick={() => setColorFilter('all')}>
                      {t('annotations.filterAll')}
                    </Chip>
                    {(['yellow', 'green', 'blue', 'pink'] as HighlightColor[]).map((col) => (
                      <Chip
                        key={col}
                        active={colorFilter === col}
                        onClick={() => setColorFilter(col)}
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

                  {filteredHighlights.length === 0 ? (
                    <p className="m-0 text-base-sm text-text-muted py-3">
                      {highlights.length === 0
                        ? t('annotations.emptyHighlights')
                        : t('annotations.emptyColorHighlights')}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {filteredHighlights.map((hl) => {
                        const swatch =
                          HIGHLIGHT_SWATCHES[hl.color]?.solid ?? HIGHLIGHT_SWATCHES.yellow.solid;
                        const locLabel = describeHighlightLocation(hl.locator, (p) =>
                          t('reader.searchPageResult', { page: p })
                        );
                        return (
                          <div
                            key={hl.id}
                            className="flex items-stretch gap-2 p-2.5 rounded-lg bg-surface border border-border"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                jumpToHighlightLocator(hl);
                                setAnnotationsOpen(false);
                              }}
                              className="min-h-touch flex-grow flex gap-2.5 text-left bg-transparent border-0 p-1 cursor-pointer text-text"
                            >
                              <span
                                aria-hidden="true"
                                className="w-3 h-3 rounded-full shrink-0 mt-1"
                                style={{ borderRadius: '9999px', backgroundColor: swatch }}
                              />
                              <span className="flex flex-col gap-1 min-w-0">
                                <span className="font-serif text-base-sm leading-snug">
                                  «{hl.quote}»
                                </span>
                                {hl.note && (
                                  <span className="text-xs text-text p-1.5 rounded bg-surface-muted">
                                    {hl.note}
                                  </span>
                                )}
                                <span className="text-xs text-text-muted">{locLabel}</span>
                              </span>
                            </button>

                            <Button
                              variant="ghost"
                              iconOnly
                              aria-label={t('annotations.deleteHighlight')}
                              onClick={() => handleDeleteHighlightById(hl.id)}
                            >
                              <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col gap-2.5">
                  <form
                    onSubmit={(e) => void handleAddFreeNoteForm(e)}
                    className="flex flex-col gap-2"
                  >
                    <label htmlFor={freeNoteId} className="sr-only">
                      {t('annotations.freeNotePlaceholder')}
                    </label>
                    <textarea
                      id={freeNoteId}
                      rows={2}
                      value={freeNoteDraft}
                      onChange={(e) => setFreeNoteDraft(e.target.value)}
                      placeholder={t('annotations.freeNotePlaceholder')}
                      className="p-2.5 rounded-lg bg-surface border border-border-strong text-base text-text resize-none"
                    />
                    <div className="flex justify-end">
                      <Button type="submit" variant="primary" disabled={!freeNoteDraft.trim()}>
                        {t('annotations.addFreeNote')}
                      </Button>
                    </div>
                  </form>

                  {notes.length === 0 ? (
                    <p className="m-0 text-base-sm text-text-muted py-2">
                      {t('documentDetail.tabs.emptyNotes')}
                    </p>
                  ) : (
                    notes.map((n) => (
                      <div
                        key={n.id}
                        className="p-3 rounded-lg bg-surface border border-border flex items-start justify-between gap-2"
                      >
                        <p className="m-0 text-base-sm text-text whitespace-pre-wrap">{n.body}</p>
                        <Button
                          variant="ghost"
                          iconOnly
                          aria-label={t('annotations.deleteNoteAria')}
                          onClick={() => handleDeleteFreeNote(n.id)}
                        >
                          <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                        </Button>
                      </div>
                    ))
                  )}
                </div>
              )}

              <div className="pt-2 border-t border-border flex justify-end">
                <a
                  href={buildDocumentMarkdownExportUrl(doc.id)}
                  download
                  className="min-h-touch px-4 rounded-lg bg-surface text-text border border-border-strong no-underline text-base-sm font-medium inline-flex items-center gap-2 hover:bg-surface-muted"
                >
                  <FileDown size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{t('annotations.exportMarkdown')}</span>
                </a>
              </div>
            </div>
          </BottomSheet>

          <BottomSheet
            open={tocOpen}
            onOpenChange={setTocOpen}
            title={t('reader.tocTitle')}
            closeLabel={t('reader.close')}
          >
            <div className="flex flex-col gap-1 max-h-[360px] overflow-y-auto">
              {toc.length === 0 ? (
                <p className="m-0 text-base-sm text-text-muted py-3">{t('reader.tocEmpty')}</p>
              ) : (
                toc.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (isPdf && typeof item.pageNumber === 'number') {
                        pdfRef.current?.goToPage(item.pageNumber);
                      } else if (typeof item.sectionIndex === 'number') {
                        ebookRef.current?.goToSection(item.sectionIndex);
                      }
                      setTocOpen(false);
                    }}
                    className="min-h-touch px-3 rounded-md bg-surface hover:bg-surface-muted border border-border text-left text-base text-text flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">{item.label}</span>
                    {typeof item.pageNumber === 'number' && (
                      <span className="text-sm text-text-muted shrink-0">{item.pageNumber}</span>
                    )}
                  </button>
                ))
              )}
            </div>
          </BottomSheet>

          {isPdf && (
            <BottomSheet
              open={searchOpen}
              onOpenChange={setSearchOpen}
              title={t('reader.searchSheetTitle')}
              closeLabel={t('reader.close')}
            >
              <form
                onSubmit={(e) => void handlePdfSearchSubmit(e)}
                className="flex items-center gap-2"
              >
                <label htmlFor={mobileSearchInputId} className="sr-only">
                  {t('reader.searchSheetTitle')}
                </label>
                <input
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

              <div className="flex flex-col gap-2 max-h-[300px] overflow-y-auto">
                {pdfSearchRan && pdfMatches.length === 0 ? (
                  <p className="m-0 text-base-sm text-text-muted py-2">
                    {t('reader.searchNoMatches')}
                  </p>
                ) : (
                  pdfMatches.map((m) => (
                    <button
                      key={`match-${m.pageNumber}`}
                      type="button"
                      onClick={() => {
                        pdfRef.current?.goToPage(m.pageNumber);
                        setSearchOpen(false);
                      }}
                      className="min-h-touch p-3 rounded-lg bg-surface border border-border text-left flex flex-col gap-1 cursor-pointer hover:bg-surface-muted"
                    >
                      <span className="text-xs font-semibold text-ink">
                        {t('reader.searchPageResult', { page: m.pageNumber })}
                      </span>
                      <span className="text-base-sm text-text line-clamp-2">{m.snippet}</span>
                    </button>
                  ))
                )}
              </div>
            </BottomSheet>
          )}

          <BottomSheet
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            title={t('reader.settingsTitle')}
            closeLabel={t('reader.close')}
          >
            <div className="max-h-[70vh] overflow-y-auto pr-1">{renderReaderSettingsControls()}</div>
          </BottomSheet>
        </>
      )}
    </div>
  );
}

export default ReaderPage;
