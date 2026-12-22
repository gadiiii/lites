import { useSyncExternalStore } from 'react';

/** Layout breakpoints (px). Tablet-portrait and below is "compact". */
export const BP = { compact: 900, narrow: 640, short: 500 } as const;

function subscribe(cb: () => void) {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
}

/** Current layout; re-renders only when the window crosses a breakpoint. */
export function useViewportClass(): 'wide' | 'compact' | 'narrow' {
  return useSyncExternalStore(subscribe, () => {
    const w = window.innerWidth;
    // A phone on its side has no height for bottom tabs and docked controls
    if (w >= BP.narrow && window.innerHeight < BP.short) return 'wide';
    return w < BP.narrow ? 'narrow' : w < BP.compact ? 'compact' : 'wide';
  });
}

const coarseQuery = typeof window !== 'undefined' ? window.matchMedia('(pointer: coarse)') : null;

/** True on touch-first devices (phones, iPads) — size targets for fingers. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    (cb) => {
      coarseQuery?.addEventListener('change', cb);
      return () => coarseQuery?.removeEventListener('change', cb);
    },
    () => coarseQuery?.matches ?? false,
  );
}
