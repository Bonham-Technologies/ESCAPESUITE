// Clip slice: everything that adds, removes, moves or restyles a timeline clip.
// Actions that change which clips exist or where they sit recompute
// `timeline.duration`; the ones that only restyle a clip deliberately do not.
// `recalculateTimelineDuration` is the odd one out — it rewrites the duration
// alone, recording no undo step and leaving `modified` untouched.

import { v4 as uuidv4 } from 'uuid';
import type { StateCreator } from 'zustand';
import type { EditorState, Clip, ClipTransform, ClipEffects, BlendMode, Transition, ClipAnimation, TakeClipPart, TrimOrigin, SourceVideo, Marker } from './types';
import { DEFAULT_TRANSFORM, DEFAULT_EFFECTS, DEFAULT_TRANSITION, DEFAULT_ANIMATION } from './types';
import { cloneClip } from '../utils/deepClone';
import { maxPresetDuration, scaleAnimationTime, splitAnimation, trimAnimation, KEYFRAME_TIME_EPSILON } from '../utils/animation';
import { pushToHistory } from './storeHistory';
import { createTrackAtTop, findEmptyTrack, calculateTimelineDuration } from './projectFactory';
import { clipOnLockedTrack, isTrackLocked, lockedTrackIds } from './trackLock';
import { deletableWithLinks, linkedPartners, withLinkedClips, withoutLink } from './linkedClips';
import { pruneSelection } from './selectionPrune';
import { cutEditorBlock, cutHeldByLock, cutTimeRanges, linkedRows, normaliseRanges, rowsToMove } from './rippleRanges';
import { isSaneTransformWrite } from './transformGuard';
import { redactionHolds } from './redaction';
import { silenceTimeRange } from './silenceRange';
import { isExtendableClip } from './extendableClip';
import { overlapsSpan, startsAtOrAfter } from './timelineSnapping';
import { canHaveSpeed, clipSpeed, clipTimelineLength, isValidClipSpeed, sourceTimeAt, speedGroup } from './clipSpeed';
import { fitOnAddScale } from '../utils/canvasFit';
import {
  maskForPlacement,
  overlayPlacementToTransform,
  strokeForPlacement,
} from '../utils/overlayPlacement';

export type ClipSlice = Pick<EditorState, 'addClipToTimeline' | 'placeTakeOnTimeline' | 'removeClipFromTimeline' | 'rippleDeleteClip' | 'removeTimeRanges' | 'silenceRange' | 'shiftClipsAfter' | 'updateClip' | 'trimClip' | 'splitClip' | 'unlinkClip' | 'setClipSpeed' | 'moveClipToTrack' | 'setClipTimelinePosition' | 'updateClipTransform' | 'updateClipBlendMode' | 'updateClipEffects' | 'updateClipTransition' | 'updateClipAnimation' | 'duplicateClip' | 'recalculateTimelineDuration'>;

/**
 * How near a linked clip's edge a cut may fall and still count as falling on
 * it (ESCSUITE-355): the keyframe tolerance, a millisecond.
 */
const LINK_EDGE_EPSILON = KEYFRAME_TIME_EPSILON;

/**
 * A take's marks (ESCSUITE-567) as markers, measured from `takeStart`, where
 * the take landed, in the default marker colour; none for a take without
 * marks. Numbered in take order so "Mark 3" is the third press of M; a YouTube
 * chapter list reads the label. Both ways a take reaches the timeline use it:
 * the hand-off (`placeTakeOnTimeline`) and the library's Add to timeline
 * (`addClipToTimeline`, ESCSUITE-577). Each also hands them to `pushToHistory`,
 * so undoing that step takes them off and redo puts them back (ESCSUITE-578).
 */
function takeMarkers(marks: readonly number[], takeStart: number): Marker[] {
  return marks.map((time, index) => ({
    id: uuidv4(),
    time: takeStart + time,
    label: `Mark ${index + 1}`,
    color: '#ffcc00',
  }));
}

/** `added` merged into `markers` in time order; nothing to change when there are none. */
function withAddedMarkers(
  markers: Marker[],
  added: readonly Marker[]
): { markers: Marker[] } | Record<string, never> {
  if (added.length === 0) return {};
  return { markers: [...markers, ...added].sort((a, b) => a.time - b.time) };
}

/**
 * The two halves of `clip` split `splitTime` seconds in, or `null` when that
 * is not strictly inside it. Both halves are new clips with new ids; neither
 * is written anywhere.
 */
function splitHalves(clip: Clip, splitTime: number, sourceVideos: SourceVideo[]): [Clip, Clip] | null {
  // splitTime is relative to the clip's start on the timeline, which is
  // also the unit keyframes are stored in (0 = clip start) — so it doubles
  // as the split offset splitAnimation needs. A sped clip (ESCSUITE-471)
  // covers `speed` seconds of source per second of it; both halves keep the
  // speed, so each half's timeline length is its source span over it.
  const sourceTime = sourceTimeAt(clip, splitTime);

  // Validate split point is within clip bounds
  if (sourceTime <= clip.startTime || sourceTime >= clip.endTime) {
    return null;
  }

  const speed = clipSpeed(clip);
  const firstDuration = (sourceTime - clip.startTime) / speed;
  const secondDuration = (clip.endTime - sourceTime) / speed;

  // ESCSUITE-95: `{ ...clip }` alone would hand both halves the same
  // `animation` and `transform` (and effects/transition/mask/stroke/
  // textData/shapeData) references. `cloneClip` (structuredClone, already
  // used by duplicateClip) gives each half its own deep copy of the whole
  // clip up front; `splitAnimation` then rebases the keyframes and
  // reassigns the in/out presets instead of leaving the cloned `animation`
  // duplicated on both halves. A clip with no animation has nothing to
  // split, so both halves keep `undefined` exactly as before.
  let firstAnimation = clip.animation;
  let secondAnimation = clip.animation;
  if (clip.animation) {
    const split = splitAnimation(clip.animation, splitTime);
    firstAnimation = split.first;
    secondAnimation = split.second;
  }

  // ESCSUITE-304: a media clip's halves are two windows on its source, so
  // the second starts where the first ends. An overlay or an image has no
  // source timeline — its pair is always 0 / duration — and a second half
  // that inherited the split offset as its `startTime` had that offset taken
  // off its length by the next trim's `endTime - startTime` recompute.
  const extendable = isExtendableClip(
    clip,
    sourceVideos.find((v) => v.id === clip.sourceVideoId)
  );
  const firstPair = extendable ? { startTime: 0, endTime: firstDuration } : { endTime: sourceTime };
  const secondPair = extendable ? { startTime: 0, endTime: secondDuration } : { startTime: sourceTime };

  const firstClip: Clip = {
    ...cloneClip(clip),
    id: uuidv4(),
    ...firstPair,
    duration: firstDuration,
    name: `${clip.name} (1)`,
    animation: firstAnimation,
    // ESCSUITE-482: a transition plays at a clip's end, which is now the
    // second half's. The first half ends where the second starts, so keeping
    // it played the fade or wipe at the split.
    transition: { ...DEFAULT_TRANSITION },
  };

  const secondClip: Clip = {
    ...cloneClip(clip),
    id: uuidv4(),
    ...secondPair,
    duration: secondDuration,
    timelinePosition: clip.timelinePosition + firstDuration,
    name: `${clip.name} (2)`,
    animation: secondAnimation,
  };

  return [firstClip, secondClip];
}

/**
 * Limit the whole ripple to the shortest distance to zero or to a stationary
 * predecessor. A linked partner on another row can have a stationary clip
 * between it and the next partner. Sweep ends past starts once in time order
 * so each mover sees its own predecessor, without checking every pair.
 */
function availableRippleShift(movers: Clip[], stationary: Clip[], shift: number): number {
  if (movers.length === 0) return shift;
  const end = (c: Clip) => c.timelinePosition + c.duration;
  stationary.sort((a, b) => end(a) - end(b));
  movers.sort((a, b) => a.timelinePosition - b.timelinePosition);
  const previousEnd = new Map<string, number>();
  let i = 0;
  for (const clip of movers) {
    // Cues already overlapping the mover are not predecessors (ESCSUITE-308).
    while (i < stationary.length && startsAtOrAfter(clip, end(stationary[i]))) {
      const other = stationary[i++];
      previousEnd.set(other.trackId, end(other));
    }
    const floor = previousEnd.get(clip.trackId) ?? 0;
    if (startsAtOrAfter({ timelinePosition: floor }, clip.timelinePosition)) return 0;
    // Keep the original length when the two edges differ only by a float bit.
    if (!startsAtOrAfter(clip, floor + shift)) shift = clip.timelinePosition - floor;
  }
  return shift;
}

export const createClipSlice: StateCreator<EditorState, [], [], ClipSlice> = (set, get) => ({
  // Clip actions
  // ESCSUITE-84: a locked track's contents are frozen. Every mutating action
  // below asks `trackLock.ts`'s questions before touching state, and returns
  // `state` unchanged (no new clips array, no history entry) when the answer
  // is yes — see the spec at
  // .superpowers/sdd/2026-09-26-escsuite-84-track-lock/.
  //
  // ESCSUITE-87: the actions a gesture threads `skipHistory` through *report*
  // that refusal. Their lock guard therefore sits before the `set` and reads
  // through `get()` — the store's own state, the same way `addTrack` reads it —
  // so the action can answer `false` without writing, and `true` once the `set`
  // has run. See the shared doc comment on `EditorState` in `types.ts`.
  addClipToTimeline: (clipData, trackId?, position?, marks: readonly number[] = []) => set((state) => {
    // Only an explicit id can be locked — findEmptyTrack already skips locked
    // tracks (Task 1), so an omitted trackId can never land on one.
    if (isTrackLocked(state.project.timeline.tracks, trackId)) return state; // ESCSUITE-84
    let tracks = [...state.project.timeline.tracks];
    let targetTrackId = trackId;

    // Use empty track if available, otherwise create new track at top
    if (!targetTrackId) {
      const emptyTrack = findEmptyTrack(tracks, state.project.timeline.clips);
      if (emptyTrack) {
        targetTrackId = emptyTrack.id;
      } else {
        const newTrack = createTrackAtTop(tracks);
        tracks = [...tracks, newTrack];
        targetTrackId = newTrack.id;
      }
    }

    // Use playhead position if no position specified
    const timelinePosition = position ?? state.currentTime;

    // Fit on add (ESCSUITE-540): a clip whose picture is not the canvas's
    // own size is scaled to fit it — letterboxed, centred, nothing cut off —
    // the same scale the inspector's Fit to Canvas writes. Scale 1 is still
    // native source pixels, so a clip the canvas's size (and an overlay or an
    // audio clip, which have nothing to fit) stays at exactly 1. The scale is
    // stored on the clip, so a saved project reopens as it was saved; only a
    // resolution change confirmed in the picker refits it (ESCSUITE-535).
    // `placeTakeOnTimeline` fits a handed-over take's picture the same way
    // (ESCSUITE-559).
    const source = clipData.overlayType
      ? undefined
      : state.sourceVideos.find((v) => v.id === clipData.sourceVideoId);
    const initialScale = fitOnAddScale(state.project.resolution, source, clipData.crop);
    const initialScaleX = initialScale, initialScaleY = initialScale;

    const newClip: Clip = {
      ...clipData,
      trackId: targetTrackId,
      timelinePosition,
      blendMode: 'normal',
      transform: { ...DEFAULT_TRANSFORM, scaleX: initialScaleX, scaleY: initialScaleY },
      effects: { ...DEFAULT_EFFECTS },
      transition: { ...DEFAULT_TRANSITION },
    };

    const newClips = [...state.project.timeline.clips, newClip];
    const addedMarkers = takeMarkers(marks, timelinePosition);

    return {
      ...withAddedMarkers(state.markers, addedMarkers),
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          tracks,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      // A take's markers ride on the entry, as the hand-off's do (ESCSUITE-578).
      history: pushToHistory(state, false, addedMarkers),
    };
  }),

  // A whole take at once (ESCSUITE-14). Deliberately not a run of
  // addClipToTimeline calls: one `set` makes "one undo step" a property of the
  // code rather than a convention, and every part's position is measured
  // against the *same* timeline — a run would measure each part against a
  // timeline the part before it had already lengthened.
  placeTakeOnTimeline: (parts: TakeClipPart[], marks: readonly number[] = []) => set((state) => {
    // Every part missing is a real case (the caller skips a part whose blob is
    // gone). Placing nothing must not record an undo step that undoes nothing,
    // or leave an empty track behind.
    if (parts.length === 0) return state;

    const timeline = state.project.timeline;
    // Append at the end of whatever is already there. An empty timeline
    // measures 0, so the ordinary import still starts at 0 and this needs no
    // special case for it.
    const takeStart = calculateTimelineDuration(timeline.clips);

    const tracks = [...timeline.tracks];
    const clips = [...timeline.clips];
    // The primary takes the track a drop from the media library would take —
    // the lowest-index empty one — which is addClipToTimeline's own rule. A
    // companion may never reuse an empty track: the webcam belongs *above* the
    // screen, and an empty low-index track would put it underneath.
    const primaryTrack = findEmptyTrack(tracks, clips);

    // The rectangle the overlay sat in a corner of: the primary's own drawn
    // rect, not the canvas. The primary is fitted to the canvas, centred, the
    // way "Add to timeline" fits a clip (ESCSUITE-540; for a hand-off since
    // ESCSUITE-559) — so a capture of another size or shape is drawn in a
    // rectangle of its own, and the camera was in a corner of *that* while
    // recording. The rectangle carries the fit scale too, so the inset and the
    // border craft recorded in the capture's pixels are drawn as large as the
    // picture is. A primary with no stored dimensions (nothing ESCAPECRAFT
    // writes, but IndexedDB is not type-checked) is not fitted and leaves the
    // whole canvas as the frame, which is `overlayPlacementToTransform`'s
    // default.
    // Which part that is, is asked of the parts rather than taken as `parts[0]`
    // (ESCSUITE-71). The primary *is* first, by `app/takeImport.ts`'s contract,
    // but a take's audio companions have no picture at all — they arrive 0x0 —
    // and an audio part read as the frame means "the whole canvas", which is a
    // wrong answer that looks like a default. So the frame comes from the
    // take's first part that has a picture, which on every take ESCAPECRAFT
    // writes is the primary.
    const resolution = state.project.resolution;
    const framePart = parts.find((part) => part.mediaType !== 'audio');
    const frameScale = framePart ? fitOnAddScale(resolution, framePart) : 1;
    const overlayFrame =
      framePart !== undefined && framePart.width > 0 && framePart.height > 0
        ? {
            left: (resolution.width - framePart.width * frameScale) / 2,
            top: (resolution.height - framePart.height * frameScale) / 2,
            width: framePart.width * frameScale,
            height: framePart.height * frameScale,
            scale: frameScale,
          }
        : undefined;

    // One recording, edited as one (ESCSUITE-355): every part of a take of
    // more than one shares a link, so a split, a delete or a drag of the
    // picture takes the microphone with it. A take of one part has nothing to
    // link.
    const linkGroupId = parts.length > 1 ? uuidv4() : undefined;

    parts.forEach((part, index) => {
      let trackId: string;
      if (index === 0 && primaryTrack) {
        trackId = primaryTrack.id;
      } else {
        const created = createTrackAtTop(tracks);
        tracks.push(created);
        trackId = created.id;
      }

      // The placement the camera was drawn with, or nothing — asked once, so
      // the transform, the mask and the stroke cannot disagree about whether
      // this part is the take's camera. An audio part never takes any of the
      // three: it is never drawn, so a picture property on it would be a number
      // nobody reads that looks like a decision (ESCSUITE-71).
      const placement = part.mediaType !== 'audio' ? part.overlayPlacement : undefined;

      clips.push({
        id: uuidv4(),
        sourceVideoId: part.sourceVideoId,
        name: part.name,
        startTime: 0,
        endTime: part.duration,
        duration: part.duration,
        trackId,
        timelinePosition: takeStart + part.startOffset,
        blendMode: 'normal',
        // The part that carries the overlay placement is the one the camera was
        // drawn into. The take's picture (`framePart`, the primary) is fitted
        // to the canvas, centred, as "Add to timeline" fits a clip
        // (ESCSUITE-559); everything else imports at native size, centred.
        //
        // **An audio part takes the default transform, always** (ESCSUITE-71).
        // It is never drawn — `previewGeometry.getOverlayBounds` answers no
        // bounds for one and both renderers skip it — so the numbers here are
        // never read; it carries the whole default rather than nothing because
        // `Clip.transform` is a required field. Stated rather than left to the
        // 0x0 dimensions such a part arrives with, which reached the same place
        // by accident. The same question decides the mask and the stroke
        // (ESCSUITE-65).
        transform: placement
          ? overlayPlacementToTransform(placement, resolution, part, overlayFrame)
          : part === framePart
            ? { ...DEFAULT_TRANSFORM, scaleX: frameScale, scaleY: frameScale }
            : { ...DEFAULT_TRANSFORM },
        // ESCSUITE-65: the shape and the border the camera was recorded with,
        // mapped beside the corner and the size rather than bolted on after.
        // Spread conditionally so a part that is not the camera produces the
        // same clip object it produced before this ticket — byte for byte, not
        // just `toEqual`-equal.
        ...(placement
          ? {
              mask: maskForPlacement(placement, overlayFrame ?? resolution, part),
              stroke: strokeForPlacement(overlayFrame ?? resolution, resolution),
            }
          : {}),
        effects: { ...DEFAULT_EFFECTS },
        transition: { ...DEFAULT_TRANSITION },
        ...(linkGroupId ? { linkGroupId } : {}),
      });
    });

    const addedMarkers = takeMarkers(marks, takeStart);

    return {
      ...withAddedMarkers(state.markers, addedMarkers),
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...timeline,
          tracks,
          clips,
          duration: calculateTimelineDuration(clips),
        },
      },
      // The markers ride on the entry, so undoing the take takes them off
      // with its clips and redo puts them back (ESCSUITE-578).
      history: pushToHistory(state, false, addedMarkers),
    };
  }),

  removeClipFromTimeline: (clipId: string, alone?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    // ESCSUITE-115: an id that names no clip is nothing to do — the same
    // refusal `rippleDeleteClip` gives.
    if (!clips.some((c) => c.id === clipId)) return false;

    // ESCSUITE-355: the clips linked to it go too, except one a lock holds.
    const doomed = alone ? new Set([clipId]) : deletableWithLinks(clips, tracks, clipId);

    set((state) => {
      const newClips = state.project.timeline.clips.filter((c) => !doomed.has(c.id));
      // ESCSUITE-101: pruneSelection generalises the old `selectedClipId ===
      // clipId ? null : ...` ternary to the whole selection — dropping clipId
      // from selectedClipIds too, which nothing here used to do.
      const pruned = pruneSelection(newClips, state.selectedClipId, state.selectedClipIds);
      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
            duration: calculateTimelineDuration(newClips),
          },
        },
        selectedClipId: pruned.selectedClipId,
        selectedClipIds: pruned.selectedClipIds,
        history: pushToHistory(state),
      };
    });

    return true;
  },

  rippleDeleteClip: (clipId: string, alone?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    const target = clips.find((c) => c.id === clipId);
    if (!target) return false;

    // ESCSUITE-693: the linked segment occupies one span on the timeline.
    // Cutting 0–3 s also removes 3 s on a microphone row that started at
    // 0.5 s, even though only 2.5 s of microphone audio was deleted.
    const doomed = alone ? [target] : [target, ...linkedPartners(clips, target)];
    const editable = new Set(tracks.filter((t) => !t.locked).map((t) => t.id));
    const start = Math.min(...doomed.map((c) => c.timelinePosition));
    const rowEnds = new Map<string, number>();
    let span = 0;
    for (const clip of doomed) {
      if (!editable.has(clip.trackId)) return false;
      const length = clipTimelineLength(clip);
      // An Alt-split can leave several pieces of a group on one row.
      rowEnds.set(clip.trackId, Math.max(rowEnds.get(clip.trackId) ?? 0, clip.timelinePosition + length));
      // Measure from the anchor directly to preserve the exact length (ESCSUITE-364).
      span = Math.max(span, clip.timelinePosition - start + length);
    }
    const doomedIds = new Set(doomed.map((c) => c.id));
    const remaining = clips.filter((c) => !doomedIds.has(c.id));

    // The picture can have an outro before the microphone has finished.
    // Find later clips from each row's own end, then bring their partners.
    const later = new Set<string>();
    let limit = span;
    for (const clip of remaining) {
      const end = rowEnds.get(clip.trackId);
      if (end === undefined || !startsAtOrAfter(clip, end)) continue;
      later.add(clip.id);
      // A direct follower can fill the cut, but not a gap before the take.
      if (!startsAtOrAfter(clip, start + limit)) limit = clip.timelinePosition - start;
    }
    const moving = alone ? later : withLinkedClips(remaining, later);
    const movers: Clip[] = [];
    const stationary: Clip[] = [];
    for (const clip of remaining) {
      if (!moving.has(clip.id)) stationary.push(clip);
      else if (!editable.has(clip.trackId)) return false;
      else movers.push(clip);
    }
    const shift = availableRippleShift(movers, stationary, limit);
    if (shift <= 0 && moving.size > 0) {
      // An overlapping caption can leave no gap to close. The cue itself
      // can still be removed without disturbing its neighbours.
      const cue = !target.linkGroupId && target.overlayType === 'text' &&
        tracks.some((t) => t.id === target.trackId && t.kind === 'captions');
      if (!cue) return false;
    }

    const newClips = remaining.map((c) =>
      moving.has(c.id) ? { ...c, timelinePosition: Math.max(0, c.timelinePosition - shift) } : c
    );
    set((state) => ({
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      ...pruneSelection(newClips, state.selectedClipId, state.selectedClipIds),
      history: pushToHistory(state),
    }));
    return true;
  },

  // ESCSUITE-403: "Remove silences". Every row of the take moves by the same
  // time at the same timeline time, so a lock on any of them refuses the whole
  // cut, as it refuses a linked ripple delete.
  //
  // ESCSUITE-434: `moveEverything` moves every other row too, bar a locked one
  // and any row linked to one (they stay put, as a lock asks), and the markers
  // and in/out points; the
  // undo entry then carries those, so one Ctrl+Z restores them with the clips.
  removeTimeRanges: (clipId, ranges, moveEverything = false) => {
    const { clips, tracks } = get().project.timeline;
    const clip = clips.find((c) => c.id === clipId);
    const cuts = normaliseRanges(ranges);
    if (!clip || cuts.length === 0) return false;
    const rows = linkedRows(clips, clip);
    if (cutHeldByLock(clips, tracks, clip)) return false;

    const moveRows = moveEverything ? rowsToMove(clips, tracks, rows) : new Set<string>();
    const result = cutTimeRanges(clips, get().sourceVideos, rows, cuts, moveRows);
    const { inPoint, outPoint, markers } = get();
    const editor = moveEverything ? cutEditorBlock({ inPoint, outPoint, markers }, cuts) : null;
    if (result === clips && !editor) return false; // nothing to cut or move
    const newClips = [...result];
    set((state) => {
      const pruned = pruneSelection(newClips, state.selectedClipId, state.selectedClipIds);
      return {
        ...(editor ?? {}),
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
            duration: calculateTimelineDuration(newClips),
          },
        },
        selectedClipId: pruned.selectedClipId,
        selectedClipIds: pruned.selectedClipIds,
        history: pushToHistory(state, editor !== null),
      };
    });
    return true;
  },

  silenceRange: (start, end) => {
    const { clips, tracks } = get().project.timeline;
    const result = silenceTimeRange(clips, tracks, get().sourceVideos, { start, end });
    if (result.kind !== 'silenced') return result;
    const { clips: newClips, ...summary } = result;
    set((state) => {
      // The cues that cross an edge still hold words from inside the range:
      // selected, so the inspector shows the first one to edit.
      const flagged = summary.flaggedCaptionIds;
      const selection =
        flagged.length > 0
          ? { selectedClipId: flagged[0], selectedClipIds: new Set(flagged) }
          : pruneSelection(newClips, state.selectedClipId, state.selectedClipIds);
      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
            duration: calculateTimelineDuration(newClips),
          },
        },
        ...selection,
        // The section was marked to silence it, not to export it: with the
        // points left set, Export would offer that second or two as its main
        // button (ESCSUITE-675). The undo entry carries them, so undo puts
        // them back with the sound.
        inPoint: null,
        outPoint: null,
        history: pushToHistory(state, state.inPoint !== null || state.outPoint !== null),
      };
    });
    return summary;
  },

  // Shift all clips on a track that are after a certain time by a delta amount.
  //
  // `skipHistory` as on `updateClipTransform` and the rest (ESCSUITE-77). Its one
  // production caller is a ripple trim, which calls it once on release after a
  // drag that has already pushed its entry — and pushing a second one made one
  // gesture two undo steps: the first Ctrl+Z slid the downstream clips back and
  // left the clip trimmed, a state the user had never seen. Optional and last, so
  // a call that omits it is one undo step exactly as before; `rippleDeleteClip`
  // does its own shifting inside one `set` and does not come through here.
  shiftClipsAfter: (trackId: string | undefined, afterTime: number, delta: number, skipHistory?: boolean) => {
    // Nothing shifted is nothing written, so `false` — the same answer a lock
    // gives, for the same reason (ESCSUITE-87): there is no undo entry here for
    // a later write of the gesture to join.
    if (delta === 0) return false;

    // A locked track holds its clips where they are (ESCSUITE-84). One row is
    // the whole question here: the shift below only moves clips whose
    // `trackId` matches, so an undefined `trackId` moves nothing and has
    // nothing to refuse.
    const { tracks } = get().project.timeline;
    if (isTrackLocked(tracks, trackId)) return false; // ESCSUITE-84

    set((state) => {
      const newClips = state.project.timeline.clips.map((clip) => {
        // Shift clips on the same track that start at or after the given time,
        // a clip within the overlap tolerance of it included (ESCSUITE-364).
        if (clip.trackId === trackId && startsAtOrAfter(clip, afterTime)) {
          return {
            ...clip,
            timelinePosition: Math.max(0, clip.timelinePosition + delta),
          };
        }
        return clip;
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
            duration: calculateTimelineDuration(newClips),
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  // `skipHistory` is `updateClipTransform`'s flag, in the same shape and for the
  // same reason (ESCSUITE-75): the inspector's mask and stroke sliders write on
  // every `input` event, so the gesture's first write pushes the undo entry and
  // the rest of the drag passes `true`. Optional and last, so every existing
  // caller is a single undo step exactly as before.
  //
  // Carries no animation logic (ESCSUITE-110 review round 1 moved it out, into
  // `trimClip` below): this action's other caller, `useClipEditorActions.ts`'s
  // mask/stroke handlers, never touches `startTime`/`endTime`, and a timeline
  // trim goes through `trimClip` instead.
  updateClip: (clipId: string, updates: Partial<Clip>, skipHistory?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    // ESCSUITE-172: an id that names no clip is nothing to do — the same
    // "nothing to do" refusal removeClipFromTimeline (ESCSUITE-115) already
    // gives, generalised here: the `map` below would match nothing and the
    // `set` would still run, stamping `modified` and pushing an undo entry for
    // an edit that touched nothing. The crop handle gesture's unmount-mid-drag
    // flush is the real caller that reaches this (`useCropHandleGesture.ts`).
    if (!clips.some((c) => c.id === clipId)) return false;
    // ESCSUITE-255: the crop gesture writes a transform through here, and a
    // non-finite one must not reach the project (nor the undo history).
    if (updates.transform && !isSaneTransformWrite(updates.transform)) return false;
    // ESCSUITE-565: nothing may leave a redaction see-through.
    if (!redactionHolds({ ...clips.find((c) => c.id === clipId)!, ...updates })) return false;

    set((state) => {
      const newClips = state.project.timeline.clips.map((clip) => {
        if (clip.id !== clipId) return clip;

        const updated = { ...clip, ...updates };
        // Recalculate duration if start/end times changed (over the clip's
        // speed, ESCSUITE-471)
        if (updates.startTime !== undefined || updates.endTime !== undefined) {
          updated.duration = clipTimelineLength(updated);
        }
        return updated;
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
            duration: calculateTimelineDuration(newClips),
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  // ESCSUITE-110 (review round 1): the one write a timeline trim goes
  // through — `useTrimDrag`'s commit, on every mousemove of the gesture. Split
  // out of `updateClip` for two reasons the review raised:
  //
  // 1. GESTURE SAFETY. A trim writes on every mousemove, so `updates` only
  //    ever carries the one edge's new position — rebasing from the clip's
  //    CURRENT `animation` (as the first version of this fix did) rebases from
  //    whatever the PREVIOUS move in the same gesture already cropped it to,
  //    compounding the loss on every move and making an overshoot
  //    irrecoverable: drag inward past a keyframe, then back out past where it
  //    started, and the keyframe the first move dropped is gone for good
  //    rather than restored. `origin.animation` is the clip's animation as it
  //    stood BEFORE the gesture began (captured once, on mousedown, by
  //    `useTrimDrag`'s `TrimOrigin`) — every move rebases from that same
  //    pristine value, so the write this function produces is a pure function
  //    of (origin, current pointer position), not of the gesture's history.
  //    Moving back to exactly where the gesture started reproduces the
  //    original animation exactly, however many moves came between.
  // 2. EXPLICITNESS. Which edge moved is `edge`, passed straight through from
  //    `TrimState.edge` — the value `useTrimDrag` already tracks. Review round
  //    2 finished this: `edge` is now the ONLY thing this function branches on
  //    to place the front cut — never which of `updates`' fields happen to be
  //    set. Round 1 still guarded the duration recompute below on
  //    `updates.startTime !== undefined || updates.endTime !== undefined ||
  //    updates.duration !== undefined`, a second, unnecessary sniff: this
  //    action has exactly one caller, and it always sends `startTime` and/or
  //    `endTime`, so the guard's "false" side could never be exercised by a
  //    real call — an untestable branch. Duration is now recomputed from the
  //    merged `startTime`/`endTime` unconditionally, with no guard at all.
  //
  // `start`, the front cut in the clip's own original local-time coordinates
  // (the same units `Keyframe.time` and `trimAnimation`'s `start`/`end` use),
  // is 0 for an end-edge trim, where the front never moves. For a start-edge
  // trim it is `updates.timelinePosition - origin.timelinePosition` —
  // `computeTrimUpdate` always supplies `timelinePosition` on a start-edge
  // update, for EITHER clip kind: a source clip's start-trim moves it
  // together with `startTime`, an extendable clip's (no source to trim) moves
  // it alone. `Partial<Clip>` cannot say that in the type, so it is asserted
  // here rather than defaulted with `??` — a caller that broke the contract
  // should get `NaN` propagated loudly, not a silently-wrong `start`. `end` is
  // simply `start` plus the new duration, since nothing before `start` or
  // after `end` survives the trim either way — see `trimAnimation`'s own doc
  // comment.
  trimClip: (
    clipId: string,
    edge: 'start' | 'end',
    updates: Partial<Clip>,
    origin: TrimOrigin,
    skipHistory?: boolean
  ) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    if (!clips.some((c) => c.id === clipId)) return false; // ESCSUITE-172

    set((state) => {
      const newClips = state.project.timeline.clips.map((clip) => {
        if (clip.id !== clipId) return clip;

        const updated = { ...clip, ...updates };
        updated.duration = clipTimelineLength(updated);

        if (origin.animation) {
          const originDuration = clipTimelineLength(origin);
          const start = edge === 'end' ? 0 : (updates.timelinePosition as number) - origin.timelinePosition;

          if (updated.duration < originDuration - KEYFRAME_TIME_EPSILON) {
            updated.animation = trimAnimation(origin.animation, { start, end: start + updated.duration });
          } else {
            // Not shorter than the gesture's own start (lengthening, or back
            // to exactly where it began): restore the origin's animation
            // exactly, rather than leaving whatever the last inward move of
            // this same gesture had cropped it to.
            updated.animation = origin.animation;
          }
        }

        return updated;
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
            duration: calculateTimelineDuration(newClips),
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  splitClip: (clipId: string, splitTime: number, alone?: boolean) => set((state) => {
    if (clipOnLockedTrack(state.project.timeline.clips, state.project.timeline.tracks, clipId)) return state; // ESCSUITE-84
    const clip = state.project.timeline.clips.find((c) => c.id === clipId);
    if (!clip) return state;

    const halves = splitHalves(clip, splitTime, state.sourceVideos);
    if (!halves) return state;
    const [firstClip] = halves;

    // ESCSUITE-355: every linked clip the cut crosses is cut at the same
    // timeline time, at its own offset into itself — a microphone captured
    // half a second after the screen is split half a second earlier into its
    // own clip. A link group is a segment, so the right halves, and any linked
    // clip that lies wholly after the cut, join a new group; the left halves
    // keep the old one. A linked clip on a locked track is left whole.
    const cutAt = clip.timelinePosition + splitTime;
    const locked = lockedTrackIds(state.project.timeline.tracks);
    const replaced = new Map<string, [Clip, Clip]>([[clip.id, halves]]);
    let rightGroup: string | undefined;
    if (!alone && clip.linkGroupId) {
      rightGroup = uuidv4();
      for (const partner of linkedPartners(state.project.timeline.clips, clip)) {
        if (locked.has(partner.trackId)) continue;
        // A cut within a hair of a partner's edge is no cut of it: it would
        // leave a sliver of a clip (ripple arithmetic leaves edges a float
        // bit off).
        const offset = cutAt - partner.timelinePosition;
        if (offset < LINK_EDGE_EPSILON || partner.duration - offset < LINK_EDGE_EPSILON) continue;
        const pair = splitHalves(partner, offset, state.sourceVideos);
        if (pair) replaced.set(partner.id, pair);
      }
    }
    const regroup = (c: Clip): Clip => (rightGroup ? { ...c, linkGroupId: rightGroup } : c);

    const newClips: Clip[] = [];
    const added: Clip[] = [];
    for (const c of state.project.timeline.clips) {
      const pair = replaced.get(c.id);
      if (pair) {
        added.push(pair[0], regroup(pair[1]));
      } else if (
        rightGroup &&
        c.linkGroupId === clip.linkGroupId &&
        !locked.has(c.trackId) &&
        c.timelinePosition >= cutAt - LINK_EDGE_EPSILON
      ) {
        newClips.push(regroup(c));
      } else {
        newClips.push(c);
      }
    }
    newClips.push(...added);

    // ESCSUITE-101: the original clip is gone — replaced by the two halves —
    // so it has to leave selectedClipIds too if a multi-selection held it;
    // pruneSelection does that. selectedClipId is still explicitly the first
    // half, exactly as before. But if the original was one of a multi-selection,
    // dropping it and leaving selectedClipId pointing at a clip the Set does
    // NOT contain would disagree with itself — so a selection that held the
    // original swaps it for the first half, keeping the two in step. One that
    // did not hold it gives way to the first half alone (ESCSUITE-698): kept,
    // Delete would take those clips while the inspector showed the half.
    const wasSelected = state.selectedClipIds.has(clipId);
    const prunedIds = pruneSelection(newClips, state.selectedClipId, state.selectedClipIds).selectedClipIds;
    const selectedClipIds = wasSelected ? new Set([...prunedIds, firstClip.id]) : new Set<string>();
    return {
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      selectedClipId: firstClip.id,
      selectedClipIds,
      history: pushToHistory(state),
    };
  }),

  unlinkClip: (clipId: string) => {
    const { clips, tracks } = get().project.timeline;
    const clip = clips.find((c) => c.id === clipId);
    if (!clip?.linkGroupId) return false;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84

    // A group of one links nothing, so the last partner left goes too —
    // unless a lock holds it (ESCSUITE-84), when its now-lonely link is left
    // as it is: harmless, since it names no other clip.
    const partners = linkedPartners(clips, clip);
    const last = partners.length === 1 && !isTrackLocked(tracks, partners[0].trackId) ? [partners[0].id] : [];
    const unlink = new Set([clipId, ...last]);

    set((state) => {
      const newClips = state.project.timeline.clips.map((c) => (unlink.has(c.id) ? withoutLink(c) : c));
      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: { ...state.project.timeline, clips: newClips },
        },
        history: pushToHistory(state),
      };
    });

    return true;
  },

  // ESCSUITE-471. See the doc comment on `EditorState.setClipSpeed` and
  // `docs/reference/clip-speed.md`.
  setClipSpeed: (clipId: string, speed: number) => {
    if (!isValidClipSpeed(speed)) return false;
    const { clips, tracks } = get().project.timeline;
    const sourceVideos = get().sourceVideos;
    const clip = clips.find((c) => c.id === clipId);
    if (!clip || !canHaveSpeed(clip, sourceVideos)) return false;

    // The clip and every linked media clip: a take's parts play in step.
    const group = speedGroup(clips, clip, sourceVideos);
    if (group.some((c) => isTrackLocked(tracks, c.trackId))) return false; // ESCSUITE-84
    if (group.every((c) => clipSpeed(c) === speed)) return false;

    // Each part keeps its source span and is rescaled about the group's
    // earliest start, so a part that began half a second after the screen
    // (a microphone) begins half a second / ratio after it, still in step.
    const anchor = Math.min(...group.map((c) => c.timelinePosition));
    const oldEnd = Math.max(...group.map((c) => c.timelinePosition + c.duration));
    const changed = new Map<string, Clip>();
    for (const c of group) {
      const ratio = clipSpeed(c) / speed;
      // `speed` 1 is no speed: the key is dropped, so a clip set back to 1 is
      // the clip it was before it was ever sped.
      const { speed: _old, ...rest } = c;
      const duration = clipTimelineLength({ ...c, speed });
      const transition =
        c.transition && c.transition.type !== 'none' && c.transition.duration > maxPresetDuration(duration)
          ? { ...c.transition, duration: maxPresetDuration(duration) }
          : c.transition;
      changed.set(c.id, {
        ...rest,
        ...(speed === 1 ? {} : { speed }),
        duration,
        timelinePosition: anchor + (c.timelinePosition - anchor) * ratio,
        transition,
        ...(c.animation ? { animation: scaleAnimationTime(c.animation, ratio, duration) } : {}),
      });
    }
    const newEnd = Math.max(...[...changed.values()].map((c) => c.timelinePosition + c.duration));
    const delta = newEnd - oldEnd;

    // The clips after the group on its rows move by the length it gained or
    // lost, all by the same time, so a later take on those rows stays in step.
    // The rows are the group's and every row a link reaches from them
    // (`linkedRows`, the rows a cut moves together): a later take with a part
    // on a row the group never reaches (its camera) moves whole. A clip that
    // would move on a locked row refuses the change, as a cut's lock does.
    const rows = linkedRows(clips, clip);
    let heldByLock = false;
    const newClips = clips.map((c) => {
      const sped = changed.get(c.id);
      if (sped) return sped;
      if (delta !== 0 && rows.has(c.trackId) && startsAtOrAfter(c, oldEnd)) {
        if (isTrackLocked(tracks, c.trackId)) heldByLock = true;
        return { ...c, timelinePosition: Math.max(0, c.timelinePosition + delta) };
      }
      return c;
    });
    if (heldByLock) return false;

    // A clip that sat between a part's end and the group's end (on a part's
    // row) does not move: refuse a change that would run a part, or a clip
    // the ripple moved, into it — a slow-down's longer part, or a speed-up's
    // later clips pulled back over it. An overlap the moved clip already had
    // (ESCSUITE-308's imported cues) is not new. `newClips` is `clips` mapped,
    // so the two line up by index, and an unmoved clip is the same object.
    for (let i = 0; i < newClips.length; i++) {
      const now = newClips[i];
      const was = clips[i];
      if (now === was) continue;
      const end = now.timelinePosition + now.duration;
      const blocked = newClips.some(
        (c, j) =>
          c === clips[j] &&
          c.trackId === now.trackId &&
          overlapsSpan(c, now.timelinePosition, end) &&
          !overlapsSpan(c, was.timelinePosition, was.timelinePosition + was.duration)
      );
      if (blocked) return false;
    }

    set((state) => ({
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      history: pushToHistory(state),
    }));
    return true;
  },

  moveClipToTrack: (clipId: string, trackId: string) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    if (isTrackLocked(tracks, trackId)) return false; // ESCSUITE-84
    if (!clips.some((c) => c.id === clipId)) return false; // ESCSUITE-172

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip =>
        clip.id === clipId ? { ...clip, trackId } : clip
      );

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
          },
        },
        history: pushToHistory(state),
      };
    });

    return true;
  },

  // `skipHistory` as on `updateClip`, `shiftClipsAfter` and the rest
  // (ESCSUITE-79). Its one production caller is the clip drag's commit, which
  // writes twice when a drop changed both the clip's row and its time:
  // `moveClipToTrack` pushes the entry — snapshotting the clip where the gesture
  // found it — and this one joins it. Pushing a second made one drag two undo
  // steps, the first Ctrl+Z putting the time back and leaving the clip on its new
  // row, a state the user had never seen. Optional and last, so a call that omits
  // it is one undo step exactly as before.
  setClipTimelinePosition: (clipId: string, position: number, skipHistory?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    if (!clips.some((c) => c.id === clipId)) return false; // ESCSUITE-172

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip =>
        clip.id === clipId ? { ...clip, timelinePosition: Math.max(0, position) } : clip
      );

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
            duration: calculateTimelineDuration(newClips),
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  updateClipTransform: (clipId: string, transformUpdates: Partial<ClipTransform>, skipHistory?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    if (!clips.some((c) => c.id === clipId)) return false; // ESCSUITE-172
    if (!isSaneTransformWrite(transformUpdates)) return false; // ESCSUITE-255
    const target = clips.find((c) => c.id === clipId)!;
    // ESCSUITE-565: a redaction's opacity stays at 100%.
    if (!redactionHolds({ ...target, transform: { ...target.transform, ...transformUpdates } })) return false;

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip => {
        if (clip.id !== clipId) return clip;
        return {
          ...clip,
          transform: { ...clip.transform, ...transformUpdates },
        };
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  // `=> boolean` since fix round 1 of ESCSUITE-172: the same map-and-set shape
  // as updateClipTransform and the rest — an id that names no clip matched
  // nothing in the `map` below, but the `set` ran anyway. Its one caller
  // (`useClipEditorActions.ts`'s handleBlendModeChange) is a plain callback,
  // not a gesture threading `skipHistory`, so it needs no change.
  updateClipBlendMode: (clipId: string, blendMode: BlendMode) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    if (!clips.some((c) => c.id === clipId)) return false; // ESCSUITE-172

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip =>
        clip.id === clipId ? { ...clip, blendMode } : clip
      );

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
          },
        },
        history: pushToHistory(state),
      };
    });

    return true;
  },

  // `skipHistory` as on `updateClipTransform` and `updateClip` (ESCSUITE-75):
  // the Effects section's blur slider steps in halves from 0 to 50, so a full
  // drag is around a hundred writes and exactly one undo entry.
  updateClipEffects: (clipId: string, effectsUpdates: Partial<ClipEffects>, skipHistory?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    const target = clips.find((c) => c.id === clipId);
    if (!target) return false; // ESCSUITE-172
    // ESCSUITE-565: a redaction has no blur of its own.
    if (!redactionHolds({ ...target, effects: { ...target.effects, ...effectsUpdates } })) return false;

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip => {
        if (clip.id !== clipId) return clip;
        return {
          ...clip,
          effects: { ...clip.effects, ...effectsUpdates },
        };
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  // `skipHistory` as on `updateClipTransform`, `updateClip` and
  // `updateClipEffects` (ESCSUITE-77 finishing ESCSUITE-75): the Transition Out
  // section's duration slider writes on every `input` event, so the gesture's
  // first write pushes the undo entry and the rest of the drag passes `true`.
  updateClipTransition: (clipId: string, transitionUpdates: Partial<Transition>, skipHistory?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    const target = clips.find((c) => c.id === clipId);
    if (!target) return false; // ESCSUITE-172
    // ESCSUITE-565: a redaction never takes part in a transition.
    if (!redactionHolds({ ...target, transition: { ...DEFAULT_TRANSITION, ...target.transition, ...transitionUpdates } })) {
      return false;
    }

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip => {
        if (clip.id !== clipId) return clip;
        // Seed from DEFAULT_TRANSITION the way updateClipAnimation seeds from DEFAULT_ANIMATION:
        // a clip loaded from a foreign project file can be missing `transition` entirely, and a
        // half-written `{ type }` with no duration crashes TransitionSection's `duration.toFixed(1)`.
        return {
          ...clip,
          transition: { ...DEFAULT_TRANSITION, ...clip.transition, ...transitionUpdates },
        };
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  // `skipHistory` again (ESCSUITE-77): the Animation section's two duration
  // sliders, Animate In and Animate Out, write on every `input` event. The
  // preset and easing selects reach this action too and never pass the flag, so
  // they keep their own entry each.
  updateClipAnimation: (clipId: string, animationUpdates: Partial<ClipAnimation>, skipHistory?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    const target = clips.find((c) => c.id === clipId);
    if (!target) return false; // ESCSUITE-172
    // ESCSUITE-565: no fade, blur or other see-through animation on a redaction.
    if (!redactionHolds(withAnimationUpdates(target, animationUpdates))) return false;

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip => {
        if (clip.id !== clipId) return clip;
        return withAnimationUpdates(clip, animationUpdates);
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  duplicateClip: (clipId: string) => set((state) => {
    if (clipOnLockedTrack(state.project.timeline.clips, state.project.timeline.tracks, clipId)) return state; // ESCSUITE-84
    const clip = state.project.timeline.clips.find(c => c.id === clipId);
    if (!clip) return state;

    // Place duplicated clip right after the original
    const newPosition = clip.timelinePosition + clip.duration;

    // Check for overlap and find next available position
    let position = newPosition;
    const trackClips = state.project.timeline.clips
      .filter(c => c.trackId === clip.trackId && c.id !== clipId)
      .sort((a, b) => a.timelinePosition - b.timelinePosition);

    for (const otherClip of trackClips) {
      const otherEnd = otherClip.timelinePosition + otherClip.duration;
      if (position < otherEnd && position + clip.duration > otherClip.timelinePosition) {
        // Overlap detected, move position to after this clip
        position = otherEnd;
      }
    }

    // A copy is a new clip, linked to nothing (ESCSUITE-355): linked to the
    // original's partners, a split of the copy would cut them too.
    const duplicatedClip: Clip = {
      ...withoutLink(cloneClip(clip)),
      id: uuidv4(),
      timelinePosition: position,
      name: `${clip.name} (copy)`,
    };

    const newClips = [...state.project.timeline.clips, duplicatedClip];

    return {
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      // The copy alone, so the next Delete takes it and not the original (ESCSUITE-698).
      selectedClipId: duplicatedClip.id,
      selectedClipIds: new Set<string>(),
      history: pushToHistory(state),
    };
  }),

  recalculateTimelineDuration: () => set((state) => ({
    project: {
      ...state.project,
      timeline: {
        ...state.project.timeline,
        duration: calculateTimelineDuration(state.project.timeline.clips),
      },
    },
  })),
});

/**
 * A clip with `animationUpdates` merged into its animation: `in` and `out`
 * merged field by field, `keyframes` replaced whole when given. The one merge
 * `updateClipAnimation` both checks (ESCSUITE-565) and writes.
 */
function withAnimationUpdates(clip: Clip, animationUpdates: Partial<ClipAnimation>): Clip {
  const currentAnimation = clip.animation || { ...DEFAULT_ANIMATION };
  return {
    ...clip,
    animation: {
      ...currentAnimation,
      ...animationUpdates,
      // Deep merge in/out if provided
      in: animationUpdates.in ? { ...currentAnimation.in, ...animationUpdates.in } : currentAnimation.in,
      out: animationUpdates.out ? { ...currentAnimation.out, ...animationUpdates.out } : currentAnimation.out,
      keyframes: animationUpdates.keyframes !== undefined ? animationUpdates.keyframes : currentAnimation.keyframes,
    },
  };
}
