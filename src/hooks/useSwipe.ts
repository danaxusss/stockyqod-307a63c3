import { useRef, type PointerEvent } from 'react';

/** Horizontal distance (px) a finger must travel to count as a swipe. */
export const SWIPE_MIN_DISTANCE = 40;

/**
 * Pointer handlers that call onPrev / onNext on a horizontal swipe (finger
 * or mouse drag). A mostly vertical move (scrolling) is ignored. `swiped()`
 * tells a click handler on the same element to ignore the click that ends
 * a swipe.
 */
export function useSwipe(onPrev: () => void, onNext: () => void, enabled = true) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const justSwiped = useRef(false);
  const handlers = {
    onPointerDown: (event: PointerEvent) => {
      if (!enabled) return;
      start.current = { x: event.clientX, y: event.clientY };
      justSwiped.current = false;
    },
    onPointerUp: (event: PointerEvent) => {
      const from = start.current;
      start.current = null;
      if (!enabled || !from) return;
      const dx = event.clientX - from.x;
      const dy = event.clientY - from.y;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      if (Math.abs(dx) < SWIPE_MIN_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      justSwiped.current = true;
      if (dx < 0) onNext(); else onPrev();
    },
    onPointerCancel: () => { start.current = null; },
  };
  const swiped = () => {
    const value = justSwiped.current;
    justSwiped.current = false;
    return value;
  };
  return { handlers, swiped };
}

/** The index before / after `index` in a list of `total`, wrapping around. */
export const prevIndex = (index: number, total: number) => (index - 1 + total) % total;
export const nextIndex = (index: number, total: number) => (index + 1) % total;
