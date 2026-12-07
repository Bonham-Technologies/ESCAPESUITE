// How a clip's picture fits the project canvas.
//
// Lives in `utils/` because two layers need the same answer: the inspector's
// Fit to Canvas button (`components/ClipEditor`) and the store's
// `addClipToTimeline`, which fits a clip as it is added (ESCSUITE-540). A store
// importing from a component directory would run the dependency the wrong way.

import { croppedSourceRect } from '../core/clipCrop';
import type { ClipCrop, SourceVideo } from '../store/types';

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
