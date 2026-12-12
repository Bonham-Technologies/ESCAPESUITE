// ESCSUITE-515: the parts of "Record voice-over" that are not React — the
// reasons shown when the microphone cannot be used, the recording's name and
// type, the level meter's reading, and opening the chosen microphone.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MICROPHONE_BLOCKED_BY_PAGE,
  MICROPHONE_BLOCKED_EMBEDDED,
  MICROPHONE_BUSY,
  MICROPHONE_REFUSED,
  MICROPHONE_REFUSED_EMBEDDED,
  MICROPHONE_UNSUPPORTED,
  NO_MICROPHONE,
  VOICE_OVER_DEVICE_KEY,
  microphoneLevel,
  microphonePolicyBlocks,
  openMicrophone,
  readVoiceOverDevice,
  recorderMimeType,
  storeVoiceOverDevice,
  voiceOverName,
  voiceOverRefusal,
} from './voiceOver'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('voiceOverRefusal', () => {
  it('says the user refused, with the embedded host named when embedded', () => {
    const refused = new DOMException('denied', 'NotAllowedError')
    expect(voiceOverRefusal(refused, false)).toBe(MICROPHONE_REFUSED)
    expect(voiceOverRefusal(refused, true)).toBe(MICROPHONE_REFUSED_EMBEDDED)
    expect(MICROPHONE_REFUSED_EMBEDDED).toMatch(/allow="microphone"/)
  })

  it('says there is no microphone for a missing or unmatched device', () => {
    expect(voiceOverRefusal(new DOMException('none', 'NotFoundError'), false)).toBe(NO_MICROPHONE)
    expect(voiceOverRefusal(new DOMException('none', 'OverconstrainedError'), true)).toBe(NO_MICROPHONE)
  })

  it('says the microphone could not be opened for anything else', () => {
    expect(voiceOverRefusal(new DOMException('held', 'NotReadableError'), false)).toBe(MICROPHONE_BUSY)
    expect(voiceOverRefusal(undefined, false)).toBe(MICROPHONE_BUSY)
  })

  it('has a reason for a browser that cannot record at all', () => {
    expect(MICROPHONE_UNSUPPORTED).toMatch(/cannot record from a microphone/)
  })
})

describe('microphonePolicyBlocks', () => {
  it('is false when the browser cannot say', () => {
    expect(microphonePolicyBlocks({} as Document)).toBe(false)
  })

  it('reads the Permissions Policy, or the older Feature Policy', () => {
    const denies = { allowsFeature: vi.fn(() => false) }
    const allows = { allowsFeature: vi.fn(() => true) }
    expect(microphonePolicyBlocks({ permissionsPolicy: denies } as unknown as Document)).toBe(true)
    expect(denies.allowsFeature).toHaveBeenCalledWith('microphone')
    expect(microphonePolicyBlocks({ featurePolicy: denies } as unknown as Document)).toBe(true)
    expect(microphonePolicyBlocks({ featurePolicy: allows } as unknown as Document)).toBe(false)
  })

  it('is false when asking throws', () => {
    const broken = { allowsFeature: () => { throw new Error('nope') } }
    expect(microphonePolicyBlocks({ permissionsPolicy: broken } as unknown as Document)).toBe(false)
  })

  it('has a reason for the page and for an embedding host', () => {
    expect(MICROPHONE_BLOCKED_EMBEDDED).toMatch(/embedded/)
    expect(MICROPHONE_BLOCKED_BY_PAGE).toMatch(/does not allow/)
  })
})

describe('recorderMimeType', () => {
  it('takes the first type the browser records', () => {
    expect(recorderMimeType((type) => type === 'audio/ogg;codecs=opus')).toBe('audio/ogg;codecs=opus')
    expect(recorderMimeType(() => true)).toBe('audio/webm;codecs=opus')
  })

  it('leaves the choice to the browser when it records none of them', () => {
    expect(recorderMimeType(() => false)).toBeUndefined()
  })
})

describe('voiceOverName', () => {
  it('numbers voice-overs after the ones already in the library', () => {
    expect(voiceOverName([], 'audio/webm;codecs=opus')).toBe('Voice-over 1.webm')
    expect(
      voiceOverName([{ name: 'Voice-over 1.webm' }, { name: 'Voice-over 3.ogg' }, { name: 'talk.mp4' }], 'audio/ogg')
    ).toBe('Voice-over 4.ogg')
  })

  it('names an MP4 recording .m4a, and anything unknown .webm', () => {
    expect(voiceOverName([], 'audio/mp4')).toBe('Voice-over 1.m4a')
    expect(voiceOverName([], '')).toBe('Voice-over 1.webm')
  })
})

describe('microphoneLevel', () => {
  it('is the RMS of the analyser bins over 128, at most 1', () => {
    const fill = (value: number) => ({
      frequencyBinCount: 4,
      getByteFrequencyData: (data: Uint8Array) => data.fill(value),
    }) as unknown as AnalyserNode
    expect(microphoneLevel(fill(0))).toBe(0)
    expect(microphoneLevel(fill(64))).toBe(0.5)
    expect(microphoneLevel(fill(255))).toBe(1)
  })
})

describe('remembering the microphone', () => {
  it('starts with the default and remembers a chosen device', () => {
    expect(readVoiceOverDevice()).toBeNull()
    storeVoiceOverDevice('mic-usb')
    expect(localStorage.getItem(VOICE_OVER_DEVICE_KEY)).toBe('mic-usb')
    expect(readVoiceOverDevice()).toBe('mic-usb')
    storeVoiceOverDevice(null)
    expect(readVoiceOverDevice()).toBeNull()
  })

  it('forgets quietly where storage is blocked', () => {
    vi.mocked(localStorage.getItem).mockImplementationOnce(() => { throw new Error('blocked') })
    expect(readVoiceOverDevice()).toBeNull()
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => { throw new Error('blocked') })
    expect(() => storeVoiceOverDevice('mic-usb')).not.toThrow()
  })
})

describe('openMicrophone', () => {
  const stream = {} as MediaStream

  it('asks for the chosen device exactly, with voice processing on', async () => {
    const getUserMedia = vi.fn(async () => stream)
    await expect(openMicrophone({ getUserMedia } as unknown as MediaDevices, 'mic-usb')).resolves.toBe(stream)
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { deviceId: { exact: 'mic-usb' }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
  })

  it('falls back to the default when the chosen device is gone, as ESCAPECRAFT does', async () => {
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('gone', 'OverconstrainedError'))
      .mockResolvedValueOnce(stream)
    await expect(openMicrophone({ getUserMedia } as unknown as MediaDevices, 'mic-usb')).resolves.toBe(stream)
    expect(getUserMedia).toHaveBeenLastCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
  })

  it('passes any other failure on, and a missing default too', async () => {
    const refused = new DOMException('no', 'NotAllowedError')
    await expect(
      openMicrophone({ getUserMedia: vi.fn().mockRejectedValue(refused) } as unknown as MediaDevices, 'mic-usb')
    ).rejects.toBe(refused)
    const missing = new DOMException('none', 'NotFoundError')
    const getUserMedia = vi.fn().mockRejectedValue(missing)
    await expect(openMicrophone({ getUserMedia } as unknown as MediaDevices, null)).rejects.toBe(missing)
    expect(getUserMedia).toHaveBeenCalledTimes(1)
  })
})
