// ESCSUITE-515: "Record voice-over" — the control under the transport and the
// hook behind it. The microphone, MediaRecorder and the Web Audio meter are
// doubles; the import is `processMediaFile`'s double, so what is asserted is
// what the control hands the library and the timeline.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { isEmbedded } from '@escapesuite/shared/config'
import { isStorageUnavailable, requestStoragePersistence } from '@escapesuite/shared/storage'
import { addClip, resetStoreForTest, store } from '../../test/fixtures/projectStore'
import { processMediaFile } from '../../core/videoProcessor'
import {
  MICROPHONE_BLOCKED_BY_PAGE,
  MICROPHONE_BLOCKED_EMBEDDED,
  MICROPHONE_BUSY,
  MICROPHONE_REFUSED,
  MICROPHONE_REFUSED_EMBEDDED,
  MICROPHONE_UNSUPPORTED,
  NOTHING_RECORDED,
  NO_MICROPHONE,
  VOICE_OVER_DEVICE_KEY,
  VOICE_OVER_NOT_SAVED,
  VOICE_OVER_PROJECT_CHANGED,
  VOICE_OVER_TRANSPORT_NOTE,
} from '../../core/voiceOver'
import { STORAGE_QUOTA_MESSAGE } from '../../core/storageErrors'
import type { SourceVideo } from '../../store/types'
import { useEditorStore } from '../../store/projectStore'
import { VoiceOverControl } from './VoiceOverControl'
import { PlaybackControls } from './PlaybackControls'

/** Call `onChange` with each change of `isPlaying`; returns the unsubscribe. */
function watchPlaying(onChange: (playing: boolean) => void): () => void {
  return useEditorStore.subscribe((state, previous) => {
    if (state.isPlaying !== previous.isPlaying) onChange(state.isPlaying)
  })
}

vi.mock('../../core/videoProcessor', () => ({ processMediaFile: vi.fn() }))
vi.mock('@escapesuite/shared/config', async (original) => ({
  ...(await original<typeof import('@escapesuite/shared/config')>()),
  isEmbedded: vi.fn(() => false),
}))
vi.mock('@escapesuite/shared/storage', async (original) => ({
  ...(await original<typeof import('@escapesuite/shared/storage')>()),
  requestStoragePersistence: vi.fn(async () => true),
  isStorageUnavailable: vi.fn(() => false),
}))

/** One `MediaRecorder` the control built. */
class RecorderDouble {
  static isTypeSupported = vi.fn((type: string) => type === 'audio/webm;codecs=opus')
  static made: RecorderDouble[] = []
  static chunk: Blob = new Blob(['opus'], { type: 'audio/webm' })
  state: RecordingState = 'inactive'
  mimeType: string
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  start = vi.fn(() => {
    this.state = 'recording'
  })
  stop = vi.fn(() => {
    this.state = 'inactive'
    this.ondataavailable?.({ data: RecorderDouble.chunk })
    this.onstop?.()
  })
  constructor(
    readonly stream: MediaStream,
    options?: MediaRecorderOptions
  ) {
    this.mimeType = options?.mimeType ?? ''
    RecorderDouble.made.push(this)
  }
}

const track = { stop: vi.fn() }
const stream = { getTracks: () => [track] } as unknown as MediaStream
const analyser = {
  fftSize: 0,
  frequencyBinCount: 2,
  getByteFrequencyData: vi.fn((data: Uint8Array) => data.fill(64)),
}
const context = {
  createAnalyser: vi.fn(() => analyser),
  createMediaStreamSource: vi.fn(() => ({ connect: vi.fn() })),
  resume: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
}

let mediaDevices: {
  getUserMedia: ReturnType<typeof vi.fn>
  enumerateDevices: ReturnType<typeof vi.fn>
  addEventListener: ReturnType<typeof vi.fn>
  removeEventListener: ReturnType<typeof vi.fn>
} | undefined

const recorded: SourceVideo = {
  id: 'vo-1',
  name: 'Voice-over 1.webm',
  duration: 2.5,
  width: 0,
  height: 0,
  frameRate: 0,
  mimeType: 'audio/webm',
  size: 4,
  mediaType: 'audio',
}

beforeEach(() => {
  vi.useFakeTimers()
  resetStoreForTest()
  RecorderDouble.made = []
  RecorderDouble.chunk = new Blob(['opus'], { type: 'audio/webm' })
  vi.stubGlobal('MediaRecorder', RecorderDouble)
  vi.stubGlobal('AudioContext', vi.fn(function AudioContextDouble() { return context }))
  mediaDevices = {
    getUserMedia: vi.fn(async () => stream),
    enumerateDevices: vi.fn(async () => [
      { kind: 'audioinput', deviceId: 'mic-usb', label: 'USB microphone', groupId: 'g' },
    ]),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, get: () => mediaDevices })
  vi.mocked(processMediaFile).mockResolvedValue({ ...recorded })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.mocked(isEmbedded).mockReturnValue(false)
  localStorage.clear()
  delete (document as { featurePolicy?: unknown }).featurePolicy
})

const recordButton = () => screen.getByRole('button', { name: 'Record voice-over' })

async function renderControl(): Promise<void> {
  render(<VoiceOverControl />)
  await act(async () => {})
}

/** Press Record and let the microphone open. */
async function press(): Promise<void> {
  await act(async () => {
    fireEvent.click(recordButton())
  })
}

/** Run the 3-2-1 countdown to the start of recording. */
async function countDown(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
  }
}

async function stopRecording(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Stop voice-over' }))
  })
  await act(async () => {})
}

describe('VoiceOverControl: a recording', () => {
  it('counts down from 3, records from the playhead while the preview plays, and places the clip there', async () => {
    addClip('clip1', 0, 10)
    store().setCurrentTime(2)
    await renderControl()

    await press()
    expect(mediaDevices!.getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
    expect(screen.getByRole('status')).toHaveTextContent('Recording starts in 3')
    expect(screen.getByRole('meter', { name: 'Microphone level' })).toBeInTheDocument()
    expect(RecorderDouble.made).toHaveLength(0)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByRole('status')).toHaveTextContent('Recording starts in 2')
    expect(store().isPlaying).toBe(false)

    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    const [recorder] = RecorderDouble.made
    expect(recorder.start).toHaveBeenCalled()
    expect(recorder.mimeType).toBe('audio/webm;codecs=opus')
    expect(store().isPlaying).toBe(true)
    expect(store().previewMuted).toBe(true)
    expect(store().loopSuspended).toBe(true)
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(screen.getByRole('status')).toHaveTextContent('Recording voice-over 0:02')

    // The playhead moves while recording; the clip lands where it started.
    store().setCurrentTime(4.5)
    await stopRecording()

    const [file] = vi.mocked(processMediaFile).mock.calls[0]
    expect(file.name).toBe('Voice-over 1.webm')
    expect(file.type).toBe('audio/webm')
    expect(store().sourceVideos.map((v) => v.id)).toContain('vo-1')
    const clip = store().project.timeline.clips.find((c) => c.sourceVideoId === 'vo-1')!
    expect(clip.timelinePosition).toBe(2)
    expect(clip.duration).toBe(2.5)
    expect(clip.endTime).toBe(2.5)
    expect(clip.trackId).not.toBe(store().project.timeline.clips[0].trackId)
    expect(requestStoragePersistence).toHaveBeenCalled()

    // Everything is given back: the sound, the loop, the microphone, playback.
    expect(store().isPlaying).toBe(false)
    expect(store().previewMuted).toBe(false)
    expect(store().loopSuspended).toBe(false)
    expect(track.stop).toHaveBeenCalled()
    expect(context.close).toHaveBeenCalled()
    expect(recordButton()).toBeEnabled()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('pauses a playing preview at the press, then starts a fresh, silent run at the playhead', async () => {
    addClip('clip1', 0, 10)
    store().setCurrentTime(3)
    store().setIsPlaying(true)
    await renderControl()
    const runs: boolean[] = []
    const stopWatching = watchPlaying((playing) => runs.push(playing))

    await press()
    expect(store().isPlaying).toBe(false)
    await countDown()
    stopWatching()
    // Paused at the press and played again at the start: the render loop
    // starts a new run, which reads the mute as it gives each clip its sound.
    expect(runs).toEqual([false, true])
    expect(store().isPlaying).toBe(true)
    expect(store().previewMuted).toBe(true)

    await stopRecording()
    const clip = store().project.timeline.clips.find((c) => c.sourceVideoId === 'vo-1')!
    expect(clip.timelinePosition).toBe(3)
  })

  it('keeps the preview paused when Space plays it during the countdown', async () => {
    addClip('clip1', 0, 10)
    store().setCurrentTime(2)
    await renderControl()
    await press()
    await act(async () => {
      store().setIsPlaying(true)
    })
    expect(store().isPlaying).toBe(false)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    await act(async () => {
      store().setIsPlaying(true)
    })
    expect(store().isPlaying).toBe(false)
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(store().isPlaying).toBe(true)
    expect(store().previewMuted).toBe(true)
    await stopRecording()
    const clip = store().project.timeline.clips.find((c) => c.sourceVideoId === 'vo-1')!
    expect(clip.timelinePosition).toBe(2)
  })

  it('lets the preview play again once a countdown is cancelled', async () => {
    addClip('clip1', 0, 10)
    await renderControl()
    await press()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel voice-over' }))
    })
    store().setIsPlaying(true)
    expect(store().isPlaying).toBe(true)
  })

  it('is taken off the timeline by one undo, keeping the recording in the library', async () => {
    addClip('clip1', 0, 10)
    await renderControl()
    const before = store().project.timeline.clips.length

    await press()
    await countDown()
    await stopRecording()
    expect(store().project.timeline.clips).toHaveLength(before + 1)

    store().undo()
    expect(store().project.timeline.clips).toHaveLength(before)
    expect(store().sourceVideos.some((v) => v.id === 'vo-1')).toBe(true)
  })

  it('leaves the timeline audible when the user unticks the mute, with the headphones note', async () => {
    addClip('clip1', 0, 10)
    await renderControl()
    expect(screen.getByText(/wear headphones and untick this/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Mute timeline while recording' }))
    expect(screen.getByText('Wear headphones, or the microphone will record the timeline too.')).toBeInTheDocument()
    await press()
    await countDown()
    expect(store().isPlaying).toBe(true)
    expect(store().previewMuted).toBe(false)
    expect(screen.getByRole('checkbox', { name: 'Mute timeline while recording' })).toBeDisabled()
  })

  it('records without playing on an empty timeline, at the playhead', async () => {
    await renderControl()
    await press()
    await countDown()
    expect(store().isPlaying).toBe(false)
    await stopRecording()
    const clip = store().project.timeline.clips.find((c) => c.sourceVideoId === 'vo-1')!
    expect(clip.timelinePosition).toBe(0)
  })

  it('keeps a loop the store already had suspended', async () => {
    await renderControl()
    store().setLoopSuspended(true)
    await press()
    await countDown()
    await stopRecording()
    expect(store().loopSuspended).toBe(true)
  })

  it('shows the microphone level', async () => {
    let frame: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frame = callback
      return 1
    }))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    await renderControl()
    await press()
    await act(async () => frame?.(0))
    expect(screen.getByRole('meter', { name: 'Microphone level' })).toHaveAttribute('value', '0.5')
  })

  it('opens the microphone once for a double press', async () => {
    await renderControl()
    await act(async () => {
      fireEvent.click(recordButton())
      fireEvent.click(recordButton())
    })
    expect(mediaDevices!.getUserMedia).toHaveBeenCalledTimes(1)
  })

  it('does not mind a meter that fails to close', async () => {
    context.close.mockRejectedValueOnce(new Error('closed already'))
    await renderControl()
    await press()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel voice-over' }))
    })
    expect(recordButton()).toBeEnabled()
  })

  it('records with no meter when Web Audio cannot be built', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('AudioContext', vi.fn(function Broken() { throw new Error('no audio') }))
    await renderControl()
    await press()
    await countDown()
    expect(RecorderDouble.made[0].start).toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  })

  it('lets the browser pick the type when none of the listed ones records', async () => {
    RecorderDouble.isTypeSupported.mockReturnValue(false)
    await renderControl()
    await press()
    await countDown()
    expect(RecorderDouble.made[0].mimeType).toBe('')
    await stopRecording()
    expect(vi.mocked(processMediaFile).mock.calls[0][0].type).toBe('audio/webm')
    RecorderDouble.isTypeSupported.mockImplementation((type: string) => type === 'audio/webm;codecs=opus')
  })
})

describe('VoiceOverControl: cancelling and leaving', () => {
  it('cancels during the countdown: nothing recorded, the microphone closed', async () => {
    await renderControl()
    await press()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel voice-over' }))
    })
    await countDown()
    expect(RecorderDouble.made).toHaveLength(0)
    expect(track.stop).toHaveBeenCalled()
    expect(recordButton()).toBeEnabled()
  })

  it('closes a microphone that opens after a cancel', async () => {
    let open: (value: MediaStream) => void = () => {}
    mediaDevices!.getUserMedia.mockImplementation(() => new Promise<MediaStream>((resolve) => { open = resolve }))
    await renderControl()
    await press()
    expect(recordButton()).toBeDisabled()
    cleanup()
    await act(async () => open(stream))
    expect(track.stop).toHaveBeenCalled()
    expect(RecorderDouble.made).toHaveLength(0)
  })

  it('ignores a refusal that arrives after leaving', async () => {
    let refuse: (error: unknown) => void = () => {}
    mediaDevices!.getUserMedia.mockImplementation(() => new Promise<MediaStream>((_, reject) => { refuse = reject }))
    await renderControl()
    await press()
    cleanup()
    await act(async () => refuse(new DOMException('no', 'NotAllowedError')))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('discards a recording left mid-way, and gives the preview its sound back', async () => {
    addClip('clip1', 0, 10)
    await renderControl()
    await press()
    await countDown()
    const [recorder] = RecorderDouble.made
    cleanup()
    expect(recorder.stop).toHaveBeenCalled()
    await act(async () => {})
    expect(processMediaFile).not.toHaveBeenCalled()
    expect(store().previewMuted).toBe(false)
    expect(store().isPlaying).toBe(false)
  })

  it('gives the preview its sound back and keeps the recording when the recorder stops on its own', async () => {
    addClip('clip1', 0, 10)
    store().setCurrentTime(1)
    await renderControl()
    await press()
    await countDown()
    expect(store().previewMuted).toBe(true)
    // The microphone is unplugged: the browser stops the recorder itself.
    await act(async () => {
      RecorderDouble.made[0].stop()
    })
    await act(async () => {})
    expect(store().previewMuted).toBe(false)
    expect(store().loopSuspended).toBe(false)
    expect(store().isPlaying).toBe(false)
    expect(track.stop).toHaveBeenCalled()
    const clip = store().project.timeline.clips.find((c) => c.sourceVideoId === 'vo-1')!
    expect(clip.timelinePosition).toBe(1)
    expect(recordButton()).toBeEnabled()
  })

  it('reads "Saving" while a recording the recorder stopped itself is imported', async () => {
    let imported: (value: SourceVideo) => void = () => {}
    vi.mocked(processMediaFile).mockImplementationOnce(() => new Promise<SourceVideo>((resolve) => { imported = resolve }))
    await renderControl()
    await press()
    await countDown()
    await act(async () => {
      RecorderDouble.made[0].stop()
    })
    expect(screen.getByRole('status')).toHaveTextContent('Saving voice-over…')
    expect(screen.getByRole('button', { name: 'Stop voice-over' })).toBeDisabled()
    await act(async () => imported({ ...recorded }))
    expect(recordButton()).toBeEnabled()
  })

  it('stops at another project and keeps the recording in the library only', async () => {
    addClip('clip1', 0, 10)
    await renderControl()
    await press()
    await countDown()
    const [recorder] = RecorderDouble.made
    await act(async () => {
      store().resetProject()
    })
    await act(async () => {})
    expect(recorder.stop).toHaveBeenCalled()
    expect(store().previewMuted).toBe(false)
    expect(store().sourceVideos.some((v) => v.id === 'vo-1')).toBe(true)
    expect(store().project.timeline.clips).toHaveLength(0)
    expect(screen.getByRole('alert')).toHaveTextContent(VOICE_OVER_PROJECT_CHANGED)
    expect(track.stop).toHaveBeenCalled()
  })

  it('does nothing for a second Stop that lands before the button changes', async () => {
    await renderControl()
    await press()
    await countDown()
    const stopButton = screen.getByRole('button', { name: 'Stop voice-over' })
    await act(async () => {
      fireEvent.click(stopButton)
      fireEvent.click(stopButton)
    })
    await act(async () => {})
    expect(RecorderDouble.made[0].stop).toHaveBeenCalledTimes(1)
    expect(processMediaFile).toHaveBeenCalledTimes(1)
  })

  it('closes the microphone when left during the countdown', async () => {
    await renderControl()
    await press()
    cleanup()
    expect(track.stop).toHaveBeenCalled()
  })
})

// ESCSUITE-600: a user's pause or seek mid-recording stops the recording and
// places the clip as Stop does, so what is said after it never lands out of
// step with the picture. The preview's own stop at the end of the timeline
// (the render loop writes `isPlaying: false`, then the end time) does not.
describe('VoiceOverControl: pausing or seeking while recording (ESCSUITE-600)', () => {
  const START = 2

  /** Record from START on a 10 s timeline, with the transport mounted, and let it run 1 s. */
  async function recordWithTransport(): Promise<RecorderDouble> {
    addClip('clip1', 0, 10)
    store().setCurrentTime(START)
    render(
      <>
        <PlaybackControls />
        <VoiceOverControl />
      </>
    )
    await act(async () => {})
    await press()
    await countDown()
    expect(store().isPlaying).toBe(true)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    // The render loop's own position write: playback, not a seek.
    store().setCurrentTime(START + 1)
    return RecorderDouble.made[0]
  }

  /** The recording ended as Stop ends it: one clip at the start position, everything given back. */
  async function expectStoppedAndPlaced(recorder: RecorderDouble): Promise<void> {
    await act(async () => {})
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(processMediaFile).toHaveBeenCalledTimes(1)
    const clip = store().project.timeline.clips.find((c) => c.sourceVideoId === 'vo-1')!
    expect(clip.timelinePosition).toBe(START)
    expect(store().isPlaying).toBe(false)
    expect(store().previewMuted).toBe(false)
    expect(store().loopSuspended).toBe(false)
    expect(track.stop).toHaveBeenCalled()
    expect(recordButton()).toBeEnabled()
  }

  it('stops when Space pauses the preview', async () => {
    const recorder = await recordWithTransport()
    await act(async () => {
      fireEvent.keyDown(window, { code: 'Space' })
    })
    await expectStoppedAndPlaced(recorder)
    expect(store().currentTime).toBe(START + 1)
  })

  it('stops when the transport’s pause button is pressed', async () => {
    const recorder = await recordWithTransport()
    await act(async () => {
      fireEvent.click(screen.getByTitle('Pause (Space)'))
    })
    await expectStoppedAndPlaced(recorder)
  })

  it.each([
    ['ArrowLeft', START + 29 / 30],
    ['ArrowRight', START + 31 / 30],
    ['Home', 0],
    ['End', 10],
  ])('stops when %s moves the playhead, which lands where the key put it', async (code, landsAt) => {
    const recorder = await recordWithTransport()
    await act(async () => {
      fireEvent.keyDown(window, { code })
    })
    await expectStoppedAndPlaced(recorder)
    expect(store().currentTime).toBeCloseTo(landsAt, 9)
  })

  it('stops on a seek made without a pause (a timeline or ruler click, a "Go to")', async () => {
    const recorder = await recordWithTransport()
    await act(async () => {
      useEditorStore.getState().seekTo(7)
    })
    await expectStoppedAndPlaced(recorder)
    expect(store().currentTime).toBe(7)
  })

  it('stops on a seek to the time the store already holds', async () => {
    const recorder = await recordWithTransport()
    await act(async () => {
      useEditorStore.getState().seekTo(useEditorStore.getState().currentTime)
    })
    await expectStoppedAndPlaced(recorder)
  })

  it('stops on a jump to a marker', async () => {
    store().addMarker(6)
    const recorder = await recordWithTransport()
    await act(async () => {
      useEditorStore.getState().goToNextMarker()
    })
    await expectStoppedAndPlaced(recorder)
    expect(store().currentTime).toBe(6)
  })

  it('keeps recording through the preview’s own position writes', async () => {
    const recorder = await recordWithTransport()
    for (const time of [3.2, 3.4, 3.6]) store().setCurrentTime(time)
    await act(async () => {})
    expect(recorder.stop).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(/^Recording voice-over/)
  })

  it('keeps recording when the preview stops itself at the end of the timeline, and Stop then places it', async () => {
    const recorder = await recordWithTransport()
    // The render loop's end arm, in its order: the pause first, then the end time.
    await act(async () => {
      const state = useEditorStore.getState()
      state.setIsPlaying(false)
      state.setCurrentTime(state.project.timeline.duration)
    })
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(recorder.stop).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('Recording voice-over 0:02')
    // Still silent: nothing is playing, but the mute and the loop hold until the end.
    expect(store().previewMuted).toBe(true)
    expect(store().loopSuspended).toBe(true)

    await stopRecording()
    await expectStoppedAndPlaced(recorder)
  })

  it('stops on a seek after the timeline has ended', async () => {
    const recorder = await recordWithTransport()
    await act(async () => {
      const state = useEditorStore.getState()
      state.setIsPlaying(false)
      state.setCurrentTime(state.project.timeline.duration)
    })
    expect(recorder.stop).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.keyDown(window, { code: 'Home' })
    })
    await expectStoppedAndPlaced(recorder)
    expect(store().currentTime).toBe(0)
  })

  it('leaving mid-recording pauses the preview without the watch stopping the recorder a second time', async () => {
    const recorder = await recordWithTransport()
    cleanup()
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    await act(async () => {})
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(processMediaFile).not.toHaveBeenCalled()
  })

  it('stops on a seek while recording on an empty timeline', async () => {
    await renderControl()
    await press()
    await countDown()
    const [recorder] = RecorderDouble.made
    await act(async () => {
      useEditorStore.getState().seekTo(0)
    })
    await act(async () => {})
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    const clip = store().project.timeline.clips.find((c) => c.sourceVideoId === 'vo-1')!
    expect(clip.timelinePosition).toBe(0)
  })

  it('lets the user seek during the countdown: recording starts where the playhead then stands', async () => {
    addClip('clip1', 0, 10)
    await renderControl()
    await press()
    await act(async () => {
      useEditorStore.getState().seekTo(4)
    })
    await countDown()
    const [recorder] = RecorderDouble.made
    expect(recorder.stop).not.toHaveBeenCalled()
    await stopRecording()
    const clip = store().project.timeline.clips.find((c) => c.sourceVideoId === 'vo-1')!
    expect(clip.timelinePosition).toBe(4)
  })

  it('says while recording, on screen and to the Stop button, that a pause or a seek stops it', async () => {
    addClip('clip1', 0, 10)
    await renderControl()
    expect(screen.queryByText(VOICE_OVER_TRANSPORT_NOTE)).toBeNull()
    await press()
    expect(screen.queryByText(VOICE_OVER_TRANSPORT_NOTE)).toBeNull()
    await countDown()
    const note = screen.getByText(VOICE_OVER_TRANSPORT_NOTE)
    expect(note).toBeVisible()
    expect(screen.getByRole('button', { name: 'Stop voice-over' })).toHaveAccessibleDescription(VOICE_OVER_TRANSPORT_NOTE)
    await stopRecording()
    expect(screen.queryByText(VOICE_OVER_TRANSPORT_NOTE)).toBeNull()
  })
})

describe('VoiceOverControl: visible reasons (AC5)', () => {
  it('says the user refused the microphone', async () => {
    mediaDevices!.getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    await renderControl()
    await press()
    expect(screen.getByRole('alert')).toHaveTextContent(MICROPHONE_REFUSED)
    expect(recordButton()).toHaveAttribute('aria-describedby', 'voice-over-reason')
  })

  it('names the host page when an embedded editor is refused', async () => {
    vi.mocked(isEmbedded).mockReturnValue(true)
    mediaDevices!.getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    await renderControl()
    await press()
    expect(screen.getByRole('alert')).toHaveTextContent(MICROPHONE_REFUSED_EMBEDDED)
  })

  it('says there is no microphone', async () => {
    mediaDevices!.getUserMedia.mockRejectedValue(new DOMException('none', 'NotFoundError'))
    await renderControl()
    await press()
    expect(screen.getByRole('alert')).toHaveTextContent(NO_MICROPHONE)
  })

  it('says the browser cannot record here', async () => {
    mediaDevices = undefined
    await renderControl()
    await press()
    expect(screen.getByRole('alert')).toHaveTextContent(MICROPHONE_UNSUPPORTED)
  })

  it('says the browser cannot record when MediaRecorder refuses the stream', async () => {
    vi.stubGlobal('MediaRecorder', Object.assign(vi.fn(function Refusing() { throw new Error('no') }), { isTypeSupported: () => true }))
    await renderControl()
    await press()
    await countDown()
    expect(screen.getByRole('alert')).toHaveTextContent(MICROPHONE_UNSUPPORTED)
    expect(track.stop).toHaveBeenCalled()
  })

  it('closes the microphone and keeps the preview audible when the recorder cannot start', async () => {
    addClip('clip1', 0, 10)
    class FailingStart extends RecorderDouble {
      start = vi.fn(() => {
        throw new DOMException('the stream is gone', 'InvalidStateError')
      })
    }
    vi.stubGlobal('MediaRecorder', FailingStart)
    await renderControl()
    await press()
    await countDown()
    expect(screen.getByRole('alert')).toHaveTextContent(MICROPHONE_BUSY)
    expect(track.stop).toHaveBeenCalled()
    expect(store().previewMuted).toBe(false)
    expect(store().loopSuspended).toBe(false)
    expect(store().isPlaying).toBe(false)
    expect(recordButton()).toBeEnabled()
  })

  it('disables the control up front when an embedding page does not allow the microphone', async () => {
    vi.mocked(isEmbedded).mockReturnValue(true)
    Object.defineProperty(document, 'featurePolicy', { configurable: true, value: { allowsFeature: () => false } })
    await renderControl()
    expect(screen.getByRole('alert')).toHaveTextContent(MICROPHONE_BLOCKED_EMBEDDED)
    expect(recordButton()).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Voice-over microphone' })).toBeDisabled()
    await act(async () => {
      fireEvent.click(recordButton())
    })
    expect(mediaDevices!.getUserMedia).not.toHaveBeenCalled()
  })

  it('says so when the page itself does not allow the microphone', async () => {
    Object.defineProperty(document, 'featurePolicy', { configurable: true, value: { allowsFeature: () => false } })
    await renderControl()
    expect(screen.getByRole('alert')).toHaveTextContent(MICROPHONE_BLOCKED_BY_PAGE)
  })

  it('says nothing was recorded for an empty recording', async () => {
    RecorderDouble.chunk = new Blob([], { type: 'audio/webm' })
    await renderControl()
    await press()
    await countDown()
    await stopRecording()
    expect(screen.getByRole('alert')).toHaveTextContent(NOTHING_RECORDED)
    expect(processMediaFile).not.toHaveBeenCalled()
  })

  it('says why a recording could not be saved', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(processMediaFile).mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    await renderControl()
    await press()
    await countDown()
    await stopRecording()
    expect(screen.getByRole('alert')).toHaveTextContent(STORAGE_QUOTA_MESSAGE)

    vi.mocked(processMediaFile).mockRejectedValueOnce(new Error('decode failed'))
    await press()
    await countDown()
    await stopRecording()
    expect(screen.getByRole('alert')).toHaveTextContent(VOICE_OVER_NOT_SAVED)
    expect(store().project.timeline.clips.some((c) => c.sourceVideoId === 'vo-1')).toBe(false)
    error.mockRestore()
  })

  it('says storage is blocked when the recording cannot be stored at all', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const refused = new Error('blocked')
    vi.mocked(isStorageUnavailable).mockImplementation((error) => error === refused)
    vi.mocked(processMediaFile).mockRejectedValueOnce(refused)
    await renderControl()
    await press()
    await countDown()
    await stopRecording()
    expect(screen.getByRole('alert')).toHaveTextContent('Storage is blocked in this browser. The voice-over could not be saved.')
    vi.mocked(isStorageUnavailable).mockReturnValue(false)
  })
})

describe('VoiceOverControl: choosing the microphone', () => {
  it('lists the named microphones once the browser names them and remembers the choice', async () => {
    await renderControl()
    const picker = screen.getByRole('combobox', { name: 'Voice-over microphone' })
    expect(screen.getByRole('option', { name: 'USB microphone' })).toBeInTheDocument()

    fireEvent.change(picker, { target: { value: 'mic-usb' } })
    expect(localStorage.getItem(VOICE_OVER_DEVICE_KEY)).toBe('mic-usb')
    await press()
    expect(mediaDevices!.getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ deviceId: { exact: 'mic-usb' } }),
      video: false,
    })
    expect(picker).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel voice-over' }))
    fireEvent.change(picker, { target: { value: '' } })
    expect(localStorage.getItem(VOICE_OVER_DEVICE_KEY)).toBeNull()
  })

  it('offers a remembered microphone the browser does not name yet', async () => {
    localStorage.setItem(VOICE_OVER_DEVICE_KEY, 'mic-old')
    mediaDevices!.enumerateDevices.mockResolvedValue([])
    await renderControl()
    expect(screen.getByRole('combobox', { name: 'Voice-over microphone' })).toHaveValue('mic-old')
    expect(screen.getByRole('option', { name: 'Last chosen microphone' })).toBeInTheDocument()
  })

  it('reads the list again when a device is plugged in, and keeps it when reading fails', async () => {
    await renderControl()
    const onChange = mediaDevices!.addEventListener.mock.calls[0][1] as () => void
    mediaDevices!.enumerateDevices.mockRejectedValueOnce(new Error('busy'))
    await act(async () => onChange())
    expect(screen.getByRole('option', { name: 'USB microphone' })).toBeInTheDocument()
    cleanup()
    expect(mediaDevices!.removeEventListener).toHaveBeenCalledWith('devicechange', onChange)
  })

  it('shows only the default where the browser lists no devices', async () => {
    mediaDevices = undefined
    await renderControl()
    expect(screen.getAllByRole('option')).toHaveLength(1)
  })
})

describe('VoiceOverControl: the leave prompt (ESCSUITE-634)', () => {
  /** True when closing or reloading the tab would ask first. */
  function leavingAsks(): boolean {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('asks only while recording or saving, not when idle or counting down', async () => {
    addClip('clip1', 0, 10)
    let finishImport!: (video: SourceVideo) => void
    vi.mocked(processMediaFile).mockReturnValue(new Promise((resolve) => (finishImport = resolve)))
    await renderControl()
    expect(leavingAsks()).toBe(false)

    await press()
    expect(leavingAsks()).toBe(false)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(leavingAsks()).toBe(false)
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(screen.getByRole('status')).toHaveTextContent(/^Recording voice-over/)
    expect(leavingAsks()).toBe(true)

    // Stop: the take is still being written, so it still asks.
    await stopRecording()
    expect(leavingAsks()).toBe(true)

    await act(async () => {
      finishImport({ ...recorded })
    })
    expect(recordButton()).toBeEnabled()
    expect(leavingAsks()).toBe(false)
  })

  it('stops asking when the save fails', async () => {
    addClip('clip1', 0, 10)
    vi.mocked(processMediaFile).mockRejectedValue(new Error('disk full'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await renderControl()
    await press()
    await countDown()
    expect(leavingAsks()).toBe(true)
    await stopRecording()
    expect(recordButton()).toBeEnabled()
    expect(leavingAsks()).toBe(false)
  })

  it('stops asking when the page goes away mid-recording', async () => {
    addClip('clip1', 0, 10)
    await renderControl()
    await press()
    await countDown()
    expect(leavingAsks()).toBe(true)
    cleanup()
    expect(leavingAsks()).toBe(false)
  })
})
