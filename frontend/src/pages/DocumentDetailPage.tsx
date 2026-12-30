import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  Download,
  FileDown,
  Loader2,
  Pencil,
  RefreshCw,
  ScanText,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { CheckboxField } from '../components/ui/CheckboxField';
import { ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import {
  buildDocumentMarkdownExportUrl,
  describeHighlightLocation,
  HIGHLIGHT_SWATCHES,
  type HighlightItem,
  type NoteItem,
} from '../lib/annotationsApi';
import { ApiError } from '../lib/api';
import {
  assignDocumentTags,
  cancelDocumentOcr,
  createTag,
  deleteDocument,
  type DocumentItem,
  fetchDocument,
  fetchTags,
  LIBRARY_QUERY_KEY,
  type OcrLanguageCode,
  patchDocument,
  requestDocumentOcr,
  TAGS_QUERY_KEY,
} from '../lib/libraryApi';
import {
  formatOcrEstimate,
  isValidOcrLanguageCode,
  OCR_MAIN_LANGUAGE_CODES,
  OCR_OTHER_LANGUAGE_CODES,
  readLastOcrLanguage,
  saveLastOcrLanguage,
} from '../lib/ocrPrefs';
import { isOfflineNow } from '../lib/offlineSession';
import {
  buildAnkiExportUrl,
  type CardItem,
  formatCardDueBadge,
  STUDY_STATS_QUERY_KEY,
} from '../lib/studyApi';

// NF-20: scheda download offline caricata con React.lazy per lasciare Dexie fuori dal bundle iniziale
const LazyDocumentOfflineCard = lazy(
  () => import('../components/offline/DocumentOfflineCard')
);

type DetailTab = 'highlights' | 'notes' | 'cards';

export function DocumentDetailPage() {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  const { t, locale } = useI18n();
  const { user, isOfflineSession, refreshUser } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [networkOffline, setNetworkOffline] = useState<boolean>(() => isOfflineNow());
  const isOffline = networkOffline || isOfflineSession;
  const [offlineDocSnapshot, setOfflineDocSnapshot] = useState<DocumentItem | null>(null);
  const [offlineCoverUrl, setOfflineCoverUrl] = useState<string | null>(null);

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

  const titleInputId = useId();
  const authorInputId = useId();
  const langSelectId = useId();
  const quickTagInputId = useId();
  const freeNoteInputId = useId();
  const ocrLangSelectId = useId();

  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<DetailTab>(
    initialTabParam === 'notes' || initialTabParam === 'cards'
      ? initialTabParam
      : 'highlights'
  );
  const [editOpen, setEditOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [ocrLang, setOcrLang] = useState<OcrLanguageCode>(() => readLastOcrLanguage(locale));
  const ocrLangUserTouchedRef = useRef(false);
  const [ocrActionError, setOcrActionError] = useState<string | null>(null);
  const [ocrRerunOpen, setOcrRerunOpen] = useState(false);

  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editLanguage, setEditLanguage] = useState('it');
  const [editError, setEditError] = useState<string | null>(null);

  const [draftTagIds, setDraftTagIds] = useState<string[]>([]);
  const [quickNewTag, setQuickNewTag] = useState('');

  const [highlights, setHighlights] = useState<HighlightItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [cards, setCards] = useState<CardItem[]>([]);
  const [newFreeNote, setNewFreeNote] = useState('');

  const reloadAnnotations = useCallback(async () => {
    if (!id || !user?.id) {
      return;
    }
    const syncMod = await import('../lib/offlineSync');
    const [loadedHighlights, loadedNotes, loadedCards] = await Promise.all([
      syncMod.loadHighlightsOfflineFirst(user.id, id),
      syncMod.loadNotesOfflineFirst(user.id, id),
      syncMod.loadCardsOfflineFirst(user.id, id),
    ]);
    setHighlights(loadedHighlights);
    setNotes(loadedNotes);
    setCards(loadedCards);
  }, [id, user?.id]);

  useEffect(() => {
    void reloadAnnotations();
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    void import('../lib/offlineSync').then((mod) => {
      if (!cancelled) {
        unsubscribe = mod.subscribeToAnnotationSync(() => {
          void reloadAnnotations();
        });
      }
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [reloadAnnotations]);

  const docQuery = useQuery({
    queryKey: ['document', id],
    queryFn: () => fetchDocument(id),
    enabled: Boolean(id) && !isOffline,
    refetchInterval: (query) => {
      const st = query.state.data?.status;
      const ocrSt = query.state.data?.ocrStatus;
      return st === 'uploaded' ||
        st === 'processing' ||
        ocrSt === 'queued' ||
        ocrSt === 'processing'
        ? 2500
        : false;
    },
  });

  const tagsQuery = useQuery({
    queryKey: TAGS_QUERY_KEY,
    queryFn: fetchTags,
    enabled: !isOffline,
  });

  // Fallback offline: carica lo snapshot e la copertina locale del documento scaricato (F-141)
  useEffect(() => {
    if (!id || !user?.id) {
      return;
    }
    if (!isOffline && !docQuery.isError) {
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    void import('../lib/offlineContentStore')
      .then(async (mod) => {
        const [stored, coverBlob] = await Promise.all([
          mod.getOfflineDocument(user.id, id),
          mod.loadOfflineCoverBlob(user.id, id),
        ]);
        if (cancelled) {
          return;
        }
        setOfflineDocSnapshot(stored?.document ?? null);
        if (coverBlob && typeof URL.createObjectURL === 'function') {
          createdUrl = URL.createObjectURL(coverBlob);
          setOfflineCoverUrl(createdUrl);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [docQuery.isError, id, isOffline, user?.id]);

  const doc = docQuery.data ?? offlineDocSnapshot ?? undefined;

  useEffect(() => {
    if (doc) {
      setEditTitle(doc.title);
      setEditAuthor(doc.author ?? '');
      const normalized =
        doc.language === 'it' || doc.language === 'en' ? doc.language : 'other';
      setEditLanguage(normalized);
      setDraftTagIds(doc.tags.map((tg) => tg.id));
    }
  }, [doc]);

  useEffect(() => {
    ocrLangUserTouchedRef.current = false;
  }, [doc?.id]);

  useEffect(() => {
    if (ocrLangUserTouchedRef.current) {
      return;
    }
    if (isValidOcrLanguageCode(doc?.ocrLanguage)) {
      setOcrLang(doc.ocrLanguage);
    } else {
      setOcrLang(readLastOcrLanguage(locale));
    }
  }, [doc?.id, doc?.ocrLanguage, locale]);

  const handleOcrLangSelect = useCallback((next: OcrLanguageCode) => {
    ocrLangUserTouchedRef.current = true;
    setOcrLang(next);
    saveLastOcrLanguage(next);
  }, []);

  const ocrMut = useMutation({
    mutationFn: (force: boolean) => {
      saveLastOcrLanguage(ocrLang);
      return requestDocumentOcr(id, { language: ocrLang, force });
    },
    onSuccess: (updated) => {
      setOcrActionError(null);
      setOcrRerunOpen(false);
      queryClient.setQueryData(['document', id], updated);
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
    },
    onError: (err) => {
      setOcrActionError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    },
  });

  const cancelOcrMut = useMutation({
    mutationFn: () => cancelDocumentOcr(id),
    onSuccess: (updated) => {
      setOcrActionError(null);
      queryClient.setQueryData(['document', id], updated);
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
    },
    onError: (err) => {
      setOcrActionError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    },
  });

  const patchMut = useMutation({
    mutationFn: () =>
      patchDocument(id, {
        title: editTitle.trim(),
        author: editAuthor.trim(),
        language: editLanguage,
      }),
    onSuccess: (updated) => {
      setEditOpen(false);
      setEditError(null);
      queryClient.setQueryData(['document', id], updated);
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
    },
    onError: (err) => {
      setEditError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    },
  });

  const saveTagsMut = useMutation({
    mutationFn: (tagIds: string[]) => assignDocumentTags(id, tagIds),
    onSuccess: (updated) => {
      setTagsOpen(false);
      queryClient.setQueryData(['document', id], updated);
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY });
    },
  });

  const quickCreateTagMut = useMutation({
    mutationFn: (name: string) => createTag(name),
    onSuccess: (created) => {
      setQuickNewTag('');
      setDraftTagIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      void queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY });
    },
  });

  const deleteMut = useMutation({
    mutationFn: () => deleteDocument(id),
    onSuccess: async () => {
      if (user?.id && id) {
        await import('../lib/offlineContentStore')
          .then((mod) => mod.removeOfflineDocument(user.id, id))
          .catch(() => {});
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY }),
        refreshUser(),
      ]);
      navigate('/library', { replace: true });
    },
  });

  const handleEditSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim()) {
      return;
    }
    patchMut.mutate();
  };

  const handleQuickAddTag = (e: FormEvent) => {
    e.preventDefault();
    if (!quickNewTag.trim()) {
      return;
    }
    quickCreateTagMut.mutate(quickNewTag.trim());
  };

  const handleAddFreeNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!newFreeNote.trim() || !user?.id || !id) {
      return;
    }
    const text = newFreeNote.trim();
    setNewFreeNote('');
    const syncMod = await import('../lib/offlineSync');
    const created = await syncMod.saveNoteOfflineFirst({
      userId: user.id,
      documentId: id,
      body: text,
    });
    setNotes((prev) => [created, ...prev.filter((n) => n.id !== created.id)]);
  };

  const handleDeleteFreeNote = async (noteId: string) => {
    if (!user?.id) {
      return;
    }
    const syncMod = await import('../lib/offlineSync');
    await syncMod.deleteNoteOfflineFirst(user.id, noteId);
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
  };

  const handleDeleteCard = async (cardId: string) => {
    if (!user?.id) {
      return;
    }
    const syncMod = await import('../lib/offlineSync');
    await syncMod.deleteCardOfflineFirst(user.id, cardId);
    setCards((prev) => prev.filter((c) => c.id !== cardId));
    void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
  };

  if (docQuery.isLoading && !offlineDocSnapshot && !isOffline) {
    return (
      <main className="px-5 py-6 max-w-[760px]">
        <LoadingState />
      </main>
    );
  }

  if (!doc) {
    if (isOffline) {
      return (
        <main className="px-5 py-6 max-w-[760px] flex flex-col gap-4">
          <h1 className="m-0 font-reading text-2xl font-semibold text-text">
            {t('offline.notDownloadedTitle')}
          </h1>
          <p className="m-0 text-base text-text-muted">{t('offline.notDownloadedHint')}</p>
          <Button variant="primary" asChild className="self-start">
            <Link to="/library" className="no-underline">
              {t('documentDetail.backToLibrary')}
            </Link>
          </Button>
        </main>
      );
    }
    return (
      <main className="px-5 py-6 max-w-[760px]">
        <ErrorState onRetry={() => void docQuery.refetch()} />
      </main>
    );
  }

  const isProcessing = doc.status === 'uploaded' || doc.status === 'processing';
  const isFailed = doc.status === 'failed';
  const isReady = doc.status === 'ready';

  const languageLabel =
    doc.language === 'it'
      ? t('documentDetail.languages.it')
      : doc.language === 'en'
        ? t('documentDetail.languages.en')
        : t('documentDetail.languages.other');

  const metaParts = [
    languageLabel,
    doc.originalFormat.toUpperCase(),
    doc.pageCount ? t('documentDetail.pagesCount', { count: doc.pageCount }) : null,
    t('documentDetail.readPercent', { percent: Math.round(doc.progress * 100) }),
  ].filter(Boolean);

  const tabs: Array<{ id: DetailTab; label: string }> = [
    {
      id: 'highlights',
      label: t('documentDetail.tabs.highlights', { count: highlights.length }),
    },
    { id: 'notes', label: t('documentDetail.tabs.notes', { count: notes.length }) },
    { id: 'cards', label: t('documentDetail.tabs.cards', { count: cards.length }) },
  ];

  return (
    <main className="px-5 pt-3 pb-8 sidebar:px-10 sidebar:py-8 flex flex-col gap-5 max-w-[760px]">
      <header className="min-h-[56px] flex items-center gap-2">
        <Link
          to="/library"
          aria-label={t('documentDetail.backToLibrary')}
          className="w-touch h-touch inline-flex items-center justify-center rounded-lg text-text hover:bg-surface-muted no-underline"
        >
          <ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
        </Link>

        <span className="flex-grow" />

        <Button
          variant="secondary"
          disabled={isOffline}
          onClick={() => {
            setEditError(null);
            setEditOpen(true);
          }}
        >
          <Pencil size={16} strokeWidth={2} aria-hidden="true" />
          <span>{t('documentDetail.editMetadata')}</span>
        </Button>

        <Button
          variant="danger"
          disabled={isOffline}
          onClick={() => setDeleteOpen(true)}
          aria-label={t('documentDetail.deleteBook')}
        >
          <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
          <span className="hidden sidebar:inline">{t('documentDetail.deleteBook')}</span>
        </Button>
      </header>

      {isProcessing && (
        <div
          role="status"
          className="flex items-center gap-3 p-3.5 rounded-lg bg-surface-muted border border-border text-base-sm text-text"
        >
          <Loader2
            size={18}
            strokeWidth={2}
            className="text-ink animate-spin shrink-0"
            aria-hidden="true"
          />
          <span>{t('documentDetail.processingBanner')}</span>
        </div>
      )}

      {isFailed && (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 rounded-lg bg-danger/10 border border-danger text-danger text-base-sm"
        >
          <AlertTriangle
            size={20}
            strokeWidth={2}
            className="shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="flex flex-col gap-1">
            <strong className="font-semibold">{t('documentDetail.failedBannerTitle')}</strong>
            <span>{doc.error}</span>
          </div>
        </div>
      )}

      {/* Stato e controllo OCR per PDF scansionati (Fase 12, ADR 0004, ADR 0017) */}
      {!user?.isGuest && isReady && doc.renderKind === 'pdf' && doc.ocrStatus === 'recommended' && (
        <section
          aria-label={t('ocr.languageLabel')}
          data-testid="doc-ocr-recommended-banner"
          className="flex flex-col gap-3 p-4 rounded-lg bg-surface border border-border-strong"
        >
          <div className="flex items-start gap-3">
            <ScanText size={20} strokeWidth={2} className="text-ink shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex flex-col gap-1 min-w-0">
              <strong className="text-base-sm font-semibold text-text">
                {t('ocr.recommendedTitle', {
                  pages: String(Math.max(1, doc.ocrPagesMissingText ?? 1)),
                })}
              </strong>
              <p className="m-0 text-sm text-text-muted leading-snug">
                {t('ocr.recommendedDescription')}{' '}
                <span>
                  {t('ocr.estimateHint', {
                    estimate: formatOcrEstimate(doc.ocrPagesMissingText ?? doc.pageCount ?? 1, ocrLang),
                  })}
                </span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor={ocrLangSelectId} className="sr-only">
              {t('ocr.languageLabel')}
            </label>
            <select
              id={ocrLangSelectId}
              data-testid="doc-ocr-language-select"
              value={ocrLang}
              disabled={isOffline || ocrMut.isPending}
              onChange={(e) => handleOcrLangSelect(e.target.value as OcrLanguageCode)}
              className="min-h-touch max-w-full min-w-0 px-3 rounded-lg bg-surface border border-border-strong text-sm text-text disabled:opacity-60"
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
              data-testid="doc-ocr-start-btn"
              disabled={isOffline || ocrMut.isPending}
              onClick={() => ocrMut.mutate(false)}
            >
              <ScanText size={16} strokeWidth={2} aria-hidden="true" />
              <span>{ocrMut.isPending ? t('ocr.startingButton') : t('ocr.startButton')}</span>
            </Button>
          </div>
          {isOffline && (
            <p className="m-0 text-xs text-text-muted">{t('ocr.offlineDisabledHint')}</p>
          )}
          {ocrActionError && (
            <p role="alert" className="m-0 text-sm text-danger">
              {ocrActionError}
            </p>
          )}
        </section>
      )}

      {!user?.isGuest &&
        isReady &&
        doc.renderKind === 'pdf' &&
        (doc.ocrStatus === 'queued' || doc.ocrStatus === 'processing') && (() => {
          const totalPages = Math.max(1, doc.pageCount ?? doc.ocrPagesMissingText ?? 1);
          const pagesDone = Math.min(totalPages, Math.max(0, doc.ocrPagesDone ?? 0));
          const showProgress = doc.ocrStatus === 'processing' && pagesDone > 0;
          const pct = Math.min(100, Math.round((pagesDone / totalPages) * 100));
          const cancelling = Boolean(doc.ocrCancelRequested) || cancelOcrMut.isPending;
          return (
            <div
              role="status"
              data-testid="doc-ocr-running-banner"
              className="flex flex-col gap-2.5 p-3.5 rounded-lg bg-surface-muted border border-border text-base-sm text-text"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <Loader2
                    size={18}
                    strokeWidth={2}
                    className="text-ink animate-spin shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <strong className="font-semibold">
                      {showProgress
                        ? t('ocr.processingProgressTitle', {
                            done: String(pagesDone),
                            total: String(totalPages),
                          })
                        : doc.ocrStatus === 'processing'
                          ? t('ocr.processingTitle')
                          : t('ocr.queuedTitle')}
                    </strong>
                    <span className="text-sm text-text-muted">{t('ocr.runningDescription')}</span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="doc-ocr-cancel-btn"
                  disabled={isOffline || cancelling}
                  onClick={() => cancelOcrMut.mutate()}
                >
                  <X size={15} strokeWidth={2} aria-hidden="true" />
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
              {ocrActionError && (
                <p role="alert" className="m-0 text-sm text-danger">
                  {ocrActionError}
                </p>
              )}
            </div>
          );
        })()}

      {!user?.isGuest && isReady && doc.renderKind === 'pdf' && doc.ocrStatus === 'failed' && (
        <div
          role="alert"
          data-testid="doc-ocr-failed-banner"
          className="flex flex-col gap-3 p-4 rounded-lg bg-surface border border-danger text-base-sm"
        >
          <div className="flex items-start gap-3 text-danger">
            <AlertTriangle size={20} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <strong className="font-semibold">{t('ocr.failedTitle')}</strong>
              <span className="text-text">{doc.ocrError}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor={ocrLangSelectId} className="sr-only">
              {t('ocr.languageLabel')}
            </label>
            <select
              id={ocrLangSelectId}
              data-testid="doc-ocr-language-select"
              value={ocrLang}
              disabled={isOffline || ocrMut.isPending}
              onChange={(e) => handleOcrLangSelect(e.target.value as OcrLanguageCode)}
              className="min-h-touch max-w-full min-w-0 px-3 rounded-lg bg-surface border border-border-strong text-sm text-text disabled:opacity-60"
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
              data-testid="doc-ocr-retry-btn"
              disabled={isOffline || ocrMut.isPending}
              onClick={() => ocrMut.mutate(false)}
            >
              <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
              <span>{t('ocr.retryButton')}</span>
            </Button>
          </div>
          {ocrActionError && (
            <p role="alert" className="m-0 text-sm text-danger">
              {ocrActionError}
            </p>
          )}
        </div>
      )}

      {!user?.isGuest && isReady && doc.renderKind === 'pdf' && doc.ocrStatus === 'ready' && (
        <div
          data-testid="doc-ocr-ready-banner"
          className="flex flex-col gap-2.5 p-3 rounded-lg bg-surface-muted border border-border"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-medium text-text">
              <CheckCircle2 size={16} strokeWidth={2} className="text-success shrink-0" aria-hidden="true" />
              <span>
                {t('ocr.readyBadge', {
                  lang: isValidOcrLanguageCode(doc.ocrLanguage)
                    ? t(`ocr.languages.${doc.ocrLanguage}`)
                    : t('ocr.languages.ita+eng'),
                })}
              </span>
            </span>
            <button
              type="button"
              data-testid="doc-ocr-rerun-toggle"
              disabled={isOffline}
              onClick={() => setOcrRerunOpen((v) => !v)}
              className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-sm font-medium text-text hover:bg-surface-muted cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {t('ocr.rerunButton')}
            </button>
          </div>
          {ocrRerunOpen && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-divider">
              <label htmlFor={ocrLangSelectId} className="sr-only">
                {t('ocr.languageLabel')}
              </label>
              <select
                id={ocrLangSelectId}
                data-testid="doc-ocr-language-select"
                value={ocrLang}
                disabled={isOffline || ocrMut.isPending}
                onChange={(e) => handleOcrLangSelect(e.target.value as OcrLanguageCode)}
                className="min-h-touch max-w-full min-w-0 px-3 rounded-lg bg-surface border border-border-strong text-sm text-text disabled:opacity-60"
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
                data-testid="doc-ocr-force-btn"
                disabled={isOffline || ocrMut.isPending}
                onClick={() => ocrMut.mutate(true)}
              >
                <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
                <span>{ocrMut.isPending ? t('ocr.startingButton') : t('ocr.rerunButton')}</span>
              </Button>
            </div>
          )}
          {ocrActionError && (
            <p role="alert" className="m-0 text-sm text-danger">
              {ocrActionError}
            </p>
          )}
        </div>
      )}

      {/* Intestazione libro (Dettaglio.dc.html) */}
      <section className="flex items-start gap-4">
        <div
          aria-hidden="true"
          className="w-24 h-36 shrink-0 rounded-md overflow-hidden shadow-card bg-ink-solid text-on-ink flex items-end p-2.5"
        >
          {doc.hasCover && (!isOffline || offlineCoverUrl) ? (
            <img
              src={
                offlineCoverUrl ?? `/api/v1/documents/${encodeURIComponent(doc.id)}/cover`
              }
              alt=""
              className="w-full h-full object-cover -m-2.5 max-w-none"
              style={{ width: '96px', height: '144px' }}
            />
          ) : (
            <span className="font-serif text-sm leading-tight line-clamp-4">{doc.title}</span>
          )}
        </div>

        <div className="flex flex-col gap-1.5 min-w-0 flex-grow">
          <h1 className="m-0 font-serif text-3xl font-semibold leading-tight text-text">
            {doc.title}
          </h1>
          {doc.author && <span className="text-base text-text-muted">{doc.author}</span>}
          <span className="text-sm text-text-muted">{metaParts.join(' · ')}</span>

          <div className="flex flex-wrap items-center gap-2 mt-2">
            {doc.tags.map((tg) => (
              <span
                key={tg.id}
                className="min-h-touch px-3 rounded-pill bg-ink-tint text-ink text-sm font-medium inline-flex items-center"
              >
                # {tg.name}
              </span>
            ))}
            <button
              type="button"
              onClick={() => {
                setDraftTagIds(doc.tags.map((tg) => tg.id));
                setTagsOpen(true);
              }}
              className="min-h-touch min-w-touch px-3.5 rounded-pill border border-dashed border-ink text-ink bg-transparent text-sm font-semibold cursor-pointer hover:bg-ink-tint transition-colors"
            >
              {t('documentDetail.addTagButton')}
            </button>
          </div>
        </div>
      </section>

      {/* Barra azioni lettura / Esporta Markdown (F-34) / Scarica originale (Dettaglio.dc.html righe 45-48) */}
      <div className="flex flex-wrap gap-2.5">
        {isReady && (
          <Link
            to={`/read/${encodeURIComponent(doc.id)}`}
            className="flex-grow min-h-touch px-5 rounded-lg bg-ink-solid text-on-ink no-underline text-base font-semibold inline-flex items-center justify-center gap-2 hover:bg-ink-hover transition-colors"
          >
            <BookOpen size={18} strokeWidth={2} aria-hidden="true" />
            <span>
              {doc.renderKind === 'media'
                ? doc.progress > 0
                  ? t('documentDetail.resumeWatching')
                  : t('documentDetail.watchNow')
                : doc.progress > 0
                  ? t('documentDetail.resumeReading')
                  : t('documentDetail.readNow')}
            </span>
          </Link>
        )}

        <a
          href={buildDocumentMarkdownExportUrl(doc.id)}
          download
          data-testid="export-book-markdown"
          className="min-h-touch px-4 rounded-lg bg-surface text-text border border-border-strong no-underline text-base font-medium inline-flex items-center justify-center gap-2 hover:bg-surface-muted transition-colors"
        >
          <FileDown size={18} strokeWidth={2} aria-hidden="true" />
          <span>{t('documentDetail.exportMarkdown')}</span>
        </a>

        {!isOffline && doc.mediaSource !== 'youtube' && (
          <a
            href={`/api/v1/documents/${encodeURIComponent(doc.id)}/content?original=true`}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-touch px-4 rounded-lg bg-surface text-text border border-border-strong no-underline text-base font-medium inline-flex items-center justify-center gap-2 hover:bg-surface-muted transition-colors"
          >
            <Download size={18} strokeWidth={2} aria-hidden="true" />
            <span>{t('documentDetail.downloadOriginal')}</span>
          </a>
        )}

        {/* Disponibilità offline sul dispositivo (F-140, F-143, lazy-loaded per NF-20) */}
        {user?.id && !user.isGuest && (
          <Suspense fallback={null}>
            <LazyDocumentOfflineCard userId={user.id} doc={doc} isOffline={isOffline} />
          </Suspense>
        )}
      </div>

      {/* Tab Sottolineature / Note / Carte (Dettaglio.dc.html righe 50-94) */}
      <div
        role="tablist"
        aria-label={t('documentDetail.tabs.ariaLabel')}
        className="grid grid-cols-3 gap-1 p-1 bg-surface-muted rounded-lg"
      >
        {tabs.map((tb) => {
          const selected = activeTab === tb.id;
          return (
            <button
              key={tb.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tb.id)}
              className={`min-h-touch rounded-md border-0 text-base-sm cursor-pointer transition-colors ${
                selected
                  ? 'bg-surface text-text font-semibold shadow-raised'
                  : 'bg-transparent text-text-muted font-medium hover:text-text'
              }`}
            >
              {tb.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'highlights' && (
        <div role="tabpanel" className="flex flex-col gap-2.5">
          {highlights.length === 0 ? (
            <div className="p-5 rounded-lg bg-surface border border-border text-base-sm text-text-muted">
              {t('documentDetail.tabs.emptyHighlights')}
            </div>
          ) : (
            highlights.map((hl) => {
              const swatch =
                HIGHLIGHT_SWATCHES[hl.color]?.solid ?? HIGHLIGHT_SWATCHES.yellow.solid;
              const locLabel = describeHighlightLocation(hl.locator, (p) =>
                t('reader.searchPageResult', { page: p })
              );
              const linkedCardsCount = cards.filter((c) => c.highlightId === hl.id).length;
              const metaLine =
                linkedCardsCount > 0
                  ? `${locLabel} · ${
                      linkedCardsCount === 1
                        ? t('documentDetail.oneLinkedCard')
                        : t('documentDetail.manyLinkedCards', { count: String(linkedCardsCount) })
                    }`
                  : locLabel;
              const hlHref =
                hl.locator.kind === 'media'
                  ? `/read/${encodeURIComponent(doc.id)}?highlight=${encodeURIComponent(hl.id)}&t=${encodeURIComponent(String(hl.locator.start_ms))}`
                  : `/read/${encodeURIComponent(doc.id)}?highlight=${encodeURIComponent(hl.id)}`;
              return (
                <Link
                  key={hl.id}
                  to={hlHref}
                  data-testid={`detail-highlight-${hl.id}`}
                  className="min-h-touch flex gap-3 p-3.5 rounded-lg bg-surface border border-border no-underline text-text hover:bg-surface-muted transition-colors"
                >
                  <span
                    aria-hidden="true"
                    className="w-1 shrink-0 rounded-xs"
                    style={{ backgroundColor: swatch }}
                  />
                  <span className="flex flex-col gap-1.5 min-w-0">
                    <span className="font-serif text-base-sm leading-snug">
                      «{hl.quote}»
                    </span>
                    {hl.note && (
                      <span className="text-sm leading-snug text-text p-2 rounded-md bg-surface-muted">
                        {hl.note}
                      </span>
                    )}
                    <span className="text-xs text-text-muted">{metaLine}</span>
                  </span>
                </Link>
              );
            })
          )}
        </div>
      )}

      {activeTab === 'notes' && (
        <div role="tabpanel" className="flex flex-col gap-3">
          <form onSubmit={(e) => void handleAddFreeNote(e)} className="flex flex-col gap-2">
            <label htmlFor={freeNoteInputId} className="sr-only">
              {t('annotations.freeNotePlaceholder')}
            </label>
            <textarea
              id={freeNoteInputId}
              rows={2}
              value={newFreeNote}
              onChange={(e) => setNewFreeNote(e.target.value)}
              placeholder={t('annotations.freeNotePlaceholder')}
              className="p-3 rounded-lg bg-surface border border-border-strong text-base text-text resize-none"
            />
            <div className="flex justify-end">
              <Button type="submit" variant="primary" disabled={!newFreeNote.trim()}>
                {t('annotations.addFreeNote')}
              </Button>
            </div>
          </form>

          {notes.length === 0 ? (
            <div className="p-5 rounded-lg bg-surface border border-border text-base-sm text-text-muted">
              {t('documentDetail.tabs.emptyNotes')}
            </div>
          ) : (
            notes.map((n) => (
              <div
                key={n.id}
                className="p-3.5 rounded-lg bg-surface border border-border flex items-start justify-between gap-3"
              >
                <p className="m-0 text-base-sm text-text leading-relaxed whitespace-pre-wrap">
                  {n.body}
                </p>
                <Button
                  variant="ghost"
                  iconOnly
                  aria-label={t('annotations.deleteNoteAria')}
                  onClick={() => void handleDeleteFreeNote(n.id)}
                >
                  <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                </Button>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'cards' && (
        <div role="tabpanel" className="flex flex-col gap-2.5">
          {cards.length > 0 && (
            <div
              data-testid="doc-cards-anki-export"
              className="p-3 rounded-lg bg-surface-muted border border-border flex flex-wrap items-center justify-between gap-2.5"
            >
              <span className="text-sm font-medium text-text">
                {t('ankiExport.scopeDocument', { count: String(cards.length) })}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={buildAnkiExportUrl({ format: 'apkg', documentId: doc.id })}
                  download
                  data-testid="doc-export-anki-apkg"
                  className="min-h-touch px-3 rounded-lg bg-ink-solid text-on-ink no-underline text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-ink-hover transition-colors"
                >
                  <Download size={15} strokeWidth={2} aria-hidden="true" />
                  <span>{t('ankiExport.downloadApkg')}</span>
                </a>
                <a
                  href={buildAnkiExportUrl({ format: 'tsv', documentId: doc.id })}
                  download
                  data-testid="doc-export-anki-tsv"
                  className="min-h-touch px-3 rounded-lg bg-surface text-text border border-border-strong no-underline text-sm font-medium inline-flex items-center gap-1.5 hover:bg-surface-muted transition-colors"
                >
                  <Download size={15} strokeWidth={2} aria-hidden="true" />
                  <span>{t('ankiExport.downloadTsv')}</span>
                </a>
              </div>
            </div>
          )}
          {cards.length === 0 ? (
            <div className="p-5 rounded-lg bg-surface border border-border text-base-sm text-text-muted">
              {t('documentDetail.tabs.emptyCards')}
            </div>
          ) : (
            cards.map((card) => {
              const badge = formatCardDueBadge(card.due, locale);
              return (
                <div
                  key={card.id}
                  data-testid={`detail-card-${card.id}`}
                  className="min-h-touch flex items-center gap-3 p-3.5 rounded-lg bg-surface border border-border"
                >
                  <Link
                    to={`/review?document=${encodeURIComponent(doc.id)}`}
                    className="min-h-touch flex-grow min-w-0 flex items-center gap-3 no-underline text-text hover:underline"
                  >
                    <span className="flex-grow text-base-sm leading-snug">{card.front}</span>
                    <span
                      className="text-xs px-2 py-0.5 rounded-pill whitespace-nowrap font-medium"
                      style={
                        badge.isDueNow
                          ? { backgroundColor: '#FBEFD4', color: '#6B4A08' }
                          : undefined
                      }
                    >
                      {badge.isDueNow ? (
                        badge.label
                      ) : (
                        <span className="text-text-muted">{badge.label}</span>
                      )}
                    </span>
                  </Link>
                  <Button
                    variant="ghost"
                    iconOnly
                    aria-label={t('documentDetail.deleteCardAria')}
                    onClick={() => void handleDeleteCard(card.id)}
                  >
                    <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                  </Button>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Foglio Modifica metadati e lingua (F-12, NF-34) */}
      <BottomSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        title={t('documentDetail.editSheet.title')}
        closeLabel={t('library.addSheet.close')}
      >
        <form onSubmit={handleEditSubmit} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <label htmlFor={titleInputId} className="text-base-sm font-semibold text-text">
              {t('documentDetail.editSheet.titleLabel')}
            </label>
            <input
              id={titleInputId}
              type="text"
              required
              maxLength={500}
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={authorInputId} className="text-base-sm font-semibold text-text">
              {t('documentDetail.editSheet.authorLabel')}
            </label>
            <input
              id={authorInputId}
              type="text"
              maxLength={300}
              value={editAuthor}
              onChange={(e) => setEditAuthor(e.target.value)}
              placeholder={t('documentDetail.editSheet.authorPlaceholder')}
              className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={langSelectId} className="text-base-sm font-semibold text-text">
              {t('documentDetail.editSheet.languageLabel')}
            </label>
            <select
              id={langSelectId}
              value={editLanguage}
              onChange={(e) => setEditLanguage(e.target.value)}
              className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text"
            >
              <option value="it">{t('documentDetail.languages.it')}</option>
              <option value="en">{t('documentDetail.languages.en')}</option>
              <option value="other">{t('documentDetail.languages.other')}</option>
            </select>
          </div>

          {editError && (
            <p role="alert" className="m-0 text-base-sm text-danger">
              {editError}
            </p>
          )}

          <Button type="submit" variant="primary" disabled={patchMut.isPending}>
            {t('documentDetail.editSheet.save')}
          </Button>
        </form>
      </BottomSheet>

      {/* Foglio Assegnazione Tag (F-14) */}
      <BottomSheet
        open={tagsOpen}
        onOpenChange={setTagsOpen}
        title={t('documentDetail.assignTagsSheet.title')}
        closeLabel={t('library.addSheet.close')}
      >
        <form onSubmit={handleQuickAddTag} className="flex items-center gap-2">
          <label htmlFor={quickTagInputId} className="sr-only">
            {t('library.tagsSheet.newPlaceholder')}
          </label>
          <input
            id={quickTagInputId}
            type="text"
            maxLength={80}
            value={quickNewTag}
            onChange={(e) => setQuickNewTag(e.target.value)}
            placeholder={t('library.tagsSheet.newPlaceholder')}
            className="flex-grow min-w-0 min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text"
          />
          <Button type="submit" variant="secondary" disabled={quickCreateTagMut.isPending}>
            {t('library.tagsSheet.create')}
          </Button>
        </form>

        <div className="flex flex-col gap-1.5 max-h-[260px] overflow-y-auto">
          {(tagsQuery.data ?? []).length === 0 ? (
            <p className="m-0 text-base-sm text-text-muted py-2">
              {t('library.tagsSheet.empty')}
            </p>
          ) : (
            (tagsQuery.data ?? []).map((tg) => {
              const checked = draftTagIds.includes(tg.id);
              return (
                <div key={tg.id} className="px-2 rounded-lg bg-surface border border-border">
                  <CheckboxField
                    checked={checked}
                    onCheckedChange={(nextChecked) =>
                      setDraftTagIds((prev) =>
                        nextChecked ? [...prev, tg.id] : prev.filter((x) => x !== tg.id)
                      )
                    }
                    label={`# ${tg.name}`}
                  />
                </div>
              );
            })
          )}
        </div>

        <Button
          variant="primary"
          onClick={() => saveTagsMut.mutate(draftTagIds)}
          disabled={saveTagsMut.isPending}
        >
          {t('documentDetail.assignTagsSheet.save')}
        </Button>
      </BottomSheet>

      {/* Conferma Eliminazione Libro (F-15) */}
      <BottomSheet
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('documentDetail.deleteDialog.title')}
        closeLabel={t('library.addSheet.close')}
      >
        <p className="m-0 text-base text-text-muted leading-relaxed">
          {t('documentDetail.deleteDialog.description')}
        </p>
        <div className="flex flex-wrap justify-end gap-2.5 pt-2">
          <Button variant="secondary" onClick={() => setDeleteOpen(false)}>
            {t('documentDetail.deleteDialog.cancel')}
          </Button>
          <Button
            variant="danger"
            onClick={() => deleteMut.mutate()}
            disabled={deleteMut.isPending}
          >
            {t('documentDetail.deleteDialog.confirm')}
          </Button>
        </div>
      </BottomSheet>
    </main>
  );
}
