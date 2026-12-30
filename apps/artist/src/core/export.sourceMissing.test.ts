// ESCSUITE-330: an export whose clip's source has no stored bytes fails by name.
//
// Another tab's Clear All deletes the bytes a project in this tab still uses.
// The element loader skipped such a source without a word, the frame loop drew
// nothing for its clip, and the export reported "Export complete!" over black
// frames (ESCSUITE-311 O-U2, reproduced on the production layout). The MP4 load
// loop had the same shape. Now all three exporters refuse with one ExportError
// naming the source and carrying `code: 'SOURCE_MISSING'` — the headless kit
// fails such a job as a permanent input error — and release what they loaded.
//
// This is not a load failure (ESCSUITE-325 / 328): there the bytes exist and the
// browser cannot read them. Here there is
// nothing to try, in any exporter.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderFramePng } from './exportFrame'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { exportToMP4 } from './exportMP4'
import { exportToWebM } from './exportWebM'
import { exportToGIF } from './exportGIF'
import { ExportError, type ExportResult } from './exportTypes'
import { storeVideo } from './storage'
import { resetMediabunnyDouble } from '../test/doubles/mediabunny'
import {
  installCanvasDouble,
  installOffscreenCanvasDouble,
  uninstallCanvasDouble,
  type OffscreenCanvasDouble,
} from '../test/doubles/canvas'
import { installMediaElementDoubles, type MediaDoubles } from '../test/doubles/media'
import {
  VideoFrameDouble,
  installWebCodecsDoubles,
  resetFrameRegistry,
  type WebCodecsDoubles,
} from '../test/doubles/webcodecs'
import { makeClip, makeExportOptions, makeSourceVideo, makeTrack } from '../test/fixtures/clipFixtures'
import type { Clip, ExportOptions, SourceVideo } from '../store/types'

type ExportFormat = ExportOptions['format']

vi.mock('mediabunny', async (importOriginal) => {
  const { createMediabunnyDouble } = await import('../test/doubles/mediabunny')
  return { ...await importOriginal<typeof import('mediabunny')>(), ...createMediabunnyDouble() }
})

vi.mock('./audioMixer', () => ({
  extractAndMixAudio: vi.fn(async () => null),
}))

// jsdom's user agent is not a measured decode-worker engine (ESCSUITE-254).
vi.mock('./workerDecodeEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./workerDecodeEngine')>()),
  isMeasuredWorkerDecodeEngine: () => true,
}))

const { gif, worker } = vi.hoisted(() => ({
  gif: { writers: 0, frames: 0 },
  worker: { loaded: [] as string[], terminated: 0, refuses: false as boolean | string },
}))

vi.mock('./gifEncoder', () => ({
  GIF_MAX_COLORS: 256,
  createGifWriter: () => {
    gif.writers += 1
    return {
      addFrame: () => {
        gif.frames += 1
      },
      bytesWritten: () => gif.frames * 100,
      finish: () => new Uint8Array(gif.frames * 100),
    }
  },
}))

/** A decode worker stand-in that takes every source and answers every frame. */
class AnsweringDecodeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent) => void) | null = null

  constructor() {
    setTimeout(() => this.reply({ type: 'WORKER_READY' }), 0)
  }

  postMessage(request: { type: string; sourceId: string; timestamp: number; requestId: number }) {
    if (request.type === 'INIT_SOURCE') {
      if (worker.refuses === true || worker.refuses === request.sourceId) {
        setTimeout(() => this.reply({ type: 'ERROR', error: 'Unsupported codec', fatal: true, sourceId: request.sourceId }), 0)
        return
      }
      worker.loaded.push(request.sourceId)
      const info = { sourceId: request.sourceId, duration: 10, width: 640, height: 360, codec: 'avc1.64001f', frameCount: 300, keyframeCount: 10 }
      setTimeout(() => this.reply({ type: 'SOURCE_READY', sourceId: request.sourceId, info }), 0)
    } else if (request.type === 'REQUEST_FRAME') {
      setTimeout(() => {
        const Frame = (globalThis as unknown as { VideoFrame: typeof VideoFrameDouble }).VideoFrame
        const frame = new Frame({ timestamp: request.timestamp * 1e6 })
        this.reply({ type: 'FRAME_READY', requestId: request.requestId, sourceId: request.sourceId, timestamp: request.timestamp, frame })
      }, 0)
    }
  }

  terminate() {
    worker.terminated += 1
  }

  private reply(data: unknown) {
    this.onmessage?.(new MessageEvent('message', { data }))
  }
}

type Run = (clips: Clip[], sources: SourceVideo[]) => Promise<ExportResult>

function exporter(fn: typeof exportToMP4, format: ExportFormat): Run {
  return (clips, sources) =>
    fn(clips, sources, makeExportOptions({ format, resolution: 'project' }), vi.fn(), [makeTrack()], undefined, {
      width: 640,
      height: 360,
    })
}

const EXPORTERS: Array<[ExportFormat, Run]> = [
  ['mp4', exporter(exportToMP4, 'mp4')],
  ['webm', exporter(exportToWebM, 'webm')],
  ['gif', exporter(exportToGIF, 'gif')],
]

const CLIP_DURATION = 0.2

/** The refusal's sentence for a source known by `name`. */
const missing = (name: string) =>
  `The media for "${name}" is no longer in storage (it was removed in another window or by Clear All); remove the clip or re-import the file`

function clipOf(sourceVideoId: string, n = 1): Clip {
  return makeClip({
    id: `c${n}`,
    sourceVideoId,
    duration: CLIP_DURATION,
    endTime: CLIP_DURATION,
    timelinePosition: (n - 1) * CLIP_DURATION,
  })
}

function sourceOf(id: string, name: string, extra: Partial<SourceVideo> = {}): SourceVideo {
  return makeSourceVideo({ id, name, width: 640, height: 360, mimeType: 'video/mp4', ...extra })
}

/** Nothing reached an encoder: no video encoder built (MP4, WebM), no GIF writer. */
function nothingEncoded(): boolean {
  return webcodecs.videoEncoders.length === 0 && gif.writers === 0
}

let webcodecs: WebCodecsDoubles
let offscreen: OffscreenCanvasDouble
let media: MediaDoubles
let spies: Array<{ mockRestore: () => void }> = []
/** Restored by hand, not with vi.unstubAllGlobals() (ESCSUITE-119). */
const realWorker = globalThis.Worker

beforeEach(async () => {
  worker.loaded = []
  worker.terminated = 0
  worker.refuses = false
  gif.writers = 0
  gif.frames = 0
  globalThis.Worker = AnsweringDecodeWorker as unknown as typeof Worker
  resetMediabunnyDouble()
  resetFrameRegistry()
  installCanvasDouble()
  offscreen = installOffscreenCanvasDouble()
  media = installMediaElementDoubles({ video: { videoWidth: 640, videoHeight: 360 } })
  webcodecs = installWebCodecsDoubles()
  spies = [
    vi.spyOn(console, 'log').mockImplementation(() => {}),
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
  ]
  vi.mocked(URL.revokeObjectURL).mockClear()
  await storeVideo('kept', new Blob([new Uint8Array(8)], { type: 'video/mp4' }), sourceOf('kept', 'Kept take'))
  // A row the browser still holds with no bytes in it.
  await storeVideo('husk', undefined as unknown as Blob, sourceOf('husk', 'Husk take'))
})

afterEach(() => {
  globalThis.Worker = realWorker
  webcodecs.uninstall()
  media.uninstall()
  offscreen.uninstall()
  uninstallCanvasDouble()
  resetFrameRegistry()
  for (const s of spies) s.mockRestore()
})

describe.each(EXPORTERS)('a %s export whose clip\'s source has no stored bytes (ESCSUITE-330)', (format, run) => {
  it('fails by the source\'s name with SOURCE_MISSING, encoding nothing', async () => {
    const error = await run([clipOf('gone')], [sourceOf('gone', 'Probe 311 take')]).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ExportError)
    expect((error as ExportError).message).toBe(missing('Probe 311 take'))
    expect((error as ExportError).code).toBe('SOURCE_MISSING')
    // The trail says what happened, as every other refusal's does.
    expect((error as ExportError).exportLog[(error as ExportError).exportLog.length - 1]).toMatchObject({ phase: 'error', detail: missing('Probe 311 take') })
    expect(nothingEncoded()).toBe(true)
    expect(media.videos).toHaveLength(0)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    // The MP4 export's decode worker exists by now, and goes with the refusal.
    expect(worker.terminated).toBe(format === 'mp4' ? 1 : 0)
  })

  it('names the id when the exporter was not handed the source\'s record', async () => {
    const error = await run([clipOf('gone')], []).catch((e: unknown) => e)

    expect((error as ExportError).message).toBe(missing('gone'))
    expect((error as ExportError).code).toBe('SOURCE_MISSING')
  })

  it('refuses a row that exists but holds no bytes the same way', async () => {
    const error = await run([clipOf('husk')], [sourceOf('husk', 'Husk take')]).catch((e: unknown) => e)

    expect((error as ExportError).message).toBe(missing('Husk take'))
    expect((error as ExportError).code).toBe('SOURCE_MISSING')
    expect(nothingEncoded()).toBe(true)
  })

  it('refuses by the second source\'s name, releasing the first source it had loaded', async () => {
    const error = await run(
      [clipOf('kept', 1), clipOf('gone', 2)],
      [sourceOf('kept', 'Kept take'), sourceOf('gone', 'Gone take')]
    ).catch((e: unknown) => e)

    expect((error as ExportError).message).toBe(missing('Gone take'))
    expect((error as ExportError).code).toBe('SOURCE_MISSING')
    expect(nothingEncoded()).toBe(true)
    if (format === 'mp4') {
      // The first source went to the decode worker, which is released once.
      expect(worker.loaded).toEqual(['kept'])
      expect(worker.terminated).toBe(1)
    } else {
      // The first source's element, its object URL revoked once and paused.
      expect(media.videos).toHaveLength(1)
      // The URL the element was given: by now it has been emptied (ESCSUITE-538).
      const src = media.srcAssignments[0]
      expect(src).toMatch(/^blob:/)
      expect(vi.mocked(URL.revokeObjectURL).mock.calls.filter(([url]) => url === src)).toHaveLength(1)
      expect(media.videos[0].pause).toHaveBeenCalled()
    }
  })

  it.each([
    ['an audio-only', 'audio' as const],
    ['an image', 'image' as const],
  ])('refuses %s source with no bytes too', async (_label, mediaType) => {
    const error = await run(
      [clipOf('kept', 1), clipOf('gone', 2)],
      [sourceOf('kept', 'Kept take'), sourceOf('gone', 'Gone file', { mediaType })]
    ).catch((e: unknown) => e)

    expect((error as ExportError).message).toBe(missing('Gone file'))
    expect((error as ExportError).code).toBe('SOURCE_MISSING')
  })

  it('completes when the byteless source is in the library but on no clip', async () => {
    const result = await run([clipOf('kept')], [sourceOf('kept', 'Kept take'), sourceOf('gone', 'Gone take')])

    expect(result.blob.size).toBeGreaterThan(0)
  })
})

// Read real container headers. The video element can play the sound of
// either file, even when the second one's video codec is unsupported.
describe.each(['mp4', 'webm', 'gif', 'png'] as const)('%s with zero picture dimensions (ESCSUITE-695, 719)', format => {
  it.each(['video', undefined] as const)('checks the tracks with mediaType %s', async mediaType => {
    async function render(name: string, mimeType: string) {
      const source = sourceOf('kept', name, { mediaType, mimeType, width: 1920, height: 1080 })
      const path = fileURLToPath(new URL('../../../e2e/fixtures/av/' + name, import.meta.url))
      await storeVideo('kept', new Blob([new Uint8Array(readFileSync(path))], { type: mimeType }), source)
      // WebKit can fire image.onload for an unsupported MP4 while drawing
      // transparent pixels. A known video must never take that fallback.
      media.script({ video: { videoWidth: 0, videoHeight: 0 } })
      // The MP4 export's decode worker reads neither the codec nor a WebM, and
      // hands the file to a <video>.
      worker.refuses = true
      const clips = [clipOf('kept')]
      if (format === 'png') return renderFramePng({ clips, tracks: [makeTrack()], sourceVideos: [source], time: 0 })
      const run = exporter(({ mp4: exportToMP4, webm: exportToWebM, gif: exportToGIF })[format], format)
      return (await run(clips, [source])).blob
    }
    await expect(render('unsupported-picture.mp4', 'video/mp4')).rejects.toThrow('Could not read unsupported-picture.mp4')
    await expect(render('program.mpg', 'video/mpeg')).rejects.toThrow('Could not read program.mpg')
    expect(nothingEncoded()).toBe(true)
    const blob = await render('narration.webm', 'video/webm;codecs=vp9,opus')
    expect(blob.size).toBeGreaterThan(0)
    expect(media.images).toHaveLength(0)
  })
})

describe.each(EXPORTERS)('unreadable input in %s (ESCSUITE-695, 719)', (format, run) => {
  beforeEach(() => {
    worker.refuses = true
  })

  it('refuses a required video whose audio loads with no picture', async () => {
    const source = sourceOf('kept', 'speech.mp4', { mediaType: 'video' })
    media.script({ video: { videoWidth: 0, videoHeight: 0 }, image: { fail: true } })
    await expect(run([clipOf('kept')], [source])).rejects.toThrow('Could not read speech.mp4')
    // Only the element loader tries an untyped source as an image as well.
    expect(media.images).toHaveLength(format === 'mp4' ? 0 : 1)
    expect(nothingEncoded()).toBe(true)
    expect(gif.frames).toBe(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(format === 'mp4' ? 1 : 2)
  })

  it('keeps a real audio-only source without asking a picture decoder to load it', async () => {
    const source = sourceOf('kept', 'speech.wav', { mediaType: 'audio', mimeType: 'audio/wav' })
    const result = await run([clipOf('kept')], [source])
    expect(result.blob.size).toBeGreaterThan(0)
    expect(media.videos).toHaveLength(0)
  })

  it.each([
    ['unsupported.avi', 'video/x-msvideo', 'video' as const],
    ['damaged.png', 'image/png', 'image' as const],
  ])('names %s, logs the failure and never starts encoding', async (name, mimeType, mediaType) => {
    const source = sourceOf('bad', name, { mimeType, mediaType })
    await storeVideo('bad', new Blob([new Uint8Array(8)], { type: mimeType }), source)
    media.script({ video: { fail: true }, image: { fail: true } })
    const error = await run([clipOf('bad')], [source]).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ExportError)
    expect((error as ExportError).message).toContain('Could not read ' + name)
    expect((error as ExportError).code).not.toBe('SOURCE_MISSING')
    const log = (error as ExportError).exportLog
    expect(log[log.length - 1]).toMatchObject({ phase: 'error', detail: (error as Error).message })
    expect(nothingEncoded()).toBe(true)
    expect(gif.frames).toBe(0)
  })
})

describe.each([['webm', exportToWebM], ['gif', exportToGIF]] as const)('pictures needed in a %s range (ESCSUITE-695)', (format, encode) => {
  it.each([false, true])('checks a future picture only when its transition needs it (fade %s)', async fade => {
    const later = sourceOf('still', 'next.png', { mediaType: 'image', mimeType: 'image/png' })
    await storeVideo('still', new Blob(['bad png'], { type: 'image/png' }), later)
    media.script({ image: { fail: true } })
    const first = clipOf('kept')
    if (fade) first.transition = { type: 'fade', duration: CLIP_DURATION }
    const output = encode([first, clipOf('still', 2)], [sourceOf('kept', 'first.webm'), later],
      makeExportOptions({ format, timeRange: { start: 0, end: 0.15 } }), vi.fn(), [makeTrack()])
    if (fade) await expect(output).rejects.toThrow('Could not read next.png')
    else await expect(output).resolves.toBeDefined()
  })
})

// ESCSUITE-719: a picture nobody will see is not a reason to refuse an export
// that finished before. A `<video>` that loads only the sound says nothing is
// wrong with the file but its picture.
describe('an MP4 export of a source whose picture cannot be decoded (ESCSUITE-719)', () => {
  const unreadable = sourceOf('bad', 'legacy.mp4', { mediaType: 'video' })

  function encode(clips: Clip[], tracks = [makeTrack()]): Promise<ExportResult> {
    return exportToMP4(clips, [sourceOf('kept', 'Kept take'), unreadable],
      makeExportOptions({ format: 'mp4', timeRange: { start: 0, end: 0.15 } }), vi.fn(), tracks)
  }

  beforeEach(async () => {
    worker.refuses = 'bad'
    await storeVideo('bad', new Blob([new Uint8Array(8)], { type: 'video/mp4' }), unreadable)
    media.script({ video: { videoWidth: 0, videoHeight: 0 } })
  })

  it('refuses when an exported frame shows it', async () => {
    await expect(encode([clipOf('bad')])).rejects.toThrow('Could not read legacy.mp4')
    expect(nothingEncoded()).toBe(true)
  })

  it('exports when it is outside the exported range', async () => {
    const result = await encode([clipOf('kept'), clipOf('bad', 2)])
    expect(result.blob.size).toBeGreaterThan(0)
  })

  it('exports when its track is hidden', async () => {
    const hidden = { ...clipOf('bad'), id: 'hidden', trackId: 'track-2' }
    const result = await encode([clipOf('kept'), hidden], [makeTrack(), makeTrack({ id: 'track-2', index: 1, visible: false })])
    expect(result.blob.size).toBeGreaterThan(0)
  })
})
