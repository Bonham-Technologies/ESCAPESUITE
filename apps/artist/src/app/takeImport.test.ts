// Bringing a handed-over take into the media library.
//
// Storage and the media probe are the App suite's recording doubles — this
// module is a collaborator of `useHostIntegration`, mocked the same way there,
// so the two suites see the same boundaries.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { importTake } from './takeImport'
import { getAllVideoMetadata, getThumbnail, getVideo, storeVideo } from '../core/storage'
import { buildWebm, hasNonEmptyCues } from '../test/fixtures/webmFixture'
import { floatWav } from '../test/fixtures/wavFixture'
import { resolveStoredDuration } from '../core/videoProcessor'
import { extractWaveformData } from '../utils/waveform'
import { sampleVideo } from '../test/appDoubles'
import { OBJECT_URL_PATTERN } from '../test/objectUrls'
import {
  createAudioBufferDouble,
  installAudioContextDouble,
  type AudioContextDoubles,
} from '../test/doubles/audio'
import type { SourceVideo } from '../store/types'

vi.mock('../core/storage', async () => (await import('../test/appDoubles')).storageDouble())
vi.mock('../core/videoProcessor', async () =>
  (await import('../test/appDoubles')).videoProcessorDouble()
)
// The real extractor, wrapped: the waveforms below are the ones the media
// library's own import path computes (`core/videoProcessor.ts` calls this same
// function), decoded through the AudioContext double. The wrapper is only so
// one test can make the call itself fail, which the extractor's own internal
// catch otherwise makes unreachable.
vi.mock('../utils/waveform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/waveform')>()
  return { ...actual, extractWaveformData: vi.fn(actual.extractWaveformData) }
})

const PLACEMENT = { position: 'bottom-right', size: 0.2, shape: 'circle' } as const

const primaryMetadata: SourceVideo = {
  ...sampleVideo,
  id: 'take-1',
  name: 'Screen recording',
  duration: 6,
  width: 1920,
  height: 1080,
  takeId: 'take-1',
  role: 'screen',
  startOffset: 0,
  overlayPlacement: PLACEMENT,
  hasWebcam: true,
  hasAudio: true,
}

const webcamMetadata: SourceVideo = {
  ...sampleVideo,
  id: 'take-1-webcam',
  name: 'Screen recording — webcam',
  duration: 6,
  width: 1280,
  height: 720,
  takeId: 'take-1',
  role: 'webcam',
  startOffset: 0.5,
  hasAudio: false,
}

/**
 * The microphone companion (ESCSUITE-14 slice 3): stored as audio, with no
 * dimensions, no thumbnail and no picture of any kind.
 */
const micMetadata: SourceVideo = {
  ...sampleVideo,
  id: 'take-1-mic',
  name: 'Screen recording — microphone',
  duration: 6,
  width: 0,
  height: 0,
  frameRate: 0,
  mediaType: 'audio',
  takeId: 'take-1',
  role: 'mic',
  startOffset: 0,
  hasAudio: true,
}

const primary = { blob: new Blob(['screen'], { type: 'video/webm' }), metadata: primaryMetadata }

/** Hand each companion its own blob, so a test can tell which was read. */
const storedBlobs: Record<string, Blob> = {
  'take-1-webcam': new Blob(['webcam'], { type: 'video/webm' }),
  'take-1-mic': new Blob(['mic'], { type: 'audio/webm' }),
}

let added: SourceVideo[]
const addSourceVideo = (video: SourceVideo) => {
  added.push(video)
}

/**
 * A tenth of a second of sample data at 48 kHz, which is ten peaks at
 * `extractWaveformData`'s 100-per-second — enough to be a waveform and small
 * enough to read. Alternating, because the extractor answers `hasAudio` from
 * the peaks it finds and silence is not audio to it.
 */
const PEAKS_PER_TENTH = 10
function samples(amplitude: number): Float32Array {
  const data = new Float32Array(4800)
  for (let i = 0; i < data.length; i += 1) data[i] = i % 2 === 0 ? amplitude : -amplitude
  return data
}

/** Web Audio is the browser's, so every test in this file decodes through the double. */
let audio: AudioContextDoubles

beforeEach(() => {
  added = []
  audio = installAudioContextDouble(createAudioBufferDouble([samples(0.5)], 48000))
  vi.mocked(getAllVideoMetadata).mockResolvedValue([primaryMetadata, webcamMetadata])
  vi.mocked(getVideo).mockResolvedValue({
    blob: new Blob(['webcam'], { type: 'video/webm' }),
    metadata: webcamMetadata,
  })
  vi.mocked(getThumbnail).mockResolvedValue(undefined)
  vi.mocked(resolveStoredDuration).mockImplementation((_blob, metadata) =>
    Promise.resolve(metadata.duration)
  )
})

afterEach(() => {
  audio.uninstall()
  // The real extractor back — including any `...Once` implementation a test
  // queued and did not consume, which `clearAllMocks` leaves in place and which
  // would hang the next test's first decode.
  vi.mocked(extractWaveformData).mockReset()
  vi.clearAllMocks()
})

describe('importTake', () => {
  it('asks storage for nothing extra when the take is a single file', async () => {
    const plain = { blob: primary.blob, metadata: { ...sampleVideo, id: 'plain' } }

    const take = await importTake(plain, addSourceVideo)

    // A recording made before ESCSUITE-14, and every composited PiP take after
    // it, carries no takeId — so there is nothing to resolve and no reason to
    // read the whole library.
    expect(getAllVideoMetadata).not.toHaveBeenCalled()
    expect(added.map((v) => v.id)).toEqual(['plain'])
    expect(take.clipParts).toHaveLength(1)
    expect(take.missingParts).toBe(0)
  })

  // ESCSUITE-148: a microphone-only take (ESCSUITE-143) stores its PRIMARY as
  // audio, with no companions — unlike the ESCSUITE-14 case above, where the
  // audio part is a mic/system companion of a video primary. The same single-
  // file path as "asks storage for nothing extra" above, but the one part IS
  // the audio.
  it('imports a single-file audio-only take as its one audio part', async () => {
    const audioPrimary = {
      blob: new Blob(['mic'], { type: 'audio/webm' }),
      metadata: {
        ...sampleVideo,
        id: 'mic-only',
        name: 'Microphone recording',
        width: 0,
        height: 0,
        frameRate: 0,
        mediaType: 'audio' as const,
        hasAudio: true,
      },
    }

    const take = await importTake(audioPrimary, addSourceVideo)

    // No takeId, so nothing about siblings is asked at all — the same rule as
    // any other single-file take.
    expect(getAllVideoMetadata).not.toHaveBeenCalled()
    expect(added).toEqual([
      expect.objectContaining({ id: 'mic-only', mediaType: 'audio', width: 0, height: 0 }),
    ])
    expect(take.missingParts).toBe(0)
    expect(take.alreadyInLibrary).toBe(false)
    // "No picture", carried onto the one clip part there is, the same as it
    // would be for a mic COMPANION — a reader should not need to know whether
    // the audio it is placing is a take's primary or one of its siblings.
    expect(take.clipParts).toEqual([
      {
        sourceVideoId: 'mic-only',
        name: 'Microphone recording',
        duration: sampleVideo.duration,
        startOffset: 0,
        width: 0,
        height: 0,
        mediaType: 'audio',
      },
    ])
  })

  it('adds every part of a take and hands the placement to the webcam half', async () => {
    const take = await importTake(primary, addSourceVideo)

    expect(added.map((v) => v.id)).toEqual(['take-1', 'take-1-webcam'])
    expect(take.clipParts).toEqual([
      {
        sourceVideoId: 'take-1',
        name: 'Screen recording',
        duration: 6,
        startOffset: 0,
        width: 1920,
        height: 1080,
      },
      {
        sourceVideoId: 'take-1-webcam',
        name: 'Screen recording — webcam',
        duration: 6,
        startOffset: 0.5,
        width: 1280,
        height: 720,
        // Stored on the primary, carried onto the part it describes, so the
        // store needs to know nothing about roles.
        overlayPlacement: PLACEMENT,
      },
    ])
  })

  it('says which of a take parts have no picture', async () => {
    vi.mocked(getAllVideoMetadata).mockResolvedValue([primaryMetadata, webcamMetadata, micMetadata])
    vi.mocked(getVideo).mockImplementation((id: string) =>
      Promise.resolve({
        blob: storedBlobs[id],
        metadata: id === 'take-1-mic' ? micMetadata : webcamMetadata,
      })
    )

    const take = await importTake(primary, addSourceVideo)

    // The store gives an audio part the default transform and never measures
    // the webcam corner against it (ESCSUITE-71), and it can only do either if
    // the handoff says which parts those are. The `width: 0, height: 0` such a
    // part arrives with is a consequence and not a signal — a video part
    // stored 0x0 is a corrupt record, not a sound file. Absent rather than
    // `'video'` on the parts that have a picture, the way `role` and `takeId`
    // are absent on a single-file take.
    expect(take.clipParts.map((part) => part.mediaType)).toEqual([undefined, undefined, 'audio'])
  })

  it('refuses a take whose companion the library already holds, before it writes anything', async () => {
    // The primary is not in the library here: the user deleted it and the host
    // re-sent the take. The companion is, so the take is not new — and the
    // refusal has to land before the first `addSourceVideo`, because a part
    // re-added would replace its library entry (and its thumbnail URL) and a
    // part re-placed would arrive on the timeline twice.
    const take = await importTake(primary, addSourceVideo, (id) => id === 'take-1-webcam')

    expect(take.alreadyInLibrary).toBe(true)
    expect(take.clipParts).toEqual([])
    expect(added).toEqual([])
    expect(getVideo).not.toHaveBeenCalled()
    expect(getThumbnail).not.toHaveBeenCalled()
    expect(resolveStoredDuration).not.toHaveBeenCalled()
  })

  it('imports a take no part of which the library holds', async () => {
    const take = await importTake(primary, addSourceVideo, () => false)

    expect(take.alreadyInLibrary).toBe(false)
    expect(added.map((v) => v.id)).toEqual(['take-1', 'take-1-webcam'])
  })

  it('reports each part thumbnail as the blob URL the library entry carries', async () => {
    vi.mocked(getThumbnail).mockResolvedValue(new Blob(['thumb'], { type: 'image/jpeg' }))

    await importTake(primary, addSourceVideo)

    // Each part gets a handle of its own, and the library entries carry them.
    expect(added.map((v) => v.thumbnailUrl)).toEqual([
      expect.stringMatching(OBJECT_URL_PATTERN),
      expect.stringMatching(OBJECT_URL_PATTERN),
    ])
  })

  it('skips a part whose blob is gone, and still brings in the rest', async () => {
    vi.mocked(getVideo).mockResolvedValue(undefined)

    const take = await importTake(primary, addSourceVideo)

    // Storage cleared between the two writes, or a companion deleted by hand:
    // the screen recording is still the take's point and must arrive.
    expect(added.map((v) => v.id)).toEqual(['take-1'])
    expect(take.clipParts.map((part) => part.sourceVideoId)).toEqual(['take-1'])
    expect(take.missingParts).toBe(1)
  })

  it('gives a part whose length cannot be read the take own length', async () => {
    vi.mocked(resolveStoredDuration).mockImplementation((_blob, metadata) =>
      metadata.id === 'take-1' ? Promise.resolve(6) : Promise.reject(new Error('no duration'))
    )

    const take = await importTake(primary, addSourceVideo)

    // A part ESCAPECRAFT stored is close to the take's length unless it ended
    // early (ESCSUITE-318), so borrowing the primary's beats refusing to place it.
    expect(take.clipParts[1].duration).toBe(6)
    expect(added[1].duration).toBe(6)
  })

  it('gives a part whose own length is unusable the take own length too', async () => {
    // The other half of the same rule: a companion WebM that lost its Duration
    // element measures as Infinity rather than throwing, and an unusable number
    // is no more placeable than a missing one.
    vi.mocked(resolveStoredDuration).mockImplementation((_blob, metadata) =>
      Promise.resolve(metadata.id === 'take-1' ? 6 : Number.POSITIVE_INFINITY)
    )

    const take = await importTake(primary, addSourceVideo)

    expect(take.clipParts[1].duration).toBe(6)
    expect(added[1].duration).toBe(6)
  })

  it('places a companion stored shorter than the take at its own length (ESCSUITE-318)', async () => {
    // A microphone unplugged 1.48 s into a 6 s take: ESCAPECRAFT stores the
    // part at the length its own pipeline encoded, and that is the clip's
    // length — not the take's, which would lay a 6 s clip over a 1.48 s file.
    const shortMic: SourceVideo = { ...micMetadata, duration: 1.48 }
    vi.mocked(getAllVideoMetadata).mockResolvedValue([primaryMetadata, shortMic])
    vi.mocked(getVideo).mockResolvedValue({ blob: storedBlobs['take-1-mic'], metadata: shortMic })

    const take = await importTake(primary, addSourceVideo)

    expect(take.clipParts.map((part) => [part.sourceVideoId, part.duration])).toEqual([
      ['take-1', 6],
      ['take-1-mic', 1.48],
    ])
    expect(added.find((v) => v.id === 'take-1-mic')!.duration).toBe(1.48)
  })

  it('lists a part with an unknown role without placing it', async () => {
    const future = { ...webcamMetadata, id: 'take-1-hologram', role: 'hologram' as never }
    vi.mocked(getAllVideoMetadata).mockResolvedValue([primaryMetadata, future])

    const take = await importTake(primary, addSourceVideo)

    // It belongs to the take and the user can see and delete it; where it would
    // go on the timeline is not a question this build can answer.
    expect(added.map((v) => v.id)).toEqual(['take-1', 'take-1-hologram'])
    expect(take.clipParts.map((part) => part.sourceVideoId)).toEqual(['take-1'])
    expect(take.missingParts).toBe(0)
  })

  it('revokes every thumbnail URL it made when the take fails part-way', async () => {
    vi.mocked(getThumbnail).mockResolvedValue(new Blob(['thumb'], { type: 'image/jpeg' }))
    vi.mocked(URL.createObjectURL)
      .mockImplementationOnce(() => 'blob:thumb-1')
      .mockImplementationOnce(() => 'blob:thumb-2')
    const failing = vi.fn((video: SourceVideo) => {
      added.push(video)
      if (added.length === 2) throw new Error('library full')
    })

    await expect(importTake(primary, failing)).rejects.toThrow('library full')

    // The URLs escape only on the success path, so a throw is the one moment
    // nothing else will ever see them: the hook's cleanup revokes what
    // importTake returned, and a rejected importTake returns nothing. The hook
    // this module was lifted out of kept its one URL in an effect-scoped
    // variable its cleanup always saw — this is what replaces that.
    expect(vi.mocked(URL.revokeObjectURL).mock.calls.flat()).toEqual([
      'blob:thumb-1',
      'blob:thumb-2',
    ])
  })

  it('counts a companion whose storage read fails as a missing part', async () => {
    vi.mocked(getVideo).mockRejectedValue(new Error('transaction aborted'))

    const take = await importTake(primary, addSourceVideo)

    // How storage lost the companion is not the take's business: an aborted
    // transaction and a deleted row are the same missing part, and neither may
    // cost the take its screen recording — the half-state (primary in the
    // library, nothing on the timeline, "Failed to load recording") is worse
    // than the missing track.
    expect(added.map((v) => v.id)).toEqual(['take-1'])
    expect(take.clipParts.map((part) => part.sourceVideoId)).toEqual(['take-1'])
    expect(take.missingParts).toBe(1)
  })

  it('brings a part in without its thumbnail when the thumbnail read fails', async () => {
    vi.mocked(getThumbnail).mockRejectedValue(new Error('transaction aborted'))

    const take = await importTake(primary, addSourceVideo)

    // A thumbnail is cosmetic: losing one costs a picture, never a track.
    expect(added.map((v) => v.id)).toEqual(['take-1', 'take-1-webcam'])
    expect(added.map((v) => v.thumbnailUrl)).toEqual([undefined, undefined])
    expect(take.clipParts).toHaveLength(2)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it('treats a library scan it cannot read as a take of one file', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(getAllVideoMetadata).mockRejectedValue(new Error('transaction aborted'))

    const take = await importTake(primary, addSourceVideo)

    // The scan is how companions are *found*, not how the primary arrives — its
    // blob is already in hand. A scan that fails therefore degrades the take to
    // what every pre-ESCSUITE-14 recording already is, one file, rather than
    // costing the user the screen recording the module's own rule protects
    // against every other storage failure.
    expect(added.map((v) => v.id)).toEqual(['take-1'])
    expect(take.clipParts.map((part) => part.sourceVideoId)).toEqual(['take-1'])
    // Nothing was *known* to be missing: an unread scan names no parts, so
    // there is nothing to tell the user they lost.
    expect(take.missingParts).toBe(0)
    expect(consoleWarn).toHaveBeenCalledWith(
      'Could not scan the library for the take companions:',
      expect.any(Error)
    )
  })

  it('lets a primary that cannot be measured fail the take', async () => {
    vi.mocked(resolveStoredDuration).mockRejectedValue(new Error('no duration'))

    // The caller turns this into "Failed to load recording", which is what it
    // has always done — a take with no screen recording is not a take.
    await expect(importTake(primary, addSourceVideo)).rejects.toThrow('no duration')
  })

  /**
   * The waveform (ESCSUITE-71).
   *
   * The media library computes one for every file it imports — both
   * `processVideoFile` and `processAudioFile` call `extractWaveformData` before
   * the entry reaches the store — and the handoff did not, so a take's audio
   * parts sat on the timeline as bare rectangles. Same function, one
   * implementation, and the same place in the sequence: with the library entry,
   * before the take is placed.
   */
  describe('the waveform a part arrives with', () => {
    beforeEach(() => {
      vi.mocked(getAllVideoMetadata).mockResolvedValue([
        primaryMetadata,
        webcamMetadata,
        micMetadata,
      ])
      vi.mocked(getVideo).mockImplementation((id: string) =>
        Promise.resolve({
          blob: storedBlobs[id],
          metadata: id === 'take-1-mic' ? micMetadata : webcamMetadata,
        })
      )
    })

    it('reads each part own bytes through the media library own extractor', async () => {
      await importTake(primary, addSourceVideo)

      // The primary's blob is the one already in hand; each companion's is the
      // one storage handed back for that id. A part decoded from the wrong blob
      // would draw a waveform belonging to another track.
      expect(vi.mocked(extractWaveformData).mock.calls.map(([blob]) => blob)).toEqual([
        primary.blob,
        storedBlobs['take-1-mic'],
      ])
      expect(added.map((v) => v.waveformData?.length)).toEqual([
        PEAKS_PER_TENTH,
        undefined,
        PEAKS_PER_TENTH,
      ])
      // The primary's own mixed audio too, not just the audio companions: the
      // library's import path gives a *video* a waveform, and a handed-over
      // take must not be the one import that looks different.
      expect(added[0].waveformData).toEqual(added[2].waveformData)
      // ESCSUITE-403: each with its peaks' length, which silence detection reads.
      expect(added.map((v) => typeof v.waveformSecondsPerPeak)).toEqual(['number', 'undefined', 'number'])
    })

    it('never decodes a part ESCAPECRAFT recorded with no audio', async () => {
      await importTake(primary, addSourceVideo)

      // The webcam half of a separate-tracks take has no audio track by
      // construction — the whole mix stays on the primary — and its
      // `hasAudio: false` is the capture's own answer (ESCSUITE-60/62). Decoding
      // a whole video file to be told that is the one cost worth refusing.
      expect(audio.decodeCalls).toHaveLength(2)
      expect(added[1].waveformData).toBeUndefined()
      expect(added[1].hasAudio).toBe(false)
    })

    // ESCSUITE-338: a part mediabunny can read is decoded a chunk at a time and
    // never through decodeAudioData; its peaks are the ones that path gives.
    it('streams a part the demuxer can read, with the same peaks', async () => {
      const wavMic = new Blob([floatWav([samples(0.5)], 48000)], { type: 'audio/wav' })
      vi.mocked(getVideo).mockImplementation((id: string) =>
        Promise.resolve(
          id === 'take-1-mic'
            ? { blob: wavMic, metadata: micMetadata }
            : { blob: storedBlobs[id], metadata: webcamMetadata }
        )
      )

      await importTake(primary, addSourceVideo)

      // Only the primary (bytes no demuxer recognises) went to decodeAudioData.
      expect(audio.decodeCalls).toHaveLength(1)
      expect(added[2].waveformData).toHaveLength(PEAKS_PER_TENTH)
      expect(added[2].waveformData).toEqual(added[0].waveformData)
    })

    it('fills in hasAudio for a part stored before ESCAPECRAFT wrote it', async () => {
      const older = { ...micMetadata, hasAudio: undefined }
      vi.mocked(getAllVideoMetadata).mockResolvedValue([primaryMetadata, older])

      await importTake(primary, addSourceVideo)

      // `TimelineTrack` needs both — the flag and the peaks — so a recording
      // made before the flag existed would otherwise have its waveform computed
      // and never drawn.
      expect(added[1].hasAudio).toBe(true)
      expect(added[1].waveformData).toHaveLength(PEAKS_PER_TENTH)
    })

    it('reads the parts waveforms at the same time, not one after another', async () => {
      // Two deferred extractions: both have to be *in flight* before either
      // answers. The handoff is an automatic path — with `?suppressRestore=1`
      // there is not even a prompt in front of it — so the wait it costs is one
      // decode, not one per part.
      const answer: Array<(value: Awaited<ReturnType<typeof extractWaveformData>>) => void> = []
      const deferred = () =>
        new Promise<Awaited<ReturnType<typeof extractWaveformData>>>((resolve) => {
          answer.push(resolve)
        })
      // Once each, so the wrapped real extractor is back for the next test.
      vi.mocked(extractWaveformData).mockImplementationOnce(deferred).mockImplementationOnce(deferred)

      const importing = importTake(primary, addSourceVideo)
      await vi.waitFor(() => expect(answer).toHaveLength(2))

      // Nothing is in the library yet either: the peaks arrive *with* the entry,
      // so a part is written once and placing the take is still one undo step.
      expect(added).toEqual([])
      answer.forEach((resolve) => resolve({ peaks: [{ min: -0.5, max: 0.5 }], hasAudio: true }))
      await importing

      expect(added.map((v) => v.waveformData?.length)).toEqual([1, undefined, 1])
    })

    it('fills hasAudio in from the peaks, not from whether they are loud', async () => {
      // The fill-in rule's own case: a part stored before ESCSUITE-60 carries no
      // flag, and a quiet room is exactly when the extractor's `hasAudio` says
      // false. Answering from it would store peaks `TimelineTrack` never draws,
      // which is the bug the rule exists to prevent.
      audio.buffer = createAudioBufferDouble([samples(0)], 48000)
      const older = { ...micMetadata, hasAudio: undefined }
      vi.mocked(getAllVideoMetadata).mockResolvedValue([primaryMetadata, older])

      await importTake(primary, addSourceVideo)

      expect(added[1].hasAudio).toBe(true)
      expect(added[1].waveformData).toHaveLength(PEAKS_PER_TENTH)
    })

    it('keeps the recorded hasAudio when the take turns out to be silent', async () => {
      audio.buffer = createAudioBufferDouble([samples(0)], 48000)

      await importTake(primary, addSourceVideo)

      // The extractor's `hasAudio` is a silence heuristic (peaks over 0.001),
      // so it may only ever turn the flag *on*: a take recorded in a quiet room
      // must not lose the flag ESCAPECRAFT went to the trouble of persisting.
      // The flat waveform is still drawn, which is the truth about the track.
      expect(added.map((v) => v.hasAudio)).toEqual([true, false, true])
      expect(added[0].waveformData).toHaveLength(PEAKS_PER_TENTH)
    })

    it('leaves a part with no decodable audio without a waveform', async () => {
      audio.buffer = null

      const take = await importTake(primary, addSourceVideo)

      // No peaks rather than an empty array: nothing downstream has to tell a
      // waveform that could not be read from one that is zero samples long.
      expect(added.every((v) => v.waveformData === undefined)).toBe(true)
      expect(added.map((v) => v.hasAudio)).toEqual([true, false, true])
      expect(take.clipParts).toHaveLength(3)
    })

    it('places a part whose waveform cannot be read at all', async () => {
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.mocked(extractWaveformData).mockRejectedValueOnce(new Error('out of memory'))

      const take = await importTake(primary, addSourceVideo)

      // A waveform is cosmetic, exactly like a thumbnail: losing one costs a
      // picture of the sound, never the track. Said out loud, because the
      // extractor's own catch means only a caller can make this happen — and it
      // is one part's loss and not the take's, which is what keeps the
      // `Promise.all` the parts' decodes are gathered by from being poisoned by
      // any one of them (the primary's is the one that fails here; the
      // microphone still gets its peaks).
      expect(consoleWarn).toHaveBeenCalledWith(
        'Could not read the waveform for a take part:',
        expect.any(Error)
      )
      expect(added[0].waveformData).toBeUndefined()
      expect(added[2].waveformData).toHaveLength(PEAKS_PER_TENTH)
      expect(take.clipParts).toHaveLength(3)
      expect(take.missingParts).toBe(0)
    })
  })
})

// ESCSUITE-567: the marks ESCAPECRAFT stored on the take's primary.
describe('importTake marks', () => {
  it('hands back the primary’s marks for the placement, ascending', async () => {
    const marked = { blob: primary.blob, metadata: { ...sampleVideo, id: 'marked', marks: [4, 1.5] } }

    const take = await importTake(marked, addSourceVideo)

    expect(take.marks).toEqual([1.5, 4])
  })

  it('hands back none for a take recorded before marks, or one already in the library', async () => {
    const plain = { blob: primary.blob, metadata: { ...sampleVideo, id: 'plain' } }
    expect((await importTake(plain, addSourceVideo)).marks).toEqual([])

    const again = { blob: primary.blob, metadata: { ...sampleVideo, id: 'again', marks: [2] } }
    expect((await importTake(again, addSourceVideo, () => true)).marks).toEqual([])
  })

  it('drops what is not a time, since storage is not type-checked', async () => {
    const odd = {
      blob: primary.blob,
      metadata: { ...sampleVideo, id: 'odd', marks: [2, -1, Number.NaN, '3', null, 5] as unknown as number[] },
    }
    expect((await importTake(odd, addSourceVideo)).marks).toEqual([2, 5])

    const notAList = { blob: primary.blob, metadata: { ...sampleVideo, id: 'not-a-list', marks: 'oops' as unknown as number[] } }
    expect((await importTake(notAList, addSourceVideo)).marks).toEqual([])
  })

  it('never puts a mark past the end of the take: one stored after it lands on the last moment', async () => {
    // A mark a frame past the probed end is the presenter's last-moment press;
    // anything further is a damaged record, and a marker past the take would
    // point at nothing of it.
    const end = sampleVideo.duration
    const past = { blob: primary.blob, metadata: { ...sampleVideo, id: 'past', marks: [2, end + 0.03, 1e9] } }
    expect((await importTake(past, addSourceVideo)).marks).toEqual([2, end, end])
  })
})

// ESCSUITE-305 rule 3. Every composited-PiP take ESCAPECRAFT has stored carries
// an empty Cues index, which Firefox cannot seek: an export of it came out
// black. The handoff remuxes such a primary with a real index, once, and
// rewrites ESCAPECRAFT's own row in place — the same packets, so the same
// recording, and the only way a wedged seek can be cured.
describe('importTake and the seek index', () => {
  const take = (bytes: Uint8Array, type = 'video/webm;codecs=vp9,opus') => ({
    blob: new Blob([bytes as BlobPart], { type }),
    metadata: { ...sampleVideo, id: 'take-pip', name: 'PiP take', mimeType: type },
  })

  it('remuxes a primary whose Cues index is empty and re-stores it under its own id, once', async () => {
    const handed = take(buildWebm({ cues: 'empty' }))

    await importTake(handed, addSourceVideo)

    expect(storeVideo).toHaveBeenCalledTimes(1)
    const [id, blob, metadata] = vi.mocked(storeVideo).mock.calls[0]
    expect(id).toBe('take-pip')
    expect(hasNonEmptyCues(new Uint8Array(await blob.arrayBuffer()))).toBe(true)
    expect(blob.type).toBe('video/webm;codecs=vp9,opus')
    expect(metadata).toEqual({ ...handed.metadata, size: blob.size })
    // The rest of the import reads the repaired bytes.
    expect(vi.mocked(resolveStoredDuration).mock.calls[0][0]).toBe(blob)
  })

  it('leaves a primary that already has an index untouched', async () => {
    const handed = take(buildWebm({ cues: 'indexed' }))

    await importTake(handed, addSourceVideo)

    expect(storeVideo).not.toHaveBeenCalled()
    expect(vi.mocked(resolveStoredDuration).mock.calls[0][0]).toBe(handed.blob)
  })

  it('carries on with the repaired bytes when the rewrite cannot be stored', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(storeVideo).mockRejectedValueOnce(new Error('QuotaExceededError'))
    const handed = take(buildWebm({ cues: 'empty' }))

    const imported = await importTake(handed, addSourceVideo)

    expect(imported.clipParts).toHaveLength(1)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('Could not store the re-indexed copy of "PiP take":', expect.any(Error))
    warn.mockRestore()
  })
})
