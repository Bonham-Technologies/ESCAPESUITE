// Turning a finished take into a stored recording.
//
// Storage is real (fake-indexeddb), so what the hook writes can be read back.
// The two decoding boundaries are doubled the way the App tests double them:
// the WebM repair and the thumbnail generator both wrap browser codecs jsdom
// does not have. The recorder type and the pre-captured thumbnail arrive
// through the refs App hands to both this hook and the controller, so each
// test sets them the way a take would have.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { act, renderHook } from '@testing-library/react'
import { useRecordingSave, type RecordingSaveDeps, type CapturedTake } from './useRecordingSave'
import {
  getRecordingsMetadata,
  getVideoBlob,
  getThumbnail,
  storeVideo,
  storeThumbnail,
  requestStoragePersistence,
  getSetting,
} from '../core/storage'
import { preserveBlobsInStorage } from '../test/blobStorage'
import { clearAllRecordings } from '../test/recordingsDb'
import { converterModule, thumbnailModule, resetAppDoubles } from '../test/appDoubles'
import { useRecorderStore } from '../store/recorderStore'
import { getLastCanvasContext, resetCanvasContextDouble } from '../test/doubles/canvas'
import type { Recording, RecordingState } from '../store/types'
import { partialSaveNotice } from '../utils/notices'
import { FOLDER_SETTING_KEY } from '../core/recordingFolder'
import { folderCopyStatus } from '../core/folderCopyStatus'
import { downloadFileStem } from '../utils/recordingFormat'
import { PickedFolderDouble } from '../test/doubles/pickedFolder'

vi.mock('../core/thumbnailGenerator', async () => (await import('../test/appDoubles')).thumbnailModule)
vi.mock('../core/converter', async () => (await import('../test/appDoubles')).converterModule)
// storeVideo/storeThumbnail are real (fake-indexeddb) in every other test —
// wrapping rather than replacing them lets a test simulate one write failing
// (a quota error, say) while every other test still exercises the real
// storage layer.
vi.mock('../core/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/storage')>()
  return {
    ...actual,
    storeVideo: vi.fn(actual.storeVideo),
    getVideoBlob: vi.fn(actual.getVideoBlob),
    storeThumbnail: vi.fn(actual.storeThumbnail),
    // ESCSUITE-468: the request itself is the shared module's, tested there.
    requestStoragePersistence: vi.fn(async () => false),
    // ESCSUITE-530: the remembered folder. Real (no folder) unless a test
    // hands it a double, which fake-indexeddb could not clone.
    getSetting: vi.fn(actual.getSetting),
  }
})

const RAW = new Blob(['recorded-bytes'], { type: 'video/webm' })

let recorderTypeRef: { current: 'webcodecs' | 'mediarecorder' }
let capturedThumbnailRef: { current: Blob | null }
let states: RecordingState[]
let added: Recording[]
let notices: Array<string | null>

beforeEach(async () => {
  resetAppDoubles()
  resetCanvasContextDouble()
  recorderTypeRef = { current: 'mediarecorder' }
  capturedThumbnailRef = { current: null }
  states = []
  added = []
  notices = []
  // What `handleStartRecording` sets at the top of every take; a test that
  // cares sets it the way the just-finished take left it.
  useRecorderStore.setState({ systemAudioShared: true, takeMarks: [] })
  await clearAllRecordings()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function mountSave() {
  const deps: RecordingSaveDeps = {
    recorderTypeRef,
    capturedThumbnailRef,
    setState: (state) => { states.push(state) },
    addRecording: (recording) => { added.push(recording) },
    setNotice: (notice) => { notices.push(notice) },
  }
  return renderHook(() => useRecordingSave(deps))
}

/**
 * A `CapturedTake` with every field at its modest default, for a test that
 * only cares about one or two of them (ESCSUITE-104). Mirrors the hook's own
 * `NOTHING_CAPTURED` — deliberately a second copy rather than an import, so a
 * test pins what the hook is actually handed rather than whatever the hook's
 * own default happens to be today.
 */
function captured(overrides: Partial<CapturedTake> = {}): CapturedTake {
  return {
    micAcquired: false,
    separateTracks: false,
    systemAudioEnabled: false,
    webcamEnabled: false,
    overlayPlacement: { position: 'bottom-right', size: 0.2, shape: 'circle' },
    hasVideoSource: true,
    ...overrides,
  }
}

// ESCSUITE-468: the first save of a session asks the browser to keep the
// library (navigator.storage.persist()); the shared module makes sure only the
// first call actually asks. Only after the take is stored, never for a save
// that failed.
describe('useRecordingSave asks to keep the library', () => {
  beforeEach(() => {
    vi.mocked(requestStoragePersistence).mockClear()
  })

  it('asks once the take and its list entry are in', async () => {
    const order: string[] = []
    vi.mocked(storeVideo).mockImplementationOnce(async () => { order.push('stored') })
    vi.mocked(requestStoragePersistence).mockImplementationOnce(async () => {
      order.push(`asked with ${added.length} listed`)
      return true
    })
    const { result } = mountSave()

    await result.current(RAW, 3)

    expect(order).toEqual(['stored', 'asked with 1 listed'])
  })

  it('does not ask when the save fails', async () => {
    vi.mocked(storeVideo).mockRejectedValueOnce(new Error('quota exceeded'))
    const { result } = mountSave()

    await expect(result.current(RAW, 4)).rejects.toThrow('quota exceeded')

    expect(requestStoragePersistence).not.toHaveBeenCalled()
  })

  it('does not ask on mount', () => {
    mountSave()

    expect(requestStoragePersistence).not.toHaveBeenCalled()
  })
})

describe('useRecordingSave containers', () => {
  it('repairs the metadata a MediaRecorder take is missing, then stores the repaired blob', async () => {
    const { result } = mountSave()

    await result.current(RAW, 8)

    expect(states[0]).toBe('saving')
    expect(converterModule.fixWebMMetadata).toHaveBeenCalledWith(RAW)
    expect(thumbnailModule.extractVideoMetadata).toHaveBeenCalledWith(expect.any(Blob), 8)
    expect(thumbnailModule.extractVideoMetadata.mock.calls[0][0]).not.toBe(RAW)

    const [meta] = await getRecordingsMetadata()
    expect(meta).toMatchObject({ duration: 8, width: 1920, height: 1080, frameRate: 30, source: 'recording' })
    await expect(getThumbnail(meta.id)).resolves.toBeDefined()
  })

  it('leaves a WebCodecs take alone — it is already seekable', async () => {
    recorderTypeRef.current = 'webcodecs'
    const { result } = mountSave()

    await result.current(RAW, 5)

    expect(converterModule.fixWebMMetadata).not.toHaveBeenCalled()
    expect(thumbnailModule.extractVideoMetadata).toHaveBeenCalledWith(RAW, 5)
  })

  it('keeps the raw take when the repair fails, and says the file may not seek', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    converterModule.fixWebMMetadata.mockRejectedValue(new Error('remux failed'))
    const { result } = mountSave()

    await result.current(RAW, 3)

    expect(thumbnailModule.extractVideoMetadata).toHaveBeenCalledWith(RAW, 3)
    expect(added).toHaveLength(1)
    expect(consoleWarn).toHaveBeenCalledWith('WebM metadata repair failed:', expect.any(Error))
    expect(notices).toEqual([
      'Saved, but the recording may not be seekable — the container repair failed.',
    ])
  })

  it('says nothing about seeking when the repair worked', async () => {
    const { result } = mountSave()

    await result.current(RAW, 3)

    expect(notices).toEqual([])
  })

  it('falls back to the timed duration when the file reports none', async () => {
    thumbnailModule.extractVideoMetadata.mockResolvedValue({ duration: 0, width: 640, height: 480 })
    const { result } = mountSave()

    await result.current(RAW, 95)

    expect(added[0].duration).toBe(95)
    const [meta] = await getRecordingsMetadata()
    expect(meta).toMatchObject({ duration: 95, width: 640, height: 480 })
  })

  // ESCSUITE-57. An unrepaired MediaRecorder WebM reports `Infinity` for its
  // duration, and `Infinity > 0` is true — so a `> 0` guard on its own accepts
  // it and stores a recording whose length is not a number anyone can use.
  // `core/thumbnailGenerator.extractVideoMetadata` already maps a non-finite
  // duration to the timed one, so the real save path never delivers this; the
  // guard is the hook's own contract, and it should not depend on a helper it
  // does not own staying that way.
  it('falls back to the timed duration when the file reports an infinite one', async () => {
    thumbnailModule.extractVideoMetadata.mockResolvedValue({
      duration: Infinity,
      width: 640,
      height: 480,
    })
    const { result } = mountSave()

    await result.current(RAW, 12)

    expect(added[0].duration).toBe(12)
    const [meta] = await getRecordingsMetadata()
    expect(meta).toMatchObject({ duration: 12, width: 640, height: 480 })
  })
})

describe('useRecordingSave thumbnails', () => {
  it('uses the frame grabbed from the live preview, and clears it for the next take', async () => {
    capturedThumbnailRef.current = new Blob(['live-frame'], { type: 'image/jpeg' })
    const { result } = mountSave()

    await result.current(RAW, 4)

    expect(thumbnailModule.generateThumbnail).not.toHaveBeenCalled()
    expect(capturedThumbnailRef.current).toBeNull()
    expect(added[0].thumbnailUrl).toBe('blob:mock-url')
  })

  it('decodes one from the file when the preview never produced a frame', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4)

    expect(thumbnailModule.generateThumbnail).toHaveBeenCalledTimes(1)
    const [meta] = await getRecordingsMetadata()
    await expect(getThumbnail(meta.id)).resolves.toBeDefined()
  })

  it('draws a placeholder when the file cannot be decoded either', async () => {
    thumbnailModule.generateThumbnail.mockRejectedValue(new Error('no decoder'))
    const { result } = mountSave()

    await result.current(RAW, 4)

    expect(getLastCanvasContext()!.calls.map(call => call.method)).toEqual(['fillRect', 'fillText'])
    const [meta] = await getRecordingsMetadata()
    await expect(getThumbnail(meta.id)).resolves.toBeDefined()
  })

  // ESCSUITE-107. storeVideo has already committed the take by the time
  // storeThumbnail runs; a thumbnail is cosmetic, so a quota error writing it
  // (thumbnails go in after the multi-MB blob, so this is the likely order
  // under pressure) must not roll the save back into SAVE_FAILED over a take
  // that is in fact stored — that left it invisible until reload, present to
  // ARTIST immediately, and its companions never written.
  it('does not fail the save when the thumbnail write fails, and lists the take without one', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(storeThumbnail).mockRejectedValueOnce(new Error('quota exceeded'))
    const { result } = mountSave()

    await expect(result.current(RAW, 4)).resolves.toEqual({ saved: ['primary'], failed: [] })

    // SAVE_FAILED is the controller's notice for a promise that rejects
    // (useRecordingController.ts) — this hook resolving is what keeps the
    // controller from ever reaching for it.
    expect(states).toEqual(['saving'])
    expect(notices).toEqual([])
    expect(consoleWarn).toHaveBeenCalledWith(
      'Recording thumbnail could not be saved:',
      expect.any(Error)
    )
    expect(added).toHaveLength(1)
    expect('thumbnailUrl' in added[0]).toBe(false)

    const stored = await getRecordingsMetadata()
    expect(stored).toHaveLength(1)
    await expect(getThumbnail(stored[0].id)).resolves.toBeUndefined()
  })
})

describe('useRecordingSave list entry', () => {
  it('marks a system-audio-only take as having audio and no webcam', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ systemAudioEnabled: true }))

    expect(added[0]).toMatchObject({ hasAudio: true, hasWebcam: false })
  })

  it('marks a silent webcam take as having a webcam and no audio', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ webcamEnabled: true }))

    expect(added[0]).toMatchObject({ hasAudio: false, hasWebcam: true })
  })

  // ESCSUITE-60. The list entry above lives in memory; the stored metadata is
  // what a reload reads back. They are built from the same config expression,
  // so the two records cannot disagree about whether the take had audio — and
  // the M4A button, which is gated on it, stays truthful after a reload.
  it('stores the same answer about audio in the metadata a reload reads back', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ micAcquired: true }))

    const [meta] = await getRecordingsMetadata()
    expect(meta.hasAudio).toBe(true)
    expect(meta.hasAudio).toBe(added[0].hasAudio)
  })

  it('stores a silent take as having no audio', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ webcamEnabled: true }))

    const [meta] = await getRecordingsMetadata()
    expect(meta.hasAudio).toBe(false)
    expect(meta.hasAudio).toBe(added[0].hasAudio)
  })

  // ESCSUITE-62. Ticking "System Audio" only *asks* for it — the browser's own
  // share dialog carries the tick box — so a take recorded with the box left
  // clear has no sound at all. The controller already knows (it reads the
  // display stream's tracks at take start and writes `systemAudioShared`), and
  // this is the take that flag describes: it is reset to `true` only when the
  // *next* take starts. Marking the take audible cost it nothing visible and
  // cost the M4A button its truth — it offered an audio download of silence.
  it('marks a take whose share picker cleared system audio as silent', async () => {
    useRecorderStore.setState({ systemAudioShared: false })
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ systemAudioEnabled: true }))

    expect(added[0].hasAudio).toBe(false)
    const [meta] = await getRecordingsMetadata()
    expect(meta.hasAudio).toBe(false)
  })

  it('marks it audible when the picker did share system audio', async () => {
    useRecorderStore.setState({ systemAudioShared: true, takeMarks: [] })
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ systemAudioEnabled: true }))

    expect(added[0].hasAudio).toBe(true)
    const [meta] = await getRecordingsMetadata()
    expect(meta.hasAudio).toBe(true)
  })

  it('keeps a microphone take audible however the share picker answered', async () => {
    useRecorderStore.setState({ systemAudioShared: false })
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ micAcquired: true, systemAudioEnabled: true }))

    expect(added[0].hasAudio).toBe(true)
    const [meta] = await getRecordingsMetadata()
    expect(meta.hasAudio).toBe(true)
  })

  // ESCSUITE-70. The microphone half used to be the config's alone, on the
  // grounds that asking for a microphone and getting one are the same event.
  // They are not: `acquireStreams` hands back `mic: null` whenever the toggle
  // is on and the capability is missing — a machine with no microphone at all —
  // so the take is recorded with no sound in it while both records claimed it
  // had some, and the M4A button offered an audio download of silence that
  // then failed honestly into the notice. The controller resolves the question
  // once, when the take starts, from the stream it really acquired, and hands
  // the answer here.
  it('marks a take whose microphone never opened as silent', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ micAcquired: false }))

    expect(added[0].hasAudio).toBe(false)
    const [meta] = await getRecordingsMetadata()
    expect(meta.hasAudio).toBe(false)
  })

  it('marks a take whose microphone did open as audible', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ micAcquired: true }))

    expect(added[0].hasAudio).toBe(true)
    const [meta] = await getRecordingsMetadata()
    expect(meta.hasAudio).toBe(true)
  })

  // A caller that says nothing about the microphone is taken to have opened
  // none — the system half then answers on its own. Nothing in the app takes
  // that path (the controller always says), and a default of `true` would be
  // ESCSUITE-70 again, reached by leaving an argument out.
  it('claims no microphone when the caller says nothing about one', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4)

    expect(added[0].hasAudio).toBe(false)
  })

  // ESCSUITE-104. `useRecordingSave` has no `config` of its own any more —
  // `RecordingSaveDeps` carries no such field, so a future call site cannot
  // reintroduce a live read by accident. `hasWebcam` can only come from
  // `captured.webcamEnabled`, the take's own answer at start, and this is the
  // one case above that never happens to pass `webcamEnabled: true` too:
  // false in, false stored.
  it('stores the webcam toggle the take was captured with', async () => {
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured({ webcamEnabled: false }))

    expect(added[0].hasWebcam).toBe(false)
    const [meta] = await getRecordingsMetadata()
    expect(meta.hasWebcam).toBe(false)
  })

  // The flag is read with `getState()` on the save path, not selected: this
  // hook renders inside `App`, and a subscription here would re-render the
  // whole screen every time a take started.
  it('reads the flag without subscribing to it', async () => {
    let renders = 0
    const deps: RecordingSaveDeps = {
      recorderTypeRef,
      capturedThumbnailRef,
      setState: (state) => { states.push(state) },
      addRecording: (recording) => { added.push(recording) },
      setNotice: (notice) => { notices.push(notice) },
    }
    renderHook(() => { renders++; return useRecordingSave(deps) })
    const before = renders

    act(() => { useRecorderStore.setState({ systemAudioShared: false }) })

    expect(renders).toBe(before)
  })

  // Changed assertion: the hook used to swallow the failure into a
  // console.error, which left its caller setting 'idle' as if the take had
  // been saved. It now rejects, and reporting the failure is the caller's job.
  it('rejects rather than swallowing a failure, and lists nothing', async () => {
    thumbnailModule.extractVideoMetadata.mockRejectedValue(new Error('cannot decode'))
    const { result } = mountSave()

    await expect(result.current(RAW, 4)).rejects.toThrow('cannot decode')

    expect(added).toEqual([])
    expect(await getRecordingsMetadata()).toEqual([])
  })

  // ESCSUITE-107's other side: unlike the thumbnail, storeVideo failing is
  // the take failing — there is nothing to fall back to, so this stays a
  // rejection and nothing is added. Pins the existing behaviour, which the
  // thumbnail fix above must not have disturbed.
  it('still rejects and lists nothing when storeVideo itself fails', async () => {
    vi.mocked(storeVideo).mockRejectedValueOnce(new Error('quota exceeded'))
    const { result } = mountSave()

    await expect(result.current(RAW, 4)).rejects.toThrow('quota exceeded')

    expect(added).toEqual([])
    expect(await getRecordingsMetadata()).toEqual([])
    expect(vi.mocked(storeThumbnail)).not.toHaveBeenCalled()
  })
})

// ESCSUITE-143. A take recorded with Screen and Webcam both off (Microphone
// alone satisfies the record gate — recordReadiness.ts) has no picture at
// all, and used to be stored as a 1920x1080 30fps video: `extractVideoMetadata`
// reports `videoWidth || 1920` for a file with no video track, and
// `companionPartFor(undefined)` — there is no role on a plain take's primary —
// answers `null`, so nothing about the take's *role* ever said "this is
// audio". The fix is `captured.hasVideoSource`, resolved by the controller
// from the same streams `recorder-factory.ts` is asked about, carried to the
// save path instead of re-derived from a role that was never going to answer
// it.
describe('useRecordingSave for a take with no picture', () => {
  it('stores it as audio, like an audio companion — no probe, no thumbnail', async () => {
    capturedThumbnailRef.current = new Blob(['preview-frame'], { type: 'image/jpeg' })
    const { result } = mountSave()

    await result.current(RAW, 6, null, captured({ micAcquired: true, hasVideoSource: false }))

    // Neither decoding step is asked to invent a picture that is not there:
    // extractVideoMetadata would report 1920x1080 and generateThumbnail would
    // land on the placeholder, both of which used to happen.
    expect(thumbnailModule.extractVideoMetadata).not.toHaveBeenCalled()
    expect(thumbnailModule.generateThumbnail).not.toHaveBeenCalled()

    const stored = await getRecordingsMetadata()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      mediaType: 'audio',
      width: 0,
      height: 0,
      frameRate: 0,
      frameRateSource: 'assumed',
    })
    // The recorder's own clock, exactly as an audio companion's duration is —
    // there is no file to probe one out of.
    expect(stored[0].duration).toBe(6)

    // No thumbnail at all, the same contract a mic/system companion already
    // follows: the library draws its own empty placeholder rather than a
    // generated blank frame, and a pre-captured preview frame (there should
    // never be one for a take with nothing on screen, but this take is handed
    // one anyway) is not used either.
    await expect(getThumbnail(stored[0].id)).resolves.toBeUndefined()
    expect(added).toHaveLength(1)
    expect('thumbnailUrl' in added[0]).toBe(false)
  })

  it('still records a picture take as video — the branch the fix must not flip', async () => {
    const { result } = mountSave()

    await result.current(RAW, 6, null, captured({ hasVideoSource: true }))

    expect(thumbnailModule.extractVideoMetadata).toHaveBeenCalledTimes(1)
    const stored = await getRecordingsMetadata()
    expect(stored[0].mediaType).toBe('video')
    expect(stored[0].frameRate).toBe(30)
    // ESCSUITE-276: the rate the recorder captured at, labelled as such.
    expect(stored[0].frameRateSource).toBe('configured')
  })
})

describe('useRecordingSave for a separate-tracks take', () => {
  const COMPANION = new Blob(['webcam-bytes'], { type: 'video/webm' })

  /** What the WebCodecs recorder hands over as the take's second half. */
  const companionPart = { role: 'webcam' as const, blob: COMPANION, startOffset: 0 }

  const MIC = new Blob(['mic-bytes'], { type: 'audio/webm' })
  const SYSTEM = new Blob(['system-bytes'], { type: 'audio/webm' })
  const micPart = { role: 'mic' as const, blob: MIC, startOffset: 0 }
  const systemPart = { role: 'system' as const, blob: SYSTEM, startOffset: 0 }

  it('stores both parts under one takeId, the placement on the primary only', async () => {
    recorderTypeRef.current = 'webcodecs'
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart], captured({
      micAcquired: true,
      separateTracks: true,
      webcamEnabled: true,
      overlayPlacement: { position: 'top-left', size: 0.3, shape: 'rectangle' },
    }))

    const stored = await getRecordingsMetadata()
    expect(stored).toHaveLength(2)
    const primary = stored.find(m => m.role === 'screen')!
    const webcam = stored.find(m => m.role === 'webcam')!
    // One take: the primary names it, the companion points at the primary.
    expect(primary.takeId).toBe(primary.id)
    expect(webcam.takeId).toBe(primary.id)
    expect(webcam.id).not.toBe(primary.id)
    expect(primary.startOffset).toBe(0)
    expect(webcam.startOffset).toBe(0)
    // The overlay geometry is the primary's, copied by the controller at the
    // same moment it built the compositor (ESCSUITE-104): it is what ARTIST
    // seeds the webcam clip's transform from (slice 2) and what the composite
    // MP4 draws through (slice 4).
    expect(primary.overlayPlacement).toEqual({
      position: 'top-left',
      size: 0.3,
      shape: 'rectangle',
    })
    expect('overlayPlacement' in webcam).toBe(false)
    // Slice 1 leaves the mixed audio on the primary, so only it claims sound.
    expect(primary.hasAudio).toBe(true)
    expect(webcam.hasAudio).toBe(false)
  })

  it('stores a thumbnail for each part, the companion decoded from its own blob', async () => {
    recorderTypeRef.current = 'webcodecs'
    capturedThumbnailRef.current = new Blob(['preview-frame'], { type: 'image/jpeg' })
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart])

    const stored = await getRecordingsMetadata()
    for (const part of stored) {
      await expect(getThumbnail(part.id)).resolves.toBeDefined()
    }
    // The pre-captured frame is the *composited* preview, which is not the
    // webcam alone — so the companion's thumbnail comes out of its own file.
    expect(thumbnailModule.generateThumbnail).toHaveBeenCalledTimes(1)
    expect(thumbnailModule.generateThumbnail).toHaveBeenCalledWith(COMPANION)
  })

  // The pre-captured frame belongs to the primary, so the companion always
  // decodes its own — and when that decode fails it falls back to the same
  // placeholder the primary's own fallback chain draws, rather than leaving
  // the companion with no thumbnail at all.
  it('draws a placeholder for the companion thumbnail when its own decode fails', async () => {
    recorderTypeRef.current = 'webcodecs'
    thumbnailModule.generateThumbnail.mockRejectedValue(new Error('no decoder'))
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart])

    const stored = await getRecordingsMetadata()
    expect(stored).toHaveLength(2)
    for (const part of stored) {
      await expect(getThumbnail(part.id)).resolves.toBeDefined()
    }
  })

  it('falls back to the timed duration for the companion when its file reports none', async () => {
    recorderTypeRef.current = 'webcodecs'
    thumbnailModule.extractVideoMetadata.mockResolvedValue({ duration: 0, width: 640, height: 480 })
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart])

    const stored = await getRecordingsMetadata()
    const webcam = stored.find(m => m.role === 'webcam')!
    expect(webcam.duration).toBe(6)
  })

  it('puts the companion under its primary in the list, not above it', async () => {
    recorderTypeRef.current = 'webcodecs'
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart])

    // addRecording prepends, so the companion is added first: the list ends up
    // [primary, companion, ...older] and the webcam row is never above the
    // screen row it belongs to.
    expect(added.map(entry => entry.role)).toEqual(['webcam', 'screen'])
  })

  it('never repairs the companion — a WebCodecs take needs none', async () => {
    recorderTypeRef.current = 'webcodecs'
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart])

    expect(converterModule.fixWebMMetadata).not.toHaveBeenCalled()
  })

  // ESCSUITE-68. A take is several files because it was *started* that way, not
  // because companions happened to arrive. Every way the recorder can lose all
  // of them delivers `null` — which is also what an ordinary take delivers, so
  // the list cannot answer the question and the resolved mode has to. The
  // primary is still the take's primary: named by its own `takeId`, with its
  // role and the overlay geometry the camera was recorded at. Inferred from the
  // list, it used to be stored as though the take had been composited.
  it('still records the primary as the take primary when every companion was lost', async () => {
    recorderTypeRef.current = 'webcodecs'
    const { result } = mountSave()

    await result.current(RAW, 6, null, captured({
      micAcquired: false,
      separateTracks: true,
      webcamEnabled: true,
      overlayPlacement: { position: 'bottom-left', size: 0.25, shape: 'circle' },
    }))

    const stored = await getRecordingsMetadata()
    expect(stored).toHaveLength(1)
    const [primary] = stored
    expect(primary.takeId).toBe(primary.id)
    expect(primary.role).toBe('screen')
    expect(primary.startOffset).toBe(0)
    expect(primary.overlayPlacement).toEqual({
      position: 'bottom-left',
      size: 0.25,
      shape: 'circle',
    })
    expect(added.map(entry => entry.role)).toEqual(['screen'])
  })

  // The config asked for the mode, but the take was not resolved on it — the
  // browser could not serve two pipelines, so the controller resolved it away
  // before the countdown and `captured` says so (`separateTracks` defaults to
  // false). That is an ordinary composited take and is stored as one.
  it('saves one part when there is no companion, exactly as before', async () => {
    const { result } = mountSave()

    await result.current(RAW, 6)

    const stored = await getRecordingsMetadata()
    expect(stored).toHaveLength(1)
    expect('takeId' in stored[0]).toBe(false)
    expect('role' in stored[0]).toBe(false)
    expect(added).toHaveLength(1)
  })

  it.each(['webcam', 'mic', 'system'] as const)('retries only %s across recovery visits', async (failed) => {
    const { storeVideo: write } = await vi.importActual<typeof import('../core/storage')>('../core/storage')
    const parts = (['webcam', 'mic', 'system'] as const).map(role => ({
      role, blob: new Blob([role]), startOffset: 0,
    }))
    const save = () => mountSave().result.current(
      RAW, 6, parts, captured({ separateTracks: true }), { takeId: 'journal-id', createdAt: 1, systemAudioShared: true }
    )
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(getVideoBlob).mockClear()
    const store = vi.mocked(storeVideo).mockClear()
    try {
      store.mockImplementation(async (id, blob, metadata) => {
        if (metadata.role === failed) throw new DOMException('full', 'QuotaExceededError')
        await write(id, blob, metadata)
      })
      const saved = ['screen', 'system', 'mic', 'webcam'].filter(role => role !== failed)
      expect(await save()).toEqual({ saved, failed: [failed] })
      expect(notices[0]).toContain('reload to retry')
      const before = await getRecordingsMetadata()
      expect(before).toHaveLength(3)
      store.mockClear()
      expect(await save()).toEqual({ saved, failed: [failed] })
      expect(store).toHaveBeenCalledTimes(1)
      store.mockImplementation(write).mockClear()
      const complete = await save()
      expect(complete.failed).toEqual([])
      expect(complete.saved.sort()).toEqual(['mic', 'screen', 'system', 'webcam'])
      expect(store).toHaveBeenCalledTimes(1)
      expect(store.mock.calls[0][1]).toBe(parts.find(part => part.role === failed)!.blob)
      await save()
      expect(store).toHaveBeenCalledTimes(1)
      const rows = await getRecordingsMetadata()
      expect(rows).toHaveLength(4)
      expect(rows).toEqual(expect.arrayContaining(before))
      expect(added).toHaveLength(4)
      await vi.waitFor(() => expect(folderCopyStatus().inFlight).toBe(0))
      expect(getVideoBlob).not.toHaveBeenCalled()
    } finally {
      store.mockImplementation(write)
    }
  })

  it.each([null, 'Another notice'])('clears only this take’s own warning after same-tab recovery (%s)', async other => {
    recorderTypeRef.current = 'webcodecs'
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { storeVideo: write } = await vi.importActual<typeof import('../core/storage')>('../core/storage')
    vi.mocked(storeVideo).mockImplementationOnce(write).mockRejectedValueOnce(new Error('quota'))
    const { result } = mountSave()
    const take = captured({ separateTracks: true })
    await result.current(RAW, 6, [companionPart], take, undefined, 'same-tab')
    const warning = notices[0]
    expect(warning).toContain('webcam')
    useRecorderStore.setState({ notice: other ?? warning })
    try {
      await result.current(RAW, 6, [companionPart], take, { takeId: 'same-tab', createdAt: 1, systemAudioShared: true })
      expect(notices).toEqual(other ? [warning] : [warning, null])
    } finally {
      useRecorderStore.setState({ notice: null })
    }
  })

  it('does not overwrite a different library item when a journal ID collides', async () => {
    const { result } = mountSave()
    await result.current(RAW, 4)
    const [prior] = await getRecordingsMetadata()
    await expect(result.current(RAW, 6, [companionPart], captured({ separateTracks: true }), {
      takeId: prior.id, createdAt: 1, systemAudioShared: false,
    })).rejects.toThrow('another library item')
    expect(await getRecordingsMetadata()).toEqual([prior])
  })

  // A companion may never cost the take its primary. Here the companion's
  // own metadata extraction throws (standing in for any failure in its
  // metadata/thumbnail/storeVideo/storeThumbnail chain) — the primary must
  // still be saved and listed, and the failure reported once, not lost.
  it('keeps the primary when the companion cannot be saved, and says so', async () => {
    recorderTypeRef.current = 'webcodecs'
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    thumbnailModule.extractVideoMetadata.mockImplementation(async (blob: Blob, knownDuration?: number) => {
      if (blob === COMPANION) throw new Error('decode failed')
      return { duration: knownDuration ?? 0, width: 1920, height: 1080 }
    })
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart])

    expect(added).toHaveLength(1)
    expect(added[0].role).toBe('screen')
    const stored = await getRecordingsMetadata()
    expect(stored).toHaveLength(1)
    expect(consoleWarn).toHaveBeenCalledTimes(1)
    expect(consoleWarn).toHaveBeenCalledWith('Webcam track could not be saved:', expect.any(Error))
    expect(notices).toEqual([partialSaveNotice(['screen'], ['webcam'], false)])
  })

  // ESCSUITE-107. The primary's thumbnail write happens before the companion
  // loop — a failure there must not stop the companions from being written
  // any more than it stops the primary itself.
  it('still writes the companion when the primary thumbnail write fails', async () => {
    recorderTypeRef.current = 'webcodecs'
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(storeThumbnail).mockRejectedValueOnce(new Error('quota exceeded'))
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart])

    expect(consoleWarn).toHaveBeenCalledWith(
      'Recording thumbnail could not be saved:',
      expect.any(Error)
    )
    expect(notices).toEqual([])
    const stored = await getRecordingsMetadata()
    expect(stored.map(m => m.role).sort()).toEqual(['screen', 'webcam'])
    expect(added.map(entry => entry.role)).toEqual(['webcam', 'screen'])
    const primaryEntry = added.find(entry => entry.role === 'screen')!
    expect('thumbnailUrl' in primaryEntry).toBe(false)
    const webcamEntry = added.find(entry => entry.role === 'webcam')!
    expect('thumbnailUrl' in webcamEntry).toBe(true)
  })

  // ESCSUITE-224. A companion's thumbnail write is cosmetic too: its bytes are
  // already in `videos` by then, so a rejection must not hide the row, report
  // the part as lost or orphan the bytes. The primary's write (the first
  // storeThumbnail call) is let through; the webcam's (the second) rejects.
  describe('when a companion thumbnail write fails (ESCSUITE-224)', () => {
    it('still lists the webcam, with no thumbnail, and raises no notice', async () => {
      recorderTypeRef.current = 'webcodecs'
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      // Keyed on the part, not on call order: the write rejects exactly when
      // its id is the one storeVideo was given the webcam's blob under.
      const actual = await vi.importActual<typeof import('../core/storage')>('../core/storage')
      vi.mocked(storeThumbnail).mockImplementation(async (id, thumb) => {
        const webcamId = vi.mocked(storeVideo).mock.calls.find(call => call[1] === COMPANION)?.[0]
        if (id === webcamId) throw new DOMException('quota', 'QuotaExceededError')
        return actual.storeThumbnail(id, thumb)
      })
      const { result } = mountSave()

      try {
        await result.current(RAW, 6, [companionPart])
      } finally {
        vi.mocked(storeThumbnail).mockImplementation(actual.storeThumbnail)
      }

      expect(notices).toEqual([])
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenCalledWith(
        'Webcam thumbnail could not be saved:',
        expect.any(DOMException)
      )
      expect(vi.mocked(storeVideo).mock.calls.some(call => call[1] === COMPANION)).toBe(true)
      const stored = await getRecordingsMetadata()
      expect(stored.map(m => m.role).sort()).toEqual(['screen', 'webcam'])
      expect(added.map(entry => entry.role)).toEqual(['webcam', 'screen'])
      const webcamEntry = added.find(entry => entry.role === 'webcam')!
      expect('thumbnailUrl' in webcamEntry).toBe(false)
    })

    it('still treats a rejected video write as a lost part, unlisted, with the notice', async () => {
      recorderTypeRef.current = 'webcodecs'
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      // The primary's write (first call) is real; the webcam's (second) rejects.
      const actual = await vi.importActual<typeof import('../core/storage')>('../core/storage')
      vi.mocked(storeVideo)
        .mockImplementationOnce(actual.storeVideo)
        .mockRejectedValueOnce(new Error('quota exceeded'))
      const { result } = mountSave()

      await result.current(RAW, 6, [companionPart])

      expect(added.map(entry => entry.role)).toEqual(['screen'])
      expect(notices).toEqual([partialSaveNotice(['screen'], ['webcam'], false)])
      expect(consoleWarn).toHaveBeenCalledWith('Webcam track could not be saved:', expect.any(Error))
      expect(consoleWarn).not.toHaveBeenCalledWith('Webcam thumbnail could not be saved:', expect.anything())
    })

    it('leaves an audio companion, which has no thumbnail to write, unchanged', async () => {
      recorderTypeRef.current = 'webcodecs'
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { result } = mountSave()

      await result.current(RAW, 6, [micPart])

      expect(notices).toEqual([])
      expect(consoleWarn).not.toHaveBeenCalled()
      const micEntry = added.find(entry => entry.role === 'mic')!
      expect('thumbnailUrl' in micEntry).toBe(false)
    })
  })

  it('stores four parts under one takeId, the audio parts as audio', async () => {
    recorderTypeRef.current = 'webcodecs'
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart, micPart, systemPart])

    const stored = await getRecordingsMetadata()
    expect(stored).toHaveLength(4)
    const primary = stored.find(m => m.role === 'screen')!
    const mic = stored.find(m => m.role === 'mic')!
    const system = stored.find(m => m.role === 'system')!

    for (const part of [mic, system]) {
      expect(part.takeId).toBe(primary.id)
      expect(part.startOffset).toBe(0)
      // The shape ESCAPEARTIST's own audio importer produces: a part that
      // arrived from a recording should be indistinguishable from one that
      // arrived from a file.
      expect(part.mediaType).toBe('audio')
      expect(part.frameRate).toBe(0)
      expect(part.width).toBe(0)
      expect(part.height).toBe(0)
      expect(part.mimeType).toBe('audio/webm')
      // hasAudio is per part now: the audio parts are the audio.
      expect(part.hasAudio).toBe(true)
      expect(part.hasWebcam).toBe(false)
      expect('overlayPlacement' in part).toBe(false)
      // A part that reports no length of its own is stored at the take's
      // (ESCSUITE-318): the recorder reports one for every audio part it
      // delivers, so this is a caller that knows less than it does.
      expect(part.duration).toBe(6)
    }
    expect(mic.name).toMatch(/ — microphone$/)
    expect(system.name).toMatch(/ — system audio$/)
  })

  it('stores an audio part at the length the recorder reports for it, not the take\'s (ESCSUITE-318)', async () => {
    recorderTypeRef.current = 'webcodecs'
    const { result } = mountSave()

    // The microphone was unplugged 1.48 s into a 6.51 s take; the system
    // audio ran to the end.
    await result.current(RAW, 6.51, [
      companionPart,
      { ...micPart, duration: 1.48 },
      { ...systemPart, duration: 6.5 },
    ])

    const stored = await getRecordingsMetadata()
    expect(stored.find(m => m.role === 'screen')!.duration).toBe(6.51)
    expect(stored.find(m => m.role === 'mic')!.duration).toBe(1.48)
    expect(stored.find(m => m.role === 'system')!.duration).toBe(6.5)
    // ...and the library row says so, not only the stored metadata.
    expect(added.find(entry => entry.role === 'mic')!.duration).toBe(1.48)
    // The part is still not decoded for its length.
    const probed = thumbnailModule.extractVideoMetadata.mock.calls.map(call => call[0])
    expect(probed).not.toContain(MIC)
  })

  it('decodes nothing for an audio part — no metadata probe, no thumbnail', async () => {
    recorderTypeRef.current = 'webcodecs'
    capturedThumbnailRef.current = new Blob(['preview-frame'], { type: 'image/jpeg' })
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart, micPart, systemPart])

    // extractVideoMetadata reports `width: videoWidth || 1920`, so probing an
    // audio file would store it as 1920x1080; generateThumbnail would decode a
    // file with no picture and land on the placeholder. Neither is asked.
    const probed = thumbnailModule.extractVideoMetadata.mock.calls.map(call => call[0])
    expect(probed).not.toContain(MIC)
    expect(probed).not.toContain(SYSTEM)
    expect(thumbnailModule.generateThumbnail).toHaveBeenCalledTimes(1)
    expect(thumbnailModule.generateThumbnail).toHaveBeenCalledWith(COMPANION)

    const stored = await getRecordingsMetadata()
    const mic = stored.find(m => m.role === 'mic')!
    // No thumbnail stored, so the library draws its own empty placeholder and
    // ARTIST treats the missing picture as cosmetic, which it already does.
    await expect(getThumbnail(mic.id)).resolves.toBeUndefined()

    // `buildRecordingEntry` spreads `thumbnailUrl` in only when there is a
    // blob to make a URL from, so an audio part's library entry has no
    // `thumbnailUrl` key at all — not the key holding `undefined`, which
    // `RecordingPreview` would still try to render as a broken image.
    const micEntry = added.find(entry => entry.role === 'mic')!
    expect('thumbnailUrl' in micEntry).toBe(false)
  })

  it('lists the parts under the primary in role order', async () => {
    recorderTypeRef.current = 'webcodecs'
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart, micPart, systemPart])

    // addRecording prepends, so the companions are added in reverse: the list
    // ends up [primary, webcam, mic, system], which is the order
    // `orderTakes` rebuilds after a reload.
    expect(added.map(entry => entry.role)).toEqual(['system', 'mic', 'webcam', 'screen'])
    expect(added.find(entry => entry.role === 'mic')!.hasWebcam).toBe(false)
    expect(added.find(entry => entry.role === 'mic')!.hasAudio).toBe(true)
  })

  it('loses one part without losing the others, and says so once', async () => {
    recorderTypeRef.current = 'webcodecs'
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    thumbnailModule.generateThumbnail.mockRejectedValue(new Error('no decoder'))
    // The webcam part's own thumbnail fallback would rescue it, so break the
    // part that has no fallback: its metadata probe.
    thumbnailModule.extractVideoMetadata.mockImplementation(async (blob: Blob, known?: number) => {
      if (blob === COMPANION) throw new Error('decode failed')
      return { duration: known ?? 0, width: 1920, height: 1080 }
    })
    const { result } = mountSave()

    await result.current(RAW, 6, [companionPart, micPart, systemPart])

    const stored = await getRecordingsMetadata()
    // The camera is gone; the screen, the microphone and the system audio are
    // not. A companion may never cost the take another part.
    expect(stored.map(m => m.role).sort()).toEqual(['mic', 'screen', 'system'])
    expect(consoleWarn).toHaveBeenCalledWith(
      'Webcam track could not be saved:',
      expect.any(Error)
    )
    expect(notices).toEqual(['A separate track could not be saved. Your library has the screen, system audio, and microphone. Still missing the webcam.'])
  })
})

// ESCSUITE-466: a take recovered from the device after its page died is
// saved through the same path, from what its journal kept.
describe('useRecordingSave for a recovered take', () => {
  const RECOVERED = { createdAt: 1_700_000_000_000, systemAudioShared: false }

  it('stores it as repaired, dated when it was recorded, with its own system-audio answer', async () => {
    const { result } = mountSave()
    // This tab's own state must not leak into a take from another visit.
    capturedThumbnailRef.current = new Blob(['this-tab-preview'])
    useRecorderStore.setState({ systemAudioShared: true, takeMarks: [] })

    await result.current(RAW, 6, null, captured({ systemAudioEnabled: true }), RECOVERED)

    expect(converterModule.fixWebMMetadata).not.toHaveBeenCalled()
    expect(thumbnailModule.extractVideoMetadata).toHaveBeenCalledWith(RAW, 6)
    expect(thumbnailModule.generateThumbnail).toHaveBeenCalledWith(RAW)
    expect(capturedThumbnailRef.current).not.toBeNull()
    const [meta] = await getRecordingsMetadata()
    expect(meta.recordedAt).toBe(RECOVERED.createdAt)
    expect(meta.hasAudio).toBe(false)
    expect(added[0].createdAt).toBe(RECOVERED.createdAt)
  })

  it('takes the system audio as shared when the journal says it was', async () => {
    const { result } = mountSave()
    useRecorderStore.setState({ systemAudioShared: false })
    await result.current(RAW, 6, null, captured({ systemAudioEnabled: true }), { ...RECOVERED, systemAudioShared: true })
    const [meta] = await getRecordingsMetadata()
    expect(meta.hasAudio).toBe(true)
  })
})

// ESCSUITE-704: a MediaRecorder that writes only MP4 (Safari before 18.4).
describe('useRecordingSave keeps an MP4 take an MP4', () => {
  it('stores it as recorded, with no WebM repair and nothing said about seeking', async () => {
    converterModule.fixWebMMetadata.mockRejectedValue(new Error('not a WebM'))
    const mp4 = new Blob(['mp4-bytes'], { type: 'video/mp4' })
    const { result } = mountSave()
    await result.current(mp4, 3, null, captured())

    expect(converterModule.fixWebMMetadata).not.toHaveBeenCalled()
    expect(notices).toEqual([])
    expect(vi.mocked(storeVideo).mock.lastCall?.[1]).toBe(mp4)
    expect(vi.mocked(storeVideo).mock.lastCall?.[2].mimeType).toBe('video/mp4')
    expect(added[0].mimeType).toBe('video/mp4')
  })

  it('still repairs a MediaRecorder WebM', async () => {
    const { result } = mountSave()
    await result.current(RAW, 3, null, captured())

    expect(converterModule.fixWebMMetadata).toHaveBeenCalledExactlyOnceWith(RAW)
    expect(added[0].mimeType).toBe('video/webm')
  })
})

// ESCSUITE-530: a take saved while a folder is chosen is also written there,
// under the name Download gives it, after it is in the library.
describe('useRecordingSave copies the take to the chosen folder', () => {
  preserveBlobsInStorage()
  let folder: PickedFolderDouble
  let realGetSetting: typeof getSetting

  beforeEach(() => {
    folder = new PickedFolderDouble('Takes')
    realGetSetting = vi.mocked(getSetting).getMockImplementation() as typeof getSetting
    vi.mocked(getSetting).mockImplementation(async <T,>(key: string) =>
      (key === FOLDER_SETTING_KEY ? folder : undefined) as T | undefined,
    )
  })

  afterEach(() => {
    vi.mocked(getSetting).mockImplementation(realGetSetting)
  })

  /** The name each listed row's own Download would use. */
  const downloadNames = () => added.map((r) => `${downloadFileStem(r.name, r.createdAt)}.webm`).sort()

  it('writes the take under the name Download would use', async () => {
    const { result } = mountSave()
    await result.current(RAW, 3, null, captured())

    expect(added).toHaveLength(1)
    await vi.waitFor(() => expect(folder.committedNames()).toEqual(downloadNames()))
    expect(await folder.text(downloadNames()[0])).toBe('recorded-bytes')
    expect(notices).toEqual([])
  })

  it('recognises an intact folder copy across retries of the same recovery journal', async () => {
    vi.mocked(getSetting).mockImplementation(async <T,>(key: string) =>
      key === FOLDER_SETTING_KEY ? folder as T : realGetSetting<T>(key),
    )
    const { result } = mountSave()
    const journal = { takeId: 'retry', createdAt: 1_700_000_000_000, systemAudioShared: false, marks: [1] }
    for (let attempt = 0; attempt < 2; attempt++) {
      await result.current(RAW, 3, null, captured(), journal)
      await vi.waitFor(() => expect(folderCopyStatus().inFlight).toBe(0))
      expect(folder.writes).toBe(2) // Primary and marks, each written only once.
    }
    expect(notices).toEqual([])
  })

  // ESCSUITE-704: each file is named after its own container, the marks after the take.
  it('names an MP4 take and its parts after the container each was recorded in', async () => {
    useRecorderStore.setState({ takeMarks: [1.5] })
    const { result } = mountSave()
    await result.current(new Blob(['mp4-bytes'], { type: 'video/mp4' }), 3, [
      { role: 'mic', blob: new Blob(['mic-bytes'], { type: 'audio/webm' }), startOffset: 0 },
    ], captured({ separateTracks: true }))

    const stem = downloadFileStem(added.at(-1)!.name, added.at(-1)!.createdAt)
    await vi.waitFor(() =>
      expect(folder.committedNames()).toEqual([`${stem}.mp4`, `${stem}_marks.txt`, `${stem}_microphone.webm`]),
    )
    expect(await folder.text(`${stem}.mp4`)).toBe('mp4-bytes')
    expect(notices).toEqual([])
  })

  // ESCSUITE-577: a take's marks reach the folder too, beside its media.
  it('writes a take\'s marks beside it as a text file', async () => {
    useRecorderStore.setState({ takeMarks: [1.5, 2.75] })
    const { result } = mountSave()
    await result.current(RAW, 3, null, captured())

    const stem = downloadNames()[0].replace(/\.webm$/, '')
    await vi.waitFor(() =>
      expect(folder.committedNames()).toEqual([`${stem}.webm`, `${stem}_marks.txt`]),
    )
    expect(await folder.text(`${stem}_marks.txt`)).toBe('0:01 Mark 1\n0:02 Mark 2\n')
    expect(notices).toEqual([])
  })

  it('writes every part of a separate-tracks take', async () => {
    recorderTypeRef.current = 'webcodecs'
    const parts = [
      { role: 'webcam' as const, blob: new Blob(['webcam-bytes']), startOffset: 0 },
      { role: 'mic' as const, blob: new Blob(['mic-bytes']), startOffset: 0 },
      { role: 'system' as const, blob: new Blob(['system-bytes']), startOffset: 0 },
    ]
    const { result } = mountSave()
    await result.current(RAW, 3, parts, captured({ separateTracks: true, webcamEnabled: true }))

    expect(added).toHaveLength(4)
    await vi.waitFor(() => expect(folder.committedNames()).toEqual(downloadNames()))
    expect(folder.committedNames()).toHaveLength(4)
    const mic = added.find((r) => r.role === 'mic')!
    expect(await folder.text(`${downloadFileStem(mic.name, mic.createdAt)}.webm`)).toBe('mic-bytes')
  })

  it.each([false, true])('backs up committed media and marks on retry (read fails: %s)', async readFails => {
    recorderTypeRef.current = 'webcodecs'
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { storeVideo: write } = await vi.importActual<typeof import('../core/storage')>('../core/storage')
    vi.mocked(storeVideo).mockImplementationOnce(write).mockImplementationOnce(write)
      .mockRejectedValueOnce(new DOMException('quota', 'QuotaExceededError'))
    const parts = [
      { role: 'webcam' as const, blob: new Blob(['camera']), startOffset: 0 },
      { role: 'mic' as const, blob: new Blob(['original mic']), startOffset: 0 },
    ]
    const { result } = mountSave()
    const take = captured({ separateTracks: true })
    useRecorderStore.setState({ takeMarks: [1, 4] })
    await result.current(RAW, 6, parts, take, undefined, 'live-take')
    await vi.waitFor(() => expect(folder.committedNames()).toHaveLength(3))
    const stem = downloadNames()[0].replace(/\.webm$/, '')
    if (readFails) vi.mocked(getVideoBlob).mockRejectedValueOnce(new Error('unreadable'))
    const retry = await result.current(new Blob(['repaired screen']), 3, [
      parts[0], { ...parts[1], blob: new Blob(['repaired mic']) },
    ], take, { takeId: 'live-take', createdAt: 1, systemAudioShared: true, marks: [1] })
    expect(retry.failed).toEqual([])
    expect(await getRecordingsMetadata()).toHaveLength(3)
    await vi.waitFor(() => expect(folderCopyStatus().inFlight).toBe(0))
    const checkOriginals = async (name: string) => {
      expect(await folder.text(`${name}.webm`)).toBe('recorded-bytes')
      expect(await folder.text(`${name}_microphone.webm`)).toBe('original mic')
      expect(await folder.text(`${name}_marks.txt`)).toBe('0:01 Mark 1\n0:04 Mark 2\n')
    }
    await checkOriginals(stem)
    if (readFails) {
      expect(notices.at(-1)).toMatch(/not copied/)
      expect(folder.committedNames()).toHaveLength(3)
    } else {
      const camera = folder.committedNames().find(name => name.endsWith('_webcam.webm'))!
      expect(await folder.text(camera)).toBe('camera')
      await checkOriginals(camera.slice(0, -'_webcam.webm'.length))
    }
  })

  it('keeps the take in the library and says why when permission has lapsed', async () => {
    folder.permission = 'prompt'
    const { result } = mountSave()
    await result.current(RAW, 3, null, captured())

    expect(added).toHaveLength(1)
    expect(await getRecordingsMetadata()).toHaveLength(1)
    await vi.waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0]).toMatch(/^Saved in your library, but not copied to the folder “Takes”: permission to write there has lapsed/)
    expect(folder.committedNames()).toEqual([])
  })

  it('keeps the take in the library and says why when the write fails', async () => {
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    const { result } = mountSave()
    await result.current(RAW, 3, null, captured())

    expect(added).toHaveLength(1)
    await vi.waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0]).toBe('Saved in your library, but not copied to the folder “Takes”: the disk is full.')
  })

  // A lost part is the library losing data; a failed folder copy is only a
  // missing copy. There is one notice channel, so the copy (which finishes
  // later) must not replace "a separate track was not saved": its failure
  // goes to the console instead.
  it('keeps "a separate track was not saved" when the folder copy also fails', async () => {
    recorderTypeRef.current = 'webcodecs'
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // The primary's write is real; the first companion written (the mic, as
    // companions are written in reverse role order) rejects.
    const actual = await vi.importActual<typeof import('../core/storage')>('../core/storage')
    vi.mocked(storeVideo)
      .mockImplementationOnce(actual.storeVideo)
      .mockRejectedValueOnce(new Error('quota exceeded'))
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    const parts = [
      { role: 'webcam' as const, blob: new Blob(['webcam-bytes']), startOffset: 0 },
      { role: 'mic' as const, blob: new Blob(['mic-bytes']), startOffset: 0 },
    ]
    const { result } = mountSave()
    await result.current(RAW, 3, parts, captured({ separateTracks: true, webcamEnabled: true }))

    expect(added.map((r) => r.role).sort()).toEqual(['screen', 'webcam'])
    await vi.waitFor(() =>
      expect(consoleWarn).toHaveBeenCalledWith(
        'Saved in your library, but 1 of its 2 files was not copied to the folder “Takes”: the disk is full.',
      ),
    )
    expect(notices).toEqual([partialSaveNotice(['screen', 'webcam'], ['mic'], false)])
    expect(folder.committedNames()).toHaveLength(1)
  })

  it('writes nothing for a save that failed', async () => {
    vi.mocked(storeVideo).mockRejectedValueOnce(new Error('quota'))
    const { result } = mountSave()
    await expect(result.current(RAW, 3, null, captured())).rejects.toThrow('quota')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(folder.committedNames()).toEqual([])
  })

  // ESCSUITE-579: the save does not wait for the copy, so the copy reports
  // where it stands for the folder setting to show.
  it('counts the copy as running until it lands, then names the folder', async () => {
    let release!: () => void
    folder.writeGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { result } = mountSave()
    await result.current(RAW, 3, null, captured())

    await vi.waitFor(() => expect(folderCopyStatus()).toEqual({ inFlight: 1, savedTo: null }))
    expect(folder.committedNames()).toEqual([])

    release()
    await vi.waitFor(() => expect(folderCopyStatus()).toEqual({ inFlight: 0, savedTo: 'Takes' }))
    expect(folder.committedNames()).toEqual(downloadNames())
  })

  it('does nothing, and says nothing, when no folder was chosen', async () => {
    vi.mocked(getSetting).mockImplementation(async () => undefined)
    const { result } = mountSave()
    await result.current(RAW, 3, null, captured())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(notices).toEqual([])
  })
})

// ESCSUITE-567: the marks made while recording are stored on the take's
// primary, for ESCAPEARTIST to turn into timeline markers.
describe('useRecordingSave marks', () => {
  it('stores the live take’s marks on the primary only, ascending', async () => {
    recorderTypeRef.current = 'webcodecs'
    useRecorderStore.setState({ takeMarks: [1.5, 3.25] })
    const { result } = mountSave()

    await result.current(RAW, 6, [{ role: 'mic', blob: new Blob(['mic'], { type: 'audio/webm' }), startOffset: 0 }],
      captured({ micAcquired: true, separateTracks: true }))

    const stored = await getRecordingsMetadata()
    const primary = stored.find((m) => m.role === 'screen')!
    const mic = stored.find((m) => m.role === 'mic')!
    expect(primary.marks).toEqual([1.5, 3.25])
    expect('marks' in mic).toBe(false)
  })

  it('keeps a mark made just before Stop even when the file probes a little shorter', async () => {
    useRecorderStore.setState({ takeMarks: [5.98] })
    thumbnailModule.extractVideoMetadata.mockResolvedValueOnce({ duration: 5.96, width: 1920, height: 1080 })
    const { result } = mountSave()

    // The file probes at 5.96 s; the recorder timed 6.
    await result.current(RAW, 6, null, captured())

    const [meta] = await getRecordingsMetadata()
    expect(meta.marks).toEqual([5.98])
  })

  it('writes no marks field for a take without marks, as before', async () => {
    const { result } = mountSave()
    await result.current(RAW, 4, null, captured())
    const [meta] = await getRecordingsMetadata()
    expect('marks' in meta).toBe(false)
  })

  it('stores a recovered take’s marks from its copy on disk, not the store', async () => {
    useRecorderStore.setState({ takeMarks: [0.5] })
    const { result } = mountSave()

    await result.current(RAW, 4, null, captured(), {
      createdAt: 1_700_000_000_000,
      systemAudioShared: false,
      marks: [2, 3.5],
    })

    const [meta] = await getRecordingsMetadata()
    expect(meta.marks).toEqual([2, 3.5])
  })
})
