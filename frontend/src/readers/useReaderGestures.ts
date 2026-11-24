import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReaderLayout } from '../lib/readerApi';

export type GesturePhase =
  | 'idle'
  | 'pressing'
  | 'panning'
  | 'pinching'
  | 'swiping-page'
  | 'selecting';

export interface PinchGesturePayload {
  ratio: number;
  focalX: number;
  focalY: number;
  deltaX: number;
  deltaY: number;
}

export interface TapPoint {
  clientX: number;
  clientY: number;
}

export interface GestureDecisionInput {
  dx: number;
  dy: number;
  durationMs: number;
  startX: number;
  viewportWidth: number;
  layout: ReaderLayout;
  isZoomed: boolean;
  edgeGuardPx?: number;
}

export type SwipeDecision = 'next' | 'prev' | 'none';

/**
 * Funzione pura di classificazione dello swipe orizzontale per cambio pagina:
 * - disabilitato in modalità Scorrimento continuo (`scrolled`)
 * - disabilitato quando la pagina è zoomata (`isZoomed`), così il trascinamento fa solo pan
 * - ignora gesture nate nei primi `edgeGuardPx` (24 px) dai bordi schermo (rispetta il gesto Indietro OS)
 * - richiede una traiettoria nettamente orizzontale (`|dx| > |dy| * 1.8`) e decisa (distanza o flick veloce)
 */
export function evaluatePageSwipe({
  dx,
  dy,
  durationMs,
  startX,
  viewportWidth,
  layout,
  isZoomed,
  edgeGuardPx = 24,
}: GestureDecisionInput): SwipeDecision {
  if (layout !== 'paginated' || isZoomed) {
    return 'none';
  }
  if (startX <= edgeGuardPx || (viewportWidth > 0 && startX >= viewportWidth - edgeGuardPx)) {
    return 'none';
  }
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (durationMs > 580) {
    return 'none';
  }
  if (absX <= absY * 1.8) {
    return 'none';
  }
  const velocityPxPerMs = absX / Math.max(1, durationMs);
  const isCommittedSwipe = absX >= 52 || (absX >= 28 && velocityPxPerMs >= 0.35);
  if (!isCommittedSwipe) {
    return 'none';
  }
  return dx < 0 ? 'next' : 'prev';
}

export type TapZone = 'prev' | 'center' | 'next';

export function resolveTouchTapZone(
  clientX: number,
  containerLeft: number,
  containerWidth: number,
  layout: ReaderLayout,
  isZoomed: boolean
): TapZone {
  if (layout !== 'paginated' || isZoomed || containerWidth <= 0) {
    return 'center';
  }
  const ratio = (clientX - containerLeft) / containerWidth;
  if (ratio <= 0.18) {
    return 'prev';
  }
  if (ratio >= 0.82) {
    return 'next';
  }
  return 'center';
}

export interface ReaderGestureOptions {
  targetRef: React.RefObject<HTMLElement | null>;
  /** Elemento document/target alternativo (es. contentDocument di un iframe EPUB) */
  externalTarget?: Document | HTMLElement | null;
  enabled?: boolean;
  layout: ReaderLayout;
  isZoomed: boolean;
  hasHorizontalOverflow?: () => boolean;
  hasActiveOverlay: boolean;
  hasSelection: () => boolean;
  onDismissOverlay?: () => void;
  onNextPage: () => void;
  onPrevPage: () => void;
  onToggleChrome: () => void;
  onDoubleTap?: (point: TapPoint) => void;
  onPinchStart?: (point: { focalX: number; focalY: number }) => void;
  onPinchMove?: (payload: PinchGesturePayload) => void;
  onPinchEnd?: (payload: PinchGesturePayload) => void;
  onTapHitTest?: (point: TapPoint, target: EventTarget | null) => boolean;
}

const PINCH_COOLDOWN_MS = 260;
const DOUBLE_TAP_WINDOW_MS = 220;
const MAX_TAP_DURATION_MS = 260;
const MAX_TAP_MOVE_PX = 10;
const EDGE_GUARD_PX = 24;

function touchDistance(t1: Touch, t2: Touch): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

/**
 * Motore a stati deterministico per gesture touch su mobile e tablet:
 * separa in modo netto pinch-to-zoom (2 dita + cooldown), pan su foglio zoomato,
 * selezione testo (maniglie OS), swipe pagina (solo paginated non zoomato) e tap/doppio-tap.
 */
export function useReaderGestures(options: ReaderGestureOptions) {
  const optsRef = useRef(options);
  optsRef.current = options;

  const [swipeOffsetPx, setSwipeOffsetPx] = useState(0);
  const [isPinching, setIsPinching] = useState(false);

  const phaseRef = useRef<GesturePhase>('idle');
  const lastTouchEndTimeRef = useRef(0);
  const pinchCooldownUntilRef = useRef(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const touchSessionRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startTime: number;
    hadOverlayOrSelection: boolean;
    maxTouches: number;
    startTarget: EventTarget | null;
    pinchStartDist: number;
    pinchStartFocalX: number;
    pinchStartFocalY: number;
    pinchFocalX: number;
    pinchFocalY: number;
    pinchLastRatio: number;
  }>({
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    startTime: 0,
    hadOverlayOrSelection: false,
    maxTouches: 0,
    startTarget: null,
    pinchStartDist: 0,
    pinchStartFocalX: 0,
    pinchStartFocalY: 0,
    pinchFocalX: 0,
    pinchFocalY: 0,
    pinchLastRatio: 1,
  });

  const cancelPendingSingleTap = useCallback(() => {
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, []);

  const wasRecentTouch = useCallback(() => {
    return Date.now() - lastTouchEndTimeRef.current < 480;
  }, []);

  useEffect(() => {
    const target = options.externalTarget ?? options.targetRef.current;
    if (!target || options.enabled === false) {
      return;
    }

    const onTouchStart = (e: Event) => {
      const te = e as TouchEvent;
      const opts = optsRef.current;
      const s = touchSessionRef.current;
      const now = Date.now();

      if (te.touches.length >= 2 && opts.onPinchMove) {
        te.preventDefault();
        cancelPendingSingleTap();
        const t0 = te.touches[0]!;
        const t1 = te.touches[1]!;
        const dist = Math.max(12, touchDistance(t0, t1));
        const focalX = (t0.clientX + t1.clientX) / 2;
        const focalY = (t0.clientY + t1.clientY) / 2;
        phaseRef.current = 'pinching';
        s.maxTouches = Math.max(s.maxTouches, te.touches.length);
        s.pinchStartDist = dist;
        s.pinchStartFocalX = focalX;
        s.pinchStartFocalY = focalY;
        s.pinchFocalX = focalX;
        s.pinchFocalY = focalY;
        s.pinchLastRatio = 1;
        setSwipeOffsetPx(0);
        setIsPinching(true);
        opts.onPinchStart?.({ focalX, focalY });
        return;
      }

      if (te.touches.length === 1) {
        const t = te.touches[0]!;
        const hasSel = opts.hasSelection();
        s.startX = t.clientX;
        s.startY = t.clientY;
        s.lastX = t.clientX;
        s.lastY = t.clientY;
        s.startTime = now;
        s.maxTouches = 1;
        s.startTarget = te.target;
        s.hadOverlayOrSelection = Boolean(opts.hasActiveOverlay || hasSel);
        phaseRef.current = hasSel ? 'selecting' : 'pressing';
      }
    };

    const onTouchMove = (e: Event) => {
      const te = e as TouchEvent;
      const opts = optsRef.current;
      const s = touchSessionRef.current;

      if (phaseRef.current === 'pinching') {
        te.preventDefault();
        if (te.touches.length >= 2 && opts.onPinchMove) {
          const t0 = te.touches[0]!;
          const t1 = te.touches[1]!;
          const dist = Math.max(12, touchDistance(t0, t1));
          const ratio = Math.min(4.5, Math.max(0.45, dist / Math.max(12, s.pinchStartDist)));
          const focalX = (t0.clientX + t1.clientX) / 2;
          const focalY = (t0.clientY + t1.clientY) / 2;
          s.pinchLastRatio = ratio;
          s.pinchFocalX = focalX;
          s.pinchFocalY = focalY;
          opts.onPinchMove({
            ratio,
            focalX,
            focalY,
            deltaX: focalX - s.pinchStartFocalX,
            deltaY: focalY - s.pinchStartFocalY,
          });
        }
        return;
      }

      if (te.touches.length !== 1) {
        return;
      }
      const t = te.touches[0]!;
      s.lastX = t.clientX;
      s.lastY = t.clientY;

      if (phaseRef.current === 'selecting' || opts.hasSelection()) {
        phaseRef.current = 'selecting';
        setSwipeOffsetPx(0);
        return;
      }

      const dx = t.clientX - s.startX;
      const dy = t.clientY - s.startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (phaseRef.current === 'pressing' && (absX > 10 || absY > 10)) {
        const vw = window.innerWidth || 0;
        const inEdgeGuard = s.startX <= EDGE_GUARD_PX || (vw > 0 && s.startX >= vw - EDGE_GUARD_PX);
        const effectivelyZoomed = opts.isZoomed || Boolean(opts.hasHorizontalOverflow?.());
        if (
          opts.layout === 'paginated' &&
          !effectivelyZoomed &&
          !inEdgeGuard &&
          !s.hadOverlayOrSelection &&
          absX > absY * 1.5
        ) {
          phaseRef.current = 'swiping-page';
        } else {
          phaseRef.current = 'panning';
        }
      }

      if (phaseRef.current === 'swiping-page') {
        // Leggero feedback elastico in trascinamento senza bloccare la naturalezza
        const damped = Math.max(-72, Math.min(72, Math.round(dx * 0.38)));
        setSwipeOffsetPx(damped);
      }
    };

    const onTouchEnd = (e: Event) => {
      const te = e as TouchEvent;
      const opts = optsRef.current;
      const s = touchSessionRef.current;
      const now = Date.now();
      lastTouchEndTimeRef.current = now;

      if (phaseRef.current === 'pinching') {
        if (te.touches.length === 0) {
          phaseRef.current = 'idle';
          pinchCooldownUntilRef.current = now + PINCH_COOLDOWN_MS;
          setIsPinching(false);
          opts.onPinchEnd?.({
            ratio: s.pinchLastRatio,
            focalX: s.pinchFocalX,
            focalY: s.pinchFocalY,
            deltaX: s.pinchFocalX - s.pinchStartFocalX,
            deltaY: s.pinchFocalY - s.pinchStartFocalY,
          });
        }
        return;
      }

      if (te.touches.length > 0) {
        return;
      }

      const activePhase = phaseRef.current;
      phaseRef.current = 'idle';
      setSwipeOffsetPx(0);

      if (now < pinchCooldownUntilRef.current || s.maxTouches >= 2) {
        return;
      }

      if (activePhase === 'selecting' || opts.hasSelection()) {
        return;
      }

      const changed = te.changedTouches[0];
      const endX = changed ? changed.clientX : s.lastX;
      const endY = changed ? changed.clientY : s.lastY;
      const dx = endX - s.startX;
      const dy = endY - s.startY;
      const moved = Math.hypot(dx, dy);
      const durationMs = now - s.startTime;

      // 1. Gestione swipe pagina orizzontale (istantaneo, zero timer)
      if (activePhase === 'swiping-page') {
        const decision = evaluatePageSwipe({
          dx,
          dy,
          durationMs,
          startX: s.startX,
          viewportWidth: window.innerWidth || 0,
          layout: opts.layout,
          isZoomed: opts.isZoomed || Boolean(opts.hasHorizontalOverflow?.()),
          edgeGuardPx: EDGE_GUARD_PX,
        });
        if (decision === 'next') {
          opts.onNextPage();
          return;
        }
        if (decision === 'prev') {
          opts.onPrevPage();
          return;
        }
      }

      // 2. Se si è mosso oltre la soglia di tap o è stato un long-press, fermati qui
      if (moved > MAX_TAP_MOVE_PX || durationMs > MAX_TAP_DURATION_MS) {
        return;
      }

      // 3. Ignora tap su elementi interattivi (link, bottoni, input)
      const targetEl = s.startTarget as HTMLElement | null;
      if (targetEl?.closest?.('a, button, input, textarea, select')) {
        return;
      }

      // 4. Hit-test personalizzato (es. tap su una sottolineatura esistente)
      if (opts.onTapHitTest?.({ clientX: endX, clientY: endY }, s.startTarget)) {
        cancelPendingSingleTap();
        lastTapRef.current = null;
        return;
      }

      // 5. Regola «1° tocco pulisce selezione/overlay, 2° tocco agisce»
      if (s.hadOverlayOrSelection || opts.hasActiveOverlay) {
        cancelPendingSingleTap();
        lastTapRef.current = null;
        opts.onDismissOverlay?.();
        return;
      }

      // 6. Riconoscimento doppio tap (solo se abilitato, es. zoom intelligente su PDF)
      if (opts.onDoubleTap) {
        const prevTap = lastTapRef.current;
        if (
          prevTap &&
          now - prevTap.time <= DOUBLE_TAP_WINDOW_MS &&
          Math.hypot(endX - prevTap.x, endY - prevTap.y) <= 32
        ) {
          cancelPendingSingleTap();
          lastTapRef.current = null;
          opts.onDoubleTap({ clientX: endX, clientY: endY });
          return;
        }
        lastTapRef.current = { time: now, x: endX, y: endY };
      }

      const containerEl = opts.targetRef.current;
      const rect = containerEl?.getBoundingClientRect();
      const zone = resolveTouchTapZone(
        endX,
        rect?.left ?? 0,
        rect?.width ?? window.innerWidth,
        opts.layout,
        opts.isZoomed
      );

      const runTapAction = () => {
        if (optsRef.current.hasSelection() || optsRef.current.hasActiveOverlay) {
          return;
        }
        if (zone === 'prev') {
          optsRef.current.onPrevPage();
        } else if (zone === 'next') {
          optsRef.current.onNextPage();
        } else {
          optsRef.current.onToggleChrome();
        }
      };

      // Su EPUB o senza double-tap, esecuzione immediata (0 ms → snello!)
      if (!opts.onDoubleTap) {
        runTapAction();
        return;
      }

      cancelPendingSingleTap();
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        runTapAction();
      }, DOUBLE_TAP_WINDOW_MS);
    };

    const onTouchCancel = () => {
      cancelPendingSingleTap();
      phaseRef.current = 'idle';
      setSwipeOffsetPx(0);
      setIsPinching(false);
    };

    const onSafariGesture = (e: Event) => {
      if (optsRef.current.onPinchMove) {
        e.preventDefault();
      }
    };

    target.addEventListener('touchstart', onTouchStart, { passive: false });
    target.addEventListener('touchmove', onTouchMove, { passive: false });
    target.addEventListener('touchend', onTouchEnd, { passive: true });
    target.addEventListener('touchcancel', onTouchCancel, { passive: true });
    target.addEventListener('gesturestart', onSafariGesture, { passive: false });
    target.addEventListener('gesturechange', onSafariGesture, { passive: false });

    return () => {
      cancelPendingSingleTap();
      target.removeEventListener('touchstart', onTouchStart);
      target.removeEventListener('touchmove', onTouchMove);
      target.removeEventListener('touchend', onTouchEnd);
      target.removeEventListener('touchcancel', onTouchCancel);
      target.removeEventListener('gesturestart', onSafariGesture);
      target.removeEventListener('gesturechange', onSafariGesture);
    };
  }, [cancelPendingSingleTap, options.enabled, options.externalTarget, options.targetRef]);

  return {
    swipeOffsetPx,
    isPinching,
    wasRecentTouch,
    cancelPendingSingleTap,
  };
}
