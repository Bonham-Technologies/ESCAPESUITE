// ESCSUITE-554: "Test microphone" opens the chosen microphone for a short,
// opt-in test, shows its level, and closes it again — after ten seconds, on a
// second click, when the microphone choice changes, when a take starts, or
// when the panel goes away. Nothing is opened without the click.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { MICROPHONE_TEST_MS, useMicrophoneTest, microphoneTestFailure } from './useMicrophoneTest'
import { useRecorderStore } from '../store/recorderStore'
import { defaultConfig } from '../store/types'
import { createStreamDouble, createTrackDouble, type TrackDouble } from '../test/doubles/mediastream'
import {
  AudioContextDoubleInstance,
  installAudioContextDouble,
  lastAudioContext,
  uninstallAudioContextDouble,
  type AudioContextDoubleControl,
} from '../test/doubles/audio'
import { installRafDouble, type RafDouble } from '../test/doubles/raf'
import { CaptureRequestError } from '../core/permissions'

let getUserMedia: ReturnType<typeof vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>>
let track: TrackDouble
let audio: AudioContextDoubleControl
let raf: RafDouble
const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  track = createTrackDouble('audio')
  getUserMedia = vi.fn(async () => createStreamDouble([track]))
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia, enumerateDevices: vi.fn(async () => []) },
  })
  audio = installAudioContextDouble()
  raf = installRafDouble()
  useRecorderStore.setState({
    state: 'idle',
    config: { ...defaultConfig },
    devicePreferences: { microphoneId: 'mic-headset', cameraId: null, voiceProcessing: true },
  })
})

afterEach(() => {
  raf.uninstall()
  uninstallAudioContextDouble()
  vi.useRealTimers()
  Object.defineProperty(navigator, 'mediaDevices', original)
})

async function startTest() {
  const hook = renderHook(() => useMicrophoneTest())
  await act(async () => {
    hook.result.current.toggle()
  })
  return hook
}

describe('useMicrophoneTest', () => {
  it('opens nothing until it is asked to', () => {
    const { result } = renderHook(() => useMicrophoneTest())
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(result.current.status).toBe('off')
    expect(result.current.level).toBe(0)
    expect(result.current.grants).toBe(0)
  })

  it('opens only the chosen microphone, with the chosen voice processing', async () => {
    useRecorderStore.setState({
      devicePreferences: { microphoneId: 'mic-headset', cameraId: 'cam-hd', voiceProcessing: false },
    })
    const { result } = await startTest()
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia).toHaveBeenCalledWith({
      video: false,
      audio: {
        deviceId: { exact: 'mic-headset' },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
    expect(result.current.status).toBe('listening')
    expect(result.current.message).toMatch(/closes after 10 seconds/)
    // A granted request is what lets the browser name the devices.
    expect(result.current.grants).toBe(1)
  })

  it('shows the level the analyser reads, about 12 times a second', async () => {
    const { result } = await startTest()
    audio.analyserLevel = 64
    act(() => {
      vi.advanceTimersByTime(100)
      raf.tick()
    })
    expect(result.current.level).toBeCloseTo(0.5)
    // A frame inside the same 80 ms window does not push again.
    audio.analyserLevel = 128
    act(() => {
      raf.tick()
    })
    expect(result.current.level).toBeCloseTo(0.5)
    act(() => {
      vi.advanceTimersByTime(100)
      raf.tick()
    })
    expect(result.current.level).toBe(1)
  })

  it('closes the microphone after ten seconds', async () => {
    const { result } = await startTest()
    act(() => {
      vi.advanceTimersByTime(MICROPHONE_TEST_MS - 1)
    })
    expect(track.stop).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(lastAudioContext().close).toHaveBeenCalled()
    expect(raf.pending()).toBe(0)
    expect(result.current.status).toBe('off')
    expect(result.current.level).toBe(0)
    expect(result.current.message).toBe('Microphone test over. The microphone is closed.')
  })

  it('closes the microphone on a second click', async () => {
    const { result } = await startTest()
    act(() => result.current.toggle())
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('off')
    // The ten-second timer went with it.
    act(() => {
      vi.advanceTimersByTime(MICROPHONE_TEST_MS)
    })
    expect(track.stop).toHaveBeenCalledTimes(1)
  })

  it('closes the microphone when the microphone choice changes', async () => {
    const { result } = await startTest()
    act(() => useRecorderStore.getState().setDevicePreferences({ microphoneId: 'mic-usb' }))
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('off')
  })

  it('closes the microphone when voice processing is switched', async () => {
    const { result } = await startTest()
    act(() => useRecorderStore.getState().setDevicePreferences({ voiceProcessing: false }))
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('off')
  })

  it('leaves the microphone open when only the camera choice changes', async () => {
    const { result } = await startTest()
    act(() => useRecorderStore.getState().setDevicePreferences({ cameraId: 'cam-hd' }))
    expect(track.stop).not.toHaveBeenCalled()
    expect(result.current.status).toBe('listening')
  })

  it('closes the microphone the moment a take starts, before the take asks for its own', async () => {
    const { result } = await startTest()
    // Synchronously with the state change, not on a later render.
    useRecorderStore.setState({ state: 'preparing' })
    expect(track.stop).toHaveBeenCalledTimes(1)
    await act(async () => {})
    expect(result.current.status).toBe('off')
  })

  it('closes the microphone when the Microphone source is switched off', async () => {
    const { result } = await startTest()
    act(() => useRecorderStore.setState({ config: { ...defaultConfig, microphoneEnabled: false } }))
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('off')
  })

  it('closes the microphone when the panel goes away', async () => {
    const { unmount } = await startTest()
    unmount()
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(raf.pending()).toBe(0)
  })

  it('closes the microphone when the device itself goes away', async () => {
    const { result } = await startTest()
    act(() => track.end())
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('off')
  })

  it('does not start during a take', async () => {
    useRecorderStore.setState({ state: 'recording' })
    const { result } = await startTest()
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(result.current.status).toBe('off')
  })

  it('closes a microphone that opens after the test was already called off', async () => {
    let resolve!: (stream: MediaStream) => void
    getUserMedia.mockImplementationOnce(() => new Promise((r) => (resolve = r)))
    const { result } = renderHook(() => useMicrophoneTest())
    act(() => result.current.toggle())
    expect(result.current.status).toBe('opening')
    // A take starts while the permission prompt is still up.
    act(() => useRecorderStore.setState({ state: 'preparing' }))
    expect(result.current.status).toBe('off')
    await act(async () => resolve(createStreamDouble([track])))
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('off')
    expect(result.current.grants).toBe(0)
  })

  it('says nothing about a refusal that lands after the test was called off', async () => {
    let reject!: (error: unknown) => void
    getUserMedia.mockImplementationOnce(() => new Promise((_, r) => (reject = r)))
    const { result } = renderHook(() => useMicrophoneTest())
    act(() => result.current.toggle())
    act(() => result.current.toggle())
    expect(result.current.status).toBe('off')
    await act(async () => reject(new DOMException('denied', 'NotAllowedError')))
    expect(result.current.message).toBe('')
    expect(result.current.status).toBe('off')
  })

  it('closes even when the meter\'s AudioContext will not close cleanly', async () => {
    const { result } = await startTest()
    lastAudioContext().close.mockRejectedValueOnce(new Error('already closed'))
    await act(async () => result.current.toggle())
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('off')

    const again = await startTest()
    lastAudioContext().close.mockImplementationOnce(() => {
      throw new Error('already closed')
    })
    act(() => again.result.current.toggle())
    expect(again.result.current.status).toBe('off')
  })

  it('leaves no unhandled rejection when it closes before the meter has started', async () => {
    // A real browser rejects a resume() that a close() overtakes. A plain
    // function rather than the double's spy: a spy observes the promise it
    // returns, which would hide an unhandled rejection.
    let refuse!: (reason: unknown) => void
    const refused = new Promise<void>((_, reject) => {
      refuse = reject
    })
    const g = globalThis as unknown as { AudioContext: typeof AudioContextDoubleInstance }
    const Double = g.AudioContext
    g.AudioContext = class extends Double {
      constructor() {
        super()
        Object.defineProperty(this, 'resume', { value: () => refused })
      }
    }
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      const { result } = await startTest()
      await act(async () => result.current.toggle())
      expect(result.current.status).toBe('off')
      await act(async () => {
        refuse(new DOMException('closed', 'InvalidStateError'))
        await new Promise((resolve) => setImmediate(resolve))
      })
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      g.AudioContext = Double
    }
  })

  it('says why when the microphone cannot be opened', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
    const { result } = await startTest()
    expect(result.current.status).toBe('off')
    expect(result.current.message).toBe(
      'The microphone could not be tested: permission refused or blocked in site settings.'
    )
    expect(result.current.grants).toBe(0)
  })

  it('still shows a test with no meter where Web Audio cannot be built', async () => {
    audio.constructorThrows = true
    const { result } = await startTest()
    expect(result.current.status).toBe('listening')
    act(() => {
      vi.advanceTimersByTime(100)
      raf.tick()
    })
    expect(result.current.level).toBe(0)
    act(() => result.current.toggle())
    expect(track.stop).toHaveBeenCalledTimes(1)
  })
})

describe('microphoneTestFailure', () => {
  const wrapped = (name: string) =>
    new CaptureRequestError('microphone', 'x', { cause: new DOMException('x', name) })

  it('names a refusal', () => {
    expect(microphoneTestFailure(wrapped('NotAllowedError'))).toMatch(/permission refused/)
  })

  it('names a chosen microphone that is not connected', () => {
    expect(microphoneTestFailure(wrapped('OverconstrainedError'))).toBe(
      'The chosen microphone is not connected.'
    )
    expect(microphoneTestFailure(wrapped('NotFoundError'))).toBe('The chosen microphone is not connected.')
  })

  it('says it could not be opened for anything else', () => {
    expect(microphoneTestFailure(wrapped('NotReadableError'))).toBe(
      'The microphone could not be opened (it may be in use by another app).'
    )
    expect(microphoneTestFailure(null)).toBe(
      'The microphone could not be opened (it may be in use by another app).'
    )
    expect(microphoneTestFailure('nope')).toBe(
      'The microphone could not be opened (it may be in use by another app).'
    )
  })
})
