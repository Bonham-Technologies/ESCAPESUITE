// Where a handed-over webcam part lands on the timeline (ESCSUITE-14,
// decision 8).
//
// ESCAPECRAFT records the camera into a corner of the frame; a separate-tracks
// take stores that corner and that size on the take's primary part
// (`SourceVideo.overlayPlacement`) because the picture no longer carries it.
// This is the one place that turns it back into a clip transform, so the import
// looks like what the user saw while recording — and stays editable, which is
// the whole point of the separate track.
//
// Pure, and deliberately not in the store: the arithmetic is the half worth
// testing on its own, against the live compositor's numbers.
import {
  DEFAULT_TRANSFORM,
  type ClipMask,
  type ClipStroke,
  type ClipTransform,
  type OverlayPlacement,
} from '../store/types';

/**
 * The widest the compositor lets its preview canvas be, in pixels.
 *
 * ESCAPECRAFT's `COMPOSITOR_MAX_WIDTH` (`apps/craft/src/core/overlayGeometry.ts`),
 * written out here because ARTIST cannot import craft's modules.
 */
export const COMPOSITOR_MAX_WIDTH = 1280;

/** The inset a take is recorded with: craft's `DEFAULT_OVERLAY_PADDING`. */
export const DEFAULT_OVERLAY_PADDING = 20;

/**
 * The compositor's corner inset as a fraction of the frame's width, for a frame
 * at least `COMPOSITOR_MAX_WIDTH` wide.
 *
 * `Compositor` pads by a flat `DEFAULT_OVERLAY_PADDING` on a canvas it caps
 * **above** `COMPOSITOR_MAX_WIDTH` (`apps/craft/src/core/compositor.ts`), so on
 * a capped preview what the user saw is 20/1280 of the frame. Carrying the
 * *pixel* count across would put the overlay four times closer to the edge on a
 * 4K project than it looked while recording. Below the cap the fraction is the
 * wrong way to read it — see `overlayMarginFor`.
 */
export const OVERLAY_MARGIN_FRACTION = DEFAULT_OVERLAY_PADDING / COMPOSITOR_MAX_WIDTH;

/** ESCAPECRAFT's `OVERLAY_CORNER_RADIUS`: the corner in pixels at the compositor's cap. */
export const OVERLAY_CORNER_RADIUS = 8;

/**
 * ESCAPECRAFT's rounded-rectangle corner, as a fraction of a frame at the cap.
 * Only a frame wider than the cap reads it that way: see `overlayCornerRadiusFor`.
 *
 * The live preview rounds the camera's corners by a flat `OVERLAY_CORNER_RADIUS`
 * (8 px), because `Compositor`'s canvas is always at or below
 * `COMPOSITOR_MAX_WIDTH` — `drawOverlay` itself just takes the radius off the
 * geometry it is handed (`apps/craft/src/core/overlayGeometry.ts`), and the
 * offline composite scales that same 8 px by `scaleToFrame` for a capture
 * wider than the cap (ESCSUITE-144), so on a capture at or above the cap what
 * the user saw is 8/1280 of the frame either way. Below the cap it is a flat
 * 8 px, not this fraction (ESCSUITE-601). Stored as a fraction for the same reason the inset is
 * one: ARTIST has a resolution-change dialog, and a pixel count would
 * silently restyle the corners of a clip the user never touched.
 */
export const OVERLAY_CORNER_RADIUS_FRACTION = OVERLAY_CORNER_RADIUS / COMPOSITOR_MAX_WIDTH;

/**
 * ESCAPECRAFT's border weight at the compositor's cap, as a fraction of a
 * frame that wide.
 *
 * The live preview draws `OVERLAY_BORDER_WIDTH` (3 px) flat, for the same
 * reason the corner is flat there: `Compositor`'s canvas never exceeds
 * `COMPOSITOR_MAX_WIDTH`. The offline composite scales that same constant by
 * `scaleToFrame` for a wider capture (ESCSUITE-144). Unlike the corner
 * radius, this is **not** the number that gets stored: see
 * `strokeForPlacement`, which turns it into craft's border in *frame* pixels and
 * then into a fraction of the *project's* width, because those are two different
 * widths and `clip.stroke.width` is read against the second one. It is named
 * here because it is the one number both apps have to agree on
 * (`OVERLAY_BORDER_WIDTH` / `COMPOSITOR_MAX_WIDTH` on craft's side).
 */
export const OVERLAY_STROKE_WIDTH_FRACTION = 3 / COMPOSITOR_MAX_WIDTH;

/**
 * ESCAPECRAFT's border colour, spelled exactly as it draws it —
 * `OVERLAY_BORDER_COLOR`. Carried as the CSS string rather than a hex triple
 * because the alpha is part of the look, and `clip.stroke.color` stores whatever
 * it is given.
 */
export const OVERLAY_STROKE_COLOR = 'rgba(255, 255, 255, 0.8)';

/**
 * The inset that reproduces the recorded 20 px inset in a frame this wide.
 *
 * The compositor caps its canvas only **above** `COMPOSITOR_MAX_WIDTH`: it never
 * scales a narrower share up, so a 640-wide share was previewed at 640 with a
 * flat 20 px, and the composited MP4 draws it there too
 * (`overlayPaddingFor` in `apps/craft/src/core/overlayGeometry.ts`, which this
 * mirrors — `20 x frameWidth / min(frameWidth, 1280)`, written the other way
 * round). Reading the inset as a fraction at every width was the bug: it put
 * the camera 10 px from the edge on a 640-wide take, half as far as both the
 * preview and the downloaded file put it.
 *
 * A frame with no width has no corners, and answering the padding keeps this
 * total rather than returning NaN — the same answer craft's guard gives. It is
 * unreachable from here: the frame defaults to the project resolution and
 * `placeTakeOnTimeline` only passes one whose width is positive.
 */
export function overlayMarginFor(frameWidth: number): number {
  return frameWidth <= COMPOSITOR_MAX_WIDTH
    ? DEFAULT_OVERLAY_PADDING
    : frameWidth * OVERLAY_MARGIN_FRACTION;
}

/**
 * The rounded-rectangle corner, in the recording's own pixels, for a recording
 * this wide: craft's `scaleToFrame(OVERLAY_CORNER_RADIUS, width)` — a flat 8 px
 * at or below `COMPOSITOR_MAX_WIDTH`, proportional above it (ESCSUITE-601).
 *
 * The same two arms as `overlayMarginFor`, for the same reason: a 640-wide
 * capture was previewed at 640 with 8 px corners and composited the same way,
 * so reading the corner as a fraction of the frame at every width gave it half
 * the radius the recording had. A frame with no width answers the flat 8 px,
 * as craft's guard does.
 */
export function overlayCornerRadiusFor(frameWidth: number): number {
  return frameWidth <= COMPOSITOR_MAX_WIDTH
    ? OVERLAY_CORNER_RADIUS
    : frameWidth * OVERLAY_CORNER_RADIUS_FRACTION;
}

/**
 * The aspect used when a part's stored dimensions are unusable — the
 * compositor's own box, so an unknown camera still lands in the right corner at
 * the right width.
 */
const FALLBACK_OVERLAY_ASPECT = 16 / 9;

/** A width and a height in pixels: a project's resolution, or a part's frame. */
export interface PixelSize {
  width: number;
  height: number;
}

/**
 * A picture's drawn size in canvas pixels, and how many canvas pixels each of
 * its recorded pixels became.
 *
 * `scale` is 1 when the recording is drawn at native pixels, and the Fit to
 * Canvas scale when it is fitted — which a handed-over take's screen recording
 * is since ESCSUITE-559. It matters wherever craft's numbers are pixels of the
 * *recording* rather than fractions of it: the corner inset and the border are
 * flat at or below `COMPOSITOR_MAX_WIDTH`, so they are worked out on the
 * recorded width (`width / scale`) and then drawn `scale` times as large, which
 * keeps them where they sat in the picture the user recorded.
 */
export interface DrawnSize extends PixelSize {
  /** Canvas pixels per recorded pixel. Absent means 1: drawn at native pixels. */
  scale?: number;
}

/**
 * A rectangle in canvas pixels: the picture the overlay sat in a corner of.
 *
 * Not the canvas. ARTIST fits a handed-over take's screen recording to the
 * canvas, centred (`store/clipSlice.ts`'s `placeTakeOnTimeline`, ESCSUITE-559),
 * so the picture the user recorded is only the whole canvas when the two have
 * the same shape. Measuring the corner from the canvas instead would put the
 * camera off the picture, over the letterbox, on every take of another shape.
 */
export interface PixelFrame extends DrawnSize {
  left: number;
  top: number;
}

/** Canvas pixels per recorded pixel for `frame`: its `scale`, or 1. */
function frameScaleOf(frame: DrawnSize): number {
  return frame.scale !== undefined && frame.scale > 0 ? frame.scale : 1;
}

/** The overlay's drawn size in frame pixels, and the scale that produces it. */
interface OverlayBox {
  width: number;
  height: number;
  scale: number;
}

/**
 * The rectangle the camera is drawn into, and the scale that gets it there.
 *
 * Extracted so `overlayPlacementToTransform` and `maskForPlacement` measure the
 * same box: the mask's radius is a fraction of the clip's shorter **drawn** side,
 * so a second copy of this arithmetic would be a second place for the two to
 * disagree about what the clip's shorter side is.
 *
 * The **width** is the compositor's exactly (`size` x the frame's width) and the
 * **aspect** is the part's own, because `drawWebcamOverlay` builds a 16:9 box
 * whatever the camera is and stretches a 4:3 picture into it — a bug to leave
 * behind rather than reproduce.
 */
function overlayBoxFor(
  placement: OverlayPlacement,
  frameWidth: number,
  partSize: PixelSize
): OverlayBox {
  const width = frameWidth * placement.size;
  // A part with no dimensions was not written by ESCAPECRAFT. It still belongs
  // in its corner: the box falls back to the compositor's 16:9 and the clip to
  // its native size, which beats a clip zero pixels wide.
  const hasSize = partSize.width > 0 && partSize.height > 0;
  const aspect = hasSize ? partSize.width / partSize.height : FALLBACK_OVERLAY_ASPECT;
  return {
    width,
    height: width / aspect,
    scale: hasSize ? width / partSize.width : DEFAULT_TRANSFORM.scaleX,
  };
}

/**
 * The transform a webcam clip is imported with.
 *
 * The overlay's **width** is the compositor's exactly (`size` x the frame's
 * width), so the clip is the size the user chose. Its **aspect** is the part's
 * own: `drawWebcamOverlay` builds a 16:9 box whatever the camera is and
 * stretches a 4:3 picture into it, and reproducing that here would be
 * reproducing a bug — the separate-tracks part is the camera's real frame.
 *
 * `x`/`y` are the clip's **centre** as a fraction of the canvas and `scaleX` is
 * the drawn width over the part's native width, because that is how
 * `core/canvasRenderer.ts` reads them: scale 1 means native pixels in ARTIST.
 *
 * `frame` is the rectangle the overlay sat in a corner **of** — the take's
 * screen recording as it is drawn, which is what the camera was actually
 * positioned against. It defaults to the whole canvas, which is what the frame
 * *is* whenever the capture and the project are the same size. The overlay's
 * width is a fraction of `frame.width`; the inset is the one the recording had,
 * worked out on the recorded width and drawn at `frame.scale` (ESCSUITE-559,
 * `DrawnSize`); and the corners are the frame's corners. `x`/`y` still come
 * back as fractions of the canvas, because that is the only thing a transform
 * can be expressed in.
 *
 * `placement.shape` is no longer ignored: `maskForPlacement` below turns it into
 * the clip's mask (ESCSUITE-65), named against `OVERLAY_CORNER_RADIUS_FRACTION`,
 * and `strokeForPlacement` carries the border across as `OVERLAY_STROKE_COLOR`
 * at the weight `OVERLAY_STROKE_WIDTH_FRACTION` describes — scaled the way this
 * function scales the inset, not stored flat. This function still answers
 * geometry alone — the two are separate properties on the clip, and
 * `store/clipSlice.ts` maps all three side by side.
 */
export function overlayPlacementToTransform(
  placement: OverlayPlacement,
  projectResolution: PixelSize,
  partSize: PixelSize,
  frame: PixelFrame = {
    left: 0,
    top: 0,
    width: projectResolution.width,
    height: projectResolution.height,
  }
): ClipTransform {
  const box = overlayBoxFor(placement, frame.width, partSize);
  const overlayWidth = box.width;
  const overlayHeight = box.height;
  // The inset the recording had, in its own pixels, drawn at the frame's scale
  // (ESCSUITE-559): a 640-wide share fitted 3x carries craft's flat 20 px as
  // 60, not the 30 a recording 1920 wide would have had.
  const frameScale = frameScaleOf(frame);
  const margin = overlayMarginFor(frame.width / frameScale) * frameScale;

  const isLeft = placement.position === 'top-left' || placement.position === 'bottom-left';
  const isTop = placement.position === 'top-left' || placement.position === 'top-right';

  const centreX = isLeft
    ? frame.left + margin + overlayWidth / 2
    : frame.left + frame.width - margin - overlayWidth / 2;
  const centreY = isTop
    ? frame.top + margin + overlayHeight / 2
    : frame.top + frame.height - margin - overlayHeight / 2;

  return {
    ...DEFAULT_TRANSFORM,
    x: centreX / projectResolution.width,
    y: centreY / projectResolution.height,
    scaleX: box.scale,
    scaleY: box.scale,
  };
}

/**
 * The mask a handed-over webcam clip arrives with (ESCSUITE-65, decisions 1 and
 * 2).
 *
 * A `'circle'` placement needs no radius at all: `core/clipMask.ts` inscribes
 * the circle in the drawn box at `min(w, h) / 2`, which is precisely the circle
 * ESCAPECRAFT drew (`overlayGeometry.ts:143-145`).
 *
 * A `'rectangle'` placement becomes a `'rounded'` mask whose radius is stored as
 * a **fraction of the clip's shorter drawn side**, because that is the unit
 * `ClipMask.radius` is in. The conversion is
 * `overlayCornerRadiusFor(recorded width) x frame.scale / min(box.width,
 * box.height)`: ESCAPECRAFT's flat 8 px below its 1280 cap and proportional
 * above it, in the recording's own pixels, drawn at the fit scale
 * (ESCSUITE-601; the inset and border follow the same rule, ESCSUITE-559).
 * It is 12 px on a 1920-wide take and 8 px on a 640-wide one. Stored as a
 * fraction of the box, it survives the resolution-change dialog, which a
 * stored pixel count would not.
 *
 * The three arguments are `overlayPlacementToTransform`'s, in its order, and for
 * the same reasons: `frame` is the rectangle the camera sat in a corner **of**
 * (the take's screen recording as ARTIST draws it, not the canvas), and
 * `partSize` is the camera's own pixels, because ARTIST draws it un-stretched.
 */
export function maskForPlacement(
  placement: OverlayPlacement,
  frame: DrawnSize,
  partSize: PixelSize
): ClipMask {
  if (placement.shape === 'circle') return { kind: 'circle' };

  const box = overlayBoxFor(placement, frame.width, partSize);
  // Craft's corner in the recording's own pixels (flat below the cap,
  // ESCSUITE-601), drawn `frame.scale` times as large like the picture is.
  const frameScale = frameScaleOf(frame);
  const radiusInFramePixels = overlayCornerRadiusFor(frame.width / frameScale) * frameScale;
  return {
    kind: 'rounded',
    radius: radiusInFramePixels / Math.min(box.width, box.height),
  };
}

/**
 * The border a handed-over webcam clip arrives with (ESCSUITE-65, decision 6).
 *
 * It takes no placement, deliberately: `drawOverlay` sets the same `strokeStyle`
 * and the same `lineWidth` in both of its branches, whatever corner the camera is
 * in and whatever shape it is. This exists so the mapping in
 * `store/clipSlice.ts` reads as three properties side by side rather than two
 * calls and an inline object, and so the two literals are named exactly once on
 * this side of the handoff — they are named on the other side too
 * (`OVERLAY_BORDER_COLOR` and `OVERLAY_BORDER_WIDTH`), so the two cannot drift
 * silently.
 *
 * It does take the two **widths**, because unlike the mask's radius the border's
 * weight does not cancel. The radius is stored as a fraction of the clip's
 * drawn box, so the project's width never enters it. Nothing drops out here: craft's 3 px is 3 px of the frame the live
 * preview was capped to — `Compositor`'s canvas never exceeds
 * `COMPOSITOR_MAX_WIDTH` — and craft's offline composite reproduces that same
 * scaling via `scaleToFrame` rather than a second cap (ESCSUITE-144), while
 * `clip.stroke.width` is multiplied by the **project's** width when it is drawn
 * (`core/clipMask.ts`). So the conversion is in two steps, and the widths it
 * reads are different ones:
 *
 * 1. the border in **recorded** pixels is craft's own `scaleToFrame` shape
 *    applied to 3 rather than 20 — `3 x w / min(w, COMPOSITOR_MAX_WIDTH)` for
 *    a recording `w` wide (`frame.width / frame.scale`), i.e. a flat 3 px at or
 *    below the cap and `OVERLAY_STROKE_WIDTH_FRACTION` of the recording above
 *    it. Written below as `OVERLAY_STROKE_WIDTH_FRACTION x max(w,
 *    COMPOSITOR_MAX_WIDTH)`, which is the same two arms in one expression — the
 *    identity `overlayMarginFor` above could equally be written with;
 * 2. that is drawn `frame.scale` times as large, because the picture is
 *    (ESCSUITE-559: a handed-over take is fitted to the canvas), and the stored
 *    fraction is the result divided by `resolution.width`, since that is what
 *    the renderer will multiply it back by.
 *
 * The two widths coincide on the commonest take — a 1920-wide capture in a
 * 1920-wide project is 4.5 px, which is 3/1280 either way — which is exactly why
 * storing the flat fraction looked right. It is wrong the moment they differ: a
 * 1280-wide capture drawn at native pixels in a 1080p project drew 4.5 px where
 * the recording had 3. (Fitted, as a hand-off now places it, that capture is
 * drawn at 1.5 and its 3 px border at 4.5.)
 */
export function strokeForPlacement(frame: DrawnSize, resolution: PixelSize): ClipStroke {
  const frameScale = frameScaleOf(frame);
  const widthInRecordedPixels =
    OVERLAY_STROKE_WIDTH_FRACTION * Math.max(frame.width / frameScale, COMPOSITOR_MAX_WIDTH);
  return {
    color: OVERLAY_STROKE_COLOR,
    width: (widthInRecordedPixels * frameScale) / resolution.width,
  };
}
