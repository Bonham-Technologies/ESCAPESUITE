// ESCSUITE-609: both video exporters under a file-size target — the bitrates
// the target derives, constant bitrate asked for first, an unreachable target
// refused before any work, and a file that passes its target stopped by name
// and never committed, mid-encode or after finalize. And the legacy path, with
// no target, pinned exactly as it was.
//
// The same doubles as exportWebM.test.ts and exportMP4.test.ts: WebCodecs,
// the media elements, the 2D context, mediabunny and the audio mixer.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { exportToWebM } from './exportWebM'
import { exportToMP4 } from './exportMP4'
import { ExportError, getQualitySettings, type ExportResult } from './exportTypes'
import { extractAndMixAudio } from './audioMixer'
import { storeVideo } from './storage'
import { getMediabunnyState, lastMediabunnyOutput, resetMediabunnyDouble, StreamTargetDouble } from '../test/doubles/mediabunny'
import {
  installCanvasDouble,
  installOffscreenCanvasDouble,
  uninstallCanvasDouble,
  type OffscreenCanvasDouble,
} from '../test/doubles/canvas'
import { installMediaElementDoubles, type MediaDoubles } from '../test/doubles/media'
import { installWebCodecsDoubles, type WebCodecsDoubles } from '../test/doubles/webcodecs'
import { makeClip, makeExportOptions, makeSourceVideo, makeTrack } from '../test/fixtures/clipFixtures'
import type { ExportOptions } from '../store/types'
import { fitUnder, reservedPacketCount, type FitFormat } from './fitSize'
import type { ExportSink } from './saveFile'

vi.mock('mediabunny', async () => {
  const { createMediabunnyDouble } = await import('../test/doubles/mediabunny')
  return createMediabunnyDouble()
})

vi.mock('./audioMixer', () => ({
  extractAndMixAudio: vi.fn(async () => null),
}))

const mixAudio = vi.mocked(extractAndMixAudio)

/** 6 frames at 30fps. */
const SECONDS = 0.2
const SAMPLE_RATE = 48000
/** The smallest target there is, which 6 frames of 640x360 fits. */
const TARGET = 100_000

let media: MediaDoubles
let webcodecs: WebCodecsDoubles
let offscreen: OffscreenCanvasDouble
const quiet: Array<ReturnType<typeof vi.spyOn>> = []

/** A sink that records whether it was ever asked to commit. */
function recordingSink(): ExportSink & { finish: ReturnType<typeof vi.fn> } {
  return {
    writable: new WritableStream(),
    finish: vi.fn(async (type: string) => new Blob([new Uint8Array(1)], { type })),
  }
}

function run(format: FitFormat, options: Partial<ExportOptions> = {}, sink?: ExportSink): Promise<ExportResult> {
  const exporter = format === 'webm' ? exportToWebM : exportToMP4
  return exporter(
    [makeClip({ duration: SECONDS, endTime: SECONDS })],
    [makeSourceVideo({ width: 640, height: 360 })],
    makeExportOptions({ format, ...options }),
    vi.fn(),
    [makeTrack()],
    undefined,
    undefined,
    sink
  )
}

/** What the target derives for the default run, as the exporter should. */
function expectedFit(format: FitFormat, hasAudio = true) {
  const plan = fitUnder(TARGET, { format, seconds: SECONDS, width: 640, height: 360, hasAudio })
  if (!plan.fits) throw new Error('the default run fits its target')
  return plan
}

async function rejection(promise: Promise<unknown>): Promise<ExportError> {
  const error = await promise.then(
    () => {
      throw new Error('expected the export to fail')
    },
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(ExportError)
  return error as ExportError
}

beforeEach(() => {
  resetMediabunnyDouble()
  mixAudio.mockReset()
  mixAudio.mockResolvedValue(null)
  installCanvasDouble()
  offscreen = installOffscreenCanvasDouble()
  media = installMediaElementDoubles({ video: { videoWidth: 640, videoHeight: 360 } })
  webcodecs = installWebCodecsDoubles()
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    quiet.push(vi.spyOn(console, method).mockImplementation(() => {}))
  }
})

afterEach(() => {
  webcodecs.uninstall()
  media.uninstall()
  offscreen.uninstall()
  uninstallCanvasDouble()
  quiet.splice(0).forEach((spy) => spy.mockRestore())
})

describe.each(['webm', 'mp4'] as const)('%s under a file-size target', (format) => {
  const mimeType = format === 'webm' ? 'video/webm' : 'video/mp4'
  const firstCodec = format === 'webm' ? 'vp09.00.10.08' : 'avc1.640028'

  beforeEach(async () => {
    await storeVideo('video1', new Blob([new Uint8Array(8)], { type: mimeType }), makeSourceVideo({ id: 'video1' }))
  })

  it('without a target, configures exactly the Quality preset, as before, and writes to the sink itself', async () => {
    const sink = recordingSink()
    await run(format, { quality: 'low' }, sink)

    const config = webcodecs.videoEncoders[0].configs[0] as VideoEncoderConfig
    expect(config.bitrate).toBe(getQualitySettings('low').videoBitrate)
    expect(config).not.toHaveProperty('bitrateMode')
    // Every probe asked the plain ladder: nothing at constant bitrate.
    expect(webcodecs.encoder.configs.every((c) => !('bitrateMode' in (c as object)))).toBe(true)
    // No size cap in between: the muxer writes into the sink it was handed.
    expect((lastMediabunnyOutput().target as StreamTargetDouble).writable).toBe(sink.writable)
    expect(sink.finish).toHaveBeenCalledTimes(1)
    if (format === 'mp4') {
      expect(lastMediabunnyOutput().tracks[0].options).toMatchObject({ maximumPacketCount: reservedPacketCount(6) })
    }
  })

  it('configures the bitrate the target derives, at constant bitrate', async () => {
    mixAudio.mockResolvedValue([new Float32Array(SECONDS * SAMPLE_RATE), new Float32Array(SECONDS * SAMPLE_RATE)])
    await run(format, { quality: 'high', fitUnderBytes: TARGET })

    const plan = expectedFit(format)
    expect(webcodecs.videoEncoders[0].configs[0]).toMatchObject({
      codec: firstCodec,
      bitrate: plan.videoBitrate,
      bitrateMode: 'constant',
    })
    // The audio rate the target picked is the one probed for the encoder.
    expect(webcodecs.audio.configs).toContainEqual(expect.objectContaining({ bitrate: plan.audioBitrate }))
  })

  it('falls back to variable bitrate where constant is refused', async () => {
    webcodecs.encoder.answer = (config) => !('bitrateMode' in config)
    await run(format, { fitUnderBytes: TARGET })

    const config = webcodecs.videoEncoders[0].configs[0] as VideoEncoderConfig
    expect(config.bitrate).toBe(expectedFit(format).videoBitrate)
    expect(config).not.toHaveProperty('bitrateMode')
  })

  it('gives video the whole budget when this browser cannot encode the sound', async () => {
    webcodecs.audio.answer = () => false
    await run(format, { fitUnderBytes: TARGET })

    expect((webcodecs.videoEncoders[0].configs[0] as VideoEncoderConfig).bitrate).toBe(
      expectedFit(format, false).videoBitrate
    )
  })

  it('refuses a target it cannot fit before any encoder exists', async () => {
    const error = await rejection(
      exportToFit(format, { fitUnderBytes: TARGET, resolution: '1080p' }, 10)
    )

    expect(error.code).toBe('TARGET_SIZE_UNREACHABLE')
    expect(error.message).toMatch(/^0\.1 MB is too small for this export at 1920×1080: it needs at least \d/)
    expect(webcodecs.videoEncoders).toHaveLength(0)
    expect(getMediabunnyState().outputs).toHaveLength(0)
  })

  it('stops by name mid-encode once the file passes the target, and commits nothing', async () => {
    getMediabunnyState().bytesPerAdd = 40_000
    const sink = recordingSink()
    const error = await rejection(run(format, { fitUnderBytes: TARGET }, sink))

    expect(error.code).toBe('TARGET_SIZE_EXCEEDED')
    expect(error.message).toBe(
      `The export passed 0.1 MB at frame ${error.frameIndex} of 6, so it was stopped and nothing was saved. Choose a lower resolution or a larger size.`
    )
    // Mid-encode: the loop stopped before its last frame, and the file was
    // never finalized, let alone committed.
    expect(error.frameIndex).toBeLessThan(6)
    expect(lastMediabunnyOutput().finalizeCalls).toBe(0)
    expect(sink.finish).not.toHaveBeenCalled()
  })

  it('stops by name when finalize takes the file past the target, and commits nothing', async () => {
    getMediabunnyState().finalizedByteLength = TARGET + 1
    const sink = recordingSink()
    const error = await rejection(run(format, { fitUnderBytes: TARGET }, sink))

    expect(error.code).toBe('TARGET_SIZE_EXCEEDED')
    expect(error.frameIndex).toBe(6)
    expect(lastMediabunnyOutput().finalizeCalls).toBe(1)
    expect(sink.finish).not.toHaveBeenCalled()
  })

  it('commits a file that lands at the target exactly', async () => {
    getMediabunnyState().finalizedByteLength = TARGET
    const sink = recordingSink()
    await run(format, { fitUnderBytes: TARGET }, sink)

    expect(sink.finish).toHaveBeenCalledWith(mimeType)
  })
})

/** A run of `seconds` of one clip, for a length a target cannot fit. */
function exportToFit(format: FitFormat, options: Partial<ExportOptions>, seconds: number): Promise<ExportResult> {
  const exporter = format === 'webm' ? exportToWebM : exportToMP4
  return exporter(
    [makeClip({ duration: seconds, endTime: seconds })],
    [makeSourceVideo({ width: 640, height: 360 })],
    makeExportOptions({ format, ...options }),
    vi.fn(),
    [makeTrack()],
    undefined,
    { width: 1920, height: 1080 }
  )
}

describe('a mid-encode refusal from the muxer', () => {
  beforeEach(async () => {
    await storeVideo('video1', new Blob([new Uint8Array(8)], { type: 'video/webm' }), makeSourceVideo({ id: 'video1' }))
  })

  it('keeps its own code when the muxer also refuses packets once the file is past the target', async () => {
    // Every packet writes 40 KB; the write that takes the file past the target
    // also makes the muxer refuse every packet after it. The exporter's own
    // check reads the cap first, so the failure is the coded one, not the
    // muxer's uncoded error.
    const state = getMediabunnyState()
    state.bytesPerAdd = 40_000
    const sink: ExportSink & { finish: ReturnType<typeof vi.fn> } = {
      writable: new WritableStream({
        write(chunk: { position: number; data: Uint8Array }) {
          if (chunk.position + chunk.data.byteLength > TARGET) state.addError = new Error('write refused')
        },
      }),
      finish: vi.fn(async (type: string) => new Blob([], { type })),
    }
    const error = await rejection(run('webm', { fitUnderBytes: TARGET }, sink))

    expect(state.addError).not.toBeNull()
    expect(error.code).toBe('TARGET_SIZE_EXCEEDED')
    expect(sink.finish).not.toHaveBeenCalled()
  })

  it('exports with sound from a mixed timeline under a target', async () => {
    mixAudio.mockResolvedValue([new Float32Array(SECONDS * SAMPLE_RATE), new Float32Array(SECONDS * SAMPLE_RATE)])
    const { audio } = await run('webm', { fitUnderBytes: 1_000_000 })
    expect(audio).toBe(true)
    expect(lastMediabunnyOutput().tracks.map((t) => t.kind)).toEqual(['video', 'audio'])
  })
})
