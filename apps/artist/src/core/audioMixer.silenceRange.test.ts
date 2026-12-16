// "Silence In–Out range" (ESCSUITE-612), at the export's mix: the sound every
// exporter encodes (and the headless kit renders through the same exporters)
// is digital silence — every sample exactly 0 — across the silenced range,
// and the sound either side of it is untouched. The timeline is the store's
// own `silenceTimeRange` output, so this is the edit the button makes.
//
// The sources are bytes no demuxer recognises, so they take the whole-file
// `decodeAudioData` fallback (a double here); `audioMixer.streamed.test.ts`
// holds that the streamed path places every sample where this one does.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { extractAndMixAudio, extractSpeechMix, SPEECH_MIX_SAMPLE_RATE } from './audioMixer'
import { storeVideo } from './storage'
import { createAudioBufferDouble, installOfflineAudioContextDouble, type OfflineAudioContextDoubles } from '../test/doubles/audio'
import { makeClip, makeSourceVideo, makeTrack } from '../test/fixtures/clipFixtures'
import { silenceTimeRange } from '../store/silenceRange'
import type { Clip, Track } from '../store/types'

const SAMPLE_RATE = 48000
/** A tenth of a second of source: 4800 frames. */
const SOURCE_FRAMES = 4800
const LEVEL = 0.25
const RANGE = { start: 0.02, end: 0.06 }

function silenced(clips: Clip[], tracks: Track[]): Clip[] {
  const result = silenceTimeRange(clips, tracks, [makeSourceVideo({ id: 'take' })], RANGE)
  if (result.kind !== 'silenced') throw new Error(`nothing silenced: ${result.kind}`)
  return result.clips
}

/** The frames of `channel` from `from` up to `to` that are not exactly 0. */
function nonZero(channel: Float32Array, from: number, to: number): number[] {
  const out: number[] = []
  for (let i = from; i < to; i++) if (channel[i] !== 0) out.push(i)
  return out
}

describe('extractAndMixAudio over a silenced range (ESCSUITE-612)', () => {
  let offline: OfflineAudioContextDoubles

  beforeEach(async () => {
    offline = installOfflineAudioContextDouble(() =>
      createAudioBufferDouble([new Float32Array(SOURCE_FRAMES).fill(LEVEL), new Float32Array(SOURCE_FRAMES).fill(-LEVEL)], SAMPLE_RATE)
    )
    await storeVideo('take', new Blob([new Uint8Array(32)], { type: 'video/webm' }), { ...makeSourceVideo({ id: 'take' }), size: 32 })
  })

  afterEach(() => {
    offline.uninstall()
    vi.restoreAllMocks()
  })

  it('is digital silence across the range on every track, and the tone either side', async () => {
    const tracks = [makeTrack({ id: 'screen' }), makeTrack({ id: 'mic', index: 1, volume: 0.8 })]
    const clips = silenced(
      [
        makeClip({ id: 'screen', sourceVideoId: 'take', trackId: 'screen', duration: 0.1, linkGroupId: 'g' }),
        makeClip({ id: 'mic', sourceVideoId: 'take', trackId: 'mic', duration: 0.1, linkGroupId: 'g' }),
      ],
      tracks
    )
    const mixed = (await extractAndMixAudio(clips, tracks, 0.1, vi.fn()))!
    const from = Math.floor(RANGE.start * SAMPLE_RATE)
    const to = Math.floor(RANGE.end * SAMPLE_RATE)
    for (const channel of mixed) {
      expect(nonZero(channel, from, to), 'a sample inside the range is not silent').toEqual([])
      // Right up to the range's edges, the two tracks' tone, summed.
      expect(channel[from - 1]).toBeCloseTo(channel === mixed[0] ? LEVEL * 1.8 : -LEVEL * 1.8, 6)
      expect(channel[to]).toBeCloseTo(channel === mixed[0] ? LEVEL * 1.8 : -LEVEL * 1.8, 6)
      expect(nonZero(channel, 0, from)).toHaveLength(from)
      expect(nonZero(channel, to, channel.length)).toHaveLength(channel.length - to)
    }
  })

  it('is digital silence across the range for a sped clip, and in an exported section of it', async () => {
    const tracks = [makeTrack()]
    // 0.1 s of source at 2× takes 0.05 s of timeline; the range ends past it.
    const clips = silenced([makeClip({ sourceVideoId: 'take', startTime: 0, endTime: 0.1, duration: 0.05, speed: 2 })], tracks)
    const mixed = (await extractAndMixAudio(clips, tracks, 0.05, vi.fn()))!
    const from = Math.floor(RANGE.start * SAMPLE_RATE)
    expect(nonZero(mixed[0], from, mixed[0].length)).toEqual([])
    expect(nonZero(mixed[0], 0, from - 1)).toHaveLength(from - 1)

    // A section export mixes only the range asked for: still silent.
    const section = (await extractAndMixAudio(clips, tracks, 0.05, vi.fn(), { start: 0.03, end: 0.05 }))!
    expect(nonZero(section[0], 0, section[0].length)).toEqual([])
  })

  it('leaves the range silent in the speech mix, so a later transcription cannot hear it', async () => {
    const tracks = [makeTrack()]
    const clips = silenced([makeClip({ sourceVideoId: 'take', duration: 0.1 })], tracks)
    // The tone is +L on the left and -L on the right, which a downmix cancels:
    // a source with the same sign on both channels shows the sound around the range.
    offline.uninstall()
    offline = installOfflineAudioContextDouble(() => createAudioBufferDouble([new Float32Array(SOURCE_FRAMES).fill(LEVEL)], SAMPLE_RATE))
    const plane = (await extractSpeechMix(clips, tracks, 0.1))!
    const step = SAMPLE_RATE / SPEECH_MIX_SAMPLE_RATE
    const from = Math.ceil((RANGE.start * SAMPLE_RATE) / step)
    const to = Math.floor((RANGE.end * SAMPLE_RATE) / step)
    expect(nonZero(plane, from, to)).toEqual([])
    expect(plane[from - 2]).toBeGreaterThan(0)
    expect(plane[to + 1]).toBeGreaterThan(0)
  })
})
