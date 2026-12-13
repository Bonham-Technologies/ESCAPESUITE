// How a clip's picture fits the project canvas.
//
// Lives in `utils/` because two layers need the same answer: the inspector's
// Fit to Canvas button (`components/ClipEditor`) and the store's
// `addClipToTimeline`, which fits a clip as it is added (ESCSUITE-540). A store
// importing from a component directory would run the dependency the wrong way.

import { croppedSourceRect } from '../core/clipCrop';
import { captionWrapColumns, rewrapCaptionText } from '../core/captions';
import type { Clip, ClipCrop, SourceVideo, Track } from '../store/types';

/**
 * The uniform scale that fits the picture a clip actually draws inside the
 * project canvas.
 *
 * `drawnSize` is whatever is on screen at scale 1 — a clip's **cropped**
 * region (ESCSUITE-6) when it has one, the source video's own dimensions
 * otherwise — never the uncropped source, so Fit to Canvas on a cropped clip
 * fills the frame with the picture the user is looking at rather than
 * reserving room for a part that is no longer drawn.
 *
 * A drawn size with a non-positive dimension — a source that decoded no
 * picture (0x0) — has nothing to fit, so the answer is `1` rather than the
 * `Infinity` the division gives (ESCSUITE-255).
 */
export function fitToCanvasScale(
  resolution: { width: number; height: number },
  drawnSize: { width: number; height: number }
): number {
  if (drawnSize.width <= 0 || drawnSize.height <= 0) return 1;
  return Math.min(
    resolution.width / drawnSize.width,
    resolution.height / drawnSize.height
  );
}

/**
 * The scale a clip is added to the timeline at (ESCSUITE-540, "fit on add"):
 * the Fit to Canvas scale of the picture it draws, so a clip larger or smaller
 * than the canvas is letterboxed into it — fully visible, filling one axis —
 * and a clip the canvas's own size stays at exactly 1, native pixels.
 *
 * `1` when there is nothing to fit: no source (an overlay, or a source the
 * library no longer holds), an audio source, or one with no stored picture.
 */
export function fitOnAddScale(
  resolution: { width: number; height: number },
  source: Pick<SourceVideo, 'width' | 'height' | 'mediaType'> | undefined,
  crop?: ClipCrop
): number {
  if (!source || source.mediaType === 'audio') return 1;
  if (!(source.width > 0) || !(source.height > 0)) return 1;
  const { sw, sh } = croppedSourceRect(source.width, source.height, crop);
  return fitToCanvasScale(resolution, { width: sw, height: sh });
}

/** Two scales this close are the same fit: both come out of the same division. */
const SAME_SCALE_TOLERANCE = 1e-9;

function sameScale(a: number, b: number): boolean {
  return Math.abs(a - b) <= SAME_SCALE_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));
}

/**
 * The clips after the project canvas changes from `from` to `to`
 * (ESCSUITE-535): a media clip whose uniform scale is its Fit to Canvas scale
 * on the old canvas is given the Fit to Canvas scale of the new one, so a clip
 * that showed whole still shows whole, letterboxed, on a canvas of another
 * shape. That covers every clip "Add to timeline" placed (ESCSUITE-540) and
 * every clip the Fit to Canvas button was pressed on, unless the user has
 * scaled it since.
 *
 * Everything else is left exactly as it was, because its size was somebody's
 * choice: a clip scaled by hand (a picture-in-picture corner, a stretched
 * picture, an ESCAPECRAFT webcam), a clip whose scale is keyframed (a zoom to
 * region, an animation) since the keyframes, not the base scale, decide what is
 * drawn, text and shape overlays (shapes are sized in fractions of the frame
 * already; text is `refitTextClipsToResolution`'s), and a clip whose source is
 * not in the library. Position, crop,
 * opacity and rotation are never touched: the position is a fraction of the
 * frame, so a centred clip stays centred.
 *
 * Returns `clips` itself when nothing changes, and keeps every unchanged
 * clip's object, so a caller can tell a no-op by identity.
 */
export function refitClipsToResolution(
  clips: Clip[],
  sourceVideos: Pick<SourceVideo, 'id' | 'width' | 'height' | 'mediaType'>[],
  from: { width: number; height: number },
  to: { width: number; height: number }
): Clip[] {
  let changed = false;
  const result = clips.map((clip) => {
    if (clip.overlayType) return clip;
    const keyframes = clip.animation?.keyframes;
    if (keyframes?.scaleX?.length || keyframes?.scaleY?.length) return clip;
    const source = sourceVideos.find((v) => v.id === clip.sourceVideoId);
    if (!source || source.mediaType === 'audio') return clip;
    if (!(source.width > 0) || !(source.height > 0)) return clip;
    const { scaleX, scaleY } = clip.transform;
    const oldFit = fitOnAddScale(from, source, clip.crop);
    if (!sameScale(scaleX, oldFit) || !sameScale(scaleY, oldFit)) return clip;
    const newFit = fitOnAddScale(to, source, clip.crop);
    if (sameScale(newFit, scaleX) && sameScale(newFit, scaleY)) return clip;
    changed = true;
    return { ...clip, transform: { ...clip.transform, scaleX: newFit, scaleY: newFit } };
  });
  return changed ? result : clips;
}

/**
 * The clips after the project canvas changes from `from` to `to`
 * (ESCSUITE-599): every text clip's font is scaled by the ratio of the two
 * frames' shorter sides, the measure `captionStyleFor` sizes a caption by, so
 * text keeps its share of the frame (a 97 px caption from 4K is 49 px on a
 * 1080-wide portrait frame, as an import there would make it). A text clip on
 * a caption track is also rewrapped to the columns the new frame and font
 * give (`captionWrapColumns`), the line breaks the old wrap put in taken out
 * first (`rewrapCaptionText`), so a full caption line keeps inside a narrower
 * frame. A title's line breaks are its author's and are never touched.
 *
 * Position (a fraction of the frame), colour, keyframes and every other field
 * are kept. Returns `clips` itself when nothing changes, and keeps every
 * unchanged clip's object; a frame with no size changes nothing.
 */
export function refitTextClipsToResolution(
  clips: Clip[],
  tracks: Pick<Track, 'id' | 'kind'>[],
  from: { width: number; height: number },
  to: { width: number; height: number }
): Clip[] {
  const fromSide = Math.min(from.width, from.height);
  const toSide = Math.min(to.width, to.height);
  if (!(fromSide > 0) || !(toSide > 0)) return clips;
  const ratio = toSide / fromSide;
  const captionTracks = new Set(tracks.filter((t) => t.kind === 'captions').map((t) => t.id));
  let changed = false;
  const result = clips.map((clip) => {
    const textData = clip.overlayType === 'text' ? clip.textData : undefined;
    if (!textData) return clip;
    const fontSize = Math.max(1, Math.round(textData.fontSize * ratio));
    const text = captionTracks.has(clip.trackId)
      ? rewrapCaptionText(textData.text, captionWrapColumns(from, textData.fontSize), captionWrapColumns(to, fontSize))
      : textData.text;
    if (fontSize === textData.fontSize && text === textData.text) return clip;
    changed = true;
    return { ...clip, textData: { ...textData, fontSize, text } };
  });
  return changed ? result : clips;
}
