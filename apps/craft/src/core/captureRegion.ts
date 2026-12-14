// The region of the screen a take records (ESCSUITE-566): the geometry, and
// the one rule every recording path reads a frame through.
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
// Once a take has started, its crop never moves, and it fails closed. The crop
// is in the pixels of the frame it was fitted against (`TakeCrop.basis`), and
// pixels only mean the same part of a window at the same scale. The capture is
// asked for at most 1920×1080, so a shared window larger than that, before or
// after a resize, is scaled down by a factor that changes with its size; and a
// window moved to a display with another pixel ratio changes its pixel size at
// the same layout. Either way the same pixel crop then shows something the
// user did not draw, and nothing in a frame says which happened. So every
// frame is read through a `RegionGuard`: from the first frame whose size
// differs from the one the crop was fitted against, or the first after the
// shared surface was switched, the rest of the take is black. Nothing outside
// the region is ever read; a take that loses its region records black, never
// the wrong pixels.
//
// Pure geometry, apart from `RegionGuard`, which holds one latch and reads the
// shared track's settings. `drawRegion` only draws on the context it is handed.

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
 * is running its crop never moves (see `RegionGuard`).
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

/**
 * What a take's crop was fitted against (ESCSUITE-566): the size of the frame
 * the region was drawn on, and the shared surface it showed. A frame that
 * differs in either is never read through the crop (`RegionGuard`).
 */
export interface CropBasis {
  frameWidth: number;
  frameHeight: number;
  /** `surfaceKey` of the shared track when the crop was fitted. */
  surface: string | null;
}

/** A take's crop, in the pixels of the frame described by `basis`. */
export interface TakeCrop extends PixelRect {
  basis: CropBasis;
}

/** How to read a take's crop out of a frame: see `regionDraw`. */
export interface RegionDraw {
  /** The pixels to read, in the frame's own pixels: the crop itself. */
  source: PixelRect;
  /** Where they go: the whole of the crop-shaped output. */
  dest: PixelRect;
}

/**
 * Whether two frame sizes are the same frame. Compared as whole 4:2:0
 * samples (even-floored), so a frame reported one pixel short of an odd size
 * is not taken for a resize; a crop is always inside the even-floored frame.
 */
const sameFrameSize = (basis: CropBasis, frameWidth: number, frameHeight: number) =>
  evenFloor(frameWidth) === evenFloor(basis.frameWidth) && evenFloor(frameHeight) === evenFloor(basis.frameHeight);

/**
 * How to read `crop` out of a `frameWidth`×`frameHeight` frame onto an
 * `outWidth`×`outHeight` output of the crop's shape (by default the crop's own
 * size), or `null` when the frame must not be read through it at all: its
 * size is not the one the crop was fitted against, or the crop would run past
 * it. Fail closed: there is no partial read, and a `null` frame is drawn
 * black.
 */
export function regionDraw(
  crop: TakeCrop,
  frameWidth: number,
  frameHeight: number,
  outWidth: number = crop.width,
  outHeight: number = crop.height
): RegionDraw | null {
  if (!sameFrameSize(crop.basis, frameWidth, frameHeight)) return null;
  if (crop.x < 0 || crop.y < 0 || crop.x + crop.width > frameWidth || crop.y + crop.height > frameHeight) return null;
  return {
    source: { x: crop.x, y: crop.y, width: crop.width, height: crop.height },
    dest: { x: 0, y: 0, width: outWidth, height: outHeight },
  };
}

/**
 * The shared surface a track shows, as its `displaySurface` and `deviceId`
 * (`null` when it reports neither). Switching what is shared mid-take
 * ("Share this tab instead") changes it on the same track.
 */
export function surfaceKey(track: MediaStreamTrack | null | undefined): string | null {
  if (!track) return null;
  const { displaySurface, deviceId } = track.getSettings() as MediaTrackSettings & { displaySurface?: string };
  return displaySurface || deviceId ? `${displaySurface ?? ''}|${deviceId ?? ''}` : null;
}

/**
 * The one way a recording path reads a frame through a take's crop
 * (ESCSUITE-566). It holds the crop to the frame size and the shared surface
 * it was fitted against (`CropBasis`), and to the track it was given at the
 * start of the take. From the first frame that breaks any of them it is
 * `lost`, and stays lost: every later frame is black, even if the size comes
 * back, since a window moved between displays can come back to the same pixel
 * size at another scale. A frame with no size yet (a `<video>` with nothing
 * decoded) is black too, but does not end the region.
 */
export class RegionGuard {
  readonly crop: TakeCrop;
  private readonly stream: MediaStream;
  private readonly track: MediaStreamTrack | null;
  private isLost = false;
  private readonly onLost: (() => void) | null;

  /**
   * `onLost` is called once, on the frame that ends the region (ESCSUITE-571),
   * so the take can say so while it is still recording.
   */
  constructor(crop: TakeCrop, stream: MediaStream, onLost: (() => void) | null = null) {
    this.crop = crop;
    this.stream = stream;
    this.track = stream.getVideoTracks()[0] ?? null;
    this.onLost = onLost;
  }

  /** True once a frame broke the crop's basis: the rest of the take is black. */
  get lost(): boolean {
    return this.isLost;
  }

  /** How to read this frame (see `regionDraw`), or `null` to draw it black. */
  plan(
    frameWidth: number,
    frameHeight: number,
    outWidth: number = this.crop.width,
    outHeight: number = this.crop.height
  ): RegionDraw | null {
    if (this.isLost) return null;
    if (!(frameWidth > 0 && frameHeight > 0)) return null;
    const plan = this.sameSurface() ? regionDraw(this.crop, frameWidth, frameHeight, outWidth, outHeight) : null;
    if (!plan) {
      this.isLost = true;
      this.onLost?.();
    }
    return plan;
  }

  /** The stream still carries the same track, showing the surface the region was drawn on. */
  private sameSurface(): boolean {
    const current = this.stream.getVideoTracks()[0] ?? null;
    return current === this.track && surfaceKey(current) === this.crop.basis.surface;
  }
}

/**
 * Draw `guard`'s crop of a `sourceWidth`×`sourceHeight` picture onto the whole
 * of an `outWidth`×`outHeight` canvas, or fill it black when the guard will
 * not read this picture (see `RegionGuard`).
 */
export function drawRegion(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  guard: RegionGuard,
  outWidth: number,
  outHeight: number
): void {
  const plan = guard.plan(sourceWidth, sourceHeight, outWidth, outHeight);
  if (!plan) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, outWidth, outHeight);
    return;
  }
  // Draw the whole picture, scaled and offset so the crop lands on the
  // destination, and let the canvas edge clip the rest. The picture's size is
  // read before the draw, so a <video> that takes a new-size frame in between
  // must not be read with a source rectangle meant for the old size: scaled
  // into the old size's box, it can only show the same part of the picture.
  const { source: s, dest: d } = plan;
  const sx = d.width / s.width;
  const sy = d.height / s.height;
  ctx.drawImage(source, d.x - s.x * sx, d.y - s.y * sy, sourceWidth * sx, sourceHeight * sy);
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
 * region, or one that covers the whole source. It carries what it was fitted
 * against: the `srcWidth`×`srcHeight` frame and the surface `track` shows.
 */
export function cropForTake(
  region: NormalizedRegion | null,
  srcWidth: number,
  srcHeight: number,
  track: MediaStreamTrack | null = null
): TakeCrop | null {
  if (!region) return null;
  const crop = toSourcePixels(region, srcWidth, srcHeight);
  if (coversWholeSource(crop, srcWidth, srcHeight)) return null;
  return { ...crop, basis: { frameWidth: srcWidth, frameHeight: srcHeight, surface: surfaceKey(track) } };
}

/** A crop as `left,top width×height`, for labels and descriptions. */
export function describeCrop(rect: PixelRect): string {
  return `${rect.width} × ${rect.height} pixels, ${rect.x} from the left and ${rect.y} from the top`;
}
