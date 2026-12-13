import { describe, expect, it } from 'vitest';
import { fitOnAddScale, fitToCanvasScale, refitClipsToResolution } from './canvasFit';
import { makeAnimation, makeClip, makeSourceVideo } from '../test/fixtures/clipFixtures';
import type { Clip } from '../store/types';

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

describe('refitClipsToResolution (ESCSUITE-535)', () => {
  const PORTRAIT = { width: 1080, height: 1920 };
  const SQUARE = { width: 1080, height: 1080 };
  const source = makeSourceVideo({ id: 'v', width: 1920, height: 1080 });
  const fitted = (overrides: Partial<Clip> = {}) =>
    makeClip({ sourceVideoId: 'v', transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 }, ...overrides });

  it('gives a clip at its Fit to Canvas scale the Fit to Canvas scale of the new canvas', () => {
    const [clip] = refitClipsToResolution([fitted()], [source], HD, PORTRAIT);

    expect(clip.transform.scaleX).toBe(fitToCanvasScale(PORTRAIT, source));
    expect(clip.transform.scaleY).toBe(0.5625);
    // Position, opacity and the rest are the clip's own.
    expect(clip.transform.x).toBe(0.5);
    expect(clip.transform.y).toBe(0.5);
  });

  it('keeps the whole picture inside the frame on every new preset', () => {
    for (const to of [PORTRAIT, SQUARE, { width: 1080, height: 1350 }]) {
      const [clip] = refitClipsToResolution([fitted()], [source], HD, to);
      expect(source.width * clip.transform.scaleX).toBeLessThanOrEqual(to.width);
      expect(source.height * clip.transform.scaleY).toBeLessThanOrEqual(to.height);
    }
  });

  it('refits a cropped clip from the picture it draws', () => {
    // The left half of the source, 960x1080, fitted to 1080p at exactly 1.
    const crop = { left: 0, top: 0, right: 0.5, bottom: 0 };
    const [clip] = refitClipsToResolution([fitted({ crop })], [source], HD, PORTRAIT);

    expect(clip.transform.scaleX).toBe(fitOnAddScale(PORTRAIT, source, crop));
    expect(clip.transform.scaleX).toBe(1080 / 960);
  });

  it('leaves alone a clip scaled by hand, one with scale keyframes, an overlay and a clip with no source', () => {
    const handScaled = fitted({ id: 'pip', transform: { x: 0.8, y: 0.8, scaleX: 0.3, scaleY: 0.3, rotation: 0, opacity: 1 } });
    const stretched = fitted({ id: 'stretched', transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1.2, rotation: 0, opacity: 1 } });
    const keyframed = fitted({
      id: 'zoomed',
      animation: makeAnimation({ keyframes: { scaleX: [{ time: 0, value: 1, easing: 'linear' }] } }),
    });
    const overlay = fitted({ id: 'title', sourceVideoId: '', overlayType: 'text' });
    const orphan = fitted({ id: 'orphan', sourceVideoId: 'gone' });
    const clips = [handScaled, stretched, keyframed, overlay, orphan];

    const result = refitClipsToResolution(clips, [source], HD, PORTRAIT);

    expect(result).toBe(clips);
  });

  it('leaves alone a clip on an audio source or on a picture that decoded no size', () => {
    const audio = makeSourceVideo({ id: 'a', width: 0, height: 0, mediaType: 'audio' });
    const empty = makeSourceVideo({ id: 'e', width: 0, height: 0, mediaType: 'video' });
    const clips = [fitted({ id: 'sound', sourceVideoId: 'a' }), fitted({ id: 'blank', sourceVideoId: 'e' })];

    expect(refitClipsToResolution(clips, [audio, empty], HD, PORTRAIT)).toBe(clips);
  });

  it('changes only the clips it refits, and returns the same array when the fit does not change', () => {
    const pip = fitted({ id: 'pip', transform: { x: 0.8, y: 0.8, scaleX: 0.3, scaleY: 0.3, rotation: 0, opacity: 1 } });
    const full = fitted({ id: 'full' });
    const result = refitClipsToResolution([full, pip], [source], HD, SQUARE);

    expect(result[0]).not.toBe(full);
    expect(result[1]).toBe(pip);
    // 1080p to 1080p again: every fit is what it was.
    const same = [full, pip];
    expect(refitClipsToResolution(same, [source], HD, HD)).toBe(same);
  });

  it('refits a 16:9 clip from portrait back to landscape', () => {
    const portraitFit = fitted({ transform: { x: 0.5, y: 0.5, scaleX: 0.5625, scaleY: 0.5625, rotation: 0, opacity: 1 } });
    const [clip] = refitClipsToResolution([portraitFit], [source], PORTRAIT, HD);

    expect(clip.transform.scaleX).toBe(1);
    expect(clip.transform.scaleY).toBe(1);
  });
});
