// The MP4 export pipeline, driven end to end: real storage (fake-indexeddb),
// real frame manager and HTMLVideoElement frame source, real canvas renderer,
// real animation engine. The doubles stand in only for what jsdom has no
// implementation of — WebCodecs encoders, VideoFrame, the media elements and
// the 2D context — plus mediabunny, which would otherwise write a real
// container, and the audio mixer, whose own behaviour is covered next door.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { exportToMP4, ExportError } from './exportMP4'
import {
  ExportAbortedError,
  MP4_NO_CODEC_REASON,
  mp4OutputSizeReason,
  noAudioNote,
  type ExportResult,
} from './exportTypes'
import { extractAndMixAudio } from './audioMixer'
import { storeVideo } from './storage'
import { elementSeekTarget } from './elementSeek'
import {
  fromEncodedChunk,
  getMediabunnyState,
  lastMediabunnyOutput,
  resetMediabunnyDouble,
  StreamTargetDouble,
} from '../test/doubles/mediabunny'
import {
  destBox,
  getLastCanvasContext,
  installCanvasDouble,
  installOffscreenCanvasDouble,
  uninstallCanvasDouble,
  type OffscreenCanvasDouble,
  type RecordingCanvasRenderingContext2D,
} from '../test/doubles/canvas'
import { installMediaElementDoubles, type MediaDoubles } from '../test/doubles/media'
import {
  allFramesClosed,
  installWebCodecsDoubles,
  removeWebCodecsGlobals,
  type WebCodecsDoubles,
} from '../test/doubles/webcodecs'
import {
  crossTrackFade,
  makeClip,
  makeExportOptions,
  makeShapeData,
  makeSourceVideo,
  makeTextData,
  makeTrack,
} from '../test/fixtures/clipFixtures'
import type { Clip, ExportOptions, ExportProgress, SourceVideo, Track } from '../store/types'
import { DEFAULT_TEXT_OVERLAY_DATA } from '../store/types'
import { captionStyleFor } from './captions'
import {
  REDACTION_FRAME,
  expectRedactedFrame,
  expectSeeThroughFrame,
  redactionCarryingTransitionScene,
  redactionOverTransitionScene,
  redactionScene,
} from '../test/fixtures/redaction'

vi.mock('mediabunny', async () => {
  const { createMediabunnyDouble } = await import('../test/doubles/mediabunny')
  return createMediabunnyDouble()
})

vi.mock('./audioMixer', () => ({
  extractAndMixAudio: vi.fn(async () => null),
}))

const mixAudio = vi.mocked(extractAndMixAudio)

/** 6 frames at 30fps — enough for a keyframe, progress ticks and an abort. */
const CLIP_DURATION = 0.2
const SAMPLE_RATE = 48000

let media: MediaDoubles
let webcodecs: WebCodecsDoubles
let offscreen: OffscreenCanvasDouble
let logs: ReturnType<typeof vi.spyOn>
let warns: ReturnType<typeof vi.spyOn>
let errors: ReturnType<typeof vi.spyOn>

/** Planar stereo audio (`[left, right]`) covering `seconds` of timeline, as the mixer returns it. */
const audioFor = (seconds: number) => [0, 1].map(() => new Float32Array(Math.round(seconds * SAMPLE_RATE)))

async function storeSource(id: string, type = 'video/mp4'): Promise<void> {
  await storeVideo(id, new Blob([new Uint8Array(8)], { type }), makeSourceVideo({ id }))
}

interface RunOptions {
  clips?: Clip[]
  sources?: SourceVideo[]
  options?: Partial<ExportOptions>
  tracks?: Track[]
  signal?: AbortSignal
  projectResolution?: { width: number; height: number }
  onProgress?: (p: ExportProgress) => void
}

function run({
  clips = [makeClip({ duration: CLIP_DURATION, endTime: CLIP_DURATION })],
  sources = [makeSourceVideo({ width: 640, height: 360 })],
  options = {},
  tracks = [makeTrack()],
  signal,
  projectResolution,
  onProgress = vi.fn(),
}: RunOptions = {}): Promise<ExportResult> {
  return exportToMP4(
    clips,
    sources,
    makeExportOptions(options),
    onProgress,
    tracks,
    signal,
    projectResolution
  )
}

const ctx = () => getLastCanvasContext() as RecordingCanvasRenderingContext2D

/**
 * Run an export whose source seeks never complete (ESCSUITE-305), sitting out
 * every seek and readiness fallback on fake timers.
 */
async function runWedged<T>(start: () => Promise<T>): Promise<unknown> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    let outcome: unknown
    let settled = false
    start().then(
      (value) => { outcome = value; settled = true },
      (error: unknown) => { outcome = error; settled = true }
    )
    for (let i = 0; i < 200 && !settled; i++) await vi.advanceTimersByTimeAsync(100)
    return outcome
  } finally {
    vi.useRealTimers()
  }
}

beforeEach(async () => {
  resetMediabunnyDouble()
  mixAudio.mockReset()
  mixAudio.mockResolvedValue(null)
  installCanvasDouble()
  offscreen = installOffscreenCanvasDouble()
  media = installMediaElementDoubles({ video: { videoWidth: 640, videoHeight: 360 } })
  webcodecs = installWebCodecsDoubles()
  logs = vi.spyOn(console, 'log').mockImplementation(() => {})
  warns = vi.spyOn(console, 'warn').mockImplementation(() => {})
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  await storeSource('video1')
})

afterEach(() => {
  webcodecs.uninstall()
  media.uninstall()
  offscreen.uninstall()
  uninstallCanvasDouble()
  logs.mockRestore()
  warns.mockRestore()
  errors.mockRestore()
})

describe('exportToMP4 preconditions', () => {
  it('refuses to run without WebCodecs', async () => {
    const restore = removeWebCodecsGlobals()

    await expect(run()).rejects.toThrow('MP4 export requires WebCodecs API (Chrome/Edge)')

    restore()
  })

  it('refuses to export an empty timeline', async () => {
    await expect(run({ clips: [] })).rejects.toThrow('No clips to export')
  })

  it('throws ExportAbortedError for a signal that is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(run({ signal: controller.signal })).rejects.toBeInstanceOf(ExportAbortedError)
    expect(getMediabunnyState().outputs).toHaveLength(0)
  })

  it('rejects a 0x0 resolved resolution before any encoder is built (ESCSUITE-152)', async () => {
    const error = await run({ projectResolution: { width: 0, height: 0 } }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    expect((error as ExportError).message).toMatch(/resolution/i)
    expect(webcodecs.videoEncoders).toHaveLength(0)
  })
})

describe('exportToMP4 timeline length (ESCSUITE-257)', () => {
  it.each([
    ['a zero-length clip at 0', makeClip({ duration: 0, endTime: 0 }), 'Cannot export: the timeline is empty'],
    ['a clip that ends before 0', makeClip({ timelinePosition: -5, duration: 2, endTime: 2 }), 'Cannot export: the timeline is empty'],
    ['a NaN duration', makeClip({ duration: NaN }), 'Cannot export: the timeline has no finite length'],
  ])('refuses %s before any work', async (_label, clip, sentence) => {
    const error = await run({ clips: [clip] }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    expect((error as ExportError).message).toBe(sentence)
    expect(webcodecs.videoEncoders).toHaveLength(0)
    expect(mixAudio).not.toHaveBeenCalled()
    expect(media.videos).toHaveLength(0)
    expect(getMediabunnyState().outputs).toHaveLength(0)
  })

  // ESCSUITE-367: only the stretch encoded is mixed, one array per channel at
  // 48 kHz, and three hours is as long as one array Chromium allocates holds.
  it('refuses more than three hours before any work, and a section of a longer timeline exports', async () => {
    const long = [makeClip({ duration: 3 * 3600 + 1, endTime: 3 * 3600 + 1 })]

    const error = await run({ clips: long }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    expect((error as ExportError).message).toBe('Cannot export more than 3 hours at once: set in and out points and export it in sections')
    expect(mixAudio).not.toHaveBeenCalled()
    expect(getMediabunnyState().outputs).toHaveLength(0)

    await expect(run({ clips: long, options: { timeRange: { start: 7200, end: 7200.1 } } })).resolves.toBeDefined()
  })

  it.each([
    ['an empty range', { start: 2, end: 2 }],
    ['a reversed range', { start: 3, end: 1 }],
  ])('refuses %s before any work', async (_label, timeRange) => {
    const error = await run({ options: { timeRange } }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    expect((error as ExportError).message).toBe('Cannot export: the timeline is empty')
    expect(webcodecs.videoEncoders).toHaveLength(0)
    expect(mixAudio).not.toHaveBeenCalled()
    expect(media.videos).toHaveLength(0)
  })

  it('still exports a positive range', async () => {
    await expect(run({ options: { timeRange: { start: 0, end: 0.1 } } })).resolves.toBeDefined()
  })

  it('still exports a zero-length clip that sits after 0, because the timeline has length', async () => {
    const clips = [
      makeClip({ id: 'a', duration: 0, endTime: 0, timelinePosition: 2 }),
    ]

    await expect(run({ clips })).resolves.toBeDefined()
  })

  it('exports a positive length as before', async () => {
    await expect(run()).resolves.toBeDefined()
    expect(mixAudio).toHaveBeenCalledTimes(1)
  })
})

describe('exportToMP4 muxing', () => {
  it('produces an MP4 blob carrying the muxed bytes, and says the sound survived', async () => {
    const { blob, audio } = await run()

    expect(blob.type).toBe('video/mp4')
    expect(blob.size).toBe(128)
    // ESCSUITE-175: `audio` says whether the project's sound was *dropped*, so
    // an export in a browser with an AAC encoder reports true whether or not
    // the timeline had any sound in it — nothing was lost.
    expect(audio).toBe(true)
  })

  // ESCSUITE-367: `'in-memory'` into a BufferTarget built the file in one
  // ArrayBuffer, which Chromium refuses past 2 GiB. `'reserve'` keeps the moov
  // at the front with the file streamed into Blob parts.

  // ESCSUITE-470: an export to a picked file writes into that file's sink,
  // and the file it commits is the result.
  it('writes into the sink it is handed, and hands back what the sink finishes', async () => {
    const written = new WritableStream<{ type: 'write'; data: Uint8Array; position: number }>()
    const committed = new Blob([new Uint8Array(3)])
    const finish = vi.fn(async () => committed)
    const result = await exportToMP4(
      [makeClip({ duration: CLIP_DURATION, endTime: CLIP_DURATION })],
      [makeSourceVideo({ width: 640, height: 360 })],
      makeExportOptions({}),
      vi.fn(),
      [makeTrack()],
      undefined,
      undefined,
      { writable: written, finish }
    )

    expect((lastMediabunnyOutput().target as StreamTargetDouble).writable).toBe(written)
    expect(finish).toHaveBeenCalledWith('video/mp4')
    expect(lastMediabunnyOutput().finalizeCalls).toBe(1)
    expect(result.blob).toBe(committed)
  })
  it('muxes a reserved fast-start MP4 with one AVC video track, streamed', async () => {
    await run()

    const output = lastMediabunnyOutput()
    expect(output.format).toMatchObject({ name: 'mp4', options: { fastStart: 'reserve' } })
    expect(output.target).toBeInstanceOf(StreamTargetDouble)
    expect(output.tracks).toHaveLength(1)
    // Six frames: room reserved for a third more, plus the floor.
    expect(output.tracks[0]).toMatchObject({ kind: 'video', options: { frameRate: 30, maximumPacketCount: 72 } })
    expect(getMediabunnyState().videoSources[0].codec).toBe('avc')
  })

  it('starts the output before encoding and finalizes it after', async () => {
    await run()

    expect(getMediabunnyState().callLog).toEqual([
      'Output.addVideoTrack',
      'Output.start',
      'Output.finalize',
    ])
  })

  it('adds one packet per frame, with a keyframe first', async () => {
    await run()

    const packets = getMediabunnyState().videoSources[0].packets
    expect(packets).toHaveLength(6)
    // Each packet wraps the chunk the encoder emitted for that frame.
    expect(fromEncodedChunk).toHaveBeenCalledTimes(6)
    expect(packets.map((p) => (p.packet as { chunk: unknown }).chunk)).toEqual(
      webcodecs.videoEncoders[0].emitted
    )
    expect(webcodecs.videoEncoders[0].encodes.map((e) => e.keyFrame)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ])
  })

  it('timestamps frames from the start of the export, in microseconds', async () => {
    await run()

    expect(webcodecs.videoEncoders[0].encodes.map((e) => e.timestamp)).toEqual([
      0, 33333, 66667, 100000, 133333, 166667,
    ])
  })

  it('fails when the muxer wrote no bytes', async () => {
    getMediabunnyState().producesBuffer = false

    await expect(run()).rejects.toThrow('Export failed: no data was written to buffer')
  })

  // ESCSUITE-238: the headless manifest derives the encoded duration from this
  // count, so it has to be the number of frames the encoder was actually handed
  // — whole frames at 30 fps, which for a 0.75 s timeline is 23, not 22.5.
  it.each([
    [CLIP_DURATION, 6],
    [0.75, 23],
  ])('reports the frames it encoded for %s s of timeline (%s)', async (seconds, expected) => {
    const result = await run({ clips: [makeClip({ duration: seconds, endTime: seconds })] })

    expect(result.framesEncoded).toBe(expected)
    expect(result.framesEncoded).toBe(webcodecs.videoEncoders[0].encodes.length)
  })
})

describe('exportToMP4 codec selection', () => {
  it('prefers High Profile Level 4.0 on hardware', async () => {
    await run()

    expect(webcodecs.encoder.configs).toHaveLength(1)
    expect(webcodecs.encoder.configs[0]).toMatchObject({
      codec: 'avc1.640028',
      hardwareAcceleration: 'prefer-hardware',
      width: 640,
      height: 360,
      framerate: 30,
      latencyMode: 'quality',
    })
    expect(logs).toHaveBeenCalledWith('[MP4 Export] Using H.264 codec: avc1.640028 (prefer-hardware)')
  })

  it('falls down the profile ladder when the best profile is unsupported', async () => {
    webcodecs.encoder.answer = (c) => c.codec === 'avc1.42001f'

    await run()

    expect((webcodecs.encoder.configs as Array<{ codec: string }>).map((c) => c.codec)).toEqual([
      'avc1.640028',
      'avc1.4d0028',
      'avc1.42001f',
    ])
    expect(webcodecs.videoEncoders[0].configs[0]).toMatchObject({ codec: 'avc1.42001f' })
  })

  it('reaches Level 5.1 for frames larger than 1080p', async () => {
    // Level 4.0 tops out at 1920x1080, so a 4K export needs the 5.1 profiles.
    webcodecs.encoder.answer = (c) => c.codec.endsWith('0033')

    await run({ sources: [makeSourceVideo({ width: 3840, height: 2160 })] })

    expect((webcodecs.encoder.configs as Array<{ codec: string }>).map((c) => c.codec)).toEqual([
      'avc1.640028',
      'avc1.4d0028',
      'avc1.42001f',
      'avc1.640033',
    ])
    expect(webcodecs.videoEncoders[0].configs[0]).toMatchObject({
      codec: 'avc1.640033',
      width: 3840,
      height: 2160,
    })
  })

  it('makes a second pass without hardware acceleration before giving up', async () => {
    webcodecs.encoder.answer = (c) =>
      (c as VideoEncoderConfig).hardwareAcceleration === 'no-preference'

    await run()

    const configs = webcodecs.encoder.configs as VideoEncoderConfig[]
    expect(configs).toHaveLength(6) // all five hardware probes, then the first software one
    expect(configs.slice(0, 5).every((c) => c.hardwareAcceleration === 'prefer-hardware')).toBe(true)
    expect(configs[5]).toMatchObject({
      codec: 'avc1.640028',
      hardwareAcceleration: 'no-preference',
    })
  })

  it('skips a codec whose support probe throws', async () => {
    webcodecs.encoder.answer = (c) =>
      c.codec === 'avc1.640028' ? Promise.reject(new Error('probe blew up')) : true

    await run()

    expect(webcodecs.videoEncoders[0].configs[0]).toMatchObject({ codec: 'avc1.4d0028' })
  })

  // ESCSUITE-175: the ladder is walked *before* the timeline's audio is mixed,
  // the media loaded and the muxer started — it used to be consulted after all
  // three, so a browser with no H.264 encoder paid for the whole export and
  // then threw. The sentence is the dialog's own `MP4_NO_CODEC_REASON`, so the
  // refusal reads the same before the click and after it.
  it('gives up when no H.264 profile is supported at all, before doing any of the work', async () => {
    webcodecs.encoder.answer = () => false
    mixAudio.mockResolvedValue(audioFor(0.2))

    const error = await run().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    expect((error as Error).message).toBe(MP4_NO_CODEC_REASON)
    // No code: this is the browser, not the input (ESCSUITE-237).
    expect((error as ExportError).code).toBeUndefined()
    // 5 profiles x 2 acceleration modes at the requested size, then the same
    // ten at the 1280x720 reference size, which is refused too.
    expect(webcodecs.encoder.configs).toHaveLength(20)
    expect(webcodecs.encoder.configs[10]).toMatchObject({ width: 1280, height: 720 })
    expect(mixAudio).not.toHaveBeenCalled()
    expect(media.videos).toHaveLength(0)
    expect(getMediabunnyState().callLog).toEqual([])
    expect(webcodecs.videoEncoders).toHaveLength(0)
  })

  // ESCSUITE-237: an output size the H.264 encoder refuses (64x8 here, under
  // the 16x16 floor the ticket measured) used to be reported as a browser with
  // no H.264 at all. The reference size tells the two apart, and the error
  // carries a code the headless kit reads as a permanent input error.
  it('names the output size, with a code, when H.264 encodes at 1280x720 but not at this size', async () => {
    webcodecs.encoder.answer = (c) => {
      const { width = 0, height = 0 } = c as VideoEncoderConfig
      return width >= 16 && height >= 16
    }
    mixAudio.mockResolvedValue(audioFor(0.2))

    const error = await run({
      options: { resolution: 'project' },
      projectResolution: { width: 64, height: 8 },
    }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    expect((error as Error).message).toBe(mp4OutputSizeReason(64, 8))
    expect((error as ExportError).code).toBe('OUTPUT_SIZE_UNSUPPORTED')
    // Before any of the work, the same as the no-H.264 refusal.
    expect(webcodecs.videoEncoders).toHaveLength(0)
    expect(mixAudio).not.toHaveBeenCalled()
    expect(media.videos).toHaveLength(0)
    expect(getMediabunnyState().callLog).toEqual([])
  })

  it('names an output size the ladder refuses as too large, with the same code, when no side is under 16', async () => {
    webcodecs.encoder.answer = (c) => (c as VideoEncoderConfig).width <= 4096

    const error = await run({
      options: { resolution: 'project' },
      projectResolution: { width: 7680, height: 4320 },
    }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    expect((error as Error).message).toBe(
      'The output size 7680×4320 is too large for H.264 in this browser; WebM and GIF are unaffected.'
    )
    expect((error as ExportError).code).toBe('OUTPUT_SIZE_UNSUPPORTED')
    expect(webcodecs.videoEncoders).toHaveLength(0)
  })

  it('asks about the reference size only after the requested size has failed', async () => {
    await run({ options: { resolution: 'project' }, projectResolution: { width: 64, height: 48 } })

    // One probe, at the export's own size: a normal export pays nothing.
    expect(webcodecs.encoder.configs).toHaveLength(1)
    expect(webcodecs.encoder.configs[0]).toMatchObject({ width: 64, height: 48 })
  })

  it('encodes at the requested resolution and quality bitrate', async () => {
    await run({ options: { resolution: '720p', quality: 'high' } })

    expect(webcodecs.videoEncoders[0].configs[0]).toMatchObject({
      width: 1280,
      height: 720,
      bitrate: 10_000_000,
    })
  })

  // The other half of the probe-first contract (ESCSUITE-175): on the happy
  // path too, both codecs are asked about before a single sample is mixed or a
  // single media file read.
  it('asks both codecs before the mixer or the loader runs', async () => {
    let configsAtMixTime = -1
    let aacProbesAtMixTime = -1
    mixAudio.mockImplementation(async () => {
      configsAtMixTime = webcodecs.encoder.configs.length
      aacProbesAtMixTime = webcodecs.audio.configs.length
      return null
    })

    await run()

    expect(configsAtMixTime).toBe(1)
    expect(aacProbesAtMixTime).toBe(1)
  })

  it('encodes at the project resolution when asked for it', async () => {
    await run({
      options: { resolution: 'project' },
      projectResolution: { width: 1024, height: 768 },
    })

    expect(webcodecs.videoEncoders[0].configs[0]).toMatchObject({ width: 1024, height: 768 })
  })
})

describe('exportToMP4 audio', () => {
  it('exports without an audio track when the mixer found no audio', async () => {
    const { audio } = await run()

    expect(lastMediabunnyOutput().tracks.map((t) => t.kind)).toEqual(['video'])
    // The AAC probe runs once up front regardless (ESCSUITE-175) — it is what
    // decides whether to mix at all — but no encoder is built for a silent
    // timeline, and nothing was dropped, so `audio` is true.
    expect(webcodecs.audio.configs).toHaveLength(1)
    expect(webcodecs.audioEncoders).toHaveLength(0)
    expect(audio).toBe(true)
  })

  it('adds an AAC track and encodes the mix in one-second chunks', async () => {
    mixAudio.mockResolvedValue(audioFor(1.5))

    await run()

    expect(lastMediabunnyOutput().tracks.map((t) => t.kind)).toEqual(['video', 'audio'])
    // 1.5 s is 71 AAC packets of 1024 frames; the moov's room is sized from that.
    expect(lastMediabunnyOutput().tracks[1].options).toEqual({ maximumPacketCount: Math.ceil(71 * 4 / 3) + 64 })
    expect(getMediabunnyState().audioSources[0].codec).toBe('aac')
    expect(webcodecs.audioEncoders[0].configs[0]).toMatchObject({
      codec: 'mp4a.40.2',
      sampleRate: SAMPLE_RATE,
      numberOfChannels: 2,
      bitrate: 192_000,
    })
    // 1.5s of audio = two chunks: a full second and a half second.
    expect(webcodecs.audioEncoders[0].encodes).toEqual([
      { timestamp: 0, numberOfFrames: SAMPLE_RATE },
      { timestamp: 1_000_000, numberOfFrames: SAMPLE_RATE / 2 },
    ])
    expect(getMediabunnyState().audioSources[0].packets).toHaveLength(2)
  })

  it('hands each chunk to the encoder as planar float data and closes it', async () => {
    const mix = audioFor(0.5)
    mix[0][0] = 0.25 // left, sample 0
    mix[1][0] = -0.25 // right, sample 0
    mix[0][1] = 0.5 // left, sample 1
    mixAudio.mockResolvedValue(mix)

    await run()

    const data = webcodecs.audioData[0]
    expect(data.format).toBe('f32-planar')
    expect(data.numberOfFrames).toBe(SAMPLE_RATE / 2)
    expect(data.data[0]).toBeCloseTo(0.25, 6)
    expect(data.data[1]).toBeCloseTo(0.5, 6)
    expect(data.data[data.numberOfFrames]).toBeCloseTo(-0.25, 6)
    expect(webcodecs.audioData.every((d) => d.closed)).toBe(true)
  })

  it('scales the AAC bitrate with the quality setting', async () => {
    mixAudio.mockResolvedValue(audioFor(0.2))

    await run({ options: { quality: 'low' } })

    expect(webcodecs.audio.configs[0]).toMatchObject({ bitrate: 128_000 })
  })

  // ESCSUITE-175: this used to set `audioData = null` behind a console.warn and
  // run on to "Export complete!", handing back a silent file with no visible
  // trace. The probe is up front now, it says so through `onProgress`, the
  // result carries `audio: false`, and the mix is never paid for at all.
  it('says so, and skips the mix entirely, when AAC is not supported', async () => {
    mixAudio.mockResolvedValue(audioFor(0.2))
    webcodecs.audio.answer = () => false
    const progress: ExportProgress[] = []

    const { audio } = await run({ onProgress: (p) => progress.push(p) })

    expect(progress.map((p) => p.message)).toContain(noAudioNote('mp4'))
    expect(audio).toBe(false)
    expect(lastMediabunnyOutput().tracks.map((t) => t.kind)).toEqual(['video'])
    expect(webcodecs.audioEncoders).toHaveLength(0)
    expect(mixAudio).not.toHaveBeenCalled()
    expect(warns).not.toHaveBeenCalledWith('AAC not supported, exporting without audio')
  })

  it('says the same thing when the AAC support probe throws', async () => {
    mixAudio.mockResolvedValue(audioFor(0.2))
    webcodecs.audio.answer = () => Promise.reject(new Error('probe blew up'))
    const progress: ExportProgress[] = []

    const { audio } = await run({ onProgress: (p) => progress.push(p) })

    expect(progress.map((p) => p.message)).toContain(noAudioNote('mp4'))
    expect(audio).toBe(false)
    expect(lastMediabunnyOutput().tracks.map((t) => t.kind)).toEqual(['video'])
    expect(mixAudio).not.toHaveBeenCalled()
  })

  it('still reports audio: true for an export that carried its sound', async () => {
    mixAudio.mockResolvedValue(audioFor(0.2))

    const { audio } = await run()

    expect(audio).toBe(true)
    expect(lastMediabunnyOutput().tracks.map((t) => t.kind)).toEqual(['video', 'audio'])
  })

  // ESCSUITE-367: the whole timeline used to be mixed and then sliced, so a
  // few seconds of a two-hour recording asked for one 2.76 GB buffer and failed.
  it('asks the mixer for the exported range only', async () => {
    mixAudio.mockResolvedValue(audioFor(0.2))
    const clips = [makeClip({ duration: 1, endTime: 1 })]

    await run({ clips, options: { timeRange: { start: 0.5, end: 0.7 } } })

    expect(mixAudio).toHaveBeenCalledWith(clips, expect.any(Array), 1, expect.any(Function), { start: 0.5, end: 0.7 })
  })
})

describe('exportToMP4 time range', () => {
  it('encodes only the selected range, restamped from zero', async () => {
    const clips = [makeClip({ duration: 1, endTime: 1 })]

    await run({ clips, options: { timeRange: { start: 0.5, end: 0.6 } } })

    const encodes = webcodecs.videoEncoders[0].encodes
    expect(encodes).toHaveLength(3)
    expect(encodes.map((e) => e.timestamp)).toEqual([0, 33333, 66667])
  })

  it("encodes the range's mix as the mixer returns it", async () => {
    const mix = audioFor(0.5)
    mix[0][0] = 0.75
    mixAudio.mockResolvedValue(mix)
    const clips = [makeClip({ duration: 1, endTime: 1 })]

    await run({ clips, options: { timeRange: { start: 0.5, end: 1 } } })

    expect(webcodecs.audioData[0].numberOfFrames).toBe(SAMPLE_RATE / 2)
    expect(webcodecs.audioData[0].data[0]).toBeCloseTo(0.75, 6)
  })
})

describe('exportToMP4 rendering', () => {
  it('clears each frame to black before compositing', async () => {
    await run()

    const fills = ctx().argsFor('fillRect')
    expect(fills).toHaveLength(6)
    expect(fills[0]).toEqual([0, 0, 640, 360])
    expect(ctx().stateFor('fillRect')[0].fillStyle).toBe('#000000')
  })

  it('draws the decoded video frame for each timeline frame', async () => {
    await run()

    expect(ctx().argsFor('drawImage')).toHaveLength(6)
    expect(ctx().argsFor('drawImage')[0][0]).toBe(media.videos[0])
  })

  it('seeks the source to the clip trim offset, skipping seeks within half a frame', async () => {
    await run({
      clips: [makeClip({ startTime: 2, duration: CLIP_DURATION, endTime: 2 + CLIP_DURATION })],
    })

    // The frame source leaves the element alone only while the request is within
    // half a frame of where it already is. Consecutive 1/30 s requests are a frame
    // apart, so every one seeks (ESCSUITE-263: the old one-frame window skipped every
    // other frame and served the previous frame twice), and each seek goes just past
    // its frame's start (ESCSUITE-265).
    expect(media.seeks).toEqual([0, 1, 2, 3, 4, 5].map((i) => elementSeekTarget(2 + i / 30)))
  })

  it('seeks a sped clip to the source time its speed puts under each frame (ESCSUITE-471)', async () => {
    await run({
      clips: [makeClip({ startTime: 2, duration: CLIP_DURATION, endTime: 2 + CLIP_DURATION * 2, speed: 2 })],
    })

    // Two source frames per timeline frame: 2, 2 + 2/30, 2 + 4/30, ...
    expect(media.seeks).toEqual([0, 1, 2, 3, 4, 5].map((i) => elementSeekTarget(2 + (i * 2) / 30)))
  })

  // ESCSUITE-508: an import outside Chromium is stored at a placeholder 30 fps
  // (`frameRateSource: 'assumed'`). Judged on that grid, a 0.25x clip of a
  // 50 fps file skipped seeks to its next frame; with no rate to stand behind,
  // the export seeks every request the element does not already sit at.
  const slowed = [makeClip({ startTime: 2, duration: CLIP_DURATION, endTime: 2 + CLIP_DURATION * 0.25, speed: 0.25 })]

  it.each([
    ['assumed', 'assumed' as const],
    ['absent', undefined],
  ])('seeks a slowed clip on every frame when the source rate is %s (ESCSUITE-508)', async (_label, frameRateSource) => {
    await run({ clips: slowed, sources: [makeSourceVideo({ width: 640, height: 360, frameRate: 30, frameRateSource })] })

    expect(media.seeks).toEqual([0, 1, 2, 3, 4, 5].map((i) => elementSeekTarget(2 + i / 120)))
  })

  it.each(['measured', 'configured'] as const)(
    'still skips the seeks a slowed clip of a %s rate needs none for (ESCSUITE-505)',
    async (frameRateSource) => {
      await run({ clips: slowed, sources: [makeSourceVideo({ width: 640, height: 360, frameRate: 30, frameRateSource })] })

      // Only the requests on a new 30 fps frame (or over half a frame away) seek.
      expect(media.seeks).toEqual([0, 3, 4].map((i) => elementSeekTarget(2 + i / 120)))
    }
  )

  it('draws an image source without a frame source', async () => {
    await storeSource('image1', 'image/png')
    const sources = [makeSourceVideo({ id: 'image1', mediaType: 'image' })]

    await run({ clips: [makeClip({ sourceVideoId: 'image1', duration: CLIP_DURATION, endTime: CLIP_DURATION })], sources })

    expect(media.images).toHaveLength(1)
    expect(ctx().argsFor('drawImage')[0][0]).toBe(media.images[0])
  })

  it('falls back to a single default track when the caller supplies none', async () => {
    await exportToMP4(
      [makeClip({ trackId: 'default', duration: CLIP_DURATION, endTime: CLIP_DURATION })],
      [makeSourceVideo({ width: 640, height: 360 })],
      makeExportOptions(),
      vi.fn()
    )

    expect(ctx().argsFor('drawImage')).toHaveLength(6)
  })

  it('never loads an audio-only source as video', async () => {
    await storeSource('audio1', 'audio/mp3')
    const sources = [makeSourceVideo({ id: 'audio1', mediaType: 'audio' })]

    await run({ clips: [makeClip({ sourceVideoId: 'audio1', duration: CLIP_DURATION, endTime: CLIP_DURATION })], sources })

    expect(media.videos).toHaveLength(0)
    expect(ctx().argsFor('drawImage')).toHaveLength(0)
  })

  // ESCSUITE-328: was "retries an unloadable video as an image" and "gives up
  // on media that loads as neither" — a source that is not an image was never
  // going to decode as one, and the retry hid the failure. The replacements
  // are in exportMP4.fallbackFailure.test.ts.
  it('fails an unloadable video by name instead of retrying it as an image (ESCSUITE-328)', async () => {
    media.script({ video: { fail: true } })

    await expect(run()).rejects.toThrow('Could not read test.mp4 \u2014 the browser could not decode it')

    expect(media.images).toHaveLength(0)
  })

  // ESCSUITE-330: a source with no bytes in storage used to be skipped here,
  // and the export drew nothing for its clip and called it complete. It
  // refuses by name now; export.sourceMissing.test.ts covers the refusal.
  it('refuses a source that is not in storage, loading nothing', async () => {
    const error = await run({
      clips: [makeClip({ sourceVideoId: 'gone', duration: CLIP_DURATION, endTime: CLIP_DURATION })],
    }).catch((e: unknown) => e)

    expect((error as ExportError).code).toBe('SOURCE_MISSING')
    expect(media.videos).toHaveLength(0)
  })

  // ESCSUITE-565: a redaction reaches the encoder as an opaque box. The frame
  // the exporter drew is replayed onto pixels; every pixel under the box is the
  // fill, exactly, though the clip asks for 20% opacity, a half-alpha fill, a
  // blur and a Fade In. The same scene without the flag lets the media through.
  it('hands the encoder a frame whose pixels under a redaction are exactly its fill', async () => {
    const { clips, tracks } = redactionScene(CLIP_DURATION)
    await run({ clips, tracks, projectResolution: REDACTION_FRAME })
    expectRedactedFrame(ctx().calls)
  })

  it('lets the media through the same box when it is not a redaction', async () => {
    const { clips, tracks } = redactionScene(CLIP_DURATION, false)
    await run({ clips, tracks, projectResolution: REDACTION_FRAME })
    expectSeeThroughFrame(ctx().calls)
  })

  // ESCSUITE-565 (QC): a transition is drawn after the track loop, so its two
  // clips used to land on top of a redaction for the whole transition. The
  // export ends inside the transition; the last frame's box is still the fill.
  it('keeps a redaction over both clips of a transition under it', async () => {
    await storeSource('video2')
    const { clips, tracks, sources, timeRange } = redactionOverTransitionScene(CLIP_DURATION)
    await run({ clips, tracks, sources, options: { timeRange }, projectResolution: REDACTION_FRAME })
    expectRedactedFrame(ctx().calls)
  })

  // ESCSUITE-565 (QC): a redaction that carries a transition itself (a
  // hand-edited file) was taken over by it — skipped as the outgoing side, with
  // the media under it drawn as the incoming one. It never takes part in one.
  it('draws a redaction that carries a transition of its own as a plain redaction', async () => {
    const { clips, tracks, sources, timeRange } = redactionCarryingTransitionScene(CLIP_DURATION)
    await run({ clips, tracks, sources, options: { timeRange }, projectResolution: REDACTION_FRAME })
    expectRedactedFrame(ctx().calls)
  })

  it('draws overlays over the media, bottom track first', async () => {
    const clips = [
      makeClip({ duration: CLIP_DURATION, endTime: CLIP_DURATION }),
      makeClip({
        id: 'shape',
        sourceVideoId: '',
        trackId: 'track2',
        overlayType: 'shape',
        shapeData: makeShapeData({ type: 'ellipse' }),
        duration: CLIP_DURATION,
        endTime: CLIP_DURATION,
      }),
      makeClip({
        id: 'text',
        sourceVideoId: '',
        trackId: 'track3',
        overlayType: 'text',
        textData: makeTextData({ text: 'Overlay' }),
        duration: CLIP_DURATION,
        endTime: CLIP_DURATION,
      }),
    ]
    const tracks = [
      makeTrack(),
      makeTrack({ id: 'track2', index: 1 }),
      makeTrack({ id: 'track3', index: 2 }),
    ]

    await run({ clips, tracks })

    const methods = ctx().calls.map((c) => c.method)
    // A frame is ['setTransform', 'fillRect', ...draws], so the second frame
    // starts at the second clear — searched from index 2, past the first one.
    const firstFrame = methods.slice(0, methods.indexOf('fillRect', 2))
    expect(firstFrame.indexOf('drawImage')).toBeLessThan(firstFrame.indexOf('ellipse'))
    expect(firstFrame.indexOf('ellipse')).toBeLessThan(firstFrame.indexOf('fillText'))
    expect(ctx().argsFor('fillText')[0][0]).toBe('Overlay')
  })

  // ESCSUITE-124: the preview interleaves media and overlays by track index
  // (`components/Preview/drawFrame.ts`), so an overlay on a *lower* track than
  // a media clip is invisible on screen — the export must draw it in the same
  // place in the same order, not hoist every overlay above every media clip
  // regardless of track index.
  it('draws an overlay on a lower track before a media clip on a higher one', async () => {
    const clips = [
      makeClip({
        id: 'shape',
        sourceVideoId: '',
        trackId: 'track1',
        overlayType: 'shape',
        shapeData: makeShapeData({ type: 'ellipse' }),
        duration: CLIP_DURATION,
        endTime: CLIP_DURATION,
      }),
      makeClip({
        id: 'media',
        trackId: 'track2',
        duration: CLIP_DURATION,
        endTime: CLIP_DURATION,
      }),
    ]
    const tracks = [
      makeTrack({ id: 'track1', index: 0 }),
      makeTrack({ id: 'track2', index: 1 }),
    ]

    await run({ clips, tracks })

    const methods = ctx().calls.map((c) => c.method)
    // A frame is ['setTransform', 'fillRect', ...draws], so the second frame
    // starts at the second clear — searched from index 2, past the first one.
    const firstFrame = methods.slice(0, methods.indexOf('fillRect', 2))
    expect(firstFrame.indexOf('ellipse')).toBeLessThan(firstFrame.indexOf('drawImage'))
  })

  it('draws both sides of an active transition', async () => {
    await storeSource('video2')
    const clips = [
      makeClip({
        id: 'a',
        duration: 0.2,
        endTime: 0.2,
        timelinePosition: 0,
        transition: { type: 'fade', duration: 0.2 },
      }),
      makeClip({
        id: 'b',
        sourceVideoId: 'video2',
        duration: 0.2,
        endTime: 0.2,
        timelinePosition: 0.2,
      }),
    ]
    const sources = [
      makeSourceVideo({ width: 640, height: 360 }),
      makeSourceVideo({ id: 'video2', width: 640, height: 360 }),
    ]

    await run({ clips, sources, options: { timeRange: { start: 0, end: 0.1 } } })

    // Each frame of the transition draws the outgoing clip and the incoming one.
    expect(ctx().argsFor('drawImage')).toHaveLength(6)
    const alphas = ctx().stateFor('drawImage').map((s) => s.globalAlpha)
    expect(alphas[0]).toBe(1)
    expect(alphas[1]).toBe(0)
  })

  it('closes every VideoFrame it captured from the canvas', async () => {
    await run()

    expect(allFramesClosed()).toBe(true)
  })
})

// ESCSUITE-94, the MP4 half of it. Same claim as `exportWebM.test.ts`'s
// "output raster" block, over the pipeline that draws decoded frames rather
// than media elements: the canvas is the size of the output, the drawing is in
// project pixels, and one transform per frame joins them.
describe('exportToMP4 output raster', () => {
  it('scales the project onto a larger preset raster instead of pillarboxing it', async () => {
    media.script({ video: { videoWidth: 1280, videoHeight: 720 } })

    await run({
      sources: [makeSourceVideo({ width: 1280, height: 720 })],
      options: { resolution: '1080p' },
      projectResolution: { width: 1280, height: 720 },
    })

    expect(webcodecs.videoEncoders[0].configs[0]).toMatchObject({ width: 1920, height: 1080 })
    expect(ctx().argsFor('setTransform')[0]).toEqual([1.5, 0, 0, 1.5, 0, 0])
    expect(ctx().argsFor('fillRect')[0]).toEqual([0, 0, 1280, 720])
    expect(destBox(ctx().argsFor('drawImage')[0])).toEqual([0, 0, 1280, 720])
  })

  it('scales a 4K project down to 1080p instead of cropping it', async () => {
    media.script({ video: { videoWidth: 3840, videoHeight: 2160 } })

    await run({
      sources: [makeSourceVideo({ width: 3840, height: 2160 })],
      options: { resolution: '1080p' },
      projectResolution: { width: 3840, height: 2160 },
    })

    expect(ctx().argsFor('setTransform')[0]).toEqual([0.5, 0, 0, 0.5, 0, 0])
    expect(destBox(ctx().argsFor('drawImage')[0])).toEqual([0, 0, 3840, 2160])
  })

  // The old "letterboxes deliberately when the output aspect really differs"
  // case lived here, driven through options.resolution: 'original' — the one
  // resolution that took the bottom clip's own source size rather than
  // following the project's aspect. ESCSUITE-111 dropped 'original': every
  // resolution left ties its output aspect to the project's, via the same
  // `projectResolution` parameter this file's `run()` passes to both the
  // canvas' project space and `getResolution`'s output size, so the two agree
  // to no more than rounding now — about one output pixel of bar, never a real
  // letterbox. The letterbox mechanism itself (`openOutputFrame` /
  // `setOutputTransform`) is unchanged and still directly covered, hand-built
  // sizes included, by `outputTransform.test.ts`.

  it('leaves a sub-pixel bar when a preset\'s round-to-even width just misses the project aspect', async () => {
    // 480p of a 1280x720 (16:9) project is 854x480 (getResolution rounds 853.33
    // up to the nearest even number), and 854/1280 (0.66719) is not quite
    // 480/720 (0.66667) — the gap `projectToOutputScale`'s own doc comment
    // names as "a third of an output pixel of pillar bar on each side". This is
    // `getResolution`'s round-to-even, not a resolution that ignores the
    // project's aspect (there is no longer one of those, ESCSUITE-111) — it is
    // the one non-zero-offset case still reachable through the exporter's
    // public options.
    media.script({ video: { videoWidth: 1280, videoHeight: 720 } })

    await run({
      sources: [makeSourceVideo({ width: 1280, height: 720 })],
      options: { resolution: '480p' },
      projectResolution: { width: 1280, height: 720 },
    })

    // The x offset is 1/3 of an output pixel arrived at through division, not
    // the literal — close-enough rather than exact avoids pinning a specific
    // float rounding artifact that isn't the point of this test.
    const transform = ctx().argsFor('setTransform')[0]
    expect(transform.slice(0, 4)).toEqual([2 / 3, 0, 0, 2 / 3])
    expect(transform[4]).toBeCloseTo(1 / 3, 9)
    expect(transform[5]).toBe(0)
    // The clear is the whole raster in project coordinates: 1281x720 (854 /
    // (2/3)), centred half a project-pixel either side of the 1280-wide frame.
    const fillRect = ctx().argsFor('fillRect')[0]
    expect(fillRect[0]).toBeCloseTo(-0.5, 9)
    expect(fillRect.slice(1)).toEqual([0, 1281, 720])
  })

  it('asks for a dissolve blur in output pixels, not in project pixels', async () => {
    // The frame-based transition path used to say, in a comment, that "an
    // export's canvas is always its own project" — which is the premise this
    // ticket falsified. A dissolve's blur is 3px at its midpoint in project
    // space, so 4.5 device pixels of a 1080p raster over a 720p project.
    await storeSource('video2')
    media.script({ video: { videoWidth: 1280, videoHeight: 720 } })
    const clips = [
      makeClip({
        id: 'a',
        duration: 0.2,
        endTime: 0.2,
        timelinePosition: 0,
        transition: { type: 'dissolve', duration: 0.2 },
      }),
      makeClip({
        id: 'b',
        sourceVideoId: 'video2',
        duration: 0.2,
        endTime: 0.2,
        timelinePosition: 0.2,
      }),
    ]
    const sources = [
      makeSourceVideo({ width: 1280, height: 720 }),
      makeSourceVideo({ id: 'video2', width: 1280, height: 720 }),
    ]

    await run({
      clips,
      sources,
      options: { resolution: '1080p', timeRange: { start: 0.1, end: 0.14 } },
      projectResolution: { width: 1280, height: 720 },
    })

    expect(ctx().stateFor('drawImage')[0].filter).toBe('blur(4.5px)')
  })
})

describe('exportToMP4 progress', () => {
  it('reports the phases in order, never going backwards', async () => {
    const progress: ExportProgress[] = []

    await run({ onProgress: (p) => progress.push(p) })

    expect(progress[0]).toMatchObject({ phase: 'preparing', progress: 0 })
    expect(progress[progress.length - 1]).toEqual({
      phase: 'complete',
      progress: 100,
      message: 'Export complete!',
    })
    const order = ['preparing', 'encoding', 'muxing', 'complete']
    const phases = progress.map((p) => order.indexOf(p.phase))
    expect(phases).toEqual([...phases].sort((a, b) => a - b))
    for (let i = 1; i < progress.length; i++) {
      expect(progress[i].progress).toBeGreaterThanOrEqual(progress[i - 1].progress)
    }
  })

  it('forwards the audio mixer progress into the preparing phase', async () => {
    mixAudio.mockImplementation(async (_clips, _tracks, _duration, onProgress) => {
      onProgress(50)
      return null
    })
    const progress: ExportProgress[] = []

    await run({ onProgress: (p) => progress.push(p) })

    expect(progress).toContainEqual({
      phase: 'preparing',
      progress: 6,
      message: 'Extracting audio...',
    })
  })

  it('caps encoding progress at 88 before muxing', async () => {
    const progress: ExportProgress[] = []

    await run({ onProgress: (p) => progress.push(p) })

    const encoding = progress.filter((p) => p.phase === 'encoding')
    expect(Math.max(...encoding.map((p) => p.progress))).toBeLessThanOrEqual(88)
    expect(progress.filter((p) => p.phase === 'muxing')[0]).toMatchObject({ progress: 92 })
  })

  // ESCSUITE-153 / ESCSUITE-29 Mechanism 2 review (MINOR-4): the dialog's own
  // copy promises background-tab MP4 encoding, which is only true when
  // WebCodecs actually decoded the export. jsdom has neither Worker nor
  // VideoDecoder, so isWebCodecsAvailable() is false throughout this file —
  // exactly the "fell back to <video> decoding" case the message is for.
  it('tells the user it fell back to in-page decoding when WebCodecs is unavailable', async () => {
    const progress: ExportProgress[] = []

    await run({ onProgress: (p) => progress.push(p) })

    expect(progress).toContainEqual({
      phase: 'preparing',
      progress: 12,
      message: 'Decoding in the page; keep this tab in the foreground',
    })
  })
})

describe('exportToMP4 failure handling', () => {
  it('aborts mid-encode and closes the encoders', async () => {
    const controller = new AbortController()
    const onProgress = (p: ExportProgress) => {
      if (p.message === 'Encoding frames...') controller.abort()
    }

    await expect(run({ signal: controller.signal, onProgress })).rejects.toBeInstanceOf(
      ExportAbortedError
    )
    expect(webcodecs.videoEncoders[0].state).toBe('closed')
    expect(allFramesClosed()).toBe(true)
  })

  it('aborts during audio encoding', async () => {
    mixAudio.mockResolvedValue(audioFor(0.2))
    const controller = new AbortController()
    const onProgress = (p: ExportProgress) => {
      if (p.message === 'Encoding audio...') controller.abort()
    }

    await expect(run({ signal: controller.signal, onProgress })).rejects.toBeInstanceOf(
      ExportAbortedError
    )
    expect(webcodecs.videoEncoders[0].state).toBe('closed')
    expect(webcodecs.audioEncoders[0].state).toBe('closed')
    expect(lastMediabunnyOutput().finalizeCalls).toBe(0)
  })

  it('honours an abort that arrives once muxing has started', async () => {
    // Cancelling late must still cancel: handing back a finished export is
    // wrong for the user, and in an embedded host it fires EXPORT_COMPLETE for
    // an export that was called off.
    mixAudio.mockResolvedValue(audioFor(0.2))
    const controller = new AbortController()
    const progress: ExportProgress[] = []
    const onProgress = (p: ExportProgress) => {
      progress.push(p)
      if (p.phase === 'muxing') controller.abort()
    }

    const result = await run({ signal: controller.signal, onProgress }).catch(
      (e: unknown) => e
    )

    expect(result).toBeInstanceOf(ExportAbortedError)
    expect(result).not.toBeInstanceOf(Blob)
    expect(progress.some((p) => p.phase === 'complete')).toBe(false)
    expect(lastMediabunnyOutput().finalizeCalls).toBeLessThanOrEqual(1)
    expect(webcodecs.videoEncoders[0].state).toBe('closed')
    expect(webcodecs.audioEncoders[0].state).toBe('closed')
    expect(allFramesClosed()).toBe(true)
  })

  it('retries a failed frame as a keyframe', async () => {
    webcodecs.script.failVideoEncodeAt = [0]

    await run()

    const encodes = webcodecs.videoEncoders[0].encodes
    expect(encodes).toHaveLength(6)
    expect(encodes[0].keyFrame).toBe(true)
  })

  it('reports the frame it died on when the retry also fails', async () => {
    webcodecs.script.failVideoEncodeAt = [0, 1]

    const error = await run().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    const exportError = error as ExportError
    expect(exportError.message).toBe('Export failed at frame 0/6')
    expect(exportError.frameIndex).toBe(0)
    expect(exportError.totalFrames).toBe(6)
    expect(exportError.exportLog.map((e) => e.phase)).toContain('fatal')
    expect(allFramesClosed()).toBe(true)
  })

  it('surfaces an asynchronous video encoder error with the diagnostic log', async () => {
    webcodecs.script.videoErrorAfterEncodes = 2

    const error = (await run().catch((e: unknown) => e)) as ExportError

    expect(error).toBeInstanceOf(ExportError)
    expect(error.message).toBe('video encoder failed')
    expect(error.frameIndex).toBe(2)
    expect(error.totalFrames).toBe(6)
    expect(errors).toHaveBeenCalledWith('Video encoder error:', expect.any(Error))
    expect(error.exportLog.some((e) => e.phase === 'error')).toBe(true)
  })

  it('surfaces an asynchronous audio encoder error', async () => {
    mixAudio.mockResolvedValue(audioFor(0.2))
    webcodecs.script.audioErrorAfterEncodes = 1

    const error = (await run().catch((e: unknown) => e)) as ExportError

    expect(error).toBeInstanceOf(ExportError)
    expect(error.message).toBe('audio encoder failed')
    expect(errors).toHaveBeenCalledWith('Audio encoder error:', expect.any(Error))
  })

  // Coverage round: `waitForEncoderBackpressure`'s `getError` arrow — here,
  // `() => videoEncoderError` — is passed on every export, but its own `while`
  // loop body only runs `getError()` when `encodeQueueSize` actually exceeds
  // the threshold (5), which this suite's 6-frame fixture never naturally
  // does. A 12-frame clip gives an intermediate progress checkpoint
  // (frameCount 5 of 12) to force the queue over threshold at, well before
  // the frame whose own encode() call reports the error (6) — so the error
  // is live exactly when the backpressure wait's own check runs, not caught
  // by the top-of-loop check (which only ever sees it on the *next*
  // iteration) or the pre-finalize one (there are six frames left to encode).
  it('rejects with the encoder error raised while the backpressure wait is checking it', async () => {
    const clips = [makeClip({ duration: 12 / 30, endTime: 12 / 30 })]
    webcodecs.script.videoErrorAfterEncodes = 6
    const onProgress = vi.fn((p: ExportProgress) => {
      if (p.message === 'Encoding frame 5/12...') {
        webcodecs.videoEncoders[0].encodeQueueSize = 10
      }
    })

    const error = (await run({ clips, onProgress }).catch((e: unknown) => e)) as ExportError

    expect(error).toBeInstanceOf(ExportError)
    expect(error.message).toBe('video encoder failed')
    expect(
      error.exportLog.some((e) => e.detail === 'Encoder error during backpressure: video encoder failed')
    ).toBe(true)
  })

  it('wraps a muxer failure in an ExportError carrying the log', async () => {
    getMediabunnyState().finalizeError = new Error('muxer exploded')

    const error = (await run().catch((e: unknown) => e)) as ExportError

    expect(error).toBeInstanceOf(ExportError)
    expect(error.message).toBe('muxer exploded')
    expect(error.frameIndex).toBe(6)
    expect(error.exportLog[0]).toMatchObject({ phase: 'init' })
    expect(webcodecs.videoEncoders[0].state).toBe('closed')
  })

  // ESCSUITE-499, as on the WebM side: nobody awaits an `output:` callback,
  // so a packet the muxer refuses must fail the export, not reject into the
  // page. (The WebM side's other case, a write still in flight when Cancel
  // closes the stream, has no MP4 twin: this exporter never cancels its Output.)
  it('fails the export with the muxer\'s refusal of an audio packet, before finalizing (ESCSUITE-499)', async () => {
    getMediabunnyState().addError = new Error('Audio parameters must remain constant')
    getMediabunnyState().addErrorKind = 'audio'
    mixAudio.mockResolvedValue(audioFor(0.2))

    const failure = await run().catch((e: unknown) => e)

    expect(failure).toBeInstanceOf(ExportError)
    expect((failure as ExportError).message).toContain('Audio parameters must remain constant')
    expect(lastMediabunnyOutput().finalizeCalls).toBe(0)
  })

  it('fails the export with the muxer\'s refusal of a packet still being added at the flush, instead of reporting success (ESCSUITE-499)', async () => {
    // The pre-finalize check cannot see a packet whose add() is still in the
    // muxer when it runs (a real encoder's flush() does not wait for its
    // callbacks). Hold the last frame's add past that check, then refuse it.
    let release = () => {}
    const failure = await run({
      onProgress: (p) => {
        if (p.message?.startsWith('Encoding frame 5/')) {
          getMediabunnyState().addGate = new Promise<void>((resolve) => (release = resolve))
        }
        if (p.phase === 'muxing') {
          getMediabunnyState().addError = new Error('Timestamps must be monotonically increasing')
          release()
        }
      },
    }).catch((e: unknown) => e)

    expect(failure).toBeInstanceOf(ExportError)
    expect((failure as ExportError).message).toContain('Timestamps must be monotonically increasing')
    expect(lastMediabunnyOutput().finalizeCalls).toBe(1)
  })

  it('fails the export with the muxer\'s refusal of a packet, instead of an unhandled rejection (ESCSUITE-499)', async () => {
    // At the next frame, as an encoder error is: not first at the flush, which
    // the real VideoEncoder resolves without waiting for its callbacks.
    getMediabunnyState().addError = new Error('Video sample size must remain constant')

    const failure = await run().catch((e: unknown) => e)

    expect(failure).toBeInstanceOf(ExportError)
    expect((failure as ExportError).message).toContain('Video sample size must remain constant')
    expect(webcodecs.videoEncoders[0].encodes.length).toBeLessThan(6)
    expect(webcodecs.videoEncoders[0].flushes).toBe(0)
    expect(lastMediabunnyOutput().finalizeCalls).toBe(0)
  })
})

describe('exportToMP4 loudness (ESCSUITE-292)', () => {
  /** Planar stereo 1 kHz sine at `peakDbfs`, `seconds` long — a stereo sine reads at its peak level in LUFS. */
  const toneMix = (seconds: number, peakDbfs: number) => {
    const mix = audioFor(seconds)
    const a = 10 ** (peakDbfs / 20)
    for (let i = 0; i < mix[0].length; i++) {
      const v = a * Math.sin((2 * Math.PI * 1000 * i) / SAMPLE_RATE)
      mix[0][i] = v
      mix[1][i] = v
    }
    return mix
  }
  const clips = [makeClip({ duration: 1, endTime: 1 })]
  /** Left channel of the first encoded chunk, as the encoder was handed it. */
  const encodedLeft = (i: number) => webcodecs.audioData[0].data[i]

  it('measures the mix it encodes, and leaves the sound alone with normalising off', async () => {
    mixAudio.mockResolvedValue(toneMix(1, -30))

    const { loudness } = await run({ clips })

    expect(loudness).toEqual({
      measuredLufs: expect.closeTo(-30, 1),
      truePeakDbtp: expect.closeTo(-30, 1),
      gainDb: 0,
      targetLufs: null,
      limited: false,
    })
    expect(encodedLeft(12)).toBeCloseTo(10 ** (-30 / 20) * Math.sin((2 * Math.PI * 12) / 48), 6)
  })

  it('normalises the mix onto the target before the encoder is fed', async () => {
    mixAudio.mockResolvedValue(toneMix(1, -30))

    const { loudness } = await run({ clips, options: { loudnessTarget: -16 } })

    expect(loudness?.targetLufs).toBe(-16)
    expect(loudness?.gainDb).toBeCloseTo(14, 1)
    expect(loudness?.limited).toBe(false)
    const g = 10 ** (loudness!.gainDb / 20)
    expect(encodedLeft(12)).toBeCloseTo(g * 10 ** (-30 / 20) * Math.sin((2 * Math.PI * 12) / 48), 5)
  })

  it('measures only the range it exports', async () => {
    // The first half second 4 dB quieter than the second: both halves pass the
    // gates, so the whole mix reads ≈ −21.8 LUFS, the exported second half the
    // tone's own −20.
    const whole = toneMix(1, -20)
    for (let i = 0; i < SAMPLE_RATE / 2; i++) for (const ch of whole) ch[i] *= 10 ** (-4 / 20)
    // The mixer returns only the range it was asked for (ESCSUITE-367).
    mixAudio.mockImplementation(async (_clips, _tracks, _duration, _progress, range) =>
      range ? whole.map((ch) => ch.slice(range.start * SAMPLE_RATE, range.end * SAMPLE_RATE)) : whole
    )

    const { loudness } = await run({ clips, options: { timeRange: { start: 0.5, end: 1 } } })

    expect(loudness?.measuredLufs).toBeCloseTo(-20, 1)
  })

  it('says nothing about a mix with no measurable sound', async () => {
    mixAudio.mockResolvedValue(audioFor(1))

    const { loudness } = await run({ clips, options: { loudnessTarget: -14 } })

    expect(loudness).toBeUndefined()
  })

  // Fix round 3: on the no-AAC arm the export must still settle — with the
  // loudness choice off and with a target — rather than wait on a mix it
  // never made. Bounded, so a hang fails here instead of hanging the run.
  it.each([undefined, -14] as const)('completes without AAC, loudnessTarget %s', async (loudnessTarget) => {
    mixAudio.mockResolvedValue(toneMix(1, -30))
    webcodecs.audio.answer = () => false
    const progress: ExportProgress[] = []

    const result = await Promise.race([
      run({ clips, options: { loudnessTarget }, onProgress: (p) => progress.push(p) }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('export did not settle in 4 s')), 4000)),
    ])

    expect(result.audio).toBe(false)
    expect(result.loudness).toBeUndefined()
    expect(progress[progress.length - 1].phase).toBe('complete')
  })

  it('measures nothing when this browser cannot encode the sound', async () => {
    mixAudio.mockResolvedValue(toneMix(1, -30))
    webcodecs.audio.answer = () => false

    const { loudness } = await run({ clips, options: { loudnessTarget: -14 } })

    expect(loudness).toBeUndefined()
  })

  // ESCSUITE-301: the measurement is sliced, yields between slices and says
  // what it is doing through the export's own progress channel — about 2 s of
  // audio per report, so 5 s of mix is three slices and a final report.
  it('reports measuring the loudness between the mix and the media load, without going backwards', async () => {
    mixAudio.mockResolvedValue(toneMix(5, -30))
    const progress: ExportProgress[] = []

    await run({ clips, onProgress: (p) => progress.push(p) })

    const measuring = progress.filter((p) => p.phase === 'measuring-loudness')
    expect(measuring.map((p) => p.message)).toEqual(Array(4).fill('Measuring loudness…'))
    expect(measuring.map((p) => p.progress)).toEqual([10.8, 11.6, 12, 12].map((v) => expect.closeTo(v, 9)))
    const first = progress.indexOf(measuring[0])
    const last = progress.indexOf(measuring[measuring.length - 1])
    expect(progress[first - 1].message).toBe('Extracting audio...')
    expect(progress[last + 1].message).toBe('Loading media files...')
    const upToNext = progress.slice(0, last + 2).map((p) => p.progress)
    expect(upToNext).toEqual([...upToNext].sort((a, b) => a - b))
  })

  it('stops a cancelled export inside the measurement, before any encoder is built', async () => {
    mixAudio.mockResolvedValue(toneMix(5, -30))
    const controller = new AbortController()
    const progress: ExportProgress[] = []
    const onProgress = (p: ExportProgress) => {
      progress.push(p)
      if (progress.filter((q) => q.phase === 'measuring-loudness').length === 2) controller.abort()
    }

    await expect(run({ clips, onProgress, signal: controller.signal })).rejects.toBeInstanceOf(ExportAbortedError)

    // Rejected at the next boundary: no third slice was measured or reported.
    expect(progress.filter((p) => p.phase === 'measuring-loudness').map((p) => p.progress))
      .toEqual([10.8, 11.6].map((v) => expect.closeTo(v, 9)))
    expect(progress.some((p) => p.message === 'Loading media files...')).toBe(false)
    expect(webcodecs.videoEncoders).toHaveLength(0)
    expect(webcodecs.audioEncoders).toHaveLength(0)
  })
})

// ESCSUITE-316 (U-2) / ESCSUITE-325: `HTMLVideoFrameSource.create` used to await
// the element's `loadeddata` / `error` with no deadline, so a WebM source
// (never offered to the decode worker) whose file the browser neither decodes
// nor rejects hung the export forever, with Cancel the only way out. It now has
// the import probe's 15 s deadline (ESCSUITE-249), and the export fails by name
// rather than skipping a clip the file would silently lose.
describe('a <video> fallback source that never loads (ESCSUITE-316, 325)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('fails the export by name within 15 s, the element torn down', async () => {
    await storeSource('video1', 'video/webm')
    media.script({ video: { silent: true } })
    vi.useFakeTimers()
    let failure: unknown
    void run().catch((e) => (failure = e))
    await vi.advanceTimersByTimeAsync(14_999)
    expect(failure).toBeUndefined()
    await vi.advanceTimersByTimeAsync(2)
    expect(failure).toBeInstanceOf(ExportError)
    expect((failure as ExportError).message).toBe(
      'Could not read test.mp4 \u2014 the browser did not report its metadata within 15 s'
    )
    const video = media.videos[0]
    expect(video.onloadeddata).toBeNull()
    expect(video.onerror).toBeNull()
    expect(video.load).toHaveBeenCalledTimes(1)
  })

  it('releases an already-loaded image source when a later video times out', async () => {
    await storeSource('image1', 'image/png')
    await storeSource('video1', 'video/webm')
    media.script({ video: { silent: true } })
    vi.useFakeTimers()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    let failure: unknown
    void run({
      clips: [
        makeClip({ id: 'c1', sourceVideoId: 'image1', duration: CLIP_DURATION, endTime: CLIP_DURATION }),
        makeClip({ id: 'c2', sourceVideoId: 'video1', duration: CLIP_DURATION, endTime: CLIP_DURATION }),
      ],
      sources: [
        makeSourceVideo({ id: 'image1', mediaType: 'image' }),
        makeSourceVideo({ id: 'video1', mediaType: 'video' }),
      ],
    }).catch((e) => (failure = e))
    await vi.advanceTimersByTimeAsync(15_100)
    expect(failure).toBeInstanceOf(ExportError)
    expect((failure as ExportError).message).toContain('Could not read test.mp4')
    expect(media.images).toHaveLength(1)
    expect(revoke.mock.calls.filter((c) => c[0] === media.images[0].src)).toHaveLength(1)
    revoke.mockRestore()
  })

  it('succeeds when the source loads at 14.9 s, the timer cleared', async () => {
    await storeSource('video1', 'video/webm')
    media.script({ video: { silent: true } })
    vi.useFakeTimers()
    const set = vi.spyOn(globalThis, 'setTimeout')
    const clear = vi.spyOn(globalThis, 'clearTimeout')
    let outcome: string | undefined
    void run().then(
      () => (outcome = 'resolved'),
      (e) => (outcome = `rejected: ${e}`)
    )
    await vi.advanceTimersByTimeAsync(14_900)
    const deadlineIndex = set.mock.calls.findIndex((c) => c[1] === 15_000)
    expect(deadlineIndex).toBeGreaterThanOrEqual(0)
    const deadline = set.mock.results[deadlineIndex].value
    media.videos[0].dispatchEvent(new Event('loadeddata'))
    for (let i = 0; i < 20 && outcome === undefined; i++) await vi.advanceTimersByTimeAsync(5_000)
    // The deadline's own handle is cleared exactly once, and the export finishes.
    expect(clear.mock.calls.filter((c) => c[0] === deadline)).toHaveLength(1)
    expect(outcome).toBe('resolved')
    set.mockRestore()
    clear.mockRestore()
  })
})

// ESCSUITE-293: a caption is an ordinary text clip on the `kind: 'captions'`
// track, so it is burned in by the same text renderer as any title — while its
// cue is up, and not a frame before or after. No renderer change was needed;
// this pins that it stays that way.
describe('burning in captions (ESCSUITE-293)', () => {
  /** The index of every frame that drew `text`, frames being counted by their one `setTransform`. */
  const framesDrawing = (text: string): number[] => {
    const hits: number[] = []
    let frame = -1
    for (const call of ctx().calls) {
      if (call.method === 'setTransform') frame++
      if (call.method === 'fillText' && call.args[0] === text && hits[hits.length - 1] !== frame) hits.push(frame)
    }
    return hits
  }

  it('draws a caption while its cue is up, and not before or after it', async () => {
    const clips = [
      makeClip({ duration: 0.4, endTime: 0.4 }),
      makeClip({
        id: 'caption',
        sourceVideoId: '',
        trackId: 'captions',
        overlayType: 'text',
        textData: { ...DEFAULT_TEXT_OVERLAY_DATA, ...captionStyleFor({ width: 640, height: 360 }), text: 'Burned in' },
        timelinePosition: 0.15,
        duration: 0.1,
        endTime: 0.1,
      }),
    ]
    const tracks = [makeTrack(), makeTrack({ id: 'captions', name: 'Captions', index: 1, kind: 'captions' })]

    await run({ clips, tracks })

    expect(framesDrawing('Burned in')).toEqual([5, 6, 7])
  })
})

// ESCSUITE-473: two visible caption tracks with cues up at once are burned in
// stacked — the original above, the translation in the caption spot below —
// exactly as the preview draws them (`core/captionStack.ts`).
describe('burning in two caption tracks (ESCSUITE-473)', () => {
  it('stacks them without overlapping, and draws one alone in its own place', async () => {
    const style = captionStyleFor({ width: 640, height: 360 })
    const cue = (id: string, trackId: string, text: string) =>
      makeClip({
        id, sourceVideoId: '', trackId, overlayType: 'text',
        textData: { ...DEFAULT_TEXT_OVERLAY_DATA, ...style, text },
        timelinePosition: 0.15, duration: 0.1, endTime: 0.1,
      })
    const clips = [makeClip({ duration: 0.4, endTime: 0.4 }), cue('en', 'captions', 'Hello'), cue('es', 'spanish', 'Hola')]
    const tracks = (spanishVisible: boolean) => [
      makeTrack(),
      makeTrack({ id: 'captions', name: 'Captions', index: 2, kind: 'captions', language: 'en' }),
      makeTrack({ id: 'spanish', name: 'Captions (Spanish)', index: 1, kind: 'captions', language: 'es', visible: spanishVisible }),
    ]
    const ysOf = (text: string) => [
      ...new Set(ctx().calls.filter((call) => call.method === 'fillText' && call.args[0] === text).map((call) => call.args[2] as number)),
    ]

    await run({ clips, tracks: tracks(true) })
    expect(ysOf('Hola')).toEqual([style.y * 360])
    const [stacked] = ysOf('Hello')
    expect(ysOf('Hello')).toHaveLength(1)
    expect(style.y * 360 - stacked).toBeGreaterThanOrEqual(1.8 * style.fontSize)

    await run({ clips, tracks: tracks(false) })
    expect(ysOf('Hola')).toEqual([])
    expect(ysOf('Hello')).toEqual([style.y * 360])
  })
})

// ESCSUITE-305: the in-page MP4 path seeks a <video> exactly as the element
// exporters do, and on Firefox a Cues-less WebM source wedged it the same way:
// every frame handed back an element with no picture. It fails by name.
describe('exportToMP4 on a source that cannot seek', () => {
  it('fails by name instead of finishing a black file', async () => {
    media.script({ video: { videoWidth: 640, videoHeight: 360, wedgeSeekAt: (t) => t > 0.02 } })

    const error = await runWedged(() =>
      run({ sources: [makeSourceVideo({ width: 640, height: 360, name: 'take.webm' })] })
    )

    expect(error).toBeInstanceOf(ExportError)
    expect(error).toMatchObject({
      code: 'SOURCE_NOT_SEEKABLE',
      message:
        'This browser cannot read "take.webm" frame by frame (its seeks never completed). Re-save the recording in ESCAPECRAFT, or export in Chrome or Edge.',
      frameIndex: 3,
    })
    expect(webcodecs.videoEncoders[0].encodes).toHaveLength(3)
  })

  // Both sides are fetched together. One rejecting must leave the other
  // with a rejection handler even if it is still seeking.
  it('fails by name with no unhandled rejection when a transition frame is refused', async () => {
    await storeSource('video2')
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      media.script({ video: { videoWidth: 640, videoHeight: 360, wedgeSeekAt: (t) => t > 0.02 } })
      const clips = [
        makeClip({ id: 'a', duration: 1, endTime: 1, transition: { type: 'fade', duration: 0.5 } }),
        makeClip({ id: 'b', sourceVideoId: 'video2', duration: 1, endTime: 1, timelinePosition: 1 }),
      ]
      const sources = [
        makeSourceVideo({ width: 640, height: 360, name: 'take.webm' }),
        makeSourceVideo({ id: 'video2', width: 640, height: 360 }),
      ]

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      let error: unknown
      try {
        let settled = false
        run({ clips, sources, options: { timeRange: { start: 0.5, end: 0.8 } } }).then(
          () => { settled = true },
          (e: unknown) => { error = e; settled = true }
        )
        for (let i = 0; i < 200 && !settled; i++) await vi.advanceTimersByTimeAsync(100)
        // Run out the fetch still waiting on its seek when the export failed,
        // so a rejection nobody handles has the chance to happen.
        await vi.advanceTimersByTimeAsync(2_000)
      } finally {
        vi.useRealTimers()
      }
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(error).toBeInstanceOf(ExportError)
      expect(error).toMatchObject({ code: 'SOURCE_NOT_SEEKABLE', message: expect.stringContaining('"take.webm"') })
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})

it('ESCSUITE-694: keeps two independent playheads through a cross-track fade', async () => {
  await run({ ...crossTrackFade(), options: { timeRange: { start: 0.75, end: 0.76 } } })
  const draws = ctx().argsFor('drawImage')
  expect(draws).toHaveLength(2)
  expect(draws[0][0]).not.toBe(draws[1][0])
  expect((draws[0][0] as HTMLVideoElement).currentTime).toBeCloseTo(0.75, 2)
  expect((draws[1][0] as HTMLVideoElement).currentTime).toBeCloseTo(6.5, 2)
})
