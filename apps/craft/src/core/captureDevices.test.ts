// ESCSUITE-511: which microphone and camera a take records, and whether the
// browser's voice processing is on — the constraints a choice turns into, how
// it is remembered on the device, and how the browser's device list becomes
// the pickers' options.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CAMERA_DEVICE_KEY,
  MICROPHONE_DEVICE_KEY,
  VOICE_PROCESSING_KEY,
  defaultDevicePreferences,
  isMissingDeviceError,
  listCaptureDevices,
  microphoneConstraints,
  missingDevices,
  readDevicePreferences,
  storeDevicePreferences,
  webcamConstraints,
} from './captureDevices'
import { CaptureRequestError } from './permissions'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

function device(kind: MediaDeviceKind, deviceId: string, label: string): MediaDeviceInfo {
  return { kind, deviceId, label, groupId: 'g', toJSON: () => ({}) } as MediaDeviceInfo
}

describe('microphoneConstraints', () => {
  it('keeps today\'s processing and asks for no device when nothing was chosen', () => {
    expect(microphoneConstraints(null, true)).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    })
  })

  it('asks for the chosen microphone exactly', () => {
    expect(microphoneConstraints('mic-usb', true)).toEqual({
      deviceId: { exact: 'mic-usb' },
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    })
  })

  it('turns all three processing constraints off together', () => {
    expect(microphoneConstraints('mic-usb', false)).toEqual({
      deviceId: { exact: 'mic-usb' },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    })
  })
})

describe('webcamConstraints', () => {
  it('asks for no device when nothing was chosen', () => {
    const constraints = webcamConstraints(null)
    expect(constraints).not.toHaveProperty('deviceId')
    expect(constraints).toMatchObject({ width: { ideal: 1280 }, height: { ideal: 720 } })
  })

  it('asks for the chosen camera exactly, keeping the size and rate it always asked for', () => {
    expect(webcamConstraints('cam-hd')).toMatchObject({
      deviceId: { exact: 'cam-hd' },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
    })
  })
})

describe('remembering the choice', () => {
  it('starts from the defaults: no device chosen, voice processing on', () => {
    expect(readDevicePreferences()).toEqual({ microphoneId: null, cameraId: null, voiceProcessing: true })
    expect(defaultDevicePreferences).toEqual({ microphoneId: null, cameraId: null, voiceProcessing: true })
  })

  it('reads back what was stored', () => {
    storeDevicePreferences({ microphoneId: 'mic-usb', cameraId: 'cam-hd', voiceProcessing: false })
    expect(localStorage.getItem(MICROPHONE_DEVICE_KEY)).toBe('mic-usb')
    expect(localStorage.getItem(CAMERA_DEVICE_KEY)).toBe('cam-hd')
    expect(localStorage.getItem(VOICE_PROCESSING_KEY)).toBe('off')
    expect(readDevicePreferences()).toEqual({ microphoneId: 'mic-usb', cameraId: 'cam-hd', voiceProcessing: false })
  })

  it('forgets a device when the default is chosen again', () => {
    storeDevicePreferences({ microphoneId: 'mic-usb', cameraId: 'cam-hd', voiceProcessing: true })
    storeDevicePreferences({ microphoneId: null, cameraId: null, voiceProcessing: true })
    expect(localStorage.getItem(MICROPHONE_DEVICE_KEY)).toBeNull()
    expect(localStorage.getItem(CAMERA_DEVICE_KEY)).toBeNull()
    expect(readDevicePreferences()).toEqual(defaultDevicePreferences)
  })

  it('reads an unknown voice-processing value as on', () => {
    localStorage.setItem(VOICE_PROCESSING_KEY, 'banana')
    expect(readDevicePreferences().voiceProcessing).toBe(true)
  })

  // A sandboxed frame without allow-same-origin throws on the very access
  // to `localStorage`.
  function blockStorage() {
    storeDevicePreferences({ microphoneId: 'mic-usb', cameraId: 'cam-hd', voiceProcessing: false })
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')!
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError')
      },
    })
    return () => Object.defineProperty(window, 'localStorage', descriptor)
  }

  it('falls back to the defaults where storage cannot be read', () => {
    const restore = blockStorage()
    try {
      expect(readDevicePreferences()).toEqual(defaultDevicePreferences)
    } finally {
      restore()
    }
  })

  it('does not throw where storage cannot be written', () => {
    const restore = blockStorage()
    try {
      expect(() =>
        storeDevicePreferences({ microphoneId: 'mic-usb', cameraId: null, voiceProcessing: true })
      ).not.toThrow()
    } finally {
      restore()
    }
  })
})

describe('listCaptureDevices', () => {
  it('lists named microphones and cameras, leaving out the browser\'s own default entries', () => {
    const lists = listCaptureDevices([
      device('audioinput', 'default', 'Default - USB Microphone'),
      device('audioinput', 'communications', 'Communications - Headset'),
      device('audioinput', 'mic-usb', 'USB Microphone'),
      device('audioinput', 'mic-headset', 'Headset Microphone'),
      device('videoinput', 'cam-hd', 'HD Webcam'),
      device('audiooutput', 'spk', 'Speakers'),
    ])
    expect(lists).toEqual({
      microphones: [
        { id: 'mic-usb', label: 'USB Microphone' },
        { id: 'mic-headset', label: 'Headset Microphone' },
      ],
      cameras: [{ id: 'cam-hd', label: 'HD Webcam' }],
    })
  })

  it('lists nothing before permission, when the browser hides names and ids', () => {
    expect(
      listCaptureDevices([device('audioinput', '', ''), device('videoinput', '', '')])
    ).toEqual({ microphones: [], cameras: [] })
  })
})

describe('missingDevices', () => {
  const lists = {
    microphones: [{ id: 'mic-usb', label: 'USB Microphone' }],
    cameras: [{ id: 'cam-hd', label: 'HD Webcam' }],
  }

  it('names a remembered device that is not in the list', () => {
    expect(
      missingDevices({ microphoneId: 'mic-gone', cameraId: 'cam-hd', voiceProcessing: true }, lists)
    ).toEqual(['microphone'])
    expect(
      missingDevices({ microphoneId: 'mic-gone', cameraId: 'cam-gone', voiceProcessing: true }, lists)
    ).toEqual(['webcam', 'microphone'])
  })

  it('names nothing when the default is chosen or the device is there', () => {
    expect(missingDevices(defaultDevicePreferences, lists)).toEqual([])
    expect(
      missingDevices({ microphoneId: 'mic-usb', cameraId: 'cam-hd', voiceProcessing: true }, lists)
    ).toEqual([])
  })

  it('cannot tell before permission, so names nothing', () => {
    expect(
      missingDevices(
        { microphoneId: 'mic-gone', cameraId: 'cam-gone', voiceProcessing: true },
        { microphones: [], cameras: [] }
      )
    ).toEqual([])
  })
})

describe('isMissingDeviceError', () => {
  it.each(['OverconstrainedError', 'NotFoundError'])('reads a %s as a device that is gone', (name) => {
    const cause = new DOMException('gone', name)
    expect(isMissingDeviceError(cause)).toBe(true)
    expect(isMissingDeviceError(new CaptureRequestError('microphone', 'x', { cause }))).toBe(true)
  })

  it.each(['NotAllowedError', 'NotReadableError', 'AbortError'])('does not read a %s as one', (name) => {
    const cause = new DOMException('no', name)
    expect(isMissingDeviceError(cause)).toBe(false)
    expect(isMissingDeviceError(new CaptureRequestError('webcam', 'x', { cause }))).toBe(false)
  })

  it('does not read a non-error as one', () => {
    expect(isMissingDeviceError('nope')).toBe(false)
    expect(isMissingDeviceError(null)).toBe(false)
  })
})
