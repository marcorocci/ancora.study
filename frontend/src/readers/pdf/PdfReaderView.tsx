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
  memo,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { VisualSnipCapture } from '../../lib/aiApi';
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
const EMPTY_HIGHLIGHTS: HighlightItem[] = [];
const FALLBACK_SNIP_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

function PdfSnippingOverlay({
  scrollContainerRef,
  fallbackPage,
  hintLabel,
  cancelLabel,
  onCancel,
  onCapture,
}: {
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  fallbackPage: number;
  hintLabel: string;
  cancelLabel: string;
  onCancel?: () => void;
  onCapture?: (snip: VisualSnipCapture) => void;
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button')) {
      return;
    }
    const overlay = overlayRef.current;
    if (!overlay) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    overlay.setPointerCapture?.(e.pointerId);
    const rect = overlay.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setDragBox({ startX: x, startY: y, curX: x, curY: y });
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragBox || !overlayRef.current) {
      return;
    }
    e.preventDefault();
    const rect = overlayRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    setDragBox((prev) => (prev ? { ...prev, curX: x, curY: y } : null));
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragBox || !overlayRef.current) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    overlayRef.current.releasePointerCapture?.(e.pointerId);

    const overlayRect = overlayRef.current.getBoundingClientRect();
    const left = Math.min(dragBox.startX, dragBox.curX);
    const top = Math.min(dragBox.startY, dragBox.curY);
    const width = Math.abs(dragBox.curX - dragBox.startX);
    const height = Math.abs(dragBox.curY - dragBox.startY);
    setDragBox(null);

    if (width < 14 || height < 14) {
      return;
    }

    const clientLeft = overlayRect.left + left;
    const clientTop = overlayRect.top + top;
    const clientRight = clientLeft + width;
    const clientBottom = clientTop + height;

    const container = scrollContainerRef.current;
    const pageEls = container
      ? Array.from(container.querySelectorAll<HTMLDivElement>('[data-pdf-page]'))
      : [];

    let bestPageEl: HTMLDivElement | null = null;
    let bestArea = 0;
    for (const el of pageEls) {
      const r = el.getBoundingClientRect();
      const ixW = Math.max(0, Math.min(clientRight, r.right) - Math.max(clientLeft, r.left));
      const ixH = Math.max(0, Math.min(clientBottom, r.bottom) - Math.max(clientTop, r.top));
      const area = ixW * ixH;
      if (area > bestArea) {
        bestArea = area;
        bestPageEl = el;
      }
    }
    if (!bestPageEl && pageEls[0]) {
      bestPageEl = pageEls[0];
    }

    const pageNum = Math.max(
      1,
      Number.parseInt(bestPageEl?.getAttribute('data-pdf-page') ?? String(fallbackPage), 10) ||
        fallbackPage
    );

    let imageDataUrl = FALLBACK_SNIP_PNG;
    const sourceCanvas = bestPageEl?.querySelector('canvas') ?? null;
    if (sourceCanvas) {
      const cRect = sourceCanvas.getBoundingClientRect();
      const ixLeft = Math.max(clientLeft, cRect.left);
      const ixTop = Math.max(clientTop, cRect.top);
      const ixRight = Math.min(clientRight, cRect.right);
      const ixBottom = Math.min(clientBottom, cRect.bottom);
      const ixW = ixRight - ixLeft;
      const ixH = ixBottom - ixTop;

      if (ixW >= 8 && ixH >= 8 && cRect.width > 0 && cRect.height > 0 && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
        const scaleX = sourceCanvas.width / cRect.width;
        const scaleY = sourceCanvas.height / cRect.height;
        const sx = Math.max(0, Math.round((ixLeft - cRect.left) * scaleX));
        const sy = Math.max(0, Math.round((ixTop - cRect.top) * scaleY));
        const sw = Math.max(1, Math.min(sourceCanvas.width - sx, Math.round(ixW * scaleX)));
        const sh = Math.max(1, Math.min(sourceCanvas.height - sy, Math.round(ixH * scaleY)));

        const maxOutSide = 1400;
        const downscale = Math.min(1, maxOutSide / Math.max(sw, sh));
        const outW = Math.max(1, Math.round(sw * downscale));
        const outH = Math.max(1, Math.round(sh * downscale));

        try {
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = outW;
          cropCanvas.height = outH;
          const cropCtx = cropCanvas.getContext('2d');
          if (cropCtx && typeof cropCtx.drawImage === 'function') {
            cropCtx.fillStyle = '#FFFFFF';
            cropCtx.fillRect(0, 0, outW, outH);
            cropCtx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
            const encoded = cropCanvas.toDataURL('image/png');
            if (encoded && encoded.startsWith('data:image/')) {
              imageDataUrl = encoded;
            }
          }
        } catch {
          imageDataUrl = FALLBACK_SNIP_PNG;
        }
      }
    }

    const textLayer = container?.querySelector(`[data-testid="pdf-text-layer-${pageNum}"]`);
    const rawPageText = (textLayer?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const pageContextText = rawPageText
      ? `[p. ${pageNum}] ${rawPageText.slice(0, 2600)}`
      : `[p. ${pageNum}]`;

    onCapture?.({
      id: `snip-${pageNum}-${Date.now()}`,
      imageDataUrl,
      pageNumber: pageNum,
      citation: `[p. ${pageNum}]`,
      pageContextText,
    });
  };

  const selLeft = dragBox ? Math.min(dragBox.startX, dragBox.curX) : 0;
  const selTop = dragBox ? Math.min(dragBox.startY, dragBox.curY) : 0;
  const selWidth = dragBox ? Math.abs(dragBox.curX - dragBox.startX) : 0;
  const selHeight = dragBox ? Math.abs(dragBox.curY - dragBox.startY) : 0;
  const hasVisibleRect = Boolean(dragBox && (selWidth >= 4 || selHeight >= 4));

  return (
    <div
      ref={overlayRef}
      data-testid="pdf-snipping-overlay"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setDragBox(null)}
      className="absolute inset-0 z-20 select-none touch-none cursor-crosshair overflow-hidden"
      style={{
        backgroundColor: hasVisibleRect ? 'transparent' : 'rgba(18, 20, 23, 0.30)',
      }}
    >
      {/* Barra istruzioni fluttuante stile Snipping Tool */}
      <div
        className="absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100%-24px)] px-3.5 py-1.5 rounded-pill shadow-floating flex items-center gap-2.5"
        style={{ backgroundColor: '#1F3A5F', color: '#FFFFFF' }}
      >
        <span className="text-xs font-medium leading-snug">{hintLabel}</span>
        <button
          type="button"
          data-testid="pdf-snip-cancel"
          onClick={(ev) => {
            ev.stopPropagation();
            onCancel?.();
          }}
          className="min-h-touch min-w-touch px-3 rounded-pill border-0 text-xs font-semibold cursor-pointer shrink-0"
          style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
        >
          {cancelLabel}
        </button>
      </div>

      {/* Finestra luminosa rettangolare (spotlight cutout) durante il trascinamento */}
      {hasVisibleRect && (
        <div
          data-testid="pdf-snip-selection-box"
          className="pointer-events-none"
          style={{
            position: 'absolute',
            left: `${selLeft}px`,
            top: `${selTop}px`,
            width: `${selWidth}px`,
            height: `${selHeight}px`,
            border: '2px solid #F2B544',
            borderRadius: '6px',
            boxShadow: '0 0 0 9999px rgba(18, 20, 23, 0.42)',
          }}
        />
      )}
    </div>
  );
}

/**
 * Trasporto Range diretto verso URL firmati S3 / Garage (NF-21, NF-26):
 * evita la GET iniziale non-ranged da 200 MB, invia esclusivamente richieste HTTP Range da 64 KB
 * e consente di aggiornare in-place l'URL firmato ogni 4 minuti senza mai ricaricare il documento.
 */
class S3PdfRangeTransport extends PDFDataRangeTransport {
  private url: string;
  private readonly controllers = new Set<AbortController>();

  constructor(length: number, url: string) {
    super(length, null, false);
    this.url = url;
  }

  updateUrl(nextUrl: string): void {
    if (nextUrl) {
      this.url = nextUrl;
    }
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
  hasActiveOverlay?: boolean;
  onDismissActiveOverlay?: () => void;
  onSelectionCapture?: (selection: {
    quote: string;
    locator: PdfHighlightLocator;
  }) => void;
  onHighlightClick?: (highlight: HighlightItem) => void;
  snipMode?: boolean;
  snipHintLabel?: string;
  snipCancelLabel?: string;
  onCancelSnip?: () => void;
  onSnipCapture?: (snip: VisualSnipCapture) => void;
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
      hasActiveOverlay = false,
      onDismissActiveOverlay,
      onSelectionCapture,
      onHighlightClick,
      snipMode = false,
      snipHintLabel = 'Trascina un rettangolo sulla formula o figura da spiegare',
      snipCancelLabel = 'Annulla',
      onCancelSnip,
      onSnipCapture,
      pageLabelTemplate,
      errorLabel,
    },
    ref
  ) {
    const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
    const rangeTransportRef = useRef<S3PdfRangeTransport | null>(null);
    const signedUrlRef = useRef(signedUrl);
    signedUrlRef.current = signedUrl;
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const touchStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

    const [numPages, setNumPages] = useState(0);
    const [currentPage, setCurrentPage] = useState(() => Math.max(1, initialPage));
    const [firstPageRendered, setFirstPageRendered] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const prevLayoutRef = useRef<ReaderLayout>(layout);
    const initialScrolledSyncedRef = useRef(false);

    const docSourceKey = useMemo(() => signedUrl.split('?')[0] || signedUrl, [signedUrl]);

    // Aggiorna l'URL firmato S3 in-place al rinnovo periodico senza ricaricare pdfDoc né cambiare pagina
    useEffect(() => {
      rangeTransportRef.current?.updateUrl(signedUrl);
    }, [signedUrl]);

    // NF-21 & NF-26: carica il PDF via Range Request (chunk da 64 KB) senza scaricare tutto il file!
    useEffect(() => {
      let cancelled = false;
      setLoadError(null);
      setFirstPageRendered(false);
      initialScrolledSyncedRef.current = false;

      const activeUrl = signedUrlRef.current;
      const rangeTransport =
        sizeBytes > RANGE_CHUNK_SIZE * 2
          ? new S3PdfRangeTransport(sizeBytes, activeUrl)
          : undefined;
      rangeTransportRef.current = rangeTransport ?? null;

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
              url: activeUrl,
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
        if (rangeTransportRef.current === rangeTransport) {
          rangeTransportRef.current = null;
        }
        void loadingTask.destroy();
        const prev = pdfDocRef.current;
        pdfDocRef.current = null;
        if (prev) {
          void prev.destroy();
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docSourceKey, sizeBytes]);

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

    const scrollPageIntoView = useCallback((pageNum: number, behavior: ScrollBehavior) => {
      const container = scrollContainerRef.current;
      if (!container) {
        return;
      }
      const pageEl = container.querySelector(`[data-pdf-page="${pageNum}"]`);
      if (pageEl && typeof pageEl.scrollIntoView === 'function') {
        pageEl.scrollIntoView({ behavior, block: 'start' });
      }
    }, []);

    // Allinea lo scorrimento alla pagina attiva quando si passa da Impaginato a Scorrimento o all'apertura
    useEffect(() => {
      const switchedToScrolled = layout === 'scrolled' && prevLayoutRef.current !== 'scrolled';
      prevLayoutRef.current = layout;
      if (layout !== 'scrolled' || numPages <= 0) {
        return;
      }
      if (switchedToScrolled || (!initialScrolledSyncedRef.current && currentPage > 1)) {
        initialScrolledSyncedRef.current = true;
        const target = currentPage;
        const raf = requestAnimationFrame(() => {
          scrollPageIntoView(target, 'auto');
        });
        return () => cancelAnimationFrame(raf);
      }
      initialScrolledSyncedRef.current = true;
      return undefined;
    }, [currentPage, layout, numPages, scrollPageIntoView]);

    const goToPage = useCallback(
      (target: number) => {
        if (numPages <= 0) {
          return;
        }
        const clamped = Math.min(Math.max(1, Math.round(target)), numPages);
        setCurrentPage(clamped);
        if (layout === 'scrolled') {
          scrollPageIntoView(clamped, 'smooth');
        }
      },
      [numPages, layout, scrollPageIntoView]
    );

    const nextPage = useCallback(() => {
      setCurrentPage((p) => {
        const next = Math.min(Math.max(1, numPages), p + 1);
        if (layout === 'scrolled' && next !== p) {
          requestAnimationFrame(() => scrollPageIntoView(next, 'smooth'));
        }
        return next;
      });
    }, [layout, numPages, scrollPageIntoView]);

    const prevPage = useCallback(() => {
      setCurrentPage((p) => {
        const prev = Math.max(1, p - 1);
        if (layout === 'scrolled' && prev !== p) {
          requestAnimationFrame(() => scrollPageIntoView(prev, 'smooth'));
        }
        return prev;
      });
    }, [layout, scrollPageIntoView]);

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

    const hasActiveOverlayRef = useRef(hasActiveOverlay);
    hasActiveOverlayRef.current = hasActiveOverlay;
    const onDismissActiveOverlayRef = useRef(onDismissActiveOverlay);
    onDismissActiveOverlayRef.current = onDismissActiveOverlay;

    const pointerDownRef = useRef<{
      x: number;
      y: number;
      hadOverlayOrSelection: boolean;
    }>({ x: 0, y: 0, hadOverlayOrSelection: false });

    const singleClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      return () => {
        if (singleClickTimerRef.current) {
          clearTimeout(singleClickTimerRef.current);
        }
      };
    }, []);

    const cancelPendingSingleClick = () => {
      if (singleClickTimerRef.current) {
        clearTimeout(singleClickTimerRef.current);
        singleClickTimerRef.current = null;
      }
    };

    const handleSurfaceMouseDown = (e: MouseEvent<HTMLDivElement>) => {
      const sel = window.getSelection();
      const hadNativeSelection = Boolean(
        sel && !sel.isCollapsed && sel.toString().trim().length > 0
      );
      pointerDownRef.current = {
        x: e.clientX,
        y: e.clientY,
        hadOverlayOrSelection: Boolean(hasActiveOverlayRef.current || hadNativeSelection),
      };
    };

    const handleSurfaceClick = (e: MouseEvent<HTMLDivElement>) => {
      if (e.detail > 1) {
        cancelPendingSingleClick();
        return;
      }
      const moved = Math.hypot(
        e.clientX - pointerDownRef.current.x,
        e.clientY - pointerDownRef.current.y
      );
      if (moved > 5) {
        cancelPendingSingleClick();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.dataset.highlightId || target?.closest('a')) {
        return;
      }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        cancelPendingSingleClick();
        return;
      }
      // Regola «1° clic pulisce, 2° clic agisce»: se c'era una selezione o menu/popover aperto,
      // il primo clic deseleziona e chiude il menu senza fare fullscreen né cambiare pagina.
      if (pointerDownRef.current.hadOverlayOrSelection || hasActiveOverlayRef.current) {
        cancelPendingSingleClick();
        window.getSelection()?.removeAllRanges();
        onDismissActiveOverlayRef.current?.();
        return;
      }
      if (layout !== 'paginated') {
        return;
      }
      const clickedOnTextSpan = Boolean(target?.closest('[data-char-start]'));
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
      const action: 'prev' | 'next' | 'chrome' =
        !clickedOnTextSpan && ratio <= 0.1
          ? 'prev'
          : !clickedOnTextSpan && ratio >= 0.9
            ? 'next'
            : 'chrome';

      cancelPendingSingleClick();
      singleClickTimerRef.current = setTimeout(() => {
        singleClickTimerRef.current = null;
        const activeSel = window.getSelection();
        if (
          (activeSel && !activeSel.isCollapsed && activeSel.toString().trim().length > 0) ||
          hasActiveOverlayRef.current
        ) {
          return;
        }
        if (action === 'prev') {
          prevPage();
        } else if (action === 'next') {
          nextPage();
        } else {
          onToggleChrome();
        }
      }, 240);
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
        ? Array.from({ length: numPages }, (_v, idx) => idx + 1)
        : [];

    return (
      <div className="relative w-full h-full flex-grow min-h-0 flex flex-col">
        <div
          ref={scrollContainerRef}
          role="region"
          aria-label={numPages > 0 ? pageLabelTemplate(currentPage, numPages) : 'PDF'}
          tabIndex={0}
          data-testid="pdf-reader-viewport"
          data-first-page-ready={firstPageRendered ? 'true' : 'false'}
          onMouseDown={handleSurfaceMouseDown}
          onClick={handleSurfaceClick}
          onDoubleClick={cancelPendingSingleClick}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="w-full h-full flex-grow overflow-auto flex flex-col items-center py-4 px-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          style={{ backgroundColor: PDF_THEME_BG[theme] }}
        >
          {layout === 'paginated' && numPages > 0 ? (
            <PdfPageSurface
              key="paginated-surface"
              pdfDoc={pdfDocRef.current}
              pageNumber={currentPage}
              zoomScale={zoomScale}
              theme={theme}
              isPrimaryCanvas
              eagerLoad
              containerRef={scrollContainerRef}
              pageHighlights={highlightsByPage.get(currentPage) ?? EMPTY_HIGHLIGHTS}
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
                  isPrimaryCanvas={pageNumber === currentPage}
                  eagerLoad={Math.abs(pageNumber - currentPage) <= 1}
                  containerRef={scrollContainerRef}
                  pageHighlights={highlightsByPage.get(pageNumber) ?? EMPTY_HIGHLIGHTS}
                  onFirstRendered={pageNumber === currentPage ? handleFirstPageRendered : undefined}
                  onBecomeVisible={() => setCurrentPage(pageNumber)}
                  onSelectionCapture={onSelectionCapture}
                  onHighlightClick={onHighlightClick}
                />
              ))}
            </div>
          )}
        </div>

        {snipMode && (
          <PdfSnippingOverlay
            scrollContainerRef={scrollContainerRef}
            fallbackPage={currentPage}
            hintLabel={snipHintLabel}
            cancelLabel={snipCancelLabel}
            onCancel={onCancelSnip}
            onCapture={onSnipCapture}
          />
        )}
      </div>
    );
  }
);

const PdfPageSurface = memo(function PdfPageSurface({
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

  const [inView, setInView] = useState(false);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    Math.max(280, (containerRef.current?.clientWidth ?? window.innerWidth) - 32)
  );
  const [cssSize, setCssSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [textSpans, setTextSpans] = useState<PositionedTextSpan[]>([]);
  const [fullPageText, setFullPageText] = useState('');
  const [reconstructedRects, setReconstructedRects] = useState<
    Record<string, NormalizedRect[]>
  >({});

  // Adatta la larghezza del foglio quando l'utente apre o chiude le colonne laterali (debounce 150ms)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    const initialW = Math.max(280, el.clientWidth - 32);
    setContainerWidth((prev) => (Math.abs(prev - initialW) >= 4 ? initialW : prev));

    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (!w || w <= 0) {
        return;
      }
      if (resizeTimer) {
        clearTimeout(resizeTimer);
      }
      resizeTimer = setTimeout(() => {
        const nextW = Math.max(280, Math.floor(w) - 32);
        setContainerWidth((prev) => (Math.abs(prev - nextW) >= 4 ? nextW : prev));
      }, 150);
    });
    observer.observe(el);
    return () => {
      if (resizeTimer) {
        clearTimeout(resizeTimer);
      }
      observer.disconnect();
    };
  }, [containerRef]);

  const shouldRenderSurface = eagerLoad || inView;

  // Virtualizzazione a scorrimento continuo su libri anche da 1.000+ pagine:
  // monta il <canvas> entro 900px dal viewport e lo rilascia fuori vista mantenendo l'altezza misurata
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
            if (entry.intersectionRatio >= 0.45) {
              onBecomeVisible();
            }
          } else {
            setInView(false);
          }
        }
      },
      {
        root: containerRef.current,
        rootMargin: '900px 0px',
        threshold: [0, 0.45],
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef, onBecomeVisible]);

  // Rendering canvas double-buffered (zero-flash al cambio pagina) + estrazione testo posizionata
  useEffect(() => {
    if (!shouldRenderSurface || !pdfDoc || !canvasRef.current) {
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
        const liveW = containerRef.current?.clientWidth
          ? Math.max(280, containerRef.current.clientWidth - 32)
          : containerWidth;
        const unscaledViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.6, liveW / Math.max(1, unscaledViewport.width));
        const effectiveScale = fitScale * zoomScale;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const cssViewport = page.getViewport({ scale: effectiveScale });
        const renderViewport = page.getViewport({ scale: effectiveScale * dpr });

        const cssW = Math.floor(cssViewport.width);
        const cssH = Math.floor(cssViewport.height);
        const renderW = Math.floor(renderViewport.width);
        const renderH = Math.floor(renderViewport.height);

        const visibleCtx = canvas.getContext('2d');
        const canDoubleBuffer =
          Boolean(visibleCtx) && typeof visibleCtx?.drawImage === 'function';

        if (canDoubleBuffer && visibleCtx) {
          const offscreen = document.createElement('canvas');
          offscreen.width = renderW;
          offscreen.height = renderH;
          const offCtx = offscreen.getContext('2d');
          if (offCtx) {
            renderTask = page.render({ canvasContext: offCtx, viewport: renderViewport });
            await renderTask.promise;
            if (cancelled) {
              return;
            }
            canvas.width = renderW;
            canvas.height = renderH;
            canvas.style.width = `${cssW}px`;
            canvas.style.height = `${cssH}px`;
            visibleCtx.drawImage(offscreen, 0, 0);
            setCssSize((prev) =>
              prev.width === cssW && prev.height === cssH ? prev : { width: cssW, height: cssH }
            );
            onFirstRendered?.();
          }
        } else {
          canvas.width = renderW;
          canvas.height = renderH;
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;
          setCssSize((prev) =>
            prev.width === cssW && prev.height === cssH ? prev : { width: cssW, height: cssH }
          );
          if (visibleCtx) {
            renderTask = page.render({ canvasContext: visibleCtx, viewport: renderViewport });
            await renderTask.promise;
            if (!cancelled) {
              onFirstRendered?.();
            }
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
  }, [
    shouldRenderSurface,
    pdfDoc,
    pageNumber,
    zoomScale,
    containerWidth,
    containerRef,
    onFirstRendered,
  ]);

  // F-31: ricostruisce le coordinate delle sottolineature dal W3C TextQuoteSelector a ogni zoom/apertura!
  useEffect(() => {
    if (pageHighlights.length === 0) {
      setReconstructedRects((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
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
  const fallbackWidth = Math.min(containerWidth, 760);
  const fallbackHeight = Math.max(420, Math.round(fallbackWidth * 1.38));

  return (
    <div
      ref={wrapperRef}
      data-pdf-page={pageNumber}
      className="relative inline-block shadow-card rounded-xs bg-white"
      style={
        cssSize.width > 0
          ? { width: `${cssSize.width}px`, height: `${cssSize.height}px` }
          : shouldRenderSurface
            ? { minHeight: '420px' }
            : { width: `${fallbackWidth}px`, height: `${fallbackHeight}px` }
      }
    >
      {shouldRenderSurface && (
        <>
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
        </>
      )}
    </div>
  );
});

export default PdfReaderView;
