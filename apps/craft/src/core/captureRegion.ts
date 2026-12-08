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
// Pure: no DOM, no state.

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
 * Used once when a take starts, and again on every frame of a WebCodecs take,
 * because a shared window can be resized while it is recorded.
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
