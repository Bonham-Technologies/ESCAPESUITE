// The capture side of the recorder: what it asks the browser for, what it
// shows in the preview, and what it releases.
//
// The permissions module's three request functions are doubled (they are the
// browser's own prompts); `stopStream` is the real one, so releasing a stream
// really does call stop() on each of its tracks. The compositor is stood in
// for by an object with the two members this hook uses — a canvas to show and
// a dispose() to call — because the compositor's own suite covers the rest.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useMediaStreams, type MediaStreamsDeps } from './useMediaStreams'
import type { Compositor } from '../core/compositor'
import { useRecorderStore } from '../store/recorderStore'
import { defaultConfig, type RecordingConfig } from '../store/types'
import { allCapabilities, permissionsOverrides, resetAppDoubles } from '../test/appDoubles'
import { createStreamDouble, createTrackDouble, type TrackDouble } from '../test/doubles/mediastream'
import { CaptureRequestError } from '../core/permissions'

vi.mock('../core/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/permissions')>()
  const { permissionsOverrides: overrides } = await import('../test/appDoubles')
  return { ...actual, ...overrides }
})

beforeEach(() => {
  resetAppDoubles()
  useRecorderStore.setState({
    screenStream: null,
    webcamStream: null,
    devicePreferences: { microphoneId: null, cameraId: null, voiceProcessing: true },
  })
  document.body.innerHTML = ''
})

function streamWith(track: TrackDouble): MediaStream {
  return createStreamDouble([track])
}

function deps(config: Partial<RecordingConfig> = {}): MediaStreamsDeps {
  return {
    config: { ...defaultConfig, ...config },
    capabilities: allCapabilities(),
    setStreams: useRecorderStore.getState().setStreams,
  }
}

function mountStreams(initial: MediaStreamsDeps = deps()) {
  return renderHook((props: MediaStreamsDeps) => useMediaStreams(props), { initialProps: initial })
}

/** A stand-in compositor: the canvas the preview shows, and the dispose() call. */
function compositorStub(): { compositor: Compositor; canvas: HTMLCanvasElement; dispose: ReturnType<typeof vi.fn> } {
  const canvas = document.createElement('canvas')
  const dispose = vi.fn()
  return {
    compositor: { getCanvas: () => canvas, dispose } as unknown as Compositor,
    canvas,
    dispose,
  }
}

describe('useMediaStreams acquiring', () => {
  it('asks only for the sources that are enabled and available', async () => {
    const screen = streamWith(createTrackDouble('video', { id: 'screen' }))
    const mic = streamWith(createTrackDouble('audio', { id: 'mic' }))
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)
    permissionsOverrides.requestMicrophone.mockResolvedValue(mic)

    const { result } = mountStreams(
      deps({ screenEnabled: true, webcamEnabled: false, microphoneEnabled: true, systemAudioEnabled: true })
    )
    const acquired = await result.current.acquireStreams()

    expect(permissionsOverrides.requestScreenCapture).toHaveBeenCalledWith(true)
    expect(permissionsOverrides.requestWebcam).not.toHaveBeenCalled()
    expect(acquired).toEqual({ screen, webcam: null, mic, micUnavailable: false, webcamError: null, defaultedDevices: [] })
  })

  it('locks the shared surface when the take records a region (ESCSUITE-566)', async () => {
    const screen = streamWith(createTrackDouble('video', { id: 'screen' }))
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)

    const { result } = mountStreams(
      deps({ screenEnabled: true, webcamEnabled: false, microphoneEnabled: false, systemAudioEnabled: false, recordRegion: true })
    )
    await result.current.acquireStreams()

    expect(permissionsOverrides.requestScreenCapture).toHaveBeenCalledWith(false, { lockSurface: true })
  })

  it('skips a source the environment cannot provide', async () => {
    const webcam = streamWith(createTrackDouble('video', { id: 'webcam' }))
    permissionsOverrides.requestWebcam.mockResolvedValue(webcam)

    const { result } = mountStreams({
      ...deps({ screenEnabled: true, webcamEnabled: true, microphoneEnabled: true }),
      capabilities: { ...allCapabilities(), screenCapture: false, microphone: false },
    })
    const acquired = await result.current.acquireStreams()

    expect(permissionsOverrides.requestScreenCapture).not.toHaveBeenCalled()
    expect(permissionsOverrides.requestMicrophone).not.toHaveBeenCalled()
    expect(acquired).toEqual({ screen: null, webcam, mic: null, micUnavailable: false, webcamError: null, defaultedDevices: [] })
  })

  // ESCSUITE-342 (owner decision A1). A camera that cannot be opened no
  // longer costs a take that has a screen in it: the camera is asked for after
  // the share picker has been answered, and throwing that share away over the
  // camera meant picking the same window again. The take degrades to the
  // screen (and the microphone), and the error comes back for the notice.
  it('keeps a granted screen capture when the camera cannot be opened, and still asks for the microphone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const screenTrack = createTrackDouble('video', { id: 'screen' })
    const screen = streamWith(screenTrack)
    const mic = streamWith(createTrackDouble('audio', { id: 'mic' }))
    const cameraError = new Error('Camera in use')
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)
    permissionsOverrides.requestWebcam.mockRejectedValue(cameraError)
    permissionsOverrides.requestMicrophone.mockResolvedValue(mic)
    const onPartial = vi.fn()

    const { result } = mountStreams(deps({ screenEnabled: true, webcamEnabled: true, microphoneEnabled: true }))
    const acquired = await result.current.acquireStreams(onPartial)

    expect(acquired).toEqual({ screen, webcam: null, mic, micUnavailable: false, webcamError: cameraError, defaultedDevices: [] })
    expect(screenTrack.stop).not.toHaveBeenCalled()
    expect(permissionsOverrides.requestMicrophone).toHaveBeenCalledTimes(1)
    // The camera stage is reported even though it produced nothing, so the
    // deadline release (ESCSUITE-116) still holds the screen in its report.
    expect(onPartial).toHaveBeenNthCalledWith(2, { screen, webcam: null, mic: null })
    expect(warn).toHaveBeenCalledWith(
      'Camera could not be opened — recording the screen without it:',
      cameraError
    )
  })

  it('reports both when the camera and the microphone are lost from a screen take', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const screen = streamWith(createTrackDouble('video', { id: 'screen' }))
    const cameraError = new Error('Camera not found')
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)
    permissionsOverrides.requestWebcam.mockRejectedValue(cameraError)
    permissionsOverrides.requestMicrophone.mockRejectedValue(new Error('Microphone not found'))

    const { result } = mountStreams(deps({ screenEnabled: true, webcamEnabled: true, microphoneEnabled: true }))
    const acquired = await result.current.acquireStreams()

    expect(acquired).toEqual({ screen, webcam: null, mic: null, micUnavailable: true, webcamError: cameraError, defaultedDevices: [] })
  })

  it('still fails a take with no screen when the camera cannot be opened — it would record no picture', async () => {
    permissionsOverrides.requestWebcam.mockRejectedValue(new Error('Camera in use'))

    const { result } = mountStreams(deps({ screenEnabled: false, webcamEnabled: true, microphoneEnabled: true }))

    await expect(result.current.acquireStreams()).rejects.toThrow('Camera in use')
    expect(permissionsOverrides.requestMicrophone).not.toHaveBeenCalled()
  })

  // ESCSUITE-184. The microphone is the one source whose refusal does not cost
  // the take: a take without sound is still a take — the ESCSUITE-14 companion
  // shape with the mic part simply absent — and a user who has already picked
  // the window they want to share must not lose it to a prompt they said no
  // to. Everything else still fails the take: a refused screen capture leaves
  // nothing to record, and a refused webcam in a PiP take is the overlay the
  // user explicitly asked for.
  it('keeps a granted screen capture when the microphone prompt is refused', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const screenTrack = createTrackDouble('video', { id: 'screen' })
    const screen = streamWith(screenTrack)
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)
    permissionsOverrides.requestMicrophone.mockRejectedValue(new Error('Microphone permission denied'))

    const { result } = mountStreams(
      deps({ screenEnabled: true, webcamEnabled: false, microphoneEnabled: true })
    )
    const acquired = await result.current.acquireStreams()

    expect(acquired).toEqual({ screen, webcam: null, mic: null, micUnavailable: true, webcamError: null, defaultedDevices: [] })
    expect(screenTrack.stop).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(
      'Microphone could not be opened — recording without it:',
      expect.any(Error)
    )
  })

  it('keeps the webcam as well, so a PiP take survives a refused microphone', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const screenTrack = createTrackDouble('video', { id: 'screen' })
    const webcamTrack = createTrackDouble('video', { id: 'webcam' })
    permissionsOverrides.requestScreenCapture.mockResolvedValue(streamWith(screenTrack))
    permissionsOverrides.requestWebcam.mockResolvedValue(streamWith(webcamTrack))
    permissionsOverrides.requestMicrophone.mockRejectedValue(new Error('Microphone permission denied'))

    const { result } = mountStreams(
      deps({ screenEnabled: true, webcamEnabled: true, microphoneEnabled: true })
    )
    const acquired = await result.current.acquireStreams()

    expect(acquired.micUnavailable).toBe(true)
    expect(screenTrack.stop).not.toHaveBeenCalled()
    expect(webcamTrack.stop).not.toHaveBeenCalled()
  })

  it('keeps a webcam-only take when the microphone cannot be opened', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const webcamTrack = createTrackDouble('video', { id: 'webcam' })
    const webcam = streamWith(webcamTrack)
    permissionsOverrides.requestWebcam.mockResolvedValue(webcam)
    permissionsOverrides.requestMicrophone.mockRejectedValue(new Error('Microphone permission denied'))

    const { result } = mountStreams(
      deps({ screenEnabled: false, webcamEnabled: true, microphoneEnabled: true })
    )
    const acquired = await result.current.acquireStreams()

    expect(acquired).toEqual({ screen: null, webcam, mic: null, micUnavailable: true, webcamError: null, defaultedDevices: [] })
    expect(webcamTrack.stop).not.toHaveBeenCalled()
  })

  it('still fails a microphone-only take whose prompt is refused — nothing is left to record', async () => {
    permissionsOverrides.requestMicrophone.mockRejectedValue(new Error('Microphone permission denied'))

    const { result } = mountStreams(
      deps({ screenEnabled: false, webcamEnabled: false, microphoneEnabled: true })
    )

    await expect(result.current.acquireStreams()).rejects.toThrow('Microphone permission denied')
  })

  it('reports the microphone stage even when it was refused', async () => {
    // The deadline release (ESCSUITE-116) reads `onPartial`'s latest report,
    // so the stage has to be reported whether it produced a stream or not —
    // otherwise a screen capture that landed before a refused microphone would
    // not be in the report the expiry releases.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const screen = streamWith(createTrackDouble('video', { id: 'screen' }))
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)
    permissionsOverrides.requestMicrophone.mockRejectedValue(new Error('Microphone permission denied'))

    const { result } = mountStreams(
      deps({ screenEnabled: true, webcamEnabled: false, microphoneEnabled: true })
    )
    const onPartial = vi.fn()
    await result.current.acquireStreams(onPartial)

    expect(onPartial).toHaveBeenCalledTimes(2)
    expect(onPartial).toHaveBeenNthCalledWith(2, { screen, webcam: null, mic: null })
  })

  it('reports what has arrived after each stage, so a caller can stop it early (ESCSUITE-116)', async () => {
    const screen = streamWith(createTrackDouble('video', { id: 'screen' }))
    const webcam = streamWith(createTrackDouble('video', { id: 'webcam' }))
    const mic = streamWith(createTrackDouble('audio', { id: 'mic' }))
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)
    permissionsOverrides.requestWebcam.mockResolvedValue(webcam)
    permissionsOverrides.requestMicrophone.mockResolvedValue(mic)

    const { result } = mountStreams(
      deps({ screenEnabled: true, webcamEnabled: true, microphoneEnabled: true })
    )
    const onPartial = vi.fn()
    const acquired = await result.current.acquireStreams(onPartial)

    expect(acquired).toEqual({ screen, webcam, mic, micUnavailable: false, webcamError: null, defaultedDevices: [] })
    expect(onPartial).toHaveBeenNthCalledWith(1, { screen, webcam: null, mic: null })
    expect(onPartial).toHaveBeenNthCalledWith(2, { screen, webcam, mic: null })
    expect(onPartial).toHaveBeenNthCalledWith(3, { screen, webcam, mic })
    expect(onPartial).toHaveBeenCalledTimes(3)
  })

  it('reports once when only the first enabled stage runs', async () => {
    const screen = streamWith(createTrackDouble('video', { id: 'screen' }))
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)

    const { result } = mountStreams(
      deps({ screenEnabled: true, webcamEnabled: false, microphoneEnabled: false })
    )
    const onPartial = vi.fn()
    await result.current.acquireStreams(onPartial)

    expect(onPartial).toHaveBeenCalledTimes(1)
    expect(onPartial).toHaveBeenCalledWith({ screen, webcam: null, mic: null })
  })
})

// ESCSUITE-511: the chosen devices and the "Voice processing" switch reach
// the requests, and a chosen device that is gone falls back to the default.
describe('useMediaStreams chosen devices', () => {
  /** The rejection a request for an exact device id that matches nothing gets. */
  function deviceGone(source: 'webcam' | 'microphone'): CaptureRequestError {
    return new CaptureRequestError(source, 'gone', {
      cause: new DOMException('no such device', 'OverconstrainedError'),
    })
  }

  it('does not open the next device for a cancelled capture (ESCSUITE-691)', async () => {
    const attempt = new AbortController()
    permissionsOverrides.requestScreenCapture.mockResolvedValue(streamWith(createTrackDouble('video')))
    const { result } = mountStreams(deps({ webcamEnabled: true, microphoneEnabled: true }))
    await result.current.acquireStreams(() => attempt.abort(), attempt.signal)
    expect(permissionsOverrides.requestWebcam).not.toHaveBeenCalled()
    expect(permissionsOverrides.requestMicrophone).not.toHaveBeenCalled()
  })

  it('does not retry a missing camera after cancellation', async () => {
    const attempt = new AbortController()
    useRecorderStore.setState({
      devicePreferences: { microphoneId: null, cameraId: 'gone', voiceProcessing: true },
    })
    permissionsOverrides.requestScreenCapture.mockResolvedValue(streamWith(createTrackDouble('video')))
    permissionsOverrides.requestWebcam.mockImplementationOnce(async () => {
      attempt.abort()
      throw deviceGone('webcam')
    })
    const { result } = mountStreams(deps({ webcamEnabled: true, microphoneEnabled: true }))
    await result.current.acquireStreams(undefined, attempt.signal)
    expect(permissionsOverrides.requestWebcam).toHaveBeenCalledTimes(1)
    expect(permissionsOverrides.requestMicrophone).not.toHaveBeenCalled()
  })

  it('asks for the chosen camera and microphone, with voice processing as set', async () => {
    useRecorderStore.setState({
      devicePreferences: { microphoneId: 'mic-usb', cameraId: 'cam-hd', voiceProcessing: false },
    })
    permissionsOverrides.requestScreenCapture.mockResolvedValue(streamWith(createTrackDouble('video')))
    permissionsOverrides.requestWebcam.mockResolvedValue(streamWith(createTrackDouble('video')))
    permissionsOverrides.requestMicrophone.mockResolvedValue(streamWith(createTrackDouble('audio')))

    const { result } = mountStreams(deps({ webcamEnabled: true, microphoneEnabled: true }))
    const acquired = await result.current.acquireStreams()

    expect(permissionsOverrides.requestWebcam).toHaveBeenCalledExactlyOnceWith('cam-hd')
    expect(permissionsOverrides.requestMicrophone).toHaveBeenCalledExactlyOnceWith({
      deviceId: 'mic-usb',
      voiceProcessing: false,
    })
    expect(acquired.defaultedDevices).toEqual([])
  })

  it('asks for the defaults, voice processing on, when nothing was chosen', async () => {
    permissionsOverrides.requestScreenCapture.mockResolvedValue(streamWith(createTrackDouble('video')))
    permissionsOverrides.requestWebcam.mockResolvedValue(streamWith(createTrackDouble('video')))
    permissionsOverrides.requestMicrophone.mockResolvedValue(streamWith(createTrackDouble('audio')))

    const { result } = mountStreams(deps({ webcamEnabled: true, microphoneEnabled: true }))
    await result.current.acquireStreams()

    expect(permissionsOverrides.requestWebcam).toHaveBeenCalledExactlyOnceWith(null)
    expect(permissionsOverrides.requestMicrophone).toHaveBeenCalledExactlyOnceWith({
      deviceId: null,
      voiceProcessing: true,
    })
  })

  it('falls back to the default devices when the chosen ones are gone, and says which', async () => {
    useRecorderStore.setState({
      devicePreferences: { microphoneId: 'mic-gone', cameraId: 'cam-gone', voiceProcessing: true },
    })
    const webcam = streamWith(createTrackDouble('video', { id: 'default-camera' }))
    const mic = streamWith(createTrackDouble('audio', { id: 'default-mic' }))
    permissionsOverrides.requestScreenCapture.mockResolvedValue(streamWith(createTrackDouble('video')))
    permissionsOverrides.requestWebcam.mockRejectedValueOnce(deviceGone('webcam')).mockResolvedValue(webcam)
    permissionsOverrides.requestMicrophone
      .mockRejectedValueOnce(deviceGone('microphone'))
      .mockResolvedValue(mic)

    const { result } = mountStreams(deps({ webcamEnabled: true, microphoneEnabled: true }))
    const acquired = await result.current.acquireStreams()

    expect(permissionsOverrides.requestWebcam.mock.calls).toEqual([['cam-gone'], [null]])
    expect(permissionsOverrides.requestMicrophone.mock.calls).toEqual([
      [{ deviceId: 'mic-gone', voiceProcessing: true }],
      [{ deviceId: null, voiceProcessing: true }],
    ])
    expect(acquired).toMatchObject({ webcam, mic, micUnavailable: false, webcamError: null })
    expect(acquired.defaultedDevices).toEqual(['webcam', 'microphone'])
  })

  it('does not retry a refusal — only a device that is not there', async () => {
    useRecorderStore.setState({
      devicePreferences: { microphoneId: 'mic-usb', cameraId: null, voiceProcessing: true },
    })
    const screen = streamWith(createTrackDouble('video'))
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)
    permissionsOverrides.requestMicrophone.mockRejectedValue(
      new CaptureRequestError('microphone', 'denied', {
        cause: new DOMException('denied', 'NotAllowedError'),
      })
    )

    const { result } = mountStreams(deps({ microphoneEnabled: true }))
    const acquired = await result.current.acquireStreams()

    expect(permissionsOverrides.requestMicrophone).toHaveBeenCalledTimes(1)
    expect(acquired).toMatchObject({ screen, mic: null, micUnavailable: true, defaultedDevices: [] })
  })

  it('does not retry the default when it is the default that is missing', async () => {
    const screen = streamWith(createTrackDouble('video'))
    permissionsOverrides.requestScreenCapture.mockResolvedValue(screen)
    permissionsOverrides.requestMicrophone.mockRejectedValue(deviceGone('microphone'))

    const { result } = mountStreams(deps({ microphoneEnabled: true }))
    const acquired = await result.current.acquireStreams()

    expect(permissionsOverrides.requestMicrophone).toHaveBeenCalledTimes(1)
    expect(acquired).toMatchObject({ micUnavailable: true, defaultedDevices: [] })
  })
})

describe('useMediaStreams releasing', () => {
  it('stops every capture, the microphone included, and empties the store', () => {
    const screenTrack = createTrackDouble('video', { id: 'screen' })
    const webcamTrack = createTrackDouble('video', { id: 'webcam' })
    const micTrack = createTrackDouble('audio', { id: 'mic' })
    const screen = streamWith(screenTrack)
    useRecorderStore.setState({ screenStream: screen, webcamStream: streamWith(webcamTrack) })

    const { result } = mountStreams()
    act(() => {
      result.current.micStreamRef.current = streamWith(micTrack)
      result.current.setPreviewStream(screen)
    })

    act(() => {
      result.current.stopAllStreams()
    })

    expect(screenTrack.stop).toHaveBeenCalledTimes(1)
    expect(webcamTrack.stop).toHaveBeenCalledTimes(1)
    expect(micTrack.stop).toHaveBeenCalledTimes(1)
    expect(result.current.micStreamRef.current).toBeNull()
    expect(useRecorderStore.getState().screenStream).toBeNull()
    expect(useRecorderStore.getState().webcamStream).toBeNull()
    expect(result.current.previewStream).toBeNull()
  })

  it('disposes the compositor and clears the stale frame out of the preview', () => {
    const { compositor, canvas, dispose } = compositorStub()
    const host = document.createElement('div')
    document.body.appendChild(host)

    const { result } = mountStreams()
    act(() => {
      result.current.compositorRef.current = compositor
      result.current.canvasPreviewRef.current = host
      result.current.setIsPiPActive(true)
    })
    host.appendChild(canvas)

    act(() => {
      result.current.stopAllStreams()
    })

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(result.current.compositorRef.current).toBeNull()
    expect(result.current.isPiPActive).toBe(false)
    expect(host.innerHTML).toBe('')
  })

  it('has nothing to dispose when no take ever composited', () => {
    const { result } = mountStreams()

    act(() => {
      result.current.stopAllStreams()
    })

    expect(result.current.isPiPActive).toBe(false)
    expect(result.current.compositorRef.current).toBeNull()
  })
})

describe('useMediaStreams preview attach', () => {
  it('moves the compositor canvas into the preview host, sized to fill it', () => {
    const { compositor, canvas } = compositorStub()
    const host = document.createElement('div')
    host.innerHTML = '<span>stale frame</span>'
    document.body.appendChild(host)

    const { result } = mountStreams()
    act(() => {
      result.current.compositorRef.current = compositor
      result.current.canvasPreviewRef.current = host
      result.current.setPreviewStream(streamWith(createTrackDouble('video')))
    })

    expect(host.firstElementChild).toBe(canvas)
    expect(host.querySelector('span')).toBeNull()
    expect(canvas.style.width).toBe('100%')
    expect(canvas.style.height).toBe('100%')
    expect(canvas.style.objectFit).toBe('contain')
  })

  it('mirrors a single-source stream through the video element instead', () => {
    const video = document.createElement('video')
    const play = vi.fn().mockResolvedValue(undefined)
    video.play = play as unknown as typeof video.play
    const stream = streamWith(createTrackDouble('video'))

    const { result } = mountStreams()
    act(() => {
      result.current.previewRef.current = video
      result.current.setPreviewStream(stream)
    })

    expect((video as HTMLVideoElement & { srcObject?: MediaStream }).srcObject).toBe(stream)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('swallows a refused autoplay rather than surfacing an unhandled rejection', async () => {
    const video = document.createElement('video')
    video.play = vi.fn().mockRejectedValue(new Error('NotAllowedError')) as unknown as typeof video.play

    const { result } = mountStreams()
    act(() => {
      result.current.previewRef.current = video
      result.current.setPreviewStream(streamWith(createTrackDouble('video')))
    })

    await expect(Promise.resolve()).resolves.toBeUndefined()
    expect(video.play).toHaveBeenCalledTimes(1)
  })

  it('attaches nothing while there is no stream to show', () => {
    const video = document.createElement('video')
    const play = vi.fn().mockResolvedValue(undefined)
    video.play = play as unknown as typeof video.play

    const { result } = mountStreams()
    act(() => {
      result.current.previewRef.current = video
      result.current.setPreviewStream(null)
    })

    expect(play).not.toHaveBeenCalled()
  })
})

describe('useMediaStreams teardown mirror', () => {
  it('keeps stopAllStreamsRef pointing at the current release function', () => {
    const { result, rerender } = mountStreams()
    const first = result.current.stopAllStreams
    expect(result.current.stopAllStreamsRef.current).toBe(first)

    // A new setStreams identity is what rebuilds stopAllStreams — the mirror
    // has to follow it, because the unmount teardown reads only the mirror.
    rerender({ ...deps(), setStreams: vi.fn() })

    expect(result.current.stopAllStreams).not.toBe(first)
    expect(result.current.stopAllStreamsRef.current).toBe(result.current.stopAllStreams)
  })
})
