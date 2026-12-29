// The editor's global keyboard shortcuts: one `keydown` listener on `window`
// holding an ordered cascade of `if`s.
//
// **The order of the branches is the behaviour.** `c` sits below Ctrl+C, `v`
// below Ctrl+V and `o` below Ctrl+O, so each bare letter only ever sees the
// chords that fell through; the Escape cascade runs shortcuts sheet → crop mode
// → Zoom to region → in/out points → multi-selection → single selection, and tests assert
// exactly that sequence. The block moves as one unit; nothing in it is reordered.
//
// Above the whole cascade sits `modalOpen`: while a dialog is up, the editor
// behind it takes no key at all. The transport's own window listener
// (`components/Preview/PlaybackControls.tsx`) carries the same gate, because
// Space and the arrows live there rather than here.
//
// Its effect is the editor's **fifth** (the autosave binds the third and the
// fourth), so `App` calls this hook seventh.
//
// The deps array is the one the effect carried inline, character for
// character. It lists `clips.length`, which is all the Ctrl+E and Shift+E
// branches read. Ctrl+B does not read the `clips` prop: it looks the clip up in
// `useEditorStore.getState().project.timeline.clips` at keypress time, so a
// trim, move or retime that leaves the count alone cannot make it split a
// clip as it was before the edit (ESCSUITE-593).
//
// The playhead is read through `useEditorStore.getState().currentTime` in four
// branches rather than subscribed to. That is load-bearing: a `currentTime`
// selector anywhere in `App`'s tree re-renders the whole timeline every
// playback tick (`App.rerender.test.tsx`).
import { useEffect } from 'react';
import { singleKeyIsOff } from '@escapesuite/shared/utils';
import { useEditorStore } from '../store/projectStore';
import { clipCountMessage, formatTimeForNotification } from './appFormat';
import { anyClipOnLockedTrack, lockedTrackIds } from '../store/trackLock';
import type { Clip, ToolType } from '../store/types';
import type { ShowNotification } from './useNotification';

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'number', 'tel']);

/**
 * Whether a keystroke aimed at `target` is text being typed (ESCSUITE-247).
 *
 * Only these targets need the shortcuts' exemption: a `textarea`, a
 * contenteditable element and an `input` that takes text. A range, checkbox,
 * radio, colour, file or button input and a `select` have no text to protect,
 * and focus sits on exactly those right after a slider, select or checkbox
 * edit — where Ctrl+Z has to keep working. `input.type` reads `'text'` for an
 * absent or unknown `type` attribute, so those count as text entry too.
 *
 * `PlaybackControls`' own typing guard uses this predicate so the two window
 * listeners cannot disagree about what typing is.
 */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(target.type);
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable === true)
  );
}

/**
 * Every unmodified key this cascade binds, as `e.key` reports it. The shortcut
 * sheet is pinned against this list (`KeyboardShortcuts.test.tsx`), and
 * `useAppKeyboardShortcuts.test.ts` proves each one is claimed, so a key
 * cannot be listed on the sheet without being bound (ESCSUITE-247). Nothing
 * enumerates the cascade's arms, so add a key here when you bind one.
 */
export const BOUND_SINGLE_KEYS: readonly string[] = [
  'v', 'c', 'b', 's', 'k', 'l', 'm', 'i', 'o', '+', '=', '-', '?', 'Delete', 'Backspace', 'Escape',
];

/**
 * Every Ctrl/Cmd chord this cascade binds: the letter as `e.key.toLowerCase()`
 * reports it, and whether Shift is part of the chord (redo has two spellings,
 * Ctrl+Y and Ctrl+Shift+Z). The shortcut sheet's Ctrl rows and the File menu's
 * hints are pinned against this list, so a chord cannot be shown without being
 * bound (ESCSUITE-269: Ctrl+N was shown for ten sweeps and the browser keeps it
 * for a new window). Nothing enumerates the cascade's arms, so add a chord here
 * when you bind one — and never one the browser reserves (N, T, W).
 */
export const BOUND_CHORDS: readonly { readonly key: string; readonly shift: boolean }[] = [
  { key: 'z', shift: false },
  { key: 'z', shift: true },
  { key: 'y', shift: false },
  { key: 'c', shift: false },
  { key: 'v', shift: false },
  { key: 'd', shift: false },
  { key: 's', shift: false },
  { key: 'o', shift: false },
  { key: 'e', shift: false },
  { key: 'b', shift: false },
  { key: 'm', shift: false },
];

/**
 * Every Shift+letter key (no Ctrl/Cmd) this cascade binds, the letter as
 * `e.key.toLowerCase()` reports it (ESCSUITE-568). The shortcut sheet's
 * Shift rows and the File menu's Shift hints are pinned against this list,
 * and the hook's test proves each is claimed.
 */
export const BOUND_SHIFT_KEYS: readonly string[] = ['m', 'e'];

/** Everything the cascade reads or calls. */
export interface AppKeyboardShortcutsDeps {
  canUndo: () => boolean;
  canRedo: () => boolean;
  undo: () => void;
  redo: () => void;
  selectedClipId: string | null;
  /** `alone` (Alt held) acts on the clip only, not its linked clips (ESCSUITE-355). */
  removeClipFromTimeline: (clipId: string, alone?: boolean) => boolean;
  rippleDeleteClip: (clipId: string, alone?: boolean) => boolean;
  activeTool: ToolType;
  duplicateClip: (clipId: string) => void;
  /**
   * Both are `async` at the source (`useProjectActions`), so the type is widened to
   * accept a promise: the shortcut fires and forgets, but an `await` added here — or a
   * caller that wants to chain one — must type-check rather than be silently narrowed.
   */
  handleSaveProject: () => void | Promise<void>;
  handleLoadProject: () => void | Promise<void>;
  /** Save the playhead's frame as a PNG: Shift+E (ESCSUITE-568). Gated on `clips.length`, like Ctrl+E. */
  handleExportFrame: () => void | Promise<void>;
  /** The timeline's clips: only the count is read (it gates Ctrl+E and Shift+E); Ctrl+B reads the store at keypress time. */
  clips: Clip[];
  handleZoomIn: () => void;
  handleZoomOut: () => void;
  showNotification: ShowNotification;
  /**
   * True while a modal is on screen — the export dialog, the shortcuts sheet or
   * the session-restore prompt. A dialog is modal, so nothing behind it may act
   * on a key: Space used to start playback, Delete used to remove the selected
   * clip and Ctrl+Z used to undo, all from behind a dialog the user could not
   * see past. Each modal owns whichever keys are its own — the export dialog's
   * Escape never reaches this listener at all, because `useDialogBehaviour`
   * stops it in the capture phase, and the shortcuts sheet binds its own
   * Escape and `?` for the same reason.
   */
  modalOpen: boolean;
  keyframePanelOpen: boolean;
  setKeyframePanelOpen: (open: boolean) => void;
  setSelectedClipId: (id: string | null) => void;
  setActiveTool: (tool: ToolType) => void;
  snapEnabled: boolean;
  setSnapEnabled: (enabled: boolean) => void;
  addMarker: (time: number) => void;
  goToNextMarker: () => void;
  goToPreviousMarker: () => void;
  showShortcuts: boolean;
  setShowShortcuts: (open: boolean) => void;
  setShowExport: (open: boolean) => void;
  splitClip: (clipId: string, splitTime: number, alone?: boolean) => void;
  selectedClipIds: Set<string>;
  deleteSelectedClips: (alone?: boolean) => boolean;
  copySelectedClips: () => void;
  pasteClips: () => boolean;
  clipboard: Clip[] | null;
  clearMultiSelection: () => void;
  setInPoint: (time: number) => void;
  setOutPoint: (time: number) => void;
  clearInOutPoints: () => void;
  inPoint: number | null;
  outPoint: number | null;
  /** The clip the preview's crop mode is open on, and how to close it (ESCSUITE-157). */
  cropClipId: string | null;
  setCropClipId: (clipId: string | null) => void;
  /** The clip the preview's Zoom to region tool is open on, and how to close it (ESCSUITE-475). */
  zoomRegionClipId: string | null;
  setZoomRegionClipId: (clipId: string | null) => void;
}

export function useAppKeyboardShortcuts({
  canUndo,
  canRedo,
  undo,
  redo,
  selectedClipId,
  removeClipFromTimeline,
  rippleDeleteClip,
  activeTool,
  duplicateClip,
  handleSaveProject,
  handleLoadProject,
  handleExportFrame,
  clips,
  handleZoomIn,
  handleZoomOut,
  showNotification,
  modalOpen,
  keyframePanelOpen,
  setKeyframePanelOpen,
  setSelectedClipId,
  setActiveTool,
  snapEnabled,
  setSnapEnabled,
  addMarker,
  goToNextMarker,
  goToPreviousMarker,
  showShortcuts,
  setShowShortcuts,
  setShowExport,
  splitClip,
  selectedClipIds,
  deleteSelectedClips,
  copySelectedClips,
  pasteClips,
  clipboard,
  clearMultiSelection,
  setInPoint,
  setOutPoint,
  clearInOutPoints,
  inPoint,
  outPoint,
  cropClipId,
  setCropClipId,
  zoomRegionClipId,
  setZoomRegionClipId,
}: AppKeyboardShortcutsDeps): void {
  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Skip if typing text (a slider, select or checkbox is not typing)
      if (isTextEntryTarget(e.target)) {
        return;
      }

      // A modal is in front; the app behind it is not taking keys.
      if (modalOpen) {
        return;
      }

      // One letter or punctuation key, Shift or not, while the shortcut sheet's
      // switch is off (ESCSUITE-663): `BOUND_SINGLE_KEYS`' characters and all of
      // `BOUND_SHIFT_KEYS`. Read at the press, so no listener is re-bound for it.
      if (singleKeyIsOff('escapeartist', e)) {
        return;
      }

      // Read the lock on demand — the same reason `currentTime` is read through
      // `getState()` rather than subscribed to (see the file banner): a `tracks`
      // dependency here would re-run this whole effect, and re-render the app,
      // on every lock toggle, for a question five branches ask only once each,
      // right before they would otherwise act on a clip the store has already
      // refused to touch.
      const lockedIn = (ids: Iterable<string>) => {
        const { clips: currentClips, tracks } = useEditorStore.getState().project.timeline;
        return anyClipOnLockedTrack(currentClips, tracks, ids);
      };

      // Ctrl/Cmd + Z = Undo
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (canUndo()) {
          // Before the step, so a step with its own notice (a marker brought
          // back, ESCSUITE-732) is the one that shows.
          showNotification('Undo', 'info');
          undo();
        }
        return;
      }

      // Ctrl/Cmd + Shift + Z or Ctrl/Cmd + Y = Redo
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        if (canRedo()) {
          showNotification('Redo', 'info');
          redo();
        }
        return;
      }

      // Delete or Backspace = Delete selected clip(s)
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedClipIds.size > 0) {
          e.preventDefault();
          if (lockedIn(selectedClipIds)) {
            showNotification('Track is locked', 'info');
            return;
          }
          // ESCSUITE-101: a selection that named only clips already gone
          // (an id left stale by something other than this Delete) refuses
          // silently — there is nothing to announce, the same way a pointer
          // veto is silent elsewhere in this file.
          if (deleteSelectedClips(e.altKey)) {
            showNotification(clipCountMessage(selectedClipIds.size, 'deleted'), 'info');
          }
          return;
        } else if (selectedClipId) {
          e.preventDefault();
          if (lockedIn([selectedClipId])) {
            showNotification('Track is locked', 'info');
            return;
          }
          if (activeTool === 'ripple') {
            if (rippleDeleteClip(selectedClipId, e.altKey)) {
              showNotification('Clip deleted (ripple)', 'info');
            } else if (useEditorStore.getState().project.timeline.clips.some((c) => c.id === selectedClipId)) {
              // As for a plain delete, a stale selection has nothing to announce.
              showNotification('Could not ripple delete. Check for locked tracks or clips in the way.', 'info');
            }
          } else if (removeClipFromTimeline(selectedClipId, e.altKey)) {
            // ESCSUITE-115: an id that names no clip (a stale selection, the
            // same way deleteSelectedClips's above can be) refuses silently —
            // nothing to announce; the toast is for a clip that actually went.
            showNotification('Clip deleted', 'info');
          }
          return;
        }
      }

      // Every chord compares the letter case-insensitively (Caps Lock, and Shift on
      // Windows/Linux, change what `e.key` reports) and refuses Shift outright:
      // Shift is a separate discriminator, so Ctrl+Shift+<letter> stays the
      // browser's. Redo is the one chord that asks for it.
      // Ctrl/Cmd + C = Copy selected clips
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'c') {
        if (selectedClipIds.size > 0) {
          e.preventDefault();
          copySelectedClips();
          showNotification(clipCountMessage(selectedClipIds.size, 'copied'), 'info');
          return;
        }
      }

      // Ctrl/Cmd + V = Paste clips
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'v') {
        if (clipboard && clipboard.length > 0) {
          e.preventDefault();
          // The clones haven't landed on the timeline yet, so `lockedIn` (which
          // looks a clip's *current* trackId up by id) is the wrong shape here —
          // ask about the clipboard clones' own `trackId` instead.
          const locked = lockedTrackIds(useEditorStore.getState().project.timeline.tracks);
          if (clipboard.some((clip) => locked.has(clip.trackId))) {
            showNotification('Track is locked', 'info');
            return;
          }
          // ESCSUITE-100: a clone can also refuse because its clipboard
          // trackId names no track at all (a project load replaced the
          // tracks) — the lock check above can't see that, so the store's own
          // all-or-nothing refusal is the one source of truth here.
          if (!pasteClips()) {
            showNotification('Nothing to paste here', 'info');
            return;
          }
          showNotification(clipCountMessage(clipboard.length, 'pasted'), 'info');
          return;
        }
      }

      // Ctrl/Cmd + D = Duplicate selected clip
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'd' && selectedClipId) {
        e.preventDefault();
        if (lockedIn([selectedClipId])) {
          showNotification('Track is locked', 'info');
          return;
        }
        duplicateClip(selectedClipId);
        showNotification('Clip duplicated', 'info');
        return;
      }

      // Ctrl/Cmd + S = Save project
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveProject();
        return;
      }

      // Ctrl/Cmd + O = Open project
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleLoadProject();
        return;
      }

      // Ctrl/Cmd + E = Export
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'e' && clips.length > 0) {
        e.preventDefault();
        setShowExport(true);
        return;
      }

      // Shift+E = Export Frame (ESCSUITE-568). Shift alone: Ctrl+Shift+E stays
      // the browser's, like every Ctrl+Shift chord. The keydown is the user
      // activation the save picker needs. A held key repeats the keydown: only
      // the press starts an export (ESCSUITE-572).
      if (e.key.toLowerCase() === 'e' && e.shiftKey && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && clips.length > 0) {
        e.preventDefault();
        handleExportFrame();
        return;
      }

      // + or = = Zoom in (Ctrl/Cmd + = is the browser's own page zoom)
      if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleZoomIn();
        return;
      }

      // - = Zoom out (Ctrl/Cmd + - is the browser's own page zoom)
      if (e.key === '-' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleZoomOut();
        return;
      }

      // K = Toggle keyframe panel
      if (e.key === 'k' && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        e.preventDefault();
        setKeyframePanelOpen(!keyframePanelOpen);
        showNotification(keyframePanelOpen ? 'Keyframe panel closed' : 'Keyframe panel opened', 'info');
        return;
      }

      // L = Toggle loop playback (ESCSUITE-597). Read and written through the
      // store, like the playhead: the Toolbar button owns the same flag, and a
      // subscription here would re-render the app on every toggle.
      if (e.key === 'l' && !e.ctrlKey && !e.shiftKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const { loopPlayback, setLoopPlayback } = useEditorStore.getState();
        setLoopPlayback(!loopPlayback);
        showNotification(loopPlayback ? 'Loop Off' : 'Loop On', 'info');
        return;
      }

      // V = Selection tool
      if ((e.key === 'v' || e.key === 'V') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setActiveTool('select');
        showNotification('Selection Tool', 'info');
        return;
      }

      // C = Razor tool
      if (e.key === 'c' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setActiveTool('razor');
        showNotification('Razor Tool', 'info');
        return;
      }

      // B = Ripple edit tool (Ctrl+B is the split below, not this)
      if ((e.key === 'b' || e.key === 'B') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setActiveTool('ripple');
        showNotification('Ripple Edit Tool', 'info');
        return;
      }

      // S = Toggle snapping
      if (e.key === 's' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setSnapEnabled(!snapEnabled);
        showNotification(snapEnabled ? 'Snapping Off' : 'Snapping On', 'info');
        return;
      }

      // Ctrl+B = Split clip at playhead; Ctrl+Alt+B splits it alone, leaving
      // its linked clips whole (ESCSUITE-355). Alt changes what `e.key`
      // reports for a letter on macOS (Option+B is '∫'), so the Alt chord is
      // matched on the physical key.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key.toLowerCase() === 'b' || (e.altKey && e.code === 'KeyB')) && selectedClipId) {
        e.preventDefault();
        if (lockedIn([selectedClipId])) {
          showNotification('Track is locked', 'info');
          return;
        }
        const clip = useEditorStore.getState().project.timeline.clips.find(c => c.id === selectedClipId);
        if (clip) {
          const splitTime = useEditorStore.getState().currentTime - clip.timelinePosition;
          if (splitTime > 0 && splitTime < clip.duration) {
            splitClip(selectedClipId, splitTime, e.altKey);
            showNotification('Clip split', 'info');
          }
        }
        return;
      }

      // M = Add marker (without modifiers)
      if (e.key === 'm' && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        e.preventDefault();
        addMarker(useEditorStore.getState().currentTime);
        showNotification('Marker added', 'info');
        return;
      }

      // Shift+M = Go to next marker
      if (e.key.toLowerCase() === 'm' && e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        goToNextMarker();
        return;
      }

      // Ctrl+M = Go to previous marker
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        goToPreviousMarker();
        return;
      }

      // I = Set in point at playhead
      if (e.key === 'i' && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        e.preventDefault();
        const inAt = useEditorStore.getState().currentTime;
        setInPoint(inAt);
        showNotification(`In point: ${formatTimeForNotification(inAt)}`, 'info');
        return;
      }

      // O = Set out point at playhead
      if (e.key === 'o' && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        e.preventDefault();
        const outAt = useEditorStore.getState().currentTime;
        setOutPoint(outAt);
        showNotification(`Out point: ${formatTimeForNotification(outAt)}`, 'info');
        return;
      }

      // ? = Show keyboard shortcuts
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShowShortcuts(!showShortcuts);
        return;
      }

      // Escape = Clear in/out points, close shortcuts panel, clear multi-selection, or deselect clip
      if (e.key === 'Escape') {
        if (showShortcuts) {
          setShowShortcuts(false);
          return;
        }
        // Crop mode is a mode, so Escape leaves it before Escape touches a
        // selection (ESCSUITE-157). Below the shortcuts sheet, which is a modal
        // on top of everything; above the in/out points and the two selection
        // branches, because deselecting would leave crop mode as a side effect
        // and take the selection with it.
        //
        // Gated on the resolved target — `cropClipId === selectedClipId` — not
        // the raw latch (ESCSUITE-170): every other reader (`cropTarget`,
        // `cropOnCanvas`) already treats a latch that no longer names the
        // selected clip as inert, and this branch has to agree or it claims
        // Escape for a mode that is already off on screen, clearing nothing
        // and leaving the in/out points behind it for a second Escape to
        // reach.
        if (cropClipId && cropClipId === selectedClipId) {
          e.preventDefault();
          setCropClipId(null);
          return;
        }
        // Zoom to region is a mode the same way (ESCSUITE-475), gated the same
        // way: Escape typed in its own form never gets here (the form closes
        // itself and stops it), but one pressed after a drag on the picture,
        // with focus outside the form, closes the tool and keeps the clip
        // selected.
        if (zoomRegionClipId && zoomRegionClipId === selectedClipId) {
          e.preventDefault();
          setZoomRegionClipId(null);
          return;
        }
        if (inPoint !== null || outPoint !== null) {
          e.preventDefault();
          clearInOutPoints();
          showNotification('In/Out points cleared', 'info');
          return;
        }
        if (selectedClipIds.size > 0) {
          e.preventDefault();
          clearMultiSelection();
          return;
        }
        if (selectedClipId) {
          e.preventDefault();
          setSelectedClipId(null);
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the deps are carried verbatim from the inline effect (see the header): `clips.length` rather than `clips` (the effect reads only the count; Ctrl+B reads the store at keypress time), and `setShowExport` / `setShowShortcuts` (App's useState setters, stable) left out
  }, [
    canUndo, canRedo, undo, redo, selectedClipId, removeClipFromTimeline, rippleDeleteClip, activeTool,
    duplicateClip, handleSaveProject, handleLoadProject, handleExportFrame, clips.length,
    handleZoomIn, handleZoomOut, showNotification, modalOpen, keyframePanelOpen, setKeyframePanelOpen,
    setSelectedClipId, setActiveTool, snapEnabled, setSnapEnabled, addMarker,
    goToNextMarker, goToPreviousMarker, showShortcuts, splitClip,
    selectedClipIds, deleteSelectedClips, copySelectedClips, pasteClips, clipboard, clearMultiSelection,
    setInPoint, setOutPoint, clearInOutPoints, inPoint, outPoint, cropClipId, setCropClipId,
    zoomRegionClipId, setZoomRegionClipId
  ]);
}
