// Says when a marker is deleted, and when undo brings it back (ESCSUITE-732).
//
// A marker flag goes at once on a double-click or Delete, easily by accident,
// so the toast says that it went and which keys bring it back; the toast is a
// live region, so a screen reader hears both. It reads the store's history
// rather than being called by the ruler: the same step is undone and redone
// from the toolbar and the keyboard too.
//
// Its effect only subscribes: nothing re-renders until there is a notice.
import { useEffect } from 'react';
import { useEditorStore } from '../store/projectStore';
import type { EditorState, Marker } from '../store/types';
import { formatTime } from '../utils/timeUtils';
import { chordLabel, currentShortcutPlatform } from '../utils/shortcutKeys';
import type { ShowNotification } from './useNotification';

/** A marker as a sentence names it: by its label, or by its time when it has none. */
function markerName(marker: Marker): string {
  return marker.label ? `Marker “${marker.label}”` : `Marker at ${formatTime(marker.time)}`;
}

/** The marker the newest undo step deleted, if that is what it did. */
function deletedByLastStep({ history }: EditorState): Marker | undefined {
  return history.past[history.past.length - 1]?.removedMarkers?.[0];
}

export function useMarkerNotices(showNotification: ShowNotification): void {
  useEffect(
    () =>
      useEditorStore.subscribe((state, previous) => {
        if (state.markers === previous.markers) return;
        const has = (at: EditorState, marker: Marker) => at.markers.some((m) => m.id === marker.id);

        const back = deletedByLastStep(previous);
        if (back && has(state, back) && !has(previous, back)) {
          showNotification(`${markerName(back)} is back.`, 'info');
        }
        // Undoing a later step lands on the deletion's entry again, but the
        // marker had gone before that.
        const gone = deletedByLastStep(state);
        if (gone && !has(state, gone) && has(previous, gone)) {
          const undoKeys = chordLabel('Z', currentShortcutPlatform());
          showNotification(`${markerName(gone)} deleted. ${undoKeys} brings it back.`, 'info');
        }
      }),
    [showNotification]
  );
}
