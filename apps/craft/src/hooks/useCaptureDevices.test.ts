// ESCSUITE-511: the Sources panel's device lists — read from the browser on
// mount, after every state change (a take's first request is what grants
// permission and so reveals the names) and on every `devicechange` — and the
// notice for a remembered device that is not connected.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useCaptureDevices } from './useCaptureDevices'
import { useRecorderStore } from '../store/recorderStore'

const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')!

let devices: MediaDeviceInfo[]
let target: EventTarget
let enumerateDevices: ReturnType<typeof vi.fn<() => Promise<MediaDeviceInfo[]>>>

function device(kind: MediaDeviceKind, deviceId: string, label: string): MediaDeviceInfo {
  return { kind, deviceId, label, groupId: 'g', toJSON: () => ({}) } as MediaDeviceInfo
}

const USB = device('audioinput', 'mic-usb', 'USB Microphone')
const HEADSET = device('audioinput', 'mic-headset', 'Headset Microphone')
const CAMERA = device('videoinput', 'cam-hd', 'HD Webcam')

const MIC_MISSING = 'The chosen microphone is not connected — recording with the default microphone.'

beforeEach(() => {
  devices = [USB, CAMERA]
  target = new EventTarget()
  enumerateDevices = vi.fn(async () => devices)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: Object.assign(target, { enumerateDevices }),
  })
  useRecorderStore.setState({
    state: 'idle',
    notice: null,
    devicePreferences: { microphoneId: null, cameraId: null, voiceProcessing: true },
  })
})

afterEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', original)
})

function plugIn(...next: MediaDeviceInfo[]) {
  devices = next
  act(() => {
    target.dispatchEvent(new Event('devicechange'))
  })
}

describe('useCaptureDevices', () => {
  it('lists the named devices on mount', async () => {
    const { result } = renderHook(() => useCaptureDevices())
    await waitFor(() =>
      expect(result.current).toEqual({
        microphones: [{ id: 'mic-usb', label: 'USB Microphone' }],
        cameras: [{ id: 'cam-hd', label: 'HD Webcam' }],
      })
    )
  })

  it('follows a device plugged in or unplugged', async () => {
    const { result } = renderHook(() => useCaptureDevices())
    await waitFor(() => expect(result.current.microphones).toHaveLength(1))

    plugIn(USB, HEADSET, CAMERA)
    await waitFor(() => expect(result.current.microphones.map((d) => d.id)).toEqual(['mic-usb', 'mic-headset']))

    plugIn(HEADSET)
    await waitFor(() => expect(result.current.microphones.map((d) => d.id)).toEqual(['mic-headset']))
    expect(result.current.cameras).toEqual([])
  })

  it('reads the list again when the state changes, so permission granted by a take shows the names', async () => {
    devices = [device('audioinput', '', '')]
    const { result } = renderHook(() => useCaptureDevices())
    await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(1))
    expect(result.current.microphones).toEqual([])

    devices = [USB]
    act(() => useRecorderStore.setState({ state: 'recording' }))
    await waitFor(() => expect(result.current.microphones).toEqual([{ id: 'mic-usb', label: 'USB Microphone' }]))
  })

  it('reads the list again when a microphone test is granted, so both pickers fill in (ESCSUITE-554)', async () => {
    devices = [device('audioinput', '', ''), device('videoinput', '', '')]
    const { result, rerender } = renderHook(({ grants }) => useCaptureDevices(grants), {
      initialProps: { grants: 0 },
    })
    await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(1))
    expect(result.current).toEqual({ microphones: [], cameras: [] })

    devices = [USB, CAMERA]
    rerender({ grants: 1 })
    await waitFor(() =>
      expect(result.current).toEqual({
        microphones: [{ id: 'mic-usb', label: 'USB Microphone' }],
        cameras: [{ id: 'cam-hd', label: 'HD Webcam' }],
      })
    )
  })

  it('stops listening when it goes away', async () => {
    const { unmount } = renderHook(() => useCaptureDevices())
    await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(1))
    unmount()
    target.dispatchEvent(new Event('devicechange'))
    expect(enumerateDevices).toHaveBeenCalledTimes(1)
  })

  it('keeps the last list when the browser will not enumerate', async () => {
    const { result } = renderHook(() => useCaptureDevices())
    await waitFor(() => expect(result.current.microphones).toHaveLength(1))

    enumerateDevices.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
    plugIn()
    await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(2))
    expect(result.current.microphones).toHaveLength(1)
  })

  it('lists nothing where the browser has no device enumeration', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
    const { result } = renderHook(() => useCaptureDevices())
    await act(async () => {})
    expect(result.current).toEqual({ microphones: [], cameras: [] })
  })

  describe('a remembered device that is not connected', () => {
    it('is said once, while idle', async () => {
      useRecorderStore.setState({
        devicePreferences: { microphoneId: 'mic-gone', cameraId: null, voiceProcessing: true },
      })
      renderHook(() => useCaptureDevices())
      await waitFor(() => expect(useRecorderStore.getState().notice).toBe(MIC_MISSING))

      // Said once: clearing it and enumerating again does not repeat it.
      act(() => useRecorderStore.setState({ notice: null }))
      plugIn(USB, CAMERA)
      await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(2))
      expect(useRecorderStore.getState().notice).toBeNull()
    })

    it('is said again if it comes back and goes again', async () => {
      useRecorderStore.setState({
        devicePreferences: { microphoneId: 'mic-headset', cameraId: null, voiceProcessing: true },
      })
      renderHook(() => useCaptureDevices())
      await waitFor(() => expect(useRecorderStore.getState().notice).toBe(MIC_MISSING))
      act(() => useRecorderStore.setState({ notice: null }))

      plugIn(USB, HEADSET)
      await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(2))
      expect(useRecorderStore.getState().notice).toBeNull()

      plugIn(USB)
      await waitFor(() => expect(useRecorderStore.getState().notice).toBe(MIC_MISSING))
    })

    it('does not take the channel from another notice', async () => {
      useRecorderStore.setState({
        notice: 'Something else',
        devicePreferences: { microphoneId: 'mic-gone', cameraId: null, voiceProcessing: true },
      })
      renderHook(() => useCaptureDevices())
      await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(1))
      expect(useRecorderStore.getState().notice).toBe('Something else')
    })

    it('is not said during a take, which it never changes, but once the take is over', async () => {
      useRecorderStore.setState({
        state: 'recording',
        devicePreferences: { microphoneId: 'mic-usb', cameraId: null, voiceProcessing: true },
      })
      renderHook(() => useCaptureDevices())
      await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(1))

      plugIn(HEADSET, CAMERA)
      await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(2))
      expect(useRecorderStore.getState().notice).toBeNull()
      expect(useRecorderStore.getState().devicePreferences.microphoneId).toBe('mic-usb')

      act(() => useRecorderStore.setState({ state: 'idle' }))
      await waitFor(() => expect(useRecorderStore.getState().notice).toBe(MIC_MISSING))
    })

    it('is not said before permission, when the browser names no devices', async () => {
      devices = [device('audioinput', '', ''), device('videoinput', '', '')]
      useRecorderStore.setState({
        devicePreferences: { microphoneId: 'mic-usb', cameraId: 'cam-hd', voiceProcessing: true },
      })
      renderHook(() => useCaptureDevices())
      await waitFor(() => expect(enumerateDevices).toHaveBeenCalledTimes(1))
      expect(useRecorderStore.getState().notice).toBeNull()
    })
  })
})
