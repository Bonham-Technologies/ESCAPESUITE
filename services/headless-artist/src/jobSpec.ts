import { probeVolumeDir, validateCommandConfig, validateVolumeConfig, validateWebhookConfig } from './sinks'
import { probeS3Sdk, validateS3Config } from './s3'
import type { JobSpec } from './types'

const JOB_ID_RE = /^[A-Za-z0-9._-]{1,128}$/
const FORMATS = ['mp4', 'webm', 'gif']
const QUALITIES = ['low', 'medium', 'high']
const RESOLUTIONS = ['project', '1080p', '720p', '480p', '360p']
const SINKS = ['volume', 's3', 'webhook', 'command']
/** GIF only. The three rates ESCAPEARTIST's own export offers (ESCSUITE-34). */
const GIF_FPS = [10, 15, 20]
/**
 * MP4 and WebM only. The three integrated loudnesses (LUFS) ESCAPEARTIST's own export can
 * normalise to (ESCSUITE-292): streaming, podcast/mobile, broadcast.
 */
const LOUDNESS_TARGETS = [-14, -16, -23]

/** Every key `parseJobSpec` reads; anything else is a typo worth warning about. */
const TOP_LEVEL_KEYS = ['jobId', 'input', 'options', 'output']
const OPTIONS_KEYS = [
  'format',
  'quality',
  'resolution',
  'timeRange',
  'fps',
  'loudnessTarget',
  'allowSilentMp4',
  'fitUnderBytes',
]
/**
 * MP4 and WebM only (ESCSUITE-609): the file-size target's accepted range in bytes, the one
 * ESCAPEARTIST's export dialog accepts (0.1 MB to 4000 MB, 1 MB = 1,000,000 bytes).
 */
const MIN_FIT_UNDER_BYTES = 100_000
const MAX_FIT_UNDER_BYTES = 4_000_000_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseInput(value: unknown): JobSpec['input'] {
  if (!isRecord(value)) {
    throw new Error('input must be an object with exactly one of "bundle" or "manifest"')
  }

  const hasBundle = value.bundle !== undefined
  const hasManifest = value.manifest !== undefined
  if (hasBundle === hasManifest) {
    throw new Error('input must have exactly one of "bundle" or "manifest"')
  }

  if (hasBundle) {
    const bundle = value.bundle
    if (!isRecord(bundle) || typeof bundle.path !== 'string' || bundle.path.length === 0) {
      throw new Error('input.bundle.path must be a non-empty string')
    }
    return { bundle: { path: bundle.path } }
  }

  const manifest = value.manifest
  if (!isRecord(manifest) || typeof manifest.path !== 'string' || manifest.path.length === 0) {
    throw new Error('input.manifest.path must be a non-empty string')
  }
  return { manifest: { path: manifest.path } }
}

function parseOptions(value: unknown): JobSpec['options'] {
  if (!isRecord(value)) {
    throw new Error('options must be an object')
  }

  const format = value.format
  if (typeof format !== 'string' || !FORMATS.includes(format)) {
    throw new Error('options.format must be one of "mp4", "webm", or "gif"')
  }

  const quality = value.quality === undefined ? 'high' : value.quality
  if (typeof quality !== 'string' || !QUALITIES.includes(quality)) {
    throw new Error('options.quality must be one of "low", "medium", or "high"')
  }

  const options: JobSpec['options'] = {
    format: format as JobSpec['options']['format'],
    quality: quality as JobSpec['options']['quality'],
  }

  // All five heights are accepted for every format. `getResolution` answers each
  // of them whatever is being encoded, and an MP4 at 640x360 is a legitimate — if
  // unusual — thing to ask a render farm for; ESCAPEARTIST's own export dialog
  // offers 360p for GIF alone, which is a choice about what to offer rather than
  // about what works. A validator's job is to refuse what cannot work.
  if (value.resolution !== undefined) {
    if (typeof value.resolution !== 'string' || !RESOLUTIONS.includes(value.resolution)) {
      throw new Error(
        'options.resolution must be one of "project", "1080p", "720p", "480p", or "360p"',
      )
    }
    options.resolution = value.resolution as NonNullable<JobSpec['options']['resolution']>
  }

  // GIF only, and said rather than ignored: a `format: "mp4", fps: 20` job is a
  // caller who misunderstood something, and rendering at 30 fps anyway is
  // exactly the quiet-wrong-output failure `collectUnknownKeys` exists to stop —
  // for a field that is known but inapplicable rather than misspelled. The format
  // check above has already run, so `format` is one of the three here.
  if (value.fps !== undefined) {
    if (format !== 'gif') {
      throw new Error('options.fps applies to "gif" only')
    }
    if (typeof value.fps !== 'number' || !GIF_FPS.includes(value.fps)) {
      throw new Error('options.fps must be one of 10, 15, or 20')
    }
    options.fps = value.fps as NonNullable<JobSpec['options']['fps']>
  }

  // Video formats only, and refused on a GIF for the same reason `fps` is refused on a video
  // job: a GIF has no sound, so a target there is a caller who misunderstood something
  // (ESCSUITE-292). Absent means off: the mix is still measured, and the manifest says so.
  if (value.loudnessTarget !== undefined) {
    if (format === 'gif') {
      throw new Error('options.loudnessTarget applies to "mp4" and "webm" only')
    }
    if (typeof value.loudnessTarget !== 'number' || !LOUDNESS_TARGETS.includes(value.loudnessTarget)) {
      throw new Error('options.loudnessTarget must be one of -14, -16, or -23')
    }
    options.loudnessTarget = value.loudnessTarget as NonNullable<JobSpec['options']['loudnessTarget']>
  }

  // A size the file must land at or under, in bytes (ESCSUITE-609). The bitrates are derived
  // from it and the length, in place of `quality`'s; a target the output size cannot meet is
  // refused before any work (TARGET_SIZE_UNREACHABLE), and a render that passes it anyway is
  // stopped with nothing written (TARGET_SIZE_EXCEEDED). Refused on a GIF, as `loudnessTarget`
  // is: GIF has no bitrate to derive. Absent means no target, exactly as before.
  if (value.fitUnderBytes !== undefined) {
    if (format === 'gif') {
      throw new Error('options.fitUnderBytes applies to "mp4" and "webm" only')
    }
    const target = value.fitUnderBytes
    if (
      typeof target !== 'number' ||
      !Number.isInteger(target) ||
      target < MIN_FIT_UNDER_BYTES ||
      target > MAX_FIT_UNDER_BYTES
    ) {
      throw new Error('options.fitUnderBytes must be a whole number of bytes from 100000 to 4000000000')
    }
    options.fitUnderBytes = target
  }

  // Render an mp4 whose sources carry an audio track as the picture alone where this Chromium
  // has no AAC encoder, instead of having the job refused with AUDIO_CODEC_UNAVAILABLE
  // (ESCSUITE-312). Accepted on any format and ignored on webm and gif, the way `quality` is
  // accepted on a gif job: a spec that sets it for every format is doing nothing wrong.
  if (value.allowSilentMp4 !== undefined) {
    if (typeof value.allowSilentMp4 !== 'boolean') {
      throw new Error('options.allowSilentMp4 must be a boolean')
    }
    options.allowSilentMp4 = value.allowSilentMp4
  }

  if (value.timeRange !== undefined) {
    const timeRange = value.timeRange
    if (
      !isRecord(timeRange) ||
      typeof timeRange.start !== 'number' ||
      typeof timeRange.end !== 'number' ||
      !Number.isFinite(timeRange.start) ||
      !Number.isFinite(timeRange.end)
    ) {
      throw new Error('options.timeRange must be an object with finite numeric "start" and "end"')
    }
    // `typeof x === 'number'` alone lets NaN and Infinity through — both fail
    // `start < end` differently (NaN fails every comparison, Infinity passes
    // most of them) and neither is a timestamp the render engine can act on,
    // so both are refused above before either bound is inspected further.
    if (timeRange.start < 0) {
      throw new Error('options.timeRange.start must be >= 0')
    }
    if (!(timeRange.start < timeRange.end)) {
      throw new Error('options.timeRange.start must be less than options.timeRange.end')
    }
    options.timeRange = { start: timeRange.start, end: timeRange.end }
  }

  return options
}

/**
 * Validates `output.config` against the shape its own sink requires -- the same checks
 * `getSink` applies before building the sink, run here too so a config that could never work
 * (no `config.dir`, an s3 prefix naming no bucket, ...) is refused while the spec is being
 * parsed, before any render (ESCSUITE-192 / hunt-j J-4), rather than discovered only after one.
 * Called for its validation side effect alone -- `parseOutput` keeps the caller's own `config`
 * object, not whatever defaults a sink's validator fills in.
 */
export function validateSinkConfig(sink: JobSpec['output']['sink'], config: Record<string, unknown>): void {
  switch (sink) {
    case 'volume':
      validateVolumeConfig(config)
      break
    case 'command':
      validateCommandConfig(config)
      break
    case 'webhook':
      validateWebhookConfig(config)
      break
    case 's3':
      validateS3Config(config)
      break
  }
}

/**
 * The sink-config checks that cannot run inside `parseJobSpec` itself because they touch the
 * world: for `s3`, whether the optional `@aws-sdk/client-s3` dependency can even be loaded (a
 * dynamic import); for `volume`, whether the directory can be written by this process
 * (ESCSUITE-236). A caller awaits it right after `parseJobSpec` -- still before any render --
 * rather than having it folded into parsing. A no-op for `webhook` and `command`.
 */
export async function ensureSinkReady(output: JobSpec['output']): Promise<void> {
  if (output.sink === 's3') {
    await probeS3Sdk()
  } else if (output.sink === 'volume') {
    await probeVolumeDir(output.config.dir as string)
  }
}

function parseOutput(value: unknown): JobSpec['output'] {
  if (!isRecord(value)) {
    throw new Error('output must be an object')
  }

  const sink = value.sink
  if (typeof sink !== 'string' || !SINKS.includes(sink)) {
    throw new Error('output.sink must be one of "volume", "s3", "webhook", or "command"')
  }

  const config = value.config
  if (!isRecord(config)) {
    throw new Error('output.config must be an object')
  }

  validateSinkConfig(sink as JobSpec['output']['sink'], config)

  return { sink: sink as JobSpec['output']['sink'], config }
}

/**
 * Dotted paths of fields this parser does not read — `qualitiy`, `options.resoluton` and
 * friends. A misspelled optional field is otherwise invisible: the job renders happily,
 * silently ignoring what the caller asked for. Kept separate from `parseJobSpec` so it stays
 * a warning (never a rejection) and so every entry point — the CLI today, HTTP later — can
 * surface it in whatever way suits it. Only the two levels the parser itself understands are
 * walked; `output.config` is the sink's own vocabulary, not this parser's.
 */
export function collectUnknownKeys(json: unknown): string[] {
  if (!isRecord(json)) return []

  const unknown = Object.keys(json).filter((key) => !TOP_LEVEL_KEYS.includes(key))

  if (isRecord(json.options)) {
    for (const key of Object.keys(json.options)) {
      if (!OPTIONS_KEYS.includes(key)) unknown.push(`options.${key}`)
    }
  }

  return unknown
}

export function parseJobSpec(json: unknown): JobSpec {
  if (!isRecord(json)) {
    throw new Error('job spec must be an object')
  }

  const jobId = json.jobId
  if (typeof jobId !== 'string' || !JOB_ID_RE.test(jobId)) {
    throw new Error('jobId must be a non-empty string matching /^[A-Za-z0-9._-]{1,128}$/')
  }
  // The regex allows dots, so these two slip through — and the job id becomes a directory
  // name, where "." and ".." would point the runner at its own work dir or the parent of it.
  if (jobId === '.' || jobId === '..') {
    throw new Error('jobId must not be "." or ".."; it is used as a directory name')
  }

  return {
    jobId,
    input: parseInput(json.input),
    options: parseOptions(json.options),
    output: parseOutput(json.output),
  }
}
