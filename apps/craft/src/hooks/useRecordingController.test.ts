// The take: countdown, tickers, the recorder's six callbacks, and the teardown.
//
// The recorder factory is doubled (MediaRecorder and WebCodecs are both absent
// from jsdom) and analytics delivery with it; everything else the hook does is
// run for real against the real store. The capture side arrives as plain
// functions, because App hands it in from useMediaStreams — which is why the
// teardown is asserted through the mirror ref rather than through a stream.
//
// Only the interval timers are faked, exactly as the App recording suite fakes
// them: the countdown and the duration ticker are the app's own, while
// setTimeout stays real so promise chains still settle.
import { createElement } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, renderHook } from '@testing-library/react'
import { ErrorBoundary } from '@escapesuite/shared/components'
import {
  CAPTURE_TIMEOUT_MS,
  disposeLiveRecordingSession,
  startFailureNotice,
  useRecordingController,
  type RecordingController,
  type RecordingControllerDeps,
} from './useRecordingController'
import { Compositor } from '../core/compositor'
import { CaptureRequestError, type CaptureSource } from '../core/permissions'
import { AudioOutputUnavailableError } from '../core/audioContextStart'
import { FrameCaptureUnavailableError } from '../core/frameCaptureVideo'
import { useRecorderStore } from '../store/recorderStore'
import { defaultConfig, type RecordingConfig } from '../store/types'
import {
  allCapabilities,
  allDetailedCapabilities,
  analyticsModule,
  recorderFactory,
  resetAppDoubles,
  takeStoreFactory,
} from '../test/appDoubles'
import { TakeStorageError } from '../core/takeStore'
import {
  installCanvasCaptureStreamDouble,
  uninstallCanvasCaptureStreamDouble,
} from '../test/doubles/canvas'
import { installRafDouble, type RafDouble } from '../test/doubles/raf'
import { createStreamDouble, createTrackDouble } from '../test/doubles/mediastream'
import {
  CAPTURE_UNANSWERED,
  REGION_LOST,
  SEPARATE_TRACK_NOT_SAVED,
  TAKE_NOT_CRASH_PROTECTED,
  TAKE_PROTECTION_LOST,
  TAKE_STORAGE_FAILED,
} from '../utils/notices'
// The save path's own expression, not a copy of it: if `resolveHasAudio`
// changed, the agreement table below would change with it.
import { resolveHasAudio, type CapturedTake } from '../utils/recordingMetadata'

/**
 * What `captured` carries beyond `micAcquired`/`separateTracks` for a take
 * started from `defaultConfig` (ESCSUITE-104): System Audio and the webcam
 * both off, and the overlay geometry nobody moved. Spread into a `toEqual`
 * alongside the two audio fields a test actually varies, rather than repeated
 * at every call site.
 */
const CAPTURED_DEFAULTS = {
  systemAudioEnabled: false,
  webcamEnabled: false,
  overlayPlacement: { position: 'bottom-right' as const, size: 0.2, shape: 'circle' as const },
  // `defaultConfig.screenEnabled` is true, so every test that spreads this in
  // without overriding screen/webcam is a take with a picture (ESCSUITE-143).
  hasVideoSource: true,
}

vi.mock('../core/recorder-factory', async () => (await import('../test/appDoubles')).recorderFactoryModule)
vi.mock('@vercel/analytics', async () => (await import('../test/appDoubles')).analyticsModule)
vi.mock('../core/takeStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/takeStore')>()),
  createTakeStore: (await import('../test/appDoubles')).takeStoreFactory.createTakeStore,
}))

// Storage headroom is a browser fact (navigator.storage), so it is doubled.
// The controller must not touch it on the click path — see the "no await
// before getDisplayMedia" test — so this double is here to prove it is never
// awaited, not to steer a decision.
const { hasSpaceForRecording } = vi.hoisted(() => ({
  hasSpaceForRecording: vi.fn(async () => true),
}))
vi.mock('../core/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/storage')>()),
  hasSpaceForRecording,
}))

/** The three captures one attempt can produce, as doubles. */
interface AcquiredDoubles {
  screen: MediaStream | null
  webcam: MediaStream | null
  mic: MediaStream | null
}

/**
 * What `acquireStreams` resolves with: the captures, plus whether the
 * microphone request failed and the take went ahead without it
 * (ESCSUITE-184). `onPartial` still reports the three captures alone, so the
 * ESCSUITE-116 helpers below keep taking `AcquiredDoubles`.
 */
interface AcquisitionDoubles extends AcquiredDoubles {
  micUnavailable: boolean
  /** Why the camera could not be opened in a take that went ahead without it (ESCSUITE-342). */
  webcamError: unknown
  /** The sources whose chosen device was gone, so the default opened instead (ESCSUITE-511). */
  defaultedDevices: ('webcam' | 'microphone')[]
}

interface Harness {
  deps: RecordingControllerDeps
  /** What acquireStreams hands back — the streams the take is built from. */
  streams: AcquisitionDoubles
  acquireStreams: ReturnType<typeof vi.fn>
  stopAllStreams: ReturnType<typeof vi.fn>
  saveRecording: ReturnType<typeof vi.fn>
  setPreviewStream: ReturnType<typeof vi.fn>
  setIsPiPActive: ReturnType<typeof vi.fn>
  refreshStorageSpace: ReturnType<typeof vi.fn>
}

let harness: Harness

function screenStream(): MediaStream {
  return createStreamDouble([createTrackDouble('video', { id: 'screen-video' })])
}

/** A display capture that came back with the system-audio track ticked on. */
function screenStreamWithAudio(): MediaStream {
  return createStreamDouble([
    createTrackDouble('video', { id: 'screen-video' }),
    createTrackDouble('audio', { id: 'screen-audio' }),
  ])
}

function webcamStream(): MediaStream {
  return createStreamDouble([createTrackDouble('video', { id: 'webcam-video' })])
}

/** A microphone capture with a live audio track, as `requestMicrophone` returns. */
function micStreamWithTrack(): MediaStream {
  return createStreamDouble([createTrackDouble('audio', { id: 'mic-audio' })])
}

function resetStore(config: Partial<RecordingConfig> = {}): void {
  useRecorderStore.setState({
    state: 'idle',
    config: { ...defaultConfig, ...config },
    capabilities: allCapabilities(),
    detailedCapabilities: allDetailedCapabilities(),
    recordings: [],
    currentDuration: 0,
    countdownValue: 0,
    audioLevels: { microphone: 0, system: 0 },
    screenStream: null,
    webcamStream: null,
    notice: null,
    systemAudioShared: true,
    hasStorageSpace: true,
    takeMarks: [],
  })
}

/** Build the controller's inputs, with the capture side as plain doubles. */
function makeHarness(config: Partial<RecordingConfig> = {}, acquired?: Partial<AcquisitionDoubles>): Harness {
  const streams: AcquisitionDoubles = {
    screen: screenStream(), webcam: null, mic: null, micUnavailable: false, webcamError: null,
    defaultedDevices: [], ...acquired,
  }
  const acquireStreams = vi.fn(async () => streams)
  const stopAllStreams = vi.fn()
  const saveRecording = vi.fn(async () => ({ saved: ['primary'], failed: [] }))
  const setPreviewStream = vi.fn()
  const setIsPiPActive = vi.fn()
  const refreshStorageSpace = vi.fn(async () => {})
  const store = useRecorderStore.getState()

  const deps: RecordingControllerDeps = {
    config: { ...defaultConfig, ...config },
    setState: store.setState,
    setCountdown: store.setCountdown,
    setCurrentDuration: store.setCurrentDuration,
    setAudioLevels: store.setAudioLevels,
    setStreams: store.setStreams,
    acquireStreams: acquireStreams as unknown as RecordingControllerDeps['acquireStreams'],
    stopAllStreams,
    stopAllStreamsRef: { current: stopAllStreams },
    compositorRef: { current: null },
    micStreamRef: { current: null },
    previewRef: { current: null },
    setPreviewStream,
    setIsPiPActive,
    recorderTypeRef: { current: 'mediarecorder' },
    capturedThumbnailRef: { current: null },
    saveRecording: saveRecording as unknown as RecordingControllerDeps['saveRecording'],
    setNotice: store.setNotice,
    setSystemAudioShared: store.setSystemAudioShared,
    refreshStorageSpace,
  }

  return {
    deps,
    streams,
    acquireStreams,
    stopAllStreams,
    saveRecording,
    setPreviewStream,
    setIsPiPActive,
    refreshStorageSpace,
  }
}

function mountController(config: Partial<RecordingConfig> = {}, acquired?: Partial<AcquisitionDoubles>) {
  resetStore(config)
  harness = makeHarness(config, acquired)
  return renderHook(() => useRecordingController(harness.deps))
}

async function startTake(result: { current: ReturnType<typeof useRecordingController> }): Promise<void> {
  await act(async () => {
    await result.current.handleStartRecording()
  })
}

/** A recorder whose initialize() is held open until the test lets go. */
function parkedInitialize(): () => void {
  let release!: () => void
  recorderFactory.nextInitializeGate = new Promise<void>(resolve => {
    release = resolve
  })
  return release
}

/** Mount, start with no countdown, and hand back the recorder now running. */
async function startLiveTake() {
  const view = mountController({ countdownSeconds: 0 })
  await startTake(view.result)
  return { ...view, recorder: recorderFactory.last() }
}

function state(): string {
  return useRecorderStore.getState().state
}

/** A preview <video> with intrinsic dimensions, as a playing one has. */
function previewWithFrames(): HTMLVideoElement {
  const video = document.createElement('video')
  Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true })
  Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true })
  return video
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  resetAppDoubles()
  hasSpaceForRecording.mockReset()
  hasSpaceForRecording.mockResolvedValue(true)
  resetStore()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useRecordingController the click path', () => {
  // getDisplayMedia needs the click's user activation. Anything awaited
  // between the click and the capture request can spend it — WebKit forwards
  // a gesture across promises only briefly — and the rejection that follows
  // lands in the outer catch, which is exactly the silent failure this work
  // exists to delete. So: nothing is awaited in front of acquireStreams().
  it('reaches the capture request without awaiting the storage estimate', async () => {
    hasSpaceForRecording.mockImplementation(() => new Promise<boolean>(() => {}))
    const { result } = mountController({ countdownSeconds: 0 })

    await startTake(result)

    expect(harness.acquireStreams).toHaveBeenCalledTimes(1)
    expect(state()).toBe('recording')
    expect(hasSpaceForRecording).not.toHaveBeenCalled()
  })

  it('refreshes the storage headroom after a take is saved, not before one starts', async () => {
    const { recorder } = await startLiveTake()

    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob) })

    expect(harness.refreshStorageSpace).toHaveBeenCalledTimes(1)
  })

  it('refreshes it after a save that failed too — the take took no room', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { recorder } = await startLiveTake()
    harness.saveRecording.mockRejectedValue(new Error('QuotaExceededError'))

    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob) })

    expect(harness.refreshStorageSpace).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalled()
  })

  it('says something when the browser refuses the capture outright', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    const refused = new Error('Permission denied')
    refused.name = 'NotAllowedError'
    harness.acquireStreams.mockRejectedValue(refused)

    await startTake(result)

    expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', expect.any(Error))
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().notice).toBe(
      'The browser refused the capture — nothing was recorded.'
    )
  })

  it('says something when a take fails for any other reason', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    harness.acquireStreams.mockRejectedValue(new Error('Camera in use'))

    await startTake(result)

    expect(consoleError).toHaveBeenCalled()
    expect(useRecorderStore.getState().notice).toBe('The recording could not be started.')
  })

  it('says the capture was refused when the wrapper reports it through cause (ESCSUITE-210)', async () => {
    // A wrapped error with the browser's DOMException as `cause`, not a
    // DOMException with its name copied onto it directly. core/permissions.ts's
    // requests now throw the source-tagged `CaptureRequestError` (ESCSUITE-341,
    // below); an untagged wrapper still reads its name through `cause`.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    const refused = new Error('Screen capture permission denied', {
      cause: new DOMException('Permission denied', 'NotAllowedError'),
    })
    harness.acquireStreams.mockRejectedValue(refused)

    await startTake(result)

    expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', refused)
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().notice).toBe(
      'The browser refused the capture — nothing was recorded.'
    )
  })

  it('says the generic failure when a wrapped cause is not a refusal (ESCSUITE-210)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    const notFound = new Error('No screen available for capture', {
      cause: new DOMException('No display found', 'NotFoundError'),
    })
    harness.acquireStreams.mockRejectedValue(notFound)

    await startTake(result)

    expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', notFound)
    expect(useRecorderStore.getState().notice).toBe('The recording could not be started.')
  })

  it('says the generic failure for a rejection that is not an object at all (ESCSUITE-210)', async () => {
    // Nothing in the start path rejects with a bare value today; this pins that failureName's
    // optional chains hold if something ever does, rather than turning a refusal into a crash.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    harness.acquireStreams.mockRejectedValue(undefined)

    await startTake(result)

    expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', undefined)
    expect(useRecorderStore.getState().notice).toBe('The recording could not be started.')
  })
})

describe('startFailureNotice names the source that failed (ESCSUITE-341)', () => {
  // The real shape `core/permissions.ts` throws: the request's own wrapper,
  // tagged with its source, carrying the browser's DOMException as `cause`.
  const failure = (source: CaptureSource, name: string) =>
    new CaptureRequestError(source, `${source} failed`, {
      cause: new DOMException('browser said no', name),
    })

  const expected: Record<CaptureSource, Record<'refused' | 'unavailable' | 'failed', string>> = {
    screen: {
      refused:
        'The screen was not shared (the picker was cancelled or screen sharing is blocked) — nothing was recorded.',
      unavailable:
        'The screen could not be captured (none is available, or the system blocked it) — nothing was recorded.',
      failed: 'The screen could not be captured — nothing was recorded.',
    },
    webcam: {
      refused:
        'The camera could not be opened (permission refused or blocked in site settings) — nothing was recorded.',
      unavailable:
        'The camera could not be opened (not found, or in use by another app) — nothing was recorded.',
      failed: 'The camera could not be opened — nothing was recorded.',
    },
    microphone: {
      refused:
        'The microphone could not be opened (permission refused or blocked in site settings) — nothing was recorded.',
      unavailable:
        'The microphone could not be opened (not found, or in use by another app) — nothing was recorded.',
      failed: 'The microphone could not be opened — nothing was recorded.',
    },
  }

  const cases: Array<[string, 'refused' | 'unavailable' | 'failed']> = [
    ['NotAllowedError', 'refused'],
    ['NotFoundError', 'unavailable'],
    ['NotReadableError', 'unavailable'],
    ['OverconstrainedError', 'unavailable'],
    ['AbortError', 'failed'],
  ]

  for (const source of ['screen', 'webcam', 'microphone'] as const) {
    it.each(cases)(`${source} × %s → the ${source} sentence for "%s"`, (name, reason) => {
      expect(startFailureNotice(failure(source, name))).toBe(expected[source][reason])
    })
  }

  it('says the browser blocked the share when it never asked (ESCSUITE-737)', () => {
    const error = new CaptureRequestError('screen', 'screen failed', {
      cause: new DOMException('Permission denied', 'NotAllowedError'),
      withoutAsking: true,
    })
    expect(startFailureNotice(error)).toBe(
      "The browser blocked screen sharing without asking. Your organisation's browser settings may turn recording off — nothing was recorded."
    )
  })

  it('names the source even when the rejection carried no DOMException at all', () => {
    const error = new CaptureRequestError('webcam', 'webcam failed', { cause: 'not-an-error' })
    expect(startFailureNotice(error)).toBe(expected.webcam.failed)
  })

  it('keeps the unnamed sentences for a failure no capture request tagged', () => {
    const refused = new Error('Permission denied', {
      cause: new DOMException('Permission denied', 'NotAllowedError'),
    })
    expect(startFailureNotice(refused)).toBe('The browser refused the capture — nothing was recorded.')
    expect(startFailureNotice(new Error('recorder setup failed'))).toBe(
      'The recording could not be started.'
    )
  })

  it('names the audio when the AudioContext never started (ESCSUITE-390)', () => {
    expect(startFailureNotice(new AudioOutputUnavailableError())).toBe(
      'Audio could not be started (no working sound output device was found) — nothing was recorded.'
    )
  })

  it('names the picture when no video element would play it (ESCSUITE-398)', () => {
    expect(startFailureNotice(new FrameCaptureUnavailableError())).toBe(
      'The picture could not be read for recording (the browser never started playing it) — nothing was recorded. Try again, or use Chrome or Edge.'
    )
  })

  // A webcam-only take: with no screen in it, a camera that cannot be opened
  // still costs the take (ESCSUITE-342 degrades only a take with a screen).
  it('raises the camera sentence through the start path, and nothing is recorded', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0, screenEnabled: false, webcamEnabled: true })
    harness.acquireStreams.mockRejectedValue(failure('webcam', 'NotReadableError'))

    await startTake(result)

    expect(consoleError).toHaveBeenCalled()
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().notice).toBe(expected.webcam.unavailable)
  })
})

describe('useRecordingController notices', () => {
  it('reports a save that failed instead of returning to idle as if it had worked', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { recorder } = await startLiveTake()
    // Set after the mount: startLiveTake builds the harness this reaches for.
    harness.saveRecording.mockRejectedValue(new Error('QuotaExceededError'))

    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob) })

    expect(consoleError).toHaveBeenCalledWith('Failed to save recording:', expect.any(Error))
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().notice).toBe(
      'The recording could not be saved — it is not in your library.'
    )
  })

  it('clears the standing notice when the next take starts', async () => {
    useRecorderStore.getState().setNotice('something went wrong last time')
    const { result } = mountController({ countdownSeconds: 0 })

    await startTake(result)

    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('puts the System meter back before it can be seen again', async () => {
    useRecorderStore.getState().setSystemAudioShared(false)
    // System audio off, so nothing recomputes the flag after acquisition: the
    // reset at the start of the take is the only thing that can clear it.
    const { result } = mountController({ countdownSeconds: 0 })

    await startTake(result)

    expect(useRecorderStore.getState().systemAudioShared).toBe(true)
  })

  // ESCSUITE-184. `acquireStreams` no longer throws away a granted screen
  // capture over a refused microphone, so the take starts — and the one thing
  // the user cannot otherwise tell is whether their recording has sound in it.
  it('says the microphone was refused, and records the take anyway', async () => {
    const { result } = mountController(
      { microphoneEnabled: true, countdownSeconds: 0 },
      { mic: null, micUnavailable: true }
    )

    await startTake(result)

    expect(state()).toBe('recording')
    expect(useRecorderStore.getState().notice).toBe(
      'The microphone could not be opened — recording without it.'
    )
  })

  // There is exactly one notice channel, so when a take misses the share
  // dialog's system-audio tick box *and* has its microphone refused, one of
  // the two sentences has to win. The microphone does: the system-audio hint
  // is a nudge about a box to tick next time, and the greyed System meter
  // carries its own weaker wording for the rest of the take, while a refused
  // microphone is a source the user asked for that is gone from a recording
  // which — new since ESCSUITE-184 — went ahead regardless.
  it('lets the microphone refusal win the channel over the system-audio hint', async () => {
    const { result } = mountController(
      { microphoneEnabled: true, systemAudioEnabled: true, countdownSeconds: 0 },
      { mic: null, micUnavailable: true }
    )

    await startTake(result)

    expect(useRecorderStore.getState().systemAudioShared).toBe(false)
    expect(useRecorderStore.getState().notice).toBe(
      'The microphone could not be opened — recording without it.'
    )
  })

  // ESCSUITE-511: a remembered device that is gone falls back to the default,
  // and the take says so — but only while nothing that names a source missing
  // from the recording has the channel.
  it.each([
    ['microphone', ['microphone'], 'The chosen microphone is not connected — recording with the default microphone.'],
    ['camera', ['webcam'], 'The chosen camera is not connected — recording with the default camera.'],
    [
      'camera and microphone',
      ['webcam', 'microphone'],
      'The chosen camera and microphone are not connected — recording with the defaults.',
    ],
  ] as const)('says the chosen %s was not connected and the default was used', async (_label, kinds, sentence) => {
    const { result } = mountController(
      { microphoneEnabled: true, countdownSeconds: 0 },
      { mic: micStreamWithTrack(), defaultedDevices: [...kinds] }
    )

    await startTake(result)

    expect(state()).toBe('recording')
    expect(useRecorderStore.getState().notice).toBe(sentence)
  })

  it('lets a lost microphone win the channel over a defaulted camera', async () => {
    const { result } = mountController(
      { microphoneEnabled: true, countdownSeconds: 0 },
      { mic: null, micUnavailable: true, defaultedDevices: ['webcam'] }
    )

    await startTake(result)

    expect(useRecorderStore.getState().notice).toBe(
      'The microphone could not be opened — recording without it.'
    )
  })

  it('says nothing about the microphone when the prompt was answered', async () => {
    const { result } = mountController(
      { microphoneEnabled: true, countdownSeconds: 0 },
      { mic: micStreamWithTrack() }
    )

    await startTake(result)

    expect(useRecorderStore.getState().notice).toBeNull()
  })
})

// ESCSUITE-342 (owner decision A1). A camera that cannot be opened no longer
// throws away the screen share the user just granted: `acquireStreams` hands
// back the screen with `webcam: null` and the camera's error, and the take
// goes ahead as a screen take — no compositor, no empty overlay box — with a
// notice that says the camera is not in this recording.
describe('useRecordingController a camera that could not be opened (ESCSUITE-342)', () => {
  const cameraError = (name: string) =>
    new CaptureRequestError('webcam', 'webcam failed', { cause: new DOMException('no', name) })

  it('records the screen without the camera, and says the camera is not in the recording', async () => {
    const screen = screenStream()
    const { result } = mountController(
      { screenEnabled: true, webcamEnabled: true, countdownSeconds: 0 },
      { screen, webcam: null, webcamError: cameraError('NotAllowedError') }
    )

    await startTake(result)

    expect(state()).toBe('recording')
    expect(useRecorderStore.getState().notice).toBe(
      'The camera could not be opened (permission refused or blocked in site settings) — recording the screen without it: the camera is not in this recording.'
    )
    // A screen take, not a picture-in-picture one with an empty overlay.
    expect(harness.deps.compositorRef.current).toBeNull()
    expect(harness.setIsPiPActive).not.toHaveBeenCalledWith(true)
    expect(harness.setPreviewStream).toHaveBeenCalledWith(screen)
    expect(recorderFactory.createRecorder).toHaveBeenCalledWith(expect.any(Object), false, true, false, expect.any(Object))
    expect(recorderFactory.last().initializeCalls[0].screen).toBe(screen)
  })

  it.each([
    ['NotFoundError', 'The camera could not be opened (not found, or in use by another app) — recording the screen without it: the camera is not in this recording.'],
    ['AbortError', 'The camera could not be opened — recording the screen without it: the camera is not in this recording.'],
  ])('names why the camera could not be opened (%s)', async (name, notice) => {
    const { result } = mountController(
      { screenEnabled: true, webcamEnabled: true, countdownSeconds: 0 },
      { webcamError: cameraError(name) }
    )

    await startTake(result)

    expect(useRecorderStore.getState().notice).toBe(notice)
  })

  it('stores a screen take, with no separate camera track it cannot have', async () => {
    const { result } = mountController(
      { screenEnabled: true, webcamEnabled: true, separateTracks: true, countdownSeconds: 0 },
      { webcamError: cameraError('NotReadableError') }
    )

    await startTake(result)

    expect(recorderFactory.createRecorder).toHaveBeenCalledWith(expect.any(Object), false, true, false, expect.any(Object))
    const recorder = recorderFactory.last()
    await act(async () => { await result.current.handleStopRecording() })
    const [, , , captured] = harness.saveRecording.mock.calls[0] as [Blob, number, unknown, CapturedTake]
    expect(captured).toMatchObject({ separateTracks: false, webcamEnabled: false })
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(useRecorderStore.getState().notice).not.toBe(
      'A separate track could not be saved — the screen recording was kept.'
    )
  })

  it('says the camera and microphone are both missing when both were lost', async () => {
    const { result } = mountController(
      { screenEnabled: true, webcamEnabled: true, microphoneEnabled: true, countdownSeconds: 0 },
      { mic: null, micUnavailable: true, webcamError: cameraError('NotFoundError') }
    )

    await startTake(result)

    expect(state()).toBe('recording')
    expect(useRecorderStore.getState().notice).toBe(
      'The camera and the microphone could not be opened — recording the screen without them: neither is in this recording.'
    )
  })
})

describe('useRecordingController system audio', () => {
  it('warns, and greys the meter, when the display capture carried no audio track', async () => {
    const { result } = mountController({ systemAudioEnabled: true, countdownSeconds: 0 })

    await startTake(result)

    expect(state()).toBe('recording')
    expect(useRecorderStore.getState().systemAudioShared).toBe(false)
    expect(useRecorderStore.getState().notice).toBe(
      "System audio was not shared — tick 'Share system audio' in the browser dialog."
    )
  })

  it('says nothing when the audio track did arrive', async () => {
    const { result } = mountController(
      { systemAudioEnabled: true, countdownSeconds: 0 },
      { screen: screenStreamWithAudio() }
    )

    await startTake(result)

    expect(useRecorderStore.getState().systemAudioShared).toBe(true)
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('does not blame the share dialog when there was no display capture at all', async () => {
    const { result } = mountController(
      { screenEnabled: false, webcamEnabled: true, systemAudioEnabled: true, countdownSeconds: 0 },
      { screen: null, webcam: webcamStream() }
    )

    await startTake(result)

    expect(useRecorderStore.getState().systemAudioShared).toBe(false)
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('leaves the meter live for a take with system audio switched off', async () => {
    const { result } = mountController({ countdownSeconds: 0 })

    await startTake(result)

    expect(useRecorderStore.getState().systemAudioShared).toBe(true)
  })
})

describe('useRecordingController starting a take', () => {
  it('acquires, previews and initializes a screen-only take, then starts it', async () => {
    const { result } = mountController({ countdownSeconds: 0 })

    await startTake(result)

    expect(harness.acquireStreams).toHaveBeenCalledTimes(1)
    expect(useRecorderStore.getState().screenStream).toBe(harness.streams.screen)
    expect(harness.setPreviewStream).toHaveBeenCalledWith(harness.streams.screen)
    expect(harness.setIsPiPActive).not.toHaveBeenCalled()
    expect(recorderFactory.createRecorder).toHaveBeenCalledWith(expect.any(Object), false, true, false, expect.any(Object))
    expect(recorderFactory.last().start).toHaveBeenCalledTimes(1)
    expect(state()).toBe('recording')
    expect(analyticsModule.track).toHaveBeenCalledWith('Recording Started', undefined)
    expect(harness.deps.recorderTypeRef.current).toBe('mediarecorder')
  })

  it('previews a webcam-only take from the webcam stream', async () => {
    const webcam = webcamStream()
    const { result } = mountController({ screenEnabled: false, webcamEnabled: true, countdownSeconds: 0 }, { screen: null, webcam })

    await startTake(result)

    expect(harness.setPreviewStream).toHaveBeenCalledWith(webcam)
    expect(recorderFactory.last().initializeCalls[0]).toMatchObject({ screen: null, webcam })
  })

  it('records an audio-only take through the MediaRecorder path', async () => {
    // Both video sources off is a shape SourceToggles allows. The WebCodecs
    // recorder has no video track to encode and would throw, so the factory
    // must be told there is no video source and hand back a MediaRecorder.
    const mic = createStreamDouble([createTrackDouble('audio', { id: 'mic-audio' })])
    const { result } = mountController(
      { screenEnabled: false, webcamEnabled: false, microphoneEnabled: true, countdownSeconds: 0 },
      { screen: null, webcam: null, mic }
    )
    recorderFactory.recorderType = 'webcodecs'

    await startTake(result)

    expect(recorderFactory.createRecorder).toHaveBeenCalledWith(expect.any(Object), false, false, false, expect.any(Object))
    expect(recorderFactory.last().hasVideoSource).toBe(false)
    // The label useRecordingSave keys the WebM metadata repair off: a
    // MediaRecorder take needs it even on a WebCodecs-capable machine.
    expect(harness.deps.recorderTypeRef.current).toBe('mediarecorder')
    expect(recorderFactory.last().initializeCalls[0]).toMatchObject({ screen: null, webcam: null, mic })
    expect(harness.setPreviewStream).not.toHaveBeenCalled()
    expect(state()).toBe('recording')
  })

  it('holds the microphone stream in the ref the release path reads', async () => {
    const mic = createStreamDouble([createTrackDouble('audio', { id: 'mic-audio' })])
    const { result } = mountController({ countdownSeconds: 0 }, { mic })

    await startTake(result)

    expect(harness.deps.micStreamRef.current).toBe(mic)
  })

  it('disposes the recorder when the take fails to initialize', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    // A take with every source switched off reaches the MediaRecorder path,
    // which builds its AudioContext before discovering it has no tracks. The
    // failed attempt has to hand that back like any other exit.
    recorderFactory.nextInitializeError = new Error('No tracks available for recording')

    await startTake(result)

    expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', expect.any(Error))
    expect(recorderFactory.last().dispose).toHaveBeenCalledTimes(1)
    expect(state()).toBe('idle')
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
  })

  it('reports a refused capture and goes back to idle', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    harness.acquireStreams.mockRejectedValue(new Error('Permission denied'))

    await startTake(result)

    expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', expect.any(Error))
    expect(state()).toBe('idle')
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    expect(recorderFactory.createRecorder).not.toHaveBeenCalled()
  })

  it('takes a fresh start after one that failed', async () => {
    // A failure is not a latch either. The attempt's gate is dropped in the
    // `finally`, which the failing path runs through as well, so the click that
    // answers the notice is a take and not a no-op.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 3 })
    harness.acquireStreams.mockRejectedValueOnce(new Error('Camera in use'))

    await startTake(result)
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().notice).not.toBeNull()
    expect(recorderFactory.recorders).toHaveLength(0)

    await startTake(result)

    expect(recorderFactory.recorders).toHaveLength(1)
    expect(state()).toBe('countdown')
    // ...and the next take clears what the last one had to report.
    expect(useRecorderStore.getState().notice).toBeNull()
    expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', expect.any(Error))
  })
})

describe('useRecordingController countdown', () => {
  it('counts down one second at a time and starts the recorder at zero', async () => {
    const { result } = mountController({ countdownSeconds: 3 })

    await startTake(result)

    expect(state()).toBe('countdown')
    expect(useRecorderStore.getState().countdownValue).toBe(3)

    act(() => { vi.advanceTimersByTime(1000) })
    expect(useRecorderStore.getState().countdownValue).toBe(2)

    act(() => { vi.advanceTimersByTime(1000) })
    expect(useRecorderStore.getState().countdownValue).toBe(1)
    expect(recorderFactory.last().start).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(1000) })
    expect(recorderFactory.last().start).toHaveBeenCalledTimes(1)
    expect(state()).toBe('recording')
  })

  it('drops the countdown and releases the capture when it is cancelled', async () => {
    const { result } = mountController({ countdownSeconds: 3 })
    await startTake(result)
    const recorder = recorderFactory.last()

    act(() => { result.current.cancelCountdown() })

    expect(state()).toBe('idle')
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    // The recorder is already initialize()d by the time the countdown starts —
    // AudioContext, level monitor and, on the fallback path, a <video>. Esc has
    // to hand all of that back, or six cancelled takes exhaust the AudioContexts.
    expect(recorder.dispose).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    act(() => { vi.advanceTimersByTime(5000) })
    expect(recorderFactory.last().start).not.toHaveBeenCalled()
  })

  it('abandons the countdown when the capture dies before the take starts', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 3 })
    await startTake(result)
    const recorder = recorderFactory.last()

    // The user stops sharing while the countdown is on screen. The recorder
    // reports it on the only channel it has — onError.
    act(() => { recorder.failWith(new Error('Capture ended before recording started')) })

    expect(consoleError).toHaveBeenCalledWith('Recording error:', expect.any(Error))
    expect(state()).toBe('idle')
    expect(recorder.dispose).toHaveBeenCalledTimes(1)
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    // The ticker must be gone too, or it reaches zero and starts a take with
    // no source behind it.
    expect(vi.getTimerCount()).toBe(0)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(recorder.start).not.toHaveBeenCalled()
  })

  it('is a no-op when there is no countdown to cancel', () => {
    const { result } = mountController({ countdownSeconds: 0 })

    act(() => { result.current.cancelCountdown() })

    expect(state()).toBe('idle')
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
  })
})

// ESCSUITE-701. The countdown starts the recorder from a timer, after
// handleStartRecording's own try has ended. A start that threw there was
// nobody's: the last number stayed up over a live capture, with the recorder
// never disposed. Both ways in have to end the same.
describe('useRecordingController a recorder whose start() throws (ESCSUITE-701)', () => {
  function refuseNextStart(report?: (recorder: ReturnType<typeof recorderFactory.last>) => void): void {
    const recorder = recorderFactory.last()
    recorder.start.mockImplementationOnce(() => {
      report?.(recorder)
      throw new DOMException('no', 'NotSupportedError')
    })
  }

  /** Start a take and stop just short of the recorder's own start(). */
  async function toTheBrink(countdownSeconds: number) {
    const view = mountController({ countdownSeconds })
    const release = parkedInitialize()
    let started!: Promise<void>
    act(() => { started = view.result.current.handleStartRecording() })
    await vi.waitFor(() => expect(recorderFactory.recorders).toHaveLength(1))
    const go = async () => {
      await act(async () => { release(); await started })
      act(() => { vi.advanceTimersByTime(countdownSeconds * 1000) })
    }
    return { ...view, go }
  }

  it.each([['with no countdown', 0], ['after a countdown', 3]])(
    'gives everything back %s, and the next take records',
    async (_name, countdownSeconds) => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { result, go } = await toTheBrink(countdownSeconds)
      refuseNextStart()
      useRecorderStore.getState().setAudioLevels({ microphone: 0.5, system: 0.5 })
      await go()

      const failed = recorderFactory.last()
      expect(failed.start).toHaveBeenCalledTimes(1)
      expect(failed.dispose).toHaveBeenCalledTimes(1)
      expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
      expect(takeStoreFactory.last().discard).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      expect(state()).toBe('idle')
      expect(useRecorderStore.getState().audioLevels).toEqual({ microphone: 0, system: 0 })
      expect(useRecorderStore.getState().notice).toBe('The recording could not be started.')
      expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', expect.any(DOMException))

      await startTake(result)
      act(() => { vi.advanceTimersByTime(countdownSeconds * 1000) })
      expect(recorderFactory.last()).not.toBe(failed)
      expect(state()).toBe('recording')
      expect(useRecorderStore.getState().notice).toBeNull()
    }
  )

  it('cleans up once when the recorder reports the failure before throwing it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { go } = await toTheBrink(3)
    refuseNextStart((recorder) => recorder.failWith(new Error('encoder died')))
    await go()

    expect(recorderFactory.last().dispose).toHaveBeenCalledTimes(1)
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    expect(state()).toBe('idle')
  })
})

describe('useRecordingController running a take', () => {
  it('ticks the elapsed time from the recorder every tenth of a second', async () => {
    const { recorder } = await startLiveTake()

    recorder.duration = 1.2
    act(() => { vi.advanceTimersByTime(100) })
    expect(useRecorderStore.getState().currentDuration).toBe(1.2)

    recorder.duration = 62
    act(() => { vi.advanceTimersByTime(100) })
    expect(useRecorderStore.getState().currentDuration).toBe(62)
  })

  it('pauses and resumes through the recorder', async () => {
    const { result, recorder } = await startLiveTake()

    act(() => { result.current.handlePauseRecording() })
    expect(recorder.pause).toHaveBeenCalledTimes(1)
    expect(state()).toBe('paused')

    act(() => { result.current.handleResumeRecording() })
    expect(recorder.resume).toHaveBeenCalledTimes(1)
    expect(state()).toBe('recording')
  })

  it('does nothing on pause, resume or stop when no recorder was ever made', async () => {
    const { result } = mountController({ countdownSeconds: 0 })

    act(() => {
      result.current.handlePauseRecording()
      result.current.handleResumeRecording()
    })
    await act(async () => { await result.current.handleStopRecording() })

    expect(recorderFactory.recorders).toHaveLength(0)
    expect(state()).toBe('idle')
  })

  it('stops the elapsed-time ticker when the recorder stops on its own', async () => {
    const { recorder } = await startLiveTake()
    recorder.duration = 9
    act(() => { vi.advanceTimersByTime(100) })
    expect(vi.getTimerCount()).toBe(1)

    // The capture died and the recorder finished the take itself — nobody went
    // through handleStopRecording, so nothing else clears the ticker.
    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob) })

    // The MediaRecorder path calls onStop with the blob alone, so the save gets
    // no companion argument at all — which it reads as a single-part take.
    expect(harness.saveRecording).toHaveBeenCalledWith(recorder.stopBlob, 9, undefined, {
      micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS,
    }, undefined, takeStoreFactory.last().journal.takeId)
    expect(useRecorderStore.getState().currentDuration).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('feeds the audio meters straight through to the store', async () => {
    const { recorder } = await startLiveTake()

    act(() => { recorder.emitAudioLevels({ microphone: 0.4, system: 0 }) })

    expect(useRecorderStore.getState().audioLevels).toEqual({ microphone: 0.4, system: 0 })
  })

  it('surfaces a recorder failure and releases the capture', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { recorder } = await startLiveTake()

    act(() => { recorder.failWith(new Error('encoder died')) })

    expect(consoleError).toHaveBeenCalledWith('Recording error:', expect.any(Error))
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().currentDuration).toBe(0)
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
  })
})

describe('useRecordingController stopping a take', () => {
  async function startLiveTake(preview?: HTMLVideoElement) {
    const view = mountController({ countdownSeconds: 0 })
    harness.deps.previewRef.current = preview ?? null
    await startTake(view.result)
    return { ...view, recorder: recorderFactory.last() }
  }

  function holdThumbnail() {
    let release!: BlobCallback
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementationOnce(callback => { release = callback })
    return { encode, finish: () => release(new Blob(['old frame'], { type: 'image/jpeg' })) }
  }

  it('keeps a restarted take live when the cancelled take’s thumbnail arrives (ESCSUITE-692)', async () => {
    const { result, recorder } = await startLiveTake(previewWithFrames())
    const held = holdThumbnail()
    const firstStop = result.current.handleStopRecording()
    act(() => { result.current.handleCancelRecording() })

    const screen = screenStream()
    harness.acquireStreams.mockResolvedValueOnce({ ...harness.streams, screen })
    await startTake(result)
    const next = recorderFactory.last()
    expect(next).not.toBe(recorder)
    expect(next.initializeCalls[0].screen).toBe(screen)
    next.duration = 7
    await act(async () => { held.finish(); await firstStop })
    act(() => { vi.advanceTimersByTime(100) })

    expect(next.stop).not.toHaveBeenCalled()
    expect(recorder.stop).not.toHaveBeenCalled()
    expect(harness.deps.capturedThumbnailRef.current).toBeNull()
    expect(harness.setPreviewStream).toHaveBeenLastCalledWith(screen)
    expect(harness.saveRecording).not.toHaveBeenCalled()
    expect(useRecorderStore.getState()).toMatchObject({ state: 'recording', currentDuration: 7 })
    expect(useRecorderStore.getState().screenStream).toBe(screen)

    await act(async () => { await result.current.handleStopRecording() })
    expect(next.stop).toHaveBeenCalledTimes(1)
    expect(harness.saveRecording).toHaveBeenCalledTimes(1)
    const [blob, duration, parts, captured] = harness.saveRecording.mock.calls[0]
    expect(blob).toBe(next.stopBlob)
    expect(duration).toBe(7)
    expect(parts).toBeNull()
    expect(captured).toEqual({ micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS })
    expect(harness.deps.capturedThumbnailRef.current).toBeInstanceOf(Blob)
  })

  it('takes a single frame and saves once for overlapping Stop requests (ESCSUITE-692)', async () => {
    const { result, recorder } = await startLiveTake(previewWithFrames())
    const held = holdThumbnail()
    await act(async () => {
      const first = result.current.handleStopRecording()
      const second = result.current.handleStopRecording()
      held.finish()
      await Promise.all([first, second])
    })
    expect(held.encode).toHaveBeenCalledTimes(1)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(harness.saveRecording).toHaveBeenCalledTimes(1)
  })

  it('drops the held frame if the screen unmounts (ESCSUITE-692)', async () => {
    const { result, recorder, unmount } = await startLiveTake(previewWithFrames())
    const held = holdThumbnail()
    const stop = result.current.handleStopRecording()
    unmount()
    held.finish()
    await stop
    expect(harness.deps.capturedThumbnailRef.current).toBeNull()
    expect(recorder.stop).not.toHaveBeenCalled()
    expect(harness.saveRecording).not.toHaveBeenCalled()
  })

  it('drops a frame when capture already ended on its own (ESCSUITE-692)', async () => {
    const { result, recorder } = await startLiveTake(previewWithFrames())
    const held = holdThumbnail()
    const stop = result.current.handleStopRecording()
    vi.spyOn(recorder, 'isRecording').mockReturnValue(false)
    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob) })
    await act(async () => { held.finish(); await stop })
    expect(recorder.stop).not.toHaveBeenCalled()
    expect(harness.deps.capturedThumbnailRef.current).toBeNull()
    expect(harness.saveRecording).toHaveBeenCalledTimes(1)
  })

  it('grabs a thumbnail off the live preview, stops, saves and returns to idle', async () => {
    const { result, recorder } = await startLiveTake(previewWithFrames())
    recorder.duration = 8

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.deps.capturedThumbnailRef.current).toBeInstanceOf(Blob)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(analyticsModule.track).toHaveBeenCalledWith('Recording Completed', { duration: 8 })
    expect(harness.saveRecording).toHaveBeenCalledWith(recorder.stopBlob, 8, null, {
      micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS,
    }, undefined, takeStoreFactory.last().journal.takeId)
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    expect(useRecorderStore.getState().currentDuration).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    expect(state()).toBe('idle')
  })

  it('grabs the thumbnail off the compositor canvas when one is running', async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1280
    canvas.height = 720
    const { result, recorder } = await startLiveTake(previewWithFrames())
    harness.deps.compositorRef.current = { getCanvas: () => canvas } as unknown as Compositor
    recorder.duration = 5

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.deps.capturedThumbnailRef.current).toBeInstanceOf(Blob)
  })

  it('falls back to the file when the compositor has drawn nothing yet', async () => {
    const blank = document.createElement('canvas')
    blank.width = 0
    const { result, recorder } = await startLiveTake()
    harness.deps.compositorRef.current = { getCanvas: () => blank } as unknown as Compositor
    recorder.duration = 5

    await act(async () => { await result.current.handleStopRecording() })

    // No preview element either, so there is nothing to grab: the save decodes
    // its own thumbnail from the blob instead.
    expect(harness.deps.capturedThumbnailRef.current).toBeNull()
  })

  it('falls through to the preview element when the compositor frame cannot be drawn', async () => {
    // A tainted compositor canvas throws on drawImage; the video element is
    // the fallback, and it still has frames.
    const tainted = document.createElement('canvas')
    tainted.width = 1280
    const realGetContext = HTMLCanvasElement.prototype.getContext
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
      ...args: unknown[]
    ) {
      const ctx = (realGetContext as (...a: unknown[]) => unknown).apply(this, args) as CanvasRenderingContext2D | null
      if (!ctx) return ctx
      return new Proxy(ctx, {
        get(target, property, receiver) {
          if (property === 'drawImage') {
            return (source: CanvasImageSource, ...rest: number[]) => {
              if (source instanceof HTMLCanvasElement) throw new Error('SecurityError: tainted canvas')
              return target.drawImage(source, ...(rest as [number, number, number, number]))
            }
          }
          return Reflect.get(target, property, receiver)
        },
      })
    } as unknown as typeof HTMLCanvasElement.prototype.getContext)

    const { result } = await startLiveTake(previewWithFrames())
    harness.deps.compositorRef.current = { getCanvas: () => tainted } as unknown as Compositor

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.deps.capturedThumbnailRef.current).toBeInstanceOf(Blob)
  })

  it('captures nothing when the preview never produced a frame', async () => {
    const blank = document.createElement('video')
    Object.defineProperty(blank, 'videoWidth', { value: 0, configurable: true })
    const { result } = await startLiveTake(blank)

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.deps.capturedThumbnailRef.current).toBeNull()
  })

  it('captures nothing when the frame cannot be drawn', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const { result } = await startLiveTake(previewWithFrames())

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.deps.capturedThumbnailRef.current).toBeNull()
  })

  it('falls back to the ticked duration when the recorder has forgotten it', async () => {
    const { result, recorder } = await startLiveTake()
    recorder.duration = 42
    act(() => { vi.advanceTimersByTime(100) })
    recorder.duration = 0

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.saveRecording).toHaveBeenCalledWith(recorder.stopBlob, 42, null, {
      micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS,
    }, undefined, takeStoreFactory.last().journal.takeId)
  })

  it('reports a save that failed and still returns to idle', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result, recorder } = await startLiveTake()
    recorder.duration = 4
    harness.saveRecording.mockRejectedValue(new Error('quota exceeded'))

    await act(async () => { await result.current.handleStopRecording() })

    expect(consoleError).toHaveBeenCalledWith('Failed to save recording:', expect.any(Error))
    expect(state()).toBe('idle')
  })
})

// ESCSUITE-114. Neither recorder's monitor ever emits a zero on its own (a
// take with nothing to measure sends one hard-coded {0, 0} at start and then
// stops, and a take that IS measuring something just keeps emitting whatever
// it last read) — so without a write here, the store keeps a finished take's
// last level forever, and the next take's meter — SourceToggles' `showMeters`
// gate makes it visible for 'countdown', 'recording' and 'paused' — opens on
// a stale, frozen bar instead of a silent one.
describe('useRecordingController audio levels', () => {
  function levels(): { microphone: number; system: number } {
    return useRecorderStore.getState().audioLevels
  }

  it('reports the levels the recorder emits while the take is live', async () => {
    const { recorder } = await startLiveTake()

    act(() => { recorder.emitAudioLevels({ microphone: 0.6, system: 0.2 }) })

    expect(levels()).toEqual({ microphone: 0.6, system: 0.2 })
  })

  it('zeroes the levels once the take stops, whether the stop was asked for or the recorder finished on its own', async () => {
    const { result, recorder } = await startLiveTake()
    act(() => { recorder.emitAudioLevels({ microphone: 0.6, system: 0.2 }) })
    expect(levels()).toEqual({ microphone: 0.6, system: 0.2 })

    await act(async () => { await result.current.handleStopRecording() })

    expect(levels()).toEqual({ microphone: 0, system: 0 })
  })

  it('zeroes the levels for a stop the recorder fires on its own, not through handleStopRecording', async () => {
    // The video track ending mid-take is exactly this: the recorder calls its
    // own stop() and fires onStop without anyone having gone through
    // handleStopRecording, so a write placed there alone would miss it.
    const { recorder } = await startLiveTake()
    act(() => { recorder.emitAudioLevels({ microphone: 0.6, system: 0.2 }) })

    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob) })

    expect(levels()).toEqual({ microphone: 0, system: 0 })
  })

  it('leaves nothing stale for the next take to show the moment its countdown opens', async () => {
    const { result, recorder } = await startLiveTake()
    act(() => { recorder.emitAudioLevels({ microphone: 0.9, system: 0.7 }) })
    await act(async () => { await result.current.handleStopRecording() })
    expect(levels()).toEqual({ microphone: 0, system: 0 })

    // Start the next take with a countdown this time. `'preparing'` is not
    // the state that would show a stale bar — `showMeters` (App.tsx) is false
    // there — `'countdown'` is: the recorder is already initialize()d, its
    // monitor already running, and the meter already visible, all before the
    // countdown's own first reading arrives.
    harness.deps.config.countdownSeconds = 3
    await startTake(result)

    expect(state()).toBe('countdown')
    expect(levels()).toEqual({ microphone: 0, system: 0 })
  })

  // `dispose()` — what both cancel paths and the unmount teardown call
  // instead of `stop()` — cancels the monitor's rAF loop without emitting,
  // so `onStop` never fires for a cancelled take and a write placed only
  // there would never run. Cancel raises `cancelledRef` and disposes the
  // recorder synchronously, so there is no `onStop` to observe here either;
  // each of these mirrors the *other* two paths' own "throws the take away,
  // disposes the recorder" tests, adding only the levels assertion.
  it('zeroes the levels when a live take is cancelled', async () => {
    const { result, recorder } = await startLiveTake()
    act(() => { recorder.emitAudioLevels({ microphone: 0.5, system: 0.4 }) })
    expect(levels()).toEqual({ microphone: 0.5, system: 0.4 })

    act(() => { result.current.handleCancelRecording() })

    expect(levels()).toEqual({ microphone: 0, system: 0 })
  })

  it('zeroes the levels when a countdown is cancelled', async () => {
    const { result } = mountController({ countdownSeconds: 3 })
    await startTake(result)
    const recorder = recorderFactory.last()
    act(() => { recorder.emitAudioLevels({ microphone: 0.5, system: 0.4 }) })
    expect(levels()).toEqual({ microphone: 0.5, system: 0.4 })

    act(() => { result.current.cancelCountdown() })

    expect(levels()).toEqual({ microphone: 0, system: 0 })
  })
})

describe('useRecordingController cancelling a take', () => {
  it('throws the take away, disposes the recorder and stops the ticker', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    await startTake(result)
    const recorder = recorderFactory.last()
    recorder.duration = 12
    act(() => { vi.advanceTimersByTime(100) })

    act(() => { result.current.handleCancelRecording() })

    expect(recorder.dispose).toHaveBeenCalledTimes(1)
    expect(recorder.stop).not.toHaveBeenCalled()
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().currentDuration).toBe(0)
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('drops a chunk that arrives after the take was thrown away', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    await startTake(result)
    const recorder = recorderFactory.last()

    act(() => { result.current.handleCancelRecording() })

    // A recorder that had already flushed its last chunk calls back after
    // dispose(). Nothing may be saved.
    await act(async () => {
      recorder.callbacks.onStop?.(recorder.stopBlob)
    })

    expect(harness.saveRecording).not.toHaveBeenCalled()
    expect(state()).toBe('idle')
  })
})

// ESCSUITE-702. onError cleared the countdown but not the running clock or the
// meters. The next take's onStart then overwrote the only handle to the old
// interval, so it ran for the rest of the session: two clocks during that take
// and one left after it.
describe('useRecordingController the clock and the meters after a failed take (ESCSUITE-702)', () => {
  function expectNothingLeft(): void {
    expect(vi.getTimerCount()).toBe(0)
    const { audioLevels, currentDuration, countdownValue } = useRecorderStore.getState()
    expect(audioLevels).toEqual({ microphone: 0, system: 0 })
    expect(currentDuration).toBe(0)
    expect(countdownValue).toBe(0)
  }

  async function runFor(recorder: ReturnType<typeof recorderFactory.last>, seconds: number): Promise<void> {
    recorder.duration = seconds
    act(() => {
      recorder.emitAudioLevels({ microphone: 0.8, system: 0.3 })
      vi.advanceTimersByTime(100)
    })
    expect(vi.getTimerCount()).toBe(1)
    expect(useRecorderStore.getState().currentDuration).toBe(seconds)
    expect(useRecorderStore.getState().audioLevels).toEqual({ microphone: 0.8, system: 0.3 })
  }

  it.each([['with no countdown', 0], ['after a countdown', 3]])(
    'leaves nothing running after two failures and a take that works, %s',
    async (_name, countdownSeconds) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { result } = mountController({ countdownSeconds })
      const record = async () => {
        await startTake(result)
        act(() => { vi.advanceTimersByTime(countdownSeconds * 1000) })
        expect(state()).toBe('recording')
        return recorderFactory.last()
      }

      for (const seconds of [4, 5]) {
        const failed = await record()
        await runFor(failed, seconds)
        act(() => { failed.failWith(new Error('encoder died')) })
        expect(state()).toBe('idle')
        expectNothingLeft()
      }

      const good = await record()
      await runFor(good, 6)
      await runFor(good, 7)
      await act(async () => { await result.current.handleStopRecording() })
      expect(harness.saveRecording).toHaveBeenCalledTimes(1)
      expect(harness.saveRecording.mock.calls[0][1]).toBe(7)
      expectNothingLeft()
    }
  )

  it('zeroes the meters and the number when the capture dies during the countdown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 3 })
    await startTake(result)
    const recorder = recorderFactory.last()
    act(() => { recorder.emitAudioLevels({ microphone: 0.5, system: 0.4 }) })

    act(() => { recorder.failWith(new Error('Capture ended before recording started')) })

    expectNothingLeft()
  })

  it('ignores a level from a take that has failed, while idle and during the next take', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result, recorder: failed } = await startLiveTake()
    act(() => { failed.failWith(new Error('encoder died')) })

    act(() => { failed.emitAudioLevels({ microphone: 0.9, system: 0.9 }) })
    expectNothingLeft()

    await startTake(result)
    act(() => { recorderFactory.last().emitAudioLevels({ microphone: 0.2, system: 0.1 }) })
    act(() => { failed.emitAudioLevels({ microphone: 0.9, system: 0.9 }) })
    expect(useRecorderStore.getState().audioLevels).toEqual({ microphone: 0.2, system: 0.1 })
  })

  it('ignores a level from a take that has stopped, while the next one is being set up', async () => {
    const { result, recorder: stopped } = await startLiveTake()
    await act(async () => { await result.current.handleStopRecording() })

    act(() => { stopped.emitAudioLevels({ microphone: 0.9, system: 0.9 }) })
    expectNothingLeft()

    await startTake(result)
    expect(useRecorderStore.getState().audioLevels).toEqual({ microphone: 0, system: 0 })
  })

  it('keeps one clock when a recorder reports its start twice', async () => {
    const { recorder } = await startLiveTake()

    act(() => { recorder.callbacks.onStart?.() })

    expect(vi.getTimerCount()).toBe(1)
  })
})

// ESCSUITE-118. The recorder's callbacks used to act on whatever the refs held
// when they fired, not on the recorder they were created for: a late onStop or
// onError from take A, arriving after A was cancelled and disposed and take B
// is already live, tore down or saved over B instead of being ignored. Each
// callback now closes over the exact instance it was built for (`me`) and
// returns early once `recorderRef.current` has moved on — see the `me` comment
// above the createRecorder call.
describe('useRecordingController callback identity (ESCSUITE-118)', () => {
  /** Cancel take A and start take B through to 'recording'. Hands back both recorders. */
  async function cancelThenStartAnother(result: { current: RecordingController }) {
    await startTake(result)
    const a = recorderFactory.last()
    act(() => { result.current.handleCancelRecording() })
    expect(a.dispose).toHaveBeenCalledTimes(1)

    await startTake(result)
    const b = recorderFactory.last()
    expect(b).not.toBe(a)
    return { a, b }
  }

  it("a late onError from a disposed recorder leaves the live take alone", async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    const { a, b } = await cancelThenStartAnother(result)
    b.duration = 7
    const stopAllStreamsCalls = harness.stopAllStreams.mock.calls.length

    act(() => { a.callbacks.onError?.(new Error('late')) })

    // The console still hears about it — that part of onError runs before the
    // identity guard — but nothing that belongs to B is touched.
    expect(consoleError).toHaveBeenCalledWith('Recording error:', expect.any(Error))
    expect(b.dispose).not.toHaveBeenCalled()
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(stopAllStreamsCalls)
    expect(state()).toBe('recording')

    act(() => { vi.advanceTimersByTime(100) })
    expect(useRecorderStore.getState().currentDuration).toBe(7)
  })

  it('a late onStop from a disposed recorder saves nothing', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    const { a, b } = await cancelThenStartAnother(result)
    const stopAllStreamsCalls = harness.stopAllStreams.mock.calls.length

    await act(async () => { a.callbacks.onStop?.(a.stopBlob, []) })

    expect(harness.saveRecording).not.toHaveBeenCalled()
    expect(state()).toBe('recording')
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(stopAllStreamsCalls)
    // B's own recorder is untouched — the late stop was A's alone.
    expect(b.stop).not.toHaveBeenCalled()
    expect(b.dispose).not.toHaveBeenCalled()
  })

  // The existing behaviour, pinned so the identity guard above cannot be
  // inverted: a recorder's own failure still tears its own take down. See
  // 'useRecordingController running a take' > 'surfaces a recorder failure and
  // releases the capture' for the fuller assertion (console, state, streams);
  // this one also checks dispose, which that test does not.
  it("a live recorder's own onError still tears it down", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { recorder } = await startLiveTake()

    act(() => { recorder.failWith(new Error('encoder died')) })

    expect(recorder.dispose).toHaveBeenCalledTimes(1)
    expect(state()).toBe('idle')
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
  })

  it('a stale onStart does not start a second ticker', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    const { a } = await cancelThenStartAnother(result)

    expect(vi.getTimerCount()).toBe(1)

    act(() => { a.callbacks.onStart?.() })

    expect(vi.getTimerCount()).toBe(1)
    expect(state()).toBe('recording')
  })

  it('a stale onPause does not pause the live take', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    const { a } = await cancelThenStartAnother(result)
    expect(state()).toBe('recording')

    act(() => { a.callbacks.onPause?.() })

    expect(state()).toBe('recording')
  })

  it('a stale onResume does not resume over the live pause', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    const { a, b } = await cancelThenStartAnother(result)

    act(() => { result.current.handlePauseRecording() })
    expect(state()).toBe('paused')
    expect(b.pause).toHaveBeenCalledTimes(1)

    act(() => { a.callbacks.onResume?.() })

    expect(state()).toBe('paused')
  })

  // ESCSUITE-118 fix round 1. The identity guard also catches a recorder whose
  // OWN onError disposed it and nulled the ref — nothing raises cancelledRef on
  // that path, so the old onStop guard alone would not have stopped this.
  // MediaRecorder can call onstop with whatever it had recorded after an
  // onerror (core/recorder.ts), so a take reported as failed used to be saved
  // anyway. Dropping it is correct: the user was already told the take failed.
  it("a recorder's own late onStop, after its own onError disposed it, saves nothing", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { recorder } = await startLiveTake()

    act(() => { recorder.failWith(new Error('encoder died')) })
    expect(state()).toBe('idle')

    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob, []) })

    expect(harness.saveRecording).not.toHaveBeenCalled()
    expect(state()).toBe('idle')
  })
})

// ESCSUITE-174. The save's *completion* had no identity of its own: `onStop`
// kicked the save off and then wrote `setState('idle')` into whatever the store
// held whenever it settled — a save takes a container repair, a metadata probe,
// a thumbnail decode and two IndexedDB writes, which on a multi-MB take and a
// slow disk is seconds. Anything that took the app out of 'saving' in that
// window (Escape used to; the handler itself still would, which is how this
// suite reaches it — no control in the UI calls it in 'saving') left Record live, and
// the finished save's own 'idle' then landed on the take started after it:
// recording, with the store saying idle — no Stop, no Cancel, and a Record
// click that would reassign `recorderRef.current` over a recorder nobody could
// ever dispose. The completion now carries the recorder it saved, the same
// `me` the six callbacks above carry.
describe('useRecordingController a save that completes (ESCSUITE-174)', () => {
  /** Hold the save open, and hand back the settle for it. */
  function heldSave(): { resolve: () => void; reject: (error: Error) => void } {
    // Assigned by the executor below, which runs synchronously on the first
    // save the take asks for.
    let settle!: { resolve: () => void; reject: (error: Error) => void }
    harness.saveRecording.mockImplementation(
      () => new Promise((resolve, reject) => {
        settle = { resolve: () => resolve({ saved: ['primary'], failed: [] }), reject }
      })
    )
    return {
      resolve: () => settle.resolve(),
      reject: (error: Error) => settle.reject(error),
    }
  }

  /** Let the save's own promise chain run out. */
  async function settleChain(): Promise<void> {
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  /**
   * Stop take A into a save that is still running, cancel out of 'saving'
   * through the handler Escape *used* to reach — the point being that the
   * clobber is a property of the completion rather than of the key — and start
   * take B. Hands back both recorders and the save's settle.
   */
  async function stopIntoHeldSaveThenStartAnother(result: { current: RecordingController }) {
    const settle = heldSave()
    await startTake(result)
    const a = recorderFactory.last()
    await act(async () => { a.callbacks.onStop?.(a.stopBlob, null) })
    expect(state()).toBe('saving')
    expect(harness.saveRecording).toHaveBeenCalledTimes(1)

    act(() => { result.current.handleCancelRecording() })
    await startTake(result)
    const b = recorderFactory.last()
    expect(b).not.toBe(a)
    expect(state()).toBe('recording')

    return { a, b, settle }
  }

  it("returns the app to idle when the take it saved is still the app's take", async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    const settle = heldSave()
    await startTake(result)
    const recorder = recorderFactory.last()

    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob, null) })
    expect(state()).toBe('saving')

    settle.resolve()
    await settleChain()

    expect(state()).toBe('idle')
  })

  it('cannot land its idle on the take started after it', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    const { settle } = await stopIntoHeldSaveThenStartAnother(result)

    settle.resolve()
    await settleChain()

    expect(state()).toBe('recording')
  })

  it('still says the save failed, but leaves the later take recording', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountController({ countdownSeconds: 0 })
    const { settle } = await stopIntoHeldSaveThenStartAnother(result)

    settle.reject(new Error('QuotaExceededError'))
    await settleChain()

    // The user's recording really is not in the library, whatever they have
    // moved on to — so the notice is said either way. Only the state write is
    // the finished take's to make.
    expect(consoleError).toHaveBeenCalledWith('Failed to save recording:', expect.any(Error))
    expect(useRecorderStore.getState().notice).toBe(
      'The recording could not be saved — it is not in your library.'
    )
    expect(state()).toBe('recording')
  })

  it('still re-reads the storage headroom — the write happened either way', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    const { settle } = await stopIntoHeldSaveThenStartAnother(result)
    expect(harness.refreshStorageSpace).not.toHaveBeenCalled()

    settle.resolve()
    await settleChain()

    expect(harness.refreshStorageSpace).toHaveBeenCalledTimes(1)
  })
})

describe('useRecordingController picture-in-picture', () => {
  let raf: RafDouble

  beforeEach(() => {
    installCanvasCaptureStreamDouble()
    raf = installRafDouble()
    // The compositor mirrors each source into a <video>; jsdom implements no
    // media playback and logs "not implemented" for every play() call.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  })

  afterEach(() => {
    raf.uninstall()
    uninstallCanvasCaptureStreamDouble()
  })

  it.each(['recording', 'paused', 'countdown'])(
    'ends the %s take when only the original display ends (ESCSUITE-690)',
    async phase => {
      const display = createTrackDouble('video')
      const { result } = mountController(
        { webcamEnabled: true, countdownSeconds: phase === 'countdown' ? 3 : 0 },
        { screen: createStreamDouble([display]), webcam: webcamStream() }
      )
      await startTake(result)
      const recorder = recorderFactory.last()
      const canvas = recorder.initializeCalls[0].screen!.getVideoTracks()[0]
      expect(canvas).not.toBe(display)
      if (phase === 'paused') act(() => result.current.handlePauseRecording())
      expect(state()).toBe(phase)

      await act(async () => {
        display.end()
        display.end()
        vi.advanceTimersByTime(4000)
      })
      expect(state()).toBe('idle')
      expect(display.listenerCount('ended')).toBe(0)
      expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
      if (phase === 'countdown') {
        expect(recorder.start).not.toHaveBeenCalled()
        expect(recorder.dispose).toHaveBeenCalledTimes(1)
        expect(harness.saveRecording).not.toHaveBeenCalled()
      } else {
        expect(recorder.stop).toHaveBeenCalledTimes(1)
        expect(harness.saveRecording).toHaveBeenCalledTimes(1)
      }
      harness.deps.compositorRef.current!.dispose()
    }
  )

  it('cancels a PiP take when sharing ends during recorder initialization (ESCSUITE-690)', async () => {
    const release = parkedInitialize()
    const display = createTrackDouble('video')
    const { result } = mountController(
      { webcamEnabled: true, countdownSeconds: 3 },
      { screen: createStreamDouble([display]), webcam: webcamStream() }
    )
    let start!: Promise<void>
    await act(async () => { start = result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    const canvas = recorder.initializeCalls[0].screen!.getVideoTracks()[0]
    expect(canvas).not.toBe(display)
    expect(state()).toBe('preparing')

    act(() => display.end())
    expect(state()).toBe('idle')
    expect(recorder.dispose).toHaveBeenCalledTimes(1)
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    expect(display.listenerCount('ended')).toBe(0)

    release()
    await act(async () => { await start })
    expect(state()).toBe('idle')
    expect(vi.getTimerCount()).toBe(0)
    expect(recorder.start).not.toHaveBeenCalled()
    expect(harness.saveRecording).not.toHaveBeenCalled()
    harness.deps.compositorRef.current!.dispose()
  })

  it('keeps the new PiP take running when a cancelled setup finally resolves (ESCSUITE-690)', async () => {
    const release = parkedInitialize()
    const { result } = mountController({ webcamEnabled: true, countdownSeconds: 0 })
    let first!: Promise<void>
    await act(async () => { first = result.current.handleStartRecording() })
    expect(recorderFactory.last().initializeCalls).toHaveLength(1)
    act(() => result.current.handleCancelRecording())

    // The first take used the raw screen. Its late handoff must not detach
    // the PiP listener, even though the new start has cleared its token.
    const display = createTrackDouble('video')
    harness.streams.screen = createStreamDouble([display])
    harness.streams.webcam = webcamStream()
    await startTake(result)
    const newer = recorderFactory.last()
    expect(state()).toBe('recording')
    release()
    await act(async () => { await first })

    expect(newer.start).toHaveBeenCalledTimes(1)
    expect(display.listenerCount('ended')).toBe(1)
    await act(async () => { display.end() })
    expect(newer.stop).toHaveBeenCalledTimes(1)
    expect(harness.saveRecording).toHaveBeenCalledTimes(1)
    expect(state()).toBe('idle')
    harness.deps.compositorRef.current!.dispose()
  })

  it('detaches the display on cancel and ignores its late end during the next take', async () => {
    const first = createTrackDouble('video')
    const { result } = mountController(
      { webcamEnabled: true, countdownSeconds: 0 },
      { screen: createStreamDouble([first]), webcam: webcamStream() }
    )
    await startTake(result)
    expect(first.listenerCount('ended')).toBe(1)
    act(() => result.current.handleCancelRecording())
    harness.deps.compositorRef.current!.dispose()
    expect(first.listenerCount('ended')).toBe(0)
    harness.streams.screen = screenStream()
    await startTake(result)
    act(() => first.end())
    expect(state()).toBe('recording')
    expect(recorderFactory.last().stop).not.toHaveBeenCalled()
    harness.deps.compositorRef.current!.dispose()
  })

  it('composites screen and webcam, and records the composited stream', async () => {
    const screen = createStreamDouble([
      createTrackDouble('video', { id: 'screen-video', settings: { width: 1920, height: 1080 } }),
      createTrackDouble('audio', { id: 'screen-audio' }),
    ])
    const webcam = webcamStream()
    const { result } = mountController(
      { screenEnabled: true, webcamEnabled: true, countdownSeconds: 0 },
      { screen, webcam }
    )

    await startTake(result)

    const compositor = harness.deps.compositorRef.current!
    expect(compositor).toBeTruthy()
    expect(compositor.getCanvas().width).toBe(1280)
    expect(harness.setIsPiPActive).toHaveBeenCalledWith(true)
    expect(recorderFactory.createRecorder).toHaveBeenCalledWith(
      expect.any(Object),
      true,
      true,
      false,
      expect.any(Object)
    )

    // The recorder gets the composited video plus the screen's own audio.
    const initialized = recorderFactory.last().initializeCalls[0]
    expect(initialized.screen).not.toBe(screen)
    expect(initialized.screen!.getVideoTracks()[0].id).toBe('canvas-video-track')
    expect(initialized.screen!.getAudioTracks()).toEqual(screen.getAudioTracks())

    act(() => { result.current.handleCancelRecording() })
    compositor.dispose()
  })

  it('falls back to 1080p when the screen track reports no dimensions', async () => {
    const screen = createStreamDouble([createTrackDouble('video', { id: 'screen-video', settings: {} })])
    const { result } = mountController(
      { screenEnabled: true, webcamEnabled: true, countdownSeconds: 0 },
      { screen, webcam: webcamStream() }
    )

    await startTake(result)

    const compositor = harness.deps.compositorRef.current!
    expect(compositor.getCanvas().width).toBe(1280)
    expect(compositor.getCanvas().height).toBe(720)

    act(() => { result.current.handleCancelRecording() })
    compositor.dispose()
  })
})

// ESCSUITE-70. The save path used to answer "did this take capture audio?"
// from the config, which only says what was *asked* for. The controller is the
// layer that knows what arrived, so it resolves the microphone half once, when
// the take starts, and hands it over with the blob.
describe('useRecordingController what the take captured', () => {
  /**
   * Run a take to its save, and hand back the fourth argument whole — so a
   * field added to what the take carries (ESCSUITE-68's `separateTracks`) shows
   * up here rather than being silently ignored by a narrower assertion.
   */
  async function capturedAudioOf(
    config: Partial<RecordingConfig>,
    acquired?: Partial<AcquisitionDoubles>
  ): Promise<CapturedTake> {
    const { result } = mountController({ countdownSeconds: 0, ...config }, acquired)
    await startTake(result)
    const recorder = recorderFactory.last()

    await act(async () => { await result.current.handleStopRecording() })

    const [, , , captured] = harness.saveRecording.mock.calls[0] as [
      Blob, number, unknown, CapturedTake,
    ]
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    return captured
  }

  it('says a microphone was captured when one really was acquired', async () => {
    expect(
      await capturedAudioOf({ microphoneEnabled: true }, { mic: micStreamWithTrack() })
    ).toEqual({ micAcquired: true, separateTracks: false, ...CAPTURED_DEFAULTS })
  })

  // The toggle is on and the machine has no microphone, so `acquireStreams`
  // came back without one. Nothing recorded a microphone, and the stored
  // recording must not claim it did.
  it('says none when the microphone the toggle asked for never arrived', async () => {
    expect(await capturedAudioOf({ microphoneEnabled: true }, { mic: null })).toEqual({
      micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS,
    })
  })

  // The same pair the recorder asks when it wires the mix: a stream is not a
  // track. A capture that came back with its audio track already gone records
  // nothing either.
  it('says none for a microphone stream with no track in it', async () => {
    expect(
      await capturedAudioOf({ microphoneEnabled: true }, { mic: createStreamDouble([]) })
    ).toEqual({ micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS })
  })

  // ESCSUITE-184. The prompt was refused, the screen capture was kept and the
  // take went ahead — so the stored take must describe a recording with no
  // microphone in it, exactly as the no-device case above does. `micAcquired`
  // is what the library's M4A gate, the companion count and the handoff all
  // read.
  it('says none when the microphone prompt was refused', async () => {
    expect(
      await capturedAudioOf({ microphoneEnabled: true }, { mic: null, micUnavailable: true })
    ).toEqual({ micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS })
  })

  it('says none when the microphone was never asked for', async () => {
    expect(
      await capturedAudioOf({ microphoneEnabled: false }, { mic: micStreamWithTrack() })
    ).toEqual({ micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS })
  })

  // ESCSUITE-143. Screen and webcam both off is the one shape that leaves the
  // take with no picture at all — the save path's own `hasVideoSource` is what
  // tells `buildSourceVideo` to store it the way an audio companion already is
  // rather than inventing a 1920x1080 frame rate for a file that has none.
  it('says there is no video source for a take with both video sources off', async () => {
    expect(
      await capturedAudioOf(
        { screenEnabled: false, webcamEnabled: false, microphoneEnabled: true },
        { screen: null, webcam: null, mic: micStreamWithTrack() }
      )
    ).toEqual({
      micAcquired: true,
      separateTracks: false,
      ...CAPTURED_DEFAULTS,
      hasVideoSource: false,
    })
  })
})

describe('a separate-tracks take', () => {
  let raf: RafDouble

  beforeEach(() => {
    installCanvasCaptureStreamDouble()
    raf = installRafDouble()
    // The compositor mirrors each source into a <video>; jsdom implements no
    // media playback and logs "not implemented" for every play() call.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  })

  afterEach(() => {
    harness.deps.compositorRef.current?.dispose()
    raf.uninstall()
    uninstallCanvasCaptureStreamDouble()
  })

  /** The take the toggle asks for: screen + webcam, separateTracks on. */
  function separateHarness(extra: Partial<RecordingConfig> = {}): Harness {
    // A browser that can serve two pipelines: WebCodecs (recorderType) *and*
    // MediaStreamTrackProcessor (canRecordSeparateTracks), which is the
    // stricter of the two questions the real factory asks.
    recorderFactory.recorderType = 'webcodecs'
    recorderFactory.canRecordSeparateTracks = true
    return makeHarness(
      { screenEnabled: true, webcamEnabled: true, separateTracks: true, ...extra },
      { screen: screenStreamWithAudio(), webcam: webcamStream() }
    )
  }

  it('hands the recorder the raw screen and webcam tracks', async () => {
    harness = separateHarness()
    const { result } = renderHook(() => useRecordingController(harness.deps))

    await act(async () => { await result.current.handleStartRecording() })

    const recorder = recorderFactory.last()
    expect(recorder.separateTracks).toBe(true)
    const [call] = recorder.initializeCalls
    // The raw display capture, not the compositor's canvas track: the whole
    // point of the mode is that the webcam is never drawn into the recording.
    expect(call.screen).toBe(harness.streams.screen)
    expect(call.webcam).toBe(harness.streams.webcam)
    expect(call.config.separateTracks).toBe(true)
  })

  it('runs the compositor for the preview only', async () => {
    harness = separateHarness()
    const { result } = renderHook(() => useRecordingController(harness.deps))

    await act(async () => { await result.current.handleStartRecording() })

    // The canvas is still the preview (useMediaStreams appends it), so PiP is
    // still "active" — but nothing captures a stream off it.
    expect(harness.setIsPiPActive).toHaveBeenCalledWith(true)
    expect(harness.deps.compositorRef.current!.getOutputStream()).toBeNull()
    expect(harness.setPreviewStream).toHaveBeenCalledWith(harness.streams.screen)
  })

  it('labels the take webcodecs, so the save path repairs nothing', async () => {
    harness = separateHarness()
    const { result } = renderHook(() => useRecordingController(harness.deps))

    await act(async () => { await result.current.handleStartRecording() })

    expect(harness.deps.recorderTypeRef.current).toBe('webcodecs')
  })

  it('passes the companion through to the save', async () => {
    // No countdown, so the take is running the moment the click returns.
    harness = separateHarness({ countdownSeconds: 0 })
    const { result } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    expect(recorder.isRecording()).toBe(true)
    recorder.companionParts = [{
      role: 'webcam',
      blob: new Blob(['webcam'], { type: 'video/webm' }),
      startOffset: 0,
    }]

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.saveRecording).toHaveBeenCalledWith(
      recorder.stopBlob,
      expect.any(Number),
      recorder.companionParts,
      { micAcquired: false, separateTracks: true, ...CAPTURED_DEFAULTS, webcamEnabled: true },
      undefined, takeStoreFactory.last().journal.takeId
    )
  })

  // Three of the four ways the camera half can be lost happen *inside* the
  // recorder — no frame was encoded, the pipeline gave up, `finalize()` threw —
  // and all three are delivered as `companion: null`, which the save hook
  // cannot tell from "this take never asked for one". The controller is the one
  // layer that still knows the mode the take was resolved on, so it is what
  // says so; the save hook keeps saying the same sentence for a companion lost
  // in storage.
  it('says the webcam track was lost when the recorder delivers no companion', async () => {
    harness = separateHarness({ countdownSeconds: 0 })
    const setNotice = vi.fn(harness.deps.setNotice)
    harness.deps.setNotice = setNotice
    const { result } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    // The double's default, and what finalizeCompanion() returns for all three
    // of the recorder-side losses.
    expect(recorder.companionParts).toBeNull()

    await act(async () => { await result.current.handleStopRecording() })

    // Once, and not as a side effect of the start-of-take clear.
    expect(
      setNotice.mock.calls.filter(([notice]) => notice === SEPARATE_TRACK_NOT_SAVED)
    ).toHaveLength(1)
    expect(useRecorderStore.getState().notice).toBe(SEPARATE_TRACK_NOT_SAVED)
    // ...and the screen recording is still saved, exactly as it is today.
    expect(harness.saveRecording).toHaveBeenCalledWith(
      recorder.stopBlob,
      expect.any(Number),
      null,
      { micAcquired: false, separateTracks: true, ...CAPTURED_DEFAULTS, webcamEnabled: true },
      undefined, takeStoreFactory.last().journal.takeId
    )
  })

  // ESCSUITE-68 / ESCSUITE-104. The mode — and, since ESCSUITE-104, System
  // Audio, the webcam toggle and the overlay geometry — is resolved once,
  // before the countdown, and handed to everything that has to agree about it:
  // the save path could previously only *infer* the mode, from the companions
  // that happened to arrive, and read the other three straight off live
  // `config`. This pins the fact travelling: the settings panels are disabled
  // for as long as the take is live, but the store behind them is not, and the
  // take must be saved the way it was started rather than the way the sidebar
  // reads when it ends — or the way it reads later still, while the save is
  // awaiting its container repair, its metadata probe, its thumbnail decode
  // and its two IndexedDB writes.
  it('saves the take as it was started when the mode is switched off mid-take', async () => {
    harness = separateHarness({ countdownSeconds: 0 })
    const { result, rerender } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    expect(recorder.separateTracks).toBe(true)

    // The take is running and every one of the four settings moves under it.
    harness.deps = {
      ...harness.deps,
      config: {
        ...harness.deps.config,
        separateTracks: false,
        systemAudioEnabled: true,
        webcamEnabled: false,
        webcamPosition: 'top-left',
        webcamSize: 0.4,
        webcamShape: 'rectangle',
      },
    }
    rerender()

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.saveRecording).toHaveBeenCalledWith(
      recorder.stopBlob,
      expect.any(Number),
      null,
      // Every field is the take's own, from before the setting moved — none of
      // the four mutations above show up here.
      { micAcquired: false, separateTracks: true, ...CAPTURED_DEFAULTS, webcamEnabled: true },
      undefined, takeStoreFactory.last().journal.takeId
    )
  })

  it('says nothing when a composited take delivers no companion', async () => {
    harness = separateHarness({ countdownSeconds: 0 })
    // The mode was refused before the countdown, so this is an ordinary
    // composited take: a null companion there means there never was one, and
    // the user asked for nothing that could have been lost.
    recorderFactory.canRecordSeparateTracks = false
    const setNotice = vi.fn(harness.deps.setNotice)
    harness.deps.setNotice = setNotice
    const { result } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })

    await act(async () => { await result.current.handleStopRecording() })

    expect(setNotice).not.toHaveBeenCalledWith(SEPARATE_TRACK_NOT_SAVED)
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('composites into MediaRecorder when the browser cannot serve two tracks', async () => {
    harness = separateHarness()
    // WebCodecs is there, the track processor is not — Firefox and Safari, and
    // jsdom itself. The real gate answers no, so the mode is refused.
    recorderFactory.canRecordSeparateTracks = false
    const { result } = renderHook(() => useRecordingController(harness.deps))

    await act(async () => { await result.current.handleStartRecording() })

    const recorder = recorderFactory.last()
    // The mode is resolved ONCE and handed to everything: the factory, the
    // recorder type and the config the recorder initializes with. A config that
    // still said `true` here would have the recorder building a pipeline the
    // browser cannot read.
    expect(recorder.separateTracks).toBe(false)
    expect(recorder.initializeCalls[0].config.separateTracks).toBe(false)
    expect(harness.deps.recorderTypeRef.current).toBe('mediarecorder')
    // ...and the compositor is back in the recording path, as today.
    expect(recorder.initializeCalls[0].screen).not.toBe(harness.streams.screen)
  })

  it('says a separate track was lost when the recorder delivers fewer than the take asked for', async () => {
    // Screen, webcam and a microphone that really was acquired: three
    // companions' worth of sources, so a list of one is two tracks short.
    harness = separateHarness({ countdownSeconds: 0, microphoneEnabled: true })
    harness.streams.mic = micStreamWithTrack()
    const setNotice = vi.fn(harness.deps.setNotice)
    harness.deps.setNotice = setNotice
    const { result } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    recorder.companionParts = [
      { role: 'webcam', blob: new Blob(['webcam'], { type: 'video/webm' }), startOffset: 0 },
    ]

    await act(async () => { await result.current.handleStopRecording() })

    // The recorder cannot report this: `null` and a short list are what an
    // ordinary take delivers too. Only this closure still knows how many
    // companions the take asked for.
    expect(
      setNotice.mock.calls.filter(([notice]) => notice === SEPARATE_TRACK_NOT_SAVED)
    ).toHaveLength(1)
  })

  it('says nothing when every companion the take asked for arrived', async () => {
    harness = separateHarness({ countdownSeconds: 0, microphoneEnabled: true })
    harness.streams.mic = micStreamWithTrack()
    const setNotice = vi.fn(harness.deps.setNotice)
    harness.deps.setNotice = setNotice
    const { result } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    recorder.companionParts = [
      { role: 'webcam', blob: new Blob(['webcam'], { type: 'video/webm' }), startOffset: 0 },
      { role: 'mic', blob: new Blob(['mic'], { type: 'audio/webm' }), startOffset: 0 },
    ]

    await act(async () => { await result.current.handleStopRecording() })

    expect(setNotice).not.toHaveBeenCalledWith(SEPARATE_TRACK_NOT_SAVED)
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('does not count a microphone the take never got', async () => {
    // The toggle is on and `acquireStreams` came back without one — a device
    // that would not open. The take asks for one companion, gets one, and
    // says nothing.
    harness = separateHarness({ countdownSeconds: 0, microphoneEnabled: true })
    const setNotice = vi.fn(harness.deps.setNotice)
    harness.deps.setNotice = setNotice
    const { result } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    recorder.companionParts = [
      { role: 'webcam', blob: new Blob(['webcam'], { type: 'video/webm' }), startOffset: 0 },
    ]

    await act(async () => { await result.current.handleStopRecording() })

    expect(setNotice).not.toHaveBeenCalledWith(SEPARATE_TRACK_NOT_SAVED)
  })

  it('says it once for a take that lost two of the three parts it asked for', async () => {
    // A microphone that opened and a share dialog that ticked system audio, so
    // the take asks for three companions and gets one. One sentence covers
    // both losses: there is one notice channel, and which tracks they were is
    // what the console carries.
    harness = separateHarness({
      countdownSeconds: 0,
      microphoneEnabled: true,
      systemAudioEnabled: true,
    })
    harness.streams.mic = micStreamWithTrack()
    const setNotice = vi.fn(harness.deps.setNotice)
    harness.deps.setNotice = setNotice
    const { result } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    recorder.companionParts = [
      { role: 'webcam', blob: new Blob(['webcam'], { type: 'video/webm' }), startOffset: 0 },
    ]

    await act(async () => { await result.current.handleStopRecording() })

    expect(
      setNotice.mock.calls.filter(([notice]) => notice === SEPARATE_TRACK_NOT_SAVED)
    ).toHaveLength(1)
  })

  it('counts the system audio the share dialog did tick, with no microphone in the take', async () => {
    // The case that can only pass if the system term is counted: no microphone
    // at all, so the take asks for exactly two parts — the camera and the
    // system audio — and one delivered is one short. Drop the system term from
    // `expectedCompanions` and this becomes 1 < 1, which says nothing.
    harness = separateHarness({
      countdownSeconds: 0,
      microphoneEnabled: false,
      systemAudioEnabled: true,
    })
    const setNotice = vi.fn(harness.deps.setNotice)
    harness.deps.setNotice = setNotice
    const { result } = renderHook(() => useRecordingController(harness.deps))
    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    recorder.companionParts = [
      { role: 'webcam', blob: new Blob(['webcam'], { type: 'video/webm' }), startOffset: 0 },
    ]

    await act(async () => { await result.current.handleStopRecording() })

    expect(
      setNotice.mock.calls.filter(([notice]) => notice === SEPARATE_TRACK_NOT_SAVED)
    ).toHaveLength(1)
  })
  // ESCSUITE-70. Two answers to one question — "did this take capture any
  // sound?" — are resolved here from the same two facts, four lines apart: how
  // many companions the take is counted as asking for, and the `micAcquired`
  // the save path turns into the stored `hasAudio` (its other half, the system
  // one, is the store flag this hook wrote at take start). They used to be
  // computed from different things, so they could disagree — a microphone
  // toggle with no device behind it was correctly counted as asking for no
  // companion and still stored as audible. This walks all sixteen combinations
  // of the four inputs and asserts they agree: the take asks for an audio part
  // exactly when the recording claims audio.
  const AUDIO_COMBINATIONS = [false, true].flatMap(micEnabled =>
    [false, true].flatMap(micArrived =>
      [false, true].flatMap(systemEnabled =>
        [false, true].map(systemShared => ({
          micEnabled,
          micArrived,
          systemEnabled,
          systemShared,
        }))
      )
    )
  )

  type AudioCombination = (typeof AUDIO_COMBINATIONS)[number]

  /** The roles a take can deliver, in the order the recorder builds them. */
  const COMPANION_ROLES = ['webcam', 'mic', 'system'] as const

  /**
   * One separate-tracks take built from a combination, delivering exactly
   * `companionCount` parts — so the caller can put the take's own count either
   * side of the number and read the notice for the answer.
   */
  async function runSeparateTake(combination: AudioCombination, companionCount: number) {
    harness = separateHarness({
      countdownSeconds: 0,
      microphoneEnabled: combination.micEnabled,
      systemAudioEnabled: combination.systemEnabled,
    })
    harness.streams.screen = combination.systemShared ? screenStreamWithAudio() : screenStream()
    harness.streams.mic = combination.micArrived ? micStreamWithTrack() : null
    const setNotice = vi.fn(harness.deps.setNotice)
    harness.deps.setNotice = setNotice
    const { result, unmount } = renderHook(() => useRecordingController(harness.deps))

    await act(async () => { await result.current.handleStartRecording() })
    const recorder = recorderFactory.last()
    recorder.companionParts = COMPANION_ROLES.slice(0, companionCount).map(role => ({
      role,
      blob: new Blob([role], { type: role === 'webcam' ? 'video/webm' : 'audio/webm' }),
      startOffset: 0,
    }))

    await act(async () => { await result.current.handleStopRecording() })

    const [, , , captured] = harness.saveRecording.mock.calls[0] as [
      Blob,
      number,
      unknown,
      CapturedTake,
    ]
    const result_ = {
      captured,
      systemAudioShared: useRecorderStore.getState().systemAudioShared,
      lossesReported: setNotice.mock.calls.filter(
        ([notice]) => notice === SEPARATE_TRACK_NOT_SAVED
      ).length,
    }
    harness.deps.compositorRef.current?.dispose()
    unmount()
    return result_
  }

  for (const combination of AUDIO_COMBINATIONS) {
    const expectsMic = combination.micEnabled && combination.micArrived
    const expectsSystem = combination.systemEnabled && combination.systemShared
    const audioParts = (expectsMic ? 1 : 0) + (expectsSystem ? 1 : 0)
    const description =
      `microphone ${combination.micEnabled ? 'on' : 'off'} and ` +
      `${combination.micArrived ? 'acquired' : 'absent'}, ` +
      `system audio ${combination.systemEnabled ? 'on' : 'off'} and ` +
      `${combination.systemShared ? 'shared' : 'silent'}`

    it(`counts ${audioParts} audio part(s) and stores the same answer — ${description}`, async () => {
      // One short of what the take asked for, then exactly what it asked for:
      // between them they pin the count rather than bounding it on one side.
      const short = await runSeparateTake(combination, audioParts)
      const whole = await runSeparateTake(combination, audioParts + 1)

      expect(short.lossesReported).toBe(1)
      expect(whole.lossesReported).toBe(0)

      // What the save path is handed, and the `hasAudio` the save path derives
      // from it — through the same function it calls, so this cannot agree with
      // a rule the app no longer follows.
      expect(whole.captured.micAcquired).toBe(expectsMic)
      const hasAudio = resolveHasAudio(
        whole.captured,
        combination.systemEnabled,
        whole.systemAudioShared
      )
      expect(hasAudio).toBe(audioParts > 0)
    })
  }
})

describe('useRecordingController teardown', () => {
  it('abandons a countdown left running when the screen goes away', async () => {
    const { result, unmount } = mountController({ countdownSeconds: 3 })
    await startTake(result)
    expect(state()).toBe('countdown')

    unmount()

    expect(vi.getTimerCount()).toBe(0)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(recorderFactory.last().start).not.toHaveBeenCalled()
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    expect(useRecorderStore.getState().countdownValue).toBe(0)
    expect(useRecorderStore.getState().currentDuration).toBe(0)
    expect(state()).toBe('idle')
  })

  it('disposes the recorder and releases the capture when it goes away mid-take', async () => {
    const { result, unmount } = mountController({ countdownSeconds: 0 })
    await startTake(result)
    const recorder = recorderFactory.last()
    recorder.duration = 12
    act(() => { vi.advanceTimersByTime(100) })
    expect(useRecorderStore.getState().currentDuration).toBe(12)

    unmount()

    expect(recorder.dispose).toHaveBeenCalledTimes(1)
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(useRecorderStore.getState().currentDuration).toBe(0)
    expect(state()).toBe('idle')
  })

  // ESCSUITE-212: the same teardown, reached from outside React — this is
  // what the app's ErrorBoundary.onError calls when a render-time throw
  // anywhere in the tree would otherwise leave this take capturing into a
  // dead UI.
  describe('disposeLiveRecordingSession', () => {
    it('disposes the live recorder and releases the capture when called directly', async () => {
      const { result, unmount } = mountController({ countdownSeconds: 0 })
      await startTake(result)
      const recorder = recorderFactory.last()
      recorder.duration = 7
      act(() => { vi.advanceTimersByTime(100) })
      expect(useRecorderStore.getState().currentDuration).toBe(7)

      disposeLiveRecordingSession()

      expect(recorder.dispose).toHaveBeenCalledTimes(1)
      expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
      expect(useRecorderStore.getState().currentDuration).toBe(0)
      expect(state()).toBe('idle')

      // The real unmount that follows (React's own, once the ErrorBoundary's
      // fallback replaces the crashed tree) runs the same teardown again.
      // disposeRecorder()'s own `recorderRef.current` guard keeps a second
      // dispose() call from reaching an already-disposed recorder; calling
      // stopAllStreams twice is harmless on the real path (it reads the
      // store and stops whatever is still there, which by then is nothing),
      // and the double here simply reflects the mock being invoked twice.
      unmount()
      expect(recorder.dispose).toHaveBeenCalledTimes(1)
      expect(harness.stopAllStreams).toHaveBeenCalledTimes(2)
    })

    it('does nothing when no controller is mounted', () => {
      const { unmount } = mountController({ countdownSeconds: 0 })
      unmount()

      expect(() => disposeLiveRecordingSession()).not.toThrow()
    })

    // ESCSUITE-212 R2: the whole fix rests on one unverified assumption — that
    // the module slot is still registered when the real ErrorBoundary's
    // componentDidCatch calls onError, i.e. that React runs the deleted
    // subtree's effect cleanups (which null the slot) *after* componentDidCatch,
    // not before. Every other test in this file calls disposeLiveRecordingSession
    // by hand, with no boundary involved, so none of them would notice that
    // assumption flipping. This one mounts the real hook and a throwing sibling
    // under the real shared ErrorBoundary, and asserts — synchronously, inside
    // onError itself — that the recorder was disposed *as a result of the call
    // onError just made*, not by some other path.
    it('is still registered when the real ErrorBoundary calls onError (ordering pin)', async () => {
      resetStore({ countdownSeconds: 0 })
      harness = makeHarness({ countdownSeconds: 0 })
      let controller: RecordingController | null = null
      let onErrorRan = false

      function ControllerHost({ onReady }: { onReady: (c: RecordingController) => void }) {
        const c = useRecordingController(harness.deps)
        onReady(c)
        return null
      }

      function Boom({ shouldThrow }: { shouldThrow: boolean }) {
        if (shouldThrow) {
          throw new Error('boom')
        }
        return null
      }

      function tree(shouldThrow: boolean) {
        return createElement(ErrorBoundary, {
          onError: () => {
            onErrorRan = true
            disposeLiveRecordingSession()
            // Must already be true by the time this line runs, as a direct
            // result of the call just above — not merely true eventually.
            // A guard that nulls the slot before componentDidCatch runs
            // would make disposeLiveRecordingSession() a no-op here, and
            // this assertion is what would catch it.
            expect(recorderFactory.last().dispose).toHaveBeenCalledTimes(1)
          },
          children: [
            createElement(ControllerHost, { key: 'host', onReady: (c) => { controller = c } }),
            createElement(Boom, { key: 'boom', shouldThrow }),
          ],
        })
      }

      const { rerender } = render(tree(false))

      await act(async () => {
        await controller!.handleStartRecording()
      })
      const recorder = recorderFactory.last()
      expect(recorder.dispose).not.toHaveBeenCalled()

      rerender(tree(true))

      // Not vacuous: onError genuinely ran, and the recorder it disposed is
      // the same one the take was using.
      expect(onErrorRan).toBe(true)
      expect(recorder.dispose).toHaveBeenCalledTimes(1)
    })
  })

  it('drops a chunk that arrives after the screen went away', async () => {
    const { result, unmount } = mountController({ countdownSeconds: 0 })
    await startTake(result)
    const recorder = recorderFactory.last()

    unmount()

    await act(async () => {
      recorder.callbacks.onStop?.(recorder.stopBlob)
    })

    expect(harness.saveRecording).not.toHaveBeenCalled()
  })

  it('leaves nothing running when the screen goes away with no take at all', () => {
    const { unmount } = mountController({ countdownSeconds: 0 })

    unmount()

    expect(vi.getTimerCount()).toBe(0)
    expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
    expect(state()).toBe('idle')
  })
  // The recorder is created and initialize()d before the countdown starts, and
  // initialize() awaits several times over — so the teardown genuinely lands
  // while a take is still being set up: disposeRecorder() runs synchronously
  // underneath a handleStartRecording that is parked (ESCSUITE-73). The take
  // that resumes afterwards belongs to nobody.
  describe('when a take is thrown away mid-start', () => {
    it('starts no countdown for a take that was thrown away mid-initialize', async () => {
      const release = parkedInitialize()
      const { result, unmount } = mountController({ countdownSeconds: 3 })
      let start!: Promise<void>
      await act(async () => {
        start = result.current.handleStartRecording()
      })
      // Parked inside initialize(), with the recorder already built.
      expect(recorderFactory.recorders).toHaveLength(1)
      expect(recorderFactory.last().initializeCalls).toHaveLength(1)

      unmount()
      release()
      await act(async () => {
        await start
      })

      // The teardown disposed it; the resuming start must not raise it again.
      expect(recorderFactory.last().dispose).toHaveBeenCalledTimes(1)
      expect(recorderFactory.last().start).not.toHaveBeenCalled()
      // Nothing ticking, and the store left exactly as the teardown left it —
      // not 'countdown' with a countdown running over a disposed recorder.
      expect(vi.getTimerCount()).toBe(0)
      expect(state()).toBe('idle')
      expect(useRecorderStore.getState().countdownValue).toBe(0)
      // ...and nothing said about a recording the user never saw.
      expect(useRecorderStore.getState().notice).toBeNull()
    })

    it('starts no countdown when the capture ends mid-initialize', async () => {
      // The other way a take is disposed underneath a parked initialize(), and
      // the one `cancelledRef` cannot see: the video track's 'ended' listener
      // is installed before `Output.start()`, so a user who stops sharing while
      // setup is still running reaches the recorder's own `onError`, which
      // clears the countdown ticker, disposes the recorder and returns to idle
      // — and raises no cancelled flag, because nobody cancelled anything. The
      // guard has to ask the recorder ref, which every disposal nulls.
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const release = parkedInitialize()
      const { result } = mountController({ countdownSeconds: 3 })
      let start!: Promise<void>
      await act(async () => {
        start = result.current.handleStartRecording()
      })
      const recorder = recorderFactory.last()

      await act(async () => {
        recorder.callbacks.onError?.(new Error('Capture ended before recording started'))
      })
      release()
      await act(async () => {
        await start
      })

      expect(recorder.dispose).toHaveBeenCalledTimes(1)
      expect(recorder.start).not.toHaveBeenCalled()
      // No 3-2-1 over a recorder that is gone: idle, nothing ticking, no
      // countdown left in the store for the next mount to come up inside.
      expect(state()).toBe('idle')
      expect(useRecorderStore.getState().countdownValue).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
      // ESCAPECRAFT says nothing for a capture that ended before it started —
      // the console carries it, and that is the behaviour to keep.
      expect(useRecorderStore.getState().notice).toBeNull()
      expect(consoleError).toHaveBeenCalledWith('Recording error:', expect.any(Error))
    })

    it('says nothing when such a take fails as it is abandoned', async () => {
      // The recorder resolves a disposal quietly, but a browser can still
      // reject out of a half-torn-down setup — an AudioContext closed under a
      // pending resume(), say. The notice lives in the module-singleton store,
      // so it would be read out on the next mount.
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const release = parkedInitialize()
      recorderFactory.nextInitializeError = new Error('InvalidStateError')
      const { result, unmount } = mountController({ countdownSeconds: 0 })
      let start!: Promise<void>
      await act(async () => {
        start = result.current.handleStartRecording()
      })

      unmount()
      release()
      await act(async () => {
        await start
      })

      expect(consoleError).toHaveBeenCalledWith('Failed to start recording:', expect.any(Error))
      expect(useRecorderStore.getState().notice).toBeNull()
      expect(state()).toBe('idle')
    })

    // ESCSUITE-109, fix round 1: the same supersession one `await` later. A
    // cancel frees Record while `initialize()` is still parked, so the next take
    // can have acquired its capture and built *its* recorder by the time the
    // older setup resumes — and `recorderRef`, the store's streams and
    // `stopAllStreams` all belong to that newer take by then. The ESCSUITE-73
    // guard tears down what it finds, which was right while the only way to
    // reach it was a take that had already been torn down, and is the newer
    // take's recorder and capture now. A superseded attempt must touch nothing:
    // its own everything was released by the cancel that superseded it.
    describe('when a newer take is already being set up', () => {
      /** A capture of its own per request, so the store can be read back. */
      function acquirePerAttempt(): AcquisitionDoubles[] {
        const acquired: AcquisitionDoubles[] = []
        harness.acquireStreams.mockImplementation(async () => {
          const streams: AcquisitionDoubles = {
            screen: screenStream(), webcam: null, mic: null, micUnavailable: false, webcamError: null,
            defaultedDevices: [],
          }
          acquired.push(streams)
          return streams
        })
        return acquired
      }

      it('touches nothing of it when the older setup resumes', async () => {
        const releaseFirst = parkedInitialize()
        const { result } = mountController({ countdownSeconds: 3 })
        const acquired = acquirePerAttempt()

        let first!: Promise<void>
        await act(async () => { first = result.current.handleStartRecording() })
        // Parked inside the first initialize(), with its recorder built.
        expect(recorderFactory.recorders).toHaveLength(1)

        // Escape in 'preparing' disposes that recorder and frees Record.
        act(() => { result.current.handleCancelRecording() })
        expect(recorderFactory.last().dispose).toHaveBeenCalledTimes(1)
        expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)

        // The next take gets all the way to its own parked initialize().
        const releaseSecond = parkedInitialize()
        let second!: Promise<void>
        await act(async () => { second = result.current.handleStartRecording() })
        expect(recorderFactory.recorders).toHaveLength(2)
        const newer = recorderFactory.last()
        expect(useRecorderStore.getState().screenStream).toBe(acquired[1].screen)

        // Now the abandoned setup resumes.
        releaseFirst()
        await act(async () => { await first })

        // It disposed the newer take's recorder and released its capture — the
        // sharing bar going out mid-take — and then the newer take's own resume
        // found a null recorder ref and returned without a state, leaving the UI
        // stuck in 'preparing': no Record button, no Cancel button, nothing but a
        // reload.
        expect(newer.dispose).not.toHaveBeenCalled()
        expect(harness.stopAllStreams).toHaveBeenCalledTimes(1)
        expect(useRecorderStore.getState().screenStream).toBe(acquired[1].screen)
        for (const track of acquired[1].screen?.getTracks() ?? []) {
          expect(track.stop).not.toHaveBeenCalled()
        }
        expect(state()).toBe('preparing')

        // ...and the newer take goes on to run, exactly as if the older one had
        // never resumed at all.
        releaseSecond()
        await act(async () => { await second })

        expect(state()).toBe('countdown')
        act(() => { vi.advanceTimersByTime(3000) })
        expect(newer.start).toHaveBeenCalledTimes(1)
        expect(recorderFactory.recorders).toHaveLength(2)
      })
    })

    // ESCSUITE-93. The window *before* `recorderRef.current` is assigned — and
    // the one a cancel cannot clean up after, because `stopAllStreams()` reads
    // the streams out of the store and the start has not put them there yet.
    // The picker is on screen, or the camera prompt is; Escape raises the flag
    // and returns the app to idle; and the start that resumes afterwards used
    // to go on and do all of it — set the live streams, start the compositor,
    // build a recorder and initialize it — before reaching the ESCSUITE-73
    // guard, which returned without disposing any of it. The sharing bar and
    // the camera light then stayed on for the rest of the session behind a UI
    // that said idle.
    describe('while the capture request is still outstanding', () => {
      let raf: RafDouble

      beforeEach(() => {
        // A start that walks past the cancel builds a compositor and starts it,
        // so the doubles are installed here to keep a failure reading as the
        // assertion it is rather than as jsdom refusing captureStream().
        installCanvasCaptureStreamDouble()
        raf = installRafDouble()
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
      })

      afterEach(() => {
        raf.uninstall()
        uninstallCanvasCaptureStreamDouble()
      })

      /** An acquireStreams held open, as a picker waiting on the user is. */
      function parkedAcquire(): () => void {
        let release!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        harness.acquireStreams.mockImplementation(async () => {
          await gate
          return harness.streams
        })
        return release
      }

      /** Every track of every capture the request handed back. */
      function acquiredTracks(): MediaStreamTrack[] {
        const { screen, webcam, mic } = harness.streams
        return [screen, webcam, mic].flatMap(stream => stream?.getTracks() ?? [])
      }

      /**
       * Nothing live, and nothing built on the far side of the cancel: the
       * earliest exit is the one that leaves no compositor to dispose and no
       * recorder to orphan, so the law here is that neither was ever made.
       */
      function expectNothingLive(): void {
        expect(recorderFactory.recorders).toHaveLength(0)
        expect(harness.deps.compositorRef.current).toBeNull()
        expect(harness.setIsPiPActive).not.toHaveBeenCalled()
        expect(harness.setPreviewStream).not.toHaveBeenCalled()
        // The store never sees the streams, so no render mirrors a capture that
        // is already being thrown away.
        expect(useRecorderStore.getState().screenStream).toBeNull()
        expect(useRecorderStore.getState().webcamStream).toBeNull()
        expect(harness.deps.micStreamRef.current).toBeNull()
        // ...and every track the request did hand back is stopped, which is the
        // sharing bar and the camera light going out.
        for (const track of acquiredTracks()) {
          expect(track.stop).toHaveBeenCalledTimes(1)
        }
        expect(state()).toBe('idle')
        expect(vi.getTimerCount()).toBe(0)
        expect(useRecorderStore.getState().notice).toBeNull()
      }

      /** A screen+webcam+mic take parked on its capture request. */
      function mountParked() {
        const view = mountController(
          {
            screenEnabled: true,
            webcamEnabled: true,
            microphoneEnabled: true,
            countdownSeconds: 3,
          },
          { screen: screenStream(), webcam: webcamStream(), mic: micStreamWithTrack() }
        )
        return { ...view, release: parkedAcquire() }
      }

      it('releases the capture for a take cancelled before it arrived', async () => {
        const { result, release } = mountParked()
        let start!: Promise<void>
        await act(async () => {
          start = result.current.handleStartRecording()
        })
        // Parked on the request: nothing built yet, and nothing in the store
        // for a cancel to find.
        expect(state()).toBe('preparing')
        expect(recorderFactory.recorders).toHaveLength(0)

        // Escape in 'preparing' is handleCancelRecording — see
        // useKeyboardShortcuts: only 'countdown' goes to cancelCountdown.
        act(() => { result.current.handleCancelRecording() })
        expect(state()).toBe('idle')

        release()
        await act(async () => { await start })

        expectNothingLive()

        // ...and Record still works. The cancel drops the attempt token, and
        // the `finally` of the attempt drops it too if it is still its own: a
        // gate left closed would brick the button for the rest of the session,
        // say nothing about it, and leave every other assertion in this file
        // green.
        harness.acquireStreams.mockResolvedValue(harness.streams)
        await startTake(result)
        expect(recorderFactory.recorders).toHaveLength(1)
        expect(state()).toBe('countdown')
      })

      it('discards a capture that wins the race just before Cancel (ESCSUITE-691)', async () => {
        const { result } = mountController(
          { webcamEnabled: true, microphoneEnabled: true },
          { screen: screenStreamWithAudio(), webcam: webcamStream(), mic: micStreamWithTrack() }
        )
        let grant!: (streams: AcquisitionDoubles) => void
        const request = new Promise<AcquisitionDoubles>(resolve => { grant = resolve })
        harness.acquireStreams.mockReturnValueOnce(request)

        await act(async () => {
          const start = result.current.handleStartRecording()
          // Resolve the request first, then cancel in the same turn before
          // the controller can publish the winning result. No partial was sent.
          grant(harness.streams)
          result.current.handleCancelRecording()
          await start
        })

        expectNothingLive()
      })

      it('releases the capture when the screen goes away before it arrived', async () => {
        const { result, unmount, release } = mountParked()
        let start!: Promise<void>
        await act(async () => {
          start = result.current.handleStartRecording()
        })

        unmount()
        release()
        await act(async () => { await start })

        expectNothingLive()
      })

      // ESCSUITE-109. The cancel above frees Record the instant it happens,
      // but the request it abandoned is still outstanding — a picker still on
      // screen, a camera prompt nobody has answered — so the *next* take is
      // started while the first request is still in the air. ESCSUITE-93's
      // boolean could not allow that: it was dropped only when the abandoned
      // request settled, which for a picker nobody answers is never, so Record
      // was silently dead with no notice. An attempt token frees the gate at
      // cancel time without letting the abandoned attempt walk on: the start
      // that resumes finds a token that is no longer its own, releases what it
      // was handed and touches nothing of the take that is now live.
      describe('and the next take is started before it arrives', () => {
        /**
         * One held-open request per call, each with captures of its own, so a
         * test can say *which* attempt's tracks were stopped.
         */
        function queuedAcquires(): Array<{ streams: AcquisitionDoubles; release: () => void }> {
          const requests: Array<{ streams: AcquisitionDoubles; release: () => void }> = []
          harness.acquireStreams.mockImplementation(() => {
            const streams: AcquisitionDoubles = {
              screen: screenStream(),
              webcam: webcamStream(),
              mic: micStreamWithTrack(),
              micUnavailable: false,
              webcamError: null,
              defaultedDevices: [],
            }
            let release!: () => void
            const gate = new Promise<void>(resolve => { release = resolve })
            requests.push({ streams, release })
            return gate.then(() => streams)
          })
          return requests
        }

        function tracksOf(streams: AcquiredDoubles): MediaStreamTrack[] {
          return [streams.screen, streams.webcam, streams.mic].flatMap(s => s?.getTracks() ?? [])
        }

        /** Mount a screen+webcam+mic take whose every request is held open. */
        function mountQueued() {
          const view = mountController({
            screenEnabled: true,
            webcamEnabled: true,
            microphoneEnabled: true,
            countdownSeconds: 3,
          })
          return { ...view, requests: queuedAcquires() }
        }

        /** Start, cancel underneath the parked request, start again. */
        async function cancelAndRestart(result: { current: RecordingController }) {
          let first!: Promise<void>
          await act(async () => { first = result.current.handleStartRecording() })
          expect(state()).toBe('preparing')

          act(() => { result.current.handleCancelRecording() })
          expect(state()).toBe('idle')

          let second!: Promise<void>
          await act(async () => { second = result.current.handleStartRecording() })
          return { first, second }
        }

        it('takes the second take, and releases the first request when it answers last', async () => {
          const { result, requests } = mountQueued()
          const { first, second } = await cancelAndRestart(result)

          // Record was not inert behind the abandoned request: the second take
          // asked for its own capture.
          expect(requests).toHaveLength(2)
          expect(state()).toBe('preparing')

          // The second take's own request answers, and it is the one that runs.
          requests[1].release()
          await act(async () => { await second })
          expect(recorderFactory.recorders).toHaveLength(1)
          expect(state()).toBe('countdown')

          // ...and only then does the first picker finally get an answer.
          requests[0].release()
          await act(async () => { await first })

          for (const track of tracksOf(requests[0].streams)) {
            expect(track.stop).toHaveBeenCalledTimes(1)
          }
          // Nothing of the live take is touched: its tracks, its recorder and
          // its countdown are all exactly as the second start left them.
          for (const track of tracksOf(requests[1].streams)) {
            expect(track.stop).not.toHaveBeenCalled()
          }
          expect(recorderFactory.recorders).toHaveLength(1)
          expect(recorderFactory.last().dispose).not.toHaveBeenCalled()
          expect(state()).toBe('countdown')
          expect(useRecorderStore.getState().screenStream).toBe(requests[1].streams.screen)
        })

        it('releases the first request when it answers first, and still runs the second', async () => {
          const { result, requests } = mountQueued()
          const { first, second } = await cancelAndRestart(result)
          expect(requests).toHaveLength(2)

          // The abandoned picker answers while the second take is still
          // waiting on its own: nothing is built, and nothing of the second
          // take's is disturbed.
          requests[0].release()
          await act(async () => { await first })

          for (const track of tracksOf(requests[0].streams)) {
            expect(track.stop).toHaveBeenCalledTimes(1)
          }
          expect(recorderFactory.recorders).toHaveLength(0)
          expect(harness.deps.compositorRef.current).toBeNull()
          expect(useRecorderStore.getState().screenStream).toBeNull()
          expect(state()).toBe('preparing')
          expect(useRecorderStore.getState().notice).toBeNull()

          requests[1].release()
          await act(async () => { await second })

          for (const track of tracksOf(requests[1].streams)) {
            expect(track.stop).not.toHaveBeenCalled()
          }
          expect(recorderFactory.recorders).toHaveLength(1)
          expect(state()).toBe('countdown')
        })
      })
    })
  })
})

// ESCSUITE-93, the second door to the same leak. Nothing but the rendered
// `state` stood between two fast clicks — or two R presses — and two
// overlapping starts, and the second `recorderRef.current =` orphaned the
// first recorder: an AudioContext, an rAF level monitor and a muxer with
// nothing left that could ever dispose them. The state is the *rendered*
// truth, one render behind; a ref is the synchronous one.
describe('useRecordingController two starts at once', () => {
  it('builds one recorder for two starts in the same tick', async () => {
    const { result } = mountController({ countdownSeconds: 3 })

    await act(async () => {
      await Promise.all([
        result.current.handleStartRecording(),
        result.current.handleStartRecording(),
      ])
    })

    // One capture request, one recorder, one setup — and one countdown.
    expect(harness.acquireStreams).toHaveBeenCalledTimes(1)
    expect(recorderFactory.recorders).toHaveLength(1)
    expect(recorderFactory.last().initializeCalls).toHaveLength(1)
    expect(state()).toBe('countdown')
  })

  it('takes a second start once the first has finished setting up', async () => {
    const { result } = mountController({ countdownSeconds: 3 })
    await startTake(result)
    expect(recorderFactory.recorders).toHaveLength(1)

    act(() => { result.current.cancelCountdown() })
    await startTake(result)

    // The guard is per attempt, not a latch that closes the app for good.
    expect(recorderFactory.recorders).toHaveLength(2)
    expect(state()).toBe('countdown')
  })
})

// ESCSUITE-109. A share picker nobody answers, a camera permission prompt left
// on screen, a microphone driver wedged so that getUserMedia never settles:
// `acquireStreams()` then never resolves and never rejects. The app sat in
// 'preparing' with no way out but a reload, and Record — gated on a start being
// on its way — was dead for the rest of the session with nothing said about it.
// The browser APIs take no AbortController, so a deadline is what gives the
// user the app back.
describe('useRecordingController a capture request the browser never answers', () => {
  beforeEach(() => {
    // The deadline is a setTimeout, which this file deliberately leaves real so
    // promise chains settle — so fake it here, and only here, alongside the
    // interval tickers the rest of the file drives.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  })

  /** A request that answers only when the test says so, as a picker does. */
  function parkedAcquire(): () => void {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    harness.acquireStreams.mockImplementation(() => gate.then(() => harness.streams))
    return release
  }

  /**
   * A request that answers only when the test says so, but reports `partial`
   * through `onPartial` the moment it is called — as a picker answered but a
   * camera prompt left sitting does (ESCSUITE-116) — and resolves to `final`
   * once released.
   */
  function parkedAcquireWithPartial(partial: AcquiredDoubles, final: AcquiredDoubles = partial): () => void {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    harness.acquireStreams.mockImplementation((onPartial?: (p: AcquiredDoubles) => void) => {
      onPartial?.(partial)
      return gate.then(() => final)
    })
    return release
  }

  /**
   * A request that never settles at all — nothing else is ever coming — but
   * hands back a way to call its `onPartial` reporter whenever the test
   * likes, before or after the deadline, to pin exactly when a landed stage
   * is released (ESCSUITE-116).
   */
  function parkedAcquireCapturingCallback(): { report: (p: AcquiredDoubles) => void } {
    let onPartialFn: ((p: AcquiredDoubles) => void) | undefined
    const forever = new Promise<never>(() => {})
    harness.acquireStreams.mockImplementation((onPartial?: (p: AcquiredDoubles) => void) => {
      onPartialFn = onPartial
      return forever
    })
    return { report: (p) => onPartialFn?.(p) }
  }

  /** Every track the parked request would eventually hand over. */
  function acquiredTracks(): MediaStreamTrack[] {
    const { screen, webcam, mic } = harness.streams
    return [screen, webcam, mic].flatMap(stream => stream?.getTracks() ?? [])
  }

  /** Let the chain behind a released request run to its end. */
  async function settle(): Promise<void> {
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  /**
   * Start a take and leave it parked on its request. The promise comes back
   * wrapped, because an async function that returns one hands back what it
   * resolves to — and this one never resolves until the clock runs out.
   */
  async function startParked(result: { current: RecordingController }): Promise<{ start: Promise<void> }> {
    let start!: Promise<void>
    await act(async () => { start = result.current.handleStartRecording() })
    expect(state()).toBe('preparing')
    return { start }
  }

  it('cancels a share ended while the microphone is still pending (ESCSUITE-690)', async () => {
    const { result } = mountController({ webcamEnabled: true })
    const track = createTrackDouble('video')
    const webcam = webcamStream()
    const release = parkedAcquireWithPartial({ screen: createStreamDouble([track]), webcam, mic: null })
    const { start } = await startParked(result)
    act(() => track.end())
    expect(state()).toBe('idle')
    expect(track.listenerCount('ended')).toBe(0)
    expect(webcam.getTracks()[0].stop).toHaveBeenCalled()
    release()
    await act(async () => { await start })
    expect(recorderFactory.recorders).toHaveLength(0)
  })

  it('does not start from a display already ended on arrival', async () => {
    const track = createTrackDouble('video')
    Object.defineProperty(track, 'readyState', { value: 'ended' })
    const { result } = mountController({ countdownSeconds: 0 }, { screen: createStreamDouble([track]) })
    await startTake(result)
    expect(state()).toBe('idle')
    expect(track.listenerCount('ended')).toBe(0)
    expect(recorderFactory.recorders).toHaveLength(0)
  })

  it('gives up on the request, says so, and returns the app to idle', async () => {
    const { result } = mountController({ countdownSeconds: 3 })
    const release = parkedAcquire()
    const { start } = await startParked(result)

    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })

    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().notice).toBe(CAPTURE_UNANSWERED)
    // Nothing was built on top of a capture that never arrived.
    expect(recorderFactory.recorders).toHaveLength(0)
    expect(harness.setPreviewStream).not.toHaveBeenCalled()
    expect(useRecorderStore.getState().screenStream).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    // ...and the capture the browser eventually hands over is released, rather
    // than left running behind a UI that says idle.
    release()
    await settle()
    for (const track of acquiredTracks()) {
      expect(track.stop).toHaveBeenCalledTimes(1)
    }
  })

  it('leaves Record working', async () => {
    const { result } = mountController({ countdownSeconds: 3 })
    parkedAcquire()
    const { start } = await startParked(result)

    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })

    // The gate is per attempt: one left raised on this path would brick the
    // button for the rest of the session, which is half of what this fixes.
    harness.acquireStreams.mockResolvedValue(harness.streams)
    await startTake(result)

    expect(recorderFactory.recorders).toHaveLength(1)
    expect(state()).toBe('countdown')
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it.each(['cancel', 'unmount'])(
    'releases each partial input immediately on %s, including late arrivals (ESCSUITE-691)',
    async exit => {
      const { result, unmount } = mountController({ webcamEnabled: true })
      const { report } = parkedAcquireCapturingCallback()
      await startParked(result)
      const screen = screenStreamWithAudio()
      const webcam = webcamStream()
      const mic = micStreamWithTrack()
      report({ screen, webcam: null, mic: null })
      report({ screen, webcam, mic: null })
      const held = [...screen.getTracks(), ...webcam.getTracks()]
      for (const track of held) expect(track.stop).not.toHaveBeenCalled()

      if (exit === 'cancel') act(() => result.current.handleCancelRecording())
      else unmount()
      for (const track of held) expect(track.stop).toHaveBeenCalledTimes(1)
      expect(state()).toBe('idle')
      report({ screen, webcam, mic })
      expect(mic.getTracks()[0].stop).toHaveBeenCalled()
      expect(recorderFactory.recorders).toHaveLength(0)
    }
  )

  it('releases a late camera before the old mic answers and leaves a new take live', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    const { report } = parkedAcquireCapturingCallback()
    await startParked(result)
    const screen = screenStream()
    report({ screen, webcam: null, mic: null })
    act(() => result.current.handleCancelRecording())
    expect(screen.getTracks()[0].stop).toHaveBeenCalledTimes(1)

    harness.acquireStreams.mockResolvedValue(harness.streams)
    await startTake(result)
    const webcam = webcamStream()
    report({ screen, webcam, mic: null })
    expect(webcam.getTracks()[0].stop).toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    expect(state()).toBe('recording')
    expect(recorderFactory.last().dispose).not.toHaveBeenCalled()
    expect(harness.streams.screen!.getTracks()[0].stop).not.toHaveBeenCalled()
  })

  it('says nothing about a take the user had already thrown away', async () => {
    const { result } = mountController({ countdownSeconds: 3 })
    const release = parkedAcquire()
    const { start } = await startParked(result)

    // Escape in 'preparing' — the user gave up long before the clock did.
    act(() => { result.current.handleCancelRecording() })
    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })

    // The notice lives in the module-singleton store, so one raised here would
    // be read out on the next mount about a take nobody was waiting for.
    expect(useRecorderStore.getState().notice).toBeNull()
    expect(state()).toBe('idle')

    release()
    await settle()
    for (const track of acquiredTracks()) {
      expect(track.stop).toHaveBeenCalledTimes(1)
    }
  })

  it('releases what had already landed even for a take thrown away before the deadline (ESCSUITE-116)', async () => {
    // Cancel releases the screen immediately. Crossing the original deadline
    // must neither issue a notice nor release that same partial again.
    const { result } = mountController({ countdownSeconds: 3, webcamEnabled: true })
    const screen = harness.streams.screen!
    const release = parkedAcquireWithPartial({ screen, webcam: null, mic: null })
    const { start } = await startParked(result)

    act(() => { result.current.handleCancelRecording() })
    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })

    for (const track of screen.getTracks()) {
      expect(track.stop).toHaveBeenCalledTimes(1)
    }
    expect(useRecorderStore.getState().notice).toBeNull()
    expect(state()).toBe('idle')

    release()
    await settle()
  })

  it('stays quiet when the request it gave up on fails later', async () => {
    // The other way a request the clock gave up on can end: the picker is
    // finally dismissed, or the camera prompt is denied, and it rejects. There
    // is nothing to release and nothing to say — the user was told when the
    // clock ran out, and a second sentence about it would be about a take they
    // have already moved on from. What must not happen is an unhandled
    // rejection out of a promise nobody is awaiting any more.
    const { result } = mountController({ countdownSeconds: 3 })
    let refuse!: (error: Error) => void
    const gate = new Promise<never>((_resolve, reject) => { refuse = reject })
    harness.acquireStreams.mockImplementation(() => gate)
    const { start } = await startParked(result)

    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })
    expect(useRecorderStore.getState().notice).toBe(CAPTURE_UNANSWERED)

    const refused = new DOMException('Permission denied', 'NotAllowedError')
    await act(async () => { refuse(refused) })
    await settle()

    expect(useRecorderStore.getState().notice).toBe(CAPTURE_UNANSWERED)
    expect(state()).toBe('idle')
    expect(recorderFactory.recorders).toHaveLength(0)
  })

  it('stops the display capture at the deadline, before the parked webcam ever answers (ESCSUITE-116)', async () => {
    const { result } = mountController({ countdownSeconds: 3, webcamEnabled: true })
    const screen = harness.streams.screen!
    const release = parkedAcquireWithPartial({ screen, webcam: null, mic: null })
    const { start } = await startParked(result)

    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })

    // The share bar comes down the moment the clock runs out — not whenever
    // the parked camera prompt is finally settled.
    for (const track of screen.getTracks()) {
      expect(track.stop).toHaveBeenCalledTimes(1)
    }
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().notice).toBe(CAPTURE_UNANSWERED)

    release()
    await settle()
  })

  it('releases the webcam too once it settles after the deadline, on top of the screen already stopped', async () => {
    const { result } = mountController({ countdownSeconds: 3, webcamEnabled: true })
    const screen = harness.streams.screen!
    const webcam = webcamStream()
    const release = parkedAcquireWithPartial(
      { screen, webcam: null, mic: null },
      { screen, webcam, mic: null }
    )
    const { start } = await startParked(result)

    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })
    expect(useRecorderStore.getState().notice).toBe(CAPTURE_UNANSWERED)

    release()
    await settle()

    for (const track of webcam.getTracks()) {
      expect(track.stop).toHaveBeenCalledTimes(1)
    }
    // The screen was already stopped at the deadline; the late-arrival release
    // stops it a second time, which the comment beside it says is a harmless
    // no-op — pin the exact count rather than merely "at least once".
    for (const track of screen.getTracks()) {
      expect(track.stop).toHaveBeenCalledTimes(2)
    }
  })

  it('only releases a stage once it has actually landed, not the instant the clock runs out (ESCSUITE-116)', async () => {
    const { result } = mountController({ countdownSeconds: 3, webcamEnabled: true })
    const screen = harness.streams.screen!
    const { report } = parkedAcquireCapturingCallback()
    const { start } = await startParked(result)

    // The screen lands well before the deadline. Reported through
    // `onPartial`, but the clock has not run out yet — nothing is released
    // just because a stage arrived.
    report({ screen, webcam: null, mic: null })
    for (const track of screen.getTracks()) {
      expect(track.stop).not.toHaveBeenCalled()
    }

    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })

    // Now the clock has run out, and the screen — the only stage reported so
    // far — is released.
    for (const track of screen.getTracks()) {
      expect(track.stop).toHaveBeenCalledTimes(1)
    }
  })

  it('releases a stage that lands only after the deadline, without ever waiting for the rest of the request (ESCSUITE-116)', async () => {
    const { result } = mountController({ countdownSeconds: 3, webcamEnabled: true })
    const screen = harness.streams.screen!
    const webcam = webcamStream()
    const { report } = parkedAcquireCapturingCallback()
    const { start } = await startParked(result)

    report({ screen, webcam: null, mic: null })
    await act(async () => { vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS) })
    await act(async () => { await start })
    expect(useRecorderStore.getState().notice).toBe(CAPTURE_UNANSWERED)

    // The camera prompt is finally answered a minute after the deadline. This
    // request never settles on its own — nothing else is ever coming — so
    // `onPartial` reporting the webcam once `expired` is the only way it is
    // ever released; without it, the camera light would stay on forever.
    report({ screen, webcam, mic: null })

    for (const track of webcam.getTracks()) {
      expect(track.stop).toHaveBeenCalledTimes(1)
    }
  })

  it('never starts the clock for a request that answers at once', async () => {
    const { result } = mountController({ countdownSeconds: 3 })
    await startTake(result)

    // Exactly one timer is left running, and it is the countdown ticker: the
    // deadline is cleared by the request settling, whichever way it settled,
    // because a 60-second timer left armed behind every take is a leak.
    expect(vi.getTimerCount()).toBe(1)
    expect(state()).toBe('countdown')
    act(() => { vi.advanceTimersByTime(3000) })
    expect(recorderFactory.last().start).toHaveBeenCalledTimes(1)
  })
})

// ESCSUITE-466: every take is also kept on the device as it records, and the
// controller decides what becomes of that copy: deleted when the user threw
// the take away or the library has it, kept for the recovery prompt whenever
// the app lost it.
describe('useRecordingController keeping the take on the device (ESCSUITE-466)', () => {
  const lastStore = () => takeStoreFactory.last()

  it('starts a store for each take, describing it, and hands it to the recorder', async () => {
    const { recorder } = await startLiveTake()
    const store = lastStore()
    expect(recorder.takeStore).toBe(store)
    expect(store.journal).toEqual({
      version: 1,
      takeId: expect.any(String),
      startedAt: expect.any(Number),
      recorder: 'mediarecorder',
      captured: { micAcquired: false, separateTracks: false, ...CAPTURED_DEFAULTS },
      systemAudioShared: true,
    })
    await act(async () => {})
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('says the take is not crash-protected where the browser cannot keep it, into a free channel only', async () => {
    takeStoreFactory.available = false
    await startLiveTake()
    await act(async () => {})
    expect(useRecorderStore.getState().notice).toBe(TAKE_NOT_CRASH_PROTECTED)

    // A notice that names something the take is missing keeps the channel.
    takeStoreFactory.available = false
    const view = mountController({ countdownSeconds: 0, microphoneEnabled: true }, { mic: null, micUnavailable: true })
    await startTake(view.result)
    await act(async () => {})
    expect(useRecorderStore.getState().notice).not.toBe(TAKE_NOT_CRASH_PROTECTED)
    expect(useRecorderStore.getState().notice).not.toBeNull()
  })

  it('deletes the copy once a stopped take is saved', async () => {
    const { result } = await startLiveTake()
    await act(async () => { await result.current.handleStopRecording() })
    expect(lastStore().discard).toHaveBeenCalledTimes(1)
    expect(lastStore().release).not.toHaveBeenCalled()
  })

  it('releases the whole take when only a companion write failed', async () => {
    const { result } = await startLiveTake()
    harness.saveRecording.mockResolvedValue({ saved: ['screen'], failed: ['mic'] })
    await act(async () => { await result.current.handleStopRecording() })
    expect(lastStore().release).toHaveBeenCalledTimes(1)
    expect(lastStore().discard).not.toHaveBeenCalled()
  })

  it('keeps the copy for recovery when the save fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = await startLiveTake()
    harness.saveRecording.mockRejectedValue(new Error('quota exceeded'))
    await act(async () => { await result.current.handleStopRecording() })
    expect(lastStore().release).toHaveBeenCalledTimes(1)
    expect(lastStore().discard).not.toHaveBeenCalled()
  })

  it('a stopped take is the save\'s: tearing down afterwards does not touch its copy', async () => {
    let finishSave!: () => void
    const { result, unmount } = await startLiveTake()
    harness.saveRecording.mockImplementation(() => new Promise((resolve) => (finishSave = () => resolve({ saved: ['primary'], failed: [] }))))
    await act(async () => { await result.current.handleStopRecording() })
    unmount()
    expect(lastStore().release).not.toHaveBeenCalled()
    await act(async () => { finishSave() })
    expect(lastStore().discard).toHaveBeenCalledTimes(1)
  })

  it('deletes the copy of a take that is cancelled, live or in its countdown', async () => {
    const { result } = await startLiveTake()
    act(() => { result.current.handleCancelRecording() })
    expect(lastStore().discard).toHaveBeenCalledTimes(1)

    const view = mountController({ countdownSeconds: 3 })
    await startTake(view.result)
    act(() => { view.result.current.cancelCountdown() })
    expect(lastStore().discard).toHaveBeenCalledTimes(1)
    expect(lastStore().release).not.toHaveBeenCalled()
  })

  it('keeps the copy when a started take fails, and says so when the disk was why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { recorder } = await startLiveTake()
    act(() => { recorder.failWith(new TakeStorageError('QuotaExceededError')) })
    expect(lastStore().release).toHaveBeenCalledTimes(1)
    expect(useRecorderStore.getState().notice).toBe(TAKE_STORAGE_FAILED)
  })

  it('deletes the copy when a take fails before it ever started', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const view = mountController({ countdownSeconds: 3 })
    await startTake(view.result)
    act(() => { recorderFactory.last().failWith(new Error('encoder died')) })
    expect(lastStore().discard).toHaveBeenCalledTimes(1)
    expect(lastStore().release).not.toHaveBeenCalled()
  })

  it('deletes the copy when the take fails to start', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    recorderFactory.nextInitializeError = new Error('no encoder')
    const view = mountController({ countdownSeconds: 0 })
    await startTake(view.result)
    expect(lastStore().discard).toHaveBeenCalledTimes(1)
  })

  it('keeps the copy when the screen goes away mid-take', async () => {
    const { unmount } = await startLiveTake()
    unmount()
    expect(lastStore().release).toHaveBeenCalledTimes(1)
    expect(lastStore().discard).not.toHaveBeenCalled()
  })

  // ESCSUITE-703: the copy on disk counts against the free space until it is
  // gone, so an estimate taken before that can leave Record disabled.
  describe('measuring the free space once the copy is dealt with (ESCSUITE-703)', () => {
    /** Hold the latest store's discard or release open, and hand back its settle. */
    function hold(how: 'discard' | 'release'): () => void {
      let settle!: () => void
      lastStore()[how].mockImplementation(() => new Promise<void>((resolve) => { settle = resolve }))
      return () => settle()
    }

    it('waits for a saved take\'s copy to be deleted, without holding the app in saving', async () => {
      const { result } = await startLiveTake()
      const deleted = hold('discard')
      await act(async () => { await result.current.handleStopRecording() })
      expect(state()).toBe('idle')
      expect(harness.refreshStorageSpace).not.toHaveBeenCalled()

      await act(async () => { deleted() })
      expect(harness.refreshStorageSpace).toHaveBeenCalledTimes(1)
    })

    it('measures a copy kept for recovery too, once its files are closed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { result } = await startLiveTake()
      harness.saveRecording.mockRejectedValue(new Error('quota exceeded'))
      const closed = hold('release')
      await act(async () => { await result.current.handleStopRecording() })
      expect(harness.refreshStorageSpace).not.toHaveBeenCalled()

      await act(async () => { closed() })
      expect(harness.refreshStorageSpace).toHaveBeenCalledTimes(1)
    })

    it('measures again once a cancelled take\'s copy is deleted', async () => {
      const { result } = await startLiveTake()
      const deleted = hold('discard')
      act(() => { result.current.handleCancelRecording() })
      expect(harness.refreshStorageSpace).not.toHaveBeenCalled()

      await act(async () => { deleted() })
      expect(harness.refreshStorageSpace).toHaveBeenCalledTimes(1)
    })

    it('measures again once a failed take\'s copy is kept', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { recorder } = await startLiveTake()
      const closed = hold('release')
      act(() => { recorder.failWith(new Error('encoder died')) })
      expect(harness.refreshStorageSpace).not.toHaveBeenCalled()

      await act(async () => { closed() })
      expect(harness.refreshStorageSpace).toHaveBeenCalledTimes(1)
    })
  })

  it('a MediaRecorder take whose copy stops being written says it lost its protection, while it is live', async () => {
    const { result } = await startLiveTake()
    const store = lastStore()
    act(() => { store.failWith(new TakeStorageError('QuotaExceededError')) })
    expect(useRecorderStore.getState().notice).toBe(TAKE_PROTECTION_LOST)
    expect(state()).toBe('recording')

    act(() => { result.current.handleCancelRecording() })
    act(() => { useRecorderStore.getState().setNotice(null) })
    act(() => { store.failWith(new TakeStorageError('late')) })
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('a WebCodecs take leaves its storage failure to the recorder', async () => {
    recorderFactory.recorderType = 'webcodecs'
    await startLiveTake()
    act(() => { lastStore().failWith(new TakeStorageError('QuotaExceededError')) })
    expect(useRecorderStore.getState().notice).toBeNull()
  })
})

// ESCSUITE-474: the screen stays on while a take records, and not a moment after.
describe('screen wake lock', () => {
  function installWakeLock() {
    const released: number[] = []
    const request = vi.fn(async () => {
      const sentinel = Object.assign(new EventTarget(), {
        release: vi.fn(async () => { released.push(request.mock.calls.length) }),
      })
      return sentinel
    })
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } })
    return { request, released }
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'wakeLock')
  })

  it('holds a lock while recording or paused and releases it on Stop', async () => {
    const { request, released } = installWakeLock()
    mountController({ countdownSeconds: 0 })
    expect(request).not.toHaveBeenCalled()

    await act(async () => { useRecorderStore.setState({ state: 'recording' }) })
    expect(request).toHaveBeenCalledExactlyOnceWith('screen')

    await act(async () => { useRecorderStore.setState({ state: 'paused' }) })
    expect(request).toHaveBeenCalledTimes(1)
    expect(released).toEqual([])

    await act(async () => { useRecorderStore.setState({ state: 'saving' }) })
    expect(released).toEqual([1])
  })

  it('releases the lock when the take is abandoned by unmounting', async () => {
    const { request, released } = installWakeLock()
    const view = mountController({ countdownSeconds: 0 })
    await act(async () => { useRecorderStore.setState({ state: 'recording' }) })
    expect(request).toHaveBeenCalledTimes(1)
    view.unmount()
    expect(released).toEqual([1])
  })

  it('records as usual where the API is missing', async () => {
    mountController({ countdownSeconds: 0 })
    await act(async () => { useRecorderStore.setState({ state: 'recording' }) })
    expect(useRecorderStore.getState().state).toBe('recording')
  })
})

// ESCSUITE-566: a take with a region stops after the share picker, before the
// countdown, until the region is drawn; only that region is recorded.
describe('useRecordingController a region of the screen', () => {
  let raf: RafDouble

  beforeEach(() => {
    installCanvasCaptureStreamDouble()
    raf = installRafDouble()
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    useRecorderStore.setState({ captureRegion: null, framing: null })
  })

  afterEach(() => {
    harness.deps.compositorRef.current?.dispose()
    raf.uninstall()
    uninstallCanvasCaptureStreamDouble()
  })

  const RIGHT_HALF = { x: 0.5, y: 0, width: 0.5, height: 1 }

  function screen1080() {
    const track = createTrackDouble('video', { id: 'screen-video', settings: { width: 1920, height: 1080 } })
    return { track, stream: createStreamDouble([track]) }
  }

  /**
   * Start a take and return once it is waiting for its region, with the
   * start's own promise boxed (an async function would otherwise adopt it).
   */
  async function startToFraming(result: { current: RecordingController }): Promise<{ done: Promise<void> }> {
    let done!: Promise<void>
    await act(async () => {
      done = result.current.handleStartRecording()
      for (let i = 0; i < 10; i++) await Promise.resolve()
    })
    return { done }
  }

  async function confirm(
    result: { current: RecordingController },
    started: { done: Promise<void> },
    region: { x: number; y: number; width: number; height: number } | null
  ) {
    await act(async () => {
      result.current.confirmRegion(region)
      await started.done
    })
  }

  it('with the setting off, never stops to frame and passes no crop', async () => {
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: false }, { screen: stream })
    await startTake(result)
    expect(useRecorderStore.getState().framing).toBeNull()
    expect(recorderFactory.last().initializeCalls[0].config).not.toHaveProperty('screenCrop')
  })

  it('waits for the region with the shared screen on the preview, and builds nothing until then', async () => {
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    await startToFraming(result)

    expect(useRecorderStore.getState().framing).toEqual({ sourceWidth: 1920, sourceHeight: 1080 })
    expect(harness.setPreviewStream).toHaveBeenCalledWith(stream)
    expect(state()).toBe('preparing')
    expect(recorderFactory.createRecorder).not.toHaveBeenCalled()
    expect(takeStoreFactory.stores).toHaveLength(0)
    act(() => { result.current.handleCancelRecording() })
  })

  it('on the WebCodecs path, hands the recorder the raw screen and the region in its pixels', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await confirm(result, started, RIGHT_HALF)

    const recorder = recorderFactory.last()
    expect(recorder.initializeCalls[0].screen).toBe(stream)
    expect(recorder.initializeCalls[0].config.screenCrop).toMatchObject({ x: 960, y: 0, width: 960, height: 1080 })
    // The preview (and so the thumbnail) shows the region alone.
    const compositor = harness.deps.compositorRef.current!
    expect(compositor.getCanvas().width).toBe(960)
    expect(compositor.getOutputStream()).toBeNull()
    expect(harness.setIsPiPActive).toHaveBeenCalledWith(true)
    // Remembered for the next take, and the step is over.
    expect(useRecorderStore.getState().captureRegion).toEqual(RIGHT_HALF)
    expect(useRecorderStore.getState().framing).toBeNull()
    expect(state()).toBe('recording')
  })

  it('never takes a region take\'s thumbnail from the whole-screen preview', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    harness.deps.previewRef.current = previewWithFrames()
    const started = await startToFraming(result)
    await confirm(result, started, RIGHT_HALF)
    // The cropped canvas has drawn nothing yet, so only the raw preview is left.
    const blank = document.createElement('canvas')
    blank.width = 0
    vi.spyOn(harness.deps.compositorRef.current!, 'getCanvas').mockReturnValue(blank)

    await act(async () => { await result.current.handleStopRecording() })

    expect(harness.deps.capturedThumbnailRef.current).toBeNull()
  })

  it('keeps a region take on the device like any other (ESCSUITE-466)', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await confirm(result, started, RIGHT_HALF)

    expect(recorderFactory.last().takeStore).toBe(takeStoreFactory.last())
    expect(takeStoreFactory.last().journal.recorder).toBe('webcodecs')
  })

  it('on the MediaRecorder path, records a canvas that holds only the region', async () => {
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await confirm(result, started, RIGHT_HALF)

    const initialized = recorderFactory.last().initializeCalls[0]
    expect(initialized.screen).not.toBe(stream)
    expect(initialized.screen!.getVideoTracks()[0].id).toBe('canvas-video-track')
    expect(initialized.config).not.toHaveProperty('screenCrop')
    const canvas = harness.deps.compositorRef.current!.getCanvas()
    expect([canvas.width, canvas.height]).toEqual([960, 1080])
  })

  it('still stops on the display after confirming a MediaRecorder crop (ESCSUITE-690)', async () => {
    const { track, stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await confirm(result, started, RIGHT_HALF)
    const recorder = recorderFactory.last()
    expect(recorder.initializeCalls[0].screen!.getVideoTracks()[0]).not.toBe(track)
    await act(async () => track.end())
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(harness.saveRecording).toHaveBeenCalledTimes(1)
    expect(track.listenerCount('ended')).toBe(0)
  })

  it('on the MediaRecorder path, records a region wider than 1280 at its own size (AC1)', async () => {
    // The 1280 cap is the composited overlay's; a screen-only MediaRecorder
    // take with no region records the raw screen at full size, so one with a
    // region must not come out smaller than the region drawn.
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await confirm(result, started, { x: 0, y: 0, width: 1, height: 0.5 })

    const canvas = harness.deps.compositorRef.current!.getCanvas()
    expect([canvas.width, canvas.height]).toEqual([1920, 540])
  })

  it('on the WebCodecs path, keeps the preview-only canvas of a wide region capped', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await confirm(result, started, { x: 0, y: 0, width: 1, height: 0.5 })

    expect(recorderFactory.last().initializeCalls[0].config.screenCrop).toMatchObject({ x: 0, y: 0, width: 1920, height: 540 })
    expect(harness.deps.compositorRef.current!.getCanvas().width).toBe(1280)
  })

  it('places a composited picture-in-picture take inside the region', async () => {
    const { stream } = screen1080()
    const { result } = mountController(
      { countdownSeconds: 0, recordRegion: true, webcamEnabled: true },
      { screen: stream, webcam: webcamStream() }
    )
    const started = await startToFraming(result)
    await confirm(result, started, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 })

    const canvas = harness.deps.compositorRef.current!.getCanvas()
    expect([canvas.width, canvas.height]).toEqual([960, 540])
    expect(recorderFactory.last().initializeCalls[0].screen!.getVideoTracks()[0].id).toBe('canvas-video-track')
  })

  it('crops a separate-tracks take\'s screen file, and frames the preview to the region', async () => {
    recorderFactory.recorderType = 'webcodecs'
    recorderFactory.canRecordSeparateTracks = true
    const { stream } = screen1080()
    const webcam = webcamStream()
    const { result } = mountController(
      { countdownSeconds: 0, recordRegion: true, webcamEnabled: true, separateTracks: true },
      { screen: stream, webcam }
    )
    const started = await startToFraming(result)
    await confirm(result, started, RIGHT_HALF)

    const initialized = recorderFactory.last().initializeCalls[0]
    expect(initialized.config.separateTracks).toBe(true)
    expect(initialized.screen).toBe(stream)
    expect(initialized.webcam).toBe(webcam)
    expect(initialized.config.screenCrop).toMatchObject({ x: 960, y: 0, width: 960, height: 1080 })
    expect(harness.deps.compositorRef.current!.getCanvas().width).toBe(960)
  })

  it('records the whole screen, and forgets the region, when confirmed without one', async () => {
    recorderFactory.recorderType = 'webcodecs'
    useRecorderStore.setState({ captureRegion: RIGHT_HALF })
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await confirm(result, started, null)

    expect(recorderFactory.last().initializeCalls[0].config).not.toHaveProperty('screenCrop')
    expect(harness.deps.compositorRef.current).toBeNull()
    expect(useRecorderStore.getState().captureRegion).toBeNull()
  })

  it('a cancel while framing releases the capture, builds nothing, and frees Record', async () => {
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await act(async () => {
      result.current.handleCancelRecording()
      await started.done
    })

    expect(state()).toBe('idle')
    expect(harness.stopAllStreams).toHaveBeenCalled()
    expect(useRecorderStore.getState().framing).toBeNull()
    expect(recorderFactory.createRecorder).not.toHaveBeenCalled()

    // Record works again straight away.
    const again = await startToFraming(result)
    expect(useRecorderStore.getState().framing).not.toBeNull()
    await confirm(result, again, RIGHT_HALF)
    expect(recorderFactory.createRecorder).toHaveBeenCalledTimes(1)
  })

  it('a share that ends while framing cancels the take', async () => {
    const { track, stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await act(async () => {
      track.end()
      await started.done
    })

    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().framing).toBeNull()
    expect(recorderFactory.createRecorder).not.toHaveBeenCalled()
  })

  it('the teardown ends a framing step nobody can see any more', async () => {
    const { stream } = screen1080()
    const { result, unmount } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    unmount()
    await act(async () => { await started.done })

    expect(useRecorderStore.getState().framing).toBeNull()
    expect(recorderFactory.createRecorder).not.toHaveBeenCalled()
  })

  /** The page's preview `<video>`, showing `stream` at `width`×`height`. */
  function previewShowing(stream: MediaStream, width: number, height: number) {
    const video = document.createElement('video')
    Object.defineProperty(video, 'srcObject', { value: stream, writable: true, configurable: true })
    const resize = (w: number, h: number) => {
      Object.defineProperty(video, 'videoWidth', { value: w, configurable: true })
      Object.defineProperty(video, 'videoHeight', { value: h, configurable: true })
    }
    resize(width, height)
    return {
      video,
      /** The shared window changes size: the element reports it as a `resize` event. */
      resizeTo(w: number, h: number) {
        resize(w, h)
        video.dispatchEvent(new Event('resize'))
      },
    }
  }

  // QC, ESCSUITE-566: the crop was worked out from the track's settings, with
  // a 1920×1080 guess when they had no size, so the rectangle recorded was not
  // the one drawn whenever the real frame was another size.
  it('works the crop out against the frame the preview really shows, not a guessed size', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const track = createTrackDouble('video', { id: 'screen-video', settings: {} })
    const stream = createStreamDouble([track])
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    harness.deps.previewRef.current = previewShowing(stream, 2560, 1440).video
    const started = await startToFraming(result)

    expect(useRecorderStore.getState().framing).toEqual({ sourceWidth: 2560, sourceHeight: 1440 })
    await confirm(result, started, RIGHT_HALF)

    expect(recorderFactory.last().initializeCalls[0].config.screenCrop).toMatchObject({ x: 1280, y: 0, width: 1280, height: 1440 })
  })

  it('follows a shared window resized while the region is being drawn', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const preview = previewShowing(stream, 1920, 1080)
    harness.deps.previewRef.current = preview.video
    const started = await startToFraming(result)

    act(() => preview.resizeTo(1280, 720))
    expect(useRecorderStore.getState().framing).toEqual({ sourceWidth: 1280, sourceHeight: 720 })
    await confirm(result, started, RIGHT_HALF)

    expect(recorderFactory.last().initializeCalls[0].config.screenCrop).toMatchObject({ x: 640, y: 0, width: 640, height: 720 })
    // The step is over: a later resize changes nothing.
    act(() => preview.resizeTo(800, 600))
    expect(useRecorderStore.getState().framing).toBeNull()
  })

  it('starts from the settings\' size, or a 1920×1080 guess, until the preview shows a frame', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const track = createTrackDouble('video', { id: 'screen-video', settings: {} })
    const stream = createStreamDouble([track])
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const preview = previewShowing(stream, 0, 0)
    harness.deps.previewRef.current = preview.video
    const started = await startToFraming(result)
    expect(useRecorderStore.getState().framing).toEqual({ sourceWidth: 1920, sourceHeight: 1080 })

    // Its first frame brings the real size; the same size again changes nothing.
    act(() => {
      preview.resizeTo(1280, 720)
      preview.video.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(useRecorderStore.getState().framing).toEqual({ sourceWidth: 1280, sourceHeight: 720 })
    await confirm(result, started, RIGHT_HALF)
    expect(recorderFactory.last().initializeCalls[0].config.screenCrop).toMatchObject({ x: 640, y: 0, width: 640, height: 720 })
  })

  it('ignores a preview that is not showing the shared screen', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const other = previewShowing(createStreamDouble([]), 640, 480)
    harness.deps.previewRef.current = other.video
    const started = await startToFraming(result)
    act(() => other.resizeTo(800, 600))
    expect(useRecorderStore.getState().framing).toEqual({ sourceWidth: 1920, sourceHeight: 1080 })
    await confirm(result, started, RIGHT_HALF)

    expect(recorderFactory.last().initializeCalls[0].config.screenCrop).toMatchObject({ x: 960, y: 0, width: 960, height: 1080 })
  })

  // QC, ESCSUITE-566: the crop carries the frame size and the shared surface
  // it was fitted against, so every path can black out a frame that no
  // longer matches them (see `RegionGuard`).
  it('hands the recorder the frame size and surface the region was drawn on', async () => {
    recorderFactory.recorderType = 'webcodecs'
    const track = createTrackDouble('video', {
      id: 'screen-video',
      settings: { width: 1920, height: 1080, displaySurface: 'window', deviceId: 'window:7:0' } as MediaTrackSettings,
    })
    const stream = createStreamDouble([track])
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    harness.deps.previewRef.current = previewShowing(stream, 2560, 1440).video
    const started = await startToFraming(result)
    await confirm(result, started, RIGHT_HALF)

    expect(recorderFactory.last().initializeCalls[0].config.screenCrop).toEqual({
      x: 1280,
      y: 0,
      width: 1280,
      height: 1440,
      basis: { frameWidth: 2560, frameHeight: 1440, surface: 'window|window:7:0' },
    })
  })

  // QC, ESCSUITE-566: a MediaRecorder region take records the compositor's
  // canvas. Without it the recorder would be handed the raw screen, and
  // record all of it: the take is called off instead.
  it('on the MediaRecorder path, calls the take off rather than record the whole screen without the region canvas', async () => {
    vi.spyOn(Compositor.prototype, 'getOutputStream').mockReturnValue(null)
    const { stream } = screen1080()
    const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
    const started = await startToFraming(result)
    await confirm(result, started, RIGHT_HALF)

    expect(recorderFactory.last().initializeCalls).toHaveLength(0)
    expect(recorderFactory.last().start).not.toHaveBeenCalled()
    expect(state()).toBe('idle')
    expect(useRecorderStore.getState().notice).toBe('The recording could not be started.')
    expect(harness.stopAllStreams).toHaveBeenCalled()
  })

  it('a confirm with no framing step waiting does nothing', async () => {
    const { result } = mountController({ countdownSeconds: 0 })
    act(() => { result.current.confirmRegion(RIGHT_HALF) })
    expect(useRecorderStore.getState().captureRegion).toBeNull()
  })

  // ESCSUITE-571: a take that loses its region records black for the rest of
  // the take, and says so the moment it happens, once per take.
  describe('when the region is lost mid-take', () => {
    /** The handler the compositor of the current take was given. */
    function compositorHandler(spy: ReturnType<typeof vi.spyOn>): () => void {
      const handler = spy.mock.calls.at(-1)?.[0] as (() => void) | null | undefined
      if (!handler) throw new Error('the compositor was given no region-lost handler')
      return handler
    }

    it('on the WebCodecs path, says so once, whichever of the recorder and the preview finds out', async () => {
      recorderFactory.recorderType = 'webcodecs'
      const spy = vi.spyOn(Compositor.prototype, 'setRegionLostHandler')
      const { stream } = screen1080()
      const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
      const started = await startToFraming(result)
      await confirm(result, started, RIGHT_HALF)
      expect(useRecorderStore.getState().notice).toBeNull()

      act(() => { recorderFactory.last().callbacks.onRegionLost?.() })
      expect(useRecorderStore.getState().notice).toBe(REGION_LOST)

      // Once per take: the preview's own guard, or the recorder again, says nothing more.
      act(() => { useRecorderStore.getState().setNotice(null) })
      act(() => {
        recorderFactory.last().callbacks.onRegionLost?.()
        compositorHandler(spy)()
      })
      expect(useRecorderStore.getState().notice).toBeNull()
    })

    it('on the MediaRecorder path, says so when the recorded canvas goes black', async () => {
      const spy = vi.spyOn(Compositor.prototype, 'setRegionLostHandler')
      const { stream } = screen1080()
      const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
      const started = await startToFraming(result)
      await confirm(result, started, RIGHT_HALF)

      act(() => { compositorHandler(spy)() })
      expect(useRecorderStore.getState().notice).toBe(REGION_LOST)
    })

    it('says so again in the next take, and never for a take that is over', async () => {
      recorderFactory.recorderType = 'webcodecs'
      const spy = vi.spyOn(Compositor.prototype, 'setRegionLostHandler')
      const { stream } = screen1080()
      const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
      let started = await startToFraming(result)
      await confirm(result, started, RIGHT_HALF)
      const first = recorderFactory.last()
      const firstPreview = compositorHandler(spy)
      act(() => { first.callbacks.onRegionLost?.() })
      await act(async () => { await result.current.handleStopRecording() })
      await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })
      expect(state()).toBe('idle')

      started = await startToFraming(result)
      await confirm(result, started, RIGHT_HALF)
      expect(recorderFactory.last()).not.toBe(first)
      expect(useRecorderStore.getState().notice).toBeNull()
      // The last take's recorder and preview belong to nobody now.
      act(() => {
        first.callbacks.onRegionLost?.()
        firstPreview()
      })
      expect(useRecorderStore.getState().notice).toBeNull()

      act(() => { recorderFactory.last().callbacks.onRegionLost?.() })
      expect(useRecorderStore.getState().notice).toBe(REGION_LOST)
    })

    it('says nothing for the last take while the next one is still being set up', async () => {
      recorderFactory.recorderType = 'webcodecs'
      const spy = vi.spyOn(Compositor.prototype, 'setRegionLostHandler')
      const { stream } = screen1080()
      const { result } = mountController({ countdownSeconds: 0, recordRegion: true }, { screen: stream })
      let started = await startToFraming(result)
      await confirm(result, started, RIGHT_HALF)
      // The first take ends with its region intact: its handler never fired.
      const first = recorderFactory.last()
      const firstPreview = compositorHandler(spy)
      await act(async () => { await result.current.handleStopRecording() })
      await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })
      expect(state()).toBe('idle')
      // Over and saved: its guards say nothing now.
      act(() => {
        first.callbacks.onRegionLost?.()
        firstPreview()
      })
      expect(useRecorderStore.getState().notice).toBeNull()

      // The next take waits for its region: the first take's recorder is still
      // the one in the ref, as nothing has replaced it yet.
      started = await startToFraming(result)
      expect(state()).toBe('preparing')
      act(() => {
        first.callbacks.onRegionLost?.()
        firstPreview()
      })
      expect(useRecorderStore.getState().notice).toBeNull()

      await confirm(result, started, RIGHT_HALF)
      expect(useRecorderStore.getState().notice).toBeNull()
    })
  })
})

// ESCSUITE-567: M (or the flag button) marks the moment, on the take's
// recorded clock — the recorder's own `getDuration()`, which leaves pauses out
// (the arithmetic itself: `core/takeMarks.test.ts`).
describe('useRecordingController marks', () => {
  function marks(): number[] {
    return useRecorderStore.getState().takeMarks
  }

  it('marks the recorder’s recorded time, into the store and the take’s copy on disk', async () => {
    const { result, recorder } = await startLiveTake()
    recorder.duration = 2.0004
    act(() => { result.current.handleMark() })
    recorder.duration = 5.5
    act(() => { result.current.handleMark() })

    expect(marks()).toEqual([2, 5.5])
    expect(takeStoreFactory.last().marks).toEqual([2, 5.5])
  })

  it('marks nothing while paused, and goes on from the recorded clock after a resume', async () => {
    const { result, recorder } = await startLiveTake()
    recorder.duration = 3
    act(() => { result.current.handlePauseRecording() })
    expect(state()).toBe('paused')
    act(() => { result.current.handleMark() })
    expect(marks()).toEqual([])

    act(() => { result.current.handleResumeRecording() })
    recorder.duration = 3.25
    act(() => { result.current.handleMark() })
    expect(marks()).toEqual([3.25])
  })

  it('marks nothing when idle or during the countdown', async () => {
    const { result } = mountController({ countdownSeconds: 3 })
    act(() => { result.current.handleMark() })
    await startTake(result)
    expect(state()).toBe('countdown')
    act(() => { result.current.handleMark() })
    expect(marks()).toEqual([])
    expect(takeStoreFactory.last().marks).toEqual([])
  })

  it('starts every take with no marks, and keeps the last take’s until then for its save', async () => {
    const { result, recorder } = await startLiveTake()
    recorder.duration = 1
    act(() => { result.current.handleMark() })
    await act(async () => { recorder.callbacks.onStop?.(recorder.stopBlob) })
    // The save reads them from the store (useRecordingSave), after onStop.
    expect(marks()).toEqual([1])

    await startTake(result)
    expect(marks()).toEqual([])
  })
})
