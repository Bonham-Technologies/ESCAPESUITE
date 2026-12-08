import { describe, it, expect } from 'vitest';
import {
  MIN_REGION_SIZE,
  clampCrop,
  contentRect,
  coversWholeSource,
  cropForTake,
  describeCrop,
  drawRegion,
  regionDraw,
  regionFromDrag,
  toNormalized,
  toSourcePixels,
} from './captureRegion';

describe('contentRect', () => {
  it('letterboxes a wide source in a tall box, centred', () => {
    expect(contentRect(400, 400, 1920, 1080)).toEqual({ x: 0, y: 87.5, width: 400, height: 225 });
  });

  it('pillarboxes a tall source in a wide box', () => {
    expect(contentRect(800, 300, 600, 600)).toEqual({ x: 250, y: 0, width: 300, height: 300 });
  });

  it('answers the whole box when either size is unknown', () => {
    expect(contentRect(300, 200, 0, 1080)).toEqual({ x: 0, y: 0, width: 300, height: 200 });
  });
});

describe('regionFromDrag', () => {
  const content = { x: 50, y: 0, width: 400, height: 200 };

  it('turns a drag into fractions of the picture, whichever corner came first', () => {
    const forwards = regionFromDrag({ x: 150, y: 50 }, { x: 350, y: 150 }, content);
    const backwards = regionFromDrag({ x: 350, y: 150 }, { x: 150, y: 50 }, content);
    expect(forwards).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(backwards).toEqual(forwards);
  });

  it('counts a point off the picture as its nearest edge', () => {
    expect(regionFromDrag({ x: 0, y: -40 }, { x: 900, y: 900 }, content)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });

  it('answers the whole picture when the picture has no size', () => {
    expect(regionFromDrag({ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 0, y: 0, width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });
});

describe('clampCrop', () => {
  it('rounds the size to even and the origin down to even', () => {
    expect(clampCrop({ x: 101, y: 33, width: 301, height: 199 }, 1920, 1080)).toEqual({
      x: 100,
      y: 32,
      width: 302,
      height: 200,
    });
  });

  it('cuts a size that runs past the edge, and pulls an origin back to keep it', () => {
    expect(clampCrop({ x: 0, y: 0, width: 5000, height: 5000 }, 1366, 768)).toEqual({
      x: 0,
      y: 0,
      width: 1366,
      height: 768,
    });
    expect(clampCrop({ x: 1900, y: 1000, width: 400, height: 200 }, 1920, 1080)).toEqual({
      x: 1520,
      y: 880,
      width: 400,
      height: 200,
    });
  });

  it('never goes below the smallest region, nor past an odd-sized frame', () => {
    expect(clampCrop({ x: 10, y: 10, width: 4, height: 0 }, 1920, 1080)).toMatchObject({
      width: MIN_REGION_SIZE,
      height: MIN_REGION_SIZE,
    });
    const odd = clampCrop({ x: 0, y: 0, width: 1365, height: 767 }, 1365, 767);
    expect(odd).toEqual({ x: 0, y: 0, width: 1364, height: 766 });
  });

  it('gives a frame smaller than the minimum all of itself', () => {
    expect(clampCrop({ x: 0, y: 0, width: 4, height: 4 }, 20, 10)).toEqual({ x: 0, y: 0, width: 20, height: 10 });
  });

  it('keeps a negative origin on the frame', () => {
    expect(clampCrop({ x: -20, y: -3, width: 100, height: 100 }, 640, 360)).toMatchObject({ x: 0, y: 0 });
  });
});

describe('toSourcePixels / toNormalized', () => {
  it('maps fractions onto the source and back', () => {
    const crop = toSourcePixels({ x: 0.5, y: 0, width: 0.5, height: 1 }, 640, 360);
    expect(crop).toEqual({ x: 320, y: 0, width: 320, height: 360 });
    expect(toNormalized(crop, 640, 360)).toEqual({ x: 0.5, y: 0, width: 0.5, height: 1 });
  });

  it('fits a remembered region to a source of another size', () => {
    expect(toSourcePixels({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, 1366, 768)).toEqual({
      x: 340,
      y: 192,
      width: 684,
      height: 384,
    });
  });

  it('answers the whole source for a source with no size', () => {
    expect(toNormalized({ x: 1, y: 1, width: 1, height: 1 }, 0, 0)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});

describe('cropForTake', () => {
  it('is null with no region, so the take records as it always did', () => {
    expect(cropForTake(null, 1920, 1080)).toBeNull();
  });

  it('is null for a region that covers the whole source', () => {
    expect(cropForTake({ x: 0, y: 0, width: 1, height: 1 }, 1365, 767)).toBeNull();
    expect(coversWholeSource({ x: 0, y: 0, width: 1364, height: 766 }, 1365, 767)).toBe(true);
  });

  it('is the region in source pixels otherwise', () => {
    expect(cropForTake({ x: 0.5, y: 0, width: 0.5, height: 1 }, 640, 360)).toEqual({
      x: 320,
      y: 0,
      width: 320,
      height: 360,
    });
  });
});

describe('describeCrop', () => {
  it('says the size and where it starts', () => {
    expect(describeCrop({ x: 320, y: 0, width: 320, height: 360 })).toBe(
      '320 × 360 pixels, 320 from the left and 0 from the top'
    );
  });
});

// ESCSUITE-566, QC: a shared window that shrinks mid-take must never slide the
// region onto pixels the user left out. The region is intersected with each
// frame where it stands, and whatever of it the frame no longer has is black.
describe('regionDraw', () => {
  const crop = { x: 320, y: 120, width: 640, height: 360 };

  /** Every source pixel a plan reads is inside the original region and the frame. */
  function expectInside(plan: NonNullable<ReturnType<typeof regionDraw>>, frameWidth: number, frameHeight: number) {
    const { source } = plan;
    expect(source.x).toBeGreaterThanOrEqual(crop.x);
    expect(source.y).toBeGreaterThanOrEqual(crop.y);
    expect(source.x + source.width).toBeLessThanOrEqual(crop.x + crop.width);
    expect(source.y + source.height).toBeLessThanOrEqual(crop.y + crop.height);
    expect(source.x + source.width).toBeLessThanOrEqual(frameWidth);
    expect(source.y + source.height).toBeLessThanOrEqual(frameHeight);
  }

  it('reads the region as it is from a frame that holds all of it', () => {
    expect(regionDraw(crop, 1920, 1080)).toEqual({ covers: true, source: crop, dest: { x: 0, y: 0, width: 640, height: 360 } });
  });

  it('never moves the region when the frame shrinks: it reads only the part the frame still has', () => {
    const plan = regionDraw(crop, 800, 400)!;
    expect(plan).toEqual({
      covers: false,
      source: { x: 320, y: 120, width: 480, height: 280 },
      dest: { x: 0, y: 0, width: 480, height: 280 },
    });
    expectInside(plan, 800, 400);
  });

  it('keeps a region at the origin where it is when the frame is smaller on both axes', () => {
    const plan = regionDraw({ x: 0, y: 0, width: 640, height: 360 }, 500, 300)!;
    expect(plan.source).toEqual({ x: 0, y: 0, width: 500, height: 300 });
    expect(plan.dest).toEqual({ x: 0, y: 0, width: 500, height: 300 });
  });

  it('scales the destination onto an output of another size (the capped compositor canvas)', () => {
    const plan = regionDraw(crop, 800, 400, 320, 180)!;
    expect(plan.source).toEqual({ x: 320, y: 120, width: 480, height: 280 });
    expect(plan.dest).toEqual({ x: 0, y: 0, width: 240, height: 140 });
  });

  it('keeps every size even, so a cut frame is still whole 4:2:0 samples', () => {
    const plan = regionDraw(crop, 801, 401)!;
    expect(plan.source).toEqual({ x: 320, y: 120, width: 480, height: 280 });
  });

  it('is null when nothing of the region is left in the frame', () => {
    expect(regionDraw(crop, 300, 1080)).toBeNull();
    expect(regionDraw(crop, 1920, 100)).toBeNull();
    expect(regionDraw(crop, 321, 1080)).toBeNull();
  });

  it('never selects a pixel outside the region, whatever the frame size', () => {
    for (const [w, h] of [[2, 2], [330, 130], [640, 360], [959, 479], [960, 480], [961, 481], [4000, 3000]]) {
      const plan = regionDraw(crop, w, h);
      if (plan) expectInside(plan, w, h);
    }
  });
});

describe('drawRegion', () => {
  type Call = [string, ...unknown[]];
  function recordingContext() {
    const calls: Call[] = [];
    const ctx = {
      fillStyle: '',
      fillRect: (...args: unknown[]) => calls.push(['fillRect', ctx.fillStyle, ...args]),
      drawImage: (...args: unknown[]) => calls.push(['drawImage', ...args]),
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
  }
  const crop = { x: 320, y: 120, width: 640, height: 360 };
  const source = {} as CanvasImageSource;

  it('draws the region alone when the source holds all of it', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 1920, 1080, crop, 640, 360);
    expect(calls).toEqual([['drawImage', source, 320, 120, 640, 360, 0, 0, 640, 360]]);
  });

  it('fills black, then draws only what the shrunk source still has of the region', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 800, 400, crop, 640, 360);
    expect(calls).toEqual([
      ['fillRect', '#000', 0, 0, 640, 360],
      ['drawImage', source, 320, 120, 480, 280, 0, 0, 480, 280],
    ]);
  });

  it('draws nothing but black when none of the region is left', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 200, 100, crop, 640, 360);
    expect(calls).toEqual([['fillRect', '#000', 0, 0, 640, 360]]);
  });

  it('draws the region as it is when the source has no size yet', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 0, 0, crop, 640, 360);
    expect(calls).toEqual([['drawImage', source, 320, 120, 640, 360, 0, 0, 640, 360]]);
  });
});
