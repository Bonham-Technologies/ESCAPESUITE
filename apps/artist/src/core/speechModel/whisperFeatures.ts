// Whisper's input features (ESCSUITE-607): the log-mel spectrogram of one
// 30-second window of 16 kHz mono sound, as openai/whisper's
// `audio.log_mel_spectrogram` computes it.
//
// - a periodic Hann window of 400 samples, a hop of 160 (10 ms), the sound
//   reflect-padded by 200 at each end (torch.stft's `center=True`);
// - the power spectrum of each frame (201 bins), the last frame dropped, so a
//   window of 480,000 samples gives 3,000 frames;
// - 80 mel filters (librosa's Slaney mel scale with Slaney normalisation,
//   which is what Whisper's published `mel_80` filters are: the test pins
//   `melFilterBank` against those values);
// - `log10`, floored at 1e-10, clamped to 8 below the window's maximum, then
//   scaled as (x + 4) / 4.
//
// Pure arithmetic with no DOM, so the worker and the tests share it.

export const WHISPER_SAMPLE_RATE = 16000;
export const N_FFT = 400;
export const HOP_LENGTH = 160;
/** Samples in one window: 30 seconds. */
export const WINDOW_SAMPLES = 480000;
/** Frames in one window's features. */
export const WINDOW_FRAMES = WINDOW_SAMPLES / HOP_LENGTH;
const N_BINS = N_FFT / 2 + 1;

/** Hz to mel on the Slaney scale (linear below 1 kHz, logarithmic above), as librosa's `htk=False`. */
export function hzToMel(hz: number): number {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logStep = Math.log(6.4) / 27;
  return hz >= minLogHz ? minLogMel + Math.log(hz / minLogHz) / logStep : hz / fSp;
}

/** The inverse of {@link hzToMel}. */
export function melToHz(mel: number): number {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logStep = Math.log(6.4) / 27;
  return mel >= minLogMel ? minLogHz * Math.exp(logStep * (mel - minLogMel)) : fSp * mel;
}

/**
 * The mel filter bank, `nMels` rows of `nFft / 2 + 1` weights each, row-major:
 * librosa.filters.mel(sr, n_fft, n_mels) with its defaults (fmin 0, fmax sr/2,
 * Slaney scale and norm).
 */
export function melFilterBank(nMels = 80, nFft = N_FFT, sampleRate = WHISPER_SAMPLE_RATE): Float32Array {
  const bins = nFft / 2 + 1;
  const fftFreqs = Array.from({ length: bins }, (_, i) => (i * sampleRate) / nFft);
  const minMel = hzToMel(0);
  const maxMel = hzToMel(sampleRate / 2);
  const melF = Array.from({ length: nMels + 2 }, (_, i) => melToHz(minMel + ((maxMel - minMel) * i) / (nMels + 1)));
  const weights = new Float32Array(nMels * bins);
  for (let m = 0; m < nMels; m++) {
    const lowerDiff = melF[m + 1] - melF[m];
    const upperDiff = melF[m + 2] - melF[m + 1];
    const norm = 2 / (melF[m + 2] - melF[m]);
    for (let b = 0; b < bins; b++) {
      const lower = (fftFreqs[b] - melF[m]) / lowerDiff;
      const upper = (melF[m + 2] - fftFreqs[b]) / upperDiff;
      weights[m * bins + b] = Math.max(0, Math.min(lower, upper)) * norm;
    }
  }
  return weights;
}

/** The prime factors of `n`, smallest first. */
export function factorize(n: number): number[] {
  const factors: number[] = [];
  let rest = n;
  for (let p = 2; p * p <= rest; p++) {
    while (rest % p === 0) {
      factors.push(p);
      rest /= p;
    }
  }
  if (rest > 1) factors.push(rest);
  return factors;
}

/**
 * A complex FFT of one fixed length with small prime factors (400 = 2^4 * 5^2),
 * by recursive mixed-radix decimation in time. `transform` writes the
 * spectrum of `inRe`/`inIm` into `outRe`/`outIm`.
 */
export function createFft(n: number) {
  const factors = factorize(n);
  const cos = new Float64Array(n);
  const sin = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n);
    sin[i] = Math.sin((-2 * Math.PI * i) / n);
  }
  const maxRadix = Math.max(1, ...factors);
  const tmpRe = new Float64Array(maxRadix);
  const tmpIm = new Float64Array(maxRadix);

  function step(
    inRe: ArrayLike<number>,
    inIm: ArrayLike<number>,
    inOff: number,
    stride: number,
    size: number,
    outRe: Float64Array,
    outIm: Float64Array,
    outOff: number,
    level: number
  ): void {
    if (size === 1) {
      outRe[outOff] = inRe[inOff];
      outIm[outOff] = inIm[inOff];
      return;
    }
    const p = factors[level];
    const m = size / p;
    for (let q = 0; q < p; q++) {
      step(inRe, inIm, inOff + q * stride, stride * p, m, outRe, outIm, outOff + q * m, level + 1);
    }
    // Combine the p sub-transforms: X[k + r m] = sum_q W_size^{q (k + r m)} Y_q[k].
    const twiddleStep = n / size;
    for (let k = 0; k < m; k++) {
      for (let q = 0; q < p; q++) {
        tmpRe[q] = outRe[outOff + q * m + k];
        tmpIm[q] = outIm[outOff + q * m + k];
      }
      for (let r = 0; r < p; r++) {
        const j = k + r * m;
        let sumRe = 0;
        let sumIm = 0;
        for (let q = 0; q < p; q++) {
          const t = ((q * j) % size) * twiddleStep;
          const wr = cos[t];
          const wi = sin[t];
          sumRe += tmpRe[q] * wr - tmpIm[q] * wi;
          sumIm += tmpRe[q] * wi + tmpIm[q] * wr;
        }
        outRe[outOff + j] = sumRe;
        outIm[outOff + j] = sumIm;
      }
    }
  }

  return {
    size: n,
    transform(inRe: ArrayLike<number>, inIm: ArrayLike<number>, outRe: Float64Array, outIm: Float64Array): void {
      step(inRe, inIm, 0, 1, n, outRe, outIm, 0, 0);
    },
  };
}

/**
 * The log-mel features of `samples[start, start + WINDOW_SAMPLES)`, zero-padded
 * past the end of `samples`: `nMels` rows of {@link WINDOW_FRAMES} values,
 * row-major, as the encoder's `input_features` wants them.
 */
export function logMelSpectrogram(
  samples: Float32Array,
  start: number,
  filters: Float32Array,
  nMels = 80
): Float32Array {
  // The window, zero-padded to 30 s and reflect-padded by N_FFT / 2 at each end.
  const pad = N_FFT / 2;
  const padded = new Float64Array(WINDOW_SAMPLES + 2 * pad);
  const available = Math.max(0, Math.min(WINDOW_SAMPLES, samples.length - start));
  for (let i = 0; i < available; i++) padded[pad + i] = samples[start + i];
  for (let i = 1; i <= pad; i++) {
    padded[pad - i] = padded[pad + i];
    padded[pad + WINDOW_SAMPLES - 1 + i] = padded[pad + WINDOW_SAMPLES - 1 - i];
  }

  const hann = new Float64Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);

  const fft = createFft(N_FFT);
  const frameRe = new Float64Array(N_FFT);
  const zeros = new Float64Array(N_FFT);
  const outRe = new Float64Array(N_FFT);
  const outIm = new Float64Array(N_FFT);
  const power = new Float64Array(N_BINS);
  const mel = new Float64Array(nMels * WINDOW_FRAMES);
  // Each filter is non-zero over one short run of bins: only that run is summed.
  const runs = Array.from({ length: nMels }, (_, m) => {
    let first = N_BINS;
    let last = -1;
    for (let b = 0; b < N_BINS; b++) {
      if (filters[m * N_BINS + b] !== 0) {
        if (first === N_BINS) first = b;
        last = b;
      }
    }
    return [first, last] as const;
  });
  let max = -Infinity;
  for (let f = 0; f < WINDOW_FRAMES; f++) {
    const offset = f * HOP_LENGTH;
    for (let i = 0; i < N_FFT; i++) frameRe[i] = padded[offset + i] * hann[i];
    fft.transform(frameRe, zeros, outRe, outIm);
    for (let b = 0; b < N_BINS; b++) power[b] = outRe[b] * outRe[b] + outIm[b] * outIm[b];
    for (let m = 0; m < nMels; m++) {
      let sum = 0;
      const row = m * N_BINS;
      const [first, last] = runs[m];
      for (let b = first; b <= last; b++) sum += filters[row + b] * power[b];
      const value = Math.log10(Math.max(sum, 1e-10));
      mel[m * WINDOW_FRAMES + f] = value;
      if (value > max) max = value;
    }
  }
  const out = new Float32Array(nMels * WINDOW_FRAMES);
  const floor = max - 8;
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(mel[i], floor) + 4) / 4;
  return out;
}
