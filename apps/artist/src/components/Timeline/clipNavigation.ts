// What the keyboard needs to know about the clips (ESCSUITE-661): which one is
// next, how far a step goes, and what a screen reader is told. Pure functions,
// no store and no DOM; `useClipKeyboard.ts` is the hook that uses them.
import type { Clip, SourceVideo, Track } from '../../store/types';
import { clipSpeed, formatClipSpeed } from '../../store/clipSpeed';
import { formatTime } from '../../utils/timeUtils';

export type ClipArrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

/** The clips on one track, in the order they play. */
function trackClips(clips: Clip[], trackId: string): Clip[] {
  return clips
    .filter((clip) => clip.trackId === trackId)
    .sort((a, b) => a.timelinePosition - b.timelinePosition);
}

/** The clip on a track closest to `time`, or undefined on an empty track. */
export function nearestClip(clips: Clip[], trackId: string, time: number): Clip | undefined {
  const distance = (clip: Clip) =>
    Math.max(clip.timelinePosition - time, time - (clip.timelinePosition + clip.duration), 0);
  let best: Clip | undefined;
  for (const clip of trackClips(clips, trackId)) {
    // `<=`: at a cut both clips are at distance 0, and the later one starts here.
    if (!best || distance(clip) <= distance(best)) best = clip;
  }
  return best;
}

/** The first clip in reading order: the top track that has one, its earliest. */
export function firstClip(clips: Clip[], tracksTopFirst: Track[]): Clip | undefined {
  for (const track of tracksTopFirst) {
    const [first] = trackClips(clips, track.id);
    if (first) return first;
  }
  return undefined;
}

/**
 * The clip an arrow goes to from `clip`: the previous or next on its track, or
 * the closest one on the next track up or down that has any. Undefined at the
 * edge, where the arrow does nothing.
 */
export function neighbourClip(
  clips: Clip[],
  tracksTopFirst: Track[],
  clip: Clip,
  arrow: ClipArrow
): Clip | undefined {
  if (arrow === 'ArrowLeft' || arrow === 'ArrowRight') {
    const row = trackClips(clips, clip.trackId);
    return row[row.findIndex((c) => c.id === clip.id) + (arrow === 'ArrowLeft' ? -1 : 1)];
  }
  const step = arrow === 'ArrowUp' ? -1 : 1;
  let index = tracksTopFirst.findIndex((track) => track.id === clip.trackId) + step;
  for (; index >= 0 && index < tracksTopFirst.length; index += step) {
    const found = nearestClip(clips, tracksTopFirst[index].id, clip.timelinePosition);
    if (found) return found;
  }
  return undefined;
}

/** Below this, two times are the same place: a clip resting on a snap point. */
const SAME_TIME = 1e-6;

/**
 * How far a keyboard step of `delta` seconds goes when snapping is on.
 *
 * Only a snap point *ahead* of an edge counts, and the step stops at the first
 * one: the drag's "nearest within the threshold" would pull a clip that a frame
 * step has just taken off an edge straight back onto it. `reach` is how far past
 * the step a point still catches it: the drag's threshold for a large step, 0
 * for a frame, so a frame stays a frame.
 */
export function snapStep(edges: number[], delta: number, snapPoints: number[], reach: number): number {
  const direction = Math.sign(delta);
  let nearest = Infinity;
  for (const edge of edges) {
    for (const point of snapPoints) {
      const ahead = (point - edge) * direction;
      if (ahead > SAME_TIME && ahead < nearest) nearest = ahead;
    }
  }
  return nearest <= Math.abs(delta) + reach ? nearest * direction : delta;
}

/** A time or a length as it is spoken: "1 minute 2.5 seconds". */
export function spokenTime(time: number): string {
  const hundredths = Math.round(time * 100);
  const minutes = Math.floor(hundredths / 6000);
  const seconds = (hundredths - minutes * 6000) / 100;
  const parts: string[] = [];
  if (minutes > 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  if (seconds > 0 || minutes === 0) parts.push(`${seconds} ${seconds === 1 ? 'second' : 'seconds'}`);
  return parts.join(' ');
}

/** What kind of clip this is, in the words the inspector and the menus use. */
function clipKind(clip: Clip, media: SourceVideo | undefined): string {
  if (clip.overlayType === 'text') return 'text';
  if (clip.overlayType === 'shape') return clip.shapeData?.type === 'blur' ? 'redaction' : 'shape';
  if (media?.mediaType === 'audio') return 'audio';
  if (media?.mediaType === 'image') return 'image';
  return 'video';
}

/** The length drawn on a clip; a sped clip says so there too (ESCSUITE-471). */
export function clipLengthText(clip: Clip): string {
  const speed = clipSpeed(clip);
  return speed === 1 ? formatTime(clip.duration) : `${formatTime(clip.duration)} · ${formatClipSpeed(speed)}`;
}

/**
 * A clip's accessible name: what it is, where it starts and how long it is. It
 * opens with the words drawn on the clip, so that someone who asks for it by
 * what they see gets it (WCAG 2.5.3); that length is in whole seconds, so the
 * exact one is said again.
 */
export function clipLabel(clip: Clip, media: SourceVideo | undefined, locked: boolean): string {
  const speed = clipSpeed(clip);
  return [
    `${clip.name} ${clipLengthText(clip)}`,
    clipKind(clip, media),
    `starts at ${spokenTime(clip.timelinePosition)}`,
    `${spokenTime(clip.duration)} long`,
    ...(speed !== 1 ? [`speed ${formatClipSpeed(speed)}`] : []),
    ...(locked ? ['track locked'] : []),
  ].join(', ');
}

/** The DOM id of a clip on the timeline, for `aria-activedescendant`. */
export function clipDomId(clipId: string): string {
  return `timeline-clip-${clipId}`;
}
