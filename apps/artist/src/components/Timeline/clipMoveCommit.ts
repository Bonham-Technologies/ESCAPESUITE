// The commit of a clip move, shared by the mouse and the keyboard.
//
// `useClipDrag` calls it once, on release; `useClipKeyboard` (ESCSUITE-661) once
// per step. One function so that both obey the same rules: a selection or a
// linked take moves whole or not at all, a locked row takes nothing, a clip
// never lands on another, and a move that changes the row and the time is one
// undo entry. The reasoning behind each rule is in `useClipDrag.ts`' header.
import { withLinkedClips } from '../../store/linkedClips';
import {
  canMoveSelectedClips,
  trackIndexDelta,
  trackRefusesDrop,
  wouldOverlap,
} from '../../store/timelineSnapping';
import type { Clip, Track } from '../../store/types';

/**
 * Every clip a move of `clipId` takes with it (ESCSUITE-355): the selection when
 * the clip is in it, else the clip — plus, unless `alone`, the clips linked to
 * any of those. The preview's companions and the commit both read this, so
 * the boxes that follow the ghost are the boxes the drop moves.
 */
export function movingClipIds(
  clips: Clip[],
  selectedClipIds: Set<string>,
  clipId: string,
  alone: boolean
): Set<string> {
  const base = selectedClipIds.has(clipId) ? selectedClipIds : new Set([clipId]);
  return alone ? new Set(base) : withLinkedClips(clips, base);
}

/**
 * The earliest `clip` may start when `moving` goes with it: where the first of
 * them reaches 0. Each one clamped at 0 on its own would land out of step.
 */
export function moveFloor(clips: Clip[], moving: ReadonlySet<string>, position: number): number {
  let earliest = position;
  for (const clip of clips) {
    if (moving.has(clip.id)) earliest = Math.min(earliest, clip.timelinePosition);
  }
  return position - earliest;
}

/** Where a clip was picked up, and where it is put down. */
export interface ClipMove {
  clipId: string;
  fromTrackId: string;
  fromPosition: number;
  toTrackId: string;
  toPosition: number;
  /** Move the clip, or the selection, without the clips linked to it. */
  alone: boolean;
  /** The clips it already overlapped where it stood: not in its way (ESCSUITE-308). */
  found: ReadonlySet<string>;
}

/** The store's own state and actions, as far as a move needs them. */
export interface ClipMoveDeps {
  clips: Clip[];
  tracks: Track[];
  selectedClipIds: Set<string>;
  moveSelectedClips: (deltaTime: number, deltaTrack: number) => void;
  moveClips: (
    clipIds: ReadonlySet<string>,
    deltaTime: number,
    deltaTrack: number,
    skipHistory?: boolean
  ) => void;
  setClipTimelinePosition: (clipId: string, position: number, skipHistory?: boolean) => boolean;
  moveClipToTrack: (clipId: string, trackId: string) => boolean;
}

/**
 * Commit `move`, or refuse it. True when the timeline changed.
 *
 * `skipHistory` joins a time move to the entry an earlier step of the same key
 * hold pushed. A row change always pushes its own.
 */
export function commitClipMove(move: ClipMove, deps: ClipMoveDeps, skipHistory = false): boolean {
  const { clips, tracks, selectedClipIds } = deps;
  const clip = clips.find((c) => c.id === move.clipId);
  if (!clip) return false;
  const deltaTime = move.toPosition - move.fromPosition;

  // Bulk move: the clip is part of a multi-selection, so the whole selection
  // moves — in time, across rows, or both (ESCSUITE-80). A clip linked to
  // others moves them with it (ESCSUITE-355): its drop is the bulk drop below,
  // over the clip and its partners, and so is refused whole when any of them
  // cannot land.
  const moving = movingClipIds(clips, selectedClipIds, move.clipId, move.alone);
  const linkedMove = moving.size > (selectedClipIds.has(move.clipId) ? selectedClipIds.size : 1);

  if ((selectedClipIds.has(move.clipId) && selectedClipIds.size > 1) || linkedMove) {
    const deltaTrack = trackIndexDelta(tracks, move.fromTrackId, move.toTrackId);
    if (
      // A drop onto a row that left the timeline mid-drag: refused whole, like
      // any other row the selection cannot take. Reading it as "no row change"
      // would commit the time half of a move the user aimed somewhere else.
      deltaTrack === null ||
      // A release where the drag began writes nothing — the same "did anything
      // actually move?" gate the single-clip commit applies to each of its two
      // writes.
      (deltaTime === 0 && deltaTrack === 0) ||
      // All or nothing. One member off the stack or onto another clip vetoes
      // the drop entire, rather than the group arriving with some of its clips
      // stacked up against the edge.
      !canMoveSelectedClips({ clips, tracks, selectedClipIds: moving, deltaTime, deltaTrack })
    ) {
      return false;
    }
    if (skipHistory) deps.moveClips(moving, deltaTime, deltaTrack, true);
    else if (linkedMove) deps.moveClips(moving, deltaTime, deltaTrack);
    else deps.moveSelectedClips(deltaTime, deltaTrack);
    return true;
  }

  // Single clip move. Check the row and the ground before committing: a locked
  // row (or one that has left the timeline) takes nothing, and neither does a
  // spot another clip is standing on.
  if (
    trackRefusesDrop(tracks, move.toTrackId) ||
    wouldOverlap(
      clips.filter((other) => !move.found.has(other.id)),
      move.toTrackId,
      move.toPosition,
      clip.duration,
      move.clipId
    )
  ) {
    return false;
  }

  // A move that changes the row *and* the time is two store writes and **one**
  // undo entry (ESCSUITE-79): the first one pushes it — so the entry holds the
  // clip on the track and at the position the gesture found it — and the second
  // passes `skipHistory`. Both writes pushing made one drag two undo steps, and
  // the first Ctrl+Z then left the clip on its new row at its old time, a
  // half-state the drag had never produced.
  //
  // The row write can be refused (locked, or the row gone mid-drag; ESCSUITE-87),
  // and then there is no entry for the time write to join, and the user aimed at
  // a row the clip cannot take: moving it in time on its OLD row would be a
  // half-drop nobody asked for. Commit nothing; the clip springs back.
  const movedTrack = move.toTrackId !== move.fromTrackId;
  if (movedTrack && !deps.moveClipToTrack(move.clipId, move.toTrackId)) return false;
  if (deltaTime !== 0) {
    return deps.setClipTimelinePosition(move.clipId, move.toPosition, movedTrack || skipHistory) || movedTrack;
  }
  return movedTrack;
}
