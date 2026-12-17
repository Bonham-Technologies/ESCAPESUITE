/**
 * Long-form transcription over 30-second windows (ESCSUITE-607).
 *
 * The seek loop follows OpenAI Whisper's `transcribe()`: each window is
 * decoded with timestamps; consecutive timestamp pairs close segments; the
 * next window starts at the last closing timestamp, or after the whole window
 * when the text ran to its end. Unlike OpenAI's default, no window is
 * conditioned on the previous window's text (a hallucination can't carry
 * forward), and there is no temperature fallback: decoding is greedy.
 *
 * Pure: the encoder and decoder come in as `encode`, so this runs under test
 * with a fake model.
 */

import { HOP_LENGTH, WHISPER_SAMPLE_RATE, WINDOW_FRAMES, logMelSpectrogram } from './whisperFeatures';
import {
  TIMESTAMP_SECONDS,
  decodeWindow,
  windowPrompt,
  type DecoderSteps,
  type WhisperTokenIds,
} from './whisperDecode';

/** One recognised stretch of speech, in seconds from the start of the audio. */
export interface TimedSegment {
  start: number;
  end: number;
  text: string;
}

/** A window is skipped as silence when <|nospeech|> is above this... */
export const NO_SPEECH_THRESHOLD = 0.6;
/** ...and the decoded text's mean log-probability is at or below this (OpenAI's defaults). */
export const LOG_PROB_THRESHOLD = -1;

/** Mel frames per decoder position: a timestamp step (20 ms) is two 10 ms frames. */
const FRAMES_PER_TIMESTAMP = Math.round(TIMESTAMP_SECONDS * (WHISPER_SAMPLE_RATE / HOP_LENGTH));

export interface LongFormOptions {
  /** 16 kHz mono samples. */
  samples: Float32Array;
  /** Mel filters, row-major [nMels × (N_FFT/2+1)]. */
  filters: Float32Array;
  nMels: number;
  ids: WhisperTokenIds;
  languageId: number;
  /** Text for a run of tokens; special and timestamp ids are skipped. */
  detokenize(tokens: readonly number[]): string;
  /** Run the encoder over one window's log-mel and return decoder steps over its output. */
  encode(features: Float32Array): Promise<DecoderSteps>;
  /** Seconds of audio covered so far, after each window. */
  onProgress?(doneSeconds: number, totalSeconds: number): void;
  /** Each segment as soon as its window is decoded. */
  onSegment?(segment: TimedSegment): void;
  /** Awaited between decoder steps and windows (a macrotask yield in the worker). */
  beforeStep?: () => Promise<void>;
  /** True stops after the current step; the segments closed so far are kept. */
  shouldStop?: () => boolean;
}

export interface LongFormResult {
  segments: TimedSegment[];
  /** True when `shouldStop` ended the run before the end of the audio. */
  stopped: boolean;
}

/** How a window's tokens become segments, and where the next window starts. */
export interface WindowSegments {
  /** Each slice opens and closes with a timestamp when `paired`; otherwise it is the whole window. */
  slices: number[][];
  paired: boolean;
  /** Mel frames to advance; null means the whole window. */
  seekFrames: number | null;
}

/**
 * Split a window's tokens into segments at consecutive timestamp pairs.
 * `complete` is false for a window Stop cut short: its open tail is dropped.
 */
export function segmentsOfWindow(tokens: readonly number[], ids: WhisperTokenIds, complete: boolean): WindowSegments {
  const isTs = (t: number) => t >= ids.timestampBegin;
  const n = tokens.length;
  const singleEnding = n >= 2 && !isTs(tokens[n - 2]) && isTs(tokens[n - 1]);
  const cuts: number[] = [];
  for (let i = 1; i < n; i++) if (isTs(tokens[i - 1]) && isTs(tokens[i])) cuts.push(i);

  if (cuts.length > 0) {
    const closesAtEnd = singleEnding && complete;
    if (closesAtEnd) cuts.push(n);
    const slices: number[][] = [];
    let last = 0;
    for (const cut of cuts) {
      slices.push(tokens.slice(last, cut));
      last = cut;
    }
    const seekFrames = closesAtEnd ? null : (tokens[last - 1] - ids.timestampBegin) * FRAMES_PER_TIMESTAMP;
    return { slices, paired: true, seekFrames };
  }
  return { slices: complete && n > 0 ? [tokens.slice()] : [], paired: false, seekFrames: null };
}

/** Transcribe `samples` window by window. */
export async function transcribeLongForm(options: LongFormOptions): Promise<LongFormResult> {
  const { samples, ids } = options;
  const totalSeconds = samples.length / WHISPER_SAMPLE_RATE;
  const contentFrames = Math.ceil(samples.length / HOP_LENGTH);
  const segments: TimedSegment[] = [];
  let seek = 0;

  const emit = (start: number, end: number, tokens: readonly number[]) => {
    const text = options.detokenize(tokens).trim();
    const s = Math.min(start, totalSeconds);
    const e = Math.min(Math.max(end, s), totalSeconds);
    if (!text) return;
    const segment = { start: s, end: e, text };
    segments.push(segment);
    options.onSegment?.(segment);
  };

  while (seek < contentFrames) {
    await options.beforeStep?.();
    if (options.shouldStop?.()) return { segments, stopped: true };

    const offset = (seek * HOP_LENGTH) / WHISPER_SAMPLE_RATE;
    const windowFrames = Math.min(WINDOW_FRAMES, contentFrames - seek);
    const features = logMelSpectrogram(samples, seek * HOP_LENGTH, options.filters, options.nMels);
    const steps = await options.encode(features);
    const result = await decodeWindow(steps, windowPrompt(ids, options.languageId), ids, {
      beforeStep: options.beforeStep,
      shouldStop: options.shouldStop,
    });

    const silent = result.noSpeechProb > NO_SPEECH_THRESHOLD && result.avgLogProb <= LOG_PROB_THRESHOLD;
    if (silent && !result.stopped) {
      seek += windowFrames;
      options.onProgress?.(Math.min(totalSeconds, (seek * HOP_LENGTH) / WHISPER_SAMPLE_RATE), totalSeconds);
      continue;
    }

    const { slices, paired, seekFrames } = segmentsOfWindow(result.tokens, ids, !result.stopped);
    const seconds = (t: number) => (t - ids.timestampBegin) * TIMESTAMP_SECONDS;
    for (const slice of slices) {
      if (paired) {
        emit(offset + seconds(slice[0]), offset + seconds(slice[slice.length - 1]), slice);
      } else {
        // No closed pair: the segment runs to the window's last timestamp, or to its end.
        const timestamps = slice.filter((t) => t >= ids.timestampBegin);
        const lastTs = timestamps.length > 0 ? seconds(timestamps[timestamps.length - 1]) : 0;
        emit(offset, offset + (lastTs > 0 ? lastTs : (windowFrames * HOP_LENGTH) / WHISPER_SAMPLE_RATE), slice);
      }
    }
    if (result.stopped) return { segments, stopped: true };

    // A window that closes at its own start would never advance: move past it.
    seek += seekFrames !== null && seekFrames > 0 ? Math.min(seekFrames, windowFrames) : windowFrames;
    options.onProgress?.(Math.min(totalSeconds, (seek * HOP_LENGTH) / WHISPER_SAMPLE_RATE), totalSeconds);
  }
  return { segments, stopped: false };
}
