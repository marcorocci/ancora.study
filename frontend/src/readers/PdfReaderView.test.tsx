import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HighlightItem } from '../lib/annotationsApi';
import { PdfReaderView, type PdfReaderHandle } from './pdf/PdfReaderView';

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
      promise: Promise.resolve(),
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
      return {
        promise: Promise.resolve(docProxy),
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
});
