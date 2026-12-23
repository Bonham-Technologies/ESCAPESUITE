// The timeline's clips from the keyboard (ESCSUITE-661).
//
// **One Tab stop.** The tracks are a `listbox` and the clips its options, as the
// keyframe graph's diamonds are (`KeyframePanel/KeyframeGraph.tsx`): the list
// holds focus and `aria-activedescendant` names the clip the keys act on. Focus
// on the list rather than on a clip is what survives the virtualiser unmounting
// an off-screen clip, and a clip changing rows.
//
//   ← →                    previous / next clip on the track, and select it
//   ↑ ↓                    the clip closest in time on the track above / below
//   Ctrl/⌘ + an arrow      the same without selecting; Ctrl/⌘ + Enter adds the
//                          clip to the selection or takes it out
//   Enter                  select the clip
//   Alt + ← →              move the clip a frame; with Shift too, a second
//   Alt + ↑ ↓              move it to the nearest track above / below with room
//   Shift + Enter          what Alt + ← → acts on: the clip, its start, its end
//
// **The plain arrows are the transport's until the keyboard is in the list.** A
// mouse click on a clip focuses the list too, and ← → after a click has always
// moved the playhead. So the list takes them only once it is entered by Tab, or
// by a key that can mean nothing else (Enter, or an Alt+arrow). Focus a dialog or
// another window hands back returns as it left. The ring on the clip is drawn
// exactly then, so it says who has the arrows. Every other key,
// Space, Home, End and Delete included, is left to the listeners on `window`.
//
// **A step is a small drag.** It goes through the drag's own commits
// (`clipMoveCommit.ts`, `trimCommit.ts`), so locked tracks, linked clips,
// multi-selections, neighbours and the ripple tool behave as they do for the
// mouse. Holding a key is one undo entry, as one drag is. State is read from
// the store at the keydown, not from a render, so auto-repeat never acts on an
// old frame.
import type * as React from 'react';
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { VIDEO_EXPORT_FRAME_RATE } from '../../core/exportTypes';
import { useGestureHistory } from '../../hooks/useGestureHistory';
import { useEditorStore } from '../../store/projectStore';
import { getSnapPoints, preexistingOverlaps } from '../../store/timelineSnapping';
import { anyClipOnLockedTrack, isTrackLocked } from '../../store/trackLock';
import type { Clip, Track, TrimOrigin } from '../../store/types';
import { pixelsToTime, timeToPixels } from '../../utils/timeUtils';
import { commitClipMove, moveFloor, movingClipIds } from './clipMoveCommit';
import { clipDomId, firstClip, nearestClip, neighbourClip, snapStep, spokenTime, type ClipArrow } from './clipNavigation';
import { applyTrim, closeRippleTrim, edgeTime, originOf, trimPartners } from './trimCommit';

/** What Alt+← → acts on. */
export type ClipPart = 'clip' | 'start' | 'end';

const PARTS: readonly ClipPart[] = ['clip', 'start', 'end'];

/** The frame step: one frame of the video export. */
const FRAME = 1 / VIDEO_EXPORT_FRAME_RATE;
/** The larger step, with Shift. */
const LARGE_STEP = 1;
/** How much of the track area is kept visible beside a clip scrolled into view. */
const REVEAL_MARGIN = 24;

const ARROWS: readonly string[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

/** The clip the keys act on, and where it was, for when it is gone. */
interface Cursor {
  clipId: string;
  trackId: string;
  time: number;
  /** The selection when the cursor was put there: a later selection moves it. */
  selectedClipId: string | null;
}

/** What the last key did, for the live region and the scroll. */
interface Feedback {
  message: string;
  clipId: string;
  part: ClipPart;
}

export interface ClipKeyboardDeps {
  /** The scrolling track area, to bring the clip the keys act on into view. */
  trackContainerRef: RefObject<HTMLDivElement | null>;
  /** The tracks as they are drawn, the top one first. */
  sortedTracks: Track[];
  clips: Clip[];
  selectedClipId: string | null;
  pixelsPerSecond: number;
}

export interface ClipKeyboard {
  /** The clip the keys act on, while the keyboard is in the list; else null. */
  activeClip: Clip | null;
  activePart: ClipPart;
  /** The live region's text. */
  message: string;
  /** The listbox's own props, without its role and its name. */
  listProps: Pick<
    React.HTMLAttributes<HTMLDivElement>,
    'onFocus' | 'onBlur' | 'onKeyDown' | 'onKeyUp' | 'onMouseDownCapture' | 'aria-activedescendant'
  >;
}

/** The clip the keys act on: the cursor, the selected clip, or what is left near them. */
function resolveCursor(
  clips: Clip[],
  sortedTracks: Track[],
  selectedClipId: string | null,
  cursor: Cursor | null
): Clip | null {
  const byId = (id: string | null | undefined) => clips.find((clip) => clip.id === id);
  const followsSelection = selectedClipId !== null && selectedClipId !== cursor?.selectedClipId;
  return (
    (followsSelection ? byId(selectedClipId) : undefined) ??
    byId(cursor?.clipId) ??
    (cursor ? nearestClip(clips, cursor.trackId, cursor.time) : undefined) ??
    firstClip(clips, sortedTracks) ??
    null
  );
}

export function useClipKeyboard({
  trackContainerRef,
  sortedTracks,
  clips,
  selectedClipId,
  pixelsPerSecond,
}: ClipKeyboardDeps): ClipKeyboard {
  const [cursor, setCursor] = useState<Cursor | null>(null);
  /** Whether the arrows are the list's; see the header. */
  const [entered, setEntered] = useState(false);
  const [partOf, setPartOf] = useState<{ clipId: string; part: ClipPart } | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const gestureHistory = useGestureHistory();
  /** The trim a held key is making: its origin stays the first step's. */
  const trimRef = useRef<{ clipId: string; edge: 'start' | 'end'; origin: TrimOrigin } | null>(null);
  /**
   * Whether the arrow the list last claimed went down with Alt, and with Ctrl/⌘;
   * null once it is up. Letting go of Alt a moment before the arrow leaves the
   * arrow repeating on its own, which must not turn a move into a new choice.
   */
  const heldRef = useRef<{ alt: boolean; command: boolean } | null>(null);
  /** A press is on its way to focusing the list. */
  const pressedRef = useRef(false);
  /** The window lost focus with the list focused; it comes back as it was. */
  const windowBlurRef = useRef(false);
  /** A dialog took focus from the list, and hands it back on closing: how it was. */
  const dialogRef = useRef<{ entered: boolean; partOf: typeof partOf } | null>(null);

  const current = resolveCursor(clips, sortedTracks, selectedClipId, cursor);
  const activePart: ClipPart = partOf && partOf.clipId === current?.id ? partOf.part : 'clip';

  const say = (message: string, clip: Clip, part: ClipPart = 'clip') =>
    setFeedback({ message, clipId: clip.id, part });

  /** Put the cursor on `clip`, remembering the selection it was put there with. */
  const point = (clip: Clip) =>
    setCursor({
      clipId: clip.id,
      trackId: clip.trackId,
      time: clip.timelinePosition,
      selectedClipId: useEditorStore.getState().selectedClipId,
    });

  const fresh = (clipId: string) =>
    useEditorStore.getState().project.timeline.clips.find((clip) => clip.id === clipId);

  /** The drag's own selection rule: a clip outside the selection becomes it. */
  const selectForEdit = (clip: Clip) => {
    const state = useEditorStore.getState();
    if (!state.selectedClipIds.has(clip.id)) state.setSelectedClipId(clip.id);
  };

  const moveTo = (clip: Clip, toTrackId: string, toPosition: number, skipHistory: boolean): boolean => {
    const state = useEditorStore.getState();
    const timeline = state.project.timeline;
    return commitClipMove(
      {
        clipId: clip.id,
        fromTrackId: clip.trackId,
        fromPosition: clip.timelinePosition,
        toTrackId,
        toPosition,
        alone: false,
        found: preexistingOverlaps(clip, timeline.clips),
      },
      { ...state, clips: timeline.clips, tracks: timeline.tracks },
      skipHistory
    );
  };

  const moveInTime = (clip: Clip, direction: number, large: boolean) => {
    const state = useEditorStore.getState();
    const all = state.project.timeline.clips;
    const moving = movingClipIds(all, state.selectedClipIds, clip.id, false);
    const floor = moveFloor(all, moving, clip.timelinePosition);
    let delta = direction * (large ? LARGE_STEP : FRAME);
    if (state.snapEnabled) {
      delta = snapStep(
        [clip.timelinePosition, clip.timelinePosition + clip.duration],
        delta,
        getSnapPoints(all.filter((other) => !moving.has(other.id))),
        large ? pixelsToTime(state.snapThreshold, pixelsPerSecond) : 0
      );
    }
    const target = Math.max(floor, clip.timelinePosition + delta);
    if (target === clip.timelinePosition) {
      say('Already at the start of the timeline', clip);
      return;
    }
    if (gestureHistory.commit((skipHistory) => moveTo(clip, clip.trackId, target, skipHistory))) {
      const after = fresh(clip.id)!;
      say(`Starts at ${spokenTime(after.timelinePosition)}`, after);
    } else if (anyClipOnLockedTrack(all, state.project.timeline.tracks, moving)) {
      // The clip's own track is not locked (the keydown asked), so another's is.
      say('A clip that moves with it is on a locked track', clip);
    } else {
      say('No room: another clip is in the way', clip);
    }
  };

  const moveToTrack = (clip: Clip, step: -1 | 1) => {
    let index = sortedTracks.findIndex((track) => track.id === clip.trackId) + step;
    for (; index >= 0 && index < sortedTracks.length; index += step) {
      const track = sortedTracks[index];
      if (moveTo(clip, track.id, clip.timelinePosition, false)) {
        say(`Moved to ${track.name}`, clip);
        return;
      }
    }
    say(`No track ${step < 0 ? 'above' : 'below'} has room for it here`, clip);
  };

  const trim = (clip: Clip, edge: 'start' | 'end', direction: number, large: boolean) => {
    const state = useEditorStore.getState();
    const timeline = state.project.timeline;
    const held = trimRef.current;
    const origin = held && held.clipId === clip.id && held.edge === edge ? held.origin : originOf(clip);
    const partners = trimPartners(timeline.clips, clip, state.activeTool);
    applyTrim(
      {
        clip,
        edge,
        origin,
        time: edgeTime(clip, edge) + direction * (large ? LARGE_STEP : FRAME),
        partners,
        alone: false,
      },
      { ...state, clips: timeline.clips, tracks: timeline.tracks },
      gestureHistory
    );
    if (state.activeTool === 'ripple') {
      // Closed at every step, so the later clips keep up with the edge. The
      // next step starts from what this one left.
      closeRippleTrim(
        { clipId: clip.id, edge, origin, partners },
        { ...state, clips: useEditorStore.getState().project.timeline.clips },
        gestureHistory
      );
    } else {
      trimRef.current = { clipId: clip.id, edge, origin };
    }
    const after = fresh(clip.id)!;
    if (after.duration === clip.duration) {
      say(`The ${edge} can't go further ${direction < 0 ? 'left' : 'right'}`, after, edge);
      return;
    }
    say(
      `${edge === 'start' ? 'Starts' : 'Ends'} at ${spokenTime(edgeTime(after, edge))}, ${spokenTime(after.duration)} long`,
      after,
      edge
    );
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!current) return;
    const clip = fresh(current.id);
    if (!clip) return;
    const command = e.ctrlKey || e.metaKey;
    const claim = () => {
      e.preventDefault();
      e.stopPropagation();
      setEntered(true);
    };

    if (e.key === 'Enter') {
      if (e.altKey || (command && e.shiftKey)) return;
      claim();
      if (e.repeat) return;
      if (e.shiftKey) {
        const part = PARTS[(PARTS.indexOf(activePart) + 1) % PARTS.length];
        setPartOf({ clipId: clip.id, part });
        say(part === 'clip' ? 'Moving the clip' : `Trimming the ${part}`, clip, part);
        return;
      }
      const state = useEditorStore.getState();
      if (command) {
        // The clip an arrow or a click selected starts the set, so adding a
        // second makes two.
        if (state.selectedClipIds.size === 0 && state.selectedClipId !== null && state.selectedClipId !== clip.id) {
          state.toggleClipSelection(state.selectedClipId);
        }
        state.toggleClipSelection(clip.id);
        const chosen = useEditorStore.getState().selectedClipIds;
        // Taking a clip out leaves it the primary selection, which `aria-selected`
        // and the inspector would still show; hand that to one that is still in.
        if (!chosen.has(clip.id) && chosen.size > 0 && useEditorStore.getState().selectedClipId === clip.id) {
          state.selectClipsInRange([...chosen]);
        }
        say(`${chosen.has(clip.id) ? 'Added to' : 'Taken out of'} the selection, ${chosen.size} selected`, clip);
      } else {
        state.setSelectedClipId(clip.id);
        say('', clip);
      }
      point(clip);
      return;
    }

    if (!ARROWS.includes(e.key)) return;
    const arrow = e.key as ClipArrow;
    const held = heldRef.current;
    if (e.repeat && held && (held.alt !== e.altKey || held.command !== command)) {
      claim();
      return;
    }

    if (!e.altKey) {
      if (e.shiftKey || (!command && !entered)) return;
      claim();
      heldRef.current = { alt: false, command };
      const next = neighbourClip(
        useEditorStore.getState().project.timeline.clips,
        sortedTracks,
        clip,
        arrow
      );
      if (!next) return;
      if (!command) useEditorStore.getState().setSelectedClipId(next.id);
      point(next);
      say('', next);
      return;
    }
    if (command) return;

    claim();
    heldRef.current = { alt: true, command: false };
    selectForEdit(clip);
    point(clip);
    if (isTrackLocked(useEditorStore.getState().project.timeline.tracks, clip.trackId)) {
      if (!e.repeat) say('The track is locked', clip);
      return;
    }
    if (arrow === 'ArrowUp' || arrow === 'ArrowDown') {
      if (!e.repeat) moveToTrack(clip, arrow === 'ArrowUp' ? -1 : 1);
      return;
    }
    // One press, or one hold, is one undo entry.
    if (e.repeat) gestureHistory.resume();
    else {
      gestureHistory.begin();
      trimRef.current = null;
    }
    const direction = arrow === 'ArrowLeft' ? -1 : 1;
    if (activePart === 'clip') moveInTime(clip, direction, e.shiftKey);
    else trim(clip, activePart, direction, e.shiftKey);
  };

  const endGesture = useCallback(() => {
    gestureHistory.end();
    trimRef.current = null;
    heldRef.current = null;
  }, [gestureHistory]);

  const onKeyUp = (e: React.KeyboardEvent) => {
    if (ARROWS.includes(e.key)) endGesture();
  };

  const onFocus = () => {
    if (windowBlurRef.current) {
      windowBlurRef.current = false;
      return;
    }
    const before = dialogRef.current;
    dialogRef.current = null;
    if (pressedRef.current) return;
    if (before) {
      setEntered(before.entered);
      setPartOf(before.partOf);
      return;
    }
    setEntered(true);
    if (current) say('', current);
  };

  const onBlur = (e: React.FocusEvent) => {
    endGesture();
    if (document.activeElement === e.currentTarget) {
      windowBlurRef.current = true;
      return;
    }
    // `useDialogBehaviour` focuses into the dialog, and back here when it closes.
    // Coming back is not being entered by Tab: after a click the arrows stay the
    // playhead's.
    dialogRef.current = e.relatedTarget?.closest('[aria-modal="true"]') ? { entered, partOf } : null;
    setEntered(false);
    setPartOf(null);
    setFeedback(null);
  };

  const onMouseDownCapture = (e: React.MouseEvent) => {
    // The focus a press gives comes right after it, before any timer. A press that
    // gives none (a trim handle's) must not pass for one at the next Tab.
    pressedRef.current = true;
    setTimeout(() => (pressedRef.current = false), 0);
    setEntered(false);
    // A pressed clip is where the keys start next, selected already or not.
    if ((e.target as HTMLElement).closest('[data-clip-id]')) setCursor(null);
  };

  // Bring the clip the keys act on into view, once the render that drew it
  // there is done. Only a key or a Tab does this: `feedback` is a new object
  // each time, and nothing the mouse does sets it.
  useLayoutEffect(() => {
    const container = trackContainerRef.current;
    if (!feedback || !container || container.clientWidth === 0) return;
    const clip = clips.find((c) => c.id === feedback.clipId);
    if (!clip) return;
    // The whole clip, or as much of it as fits from the edge being worked on.
    const room = container.clientWidth - 2 * REVEAL_MARGIN;
    let left = timeToPixels(clip.timelinePosition, pixelsPerSecond);
    let right = timeToPixels(edgeTime(clip, 'end'), pixelsPerSecond);
    if (feedback.part === 'end') left = Math.max(left, right - room);
    else right = Math.min(right, left + room);
    if (left < container.scrollLeft + REVEAL_MARGIN) {
      container.scrollLeft = Math.max(0, left - REVEAL_MARGIN);
    } else if (right > container.scrollLeft + container.clientWidth - REVEAL_MARGIN) {
      container.scrollLeft = right - container.clientWidth + REVEAL_MARGIN;
    }
    let top = 0;
    for (const track of sortedTracks) {
      if (track.id !== clip.trackId) {
        top += track.height;
        continue;
      }
      if (top < container.scrollTop) container.scrollTop = top;
      else if (top + track.height > container.scrollTop + container.clientHeight) {
        container.scrollTop = top + track.height - container.clientHeight;
      }
      break;
    }
    // A zoom or a track change on its own is no reason to scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedback]);

  const activeClip = entered ? current : null;
  return {
    activeClip,
    activePart,
    message: feedback?.message ?? '',
    listProps: {
      onFocus,
      onBlur,
      onKeyDown,
      onKeyUp,
      onMouseDownCapture,
      'aria-activedescendant': activeClip ? clipDomId(activeClip.id) : undefined,
    },
  };
}
