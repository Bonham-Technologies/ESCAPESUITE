// The sample project's media (ESCSUITE-611): the frame it draws, the WebM clip
// it encodes where the browser can, and the PNG still where it cannot.
// Doubles for the 2D canvas, WebCodecs and mediabunny; the probe and the
// encoder ladder are the real ones the WebM export uses.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  SAMPLE_FPS,
  SAMPLE_HEIGHT,
  SAMPLE_REDACT,
  SAMPLE_SECONDS,
  SAMPLE_SECRET,
  SAMPLE_STILL_NAME,
  SAMPLE_VIDEO_NAME,
  SAMPLE_WIDTH,
  createSampleMedia,
  drawSampleFrame,
  encodeSampleVideo,
  renderSampleStill,
  sampleClockText,
} from './sampleProject'
import { getMediabunnyState, lastMediabunnyOutput, resetMediabunnyDouble } from '../test/doubles/mediabunny'
import {
  failNextGetContext,
  getLastCanvasContext,
  installCanvasDouble,
  setDefaultToBlobResult,
  uninstallCanvasDouble,
} from '../test/doubles/canvas'
import {
  allFramesClosed,
  frameCounts,
  installWebCodecsDoubles,
  resetFrameRegistry,
  type WebCodecsDoubles,
} from '../test/doubles/webcodecs'

vi.mock('mediabunny', async () => {
  const { createMediabunnyDouble } = await import('../test/doubles/mediabunny')
  return createMediabunnyDouble()
})

const FRAMES = SAMPLE_SECONDS * SAMPLE_FPS

let webcodecs: WebCodecsDoubles | null = null

beforeEach(() => {
  installCanvasDouble()
  resetMediabunnyDouble()
  resetFrameRegistry()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  webcodecs?.uninstall()
  webcodecs = null
  uninstallCanvasDouble()
  vi.restoreAllMocks()
})

describe('sampleClockText', () => {
  it('reads as minutes, seconds and tenths', () => {
    expect(sampleClockText(0)).toBe('0:00.0')
    expect(sampleClockText(2.5)).toBe('0:02.5')
    expect(sampleClockText(4.97)).toBe('0:05.0')
  })
})

describe('the sample layout', () => {
  it('puts the Redact box over the whole card, with a margin', () => {
    const edges = (b: typeof SAMPLE_SECRET) => [b.x - b.width / 2, b.y - b.height / 2, b.x + b.width / 2, b.y + b.height / 2]
    const [cl, ct, cr, cb] = edges(SAMPLE_SECRET)
    const [rl, rt, rr, rb] = edges(SAMPLE_REDACT)
    expect(rl).toBeLessThan(cl)
    expect(rt).toBeLessThan(ct)
    expect(rr).toBeGreaterThan(cr)
    expect(rb).toBeGreaterThan(cb)
    // Clear of the caption, which sits at 0.88 of the frame.
    expect(rb).toBeLessThan(0.8)
  })
})

describe('drawSampleFrame', () => {
  function draw(t: number) {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    drawSampleFrame(ctx, t)
    return getLastCanvasContext()!
  }

  it('fills the frame, writes the title, the clock and the card, and draws the dot', () => {
    const ctx = draw(2.5)
    expect(ctx.argsFor('fillRect')[0]).toEqual([0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT])
    const texts = ctx.argsFor('fillText').map((args) => args[0])
    expect(texts).toEqual([
      'ESCAPE Suite sample',
      'Made in this browser. Nothing was downloaded.',
      '0:02.5',
      'Account 1234 5678 9012',
    ])
    // The card: where SAMPLE_SECRET says, in the frame's pixels.
    const card = ctx.argsFor('fillRect')[1] as number[]
    expect(card[0]).toBeCloseTo((SAMPLE_SECRET.x - SAMPLE_SECRET.width / 2) * SAMPLE_WIDTH)
    expect(card[1]).toBeCloseTo((SAMPLE_SECRET.y - SAMPLE_SECRET.height / 2) * SAMPLE_HEIGHT)
    expect(card[2]).toBeCloseTo(SAMPLE_SECRET.width * SAMPLE_WIDTH)
    expect(card[3]).toBeCloseTo(SAMPLE_SECRET.height * SAMPLE_HEIGHT)
    // Half way: the dot is half way along its track.
    expect(ctx.argsFor('arc')[0][0]).toBeCloseTo(SAMPLE_WIDTH / 2)
  })

  it('keeps the dot on its track before the start and after the end', () => {
    expect(draw(-1).argsFor('arc')[0][0]).toBe(60)
    expect(draw(SAMPLE_SECONDS + 3).argsFor('arc')[0][0]).toBe(SAMPLE_WIDTH - 60)
  })
})

describe('encodeSampleVideo', () => {
  it('is null where the browser has no video encoder', async () => {
    await expect(encodeSampleVideo()).resolves.toBeNull()
    expect(getMediabunnyState().outputs).toHaveLength(0)
  })

  it('is null where the encoder takes neither VP9 nor VP8', async () => {
    webcodecs = installWebCodecsDoubles()
    webcodecs.encoder.answer = () => false
    await expect(encodeSampleVideo()).resolves.toBeNull()
    expect(webcodecs.encoder.configs.map((c) => (c as { codec: string }).codec)).toEqual(['vp09.00.10.08', 'vp8'])
    expect(webcodecs.videoEncoders).toHaveLength(0)
  })

  it('encodes five seconds of frames into a VP9 WebM, a key frame each second', async () => {
    webcodecs = installWebCodecsDoubles()
    const file = await encodeSampleVideo()

    expect(file).toBeInstanceOf(File)
    expect(file!.name).toBe(SAMPLE_VIDEO_NAME)
    expect(file!.type).toBe('video/webm')
    const output = lastMediabunnyOutput()
    expect(output.format.name).toBe('webm')
    expect(output.state).toBe('finalized')
    const [track] = output.tracks
    expect(track.source.codec).toBe('vp9')
    expect(track.options).toEqual({ frameRate: SAMPLE_FPS })
    expect(track.source.packets).toHaveLength(FRAMES)

    const [encoder] = webcodecs.videoEncoders
    expect(encoder.configs[0]).toMatchObject({ codec: 'vp09.00.10.08', width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT })
    expect(encoder.encodes).toHaveLength(FRAMES)
    expect(encoder.encodes.filter((e) => e.keyFrame).map((e) => e.timestamp)).toEqual(
      [0, 1, 2, 3, 4].map((s) => s * 1_000_000)
    )
    expect(encoder.state).toBe('closed')
    expect(frameCounts().created).toBe(FRAMES)
    expect(allFramesClosed()).toBe(true)
  })

  it('falls back to VP8 when VP9 is refused', async () => {
    webcodecs = installWebCodecsDoubles()
    webcodecs.encoder.answer = (config) => (config as { codec: string }).codec === 'vp8'
    await encodeSampleVideo()
    expect(lastMediabunnyOutput().tracks[0].source.codec).toBe('vp8')
  })

  it('stops, cancels the muxer and closes the encoder when the encoder reports an error', async () => {
    webcodecs = installWebCodecsDoubles()
    webcodecs.script.videoErrorAfterEncodes = 5
    await expect(encodeSampleVideo()).rejects.toThrow('video encoder failed')
    expect(lastMediabunnyOutput().state).toBe('canceled')
    expect(webcodecs.videoEncoders[0].state).toBe('closed')
    expect(webcodecs.videoEncoders[0].encodes.length).toBeLessThan(FRAMES)
    expect(allFramesClosed()).toBe(true)
  })

  it('reports the encoder error, not the muxer one, when the cancel is refused too', async () => {
    webcodecs = installWebCodecsDoubles()
    webcodecs.script.videoErrorAfterEncodes = 5
    getMediabunnyState().cancelError = new Error('will not let go')
    await expect(encodeSampleVideo()).rejects.toThrow('video encoder failed')
    expect(lastMediabunnyOutput().cancelCalls).toBe(1)
  })

  it('does not close again an encoder its error already closed, as a real one is', async () => {
    webcodecs = installWebCodecsDoubles()
    webcodecs.script.videoErrorAfterEncodes = 5
    type Init = { output: (...args: unknown[]) => unknown; error: (error: Error) => void }
    const Base = globalThis.VideoEncoder as unknown as new (init: Init) => { state: string }
    class SelfClosingEncoder extends Base {
      constructor(init: Init) {
        const made: { encoder?: { state: string } } = {}
        super({ output: init.output, error: (error) => { made.encoder!.state = 'closed'; init.error(error) } })
        made.encoder = this
      }
    }
    vi.stubGlobal('VideoEncoder', SelfClosingEncoder)
    await expect(encodeSampleVideo()).rejects.toThrow('video encoder failed')
    expect(webcodecs.videoEncoders[0].closes).toBe(0)
    vi.unstubAllGlobals()
  })

  it('gives up on an encoder that stops taking frames', async () => {
    webcodecs = installWebCodecsDoubles()
    const Base = globalThis.VideoEncoder as unknown as new (init: unknown) => object
    // The double's queue is an own field, so the wedge goes on the instance.
    class WedgedEncoder extends Base {
      constructor(init: unknown) {
        super(init)
        Object.defineProperty(this, 'encodeQueueSize', { get: () => 99, set: () => {} })
      }
    }
    vi.stubGlobal('VideoEncoder', WedgedEncoder)
    let clock = 0
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1_000))
    await expect(encodeSampleVideo()).rejects.toThrow('Video encoder backpressure timeout')
    expect(lastMediabunnyOutput().state).toBe('canceled')
    vi.unstubAllGlobals()
  })

  // ESCSUITE-725: a hidden tab's timers run about once a second, so the encode
  // must not wait on one. Fake timers that nothing advances hold them all back.
  it('makes the clip while every timer is held back', async () => {
    webcodecs = installWebCodecsDoubles()
    const Base = globalThis.VideoEncoder as unknown as new (init: unknown) => {
      encodeQueueSize: number
      encode(frame: unknown, options?: unknown): void
    }
    let deepest = 0
    // Takes one frame a task, and says so with `dequeue`, as a real one does.
    class QueueingEncoder extends Base {
      #events = new EventTarget()
      #busy = false
      addEventListener = this.#events.addEventListener.bind(this.#events)
      removeEventListener = this.#events.removeEventListener.bind(this.#events)
      encode(frame: unknown, options?: unknown) {
        super.encode(frame, options)
        this.encodeQueueSize += 1
        deepest = Math.max(deepest, this.encodeQueueSize)
        if (!this.#busy) this.#drain()
      }
      #drain() {
        this.#busy = this.encodeQueueSize > 0
        if (!this.#busy) return
        setImmediate(() => {
          this.encodeQueueSize -= 1
          this.#events.dispatchEvent(new Event('dequeue'))
          this.#drain()
        })
      }
    }
    vi.stubGlobal('VideoEncoder', QueueingEncoder)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const file = await encodeSampleVideo()
      expect(file?.name).toBe(SAMPLE_VIDEO_NAME)
      expect(webcodecs.videoEncoders[0].encodes).toHaveLength(FRAMES)
      // The encoder did fall behind, so the loop had to wait for it.
      expect(deepest).toBeGreaterThan(4)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  }, 5_000)

  it('gives up on an encoder whose flush never finishes, and closes it', async () => {
    webcodecs = installWebCodecsDoubles()
    const Base = globalThis.VideoEncoder as unknown as new (init: unknown) => object
    class HangingFlushEncoder extends Base {
      flush(): Promise<void> {
        return new Promise(() => {})
      }
    }
    vi.stubGlobal('VideoEncoder', HangingFlushEncoder)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const result = encodeSampleVideo()
      const settled = expect(result).rejects.toThrow('The video encoder did not finish the clip.')
      await vi.advanceTimersByTimeAsync(11_000)
      await settled
      expect(lastMediabunnyOutput().state).toBe('canceled')
      expect(webcodecs.videoEncoders[0].state).toBe('closed')
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  // ESCSUITE-618: the muxer's half gets flush()'s 10 s limit too, so the offer
  // cannot stay on "Making the sample…".
  it('gives up on a muxer whose finalize never finishes, closes the encoder and leaves the output alone', async () => {
    webcodecs = installWebCodecsDoubles()
    getMediabunnyState().finalizeGate = new Promise(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const result = encodeSampleVideo()
      const settled = expect(result).rejects.toThrow('The sample clip was not finished.')
      await vi.advanceTimersByTimeAsync(9_000)
      expect(lastMediabunnyOutput().finalizeCalls).toBe(1)
      await vi.advanceTimersByTimeAsync(2_000)
      await settled
      expect(webcodecs.videoEncoders[0].state).toBe('closed')
      // Mediabunny's cancel of an output still finalizing waits for that very
      // finalize, so it is not asked.
      expect(lastMediabunnyOutput().cancelCalls).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up on a muxer write that never settles, and cancels the muxer', async () => {
    webcodecs = installWebCodecsDoubles()
    getMediabunnyState().addGate = new Promise(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const result = encodeSampleVideo()
      const settled = expect(result).rejects.toThrow('The sample clip was not written.')
      await vi.advanceTimersByTimeAsync(11_000)
      await settled
      expect(lastMediabunnyOutput().finalizeCalls).toBe(0)
      expect(lastMediabunnyOutput().state).toBe('canceled')
      expect(webcodecs.videoEncoders[0].state).toBe('closed')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not wait for good on a cancel that never settles', async () => {
    webcodecs = installWebCodecsDoubles()
    getMediabunnyState().addGate = new Promise(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const result = encodeSampleVideo()
      const settled = expect(result).rejects.toThrow('The sample clip was not written.')
      // The output exists once the encode is under way; its cancel then hangs.
      await vi.advanceTimersByTimeAsync(0)
      lastMediabunnyOutput().cancel.mockImplementation(() => new Promise(() => {}))
      await vi.advanceTimersByTimeAsync(21_000)
      await settled
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports an error that arrives with the last frames, after the loop', async () => {
    webcodecs = installWebCodecsDoubles()
    webcodecs.script.videoErrorAfterEncodes = FRAMES
    await expect(encodeSampleVideo()).rejects.toThrow('video encoder failed')
    expect(lastMediabunnyOutput().state).toBe('canceled')
  })

  it('closes the frame when encode() throws', async () => {
    webcodecs = installWebCodecsDoubles()
    webcodecs.script.failVideoEncodeAt = [0]
    await expect(encodeSampleVideo()).rejects.toThrow('encode failed on attempt 0')
    expect(allFramesClosed()).toBe(true)
    expect(webcodecs.videoEncoders[0].state).toBe('closed')
  })

  it('fails, and cancels the muxer, when a packet cannot be written', async () => {
    webcodecs = installWebCodecsDoubles()
    getMediabunnyState().addError = new Error('write failed')
    await expect(encodeSampleVideo()).rejects.toThrow('write failed')
    expect(lastMediabunnyOutput().state).toBe('canceled')
  })

  it('reports a write failure that is not an Error as one', async () => {
    webcodecs = installWebCodecsDoubles()
    getMediabunnyState().addError = 'disk full' as unknown as Error
    await expect(encodeSampleVideo()).rejects.toThrow('disk full')
  })

  it('does not cancel a muxer whose finalize already failed', async () => {
    webcodecs = installWebCodecsDoubles()
    getMediabunnyState().finalizeError = new Error('mux failed')
    await expect(encodeSampleVideo()).rejects.toThrow('mux failed')
    expect(lastMediabunnyOutput().cancelCalls).toBe(0)
  })

  it('throws when the muxer wrote nothing', async () => {
    webcodecs = installWebCodecsDoubles()
    getMediabunnyState().producesBuffer = false
    await expect(encodeSampleVideo()).rejects.toThrow('The sample clip came out empty.')
  })

  it('throws when the browser cannot draw', async () => {
    webcodecs = installWebCodecsDoubles()
    failNextGetContext()
    await expect(encodeSampleVideo()).rejects.toThrow('This browser could not draw the sample.')
  })
})

describe('renderSampleStill', () => {
  it('is the first frame as a PNG', async () => {
    const png = new Blob(['png'], { type: 'image/png' })
    setDefaultToBlobResult(png)
    const file = await renderSampleStill()
    expect(file.name).toBe(SAMPLE_STILL_NAME)
    expect(file.type).toBe('image/png')
    const ctx = getLastCanvasContext()!
    expect(ctx.toBlobCalls).toEqual([{ type: 'image/png', quality: undefined }])
    expect(ctx.argsFor('fillText').map((args) => args[0])).toContain('0:00.0')
  })

  it('throws when the canvas gives no picture', async () => {
    setDefaultToBlobResult(null)
    await expect(renderSampleStill()).rejects.toThrow('This browser could not draw the sample.')
  })
})

describe('createSampleMedia', () => {
  it('is the WebM clip where the browser can encode one', async () => {
    webcodecs = installWebCodecsDoubles()
    const file = await createSampleMedia()
    expect(file.name).toBe(SAMPLE_VIDEO_NAME)
  })

  it('is the still where the browser has no encoder', async () => {
    const file = await createSampleMedia()
    expect(file.name).toBe(SAMPLE_STILL_NAME)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('is the still, and says why, when encoding fails part way', async () => {
    webcodecs = installWebCodecsDoubles()
    webcodecs.script.videoErrorAfterEncodes = 3
    const file = await createSampleMedia()
    expect(file.name).toBe(SAMPLE_STILL_NAME)
    expect(console.warn).toHaveBeenCalledWith(
      'Could not encode the sample clip; using a still picture instead:',
      expect.any(Error)
    )
  })
})
