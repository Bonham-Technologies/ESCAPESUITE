// The region of the screen a take records (ESCSUITE-566): the geometry, and
// nothing else.
//
// The user draws a rectangle on the preview after picking what to share. It is
// kept as fractions of the source (`NormalizedRegion`), so the one remembered
// for the session still fits when the next take shares a window of another
// size, and turned into source pixels (`PixelRect`) only for the take that uses
// it. Every pixel rectangle that reaches an encoder or a canvas comes out of
// `toSourcePixels` or `clampCrop` here: even origin and size (a 4:2:0 frame
// cannot start or end mid-sample, and VP9 wants even dimensions), inside the
// source, and at least `MIN_REGION_SIZE` on each side.
//
// Once a take has started, its crop never moves. A shared window can be
// resized while it is recorded, so each frame is read through `regionDraw`:
// the crop intersected with that frame where it stands, never shifted, so no
// pixel outside the rectangle the user drew is ever read; whatever of the
// region the frame no longer has is black.
//
// Pure: no DOM, no state. `drawRegion` only draws on the context it is handed.

/** A rectangle in pixels: of the source, of a frame, or of an element. */
export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rectangle as fractions (0..1) of the source's width and height. */
export interface NormalizedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The smallest region, in source pixels on each side, a take will record. */
export const MIN_REGION_SIZE = 32;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const evenFloor = (value: number) => Math.floor(value / 2) * 2;
const evenRound = (value: number) => Math.round(value / 2) * 2;

/**
 * Where a `srcWidth`×`srcHeight` picture is drawn inside a `boxWidth`×
 * `boxHeight` element with `object-fit: contain`: centred, letterboxed on the
 * axis with room to spare. The preview draws the source this way, so this is
 * the rectangle a pointer has to be inside to be on the picture.
 */
export function contentRect(boxWidth: number, boxHeight: number, srcWidth: number, srcHeight: number): PixelRect {
  if (boxWidth <= 0 || boxHeight <= 0 || srcWidth <= 0 || srcHeight <= 0) {
    return { x: 0, y: 0, width: Math.max(0, boxWidth), height: Math.max(0, boxHeight) };
  }
  const scale = Math.min(boxWidth / srcWidth, boxHeight / srcHeight);
  const width = srcWidth * scale;
  const height = srcHeight * scale;
  return { x: (boxWidth - width) / 2, y: (boxHeight - height) / 2, width, height };
}

/**
 * The region a drag from `start` to `end` (element coordinates) draws over the
 * picture at `content` (from `contentRect`). Either corner may come first, and
 * a point off the picture counts as its nearest edge.
 */
export function regionFromDrag(
  start: { x: number; y: number },
  end: { x: number; y: number },
  content: PixelRect
): NormalizedRegion {
  if (content.width <= 0 || content.height <= 0) return { x: 0, y: 0, width: 1, height: 1 };
  const fx = (px: number) => clamp((px - content.x) / content.width, 0, 1);
  const fy = (py: number) => clamp((py - content.y) / content.height, 0, 1);
  const x0 = fx(start.x);
  const x1 = fx(end.x);
  const y0 = fy(start.y);
  const y1 = fy(end.y);
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
}

/**
 * Fit a pixel rectangle inside a `frameWidth`×`frameHeight` frame: even
 * origin, even size, at least `MIN_REGION_SIZE` (or the whole frame, if the
 * frame is smaller than that), and never past an edge. An origin past the edge
 * is pulled back so the size survives; a size past the edge is cut.
 *
 * Used only while the region is chosen and when a take starts: once a take
 * is running its crop never moves (see `regionDraw`).
 */
export function clampCrop(rect: PixelRect, frameWidth: number, frameHeight: number): PixelRect {
  const maxWidth = Math.max(2, evenFloor(frameWidth));
  const maxHeight = Math.max(2, evenFloor(frameHeight));
  const width = clamp(evenRound(rect.width), Math.min(MIN_REGION_SIZE, maxWidth), maxWidth);
  const height = clamp(evenRound(rect.height), Math.min(MIN_REGION_SIZE, maxHeight), maxHeight);
  const x = clamp(evenFloor(rect.x), 0, evenFloor(frameWidth - width));
  const y = clamp(evenFloor(rect.y), 0, evenFloor(frameHeight - height));
  return { x, y, width, height };
}

/** How to draw what a frame still has of a take's crop: see `regionDraw`. */
export interface RegionDraw {
  /** The frame holds the whole crop: `source` is the crop itself. */
  covers: boolean;
  /** The pixels to read, in the frame's own pixels: inside both the crop and the frame. */
  source: PixelRect;
  /** Where they go on the crop-shaped output. */
  dest: PixelRect;
}

/**
 * What a `frameWidth`×`frameHeight` frame still has of `crop`, and where it
 * goes on an `outWidth`×`outHeight` output of the crop's shape (by default
 * the crop's own size). The crop is intersected with the frame where it
 * stands and never moved, so `source` is always inside the rectangle the user
 * drew; sizes are even-floored, so a cut frame is still whole 4:2:0 samples.
 * `null` when less than two pixels of the region are left on either axis:
 * nothing of it is in the frame any more.
 */
export function regionDraw(
  crop: PixelRect,
  frameWidth: number,
  frameHeight: number,
  outWidth: number = crop.width,
  outHeight: number = crop.height
): RegionDraw | null {
  const x = Math.max(0, crop.x);
  const y = Math.max(0, crop.y);
  const width = evenFloor(Math.min(crop.x + crop.width, frameWidth) - x);
  const height = evenFloor(Math.min(crop.y + crop.height, frameHeight) - y);
  if (width < 2 || height < 2) return null;
  const scaleX = outWidth / crop.width;
  const scaleY = outHeight / crop.height;
  return {
    covers: x === crop.x && y === crop.y && width === crop.width && height === crop.height,
    source: { x, y, width, height },
    dest: { x: (x - crop.x) * scaleX, y: (y - crop.y) * scaleY, width: width * scaleX, height: height * scaleY },
  };
}

/**
 * Draw `crop` of a `sourceWidth`×`sourceHeight` picture onto the whole of an
 * `outWidth`×`outHeight` canvas, through `regionDraw`: a picture that no longer
 * holds all of the region fills the canvas black first, then gets only what it
 * still has of it drawn, where it was. A picture with no size yet (a `<video>`
 * with no frame) is drawn through the crop as it is; a browser clips that to
 * the picture, so it still reads nothing outside the crop.
 */
export function drawRegion(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  crop: PixelRect,
  outWidth: number,
  outHeight: number
): void {
  if (!(sourceWidth > 0 && sourceHeight > 0)) {
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, outWidth, outHeight);
    return;
  }
  const plan = regionDraw(crop, sourceWidth, sourceHeight, outWidth, outHeight);
  if (!plan?.covers) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, outWidth, outHeight);
  }
  if (!plan) return;
  const { source: s, dest: d } = plan;
  ctx.drawImage(source, s.x, s.y, s.width, s.height, d.x, d.y, d.width, d.height);
}

/** A region in the source's own pixels, rounded and clamped by `clampCrop`. */
export function toSourcePixels(region: NormalizedRegion, srcWidth: number, srcHeight: number): PixelRect {
  return clampCrop(
    {
      x: region.x * srcWidth,
      y: region.y * srcHeight,
      width: region.width * srcWidth,
      height: region.height * srcHeight,
    },
    srcWidth,
    srcHeight
  );
}

/** A pixel rectangle as fractions of a `srcWidth`×`srcHeight` source. */
export function toNormalized(rect: PixelRect, srcWidth: number, srcHeight: number): NormalizedRegion {
  if (srcWidth <= 0 || srcHeight <= 0) return { x: 0, y: 0, width: 1, height: 1 };
  return {
    x: rect.x / srcWidth,
    y: rect.y / srcHeight,
    width: rect.width / srcWidth,
    height: rect.height / srcHeight,
  };
}

/**
 * Whether a crop leaves nothing out: it covers the whole even-floored source.
 * Such a take is recorded exactly as one with no region, with no crop at all.
 */
export function coversWholeSource(rect: PixelRect, srcWidth: number, srcHeight: number): boolean {
  return rect.x === 0 && rect.y === 0 && rect.width >= evenFloor(srcWidth) && rect.height >= evenFloor(srcHeight);
}

/**
 * The crop a take records for a confirmed region, or `null` for none: no
 * region, or one that covers the whole source.
 */
export function cropForTake(
  region: NormalizedRegion | null,
  srcWidth: number,
  srcHeight: number
): PixelRect | null {
  if (!region) return null;
  const crop = toSourcePixels(region, srcWidth, srcHeight);
  return coversWholeSource(crop, srcWidth, srcHeight) ? null : crop;
}

/** A crop as `left,top width×height`, for labels and descriptions. */
export function describeCrop(rect: PixelRect): string {
  return `${rect.width} × ${rect.height} pixels, ${rect.x} from the left and ${rect.y} from the top`;
}
