import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  DEFAULT_GIF_FPS,
  DEFAULT_GIF_RESOLUTION,
  EXPORT_NO_VIDEO_CODEC_REASON,
  EXPORT_NO_WEBCODECS_REASON,
  GIF_ALWAYS_AVAILABLE_NOTE,
  ExportAbortedError,
  ExportError,
  GIF_FPS_OPTIONS,
  GIF_LONG_RANGE_SECONDS,
  GIF_LONG_RANGE_WARNING,
  GIF_RESOLUTIONS,
  MP4_NO_CODEC_REASON,
  WEBM_NO_CODEC_REASON,
  aacEncoderConfig,
  audioCodecName,
  blendModeToCanvas,
  calculateTimelineDuration,
  checkAborted,
  findSupportedVideoConfig,
  drawsOverTransition,
  getActiveTransition,
  getBaseDimensions,
  getIncomingClipTime,
  getQualitySettings,
  getResolution,
  getSourceDimensions,
  gifFrameDelayMs,
  gifFrameRate,
  exportedWithoutSoundReason,
  audioCandidateSources,
  projectHasAudio,
  hasMP4EncodeGlobals,
  isAudioCodecSupported,
  isMP4ExportSupported,
  isWebMExportSupported,
  mp4OutputSizeReason,
  mp4VideoCodecConfigs,
  noAudioNote,
  opusEncoderConfig,
  loadImageElement,
  loadVideoElement,
  waitForVideoLoad,
  presetSuppressionFor,
  resolutionForFormat,
  waitForEncoderBackpressure,
  webMVideoCodecConfigs,
  yieldToMain,
  formatExportLog,
} from './exportTypes'
import type { Clip, Track, SourceVideo, TransitionType } from '../store/types'
import { PRESET_SUPPRESSION } from '../utils/animation'
import { makeTransitionInfo } from '../test/fixtures/clipFixtures'
import { installMediaElementDoubles, type MediaDoubles } from '../test/doubles/media'
import { lastObjectUrl } from '../test/objectUrls'
import { installWebCodecsDoubles, removeWebCodecsGlobals, VideoFrameDouble } from '../test/doubles/webcodecs'

const track = (id: string, index: number, visible = true): Track =>
  ({ id, name: id, index, visible, locked: false, muted: false, volume: 1, height: 60 })
const clip = (id: string, sourceVideoId: string, trackId: string, extra: Partial<Clip> = {}): Clip =>
  ({ id, sourceVideoId, trackId, ...extra } as unknown as Clip)
const src = (id: string, width: number, height: number): SourceVideo =>
  ({ id, width, height } as unknown as SourceVideo)

/** A timeline clip positioned in time, with an optional outgoing transition. */
function timedClip(
  id: string,
  trackId: string,
  timelinePosition: number,
  duration: number,
  transition: { type: TransitionType; duration: number } = { type: 'none', duration: 0 },
  extra: Partial<Clip> = {}
): Clip {
  return clip(id, 'source', trackId, { timelinePosition, duration, transition, ...extra })
}

describe('getBaseDimensions', () => {
  it('uses the bottom-most media clip by track index, not clip order', () => {
    const tracks = [track('top', 2), track('bottom', 0)]
    const clips = [clip('c-top', 'hd', 'top'), clip('c-bottom', 'sd', 'bottom')]
    const sources = [src('hd', 1920, 1080), src('sd', 640, 360)]
    expect(getBaseDimensions(clips, tracks, sources)).toEqual({ width: 640, height: 360 })
  })

  it('skips overlay clips and sources without dimensions', () => {
    const tracks = [track('t0', 0), track('t1', 1)]
    const clips = [
      clip('text', '', 't0', { overlayType: 'text' }),
      clip('nodims', 'nodims', 't0'),
      clip('video', 'v', 't1'),
    ]
    const sources = [src('nodims', 0, 0), src('v', 1280, 720)]
    expect(getBaseDimensions(clips, tracks, sources)).toEqual({ width: 1280, height: 720 })
  })

  it('falls back to 1080p for overlay-only timelines', () => {
    expect(getBaseDimensions([clip('text', '', 't0', { overlayType: 'text' })], [track('t0', 0)], [])).toEqual({ width: 1920, height: 1080 })
  })

  it('treats a clip on an unknown track as index 0', () => {
    const tracks = [track('known', 5)]
    const clips = [clip('c-known', 'hd', 'known'), clip('c-orphan', 'sd', 'missing-track')]
    const sources = [src('hd', 1920, 1080), src('sd', 640, 360)]
    // The orphan sorts to index 0, below the known track, so its source wins.
    expect(getBaseDimensions(clips, tracks, sources)).toEqual({ width: 640, height: 360 })
  })
})

describe('getSourceDimensions', () => {
  let media: MediaDoubles

  beforeEach(() => {
    media = installMediaElementDoubles()
  })

  afterEach(() => {
    media.uninstall()
  })

  it('reads a video element as videoWidth x videoHeight', () => {
    media.script({ video: { videoWidth: 1280, videoHeight: 720 } })
    const video = document.createElement('video')
    expect(getSourceDimensions(video)).toEqual({ width: 1280, height: 720 })
  })

  it('falls back to 1080p when a video reports no intrinsic size', () => {
    media.script({ video: { videoWidth: 0, videoHeight: 0 } })
    const video = document.createElement('video')
    expect(getSourceDimensions(video)).toEqual({ width: 1920, height: 1080 })
  })

  it('reads an image element as naturalWidth x naturalHeight', () => {
    media.script({ image: { naturalWidth: 300, naturalHeight: 200 } })
    const img = document.createElement('img')
    expect(getSourceDimensions(img)).toEqual({ width: 300, height: 200 })
  })

  it('falls back to 1080p when an image reports no intrinsic size', () => {
    media.script({ image: { naturalWidth: 0, naturalHeight: 0 } })
    const img = document.createElement('img')
    expect(getSourceDimensions(img)).toEqual({ width: 1920, height: 1080 })
  })

  it('reads a VideoFrame as displayWidth x displayHeight', () => {
    const frame = new VideoFrameDouble({ displayWidth: 640, displayHeight: 480 })
    expect(getSourceDimensions(frame as unknown as VideoFrame)).toEqual({ width: 640, height: 480 })
  })

  it('falls back to 1080p for a source that is none of the three', () => {
    expect(getSourceDimensions({} as unknown as VideoFrame)).toEqual({ width: 1920, height: 1080 })
  })
})

describe('getActiveTransition', () => {
  const tracks = [track('t0', 0), track('t1', 1)]

  it('returns null when no clip has a transition', () => {
    const clips = [timedClip('a', 't0', 0, 5), timedClip('b', 't0', 5, 5)]
    expect(getActiveTransition(clips, tracks, 4.5)).toBeNull()
  })

  it('returns null when the transition duration is zero', () => {
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 0 }),
      timedClip('b', 't0', 5, 5),
    ]
    expect(getActiveTransition(clips, tracks, 4.9)).toBeNull()
  })

  it('finds the same-track successor and reports linear progress through the transition', () => {
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 }),
      timedClip('b', 't0', 5, 5),
    ]
    const result = getActiveTransition(clips, tracks, 4.5)
    expect(result).not.toBeNull()
    expect(result!.outgoingClip.id).toBe('a')
    expect(result!.incomingClip.id).toBe('b')
    expect(result!.type).toBe('fade')
    expect(result!.progress).toBeCloseTo(0.5, 5)
  })

  it('reports progress 0 at the first instant of the transition', () => {
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'wipe-left', duration: 2 }),
      timedClip('b', 't0', 5, 5),
    ]
    expect(getActiveTransition(clips, tracks, 3)!.progress).toBe(0)
  })

  it('is inactive before the transition window and at the clip end', () => {
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 }),
      timedClip('b', 't0', 5, 5),
    ]
    expect(getActiveTransition(clips, tracks, 3.9)).toBeNull()
    expect(getActiveTransition(clips, tracks, 5)).toBeNull()
  })

  it('limits a fade inherited by a short split tail to the time that tail is active', () => {
    const clips = [
      timedClip('under', 't0', 0, 2),
      timedClip('left', 't1', 0, 0.9),
      timedClip('right', 't1', 0.9, 1 - 0.9, { type: 'fade', duration: 0.5 }, { startTime: 0.9 }),
    ]
    expect(getActiveTransition(clips, tracks, 0.75)).toBeNull()
    expect(getActiveTransition(clips, tracks, 0.9)).toMatchObject({
      outgoingClip: { id: 'right' },
      incomingClip: { id: 'under' },
      progress: 0,
    })
    expect(getActiveTransition(clips, tracks, 0.95)?.progress).toBeCloseTo(0.5)
    expect(getActiveTransition(clips, tracks, 1)).toBeNull()
  })

  it('picks the earliest of several same-track successors', () => {
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 }),
      timedClip('late', 't0', 12, 5),
      timedClip('next', 't0', 5, 5),
    ]
    expect(getActiveTransition(clips, tracks, 4.5)!.incomingClip.id).toBe('next')
  })

  it('falls back to the topmost visible clip spanning the cut when the track has no successor', () => {
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 }),
      timedClip('under', 't0', 0, 20),
      timedClip('over', 't1', 0, 20),
    ]
    // 'under' and 'over' both span the cut; the higher track index wins.
    expect(getActiveTransition(clips, tracks, 4.5)!.incomingClip.id).toBe('over')
  })

  it('ignores overlay clips when looking for the incoming clip', () => {
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 }),
      timedClip('text', 't1', 0, 20, { type: 'none', duration: 0 }, { overlayType: 'text' }),
    ]
    expect(getActiveTransition(clips, tracks, 4.5)).toBeNull()
  })

  it('ignores clips on hidden tracks as candidates', () => {
    const hiddenTracks = [track('t0', 0), track('t1', 1, false)]
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 }),
      timedClip('hidden', 't1', 0, 20),
    ]
    expect(getActiveTransition(clips, hiddenTracks, 4.5)).toBeNull()
  })

  it('skips a transition on a clip whose own track is hidden or missing', () => {
    const hiddenTracks = [track('t0', 0, false)]
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 }),
      timedClip('b', 't0', 5, 5),
    ]
    expect(getActiveTransition(clips, hiddenTracks, 4.5)).toBeNull()
    expect(getActiveTransition(clips, [], 4.5)).toBeNull()
  })
  // ESCSUITE-565: a redaction never takes part in a transition. One that
  // carries a transition (only a hand-edited file can) would otherwise be
  // skipped by the frame loops as the outgoing side, and one that follows a
  // media clip on its track would be taken for the incoming side.
  const redact = { overlayType: 'shape' as const, shapeData: { redact: true } as Clip['shapeData'] }

  it('never takes a redaction as the outgoing clip', () => {
    const clips = [
      timedClip('box', 't1', 0, 5, { type: 'fade', duration: 1 }, redact),
      timedClip('secret', 't0', 0, 20),
    ]
    expect(getActiveTransition(clips, tracks, 4.5)).toBeNull()
  })

  it('never takes a redaction as the incoming clip', () => {
    const clips = [
      timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 }),
      timedClip('box', 't0', 5, 5, { type: 'none', duration: 0 }, redact),
      timedClip('next', 't1', 0, 20),
    ]
    expect(getActiveTransition(clips, tracks, 4.5)!.incomingClip.id).toBe('next')
  })
})

// ESCSUITE-565: which redactions a frame loop holds back to draw over the
// transition — those above either side; one below both stays hidden in place.
describe('drawsOverTransition', () => {
  const tracks = [track('t0', 0), track('t1', 1), track('t2', 2), track('t3', 3)]
  const redact = { overlayType: 'shape' as const, shapeData: { redact: true } as Clip['shapeData'] }
  const transition = makeTransitionInfo({
    outgoingClip: timedClip('out', 't1', 0, 5),
    incomingClip: timedClip('in', 't2', 5, 5),
  })

  it('holds back a redaction above either side', () => {
    expect(drawsOverTransition(timedClip('box', 't3', 0, 9, undefined, redact), transition, tracks)).toBe(true)
    expect(drawsOverTransition(timedClip('box', 't2', 0, 9, undefined, redact), transition, tracks)).toBe(true)
  })

  it('leaves a redaction below both sides in place', () => {
    expect(drawsOverTransition(timedClip('box', 't0', 0, 9, undefined, redact), transition, tracks)).toBe(false)
    expect(drawsOverTransition(timedClip('box', 't1', 0, 9, undefined, redact), transition, tracks)).toBe(false)
  })

  it('leaves every other clip in place, and everything when no transition is running', () => {
    expect(drawsOverTransition(timedClip('text', 't3', 0, 9, undefined, { overlayType: 'text' }), transition, tracks)).toBe(false)
    expect(drawsOverTransition(timedClip('box', 't3', 0, 9, undefined, redact), null, tracks)).toBe(false)
  })
})

describe('getIncomingClipTime', () => {
  // ESCSUITE-133: a same-track incoming clip's timelinePosition sits at or
  // after the outgoing clip's end, so an unclamped
  // `currentTime - incomingClip.timelinePosition` is negative for the whole
  // transition. Same shape as `getActiveTransition`'s own fixtures above.
  const outgoingClip = timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 })
  const incomingClip = timedClip('b', 't0', 5, 5)
  const transition = { outgoingClip, incomingClip, progress: 0.5, type: 'fade' as TransitionType }

  it('clamps to 0 rather than going negative before the incoming clip nominally starts', () => {
    expect(getIncomingClipTime(transition, 4.5)).toBe(0)
    expect(getIncomingClipTime(transition, 4)).toBe(0)
    expect(getIncomingClipTime(transition, 4.999)).toBe(0)
  })

  it('passes a genuinely positive clip time through unchanged', () => {
    // The cross-track case: the incoming clip already started before the
    // transition window (`getActiveTransition`'s own fixture above).
    const overlapping = {
      ...transition,
      incomingClip: timedClip('over', 't1', 1, 20),
    }
    expect(getIncomingClipTime(overlapping, 4.5)).toBe(3.5)
  })
})

describe('presetSuppressionFor', () => {
  // ESCSUITE-147: the readers of a clip's animation — the selection box, the hit
  // test, the marquee, a keyframe drag's seed — have to leave out whichever
  // preset side the active transition owns, because that is how the renderer
  // draws it. This is the one answer they all ask for.
  const outgoingClip = timedClip('a', 't0', 0, 5, { type: 'fade', duration: 1 })
  const incomingClip = timedClip('b', 't0', 5, 5)
  const transition = { outgoingClip, incomingClip, progress: 0.5, type: 'fade' as TransitionType }

  it('hands back the renderer’s own frozen options object for each side', () => {
    // Identity, not shape: the renderer indexes this very pair, and a reader
    // that built a literal would allocate one per pointer move.
    expect(presetSuppressionFor(outgoingClip, transition)).toBe(PRESET_SUPPRESSION.out)
    expect(presetSuppressionFor(incomingClip, transition)).toBe(PRESET_SUPPRESSION.in)
  })

  it('suppresses nothing without a transition', () => {
    expect(presetSuppressionFor(outgoingClip, null)).toBeUndefined()
    expect(presetSuppressionFor(outgoingClip, undefined)).toBeUndefined()
  })

  it('suppresses nothing on a clip the transition does not name', () => {
    expect(presetSuppressionFor(timedClip('c', 't1', 0, 5), transition)).toBeUndefined()
  })

  it('suppresses nothing on an overlay clip, which the renderer never suppresses', () => {
    // `drawFrame.ts` dispatches an overlay through `drawOverlayClip` before the
    // transition skip and passes it no modifiers, so a text or shape overlay
    // carrying a transition is drawn with its own out-preset fully applied —
    // whatever the transition says. A reader that suppressed it would box and
    // hit-test that overlay where the picture is not: this ticket's bug, with
    // the sides reversed.
    const overlay = timedClip('o', 't0', 0, 5, { type: 'fade', duration: 1 }, {
      sourceVideoId: '',
      overlayType: 'text',
    })
    const overlayTransition = { ...transition, outgoingClip: overlay }

    expect(presetSuppressionFor(overlay, overlayTransition)).toBeUndefined()
  })
})

describe('checkAborted', () => {
  it('does nothing without a signal, or with one that is not aborted', () => {
    expect(() => checkAborted()).not.toThrow()
    expect(() => checkAborted(new AbortController().signal)).not.toThrow()
  })

  it('throws ExportAbortedError once the signal is aborted', () => {
    const controller = new AbortController()
    controller.abort()
    expect(() => checkAborted(controller.signal)).toThrow(ExportAbortedError)
    expect(() => checkAborted(controller.signal)).toThrow('Export was cancelled')
    expect(new ExportAbortedError().name).toBe('ExportAbortedError')
  })
})

describe('blendModeToCanvas', () => {
  it('maps every blend mode to a canvas composite operation', () => {
    expect(blendModeToCanvas).toEqual({
      normal: 'source-over',
      multiply: 'multiply',
      screen: 'screen',
      overlay: 'overlay',
      darken: 'darken',
      lighten: 'lighten',
      difference: 'difference',
      add: 'lighter',
    })
  })
})

describe('export support probes', () => {
  it('report supported when the three WebCodecs globals exist', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      expect(hasMP4EncodeGlobals()).toBe(true)
      await expect(isMP4ExportSupported(1920, 1080)).resolves.toEqual({ video: true, audio: true })
      await expect(isWebMExportSupported(1920, 1080)).resolves.toEqual({ video: true, audio: true })
    } finally {
      codecs.uninstall()
    }
  })

  it('report unsupported when WebCodecs is absent', async () => {
    const restore = removeWebCodecsGlobals()
    try {
      expect(hasMP4EncodeGlobals()).toBe(false)
      await expect(isMP4ExportSupported(1920, 1080)).resolves.toEqual({ video: false, audio: false })
      await expect(isWebMExportSupported(1920, 1080)).resolves.toEqual({ video: false, audio: false })
    } finally {
      restore()
    }
  })
})

describe('findSupportedVideoConfig', () => {
  it('returns the first config whose isConfigSupported() answers true', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = (c) => c.codec === 'b'
      const found = await findSupportedVideoConfig([
        { codec: 'a' } as VideoEncoderConfig,
        { codec: 'b' } as VideoEncoderConfig,
        { codec: 'c' } as VideoEncoderConfig,
      ])
      expect(found?.config).toMatchObject({ codec: 'b' })
      expect(found?.candidate).toMatchObject({ codec: 'b' })
      expect(codecs.encoder.configs.map((c) => (c as { codec: string }).codec)).toEqual(['a', 'b'])
    } finally {
      codecs.uninstall()
    }
  })

  it('skips a config whose probe throws and keeps trying', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = (c) =>
        c.codec === 'a' ? Promise.reject(new Error('probe blew up')) : true
      const found = await findSupportedVideoConfig([
        { codec: 'a' } as VideoEncoderConfig,
        { codec: 'b' } as VideoEncoderConfig,
      ])
      expect(found?.config).toMatchObject({ codec: 'b' })
    } finally {
      codecs.uninstall()
    }
  })

  it('returns null when nothing in the list is supported', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = () => false
      const found = await findSupportedVideoConfig([{ codec: 'a' } as VideoEncoderConfig])
      expect(found).toBeNull()
    } finally {
      codecs.uninstall()
    }
  })

  // Review round 1, MINOR 3: a caller that needs to know *which candidate it
  // asked about* (exportWebM.ts labelling its muxer track) must read
  // `candidate`, not `config` — the browser owes nothing about what
  // `config.codec` looks like once it has normalised it.
  it('keeps the original candidate even when the browser returns a differently-normalised config', async () => {
    const previous = (globalThis as { VideoEncoder?: unknown }).VideoEncoder
    ;(globalThis as { VideoEncoder?: unknown }).VideoEncoder = {
      isConfigSupported: async (config: VideoEncoderConfig) => ({
        supported: true,
        config: { ...config, codec: 'vp08.00.10.08' },
      }),
    }
    try {
      const found = await findSupportedVideoConfig([{ codec: 'vp8' } as VideoEncoderConfig])
      expect(found?.candidate.codec).toBe('vp8')
      expect(found?.config.codec).toBe('vp08.00.10.08')
    } finally {
      ;(globalThis as { VideoEncoder?: unknown }).VideoEncoder = previous
    }
  })
})

describe('webMVideoCodecConfigs', () => {
  it('offers VP9 before VP8, at the requested size and bitrate', () => {
    expect(webMVideoCodecConfigs(1280, 720, 5_000_000, 30)).toEqual([
      { codec: 'vp09.00.10.08', width: 1280, height: 720, bitrate: 5_000_000, framerate: 30, latencyMode: 'quality' },
      { codec: 'vp8', width: 1280, height: 720, bitrate: 5_000_000, framerate: 30, latencyMode: 'quality' },
    ])
  })

  // ESCSUITE-609: under a file-size target, every rung at constant bitrate
  // first, then the plain ladder for a browser that refuses constant.
  it('asks for constant bitrate first under a target, then the plain ladder', () => {
    const plain = webMVideoCodecConfigs(1280, 720, 900_000, 30)
    expect(webMVideoCodecConfigs(1280, 720, 900_000, 30, true)).toEqual([
      ...plain.map((config) => ({ ...config, bitrateMode: 'constant' })),
      ...plain,
    ])
  })
})

describe('isWebMExportSupported', () => {
  it('falls back to VP8 when VP9 cannot be configured', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = (c) => c.codec === 'vp8'
      await expect(isWebMExportSupported(1920, 1080)).resolves.toEqual({ video: true, audio: true })
    } finally {
      codecs.uninstall()
    }
  })

  it('reports unsupported when neither VP9 nor VP8 can be configured', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = () => false
      await expect(isWebMExportSupported(1920, 1080)).resolves.toEqual({ video: false, audio: true })
    } finally {
      codecs.uninstall()
    }
  })

  // ESCSUITE-175 fix round: WebM's probe answers the same two questions MP4's
  // does, for the same reason — a browser with VP9 and no Opus encoder exports
  // a WebM with no sound in it, and the dialog can only say so if something
  // asked.
  it('answers audio: false when VP9 works but Opus does not', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.audio.answer = () => false
      await expect(isWebMExportSupported(1920, 1080)).resolves.toEqual({ video: true, audio: false })
    } finally {
      codecs.uninstall()
    }
  })

  // ESCSUITE-609: under a target the dialog asks about the bitrate the target
  // derives, on the exporter's own constant-first ladder.
  it('probes at a target\'s bitrate, constant first, when given one', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = (c) => (c as VideoEncoderConfig).bitrateMode !== 'constant'
      await expect(isWebMExportSupported(1280, 720, { videoBitrate: 900_000 })).resolves.toEqual({ video: true, audio: true })
      const configs = codecs.encoder.configs as VideoEncoderConfig[]
      expect(configs.map((c) => [c.codec, c.bitrate, c.bitrateMode])).toEqual([
        ['vp09.00.10.08', 900_000, 'constant'],
        ['vp8', 900_000, 'constant'],
        ['vp09.00.10.08', 900_000, undefined],
      ])
    } finally {
      codecs.uninstall()
    }
  })

  it('probes Opus at the one codec WebM writes', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      await isWebMExportSupported(1920, 1080)
      expect(codecs.audio.configs[0]).toMatchObject({ codec: 'opus' })
    } finally {
      codecs.uninstall()
    }
  })
})

describe('mp4VideoCodecConfigs', () => {
  // The ladder exportMP4.ts used to build inline. Lifted into exportTypes.ts
  // (ESCSUITE-175) so the dialog's up-front probe and the exporter's own
  // `configure()` cannot ask different questions, the same reason
  // `webMVideoCodecConfigs` exists.
  it('walks quality to compatibility, hardware-preferred first, at the requested size', () => {
    const configs = mp4VideoCodecConfigs(1280, 720, 5_000_000, 30)

    expect(configs).toHaveLength(10)
    expect(configs.map((c) => c.codec)).toEqual([
      'avc1.640028',
      'avc1.4d0028',
      'avc1.42001f',
      'avc1.640033',
      'avc1.4d0033',
      'avc1.640028',
      'avc1.4d0028',
      'avc1.42001f',
      'avc1.640033',
      'avc1.4d0033',
    ])
    expect(configs.slice(0, 5).every((c) => c.hardwareAcceleration === 'prefer-hardware')).toBe(true)
    expect(configs.slice(5).every((c) => c.hardwareAcceleration === 'no-preference')).toBe(true)
    expect(configs[0]).toEqual({
      codec: 'avc1.640028',
      width: 1280,
      height: 720,
      bitrate: 5_000_000,
      framerate: 30,
      latencyMode: 'quality',
      hardwareAcceleration: 'prefer-hardware',
    })
  })
})

describe('audio encoder configs / isAudioCodecSupported', () => {
  it('describes AAC-LC at the given rate, channel count and bitrate', () => {
    expect(aacEncoderConfig(48000, 2, 192_000)).toEqual({
      codec: 'mp4a.40.2',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 192_000,
    })
  })

  it('describes Opus the same way, for WebM', () => {
    expect(opusEncoderConfig(48000, 2, 192_000)).toEqual({
      codec: 'opus',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 192_000,
    })
  })

  it('answers true when the browser can configure it', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      await expect(isAudioCodecSupported(aacEncoderConfig(48000, 2, 192_000))).resolves.toBe(true)
      expect(codecs.audio.configs[0]).toMatchObject({ codec: 'mp4a.40.2' })
    } finally {
      codecs.uninstall()
    }
  })

  it('answers false when the browser refuses it', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.audio.answer = () => false
      await expect(isAudioCodecSupported(aacEncoderConfig(48000, 2, 192_000))).resolves.toBe(false)
    } finally {
      codecs.uninstall()
    }
  })

  it('answers false when the probe itself throws', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.audio.answer = () => Promise.reject(new Error('probe blew up'))
      await expect(isAudioCodecSupported(aacEncoderConfig(48000, 2, 192_000))).resolves.toBe(false)
    } finally {
      codecs.uninstall()
    }
  })

  it('answers false when there is no AudioEncoder at all', async () => {
    const previous = (globalThis as { AudioEncoder?: unknown }).AudioEncoder
    Reflect.deleteProperty(globalThis as object, 'AudioEncoder')
    try {
      await expect(isAudioCodecSupported(aacEncoderConfig(48000, 2, 192_000))).resolves.toBe(false)
    } finally {
      ;(globalThis as { AudioEncoder?: unknown }).AudioEncoder = previous
    }
  })

  it('names each video format\u2019s audio codec', () => {
    expect(audioCodecName('mp4')).toBe('AAC')
    expect(audioCodecName('webm')).toBe('Opus')
  })
})

describe('isMP4ExportSupported', () => {
  // ESCSUITE-175: this used to be a synchronous read of which globals exist,
  // so a browser with WebCodecs but no H.264 encoder read "MP4 available" and
  // a browser with no AAC encoder (Firefox 155, measured 2026-10-02) exported
  // a silent file with only a console.warn to show for it. It is now the same
  // shape of real probe WebM's has had since ESCSUITE-22/29, and it answers
  // the two questions separately because the two failures are different: no
  // H.264 means no MP4 at all, no AAC means an MP4 with no sound.
  it('falls down the H.264 ladder, and still answers video: true', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = (c) => c.codec === 'avc1.42001f'
      await expect(isMP4ExportSupported(1920, 1080)).resolves.toEqual({ video: true, audio: true })
    } finally {
      codecs.uninstall()
    }
  })

  it('answers video: false when no H.264 profile can be configured', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = () => false
      await expect(isMP4ExportSupported(1920, 1080)).resolves.toEqual({ video: false, audio: true })
    } finally {
      codecs.uninstall()
    }
  })

  it('answers audio: false when H.264 works but AAC does not — the Firefox 155 case', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.audio.answer = () => false
      await expect(isMP4ExportSupported(1920, 1080)).resolves.toEqual({ video: true, audio: false })
    } finally {
      codecs.uninstall()
    }
  })

  it('probes at the size it is given', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      await isMP4ExportSupported(854, 480)
      expect(codecs.encoder.configs[0]).toMatchObject({ width: 854, height: 480 })
    } finally {
      codecs.uninstall()
    }
  })
})

// ESCSUITE-237: Chromium's H.264 encoder refuses some sizes `parseProject`
// accepts (64x8, 2x2, 3840x2 — 16x16 encodes), and the ladder finding nothing
// used to be reported as "this browser cannot encode H.264" whatever the cause.
// One reference size, 1280x720, through the same ladder tells the two apart —
// and is asked only once the requested size has failed.
describe('isMP4ExportSupported under a file-size target (ESCSUITE-609)', () => {
  it('probes at the target\'s bitrate, constant first', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      await expect(isMP4ExportSupported(1280, 720, { videoBitrate: 1_700_000 })).resolves.toEqual({ video: true, audio: true })
      expect(codecs.encoder.configs[0]).toMatchObject({ codec: 'avc1.640028', bitrate: 1_700_000, bitrateMode: 'constant' })
    } finally {
      codecs.uninstall()
    }
  })

  it('asks the size question at the target\'s bitrate when H.264 refuses', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = (c) => (c as VideoEncoderConfig).width >= 16 && (c as VideoEncoderConfig).height >= 16
      const support = await isMP4ExportSupported(64, 8, { videoBitrate: 300_000 })
      expect(support.outputSizeReason).toBe(mp4OutputSizeReason(64, 8))
      const configs = codecs.encoder.configs as VideoEncoderConfig[]
      // The whole constant-first ladder at 64x8 (twice the rungs), then the reference.
      expect(configs).toHaveLength(21)
      expect(configs[20]).toMatchObject({ width: 1280, height: 720, bitrate: 300_000 })
    } finally {
      codecs.uninstall()
    }
  })
})

describe('isMP4ExportSupported at a size H.264 refuses', () => {
  /** An encoder that refuses any side under 16 px, the floor ESCSUITE-237 measured. */
  const refusesUnder16 = (c: { width?: number; height?: number }) =>
    (c.width ?? 0) >= 16 && (c.height ?? 0) >= 16

  it('names the output size, not the browser, when 1280x720 encodes', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = (c) => refusesUnder16(c as VideoEncoderConfig)
      await expect(isMP4ExportSupported(64, 8)).resolves.toEqual({
        video: false,
        audio: true,
        outputSizeReason: mp4OutputSizeReason(64, 8),
      })
      const configs = codecs.encoder.configs as VideoEncoderConfig[]
      // The whole ladder at 64x8, then the reference ladder's first rung.
      expect(configs).toHaveLength(11)
      expect(configs.slice(0, 10).every((c) => c.width === 64 && c.height === 8)).toBe(true)
      expect(configs[10]).toMatchObject({ width: 1280, height: 720 })
    } finally {
      codecs.uninstall()
    }
  })

  it('names the output size as too large when 7680x4320 is refused and 1280x720 encodes', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = (c) => (c as VideoEncoderConfig).width <= 4096
      const support = await isMP4ExportSupported(7680, 4320)
      expect(support.video).toBe(false)
      expect(support.outputSizeReason).toBe(
        'The output size 7680×4320 is too large for H.264 in this browser; WebM and GIF are unaffected.'
      )
    } finally {
      codecs.uninstall()
    }
  })

  it('keeps the no-H.264 answer, with no size reason, when 1280x720 is refused too', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      codecs.encoder.answer = () => false
      const support = await isMP4ExportSupported(64, 8)
      expect(support).toEqual({ video: false, audio: true })
      expect(support.outputSizeReason).toBeUndefined()
      expect(codecs.encoder.configs).toHaveLength(20)
    } finally {
      codecs.uninstall()
    }
  })

  it('never asks about the reference size when the requested size encodes', async () => {
    const codecs = installWebCodecsDoubles()
    try {
      await isMP4ExportSupported(64, 48)
      expect(codecs.encoder.configs).toHaveLength(1)
      expect(codecs.encoder.configs[0]).toMatchObject({ width: 64, height: 48 })
    } finally {
      codecs.uninstall()
    }
  })
})

// ESCSUITE-312: lifted out of `ExportDialog.tsx` so the dialog's completion sentence and the
// headless render's no-AAC refusal ask one question, not two that can drift.
describe('projectHasAudio', () => {
  const media = (id: string, mediaType: SourceVideo['mediaType']): SourceVideo =>
    ({ id, width: 64, height: 48, mediaType } as unknown as SourceVideo)
  const muted = (id: string): Track => ({ ...track(id, 0), muted: true })

  it('is true for a video clip on a present, visible, unmuted track', () => {
    expect(projectHasAudio([clip('c', 's', 't')], [track('t', 0)], [media('s', 'video')])).toBe(true)
  })

  it('is true for an audio clip', () => {
    expect(projectHasAudio([clip('c', 's', 't')], [track('t', 0)], [media('s', 'audio')])).toBe(true)
  })

  it('is false for an image-only timeline', () => {
    expect(projectHasAudio([clip('c', 's', 't')], [track('t', 0)], [media('s', 'image')])).toBe(false)
  })

  it('is false when the only sounded clip is on a muted track', () => {
    expect(projectHasAudio([clip('c', 's', 't')], [muted('t')], [media('s', 'video')])).toBe(false)
  })

  it('is false when the only sounded clip is on a hidden track', () => {
    expect(projectHasAudio([clip('c', 's', 't')], [track('t', 0, false)], [media('s', 'video')])).toBe(false)
  })

  it('is false when the clip names a track that is gone', () => {
    expect(projectHasAudio([clip('c', 's', 'gone')], [track('t', 0)], [media('s', 'video')])).toBe(false)
  })

  it('is false for an overlay clip, which has no source', () => {
    expect(projectHasAudio([clip('c', '', 't')], [track('t', 0)], [media('s', 'video')])).toBe(false)
  })

  it('is true when any one clip qualifies among silent ones', () => {
    expect(
      projectHasAudio(
        [clip('a', 'img', 't'), clip('b', 's', 't')],
        [track('t', 0)],
        [media('img', 'image'), media('s', 'audio')],
      ),
    ).toBe(true)
  })

  it('is false for an empty timeline', () => {
    expect(projectHasAudio([], [track('t', 0)], [])).toBe(false)
  })
})

// ESCSUITE-312: the sources `projectHasAudio` is true because of — the headless refusal reads
// each one's container headers, once per source however many clips use it.
describe('audioCandidateSources', () => {
  const media = (id: string, mediaType: SourceVideo['mediaType']): SourceVideo =>
    ({ id, width: 64, height: 48, mediaType } as unknown as SourceVideo)

  it('lists each sounded source once, in first-use order, and nothing else', () => {
    const sources = [media('img', 'image'), media('v', 'video'), media('a', 'audio'), media('hid', 'video')]
    const clips = [
      clip('c1', 'v', 't'), clip('c2', 'img', 't'), clip('c3', 'v', 't'),
      clip('c4', 'a', 't'), clip('c5', 'hid', 'hidden'), clip('c6', 'gone', 't'),
    ]
    const tracks = [track('t', 0), track('hidden', 1, false)]
    expect(audioCandidateSources(clips, tracks, sources).map((s) => s.id)).toEqual(['v', 'a'])
  })

  // ESCSUITE-471: a clip above 2× is mixed silent, so its source is no reason for sound.
  it('leaves out a clip too fast to be heard, and keeps one at 2×', () => {
    const tracks = [track('t', 0)]
    const sources = [media('v', 'video'), media('w', 'video')]
    const fast = { ...clip('c1', 'v', 't'), speed: 4 }
    const heard = { ...clip('c2', 'w', 't'), speed: 2 }
    expect(audioCandidateSources([fast], tracks, sources)).toEqual([])
    expect(projectHasAudio([fast], tracks, sources)).toBe(false)
    expect(audioCandidateSources([fast, heard], tracks, sources).map((s) => s.id)).toEqual(['w'])
  })

  it('is empty exactly when projectHasAudio is false', () => {
    const tracks = [{ ...track('t', 0), muted: true }]
    const sources = [media('v', 'video')]
    expect(audioCandidateSources([clip('c', 'v', 't')], tracks, sources)).toEqual([])
    expect(projectHasAudio([clip('c', 'v', 't')], tracks, sources)).toBe(false)
  })
})

describe('ExportError code', () => {
  it('carries the code it is given', () => {
    const error = new ExportError('too small', [], undefined, undefined, 'OUTPUT_SIZE_UNSUPPORTED')
    expect(error.code).toBe('OUTPUT_SIZE_UNSUPPORTED')
  })

  it('carries the no-AAC refusal\'s code (ESCSUITE-312)', () => {
    const error = new ExportError('no AAC', [], undefined, undefined, 'AUDIO_CODEC_UNAVAILABLE')
    expect(error.code).toBe('AUDIO_CODEC_UNAVAILABLE')
  })

  it('has no code when none is given, as every existing throw does', () => {
    expect(new ExportError('anything', []).code).toBeUndefined()
  })
})

describe('export reason sentences', () => {
  it('names the two browsers that can export, for the no-WebCodecs-at-all case', () => {
    expect(EXPORT_NO_WEBCODECS_REASON).toBe(
      'Exporting needs WebCodecs, which this browser does not provide. Chrome or Edge can export this project.'
    )
  })

  it('names the two browsers that can export, for the no-WebM-codec case', () => {
    expect(WEBM_NO_CODEC_REASON).toBe('This browser cannot encode WebM video — Chrome or Edge can.')
  })

  it('says MP4 is out and names what is left, for the no-H.264 case', () => {
    expect(MP4_NO_CODEC_REASON).toBe(
      'This browser cannot encode H.264, so MP4 export is unavailable here. WebM and GIF are.'
    )
  })

  it('calls an output size too large, not too small, when no side is under 16 (ESCSUITE-237)', () => {
    // A size the ladder's Level 5.1 ceiling refuses (8K, which `parseProject`
    // allows) in a browser that encodes 1280x720 is the size's fault too — but
    // "too small" would be false.
    expect(mp4OutputSizeReason(7680, 4320)).toBe(
      'The output size 7680×4320 is too large for H.264 in this browser; WebM and GIF are unaffected.'
    )
    // The boundary: 16 on both sides is not "too small".
    expect(mp4OutputSizeReason(16, 16)).toMatch(/too large/)
    expect(mp4OutputSizeReason(16, 15)).toMatch(/too small/)
  })

  it('names the requested size and the floor, for an output size H.264 refuses (ESCSUITE-237)', () => {
    // 16x16 is the smallest size the ticket measured Chromium's H.264 encoder
    // accepting (64x8, 64x2, 2x2 and 3840x2 refused; 16x16 and 64x48 encoded).
    expect(mp4OutputSizeReason(64, 8)).toBe(
      'The output size 64×8 is too small for H.264 — MP4 needs at least 16×16; WebM and GIF are unaffected.'
    )
  })

  it('covers the case where WebCodecs is present but neither video codec is', () => {
    expect(EXPORT_NO_VIDEO_CODEC_REASON).toBe(
      'This browser cannot encode WebM video or MP4 video — Chrome or Edge can.'
    )
  })

  it('warns before the export, per format, naming the other format as the way out', () => {
    expect(noAudioNote('mp4')).toBe(
      'MP4 export in this browser will have no sound (no AAC encoder). WebM keeps the audio.'
    )
    expect(noAudioNote('webm')).toBe(
      'WebM export in this browser will have no sound (no Opus encoder). MP4 keeps the audio.'
    )
  })

  // A browser with no AudioEncoder at all makes both formats silent, and then
  // "the other one keeps the audio" is false on both sides — the same trap
  // EXPORT_NO_VIDEO_CODEC_REASON exists for on the video side. The clause is
  // dropped rather than a sixth sentence invented.
  it('drops the way-out clause when the other format is silent too', () => {
    expect(noAudioNote('mp4', false)).toBe(
      'MP4 export in this browser will have no sound (no AAC encoder).'
    )
    expect(noAudioNote('webm', false)).toBe(
      'WebM export in this browser will have no sound (no Opus encoder).'
    )
  })

  it('reports after the export, naming the codec the browser lacked', () => {
    expect(exportedWithoutSoundReason('mp4')).toBe(
      'Exported without sound — this browser has no AAC encoder.'
    )
    expect(exportedWithoutSoundReason('webm')).toBe(
      'Exported without sound — this browser has no Opus encoder.'
    )
  })
})

describe('waitForEncoderBackpressure', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  // An encoder without the `dequeue` event (it is no EventTarget here): the
  // default wait falls back to its 5ms timer.
  it('falls back to the 5ms timer for an encoder that has no dequeue event', async () => {
    vi.useFakeTimers()
    const encoder = { encodeQueueSize: 25 }

    const promise = waitForEncoderBackpressure({
      encoder,
      threshold: 20,
      getError: () => null,
      log: vi.fn(),
      exportLog: [],
      frameIndex: 0,
      totalFrames: 10,
    })

    // The queue drains while the real sleep is pending; advancing past its
    // 5ms resolves it, and the loop's next check finds the queue clear.
    encoder.encodeQueueSize = 10
    await vi.advanceTimersByTimeAsync(5)

    await expect(promise).resolves.toBeUndefined()
  })

  /** An encoder whose queue this test empties, with the `dequeue` event a real one fires. */
  class QueuedEncoder extends EventTarget {
    encodeQueueSize: number
    listeners = 0
    constructor(size: number) {
      super()
      this.encodeQueueSize = size
    }
    addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
      this.listeners += 1
      super.addEventListener(...args)
    }
    removeEventListener(...args: Parameters<EventTarget['removeEventListener']>) {
      this.listeners -= 1
      super.removeEventListener(...args)
    }
    dequeue(count = 1) {
      this.encodeQueueSize -= count
      this.dispatchEvent(new Event('dequeue'))
    }
  }
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }
  const waitOn = (encoder: { encodeQueueSize: number }, getError: () => Error | null = () => null) =>
    waitForEncoderBackpressure({
      encoder,
      threshold: 5,
      getError,
      log: vi.fn(),
      exportLog: [],
      frameIndex: 0,
      totalFrames: 10,
    })

  // ESCSUITE-723: a hidden tab's timers run about once a second, so the wait
  // must not need one. Fake timers that nothing advances hold every timer back.
  it("resolves on the encoder's own dequeue event while timers are held back", async () => {
    vi.useFakeTimers()
    const encoder = new QueuedEncoder(8)
    let resolved = false
    const wait = waitOn(encoder).then(() => {
      resolved = true
    })

    encoder.dequeue()
    await settle()
    expect(resolved).toBe(false) // 7 queued: still over the threshold

    encoder.dequeue(2)
    await settle()
    expect(resolved).toBe(true)
    await wait
    expect(encoder.listeners).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('checks for an encoder error on the backstop timer when no dequeue comes', async () => {
    vi.useFakeTimers()
    const encoder = new QueuedEncoder(8)
    let error: Error | null = null
    const wait = waitOn(encoder, () => error)
    const outcome = expect(wait).rejects.toThrow('encoder exploded')

    error = new Error('encoder exploded')
    await vi.advanceTimersByTimeAsync(5)

    await outcome
    expect(encoder.listeners).toBe(0)
  })

  it('still gives up on a stuck encoder that fires dequeue without draining', async () => {
    vi.useFakeTimers()
    const encoder = new QueuedEncoder(8)
    const outcome = expect(waitOn(encoder)).rejects.toThrow('Video encoder backpressure timeout')

    encoder.dequeue(0)
    await vi.advanceTimersByTimeAsync(30_010)

    await outcome
    expect(encoder.listeners).toBe(0)
  })

  it('resolves immediately when the queue is already at or under the threshold', async () => {
    const log = vi.fn()
    await waitForEncoderBackpressure({
      encoder: { encodeQueueSize: 5 },
      threshold: 20,
      getError: () => null,
      log,
      exportLog: [],
      frameIndex: 0,
      totalFrames: 10,
    })
    expect(log).not.toHaveBeenCalled()
  })

  it('waits (sleeping between checks) until the queue drains', async () => {
    const encoder = { encodeQueueSize: 25 }
    const sleep = vi.fn(async () => {
      encoder.encodeQueueSize = 10
    })
    await waitForEncoderBackpressure({
      encoder,
      threshold: 20,
      getError: () => null,
      log: vi.fn(),
      exportLog: [],
      frameIndex: 0,
      totalFrames: 10,
      sleep,
    })
    expect(sleep).toHaveBeenCalledTimes(1)
  })

  it('throws the encoder error reported while waiting, logging it', async () => {
    const error = new Error('encoder exploded')
    const log = vi.fn()
    const exportLog: Array<{ phase: string; detail: string; timestamp: number }> = []

    await expect(
      waitForEncoderBackpressure({
        encoder: { encodeQueueSize: 25 },
        threshold: 20,
        getError: () => error,
        log,
        exportLog,
        frameIndex: 3,
        totalFrames: 10,
        sleep: vi.fn(async () => {}),
      })
    ).rejects.toBe(error)

    expect(log).toHaveBeenCalledWith('error', 'Encoder error during backpressure: encoder exploded')
  })

  it('gives up with an ExportError once the timeout elapses with no progress', async () => {
    const log = vi.fn()
    let now = 0
    await expect(
      waitForEncoderBackpressure({
        encoder: { encodeQueueSize: 25 },
        threshold: 20,
        getError: () => null,
        log,
        exportLog: [],
        frameIndex: 4,
        totalFrames: 10,
        timeoutMs: 100,
        now: () => now,
        sleep: vi.fn(async () => {
          now += 60
        }),
      })
    ).rejects.toMatchObject({
      name: 'ExportError',
      message: 'Video encoder backpressure timeout - encoder may be stuck',
      frameIndex: 4,
      totalFrames: 10,
    })

    expect(log).toHaveBeenCalledWith('fatal', 'Backpressure timeout at frame 4, queue size: 25')
  })

  it('carries the caller\'s own log into the thrown ExportError', async () => {
    const exportLog = [{ phase: 'init', detail: 'start', timestamp: 0 }]
    const error = (await waitForEncoderBackpressure({
      encoder: { encodeQueueSize: 25 },
      threshold: 20,
      getError: () => null,
      log: vi.fn(),
      exportLog,
      frameIndex: 0,
      totalFrames: 1,
      timeoutMs: -1,
      now: () => 0,
      sleep: vi.fn(async () => {}),
    }).catch((e: unknown) => e)) as ExportError

    expect(error).toBeInstanceOf(ExportError)
    expect(error.exportLog).toBe(exportLog)
  })
})

describe('getQualitySettings', () => {
  it('returns the bitrate pair for every quality level', () => {
    expect(getQualitySettings('low')).toEqual({ videoBitrate: 2_000_000, audioBitrate: 128_000 })
    expect(getQualitySettings('medium')).toEqual({ videoBitrate: 5_000_000, audioBitrate: 192_000 })
    expect(getQualitySettings('high')).toEqual({ videoBitrate: 10_000_000, audioBitrate: 256_000 })
  })
})

describe('getResolution', () => {
  it('uses the project resolution when asked for "project"', () => {
    expect(getResolution('project', 640, 360, { width: 1280, height: 720 }))
      .toEqual({ width: 1280, height: 720 })
  })

  it('rounds an odd project resolution up to even dimensions', () => {
    expect(getResolution('project', 640, 360, { width: 1281, height: 721 }))
      .toEqual({ width: 1282, height: 722 })
  })

  it('falls back to the source size when "project" has no project resolution', () => {
    expect(getResolution('project', 640, 360)).toEqual({ width: 640, height: 360 })
  })

  it('rounds an odd source size up to even when "project" has no project resolution', () => {
    // The only path left that sizes from the source itself (ESCSUITE-111 dropped
    // 'original'); the encoder still needs even dimensions, so both odd sides bump.
    expect(getResolution('project', 1281, 721)).toEqual({ width: 1282, height: 722 })
    expect(getResolution('project', 1280, 721)).toEqual({ width: 1280, height: 722 })
  })

  it('scales presets to the source aspect ratio', () => {
    expect(getResolution('1080p', 1920, 1080)).toEqual({ width: 1920, height: 1080 })
    expect(getResolution('720p', 1920, 1080)).toEqual({ width: 1280, height: 720 })
    expect(getResolution('480p', 1920, 1080)).toEqual({ width: 854, height: 480 })
  })

  it('keeps preset widths even after aspect scaling', () => {
    // 720 * (1001/1000) = 720.72 -> 721 -> 722
    expect(getResolution('720p', 1001, 1000)).toEqual({ width: 722, height: 720 })
  })

  it('keeps a portrait preset height even after aspect scaling', () => {
    // 999x1000 is taller than wide, so the preset is the width (ESCSUITE-637):
    // 720 / (999/1000) = 720.72 -> 721 -> 722
    expect(getResolution('720p', 999, 1000)).toEqual({ width: 720, height: 722 })
  })

  // Review round 1 (ESCSUITE-111): 'targetHeights[resolution] || originalHeight'
  // silently produced a plausible-looking size for a string no typed caller can
  // pass any more (ExportOptions['resolution'] is now the exact four literals).
  // The only way to reach this arm is bypassing the type system, so it throws
  // rather than guessing.
  it('throws for an unknown resolution name instead of silently falling back', () => {
    expect(() => getResolution('4k' as never, 1000, 500)).toThrow(/unknown resolution "4k"/)
  })

  // ESCSUITE-94: the box a preset fills is the project's shape. It used to take
  // its aspect from `getBaseDimensions` — the bottom clip's source — so a 16:9
  // project whose bottom clip happened to be 4:3 exported 960x720 for "720p"
  // and the frame was letterboxed on top of being the wrong size. On a
  // landscape or square project the preset is the height.
  it('takes a preset aspect ratio from the project, not from the source', () => {
    const project = { width: 1280, height: 720 }
    expect(getResolution('1080p', 640, 480, project)).toEqual({ width: 1920, height: 1080 })
    expect(getResolution('720p', 640, 480, project)).toEqual({ width: 1280, height: 720 })
    // 480 * 16/9 = 853.33 -> 853 -> 854, the one even width in the ladder.
    expect(getResolution('480p', 640, 480, project)).toEqual({ width: 854, height: 480 })
  })

  // ESCSUITE-637: on a project taller than wide, a preset is the *width* (the
  // short side), so "720p" of a 9:16 project is 720x1280, the usual smaller
  // size for Shorts and Reels. It used to be the height, which made "1080p"
  // 608x1080 and offered no 720x1280 at all.
  it('scales the short side of a 9:16 portrait project', () => {
    const project = { width: 1080, height: 1920 }
    expect(getResolution('1080p', 1920, 1080, project)).toEqual({ width: 1080, height: 1920 })
    expect(getResolution('720p', 1920, 1080, project)).toEqual({ width: 720, height: 1280 })
    // 480 x 16/9 = 853.33 -> 853 -> 854, rounded up to even like a landscape width.
    expect(getResolution('480p', 1920, 1080, project)).toEqual({ width: 480, height: 854 })
    expect(getResolution('360p', 1920, 1080, project)).toEqual({ width: 360, height: 640 })
  })

  it('scales the short side of a 4:5 portrait project', () => {
    const project = { width: 1080, height: 1350 }
    expect(getResolution('1080p', 1920, 1080, project)).toEqual({ width: 1080, height: 1350 })
    expect(getResolution('720p', 1920, 1080, project)).toEqual({ width: 720, height: 900 })
  })

  it('keeps the preset as the height of a square project', () => {
    const project = { width: 1080, height: 1080 }
    expect(getResolution('1080p', 1920, 1080, project)).toEqual({ width: 1080, height: 1080 })
    expect(getResolution('720p', 1920, 1080, project)).toEqual({ width: 720, height: 720 })
    expect(getResolution('480p', 1920, 1080, project)).toEqual({ width: 480, height: 480 })
  })

  it('scales the short side of a portrait source when no project size is given', () => {
    expect(getResolution('720p', 1080, 1920)).toEqual({ width: 720, height: 1280 })
    expect(getResolution('720p', 1080, 1920, { width: 0, height: 0 }))
      .toEqual({ width: 720, height: 1280 })
  })

  it('still uses the source aspect ratio for a preset when no project size is given', () => {
    expect(getResolution('720p', 640, 480)).toEqual({ width: 960, height: 720 })
  })

  it('ignores a degenerate project size when scaling a preset', () => {
    expect(getResolution('720p', 1920, 1080, { width: 0, height: 0 }))
      .toEqual({ width: 1280, height: 720 })
  })

  it('scales a GIF preset to 360p, keeping the project\u2019s aspect', () => {
    // '360p' exists for GIF only (ESCSUITE-34) but is one entry on the shared
    // resolution union, so `getResolution` answers it the same way it answers
    // the other three: on a landscape project a fixed height, width from the
    // project's aspect, rounded to even. 16:9 of 360 is 640.
    expect(getResolution('360p', 1920, 1080)).toEqual({ width: 640, height: 360 })
    expect(getResolution('360p', 640, 480, { width: 1280, height: 720 }))
      .toEqual({ width: 640, height: 360 })
  })

  it('rounds a 360p width up to even', () => {
    // 1125:1000 x 360 = 405, which is odd, so the width bumps to 406 — the same
    // round-to-even every other preset goes through.
    expect(getResolution('360p', 1125, 1000)).toEqual({ width: 406, height: 360 })
  })
})

describe('waitForVideoLoad (ESCSUITE-325)', () => {
  let media: MediaDoubles
  beforeEach(() => {
    media = installMediaElementDoubles({ video: { silent: true } })
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    media.uninstall()
  })

  async function expire() {
    const video = document.createElement('video')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const settled: string[] = []
    waitForVideoLoad(video, 'blob:x', 'clip.webm').then(
      () => settled.push('resolved'),
      (e: Error) => settled.push(e.name)
    )
    await vi.advanceTimersByTimeAsync(15_000)
    return { video, revoke, settled }
  }

  it('ignores a loadeddata that arrives after expiry', async () => {
    const { video, revoke, settled } = await expire()
    expect(settled).toEqual(['MediaLoadTimeoutError'])
    expect(revoke).toHaveBeenCalledTimes(1)
    video.dispatchEvent(new Event('loadeddata'))
    video.dispatchEvent(new Event('error'))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(settled).toEqual(['MediaLoadTimeoutError'])
    expect(revoke).toHaveBeenCalledTimes(1)
    revoke.mockRestore()
  })

  it('leaves no live handler after expiry', async () => {
    const { video, revoke } = await expire()
    expect(video.onloadeddata).toBeNull()
    expect(video.onerror).toBeNull()
    revoke.mockRestore()
  })
})

describe('loadVideoElement / loadImageElement', () => {
  let media: MediaDoubles

  beforeEach(() => {
    media = installMediaElementDoubles()
  })

  afterEach(() => {
    media.uninstall()
  })

  it('resolves with a configured, muted video element once data loads', async () => {
    const video = await loadVideoElement(new Blob(['v'], { type: 'video/mp4' }), 'clip.mp4')
    expect(video.muted).toBe(true)
    expect(video.playsInline).toBe(true)
    expect(video.preload).toBe('auto')
    expect(video.crossOrigin).toBe('anonymous')
    expect(media.srcAssignments).toEqual([lastObjectUrl()])
  })

  it('rejects and revokes the object URL when the video fails to load', async () => {
    media.script({ video: { fail: true } })
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    await expect(loadVideoElement(new Blob(['v'], { type: 'video/mp4' }), 'clip.mp4')).rejects.toThrow('Failed to load video')
    expect(revoke).toHaveBeenCalledWith(lastObjectUrl())
    revoke.mockRestore()
  })

  // ESCSUITE-538: an element still holding a revoked URL keeps requesting it.
  it('empties the failed video before revoking its URL', async () => {
    media.script({ video: { fail: true } })
    const removeAttribute = vi.spyOn(Element.prototype, 'removeAttribute')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    try {
      await expect(loadVideoElement(new Blob(['v'], { type: 'video/mp4' }), 'clip.mp4')).rejects.toThrow('Failed to load video')
      const video = media.videos[0]
      const emptiedAt = removeAttribute.mock.calls.findIndex(([name], i) => name === 'src' && removeAttribute.mock.contexts[i] === video)
      expect(emptiedAt).toBeGreaterThanOrEqual(0)
      expect(video.load).toHaveBeenCalledTimes(1)
      expect(revoke).toHaveBeenCalledTimes(1)
      const revokedAt = revoke.mock.invocationCallOrder[0]
      expect(removeAttribute.mock.invocationCallOrder[emptiedAt]).toBeLessThan(revokedAt)
      expect(vi.mocked(video.load).mock.invocationCallOrder[0]).toBeLessThan(revokedAt)
    } finally {
      removeAttribute.mockRestore()
      revoke.mockRestore()
    }
  })

  it('resolves with an image element once it loads', async () => {
    media.script({ image: { naturalWidth: 120, naturalHeight: 80 } })
    const img = await loadImageElement(new Blob(['i'], { type: 'image/png' }), 'logo.png')
    expect(img.naturalWidth).toBe(120)
    expect(img.naturalHeight).toBe(80)
  })

  it('rejects and revokes the object URL when the image fails to load', async () => {
    media.script({ image: { fail: true } })
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    await expect(loadImageElement(new Blob(['i'], { type: 'image/png' }), 'logo.png')).rejects.toThrow('Failed to load image')
    expect(revoke).toHaveBeenCalledWith(lastObjectUrl())
    revoke.mockRestore()
  })
})

describe('yieldToMain', () => {
  it('resolves via a MessageChannel round trip', async () => {
    let resolved = false
    const promise = yieldToMain().then(() => {
      resolved = true
    })
    expect(resolved).toBe(false)
    await promise
    expect(resolved).toBe(true)
  })
})

describe('calculateTimelineDuration', () => {
  it('is zero for an empty timeline', () => {
    expect(calculateTimelineDuration([])).toBe(0)
  })

  it('is the furthest clip end, across tracks and out of order', () => {
    const clips = [
      timedClip('a', 't0', 0, 5),
      timedClip('b', 't1', 12, 3),
      timedClip('c', 't0', 6, 2),
    ]
    expect(calculateTimelineDuration(clips)).toBe(15)
  })
})

describe('gifFrameRate', () => {
  it.each(GIF_FPS_OPTIONS)('passes %s through, the three rates the dialog offers', (fps) => {
    expect(gifFrameRate(fps)).toBe(fps)
  })

  it('defaults to 15 when no rate was asked for', () => {
    // Every caller that predates GIF export leaves `options.fps` undefined.
    expect(gifFrameRate(undefined)).toBe(DEFAULT_GIF_FPS)
    expect(DEFAULT_GIF_FPS).toBe(15)
  })

  it.each([0, 7, 30, -5, 15.5, Number.NaN])('falls back to the default for %s', (fps) => {
    // A hand-built headless job spec or a stale saved setting can carry
    // anything. Landing on the default beats encoding a 90-second GIF at 0 fps.
    expect(gifFrameRate(fps)).toBe(DEFAULT_GIF_FPS)
  })
})

describe('gifFrameDelayMs', () => {
  it.each([
    [10, 100],
    [15, 70],
    [20, 50],
  ])('stores %s fps as a %s ms delay', (fps, delayMs) => {
    // Two roundings, not one. The exporter asks `addFrame` for
    // `round(1000 / rate)` ms, and `gifenc` writes `round(delay / 10)`
    // centiseconds into the Graphic Control Extension (`gifEncoder.ts`, pinned by
    // `gifEncoder.test.ts`). 10 and 20 fps survive both exactly; 15 fps asks for
    // 67 ms and is stored as 7 cs = 70 ms, so a "15 fps" GIF really plays at
    // about 14.3 — which is the figure every doc site quotes.
    expect(gifFrameDelayMs(fps)).toBe(delayMs)
  })

  it('answers the default rate when no rate was asked for', () => {
    expect(gifFrameDelayMs(undefined)).toBe(70)
    expect(gifFrameDelayMs(undefined)).toBe(gifFrameDelayMs(DEFAULT_GIF_FPS))
  })

  it.each([0, 7, 30, 15.5, Number.NaN])('falls back to the default rate for %s', (fps) => {
    // Shares `gifFrameRate`'s fallback rather than carrying a second one.
    expect(gifFrameDelayMs(fps)).toBe(70)
  })

  it('is a whole number of centiseconds for every rate offered', () => {
    for (const fps of GIF_FPS_OPTIONS) {
      expect(gifFrameDelayMs(fps) % 10).toBe(0)
    }
  })
})

describe('resolutionForFormat', () => {
  it.each(GIF_RESOLUTIONS)('keeps %s when the format is gif', (resolution) => {
    expect(resolutionForFormat('gif', resolution)).toBe(resolution)
  })

  it.each(['project', '1080p'] as const)('lands %s on 480p when the format is gif', (resolution) => {
    // GIF offers exactly 720p/480p/360p, so switching to GIF from a selection
    // it does not offer has to land somewhere: the spec's default, 480p.
    expect(resolutionForFormat('gif', resolution)).toBe(DEFAULT_GIF_RESOLUTION)
    expect(DEFAULT_GIF_RESOLUTION).toBe('480p')
  })

  it.each(['webm', 'mp4'] as const)('lands 360p on 480p when the format is %s', (format) => {
    // The mirror: 360p is GIF-only, so switching away from GIF has to move off
    // it rather than configure a video encoder at a size no preset offers.
    expect(resolutionForFormat(format, '360p')).toBe('480p')
  })

  it.each(['project', '1080p', '720p', '480p'] as const)(
    'leaves %s alone when the format is webm',
    (resolution) => {
      expect(resolutionForFormat('webm', resolution)).toBe(resolution)
    }
  )
})

describe('GIF sentences', () => {
  it('names the 30-second threshold it is shown past, and suggests WebM', () => {
    // A soft warning, never a refusal (spec). The dialog compares the export's
    // own length against GIF_LONG_RANGE_SECONDS.
    expect(GIF_LONG_RANGE_SECONDS).toBe(30)
    expect(GIF_LONG_RANGE_WARNING).toMatch(/30 seconds/)
    expect(GIF_LONG_RANGE_WARNING).toMatch(/WebM/)
  })

  it('names WebCodecs and GIF in the note shown when no video format is possible', () => {
    // Pinned here with the other export sentences, because its whole job is to
    // stop EXPORT_NO_WEBCODECS_REASON from reading as "you cannot export": it has
    // to name the capability that is missing and the format that does not need it.
    expect(GIF_ALWAYS_AVAILABLE_NOTE).toMatch(/WebCodecs/)
    expect(GIF_ALWAYS_AVAILABLE_NOTE).toMatch(/GIF/)
    expect(EXPORT_NO_WEBCODECS_REASON).toMatch(/WebCodecs/)
  })
})

describe('formatExportLog', () => {
  it('writes one line an entry, timed from the first (ESCSUITE-412)', () => {
    expect(
      formatExportLog([
        { phase: 'init', detail: 'Starting WebM export with 2 clips', timestamp: 1000.2 },
        { phase: 'seek', detail: '"take.webm" element 0, seek to 2.0668 s: never landed', timestamp: 3803.9 },
      ])
    ).toBe('+0 ms init: Starting WebM export with 2 clips\n+2804 ms seek: "take.webm" element 0, seek to 2.0668 s: never landed')
  })

  it('is empty for an empty log', () => {
    expect(formatExportLog([])).toBe('')
  })
})
