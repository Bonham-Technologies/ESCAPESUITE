import { describe, it, expect } from 'vitest'
import {
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
  type StreamTargetChunk,
} from 'mediabunny'
import {
  AAC_FRAMES_PER_PACKET,
  BYTES_PER_MB,
  FIT_AUDIO_BITRATES,
  FIT_BUDGET_SHARE,
  FIT_MAX_VIDEO_BITRATE,
  MAX_FIT_UNDER_BYTES,
  MIN_FIT_UNDER_BYTES,
  capSink,
  containerOverheadBytes,
  encodedFrames,
  estimateExportBytes,
  exportBitrates,
  fitUnder,
  fitUnderBytesOrOff,
  formatMegabytes,
  largestResolutionThatFits,
  reservedPacketCount,
  targetSizeExceededError,
  targetSizeUnreachableError,
  targetSizeUnreachableReason,
  videoBitrateFloor,
  type ExportSizeInput,
  type FitFormat,
} from './fitSize'
import { ExportError, getQualitySettings } from './exportTypes'
import type { ExportSink } from './saveFile'

const MB = BYTES_PER_MB
const input = (over: Partial<ExportSizeInput> = {}): ExportSizeInput => ({
  format: 'webm',
  seconds: 60,
  width: 1920,
  height: 1080,
  hasAudio: true,
  ...over,
})

describe('fitUnderBytesOrOff', () => {
  it('keeps a whole number of bytes inside the range', () => {
    expect(fitUnderBytesOrOff(10 * MB)).toBe(10 * MB)
    expect(fitUnderBytesOrOff(MIN_FIT_UNDER_BYTES)).toBe(MIN_FIT_UNDER_BYTES)
    expect(fitUnderBytesOrOff(MAX_FIT_UNDER_BYTES)).toBe(MAX_FIT_UNDER_BYTES)
  })

  it('is off for anything else: absent, out of range, fractional or not a number', () => {
    for (const value of [undefined, null, '10000000', MIN_FIT_UNDER_BYTES - 1, MAX_FIT_UNDER_BYTES + 1, 1e6 + 0.5, NaN, Infinity, -5]) {
      expect(fitUnderBytesOrOff(value)).toBeUndefined()
    }
  })
})

describe('formatMegabytes', () => {
  it('counts a million bytes a megabyte, with one decimal only when it has one', () => {
    expect(formatMegabytes(10 * MB)).toBe('10 MB')
    expect(formatMegabytes(8_540_000)).toBe('8.5 MB')
    expect(formatMegabytes(99_960_000)).toBe('100 MB')
  })
})

describe('the size model', () => {
  it('counts whole frames, as the exporters encode them', () => {
    expect(encodedFrames(1)).toBe(30)
    expect(encodedFrames(0.75)).toBe(23)
  })

  it('floors the video bitrate by output size and codec', () => {
    expect(videoBitrateFloor('mp4', 1920, 1080)).toBe(Math.ceil(1920 * 1080 * 30 * 0.06))
    expect(videoBitrateFloor('webm', 854, 480)).toBe(Math.ceil(854 * 480 * 30 * 0.035))
    expect(videoBitrateFloor('mp4', 1280, 720)).toBeGreaterThan(videoBitrateFloor('webm', 1280, 720))
  })

  it('reserves a third more packets than expected, plus 64', () => {
    expect(reservedPacketCount(150)).toBe(264)
  })

  it('estimates the bitrates over the length plus the container', () => {
    const at = input({ format: 'mp4', seconds: 10 })
    const bytes = estimateExportBytes(at, { videoBitrate: 2_000_000, audioBitrate: 128_000 })
    expect(bytes).toBe(Math.ceil(2_500_000 + 160_000 + containerOverheadBytes('mp4', 10, true)))
    // No sound: neither its bits nor its packets.
    const silent = estimateExportBytes({ ...at, hasAudio: false }, { videoBitrate: 2_000_000, audioBitrate: 128_000 })
    expect(silent).toBe(Math.ceil(2_500_000 + containerOverheadBytes('mp4', 10, false)))
  })

  /** What Mediabunny actually adds, muxing synthetic packets the way the exporters do. */
  async function measuredOverhead(format: FitFormat, seconds: number, hasAudio: boolean): Promise<number> {
    const frames = encodedFrames(seconds)
    const target = new BufferTarget()
    const output = new Output({
      format: format === 'mp4' ? new Mp4OutputFormat({ fastStart: 'reserve' }) : new WebMOutputFormat(),
      target,
    })
    const video = new EncodedVideoPacketSource(format === 'mp4' ? 'avc' : 'vp9')
    output.addVideoTrack(video, format === 'mp4' ? { frameRate: 30, maximumPacketCount: reservedPacketCount(frames) } : { frameRate: 30 })
    const packetSeconds = format === 'mp4' ? AAC_FRAMES_PER_PACKET / 48_000 : 0.02
    const audioPackets = format === 'mp4' ? Math.ceil((seconds * 48_000) / AAC_FRAMES_PER_PACKET) : Math.ceil(seconds / 0.02)
    const audio = hasAudio ? new EncodedAudioPacketSource(format === 'mp4' ? 'aac' : 'opus') : null
    if (audio) output.addAudioTrack(audio, format === 'mp4' ? { maximumPacketCount: reservedPacketCount(audioPackets) } : {})
    await output.start()
    let payload = 0
    if (audio) {
      for (let i = 0; i < audioPackets; i++) {
        const data = new Uint8Array(300)
        payload += data.byteLength
        await audio.add(
          new EncodedPacket(data, 'key', i * packetSeconds, packetSeconds),
          i === 0
            ? {
                decoderConfig:
                  format === 'mp4'
                    ? { codec: 'mp4a.40.2', sampleRate: 48_000, numberOfChannels: 2, description: new Uint8Array([0x11, 0x90]) }
                    : { codec: 'opus', sampleRate: 48_000, numberOfChannels: 2 },
              }
            : undefined
        )
      }
    }
    const avcC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 4, 0x68, 0xee, 0x3c, 0x80])
    for (let i = 0; i < frames; i++) {
      const data = new Uint8Array(4000)
      payload += data.byteLength
      await video.add(
        new EncodedPacket(data, i % 30 === 0 ? 'key' : 'delta', i / 30, 1 / 30),
        i === 0
          ? {
              decoderConfig:
                format === 'mp4'
                  ? { codec: 'avc1.640028', codedWidth: 1920, codedHeight: 1080, description: avcC }
                  : { codec: 'vp09.00.10.08', codedWidth: 1920, codedHeight: 1080 },
            }
          : undefined
      )
    }
    await output.finalize()
    return target.buffer!.byteLength - payload
  }

  it.each([
    ['mp4', 5, true],
    ['mp4', 60, true],
    ['mp4', 60, false],
    ['webm', 5, true],
    ['webm', 60, true],
    ['webm', 60, false],
  ] as const)('models %s overhead at %ss (sound %s) at or a little above what Mediabunny writes', async (format, seconds, hasAudio) => {
    const measured = await measuredOverhead(format, seconds, hasAudio)
    const modelled = containerOverheadBytes(format, seconds, hasAudio)
    expect(modelled).toBeGreaterThanOrEqual(measured)
    expect(modelled).toBeLessThan(measured * 1.25 + 3_000)
  })
})

describe('fitUnder', () => {
  it.each([
    [10, 30, 1280, 720],
    [25, 30, 1920, 1080],
    [100, 600, 854, 480],
    [10, 60, 854, 480],
  ])('fits %i MB over %is at %ix%i with an estimate at or under the target and video at or above the floor', (mb, seconds, width, height) => {
    for (const format of ['webm', 'mp4'] as const) {
      for (const hasAudio of [true, false]) {
        const at = input({ format, seconds, width, height, hasAudio })
        const plan = fitUnder(mb * MB, at)
        expect(plan.fits).toBe(true)
        if (!plan.fits) continue
        expect(plan.estimatedBytes).toBeLessThanOrEqual(mb * MB * FIT_BUDGET_SHARE + 1)
        expect(plan.videoBitrate).toBeGreaterThanOrEqual(videoBitrateFloor(format, width, height))
        expect(plan.videoBitrate).toBeLessThanOrEqual(FIT_MAX_VIDEO_BITRATE)
        expect(FIT_AUDIO_BITRATES[format]).toContain(plan.audioBitrate)
      }
    }
  })

  it('uses the whole budget for video when the file has no sound', () => {
    const at = input({ format: 'mp4', seconds: 60, width: 1280, height: 720 })
    const withSound = fitUnder(25 * MB, at)
    const silent = fitUnder(25 * MB, { ...at, hasAudio: false })
    if (!withSound.fits || !silent.fits) throw new Error('both fit')
    expect(silent.videoBitrate).toBeGreaterThan(withSound.videoBitrate)
  })

  it('caps the video at the High preset however large the target', () => {
    const plan = fitUnder(100 * MB, input({ seconds: 5 }))
    if (!plan.fits) throw new Error('fits')
    expect(plan.videoBitrate).toBe(FIT_MAX_VIDEO_BITRATE)
    expect(plan.audioBitrate).toBe(128_000)
    expect(plan.estimatedBytes).toBeLessThan(100 * MB / 10)
  })

  it('drops the audio rate before the video falls under half again its floor', () => {
    // 0.5 MB over 5 s at 480p WebM: 128 kbps of Opus would leave too little.
    const plan = fitUnder(0.5 * MB, input({ seconds: 5, width: 854, height: 480 }))
    if (!plan.fits) throw new Error('fits')
    expect(plan.audioBitrate).toBeLessThan(128_000)
  })

  it('refuses a target under the floor, naming the smallest that fits', () => {
    const at = input({ format: 'mp4', seconds: 600, width: 1920, height: 1080 })
    const refusal = fitUnder(10 * MB, at)
    expect(refusal.fits).toBe(false)
    if (refusal.fits) return
    expect(refusal.minimumBytes).toBeGreaterThan(10 * MB)
    // That smallest target does fit, and a byte less does not.
    expect(fitUnder(refusal.minimumBytes + 1, at).fits).toBe(true)
    expect(fitUnder(refusal.minimumBytes - 1_000, at).fits).toBe(false)
  })

  it('refuses a target too small for even the container', () => {
    expect(fitUnder(MIN_FIT_UNDER_BYTES, input({ format: 'mp4', seconds: 3600, width: 854, height: 480 })).fits).toBe(false)
  })
})

describe('exportBitrates', () => {
  it('is the Quality preset, exactly as before, when there is no target', () => {
    for (const quality of ['low', 'medium', 'high'] as const) {
      const at = input()
      const result = exportBitrates({ quality }, at)
      expect(result).toEqual({
        ...getQualitySettings(quality),
        estimatedBytes: estimateExportBytes(at, getQualitySettings(quality)),
        fitted: false,
      })
    }
  })

  it('is the fit when there is a target, whatever the Quality', () => {
    const at = input({ seconds: 30 })
    const plan = fitUnder(10 * MB, at)
    if (!plan.fits) throw new Error('fits')
    expect(exportBitrates({ quality: 'high', fitUnderBytes: 10 * MB }, at)).toEqual({
      videoBitrate: plan.videoBitrate,
      audioBitrate: plan.audioBitrate,
      estimatedBytes: plan.estimatedBytes,
      fitted: true,
    })
  })

  it('is the refusal when the target cannot fit', () => {
    expect(exportBitrates({ quality: 'low', fitUnderBytes: 1 * MB }, input({ seconds: 600 }))).toMatchObject({ fits: false })
  })
})

describe('largestResolutionThatFits', () => {
  const presets = [
    { preset: '1080p', width: 1920, height: 1080 },
    { preset: '720p', width: 1280, height: 720 },
    { preset: '480p', width: 854, height: 480 },
  ]

  it('offers the largest smaller preset the target fits at', () => {
    const at = input({ format: 'mp4', seconds: 60, width: 1920, height: 1080 })
    expect(fitUnder(10 * MB, at).fits).toBe(false)
    const offer = largestResolutionThatFits(10 * MB, at, presets)
    expect(offer).not.toBeNull()
    expect(fitUnder(10 * MB, { ...at, width: offer!.width, height: offer!.height }).fits).toBe(true)
    expect(offer!.width * offer!.height).toBeLessThan(1920 * 1080)
  })

  it('never offers a preset at or above the current size: a 720p project on its own size', () => {
    // The choice is "project" at 1280x720. 1080p is larger and 720p the same:
    // neither is a way out, even when the target would fit there.
    const at = input({ format: 'webm', seconds: 5, width: 1280, height: 720 })
    const offer = largestResolutionThatFits(100 * MB, at, presets)
    expect(offer?.preset).toBe('480p')
  })

  it('is null when no smaller preset fits', () => {
    expect(largestResolutionThatFits(1 * MB, input({ format: 'mp4', seconds: 600 }), presets)).toBeNull()
  })
})

describe('the coded errors', () => {
  it('refuses an unreachable target by name, with the size it needs', () => {
    const log: never[] = []
    const error = targetSizeUnreachableError(10 * MB, { fits: false, minimumBytes: 14_200_000 }, 1920, 1080, log)
    expect(error).toBeInstanceOf(ExportError)
    expect(error.code).toBe('TARGET_SIZE_UNREACHABLE')
    expect(error.message).toBe(
      '10 MB is too small for this export at 1920×1080: it needs at least 14.2 MB. Choose a lower resolution, a larger size or a shorter section.'
    )
    expect(error.exportLog).toHaveLength(1)
  })

  it('rounds the size it needs up, so the size it names fits', () => {
    expect(targetSizeUnreachableReason(10 * MB, { fits: false, minimumBytes: 14_200_001 }, 1280, 720)).toBe(
      '10 MB is too small for this export at 1280×720: it needs at least 14.3 MB.'
    )
  })

  it('fails an overshoot by name, saying nothing was saved', () => {
    const error = targetSizeExceededError(10 * MB, 93, 150, [])
    expect(error.code).toBe('TARGET_SIZE_EXCEEDED')
    expect(error.frameIndex).toBe(93)
    expect(error.totalFrames).toBe(150)
    expect(error.message).toContain('nothing was saved')
  })
})

describe('capSink', () => {
  function recordingSink(): ExportSink & { chunks: StreamTargetChunk[]; closed: boolean; aborted: unknown } {
    const sink = {
      chunks: [] as StreamTargetChunk[],
      closed: false,
      aborted: undefined as unknown,
      writable: new WritableStream<StreamTargetChunk>({
        write: (chunk) => {
          sink.chunks.push(chunk)
        },
        close: () => {
          sink.closed = true
        },
        abort: (reason) => {
          sink.aborted = reason
        },
      }),
      finish: async (type: string) => new Blob([], { type }),
    }
    return sink
  }

  const chunk = (position: number, length: number): StreamTargetChunk => ({ type: 'write', position, data: new Uint8Array(length) })

  it('passes every write through and counts the furthest end, rewrites included', async () => {
    const inner = recordingSink()
    const capped = capSink(inner, 100)
    const writer = capped.writable.getWriter()
    await writer.write(chunk(0, 60))
    await writer.write(chunk(60, 30))
    await writer.write(chunk(10, 4)) // a size written back: no growth
    expect(capped.bytesWritten()).toBe(90)
    expect(capped.exceeded()).toBe(false)
    await writer.write(chunk(90, 11))
    expect(capped.bytesWritten()).toBe(101)
    expect(capped.exceeded()).toBe(true)
    expect(inner.chunks).toHaveLength(4)
    await writer.close()
    expect(inner.closed).toBe(true)
    expect(await capped.finish('video/webm')).toBeInstanceOf(Blob)
  })

  it('passes an abort through', async () => {
    const inner = recordingSink()
    const capped = capSink(inner, 100)
    await capped.writable.abort('stop')
    expect(inner.aborted).toBe('stop')
  })
})
