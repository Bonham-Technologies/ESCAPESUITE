// Fit an export under a file size, and say how big it will be (ESCSUITE-609).
//
// The export dialog's estimate and "Fit under" choice, the two video exporters
// and the headless render all read this one module, so the size the dialog
// shows and the bitrates the encoder is configured with come from the same
// arithmetic. GIF is not here: its size comes from its palette, and it keeps
// its own estimate (`estimateGifBytes`).
import type { StreamTargetChunk } from 'mediabunny';
import type { ExportOptions } from '../store/types';
import type { ExportSink } from './saveFile';
import {
  EXPORT_AUDIO_SAMPLE_RATE,
  ExportError,
  VIDEO_EXPORT_FRAME_RATE,
  getQualitySettings,
  type ExportLogEntry,
} from './exportTypes';

/** The two formats a size can be fitted for. */
export type FitFormat = 'webm' | 'mp4';

/**
 * A megabyte, as the targets count it: a million bytes, not 2^20. "Under 10 MB"
 * then also fits a limit that counts 10 MiB.
 */
export const BYTES_PER_MB = 1_000_000;

/** The dialog's ready-made targets, in MB. */
export const FIT_UNDER_MB_CHOICES = [10, 25, 100] as const;

/** The smallest and largest target accepted, in bytes: 0.1 MB and 4000 MB. */
export const MIN_FIT_UNDER_BYTES = 100_000;
export const MAX_FIT_UNDER_BYTES = 4_000_000_000;

/**
 * A target as a whole number of bytes inside the accepted range, or `undefined`
 * (no target) for anything else: a setting saved before ESCSUITE-609, a stale
 * one, or a hand-built job spec the parser did not see.
 */
export function fitUnderBytesOrOff(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_FIT_UNDER_BYTES &&
    value <= MAX_FIT_UNDER_BYTES
    ? value
    : undefined;
}

/** `8.5 MB`, `10 MB`: a size in the targets' own unit, one decimal at most. */
export function formatMegabytes(bytes: number): string {
  const mb = Math.round((bytes / BYTES_PER_MB) * 10) / 10;
  return `${Number.isInteger(mb) ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}

/**
 * The share of a target the bitrates aim at. The rest absorbs what the rate
 * control and the container model do not predict exactly: a constant-bitrate
 * encoder landed 0–7% over its rate on a 5 s clip (Chromium and Firefox,
 * 2026-12-15).
 */
export const FIT_BUDGET_SHARE = 0.92;

/** The most a target ever spends on video: the High preset's rate. */
export const FIT_MAX_VIDEO_BITRATE = getQualitySettings('high').videoBitrate;

/**
 * The audio rates a target picks from, highest first. AAC stops at 96 kbps,
 * the lowest rate Windows' encoder takes; Opus goes on down to 64 kbps.
 */
export const FIT_AUDIO_BITRATES: Record<FitFormat, readonly number[]> = {
  mp4: [128_000, 96_000],
  webm: [128_000, 96_000, 64_000],
};

/**
 * The fewest bits per pixel per frame a target may leave the video. Below this
 * the encoders stop following the rate: Chromium's H.264 encoder (OpenH264)
 * came out at 1.5–2.7× its rate at 0.03 bits per pixel on a moving test
 * pattern, and on target at 0.05–0.06; VP9 held to about 0.02 (measured
 * 2026-12-15). A target that leaves less is refused up front rather than
 * encoded and stopped at the cap.
 */
export const MIN_BITS_PER_PIXEL: Record<FitFormat, number> = { mp4: 0.06, webm: 0.035 };

/** The lowest video bitrate a target may derive at this output size. */
export function videoBitrateFloor(format: FitFormat, width: number, height: number): number {
  return Math.ceil(width * height * VIDEO_EXPORT_FRAME_RATE * MIN_BITS_PER_PIXEL[format]);
}

/**
 * The packet count `fastStart: 'reserve'` sizes an MP4's moov from, for a track
 * expected to carry `expected` packets: a third more, as Mediabunny's own
 * guidance asks when the count is not exact (an encoder's priming packets, the
 * last partial one), plus a floor for a very short export. A finalize with more
 * packets than this throws. `exportMP4.ts` reserves with it, and the size model
 * below counts what that reservation costs.
 */
export function reservedPacketCount(expected: number): number {
  return Math.ceil(expected * 4 / 3) + 64;
}

/** Samples in one AAC-LC packet. */
export const AAC_FRAMES_PER_PACKET = 1024;

/** Seconds in one Opus packet, as WebCodecs' Opus encoder writes them. */
const OPUS_PACKET_SECONDS = 0.02;

/**
 * Bytes the container adds, measured against Mediabunny 1.66 with synthetic
 * packets (`fitSize.test.ts` re-measures it): an MP4's moov is reserved up
 * front at about 35 bytes per reserved video packet and 45 per reserved audio
 * packet — 2.5 MB for ten minutes with sound, which no target can ignore; a
 * WebM's block and cluster headers are about 10 bytes a frame and 8 an Opus
 * packet. Each model errs a little high.
 */
export function containerOverheadBytes(format: FitFormat, seconds: number, hasAudio: boolean): number {
  const frames = encodedFrames(seconds);
  if (format === 'mp4') {
    const audioPackets = Math.ceil(audioSamples(seconds) / AAC_FRAMES_PER_PACKET);
    return 5_000 + 35 * reservedPacketCount(frames) + (hasAudio ? 45 * reservedPacketCount(audioPackets) : 0);
  }
  return 2_000 + 10 * frames + (hasAudio ? 8 * Math.ceil(seconds / OPUS_PACKET_SECONDS) : 0);
}

/** The frames a video export encodes for this many seconds: whole frames, rounded up. */
export function encodedFrames(seconds: number): number {
  return Math.ceil(seconds * VIDEO_EXPORT_FRAME_RATE);
}

function audioSamples(seconds: number): number {
  return Math.round(seconds * EXPORT_AUDIO_SAMPLE_RATE);
}

/** What the size of a video export depends on. */
export interface ExportSizeInput {
  format: FitFormat;
  /** The length that will be encoded: the section's, or the whole timeline's. */
  seconds: number;
  /** The output size. */
  width: number;
  height: number;
  /**
   * Whether the file will carry sound: the project has something that could
   * sound (`projectHasAudio`) and this browser can encode the format's audio.
   */
  hasAudio: boolean;
}

/** The bitrates an export encodes at. */
export interface ExportBitrates {
  videoBitrate: number;
  audioBitrate: number;
}

/**
 * The size an export at these bitrates is expected to come out at: each
 * stream's rate over its length, plus the container. An encoder in variable
 * bitrate mode spends less on simple footage (slides, screen recordings), so
 * without a target the file is often smaller than this.
 */
export function estimateExportBytes(input: ExportSizeInput, bitrates: ExportBitrates): number {
  const videoSeconds = encodedFrames(input.seconds) / VIDEO_EXPORT_FRAME_RATE;
  const video = (bitrates.videoBitrate * videoSeconds) / 8;
  const audio = input.hasAudio ? (bitrates.audioBitrate * input.seconds) / 8 : 0;
  return Math.ceil(video + audio + containerOverheadBytes(input.format, input.seconds, input.hasAudio));
}

/** A target that fits: the bitrates it derives, and the size they are expected to give. */
export interface FitPlan extends ExportBitrates {
  fits: true;
  estimatedBytes: number;
}

/** A target that does not: the smallest one that would fit at this size. */
export interface FitRefusal {
  fits: false;
  minimumBytes: number;
}

/**
 * The bitrates that fit an export under `targetBytes`, or the refusal.
 *
 * The budget is {@link FIT_BUDGET_SHARE} of the target less the container.
 * Audio takes the highest rate that still leaves the video half as much again
 * as its floor, or the lowest rate; video takes the rest, at most
 * {@link FIT_MAX_VIDEO_BITRATE}, and at least its floor or the target does not
 * fit.
 */
export function fitUnder(targetBytes: number, input: ExportSizeInput): FitPlan | FitRefusal {
  const videoSeconds = encodedFrames(input.seconds) / VIDEO_EXPORT_FRAME_RATE;
  const overhead = containerOverheadBytes(input.format, input.seconds, input.hasAudio);
  const floor = videoBitrateFloor(input.format, input.width, input.height);
  const audioRates = FIT_AUDIO_BITRATES[input.format];
  const lowestAudio = audioRates[audioRates.length - 1];
  const budgetBits = (targetBytes * FIT_BUDGET_SHARE - overhead) * 8;
  const videoRateWith = (audioBitrate: number) =>
    Math.floor((budgetBits - (input.hasAudio ? audioBitrate * input.seconds : 0)) / videoSeconds);

  const audioBitrate = audioRates.find((rate) => videoRateWith(rate) >= floor * 1.5) ?? lowestAudio;
  const available = videoRateWith(audioBitrate);
  if (!(available >= floor)) {
    const neededBits = floor * videoSeconds + (input.hasAudio ? lowestAudio * input.seconds : 0);
    return { fits: false, minimumBytes: Math.ceil((neededBits / 8 + overhead) / FIT_BUDGET_SHARE) };
  }
  const bitrates = { videoBitrate: Math.min(available, FIT_MAX_VIDEO_BITRATE), audioBitrate };
  return { fits: true, ...bitrates, estimatedBytes: estimateExportBytes(input, bitrates) };
}

/**
 * The bitrates an export encodes at: the Quality preset's, exactly as before
 * ESCSUITE-609, when it has no target; the target's when it has one; or the
 * target's refusal.
 */
export function exportBitrates(
  options: Pick<ExportOptions, 'quality' | 'fitUnderBytes'>,
  input: ExportSizeInput
): (ExportBitrates & { estimatedBytes: number; fitted: boolean }) | FitRefusal {
  if (options.fitUnderBytes === undefined) {
    const bitrates = getQualitySettings(options.quality);
    return { ...bitrates, estimatedBytes: estimateExportBytes(input, bitrates), fitted: false };
  }
  const plan = fitUnder(options.fitUnderBytes, input);
  if (!plan.fits) return plan;
  return { videoBitrate: plan.videoBitrate, audioBitrate: plan.audioBitrate, estimatedBytes: plan.estimatedBytes, fitted: true };
}

/** One resolution the dialog could offer instead, with its output size. */
export interface ResolutionCandidate<P extends string = string> {
  preset: P;
  width: number;
  height: number;
}

/**
 * The largest of `candidates` smaller than the current output that the target
 * fits at, or `null`. Only smaller ones: a preset at or above the current size
 * (a 720p project's 1080p, or its own 720p when the choice is "project") can
 * never be the way out.
 */
export function largestResolutionThatFits<P extends string>(
  targetBytes: number,
  input: ExportSizeInput,
  candidates: readonly ResolutionCandidate<P>[]
): ResolutionCandidate<P> | null {
  const pixels = input.width * input.height;
  const smaller = candidates
    .filter((c) => c.width * c.height < pixels)
    .sort((a, b) => b.width * b.height - a.width * a.height);
  return smaller.find((c) => fitUnder(targetBytes, { ...input, width: c.width, height: c.height }).fits) ?? null;
}

/**
 * Why a target cannot be met at this size, in the words the dialog shows and
 * the refusal below begins with.
 */
export function targetSizeUnreachableReason(
  targetBytes: number,
  refusal: FitRefusal,
  width: number,
  height: number
): string {
  return (
    `${formatMegabytes(targetBytes)} is too small for this export at ${width}×${height}: ` +
    // Rounded up, so the size it names is one that fits.
    `it needs at least ${formatMegabytes(Math.ceil(refusal.minimumBytes / 100_000) * 100_000)}.`
  );
}

/**
 * The refusal of a target the export cannot fit at its size, before any work
 * (`TARGET_SIZE_UNREACHABLE`).
 */
export function targetSizeUnreachableError(
  targetBytes: number,
  refusal: FitRefusal,
  width: number,
  height: number,
  exportLog: ExportLogEntry[]
): ExportError {
  const message =
    `${targetSizeUnreachableReason(targetBytes, refusal, width, height)} ` +
    'Choose a lower resolution, a larger size or a shorter section.';
  exportLog.push({ phase: 'error', detail: message, timestamp: performance.now() });
  return new ExportError(message, exportLog, undefined, undefined, 'TARGET_SIZE_UNREACHABLE');
}

/**
 * The failure of an export whose encoder wrote past its target anyway
 * (`TARGET_SIZE_EXCEEDED`). The exporter throws it before committing anything,
 * so nothing is saved.
 */
export function targetSizeExceededError(
  targetBytes: number,
  frameIndex: number,
  totalFrames: number,
  exportLog: ExportLogEntry[]
): ExportError {
  const message =
    `The export passed ${formatMegabytes(targetBytes)} at frame ${frameIndex} of ${totalFrames}, so it was stopped ` +
    'and nothing was saved. Choose a lower resolution or a larger size.';
  exportLog.push({ phase: 'error', detail: message, timestamp: performance.now() });
  return new ExportError(message, exportLog, frameIndex, totalFrames, 'TARGET_SIZE_EXCEEDED');
}

/** A sink that counts how far into the file the muxer has written. */
export interface CappedSink extends ExportSink {
  /** The end of the furthest write so far: the file's size, rewrites included. */
  bytesWritten: () => number;
  /** Whether that is past the target. */
  exceeded: () => boolean;
}

/**
 * Wrap a sink so its writes are counted against `maxBytes`. It never refuses a
 * write itself: a refusal there would come back out of Mediabunny as an
 * uncoded error. The exporter reads {@link CappedSink.exceeded} in its own
 * frame loop and after `finalize()`, and throws {@link targetSizeExceededError}
 * there, before `finish()` commits anything.
 */
export function capSink(sink: ExportSink, maxBytes: number): CappedSink {
  let end = 0;
  const writer = sink.writable.getWriter();
  return {
    writable: new WritableStream<StreamTargetChunk>({
      write(chunk) {
        end = Math.max(end, chunk.position + chunk.data.byteLength);
        return writer.write(chunk);
      },
      close: () => writer.close(),
      abort: (reason) => writer.abort(reason),
    }),
    finish: (type) => sink.finish(type),
    bytesWritten: () => end,
    exceeded: () => end > maxBytes,
  };
}
