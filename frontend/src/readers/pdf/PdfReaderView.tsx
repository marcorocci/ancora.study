import {
  GlobalWorkerOptions,
  getDocument,
  PDFDataRangeTransport,
  type PDFDocumentProxy,
  Util,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  forwardRef,
  type MouseEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  HIGHLIGHT_SWATCHES,
  type HighlightItem,
  type PdfHighlightLocator,
} from '../../lib/annotationsApi';
import type {
  PdfReadingLocator,
  ReaderLayout,
  ReaderTheme,
  TocItem,
} from '../../lib/readerApi';
import {
  buildTextQuoteSelector,
  type NormalizedRect,
  resolveTextQuoteSelector,
} from '../anchors/textQuoteAnchor';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfSearchMatch {
  pageNumber: number;
  snippet: string;
}

export interface PdfReaderHandle {
  goToPage: (pageNumber: number) => void;
  nextPage: () => void;
  prevPage: () => void;
  searchInDocument: (query: string) => Promise<PdfSearchMatch[]>;
  getActiveText: () => string;
  getCurrentPage: () => number;
  getTotalPages: () => number;
  extractRangeText: (fromPage: number, toPage: number) => Promise<string>;
}

const RANGE_CHUNK_SIZE = 65536;

/**
 * Trasporto Range diretto verso URL firmati S3 / Garage (NF-21, NF-26):
 * evita la GET iniziale non-ranged da 200 MB e invia esclusivamente richieste HTTP Range da 64 KB.
 */
class S3PdfRangeTransport extends PDFDataRangeTransport {
  private readonly url: string;
  private readonly controllers = new Set<AbortController>();

  constructor(length: number, url: string) {
    super(length, null, false);
    this.url = url;
  }

  override requestDataRange(begin: number, end: number): void {
    const controller = new AbortController();
    this.controllers.add(controller);
    fetch(this.url, {
      method: 'GET',
      headers: {
        Range: `bytes=${begin}-${end - 1}`,
      },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.status !== 206 && res.status !== 200) {
          throw new Error(`HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const slice =
          res.status === 200 && bytes.byteLength > end - begin
            ? bytes.subarray(begin, end)
            : bytes;
        this.onDataRange(begin, slice);
      })
      .catch(() => {
        // Eventuale annullamento gestito dal ciclo di vita del documento
      })
      .finally(() => {
        this.controllers.delete(controller);
      });
  }

  override abort(): void {
    for (const c of this.controllers) {
      c.abort();
    }
    this.controllers.clear();
  }
}

interface PdfReaderViewProps {
  signedUrl: string;
  sizeBytes?: number;
  layout: ReaderLayout;
  theme: ReaderTheme;
  zoomScale: number;
  initialPage: number;
  highlights?: HighlightItem[];
  onLocationChange: (
    locator: PdfReadingLocator,
    progress: number,
    pageLabel: string,
    totalPages: number
  ) => void;
  onTocReady: (toc: TocItem[]) => void;
  onContentReady?: () => void;
  onToggleChrome: () => void;
  onSelectionCapture?: (selection: {
    quote: string;
    locator: PdfHighlightLocator;
  }) => void;
  onHighlightClick?: (highlight: HighlightItem) => void;
  pageLabelTemplate: (page: number, total: number) => string;
  errorLabel: string;
}

const PDF_THEME_BG = {
  light: '#EFECE4',
  sepia: '#E9DFC8',
  dark: '#121417',
} as const;

interface PositionedTextSpan {
  text: string;
  left: number;
  top: number;
  fontSize: number;
  charStart: number;
  charEnd: number;
}

export const PdfReaderView = forwardRef<PdfReaderHandle, PdfReaderViewProps>(
  function PdfReaderView(
    {
      signedUrl,
      sizeBytes = 0,
      layout,
      theme,
      zoomScale,
      initialPage,
      highlights = [],
      onLocationChange,
      onTocReady,
      onContentReady,
      onToggleChrome,
      onSelectionCapture,
      onHighlightClick,
      pageLabelTemplate,
      errorLabel,
    },
    ref
  ) {
    const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const touchStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

    const [numPages, setNumPages] = useState(0);
    const [currentPage, setCurrentPage] = useState(() => Math.max(1, initialPage));
    const [firstPageRendered, setFirstPageRendered] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    // NF-21 & NF-26: carica il PDF via Range Request (chunk da 64 KB) senza scaricare tutto il file!
    useEffect(() => {
      let cancelled = false;
      setLoadError(null);
      setFirstPageRendered(false);

      const rangeTransport =
        sizeBytes > RANGE_CHUNK_SIZE * 2
          ? new S3PdfRangeTransport(sizeBytes, signedUrl)
          : undefined;

      const loadingTask = getDocument(
        rangeTransport
          ? {
              range: rangeTransport,
              length: sizeBytes,
              rangeChunkSize: RANGE_CHUNK_SIZE,
              disableAutoFetch: true,
              disableStream: true,
            }
          : {
              url: signedUrl,
              rangeChunkSize: RANGE_CHUNK_SIZE,
              disableAutoFetch: true,
              disableStream: true,
            }
      );

      loadingTask.promise
        .then(async (pdfDoc) => {
          if (cancelled) {
            await pdfDoc.destroy();
            return;
          }
          pdfDocRef.current = pdfDoc;
          const total = pdfDoc.numPages;
          setNumPages(total);
          const clampedStart = Math.min(Math.max(1, initialPage), Math.max(1, total));
          setCurrentPage(clampedStart);
          onContentReadyRef.current?.();

          void (async () => {
            try {
              const outline = await pdfDoc.getOutline();
              if (!outline || cancelled) {
                onTocReady([]);
                return;
              }
              const items: TocItem[] = [];
              let idx = 0;
              for (const node of outline) {
                let pageNumber = 1;
                if (typeof node.dest === 'string') {
                  const dest = await pdfDoc.getDestination(node.dest);
                  if (dest && dest[0]) {
                    pageNumber = (await pdfDoc.getPageIndex(dest[0])) + 1;
                  }
                } else if (Array.isArray(node.dest) && node.dest[0]) {
                  pageNumber = (await pdfDoc.getPageIndex(node.dest[0])) + 1;
                }
                items.push({
                  id: `pdf-toc-${idx++}`,
                  label: node.title || `Pagina ${pageNumber}`,
                  pageNumber,
                });
              }
              if (!cancelled) {
                onTocReady(items);
              }
            } catch {
              if (!cancelled) {
                onTocReady([]);
              }
            }
          })();
        })
        .catch(() => {
          if (!cancelled) {
            setLoadError(errorLabel);
          }
        });

      return () => {
        cancelled = true;
        rangeTransport?.abort();
        void loadingTask.destroy();
        const prev = pdfDocRef.current;
        pdfDocRef.current = null;
        if (prev) {
          void prev.destroy();
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [signedUrl, sizeBytes]);

    // Emette posizione pagina e percentuale verso il componente padre (F-22, F-23)
    useEffect(() => {
      if (numPages <= 0) {
        return;
      }
      const progress = numPages <= 1 ? 1 : currentPage / numPages;
      onLocationChange(
        { kind: 'pdf', page: currentPage },
        Number(progress.toFixed(4)),
        pageLabelTemplate(currentPage, numPages),
        numPages
      );
    }, [currentPage, numPages, onLocationChange, pageLabelTemplate]);

    const goToPage = useCallback(
      (target: number) => {
        if (numPages <= 0) {
          return;
        }
        const clamped = Math.min(Math.max(1, Math.round(target)), numPages);
        setCurrentPage(clamped);
        if (layout === 'scrolled' && scrollContainerRef.current) {
          const pageEl = scrollContainerRef.current.querySelector(
            `[data-pdf-page="${clamped}"]`
          );
          pageEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      },
      [numPages, layout]
    );

    const nextPage = useCallback(() => {
      setCurrentPage((p) => Math.min(Math.max(1, numPages), p + 1));
    }, [numPages]);

    const prevPage = useCallback(() => {
      setCurrentPage((p) => Math.max(1, p - 1));
    }, []);

    const searchInDocument = useCallback(async (query: string): Promise<PdfSearchMatch[]> => {
      const pdfDoc = pdfDocRef.current;
      const trimmed = query.trim().toLowerCase();
      if (!pdfDoc || !trimmed) {
        return [];
      }
      const matches: PdfSearchMatch[] = [];
      const maxPagesToScan = Math.min(pdfDoc.numPages, 200);

      for (let pageNum = 1; pageNum <= maxPagesToScan; pageNum++) {
        const page = await pdfDoc.getPage(pageNum);
        const textContent = await page.getTextContent();
        const joined = textContent.items
          .map((it) => ('str' in it ? it.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        const pos = joined.toLowerCase().indexOf(trimmed);
        if (pos !== -1) {
          const start = Math.max(0, pos - 36);
          const end = Math.min(joined.length, pos + trimmed.length + 54);
          matches.push({
            pageNumber: pageNum,
            snippet: `${start > 0 ? '…' : ''}${joined.slice(start, end)}${end < joined.length ? '…' : ''}`,
          });
          if (matches.length >= 40) {
            break;
          }
        }
      }
      return matches;
    }, []);

    const getActiveText = useCallback((): string => {
      const container = scrollContainerRef.current;
      if (!container) {
        return '';
      }
      const layer =
        container.querySelector(`[data-testid="pdf-text-layer-${currentPage}"]`) ??
        container.querySelector('[data-testid^="pdf-text-layer-"]');
      return (layer?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }, [currentPage]);

    const extractRangeText = useCallback(
      async (fromPage: number, toPage: number): Promise<string> => {
        const pdfDoc = pdfDocRef.current;
        if (!pdfDoc || pdfDoc.numPages <= 0) {
          const fallback = getActiveText();
          return fallback ? `[p. ${currentPage}] ${fallback}` : '';
        }
        const start = Math.max(1, Math.min(pdfDoc.numPages, Math.round(fromPage)));
        const rawEnd = Math.max(start, Math.min(pdfDoc.numPages, Math.round(toPage)));
        const end = Math.min(rawEnd, start + 24);
        const parts: string[] = [];

        for (let p = start; p <= end; p++) {
          const page = await pdfDoc.getPage(p);
          const tc = await page.getTextContent();
          const joined = tc.items
            .map((it) => ('str' in it ? it.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (joined) {
            parts.push(`[p. ${p}] ${joined}`);
          }
        }

        if (parts.length === 0 && start === currentPage) {
          const domText = getActiveText();
          if (domText) {
            return `[p. ${currentPage}] ${domText}`;
          }
        }
        return parts.join('\n\n');
      },
      [currentPage, getActiveText]
    );

    useImperativeHandle(
      ref,
      () => ({
        goToPage,
        nextPage,
        prevPage,
        searchInDocument,
        getActiveText,
        getCurrentPage: () => currentPage,
        getTotalPages: () => numPages,
        extractRangeText,
      }),
      [
        goToPage,
        nextPage,
        prevPage,
        searchInDocument,
        getActiveText,
        currentPage,
        numPages,
        extractRangeText,
      ]
    );

    const onContentReadyRef = useRef(onContentReady);
    onContentReadyRef.current = onContentReady;

    const handleFirstPageRendered = useCallback(() => {
      setFirstPageRendered(true);
      onContentReadyRef.current?.();
    }, []);

    const chromeClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      return () => {
        if (chromeClickTimerRef.current) {
          clearTimeout(chromeClickTimerRef.current);
        }
      };
    }, []);

    const cancelPendingChromeToggle = () => {
      if (chromeClickTimerRef.current) {
        clearTimeout(chromeClickTimerRef.current);
        chromeClickTimerRef.current = null;
      }
    };

    const handleSurfaceClick = (e: MouseEvent<HTMLDivElement>) => {
      if (e.detail > 1) {
        cancelPendingChromeToggle();
        return;
      }
      if (layout !== 'paginated') {
        return;
      }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        cancelPendingChromeToggle();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.dataset.highlightId) {
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (ratio <= 0.25) {
        prevPage();
      } else if (ratio >= 0.75) {
        nextPage();
      } else {
        cancelPendingChromeToggle();
        chromeClickTimerRef.current = setTimeout(() => {
          chromeClickTimerRef.current = null;
          const activeSel = window.getSelection();
          if (activeSel && !activeSel.isCollapsed && activeSel.toString().trim().length > 0) {
            return;
          }
          onToggleChrome();
        }, 250);
      }
    };

    const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
      const t = e.changedTouches[0];
      if (t) {
        touchStartRef.current = { x: t.clientX, y: t.clientY };
      }
    };

    const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
      if (layout !== 'paginated') {
        return;
      }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return;
      }
      const t = e.changedTouches[0];
      if (!t) {
        return;
      }
      const dx = t.clientX - touchStartRef.current.x;
      const dy = t.clientY - touchStartRef.current.y;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) {
          nextPage();
        } else {
          prevPage();
        }
      }
    };

    const highlightsByPage = useMemo(() => {
      const map = new Map<number, HighlightItem[]>();
      for (const hl of highlights) {
        if (!hl.deletedAt && hl.locator.kind === 'pdf') {
          const list = map.get(hl.locator.page) ?? [];
          list.push(hl);
          map.set(hl.locator.page, list);
        }
      }
      return map;
    }, [highlights]);

    if (loadError) {
      return (
        <div role="alert" className="p-6 text-center text-danger text-base">
          {loadError}
        </div>
      );
    }

    const visibleScrollPages =
      layout === 'scrolled' && numPages > 0
        ? Array.from({ length: Math.min(numPages, 50) }, (_v, idx) => idx + 1)
        : [];

    return (
      <div
        ref={scrollContainerRef}
        role="region"
        aria-label={numPages > 0 ? pageLabelTemplate(currentPage, numPages) : 'PDF'}
        tabIndex={0}
        data-testid="pdf-reader-viewport"
        data-first-page-ready={firstPageRendered ? 'true' : 'false'}
        onClick={handleSurfaceClick}
        onDoubleClick={cancelPendingChromeToggle}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="w-full h-full flex-grow overflow-auto flex flex-col items-center py-4 px-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
        style={{ backgroundColor: PDF_THEME_BG[theme] }}
      >
        {layout === 'paginated' && numPages > 0 ? (
          <PdfPageSurface
            key={`paginated-${currentPage}`}
            pdfDoc={pdfDocRef.current}
            pageNumber={currentPage}
            zoomScale={zoomScale}
            theme={theme}
            isPrimaryCanvas
            eagerLoad
            containerRef={scrollContainerRef}
            pageHighlights={highlightsByPage.get(currentPage) ?? []}
            onFirstRendered={handleFirstPageRendered}
            onSelectionCapture={onSelectionCapture}
            onHighlightClick={onHighlightClick}
          />
        ) : (
          <div className="flex flex-col items-center gap-4">
            {visibleScrollPages.map((pageNumber) => (
              <PdfPageSurface
                key={`scroll-${pageNumber}`}
                pdfDoc={pdfDocRef.current}
                pageNumber={pageNumber}
                zoomScale={zoomScale}
                theme={theme}
                isPrimaryCanvas={pageNumber === 1}
                eagerLoad={pageNumber <= 2}
                containerRef={scrollContainerRef}
                pageHighlights={highlightsByPage.get(pageNumber) ?? []}
                onFirstRendered={pageNumber === 1 ? handleFirstPageRendered : undefined}
                onBecomeVisible={() => setCurrentPage(pageNumber)}
                onSelectionCapture={onSelectionCapture}
                onHighlightClick={onHighlightClick}
              />
            ))}
          </div>
        )}
      </div>
    );
  }
);

function PdfPageSurface({
  pdfDoc,
  pageNumber,
  zoomScale,
  theme,
  isPrimaryCanvas,
  eagerLoad,
  containerRef,
  pageHighlights,
  onFirstRendered,
  onBecomeVisible,
  onSelectionCapture,
  onHighlightClick,
}: {
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
  zoomScale: number;
  theme: ReaderTheme;
  isPrimaryCanvas: boolean;
  eagerLoad: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  pageHighlights: HighlightItem[];
  onFirstRendered?: () => void;
  onBecomeVisible?: () => void;
  onSelectionCapture?: (selection: {
    quote: string;
    locator: PdfHighlightLocator;
  }) => void;
  onHighlightClick?: (highlight: HighlightItem) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);

  const [inView, setInView] = useState(eagerLoad);
  const [cssSize, setCssSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [textSpans, setTextSpans] = useState<PositionedTextSpan[]>([]);
  const [fullPageText, setFullPageText] = useState('');
  const [reconstructedRects, setReconstructedRects] = useState<
    Record<string, NormalizedRect[]>
  >({});

  useEffect(() => {
    if (eagerLoad) {
      setInView(true);
    }
  }, [eagerLoad]);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined' || !onBecomeVisible) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (entry.intersectionRatio >= 0.5) {
              onBecomeVisible();
            }
          }
        }
      },
      { rootMargin: '300px 0px', threshold: [0.05, 0.55] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [onBecomeVisible]);

  // Rendering canvas + estrazione testo posizionata per selezione e TextQuoteSelector (F-30, F-31)
  useEffect(() => {
    if (!inView || !pdfDoc || !canvasRef.current) {
      return;
    }
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    const canvas = canvasRef.current;

    pdfDoc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled) {
          return;
        }
        const containerW = Math.max(
          280,
          (containerRef.current?.clientWidth ?? window.innerWidth) - 32
        );
        const unscaledViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.6, containerW / Math.max(1, unscaledViewport.width));
        const effectiveScale = fitScale * zoomScale;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const cssViewport = page.getViewport({ scale: effectiveScale });
        const renderViewport = page.getViewport({ scale: effectiveScale * dpr });

        const cssW = Math.floor(cssViewport.width);
        const cssH = Math.floor(cssViewport.height);
        canvas.width = Math.floor(renderViewport.width);
        canvas.height = Math.floor(renderViewport.height);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        setCssSize({ width: cssW, height: cssH });

        const ctx = canvas.getContext('2d');
        if (ctx) {
          renderTask = page.render({ canvasContext: ctx, viewport: renderViewport });
          await renderTask.promise;
          if (!cancelled) {
            onFirstRendered?.();
          }
        }

        const textContent = await page.getTextContent();
        if (cancelled) {
          return;
        }

        const spans: PositionedTextSpan[] = [];
        let cursor = 0;
        const textChunks: string[] = [];

        for (const item of textContent.items) {
          if (!('str' in item) || !item.str) {
            continue;
          }
          const tx = Util.transform(cssViewport.transform, item.transform);
          const fontHeight = Math.max(8, Math.hypot(tx[2] ?? 0, tx[3] ?? 12));
          const left = tx[4] ?? 0;
          const top = (tx[5] ?? 0) - fontHeight * 0.85;

          if (textChunks.length > 0) {
            textChunks.push(' ');
            cursor += 1;
          }
          const start = cursor;
          const end = start + item.str.length;
          textChunks.push(item.str);
          cursor = end;

          spans.push({
            text: item.str,
            left,
            top,
            fontSize: fontHeight,
            charStart: start,
            charEnd: end,
          });
        }

        setTextSpans(spans);
        setFullPageText(textChunks.join(''));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [inView, pdfDoc, pageNumber, zoomScale, containerRef, onFirstRendered]);

  // F-31: ricostruisce le coordinate delle sottolineature dal W3C TextQuoteSelector a ogni zoom/apertura!
  useEffect(() => {
    const layer = textLayerRef.current;
    if (!layer || !fullPageText || cssSize.width <= 0 || cssSize.height <= 0) {
      return;
    }
    const spanEls = Array.from(layer.querySelectorAll<HTMLSpanElement>('[data-char-start]'));
    if (spanEls.length === 0) {
      return;
    }

    const layerRect = layer.getBoundingClientRect();
    if (layerRect.width <= 0 || layerRect.height <= 0) {
      return;
    }

    const nextMap: Record<string, NormalizedRect[]> = {};
    for (const hl of pageHighlights) {
      if (hl.locator.kind !== 'pdf') {
        continue;
      }
      const resolved = resolveTextQuoteSelector(fullPageText, hl.locator.quote);
      if (!resolved) {
        continue;
      }

      let startNode: Node | null = null;
      let startOffset = 0;
      let endNode: Node | null = null;
      let endOffset = 0;

      for (const sp of spanEls) {
        const sStart = Number.parseInt(sp.dataset.charStart ?? '0', 10);
        const sEnd = Number.parseInt(sp.dataset.charEnd ?? '0', 10);
        const textNode = sp.firstChild;
        if (!textNode) {
          continue;
        }
        if (!startNode && resolved.start <= sEnd) {
          startNode = textNode;
          startOffset = Math.max(0, Math.min(sp.textContent?.length ?? 0, resolved.start - sStart));
        }
        if (resolved.end >= sStart) {
          endNode = textNode;
          endOffset = Math.max(0, Math.min(sp.textContent?.length ?? 0, resolved.end - sStart));
        }
      }

      if (startNode && endNode) {
        try {
          const domRange = document.createRange();
          domRange.setStart(startNode, startOffset);
          domRange.setEnd(endNode, endOffset);
          const rects = Array.from(domRange.getClientRects())
            .filter((r) => r.width > 0.5 && r.height > 0.5)
            .map(
              (r): NormalizedRect => [
                Number(((r.left - layerRect.left) / layerRect.width).toFixed(5)),
                Number(((r.top - layerRect.top) / layerRect.height).toFixed(5)),
                Number((r.width / layerRect.width).toFixed(5)),
                Number((r.height / layerRect.height).toFixed(5)),
              ]
            );
          if (rects.length > 0) {
            nextMap[hl.id] = rects;
          }
        } catch {
          // Usa i rects salvati come fallback
        }
      }
    }

    setReconstructedRects(nextMap);
  }, [fullPageText, pageHighlights, cssSize.width, cssSize.height, textSpans]);

  const capturePdfSelection = useCallback(() => {
    if (!onSelectionCapture || !textLayerRef.current || !fullPageText) {
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      return;
    }
    const range = sel.getRangeAt(0);
    const layer = textLayerRef.current;
    if (!layer.contains(range.commonAncestorContainer)) {
      return;
    }

    const findSpanOffset = (node: Node, offsetInNode: number, isEnd: boolean): number | null => {
      const el =
        node instanceof HTMLElement ? node : node.parentElement;
      const span = el?.closest<HTMLSpanElement>('[data-char-start]');
      if (!span) {
        return null;
      }
      const base = Number.parseInt(span.dataset.charStart ?? '0', 10);
      const maxLen = span.textContent?.length ?? 0;
      const clamped = Math.max(0, Math.min(maxLen, isEnd && node === span ? maxLen : offsetInNode));
      return base + clamped;
    };

    const startIdx = findSpanOffset(range.startContainer, range.startOffset, false);
    const endIdx = findSpanOffset(range.endContainer, range.endOffset, true);
    const rawText = sel.toString().replace(/\s+/g, ' ').trim();
    if (!rawText) {
      return;
    }

    const layerRect = layer.getBoundingClientRect();
    const normRects: NormalizedRect[] =
      layerRect.width > 0 && layerRect.height > 0
        ? Array.from(range.getClientRects())
            .filter((r) => r.width > 0.5 && r.height > 0.5)
            .map((r) => [
              Number(((r.left - layerRect.left) / layerRect.width).toFixed(5)),
              Number(((r.top - layerRect.top) / layerRect.height).toFixed(5)),
              Number((r.width / layerRect.width).toFixed(5)),
              Number((r.height / layerRect.height).toFixed(5)),
            ])
        : [];

    let selector;
    if (startIdx !== null && endIdx !== null && endIdx >= startIdx) {
      selector = buildTextQuoteSelector(fullPageText, startIdx, endIdx);
    } else {
      const fallbackIdx = fullPageText.indexOf(rawText);
      selector =
        fallbackIdx >= 0
          ? buildTextQuoteSelector(fullPageText, fallbackIdx, fallbackIdx + rawText.length)
          : { prefix: '', exact: rawText, suffix: '' };
    }

    onSelectionCapture({
      quote: selector.exact.trim() || rawText,
      locator: {
        kind: 'pdf',
        page: pageNumber,
        quote: selector,
        rects: normRects,
      },
    });
  }, [fullPageText, onSelectionCapture, pageNumber]);

  const isDark = theme === 'dark';

  return (
    <div
      ref={wrapperRef}
      data-pdf-page={pageNumber}
      className="relative inline-block shadow-card rounded-xs bg-white"
      style={
        cssSize.width > 0
          ? { width: `${cssSize.width}px`, height: `${cssSize.height}px` }
          : { minHeight: '420px' }
      }
    >
      <canvas
        ref={canvasRef}
        data-testid={isPrimaryCanvas ? 'pdf-page-canvas' : undefined}
        className={`block rounded-xs ${isDark ? 'invert hue-rotate-180' : ''}`}
      />

      {/* Layer sottolineature PDF ancorate al testo e scalate con lo zoom (F-31) */}
      {cssSize.width > 0 && (
        <div
          data-testid={`pdf-highlight-layer-${pageNumber}`}
          className="absolute inset-0 pointer-events-none"
        >
          {pageHighlights.map((hl) => {
            if (hl.locator.kind !== 'pdf') {
              return null;
            }
            const activeRects =
              reconstructedRects[hl.id] ?? hl.locator.rects ?? [];
            const swatch = HIGHLIGHT_SWATCHES[hl.color] ?? HIGHLIGHT_SWATCHES.yellow;
            const bgColor = isDark ? swatch.darkBg : swatch.lightBg;

            return activeRects.map((nr, idx) => (
              <div
                key={`${hl.id}-${idx}`}
                data-highlight-id={hl.id}
                data-highlight-color={hl.color}
                onClick={(e) => {
                  e.stopPropagation();
                  onHighlightClick?.(hl);
                }}
                style={{
                  position: 'absolute',
                  left: `${nr[0] * 100}%`,
                  top: `${nr[1] * 100}%`,
                  width: `${nr[2] * 100}%`,
                  height: `${nr[3] * 100}%`,
                  backgroundColor: bgColor,
                  borderRadius: '2px',
                  pointerEvents: 'auto',
                  cursor: 'pointer',
                }}
              >
                {hl.note && idx === activeRects.length - 1 && (
                  <span
                    data-highlight-note-dot={hl.id}
                    style={{
                      position: 'absolute',
                      right: '-6px',
                      top: '-2px',
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      backgroundColor: '#B07A12',
                    }}
                  />
                )}
              </div>
            ));
          })}
        </div>
      )}

      {/* Layer testo selezionabile (mouse + maniglie touch mobile, F-30, F-31) */}
      {cssSize.width > 0 && (
        <div
          ref={textLayerRef}
          data-testid={`pdf-text-layer-${pageNumber}`}
          onMouseUp={capturePdfSelection}
          onTouchEnd={capturePdfSelection}
          className="absolute inset-0 overflow-hidden select-text"
        >
          {textSpans.map((sp) => (
            <span
              key={`${sp.charStart}-${sp.charEnd}`}
              data-char-start={sp.charStart}
              data-char-end={sp.charEnd}
              style={{
                position: 'absolute',
                left: `${sp.left}px`,
                top: `${sp.top}px`,
                fontSize: `${sp.fontSize}px`,
                lineHeight: 1,
                fontFamily: 'sans-serif',
                color: 'transparent',
                whiteSpace: 'pre',
                cursor: 'text',
              }}
            >
              {sp.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default PdfReaderView;
