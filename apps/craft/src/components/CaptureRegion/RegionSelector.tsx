import { useEffect, useId, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useRecorderStore } from '../../store/recorderStore';
import {
  clampCrop,
  contentRect,
  describeCrop,
  regionFromDrag,
  toNormalized,
  toSourcePixels,
  coversWholeSource,
  type NormalizedRegion,
  type PixelRect,
} from '../../core/captureRegion';
import styles from './CaptureRegion.module.css';

interface RegionSelectorProps {
  /** Record the region drawn (fractions of the source), or the whole source for null. */
  onConfirm: (region: NormalizedRegion | null) => void;
  /** Call the take off. */
  onCancel: () => void;
  /**
   * Where the form goes: an element under the preview, so it covers none of
   * the picture being framed. Without one it is drawn over the preview.
   */
  panelHost?: HTMLElement | null;
}

const FIELDS = [
  { key: 'x', label: 'Left' },
  { key: 'y', label: 'Top' },
  { key: 'width', label: 'Width' },
  { key: 'height', label: 'Height' },
] as const;

type Draft = Record<keyof PixelRect, string>;

/** How far, in CSS pixels on either axis, the pointer must move to draw. */
const DRAG_THRESHOLD = 4;

const toDraft = (rect: PixelRect): Draft => ({
  x: String(rect.x),
  y: String(rect.y),
  width: String(rect.width),
  height: String(rect.height),
});

/**
 * The framing step of a take with a region (ESCSUITE-566), laid over the
 * preview of what was shared: drag on the picture to draw the region, or type
 * its position and size in the source's pixels. Every value is fitted by
 * `core/captureRegion.ts` (even, inside the source, not too small) as soon as
 * it is drawn or a field is left, so what is shown is what will be recorded.
 *
 * Drawn only while the store has a `framing` request; the controller's
 * `confirmRegion` and cancel end it.
 */
export function RegionSelector({ onConfirm, onCancel, panelHost }: RegionSelectorProps) {
  const framing = useRecorderStore((s) => s.framing);
  if (!framing) return null;
  // Keyed by the size: when the real size of what was shared arrives (the
  // preview's first frame, or a window resized while it is framed), the step
  // starts again for it rather than keeping pixels of the old size.
  return (
    <RegionSelectorBody
      key={`${framing.sourceWidth}x${framing.sourceHeight}`}
      sourceWidth={framing.sourceWidth}
      sourceHeight={framing.sourceHeight}
      onConfirm={onConfirm}
      onCancel={onCancel}
      panelHost={panelHost}
    />
  );
}

function RegionSelectorBody({
  sourceWidth,
  sourceHeight,
  onConfirm,
  onCancel,
  panelHost,
}: RegionSelectorProps & { sourceWidth: number; sourceHeight: number }) {
  const remembered = useRecorderStore((s) => s.captureRegion);
  const whole: PixelRect = clampCrop({ x: 0, y: 0, width: sourceWidth, height: sourceHeight }, sourceWidth, sourceHeight);
  const [draft, setDraft] = useState<Draft>(() =>
    toDraft(remembered ? toSourcePixels(remembered, sourceWidth, sourceHeight) : whole)
  );
  const surfaceRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const titleId = useId();
  const summaryId = useId();

  // Focus moves into the step, so a keyboard user lands on the fields.
  useEffect(() => {
    firstFieldRef.current?.focus();
  }, []);

  // The surface's size, for placing the rectangle over the letterboxed picture.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const measure = () => setBox({ width: surface.clientWidth, height: surface.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    return () => observer.disconnect();
  }, []);

  const parsed = (d: Draft): PixelRect =>
    clampCrop(
      { x: Number(d.x) || 0, y: Number(d.y) || 0, width: Number(d.width) || 0, height: Number(d.height) || 0 },
      sourceWidth,
      sourceHeight
    );
  const rect = parsed(draft);

  const content = contentRect(box.width, box.height, sourceWidth, sourceHeight);
  const scale = sourceWidth > 0 ? content.width / sourceWidth : 0;
  const shown = {
    left: content.x + rect.x * scale,
    top: content.y + rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  };

  const pointIn = (e: PointerEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
  };
  const drawTo = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStart.current) return;
    const end = pointIn(e);
    // A click, or a hand that barely moved, is not a drag: it would otherwise
    // replace the region with the smallest one at the pointer.
    if (Math.abs(end.x - dragStart.current.x) < DRAG_THRESHOLD && Math.abs(end.y - dragStart.current.y) < DRAG_THRESHOLD) {
      return;
    }
    const bounds = e.currentTarget.getBoundingClientRect();
    const area = contentRect(bounds.width, bounds.height, sourceWidth, sourceHeight);
    const region = regionFromDrag(dragStart.current, end, area);
    setDraft(toDraft(toSourcePixels(region, sourceWidth, sourceHeight)));
  };

  const confirm = (e?: FormEvent) => {
    e?.preventDefault();
    onConfirm(coversWholeSource(rect, sourceWidth, sourceHeight) ? null : toNormalized(rect, sourceWidth, sourceHeight));
  };

  const form = (

    <form
      className={panelHost ? styles.panel : `${styles.panel} ${styles.panelOverlay}`}
      aria-labelledby={titleId}
      aria-describedby={summaryId}
      onSubmit={confirm}
      onKeyDown={(e) => {
        // Escape calls the take off from the fields too, where the app's
        // own shortcut does not listen; once, not again at the window.
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <h2 id={titleId} className={styles.title}>
        Choose the region to record
      </h2>
      <p className={styles.hint}>
        Drag on the preview, or type the region in pixels of what you shared ({sourceWidth} × {sourceHeight}). Only
        this region is saved.
      </p>
      <div className={styles.fields}>
        {FIELDS.map(({ key, label }, i) => (
          <label key={key} className={styles.field}>
            {label}
            <input
              ref={i === 0 ? firstFieldRef : undefined}
              type="number"
              inputMode="numeric"
              min={0}
              step={2}
              value={draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              onBlur={() => setDraft(toDraft(rect))}
            />
          </label>
        ))}
      </div>
      <p id={summaryId} className={styles.summary} aria-live="polite">
        {coversWholeSource(rect, sourceWidth, sourceHeight)
          ? 'Recording the whole of what you shared.'
          : `Recording ${describeCrop(rect)}.`}
      </p>
      <div className={styles.actions}>
        <button type="submit" className={styles.primary}>
          Record this region
        </button>
        <button type="button" onClick={() => setDraft(toDraft(whole))}>
          Reset to whole screen
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );

  return (
    <div className={styles.layer}>
      <div
        ref={surfaceRef}
        className={styles.surface}
        data-testid="region-surface"
        onPointerDown={(e) => {
          dragStart.current = pointIn(e);
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={drawTo}
        onPointerUp={(e) => {
          drawTo(e);
          dragStart.current = null;
        }}
      >
        <div
          className={styles.box}
          style={{ left: shown.left, top: shown.top, width: shown.width, height: shown.height }}
          aria-hidden="true"
        />
      </div>

      {panelHost ? createPortal(form, panelHost) : form}
    </div>
  );
}
