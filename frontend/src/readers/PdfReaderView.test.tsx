import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIGHLIGHT_SWATCHES, type HighlightItem } from '../lib/annotationsApi';
import {
  buildPdfPositionedSpans,
  computePdfSpanMetrics,
  computeStablePdfViewportBox,
  PdfReaderView,
  type PdfReaderHandle,
  resolveLineEdgeAnchorInLayer,
  resolvePdfCssFontFamily,
  resolveSpanOffsetInLayer,
} from './pdf/PdfReaderView';
import { resolveActiveTocIndex } from '../pages/ReaderPage';
import { pickReaderOpeningRecall } from './ReaderLoadingFeedback';

const mockPdfDelays = vi.hoisted(() => ({
  getDocPromise: null as Promise<void> | null,
  slowPageNumber: null as number | null,
  slowPagePromise: null as Promise<void> | null,
}));

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: '/mock-pdf-worker.mjs',
}));

vi.mock('pdfjs-dist', () => {
  class MockPDFDataRangeTransport {
    length: number;
    private listeners: Array<(begin: number, chunk: Uint8Array) => void> = [];
    constructor(length: number) {
      this.length = length;
    }
    addRangeListener(fn: (begin: number, chunk: Uint8Array) => void) {
      this.listeners.push(fn);
    }
    onDataRange(begin: number, chunk: Uint8Array) {
      for (const fn of this.listeners) {
        fn(begin, chunk);
      }
    }
    requestDataRange(_begin: number, _end: number) {}
    abort() {}
  }

  const fakePage = (pageNum: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
      transform: [scale, 0, 0, -scale, 0, 800 * scale],
    }),
    render: () => ({
      cancel: () => {},
      promise:
        mockPdfDelays.slowPageNumber === pageNum && mockPdfDelays.slowPagePromise
          ? mockPdfDelays.slowPagePromise
          : Promise.resolve(),
    }),
    getTextContent: async () => ({
      items: [
        {
          str:
            pageNum === 1
              ? 'Principio di indeterminazione quantistica'
              : 'Capitolo secondo sulla relatività',
          transform: [12, 0, 0, 12, 48, 700],
        },
      ],
    }),
  });

  return {
    GlobalWorkerOptions: { workerSrc: '' },
    PDFDataRangeTransport: MockPDFDataRangeTransport,
    Util: {
      transform: (_m1: number[], m2: number[]) => m2,
    },
    getDocument: (opts: { range?: MockPDFDataRangeTransport }) => {
      if (opts.range) {
        opts.range.requestDataRange(0, 65536);
      }
      const docProxy = {
        numPages: opts.range ? 2 : 80,
        getOutline: async () => [
          { title: 'Sezione 1', dest: [{ num: 1 }] },
          { title: 'Sezione 2', dest: 'named-dest-2' },
        ],
        getDestination: async () => [{ num: 2 }],
        getPageIndex: async (ref: { num: number }) => ref.num - 1,
        getPage: async (n: number) => fakePage(n),
        destroy: async () => {},
      };
      const gate = mockPdfDelays.getDocPromise;
      return {
        promise: gate ? gate.then(() => docProxy) : Promise.resolve(docProxy),
        destroy: async () => {},
      };
    },
  };
});

describe('Fase 3 & Fase 4 — PdfReaderView (Range Transport, Text Layer, Ricerca e Ancore)', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array(1024), { status: 206 })
    );
  });

  afterEach(() => {
    mockPdfDelays.getDocPromise = null;
    mockPdfDelays.slowPageNumber = null;
    mockPdfDelays.slowPagePromise = null;
    vi.restoreAllMocks();
  });

  it('F_20_F_30_F_31_rendersPdfPagesExtractsTocSearchesTextAndCapturesTextQuoteHighlight', async () => {
    const ref = createRef<PdfReaderHandle>();
    const onLocationChange = vi.fn();
    const onTocReady = vi.fn();
    const onToggleChrome = vi.fn();
    const onSelectionCapture = vi.fn();
    const onHighlightClick = vi.fn();

    const existingHighlight: HighlightItem = {
      id: 'hl-pdf-1',
      documentId: 'doc-pdf-1',
      color: 'yellow',
      locator: {
        kind: 'pdf',
        page: 1,
        quote: {
          prefix: 'Principio di ',
          exact: 'indeterminazione',
          suffix: ' quantistica',
        },
        rects: [[0.1, 0.2, 0.35, 0.04]],
      },
      quote: 'indeterminazione',
      note: 'Nota Heisenberg',
      createdAt: '2026-11-18T10:00:00Z',
      updatedAt: '2026-11-18T10:00:00Z',
    };

    const { rerender } = render(
      <PdfReaderView
        ref={ref}
        signedUrl="https://garage.local/big-200mb.pdf"
        sizeBytes={200 * 1024 * 1024}
        layout="paginated"
        theme="light"
        zoomScale={1}
        initialPage={1}
        highlights={[existingHighlight]}
        onLocationChange={onLocationChange}
        onTocReady={onTocReady}
        onToggleChrome={onToggleChrome}
        onSelectionCapture={onSelectionCapture}
        onHighlightClick={onHighlightClick}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    const textLayer = await screen.findByTestId('pdf-text-layer-1');
    expect(textLayer).toHaveTextContent('Principio di indeterminazione quantistica');
    await waitFor(() => {
      expect(onTocReady).toHaveBeenCalled();
    });

    // Clic sulla sottolineatura esistente apre il menu modifica (F-30)
    const renderedHl = screen
      .getByTestId('pdf-highlight-layer-1')
      .querySelector('[data-highlight-id="hl-pdf-1"]')!;
    expect(renderedHl).toBeTruthy();
    fireEvent.click(renderedHl);
    expect(onHighlightClick).toHaveBeenCalledWith(existingHighlight);

    // Selezione testo e generazione W3C TextQuoteSelector (F-30, F-31)
    const span = textLayer.querySelector('span')!;
    const range = document.createRange();
    range.setStart(span.firstChild!, 13);
    range.setEnd(span.firstChild!, 29);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(textLayer);

    expect(onSelectionCapture).toHaveBeenCalledOnce();
    expect(onSelectionCapture.mock.calls[0]?.[0]?.quote).toBe('indeterminazione');
    expect(onSelectionCapture.mock.calls[0]?.[0]?.locator.quote.prefix).toBe('Principio di ');
    sel.removeAllRanges();

    // Ricerca nel documento e navigazione avanti/indietro (F-20)
    const matches = await ref.current!.searchInDocument('relatività');
    expect(matches).toHaveLength(1);
    expect(matches[0]?.pageNumber).toBe(2);

    act(() => {
      ref.current!.nextPage();
    });
    expect(await screen.findByTestId('pdf-text-layer-2')).toHaveTextContent('relatività');
    act(() => {
      ref.current!.prevPage();
    });
    expect(await screen.findByTestId('pdf-text-layer-1')).toBeInTheDocument();

    // Commuta anche in vista a scorrimento continuo e tema scuro (F-20, NF-33)
    rerender(
      <PdfReaderView
        ref={ref}
        signedUrl="https://garage.local/big-200mb.pdf"
        sizeBytes={200 * 1024 * 1024}
        layout="scrolled"
        theme="dark"
        zoomScale={1.15}
        initialPage={1}
        highlights={[existingHighlight]}
        onLocationChange={onLocationChange}
        onTocReady={onTocReady}
        onToggleChrome={onToggleChrome}
        onSelectionCapture={onSelectionCapture}
        onHighlightClick={onHighlightClick}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    expect(await screen.findByTestId('pdf-text-layer-1')).toBeInTheDocument();
  });

  it('F_100_preventsPageTurnOnRightEdgeWordDoubleClickDismissesOverlayOnFirstClickAndKeepsPdfLoadedOnUrlRefresh', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(new Uint8Array(1024), { status: 206 }));
    const ref = createRef<PdfReaderHandle>();
    const onLocationChange = vi.fn();
    const onToggleChrome = vi.fn();
    const onDismissActiveOverlay = vi.fn();

    const { rerender } = render(
      <PdfReaderView
        ref={ref}
        signedUrl="https://garage.local/clrs.pdf?X-Amz-Signature=sig-1"
        sizeBytes={20 * 1024 * 1024}
        layout="paginated"
        theme="light"
        zoomScale={1}
        initialPage={1}
        hasActiveOverlay
        onDismissActiveOverlay={onDismissActiveOverlay}
        onLocationChange={onLocationChange}
        onTocReady={() => {}}
        onToggleChrome={onToggleChrome}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    const textLayer = await screen.findByTestId('pdf-text-layer-1');
    const viewport = screen.getByTestId('pdf-reader-viewport');
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 1000,
      height: 800,
      right: 1000,
      bottom: 800,
      toJSON: () => ({}),
    });

    // 1. Con selezione/toolbar attiva (hasActiveOverlay = true), il 1° clic chiude solo il menu senza fullscreen!
    fireEvent.mouseDown(viewport, { clientX: 500, clientY: 400 });
    fireEvent.click(viewport, { clientX: 500, clientY: 400, detail: 1 });
    expect(onDismissActiveOverlay).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 270));
    expect(onToggleChrome).not.toHaveBeenCalled();

    // 2. A stato pulito (hasActiveOverlay = false), il doppio clic su una parola a estrema destra (x = 940, ratio = 0.94)
    // NON cambia pagina né attiva il full screen!
    rerender(
      <PdfReaderView
        ref={ref}
        signedUrl="https://garage.local/clrs.pdf?X-Amz-Signature=sig-1"
        sizeBytes={20 * 1024 * 1024}
        layout="paginated"
        theme="light"
        zoomScale={1}
        initialPage={1}
        hasActiveOverlay={false}
        onDismissActiveOverlay={onDismissActiveOverlay}
        onLocationChange={onLocationChange}
        onTocReady={() => {}}
        onToggleChrome={onToggleChrome}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    const wordSpan = textLayer.querySelector('span')!;
    fireEvent.mouseDown(wordSpan, { clientX: 940, clientY: 300 });
    fireEvent.click(wordSpan, { clientX: 940, clientY: 300, detail: 1 });
    fireEvent.click(wordSpan, { clientX: 940, clientY: 300, detail: 2 });
    fireEvent.doubleClick(wordSpan, { clientX: 940, clientY: 300 });
    await new Promise((r) => setTimeout(r, 270));

    expect(ref.current!.getCurrentPage()).toBe(1);
    expect(onToggleChrome).not.toHaveBeenCalled();

    // 3. Avanza a pagina 2 e rinnova la firma S3 (4 min): la pagina resta 2 e i nuovi chunk usano la nuova firma!
    act(() => {
      ref.current!.goToPage(2);
    });
    expect(await screen.findByTestId('pdf-text-layer-2')).toBeInTheDocument();

    rerender(
      <PdfReaderView
        ref={ref}
        signedUrl="https://garage.local/clrs.pdf?X-Amz-Signature=sig-renewed-2"
        sizeBytes={20 * 1024 * 1024}
        layout="paginated"
        theme="light"
        zoomScale={1}
        initialPage={1}
        hasActiveOverlay={false}
        onDismissActiveOverlay={onDismissActiveOverlay}
        onLocationChange={onLocationChange}
        onTocReady={() => {}}
        onToggleChrome={onToggleChrome}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    expect(ref.current!.getCurrentPage()).toBe(2);
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('F_20_scrolledModeRendersAllPagesBeyond50WithVirtualizedOffscreenCanvases', async () => {
    const ref = createRef<PdfReaderHandle>();
    const onLocationChange = vi.fn();

    const { container } = render(
      <PdfReaderView
        ref={ref}
        signedUrl="https://garage.local/manuale-80-pagine.pdf"
        sizeBytes={64 * 1024}
        layout="scrolled"
        theme="light"
        zoomScale={1}
        initialPage={1}
        onLocationChange={onLocationChange}
        onTocReady={() => {}}
        onToggleChrome={() => {}}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    expect(await screen.findByTestId('pdf-text-layer-1')).toBeInTheDocument();

    // Tutte le 80 pagine sono presenti nello scorrimento continuo (nessun taglio a 50 pagine)
    const allPlaceholders = container.querySelectorAll('[data-pdf-page]');
    expect(allPlaceholders).toHaveLength(80);
    expect(container.querySelector('[data-pdf-page="80"]')).toBeTruthy();

    // Virtualizzazione memoria: le pagine lontane fuori vista non montano <canvas> in RAM
    const mountedCanvases = container.querySelectorAll('canvas');
    expect(mountedCanvases.length).toBeGreaterThanOrEqual(2);
    expect(mountedCanvases.length).toBeLessThan(10);

    // Salto diretto a pagina 65 monta subito il canvas di pagina 65 e rilascia pagina 1
    act(() => {
      ref.current!.goToPage(65);
    });
    expect(await screen.findByTestId('pdf-text-layer-65')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-text-layer-1')).toBeNull();
  });

  it('calibratesTextLayerScaleXSupportsFitPageAndCtrlWheelZoom', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      measureText: () => ({ width: 100 }),
      drawImage: () => {},
    } as never);

    const onZoomScaleChange = vi.fn();
    render(
      <PdfReaderView
        signedUrl="https://garage.local/fit-page.pdf"
        sizeBytes={64 * 1024}
        layout="paginated"
        fitMode="fit-page"
        theme="light"
        zoomScale={1}
        initialPage={1}
        onZoomScaleChange={onZoomScaleChange}
        onLocationChange={() => {}}
        onTocReady={() => {}}
        onToggleChrome={() => {}}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    const viewport = await screen.findByTestId('pdf-reader-viewport');
    expect(viewport).toHaveAttribute('data-fit-mode', 'fit-page');
    await screen.findByTestId('pdf-text-layer-1');

    // Ctrl + rotella su desktop invoca onZoomScaleChange con source 'wheel'
    fireEvent.wheel(viewport, { deltaY: -100, ctrlKey: true, clientX: 200, clientY: 200 });
    expect(onZoomScaleChange).toHaveBeenCalledTimes(1);
    expect(onZoomScaleChange.mock.calls[0]?.[1]).toBe('wheel');
    expect(onZoomScaleChange.mock.calls[0]?.[0]).toBeGreaterThan(1);
  });

  it('F_31_rendersMultiRectHighlightsWithUniformGroupOpacityAndNoteDotOutsideGroup', async () => {
    const multiLineHighlight: HighlightItem = {
      id: 'hl-multi-1',
      documentId: 'doc-pdf-1',
      color: 'yellow',
      locator: {
        kind: 'pdf',
        page: 1,
        quote: {
          prefix: '',
          exact: 'Principio di indeterminazione quantistica',
          suffix: '',
        },
        rects: [
          [0.1, 0.2, 0.7, 0.04],
          [0.1, 0.24, 0.7, 0.04],
          [0.1, 0.28, 0.4, 0.04],
        ],
      },
      quote: 'Principio di indeterminazione quantistica',
      note: 'Nota importante',
      createdAt: '2026-11-30T10:00:00Z',
      updatedAt: '2026-11-30T10:00:00Z',
    };

    const { rerender } = render(
      <PdfReaderView
        signedUrl="https://garage.local/multi-hl.pdf"
        sizeBytes={64 * 1024}
        layout="paginated"
        theme="light"
        zoomScale={1}
        initialPage={1}
        highlights={[multiLineHighlight]}
        onLocationChange={() => {}}
        onTocReady={() => {}}
        onToggleChrome={() => {}}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    await screen.findByTestId('pdf-text-layer-1');
    const layer = screen.getByTestId('pdf-highlight-layer-1');
    const group = layer.querySelector<HTMLDivElement>('[data-highlight-group="hl-multi-1"]')!;
    expect(group).toBeTruthy();
    expect(group.style.opacity).toBe(String(HIGHLIGHT_SWATCHES.yellow.lightAlpha));
    expect(group.style.mixBlendMode).toBe('multiply');

    // Ogni rettangolo usa il colore pieno dello swatch dentro il gruppo (niente accumulo di alpha!)
    const boxes = group.querySelectorAll<HTMLDivElement>('[data-highlight-id="hl-multi-1"]');
    expect(boxes).toHaveLength(3);
    expect(boxes[0]!.style.backgroundColor).toBe('rgb(242, 181, 68)');

    // Il pallino nota resta fuori dal gruppo opaco (opacità piena)
    const noteDot = layer.querySelector('[data-highlight-note-dot="hl-multi-1"]');
    expect(noteDot).toBeTruthy();
    expect(group.contains(noteDot)).toBe(false);

    // In tema scuro cambia sia l'alpha sia mixBlendMode
    rerender(
      <PdfReaderView
        signedUrl="https://garage.local/multi-hl.pdf"
        sizeBytes={64 * 1024}
        layout="paginated"
        theme="dark"
        zoomScale={1}
        initialPage={1}
        highlights={[multiLineHighlight]}
        onLocationChange={() => {}}
        onTocReady={() => {}}
        onToggleChrome={() => {}}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );
    const darkGroup = screen
      .getByTestId('pdf-highlight-layer-1')
      .querySelector<HTMLDivElement>('[data-highlight-group="hl-multi-1"]')!;
    expect(darkGroup.style.opacity).toBe(String(HIGHLIGHT_SWATCHES.yellow.darkAlpha));
    expect(darkGroup.style.mixBlendMode).toBe('normal');
  });

  it('showsOpeningSheetWithMemoryAnchorAndDebouncedMinimalPillOnSlowDistantJump', async () => {
    // 1. Verifica priorità di pickReaderOpeningRecall: carta cloze pulita > nota > sottolineatura > tip
    const fromCard = pickReaderOpeningRecall({
      locale: 'it',
      seedKey: 'doc-1',
      cards: [
        {
          type: 'cloze',
          front: 'La costante di Planck vale {{c1::6,626e-34 J·s::valore}} nel SI.',
          back: '6,626e-34 J·s',
        },
      ],
      notes: [{ body: 'Nota secondaria' }],
    });
    expect(fromCard.kind).toBe('card');
    expect(fromCard.text).toBe('La costante di Planck vale 6,626e-34 J·s nel SI.');

    const fromNote = pickReaderOpeningRecall({
      locale: 'it',
      seedKey: 'doc-1',
      notes: [{ body: 'Ripassare le ipotesi del teorema' }],
    });
    expect(fromNote.kind).toBe('note');
    expect(fromNote.text).toContain('Ripassare le ipotesi');

    const fromHighlight = pickReaderOpeningRecall({
      locale: 'it',
      seedKey: 'doc-1',
      highlights: [
        {
          quote: 'Entropia cresce nei sistemi isolati',
          note: null,
        },
      ],
    });
    expect(fromHighlight.kind).toBe('highlight');
    expect(fromHighlight.text).toContain('Entropia');

    const fromTipEn = pickReaderOpeningRecall({ locale: 'en', seedKey: 'brand-new-doc' });
    expect(fromTipEn.kind).toBe('tip');
    expect(fromTipEn.badgeLabel).toBe('Quick tip');

    // 2. Apertura iniziale lenta: foglio scheletro a 0 ms, Ancora di memoria oltre 200 ms, scomparsa a render pronto
    let resolveDoc!: () => void;
    mockPdfDelays.getDocPromise = new Promise<void>((r) => {
      resolveDoc = r;
    });
    let resolveSlowPage!: () => void;
    mockPdfDelays.slowPageNumber = 40;
    mockPdfDelays.slowPagePromise = new Promise<void>((r) => {
      resolveSlowPage = r;
    });

    const ref = createRef<PdfReaderHandle>();
    const { rerender } = render(
      <PdfReaderView
        ref={ref}
        signedUrl="https://garage.local/manuale-80-slow.pdf"
        sizeBytes={64 * 1024}
        layout="paginated"
        theme="light"
        zoomScale={1}
        initialPage={1}
        documentTitle="Meccanica Quantistica"
        openingLabel="Apertura del documento…"
        loadingPageLabelTemplate={(p) => `Caricamento pagina ${p}…`}
        openingRecall={fromCard}
        onLocationChange={() => {}}
        onTocReady={() => {}}
        onToggleChrome={() => {}}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );

    // Subito a 0 ms il foglio scheletro è visibile (niente schermata grigia vuota!)
    expect(screen.getByTestId('reader-opening-sheet')).toBeInTheDocument();
    expect(screen.queryByTestId('reader-opening-recall')).toBeNull();

    // Dopo 200 ms si rivela l'Ancora di memoria passiva
    await waitFor(
      () => {
        expect(screen.getByTestId('reader-opening-recall')).toHaveTextContent('6,626e-34');
      },
      { timeout: 1000 }
    );

    // Completa l'apertura del documento: lo scheletro sparisce appena la pagina 1 è dipinta
    act(() => {
      resolveDoc();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('reader-opening-sheet')).toBeNull();
    });

    // 3. Salto pagina rapido (pag. 2): nessuna pillola (< 180 ms)
    act(() => {
      ref.current!.goToPage(2);
    });
    await screen.findByTestId('pdf-text-layer-2');
    expect(screen.queryByTestId('reader-page-loading-pill')).toBeNull();

    // 4. Salto pagina lento e distante (pag. 40): compare la pillola minimale dopo 180 ms e sparisce a render pronto
    act(() => {
      ref.current!.goToPage(40);
    });
    await waitFor(
      () => {
        expect(screen.getByTestId('reader-page-loading-pill')).toHaveTextContent(
          'Caricamento pagina 40…'
        );
      },
      { timeout: 1000 }
    );
    act(() => {
      resolveSlowPage();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('reader-page-loading-pill')).toBeNull();
    });

    // 5. In scorrimento continuo un salto distante (> 2 pagine) usa scrollIntoView({ behavior: 'auto' })
    const scrollIntoViewSpy = vi.fn();
    rerender(
      <PdfReaderView
        ref={ref}
        signedUrl="https://garage.local/manuale-80-slow.pdf"
        sizeBytes={64 * 1024}
        layout="scrolled"
        theme="light"
        zoomScale={1}
        initialPage={1}
        onLocationChange={() => {}}
        onTocReady={() => {}}
        onToggleChrome={() => {}}
        pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
        errorLabel="Errore PDF"
      />
    );
    const page70El = document.querySelector<HTMLElement>('[data-pdf-page="70"]')!;
    page70El.scrollIntoView = scrollIntoViewSpy;
    act(() => {
      ref.current!.goToPage(70);
    });
    expect(scrollIntoViewSpy).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
  });

  it('F_30_F_31_pdfTextLayerNeverUsesScaleXBelowOneAndMarginAnchorSnapsToExactLineEnd', () => {
    // 1. Font-family matching per serif/mono/sans
    expect(resolvePdfCssFontFamily('serif')).toContain('serif');
    expect(resolvePdfCssFontFamily('sans-serif')).toBe('sans-serif');
    expect(resolvePdfCssFontFamily('monospace')).toBe('monospace');

    // 2. Quando targetW < measured (font PDF stretto rispetto al font di sistema), computePdfSpanMetrics
    // riduce fontSize e compensa con scaleY mantenendo scaleX >= 1 (zero overhang della layout box in Blink!)
    const narrowMetrics = computePdfSpanMetrics(16, 200, (fs) => fs * 16);
    expect(narrowMetrics.scaleX).toBeGreaterThanOrEqual(1);
    expect(narrowMetrics.scaleY).toBeGreaterThan(1);
    expect(narrowMetrics.fontSize * narrowMetrics.scaleY).toBeCloseTo(16, 1);
    // Larghezza visiva finale coincide con targetW (~200 px)
    expect(narrowMetrics.fontSize * 16 * narrowMetrics.scaleX).toBeCloseTo(200, 0);

    // Quando targetW >= measured mantiene scaleY = 1 e scaleX >= 1
    const wideMetrics = computePdfSpanMetrics(16, 300, (fs) => fs * 16);
    expect(wideMetrics.fontSize).toBe(16);
    expect(wideMetrics.scaleY).toBe(1);
    expect(wideMetrics.scaleX).toBeCloseTo(300 / 256, 3);

    // 3. Ancoraggio geometrico dal margine destro di una riga finale corta sotto una riga più lunga
    const layer = document.createElement('div');
    const span1 = document.createElement('span');
    span1.dataset.charStart = '0';
    span1.dataset.charEnd = '40';
    span1.textContent = 'Prima riga lunga di un paragrafo completo';
    const span2 = document.createElement('span');
    span2.dataset.charStart = '41';
    span2.dataset.charEnd = '60';
    span2.textContent = 'Fine del paragrafo.';
    layer.appendChild(span1);
    layer.appendChild(span2);
    document.body.appendChild(layer);

    try {
      vi.spyOn(span1, 'getBoundingClientRect').mockReturnValue({
        left: 40,
        top: 40,
        right: 340,
        bottom: 58,
        width: 300,
        height: 18,
        x: 40,
        y: 40,
        toJSON: () => ({}),
      });
      vi.spyOn(span2, 'getBoundingClientRect').mockReturnValue({
        left: 40,
        top: 66,
        right: 190,
        bottom: 84,
        width: 150,
        height: 18,
        x: 40,
        y: 66,
        toJSON: () => ({}),
      });

      // Clic 25 px a destra della fine della riga corta (x = 215, y = 75):
      // deve agganciare l'esatta fine di span2 (offset 19, dopo il punto) e MAI saltare a span1!
      const rightAnchor = resolveLineEdgeAnchorInLayer(layer, 215, 75);
      expect(rightAnchor).not.toBeNull();
      expect(rightAnchor?.node).toBe(span2.firstChild);
      expect(rightAnchor?.offset).toBe('Fine del paragrafo.'.length);

      // Clic nel margine sinistro della riga corta (x = 15, y = 75) -> inizio esatto di span2 (offset 0)
      const leftAnchor = resolveLineEdgeAnchorInLayer(layer, 15, 75);
      expect(leftAnchor).not.toBeNull();
      expect(leftAnchor?.node).toBe(span2.firstChild);
      expect(leftAnchor?.offset).toBe(0);
    } finally {
      layer.remove();
    }
  });

  it('F_30_F_31_F_122_ocrSpansInsertBridgingSpacesAvoidColumnGutterRespectAscentSmallFontAndFindSpanOffset', () => {
    // 1. Font OCR piccolo (6px a fit-page) non viene più gonfiato a 8px né nel builder né in computePdfSpanMetrics
    const smallMetrics = computePdfSpanMetrics(6, 30, (fs) => fs * 4);
    expect(smallMetrics.fontSize).toBeCloseTo(6, 2);

    // 2. Item OCR parola-per-parola: bridging space sulla stessa riga, <br> su 2a colonna e hasEOL su item vuoto
    const { spans, fullPageText } = buildPdfPositionedSpans({
      items: [
        { str: 'Crna', transform: [6, 0, 0, 6, 40, 100], width: 24, fontName: 'ocrFont' },
        { str: 'Gora', transform: [6, 0, 0, 6, 68, 100], width: 26, fontName: 'ocrFont' },
        // Seconda colonna lontana sulla stessa Y (gap = 200 - 94 = 106 > 2.5 * 6): mai spazio ponte attraverso il gutter!
        { str: 'Colonna2', transform: [6, 0, 0, 6, 200, 100], width: 42, fontName: 'ocrFont' },
        // Item vuoto con hasEOL = true: preserva il fine riga
        { str: '', hasEOL: true },
        // Item con width = 0: fallback larghezza calcolata
        { str: 'Nuova', transform: [10, 0, 0, 10, 40, 120], width: 0, fontName: 'sansFont' },
      ],
      styles: {
        ocrFont: { fontFamily: 'sans-serif', ascent: 0.98, descent: 0 },
        sansFont: { fontFamily: 'sans-serif', ascent: 0.8, descent: -0.2 },
      },
      viewportTransform: [1, 0, 0, 1, 0, 0],
      effectiveScale: 1,
      measureWidth: (txt, fs) => txt.length * fs * 0.55,
    });

    expect(fullPageText).toBe('Crna Gora Colonna2 Nuova');
    const spaceSpans = spans.filter((s) => s.isSpace);
    expect(spaceSpans).toHaveLength(1);
    expect(spaceSpans[0]?.charStart).toBe(4);
    expect(spaceSpans[0]?.charEnd).toBe(5);
    expect(spaceSpans[0]?.left).toBeGreaterThanOrEqual(63);

    const crnaSpan = spans.find((s) => s.text === 'Crna')!;
    expect(crnaSpan.fontSize).toBeLessThanOrEqual(6.1);
    // ascent 0.98 -> top = 100 - 6 * 0.98 = 94.12 (non 100 - 8 * 0.85 = 93.2)
    expect(crnaSpan.top).toBeCloseTo(100 - 6 * 0.98, 2);

    const col2Span = spans.find((s) => s.text === 'Colonna2')!;
    expect(col2Span.lineBreakBefore).toBe(true);
    const nuovaSpan = spans.find((s) => s.text === 'Nuova')!;
    expect(nuovaSpan.lineBreakBefore).toBe(true);

    // 3. resolveSpanOffsetInLayer gestisce figli <br> e .ancora-pdf-end-of-content quando node === layer
    const layer = document.createElement('div');
    const s1 = document.createElement('span');
    s1.dataset.charStart = '0';
    s1.dataset.charEnd = '4';
    s1.textContent = 'Crna';
    const br = document.createElement('br');
    const s2 = document.createElement('span');
    s2.dataset.charStart = '5';
    s2.dataset.charEnd = '9';
    s2.textContent = 'Gora';
    const eoc = document.createElement('div');
    eoc.className = 'ancora-pdf-end-of-content';
    layer.append(s1, br, s2, eoc);
    // Indice finale sul div endOfContent (offset 4 -> idx 3) arretra fino a s2 (end = 9)
    expect(resolveSpanOffsetInLayer(layer, layer, 4, true)).toBe(9);
    // Indice iniziale su <br> (offset 1 -> idx 1) avanza fino a s2 (start = 5)
    expect(resolveSpanOffsetInLayer(layer, layer, 1, false)).toBe(5);
  });

  it('F_30_F_20_suppressesMidDragSelectionCaptureTogglesSelectingClassAndKeepsViewportStableAgainstScrollbar', async () => {
    vi.useFakeTimers();
    try {
      const onSelectionCapture = vi.fn();
      render(
        <PdfReaderView
          signedUrl="https://garage.local/ocr-doc.pdf"
          sizeBytes={64 * 1024}
          layout="paginated"
          theme="light"
          zoomScale={1}
          initialPage={1}
          onLocationChange={() => {}}
          onTocReady={() => {}}
          onToggleChrome={() => {}}
          onSelectionCapture={onSelectionCapture}
          pageLabelTemplate={(p, tot) => `Pagina ${p} di ${tot}`}
          errorLabel="Errore PDF"
        />
      );

      // Flush promesse di apertura PDF.js
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      const textLayer = screen.getByTestId('pdf-text-layer-1');
      const span = textLayer.querySelector('span')!;
      const range = document.createRange();
      range.setStart(span.firstChild!, 0);
      range.setEnd(span.firstChild!, 9);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      // 1. Mousedown in textLayer attiva .ancora-pdf-selecting e blocca onSelectionChange durante drag > 150ms
      fireEvent.mouseDown(textLayer, { button: 0 });
      expect(textLayer.classList.contains('ancora-pdf-selecting')).toBe(true);
      document.dispatchEvent(new Event('selectionchange'));
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(onSelectionCapture).not.toHaveBeenCalled();

      // 2. Al mouseup rimuove .ancora-pdf-selecting e cattura subito la selezione completa
      fireEvent.mouseUp(textLayer);
      expect(textLayer.classList.contains('ancora-pdf-selecting')).toBe(false);
      expect(onSelectionCapture).toHaveBeenCalledTimes(1);
      expect(onSelectionCapture.mock.calls[0]?.[0]?.quote).toBe('Principio');
      sel.removeAllRanges();

      // 3. computeStablePdfViewportBox allinea padding a 768px (sidebar Tailwind) e riserva 18px per scrollbar desktop
      expect(computeStablePdfViewportBox(900, 720, 900)).toEqual({
        width: 900 - 32 - 18,
        height: 720 - 36,
      });
      expect(computeStablePdfViewportBox(390, 700, 390)).toEqual({
        width: 390 - 12,
        height: 700 - 24,
      });
      expect(screen.getByTestId('pdf-reader-viewport')).toHaveStyle({ scrollbarGutter: 'stable' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('F_20_F_21_resolveActiveTocIndexHandlesOutOfOrderBookmarksDuplicatePagesAndMediaBeforeFirstChapter', () => {
    const pdfToc = [
      { id: 'c1', label: 'Cap. 1', pageNumber: 1 },
      { id: 'c2', label: 'Cap. 2', pageNumber: 5 },
      { id: 'c2-1', label: '2.1 Dettaglio', pageNumber: 5 },
      { id: 'c3', label: 'Cap. 3', pageNumber: 12 },
      // Bookmark con dest non risolta che finisce a p. 1 in fondo all'indice
      { id: 'broken', label: 'Appendice rotta', pageNumber: 1 },
    ];
    expect(
      resolveActiveTocIndex({
        renderKind: 'pdf',
        toc: pdfToc,
        mediaChapters: [],
        currentPdfPage: 7,
        currentEbookSection: 0,
        currentMediaSeconds: 0,
      })
    ).toBe(2);
    expect(
      resolveActiveTocIndex({
        renderKind: 'pdf',
        toc: pdfToc,
        mediaChapters: [],
        currentPdfPage: 12,
        currentEbookSection: 0,
        currentMediaSeconds: 0,
      })
    ).toBe(3);

    // EPUB per sezione
    const epubToc = [
      { id: 'e0', label: 'Prefazione', sectionIndex: 0 },
      { id: 'e1', label: 'Capitolo 1', sectionIndex: 2 },
    ];
    expect(
      resolveActiveTocIndex({
        renderKind: 'ebook',
        toc: epubToc,
        mediaChapters: [],
        currentPdfPage: 1,
        currentEbookSection: 1,
        currentMediaSeconds: 0,
      })
    ).toBe(0);

    // Media prima dell'inizio del primo capitolo -> -1 (nessuna evidenziazione falsa!)
    const chapters = [{ startMs: 30_000 }, { startMs: 120_000 }];
    expect(
      resolveActiveTocIndex({
        renderKind: 'media',
        toc: [],
        mediaChapters: chapters,
        currentPdfPage: 1,
        currentEbookSection: 0,
        currentMediaSeconds: 5,
      })
    ).toBe(-1);
    expect(
      resolveActiveTocIndex({
        renderKind: 'media',
        toc: [],
        mediaChapters: chapters,
        currentPdfPage: 1,
        currentEbookSection: 0,
        currentMediaSeconds: 45,
      })
    ).toBe(0);
  });
});
