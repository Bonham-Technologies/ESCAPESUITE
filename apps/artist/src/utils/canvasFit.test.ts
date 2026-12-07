import { describe, expect, it } from 'vitest';
import { fitOnAddScale, fitToCanvasScale } from './canvasFit';

const HD = { width: 1920, height: 1080 };

describe('fitOnAddScale (ESCSUITE-540)', () => {
  it('is exactly 1 for a source the canvas size', () => {
    expect(fitOnAddScale(HD, { width: 1920, height: 1080, mediaType: 'video' })).toBe(1);
  });

  it('is the Fit to Canvas scale for a larger or smaller source', () => {
    expect(fitOnAddScale(HD, { width: 2560, height: 1440, mediaType: 'video' })).toBe(fitToCanvasScale(HD, { width: 2560, height: 1440 }));
    expect(fitOnAddScale(HD, { width: 640, height: 360, mediaType: 'video' })).toBe(3);
  });

  it('treats a source with no mediaType (a record from before the field) as a picture', () => {
    expect(fitOnAddScale(HD, { width: 3840, height: 2160 })).toBe(0.5);
  });

  it('fits the cropped region, not the whole source', () => {
    expect(fitOnAddScale(HD, { width: 3840, height: 2160, mediaType: 'video' }, { left: 0, top: 0, right: 0.5, bottom: 0 })).toBe(0.5);
    expect(fitOnAddScale(HD, { width: 3840, height: 1080, mediaType: 'video' }, { left: 0.25, top: 0, right: 0.25, bottom: 0 })).toBe(1);
  });

  it.each([
    ['no source', undefined],
    ['an audio source', { width: 0, height: 0, mediaType: 'audio' as const }],
    ['an audio source that somehow reports a size', { width: 640, height: 360, mediaType: 'audio' as const }],
    ['a picture that decoded 0x0', { width: 0, height: 0, mediaType: 'video' as const }],
    ['a picture with no height', { width: 640, height: 0, mediaType: 'video' as const }],
    ['a picture with a NaN width', { width: Number.NaN, height: 360, mediaType: 'video' as const }],
  ])('is 1 — nothing to fit — for %s', (_label, source) => {
    expect(fitOnAddScale(HD, source)).toBe(1);
  });
});
