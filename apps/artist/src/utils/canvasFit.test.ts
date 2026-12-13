import { describe, expect, it } from 'vitest';
import { fitOnAddScale, fitToCanvasScale, refitClipsToResolution, refitTextClipsToResolution } from './canvasFit';
import { makeAnimation, makeClip, makeSourceVideo, makeTrack } from '../test/fixtures/clipFixtures';
import { captionStyleFor, captionWrapColumns, wrapCaptionText } from '../core/captions';
import { DEFAULT_TEXT_OVERLAY_DATA, RESOLUTION_PRESETS, type Clip, type Track } from '../store/types';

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

// ESCSUITE-599: captions and text made before a resolution change used to keep
// their pixel font size and their line breaks, so a full caption line from a
// 4K or 1440p project (about 1900 or 1275 px wide) ran past any 1080-wide
// portrait or square frame. A text clip's font now scales with the frame's
// shorter side, as `captionStyleFor` sizes a caption, and a caption is
// rewrapped to the new frame's columns.
describe('refitTextClipsToResolution (ESCSUITE-599)', () => {
  /** The widest two-line caption: two full 42-column lines once wrapped. */
  const WIDEST = 'Every caption made before the change must, still fit inside the narrower frame after.';
  const captionTrack: Track = makeTrack({ id: 'captions', name: 'Captions', kind: 'captions' });
  const titleTrack: Track = makeTrack({ id: 'titles', name: 'Track 1' });
  const tracks = [captionTrack, titleTrack];

  /** A caption as the importer makes one on a `resolution` project. */
  function importedCaption(resolution: { width: number; height: number }, id = 'cap'): Clip {
    const style = captionStyleFor(resolution);
    return makeClip({
      id,
      trackId: captionTrack.id,
      sourceVideoId: '',
      overlayType: 'text',
      textData: { ...style, text: wrapCaptionText(WIDEST, captionWrapColumns(resolution, style.fontSize)), rotation: 0, scale: 1 },
    });
  }

  /**
   * Each line's drawn width by the captions module's own conservative glyph
   * advance (0.55 em), plus the background's padding each side (0.3 em).
   */
  function widestBox(clip: Clip): number {
    const { text, fontSize } = clip.textData!;
    const longest = Math.max(...text.split('\n').map((line) => line.length));
    return longest * fontSize * 0.55 + 2 * fontSize * 0.3;
  }

  it.each([
    ['4K', 'portrait-9x16'],
    ['1080p', 'square-1x1'],
    ['1440p', 'square-1x1'],
    ['4K', 'portrait-4x5'],
  ] as const)('keeps the widest two-line caption inside the frame from %s to %s', (fromKey, toKey) => {
    const from = RESOLUTION_PRESETS[fromKey];
    const to = RESOLUTION_PRESETS[toKey];
    const before = importedCaption(from);
    // The precondition: two full lines at the old size, wider than the new frame's line.
    expect(before.textData!.text.split('\n').map((line) => line.length)).toEqual([42, 42]);
    expect(widestBox(before)).toBeGreaterThan(to.width * 0.92);

    const [after] = refitTextClipsToResolution([before], tracks, from, to);

    // The size a caption imported on the new frame would have.
    expect(after.textData!.fontSize).toBe(captionStyleFor(to).fontSize);
    // Wrapped to the new frame's columns, every word kept in order.
    const columns = captionWrapColumns(to, after.textData!.fontSize);
    for (const line of after.textData!.text.split('\n')) expect(line.length).toBeLessThanOrEqual(columns);
    expect(after.textData!.text.split(/\s+/)).toEqual(WIDEST.split(' '));
    expect(widestBox(after)).toBeLessThanOrEqual(to.width);
    // Position and the rest of the style are the clip's own.
    expect(after.textData).toMatchObject({ x: 0.5, y: 0.88, color: '#ffffff', backgroundColor: '#000000b3' });
  });

  it('wraps a caption made on a portrait frame back to two lines on a landscape one', () => {
    const portrait = RESOLUTION_PRESETS['portrait-9x16'];
    const [after] = refitTextClipsToResolution([importedCaption(portrait)], tracks, portrait, RESOLUTION_PRESETS['1080p']);
    expect(after.textData!.text).toBe(importedCaption(RESOLUTION_PRESETS['1080p']).textData!.text);
  });

  it('scales a title with the frame but leaves its line breaks, which are the author\'s', () => {
    const title = makeClip({
      id: 'title',
      trackId: titleTrack.id,
      sourceVideoId: '',
      overlayType: 'text',
      textData: { ...DEFAULT_TEXT_OVERLAY_DATA, text: 'A long title that the author typed on one line', fontSize: 120 },
    });
    const [after] = refitTextClipsToResolution([title], tracks, RESOLUTION_PRESETS['4K'], RESOLUTION_PRESETS['portrait-9x16']);
    expect(after.textData!.fontSize).toBe(60);
    expect(after.textData!.text).toBe(title.textData!.text);
  });

  it('returns the same array, and the same clips, when nothing changes', () => {
    const hd = RESOLUTION_PRESETS['1080p'];
    const clips = [importedCaption(hd), makeClip({ id: 'media' })];
    // 1080p to 4K and back is a font change; 1080p to 1080p is none.
    expect(refitTextClipsToResolution(clips, tracks, hd, hd)).toBe(clips);
    const scaled = refitTextClipsToResolution(clips, tracks, hd, RESOLUTION_PRESETS['4K']);
    expect(scaled).not.toBe(clips);
    expect(scaled[1]).toBe(clips[1]);
  });

  it('leaves everything alone when a frame has no size', () => {
    const clips = [importedCaption(RESOLUTION_PRESETS['1080p'])];
    expect(refitTextClipsToResolution(clips, tracks, { width: 0, height: 0 }, RESOLUTION_PRESETS['1080p'])).toBe(clips);
    expect(refitTextClipsToResolution(clips, tracks, RESOLUTION_PRESETS['1080p'], { width: 0, height: 1080 })).toBe(clips);
  });

  it('never gives a font size under 1 px', () => {
    const tiny = makeClip({ id: 'tiny', trackId: titleTrack.id, sourceVideoId: '', overlayType: 'text', textData: { ...DEFAULT_TEXT_OVERLAY_DATA, fontSize: 1 } });
    const [after] = refitTextClipsToResolution([tiny], tracks, RESOLUTION_PRESETS['4K'], RESOLUTION_PRESETS['720p']);
    expect(after.textData!.fontSize).toBe(1);
  });
});
