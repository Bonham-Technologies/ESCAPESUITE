import '@escapesuite/shared/test/setup'
import { vi } from 'vitest'
import { installCanvasContextDouble } from './doubles/canvas'

// Mock IndexedDB for storage tests
const indexedDB = {
  open: vi.fn(),
  deleteDatabase: vi.fn(),
}
vi.stubGlobal('indexedDB', indexedDB)

// Mock URL.createObjectURL and revokeObjectURL
const OriginalURL = globalThis.URL
vi.stubGlobal('URL', class extends OriginalURL {
  static createObjectURL = vi.fn(() => 'blob:mock-url')
  static revokeObjectURL = vi.fn()
})

// Recording double for HTMLCanvasElement.getContext('2d') + toBlob(), shared
// by every test (WebCodecs recorder, thumbnail generation, etc). See
// src/test/doubles/canvas.ts for how to inspect/configure it per test.
installCanvasContextDouble()

// jsdom does no layout and has no scrollIntoView. useSavedTakeReveal calls it
// on the row of a take just saved.
Element.prototype.scrollIntoView = vi.fn()

// Helper to create a mock MediaStreamTrack with all required methods
function createMockAudioTrack() {
  return {
    id: 'mock-destination-audio-track',
    kind: 'audio' as const,
    label: 'Mock destination audio track',
    enabled: true,
    muted: false,
    readyState: 'live' as const,
    stop: vi.fn(),
    clone: vi.fn(),
    getCapabilities: vi.fn(() => ({})),
    getConstraints: vi.fn(() => ({})),
    getSettings: vi.fn(() => ({})),
    applyConstraints: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
    onended: null,
    onmute: null,
    onunmute: null,
  }
}

// Mock AudioContext for audio tests
vi.stubGlobal('AudioContext', class AudioContext {
  state = 'running'
  resume = vi.fn().mockResolvedValue(undefined)
  createBufferSource = vi.fn(() => ({
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  }))
  createGain = vi.fn(() => ({
    connect: vi.fn(),
    gain: { value: 1 },
  }))
  createAnalyser = vi.fn(() => ({
    connect: vi.fn(),
    fftSize: 256,
    frequencyBinCount: 128,
    getByteFrequencyData: vi.fn(),
  }))
  createMediaStreamSource = vi.fn(() => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
  }))
  createMediaStreamDestination = vi.fn(() => ({
    stream: {
      getAudioTracks: vi.fn(() => [createMockAudioTrack()]),
    },
  }))
  createScriptProcessor = vi.fn(() => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    onaudioprocess: null,
  }))
  decodeAudioData = vi.fn()
  close = vi.fn()
  destination = {}
})

// Mock MediaRecorder
vi.stubGlobal('MediaRecorder', class MediaRecorder {
  state = 'inactive'
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: ((event: Event) => void) | null = null

  stream: MediaStream
  options?: MediaRecorderOptions

  constructor(stream: MediaStream, options?: MediaRecorderOptions) {
    this.stream = stream
    this.options = options
  }

  start = vi.fn(() => { this.state = 'recording' })
  stop = vi.fn(() => {
    this.state = 'inactive'
    this.onstop?.()
  })
  pause = vi.fn(() => { this.state = 'paused' })
  resume = vi.fn(() => { this.state = 'recording' })

  static isTypeSupported = vi.fn(() => true)
})

// Mock MediaStream
vi.stubGlobal('MediaStream', class MediaStream {
  id = 'mock-stream-id'
  active = true

  tracks: MediaStreamTrack[]

  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = tracks
  }

  getVideoTracks = vi.fn(() => this.tracks.filter(t => t.kind === 'video'))
  getAudioTracks = vi.fn(() => this.tracks.filter(t => t.kind === 'audio'))
  getTracks = vi.fn(() => this.tracks)
  addTrack = vi.fn((track: MediaStreamTrack) => this.tracks.push(track))
  removeTrack = vi.fn()
})

// Mock navigator.mediaDevices
Object.defineProperty(navigator, 'mediaDevices', {
  writable: true,
  // configurable so a test can redefine it (see withMediaDevices() in
  // core/permissions.test.ts) and put the original back afterwards.
  configurable: true,
  value: {
    getUserMedia: vi.fn().mockResolvedValue(new MediaStream()),
    getDisplayMedia: vi.fn().mockResolvedValue(new MediaStream()),
    enumerateDevices: vi.fn().mockResolvedValue([]),
  },
})
