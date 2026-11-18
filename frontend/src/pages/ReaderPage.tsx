import { useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  List as ListIcon,
  Minus,
  Plus,
  Search,
} from 'lucide-react';
import {
  type FormEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Link, useParams } from 'react-router';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import { type DocumentItem, fetchDocument, LIBRARY_QUERY_KEY } from '../lib/libraryApi';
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
import type { EbookReaderHandle } from '../readers/foliate/EbookReaderView';
import type { PdfReaderHandle, PdfSearchMatch } from '../readers/pdf/PdfReaderView';

const LazyPdfReader = lazy(() => import('../readers/pdf/PdfReaderView'));
const LazyEbookReader = lazy(() => import('../readers/foliate/EbookReaderView'));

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

export function ReaderPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const searchInputId = useId();
  const pageJumpId = useId();

  const pdfRef = useRef<PdfReaderHandle | null>(null);
  const ebookRef = useRef<EbookReaderHandle | null>(null);
  const pendingSaveRef = useRef<{ locator: ReadingLocator; progress: number } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [doc, setDoc] = useState<DocumentItem | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [contentSizeBytes, setContentSizeBytes] = useState(0);
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_READER_PREFS);
  const [initialLocator, setInitialLocator] = useState<ReadingLocator | null>(null);
  const [progress, setProgress] = useState(0);
  const [locationLabel, setLocationLabel] = useState('');
  const [pdfTotalPages, setPdfTotalPages] = useState(0);
  const [pageJumpValue, setPageJumpValue] = useState('1');
  const [zoomScale, setZoomScale] = useState(1);

  const [toc, setToc] = useState<TocItem[]>([]);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const [pdfSearchQuery, setPdfSearchQuery] = useState('');
  const [pdfMatches, setPdfMatches] = useState<PdfSearchMatch[]>([]);
  const [pdfSearching, setPdfSearching] = useState(false);
  const [pdfSearchRan, setPdfSearchRan] = useState(false);

  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState(false);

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

    Promise.all([
      fetchDocument(id),
      fetchSignedContentUrl(id),
      fetchReadingPosition(id),
      fetchReaderPrefs(),
    ])
      .then(([docData, urlData, posData, prefsData]) => {
        if (cancelled) {
          return;
        }
        setDoc(docData);
        setSignedUrl(urlData.url);
        setContentSizeBytes(urlData.sizeBytes || docData.sizeBytes || 0);
        setInitialLocator(posData.locator);
        setProgress(posData.progress);
        setPrefs(prefsData);
        if (posData.locator?.kind === 'pdf') {
          setPageJumpValue(String(posData.locator.page));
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

  // Rinnovo automatico URL firmato ogni 4 minuti prima della scadenza dei 5 minuti (NF-05)
  useEffect(() => {
    if (!id || loading || fatalError) {
      return;
    }
    const timer = setInterval(() => {
      void fetchSignedContentUrl(id)
        .then((fresh) => setSignedUrl(fresh.url))
        .catch(() => {});
    }, 240_000);
    return () => clearInterval(timer);
  }, [id, loading, fatalError]);

  // Navigazione da tastiera (frecce sinistra / destra)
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

  const handlePdfLocation = useCallback(
    (locator: PdfReadingLocator, nextProg: number, label: string, total: number) => {
      setProgress(nextProg);
      setLocationLabel(label);
      setPdfTotalPages(total);
      setPageJumpValue(String(locator.page));
      schedulePositionSave(locator, nextProg);
    },
    [schedulePositionSave]
  );

  const handleEbookLocation = useCallback(
    (locator: EbookReadingLocator, nextProg: number, chapLabel: string) => {
      setProgress(nextProg);
      setLocationLabel(chapLabel);
      schedulePositionSave(locator, nextProg);
    },
    [schedulePositionSave]
  );

  const pageLabelTemplate = useCallback(
    (page: number, total: number) => t('reader.pageOfTotal', { page, total }),
    [t]
  );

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

  if (loading) {
    return (
      <main className="min-h-screen bg-paper text-text flex items-center justify-center p-6">
        <LoadingState />
      </main>
    );
  }

  if (fatalError || !doc || !signedUrl) {
    return (
      <main className="min-h-screen bg-paper text-text flex items-center justify-center p-6">
        <ErrorState onRetry={() => window.location.reload()} />
      </main>
    );
  }

  const isPdf = doc.renderKind === 'pdf' || doc.originalFormat === 'pdf';
  const palette = CHROME_PALETTES[prefs.theme];
  const percentInt = Math.min(100, Math.max(0, Math.round(progress * 100)));
  const activeLayout: ReaderLayout = isPdf ? prefs.pdfLayout : prefs.layout;

  return (
    <div
      data-testid="reader-shell"
      data-reader-theme={prefs.theme}
      className="h-screen w-full flex flex-col overflow-hidden"
      style={{ backgroundColor: palette.bg, color: palette.text }}
    >
      {/* Barra superiore del lettore (Main.dc.html / Desktop.dc.html) */}
      {chromeVisible && (
        <header
          className="min-h-[56px] px-2 sidebar:px-5 py-1 flex items-center gap-1.5 border-b shrink-0"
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

          {isPdf && (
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
            <button
              type="button"
              aria-label={t('reader.searchInBookAria')}
              onClick={() => setSearchOpen(true)}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
              style={{ color: palette.text }}
            >
              <Search size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            aria-label={t('reader.tocAriaLabel')}
            onClick={() => setTocOpen(true)}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
            style={{ color: palette.text }}
          >
            <ListIcon size={20} strokeWidth={2} aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label={t('reader.textSettingsAria')}
            onClick={() => setSettingsOpen(true)}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 font-serif text-lg font-semibold cursor-pointer"
            style={{ color: palette.text }}
          >
            Aa
          </button>
        </header>
      )}

      {/* Area centrale del lettore (caricata in lazy chunk separato NF-20) */}
      <main className="flex-grow min-h-0 flex flex-col relative">
        <Suspense fallback={<LoadingState />}>
          {isPdf ? (
            <LazyPdfReader
              ref={pdfRef}
              signedUrl={signedUrl}
              sizeBytes={contentSizeBytes}
              layout={prefs.pdfLayout}
              theme={prefs.theme}
              zoomScale={zoomScale}
              initialPage={initialLocator?.kind === 'pdf' ? initialLocator.page : 1}
              onLocationChange={handlePdfLocation}
              onTocReady={setToc}
              onToggleChrome={() => setChromeVisible((v) => !v)}
              pageLabelTemplate={pageLabelTemplate}
              errorLabel={t('reader.loadError')}
            />
          ) : (
            <LazyEbookReader
              ref={ebookRef}
              signedUrl={signedUrl}
              originalFormat={doc.originalFormat}
              documentTitle={doc.title}
              documentLanguage={doc.language}
              prefs={prefs}
              initialLocator={initialLocator?.kind === 'ebook' ? initialLocator : null}
              onLocationChange={handleEbookLocation}
              onTocReady={setToc}
              onToggleChrome={() => setChromeVisible((v) => !v)}
              errorLabel={t('reader.loadError')}
            />
          )}
        </Suspense>
      </main>

      {/* Barra inferiore con avanzamento e controllo pagine (Main.dc.html) */}
      {chromeVisible && (
        <footer
          className="px-3 sidebar:px-5 py-2 border-t flex flex-col gap-1.5 shrink-0"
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
                {[locationLabel, t('reader.percentOfBook', { percent: percentInt })]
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

      {/* Foglio Indice dei contenuti (TOC, F-20 / F-21) */}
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

      {/* Foglio Ricerca nel testo PDF (F-20) */}
      {isPdf && (
        <BottomSheet
          open={searchOpen}
          onOpenChange={setSearchOpen}
          title={t('reader.searchSheetTitle')}
          closeLabel={t('reader.close')}
        >
          <form onSubmit={(e) => void handlePdfSearchSubmit(e)} className="flex items-center gap-2">
            <label htmlFor={searchInputId} className="sr-only">
              {t('reader.searchSheetTitle')}
            </label>
            <input
              id={searchInputId}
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
              <p className="m-0 text-base-sm text-text-muted py-2">{t('reader.searchNoMatches')}</p>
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

      {/* Foglio Preferenze di lettura (F-21: persistite per utente) */}
      <BottomSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        title={t('reader.settingsTitle')}
        closeLabel={t('reader.close')}
      >
        <div className="flex flex-col gap-4 max-h-[70vh] overflow-y-auto pr-1">
          {/* Tema chiaro / seppia / scuro */}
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

          {/* Impaginato vs Scorrimento */}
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
                  onClick={() =>
                    updatePrefs(isPdf ? { pdfLayout: opt.id } : { layout: opt.id })
                  }
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>

          {/* Zoom mobile per PDF oppure tipografia completa per Ebook */}
          {isPdf ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-base-sm font-semibold text-text">Zoom</span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  iconOnly
                  aria-label={t('reader.zoomOutAria')}
                  onClick={() =>
                    setZoomScale((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))
                  }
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
                  onClick={() =>
                    setZoomScale((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))
                  }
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
      </BottomSheet>
    </div>
  );
}

export default ReaderPage;
