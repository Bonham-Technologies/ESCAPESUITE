// How ESCAPECRAFT and ESCAPEARTIST choose a microphone (ESCSUITE-511,
// ESCSUITE-515): the browser's device list as picker options, the constraints
// a choice becomes, and how a request for a device that is gone is told apart.
import { describe, expect, it } from 'vitest'
import { isMissingDeviceError, microphoneConstraints, namedCaptureDevices } from './index'

function device(kind: MediaDeviceKind, deviceId: string, label: string): MediaDeviceInfo {
  return { kind, deviceId, label, groupId: 'g', toJSON: () => ({}) } as MediaDeviceInfo
}

describe('namedCaptureDevices', () => {
  it('lists the named devices of one kind, in the browser\'s order', () => {
    const devices = [
      device('audioinput', 'mic-a', 'Desk microphone'),
      device('videoinput', 'cam-a', 'Webcam'),
      device('audioinput', 'mic-b', 'Headset'),
      device('audiooutput', 'out-a', 'Speakers'),
    ]
    expect(namedCaptureDevices(devices, 'audioinput')).toEqual([
      { id: 'mic-a', label: 'Desk microphone' },
      { id: 'mic-b', label: 'Headset' },
    ])
    expect(namedCaptureDevices(devices, 'videoinput')).toEqual([{ id: 'cam-a', label: 'Webcam' }])
  })

  it('leaves out unnamed entries (no permission yet) and the system\'s default stand-ins', () => {
    const devices = [
      device('audioinput', '', ''),
      device('audioinput', 'mic-a', ''),
      device('audioinput', 'default', 'Default - Desk microphone'),
      device('audioinput', 'communications', 'Communications - Headset'),
      device('audioinput', 'mic-b', 'Headset'),
    ]
    expect(namedCaptureDevices(devices, 'audioinput')).toEqual([{ id: 'mic-b', label: 'Headset' }])
  })
})

describe('microphoneConstraints', () => {
  it('asks for no device when nothing was chosen, voice processing on', () => {
    expect(microphoneConstraints(null, true)).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    })
  })

  it('asks for the chosen microphone exactly, voice processing off', () => {
    expect(microphoneConstraints('mic-usb', false)).toEqual({
      deviceId: { exact: 'mic-usb' },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    })
  })
})

describe('isMissingDeviceError', () => {
  it('is true for a device that matched nothing or is not there', () => {
    expect(isMissingDeviceError(new DOMException('gone', 'OverconstrainedError'))).toBe(true)
    expect(isMissingDeviceError(new DOMException('gone', 'NotFoundError'))).toBe(true)
  })

  it('reads through a wrapping error to its cause', () => {
    const wrapped = new Error('Microphone failed', { cause: new DOMException('gone', 'NotFoundError') })
    expect(isMissingDeviceError(wrapped)).toBe(true)
  })

  it('is false for a refusal, anything else, and things that are not errors', () => {
    expect(isMissingDeviceError(new DOMException('no', 'NotAllowedError'))).toBe(false)
    expect(isMissingDeviceError(new Error('other'))).toBe(false)
    expect(isMissingDeviceError(null)).toBe(false)
    expect(isMissingDeviceError('NotFoundError')).toBe(false)
  })
})
