import { ChevronLeft, ChevronRight } from 'lucide-react';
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
  Fragment,
  memo,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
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
  extractMergedRangeClientRects,
  type NormalizedRect,
  resolveTextQuoteSelector,
} from '../anchors/textQuoteAnchor';
import {
  ReaderOpeningSheet,
  ReaderPageLoadingPill,
  type ReaderRecallSnippet,
} from '../ReaderLoadingFeedback';
import type { SelectionAnchorRect } from '../SelectionToolbar';
import { useReaderGestures } from '../useReaderGestures';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

let cachedPdfWorkerBlobUrl: string | null = null;

/**
 * Registra in memoria il `blob:` URL del worker PDF già scaricato online (CSP `worker-src 'self' blob:`),
 * così l'apertura offline di un PDF funziona anche senza Service Worker attivo (es. navigazione privata).
 */
export function setOfflinePdfWorkerBlob(blob: Blob): void {
  if (
    cachedPdfWorkerBlobUrl ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    blob.size <= 0
  ) {
    return;
  }
  try {
    const typed = blob.type.includes('javascript')
      ? blob
      : new Blob([blob], { type: 'text/javascript' });
    cachedPdfWorkerBlobUrl = URL.createObjectURL(typed);
    GlobalWorkerOptions.workerSrc = cachedPdfWorkerBlobUrl;
  } catch {
    // Mantiene l'URL statico del worker
  }
}

export type PdfFitMode = 'fit-width' | 'fit-page';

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
  captureCurrentPageImage: () => Promise<VisualSnipCapture | null>;
  captureSnipArea: (
    pageNumber: number,
    rect: [number, number, number, number]
  ) => Promise<VisualSnipCapture | null>;
}

const RANGE_CHUNK_SIZE = 65536;
const EMPTY_HIGHLIGHTS: HighlightItem[] = [];
const FALLBACK_SNIP_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
const MAX_VISION_IMAGE_DATA_URL_CHARS = 1_800_000;
const MAX_SNIP_OUTPUT_SIDE_PX = 1600;
const MAX_FULL_PAGE_OUTPUT_SIDE_PX = 1536;
const TARGET_SNIP_RENDER_SCALE = 3.0;
const TARGET_FULL_PAGE_RENDER_SCALE = 2.2;
const MIN_SNIP_BOX_PX = 48;

function encodeCanvasForVision(canvas: HTMLCanvasElement): string {
  try {
    let preferredMime: 'image/webp' | 'image/jpeg' = 'image/webp';
    const probe = canvas.toDataURL('image/webp', 0.88);
    if (!probe || !probe.startsWith('data:image/webp')) {
      preferredMime = 'image/jpeg';
    } else if (probe.length <= MAX_VISION_IMAGE_DATA_URL_CHARS) {
      return probe;
    }

    for (const quality of [0.88, 0.78, 0.65]) {
      const encoded = canvas.toDataURL(preferredMime, quality);
      if (encoded && encoded.startsWith('data:image/') && encoded.length <= MAX_VISION_IMAGE_DATA_URL_CHARS) {
        return encoded;
      }
    }

    // Ultimo fallback: ridimensiona al 75% per rispettare sempre il limite DTO (<= 2.2 MB)
    const scaled = document.createElement('canvas');
    scaled.width = Math.max(1, Math.round(canvas.width * 0.75));
    scaled.height = Math.max(1, Math.round(canvas.height * 0.75));
    try {
      const sCtx = scaled.getContext('2d');
      if (sCtx && typeof sCtx.drawImage === 'function') {
        sCtx.fillStyle = '#FFFFFF';
        sCtx.fillRect(0, 0, scaled.width, scaled.height);
        sCtx.drawImage(canvas, 0, 0, scaled.width, scaled.height);
        const shrunk = scaled.toDataURL(preferredMime, 0.72);
        if (shrunk && shrunk.startsWith('data:image/')) {
          return shrunk;
        }
      }
    } finally {
      scaled.width = 0;
      scaled.height = 0;
    }
  } catch {
    // Fallback gestito dal chiamante
  }
  return FALLBACK_SNIP_PNG;
}

function clampNormalizedRect(
  rect: [number, number, number, number]
): [number, number, number, number] {
  const x = Math.max(0, Math.min(0.99, rect[0]));
  const y = Math.max(0, Math.min(0.99, rect[1]));
  const w = Math.max(0.01, Math.min(1 - x, rect[2]));
  const h = Math.max(0.01, Math.min(1 - y, rect[3]));
  return [x, y, w, h];
}

async function renderPdfRegionToDataUrl(
  pdfDoc: PDFDocumentProxy | null,
  scrollContainer: HTMLDivElement | null,
  pageNumber: number,
  rawRect: [number, number, number, number],
  maxOutputSide: number,
  targetScale: number
): Promise<string> {
  const [nx, ny, nw, nh] = clampNormalizedRect(rawRect);

  if (pdfDoc && typeof pdfDoc.getPage === 'function') {
    const offscreen = document.createElement('canvas');
    try {
      const page = await pdfDoc.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const regionW = Math.max(1, baseViewport.width * nw);
      const regionH = Math.max(1, baseViewport.height * nh);
      const computedScale = Math.max(
        0.5,
        Math.min(targetScale, maxOutputSide / Math.max(regionW, regionH))
      );
      const viewport = page.getViewport({ scale: computedScale });
      const sx = Math.floor(nx * viewport.width);
      const sy = Math.floor(ny * viewport.height);
      const outW = Math.max(1, Math.min(maxOutputSide, Math.round(nw * viewport.width)));
      const outH = Math.max(1, Math.min(maxOutputSide, Math.round(nh * viewport.height)));

      offscreen.width = outW;
      offscreen.height = outH;
      const ctx = offscreen.getContext('2d');
      if (ctx && typeof page.render === 'function') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, outW, outH);
        const renderTask = page.render({
          canvasContext: ctx,
          viewport,
          transform: [1, 0, 0, 1, -sx, -sy],
        } as Parameters<typeof page.render>[0]);
        await renderTask.promise;
        const encoded = encodeCanvasForVision(offscreen);
        if (encoded !== FALLBACK_SNIP_PNG) {
          return encoded;
        }
      }
    } catch {
      // Ripiega sul canvas visibile (es. mock JSDOM o pagina non ancora pronta)
    } finally {
      offscreen.width = 0;
      offscreen.height = 0;
    }
  }

  const pageEl = scrollContainer?.querySelector<HTMLDivElement>(
    `[data-pdf-page="${pageNumber}"]`
  );
  const sourceCanvas = pageEl?.querySelector('canvas') ?? null;
  if (sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
    const sx = Math.max(0, Math.round(nx * sourceCanvas.width));
    const sy = Math.max(0, Math.round(ny * sourceCanvas.height));
    const sw = Math.max(1, Math.min(sourceCanvas.width - sx, Math.round(nw * sourceCanvas.width)));
    const sh = Math.max(1, Math.min(sourceCanvas.height - sy, Math.round(nh * sourceCanvas.height)));
    const downscale = Math.min(1, maxOutputSide / Math.max(sw, sh));
    const outW = Math.max(1, Math.round(sw * downscale));
    const outH = Math.max(1, Math.round(sh * downscale));
    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = outW;
    cropCanvas.height = outH;
    try {
      const cropCtx = cropCanvas.getContext('2d');
      if (cropCtx && typeof cropCtx.drawImage === 'function') {
        cropCtx.fillStyle = '#FFFFFF';
        cropCtx.fillRect(0, 0, outW, outH);
        cropCtx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
        return encodeCanvasForVision(cropCanvas);
      }
    } catch {
      return FALLBACK_SNIP_PNG;
    } finally {
      cropCanvas.width = 0;
      cropCanvas.height = 0;
    }
  }

  return FALLBACK_SNIP_PNG;
}

// Canvas scratch singleton per misurare la larghezza reale dei glifi e calibrare scaleX del text layer PDF
let sharedMeasureCtx: CanvasRenderingContext2D | null | undefined;
function getTextMeasureContext(): CanvasRenderingContext2D | null {
  if (sharedMeasureCtx !== undefined) {
    return sharedMeasureCtx;
  }
  if (typeof document === 'undefined') {
    sharedMeasureCtx = null;
    return null;
  }
  try {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    sharedMeasureCtx = ctx && typeof ctx.measureText === 'function' ? ctx : null;
  } catch {
    sharedMeasureCtx = null;
  }
  return sharedMeasureCtx;
}

type SnipResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface SnipBoxPx {
  left: number;
  top: number;
  width: number;
  height: number;
}

const HANDLE_CURSORS: Record<SnipResizeHandle, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
};

function clampSnipBox(box: SnipBoxPx, boundsW: number, boundsH: number): SnipBoxPx {
  const maxW = Math.max(MIN_SNIP_BOX_PX, boundsW);
  const maxH = Math.max(MIN_SNIP_BOX_PX, boundsH);
  const width = Math.max(MIN_SNIP_BOX_PX, Math.min(maxW, box.width));
  const height = Math.max(MIN_SNIP_BOX_PX, Math.min(maxH, box.height));
  const left = Math.max(0, Math.min(Math.max(0, boundsW - width), box.left));
  const top = Math.max(0, Math.min(Math.max(0, boundsH - height), box.top));
  return { left, top, width, height };
}

function PdfSnippingOverlay({
  scrollContainerRef,
  fallbackPage,
  initialSnipRect,
  hintLabel,
  adjustHintLabel,
  confirmLabel,
  redrawLabel,
  cancelLabel,
  handleResizeLabel,
  moveBoxLabel,
  onCancel,
  onCapture,
  onRenderSnipArea,
}: {
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  fallbackPage: number;
  initialSnipRect?: { pageNumber: number; rect: [number, number, number, number] } | null;
  hintLabel: string;
  adjustHintLabel: string;
  confirmLabel: string;
  redrawLabel: string;
  cancelLabel: string;
  handleResizeLabel: (handle: string) => string;
  moveBoxLabel: string;
  onCancel?: () => void;
  onCapture?: (snip: VisualSnipCapture) => void;
  onRenderSnipArea: (
    pageNumber: number,
    rect: [number, number, number, number]
  ) => Promise<VisualSnipCapture | null>;
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<'idle' | 'drawing' | 'adjusting'>('idle');
  const [box, setBox] = useState<SnipBoxPx | null>(null);
  const [capturing, setCapturing] = useState(false);

  const dragStateRef = useRef<
    | { kind: 'draw'; startX: number; startY: number }
    | { kind: 'move'; startX: number; startY: number; origin: SnipBoxPx }
    | {
        kind: 'resize';
        handle: SnipResizeHandle;
        startX: number;
        startY: number;
        origin: SnipBoxPx;
      }
    | null
  >(null);

  // Se l'utente riapre un ritaglio esistente in modifica, ricostruisce subito il rettangolo sulla pagina
  useLayoutEffect(() => {
    if (!initialSnipRect || !overlayRef.current || !scrollContainerRef.current) {
      return;
    }
    const pageEl = scrollContainerRef.current.querySelector<HTMLDivElement>(
      `[data-pdf-page="${initialSnipRect.pageNumber}"]`
    );
    const targetEl = pageEl?.querySelector('canvas') ?? pageEl;
    if (!targetEl) {
      return;
    }
    const oRect = overlayRef.current.getBoundingClientRect();
    const tRect = targetEl.getBoundingClientRect();
    if (oRect.width <= 0 || oRect.height <= 0 || tRect.width <= 0 || tRect.height <= 0) {
      return;
    }
    const [nx, ny, nw, nh] = clampNormalizedRect(initialSnipRect.rect);
    const next = clampSnipBox(
      {
        left: tRect.left - oRect.left + nx * tRect.width,
        top: tRect.top - oRect.top + ny * tRect.height,
        width: nw * tRect.width,
        height: nh * tRect.height,
      },
      oRect.width,
      oRect.height
    );
    setBox(next);
    setPhase('adjusting');
  }, [initialSnipRect, scrollContainerRef]);

  const handleConfirm = useCallback(async () => {
    if (!box || !overlayRef.current || capturing) {
      return;
    }
    setCapturing(true);
    try {
      const overlayRect = overlayRef.current.getBoundingClientRect();
      const clientLeft = overlayRect.left + box.left;
      const clientTop = overlayRect.top + box.top;
      const clientRight = clientLeft + box.width;
      const clientBottom = clientTop + box.height;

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

      let normalizedRect: [number, number, number, number] = [0.05, 0.05, 0.9, 0.9];
      const targetEl = bestPageEl?.querySelector('canvas') ?? bestPageEl;
      if (targetEl) {
        const cRect = targetEl.getBoundingClientRect();
        if (cRect.width > 0 && cRect.height > 0) {
          const ixLeft = Math.max(clientLeft, cRect.left);
          const ixTop = Math.max(clientTop, cRect.top);
          const ixRight = Math.min(clientRight, cRect.right);
          const ixBottom = Math.min(clientBottom, cRect.bottom);
          const ixW = Math.max(4, ixRight - ixLeft);
          const ixH = Math.max(4, ixBottom - ixTop);
          normalizedRect = clampNormalizedRect([
            (ixLeft - cRect.left) / cRect.width,
            (ixTop - cRect.top) / cRect.height,
            ixW / cRect.width,
            ixH / cRect.height,
          ]);
        }
      }

      const captured = await onRenderSnipArea(pageNum, normalizedRect);
      if (captured) {
        onCapture?.(captured);
      }
    } finally {
      setCapturing(false);
    }
  }, [box, capturing, fallbackPage, onCapture, onRenderSnipArea, scrollContainerRef]);

  // Scorciatoie tastiera Esc / Invio durante il ritaglio
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel?.();
      } else if (e.key === 'Enter' && phase === 'adjusting' && box && !capturing) {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        const activeTestId = (document.activeElement as HTMLElement | null)?.getAttribute(
          'data-testid'
        );
        if (activeTag === 'BUTTON' && activeTestId !== 'pdf-snip-confirm') {
          return;
        }
        e.preventDefault();
        void handleConfirm();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [box, capturing, handleConfirm, onCancel, phase]);

  const startDrawAt = (e: ReactPointerEvent<HTMLDivElement>) => {
    const overlay = overlayRef.current;
    if (!overlay) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    try {
      overlay.setPointerCapture?.(e.pointerId);
    } catch {
      // Su Safari/WebKit setPointerCapture può lanciare NotFoundError per puntatori sintetici
    }
    const rect = overlay.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    dragStateRef.current = { kind: 'draw', startX: x, startY: y };
    setPhase('drawing');
    setBox({ left: x, top: y, width: 0, height: 0 });
  };

  const handleOverlayPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button,[data-snip-control="true"]')) {
      return;
    }
    startDrawAt(e);
  };

  const handleBoxMoveStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!box || !overlayRef.current) {
      return;
    }
    if ((e.target as HTMLElement | null)?.closest('button')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    try {
      overlayRef.current.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignora su puntatori sintetici
    }
    const rect = overlayRef.current.getBoundingClientRect();
    dragStateRef.current = {
      kind: 'move',
      startX: e.clientX - rect.left,
      startY: e.clientY - rect.top,
      origin: { ...box },
    };
  };

  const handleResizeStart = (
    handle: SnipResizeHandle,
    e: ReactPointerEvent<HTMLButtonElement>
  ) => {
    if (!box || !overlayRef.current) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    try {
      overlayRef.current.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignora su puntatori sintetici
    }
    const rect = overlayRef.current.getBoundingClientRect();
    dragStateRef.current = {
      kind: 'resize',
      handle,
      startX: e.clientX - rect.left,
      startY: e.clientY - rect.top,
      origin: { ...box },
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const overlay = overlayRef.current;
    if (!drag || !overlay) {
      return;
    }
    e.preventDefault();
    const rect = overlay.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

    if (drag.kind === 'draw') {
      setBox({
        left: Math.min(drag.startX, x),
        top: Math.min(drag.startY, y),
        width: Math.abs(x - drag.startX),
        height: Math.abs(y - drag.startY),
      });
      return;
    }

    const dx = x - drag.startX;
    const dy = y - drag.startY;
    const o = drag.origin;

    if (drag.kind === 'move') {
      setBox(
        clampSnipBox(
          { left: o.left + dx, top: o.top + dy, width: o.width, height: o.height },
          rect.width,
          rect.height
        )
      );
      return;
    }

    let left = o.left;
    let top = o.top;
    let right = o.left + o.width;
    let bottom = o.top + o.height;

    if (drag.handle.includes('w')) {
      left = Math.max(0, Math.min(right - MIN_SNIP_BOX_PX, o.left + dx));
    }
    if (drag.handle.includes('e')) {
      right = Math.min(rect.width, Math.max(left + MIN_SNIP_BOX_PX, o.left + o.width + dx));
    }
    if (drag.handle.includes('n')) {
      top = Math.max(0, Math.min(bottom - MIN_SNIP_BOX_PX, o.top + dy));
    }
    if (drag.handle.includes('s')) {
      bottom = Math.min(rect.height, Math.max(top + MIN_SNIP_BOX_PX, o.top + o.height + dy));
    }
    setBox({ left, top, width: right - left, height: bottom - top });
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const overlay = overlayRef.current;
    if (!drag || !overlay) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    try {
      overlay.releasePointerCapture?.(e.pointerId);
    } catch {
      // Ignora se non attivo
    }
    dragStateRef.current = null;

    if (drag.kind === 'draw') {
      const rect = overlay.getBoundingClientRect();
      const endX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const endY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const rawW = Math.abs(endX - drag.startX);
      const rawH = Math.abs(endY - drag.startY);
      if (rawW < 14 || rawH < 14) {
        setBox(null);
        setPhase('idle');
        return;
      }
      const next = clampSnipBox(
        {
          left: Math.min(drag.startX, endX),
          top: Math.min(drag.startY, endY),
          width: rawW,
          height: rawH,
        },
        rect.width,
        rect.height
      );
      setBox(next);
      setPhase('adjusting');
    }
  };

  const nudgeBoxByKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!box || !overlayRef.current) {
      return;
    }
    const step = e.shiftKey ? 24 : 8;
    const rect = overlayRef.current.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;
    e.preventDefault();
    setBox(
      clampSnipBox(
        { left: box.left + dx, top: box.top + dy, width: box.width, height: box.height },
        rect.width,
        rect.height
      )
    );
  };

  const resizeHandleByKey = (
    handle: SnipResizeHandle,
    e: React.KeyboardEvent<HTMLButtonElement>
  ) => {
    if (!box || !overlayRef.current) {
      return;
    }
    const step = e.shiftKey ? 24 : 8;
    const rect = overlayRef.current.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;
    e.preventDefault();
    e.stopPropagation();

    let left = box.left;
    let top = box.top;
    let right = box.left + box.width;
    let bottom = box.top + box.height;
    if (handle.includes('w')) left = Math.max(0, Math.min(right - MIN_SNIP_BOX_PX, left + dx));
    if (handle.includes('e')) right = Math.min(rect.width, Math.max(left + MIN_SNIP_BOX_PX, right + dx));
    if (handle.includes('n')) top = Math.max(0, Math.min(bottom - MIN_SNIP_BOX_PX, top + dy));
    if (handle.includes('s')) bottom = Math.min(rect.height, Math.max(top + MIN_SNIP_BOX_PX, bottom + dy));
    setBox({ left, top, width: right - left, height: bottom - top });
  };

  const hasVisibleRect = Boolean(box && (box.width >= 4 || box.height >= 4));
  const showMidHorizontal = Boolean(box && box.width >= 132);
  const showMidVertical = Boolean(box && box.height >= 132);

  const visibleHandles: SnipResizeHandle[] =
    phase === 'adjusting' && box
      ? [
          'nw',
          ...(showMidHorizontal ? (['n'] as const) : []),
          'ne',
          ...(showMidVertical ? (['e'] as const) : []),
          'se',
          ...(showMidHorizontal ? (['s'] as const) : []),
          'sw',
          ...(showMidVertical ? (['w'] as const) : []),
        ]
      : [];

  const getHandleStyle = (handle: SnipResizeHandle): React.CSSProperties => {
    const base: React.CSSProperties = {
      position: 'absolute',
      width: '44px',
      height: '44px',
      cursor: HANDLE_CURSORS[handle],
      zIndex: 35,
    };
    if (handle === 'nw') return { ...base, left: '-22px', top: '-22px' };
    if (handle === 'ne') return { ...base, right: '-22px', top: '-22px' };
    if (handle === 'sw') return { ...base, left: '-22px', bottom: '-22px' };
    if (handle === 'se') return { ...base, right: '-22px', bottom: '-22px' };
    if (handle === 'n') return { ...base, left: '50%', top: '-22px', transform: 'translateX(-50%)' };
    if (handle === 's') return { ...base, left: '50%', bottom: '-22px', transform: 'translateX(-50%)' };
    if (handle === 'w') return { ...base, left: '-22px', top: '50%', transform: 'translateY(-50%)' };
    return { ...base, right: '-22px', top: '50%', transform: 'translateY(-50%)' };
  };

  const overlayH = overlayRef.current?.clientHeight ?? 600;
  const actionBarTop =
    box && phase === 'adjusting'
      ? box.top + box.height + 68 <= overlayH
        ? box.top + box.height + 12
        : box.top >= 68
          ? box.top - 58
          : Math.max(64, overlayH - 64)
      : 64;

  return (
    <div
      ref={overlayRef}
      data-testid="pdf-snipping-overlay"
      data-snip-phase={phase}
      onPointerDown={handleOverlayPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        dragStateRef.current = null;
        if (phase === 'drawing') {
          setBox(null);
          setPhase('idle');
        }
      }}
      className="absolute inset-0 z-20 select-none touch-none cursor-crosshair overflow-hidden"
      style={{
        backgroundColor: hasVisibleRect ? 'transparent' : 'rgba(18, 20, 23, 0.30)',
      }}
    >
      <div
        data-snip-control="true"
        className="absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100%-24px)] px-3.5 py-1.5 rounded-pill shadow-floating flex items-center gap-2.5"
        style={{ backgroundColor: '#1F3A5F', color: '#FFFFFF' }}
      >
        <span className="text-xs font-medium leading-snug">
          {phase === 'adjusting' ? adjustHintLabel : hintLabel}
        </span>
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

      {hasVisibleRect && box && (
        <div
          data-testid="pdf-snip-selection-box"
          data-snip-control={phase === 'adjusting' ? 'true' : undefined}
          role={phase === 'adjusting' ? 'region' : undefined}
          aria-label={phase === 'adjusting' ? moveBoxLabel : undefined}
          tabIndex={phase === 'adjusting' ? 0 : undefined}
          onPointerDown={phase === 'adjusting' ? handleBoxMoveStart : undefined}
          onKeyDown={phase === 'adjusting' ? nudgeBoxByKey : undefined}
          className={
            phase === 'adjusting'
              ? 'cursor-move focus:outline-none focus-visible:ring-2 focus-visible:ring-white'
              : 'pointer-events-none'
          }
          style={{
            position: 'absolute',
            left: `${box.left}px`,
            top: `${box.top}px`,
            width: `${box.width}px`,
            height: `${box.height}px`,
            border: '2px solid #F2B544',
            borderRadius: '6px',
            boxShadow: '0 0 0 9999px rgba(18, 20, 23, 0.42)',
            zIndex: 25,
          }}
        >
          {visibleHandles.map((handle) => (
            <button
              key={handle}
              type="button"
              data-testid={`pdf-snip-handle-${handle}`}
              data-snip-control="true"
              aria-label={handleResizeLabel(handle)}
              onPointerDown={(ev) => handleResizeStart(handle, ev)}
              onKeyDown={(ev) => resizeHandleByKey(handle, ev)}
              className="min-w-touch min-h-touch inline-flex items-center justify-center bg-transparent border-0 p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-full"
              style={getHandleStyle(handle)}
            >
              <span
                aria-hidden="true"
                className="w-3.5 h-3.5 rounded-full shadow-raised"
                style={{
                  backgroundColor: '#F2B544',
                  border: '2px solid #FFFFFF',
                  borderRadius: '9999px',
                }}
              />
            </button>
          ))}
        </div>
      )}

      {phase === 'adjusting' && box && (
        <div
          data-testid="pdf-snip-action-bar"
          data-snip-control="true"
          className="absolute left-1/2 -translate-x-1/2 z-40 max-w-[calc(100%-16px)] px-2 py-1.5 rounded-xl shadow-floating flex flex-wrap items-center justify-center gap-1.5 border border-border-strong"
          style={{
            top: `${actionBarTop}px`,
            backgroundColor: '#1F3A5F',
            color: '#FFFFFF',
          }}
        >
          <button
            type="button"
            data-testid="pdf-snip-confirm"
            disabled={capturing}
            onClick={(ev) => {
              ev.stopPropagation();
              void handleConfirm();
            }}
            className="min-h-touch px-3.5 rounded-lg border-0 text-xs font-semibold cursor-pointer disabled:opacity-60"
            style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
          >
            {confirmLabel}
          </button>
          <button
            type="button"
            data-testid="pdf-snip-redraw"
            disabled={capturing}
            onClick={(ev) => {
              ev.stopPropagation();
              setBox(null);
              setPhase('idle');
            }}
            className="min-h-touch px-3 rounded-lg border border-white/30 bg-transparent text-white text-xs font-medium cursor-pointer hover:bg-white/10 disabled:opacity-60"
          >
            {redrawLabel}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Trasporto Range diretto verso URL firmati S3 / Garage (NF-21, NF-26):
 * invia esclusivamente richieste HTTP Range da 64 KB e aggiorna l'URL in-place senza ricaricare il documento.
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
        // Annullamento gestito dal ciclo di vita del documento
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

/**
 * Trasporto a blocchi da 64 KB su un Blob/File locale (OPFS o IndexedDB, F-141, Invariante 6):
 * legge solo gli intervalli richiesti da PDF.js via `blob.slice().arrayBuffer()`, evitando
 * di copiare un PDF da 200 MB intero in RAM su dispositivi mobili.
 */
class LocalBlobPdfRangeTransport extends PDFDataRangeTransport {
  private readonly blob: Blob;
  private aborted = false;

  constructor(blob: Blob) {
    super(blob.size, null);
    this.blob = blob;
  }

  override requestDataRange(begin: number, end: number): void {
    if (this.aborted) {
      return;
    }
    const clampedEnd = Math.min(this.blob.size, Math.max(begin, end));
    void this.blob
      .slice(begin, clampedEnd)
      .arrayBuffer()
      .then((buf) => {
        if (!this.aborted) {
          this.onDataRange(begin, new Uint8Array(buf));
        }
      })
      .catch(() => {
        // Ignora errori durante chiusura del lettore
      });
  }

  override abort(): void {
    this.aborted = true;
  }
}

interface PdfReaderViewProps {
  signedUrl?: string | null;
  localBlob?: Blob | null;
  sizeBytes?: number;
  layout: ReaderLayout;
  theme: ReaderTheme;
  zoomScale: number;
  fitMode?: PdfFitMode;
  handMode?: boolean;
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
  onZoomScaleChange?: (nextScale: number, source: 'pinch' | 'wheel' | 'double-tap') => void;
  hasActiveOverlay?: boolean;
  onDismissActiveOverlay?: () => void;
  onSelectionCapture?: (selection: {
    quote: string;
    locator: PdfHighlightLocator;
    anchorRect?: SelectionAnchorRect;
  }) => void;
  onSelectionClear?: () => void;
  onHighlightClick?: (highlight: HighlightItem, anchorRect?: SelectionAnchorRect) => void;
  snipMode?: boolean;
  activeSnip?: VisualSnipCapture | null;
  editingSnipRect?: { pageNumber: number; rect: [number, number, number, number] } | null;
  snipHintLabel?: string;
  snipAdjustHintLabel?: string;
  snipConfirmLabel?: string;
  snipRedrawLabel?: string;
  snipCancelLabel?: string;
  snipHandleResizeLabel?: (handle: string) => string;
  snipMoveBoxLabel?: string;
  onCancelSnip?: () => void;
  onSnipCapture?: (snip: VisualSnipCapture) => void;
  prevPageAria?: string;
  nextPageAria?: string;
  documentTitle?: string;
  openingLabel?: string;
  loadingPageLabelTemplate?: (page: number) => string;
  openingRecall?: ReaderRecallSnippet | null;
  revealOpeningRecall?: boolean;
  pageLabelTemplate: (page: number, total: number) => string;
  errorLabel: string;
}

const PDF_THEME_BG = {
  light: '#EFECE4',
  sepia: '#E9DFC8',
  dark: '#121417',
} as const;

export interface PdfRawTextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
  fontName?: string;
  hasEOL?: boolean;
}

export interface PdfTextStyle {
  fontFamily?: string;
  ascent?: number;
  descent?: number;
}

export interface PositionedTextSpan {
  text: string;
  left: number;
  top: number;
  fontSize: number;
  fontFamily: string;
  scaleX: number;
  scaleY: number;
  angleDeg: number;
  charStart: number;
  charEnd: number;
  isSpace?: boolean;
  lineBreakBefore?: boolean;
}

export function resolvePdfCssFontFamily(styleFontFamily?: string): string {
  const raw = (styleFontFamily ?? '').toLowerCase();
  if (raw.includes('mono') || raw.includes('courier')) {
    return 'monospace';
  }
  if (raw.includes('serif') && !raw.includes('sans')) {
    return 'Georgia, "Times New Roman", serif';
  }
  return 'sans-serif';
}

let cachedBrowserMinFontSize: number | null = null;

/**
 * Rileva una sola volta il font-size minimo forzato dalle impostazioni del browser
 * (es. Chrome «Dimensione minima carattere» 10-12 px), come fa `pdf.mjs` di PDF.js.
 */
export function getBrowserMinFontSize(): number {
  if (cachedBrowserMinFontSize !== null) {
    return cachedBrowserMinFontSize;
  }
  if (typeof document === 'undefined' || !document.body) {
    return 1;
  }
  try {
    const probe = document.createElement('span');
    probe.style.position = 'fixed';
    probe.style.left = '-9999px';
    probe.style.top = '-9999px';
    probe.style.visibility = 'hidden';
    probe.style.fontSize = '1px';
    probe.textContent = 'a';
    document.body.appendChild(probe);
    const computed = Number.parseFloat(window.getComputedStyle(probe).fontSize);
    probe.remove();
    cachedBrowserMinFontSize = Number.isFinite(computed) && computed > 1 ? computed : 1;
  } catch {
    cachedBrowserMinFontSize = 1;
  }
  return cachedBrowserMinFontSize;
}

function applyBrowserMinFontSize(
  metrics: { fontSize: number; scaleX: number; scaleY: number },
  minFontSize: number
): { fontSize: number; scaleX: number; scaleY: number } {
  if (!Number.isFinite(minFontSize) || minFontSize <= 1 || metrics.fontSize >= minFontSize) {
    return metrics;
  }
  const factor = minFontSize / Math.max(0.5, metrics.fontSize);
  return {
    fontSize: Number(minFontSize.toFixed(3)),
    scaleX: Number((metrics.scaleX / factor).toFixed(4)),
    scaleY: Number((metrics.scaleY / factor).toFixed(4)),
  };
}

/**
 * Calibra `fontSize`, `scaleX` e `scaleY` dello `<span>` trasparente PDF garantendo sempre `scaleX >= 1`
 * (salvo compensazione quando il browser impone un `minFontSize` utente superiore al font PDF).
 * In Chromium/Blink un `transform: scaleX(< 1)` lascia la box di layout (`offsetWidth`) sporgere oltre il
 * bordo destro visivo: iniziando una selezione o un doppio-clic dal margine destro si perdono gli ultimi
 * 2-7 caratteri. Scalando leggermente `fontSize` e compensando con `scaleY`, la geometria visiva resta
 * identica ma `offsetWidth <= targetW` elimina il troncamento.
 */
export function computePdfSpanMetrics(
  fontHeight: number,
  targetW: number,
  measureWidth: (fontSize: number) => number,
  minFontSize = 1
): { fontSize: number; scaleX: number; scaleY: number } {
  const safeH = Math.max(2, fontHeight);
  if (!Number.isFinite(targetW) || targetW <= 0.5) {
    return applyBrowserMinFontSize({ fontSize: safeH, scaleX: 1, scaleY: 1 }, minFontSize);
  }
  const measured = measureWidth(safeH);
  if (!Number.isFinite(measured) || measured <= 0.5) {
    return applyBrowserMinFontSize({ fontSize: safeH, scaleX: 1, scaleY: 1 }, minFontSize);
  }
  const rawRatio = Math.min(4, Math.max(0.15, targetW / measured));
  if (rawRatio >= 1) {
    return applyBrowserMinFontSize(
      {
        fontSize: safeH,
        scaleX: Number(rawRatio.toFixed(4)),
        scaleY: 1,
      },
      minFontSize
    );
  }
  const renderFontSize = Math.max(1, Number((safeH * rawRatio * 0.98).toFixed(3)));
  const measuredSmall = measureWidth(renderFontSize);
  const scaleX =
    Number.isFinite(measuredSmall) && measuredSmall > 0.5
      ? Number(Math.min(4, Math.max(1, targetW / measuredSmall)).toFixed(4))
      : 1;
  const scaleY = Number(Math.min(6, Math.max(1, safeH / renderFontSize)).toFixed(4));
  return applyBrowserMinFontSize(
    {
      fontSize: renderFontSize,
      scaleX,
      scaleY,
    },
    minFontSize
  );
}

const ATTACHED_CLOSING_PUNCT_RE = /^[.,;:!?)\]}»”’'…]+$/;
const SINGLE_UPPERCASE_CHAR_RE = /^[A-ZÀ-ÖØ-ÞА-ЯЁ]$/;

/**
 * Riconosce il font invisibile `GlyphLessFont` generato da Tesseract / `ocrmypdf` (`pdfrenderer.cpp`):
 * monospazio a larghezza fissa `0.5 em` con `/Ascent 1000` (`~1.0`) e `/Descent -1` (`~-0.00049`).
 * In `pdfrenderer.cpp` Tesseract emette `(parola + " ") Tj` (`N + 1` glifi) scalando `Tz` così che
 * `N + 1` glifi coprano l'intera bounding-box OCR della parola; `pdfjs-dist` separa/rimuove lo spazio
 * finale e riporta `item.width` pari a soli `N / (N + 1)` della parola reale, lasciando scoperto l'ultimo carattere.
 */
function isTesseractGlyphLessStyle(style?: PdfTextStyle): boolean {
  return Boolean(
    style &&
      style.fontFamily === 'monospace' &&
      typeof style.ascent === 'number' &&
      Number.isFinite(style.ascent) &&
      style.ascent >= 0.99 &&
      typeof style.descent === 'number' &&
      Number.isFinite(style.descent) &&
      Math.abs(style.descent) <= 0.005
  );
}

/**
 * Converte gli item di `page.getTextContent()` in span calibrati per il text layer DOM,
 * gestendo in modo fedele anche i PDF prodotti da `ocrmypdf`/Tesseract (parola-per-parola):
 * - ripristina la larghezza reale `(N + 1) / N` della bounding-box OCR su `GlyphLessFont` di Tesseract
 *   (senza mai invadere la parola adiacente sulla stessa riga), coprendo fino all'ultimo carattere/punto;
 * - rispetta `styles[fontName].ascent/descent` e proiezione `sin/cos` su testo ruotato/inclinato;
 * - evita il floor `8px` che gonfia i font OCR piccoli a `fit-page`, compensando l'eventuale `minFontSize` del browser;
 * - normalizza l'altezza verticale di hit-box per parole corte/punteggiatura OCR sulla stessa riga
 *   (anche con leggero deskew fino a `±5°`), così il trascinamento le aggancia fino all'ultimo carattere;
 * - ignora i falsi `item.hasEOL` emessi da PDF.js a metà di righe OCR leggermente inclinate mentre rispetta
 *   sempre gli a-capo espliciti (`str === ""` con `hasEOL: true`), eliminando i buchi bianchi tra parole;
 * - inserisce nodi spazio ponte (`isSpace`) solo su gap reali (`> 0.5px`) tra parole adiacenti sulla stessa riga
 *   (mai sopra il bordo destro della parola precedente, mai prima di punteggiatura attaccata, mai attraverso il gutter).
 */
export function buildPdfPositionedSpans(params: {
  items: ReadonlyArray<PdfRawTextItem>;
  styles?: Record<string, PdfTextStyle>;
  viewportTransform: number[];
  effectiveScale: number;
  measureWidth?: (text: string, fontSize: number, fontFamily: string) => number;
  minFontSize?: number;
}): { spans: PositionedTextSpan[]; fullPageText: string } {
  const {
    items,
    styles,
    viewportTransform,
    effectiveScale,
    measureWidth,
    minFontSize = 1,
  } = params;
  const spans: PositionedTextSpan[] = [];
  const textChunks: string[] = [];

  interface PreparedWordItem {
    str: string;
    fontHeight: number;
    fontFamily: string;
    ascent: number;
    angleRad: number;
    angleDeg: number;
    baseX: number;
    baseY: number;
    left: number;
    top: number;
    rawTargetW: number;
    ocrExtraW: number;
    isTesseractGlyphLess: boolean;
    emptyLineBreakBefore: boolean;
    itemHasEOL: boolean;
  }

  const preparedWords: PreparedWordItem[] = [];
  let pendingEmptyLineBreak = false;

  for (let itemIdx = 0; itemIdx < items.length; itemIdx++) {
    const item = items[itemIdx];
    if (!item || typeof item.str !== 'string') {
      continue;
    }
    if (item.str.trim() === '') {
      if (item.hasEOL) {
        pendingEmptyLineBreak = true;
      }
      continue;
    }

    const rawTransform =
      Array.isArray(item.transform) && item.transform.length >= 6
        ? item.transform
        : [12, 0, 0, 12, 0, 0];
    const tx = Util.transform(viewportTransform, rawTransform);
    const rawFontHeight =
      Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || Math.hypot(tx[0] ?? 0, tx[1] ?? 0) || 12;
    const fontHeight = Math.max(2, rawFontHeight);
    const style = item.fontName ? styles?.[item.fontName] : undefined;
    const fontFamily = resolvePdfCssFontFamily(style?.fontFamily);
    const isTesseractGlyphLess = isTesseractGlyphLessStyle(style);

    let ascent = 0.85;
    if (style && typeof style.ascent === 'number' && Number.isFinite(style.ascent) && style.ascent > 0) {
      if (typeof style.descent === 'number' && Number.isFinite(style.descent) && style.descent < 0) {
        ascent = Math.min(1.05, Math.max(0.55, style.ascent / (style.ascent + Math.abs(style.descent))));
      } else {
        ascent = Math.min(1.05, Math.max(0.55, style.ascent));
      }
    }

    const angleRad = Math.atan2(tx[1] ?? 0, tx[0] ?? 1);
    const angleDeg = Math.abs(angleRad) > 0.01 ? (angleRad * 180) / Math.PI : 0;
    const baseX = tx[4] ?? 0;
    const baseY = tx[5] ?? 0;
    const left = angleDeg === 0 ? baseX : baseX + fontHeight * ascent * Math.sin(angleRad);
    const top =
      angleDeg === 0 ? baseY - fontHeight * ascent : baseY - fontHeight * ascent * Math.cos(angleRad);

    const rawTargetW =
      typeof item.width === 'number' && Number.isFinite(item.width) && item.width > 0
        ? item.width * effectiveScale
        : 0;

    let ocrExtraW = 0;
    if (isTesseractGlyphLess && rawTargetW > 0.5 && item.str.length > 0) {
      const nextRaw = items[itemIdx + 1];
      if (
        nextRaw &&
        nextRaw.str === ' ' &&
        nextRaw.fontName === item.fontName &&
        Array.isArray(nextRaw.transform) &&
        nextRaw.transform.length >= 2
      ) {
        const trailingAdvPdf = 0.5 * Math.hypot(nextRaw.transform[0] ?? 0, nextRaw.transform[1] ?? 0);
        if (trailingAdvPdf > 0) {
          ocrExtraW = trailingAdvPdf * effectiveScale;
        }
      }
      if (ocrExtraW <= 0) {
        const rawCharAdv = 0.5 * Math.hypot(rawTransform[0] ?? 0, rawTransform[1] ?? 0);
        if (
          rawCharAdv > 0 &&
          typeof item.width === 'number' &&
          Math.abs(item.width - item.str.length * rawCharAdv) <= rawCharAdv * 0.08
        ) {
          ocrExtraW = rawCharAdv * effectiveScale;
        } else {
          ocrExtraW = rawTargetW / item.str.length;
        }
      }
    }

    preparedWords.push({
      str: item.str,
      fontHeight,
      fontFamily,
      ascent,
      angleRad,
      angleDeg,
      baseX,
      baseY,
      left,
      top,
      rawTargetW,
      ocrExtraW,
      isTesseractGlyphLess,
      emptyLineBreakBefore: pendingEmptyLineBreak,
      itemHasEOL: Boolean(item.hasEOL),
    });
    pendingEmptyLineBreak = false;
  }

  const wordMeta: Array<{
    spanIdx: number;
    baseX: number;
    baselineY: number;
    fontHeight: number;
    ascent: number;
    targetW: number;
    angleRad: number;
    angleDeg: number;
    lineBreakBefore: boolean;
    text: string;
    fontFamily: string;
    precedingSpaceSpanIdx: number | null;
  }> = [];
  let cursor = 0;
  let prev: {
    left: number;
    top: number;
    baseX: number;
    baselineY: number;
    width: number;
    fontHeight: number;
    angleRad: number;
    angleDeg: number;
    text: string;
    isTesseractGlyphLess: boolean;
    itemHasEOL: boolean;
  } | null = null;

  for (let idx = 0; idx < preparedWords.length; idx++) {
    const cur = preparedWords[idx]!;
    const next = preparedWords[idx + 1];

    let targetW = cur.rawTargetW + cur.ocrExtraW;
    if (cur.ocrExtraW > 0 && next && !next.emptyLineBreakBefore) {
      const nextMaxH = Math.max(cur.fontHeight, next.fontHeight);
      const nextSameAngle = Math.abs(next.angleDeg - cur.angleDeg) <= 2.5;
      const expectedNextBaseY = cur.baseY + (next.baseX - cur.baseX) * Math.tan(cur.angleRad);
      const nextSameBaseline = Math.abs(next.baseY - expectedNextBaseY) <= nextMaxH * 0.45;
      if (
        nextSameAngle &&
        nextSameBaseline &&
        next.left - (cur.left + cur.rawTargetW) >= -cur.fontHeight * 0.5 &&
        next.left - (cur.left + cur.rawTargetW) <= nextMaxH * 2.5
      ) {
        if (next.left <= cur.left + cur.rawTargetW) {
          targetW = cur.rawTargetW;
        } else {
          targetW = Math.min(targetW, Math.max(cur.rawTargetW, next.left - cur.left - 0.4));
        }
      }
    }

    const metrics =
      measureWidth && targetW > 0.5
        ? computePdfSpanMetrics(
            cur.fontHeight,
            targetW,
            (fs) => measureWidth(cur.str, fs, cur.fontFamily),
            minFontSize
          )
        : applyBrowserMinFontSize({ fontSize: cur.fontHeight, scaleX: 1, scaleY: 1 }, minFontSize);
    const measuredFallbackW = measureWidth
      ? measureWidth(cur.str, cur.fontHeight, cur.fontFamily)
      : cur.str.length * cur.fontHeight * 0.52;
    const visualWidth = targetW > 0.5 ? targetW : Math.max(1, measuredFallbackW);

    let lineBreakBefore = false;
    let precedingSpaceSpanIdx: number | null = null;
    if (prev) {
      const maxH = Math.max(prev.fontHeight, cur.fontHeight);
      const sameAngle = Math.abs(cur.angleDeg - prev.angleDeg) <= 2.5;
      const expectedBaseY = prev.baselineY + (cur.baseX - prev.baseX) * Math.tan(prev.angleRad);
      const sameBaseline = Math.abs(cur.baseY - expectedBaseY) <= maxH * 0.45;
      const gap = cur.left - (prev.left + prev.width);
      const forcedLineBreak =
        cur.emptyLineBreakBefore ||
        (prev.itemHasEOL && !prev.isTesseractGlyphLess && prev.angleDeg === 0);
      const sameColumnInline =
        !forcedLineBreak &&
        sameAngle &&
        sameBaseline &&
        gap >= -prev.fontHeight * 0.5 &&
        gap <= maxH * 2.25;
      const isAttachedClosingPunct =
        sameColumnInline && gap <= maxH * 0.25 && ATTACHED_CLOSING_PUNCT_RE.test(cur.str);
      const needsSpace =
        !isAttachedClosingPunct && !/\s$/.test(prev.text) && !/^\s/.test(cur.str);

      if (needsSpace) {
        const spaceStart = cursor;
        textChunks.push(' ');
        cursor += 1;
        const spaceEnd = cursor;
        if (sameColumnInline) {
          if (gap > 0.5) {
            const spaceW = Math.max(1, gap);
            const spaceMetrics = measureWidth
              ? computePdfSpanMetrics(
                  maxH,
                  spaceW,
                  (fs) => measureWidth(' ', fs, cur.fontFamily),
                  minFontSize
                )
              : applyBrowserMinFontSize({ fontSize: maxH, scaleX: 1, scaleY: 1 }, minFontSize);
            precedingSpaceSpanIdx = spans.length;
            spans.push({
              text: ' ',
              left: prev.left + prev.width,
              top: Math.min(prev.top, cur.top),
              fontSize: spaceMetrics.fontSize,
              fontFamily: cur.fontFamily,
              scaleX: spaceMetrics.scaleX,
              scaleY: spaceMetrics.scaleY,
              angleDeg: prev.angleDeg,
              charStart: spaceStart,
              charEnd: spaceEnd,
              isSpace: true,
            });
          }
        } else {
          lineBreakBefore = true;
        }
      } else if (!sameColumnInline) {
        lineBreakBefore = true;
      }
    }

    const start = cursor;
    textChunks.push(cur.str);
    cursor += cur.str.length;
    const end = cursor;

    const spanIdx = spans.length;
    spans.push({
      text: cur.str,
      left: cur.left,
      top: cur.top,
      fontSize: metrics.fontSize,
      fontFamily: cur.fontFamily,
      scaleX: metrics.scaleX,
      scaleY: metrics.scaleY,
      angleDeg: cur.angleDeg,
      charStart: start,
      charEnd: end,
      lineBreakBefore,
    });

    wordMeta.push({
      spanIdx,
      baseX: cur.baseX,
      baselineY: cur.baseY,
      fontHeight: cur.fontHeight,
      ascent: cur.ascent,
      targetW,
      angleRad: cur.angleRad,
      angleDeg: cur.angleDeg,
      lineBreakBefore,
      text: cur.str,
      fontFamily: cur.fontFamily,
      precedingSpaceSpanIdx,
    });

    prev = {
      left: cur.left,
      top: cur.top,
      baseX: cur.baseX,
      baselineY: cur.baseY,
      width: visualWidth,
      fontHeight: cur.fontHeight,
      angleRad: cur.angleRad,
      angleDeg: cur.angleDeg,
      text: cur.str,
      isTesseractGlyphLess: cur.isTesseractGlyphLess,
      itemHasEOL: cur.itemHasEOL,
    };
  }

  // Secondo passaggio: normalizza l'altezza verticale di hit-box per parole corte/punteggiatura OCR
  // (senza ascendenti) che condividono la stessa riga e baseline (anche con deskew fino a ±5°).
  let runStart = 0;
  while (runStart < wordMeta.length) {
    let runEnd = runStart + 1;
    while (runEnd < wordMeta.length && !wordMeta[runEnd]!.lineBreakBefore) {
      runEnd += 1;
    }

    if (runEnd - runStart >= 2) {
      const run = wordMeta.slice(runStart, runEnd);
      if (run.every((entry) => Math.abs(entry.angleDeg) <= 5)) {
        const sortedH = run.map((e) => e.fontHeight).sort((a, b) => a - b);
        const medianH = sortedH[Math.floor(sortedH.length / 2)]!;
        const normalHeights = run
          .filter(
            (e) =>
              !(
                e.fontHeight > medianH * 2.2 &&
                e.text.trim().length === 1 &&
                SINGLE_UPPERCASE_CHAR_RE.test(e.text.trim())
              )
          )
          .map((e) => e.fontHeight);
        const lineHeight = normalHeights.length > 0 ? Math.max(...normalHeights) : medianH;

        const tallEntries = run.filter((e) => e.fontHeight >= lineHeight * 0.85);
        const basePool = [...(tallEntries.length > 0 ? tallEntries : run)].sort(
          (a, b) => a.baselineY - b.baselineY
        );
        const refEntry = basePool[Math.floor(basePool.length / 2)]!;

        for (let rIdx = 0; rIdx < run.length; rIdx++) {
          const entry = run[rIdx]!;
          const expectedBaseY =
            refEntry.baselineY + (entry.baseX - refEntry.baseX) * Math.tan(refEntry.angleRad);
          if (
            entry.fontHeight < lineHeight * 0.85 &&
            Math.abs(entry.baselineY - expectedBaseY) <= lineHeight * 0.25
          ) {
            const targetSpan = spans[entry.spanIdx]!;
            const nextMetrics =
              measureWidth && entry.targetW > 0.5
                ? computePdfSpanMetrics(
                    lineHeight,
                    entry.targetW,
                    (fs) => measureWidth(entry.text, fs, entry.fontFamily),
                    minFontSize
                  )
                : applyBrowserMinFontSize(
                    {
                      fontSize: entry.fontHeight,
                      scaleX: 1,
                      scaleY: Number(
                        Math.min(6, Math.max(1, lineHeight / entry.fontHeight)).toFixed(4)
                      ),
                    },
                    minFontSize
                  );
            targetSpan.left =
              entry.angleDeg === 0
                ? entry.baseX
                : entry.baseX + lineHeight * entry.ascent * Math.sin(entry.angleRad);
            targetSpan.top =
              entry.angleDeg === 0
                ? entry.baselineY - lineHeight * entry.ascent
                : entry.baselineY - lineHeight * entry.ascent * Math.cos(entry.angleRad);
            targetSpan.fontSize = nextMetrics.fontSize;
            targetSpan.scaleX = nextMetrics.scaleX;
            targetSpan.scaleY = nextMetrics.scaleY;
          }
          if (entry.precedingSpaceSpanIdx !== null && rIdx > 0) {
            const spSpan = spans[entry.precedingSpaceSpanIdx]!;
            const prevWordSpan = spans[run[rIdx - 1]!.spanIdx]!;
            const curWordSpan = spans[entry.spanIdx]!;
            const neighborTop = Math.min(prevWordSpan.top, curWordSpan.top);
            if (spSpan.top > neighborTop) {
              spSpan.top = neighborTop;
            }
          }
        }
      }
    }

    runStart = runEnd;
  }

  return { spans, fullPageText: textChunks.join('') };
}

/**
 * Risolve l'offset carattere nel `fullPageText` anche quando `Selection` si ancora
 * sul contenitore `textLayer` in presenza di `<br>` e `.ancora-pdf-end-of-content`,
 * oppure sull'elemento `<span>` stesso (dove gli offset DOM validi sono `0` prima del testo e `1` dopo).
 */
export function resolveSpanOffsetInLayer(
  layer: HTMLElement,
  node: Node,
  offsetInNode: number,
  isEnd: boolean
): number | null {
  if (node === layer) {
    const count = layer.children.length;
    if (count === 0) {
      return null;
    }
    let idx = isEnd
      ? Math.max(0, Math.min(count - 1, offsetInNode - 1))
      : Math.max(0, Math.min(count - 1, offsetInNode));
    const step = isEnd ? -1 : 1;
    while (idx >= 0 && idx < count) {
      const child = layer.children.item(idx) as HTMLElement | null;
      if (child && child.dataset.charStart !== undefined) {
        const base = Number.parseInt(child.dataset.charStart, 10);
        const maxLen = child.textContent?.length ?? 0;
        return base + (isEnd ? maxLen : 0);
      }
      idx += step;
    }
    return null;
  }
  const el = node instanceof HTMLElement ? node : node.parentElement;
  const span = el?.closest<HTMLSpanElement>('[data-char-start]');
  if (!span) {
    return null;
  }
  const base = Number.parseInt(span.dataset.charStart ?? '0', 10);
  const maxLen = span.textContent?.length ?? 0;
  const clamped =
    node === span
      ? offsetInNode > 0
        ? maxLen
        : 0
      : Math.max(0, Math.min(maxLen, offsetInNode));
  return base + clamped;
}

const DESKTOP_SCROLLBAR_RESERVE_PX = 18;

/**
 * Calcola larghezza e altezza utili del foglio PDF a partire dal contenitore esterno NON scorrevole:
 * disaccoppia al 100% la dimensione del canvas dalla presenza/assenza delle scrollbar (elimina il loop a zoom 100%)
 * e allinea il breakpoint padding a `768px` (stesso token `sidebar` di Tailwind).
 */
export function computeStablePdfViewportBox(
  outerWidth: number,
  outerHeight: number,
  windowWidth: number
): { width: number; height: number } {
  const isSidebarPlus = windowWidth >= 768;
  const padX = isSidebarPlus ? 32 : 12;
  const padY = isSidebarPlus ? 36 : 24;
  const scrollbarReserve = isSidebarPlus ? DESKTOP_SCROLLBAR_RESERVE_PX : 0;
  return {
    width: Math.max(260, Math.floor(outerWidth) - padX - scrollbarReserve),
    height: Math.max(240, Math.floor(outerHeight) - padY),
  };
}

interface SpanTextEntry {
  span: HTMLSpanElement;
  textNode: Text;
  rect: DOMRect;
}

function collectLayerSpanEntries(layer: HTMLElement): SpanTextEntry[] {
  const entries: SpanTextEntry[] = [];
  const spans = layer.querySelectorAll<HTMLSpanElement>(
    '[data-char-start]:not([data-pdf-space="true"])'
  );
  for (const span of spans) {
    const first = span.firstChild;
    if (!first || first.nodeType !== Node.TEXT_NODE) {
      continue;
    }
    const tn = first as Text;
    if (tn.data.length === 0) {
      continue;
    }
    const rect = span.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      entries.push({ span, textNode: tn, rect });
    }
  }
  return entries;
}

function findCharOffsetInTextNode(
  textNode: Text,
  spanRect: DOMRect,
  clientX: number
): number {
  const len = textNode.data.length;
  if (len <= 0 || clientX <= spanRect.left) {
    return 0;
  }
  if (clientX >= spanRect.right) {
    return len;
  }
  const doc = textNode.ownerDocument;
  if (!doc || typeof doc.createRange !== 'function') {
    const ratio = (clientX - spanRect.left) / Math.max(1, spanRect.width);
    return Math.max(0, Math.min(len, Math.round(ratio * len)));
  }
  const probe = doc.createRange();
  let low = 0;
  let high = len;
  while (low < high) {
    const mid = (low + high) >> 1;
    try {
      probe.setStart(textNode, mid);
      probe.setEnd(textNode, Math.min(len, mid + 1));
      const r = probe.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) {
        const ratio = (clientX - spanRect.left) / Math.max(1, spanRect.width);
        return Math.max(0, Math.min(len, Math.round(ratio * len)));
      }
      const midX = r.left + r.width / 2;
      if (clientX < midX) {
        high = mid;
      } else {
        low = mid + 1;
      }
    } catch {
      break;
    }
  }
  return Math.max(0, Math.min(len, low));
}

/**
 * Estrae il run di riga nella colonna più vicina a `(clientX, clientY)` espandendo passo-passo
 * a sinistra e destra dal seed di quella colonna (gutter > `max(10, maxH * 2.35)`).
 * Evita tre difetti tipici delle scansioni a 2-3 colonne:
 * 1) che una riga sfalsata in Colonna 2/3 catturi `bestEntry` per sola prossimità Y;
 * 2) che una banda Y piatta tagli via l'ultima parola di una riga OCR leggermente inclinata;
 * 3) la fusione tra righe adiacenti o il salto attraverso il gutter tra colonne.
 */
function pickVisualLineColumnRun(
  entries: SpanTextEntry[],
  clientX: number,
  clientY: number,
  requireVerticalProximity: boolean
): SpanTextEntry[] | null {
  if (entries.length === 0) {
    return null;
  }

  let bestEntry: SpanTextEntry | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestDistY = Number.POSITIVE_INFINITY;

  for (const e of entries) {
    const centerY = (e.rect.top + e.rect.bottom) / 2;
    const distY = Math.abs(clientY - centerY);
    const distX =
      clientX < e.rect.left ? e.rect.left - clientX : clientX > e.rect.right ? clientX - e.rect.right : 0;
    const score = distY + distX * 0.06;
    if (score < bestScore) {
      bestScore = score;
      bestDistY = distY;
      bestEntry = e;
    }
  }

  if (!bestEntry) {
    return null;
  }

  if (requireVerticalProximity && bestDistY > bestEntry.rect.height * 0.85 + 6) {
    return null;
  }

  const sorted = [...entries].sort((a, b) => a.rect.left - b.rect.left);
  const seedIdx = sorted.indexOf(bestEntry);
  if (seedIdx < 0) {
    return [bestEntry];
  }

  const hasSameLineOverlap = (a: SpanTextEntry, b: SpanTextEntry): boolean => {
    const minH = Math.min(a.rect.height, b.rect.height);
    const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
    if (overlapY >= minH * 0.35) {
      return true;
    }
    const ca = (a.rect.top + a.rect.bottom) / 2;
    const cb = (b.rect.top + b.rect.bottom) / 2;
    return Math.abs(ca - cb) <= Math.max(3.5, minH * 0.55);
  };

  const rightPart: SpanTextEntry[] = [];
  let prevRight = bestEntry;
  let runRightEdge = bestEntry.rect.right;
  for (let i = seedIdx + 1; i < sorted.length; i++) {
    const cand = sorted[i]!;
    if (!hasSameLineOverlap(prevRight, cand)) {
      continue;
    }
    const maxH = Math.max(prevRight.rect.height, cand.rect.height);
    const gap = cand.rect.left - runRightEdge;
    if (gap > Math.max(10, maxH * 2.35)) {
      break;
    }
    rightPart.push(cand);
    prevRight = cand;
    runRightEdge = Math.max(runRightEdge, cand.rect.right);
  }

  const leftPart: SpanTextEntry[] = [];
  let prevLeft = bestEntry;
  let runLeftEdge = bestEntry.rect.left;
  for (let i = seedIdx - 1; i >= 0; i--) {
    const cand = sorted[i]!;
    if (!hasSameLineOverlap(prevLeft, cand)) {
      continue;
    }
    const maxH = Math.max(prevLeft.rect.height, cand.rect.height);
    const gap = runLeftEdge - cand.rect.right;
    if (gap > Math.max(10, maxH * 2.35)) {
      break;
    }
    leftPart.push(cand);
    prevLeft = cand;
    runLeftEdge = Math.min(runLeftEdge, cand.rect.left);
  }

  leftPart.reverse();
  return [...leftPart, bestEntry, ...rightPart];
}

/**
 * Quando l'utente inizia a selezionare (o fa doppio-clic + trascina) nello spazio vuoto del margine
 * destro/sinistro o tra due span sulla stessa riga, ancora il cursore esattamente alla fine/inizio
 * di quella colonna sulla riga invece di lasciare che Blink agganci una riga soprastante o un'altra colonna.
 */
export function resolveLineEdgeAnchorInLayer(
  layer: HTMLElement,
  clientX: number,
  clientY: number,
  cachedEntries?: SpanTextEntry[]
): { node: Text; offset: number } | null {
  const entries = cachedEntries ?? collectLayerSpanEntries(layer);
  const lineEntries = pickVisualLineColumnRun(entries, clientX, clientY, true);
  if (!lineEntries || lineEntries.length === 0) {
    return null;
  }

  const first = lineEntries[0]!;
  const last = lineEntries[lineEntries.length - 1]!;

  if (clientX >= last.rect.right - 2) {
    return { node: last.textNode, offset: last.textNode.data.length };
  }
  if (clientX <= first.rect.left + 2) {
    return { node: first.textNode, offset: 0 };
  }

  for (let i = 0; i < lineEntries.length - 1; i++) {
    const leftEntry = lineEntries[i]!;
    const rightEntry = lineEntries[i + 1]!;
    if (clientX >= leftEntry.rect.right - 2 && clientX <= rightEntry.rect.left + 2) {
      const distLeft = Math.abs(clientX - leftEntry.rect.right);
      const distRight = Math.abs(rightEntry.rect.left - clientX);
      return distLeft <= distRight
        ? { node: leftEntry.textNode, offset: leftEntry.textNode.data.length }
        : { node: rightEntry.textNode, offset: 0 };
    }
  }

  return null;
}

/**
 * Risolve il caret esatto durante un margin-drag senza usare `caretPositionFromPoint` / `caretRangeFromPoint`
 * (che su Blink soffrono di imprecisioni su `<span>` con `transform: scale`) e rispettando le colonne.
 */
export function resolveCaretInLayerAtPoint(
  layer: HTMLElement,
  clientX: number,
  clientY: number,
  cachedEntries?: SpanTextEntry[]
): { node: Text; offset: number } | null {
  const entries = cachedEntries ?? collectLayerSpanEntries(layer);
  const targetEntries = pickVisualLineColumnRun(entries, clientX, clientY, false);
  if (!targetEntries || targetEntries.length === 0) {
    return null;
  }

  const first = targetEntries[0]!;
  const last = targetEntries[targetEntries.length - 1]!;
  if (clientX <= first.rect.left) {
    return { node: first.textNode, offset: 0 };
  }
  if (clientX >= last.rect.right) {
    return { node: last.textNode, offset: last.textNode.data.length };
  }

  for (let i = 0; i < targetEntries.length; i++) {
    const cur = targetEntries[i]!;
    if (clientX >= cur.rect.left && clientX <= cur.rect.right) {
      return {
        node: cur.textNode,
        offset: findCharOffsetInTextNode(cur.textNode, cur.rect, clientX),
      };
    }
    const next = targetEntries[i + 1];
    if (next && clientX > cur.rect.right && clientX < next.rect.left) {
      return clientX - cur.rect.right <= next.rect.left - clientX
        ? { node: cur.textNode, offset: cur.textNode.data.length }
        : { node: next.textNode, offset: 0 };
    }
  }
  return { node: last.textNode, offset: last.textNode.data.length };
}

function toAnchorRect(r: DOMRect): SelectionAnchorRect {
  return {
    top: r.top,
    bottom: r.bottom,
    left: r.left,
    right: r.right,
    width: r.width,
    height: r.height,
  };
}

export const PdfReaderView = forwardRef<PdfReaderHandle, PdfReaderViewProps>(
  function PdfReaderView(
    {
      signedUrl,
      localBlob = null,
      sizeBytes = 0,
      layout,
      theme,
      zoomScale,
      fitMode = 'fit-width',
      handMode = false,
      initialPage,
      highlights = [],
      onLocationChange,
      onTocReady,
      onContentReady,
      onToggleChrome,
      onZoomScaleChange,
      hasActiveOverlay = false,
      onDismissActiveOverlay,
      onSelectionCapture,
      onSelectionClear,
      onHighlightClick,
      snipMode = false,
      activeSnip = null,
      editingSnipRect = null,
      snipHintLabel = 'Trascina un rettangolo sulla formula o figura da spiegare',
      snipAdjustHintLabel = 'Trascina i bordi per regolare il ritaglio, poi conferma con Invio',
      snipConfirmLabel = 'Usa nel Tutor',
      snipRedrawLabel = 'Ridisegna',
      snipCancelLabel = 'Annulla',
      snipHandleResizeLabel = (handle: string) => `Ridimensiona ritaglio (${handle})`,
      snipMoveBoxLabel = 'Sposta area ritaglio con le frecce o trascinando',
      onCancelSnip,
      onSnipCapture,
      prevPageAria = 'Pagina precedente',
      nextPageAria = 'Pagina successiva',
      documentTitle,
      openingLabel = 'Apertura del documento…',
      loadingPageLabelTemplate = (page: number) => `Caricamento pagina ${page}…`,
      openingRecall = null,
      revealOpeningRecall,
      pageLabelTemplate,
      errorLabel,
    },
    ref
  ) {
    const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
    const rangeTransportRef = useRef<S3PdfRangeTransport | null>(null);
    const signedUrlRef = useRef(signedUrl ?? '');
    signedUrlRef.current = signedUrl ?? '';
    const outerViewportRef = useRef<HTMLDivElement | null>(null);
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const mouseDownInViewportRef = useRef(false);
    const isMarginDraggingRef = useRef(false);
    const hadSelectionBeforeMarginCollapseRef = useRef(false);
    const textLayersMapRef = useRef<Map<HTMLElement, HTMLDivElement>>(new Map());
    const zoomScaleRef = useRef(zoomScale);
    zoomScaleRef.current = zoomScale;

    const resetTextLayerSelectionOverlay = useCallback((layer: HTMLElement) => {
      const endDiv = textLayersMapRef.current.get(layer);
      if (endDiv && layer.isConnected) {
        if (endDiv.parentElement !== layer || layer.lastElementChild !== endDiv) {
          layer.append(endDiv);
        }
        endDiv.style.width = '';
        endDiv.style.height = '';
      }
      layer.classList.remove('ancora-pdf-selecting');
    }, []);

    const resetAllTextLayerSelectionOverlays = useCallback(() => {
      for (const [layer, endDiv] of textLayersMapRef.current) {
        if (layer.isConnected) {
          if (endDiv.parentElement !== layer || layer.lastElementChild !== endDiv) {
            layer.append(endDiv);
          }
          endDiv.style.width = '';
          endDiv.style.height = '';
        }
        layer.classList.remove('ancora-pdf-selecting');
      }
    }, []);

    const registerTextLayer = useCallback((layer: HTMLElement, endDiv: HTMLDivElement) => {
      textLayersMapRef.current.set(layer, endDiv);
    }, []);

    const unregisterTextLayer = useCallback((layer: HTMLElement) => {
      textLayersMapRef.current.delete(layer);
    }, []);

    const [viewportBox, setViewportBox] = useState<{ width: number; height: number }>(() => {
      const winW = typeof window !== 'undefined' ? window.innerWidth : 800;
      const winH = typeof window !== 'undefined' ? window.innerHeight - 140 : 640;
      return computeStablePdfViewportBox(winW, winH, winW);
    });

    const [numPages, setNumPages] = useState(0);
    const [currentPage, setCurrentPage] = useState(() => Math.max(1, initialPage));
    const currentPageRef = useRef(currentPage);
    currentPageRef.current = currentPage;
    const [firstPageRendered, setFirstPageRendered] = useState(false);
    const [renderedPages, setRenderedPages] = useState<ReadonlySet<number>>(() => new Set());
    const [showPageLoadingPill, setShowPageLoadingPill] = useState(false);
    const [internalRevealRecall, setInternalRevealRecall] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [spacePanActive, setSpacePanActive] = useState(false);
    const [isHandDragging, setIsHandDragging] = useState(false);
    const [livePinch, setLivePinch] = useState<{
      ratio: number;
      originX: number;
      originY: number;
      deltaX: number;
      deltaY: number;
    } | null>(null);
    const [zoomCommitTick, setZoomCommitTick] = useState(0);
    const [primarySheetWidth, setPrimarySheetWidth] = useState(0);
    const [containerMetrics, setContainerMetrics] = useState<{
      offsetWidth: number;
      clientWidth: number;
    }>({ offsetWidth: 0, clientWidth: 0 });
    const [swipeTransitionActive, setSwipeTransitionActive] = useState(false);

    const prevLayoutRef = useRef<ReaderLayout>(layout);
    const initialScrolledSyncedRef = useRef(false);
    const wheelCooldownUntilRef = useRef(0);
    const edgePauseTimeRef = useRef(0);
    const pinchOriginRef = useRef<{ originX: number; originY: number }>({
      originX: 0,
      originY: 0,
    });
    const pinchSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const prevSwipeOffsetRef = useRef(0);
    const handDragRef = useRef<{
      active: boolean;
      startX: number;
      startY: number;
      startScrollLeft: number;
      startScrollTop: number;
    }>({ active: false, startX: 0, startY: 0, startScrollLeft: 0, startScrollTop: 0 });
    const pendingFocalScrollRef = useRef<{
      pageNumber: number;
      relX: number;
      relY: number;
      viewportOffsetX: number;
      viewportOffsetY: number;
    } | null>(null);

    const docSourceKey = useMemo(() => {
      if (localBlob) {
        return `local-blob:${localBlob.size}:${localBlob.type}`;
      }
      const url = signedUrl ?? '';
      return url.split('?')[0] || url;
    }, [localBlob, signedUrl]);
    const effectiveHandMode = handMode || spacePanActive;
    const isZoomed = zoomScale > 1.03;

    // Rinnovo URL firmato in-place
    useEffect(() => {
      if (signedUrl) {
        rangeTransportRef.current?.updateUrl(signedUrl);
      }
    }, [signedUrl]);

    // Spazio tenuto premuto abilita temporaneamente lo Strumento Mano su PDF zoomato/desktop
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.code !== 'Space' || e.repeat) {
          return;
        }
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
          return;
        }
        if (zoomScaleRef.current > 1.03) {
          e.preventDefault();
          setSpacePanActive(true);
        }
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.code === 'Space') {
          setSpacePanActive(false);
          handDragRef.current.active = false;
          setIsHandDragging(false);
        }
      };
      const onBlur = () => {
        setSpacePanActive(false);
        handDragRef.current.active = false;
        setIsHandDragging(false);
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
      };
    }, []);

    // Caricamento PDF via Range Request da 64 KB (NF-21, NF-26) o da Blob locale (F-141, Invariante 6)
    useEffect(() => {
      let cancelled = false;
      setLoadError(null);
      setFirstPageRendered(false);
      setRenderedPages(new Set());
      setShowPageLoadingPill(false);
      initialScrolledSyncedRef.current = false;

      let activeRangeTransport: PDFDataRangeTransport | undefined;
      let loadingTask: ReturnType<typeof getDocument> | null = null;

      const startLoading = async () => {
        if (localBlob) {
          rangeTransportRef.current = null;
          if (localBlob.size > RANGE_CHUNK_SIZE * 2) {
            const blobTransport = new LocalBlobPdfRangeTransport(localBlob);
            activeRangeTransport = blobTransport;
            loadingTask = getDocument({
              range: blobTransport,
              length: localBlob.size,
              rangeChunkSize: RANGE_CHUNK_SIZE,
              disableAutoFetch: true,
              disableStream: true,
            });
          } else {
            const buf = await localBlob.arrayBuffer();
            if (cancelled) {
              return;
            }
            loadingTask = getDocument({
              data: new Uint8Array(buf),
            });
          }
        } else {
          const activeUrl = signedUrlRef.current;
          const s3Transport =
            sizeBytes > RANGE_CHUNK_SIZE * 2
              ? new S3PdfRangeTransport(sizeBytes, activeUrl)
              : undefined;
          rangeTransportRef.current = s3Transport ?? null;
          activeRangeTransport = s3Transport;

          loadingTask = getDocument(
            s3Transport
              ? {
                  range: s3Transport,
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
        }

        const pdfDoc = await loadingTask.promise;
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
      };

      void startLoading().catch(() => {
        if (!cancelled) {
          setLoadError(errorLabel);
        }
      });

      return () => {
        cancelled = true;
        activeRangeTransport?.abort();
        if (rangeTransportRef.current === activeRangeTransport) {
          rangeTransportRef.current = null;
        }
        if (loadingTask) {
          void loadingTask.destroy();
        }
        const prev = pdfDocRef.current;
        pdfDocRef.current = null;
        if (prev) {
          void prev.destroy();
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docSourceKey, localBlob, sizeBytes]);

    // Emette posizione pagina e percentuale verso il componente padre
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

    // Allinea lo scorrimento passando da Impaginato a Scorrimento o all'apertura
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

    // Tracking affidabile della pagina corrente in Scorrimento continuo a qualsiasi zoom (rAF throttled)
    useEffect(() => {
      if (layout !== 'scrolled' || numPages <= 1) {
        return;
      }
      const container = scrollContainerRef.current;
      if (!container) {
        return;
      }
      let rafId = 0;
      const updateVisiblePage = () => {
        rafId = 0;
        const cRect = container.getBoundingClientRect();
        if (cRect.height <= 0) {
          return;
        }
        const anchorY = cRect.top + cRect.height * 0.38;
        const pageEls = container.querySelectorAll<HTMLElement>('[data-pdf-page]');
        let bestPage = -1;
        let bestDist = Number.POSITIVE_INFINITY;

        for (const el of pageEls) {
          const r = el.getBoundingClientRect();
          if (r.bottom < cRect.top - 100 || r.top > cRect.bottom + 100) {
            continue;
          }
          const containsAnchor = r.top <= anchorY && r.bottom >= anchorY;
          const dist = containsAnchor ? 0 : Math.min(Math.abs(r.top - anchorY), Math.abs(r.bottom - anchorY));
          if (dist < bestDist) {
            bestDist = dist;
            const p = Number.parseInt(el.dataset.pdfPage ?? '0', 10);
            if (p >= 1) {
              bestPage = p;
            }
          }
          if (dist === 0) {
            break;
          }
        }
        if (bestPage >= 1) {
          setCurrentPage((prev) => (prev === bestPage ? prev : bestPage));
        }
      };

      const onScroll = () => {
        if (!rafId) {
          rafId = requestAnimationFrame(updateVisiblePage);
        }
      };

      container.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        container.removeEventListener('scroll', onScroll);
        if (rafId) {
          cancelAnimationFrame(rafId);
        }
      };
    }, [layout, numPages]);

    const goToPage = useCallback(
      (target: number) => {
        if (numPages <= 0) {
          return;
        }
        const clamped = Math.min(Math.max(1, Math.round(target)), numPages);
        const jumpDistance = Math.abs(clamped - currentPageRef.current);
        setCurrentPage(clamped);
        if (layout === 'scrolled') {
          scrollPageIntoView(clamped, jumpDistance > 2 ? 'auto' : 'smooth');
        } else if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
          scrollContainerRef.current.scrollLeft = 0;
        }
      },
      [numPages, layout, scrollPageIntoView]
    );

    const nextPage = useCallback(() => {
      setCurrentPage((p) => {
        const next = Math.min(Math.max(1, numPages), p + 1);
        if (next !== p) {
          if (layout === 'scrolled') {
            requestAnimationFrame(() => scrollPageIntoView(next, 'smooth'));
          } else if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = 0;
            scrollContainerRef.current.scrollLeft = 0;
          }
        }
        return next;
      });
    }, [layout, numPages, scrollPageIntoView]);

    const prevPage = useCallback(() => {
      setCurrentPage((p) => {
        const prev = Math.max(1, p - 1);
        if (prev !== p) {
          if (layout === 'scrolled') {
            requestAnimationFrame(() => scrollPageIntoView(prev, 'smooth'));
          } else if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = 0;
            scrollContainerRef.current.scrollLeft = 0;
          }
        }
        return prev;
      });
    }, [layout, scrollPageIntoView]);

    // Ancora focale normalizzata sul foglio PDF (invariante sotto centramento, padding e trasformazione pinch)
    const capturePageFocalAnchor = useCallback(
      (focalX: number, focalY: number) => {
        const container = scrollContainerRef.current;
        if (!container) {
          return;
        }
        const pageEl =
          container.querySelector<HTMLElement>(`[data-pdf-page="${currentPage}"]`) ??
          container.querySelector<HTMLElement>('[data-pdf-page]');
        if (!pageEl) {
          return;
        }
        const cRect = container.getBoundingClientRect();
        const pRect = pageEl.getBoundingClientRect();
        if (pRect.width <= 0 || pRect.height <= 0) {
          return;
        }
        pendingFocalScrollRef.current = {
          pageNumber: currentPage,
          relX: Math.min(1, Math.max(0, (focalX - pRect.left) / pRect.width)),
          relY: Math.min(1, Math.max(0, (focalY - pRect.top) / pRect.height)),
          viewportOffsetX: focalX - cRect.left,
          viewportOffsetY: focalY - cRect.top,
        };
      },
      [currentPage]
    );

    // Compensa scrollLeft/scrollTop dopo il commit dello zoom (pinch / doppio-tap / Ctrl+rotella)
    const scheduleFocalZoom = useCallback(
      (nextScale: number, focalX: number, focalY: number, source: 'pinch' | 'wheel' | 'double-tap') => {
        const clamped = Math.min(3.5, Math.max(0.5, Number(nextScale.toFixed(2))));
        const prevScale = zoomScaleRef.current;
        if (Math.abs(clamped - prevScale) > 0.005) {
          capturePageFocalAnchor(focalX, focalY);
        }
        onZoomScaleChange?.(clamped, source);
      },
      [capturePageFocalAnchor, onZoomScaleChange]
    );

    // Applica lo scroll focale in modo sincrono prima del paint dopo commit del nuovo canvas (zero flash/rimbalzo)
    useLayoutEffect(() => {
      const pending = pendingFocalScrollRef.current;
      const container = scrollContainerRef.current;
      if (!pending || !container || livePinch) {
        return;
      }
      const pageEl =
        container.querySelector<HTMLElement>(`[data-pdf-page="${pending.pageNumber}"]`) ??
        container.querySelector<HTMLElement>('[data-pdf-page]');
      if (!pageEl) {
        pendingFocalScrollRef.current = null;
        return;
      }
      const cRect = container.getBoundingClientRect();
      const pRect = pageEl.getBoundingClientRect();
      if (pRect.width <= 0 || pRect.height <= 0) {
        return;
      }
      pendingFocalScrollRef.current = null;
      const pageContentLeft = pRect.left - cRect.left + container.scrollLeft;
      const pageContentTop = pRect.top - cRect.top + container.scrollTop;
      const targetX = pageContentLeft + pending.relX * pRect.width - pending.viewportOffsetX;
      const targetY = pageContentTop + pending.relY * pRect.height - pending.viewportOffsetY;
      container.scrollLeft = Math.max(0, Math.round(targetX));
      container.scrollTop = Math.max(0, Math.round(targetY));
    }, [livePinch, zoomCommitTick]);

    // Unico ResizeObserver sul contenitore esterno NON scorrevole:
    // impedisce qualsiasi ciclo di retroazione con la comparsa/scomparsa delle scrollbar a zoom 100%
    useEffect(() => {
      const outer = outerViewportRef.current;
      if (!outer) {
        return;
      }
      const updateFromOuter = (w: number, h: number) => {
        if (w <= 0 || h <= 0) {
          return;
        }
        const winW = typeof window !== 'undefined' ? window.innerWidth : w;
        const next = computeStablePdfViewportBox(w, h, winW);
        setViewportBox((prev) =>
          Math.abs(prev.width - next.width) >= 4 || Math.abs(prev.height - next.height) >= 8
            ? next
            : prev
        );
      };

      updateFromOuter(outer.clientWidth, outer.clientHeight);

      if (typeof ResizeObserver === 'undefined') {
        const onWinResize = () => updateFromOuter(outer.clientWidth, outer.clientHeight);
        window.addEventListener('resize', onWinResize);
        return () => window.removeEventListener('resize', onWinResize);
      }

      let resizeTimer: ReturnType<typeof setTimeout> | null = null;
      const observer = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width <= 0 || rect.height <= 0) {
          return;
        }
        if (resizeTimer) {
          clearTimeout(resizeTimer);
        }
        resizeTimer = setTimeout(() => {
          updateFromOuter(rect.width, rect.height);
        }, 140);
      });
      observer.observe(outer);
      return () => {
        if (resizeTimer) {
          clearTimeout(resizeTimer);
        }
        observer.disconnect();
      };
    }, []);

    // Coordinatore globale PDF.js per `.ancora-pdf-end-of-content` dinamico + snap su whitespace/endOfContent:
    // - sopra gli `<span>` resta attivo al 100% il trascinamento nativo (multi-pagina, auto-scroll, Shift+clic, focus);
    // - quando il cursore durante il drag supera l'ultima parola entrando su `.ancora-pdf-end-of-content` (`user-select: none`)
    //   o sul margine laterale del foglio, Blink congelerebbe la selezione 1-6 caratteri prima della fine:
    //   qui estendiamo in modo chirurgico via `sel.extend()` con cache per-drag (zero reflow per frame) rispettando le colonne.
    useEffect(() => {
      let isPointerDown = false;
      let prevRange: Range | null = null;
      let isFirefox: boolean | undefined;
      const cachedEntriesByLayer = new Map<HTMLElement, SpanTextEntry[]>();
      const nativeDrag = { active: false, startX: 0, startY: 0 };

      const syncSelectionGroupOpacity = () => {
        const layersMap = textLayersMapRef.current;
        const selection = document.getSelection();
        const hasVisibleRange = Boolean(selection && !selection.isCollapsed && selection.rangeCount > 0);
        for (const layer of layersMap.keys()) {
          if (!hasVisibleRange || !selection) {
            layer.classList.remove('ancora-pdf-has-selection');
            continue;
          }
          let active = false;
          for (let i = 0; i < selection.rangeCount; i++) {
            const r = selection.getRangeAt(i);
            const intersects =
              typeof r.intersectsNode === 'function'
                ? r.intersectsNode(layer)
                : layer.contains(r.commonAncestorContainer) ||
                  r.commonAncestorContainer.contains(layer);
            if (intersects) {
              active = true;
              break;
            }
          }
          layer.classList.toggle('ancora-pdf-has-selection', active);
        }
      };

      const resetAll = () => {
        isPointerDown = false;
        mouseDownInViewportRef.current = false;
        nativeDrag.active = false;
        cachedEntriesByLayer.clear();
        prevRange = null;
        resetAllTextLayerSelectionOverlays();
        syncSelectionGroupOpacity();
      };

      const onPointerDown = () => {
        isPointerDown = true;
      };
      const onMouseDown = (ev: globalThis.MouseEvent) => {
        if (ev.button !== 0) {
          return;
        }
        isPointerDown = true;
        cachedEntriesByLayer.clear();
        if (ev.target instanceof Node) {
          for (const layer of textLayersMapRef.current.keys()) {
            if (layer.contains(ev.target)) {
              nativeDrag.active = true;
              nativeDrag.startX = ev.clientX;
              nativeDrag.startY = ev.clientY;
              break;
            }
          }
        }
      };
      const onScrollInvalidateCache = () => {
        if (cachedEntriesByLayer.size > 0) {
          cachedEntriesByLayer.clear();
        }
      };
      const onMouseMove = (ev: globalThis.MouseEvent) => {
        const layersMap = textLayersMapRef.current;
        if (
          !nativeDrag.active ||
          isMarginDraggingRef.current ||
          (ev.buttons & 1) === 0 ||
          layersMap.size === 0
        ) {
          return;
        }
        if (Math.hypot(ev.clientX - nativeDrag.startX, ev.clientY - nativeDrag.startY) < 4) {
          return;
        }
        if (
          ev.target instanceof Element &&
          ev.target.closest('[data-char-start]') !== null
        ) {
          return;
        }

        let targetLayer: HTMLElement | null = null;
        if (ev.target instanceof Element) {
          const closestLayer = ev.target.closest<HTMLElement>('.ancora-pdf-text-layer');
          if (closestLayer && layersMap.has(closestLayer)) {
            targetLayer = closestLayer;
          }
        }
        if (
          !targetLayer &&
          ev.target instanceof Node &&
          scrollContainerRef.current?.contains(ev.target)
        ) {
          for (const layer of layersMap.keys()) {
            const lr = layer.getBoundingClientRect();
            if (
              lr.width > 0 &&
              lr.height > 0 &&
              ev.clientY >= lr.top &&
              ev.clientY <= lr.bottom &&
              (ev.clientX < lr.left || ev.clientX > lr.right)
            ) {
              targetLayer = layer;
              break;
            }
          }
        }
        if (!targetLayer) {
          return;
        }

        const sel = window.getSelection();
        if (!sel || !sel.anchorNode || typeof sel.extend !== 'function') {
          return;
        }
        let anchorInPdf = false;
        for (const layer of layersMap.keys()) {
          if (layer.contains(sel.anchorNode)) {
            anchorInPdf = true;
            break;
          }
        }
        if (!anchorInPdf) {
          return;
        }

        let entries = cachedEntriesByLayer.get(targetLayer);
        if (!entries) {
          entries = collectLayerSpanEntries(targetLayer);
          cachedEntriesByLayer.set(targetLayer, entries);
        }
        const focus = resolveCaretInLayerAtPoint(targetLayer, ev.clientX, ev.clientY, entries);
        if (!focus) {
          return;
        }
        if (sel.focusNode === focus.node && sel.focusOffset === focus.offset) {
          return;
        }
        try {
          sel.extend(focus.node, focus.offset);
        } catch {
          // Ignora se il nodo è stato smontato durante un cambio zoom/pagina
        }
      };
      const onKeyUp = () => {
        if (!isPointerDown) {
          prevRange = null;
          resetAllTextLayerSelectionOverlays();
        }
      };

      const onSelectionChange = () => {
        const layersMap = textLayersMapRef.current;
        if (layersMap.size === 0) {
          return;
        }
        const selection = document.getSelection();
        if (!selection || selection.rangeCount === 0) {
          prevRange = null;
          resetAllTextLayerSelectionOverlays();
          for (const layer of layersMap.keys()) {
            layer.classList.remove('ancora-pdf-has-selection');
          }
          return;
        }

        const activeLayers = new Set<HTMLElement>();
        for (let i = 0; i < selection.rangeCount; i++) {
          const r = selection.getRangeAt(i);
          for (const layer of layersMap.keys()) {
            if (activeLayers.has(layer)) {
              continue;
            }
            const intersects =
              typeof r.intersectsNode === 'function'
                ? r.intersectsNode(layer)
                : layer.contains(r.commonAncestorContainer) ||
                  r.commonAncestorContainer.contains(layer);
            if (intersects) {
              activeLayers.add(layer);
            }
          }
        }

        const hasNonCollapsedSelection = !selection.isCollapsed;
        for (const [layer, endDiv] of layersMap) {
          if (activeLayers.has(layer)) {
            layer.classList.add('ancora-pdf-selecting');
            layer.classList.toggle('ancora-pdf-has-selection', hasNonCollapsedSelection || isPointerDown);
          } else {
            if (
              layer.isConnected &&
              (endDiv.parentElement !== layer || layer.lastElementChild !== endDiv)
            ) {
              layer.append(endDiv);
            }
            endDiv.style.width = '';
            endDiv.style.height = '';
            layer.classList.remove('ancora-pdf-selecting');
            layer.classList.remove('ancora-pdf-has-selection');
          }
        }

        if (activeLayers.size === 0 || isMarginDraggingRef.current) {
          prevRange = null;
          return;
        }

        if (isFirefox === undefined) {
          const firstEnd = layersMap.values().next().value;
          if (firstEnd) {
            try {
              isFirefox =
                window.getComputedStyle(firstEnd).getPropertyValue('-moz-user-select') === 'none';
            } catch {
              isFirefox = false;
            }
          }
        }
        if (isFirefox) {
          return;
        }

        const range = selection.getRangeAt(0);
        let modifyStart = false;
        if (prevRange) {
          try {
            modifyStart =
              range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
              range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0;
          } catch {
            modifyStart = false;
          }
        }

        let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
        if (anchor && anchor.nodeType === Node.TEXT_NODE) {
          anchor = anchor.parentNode;
        }
        const anchorEl = anchor instanceof Element ? anchor : null;
        const parentTextLayer = anchorEl?.parentElement?.closest<HTMLElement>(
          '.ancora-pdf-text-layer'
        );
        if (parentTextLayer && anchorEl && anchorEl.parentElement === parentTextLayer) {
          const endDiv = layersMap.get(parentTextLayer);
          if (endDiv && anchorEl !== endDiv) {
            if (parentTextLayer.clientWidth > 0 && parentTextLayer.clientHeight > 0) {
              endDiv.style.width = `${parentTextLayer.clientWidth}px`;
              endDiv.style.height = `${parentTextLayer.clientHeight}px`;
            }
            parentTextLayer.insertBefore(endDiv, modifyStart ? anchorEl : anchorEl.nextSibling);
          }
        }

        try {
          prevRange = range.cloneRange();
        } catch {
          prevRange = null;
        }
      };

      const onDragStart = (ev: DragEvent) => {
        if (ev.defaultPrevented) {
          return;
        }
        resetAll();
      };

      const scrollEl = scrollContainerRef.current;
      scrollEl?.addEventListener('scroll', onScrollInvalidateCache, { passive: true });
      document.addEventListener('pointerdown', onPointerDown);
      document.addEventListener('mousedown', onMouseDown);
      window.addEventListener('mousemove', onMouseMove);
      document.addEventListener('pointerup', resetAll);
      document.addEventListener('mouseup', resetAll);
      document.addEventListener('pointercancel', resetAll);
      document.addEventListener('dragstart', onDragStart);
      document.addEventListener('dragend', resetAll);
      document.addEventListener('keyup', onKeyUp);
      document.addEventListener('selectionchange', onSelectionChange);
      window.addEventListener('blur', resetAll);
      return () => {
        mouseDownInViewportRef.current = false;
        cachedEntriesByLayer.clear();
        scrollEl?.removeEventListener('scroll', onScrollInvalidateCache);
        document.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('pointerup', resetAll);
        document.removeEventListener('mouseup', resetAll);
        document.removeEventListener('pointercancel', resetAll);
        document.removeEventListener('dragstart', onDragStart);
        document.removeEventListener('dragend', resetAll);
        document.removeEventListener('keyup', onKeyUp);
        document.removeEventListener('selectionchange', onSelectionChange);
        window.removeEventListener('blur', resetAll);
      };
    }, [resetAllTextLayerSelectionOverlays]);

    // Misura offsetWidth/clientWidth del viewport PDF (inclusa eventuale scrollbar verticale Windows) per posizionare le frecce desktop
    const measureContainerMetrics = useCallback(() => {
      const el = scrollContainerRef.current;
      if (!el) {
        return;
      }
      const offsetWidth = el.offsetWidth;
      const clientWidth = el.clientWidth;
      setContainerMetrics((prev) =>
        prev.offsetWidth === offsetWidth && prev.clientWidth === clientWidth
          ? prev
          : { offsetWidth, clientWidth }
      );
    }, []);

    useEffect(() => {
      const el = scrollContainerRef.current;
      if (!el) {
        return;
      }
      measureContainerMetrics();
      if (typeof ResizeObserver === 'undefined') {
        window.addEventListener('resize', measureContainerMetrics);
        return () => window.removeEventListener('resize', measureContainerMetrics);
      }
      const observer = new ResizeObserver(() => measureContainerMetrics());
      observer.observe(el);
      return () => observer.disconnect();
    }, [measureContainerMetrics]);

    useLayoutEffect(() => {
      measureContainerMetrics();
    }, [currentPage, fitMode, layout, measureContainerMetrics, primarySheetWidth, zoomScale]);

    useEffect(() => {
      return () => {
        if (pinchSafetyTimerRef.current) {
          clearTimeout(pinchSafetyTimerRef.current);
          pinchSafetyTimerRef.current = null;
        }
      };
    }, []);

    // Gestione rotella mouse / trackpad: Ctrl/Cmd+rotella = zoom centrato; in paginated = cambio pagina stile Calibre
    useEffect(() => {
      const container = scrollContainerRef.current;
      if (!container) {
        return;
      }
      const onWheel = (e: WheelEvent) => {
        if (snipMode) {
          return;
        }
        if (e.ctrlKey || e.metaKey) {
          if (!onZoomScaleChange) {
            return;
          }
          e.preventDefault();
          const factor = Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0028);
          scheduleFocalZoom(zoomScaleRef.current * factor, e.clientX, e.clientY, 'wheel');
          return;
        }

        if (layout !== 'paginated' || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
          return;
        }
        const now = Date.now();
        if (now < wheelCooldownUntilRef.current) {
          return;
        }
        const hasVerticalOverflow = container.scrollHeight > container.clientHeight + 6;
        const atTop = container.scrollTop <= 2;
        const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 2;

        if (!hasVerticalOverflow) {
          if (Math.abs(e.deltaY) >= 24) {
            e.preventDefault();
            wheelCooldownUntilRef.current = now + 340;
            if (e.deltaY > 0) {
              nextPage();
            } else {
              prevPage();
            }
          }
          return;
        }

        if ((e.deltaY > 0 && atBottom) || (e.deltaY < 0 && atTop)) {
          if (edgePauseTimeRef.current === 0) {
            edgePauseTimeRef.current = now;
            return;
          }
          if (now - edgePauseTimeRef.current >= 220 && Math.abs(e.deltaY) >= 30) {
            e.preventDefault();
            edgePauseTimeRef.current = 0;
            wheelCooldownUntilRef.current = now + 380;
            if (e.deltaY > 0) {
              nextPage();
            } else {
              prevPage();
            }
          }
        } else {
          edgePauseTimeRef.current = 0;
        }
      };

      container.addEventListener('wheel', onWheel, { passive: false });
      return () => container.removeEventListener('wheel', onWheel);
    }, [layout, nextPage, onZoomScaleChange, prevPage, scheduleFocalZoom, snipMode]);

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
      const layer = container.querySelector(`[data-testid="pdf-text-layer-${currentPage}"]`);
      return (layer?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }, [currentPage]);

    const captureSeqRef = useRef(0);

    const captureSnipArea = useCallback(
      async (
        pageNumber: number,
        rect: [number, number, number, number]
      ): Promise<VisualSnipCapture | null> => {
        const seq = ++captureSeqRef.current;
        const clampedRect = clampNormalizedRect(rect);
        const safePage = Math.max(1, pageNumber);
        const imageDataUrl = await renderPdfRegionToDataUrl(
          pdfDocRef.current,
          scrollContainerRef.current,
          safePage,
          clampedRect,
          MAX_SNIP_OUTPUT_SIDE_PX,
          TARGET_SNIP_RENDER_SCALE
        );
        if (seq !== captureSeqRef.current) {
          return null;
        }
        const textLayer = scrollContainerRef.current?.querySelector(
          `[data-testid="pdf-text-layer-${safePage}"]`
        );
        const rawPageText = (textLayer?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const pageContextText = rawPageText
          ? `[p. ${safePage}] ${rawPageText.slice(0, 2600)}`
          : `[p. ${safePage}]`;
        return {
          id: `snip-${safePage}-${Date.now()}`,
          imageDataUrl,
          pageNumber: safePage,
          citation: `[p. ${safePage}]`,
          pageContextText,
          rect: clampedRect,
        };
      },
      []
    );

    const captureCurrentPageImage = useCallback(async (): Promise<VisualSnipCapture | null> => {
      const seq = ++captureSeqRef.current;
      const safePage = Math.max(1, currentPageRef.current);
      const imageDataUrl = await renderPdfRegionToDataUrl(
        pdfDocRef.current,
        scrollContainerRef.current,
        safePage,
        [0, 0, 1, 1],
        MAX_FULL_PAGE_OUTPUT_SIDE_PX,
        TARGET_FULL_PAGE_RENDER_SCALE
      );
      if (seq !== captureSeqRef.current) {
        return null;
      }
      return {
        id: `page-vision-${safePage}-${Date.now()}`,
        imageDataUrl,
        pageNumber: safePage,
        citation: `[p. ${safePage}]`,
        pageContextText: `[p. ${safePage}]`,
        rect: [0, 0, 1, 1],
        isFullPageAutoVision: true,
      };
    }, []);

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
        captureCurrentPageImage,
        captureSnipArea,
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
        captureCurrentPageImage,
        captureSnipArea,
      ]
    );

    const onContentReadyRef = useRef(onContentReady);
    onContentReadyRef.current = onContentReady;

    const handleFirstPageRendered = useCallback(() => {
      if (pinchSafetyTimerRef.current) {
        clearTimeout(pinchSafetyTimerRef.current);
        pinchSafetyTimerRef.current = null;
      }
      setFirstPageRendered(true);
      setLivePinch(null);
      setZoomCommitTick((n) => n + 1);
      onContentReadyRef.current?.();
    }, []);

    const handlePageRenderChange = useCallback(
      (pageNum: number, ready: boolean) => {
        setRenderedPages((prev) => {
          if (layout === 'paginated') {
            if (ready) {
              return prev.size === 1 && prev.has(pageNum) ? prev : new Set([pageNum]);
            }
            return prev.size === 0 ? prev : new Set();
          }
          if (ready) {
            if (prev.has(pageNum)) {
              return prev;
            }
            const next = new Set(prev);
            next.add(pageNum);
            return next;
          }
          if (!prev.has(pageNum)) {
            return prev;
          }
          const next = new Set(prev);
          next.delete(pageNum);
          return next;
        });
      },
      [layout]
    );

    useEffect(() => {
      setRenderedPages(new Set());
      setShowPageLoadingPill(false);
    }, [layout]);

    // Mostra la pillola minimale solo se il salto pagina supera 180 ms (zero sfarfallio sui cambi rapidi)
    const isCurrentPageRendered = renderedPages.has(currentPage);
    useEffect(() => {
      if (!firstPageRendered || loadError || isCurrentPageRendered) {
        setShowPageLoadingPill(false);
        return;
      }
      const timer = setTimeout(() => {
        setShowPageLoadingPill(true);
      }, 180);
      return () => clearTimeout(timer);
    }, [currentPage, firstPageRendered, isCurrentPageRendered, loadError]);

    // Fallback timer 200 ms quando revealOpeningRecall non è pilotato dal componente padre
    useEffect(() => {
      if (revealOpeningRecall !== undefined || firstPageRendered || loadError || !openingRecall) {
        setInternalRevealRecall(false);
        return;
      }
      const timer = setTimeout(() => {
        setInternalRevealRecall(true);
      }, 200);
      return () => clearTimeout(timer);
    }, [docSourceKey, firstPageRendered, loadError, openingRecall, revealOpeningRecall]);

    const handlePrimarySheetLayout = useCallback((width: number) => {
      setPrimarySheetWidth((prev) => (prev === width ? prev : width));
    }, []);

    const hasActiveOverlayRef = useRef(hasActiveOverlay);
    hasActiveOverlayRef.current = hasActiveOverlay;
    const onDismissActiveOverlayRef = useRef(onDismissActiveOverlay);
    onDismissActiveOverlayRef.current = onDismissActiveOverlay;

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

    // Hit-test geometrico sugli highlight PDF (così cliccare una frase evidenziata sotto al text layer funziona sempre!)
    const hitTestHighlightAtPoint = useCallback(
      (clientX: number, clientY: number): boolean => {
        if (!onHighlightClick || !scrollContainerRef.current) {
          return false;
        }
        const boxes = scrollContainerRef.current.querySelectorAll<HTMLElement>('[data-highlight-id]');
        for (const box of boxes) {
          const r = box.getBoundingClientRect();
          if (
            r.width > 0 &&
            r.height > 0 &&
            clientX >= r.left - 2 &&
            clientX <= r.right + 2 &&
            clientY >= r.top - 2 &&
            clientY <= r.bottom + 2
          ) {
            const hlId = box.dataset.highlightId;
            const found = highlights.find((h) => h.id === hlId);
            if (found) {
              onHighlightClick(found, toAnchorRect(r));
              return true;
            }
          }
        }
        return false;
      },
      [highlights, onHighlightClick]
    );

    const hasNativeSelection = useCallback(() => {
      const sel = window.getSelection();
      return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
    }, []);

    const hasHorizontalOverflow = useCallback(() => {
      const el = scrollContainerRef.current;
      return Boolean(el && el.scrollWidth > el.clientWidth + 4);
    }, []);

    // Motore unificato gesture mobile: pinch 2-stadi GPU, doppio-tap zoom, swipe pagina pulito, tap chrome
    const { swipeOffsetPx, isPinching, wasRecentTouch } = useReaderGestures({
      targetRef: scrollContainerRef,
      enabled: !snipMode,
      layout,
      isZoomed,
      hasHorizontalOverflow,
      hasActiveOverlay,
      hasSelection: hasNativeSelection,
      onDismissOverlay: () => {
        window.getSelection()?.removeAllRanges();
        onDismissActiveOverlayRef.current?.();
      },
      onNextPage: nextPage,
      onPrevPage: prevPage,
      onToggleChrome,
      onDoubleTap: onZoomScaleChange
        ? ({ clientX, clientY }) => {
            const targetScale = zoomScaleRef.current > 1.12 ? 1 : 1.85;
            scheduleFocalZoom(targetScale, clientX, clientY, 'double-tap');
          }
        : undefined,
      onPinchStart: onZoomScaleChange
        ? ({ focalX, focalY }) => {
            if (pinchSafetyTimerRef.current) {
              clearTimeout(pinchSafetyTimerRef.current);
              pinchSafetyTimerRef.current = null;
            }
            const container = scrollContainerRef.current;
            const rect = container?.getBoundingClientRect();
            pinchOriginRef.current = {
              originX: rect ? focalX - rect.left + (container?.scrollLeft ?? 0) : focalX,
              originY: rect ? focalY - rect.top + (container?.scrollTop ?? 0) : focalY,
            };
          }
        : undefined,
      onPinchMove: onZoomScaleChange
        ? ({ ratio, deltaX, deltaY }) => {
            const current = Math.max(0.1, zoomScaleRef.current);
            const clampedRatio = Math.min(3.5 / current, Math.max(0.5 / current, ratio));
            setLivePinch({
              ratio: clampedRatio,
              originX: pinchOriginRef.current.originX,
              originY: pinchOriginRef.current.originY,
              deltaX,
              deltaY,
            });
          }
        : undefined,
      onPinchEnd: onZoomScaleChange
        ? ({ ratio, focalX, focalY, deltaX, deltaY }) => {
            const current = Math.max(0.1, zoomScaleRef.current);
            const nextScale = Math.min(3.5, Math.max(0.5, Number((current * ratio).toFixed(2))));
            if (Math.abs(nextScale - current) < 0.02) {
              setLivePinch(null);
              return;
            }
            capturePageFocalAnchor(focalX, focalY);
            // Mantiene il preview GPU esattamente alla scala target finché pdf.js non committa il nuovo canvas (zero snap-back!)
            setLivePinch({
              ratio: nextScale / current,
              originX: pinchOriginRef.current.originX,
              originY: pinchOriginRef.current.originY,
              deltaX,
              deltaY,
            });
            if (pinchSafetyTimerRef.current) {
              clearTimeout(pinchSafetyTimerRef.current);
            }
            pinchSafetyTimerRef.current = setTimeout(() => {
              pinchSafetyTimerRef.current = null;
              setLivePinch(null);
              setZoomCommitTick((n) => n + 1);
            }, 700);
            onZoomScaleChange(nextScale, 'pinch');
          }
        : undefined,
      onTapHitTest: ({ clientX, clientY }) => hitTestHighlightAtPoint(clientX, clientY),
    });

    // Attiva la transizione di ritorno elastico SOLO quando rientra uno swipe annullato (mai durante/dopo pinch!)
    useEffect(() => {
      const hadSwipe = prevSwipeOffsetRef.current !== 0;
      prevSwipeOffsetRef.current = swipeOffsetPx;
      if (swipeOffsetPx === 0 && hadSwipe && !livePinch) {
        setSwipeTransitionActive(true);
        const t = setTimeout(() => setSwipeTransitionActive(false), 160);
        return () => clearTimeout(t);
      }
      if (swipeOffsetPx !== 0 || livePinch) {
        setSwipeTransitionActive(false);
      }
      return undefined;
    }, [livePinch, swipeOffsetPx]);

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
      if (e.button === 0) {
        mouseDownInViewportRef.current = true;
      }
      const container = scrollContainerRef.current;
      // Pan mano con Space+drag, toggle Mano oppure clic tasto centrale mouse
      if (container && (effectiveHandMode || e.button === 1)) {
        e.preventDefault();
        handDragRef.current = {
          active: true,
          startX: e.clientX,
          startY: e.clientY,
          startScrollLeft: container.scrollLeft,
          startScrollTop: container.scrollTop,
        };
        setIsHandDragging(true);
        return;
      }
      const hadBeforeMarginCollapse = hadSelectionBeforeMarginCollapseRef.current;
      hadSelectionBeforeMarginCollapseRef.current = false;
      pointerDownRef.current = {
        x: e.clientX,
        y: e.clientY,
        hadOverlayOrSelection: Boolean(
          hasActiveOverlayRef.current || hadBeforeMarginCollapse || hasNativeSelection()
        ),
      };
    };

    const handleSurfaceMouseMove = (e: MouseEvent<HTMLDivElement>) => {
      const drag = handDragRef.current;
      const container = scrollContainerRef.current;
      if (!drag.active || !container) {
        return;
      }
      e.preventDefault();
      container.scrollLeft = drag.startScrollLeft - (e.clientX - drag.startX);
      container.scrollTop = drag.startScrollTop - (e.clientY - drag.startY);
    };

    const stopHandDrag = () => {
      if (handDragRef.current.active) {
        handDragRef.current.active = false;
        setIsHandDragging(false);
      }
    };

    const handleSurfaceClick = (e: MouseEvent<HTMLDivElement>) => {
      if (wasRecentTouch() || effectiveHandMode) {
        return;
      }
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
      if (target?.dataset.highlightId || target?.closest('a, button')) {
        return;
      }
      if (hasNativeSelection()) {
        cancelPendingSingleClick();
        return;
      }
      // Hit-test su highlight esistente (anche se cliccato sopra il text layer trasparente)
      if (hitTestHighlightAtPoint(e.clientX, e.clientY)) {
        cancelPendingSingleClick();
        return;
      }
      // Regola «1° clic pulisce, 2° clic agisce»
      if (pointerDownRef.current.hadOverlayOrSelection || hasActiveOverlayRef.current) {
        cancelPendingSingleClick();
        window.getSelection()?.removeAllRanges();
        onDismissActiveOverlayRef.current?.();
        return;
      }

      // Su Desktop (>= 1024 px): il clic sul foglio NON nasconde le barre a sorpresa né gira pagina ai bordi!
      if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
        return;
      }

      // Su mobile/tablet senza touch event (es. puntatore / click emulato): toggle chrome o bordi solo in paginated non zoomato
      const clickedOnTextSpan = Boolean(target?.closest('[data-char-start]'));
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
      const action: 'prev' | 'next' | 'chrome' =
        layout === 'paginated' && !isZoomed && !clickedOnTextSpan && ratio <= 0.14
          ? 'prev'
          : layout === 'paginated' && !isZoomed && !clickedOnTextSpan && ratio >= 0.86
            ? 'next'
            : 'chrome';

      cancelPendingSingleClick();
      singleClickTimerRef.current = setTimeout(() => {
        singleClickTimerRef.current = null;
        if (hasNativeSelection() || hasActiveOverlayRef.current) {
          return;
        }
        if (action === 'prev') {
          prevPage();
        } else if (action === 'next') {
          nextPage();
        } else {
          onToggleChrome();
        }
      }, 220);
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
        ? Array.from({ length: numPages }, (_v, idx) => idx + 1)
        : [];

    const stageTransform = livePinch
      ? `translate3d(${livePinch.deltaX}px, ${livePinch.deltaY}px, 0) scale(${livePinch.ratio})`
      : swipeOffsetPx !== 0
        ? `translateX(${swipeOffsetPx}px)`
        : undefined;

    // Posizionamento geometrico delle frecce desktop: almeno 28 px di aria dai pannelli laterali (+ scrollbar Windows),
    // e ancorate a 16 px dal foglio PDF quando c'è scrivania libera ai lati (mai incollate al pannello adiacente!)
    const scrollbarW = Math.max(0, containerMetrics.offsetWidth - containerMetrics.clientWidth);
    const effectiveClientW = containerMetrics.clientWidth || containerMetrics.offsetWidth;
    const idealSheetInset =
      effectiveClientW > 0 && primarySheetWidth > 0
        ? Math.round((effectiveClientW - primarySheetWidth) / 2 - 16 - 44)
        : 28;
    const edgePrevLeftPx =
      effectiveClientW > 0
        ? Math.max(28, Math.min(idealSheetInset, Math.max(28, effectiveClientW - 44 - 28)))
        : 28;
    const edgeNextRightPx = edgePrevLeftPx + scrollbarW;

    return (
      <div
        ref={outerViewportRef}
        data-testid="pdf-reader-outer"
        className="relative w-full h-full flex-grow min-h-0 flex flex-col overflow-hidden group/pdf"
      >
        <div
          ref={scrollContainerRef}
          role="region"
          aria-label={numPages > 0 ? pageLabelTemplate(currentPage, numPages) : 'PDF'}
          tabIndex={0}
          data-testid="pdf-reader-viewport"
          data-first-page-ready={firstPageRendered ? 'true' : 'false'}
          data-fit-mode={fitMode}
          onMouseDown={handleSurfaceMouseDown}
          onMouseMove={handleSurfaceMouseMove}
          onMouseUp={stopHandDrag}
          onMouseLeave={stopHandDrag}
          onClick={handleSurfaceClick}
          onDoubleClick={cancelPendingSingleClick}
          className={`block w-full h-full flex-grow min-h-0 overflow-auto overscroll-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-ink ${
            effectiveHandMode
              ? isHandDragging
                ? 'cursor-grabbing select-none'
                : 'cursor-grab select-none'
              : ''
          }`}
          style={{
            backgroundColor: PDF_THEME_BG[theme],
            touchAction: isPinching || snipMode ? 'none' : 'pan-x pan-y',
            scrollbarGutter: 'stable',
          }}
        >
          {/* w-max + min-w-full dentro blocco overflow-auto: centra quando entra nel viewport e NON taglia MAI il bordo sinistro a zoom > 100%! */}
          <div
            data-testid="pdf-reader-stage"
            className="w-max min-w-full min-h-full box-border flex flex-col items-center gap-4 py-2.5 px-1.5 sidebar:py-4 sidebar:px-4 will-change-transform"
            style={{
              transform: stageTransform,
              transformOrigin: livePinch
                ? `${livePinch.originX}px ${livePinch.originY}px`
                : '0 0',
              transition: swipeTransitionActive ? 'transform 140ms ease-out' : 'none',
            }}
          >
            {layout === 'paginated' && numPages > 0 ? (
              <PdfPageSurface
                key="paginated-surface"
                pdfDoc={pdfDocRef.current}
                pageNumber={currentPage}
                zoomScale={zoomScale}
                fitMode={fitMode}
                theme={theme}
                handMode={effectiveHandMode}
                viewportWidth={viewportBox.width}
                viewportHeight={viewportBox.height}
                isPrimaryCanvas
                eagerLoad
                isPageLoadingSlow={showPageLoadingPill}
                containerRef={scrollContainerRef}
                mouseDownInViewportRef={mouseDownInViewportRef}
                isMarginDraggingRef={isMarginDraggingRef}
                hadSelectionBeforeMarginCollapseRef={hadSelectionBeforeMarginCollapseRef}
                registerTextLayer={registerTextLayer}
                unregisterTextLayer={unregisterTextLayer}
                resetTextLayerSelectionOverlay={resetTextLayerSelectionOverlay}
                pageHighlights={highlightsByPage.get(currentPage) ?? EMPTY_HIGHLIGHTS}
                activeSnipRect={
                  !snipMode &&
                  activeSnip &&
                  !activeSnip.isFullPageAutoVision &&
                  activeSnip.pageNumber === currentPage &&
                  activeSnip.rect
                    ? activeSnip.rect
                    : null
                }
                onFirstRendered={handleFirstPageRendered}
                onPageRenderChange={handlePageRenderChange}
                onLayoutMetrics={handlePrimarySheetLayout}
                onSelectionCapture={onSelectionCapture}
                onSelectionClear={onSelectionClear}
                onHighlightClick={onHighlightClick}
              />
            ) : (
              visibleScrollPages.map((pageNumber) => (
                <PdfPageSurface
                  key={`scroll-${pageNumber}`}
                  pdfDoc={pdfDocRef.current}
                  pageNumber={pageNumber}
                  zoomScale={zoomScale}
                  fitMode={fitMode}
                  theme={theme}
                  handMode={effectiveHandMode}
                  viewportWidth={viewportBox.width}
                  viewportHeight={viewportBox.height}
                  isPrimaryCanvas={pageNumber === currentPage}
                  eagerLoad={Math.abs(pageNumber - currentPage) <= 1}
                  containerRef={scrollContainerRef}
                  mouseDownInViewportRef={mouseDownInViewportRef}
                  isMarginDraggingRef={isMarginDraggingRef}
                  hadSelectionBeforeMarginCollapseRef={hadSelectionBeforeMarginCollapseRef}
                  registerTextLayer={registerTextLayer}
                  unregisterTextLayer={unregisterTextLayer}
                  resetTextLayerSelectionOverlay={resetTextLayerSelectionOverlay}
                  pageHighlights={highlightsByPage.get(pageNumber) ?? EMPTY_HIGHLIGHTS}
                  activeSnipRect={
                    !snipMode &&
                    activeSnip &&
                    !activeSnip.isFullPageAutoVision &&
                    activeSnip.pageNumber === pageNumber &&
                    activeSnip.rect
                      ? activeSnip.rect
                      : null
                  }
                  onFirstRendered={
                    pageNumber === currentPage ? handleFirstPageRendered : undefined
                  }
                  onPageRenderChange={handlePageRenderChange}
                  onLayoutMetrics={
                    pageNumber === currentPage ? handlePrimarySheetLayout : undefined
                  }
                  onSelectionCapture={onSelectionCapture}
                  onSelectionClear={onSelectionClear}
                  onHighlightClick={onHighlightClick}
                />
              ))
            )}
          </div>
        </div>

        {/* Scheletro foglio di apertura (0 ms) + Ancora di memoria passiva (oltre 200 ms) sopra il viewport montato */}
        {!firstPageRendered && (
          <div
            className="absolute inset-0 z-10 flex items-center justify-center p-4 pointer-events-none"
            style={{ backgroundColor: PDF_THEME_BG[theme] }}
          >
            <ReaderOpeningSheet
              theme={theme}
              title={documentTitle}
              openingLabel={openingLabel}
              recall={openingRecall}
              revealRecall={revealOpeningRecall ?? internalRevealRecall}
            />
          </div>
        )}

        {/* Pillola minimale solo su salti pagina lenti (> 180 ms) a libro già aperto */}
        {firstPageRendered && showPageLoadingPill && !snipMode && (
          <ReaderPageLoadingPill theme={theme} label={loadingPageLabelTemplate(currentPage)} />
        )}

        {/* Frecce laterali discrete su desktop in modalità Impaginato: ancorate al foglio e sempre ben distanziate dai pannelli laterali */}
        {layout === 'paginated' && numPages > 1 && !snipMode && (
          <>
            {currentPage > 1 && (
              <button
                type="button"
                data-testid="pdf-edge-prev"
                aria-label={prevPageAria}
                onClick={prevPage}
                style={{ left: `${edgePrevLeftPx}px` }}
                className="hidden sidebar:inline-flex items-center justify-center min-w-touch min-h-touch w-11 h-11 rounded-full border border-border bg-surface/90 backdrop-blur-sm text-text shadow-raised cursor-pointer absolute top-1/2 -translate-y-1/2 z-10 opacity-50 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              >
                <ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
            {currentPage < numPages && (
              <button
                type="button"
                data-testid="pdf-edge-next"
                aria-label={nextPageAria}
                onClick={nextPage}
                style={{ right: `${edgeNextRightPx}px` }}
                className="hidden sidebar:inline-flex items-center justify-center min-w-touch min-h-touch w-11 h-11 rounded-full border border-border bg-surface/90 backdrop-blur-sm text-text shadow-raised cursor-pointer absolute top-1/2 -translate-y-1/2 z-10 opacity-50 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              >
                <ChevronRight size={22} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </>
        )}

        {snipMode && (
          <PdfSnippingOverlay
            scrollContainerRef={scrollContainerRef}
            fallbackPage={currentPage}
            initialSnipRect={editingSnipRect}
            hintLabel={snipHintLabel}
            adjustHintLabel={snipAdjustHintLabel}
            confirmLabel={snipConfirmLabel}
            redrawLabel={snipRedrawLabel}
            cancelLabel={snipCancelLabel}
            handleResizeLabel={snipHandleResizeLabel}
            moveBoxLabel={snipMoveBoxLabel}
            onCancel={onCancelSnip}
            onCapture={onSnipCapture}
            onRenderSnipArea={captureSnipArea}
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
  fitMode,
  theme,
  handMode,
  viewportWidth,
  viewportHeight,
  isPrimaryCanvas,
  eagerLoad,
  isPageLoadingSlow = false,
  containerRef,
  mouseDownInViewportRef,
  isMarginDraggingRef,
  hadSelectionBeforeMarginCollapseRef,
  registerTextLayer,
  unregisterTextLayer,
  resetTextLayerSelectionOverlay,
  pageHighlights,
  activeSnipRect = null,
  onFirstRendered,
  onPageRenderChange,
  onLayoutMetrics,
  onSelectionCapture,
  onSelectionClear,
  onHighlightClick,
}: {
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
  zoomScale: number;
  fitMode: PdfFitMode;
  theme: ReaderTheme;
  handMode: boolean;
  viewportWidth: number;
  viewportHeight: number;
  isPrimaryCanvas: boolean;
  eagerLoad: boolean;
  isPageLoadingSlow?: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  mouseDownInViewportRef: React.RefObject<boolean>;
  isMarginDraggingRef: React.MutableRefObject<boolean>;
  hadSelectionBeforeMarginCollapseRef: React.MutableRefObject<boolean>;
  registerTextLayer: (layer: HTMLElement, endDiv: HTMLDivElement) => void;
  unregisterTextLayer: (layer: HTMLElement) => void;
  resetTextLayerSelectionOverlay: (layer: HTMLElement) => void;
  pageHighlights: HighlightItem[];
  activeSnipRect?: [number, number, number, number] | null;
  onFirstRendered?: () => void;
  onPageRenderChange?: (pageNumber: number, ready: boolean) => void;
  onLayoutMetrics?: (width: number, height: number) => void;
  onSelectionCapture?: (selection: {
    quote: string;
    locator: PdfHighlightLocator;
    anchorRect?: SelectionAnchorRect;
  }) => void;
  onSelectionClear?: () => void;
  onHighlightClick?: (highlight: HighlightItem, anchorRect?: SelectionAnchorRect) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const hadOwnSelectionRef = useRef(false);
  const dragStartedInLayerRef = useRef(false);
  const clearSelectionDebounceRef = useRef<(() => void) | null>(null);
  const marginDragRef = useRef<{
    active: boolean;
    anchorNode: Text | null;
    anchorOffset: number;
    startX: number;
    startY: number;
    moved: boolean;
    entries: SpanTextEntry[] | null;
  }>({
    active: false,
    anchorNode: null,
    anchorOffset: 0,
    startX: 0,
    startY: 0,
    moved: false,
    entries: null,
  });

  const [inView, setInView] = useState(false);
  const [cssSize, setCssSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [textSpans, setTextSpans] = useState<PositionedTextSpan[]>([]);
  const [fullPageText, setFullPageText] = useState('');
  const [reconstructedRects, setReconstructedRects] = useState<
    Record<string, NormalizedRect[]>
  >({});

  const shouldRenderSurface = eagerLoad || inView;

  // Virtualizzazione a scorrimento continuo su libri anche da 1.000+ pagine:
  // monta il <canvas> entro 900px dal viewport e lo rilascia fuori vista mantenendo le dimensioni
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined' || eagerLoad) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setInView(entry.isIntersecting);
        }
      },
      {
        root: containerRef.current,
        rootMargin: '900px 0px',
        threshold: 0,
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef, eagerLoad]);

  // Rendering canvas double-buffered (zero-flash) + estrazione testo calibrato (OCR-ready)
  useEffect(() => {
    if (!shouldRenderSurface) {
      onPageRenderChange?.(pageNumber, false);
      return;
    }
    if (!pdfDoc || !canvasRef.current) {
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
        const unscaledViewport = page.getViewport({ scale: 1 });
        const fitWidthScale = Math.min(2.2, viewportWidth / Math.max(1, unscaledViewport.width));
        const fitPageScale = Math.min(
          fitWidthScale,
          viewportHeight / Math.max(1, unscaledViewport.height)
        );
        const baseScale = fitMode === 'fit-page' ? fitPageScale : fitWidthScale;
        const effectiveScale = baseScale * zoomScale;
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
            onLayoutMetrics?.(cssW, cssH);
            onPageRenderChange?.(pageNumber, true);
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
          onLayoutMetrics?.(cssW, cssH);
          if (visibleCtx) {
            renderTask = page.render({ canvasContext: visibleCtx, viewport: renderViewport });
            await renderTask.promise;
            if (!cancelled) {
              onPageRenderChange?.(pageNumber, true);
              onFirstRendered?.();
            }
          }
        }

        const textContent = await page.getTextContent();
        if (cancelled) {
          return;
        }

        const measureCtx = getTextMeasureContext();
        const textStyles = (
          textContent as { styles?: Record<string, PdfTextStyle> }
        ).styles;
        const { spans, fullPageText: builtText } = buildPdfPositionedSpans({
          items: textContent.items as ReadonlyArray<PdfRawTextItem>,
          styles: textStyles,
          viewportTransform: cssViewport.transform,
          effectiveScale,
          minFontSize: getBrowserMinFontSize(),
          measureWidth: measureCtx
            ? (txt, fs, ff) => {
                measureCtx.font = `${fs}px ${ff}`;
                return measureCtx.measureText(txt).width;
              }
            : undefined,
        });

        setTextSpans(spans);
        setFullPageText(builtText);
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
    fitMode,
    viewportWidth,
    viewportHeight,
    onFirstRendered,
    onPageRenderChange,
    onLayoutMetrics,
  ]);

  // F-31: ricostruisce le coordinate delle sottolineature dal W3C TextQuoteSelector a ogni zoom/apertura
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
        if (!startNode && resolved.start < sEnd) {
          startNode = textNode;
          startOffset = Math.max(0, Math.min(sp.textContent?.length ?? 0, resolved.start - sStart));
        }
        if (resolved.end > sStart) {
          endNode = textNode;
          endOffset = Math.max(0, Math.min(sp.textContent?.length ?? 0, resolved.end - sStart));
        }
      }

      if (startNode && endNode) {
        try {
          const domRange = document.createRange();
          domRange.setStart(startNode, startOffset);
          domRange.setEnd(endNode, endOffset);
          const rects = extractMergedRangeClientRects(domRange, { mode: 'pdf' }).map(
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
      if (hadOwnSelectionRef.current) {
        const toolbarEl = document.querySelector('[data-testid="selection-toolbar"]');
        if (
          toolbarEl &&
          ((document.activeElement instanceof Node && toolbarEl.contains(document.activeElement)) ||
            toolbarEl.querySelector('form'))
        ) {
          return;
        }
        hadOwnSelectionRef.current = false;
        onSelectionClear?.();
      }
      return;
    }
    const range = sel.getRangeAt(0);
    const layer = textLayerRef.current;
    if (!layer.contains(range.commonAncestorContainer)) {
      return;
    }

    let startIdx = resolveSpanOffsetInLayer(layer, range.startContainer, range.startOffset, false);
    let endIdx = resolveSpanOffsetInLayer(layer, range.endContainer, range.endOffset, true);
    const rawText = sel.toString().replace(/\s+/g, ' ').trim();
    if (!rawText) {
      return;
    }

    if (startIdx !== null && endIdx !== null && endIdx > startIdx) {
      while (startIdx < endIdx && /\s/.test(fullPageText[startIdx] ?? '')) {
        startIdx += 1;
      }
      while (endIdx > startIdx && /\s/.test(fullPageText[endIdx - 1] ?? '')) {
        endIdx -= 1;
      }
    }

    const layerRect = layer.getBoundingClientRect();
    const normRects: NormalizedRect[] =
      layerRect.width > 0 && layerRect.height > 0
        ? extractMergedRangeClientRects(range, { mode: 'pdf' }).map((r) => [
            Number(((r.left - layerRect.left) / layerRect.width).toFixed(5)),
            Number(((r.top - layerRect.top) / layerRect.height).toFixed(5)),
            Number((r.width / layerRect.width).toFixed(5)),
            Number((r.height / layerRect.height).toFixed(5)),
          ])
        : [];

    const rawRangeRect =
      typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
    const anchorRect =
      rawRangeRect && (rawRangeRect.width > 0 || rawRangeRect.height > 0)
        ? toAnchorRect(rawRangeRect)
        : undefined;

    let selector;
    if (startIdx !== null && endIdx !== null && endIdx > startIdx) {
      selector = buildTextQuoteSelector(fullPageText, startIdx, endIdx);
    } else {
      const fallbackIdx = fullPageText.indexOf(rawText);
      selector =
        fallbackIdx >= 0
          ? buildTextQuoteSelector(fullPageText, fallbackIdx, fallbackIdx + rawText.length)
          : { prefix: '', exact: rawText, suffix: '' };
    }

    hadOwnSelectionRef.current = true;
    onSelectionCapture({
      quote: selector.exact.trim() || rawText,
      locator: {
        kind: 'pdf',
        page: pageNumber,
        quote: selector,
        rects: normRects,
      },
      anchorRect,
    });
  }, [fullPageText, onSelectionCapture, onSelectionClear, pageNumber]);

  // Gestione imperativa di `.ancora-pdf-end-of-content` fuori da JSX:
  // consente al coordinatore globale di spostarlo con `insertBefore` senza mai confliggere con React.
  useLayoutEffect(() => {
    const layer = textLayerRef.current;
    if (!shouldRenderSurface || cssSize.width <= 0 || handMode || !layer) {
      return;
    }
    const endDiv = document.createElement('div');
    endDiv.className = 'ancora-pdf-end-of-content';
    endDiv.setAttribute('aria-hidden', 'true');
    layer.append(endDiv);
    registerTextLayer(layer, endDiv);
    return () => {
      unregisterTextLayer(layer);
      endDiv.remove();
      layer.classList.remove('ancora-pdf-selecting');
      layer.classList.remove('ancora-pdf-has-selection');
    };
  }, [
    shouldRenderSurface,
    cssSize.width,
    handMode,
    textSpans,
    registerTextLayer,
    unregisterTextLayer,
  ]);

  // Cattura anche rilascio fuori dal foglio (window mouseup) + selectionchange (doppio clic, Shift+frecce, maniglie mobile)
  useEffect(() => {
    if (!shouldRenderSurface || !fullPageText || handMode) {
      return;
    }
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const clearDebounce = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
    };
    clearSelectionDebounceRef.current = clearDebounce;

    const resetMarginDragState = () => {
      marginDragRef.current.active = false;
      marginDragRef.current.anchorNode = null;
      marginDragRef.current.moved = false;
      marginDragRef.current.entries = null;
      isMarginDraggingRef.current = false;
    };

    const isPointerDragging = () =>
      marginDragRef.current.active ||
      dragStartedInLayerRef.current ||
      Boolean(mouseDownInViewportRef.current);

    const onSelectionChange = () => {
      if (isPointerDragging()) {
        clearDebounce();
        return;
      }
      clearDebounce();
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (!isPointerDragging()) {
          capturePdfSelection();
        }
      }, 150);
    };

    const onContainerScroll = () => {
      if (marginDragRef.current.active) {
        marginDragRef.current.entries = null;
      }
    };

    const onWindowMouseMove = (ev: globalThis.MouseEvent) => {
      const drag = marginDragRef.current;
      if (!drag.active || !drag.anchorNode) {
        return;
      }
      const layer = textLayerRef.current;
      if (!layer) {
        resetMarginDragState();
        return;
      }
      if (!drag.moved) {
        if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < 3) {
          return;
        }
        drag.moved = true;
      }
      if (!drag.entries) {
        drag.entries = collectLayerSpanEntries(layer);
      }
      const focus = resolveCaretInLayerAtPoint(layer, ev.clientX, ev.clientY, drag.entries);
      if (!focus) {
        return;
      }
      const sel = window.getSelection();
      if (!sel) {
        return;
      }
      try {
        if (typeof sel.setBaseAndExtent === 'function') {
          sel.setBaseAndExtent(drag.anchorNode, drag.anchorOffset, focus.node, focus.offset);
        } else {
          sel.collapse(drag.anchorNode, drag.anchorOffset);
          sel.extend(focus.node, focus.offset);
        }
      } catch {
        // Ignora se lo span è stato smontato durante un cambio zoom/pagina
      }
    };

    const onWindowMouseUp = (ev: globalThis.MouseEvent) => {
      const layer = textLayerRef.current;
      if (layer) {
        resetTextLayerSelectionOverlay(layer);
      }
      const wasMarginDrag = marginDragRef.current.active;
      const marginMoved = marginDragRef.current.moved;
      resetMarginDragState();

      const startedHere = dragStartedInLayerRef.current;
      dragStartedInLayerRef.current = false;
      if (!startedHere && !wasMarginDrag) {
        return;
      }
      if (!layer) {
        return;
      }
      // Se mouseup è già avvenuto dentro textLayer lo gestisce l'onMouseUp diretto (immediato)
      if (ev.target instanceof Node && layer.contains(ev.target)) {
        return;
      }
      if (!wasMarginDrag || marginMoved) {
        capturePdfSelection();
      }
    };

    const onResetDragFlags = () => {
      clearDebounce();
      if (textLayerRef.current) {
        resetTextLayerSelectionOverlay(textLayerRef.current);
      }
      resetMarginDragState();
      dragStartedInLayerRef.current = false;
    };

    const onDragStartReset = (ev: Event) => {
      if (ev.defaultPrevented) {
        return;
      }
      onResetDragFlags();
    };

    const scrollEl = containerRef.current;
    scrollEl?.addEventListener('scroll', onContainerScroll, { passive: true });
    document.addEventListener('selectionchange', onSelectionChange);
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);
    window.addEventListener('pointercancel', onResetDragFlags);
    document.addEventListener('dragstart', onDragStartReset);
    document.addEventListener('dragend', onResetDragFlags);
    window.addEventListener('blur', onResetDragFlags);
    return () => {
      clearDebounce();
      if (clearSelectionDebounceRef.current === clearDebounce) {
        clearSelectionDebounceRef.current = null;
      }
      if (textLayerRef.current) {
        resetTextLayerSelectionOverlay(textLayerRef.current);
      }
      resetMarginDragState();
      dragStartedInLayerRef.current = false;
      scrollEl?.removeEventListener('scroll', onContainerScroll);
      document.removeEventListener('selectionchange', onSelectionChange);
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onWindowMouseUp);
      window.removeEventListener('pointercancel', onResetDragFlags);
      document.removeEventListener('dragstart', onDragStartReset);
      document.removeEventListener('dragend', onResetDragFlags);
      window.removeEventListener('blur', onResetDragFlags);
    };
  }, [
    capturePdfSelection,
    containerRef,
    fullPageText,
    handMode,
    isMarginDraggingRef,
    mouseDownInViewportRef,
    resetTextLayerSelectionOverlay,
    shouldRenderSurface,
  ]);

  const isDark = theme === 'dark';
  const fallbackWidth = Math.min(viewportWidth, 760);
  const fallbackHeight = Math.max(420, Math.round(fallbackWidth * 1.38));

  return (
    <div
      ref={wrapperRef}
      data-pdf-page={pageNumber}
      className={`relative inline-block shadow-card rounded-xs ${isDark ? 'bg-[#181B1F]' : 'bg-white'}`}
      style={
        cssSize.width > 0
          ? { width: `${cssSize.width}px`, height: `${cssSize.height}px` }
          : { width: `${fallbackWidth}px`, height: `${fallbackHeight}px` }
      }
    >
      {cssSize.width <= 0 && (
        <div
          aria-hidden="true"
          className="absolute inset-0 p-8 flex flex-col gap-3 pointer-events-none"
        >
          <div
            className="h-4 w-2/5 rounded-sm animate-pulse"
            style={{ backgroundColor: isDark ? '#252A31' : '#EBE6DC' }}
          />
          <div
            className="h-3 w-full rounded-sm animate-pulse mt-3"
            style={{ backgroundColor: isDark ? '#252A31' : '#EBE6DC' }}
          />
          <div
            className="h-3 w-11/12 rounded-sm animate-pulse"
            style={{ backgroundColor: isDark ? '#252A31' : '#EBE6DC' }}
          />
          <div
            className="h-3 w-4/5 rounded-sm animate-pulse"
            style={{ backgroundColor: isDark ? '#252A31' : '#EBE6DC' }}
          />
        </div>
      )}

      {shouldRenderSurface && (
        <>
          <canvas
            ref={canvasRef}
            data-testid={isPrimaryCanvas ? 'pdf-page-canvas' : undefined}
            className={`block rounded-xs transition-opacity duration-150 ${
              isDark ? 'invert hue-rotate-180' : ''
            } ${isPageLoadingSlow ? 'opacity-65' : 'opacity-100'}`}
          />

          {/* Layer sottolineature PDF ancorate al testo con opacità di gruppo uniforme (F-31) */}
          {cssSize.width > 0 && (
            <div
              data-testid={`pdf-highlight-layer-${pageNumber}`}
              className="absolute inset-0 pointer-events-none"
            >
              {pageHighlights.map((hl) => {
                if (hl.locator.kind !== 'pdf') {
                  return null;
                }
                const activeRects = reconstructedRects[hl.id] ?? hl.locator.rects ?? [];
                if (activeRects.length === 0) {
                  return null;
                }
                const swatch = HIGHLIGHT_SWATCHES[hl.color] ?? HIGHLIGHT_SWATCHES.yellow;
                const groupAlpha = isDark ? swatch.darkAlpha : swatch.lightAlpha;
                const lastRect = activeRects[activeRects.length - 1]!;

                return (
                  <Fragment key={hl.id}>
                    <div
                      data-highlight-group={hl.id}
                      style={{
                        position: 'absolute',
                        inset: 0,
                        pointerEvents: 'none',
                        opacity: groupAlpha,
                        mixBlendMode: isDark ? 'normal' : 'multiply',
                      }}
                    >
                      {activeRects.map((nr, idx) => (
                        <div
                          key={`${hl.id}-${idx}`}
                          data-highlight-id={hl.id}
                          data-highlight-color={hl.color}
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            if (r.width > 0) {
                              onHighlightClick?.(hl, toAnchorRect(r));
                            } else {
                              onHighlightClick?.(hl);
                            }
                          }}
                          style={{
                            position: 'absolute',
                            left: `${nr[0] * 100}%`,
                            top: `${nr[1] * 100}%`,
                            width: `${nr[2] * 100}%`,
                            height: `${nr[3] * 100}%`,
                            backgroundColor: swatch.solid,
                            borderRadius: '2px',
                            pointerEvents: 'auto',
                            cursor: 'pointer',
                          }}
                        />
                      ))}
                    </div>
                    {hl.note && (
                      <span
                        data-highlight-note-dot={hl.id}
                        style={{
                          position: 'absolute',
                          left: `calc(${(lastRect[0] + lastRect[2]) * 100}% - 1px)`,
                          top: `calc(${lastRect[1] * 100}% - 2px)`,
                          width: '7px',
                          height: '7px',
                          borderRadius: '50%',
                          backgroundColor: '#B07A12',
                          pointerEvents: 'none',
                        }}
                      />
                    )}
                  </Fragment>
                );
              })}
            </div>
          )}

          {/* Contorno tratteggiato del ritaglio visivo allegato al Tutor (segue scroll/zoom/rotazione) */}
          {cssSize.width > 0 && activeSnipRect && (
            <div
              data-testid={`pdf-active-snip-outline-${pageNumber}`}
              aria-hidden="true"
              className="pointer-events-none"
              style={{
                position: 'absolute',
                left: `${activeSnipRect[0] * 100}%`,
                top: `${activeSnipRect[1] * 100}%`,
                width: `${activeSnipRect[2] * 100}%`,
                height: `${activeSnipRect[3] * 100}%`,
                border: '2px dashed #F2B544',
                backgroundColor: 'rgba(242, 181, 68, 0.08)',
                borderRadius: '4px',
                zIndex: 4,
              }}
            />
          )}

          {/* Layer testo calibrato con scaleX e angolo (mouse + maniglie touch mobile, F-30, F-31) */}
          {cssSize.width > 0 && (
            <div
              ref={textLayerRef}
              data-testid={`pdf-text-layer-${pageNumber}`}
              onDragStart={handMode ? undefined : (ev) => ev.preventDefault()}
              onMouseDown={
                handMode
                  ? undefined
                  : (ev) => {
                      if (ev.button === 0) {
                        dragStartedInLayerRef.current = true;
                        clearSelectionDebounceRef.current?.();
                        textLayerRef.current?.classList.add('ancora-pdf-selecting');
                        textLayerRef.current?.classList.add('ancora-pdf-has-selection');
                      }
                      const layer = textLayerRef.current;
                      const clickedLayerWhitespace =
                        ev.target === layer ||
                        (ev.target instanceof HTMLElement &&
                          ev.target.classList.contains('ancora-pdf-end-of-content'));
                      if (ev.button === 0 && layer && clickedLayerWhitespace) {
                        const entries = collectLayerSpanEntries(layer);
                        const anchor = resolveLineEdgeAnchorInLayer(
                          layer,
                          ev.clientX,
                          ev.clientY,
                          entries
                        );
                        if (anchor) {
                          const existingSel = window.getSelection();
                          hadSelectionBeforeMarginCollapseRef.current = Boolean(
                            existingSel &&
                              !existingSel.isCollapsed &&
                              existingSel.toString().trim().length > 0
                          );
                          const activeEl = document.activeElement;
                          if (
                            activeEl instanceof HTMLElement &&
                            (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')
                          ) {
                            activeEl.blur();
                          }
                          ev.preventDefault();
                          existingSel?.collapse(anchor.node, anchor.offset);
                          isMarginDraggingRef.current = true;
                          marginDragRef.current = {
                            active: true,
                            anchorNode: anchor.node,
                            anchorOffset: anchor.offset,
                            startX: ev.clientX,
                            startY: ev.clientY,
                            moved: false,
                            entries,
                          };
                        }
                      }
                    }
              }
              onMouseUp={
                handMode
                  ? undefined
                  : () => {
                      const layer = textLayerRef.current;
                      if (layer) {
                        resetTextLayerSelectionOverlay(layer);
                      }
                      const wasMargin = marginDragRef.current.active;
                      const marginMoved = marginDragRef.current.moved;
                      marginDragRef.current.active = false;
                      marginDragRef.current.anchorNode = null;
                      marginDragRef.current.moved = false;
                      marginDragRef.current.entries = null;
                      isMarginDraggingRef.current = false;
                      dragStartedInLayerRef.current = false;
                      if (!wasMargin || marginMoved) {
                        capturePdfSelection();
                      }
                    }
              }
              onTouchEnd={handMode ? undefined : capturePdfSelection}
              className={`absolute inset-0 ancora-pdf-text-layer ${
                handMode ? 'pointer-events-none select-none' : 'select-text'
              }`}
            >
              {textSpans.map((sp) => {
                const transformParts: string[] = [];
                if (sp.angleDeg !== 0) {
                  transformParts.push(`rotate(${sp.angleDeg.toFixed(2)}deg)`);
                }
                if (sp.scaleX !== 1 || sp.scaleY !== 1) {
                  transformParts.push(`scale(${sp.scaleX}, ${sp.scaleY})`);
                }
                return (
                  <Fragment key={`${sp.charStart}-${sp.charEnd}`}>
                    {sp.lineBreakBefore && <br role="presentation" />}
                    <span
                      data-char-start={sp.charStart}
                      data-char-end={sp.charEnd}
                      data-pdf-space={sp.isSpace ? 'true' : undefined}
                      style={{
                        left: `${sp.left}px`,
                        top: `${sp.top}px`,
                        fontSize: `${sp.fontSize}px`,
                        fontFamily: sp.fontFamily,
                        transform: transformParts.length > 0 ? transformParts.join(' ') : undefined,
                      }}
                    >
                      {sp.text}
                    </span>
                  </Fragment>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
});

export default PdfReaderView;
