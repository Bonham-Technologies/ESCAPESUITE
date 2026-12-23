// Export Frame (ESCSUITE-568): the playhead's frame as a PNG at the project's
// resolution, drawn by the export renderer.
//
// The pin that matters is the second block: the frame's draw calls are the
// ones the GIF exporter makes for its frame at the same time, so the still is
// what an export holds there, not something drawn its own way. Real storage,
// real renderer, real `elementFrames`; doubles for the media elements, the 2D
// context and the GIF encoder (whose output is not what is compared).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  canCopyPng,
  copyPngToClipboard,
  exportFrameTime,
  frameFileName,
  frameSize,
  PNG_FILE_TYPE,
  renderFramePng,
  type FrameRequest,
} from './exportFrame'
import { exportToGIF } from './exportGIF'
import { storeVideo } from './storage'
import { captionStyleFor } from './captions'
import {
  failNextGetContext,
  getCanvasContext,
  installCanvasDouble,
  setDefaultToBlobResult,
  uninstallCanvasDouble,
  type CanvasCall,
  type RecordingCanvasRenderingContext2D,
} from '../test/doubles/canvas'
import { installMediaElementDoubles, type MediaDoubles } from '../test/doubles/media'
import { crossTrackFade, makeClip, makeExportOptions, makeSourceVideo, makeTrack } from '../test/fixtures/clipFixtures'
import type { Clip, Track } from '../store/types'
import { DEFAULT_TEXT_OVERLAY_DATA } from '../store/types'

vi.mock('./gifEncoder', () => ({
  GIF_MAX_COLORS: 256,
  createGifWriter: () => ({
    addFrame: () => {},
    bytesWritten: () => 0,
    finish: () => new Uint8Array(1),
  }),
}))

const RESOLUTION = { width: 640, height: 360 }

/** A media clip under a title, a hidden track's title and a caption, all up at 0.5 s. */
function scene(): { clips: Clip[]; tracks: Track[] } {
  const text = (id: string, trackId: string, words: string, style = {}) =>
    makeClip({
      id,
      sourceVideoId: '',
      trackId,
      overlayType: 'text',
      textData: { ...DEFAULT_TEXT_OVERLAY_DATA, ...style, text: words },
      duration: 2,
      endTime: 2,
    })
  return {
    clips: [
      makeClip({ duration: 2, endTime: 2 }),
      text('title', 'titles', 'Visible title'),
      text('hidden', 'hidden', 'Hidden title'),
      text('caption', 'captions', 'A caption', captionStyleFor(RESOLUTION)),
    ],
    tracks: [
      makeTrack(),
      makeTrack({ id: 'titles', name: 'Titles', index: 1 }),
      makeTrack({ id: 'hidden', name: 'Hidden', index: 2, visible: false }),
      makeTrack({ id: 'captions', name: 'Captions', index: 3, kind: 'captions' }),
    ],
  }
}

function request(overrides: Partial<FrameRequest> = {}): FrameRequest {
  return {
    ...scene(),
    sourceVideos: [makeSourceVideo({ width: 640, height: 360 })],
    time: 0.5,
    projectResolution: RESOLUTION,
    ...overrides,
  }
}

/** Every canvas the code under test asked a context of, in order. */
let canvases: HTMLCanvasElement[]
let media: MediaDoubles
let warns: ReturnType<typeof vi.spyOn>
let restoreGetContext: () => void

/** The context of the frame canvas: the first canvas the call made. */
const frameCtx = (from = 0) => getCanvasContext(canvases[from])!

/**
 * A call with every element argument (a `<video>`, a scratch `<canvas>`)
 * replaced by its tag name: each render loads elements of its own, so the
 * objects differ while what is drawn from them does not.
 */
const normalise = (calls: CanvasCall[]) =>
  calls
    .filter((c) => c.method !== 'getImageData')
    .map((c) => ({
      method: c.method,
      args: c.args.map((a) => (a instanceof HTMLElement ? a.tagName : a)),
      state: c.state,
    }))

const texts = (ctx: RecordingCanvasRenderingContext2D) => ctx.argsFor('fillText').map((args) => args[0])

beforeEach(async () => {
  installCanvasDouble()
  setDefaultToBlobResult(new Blob(['png'], { type: 'image/png' }))
  canvases = []
  // Every canvas a context is asked of, in order: the frame's own comes first.
  const getContext = HTMLCanvasElement.prototype.getContext
  restoreGetContext = () => {
    HTMLCanvasElement.prototype.getContext = getContext
  }
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
    if (!canvases.includes(this)) canvases.push(this)
    return (getContext as (...a: unknown[]) => RenderingContext | null).apply(this, args)
  } as typeof HTMLCanvasElement.prototype.getContext
  media = installMediaElementDoubles({ video: { videoWidth: 640, videoHeight: 360 } })
  warns = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await storeVideo('video1', new Blob([new Uint8Array(8)], { type: 'video/webm' }), makeSourceVideo())
})

afterEach(() => {
  media.uninstall()
  restoreGetContext()
  uninstallCanvasDouble()
  warns.mockRestore()
  vi.restoreAllMocks()
})

describe('renderFramePng: size', () => {
  it('draws on a canvas of the project resolution and encodes it as PNG', async () => {
    const png = await renderFramePng(request())

    expect(png.type).toBe('image/png')
    expect(canvases[0].width).toBe(640)
    expect(canvases[0].height).toBe(360)
    expect(frameCtx().toBlobCalls).toEqual([{ type: 'image/png', quality: undefined }])
  })

  it('keeps an odd project resolution as it is: a PNG has no even-size rule', async () => {
    await renderFramePng(request({ projectResolution: { width: 1081, height: 721 } }))

    expect([canvases[0].width, canvases[0].height]).toEqual([1081, 721])
    // The raster is the project's own space, so nothing is scaled into it.
    expect(frameCtx().argsFor('setTransform')[0]).toEqual([1, 0, 0, 1, 0, 0])
  })

  it('is the project resolution whatever the source is', () => {
    const { clips, tracks } = scene()
    expect(frameSize(clips, tracks, [makeSourceVideo({ width: 1920, height: 1080 })], { width: 1080, height: 1920 }))
      .toEqual({ width: 1080, height: 1920 })
  })

  it('falls back to the bottom media clip’s source without a project resolution', () => {
    const { clips, tracks } = scene()
    expect(frameSize(clips, tracks, [makeSourceVideo({ width: 800, height: 600 })])).toEqual({ width: 800, height: 600 })
  })
})

describe('renderFramePng: the export renderer’s frame', () => {
  it('draws exactly what the GIF exporter draws for its frame at the same time', async () => {
    await renderFramePng(request({ time: 0.5 }))
    const still = normalise(frameCtx().calls)

    const before = canvases.length
    // One GIF frame, at 0.5 s: 15 fps over a third of a frame rounds up to one.
    const { clips, tracks } = scene()
    await exportToGIF(
      clips,
      [makeSourceVideo({ width: 640, height: 360 })],
      makeExportOptions({ format: 'gif', resolution: 'project', timeRange: { start: 0.5, end: 0.52 } }),
      vi.fn(),
      tracks,
      undefined,
      RESOLUTION
    )
    const exported = normalise(frameCtx(before).calls)

    expect(still.length).toBeGreaterThan(5)
    expect(still).toEqual(exported)
  })

  it('includes the visible title and the caption, and leaves out the hidden track', async () => {
    await renderFramePng(request())

    expect(texts(frameCtx())).toContain('Visible title')
    expect(texts(frameCtx())).toContain('A caption')
    expect(texts(frameCtx())).not.toContain('Hidden title')
    // The media clip is drawn too, from its <video>.
    expect(frameCtx().argsFor('drawImage').some((args) => args[0] instanceof HTMLVideoElement)).toBe(true)
  })

  it('draws the clips up at the playhead, and no other', async () => {
    const { clips, tracks } = scene()
    const later = makeClip({
      id: 'later', sourceVideoId: '', trackId: 'titles', overlayType: 'text',
      textData: { ...DEFAULT_TEXT_OVERLAY_DATA, text: 'Later' }, timelinePosition: 3, duration: 1, endTime: 1,
    })
    await renderFramePng(request({ clips: [...clips, later], tracks, time: 3.5 }))

    expect(texts(frameCtx())).toEqual(['Later'])
  })

  it('draws the export frame the playhead falls in, as the GIF exporter draws it', async () => {
    // 0.51 s is inside the 30 fps export's frame 15, which starts at 0.5 s.
    await renderFramePng(request({ time: 0.51 }))
    const still = normalise(frameCtx().calls)
    const stillSeeks = [...media.seeks]

    const before = canvases.length
    const seeksBefore = media.seeks.length
    const { clips, tracks } = scene()
    await exportToGIF(
      clips,
      [makeSourceVideo({ width: 640, height: 360 })],
      makeExportOptions({ format: 'gif', resolution: 'project', timeRange: { start: 0.5, end: 0.52 } }),
      vi.fn(),
      tracks,
      undefined,
      RESOLUTION
    )

    expect(still).toEqual(normalise(frameCtx(before).calls))
    // The video is sought to the same source time, not 10 ms later.
    expect(stillSeeks.length).toBeGreaterThan(1)
    expect(stillSeeks).toEqual(media.seeks.slice(seeksBefore))
  })

  it('draws the export’s last frame, not black, with the playhead parked at the end', async () => {
    await renderFramePng(request({ time: 2 }))

    expect(texts(frameCtx())).toContain('Visible title')
    expect(frameCtx().argsFor('drawImage').some((args) => args[0] instanceof HTMLVideoElement)).toBe(true)
  })

  it('frees the media it loaded', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    await renderFramePng(request())

    expect(media.videos.length).toBeGreaterThan(0)
    expect(revoke).toHaveBeenCalled()
    for (const video of media.videos) expect(video.getAttribute('src')).toBeNull()
  })
})

describe('renderFramePng: refusals', () => {
  it('refuses an empty timeline', async () => {
    await expect(renderFramePng(request({ clips: [] }))).rejects.toThrow('there is nothing on the timeline')
  })

  it('refuses a size it cannot draw', async () => {
    await expect(renderFramePng(request({ projectResolution: { width: Infinity, height: 360 } }))).rejects.toThrow(
      /cannot draw a frame of Infinityx360/
    )
  })

  it('says so when the browser gives no canvas', async () => {
    failNextGetContext()
    await expect(renderFramePng(request())).rejects.toThrow('could not create a canvas')
  })

  it('says so when the browser will not encode the PNG', async () => {
    setDefaultToBlobResult(null)
    await expect(renderFramePng(request())).rejects.toThrow('could not encode the frame as a PNG')
  })

  it.each(['hidden', 'later'])('ignores a damaged picture on a %s clip outside the still (ESCSUITE-695)', async where => {
    const shot = request()
    const bad = makeSourceVideo({ id: 'bad', name: 'damaged.png', mediaType: 'image' })
    await storeVideo('bad', new Blob(['not a png'], { type: 'image/png' }), bad)
    shot.sourceVideos.push(bad)
    shot.clips.push(makeClip({
      id: 'optional', sourceVideoId: 'bad', timelinePosition: where === 'later' ? 3 : 0,
      trackId: where === 'hidden' ? 'hidden' : shot.tracks[0].id,
    }))
    media.script({ image: { fail: true } })
    await expect(renderFramePng(shot)).resolves.toMatchObject({ type: 'image/png' })
  })

  it('refuses to save a still with a required picture missing (ESCSUITE-695)', async () => {
    media.script({ video: { fail: true }, image: { fail: true } })
    await expect(renderFramePng(request({ sourceVideos: [makeSourceVideo({ name: 'intro.webm' })] })))
      .rejects.toThrow('Could not read intro.webm')
    expect(frameCtx().toBlobCalls).toHaveLength(0)
  })

  it('names a source whose bytes are gone, and frees what it loaded', async () => {
    const sources = [makeSourceVideo({ id: 'gone', name: 'gone.webm' })]
    const clips = [makeClip({ id: 'g', sourceVideoId: 'gone', duration: 2, endTime: 2 })]
    await expect(renderFramePng(request({ clips, tracks: [makeTrack()], sourceVideos: sources }))).rejects.toThrow(/gone\.webm/)
  })
})

describe('exportFrameTime', () => {
  const clips = [makeClip({ duration: 2, endTime: 2 })]

  it('is the start of the 30 fps export frame the time falls in', () => {
    expect(exportFrameTime(0.5, clips)).toBe(15 / 30)
    expect(exportFrameTime(0.51, clips)).toBe(15 / 30)
    expect(exportFrameTime(0.5333, clips)).toBe(15 / 30)
    // A time a hair under a frame's start, from arithmetic, is that frame.
    expect(exportFrameTime(16 / 30 - 1e-12, clips)).toBe(16 / 30)
  })

  it('stops at the export’s last frame, and starts at 0', () => {
    expect(exportFrameTime(2, clips)).toBe(59 / 30)
    expect(exportFrameTime(99, clips)).toBe(59 / 30)
    expect(exportFrameTime(-1, clips)).toBe(0)
    expect(exportFrameTime(Number.NaN, clips)).toBe(0)
  })
})

describe('frameFileName', () => {
  it('names the project and the playhead without colons', () => {
    expect(frameFileName('Demo', 65.25)).toBe('Demo-frame-1m05.250s.png')
    expect(frameFileName('Demo', 0)).toBe('Demo-frame-0m00.000s.png')
    expect(frameFileName('Demo', 9.9996)).toBe('Demo-frame-0m10.000s.png')
  })

  it('stands in for a blank name and a time that is not a number', () => {
    expect(frameFileName('  ', Number.NaN)).toBe('frame-frame-0m00.000s.png')
    expect(frameFileName('x', -3)).toBe('x-frame-0m00.000s.png')
  })

  it('offers the picker the PNG type alone', () => {
    expect(PNG_FILE_TYPE.accept).toEqual({ 'image/png': ['.png'] })
  })
})

describe('copying a PNG', () => {
  const realItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem
  const realClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  afterEach(() => {
    ;(globalThis as { ClipboardItem?: unknown }).ClipboardItem = realItem
    if (realClipboard) Object.defineProperty(navigator, 'clipboard', realClipboard)
    else delete (navigator as { clipboard?: unknown }).clipboard
  })

  const install = (item: unknown, write: unknown) => {
    ;(globalThis as { ClipboardItem?: unknown }).ClipboardItem = item
    Object.defineProperty(navigator, 'clipboard', { value: write === undefined ? undefined : { write }, configurable: true })
  }

  class FakeItem {
    constructor(public items: Record<string, unknown>) {}
  }

  it('is offered with ClipboardItem and clipboard.write', () => {
    install(FakeItem, vi.fn())
    expect(canCopyPng()).toBe(true)
  })

  it('asks ClipboardItem.supports where the browser has it', () => {
    install(Object.assign(class extends FakeItem {}, { supports: (type: string) => type === 'text/plain' }), vi.fn())
    expect(canCopyPng()).toBe(false)
    install(Object.assign(class extends FakeItem {}, { supports: (type: string) => type === 'image/png' }), vi.fn())
    expect(canCopyPng()).toBe(true)
  })

  it('is not offered without ClipboardItem or without clipboard.write', () => {
    install(undefined, vi.fn())
    expect(canCopyPng()).toBe(false)
    install(FakeItem, undefined)
    expect(canCopyPng()).toBe(false)
  })

  it('writes one image/png item holding the promise, not the finished blob', async () => {
    const write = vi.fn(async () => {})
    install(FakeItem, write)
    const png = Promise.resolve(new Blob(['png'], { type: 'image/png' }))

    await copyPngToClipboard(png)

    const [[items]] = write.mock.calls as unknown as [[FakeItem[]]]
    expect(items).toHaveLength(1)
    expect(items[0].items['image/png']).toBe(png)
  })
})

it('ESCSUITE-694: exports a still of the moving lower track during a fade', async () => {
  await renderFramePng(request({ ...crossTrackFade(), time: 0.75 }))
  const incoming = frameCtx().argsFor('drawImage')[1][0] as HTMLVideoElement
  // A still at 0.75 s shows output frame 22, drawn at 22 / 30 s.
  expect(incoming.currentTime).toBeCloseTo(5 + 2 * 22 / 30, 2)
})
