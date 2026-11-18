import {
  GlobalWorkerOptions,
  getDocument,
  PDFDataRangeTransport,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  forwardRef,
  type MouseEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type {
  PdfReadingLocator,
  ReaderLayout,
  ReaderTheme,
  TocItem,
} from '../../lib/readerApi';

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
  onLocationChange: (
    locator: PdfReadingLocator,
    progress: number,
    pageLabel: string,
    totalPages: number
  ) => void;
  onTocReady: (toc: TocItem[]) => void;
  onToggleChrome: () => void;
  pageLabelTemplate: (page: number, total: number) => string;
  errorLabel: string;
}

const PDF_THEME_BG = {
  light: '#EFECE4',
  sepia: '#E9DFC8',
  dark: '#121417',
} as const;

export const PdfReaderView = forwardRef<PdfReaderHandle, PdfReaderViewProps>(
  function PdfReaderView(
    {
      signedUrl,
      sizeBytes = 0,
      layout,
      theme,
      zoomScale,
      initialPage,
      onLocationChange,
      onTocReady,
      onToggleChrome,
      pageLabelTemplate,
      errorLabel,
    },
    ref
  ) {
    const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
    const singleCanvasRef = useRef<HTMLCanvasElement | null>(null);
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

          // Estrae l'indice (outline) del PDF senza bloccare il rendering della prima pagina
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

    // Rendering pagina singola (modalità impaginata)
    useEffect(() => {
      if (layout !== 'paginated' || numPages <= 0) {
        return;
      }
      const pdfDoc = pdfDocRef.current;
      const canvas = singleCanvasRef.current;
      if (!pdfDoc || !canvas) {
        return;
      }

      let cancelled = false;
      let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

      pdfDoc
        .getPage(currentPage)
        .then((page) => {
          if (cancelled) {
            return;
          }
          const containerW = Math.max(
            280,
            (scrollContainerRef.current?.clientWidth ?? window.innerWidth) - 32
          );
          const unscaledViewport = page.getViewport({ scale: 1 });
          const fitScale = Math.min(1.6, containerW / Math.max(1, unscaledViewport.width));
          const effectiveScale = fitScale * zoomScale;
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const viewport = page.getViewport({ scale: effectiveScale * dpr });

          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
          canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            return;
          }
          renderTask = page.render({ canvasContext: ctx, viewport });
          return renderTask.promise.then(() => {
            if (!cancelled) {
              setFirstPageRendered(true);
            }
          });
        })
        .catch(() => {
          // Ignora annullamenti durante cambio pagina rapido
        });

      return () => {
        cancelled = true;
        renderTask?.cancel();
      };
    }, [layout, numPages, currentPage, zoomScale]);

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

    useImperativeHandle(
      ref,
      () => ({
        goToPage,
        nextPage,
        prevPage,
        searchInDocument,
      }),
      [goToPage, nextPage, prevPage, searchInDocument]
    );

    const handleSurfaceClick = (e: MouseEvent<HTMLDivElement>) => {
      if (layout !== 'paginated') {
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (ratio <= 0.25) {
        prevPage();
      } else if (ratio >= 0.75) {
        nextPage();
      } else {
        onToggleChrome();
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
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="w-full h-full flex-grow overflow-auto flex flex-col items-center py-4 px-2 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
        style={{ backgroundColor: PDF_THEME_BG[theme] }}
      >
        {layout === 'paginated' ? (
          <canvas
            ref={singleCanvasRef}
            data-testid="pdf-page-canvas"
            className={`shadow-card rounded-xs bg-white transition-opacity ${
              theme === 'dark' ? 'invert hue-rotate-180' : ''
            }`}
          />
        ) : (
          <div className="flex flex-col items-center gap-4">
            {visibleScrollPages.map((pageNumber) => (
              <ScrolledPdfPageCanvas
                key={pageNumber}
                pdfDoc={pdfDocRef.current}
                pageNumber={pageNumber}
                zoomScale={zoomScale}
                darkFilter={theme === 'dark'}
                onFirstRendered={pageNumber === 1 ? () => setFirstPageRendered(true) : undefined}
                onBecomeVisible={() => setCurrentPage(pageNumber)}
              />
            ))}
          </div>
        )}
      </div>
    );
  }
);

function ScrolledPdfPageCanvas({
  pdfDoc,
  pageNumber,
  zoomScale,
  darkFilter,
  onFirstRendered,
  onBecomeVisible,
}: {
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
  zoomScale: number;
  darkFilter: boolean;
  onFirstRendered?: () => void;
  onBecomeVisible: () => void;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inView, setInView] = useState(pageNumber <= 2);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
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

  useEffect(() => {
    if (!inView || !pdfDoc || !canvasRef.current) {
      return;
    }
    let cancelled = false;
    const canvas = canvasRef.current;

    pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) {
          return;
        }
        const viewport = page.getViewport({ scale: 1.15 * zoomScale });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return;
        }
        return page.render({ canvasContext: ctx, viewport }).promise.then(() => {
          if (!cancelled) {
            onFirstRendered?.();
          }
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [inView, pdfDoc, pageNumber, zoomScale, onFirstRendered]);

  return (
    <div
      ref={wrapperRef}
      data-pdf-page={pageNumber}
      className="min-h-[420px] flex items-center justify-center"
    >
      <canvas
        ref={canvasRef}
        className={`shadow-card rounded-xs bg-white max-w-full ${
          darkFilter ? 'invert hue-rotate-180' : ''
        }`}
      />
    </div>
  );
}

export default PdfReaderView;
