// One step of a trim, and the ripple tool's release, shared by the mouse and
// the keyboard.
//
// `useTrimDrag` applies a step on every mousemove and closes the ripple on
// release; `useClipKeyboard` (ESCSUITE-661) applies one per keydown and closes
// it at once. The rules are the same for both: a plain trim stops at the
// clip's neighbours and at its source's ends, and a ripple trim takes the linked
// partners with it (ESCSUITE-360) and shifts the later clips. The reasoning is
// in `useTrimDrag.ts`' header.
import type { GestureHistory } from '../../hooks/useGestureHistory';
import { clipTimelineLength } from '../../store/clipSpeed';
import { linkedPartners } from '../../store/linkedClips';
import { clampTrimToNeighbours } from '../../store/timelineSnapping';
import { isTrackLocked } from '../../store/trackLock';
import type { Clip, ToolType } from '../../store/types';
import { computeTrimUpdate, type TrimOrigin } from './timelineGeometry';
import type { TrimDragDeps } from './useTrimDrag';

/**
 * Whether a computed update would actually change the clip (ESCSUITE-101's "a
 * no-op edit refuses", applied to the one gesture that writes per frame).
 *
 * `computeTrimUpdate` returns the same update for every pointer position past a
 * limit, and the neighbour clamp turns "past a limit" from a rare case — the
 * source's own length — into the normal one for a gesture the user holds against
 * the neighbour. Writing it anyway costs a new clips array, a new `modified` and
 * a re-render every frame for no change. Comparing only the keys the update
 * carries is enough: `trimClip` derives `duration` from them and rebases the
 * animation from `trim.origin` by the resulting duration, so an update that
 * changes none of them would hand back the clip it was given.
 */
function changesClip(clip: Clip, update: Partial<Clip>): boolean {
  return (Object.keys(update) as (keyof Clip)[]).some((key) => clip[key] !== update[key]);
}

/** Where `edge` of a clip (or of its trim origin) sits on the timeline. */
export function edgeTime(clip: Pick<Clip, 'timelinePosition' | 'startTime' | 'endTime' | 'speed'>, edge: 'start' | 'end'): number {
  return edge === 'start' ? clip.timelinePosition : clip.timelinePosition + clipTimelineLength(clip);
}

/** The trim origin of a clip as it stands now. */
export function originOf(clip: Clip): TrimOrigin {
  return {
    startTime: clip.startTime,
    endTime: clip.endTime,
    timelinePosition: clip.timelinePosition,
    animation: clip.animation,
    speed: clip.speed,
  };
}

/** The clips a ripple trim of `clip` trims with it, and where each began. */
export function trimPartners(clips: Clip[], clip: Clip, activeTool: ToolType): Map<string, TrimOrigin> {
  return new Map(
    activeTool === 'ripple' ? linkedPartners(clips, clip).map((p) => [p.id, originOf(p)]) : []
  );
}

/** One step of a trim: `edge` of `clip` is wanted at `time`. */
export interface TrimStep {
  clip: Clip;
  edge: 'start' | 'end';
  /** The clip's values when the gesture began. */
  origin: TrimOrigin;
  time: number;
  partners: ReadonlyMap<string, TrimOrigin>;
  /** Trim the clip alone and put its partners back where they began. */
  alone: boolean;
}

/** Trim `trim.clip` as far towards `trim.time` as its limits let it go. */
export function applyTrim(
  trim: TrimStep,
  deps: Pick<TrimDragDeps, 'clips' | 'sourceVideos' | 'tracks' | 'activeTool' | 'trimClip'>,
  gestureHistory: GestureHistory
): void {
  const { clip } = trim;
  const { clips, sourceVideos, tracks, activeTool } = deps;
  const sourceVideo = sourceVideos.find(v => v.id === clip.sourceVideoId);

  // The ripple tool's trims may run over their neighbours: the release shifts
  // the later clips by however much the trim changed the clip's length, and
  // puts a start-trimmed clip's front back where it began (ESCSUITE-386), so
  // the overlap the drag makes lasts only as long as the drag.
  const limitedTime =
    activeTool === 'ripple'
      ? trim.time
      : clampTrimToNeighbours(clips, clip, trim.edge, trim.origin, trim.time);

  let update = computeTrimUpdate({
    edge: trim.edge,
    mouseTime: limitedTime,
    clip,
    sourceVideo,
    origin: trim.origin,
  });

  // ESCSUITE-360: the ripple tool trims the clip's linked partners with it.
  const partners = [...trim.partners]
    .map(([id, origin]) => ({ clip: clips.find((c) => c.id === id), origin }))
    .filter((p): p is { clip: Clip; origin: TrimOrigin } => p.clip !== undefined);
  if (!trim.alone && partners.some((p) => isTrackLocked(tracks, p.clip.trackId))) {
    // Refused whole, as a ripple trim that starts this way is: a clip an
    // earlier Alt move trimmed goes back to where it began, so the release
    // has nothing to shift.
    const home = computeTrimUpdate({
      edge: trim.edge,
      mouseTime: edgeTime(trim.origin, trim.edge),
      clip,
      sourceVideo,
      origin: trim.origin,
    });
    if (home && changesClip(clip, home)) {
      gestureHistory.commit((skipHistory) => deps.trimClip(clip.id, trim.edge, home, trim.origin, skipHistory));
    }
    return;
  }
  // The partner's update for the edge moved by `delta`. Partners exist only
  // for a ripple trim, so, like the grabbed clip's, it is not clamped.
  const partnerUpdate = (p: { clip: Clip; origin: TrimOrigin }, delta: number) => {
    const target = edgeTime(p.origin, trim.edge) + delta;
    return computeTrimUpdate({
      edge: trim.edge,
      mouseTime: target,
      clip: p.clip,
      sourceVideo: sourceVideos.find((v) => v.id === p.clip.sourceVideoId),
      origin: p.origin,
    });
  };
  let delta = 0;
  if (update && !trim.alone && partners.length > 0) {
    // Move every clip by the least any of them can follow, so none falls
    // out of step with the others.
    const wanted = edgeTime({ ...clip, ...update }, trim.edge) - edgeTime(trim.origin, trim.edge);
    delta = wanted;
    for (const p of partners) {
      const u = partnerUpdate(p, wanted);
      // A partner that cannot move at all (no source, or too short) holds the group still.
      const reached = u ? edgeTime({ ...p.clip, ...u }, trim.edge) - edgeTime(p.origin, trim.edge) : 0;
      if (Math.abs(reached) < Math.abs(delta)) delta = reached;
    }
    if (delta !== wanted) {
      update = computeTrimUpdate({
        edge: trim.edge,
        mouseTime: edgeTime(trim.origin, trim.edge) + delta,
        clip,
        sourceVideo,
        origin: trim.origin,
      });
    }
  }

  if (update && changesClip(clip, update)) {
    const primary = update;
    gestureHistory.commit((skipHistory) => deps.trimClip(clip.id, trim.edge, primary, trim.origin, skipHistory));
  }
  // With Alt (delta 0) a partner goes back to where it began.
  for (const p of partners) {
    if (isTrackLocked(tracks, p.clip.trackId)) continue;
    const u = partnerUpdate(p, delta);
    if (u && changesClip(p.clip, u)) {
      gestureHistory.commit((skipHistory) => deps.trimClip(p.clip.id, trim.edge, u, p.origin, skipHistory));
    }
  }
}

/** Close a ripple trim: shift the later clips by what the trim changed. */
export function closeRippleTrim(
  trim: {
    clipId: string;
    edge: 'start' | 'end';
    origin: TrimOrigin;
    /** The linked partners trimmed with it, or null when it was trimmed alone. */
    partners: ReadonlyMap<string, TrimOrigin> | null;
  },
  deps: Pick<TrimDragDeps, 'clips' | 'shiftClipsAfter' | 'setClipTimelinePosition'>,
  gestureHistory: GestureHistory
): void {
  // ESCSUITE-360: each linked partner's row closes its own gap too.
  const trimmed: [string, TrimOrigin][] = [
    [trim.clipId, trim.origin],
    ...(trim.partners ?? []),
  ];
  for (const [id, origin] of trimmed) {
    const clip = deps.clips.find((c) => c.id === id);
    if (!clip) continue;
    const originalEnd = edgeTime(origin, 'end');
    // An end trim moved the end; a start trim moved the front, and the
    // clips after it shift by the opposite of that (ESCSUITE-386).
    const delta =
      trim.edge === 'end'
        ? edgeTime(clip, 'end') - originalEnd
        : origin.timelinePosition - clip.timelinePosition;

    if (delta !== 0) {
      // Shift all clips after the original end position. Part of the trim
      // that produced it, not a step of its own: committed *before* the
      // gesture is closed below, so it is told to skip whenever the drag
      // wrote anything — and still pushes in the case where it did not,
      // which a non-zero delta makes unreachable today.
      gestureHistory.commit((skipHistory) =>
        deps.shiftClipsAfter(clip.trackId, originalEnd, delta, skipHistory)
      );
      // The start-trimmed clip keeps its place: its front goes back to where
      // the gesture began, and its end meets the shifted clips again.
      if (trim.edge === 'start') {
        gestureHistory.commit((skipHistory) =>
          deps.setClipTimelinePosition(clip.id, origin.timelinePosition, skipHistory)
        );
      }
    }
  }
}
