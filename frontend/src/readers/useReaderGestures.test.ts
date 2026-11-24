import { act, render } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  evaluatePageSwipe,
  resolveTouchTapZone,
  useReaderGestures,
} from './useReaderGestures';

function makeTouch(clientX: number, clientY: number, identifier = 0): Touch {
  return {
    identifier,
    clientX,
    clientY,
    pageX: clientX,
    pageY: clientY,
    screenX: clientX,
    screenY: clientY,
    radiusX: 1,
    radiusY: 1,
    rotationAngle: 0,
    force: 1,
    target: document.body,
  } as unknown as Touch;
}

function dispatchTouchEvent(
  el: EventTarget,
  type: 'touchstart' | 'touchmove' | 'touchend',
  touches: Touch[],
  changedTouches: Touch[] = touches
) {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
  Object.defineProperty(ev, 'touches', { value: touches });
  Object.defineProperty(ev, 'changedTouches', { value: changedTouches });
  act(() => {
    el.dispatchEvent(ev);
  });
}

describe('useReaderGestures — Macchina a stati touch mobile & disambiguazione pinch/zoom/swipe', () => {
  it('evaluatePageSwipe rispetta layout, zoom, edge-guard 24px e rapporto orizzontale/verticale', () => {
    expect(
      evaluatePageSwipe({
        dx: -80,
        dy: 10,
        durationMs: 180,
        startX: 220,
        viewportWidth: 390,
        layout: 'paginated',
        isZoomed: false,
      })
    ).toBe('next');

    expect(
      evaluatePageSwipe({
        dx: 36,
        dy: 4,
        durationMs: 70,
        startX: 150,
        viewportWidth: 390,
        layout: 'paginated',
        isZoomed: false,
      })
    ).toBe('prev');

    // Disabilitato quando zoomato (pan sulla riga, mai cambio pagina!)
    expect(
      evaluatePageSwipe({
        dx: -120,
        dy: 5,
        durationMs: 150,
        startX: 200,
        viewportWidth: 390,
        layout: 'paginated',
        isZoomed: true,
      })
    ).toBe('none');

    // Disabilitato in Scorrimento continuo
    expect(
      evaluatePageSwipe({
        dx: -120,
        dy: 5,
        durationMs: 150,
        startX: 200,
        viewportWidth: 390,
        layout: 'scrolled',
        isZoomed: false,
      })
    ).toBe('none');

    // Edge-guard 24px ai bordi schermo (rispetta il gesto Indietro OS)
    expect(
      evaluatePageSwipe({
        dx: 90,
        dy: 4,
        durationMs: 140,
        startX: 12,
        viewportWidth: 390,
        layout: 'paginated',
        isZoomed: false,
      })
    ).toBe('none');

    // Diagonale ambigua → ignorata
    expect(
      evaluatePageSwipe({
        dx: -60,
        dy: 50,
        durationMs: 180,
        startX: 200,
        viewportWidth: 390,
        layout: 'paginated',
        isZoomed: false,
      })
    ).toBe('none');
  });

  it('resolveTouchTapZone restituisce prev/center/next solo in paginated non zoomato', () => {
    expect(resolveTouchTapZone(30, 0, 390, 'paginated', false)).toBe('prev');
    expect(resolveTouchTapZone(195, 0, 390, 'paginated', false)).toBe('center');
    expect(resolveTouchTapZone(360, 0, 390, 'paginated', false)).toBe('next');

    expect(resolveTouchTapZone(20, 0, 390, 'scrolled', false)).toBe('center');
    expect(resolveTouchTapZone(370, 0, 390, 'paginated', true)).toBe('center');
  });

  it('separa pinch a 2 dita dallo swipe pagina, gestisce overlay e tap chrome in scrolled', () => {
    const onNextPage = vi.fn();
    const onPrevPage = vi.fn();
    const onToggleChrome = vi.fn();
    const onPinchMove = vi.fn();
    const onPinchEnd = vi.fn();
    const onDoubleTap = vi.fn();
    const onDismissOverlay = vi.fn();

    function Harness({
      layout = 'paginated' as 'paginated' | 'scrolled',
      hasActiveOverlay = false,
      hasSelection = false,
      enableDoubleTap = true,
      testId = 'gesture-surface',
    }) {
      const ref = useRef<HTMLDivElement | null>(null);
      useReaderGestures({
        targetRef: ref,
        layout,
        isZoomed: false,
        hasActiveOverlay,
        hasSelection: () => hasSelection,
        onDismissOverlay,
        onNextPage,
        onPrevPage,
        onToggleChrome,
        onPinchMove,
        onPinchEnd,
        onDoubleTap: enableDoubleTap ? onDoubleTap : undefined,
      });
      return createElement('div', { ref, 'data-testid': testId });
    }

    const { getByTestId } = render(createElement(Harness));
    const surface = getByTestId('gesture-surface');
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 390,
      height: 700,
      right: 390,
      bottom: 700,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 1. Pinch a 2 dita: invoca pinchMove e pinchEnd, NON cambia MAI pagina!
    const f1Start = makeTouch(140, 300, 1);
    const f2Start = makeTouch(240, 300, 2);
    dispatchTouchEvent(surface, 'touchstart', [f1Start, f2Start]);

    const f1Move = makeTouch(90, 300, 1);
    const f2Move = makeTouch(290, 300, 2);
    dispatchTouchEvent(surface, 'touchmove', [f1Move, f2Move]);
    expect(onPinchMove).toHaveBeenCalledTimes(1);
    expect(onPinchMove.mock.calls[0]?.[0]?.ratio).toBeCloseTo(2, 1);

    dispatchTouchEvent(surface, 'touchend', [f2Move], [f1Move]);
    dispatchTouchEvent(surface, 'touchend', [], [f2Move]);
    expect(onPinchEnd).toHaveBeenCalledTimes(1);
    expect(onNextPage).not.toHaveBeenCalled();
    expect(onPrevPage).not.toHaveBeenCalled();

    // 2. Tap in modalità scrolled (senza doppio tap → immediato) mostra/nasconde chrome!
    const scrolledRender = render(
      createElement(Harness, {
        layout: 'scrolled',
        enableDoubleTap: false,
        testId: 'scrolled-surface',
      })
    );
    const scrolledEl = scrolledRender.getByTestId('scrolled-surface');
    const tap = makeTouch(195, 320, 3);
    dispatchTouchEvent(scrolledEl, 'touchstart', [tap]);
    dispatchTouchEvent(scrolledEl, 'touchend', [], [tap]);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);

    // 3. Con overlay attivo, 1° tap chiude solo l'overlay senza toggle chrome
    const overlayRender = render(
      createElement(Harness, {
        hasActiveOverlay: true,
        enableDoubleTap: false,
        testId: 'overlay-surface',
      })
    );
    const overlayEl = overlayRender.getByTestId('overlay-surface');
    const dismissTap = makeTouch(195, 320, 4);
    dispatchTouchEvent(overlayEl, 'touchstart', [dismissTap]);
    dispatchTouchEvent(overlayEl, 'touchend', [], [dismissTap]);
    expect(onDismissOverlay).toHaveBeenCalledTimes(1);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
  });
});
