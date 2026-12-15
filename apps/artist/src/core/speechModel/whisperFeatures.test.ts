import { describe, expect, it } from 'vitest';
import filtersGolden from './__fixtures__/whisperMelFilters.json';
import melGolden from './__fixtures__/logMelGolden.json';
import {
  N_FFT,
  WINDOW_FRAMES,
  WINDOW_SAMPLES,
  createFft,
  factorize,
  hzToMel,
  logMelSpectrogram,
  melFilterBank,
  melToHz,
} from './whisperFeatures';

// Real log-mel features over 30-second windows: slow under coverage on a busy machine.
const SLOW = { timeout: 60_000 };

const BINS = N_FFT / 2 + 1;

/** The published `mel_80` filters, expanded to 80 x 201 (see the fixture's `source`). */
function publishedFilters(): Float32Array {
  const out = new Float32Array(80 * BINS);
  filtersGolden.rows.forEach((row, m) => row.values.forEach((v, i) => (out[m * BINS + row.start + i] = v)));
  return out;
}

/** The fixture's signal, built the same way the NumPy golden was. */
function goldenSignal(): Float32Array {
  const n = 24000;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / 16000;
    out[i] =
      0.5 * Math.sin(2 * Math.PI * 220 * t) +
      (t > 0.5 ? 0.3 * Math.sin(2 * Math.PI * 1000 * t) : 0) +
      0.2 * Math.sin(2 * Math.PI * 3500 * t) * Math.exp(-2 * t);
  }
  return out;
}

describe('whisperFeatures', SLOW, () => {
  it('converts between hertz and the Slaney mel scale both ways', () => {
    expect(hzToMel(0)).toBe(0);
    expect(hzToMel(1000)).toBeCloseTo(15, 10);
    for (const hz of [0, 300, 999, 1000, 2500, 8000]) expect(melToHz(hzToMel(hz))).toBeCloseTo(hz, 6);
  });

  it('builds the filter bank Whisper publishes (mel_80 from openai/whisper)', () => {
    expect(filtersGolden.shape).toEqual([80, 201]);
    const mine = melFilterBank();
    const published = publishedFilters();
    expect(mine).toHaveLength(published.length);
    let maxDiff = 0;
    for (let i = 0; i < mine.length; i++) maxDiff = Math.max(maxDiff, Math.abs(mine[i] - published[i]));
    // The published values are float32; the largest weight is about 0.026.
    expect(maxDiff).toBeLessThan(1e-7);
  });

  it('factorises the FFT length into small primes', () => {
    expect(factorize(400)).toEqual([2, 2, 2, 2, 5, 5]);
    expect(factorize(7)).toEqual([7]);
    expect(factorize(1)).toEqual([]);
  });

  it('matches a direct DFT', () => {
    for (const n of [400, 12, 7]) {
      const re = Array.from({ length: n }, (_, i) => Math.sin(i * 0.37) + (i % 3) * 0.25);
      const im = Array.from({ length: n }, (_, i) => Math.cos(i * 0.11) * 0.5);
      const outRe = new Float64Array(n);
      const outIm = new Float64Array(n);
      createFft(n).transform(re, im, outRe, outIm);
      for (const k of [0, 1, Math.floor(n / 3), n - 1]) {
        let sr = 0;
        let si = 0;
        for (let t = 0; t < n; t++) {
          const a = (-2 * Math.PI * k * t) / n;
          sr += re[t] * Math.cos(a) - im[t] * Math.sin(a);
          si += re[t] * Math.sin(a) + im[t] * Math.cos(a);
        }
        expect(outRe[k]).toBeCloseTo(sr, 9);
        expect(outIm[k]).toBeCloseTo(si, 9);
      }
    }
  });

  it('gives the log-mel features NumPy gives with the published filters', () => {
    const features = logMelSpectrogram(goldenSignal(), 0, melFilterBank());
    expect(features).toHaveLength(80 * WINDOW_FRAMES);
    melGolden.frames.forEach((frame, i) => {
      melGolden.values[i].forEach((expected, m) => {
        expect(Math.abs(features[m * WINDOW_FRAMES + frame] - expected)).toBeLessThan(2e-4);
      });
    });
  });

  it('reads a window from an offset and pads silence past the end of the sound', () => {
    const signal = goldenSignal();
    const shifted = new Float32Array(signal.length + 1600);
    shifted.set(signal, 1600);
    const a = logMelSpectrogram(signal, 0, melFilterBank());
    const b = logMelSpectrogram(shifted, 1600, melFilterBank());
    expect(Array.from(b.subarray(0, 50))).toEqual(Array.from(a.subarray(0, 50)));
    // A window wholly past the end is silence: every value sits at the floor.
    const silent = logMelSpectrogram(signal, WINDOW_SAMPLES, melFilterBank());
    expect(new Set(silent).size).toBe(1);
  });
});
