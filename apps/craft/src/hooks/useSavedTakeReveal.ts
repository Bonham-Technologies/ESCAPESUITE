// Showing the user the take that was just saved (ESCSUITE-669).
//
// On a laptop-height window the library sits below the fold of the sidebar, so
// a finished take's row landed out of sight and Stop seemed to do nothing. The
// store names the take a save has just listed (`savedTakeId`); this hook brings
// its row into view and takes the name away again a few seconds later, which
// drops the row's "New" mark and empties the announcement with it.
//
// It never calls `focus()`: the user may be about to record again, or typing.
import { useEffect, useRef, type RefObject } from 'react';
import { useRecorderStore } from '../store/recorderStore';

/** How long a saved take stays marked as new while the page is on screen. */
export const SAVED_TAKE_MARK_MS = 8000;

export interface SavedTakeReveal {
  /** The take just saved (its primary row's id), or null. */
  savedTakeId: string | null;
  /** For that take's primary row. */
  savedRowRef: RefObject<HTMLDivElement | null>;
}

export function useSavedTakeReveal(): SavedTakeReveal {
  const savedTakeId = useRecorderStore((s) => s.savedTakeId);
  const clearSavedTake = useRecorderStore((s) => s.clearSavedTake);
  const savedRowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (savedTakeId === null) return;

    // `nearest` moves nothing when the row is already in view. A hidden page
    // draws no frames to animate a scroll with, so it jumps as well.
    const jump =
      document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    savedRowRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: jump ? 'instant' : 'smooth',
    });

    // Only time on screen counts. A take stopped from the browser's own "Stop
    // sharing" bar, or the floating window, is often saved while this tab is
    // behind the one it recorded, and the mark has to outlast that.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const restartTimer = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(clearSavedTake, SAVED_TAKE_MARK_MS);
    };
    restartTimer();
    document.addEventListener('visibilitychange', restartTimer);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', restartTimer);
    };
  }, [savedTakeId, clearSavedTake]);

  return { savedTakeId, savedRowRef };
}
