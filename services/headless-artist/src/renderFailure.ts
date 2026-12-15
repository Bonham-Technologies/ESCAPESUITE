import type { RenderMeta, RenderOutcome } from './types'

/**
 * The bundle's `ExportError.code` for an output size the H.264 encoder refuses in a browser
 * that encodes H.264 at 1280x720 (ESCSUITE-237): 64x8, 2x2, 3840x2 — sizes the job spec is
 * free to ask for, and that will be refused identically every time it is retried.
 */
export const OUTPUT_SIZE_UNSUPPORTED = 'OUTPUT_SIZE_UNSUPPORTED'

/**
 * The bundle's `ExportError.code` for an mp4 job whose sources carry an audio track, in a Chromium with
 * no AAC encoder (ESCSUITE-312) — Linux Chromium, the reference image's. Retrying on the same
 * image fails identically: the job has to render webm, or set `options.allowSilentMp4`.
 */
export const AUDIO_CODEC_UNAVAILABLE = 'AUDIO_CODEC_UNAVAILABLE'

/**
 * The bundle's `ExportError.code` for a source whose seeks never complete in this browser
 * (ESCSUITE-305) — a WebM with no Cues index, in an engine that cannot seek one. Every frame
 * would be black; retrying on the same engine fails identically. Chromium, the reference
 * image's engine, seeks such a file, so the kit should not meet it there.
 */
export const SOURCE_NOT_SEEKABLE = 'SOURCE_NOT_SEEKABLE'

/**
 * The bundle's `ExportError.code` for a clip whose source has no bytes in the page's storage
 * (ESCSUITE-330) — in the editor, another tab's Clear All deleted them. The kit's loaders refuse a
 * clip naming a source the job does not carry before Chromium launches, and every source the job
 * carries is seeded, so a job should not meet this; if one does, retrying it fails identically.
 */
export const SOURCE_MISSING = 'SOURCE_MISSING'

/**
 * The bundle's `ExportError.code` for an `options.fitUnderBytes` target the output size cannot
 * meet even at the lowest bitrate the encoder keeps a picture at (ESCSUITE-609). Refused before
 * any work; the job has to ask for a lower resolution, a larger size or a shorter section.
 */
export const TARGET_SIZE_UNREACHABLE = 'TARGET_SIZE_UNREACHABLE'

/**
 * The bundle's `ExportError.code` for a render that passed its `options.fitUnderBytes` target
 * anyway, stopped with nothing written (ESCSUITE-609). Permanent only because the reference
 * image encodes in software: the same job on the same encoder writes the same bytes, so a retry
 * fails identically. That reasoning does not hold under `HEADLESS_GPU=true`, where a hardware
 * encoder's rate control may land differently on a retry; it is still classed permanent there,
 * and the README says so.
 */
export const TARGET_SIZE_EXCEEDED = 'TARGET_SIZE_EXCEEDED'

/** Every code that names a failure of the job's input rather than of this run. */
const PERMANENT_CODES: ReadonlySet<string> = new Set([
  OUTPUT_SIZE_UNSUPPORTED,
  AUDIO_CODEC_UNAVAILABLE,
  SOURCE_NOT_SEEKABLE,
  SOURCE_MISSING,
  TARGET_SIZE_UNREACHABLE,
  TARGET_SIZE_EXCEEDED,
])

/**
 * What the in-page render hands back across the Playwright evaluate boundary. Playwright
 * carries a rejected in-page error's message across and nothing else — not its `code` — so a
 * coded failure is returned as data instead, and turned back into an error on this side.
 */
export type PageRenderResult =
  | { meta: RenderMeta }
  | { failure: { message: string; code: string } }

/** A render failure the bundle reported with a machine-readable cause. */
export class CodedRenderError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message)
    this.name = 'CodedRenderError'
  }
}

/** The meta of a render that finished, or the coded failure the page reported, thrown. */
export function unwrapPageRender(result: PageRenderResult): RenderMeta {
  if ('failure' in result) throw new CodedRenderError(result.failure.message, result.failure.code)
  return result.meta
}

/**
 * Whether a failed job failed because of its input — retrying it identically will fail
 * identically — rather than because of this run. The CLI exits 2 for one, as it does for a
 * job-spec error, and `serve` answers 400; every other failure stays exit 1 / a 200 `ok: false`.
 */
export function isPermanentFailure(outcome: RenderOutcome): boolean {
  return outcome.code !== undefined && PERMANENT_CODES.has(outcome.code)
}
