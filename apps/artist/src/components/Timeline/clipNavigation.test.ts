import { describe, expect, it } from 'vitest';
import type { Clip, SourceVideo, Track } from '../../store/types';
import { clipDomId, clipLabel, firstClip, nearestClip, neighbourClip, snapStep, spokenTime } from './clipNavigation';

const clip = (id: string, trackId: string, timelinePosition: number, duration = 2, extra: Partial<Clip> = {}) =>
  ({ id, name: id, trackId, timelinePosition, duration, startTime: 0, endTime: duration, ...extra }) as Clip;
const track = (id: string) => ({ id, name: id, locked: false }) as Track;

const tracks = [track('top'), track('empty'), track('bottom')];
const clips = [clip('b2', 'bottom', 5), clip('t1', 'top', 0), clip('b1', 'bottom', 1), clip('t2', 'top', 6)];

describe('neighbourClip', () => {
  const from = (id: string) => clips.find((c) => c.id === id)!;
  it('goes along the row in time order, whatever order the clips are stored in', () => {
    expect(neighbourClip(clips, tracks, from('b1'), 'ArrowRight')?.id).toBe('b2');
    expect(neighbourClip(clips, tracks, from('b2'), 'ArrowLeft')?.id).toBe('b1');
  });
  it('stops at the ends of a row and of the stack', () => {
    expect(neighbourClip(clips, tracks, from('b1'), 'ArrowLeft')).toBeUndefined();
    expect(neighbourClip(clips, tracks, from('b2'), 'ArrowRight')).toBeUndefined();
    expect(neighbourClip(clips, tracks, from('t1'), 'ArrowUp')).toBeUndefined();
    expect(neighbourClip(clips, tracks, from('b1'), 'ArrowDown')).toBeUndefined();
  });
  it('goes to the closest clip on the next track that has one, past an empty track', () => {
    expect(neighbourClip(clips, tracks, from('t2'), 'ArrowDown')?.id).toBe('b2');
    expect(neighbourClip(clips, tracks, from('t1'), 'ArrowDown')?.id).toBe('b1');
    expect(neighbourClip(clips, tracks, from('b2'), 'ArrowUp')?.id).toBe('t2');
  });
});

describe('nearestClip and firstClip', () => {
  it('takes the clip that starts at a cut, not the one that ends there', () => {
    const cut = [clip('a', 'top', 0), clip('b', 'top', 2)];
    expect(nearestClip(cut, 'top', 2)?.id).toBe('b');
    expect(nearestClip(cut, 'bottom', 2)).toBeUndefined();
  });
  it('starts at the earliest clip of the top track that has one', () => {
    expect(firstClip(clips, tracks)?.id).toBe('t1');
    expect(firstClip([], tracks)).toBeUndefined();
  });
});

describe('snapStep', () => {
  it('is the step itself when nothing is in reach', () => {
    expect(snapStep([1, 3], 0.1, [2], 0)).toBe(0.1);
  });
  it('stops at the first point either edge crosses', () => {
    expect(snapStep([1, 3], 1, [3.5, 1.8], 0)).toBeCloseTo(0.5);
    expect(snapStep([1, 3], -1, [0.4, 2.9], 0)).toBeCloseTo(-0.1);
  });
  it('ignores the point an edge rests on and the ones behind it', () => {
    expect(snapStep([1, 3], 0.1, [1, 0.95], 0)).toBe(0.1);
  });
  it('catches a point just past the step, within reach', () => {
    expect(snapStep([1, 3], 1, [4.1], 0.2)).toBeCloseTo(1.1);
    expect(snapStep([1, 3], 1, [4.1], 0)).toBe(1);
  });
});

describe('spokenTime', () => {
  it.each([
    [0, '0 seconds'],
    [1, '1 second'],
    [2.5, '2.5 seconds'],
    [1 / 30, '0.03 seconds'],
    [59.999, '1 minute'],
    [122.031, '2 minutes 2.03 seconds'],
  ])('%s is %s', (time, words) => expect(spokenTime(time)).toBe(words));
});

describe('clipLabel', () => {
  const media = (mediaType: SourceVideo['mediaType']) => ({ mediaType }) as SourceVideo;
  it('says the name, the kind, the start and the length', () => {
    expect(clipLabel(clip('Talk', 'top', 1, 2.5), media('video'), false)).toBe('Talk 0:02, video, starts at 1 second, 2.5 seconds long');
  });
  it('says a changed speed and a locked track', () => {
    expect(clipLabel(clip('Mic', 'top', 0, 1, { speed: 2 }), media('audio'), true)).toMatch(/^Mic 0:01 · 2.*, audio, .*, speed 2.*, track locked$/);
  });
  it.each([
    ['image', {}, media('image')],
    ['text', { overlayType: 'text' }, undefined],
    ['shape', { overlayType: 'shape', shapeData: { type: 'rectangle' } }, undefined],
    ['redaction', { overlayType: 'shape', shapeData: { type: 'blur' } }, undefined],
  ] as const)('names %s', (kind, extra, source) => {
    expect(clipLabel(clip('X', 'top', 0, 1, extra as Partial<Clip>), source, false)).toContain(`X 0:01, ${kind},`);
  });
  it('has an id the page can point at', () => {
    expect(clipDomId('c1')).toBe('timeline-clip-c1');
  });
});
