import { type RefObject, useEffect } from 'react';

interface AutoGrowOptions {
  minHeightPx?: number;
  maxHeightPx?: number;
}

/**
 * Ridimensiona fluidamente una textarea al contenuto digitato senza salti di layout.
 * Compatibile anche con ambienti senza layout engine (es. jsdom nei test unitari).
 */
export function useAutoGrowTextarea(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  { minHeightPx = 44, maxHeightPx = 180 }: AutoGrowOptions = {}
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    el.style.height = 'auto';
    const measured = el.scrollHeight;
    if (measured > 0) {
      const clamped = Math.min(maxHeightPx, Math.max(minHeightPx, measured));
      el.style.height = `${clamped}px`;
      el.style.overflowY = measured > maxHeightPx ? 'auto' : 'hidden';
    } else {
      el.style.height = `${minHeightPx}px`;
      el.style.overflowY = 'hidden';
    }
  }, [maxHeightPx, minHeightPx, ref, value]);
}
