import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Recorder } from './recorder'
import {
  markAnnouncement,
  markLine,
  marksWithin,
  parseMarkLines,
  takeMarkTime,
} from './takeMarks'
import type { RecordingConfig } from '../store/types'

vi.mock('webm-duration-fix', () => ({
  default: vi.fn((blob: Blob) => Promise.resolve(blob)),
}))

vi.mock('./permissions', () => ({
  getSupportedMimeType: vi.fn(() => 'video/webm;codecs=vp9,opus'),
  getSupportedAudioMimeType: vi.fn(() => 'audio/webm;codecs=opus'),
  stopStream: vi.fn(),
}))

const config: RecordingConfig = {
  screenEnabled: true,
  webcamEnabled: false,
  microphoneEnabled: false,
  systemAudioEnabled: false,
  webcamPosition: 'bottom-right',
  webcamSize: 0.2,
  webcamShape: 'circle',
  countdownSeconds: 0,
  separateTracks: false,
}

function screenStream(): MediaStream {
  const track = {
    id: 'screen-video',
    kind: 'video',
    readyState: 'live',
    stop: vi.fn(),
    getSettings: vi.fn(() => ({})),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as MediaStreamTrack
  const stream = new MediaStream([track])
  vi.mocked(stream.getVideoTracks).mockReturnValue([track as MediaStreamVideoTrack])
  vi.mocked(stream.getAudioTracks).mockReturnValue([])
  vi.mocked(stream.getTracks).mockReturnValue([track])
  return stream
}

describe('takeMarkTime: a mark is on the take’s recorded clock (ESCSUITE-567)', () => {
  let recorder: Recorder

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-08T09:00:00Z'))
    recorder = new Recorder({})
  })

  afterEach(() => {
    recorder.dispose()
    vi.useRealTimers()
  })

  it('leaves out the time spent paused, before and after a resume', async () => {
    await recorder.initialize(screenStream(), null, null, config)
    recorder.start()

    vi.advanceTimersByTime(2000)
    const beforePause = takeMarkTime(recorder)

    recorder.pause()
    vi.advanceTimersByTime(10_000) // paused: none of this is in the file
    recorder.resume()
    vi.advanceTimersByTime(1500)
    const afterResume = takeMarkTime(recorder)

    recorder.pause()
    vi.advanceTimersByTime(4000)
    recorder.resume()
    vi.advanceTimersByTime(250)
    const afterSecondResume = takeMarkTime(recorder)

    expect(beforePause).toBe(2)
    expect(afterResume).toBe(3.5)
    expect(afterSecondResume).toBe(3.75)
  })

  it('is rounded to the millisecond', async () => {
    await recorder.initialize(screenStream(), null, null, config)
    recorder.start()
    vi.advanceTimersByTime(1234)
    expect(takeMarkTime({ getDuration: () => 1.2345678 })).toBe(1.235)
    expect(takeMarkTime(recorder)).toBe(1.234)
  })
})

describe('the marks file (crash-safe takes)', () => {
  it('is one time per line, read back ascending', () => {
    const text = [3.5, 1.25, 7].map(markLine).join('')
    expect(text).toBe('3.5\n1.25\n7\n')
    expect(parseMarkLines(text)).toEqual([1.25, 3.5, 7])
  })

  it('drops a torn last line and anything that is not a time', () => {
    expect(parseMarkLines('1.5\n2.25\nnope\n-1\n\n4.\n')).toEqual([1.5, 2.25, 4])
    // "2.2" is the front of a "2.25\n" the crash cut short.
    expect(parseMarkLines('1.5\n2.2')).toEqual([1.5])
    expect(parseMarkLines('')).toEqual([])
  })
})

describe('marksWithin', () => {
  it('keeps the marks inside the take, ascending, without repeats', () => {
    expect(marksWithin([4, 1, 1, 9.5, 2], 5)).toEqual([1, 2, 4])
  })

  it('keeps a mark at the very end and drops what is not a time', () => {
    expect(marksWithin([5, Number.NaN, -0.5, Infinity, 0], 5)).toEqual([0, 5])
  })

  it('keeps every finite mark when the length is not known', () => {
    expect(marksWithin([3, 1], Infinity)).toEqual([1, 3])
    expect(marksWithin([3, 1], 0)).toEqual([1, 3])
  })
})

describe('markAnnouncement', () => {
  it('says which mark and where', () => {
    expect(markAnnouncement([1.2, 14.9])).toBe('Mark 2 at 00:14')
    expect(markAnnouncement([75])).toBe('Mark 1 at 01:15')
  })

  it('says nothing before the first mark', () => {
    expect(markAnnouncement([])).toBeNull()
  })
})
