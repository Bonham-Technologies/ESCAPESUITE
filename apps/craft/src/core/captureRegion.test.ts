import { describe, it, expect, vi } from 'vitest';
import { createStreamDouble, createTrackDouble } from '../test/doubles/mediastream';
import {
  MIN_REGION_SIZE,
  RegionGuard,
  clampCrop,
  contentRect,
  coversWholeSource,
  cropForTake,
  describeCrop,
  drawRegion,
  regionDraw,
  regionFromDrag,
  toNormalized,
  surfaceKey,
  toSourcePixels,
  type TakeCrop,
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
    expect(cropForTake({ x: 0.5, y: 0, width: 0.5, height: 1 }, 640, 360)).toMatchObject({
      x: 320,
      y: 0,
      width: 320,
      height: 360,
    });
  });

  // QC, ESCSUITE-566: the crop is in the pixels of one frame size and one
  // shared surface, so it carries both, for `RegionGuard` to hold every frame to.
  it('records the frame size and the shared surface the crop was fitted against', () => {
    const track = createTrackDouble('video', {
      settings: { width: 640, height: 360, displaySurface: 'window', deviceId: 'window:42:0' } as MediaTrackSettings,
    });
    expect(cropForTake({ x: 0.5, y: 0, width: 0.5, height: 1 }, 640, 360, track)!.basis).toEqual({
      frameWidth: 640,
      frameHeight: 360,
      surface: 'window|window:42:0',
    });
    expect(cropForTake({ x: 0.5, y: 0, width: 0.5, height: 1 }, 640, 360)!.basis.surface).toBeNull();
  });
});

describe('surfaceKey', () => {
  it('names the shared surface by its kind and device id', () => {
    const track = createTrackDouble('video', {
      settings: { displaySurface: 'monitor', deviceId: 'screen:0:0' } as MediaTrackSettings,
    });
    expect(surfaceKey(track)).toBe('monitor|screen:0:0');
  });

  it('names a surface by whichever of the two a track reports', () => {
    const only = (settings: object) => createTrackDouble('video', { settings: settings as MediaTrackSettings });
    expect(surfaceKey(only({ deviceId: 'window:3:0' }))).toBe('|window:3:0');
    expect(surfaceKey(only({ displaySurface: 'browser' }))).toBe('browser|');
  });

  it('is null for no track, or a track that reports neither', () => {
    expect(surfaceKey(null)).toBeNull();
    expect(surfaceKey(createTrackDouble('video', { settings: { width: 1920 } }))).toBeNull();
  });
});

describe('describeCrop', () => {
  it('says the size and where it starts', () => {
    expect(describeCrop({ x: 320, y: 0, width: 320, height: 360 })).toBe(
      '320 × 360 pixels, 320 from the left and 0 from the top'
    );
  });
});

// QC, ESCSUITE-566: the crop is in the pixels of the frame it was fitted
// against. A frame of another size may be the same window at another scale
// (the capture is downscaled to fit 1920×1080, and a window moved to another
// display changes its pixel ratio), so the same pixels would show something
// else: such a frame is never read through the crop. It is black instead.
describe('regionDraw', () => {
  const crop: TakeCrop = {
    x: 320,
    y: 120,
    width: 640,
    height: 360,
    basis: { frameWidth: 1920, frameHeight: 1080, surface: null },
  };

  it('reads the region as it is from a frame of the size it was fitted against', () => {
    expect(regionDraw(crop, 1920, 1080)).toEqual({
      source: { x: 320, y: 120, width: 640, height: 360 },
      dest: { x: 0, y: 0, width: 640, height: 360 },
    });
  });

  it('scales the destination onto an output of another size (the capped compositor canvas)', () => {
    expect(regionDraw(crop, 1920, 1080, 320, 180)!.dest).toEqual({ x: 0, y: 0, width: 320, height: 180 });
  });

  it('is null for a frame that shrank, even one that still holds the whole region', () => {
    expect(regionDraw(crop, 1600, 900)).toBeNull();
    expect(regionDraw(crop, 800, 400)).toBeNull();
  });

  it('is null for a frame that grew, which would read the same pixels at another scale', () => {
    expect(regionDraw(crop, 2560, 1440)).toBeNull();
    expect(regionDraw(crop, 1920, 1200)).toBeNull();
  });

  it('treats a frame one pixel short of an odd size as the same frame', () => {
    const odd: TakeCrop = { ...crop, basis: { frameWidth: 1365, frameHeight: 767, surface: null } };
    expect(regionDraw(odd, 1364, 766)).not.toBeNull();
    expect(regionDraw(odd, 1366, 768)).toBeNull();
  });

  it('is null when the region would run past the frame', () => {
    const past: TakeCrop = { ...crop, x: 1600 };
    expect(regionDraw(past, 1920, 1080)).toBeNull();
  });
});

describe('RegionGuard', () => {
  const settings = (deviceId: string) =>
    ({ width: 1920, height: 1080, displaySurface: 'window', deviceId }) as MediaTrackSettings;
  const basis = { frameWidth: 1920, frameHeight: 1080, surface: 'window|window:1:0' };
  const crop: TakeCrop = { x: 320, y: 120, width: 640, height: 360, basis };

  function shared() {
    let current = settings('window:1:0');
    const track = createTrackDouble('video', { settings: current });
    (track.getSettings as unknown as { mockImplementation(fn: () => MediaTrackSettings): void }).mockImplementation(
      () => current
    );
    const tracks: MediaStreamTrack[] = [track];
    const stream = createStreamDouble(tracks);
    return {
      track,
      stream,
      switchTo(deviceId: string) {
        current = settings(deviceId);
      },
      replaceTrack() {
        tracks[0] = createTrackDouble('video', { settings: settings('window:1:0') });
      },
    };
  }

  it('reads the region from every frame of the size it was fitted against', () => {
    const guard = new RegionGuard(crop, shared().stream);
    expect(guard.plan(1920, 1080)).not.toBeNull();
    expect(guard.plan(1920, 1080)).not.toBeNull();
    expect(guard.lost).toBe(false);
  });

  it('turns the rest of the take black from the first frame of another size, even if the size comes back', () => {
    const guard = new RegionGuard(crop, shared().stream);
    expect(guard.plan(2560, 1440)).toBeNull();
    expect(guard.lost).toBe(true);
    expect(guard.plan(1920, 1080)).toBeNull();
  });

  it('turns the rest of the take black when the shared surface is switched', () => {
    const s = shared();
    const guard = new RegionGuard(crop, s.stream);
    s.switchTo('window:2:0');
    expect(guard.plan(1920, 1080)).toBeNull();
    expect(guard.lost).toBe(true);
  });

  it('turns the rest of the take black when the shared track is replaced', () => {
    const s = shared();
    const guard = new RegionGuard(crop, s.stream);
    s.replaceTrack();
    expect(guard.plan(1920, 1080)).toBeNull();
  });

  it('turns the rest of the take black when the surface differs from the one the region was drawn on', () => {
    const s = shared();
    s.switchTo('window:2:0');
    expect(new RegionGuard(crop, s.stream).plan(1920, 1080)).toBeNull();
  });

  it('gives a frame with no size yet black, without ending the region', () => {
    const guard = new RegionGuard(crop, shared().stream);
    expect(guard.plan(0, 0)).toBeNull();
    expect(guard.lost).toBe(false);
    expect(guard.plan(1920, 1080)).not.toBeNull();
  });

  // ESCSUITE-571: the take tells the presenter the moment its region is lost.
  it('calls onLost once, on the first frame that ends the region, and never again', () => {
    const onLost = vi.fn();
    const guard = new RegionGuard(crop, shared().stream, onLost);
    guard.plan(1920, 1080);
    guard.plan(0, 0);
    expect(onLost).not.toHaveBeenCalled();

    guard.plan(2560, 1440);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(guard.lost).toBe(true);
    guard.plan(2560, 1440);
    guard.plan(1920, 1080);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it('calls onLost when the shared surface is switched', () => {
    const s = shared();
    const onLost = vi.fn();
    const guard = new RegionGuard(crop, s.stream, onLost);
    s.switchTo('window:2:0');
    guard.plan(1920, 1080);
    expect(onLost).toHaveBeenCalledTimes(1);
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
  const crop: TakeCrop = {
    x: 320,
    y: 120,
    width: 640,
    height: 360,
    basis: { frameWidth: 1920, frameHeight: 1080, surface: null },
  };
  const source = {} as CanvasImageSource;
  const guard = () => new RegionGuard(crop, new MediaStream());

  it('draws the region alone from a source of the size it was fitted against', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 1920, 1080, guard(), 640, 360);
    expect(calls).toEqual([['drawImage', source, -320, -120, 1920, 1080]]);
  });

  it('scales the whole picture so the region fills a canvas of another size', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 1920, 1080, guard(), 320, 180);
    expect(calls).toEqual([['drawImage', source, -160, -60, 960, 540]]);
  });

  // QC, ESCSUITE-566: a <video>'s size is read before the draw, and it can take
  // a new-size frame in between. A source rectangle meant for the old size
  // would then read another part of the picture; the picture drawn whole into
  // the old size's box can only show the same part of it.
  it('reads no source rectangle, so a frame that changes size mid-draw cannot shift the region', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 1920, 1080, guard(), 640, 360);
    const [call] = calls;
    expect(call).toHaveLength(6);
  });

  it('draws nothing but black from a source that changed size', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 800, 400, guard(), 640, 360);
    expect(calls).toEqual([['fillRect', '#000', 0, 0, 640, 360]]);
  });

  it('draws nothing but black from a source with no size yet', () => {
    const { ctx, calls } = recordingContext();
    drawRegion(ctx, source, 0, 0, guard(), 640, 360);
    expect(calls).toEqual([['fillRect', '#000', 0, 0, 640, 360]]);
  });
});
