import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type {
  EbookReadingLocator,
  ReaderPrefs,
  TocItem,
} from '../../lib/readerApi';
import {
  buildEpubCfi,
  computeElementCfi,
  parseEpubCfi,
  resolveCfiElement,
} from './epubCfi';
import { openRangeEbook, type RangeEbookBook } from './rangeEbookLoader';

export interface EbookReaderHandle {
  goToSection: (sectionIndex: number) => void;
  nextPage: () => void;
  prevPage: () => void;
}

interface EbookReaderViewProps {
  signedUrl: string;
  originalFormat: string;
  documentTitle: string;
  documentLanguage: string | null;
  prefs: ReaderPrefs;
  initialLocator: EbookReadingLocator | null;
  onLocationChange: (
    locator: EbookReadingLocator,
    progress: number,
    chapterLabel: string
  ) => void;
  onTocReady: (toc: TocItem[]) => void;
  onToggleChrome: () => void;
  errorLabel: string;
}

const THEME_PALETTES = {
  light: { bg: '#FAF8F3', fg: '#1E2228', link: '#1F3A5F' },
  sepia: { bg: '#F4ECD8', fg: '#2B2118', link: '#1F3A5F' },
  dark: { bg: '#121417', fg: '#E7E3DA', link: '#8FB3E0' },
} as const;

const FONT_STACKS = {
  Literata: "'Literata', Georgia, Cambria, serif",
  Inter: "'Inter', system-ui, -apple-system, sans-serif",
  Georgia: 'Georgia, Cambria, serif',
  system: 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
} as const;

const MARGIN_PX = {
  narrow: 16,
  medium: 28,
  wide: 52,
} as const;

export const EbookReaderView = forwardRef<EbookReaderHandle, EbookReaderViewProps>(
  function EbookReaderView(
    {
      signedUrl,
      originalFormat,
      documentTitle,
      documentLanguage,
      prefs,
      initialLocator,
      onLocationChange,
      onTocReady,
      onToggleChrome,
      errorLabel,
    },
    ref
  ) {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const bookRef = useRef<RangeEbookBook | null>(null);
    const pendingCfiRef = useRef<string | null>(initialLocator?.cfi ?? null);

    const [sectionIndex, setSectionIndex] = useState<number>(() => {
      const parsed = parseEpubCfi(initialLocator?.cfi);
      if (parsed) {
        return parsed.spineIndex;
      }
      return typeof initialLocator?.section === 'number' ? initialLocator.section : 0;
    });
    const [sectionCount, setSectionCount] = useState(1);
    const [chapterTitle, setChapterTitle] = useState('');
    const [pageInSection, setPageInSection] = useState(0);
    const [pagesInSection, setPagesInSection] = useState(1);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [ready, setReady] = useState(false);

    const applyStylesAndMeasure = useCallback(
      (resetPageToEnd = false) => {
        const iframe = iframeRef.current;
        const container = viewportRef.current;
        const doc = iframe?.contentDocument;
        if (!iframe || !container || !doc || !doc.documentElement || !doc.body) {
          return;
        }

        const palette = THEME_PALETTES[prefs.theme];
        const pad = MARGIN_PX[prefs.margin];
        const viewportW = Math.max(280, container.clientWidth);
        const viewportH = Math.max(240, container.clientHeight);
        const colWidth = Math.max(220, viewportW - pad * 2);

        const rootStyle = doc.documentElement.style;
        rootStyle.setProperty('--ebook-bg', palette.bg);
        rootStyle.setProperty('--ebook-fg', palette.fg);
        rootStyle.setProperty('--ebook-link', palette.link);
        rootStyle.setProperty('--ebook-font', FONT_STACKS[prefs.fontFamily]);
        rootStyle.setProperty('--ebook-size', `${prefs.fontSize}px`);
        rootStyle.setProperty('--ebook-lh', String(prefs.lineHeight));
        rootStyle.setProperty('--ebook-pad', `${pad}px`);
        rootStyle.setProperty('--ebook-col-w', `${colWidth}px`);
        rootStyle.setProperty('--ebook-vh', `${Math.max(180, viewportH - 32)}px`);

        doc.body.dataset.layout = prefs.layout;

        if (prefs.layout === 'paginated') {
          const mainEl = doc.querySelector('main');
          const scrollW = mainEl ? mainEl.scrollWidth : viewportW;
          const step = colWidth + pad * 2;
          const totalCols = Math.max(1, Math.ceil((scrollW - 4) / Math.max(1, step)));
          setPagesInSection(totalCols);
          setPageInSection((prev) => {
            const nextPage = resetPageToEnd
              ? totalCols - 1
              : Math.min(prev, totalCols - 1);
            if (mainEl) {
              (mainEl as HTMLElement).style.transform = `translateX(-${nextPage * step}px)`;
            }
            return nextPage;
          });
        } else {
          const mainEl = doc.querySelector('main');
          if (mainEl) {
            (mainEl as HTMLElement).style.transform = 'none';
          }
          setPagesInSection(1);
          setPageInSection(0);
        }
      },
      [prefs]
    );

    const emitCurrentPosition = useCallback(
      (secIdx: number, totalSecs: number, pageIdx: number, totalPages: number, chapLabel: string) => {
        const doc = iframeRef.current?.contentDocument;
        let cfi = buildEpubCfi(secIdx, [4, 2, (pageIdx + 1) * 2], 0);
        if (doc) {
          const paragraphs = Array.from(doc.querySelectorAll('main p, main h1, main h2, main h3, main figure'));
          if (paragraphs.length > 0) {
            const approxIdx = Math.min(
              paragraphs.length - 1,
              Math.floor((pageIdx / Math.max(1, totalPages)) * paragraphs.length)
            );
            cfi = computeElementCfi(doc, paragraphs[approxIdx] ?? null, secIdx);
          }
        }
        const sectionFraction =
          totalPages > 1 ? pageIdx / Math.max(1, totalPages - 1) : 1;
        const overallProgress =
          totalSecs <= 1
            ? sectionFraction
            : (secIdx + sectionFraction * 0.99) / totalSecs;

        onLocationChange(
          {
            kind: 'ebook',
            cfi,
            section: secIdx,
            fraction: Number(sectionFraction.toFixed(3)),
          },
          Math.min(1, Math.max(0, Number(overallProgress.toFixed(4)))),
          chapLabel
        );
      },
      [onLocationChange]
    );

    const renderChapterIntoIframe = useCallback(
      async (targetSection: number, jumpToLastPage = false) => {
        const book = bookRef.current;
        const iframe = iframeRef.current;
        if (!book || !iframe) {
          return;
        }
        const section = await book.loadSection(targetSection);
        setSectionIndex(section.index);
        setChapterTitle(section.title);

        const doc = iframe.contentDocument;
        if (!doc) {
          return;
        }

        const safeLang = (documentLanguage || 'it').replace(/[^a-zA-Z-]/g, '') || 'it';
        const safeDocTitle = (section.title || documentTitle)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');

        // NF-06: CSP restrittiva interna + iframe sandbox senza allow-scripts
        const htmlContent = `<!DOCTYPE html>
<html lang="${safeLang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src blob: data:;">
<title>${safeDocTitle}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--ebook-bg, #FAF8F3);
    color: var(--ebook-fg, #1E2228);
    font-family: var(--ebook-font, Georgia, serif);
    font-size: var(--ebook-size, 19px);
    line-height: var(--ebook-lh, 1.65);
    -webkit-text-size-adjust: 100%;
  }
  body[data-layout="paginated"] {
    overflow: hidden;
    height: 100vh;
    padding: 16px 0;
  }
  body[data-layout="paginated"] main {
    height: var(--ebook-vh, 600px);
    column-width: var(--ebook-col-w, 600px);
    column-gap: calc(var(--ebook-pad, 28px) * 2);
    column-fill: auto;
    padding: 0 var(--ebook-pad, 28px);
    transition: transform 160ms ease-out;
  }
  body[data-layout="scrolled"] {
    overflow-y: auto;
    padding: 24px var(--ebook-pad, 28px) 64px var(--ebook-pad, 28px);
  }
  body[data-layout="scrolled"] main {
    max-width: 680px;
    margin: 0 auto;
  }
  a { color: var(--ebook-link, #1F3A5F); }
  img, svg { max-width: 100%; height: auto; break-inside: avoid; }
  p, li { margin: 0 0 0.85em 0; hyphens: auto; }
  h1, h2, h3 { line-height: 1.28; margin: 0.6em 0 0.5em 0; break-after: avoid; }
  table { border-collapse: collapse; width: 100%; margin: 1em 0; }
  td, th { border: 1px solid currentColor; padding: 6px 8px; }
</style>
</head>
<body data-layout="${prefs.layout}">
  <main>${section.bodyHtml}</main>
</body>
</html>`;

        doc.open();
        doc.write(htmlContent);
        doc.close();

        applyStylesAndMeasure(jumpToLastPage);

        // Se c'è un CFI iniziale pendente per questo capitolo, posiziona l'elemento corrispondente
        if (pendingCfiRef.current) {
          const parsed = parseEpubCfi(pendingCfiRef.current);
          pendingCfiRef.current = null;
          if (parsed && parsed.spineIndex === section.index) {
            const targetEl = resolveCfiElement(doc, parsed);
            if (targetEl && prefs.layout === 'scrolled') {
              targetEl.scrollIntoView({ block: 'start' });
            } else if (targetEl && prefs.layout === 'paginated') {
              const container = viewportRef.current;
              const mainEl = doc.querySelector('main');
              if (container && mainEl) {
                const pad = MARGIN_PX[prefs.margin];
                const colWidth = Math.max(220, container.clientWidth - pad * 2);
                const step = colWidth + pad * 2;
                const elRect = targetEl.getBoundingClientRect();
                const mainRect = mainEl.getBoundingClientRect();
                const offsetLeft = Math.max(0, elRect.left - mainRect.left);
                const targetCol = Math.floor(offsetLeft / Math.max(1, step));
                setPageInSection(targetCol);
                (mainEl as HTMLElement).style.transform = `translateX(-${targetCol * step}px)`;
              }
            }
          }
        }
      },
      [applyStylesAndMeasure, documentLanguage, documentTitle, prefs.layout, prefs.margin]
    );

    // Apertura libro tramite zip.js + HttpRangeReader (NF-22)
    useEffect(() => {
      let cancelled = false;
      setLoadError(null);
      setReady(false);

      openRangeEbook(signedUrl, originalFormat)
        .then(async (book) => {
          if (cancelled) {
            await book.dispose();
            return;
          }
          bookRef.current = book;
          setSectionCount(book.sectionCount);
          onTocReady(book.toc);
          const startSection = Math.min(
            Math.max(0, sectionIndex),
            Math.max(0, book.sectionCount - 1)
          );
          await renderChapterIntoIframe(startSection, false);
          if (!cancelled) {
            setReady(true);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setLoadError(errorLabel);
          }
        });

      return () => {
        cancelled = true;
        const prevBook = bookRef.current;
        bookRef.current = null;
        if (prevBook) {
          void prevBook.dispose();
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [signedUrl, originalFormat]);

    // Riapplica preferenze tipografiche e ricalcola colonne al resize
    useEffect(() => {
      if (!ready) {
        return;
      }
      applyStylesAndMeasure(false);
    }, [ready, prefs, applyStylesAndMeasure]);

    useEffect(() => {
      const handleResize = () => applyStylesAndMeasure(false);
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, [applyStylesAndMeasure]);

    // Emette posizione CFI aggiornata quando cambia capitolo o pagina
    useEffect(() => {
      if (!ready) {
        return;
      }
      const container = viewportRef.current;
      const doc = iframeRef.current?.contentDocument;
      if (prefs.layout === 'paginated' && container && doc) {
        const pad = MARGIN_PX[prefs.margin];
        const colWidth = Math.max(220, container.clientWidth - pad * 2);
        const step = colWidth + pad * 2;
        const mainEl = doc.querySelector('main');
        if (mainEl) {
          (mainEl as HTMLElement).style.transform = `translateX(-${pageInSection * step}px)`;
        }
      }
      emitCurrentPosition(sectionIndex, sectionCount, pageInSection, pagesInSection, chapterTitle);
    }, [
      ready,
      sectionIndex,
      sectionCount,
      pageInSection,
      pagesInSection,
      chapterTitle,
      prefs.layout,
      prefs.margin,
      emitCurrentPosition,
    ]);

    const nextPage = useCallback(() => {
      if (prefs.layout === 'paginated' && pageInSection < pagesInSection - 1) {
        setPageInSection((p) => p + 1);
        return;
      }
      if (sectionIndex < sectionCount - 1) {
        setPageInSection(0);
        void renderChapterIntoIframe(sectionIndex + 1, false);
      }
    }, [
      prefs.layout,
      pageInSection,
      pagesInSection,
      sectionIndex,
      sectionCount,
      renderChapterIntoIframe,
    ]);

    const prevPage = useCallback(() => {
      if (prefs.layout === 'paginated' && pageInSection > 0) {
        setPageInSection((p) => p - 1);
        return;
      }
      if (sectionIndex > 0) {
        void renderChapterIntoIframe(sectionIndex - 1, true);
      }
    }, [prefs.layout, pageInSection, sectionIndex, renderChapterIntoIframe]);

    const goToSection = useCallback(
      (idx: number) => {
        setPageInSection(0);
        void renderChapterIntoIframe(idx, false);
      },
      [renderChapterIntoIframe]
    );

    useImperativeHandle(
      ref,
      () => ({
        goToSection,
        nextPage,
        prevPage,
      }),
      [goToSection, nextPage, prevPage]
    );

    // Gestione tocco ai lati / centro e swipe (F-24) dentro l'iframe e sul contenitore
    useEffect(() => {
      if (!ready) {
        return;
      }
      const doc = iframeRef.current?.contentDocument;
      if (!doc) {
        return;
      }

      let touchStartX = 0;
      let touchStartY = 0;

      const onTouchStart = (e: TouchEvent) => {
        const t = e.changedTouches[0];
        if (t) {
          touchStartX = t.clientX;
          touchStartY = t.clientY;
        }
      };

      const onTouchEnd = (e: TouchEvent) => {
        const t = e.changedTouches[0];
        if (!t) {
          return;
        }
        const dx = t.clientX - touchStartX;
        const dy = t.clientY - touchStartY;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (dx < 0) {
            nextPage();
          } else {
            prevPage();
          }
        }
      };

      const onClick = (e: MouseEvent) => {
        const sel = doc.getSelection();
        if (sel && sel.toString().trim().length > 0) {
          return;
        }
        const target = e.target as HTMLElement | null;
        if (target?.closest('a')) {
          return;
        }
        const width = Math.max(1, viewportRef.current?.clientWidth ?? window.innerWidth);
        const ratio = e.clientX / width;
        if (ratio <= 0.25) {
          prevPage();
        } else if (ratio >= 0.75) {
          nextPage();
        } else {
          onToggleChrome();
        }
      };

      doc.addEventListener('touchstart', onTouchStart, { passive: true });
      doc.addEventListener('touchend', onTouchEnd, { passive: true });
      doc.addEventListener('click', onClick);

      return () => {
        doc.removeEventListener('touchstart', onTouchStart);
        doc.removeEventListener('touchend', onTouchEnd);
        doc.removeEventListener('click', onClick);
      };
    }, [ready, sectionIndex, nextPage, prevPage, onToggleChrome]);

    if (loadError) {
      return (
        <div role="alert" className="p-6 text-center text-danger text-base">
          {loadError}
        </div>
      );
    }

    const palette = THEME_PALETTES[prefs.theme];

    return (
      <div
        ref={viewportRef}
        data-testid="ebook-reader-viewport"
        className="w-full h-full flex-grow relative overflow-hidden"
        style={{ backgroundColor: palette.bg, color: palette.fg }}
      >
        <iframe
          ref={iframeRef}
          sandbox="allow-same-origin"
          title={documentTitle}
          data-testid="ebook-sandbox-iframe"
          className="w-full h-full border-0 block"
        />
      </div>
    );
  }
);

export default EbookReaderView;
