// Keeping the click that ends a gesture from being read as a click.
//
// A browser dispatches `click` at the common ancestor of the mousedown and the
// mouseup, so a marquee, a clip drag or a trim let go over empty timeline ends
// in a click on the track area, which `useTimelineSeek` would answer by moving
// the playhead there and clearing the selection (ESCSUITE-168, ESCSUITE-667).
// The gesture marks itself finished on its mouseup and the click handler
// consumes the mark.
//
// That click does not always reach the track area: a release over the header
// column or the ruler puts it on an ancestor of both. So arming also binds a
// one-shot `document` click listener that clears the mark wherever the click
// lands. It is a bubble-phase `document` listener so that it runs after React's
// own handlers, which are delegated below `document`. And a click can fail to
// fire at all (the pressed element left the page), so every new press clears a
// leftover mark too.
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { exceedsMarqueeThreshold } from './timelineGeometry';

/** Where a pointer is, as a mouse event says it. */
interface PointerPoint {
  clientX: number;
  clientY: number;
}

export interface GestureClickGuard {
  /** A new press: the last gesture's click has landed by now, or never will. */
  clear: () => void;
  /** Mark the gesture finished, so the click that follows is not acted on. */
  arm: () => void;
  /** `clear`, and remember where a clip drag or a trim started. */
  press: (e: PointerPoint) => void;
  /** Note whether the pointer has travelled far enough to be a drag. */
  move: (e: PointerPoint) => void;
  /**
   * `arm`, but only for a press that travelled or was let go off the clip it
   * grabbed: a trim of a pixel or two can end beside the clip. A plain click
   * on the clip stays one.
   */
  release: (e: MouseEvent, clipId: string) => void;
}

export function useGestureClickGuard(justFinishedRef: RefObject<boolean>): GestureClickGuard {
  /** The one-shot click listener while it is pending, so it can be given back. */
  const listenerRef = useRef<(() => void) | null>(null);
  const originRef = useRef<PointerPoint | null>(null);
  const travelledRef = useRef(false);

  const guard = useMemo<GestureClickGuard>(() => {
    const unbind = () => {
      if (listenerRef.current) {
        document.removeEventListener('click', listenerRef.current);
        listenerRef.current = null;
      }
    };
    const clear = () => {
      justFinishedRef.current = false;
    };
    const arm = () => {
      unbind();
      justFinishedRef.current = true;
      const listener = () => {
        justFinishedRef.current = false;
        listenerRef.current = null;
      };
      listenerRef.current = listener;
      document.addEventListener('click', listener, { once: true });
    };
    return {
      clear,
      arm,
      press: ({ clientX, clientY }) => {
        clear();
        originRef.current = { clientX, clientY };
        travelledRef.current = false;
      },
      move: ({ clientX, clientY }) => {
        const origin = originRef.current;
        if (origin && exceedsMarqueeThreshold(clientX - origin.clientX, clientY - origin.clientY)) {
          travelledRef.current = true;
        }
      },
      release: ({ target }, clipId) => {
        const offClip =
          target instanceof Element &&
          target.closest('[data-clip-id]')?.getAttribute('data-clip-id') !== clipId;
        if (travelledRef.current || offClip) arm();
        originRef.current = null;
        travelledRef.current = false;
      },
    };
  }, [justFinishedRef]);

  // A project load or an undo can take the timeline away before the click.
  useEffect(
    () => () => {
      if (listenerRef.current) document.removeEventListener('click', listenerRef.current);
    },
    []
  );

  return guard;
}
