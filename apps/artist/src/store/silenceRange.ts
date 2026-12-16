// "Silence In–Out range" (ESCSUITE-612): take what was said in a marked
// stretch of the timeline out of the sound and out of the captions, as one
// undo step.
//
// The Redact box (ESCSUITE-565) hides what is on screen; this is its
// counterpart for what is said. Every media clip the range crosses, on every
// track, is cut at the range's edges and the piece inside it gets one volume
// keyframe of 0, so it is silent throughout. Every caption cue wholly inside
// the range is removed; one that crosses an edge holds words from both sides,
// so it is kept and reported for the user to edit.
//
// Why ordinary data and no new project field: a volume keyframe of 0 is what
// the preview (`usePreviewRenderLoop`), every exporter and the speech mix
// (`core/audioMixer.ts`, `getAnimatedVolume`) and the headless kit (the same
// exporters) already apply, so they agree by construction, and a project saved
// with a silenced range opens silenced in every older build too: nothing
// there has to know about this feature. The saved project still holds the
// original source media, as it does under a Redact box.
//
// Pure: `clipSlice`'s `silenceRange` calls it inside one `set`.

import { v4 as uuidv4 } from 'uuid';
import type { Clip, ClipAnimation, SourceVideo, Track } from './types';
import { DEFAULT_ANIMATION } from './types';
import type { TimeRange } from '../core/silenceDetection';
import { KEYFRAME_TIME_EPSILON } from '../utils/animation';
import { clipPiece } from './rippleRanges';

/** How near an edge counts as on it: a millisecond, the tolerance cuts and splits use. */
const EDGE_EPSILON = KEYFRAME_TIME_EPSILON;

/** What a silenced piece's name ends with, so the timeline shows which piece it is. */
export const SILENCED_NAME_SUFFIX = ' (silenced)';

/** What `silenceTimeRange` did, or why it did nothing. */
export type SilenceRangeResult =
  | {
      kind: 'silenced';
      /** The timeline's clips afterwards. */
      clips: Clip[];
      /** The range, ordered and clamped at 0. */
      range: TimeRange;
      /** How many media clips now have a silent piece across the range. */
      silenced: number;
      /** How many caption cues inside the range were removed. */
      removedCaptions: number;
      /** The caption cues that cross an edge of the range: kept, words and all. */
      flaggedCaptionIds: string[];
    }
  /** The range holds no time, or nothing in it has sound or captions. */
  | { kind: 'nothing' }
  /**
   * A clip with sound, or a caption to remove, is on a locked track: nothing
   * is changed, since silencing all but that part would leave it audible.
   */
  | { kind: 'locked'; trackNames: string[] };

/** What the store's `silenceRange` answers: the result without the clips it wrote. */
export type SilenceRangeSummary =
  | Omit<Extract<SilenceRangeResult, { kind: 'silenced' }>, 'clips'>
  | Exclude<SilenceRangeResult, { kind: 'silenced' }>;

/** A clip whose sound the range must silence: any media clip but a still image. */
function hasSound(clip: Clip, sourceVideos: readonly SourceVideo[]): boolean {
  if (clip.overlayType) return false;
  return sourceVideos.find((v) => v.id === clip.sourceVideoId)?.mediaType !== 'image';
}

/** A caption cue: a clip with text on a caption track, as the sidecars and the player page read them. */
function isCue(clip: Clip, captionTracks: ReadonlySet<string>): boolean {
  return captionTracks.has(clip.trackId) && typeof clip.textData?.text === 'string';
}

/** `animation` (or none) with its volume replaced by one keyframe of 0: silent throughout. */
function silentAnimation(animation: ClipAnimation | undefined): ClipAnimation {
  const base = animation ?? { in: { ...DEFAULT_ANIMATION.in }, out: { ...DEFAULT_ANIMATION.out }, keyframes: {} };
  return { ...base, keyframes: { ...base.keyframes, volume: [{ time: 0, value: 0, easing: 'linear' }] } };
}

/**
 * Silence `range` (timeline seconds) on the whole timeline and take the
 * captions said in it out.
 *
 * - Every media clip with sound (video or audio, on any track, muted or hidden
 *   included, so unmuting one later cannot bring the words back) that the
 *   range crosses is cut at the range's edges. The piece inside gets one
 *   volume keyframe of 0, replacing any it had, and its name says
 *   "(silenced)". The pieces are made as "Remove silences" makes them
 *   (`clipPiece`): the first keeps the clip's id, only the last keeps its
 *   transition. Linked clips are cut at the same times, and, as a split does,
 *   each stretch between two cuts gets a link group of its own.
 * - Every caption cue wholly inside the range is removed. A cue that crosses
 *   an edge is kept and its id returned in `flaggedCaptionIds`. A cue that only
 *   touches an edge is neither.
 *
 * Refused whole when a clip it would change is on a locked track.
 */
export function silenceTimeRange(
  clips: readonly Clip[],
  tracks: readonly Track[],
  sourceVideos: readonly SourceVideo[],
  rawRange: TimeRange
): SilenceRangeResult {
  const start = Math.max(0, Math.min(rawRange.start, rawRange.end));
  const end = Math.max(rawRange.start, rawRange.end);
  if (!(end - start > EDGE_EPSILON)) return { kind: 'nothing' };

  const captionTracks = new Set(tracks.filter((t) => t.kind === 'captions').map((t) => t.id));
  const overlaps = (c: Clip) => c.timelinePosition < end - EDGE_EPSILON && c.timelinePosition + c.duration > start + EDGE_EPSILON;
  const inside = (c: Clip) => c.timelinePosition >= start - EDGE_EPSILON && c.timelinePosition + c.duration <= end + EDGE_EPSILON;

  const targets = new Set<string>();
  const removed = new Set<string>();
  const flaggedCaptionIds: string[] = [];
  for (const c of clips) {
    if (!overlaps(c)) continue;
    if (isCue(c, captionTracks)) {
      if (inside(c)) removed.add(c.id);
      else flaggedCaptionIds.push(c.id);
    } else if (hasSound(c, sourceVideos)) {
      targets.add(c.id);
    }
  }
  if (targets.size === 0 && removed.size === 0 && flaggedCaptionIds.length === 0) return { kind: 'nothing' };

  const lockedNames = new Set<string>();
  for (const c of clips) {
    if (!targets.has(c.id) && !removed.has(c.id)) continue;
    const track = tracks.find((t) => t.id === c.trackId);
    if (track?.locked) lockedNames.add(track.name);
  }
  if (lockedNames.size > 0) return { kind: 'locked', trackNames: [...lockedNames] };

  // Which stretch a piece lies in: 0 before the range, 1 inside it, 2 after.
  const slotOf = (position: number) => (position < start - EDGE_EPSILON ? 0 : position < end - EDGE_EPSILON ? 1 : 2);
  const locked = new Set(tracks.filter((t) => t.locked).map((t) => t.id));
  const placed: { clip: Clip; slot: number }[] = [];
  let silenced = 0;
  for (const clip of clips) {
    if (removed.has(clip.id)) continue;
    if (!targets.has(clip.id)) {
      // A clip linked to a cut one sits in a stretch by where it starts; one
      // on a locked row keeps its link as it is, as a split leaves it.
      placed.push({ clip, slot: locked.has(clip.trackId) ? -1 : slotOf(clip.timelinePosition) });
      continue;
    }
    const from = clip.timelinePosition;
    const to = from + clip.duration;
    const edges = [from, ...[start, end].filter((t) => t - from > EDGE_EPSILON && to - t > EDGE_EPSILON), to];
    for (let i = 0; i < edges.length - 1; i++) {
      const piece =
        edges.length === 2
          ? { ...clip }
          : clipPiece(clip, sourceVideos, edges[i] - from, edges[i + 1] - from, {
              timelinePosition: edges[i],
              keepId: i === 0,
              last: i === edges.length - 2,
            });
      const slot = slotOf(edges[i]);
      if (slot === 1) {
        silenced++;
        piece.animation = silentAnimation(piece.animation);
        if (!piece.name.endsWith(SILENCED_NAME_SUFFIX)) piece.name = `${piece.name}${SILENCED_NAME_SUFFIX}`;
      }
      placed.push({ clip: piece, slot });
    }
  }

  // A link group is a segment (ESCSUITE-355): its clips in the earliest
  // stretch keep its id, and those in each later stretch share a fresh one.
  const cutGroups = new Set(clips.filter((c) => targets.has(c.id) && c.linkGroupId).map((c) => c.linkGroupId!));
  const earliest = new Map<string, number>();
  for (const { clip, slot } of placed) {
    if (slot < 0 || !clip.linkGroupId || !cutGroups.has(clip.linkGroupId)) continue;
    earliest.set(clip.linkGroupId, Math.min(slot, earliest.get(clip.linkGroupId) ?? slot));
  }
  const fresh = new Map<string, string>();
  const result = placed.map(({ clip, slot }) => {
    const group = clip.linkGroupId;
    if (slot < 0 || !group || !cutGroups.has(group) || slot === earliest.get(group)) return clip;
    const key = `${group}#${slot}`;
    let id = fresh.get(key);
    if (!id) {
      id = uuidv4();
      fresh.set(key, id);
    }
    return { ...clip, linkGroupId: id };
  });

  return { kind: 'silenced', clips: result, range: { start, end }, silenced, removedCaptions: removed.size, flaggedCaptionIds };
}
