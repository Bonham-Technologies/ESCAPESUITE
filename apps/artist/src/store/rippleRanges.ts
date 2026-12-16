// Cutting stretches of timeline time out of some rows and closing the gaps
// (ESCSUITE-403, "Remove silences").
//
// A ripple delete of a time range rather than of a clip: on every row named,
// whatever lies inside a range is removed and everything after it moves left
// by the time removed before it. Every row moves by the same amount at the
// same timeline time, so the parts of a take recorded as separate tracks stay
// in step however many ranges are cut. Rows not named are left where they
// are, as a clip's ripple delete leaves them.
//
// "Move everything after each cut" (ESCSUITE-434) names the other rows too,
// as rows to move rather than to cut: a clip there moves left by the time
// removed before it, and one a range crosses is shortened by the time removed
// within it — never split, so an overlay or a caption stays one clip. The
// markers and in/out points move the same way (`cutEditorBlock`).
//
// Pure: `clipSlice`'s `removeTimeRanges` calls it inside one `set`, which is
// what makes the whole cut one undo step.

import { v4 as uuidv4 } from 'uuid';
import type { Clip, ClipAnimation, EditorBlock, Keyframe, Marker, SourceVideo, Track } from './types';
import { DEFAULT_ANIMATION, DEFAULT_TRANSITION } from './types';
import type { TimeRange } from '../core/silenceDetection';
import { cloneClip } from '../utils/deepClone';
import { trimAnimation, KEYFRAME_TIME_EPSILON } from '../utils/animation';
import { isExtendableClip } from './extendableClip';
import { sourceTimeAt, speedGroup } from './clipSpeed';
import { startsAtOrAfter } from './timelineSnapping';

/**
 * A piece shorter than this is not kept (a millisecond, the tolerance a split
 * of a linked clip uses for the same reason: float edges a bit off).
 */
const PIECE_EPSILON = KEYFRAME_TIME_EPSILON;

/** `ranges` sorted, overlapping or touching ones joined, empty ones dropped, nothing before 0. */
export function normaliseRanges(ranges: readonly TimeRange[]): TimeRange[] {
  const out: TimeRange[] = [];
  const sorted = ranges
    .map((r) => ({ start: Math.max(0, r.start), end: r.end }))
    .filter((r) => r.end - r.start > PIECE_EPSILON)
    .sort((a, b) => a.start - b.start);
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push(r);
  }
  return out;
}

/**
 * The rows a cut through `clip` has to move together: its own, its partners',
 * and — round again until nothing is added — the rows of every clip linked to
 * a clip already on one of them. After a split the pieces of one take sit in
 * several groups, and a later piece's partner may be on a row the target's own
 * group never reaches; moving the one without the other would put them out of
 * step. A row no link reaches is not moved, as a ripple delete leaves it.
 */
export function linkedRows(clips: readonly Clip[], clip: Clip): Set<string> {
  return withLinkedRows(clips, new Set([clip.trackId]));
}

/**
 * Whether a cut through `clip` is refused for a lock: one of the rows it has
 * to move together (`linkedRows`) is locked. `removeTimeRanges` refuses on
 * this, and "Remove silences" asks it up front, so the two cannot disagree
 * (ESCSUITE-449).
 */
export function cutHeldByLock(clips: readonly Clip[], tracks: readonly Track[], clip: Clip): boolean {
  return [...linkedRows(clips, clip)].some((id) => tracks.some((t) => t.id === id && t.locked));
}

/** `rows` and, round again until nothing is added, every row a link reaches from them. */
function withLinkedRows(clips: readonly Clip[], rows: Set<string>): Set<string> {
  const groups = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of clips) {
      if (!c.linkGroupId) continue;
      if (rows.has(c.trackId) && !groups.has(c.linkGroupId)) {
        groups.add(c.linkGroupId);
        grew = true;
      }
      if (groups.has(c.linkGroupId) && !rows.has(c.trackId)) {
        rows.add(c.trackId);
        grew = true;
      }
    }
  }
  return rows;
}

/**
 * The rows "Move everything after each cut" moves besides the take's own
 * `rows` (ESCSUITE-434): every other row on the timeline bar a locked one and
 * any row a link reaches from a locked one. Moving one part of a linked pair
 * while its partner's row is locked would put the pair out of step, so the
 * whole linked set stays put with the lock.
 */
export function rowsToMove(clips: readonly Clip[], tracks: readonly Track[], rows: ReadonlySet<string>): Set<string> {
  const held = withLinkedRows(clips, new Set(tracks.filter((t) => t.locked).map((t) => t.id)));
  return new Set(clips.map((c) => c.trackId).filter((id) => !rows.has(id) && !held.has(id)));
}

/** What a cut leaves where it was, by kind (ESCSUITE-431). */
export interface LeftBehind {
  blur: number;
  captions: number;
  /** Text and shape overlays other than a blur. */
  textOrShapes: number;
  media: number;
  markers: number;
  /**
   * How many of the clips counted sit on an unlocked row that stays put only
   * because it is linked to a locked one (`rowsToMove`).
   */
  linkedToLocked: number;
}

/**
 * What a cut of `ranges` through `clipId` would leave where it is while what
 * is around it closes up (ESCSUITE-431): every clip on a row the cut does not
 * move that overlaps or follows the first range, and every marker at or after
 * its start when the markers do not move. With `moveEverything` (ESCSUITE-434)
 * only a locked row outside the take, or a row linked to one, stays put
 * (`rowsToMove`, what the cut itself reads), and the markers move; without it
 * every row outside the take stays put. Null when nothing is left behind.
 */
export function leftBehind(
  clips: readonly Clip[],
  tracks: readonly Track[],
  markers: readonly Marker[],
  clipId: string,
  ranges: readonly TimeRange[],
  moveEverything: boolean
): LeftBehind | null {
  const clip = clips.find((c) => c.id === clipId);
  const first = normaliseRanges(ranges)[0];
  if (!clip || !first) return null;
  const rows = linkedRows(clips, clip);
  const track = (id: string) => tracks.find((t) => t.id === id);
  const moving = moveEverything ? rowsToMove(clips, tracks, rows) : new Set<string>();
  const counts: LeftBehind = { blur: 0, captions: 0, textOrShapes: 0, media: 0, markers: 0, linkedToLocked: 0 };
  for (const c of clips) {
    if (rows.has(c.trackId) || moving.has(c.trackId)) continue;
    if (c.timelinePosition + c.duration <= first.start) continue;
    if (moveEverything && !track(c.trackId)?.locked) counts.linkedToLocked++;
    if (track(c.trackId)?.kind === 'captions') counts.captions++;
    else if (c.shapeData?.type === 'blur') counts.blur++;
    else if (c.overlayType) counts.textOrShapes++;
    else counts.media++;
  }
  if (!moveEverything) counts.markers = markers.filter((m) => m.time >= first.start).length;
  return Object.values(counts).some((n) => n > 0) ? counts : null;
}

/**
 * What a speed change of `clipId` leaves where it is (ESCSUITE-521), counted
 * as a cut's is (`leftBehind`, without "Move everything"): `setClipSpeed`
 * retimes the clip and its linked parts from the group's start and ripples the
 * clips after the group on the rows a link reaches from them (`linkedRows`).
 * Every clip on another row over the group, and every marker in it, no longer
 * lines up with the retimed footage; when the ripple moves a later clip, so
 * does every clip on another row after the group, and every later marker.
 * When nothing after the group moves, what lies after it still lines up with
 * everything around it and is not counted. Null when nothing is left behind,
 * or the clip is not on the timeline.
 */
export function speedChangeLeftBehind(
  clips: readonly Clip[],
  tracks: readonly Track[],
  markers: readonly Marker[],
  sourceVideos: readonly Pick<SourceVideo, 'id' | 'mediaType'>[],
  clipId: string
): LeftBehind | null {
  const clip = clips.find((c) => c.id === clipId);
  if (!clip) return null;
  const group = speedGroup(clips, clip, sourceVideos);
  const start = Math.min(...group.map((c) => c.timelinePosition));
  const end = Math.max(...group.map((c) => c.timelinePosition + c.duration));
  const rows = linkedRows(clips, clip);
  const inGroup = new Set(group.map((c) => c.id));
  // What `setClipSpeed` ripples: a clip after the group on one of its rows.
  const movesLater = clips.some((c) => !inGroup.has(c.id) && rows.has(c.trackId) && startsAtOrAfter(c, end));
  if (movesLater) return leftBehind(clips, tracks, markers, clipId, [{ start, end }], false);
  // A clip on another row is never on a linked row, so dropping it leaves
  // `linkedRows` as it was.
  return leftBehind(
    clips.filter((c) => rows.has(c.trackId) || c.timelinePosition < end),
    tracks,
    markers.filter((m) => m.time < end),
    clipId,
    [{ start, end }],
    false
  );
}

/** How much of `ranges` lies before `time`. */
function removedBefore(ranges: readonly TimeRange[], time: number): number {
  let total = 0;
  for (const r of ranges) {
    if (r.start >= time) break;
    total += Math.min(time, r.end) - r.start;
  }
  return total;
}

/** Where the cut puts what stood at timeline `time`: `time` less the time removed before it. */
export function cutTime(ranges: readonly TimeRange[], time: number): number {
  return time - removedBefore(ranges, time);
}

/**
 * The in/out points and markers moved as `ranges` (normalised) move the
 * timeline (ESCSUITE-434): each by the time removed before it, so one inside a
 * range lands where that range closes up. Null when none of them moves.
 */
export function cutEditorBlock(block: EditorBlock, ranges: readonly TimeRange[]): EditorBlock | null {
  let moved = false;
  const at = (time: number) => {
    // Never below 0: float sums over several ranges can land a hair under it,
    // and a saved block with a negative time is refused whole on restore.
    const to = Math.max(0, cutTime(ranges, time));
    if (to !== time) moved = true;
    return to;
  };
  const markers = block.markers.map((m) => {
    const time = at(m.time);
    return time === m.time ? m : { ...m, time };
  });
  let inPoint = block.inPoint === null ? null : at(block.inPoint);
  let outPoint = block.outPoint === null ? null : at(block.outPoint);
  // A range a cut swallows whole closes up to nothing. An empty range is one
  // the export refuses and a saved block cannot hold (`validateEditorBlock`
  // drops the markers with it), so it goes, as a clamp drops one.
  const empty = (a: number | null, b: number | null) => a !== null && b !== null && b - a <= PIECE_EPSILON;
  if (empty(inPoint, outPoint) && !empty(block.inPoint, block.outPoint)) {
    inPoint = null;
    outPoint = null;
  }
  return moved ? { inPoint, outPoint, markers } : null;
}

/** How many of `ranges` end at or before `time` (within the piece tolerance). */
function slotAt(ranges: readonly TimeRange[], time: number): number {
  let slot = 0;
  for (const r of ranges) if (r.end <= time + PIECE_EPSILON) slot++;
  return slot;
}

/**
 * `clips` with `ranges` (timeline seconds, normalised) cut out of every clip
 * on `trackIds` and the gaps closed there, and every clip on `moveRows`
 * moved and shortened to match (`shortenClip`). The same array when nothing
 * on those rows is touched.
 *
 * A clip a range crosses becomes the pieces outside it: the first keeps the
 * clip's id (so a selection of it survives), the rest get new ones. Each piece
 * is a window on the same source at the same offset, with its animation
 * trimmed to it. Only the last piece keeps the clip's transition, which plays
 * at the clip's end; the others get none, so no join plays one
 * (ESCSUITE-482). A clip wholly inside a range is dropped.
 *
 * Link groups follow `splitClip`'s rule that a group is a segment. A slot is
 * the stretch between two cuts; a group's clips in its earliest slot keep its
 * id, and its clips in each later slot share one fresh id, on every row. A
 * group that lies within one slot keeps its id.
 */
export function cutTimeRanges(
  clips: readonly Clip[],
  sourceVideos: readonly SourceVideo[],
  trackIds: ReadonlySet<string>,
  ranges: readonly TimeRange[],
  moveRows: ReadonlySet<string> = new Set()
): readonly Clip[] {
  // A link group on the moved rows moves as one: every member by the time cut
  // before the group's earliest start, so the members keep their offsets and
  // play in step, as they do when nothing moves.
  const groupStart = new Map<string, number>();
  for (const c of clips) {
    if (!c.linkGroupId || !moveRows.has(c.trackId)) continue;
    groupStart.set(c.linkGroupId, Math.min(c.timelinePosition, groupStart.get(c.linkGroupId) ?? Infinity));
  }
  const placed: { clip: Clip; slot: number }[] = [];
  let changed = false;
  for (const clip of clips) {
    if (!trackIds.has(clip.trackId)) {
      const start = clip.linkGroupId ? groupStart.get(clip.linkGroupId) : undefined;
      const moved = moveRows.has(clip.trackId)
        ? shortenClip(clip, sourceVideos, ranges, removedBefore(ranges, start ?? clip.timelinePosition))
        : clip;
      if (moved !== clip) changed = true;
      // Slot -1: its link group, if any, is left as it is.
      if (moved) placed.push({ clip: moved, slot: -1 });
      continue;
    }
    const from = clip.timelinePosition;
    const to = clip.timelinePosition + clip.duration;
    const pieces = outside(ranges, from, to);
    if (pieces.length === 1 && pieces[0].start === from && pieces[0].end === to) {
      // No range crosses it: it only moves.
      const shift = removedBefore(ranges, from);
      if (shift !== 0) changed = true;
      placed.push({ clip: shift === 0 ? clip : { ...clip, timelinePosition: from - shift }, slot: slotAt(ranges, from) });
      continue;
    }
    changed = true;
    pieces.forEach((piece, i) => {
      const cut = clipPiece(clip, sourceVideos, piece.start - from, piece.end - from, {
        timelinePosition: piece.start - removedBefore(ranges, piece.start),
        keepId: i === 0,
        last: i === pieces.length - 1,
      });
      placed.push({ clip: cut, slot: slotAt(ranges, piece.start) });
    });
  }
  if (!changed) return clips;

  const earliest = new Map<string, number>();
  for (const { clip, slot } of placed) {
    if (slot < 0 || !clip.linkGroupId) continue;
    earliest.set(clip.linkGroupId, Math.min(slot, earliest.get(clip.linkGroupId) ?? slot));
  }
  const fresh = new Map<string, string>();
  return placed.map(({ clip, slot }) => {
    if (slot < 0 || !clip.linkGroupId || slot === earliest.get(clip.linkGroupId)) return clip;
    const key = `${clip.linkGroupId}#${slot}`;
    let id = fresh.get(key);
    if (!id) {
      id = uuidv4();
      fresh.set(key, id);
    }
    return { ...clip, linkGroupId: id };
  });
}

/**
 * The piece of `clip` from `start` to `end` seconds into it (timeline seconds,
 * measured from the clip's start), placed at `timelinePosition`: a window on
 * the same source at the same offset, with its animation trimmed to it
 * (`pieceAnimation`). `keepId` keeps the clip's id (so a selection of it
 * survives); otherwise the piece is a deep copy with a new one. Only the
 * `last` piece keeps the clip's transition, which plays at the clip's end;
 * the others get none, so no join plays one (ESCSUITE-482). Used by
 * `cutTimeRanges` and by "Silence In–Out range" (`silenceRange.ts`).
 */
export function clipPiece(
  clip: Clip,
  sourceVideos: readonly SourceVideo[],
  start: number,
  end: number,
  { timelinePosition, keepId, last }: { timelinePosition: number; keepId: boolean; last: boolean }
): Clip {
  const extendable = isExtendableClip(clip, sourceVideos.find((v) => v.id === clip.sourceVideoId));
  const copy = keepId ? { ...clip } : { ...cloneClip(clip), id: uuidv4() };
  return {
    ...copy,
    // A sped clip's piece is `speed` times as long in its source (ESCSUITE-471).
    ...(extendable ? { startTime: 0, endTime: end - start } : { startTime: sourceTimeAt(clip, start), endTime: sourceTimeAt(clip, end) }),
    duration: end - start,
    timelinePosition,
    ...(clip.animation ? { animation: pieceAnimation(clip.animation, start, end, clip.duration) } : {}),
    // A transition plays at a clip's end (`getActiveTransition`), and every
    // piece but the last now ends where the next one starts: one that kept it
    // played a fade or wipe at every cut (ESCSUITE-482).
    ...(last ? {} : { transition: { ...DEFAULT_TRANSITION } }),
  };
}

/**
 * `clip` on a row the cut moves but does not cut (ESCSUITE-434): moved left by
 * `before` (the time `ranges` remove before it, or before its link group's
 * earliest start) and ended where its out point lands after the cut, cut off
 * its out point, so it stays one clip and never reaches what follows it on its
 * row; null when nothing of it is left. Its keyframes keep their place in what
 * is left (`shortenAnimation`).
 */
function shortenClip(clip: Clip, sourceVideos: readonly SourceVideo[], ranges: readonly TimeRange[], before: number): Clip | null {
  const from = clip.timelinePosition;
  const to = from + clip.duration;
  const within = removedBefore(ranges, to) - before;
  if (within === 0) return before === 0 ? clip : { ...clip, timelinePosition: from - before };
  const duration = clip.duration - within;
  if (duration <= PIECE_EPSILON) return null;
  const extendable = isExtendableClip(clip, sourceVideos.find((v) => v.id === clip.sourceVideoId));
  return {
    ...clip,
    timelinePosition: from - before,
    duration,
    ...(extendable ? { startTime: 0, endTime: duration } : { endTime: sourceTimeAt(clip, duration) }),
    ...(clip.animation ? { animation: shortenAnimation(clip.animation, from, ranges, duration) } : {}),
  };
}

/**
 * A shortened clip's animation: a keyframe inside a range goes with the time
 * it stood in, every other one moves left by the time removed before it in the
 * clip (where two then meet, the later one stays), and the presets are capped
 * to the new length as a trim caps them.
 */
function shortenAnimation(animation: ClipAnimation, from: number, ranges: readonly TimeRange[], duration: number): ClipAnimation {
  const offset = removedBefore(ranges, from);
  const keyframes: ClipAnimation['keyframes'] = {};
  for (const [property, track] of Object.entries(animation.keyframes) as [keyof ClipAnimation['keyframes'], Keyframe[] | undefined][]) {
    if (!track) continue;
    const kept: Keyframe[] = [];
    for (const k of [...track].sort((a, b) => a.time - b.time)) {
      const at = from + k.time;
      if (ranges.some((r) => at > r.start + PIECE_EPSILON && at < r.end - PIECE_EPSILON)) continue;
      const time = k.time - (removedBefore(ranges, at) - offset);
      const last = kept[kept.length - 1];
      if (last && time - last.time <= PIECE_EPSILON) kept.pop();
      kept.push({ ...k, time });
    }
    keyframes[property] = kept;
  }
  return trimAnimation({ ...animation, keyframes }, { start: 0, end: duration });
}

/** The parts of `[from, to]` outside every range, each longer than the piece tolerance. */
function outside(ranges: readonly TimeRange[], from: number, to: number): TimeRange[] {
  const pieces: TimeRange[] = [];
  let at = from;
  for (const r of ranges) {
    if (r.end <= at) continue;
    if (r.start >= to) break;
    if (r.start - at > PIECE_EPSILON) pieces.push({ start: at, end: r.start });
    at = Math.max(at, r.end);
  }
  if (to - at > PIECE_EPSILON) pieces.push({ start: at, end: to });
  return pieces;
}

/**
 * A piece's animation: the keyframes trimmed to it as a trim crops them, and
 * the in and out presets only at the clip's own ends — a cut is a join, as a
 * split's is (`splitAnimation`), so nothing fades in or out at it.
 */
function pieceAnimation(animation: ClipAnimation, start: number, end: number, duration: number): ClipAnimation {
  const trimmed = trimAnimation(animation, { start, end });
  return {
    ...trimmed,
    in: start > PIECE_EPSILON ? { ...DEFAULT_ANIMATION.in } : trimmed.in,
    out: duration - end > PIECE_EPSILON ? { ...DEFAULT_ANIMATION.out } : trimmed.out,
  };
}
