import { useId } from 'react';
import type { Clip, TextOverlayData, ShapeOverlayData } from '../../store/types';
import { overlayPositionValue } from './clipEditorModel';
import { CollapsibleSection } from './CollapsibleSection';
import type { SliderGestureHandlers } from './useSliderGesture';
import styles from './ClipEditor.module.css';

/**
 * The scale sliders run over log10(scale), 0.1 to 10 (ESCSUITE-256): Fit to
 * Canvas sets 6.0 for a small source, which the old linear 0.1-2 range could
 * only show as its maximum, and a log axis spends the same travel on 0.5-1 as
 * on 5-10. The conversion lives here, in the value and the handler, so the
 * slider gesture's listeners are untouched.
 */
const SCALE_SLIDER = { min: -1, max: 1, step: 0.01 } as const;

/** A stored scale's slider position — clamped to the track, never written back. */
function scaleToSlider(scale: number): number {
  return Math.min(1, Math.max(-1, Math.log10(scale)));
}

function sliderToScale(position: string): number {
  return 10 ** parseFloat(position);
}

/** The real scale, whatever the slider can show. */
function formatScale(scale: number): string {
  return `${scale.toFixed(2)}\u00d7`;
}

interface TransformSectionProps {
  /** The selected clip, read for its transform and any overlay position data. */
  clip: Clip;
  /** Whether the clip is a text or shape overlay: overlays have no scale controls. */
  isOverlay: boolean;
  /** Whether the clip is a text overlay, which routes Pos X/Y to its text data. */
  isTextOverlay: boolean;
  /** Whether the clip is a shape overlay, which routes Pos X/Y to its shape data. */
  isShapeOverlay: boolean;
  /** Whether scale X and Y move together, shown as the closed padlock. */
  scaleLocked: boolean;
  /** Lock or unlock the aspect ratio. */
  onScaleLockedChange: (locked: boolean) => void;
  /** Whether the clip has a source video, which is what the two scale buttons act on. */
  hasSourceVideo: boolean;
  /** Change one number on the clip transform. Honouring the lock is the caller's job. */
  onTransformChange: (key: 'x' | 'y' | 'scaleX' | 'scaleY' | 'opacity', value: number) => void;
  /** Apply a partial change to a text overlay's own data. */
  onTextDataChange: (updates: Partial<TextOverlayData>) => void;
  /** Apply a partial change to a shape overlay's own data. */
  onShapeDataChange: (updates: Partial<ShapeOverlayData>) => void;
  /** Scale the clip to fit inside the project canvas. */
  onFitToCanvas: () => void;
  /** Put the whole transform back to `DEFAULT_TRANSFORM` (the scale block's Reset). */
  onResetToDefaults: () => void;
  /** Reset position, scale and opacity, and any overlay position data (the header's Reset). */
  onReset: () => void;
  /**
   * Undo-coalescing listeners for every slider in the section (ESCSUITE-75):
   * one drag of position, scale or opacity is one undo entry rather than one per
   * `input` event. They go on all six because the section shows at most four of
   * them at a time and the rule is the same for each.
   */
  sliderGesture: SliderGestureHandlers;
  /**
   * Freeze the section's controls — the clip's track is locked (ESCSUITE-84).
   * Reset writes the transform too, and it sits in the header rather than the
   * body, so it carries the flag itself.
   */
  disabled?: boolean;
  /**
   * Hold opacity at 100% (ESCSUITE-565): the clip is a redaction, which must
   * stay opaque. The slider is disabled and says why; the store refuses the
   * write anyway.
   */
  opacityLocked?: boolean;
}

/**
 * The "Transform" section of the clip inspector: position, then — for media
 * clips only — scale with its aspect-ratio lock and the two canvas buttons,
 * and opacity last.
 *
 * There are deliberately two Reset buttons with different jobs, named apart
 * (ESCSUITE-256) for anyone who hears only the name. The one in the
 * section header ("Reset position, size and opacity") resets position, scale
 * and opacity *and* an overlay's own coordinates; the one beside Fit to Canvas
 * writes `DEFAULT_TRANSFORM` wholesale, rotation included, and only exists when
 * there is a source video.
 *
 * Pos X/Y are asymmetric on purpose: the displayed value falls back to the clip
 * transform whenever the overlay carries no data of its own, while the write
 * path checks the overlay type first. Both are preserved as they were.
 */
export function TransformSection({
  clip,
  isOverlay,
  isTextOverlay,
  isShapeOverlay,
  scaleLocked,
  onScaleLockedChange,
  hasSourceVideo,
  onTransformChange,
  onTextDataChange,
  onShapeDataChange,
  onFitToCanvas,
  onResetToDefaults,
  onReset,
  sliderGesture,
  disabled,
  opacityLocked,
}: TransformSectionProps) {
  // One id for the section, one `<label htmlFor>` per control off it
  // (ESCSUITE-89). Nothing else about these rows moves — their text, classes
  // and positions are what they were, because `CollapsibleSection` seeds a
  // section's open/closed state positionally.
  const id = useId();

  return (
    <CollapsibleSection
      title="Transform"
      disabled={disabled}
      headerRight={
        <button
          className={styles.resetButton}
          disabled={disabled}
          aria-label="Reset position, size and opacity"
          onClick={(e) => { e.stopPropagation(); onReset(); }}
        >
          Reset
        </button>
      }
    >
      <div className={styles.transformControls}>
        <div className={styles.transformRow}>
          <label htmlFor={`${id}-pos-x`}>Pos X</label>
          <input
            id={`${id}-pos-x`}
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={overlayPositionValue(clip, 'x', isOverlay)}
            {...sliderGesture}
            onChange={(e) => {
              const val = parseFloat(e.target.value);
              if (isTextOverlay && clip.textData) {
                onTextDataChange({ x: val });
              } else if (isShapeOverlay && clip.shapeData) {
                onShapeDataChange({ x: val });
              } else {
                onTransformChange('x', val);
              }
            }}
          />
          <span>{Math.round(overlayPositionValue(clip, 'x', isOverlay) * 100)}%</span>
        </div>

        <div className={styles.transformRow}>
          <label htmlFor={`${id}-pos-y`}>Pos Y</label>
          <input
            id={`${id}-pos-y`}
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={overlayPositionValue(clip, 'y', isOverlay)}
            {...sliderGesture}
            onChange={(e) => {
              const val = parseFloat(e.target.value);
              if (isTextOverlay && clip.textData) {
                onTextDataChange({ y: val });
              } else if (isShapeOverlay && clip.shapeData) {
                onShapeDataChange({ y: val });
              } else {
                onTransformChange('y', val);
              }
            }}
          />
          <span>{Math.round(overlayPositionValue(clip, 'y', isOverlay) * 100)}%</span>
        </div>

        {/* Scale controls - only for media clips */}
        {!isOverlay && (
          <>
            <div className={styles.scaleHeader}>
              <span className={styles.scaleLabel}>Scale</span>
              <button
                className={`${styles.lockButton} ${scaleLocked ? styles.locked : ''}`}
                onClick={() => onScaleLockedChange(!scaleLocked)}
                title={scaleLocked ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                // ESCSUITE-89: the name says what the control *is* and
                // `aria-pressed` says what state it is in — "Lock aspect ratio,
                // pressed". A name that changed with the state would announce
                // "Unlock aspect ratio, pressed", which contradicts itself. The
                // `title` still says what a click will do, which is what a
                // tooltip is for.
                aria-label="Lock aspect ratio"
                aria-pressed={scaleLocked}
              >
                {scaleLocked ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0110 0v4" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 019.9-1" />
                  </svg>
                )}
              </button>
            </div>

            {scaleLocked ? (
              <div className={styles.transformRow}>
                <label htmlFor={`${id}-scale`}>Scale</label>
                <input
                  id={`${id}-scale`}
                  type="range"
                  {...SCALE_SLIDER}
                  value={scaleToSlider(clip.transform.scaleX)}
                  {...sliderGesture}
                  onChange={(e) => onTransformChange('scaleX', sliderToScale(e.target.value))}
                />
                <span>{formatScale(clip.transform.scaleX)}</span>
              </div>
            ) : (
              <>
                <div className={styles.transformRow}>
                  <label htmlFor={`${id}-scale-x`}>Scale X</label>
                  <input
                    id={`${id}-scale-x`}
                    type="range"
                    {...SCALE_SLIDER}
                    value={scaleToSlider(clip.transform.scaleX)}
                    {...sliderGesture}
                    onChange={(e) => onTransformChange('scaleX', sliderToScale(e.target.value))}
                  />
                  <span>{formatScale(clip.transform.scaleX)}</span>
                </div>

                <div className={styles.transformRow}>
                  <label htmlFor={`${id}-scale-y`}>Scale Y</label>
                  <input
                    id={`${id}-scale-y`}
                    type="range"
                    {...SCALE_SLIDER}
                    value={scaleToSlider(clip.transform.scaleY)}
                    {...sliderGesture}
                    onChange={(e) => onTransformChange('scaleY', sliderToScale(e.target.value))}
                  />
                  <span>{formatScale(clip.transform.scaleY)}</span>
                </div>
              </>
            )}

            {hasSourceVideo && (
              <>
                <button
                  className={styles.fitToCanvasButton}
                  onClick={onFitToCanvas}
                  title="Scale clip to fit within the project canvas"
                >
                  Fit to Canvas
                </button>
                <button
                  className={styles.fitToCanvasButton}
                  onClick={onResetToDefaults}
                  aria-label="Reset transform including rotation"
                  title="Reset position, scale, and rotation to defaults"
                >
                  Reset
                </button>
              </>
            )}
          </>
        )}

        <div className={styles.transformRow}>
          <label htmlFor={`${id}-opacity`}>Opacity</label>
          <input
            id={`${id}-opacity`}
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={clip.transform.opacity}
            disabled={opacityLocked || undefined}
            aria-describedby={opacityLocked ? `${id}-opacity-locked` : undefined}
            {...sliderGesture}
            onChange={(e) => onTransformChange('opacity', parseFloat(e.target.value))}
          />
          <span>{Math.round(clip.transform.opacity * 100)}%</span>
        </div>
        {opacityLocked && (
          <p id={`${id}-opacity-locked`} className={styles.hint}>
            A redaction is always fully opaque.
          </p>
        )}
      </div>
    </CollapsibleSection>
  );
}
