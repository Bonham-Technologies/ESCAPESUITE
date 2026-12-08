// Redactions (ESCSUITE-565): a shape overlay drawn as one opaque, solid
// rectangle, so nothing under it reaches the preview or an export.
//
// Blur is not redaction. A blurred or pixelated region still carries enough of
// the picture underneath for text in it to be recovered, so the inspector says
// so on every blur region and offers to turn it into one of these. What makes a
// redaction safe is that the renderer never sees through it: every pixel inside
// the box is the fill colour, exactly, before any encoder gets the frame.
//
// Two layers hold that:
//
// - the store refuses any write that would leave a redaction see-through
//   (`redactionHolds`, called by every action that can change an overlay's
//   fill, opacity, blur or animation), and the inspector disables the controls
//   that would make one;
// - the renderer draws a redaction at full opacity with no filter and an opaque
//   fill whatever the clip says (`drawShapeOverlayToCanvasAnimated`), so even a
//   hand-edited project file cannot turn one into a tint.
//
// A redaction is a shape overlay whose `shapeData.redact` is `true` — an
// optional, additive field, so every project written before it opens unchanged.
import { DEFAULT_TRANSITION } from './types';
import type { AnimationPresetType, Clip, ClipAnimation, ShapeOverlayData } from './types';

/** The fill a new redaction gets: opaque black. */
export const REDACTION_FILL = '#000000ff';

/** What a redaction clip and its track are called. */
export const REDACTION_NAME = 'Redact';

/** Whether a shape's data marks it as a redaction. Only `true` does. */
export function isRedactionShape(shapeData: ShapeOverlayData | undefined): boolean {
  return shapeData?.redact === true;
}

/** Whether a clip is a redaction: a shape overlay whose data says so. */
export function isRedaction(clip: Clip | null | undefined): boolean {
  return clip?.overlayType === 'shape' && isRedactionShape(clip.shapeData);
}

/**
 * Whether a fill colour is fully opaque. The editors write `#RRGGBBAA`; a
 * six-digit `#RRGGBB` carries no alpha and is opaque too (see
 * `hasVisibleFill` in `core/canvasRenderer.ts`). Anything else — a lower
 * alpha, a named colour, `rgba()` — is not something a redaction may hold.
 */
export function isOpaqueFill(fillColor: string | undefined): boolean {
  return /^#[0-9a-f]{6}(?:ff)?$/i.test(fillColor ?? '');
}

/**
 * The same colour at full opacity: `#RRGGBBff`. A value that is not a hex
 * colour the editors write falls back to `REDACTION_FILL`, so the renderer
 * always has an opaque colour to paint with.
 */
export function opaqueFill(fillColor: string | undefined): string {
  const match = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(fillColor ?? '');
  return match ? `#${match[1]}ff` : REDACTION_FILL;
}

/**
 * The Animate In / Animate Out presets that, at some point of the clip, lower
 * opacity, add blur, or move or shrink the box off the place it rests
 * (`utils/animation.ts`'s preset generators): a Scale or Pop in starts the box
 * at size 0 and a Slide starts it half a frame away, so each would let the
 * picture under a redaction show for part of the clip. Only Scale Down in,
 * which starts at twice the box and only ever covers more, is left.
 * `redaction.test.ts` checks this table against the generators themselves.
 */
export const SEE_THROUGH_PRESETS: Readonly<Record<'in' | 'out', readonly AnimationPresetType[]>> = {
  in: ['fade', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'scale', 'scale-up', 'pop', 'blur'],
  out: ['fade', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'scale', 'scale-up', 'scale-down', 'pop', 'blur'],
};

/** Whether `type` on that side would let a redaction show through. */
export function presetShowsThrough(side: 'in' | 'out', type: AnimationPresetType | undefined): boolean {
  return type !== undefined && SEE_THROUGH_PRESETS[side].includes(type);
}

/** Whether an animation keeps a redaction opaque and in place: no see-through preset, no opacity below 1, no blur. */
function animationHolds(animation: ClipAnimation | undefined): boolean {
  if (!animation) return true;
  if (presetShowsThrough('in', animation.in?.type) || presetShowsThrough('out', animation.out?.type)) return false;
  const keyframes = animation.keyframes ?? {};
  if (keyframes.opacity?.some((keyframe) => !(keyframe.value >= 1))) return false;
  if (keyframes.blur?.some((keyframe) => !(keyframe.value <= 0))) return false;
  return true;
}

/**
 * Whether a clip, if it is a redaction, still hides everything under it: a
 * rectangle with an opaque fill, at full opacity, with no blur of its own, no
 * animation that lowers either, and no transition of its own — a redaction
 * never takes part in a transition, which the frame loops would otherwise draw
 * in its place (`getActiveTransition` in `core/exportTypes.ts` refuses one
 * too). Any other clip holds trivially.
 *
 * The store asks this of the clip a write would produce and refuses the write
 * when the answer is no.
 */
export function redactionHolds(clip: Clip): boolean {
  if (!isRedaction(clip)) return true;
  const shapeData = clip.shapeData as ShapeOverlayData;
  if (shapeData.type !== 'rectangle') return false;
  if (!isOpaqueFill(shapeData.fillColor)) return false;
  if (!((clip.transform?.opacity ?? 1) >= 1)) return false;
  if (!((clip.effects?.blur ?? 0) <= 0)) return false;
  if ((clip.transition?.type ?? 'none') !== 'none') return false;
  return animationHolds(clip.animation);
}

/** A new redaction's shape data: an opaque rectangle with no stroke and no blur. */
export function redactionShapeData(base: ShapeOverlayData): ShapeOverlayData {
  return {
    ...base,
    type: 'rectangle',
    fillColor: opaqueFill(base.fillColor),
    strokeWidth: 0,
    blurAmount: 0,
    redact: true,
  };
}

/**
 * A shape overlay turned into a redaction (the blur inspector's "Convert to
 * Redact"): the same box — a blur region's ellipse becomes the rectangle
 * around it, so it covers at least what the blur did — filled with the
 * shape's own colour at full opacity (black for a blur region, whose fill is
 * transparent black), at full opacity, with every see-through preset set back
 * to None, its opacity and blur keyframes dropped and its transition set to
 * None (its length kept). Its position, size, rotation, timing and every other
 * keyframe are kept.
 */
export function toRedaction(clip: Clip): Clip {
  const animation = clip.animation;
  let nextAnimation = animation;
  if (animation) {
    const keyframes = { ...animation.keyframes };
    delete keyframes.opacity;
    delete keyframes.blur;
    nextAnimation = {
      ...animation,
      in: presetShowsThrough('in', animation.in.type) ? { ...animation.in, type: 'none' } : animation.in,
      out: presetShowsThrough('out', animation.out.type) ? { ...animation.out, type: 'none' } : animation.out,
      keyframes,
    };
  }
  return {
    ...clip,
    name: REDACTION_NAME,
    shapeData: redactionShapeData(clip.shapeData as ShapeOverlayData),
    transform: { ...clip.transform, opacity: 1 },
    effects: { ...clip.effects, blur: 0 },
    transition: { ...DEFAULT_TRANSITION, ...clip.transition, type: 'none' },
    ...(nextAnimation ? { animation: nextAnimation } : {}),
  };
}
