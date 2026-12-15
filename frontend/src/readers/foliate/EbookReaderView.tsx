import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  type EbookHighlightLocator,
  HIGHLIGHT_SWATCHES,
  type HighlightItem,
} from '../../lib/annotationsApi';
import type {
  EbookReadingLocator,
  ReaderPrefs,
  TocItem,
} from '../../lib/readerApi';
import { extractMergedRangeClientRects } from '../anchors/textQuoteAnchor';
import {
  ReaderOpeningSheet,
  ReaderPageLoadingPill,
  type ReaderRecallSnippet,
} from '../ReaderLoadingFeedback';
import type { SelectionAnchorRect } from '../SelectionToolbar';
import { useReaderGestures } from '../useReaderGestures';
import {
  buildEpubCfi,
  computeElementCfi,
  computeRangeCfi,
  parseEpubCfi,
  resolveCfiElement,
  resolveRangeCfi,
} from './epubCfi';
import { openLocalEbook, openRangeEbook, type RangeEbookBook } from './rangeEbookLoader';

export interface EbookReaderHandle {
  goToSection: (sectionIndex: number, fragment?: string | null) => void;
  jumpToCfi: (cfi: string) => void;
  nextPage: () => void;
  prevPage: () => void;
  getActiveText: () => string;
  getCurrentSectionIndex: () => number;
  getSectionCount: () => number;
  extractRangeText: (fromSectionIndex: number, toSectionIndex: number) => Promise<string>;
}

interface EbookReaderViewProps {
  signedUrl?: string | null;
  localBlob?: Blob | null;
  originalFormat: string;
  documentTitle: string;
  documentLanguage: string | null;
  prefs: ReaderPrefs;
  initialLocator: EbookReadingLocator | null;
  highlights?: HighlightItem[];
  onLocationChange: (
    locator: EbookReadingLocator,
    progress: number,
    chapterLabel: string
  ) => void;
  onTocReady: (toc: TocItem[]) => void;
  onContentReady?: () => void;
  onToggleChrome: () => void;
  hasActiveOverlay?: boolean;
  onDismissActiveOverlay?: () => void;
  onSelectionCapture?: (selection: {
    quote: string;
    locator: EbookHighlightLocator;
    anchorRect?: SelectionAnchorRect;
  }) => void;
  onSelectionClear?: () => void;
  onHighlightClick?: (highlight: HighlightItem, anchorRect?: SelectionAnchorRect) => void;
  onForwardKeyDown?: (event: {
    key: string;
    code: string;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
  }) => void;
  prevPageAria?: string;
  nextPageAria?: string;
  openingLabel?: string;
  loadingChapterLabel?: string;
  openingRecall?: ReaderRecallSnippet | null;
  revealOpeningRecall?: boolean;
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

let cachedParentIframeListenersBlocked: boolean | null = null;

/**
 * In WebKit (Safari iOS/macOS) un `<iframe sandbox="allow-same-origin">` senza `allow-scripts`
 * impedisce persino agli event listener registrati dalla finestra genitore (click, mouseup,
 * selectionchange, touch) di essere invocati dentro `contentDocument`.
 * Il feature-test sincrono mantiene `sandbox="allow-same-origin"` su Chromium/Firefox/JSDOM
 * e su WebKit omette l'attributo affidando il blocco script alla CSP `script-src 'none'` +
 * doppia sanitizzazione DOM (server + client, NF-06).
 */
function areParentIframeListenersBlockedInSandbox(): boolean {
  if (cachedParentIframeListenersBlocked !== null) {
    return cachedParentIframeListenersBlocked;
  }
  if (typeof document === 'undefined' || !document.body) {
    return false;
  }
  const probe = document.createElement('iframe');
  probe.setAttribute('sandbox', 'allow-same-origin');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;';
  document.body.appendChild(probe);
  try {
    const doc = probe.contentDocument;
    if (!doc) {
      cachedParentIframeListenersBlocked = false;
      return false;
    }
    doc.open();
    doc.write('<!DOCTYPE html><html><body></body></html>');
    doc.close();
    let fired = false;
    doc.addEventListener('ancora-sandbox-probe', () => {
      fired = true;
    });
    doc.dispatchEvent(new Event('ancora-sandbox-probe'));
    cachedParentIframeListenersBlocked = !fired;
    return cachedParentIframeListenersBlocked;
  } catch {
    cachedParentIframeListenersBlocked = false;
    return false;
  } finally {
    probe.remove();
  }
}

/**
 * Su desktop in modalità Impaginato lascia una corsia pulita ai bordi per le frecce laterali
 * (>= 28 px dai pannelli laterali + 44 px freccia + aria dal testo) e limita la colonna leggibile a max 720 px.
 */
function computeEffectiveHorizontalPad(
  margin: ReaderPrefs['margin'],
  layout: ReaderPrefs['layout'],
  viewportW: number
): number {
  const base = MARGIN_PX[margin];
  const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
  if (!isDesktop || layout !== 'paginated' || viewportW < 460) {
    return base;
  }
  const desktopMinPad = 72 + (margin === 'narrow' ? 8 : margin === 'medium' ? 16 : 36);
  const maxReadableCol = 720;
  const centeredPad = viewportW > maxReadableCol ? Math.floor((viewportW - maxReadableCol) / 2) : 0;
  return Math.max(desktopMinPad, centeredPad);
}

export const EbookReaderView = forwardRef<EbookReaderHandle, EbookReaderViewProps>(
  function EbookReaderView(
    {
      signedUrl,
      localBlob = null,
      originalFormat,
      documentTitle,
      documentLanguage,
      prefs,
      initialLocator,
      highlights = [],
      onLocationChange,
      onTocReady,
      onContentReady,
      onToggleChrome,
      hasActiveOverlay = false,
      onDismissActiveOverlay,
      onSelectionCapture,
      onSelectionClear,
      onHighlightClick,
      onForwardKeyDown,
      prevPageAria = 'Pagina precedente',
      nextPageAria = 'Pagina successiva',
      openingLabel = 'Apertura del documento…',
      loadingChapterLabel = 'Caricamento capitolo…',
      openingRecall = null,
      revealOpeningRecall,
      errorLabel,
    },
    ref
  ) {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const bookRef = useRef<RangeEbookBook | null>(null);
    const pendingCfiRef = useRef<string | null>(initialLocator?.cfi ?? null);
    const pendingFragmentRef = useRef<string | null>(null);
    const hasActiveOverlayRef = useRef(hasActiveOverlay);
    hasActiveOverlayRef.current = hasActiveOverlay;
    const onDismissActiveOverlayRef = useRef(onDismissActiveOverlay);
    onDismissActiveOverlayRef.current = onDismissActiveOverlay;
    const onForwardKeyDownRef = useRef(onForwardKeyDown);
    onForwardKeyDownRef.current = onForwardKeyDown;
    const hadOwnSelectionRef = useRef(false);
    const wheelCooldownUntilRef = useRef(0);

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
    const [chapterLoadingCount, setChapterLoadingCount] = useState(0);
    const [showChapterLoadingPill, setShowChapterLoadingPill] = useState(false);
    const [internalRevealRecall, setInternalRevealRecall] = useState(false);
    const [iframeDocNode, setIframeDocNode] = useState<Document | null>(null);
    const [docRenderVersion, setDocRenderVersion] = useState(0);
    const [edgeArrowInsetPx, setEdgeArrowInsetPx] = useState(28);
    const useSandboxAttribute = !areParentIframeListenersBlockedInSandbox();

    const toWindowAnchorRect = useCallback((r: DOMRect): SelectionAnchorRect => {
      const iframeRect = iframeRef.current?.getBoundingClientRect();
      const ox = iframeRect?.left ?? 0;
      const oy = iframeRect?.top ?? 0;
      return {
        top: oy + r.top,
        bottom: oy + r.bottom,
        left: ox + r.left,
        right: ox + r.right,
        width: r.width,
        height: r.height,
      };
    }, []);

    // Disegna le sottolineature sopra il testo del capitolo senza mai mutare i nodi dentro <main> (F-31)
    const paintChapterHighlights = useCallback(() => {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || !doc.body) {
        return;
      }
      const layer = doc.getElementById('ancora-ebook-hl-layer');
      if (!layer) {
        return;
      }
      layer.innerHTML = '';

      const bodyRect = doc.body.getBoundingClientRect();
      const isDark = prefs.theme === 'dark';

      for (const hl of highlights) {
        if (hl.deletedAt || hl.locator.kind !== 'ebook') {
          continue;
        }
        const resolved = resolveRangeCfi(doc, hl.locator.cfi);
        if (!resolved || resolved.spineIndex !== sectionIndex) {
          continue;
        }

        const clientRects = extractMergedRangeClientRects(resolved.range, { mode: 'ebook' });
        const swatch = HIGHLIGHT_SWATCHES[hl.color] ?? HIGHLIGHT_SWATCHES.yellow;
        const groupAlpha = isDark ? swatch.darkAlpha : swatch.lightAlpha;

        if (clientRects.length === 0) {
          const marker = doc.createElement('div');
          marker.dataset.highlightId = hl.id;
          marker.dataset.highlightColor = hl.color;
          marker.style.display = 'none';
          layer.appendChild(marker);
          continue;
        }

        const group = doc.createElement('div');
        group.dataset.highlightGroup = hl.id;
        group.style.position = 'absolute';
        group.style.inset = '0';
        group.style.pointerEvents = 'none';
        group.style.opacity = String(groupAlpha);

        clientRects.forEach((r) => {
          const box = doc.createElement('div');
          box.dataset.highlightId = hl.id;
          box.dataset.highlightColor = hl.color;
          box.style.position = 'absolute';
          box.style.left = `${r.left - bodyRect.left}px`;
          box.style.top = `${r.top - bodyRect.top}px`;
          box.style.width = `${r.width}px`;
          box.style.height = `${r.height}px`;
          box.style.backgroundColor = swatch.solid;
          box.style.borderRadius = '2px';
          box.style.pointerEvents = 'auto';
          box.style.cursor = 'pointer';
          box.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const br = box.getBoundingClientRect();
            if (br.width > 0) {
              onHighlightClick?.(hl, toWindowAnchorRect(br));
            } else {
              onHighlightClick?.(hl);
            }
          });

          group.appendChild(box);
        });

        layer.appendChild(group);

        if (hl.note) {
          const lastRect = clientRects[clientRects.length - 1]!;
          const dot = doc.createElement('span');
          dot.dataset.highlightNoteDot = hl.id;
          dot.style.position = 'absolute';
          dot.style.left = `${lastRect.right - bodyRect.left - 1}px`;
          dot.style.top = `${lastRect.top - bodyRect.top - 2}px`;
          dot.style.width = '7px';
          dot.style.height = '7px';
          dot.style.borderRadius = '50%';
          dot.style.backgroundColor = '#B07A12';
          dot.style.pointerEvents = 'none';
          layer.appendChild(dot);
        }
      }
    }, [highlights, onHighlightClick, prefs.theme, sectionIndex, toWindowAnchorRect]);

    const positionToCfiInLoadedDoc = useCallback(
      (doc: Document, cfi: string) => {
        const resolved = resolveRangeCfi(doc, cfi);
        if (resolved && resolved.spineIndex === sectionIndex) {
          if (prefs.layout === 'scrolled') {
            const anchorEl =
              resolved.range.startContainer instanceof Element
                ? resolved.range.startContainer
                : resolved.range.startContainer.parentElement;
            anchorEl?.scrollIntoView({ block: 'center' });
          } else {
            const container = viewportRef.current;
            const mainEl = doc.querySelector('main');
            if (container && mainEl) {
              const pad = computeEffectiveHorizontalPad(
                prefs.margin,
                prefs.layout,
                container.clientWidth
              );
              const colWidth = Math.max(220, container.clientWidth - pad * 2);
              const step = colWidth + pad * 2;
              const rangeRect = resolved.range.getBoundingClientRect();
              const mainRect = mainEl.getBoundingClientRect();
              if (rangeRect.width > 0 || rangeRect.height > 0) {
                const offsetLeft = Math.max(0, rangeRect.left - mainRect.left);
                const targetCol = Math.floor(offsetLeft / Math.max(1, step));
                setPageInSection(targetCol);
                (mainEl as HTMLElement).style.transform = `translateX(-${targetCol * step}px)`;
              }
            }
          }
          return;
        }

        const parsed = parseEpubCfi(cfi);
        if (parsed && parsed.spineIndex === sectionIndex) {
          const targetEl = resolveCfiElement(doc, parsed);
          if (targetEl && prefs.layout === 'scrolled') {
            targetEl.scrollIntoView({ block: 'start' });
          } else if (targetEl && prefs.layout === 'paginated') {
            const container = viewportRef.current;
            const mainEl = doc.querySelector('main');
            if (container && mainEl) {
              const pad = computeEffectiveHorizontalPad(
                prefs.margin,
                prefs.layout,
                container.clientWidth
              );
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
      },
      [prefs.layout, prefs.margin, sectionIndex]
    );

    const positionToFragmentInLoadedDoc = useCallback(
      (doc: Document, rawFragment: string) => {
        const stripped = rawFragment.replace(/^#/, '').trim();
        if (!stripped) {
          return;
        }
        let decoded = stripped;
        try {
          decoded = decodeURIComponent(stripped);
        } catch {
          decoded = stripped;
        }
        let targetEl: Element | null =
          doc.getElementById(decoded) ?? doc.getElementById(stripped);
        if (!targetEl) {
          for (const el of Array.from(doc.querySelectorAll('main [name], main [id]'))) {
            const nameAttr = el.getAttribute('name');
            const idAttr = el.getAttribute('id');
            if (nameAttr === decoded || nameAttr === stripped || idAttr === decoded) {
              targetEl = el;
              break;
            }
          }
        }
        if (!targetEl) {
          return;
        }
        if (prefs.layout === 'scrolled') {
          targetEl.scrollIntoView({ block: 'start' });
        } else {
          const container = viewportRef.current;
          const mainEl = doc.querySelector('main');
          if (container && mainEl) {
            const pad = computeEffectiveHorizontalPad(
              prefs.margin,
              prefs.layout,
              container.clientWidth
            );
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
      },
      [prefs.layout, prefs.margin]
    );

    const applyStylesAndMeasure = useCallback(
      (resetPageToEnd = false) => {
        const iframe = iframeRef.current;
        const container = viewportRef.current;
        const doc = iframe?.contentDocument;
        if (
          !iframe ||
          !container ||
          container.clientWidth <= 0 ||
          container.clientHeight <= 0 ||
          !doc ||
          !doc.documentElement ||
          !doc.body
        ) {
          return;
        }

        const palette = THEME_PALETTES[prefs.theme];
        const viewportW = Math.max(280, container.clientWidth);
        const viewportH = Math.max(240, container.clientHeight);
        const pad = computeEffectiveHorizontalPad(prefs.margin, prefs.layout, viewportW);
        const colWidth = Math.max(220, viewportW - pad * 2);
        const nextArrowInset = Math.max(28, pad - 16 - 44);
        setEdgeArrowInsetPx((prev) => (prev === nextArrowInset ? prev : nextArrowInset));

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

        paintChapterHighlights();
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            paintChapterHighlights();
          });
        }
      },
      [prefs, paintChapterHighlights]
    );

    const emitCurrentPosition = useCallback(
      (secIdx: number, totalSecs: number, pageIdx: number, totalPages: number, chapLabel: string) => {
        const doc = iframeRef.current?.contentDocument;
        let cfi = buildEpubCfi(secIdx, [4, 2, (pageIdx + 1) * 2], 0);
        if (doc) {
          const paragraphs = Array.from(
            doc.querySelectorAll('main p, main h1, main h2, main h3, main figure')
          );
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
        setChapterLoadingCount((c) => c + 1);
        try {
          const section = await book.loadSection(targetSection);
          setSectionIndex(section.index);
          setChapterTitle(section.title);

          // Su Firefox un <iframe> appena montato completa il load asincrono di about:blank dopo il primo frame:
          // attendere readyState === 'complete' evita che about:blank svuoti il capitolo appena scritto.
          if (iframe.contentDocument && iframe.contentDocument.readyState !== 'complete') {
            await new Promise<void>((resolve) => {
              const onLoad = () => {
                clearTimeout(timer);
                resolve();
              };
              const timer = setTimeout(() => {
                iframe.removeEventListener('load', onLoad);
                resolve();
              }, 60);
              iframe.addEventListener('load', onLoad, { once: true });
            });
          }

          const doc = iframe.contentDocument;
          if (!doc) {
            return;
          }

          const safeLang = (documentLanguage || 'it').replace(/[^a-zA-Z-]/g, '') || 'it';
          const safeDocTitle = (section.title || documentTitle)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

          // NF-06: CSP restrittiva interna (script-src/object-src/base-uri/form-action 'none') +
          // sanitizzazione DOM server/client + sandbox="allow-same-origin" dove i listener del parent sono attivi;
          // overscroll-behavior: contain + height: 100% eliminano il doppio scroll verticale su mobile!
          const htmlContent = `<!DOCTYPE html>
<html lang="${safeLang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; img-src blob: data:;">
<title>${safeDocTitle}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    position: relative;
    background: var(--ebook-bg, #FAF8F3);
    color: var(--ebook-fg, #1E2228);
    font-family: var(--ebook-font, Georgia, serif);
    font-size: var(--ebook-size, 19px);
    line-height: var(--ebook-lh, 1.65);
    -webkit-text-size-adjust: 100%;
    overscroll-behavior: contain;
  }
  ::selection {
    background: rgba(31, 58, 95, 0.24);
  }
  body[data-layout="paginated"] {
    overflow: hidden;
    height: 100%;
    padding: 16px 0;
  }
  body[data-layout="paginated"] main {
    position: relative;
    z-index: 2;
    height: var(--ebook-vh, 600px);
    column-width: var(--ebook-col-w, 600px);
    column-gap: calc(var(--ebook-pad, 28px) * 2);
    column-fill: auto;
    padding: 0 var(--ebook-pad, 28px);
  }
  body[data-layout="scrolled"] {
    overflow-y: auto;
    height: 100%;
    padding: 24px var(--ebook-pad, 28px) 64px var(--ebook-pad, 28px);
  }
  body[data-layout="scrolled"] main {
    position: relative;
    z-index: 2;
    max-width: 680px;
    margin: 0 auto;
  }
  #ancora-ebook-hl-layer {
    position: absolute;
    inset: 0;
    z-index: 1;
    pointer-events: none;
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
  <div id="ancora-ebook-hl-layer" aria-hidden="true"></div>
</body>
</html>`;

          doc.open();
          doc.write(htmlContent);
          doc.close();
          doc.querySelector('main')?.normalize();
          setIframeDocNode(doc);
          setDocRenderVersion((v) => v + 1);

          applyStylesAndMeasure(jumpToLastPage);

          if (pendingCfiRef.current) {
            const cfiToJump = pendingCfiRef.current;
            pendingCfiRef.current = null;
            pendingFragmentRef.current = null;
            positionToCfiInLoadedDoc(doc, cfiToJump);
          } else if (pendingFragmentRef.current) {
            const fragmentToJump = pendingFragmentRef.current;
            pendingFragmentRef.current = null;
            positionToFragmentInLoadedDoc(doc, fragmentToJump);
          }
          paintChapterHighlights();
        } finally {
          setChapterLoadingCount((c) => Math.max(0, c - 1));
        }
      },
      [
        applyStylesAndMeasure,
        documentLanguage,
        documentTitle,
        paintChapterHighlights,
        positionToCfiInLoadedDoc,
        positionToFragmentInLoadedDoc,
        prefs.layout,
      ]
    );

    // Pillola minimale su cambi capitolo lenti (> 180 ms) a libro già aperto
    useEffect(() => {
      if (!ready || loadError || chapterLoadingCount <= 0) {
        setShowChapterLoadingPill(false);
        return;
      }
      const timer = setTimeout(() => {
        setShowChapterLoadingPill(true);
      }, 180);
      return () => clearTimeout(timer);
    }, [chapterLoadingCount, loadError, ready]);

    // Fallback timer 200 ms quando revealOpeningRecall non è pilotato dal componente padre
    useEffect(() => {
      if (revealOpeningRecall !== undefined || ready || loadError || !openingRecall) {
        setInternalRevealRecall(false);
        return;
      }
      const timer = setTimeout(() => {
        setInternalRevealRecall(true);
      }, 200);
      return () => clearTimeout(timer);
    }, [loadError, openingRecall, ready, revealOpeningRecall]);

    // Apertura libro tramite Blob locale (F-141) oppure zip.js + HttpRangeReader (NF-22)
    useEffect(() => {
      let cancelled = false;
      setLoadError(null);
      setReady(false);

      const openPromise = localBlob
        ? openLocalEbook(localBlob, originalFormat)
        : openRangeEbook(signedUrl ?? '', originalFormat);

      openPromise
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
    }, [localBlob, signedUrl, originalFormat]);

    useEffect(() => {
      if (!ready) {
        return;
      }
      applyStylesAndMeasure(false);
    }, [ready, prefs, applyStylesAndMeasure]);

    useEffect(() => {
      if (!ready) {
        return;
      }
      paintChapterHighlights();
    }, [ready, highlights, pageInSection, sectionIndex, paintChapterHighlights]);

    useEffect(() => {
      const container = viewportRef.current;
      const handleResize = () => applyStylesAndMeasure(false);
      window.addEventListener('resize', handleResize);
      if (container && typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(handleResize);
        observer.observe(container);
        return () => {
          observer.disconnect();
          window.removeEventListener('resize', handleResize);
        };
      }
      return () => window.removeEventListener('resize', handleResize);
    }, [applyStylesAndMeasure]);

    useEffect(() => {
      if (!ready) {
        return;
      }
      const container = viewportRef.current;
      const doc = iframeRef.current?.contentDocument;
      if (prefs.layout === 'paginated' && container && doc) {
        const pad = computeEffectiveHorizontalPad(prefs.margin, prefs.layout, container.clientWidth);
        const colWidth = Math.max(220, container.clientWidth - pad * 2);
        const step = colWidth + pad * 2;
        const mainEl = doc.querySelector('main');
        if (mainEl) {
          (mainEl as HTMLElement).style.transform = `translateX(-${pageInSection * step}px)`;
        }
      }
      paintChapterHighlights();
      emitCurrentPosition(sectionIndex, sectionCount, pageInSection, pagesInSection, chapterTitle);
      onContentReady?.();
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
      onContentReady,
      paintChapterHighlights,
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
      (idx: number, fragment?: string | null) => {
        const cleanFragment = fragment?.replace(/^#/, '').trim() || null;
        if (cleanFragment && idx === sectionIndex) {
          const doc = iframeRef.current?.contentDocument;
          if (doc) {
            positionToFragmentInLoadedDoc(doc, cleanFragment);
            paintChapterHighlights();
            return;
          }
        }
        pendingFragmentRef.current = cleanFragment;
        setPageInSection(0);
        void renderChapterIntoIframe(idx, false);
      },
      [paintChapterHighlights, positionToFragmentInLoadedDoc, renderChapterIntoIframe, sectionIndex]
    );

    const jumpToCfi = useCallback(
      (cfi: string) => {
        const parsed = parseEpubCfi(cfi);
        if (!parsed) {
          return;
        }
        if (parsed.spineIndex !== sectionIndex) {
          pendingCfiRef.current = cfi;
          setPageInSection(0);
          void renderChapterIntoIframe(parsed.spineIndex, false);
          return;
        }
        const doc = iframeRef.current?.contentDocument;
        if (doc) {
          positionToCfiInLoadedDoc(doc, cfi);
          paintChapterHighlights();
        }
      },
      [paintChapterHighlights, positionToCfiInLoadedDoc, renderChapterIntoIframe, sectionIndex]
    );

    const getActiveText = useCallback((): string => {
      const main = iframeRef.current?.contentDocument?.querySelector('main');
      return (main?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }, []);

    const extractRangeText = useCallback(
      async (fromSectionIndex: number, toSectionIndex: number): Promise<string> => {
        const book = bookRef.current;
        if (!book || book.sectionCount <= 0) {
          const active = getActiveText();
          return active ? `[§ ${sectionIndex + 1}] ${active}` : '';
        }
        const maxIdx = book.sectionCount - 1;
        const start = Math.max(0, Math.min(maxIdx, Math.round(fromSectionIndex)));
        const rawEnd = Math.max(start, Math.min(maxIdx, Math.round(toSectionIndex)));
        const end = Math.min(rawEnd, start + 24);
        const parts: string[] = [];

        for (let idx = start; idx <= end; idx++) {
          const loaded = await book.loadSection(idx);
          const parsed = new DOMParser().parseFromString(loaded.bodyHtml, 'text/html');
          const clean = (parsed.body?.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (clean) {
            parts.push(`[§ ${idx + 1}] ${clean}`);
          }
        }
        return parts.join('\n\n');
      },
      [getActiveText, sectionIndex]
    );

    useImperativeHandle(
      ref,
      () => ({
        goToSection,
        jumpToCfi,
        nextPage,
        prevPage,
        getActiveText,
        getCurrentSectionIndex: () => sectionIndex,
        getSectionCount: () => sectionCount,
        extractRangeText,
      }),
      [
        goToSection,
        jumpToCfi,
        nextPage,
        prevPage,
        getActiveText,
        sectionIndex,
        sectionCount,
        extractRangeText,
      ]
    );

    const hitTestIframeHighlight = useCallback(
      (clientX: number, clientY: number): boolean => {
        const doc = iframeRef.current?.contentDocument;
        if (!doc || !onHighlightClick) {
          return false;
        }
        const hlLayer = doc.getElementById('ancora-ebook-hl-layer');
        if (!hlLayer) {
          return false;
        }
        for (const box of Array.from(hlLayer.querySelectorAll<HTMLElement>('[data-highlight-id]'))) {
          const r = box.getBoundingClientRect();
          if (
            clientX >= r.left - 2 &&
            clientX <= r.right + 2 &&
            clientY >= r.top - 2 &&
            clientY <= r.bottom + 2
          ) {
            const found = highlights.find((h) => h.id === box.dataset.highlightId);
            if (found) {
              onHighlightClick(found, toWindowAnchorRect(r));
              return true;
            }
          }
        }
        return false;
      },
      [highlights, onHighlightClick, toWindowAnchorRect]
    );

    const hasIframeSelection = useCallback(() => {
      const sel = iframeRef.current?.contentDocument?.getSelection();
      return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
    }, []);

    // Motore gesture touch unificato sull'iframe EPUB (tap 0 ms istantaneo, edge-guard, zero conflitti selezione)
    const { swipeOffsetPx, wasRecentTouch } = useReaderGestures({
      targetRef: viewportRef,
      externalTarget: ready ? iframeDocNode : null,
      enabled: ready,
      layout: prefs.layout,
      isZoomed: false,
      hasActiveOverlay,
      hasSelection: hasIframeSelection,
      onDismissOverlay: () => {
        iframeRef.current?.contentDocument?.getSelection()?.removeAllRanges();
        onDismissActiveOverlayRef.current?.();
      },
      onNextPage: nextPage,
      onPrevPage: prevPage,
      onToggleChrome,
      onTapHitTest: ({ clientX, clientY }) => hitTestIframeHighlight(clientX, clientY),
    });

    // Selezione testo mouse/touch con anchorRect, rotella paginato stile Calibre e bridge keydown da iframe
    useEffect(() => {
      if (!ready) {
        return;
      }
      const doc = iframeRef.current?.contentDocument;
      if (!doc) {
        return;
      }

      let downX = 0;
      let downY = 0;
      let hadOverlayOrSelection = false;
      let selectionDebounce: ReturnType<typeof setTimeout> | null = null;
      let singleClickTimer: ReturnType<typeof setTimeout> | null = null;

      const cancelSingleClickTimer = () => {
        if (singleClickTimer) {
          clearTimeout(singleClickTimer);
          singleClickTimer = null;
        }
      };

      const onMouseDown = (e: MouseEvent) => {
        downX = e.clientX;
        downY = e.clientY;
        const sel = doc.getSelection();
        const hadSel = Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
        hadOverlayOrSelection = Boolean(hasActiveOverlayRef.current || hadSel);
      };

      const captureActiveSelection = () => {
        if (!onSelectionCapture) {
          return;
        }
        const sel = doc.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          if (hadOwnSelectionRef.current) {
            hadOwnSelectionRef.current = false;
            onSelectionClear?.();
          }
          return;
        }
        const rawText = sel.toString().replace(/\s+/g, ' ').trim();
        if (!rawText) {
          return;
        }
        const range = sel.getRangeAt(0);
        const mainEl = doc.querySelector('main');
        if (mainEl && !mainEl.contains(range.commonAncestorContainer)) {
          return;
        }
        const cfi = computeRangeCfi(doc, range, sectionIndex);
        const rawRect =
          typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
        const anchorRect =
          rawRect && (rawRect.width > 0 || rawRect.height > 0)
            ? toWindowAnchorRect(rawRect)
            : undefined;
        hadOwnSelectionRef.current = true;
        onSelectionCapture({
          quote: rawText,
          locator: {
            kind: 'ebook',
            cfi,
            section: sectionIndex,
            chapterTitle,
          },
          anchorRect,
        });
      };

      const onSelectionChange = () => {
        if (selectionDebounce) {
          clearTimeout(selectionDebounce);
        }
        selectionDebounce = setTimeout(captureActiveSelection, 150);
      };

      const onMouseUp = () => {
        captureActiveSelection();
      };

      const onWheel = (e: WheelEvent) => {
        if (prefs.layout !== 'paginated' || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
          return;
        }
        const now = Date.now();
        if (now < wheelCooldownUntilRef.current || Math.abs(e.deltaY) < 24) {
          return;
        }
        e.preventDefault();
        wheelCooldownUntilRef.current = now + 340;
        if (e.deltaY > 0) {
          nextPage();
        } else {
          prevPage();
        }
      };

      const onKeyDown = (e: KeyboardEvent) => {
        onForwardKeyDownRef.current?.({
          key: e.key,
          code: e.code,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
        });
      };

      const onClick = (e: MouseEvent) => {
        if (wasRecentTouch()) {
          return;
        }
        if (e.detail > 1) {
          cancelSingleClickTimer();
          return;
        }
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) {
          cancelSingleClickTimer();
          return;
        }
        const sel = doc.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
          cancelSingleClickTimer();
          return;
        }
        const target = e.target as HTMLElement | null;
        if (target?.closest('a') || target?.dataset.highlightId) {
          return;
        }
        if (hitTestIframeHighlight(e.clientX, e.clientY)) {
          return;
        }
        if (hadOverlayOrSelection || hasActiveOverlayRef.current) {
          cancelSingleClickTimer();
          doc.getSelection()?.removeAllRanges();
          onDismissActiveOverlayRef.current?.();
          return;
        }

        // Su Desktop (>= 1024 px): il clic sul testo non nasconde le barre a sorpresa
        if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
          return;
        }

        const width = Math.max(1, viewportRef.current?.clientWidth ?? window.innerWidth);
        const ratio = e.clientX / width;
        const action: 'prev' | 'next' | 'chrome' =
          prefs.layout === 'paginated' && ratio <= 0.16
            ? 'prev'
            : prefs.layout === 'paginated' && ratio >= 0.84
              ? 'next'
              : 'chrome';

        cancelSingleClickTimer();
        singleClickTimer = setTimeout(() => {
          singleClickTimer = null;
          const activeSel = doc.getSelection();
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
        }, 180);
      };

      doc.addEventListener('selectionchange', onSelectionChange);
      doc.addEventListener('mousedown', onMouseDown);
      doc.addEventListener('mouseup', onMouseUp);
      doc.addEventListener('dblclick', cancelSingleClickTimer);
      doc.addEventListener('wheel', onWheel, { passive: false });
      doc.addEventListener('keydown', onKeyDown);
      doc.addEventListener('click', onClick);

      return () => {
        if (selectionDebounce) {
          clearTimeout(selectionDebounce);
        }
        cancelSingleClickTimer();
        doc.removeEventListener('selectionchange', onSelectionChange);
        doc.removeEventListener('mousedown', onMouseDown);
        doc.removeEventListener('mouseup', onMouseUp);
        doc.removeEventListener('dblclick', cancelSingleClickTimer);
        doc.removeEventListener('wheel', onWheel);
        doc.removeEventListener('keydown', onKeyDown);
        doc.removeEventListener('click', onClick);
      };
    }, [
      ready,
      docRenderVersion,
      sectionIndex,
      chapterTitle,
      highlights,
      prefs.layout,
      nextPage,
      prevPage,
      onToggleChrome,
      onSelectionCapture,
      onSelectionClear,
      hitTestIframeHighlight,
      toWindowAnchorRect,
      wasRecentTouch,
    ]);

    if (loadError) {
      return (
        <div role="alert" className="p-6 text-center text-danger text-base">
          {loadError}
        </div>
      );
    }

    const palette = THEME_PALETTES[prefs.theme];
    const hasPrev = pageInSection > 0 || sectionIndex > 0;
    const hasNext = pageInSection < pagesInSection - 1 || sectionIndex < sectionCount - 1;

    return (
      <div
        ref={viewportRef}
        data-testid="ebook-reader-viewport"
        className="w-full h-full flex-grow relative overflow-hidden"
        style={{ backgroundColor: palette.bg, color: palette.fg }}
      >
        <iframe
          ref={iframeRef}
          sandbox={useSandboxAttribute ? 'allow-same-origin' : undefined}
          title={documentTitle}
          data-testid="ebook-sandbox-iframe"
          className="w-full h-full border-0 block will-change-transform"
          style={{
            transform: swipeOffsetPx !== 0 ? `translateX(${swipeOffsetPx}px)` : undefined,
            transition: swipeOffsetPx !== 0 ? 'none' : 'transform 140ms ease-out',
          }}
        />

        {/* Scheletro foglio di apertura (0 ms) + Ancora di memoria passiva (oltre 200 ms) sopra l'iframe montato */}
        {!ready && (
          <div
            className="absolute inset-0 z-10 flex items-center justify-center p-4 pointer-events-none"
            style={{ backgroundColor: palette.bg }}
          >
            <ReaderOpeningSheet
              theme={prefs.theme}
              title={documentTitle}
              openingLabel={openingLabel}
              recall={openingRecall}
              revealRecall={revealOpeningRecall ?? internalRevealRecall}
            />
          </div>
        )}

        {/* Pillola minimale su cambi capitolo lenti (> 180 ms) a libro già aperto */}
        {ready && showChapterLoadingPill && (
          <ReaderPageLoadingPill theme={prefs.theme} label={loadingChapterLabel} />
        )}

        {/* Frecce laterali discrete su desktop in modalità Impaginato: almeno 28 px dai pannelli laterali e fuori dal testo */}
        {prefs.layout === 'paginated' && (
          <>
            {hasPrev && (
              <button
                type="button"
                data-testid="ebook-edge-prev"
                aria-label={prevPageAria}
                onClick={prevPage}
                style={{ left: `${edgeArrowInsetPx}px` }}
                className="hidden sidebar:inline-flex items-center justify-center min-w-touch min-h-touch w-11 h-11 rounded-full border border-border bg-surface/90 backdrop-blur-sm text-text shadow-raised cursor-pointer absolute top-1/2 -translate-y-1/2 z-10 opacity-50 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              >
                <ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
            {hasNext && (
              <button
                type="button"
                data-testid="ebook-edge-next"
                aria-label={nextPageAria}
                onClick={nextPage}
                style={{ right: `${edgeArrowInsetPx}px` }}
                className="hidden sidebar:inline-flex items-center justify-center min-w-touch min-h-touch w-11 h-11 rounded-full border border-border bg-surface/90 backdrop-blur-sm text-text shadow-raised cursor-pointer absolute top-1/2 -translate-y-1/2 z-10 opacity-50 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              >
                <ChevronRight size={22} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </>
        )}
      </div>
    );
  }
);

export default EbookReaderView;
