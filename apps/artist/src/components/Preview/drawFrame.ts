// One composited preview frame, drawn from the timeline as it stands.
//
// The drawing itself is the export pipeline's — `core/canvasRenderer` — so a
// frame in the editor and the same frame in an export come out of the same
// code. What lives here is the preview's own arrangement of it: track order,
// which clips a transition takes over, and the decisions about what is
// drawable at all mid-scrub.
//
// Everything it reads is a parameter. The component owns the canvas and the
// cached 2D context; this owns none of them, which is why the whole of it can
// be exercised without a React render.
import {
  drawClipToCanvas,
  drawImageToCanvasWithModifiers,
  drawShapeOverlayToCanvasAnimated,
  drawTextOverlayToCanvasAnimated,
  drawTransition,
  shapeBlursBackground,
} from '../../core/canvasRenderer';
import { drawsOverTransition, type MediaDrawOptions, type TransitionModifiers } from '../../core/exportTypes';
import { openOutputFrame } from '../../core/outputTransform';
import { videoForSlot } from '../../core/elementSlots';
import { getClipsAtTime } from '../../store/projectStore';
import { stackCaptions } from '../../core/captionStack';
import { getAnimatedValues } from '../../utils/animation';
import { DEFAULT_TRANSFORM, DEFAULT_EFFECTS } from '../../store/types';
import type { Clip, SourceVideo, Track } from '../../store/types';
import { getActiveTransition } from './transitions';
import type { ProjectSize } from './types';

/**
 * How the preview draws media clips, as against how an export does.
 *
 * `quiet`: media that is not ready yet is ordinary mid-scrub, and this frame
 * is redrawn sixty times a second — the exporter's one-off warning would be a
 * console flood here.
 */
export const PREVIEW_DRAW_OPTIONS: MediaDrawOptions = {
  quiet: true,
};

/**
 * The preview's draw options for a frame rasterised at `filterScale` device
 * pixels per project pixel.
 *
 * Memoised on the scale itself, which changes only when the window does: a
 * frame that rasterises 1:1 gets the shared constant and every other frame
 * reuses one object per raster size, so this costs no allocation per frame.
 */
let scaledDrawOptions: MediaDrawOptions = PREVIEW_DRAW_OPTIONS;

function drawOptionsFor(filterScale: number): MediaDrawOptions {
  if (filterScale === 1) return PREVIEW_DRAW_OPTIONS;
  if (scaledDrawOptions.filterScale !== filterScale) {
    scaledDrawOptions = { ...PREVIEW_DRAW_OPTIONS, filterScale };
  }
  return scaledDrawOptions;
}

/** The `<video>` a live clip draws from this frame: its source's element for its slot. */
function videoFor(
  media: PreviewFrameMedia,
  slots: ReadonlyMap<string, number>,
  clip: Clip
): HTMLVideoElement | undefined {
  return videoForSlot(media.videoElements, media.extraVideoElements, clip.sourceVideoId, slots.get(clip.id)!);
}

/** Everything on the timeline that a preview frame is drawn from. */
export interface PreviewFrameScene {
  /**
   * The project's own pixel grid — the space every draw call below is in.
   *
   * Not the canvas' size: the preview rasterises at whatever size it is
   * displayed at, and the one transform {@link drawPreviewFrame} sets is what
   * carries these coordinates onto that raster.
   */
  projectSize: ProjectSize;
  clips: Clip[];
  tracks: Track[];
  sourceVideos: SourceVideo[];
  /** The text clip the inline editor has taken over, which the canvas must not draw. */
  editingTextClipId: string | null;
}

/** The decoded media a frame draws with, and the scratch canvas blur borrows. */
export interface PreviewFrameMedia {
  /** Each video source's own element: slot 0. */
  videoElements: Map<string, HTMLVideoElement>;
  /**
   * Each video source's further elements, slot 1 onwards (ESCSUITE-313): the
   * k-th clip of a source live in this frame draws from its k-th element, so a
   * split clip crossfading into itself, or a picture-in-picture copy of a
   * recording, shows each clip's own moment. A clip whose element does not
   * exist yet is not drawn this frame. Absent is the same as none.
   */
  extraVideoElements?: ReadonlyMap<string, readonly HTMLVideoElement[]>;
  /**
   * Each live clip's slot at this frame's time — the preview's render loop
   * decides it, stickily (ESCSUITE-323), before it seeks, plays or paints, and
   * this reads it, so a clip is drawn from the element the loop moved for it.
   * The frame never works slots out itself: it holds no state, and the one
   * assignment is the loop's.
   */
  slots: ReadonlyMap<string, number>;
  imageElements: Map<string, HTMLImageElement>;
  /**
   * Holds the one scratch canvas a blur shape captures the frame so far into.
   * A ref rather than a canvas because the preview redraws continuously: a
   * fresh full-size canvas per frame would cost 8MB+ each time. Starts null —
   * a timeline with nothing that blurs never allocates one.
   */
  blurScratch: { current: HTMLCanvasElement | null };
}

/**
 * The scratch canvas for this frame, allocated or resized only when it has to be.
 *
 * Sized to the canvas' *backing store* rather than to the project: a blur
 * captures the frame so far off the canvas at its own pixel size, one device
 * pixel to one, and hands it straight back at the identity transform.
 */
function blurScratchFor(
  blurScratch: { current: HTMLCanvasElement | null },
  canvas: HTMLCanvasElement
): HTMLCanvasElement {
  const scratch = blurScratch.current;
  if (!scratch || scratch.width !== canvas.width || scratch.height !== canvas.height) {
    const replacement = document.createElement('canvas');
    replacement.width = canvas.width;
    replacement.height = canvas.height;
    blurScratch.current = replacement;
    return replacement;
  }
  return scratch;
}

/**
 * Draw a single media clip, with optional transition modifiers.
 *
 * The drawing is the export pipeline's — same geometry, same blend, same
 * transition modifiers. What is the preview's own is the decision about
 * *whether* a clip can be drawn at all: an audio clip has nothing to show, and
 * a video or image the browser has not decoded yet would paint a black flash
 * mid-scrub if it were drawn at a fallback size.
 */
function drawClip(
  ctx: CanvasRenderingContext2D,
  size: ProjectSize,
  clip: Clip,
  clipTime: number, // Time relative to clip start (for animations)
  scene: Pick<PreviewFrameScene, 'sourceVideos'>,
  media: Pick<PreviewFrameMedia, 'imageElements'>,
  video: HTMLVideoElement | undefined,
  options: MediaDrawOptions,
  transitionModifiers?: TransitionModifiers
): void {
  // Check media type
  const sourceMedia = scene.sourceVideos.find(s => s.id === clip.sourceVideoId);
  const isImage = sourceMedia?.mediaType === 'image';
  const isAudio = sourceMedia?.mediaType === 'audio';

  // Audio clips don't render visually - skip drawing
  if (isAudio) return;

  if (isImage) {
    const img = media.imageElements.get(clip.sourceVideoId);
    if (!isDrawableImage(img)) return;
    drawImageToCanvasWithModifiers(
      ctx, img, clip, clipTime, size.width, size.height, transitionModifiers, options
    );
    return;
  }

  if (!isDrawableVideo(video)) return;
  drawClipToCanvas(
    ctx, video, clip, clipTime, size.width, size.height, transitionModifiers, options
  );
}

/**
 * Is this `<img>` decoded enough to draw?
 *
 * Exported because the crop chrome asks the same question (ESCSUITE-157): a
 * media element `usePreviewMedia` has created but not yet loaded is in its map
 * and is **not** drawable, and `drawImage` on one is a silent no-op — so the
 * chrome has to refuse exactly what this path refuses and take its veil
 * fallback instead of painting nothing. One predicate, so the two cannot drift.
 */
export function isDrawableImage(img: HTMLImageElement | undefined): img is HTMLImageElement {
  return img !== undefined && img.complete;
}

/**
 * Does this `<video>` have a frame to draw? See {@link isDrawableImage} for why
 * this is exported.
 *
 * `readyState >= 1` is metadata loaded — not `>= 2`, because during a seek it
 * can temporarily drop back and the frame already on screen is still drawable,
 * and refusing it is what used to flash the preview black while scrubbing. The
 * dimensions are a separate question: a video reports metadata before it reports
 * a size, and a zero-width source rect makes `drawImage` throw `IndexSizeError`.
 */
export function isDrawableVideo(video: HTMLVideoElement | undefined): video is HTMLVideoElement {
  return (
    video !== undefined &&
    video.readyState >= 1 &&
    video.videoWidth > 0 &&
    video.videoHeight > 0
  );
}

/** Draw one overlay clip with its animated transform. */
function drawOverlayClip(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  size: ProjectSize,
  clip: Clip,
  time: number,
  editingTextClipId: string | null,
  blurScratch: { current: HTMLCanvasElement | null },
  filterScale: number
): void {
  const overlayClipTime = time - clip.timelinePosition;

  // Build base transform from overlay's own properties
  let baseTransform = clip.transform || DEFAULT_TRANSFORM;

  if (clip.overlayType === 'text' && clip.textData) {
    baseTransform = {
      ...DEFAULT_TRANSFORM,
      ...clip.transform,
      x: clip.textData.x,
      y: clip.textData.y,
      scaleX: clip.textData.scale ?? 1,
      scaleY: clip.textData.scale ?? 1,
      rotation: clip.textData.rotation ?? 0,
    };
  } else if (clip.overlayType === 'shape' && clip.shapeData) {
    baseTransform = {
      ...DEFAULT_TRANSFORM,
      ...clip.transform,
      x: clip.shapeData.x,
      y: clip.shapeData.y,
      rotation: clip.shapeData.rotation,
    };
  }

  // Get animated values using overlay's properties as base
  const animated = getAnimatedValues(
    overlayClipTime,
    clip.duration,
    clip.animation,
    baseTransform,
    clip.effects || DEFAULT_EFFECTS
  );

  // Draw overlay with animated transform values
  // Skip drawing text that is currently being inline-edited (to avoid duplicate)
  if (clip.overlayType === 'shape' && clip.shapeData) {
    // A blur shape captures the frame so far from the canvas itself, into
    // the one scratch canvas this preview reuses across frames. Shapes
    // that cannot blur ask for neither.
    const blurs = shapeBlursBackground(clip.shapeData);
    drawShapeOverlayToCanvasAnimated(
      ctx,
      clip.shapeData,
      size.width,
      size.height,
      animated,
      blurs ? canvas : undefined,
      blurs ? blurScratchFor(blurScratch, canvas) : undefined,
      filterScale
    );
  } else if (clip.overlayType === 'text' && clip.textData) {
    if (clip.id !== editingTextClipId) {
      drawTextOverlayToCanvasAnimated(
        ctx, clip.textData, size.width, size.height, animated, filterScale
      );
    }
  }
}

/**
 * Composite the timeline at `time` onto the canvas.
 *
 * The caller owns the frame cache: this always draws, and always draws the
 * whole frame, starting from a reset context and a black fill.
 *
 * Everything below is in project pixels. The canvas it lands on is rasterised
 * at the size it is displayed at, so the frame opens by setting the one
 * transform that maps the project onto that raster — which for a canvas whose
 * backing store *is* the project is the identity it always was.
 */
export function drawPreviewFrame(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  time: number,
  scene: PreviewFrameScene,
  media: PreviewFrameMedia
): void {
  const { projectSize, clips, tracks, editingTextClipId } = scene;

  // Reset all canvas state to defaults before drawing
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  // Project pixels to device pixels, the transform reset and the frame cleared:
  // the one mechanism all three pipelines share (`core/outputTransform`), read
  // back off the canvas' actual backing store so it can never disagree with a
  // resize that has not been redrawn yet.
  const scale = openOutputFrame(ctx, projectSize, canvas);
  // …except `ctx.filter`, whose lengths the transform does not touch.
  const options = drawOptionsFor(scale);

  // Check for active transitions
  const activeTransition = getActiveTransition(clips, tracks, time);

  // Get active clips at this time
  // ESCSUITE-473: two visible caption tracks stack rather than overlap.
  const activeClips = stackCaptions(getClipsAtTime(clips, tracks, time), projectSize.height);

  // Which of its source's elements each live clip draws from: the render
  // loop's own assignment (ESCSUITE-313, ESCSUITE-323, `core/elementSlots.ts`).
  const { slots } = media;

  // Sort ALL clips by track index (lower = bottom, rendered first)
  // This ensures proper z-ordering: blur overlays only affect content below them
  const sortedClips = [...activeClips].sort((a, b) => {
    return (a.track?.index || 0) - (b.track?.index || 0);
  });

  // Redactions held back from the pass below to be drawn over the transition
  // (ESCSUITE-565, `drawsOverTransition`).
  const overTransition: Clip[] = [];

  // Draw all clips in track order (media and overlays interleaved for proper z-order)
  for (const { clip } of sortedClips) {
    if (drawsOverTransition(clip, activeTransition, tracks)) {
      overTransition.push(clip);
    } else if (clip.overlayType) {
      // Draw overlay clip
      drawOverlayClip(
        ctx, canvas, projectSize, clip, time, editingTextClipId, media.blurScratch, scale
      );
    } else {
      // Draw media clip - check if it's part of an active transition
      if (activeTransition &&
          (clip.id === activeTransition.outgoingClip.id || clip.id === activeTransition.incomingClip.id)) {
        // This clip will be drawn as part of the transition
        continue;
      }
      // Draw clip normally
      drawClip(ctx, projectSize, clip, time - clip.timelinePosition, scene, media, videoFor(media, slots, clip), options);
    }
  }

  // Draw transition if active
  if (activeTransition) {
    drawTransition(
      ctx,
      videoFor(media, slots, activeTransition.outgoingClip),
      videoFor(media, slots, activeTransition.incomingClip),
      media.imageElements,
      activeTransition,
      time,
      projectSize.width,
      projectSize.height,
      options
    );
  }

  // ESCSUITE-565: every redaction above the transition, over it.
  for (const clip of overTransition) {
    drawOverlayClip(ctx, canvas, projectSize, clip, time, editingTextClipId, media.blurScratch, scale);
  }
}
