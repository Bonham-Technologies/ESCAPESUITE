import { describe, expect, it, vi } from 'vitest';
import { IDS, TS, V, favour, noSpeechLogits, scripted, toyDetokenize } from '../../test/toyWhisper';
import { melFilterBank } from './whisperFeatures';
import { segmentsOfWindow, transcribeLongForm, type LongFormOptions, type TimedSegment } from './whisperLongForm';

// Real log-mel features over 30-second windows: slow under coverage on a busy machine.
const SLOW = { timeout: 60_000 };

const FILTERS = melFilterBank();
const seconds = (s: number) => new Float32Array(Math.round(s * 16000));
const tokens = (...ids: number[]) => ids.map((id) => favour(id));

/** Long-form options over a fake model that answers window k with `windows[k]`. */
function run(samples: Float32Array, windows: { script: Float32Array[]; sot?: Float32Array }[], extra: Partial<LongFormOptions> = {}) {
  const encoded: Float32Array[] = [];
  const segments: TimedSegment[] = [];
  const progress: number[] = [];
  const options: LongFormOptions = {
    samples,
    filters: FILTERS,
    nMels: 80,
    ids: IDS,
    languageId: 12,
    detokenize: toyDetokenize,
    async encode(features) {
      const w = windows[encoded.length];
      encoded.push(features);
      return scripted(w?.script ?? [], w?.sot).steps;
    },
    onSegment: (s) => segments.push(s),
    onProgress: (done, total) => {
      progress.push(done);
      expect(total).toBeCloseTo(samples.length / 16000, 6);
    },
    ...extra,
  };
  return { options, encoded, segments, progress };
}

describe('segmentsOfWindow', () => {
  it('cuts at consecutive timestamps and runs on to a single closing one', () => {
    const t = [TS(0), 1, 2, TS(25), TS(25), 4, TS(50)];
    expect(segmentsOfWindow(t, IDS, true)).toEqual({
      slices: [
        [TS(0), 1, 2, TS(25)],
        [TS(25), 4, TS(50)],
      ],
      paired: true,
      seekFrames: null,
    });
  });

  it('seeks to the last closing timestamp when the window ends in open text', () => {
    expect(segmentsOfWindow([TS(0), 1, TS(30), TS(30), 2], IDS, true)).toEqual({
      slices: [[TS(0), 1, TS(30)]],
      paired: true,
      seekFrames: 60,
    });
  });

  it('drops the open tail of a window Stop cut short', () => {
    const t = [TS(0), 1, TS(10), TS(10), 2, TS(20)];
    expect(segmentsOfWindow(t, IDS, false)).toEqual({ slices: [[TS(0), 1, TS(10)]], paired: true, seekFrames: 20 });
  });

  it('keeps a window without a pair whole, unless it was cut short', () => {
    expect(segmentsOfWindow([TS(0), 5, TS(10)], IDS, true)).toEqual({
      slices: [[TS(0), 5, TS(10)]],
      paired: false,
      seekFrames: null,
    });
    expect(segmentsOfWindow([TS(0), 5], IDS, false)).toEqual({ slices: [], paired: false, seekFrames: null });
    expect(segmentsOfWindow([], IDS, true)).toEqual({ slices: [], paired: false, seekFrames: null });
  });

  it('reports a zero advance as it is (the caller moves past the window)', () => {
    expect(segmentsOfWindow([TS(0), TS(0), 1], IDS, true).seekFrames).toBe(0);
  });
});

describe('transcribeLongForm', SLOW, () => {
  it('turns one short window into timed segments', async () => {
    const audio = seconds(2);
    const { options, encoded, segments, progress } = run(audio, [
      { script: tokens(TS(0), 1, 2, TS(25), TS(25), 4, TS(50)) },
    ]);
    const result = await transcribeLongForm(options);
    expect(result.stopped).toBe(false);
    expect(result.segments).toEqual([
      { start: 0, end: 0.5, text: 'w1 w2' },
      { start: 0.5, end: 1, text: 'w4' },
    ]);
    expect(segments).toEqual(result.segments);
    expect(encoded).toHaveLength(1);
    expect(encoded[0]).toHaveLength(80 * 3000);
    expect(progress).toEqual([2]);
  });

  it('seeks window by window, offsets their times and skips a silent one', async () => {
    const audio = seconds(40);
    const { options, encoded, progress } = run(audio, [
      // Closes at 0.6 s and runs on: the next window starts there.
      { script: tokens(TS(0), 1, TS(30), TS(30), 2) },
      // No pair: one segment to its last timestamp, then the whole window.
      { script: tokens(TS(0), 5, TS(10)) },
      // Likely silence: <|nospeech|> at 0.9 and an unlikely, uniform decode.
      { script: [new Float32Array(V), new Float32Array(V)], sot: noSpeechLogits(0.9) },
    ]);
    const result = await transcribeLongForm(options);
    expect(result.segments).toEqual([
      { start: 0, end: 0.6, text: 'w1' },
      { start: 0.6, end: expect.closeTo(0.8, 6), text: 'w5' },
    ]);
    expect(encoded).toHaveLength(3);
    expect(progress.map((p) => Math.round(p * 100) / 100)).toEqual([0.6, 30.6, 40]);
  });

  it('keeps speech when <|nospeech|> is high but the text is confident', async () => {
    const { options } = run(seconds(1), [{ script: tokens(TS(0), 1, TS(20)), sot: noSpeechLogits(0.9) }]);
    const result = await transcribeLongForm(options);
    expect(result.segments).toEqual([{ start: 0, end: 0.4, text: 'w1' }]);
  });

  it('clamps times and the seek to the end of the audio', async () => {
    const { options, encoded } = run(seconds(0.5), [{ script: tokens(TS(0), 1, TS(40), TS(40), 2) }]);
    const result = await transcribeLongForm(options);
    expect(result.segments).toEqual([{ start: 0, end: 0.5, text: 'w1' }]);
    expect(encoded).toHaveLength(1);
  });

  it('runs a window without timestamps to its end and drops empty text', async () => {
    const detokenize = (t: readonly number[]) => (t.includes(9) ? ' ' : toyDetokenize(t));
    const { options } = run(seconds(1), [{ script: tokens(TS(0), 1, TS(5), TS(5), 9, TS(10)) }], { detokenize });
    const result = await transcribeLongForm(options);
    expect(result.segments).toEqual([{ start: 0, end: 0.1, text: 'w1' }]);

    const plain = run(seconds(1), [{ script: tokens(TS(0), 4) }]);
    expect((await transcribeLongForm(plain.options)).segments).toEqual([{ start: 0, end: 1, text: 'w4' }]);
  });

  it('stops between steps, keeping the segments closed so far', async () => {
    let calls = 0;
    const beforeStep = vi.fn(async () => {
      calls++;
    });
    const { options, segments } = run(seconds(5), [{ script: tokens(TS(0), 1, TS(10), TS(10), 2, TS(20)) }], {
      beforeStep,
      shouldStop: () => calls >= 6,
    });
    const result = await transcribeLongForm(options);
    expect(result.stopped).toBe(true);
    expect(result.segments).toEqual([{ start: 0, end: 0.2, text: 'w1' }]);
    expect(segments).toEqual(result.segments);
  });

  it('does not encode at all when stopped before the first window', async () => {
    const { options, encoded } = run(seconds(5), [], { shouldStop: () => true });
    expect(await transcribeLongForm(options)).toEqual({ segments: [], stopped: true });
    expect(encoded).toHaveLength(0);
  });

  it('returns nothing for no audio', async () => {
    const { options, encoded } = run(new Float32Array(0), []);
    expect(await transcribeLongForm(options)).toEqual({ segments: [], stopped: false });
    expect(encoded).toHaveLength(0);
  });
});
