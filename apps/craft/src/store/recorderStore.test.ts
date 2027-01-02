import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useRecorderStore } from './recorderStore'
import { defaultConfig, type DetailedCapabilities } from './types'
import type { SourceVideo } from '@escapesuite/shared/types'

// loadRecordings talks to the storage layer — that's a collaborator, not the
// module under test, so it's mocked to control what recordings/thumbnails
// come back while exercising recorderStore's own sorting/mapping logic.
vi.mock('../core/storage', () => ({
  getRecordingsMetadata: vi.fn(),
  getThumbnail: vi.fn(),
  createBlobUrl: vi.fn(),
  revokeBlobUrl: vi.fn(),
  hasSpaceForRecording: vi.fn(),
}))

import {
  getRecordingsMetadata,
  getThumbnail,
  createBlobUrl,
  revokeBlobUrl,
  hasSpaceForRecording,
} from '../core/storage'

describe('recorderStore', () => {
  beforeEach(() => {
    // Reset store to initial state before each test
    useRecorderStore.setState({
      state: 'idle',
      config: { ...defaultConfig },
      capabilities: {
        screenCapture: false,
        webcam: false,
        microphone: false,
        systemAudio: false,
        mediaRecorder: false,
      },
      recordings: [],
      savedTakeId: null,
      currentDuration: 0,
      countdownValue: 0,
      audioLevels: { microphone: 0, system: 0 },
      screenStream: null,
      webcamStream: null,
      hasStorageSpace: true,
      mp4Support: { state: 'checking', supported: false, audio: false },
    })
  })

  describe('initial state', () => {
    it('should have idle state initially', () => {
      const { state } = useRecorderStore.getState()
      expect(state).toBe('idle')
    })

    it('should have default config', () => {
      const { config } = useRecorderStore.getState()
      expect(config.screenEnabled).toBe(true)
      expect(config.webcamEnabled).toBe(false)
      expect(config.microphoneEnabled).toBe(true)
      expect(config.countdownSeconds).toBe(3)
    })

    it('should have no recordings initially', () => {
      const { recordings } = useRecorderStore.getState()
      expect(recordings).toHaveLength(0)
    })

    it('should not claim MP4 support before the codec probe has answered', () => {
      const { mp4Support } = useRecorderStore.getState()
      expect(mp4Support).toEqual({ state: 'checking', supported: false, audio: false })
    })
  })

  describe('setState', () => {
    it('should update recording state', () => {
      const { setState } = useRecorderStore.getState()

      setState('recording')
      expect(useRecorderStore.getState().state).toBe('recording')

      setState('paused')
      expect(useRecorderStore.getState().state).toBe('paused')

      setState('idle')
      expect(useRecorderStore.getState().state).toBe('idle')
    })
  })

  describe('setConfig', () => {
    it('should update config partially', () => {
      const { setConfig } = useRecorderStore.getState()

      setConfig({ screenEnabled: false })
      expect(useRecorderStore.getState().config.screenEnabled).toBe(false)
      expect(useRecorderStore.getState().config.webcamEnabled).toBe(false) // unchanged
    })

    it('should update webcam settings', () => {
      const { setConfig } = useRecorderStore.getState()

      setConfig({
        webcamEnabled: true,
        webcamPosition: 'top-left',
        webcamSize: 0.3,
        webcamShape: 'rectangle',
      })

      const { config } = useRecorderStore.getState()
      expect(config.webcamEnabled).toBe(true)
      expect(config.webcamPosition).toBe('top-left')
      expect(config.webcamSize).toBe(0.3)
      expect(config.webcamShape).toBe('rectangle')
    })
  })

  describe('setCapabilities', () => {
    it('should update capabilities', () => {
      const { setCapabilities } = useRecorderStore.getState()

      setCapabilities({
        screenCapture: true,
        webcam: true,
        microphone: true,
        systemAudio: false,
        mediaRecorder: true,
      })

      const { capabilities } = useRecorderStore.getState()
      expect(capabilities.screenCapture).toBe(true)
      expect(capabilities.webcam).toBe(true)
      expect(capabilities.microphone).toBe(true)
      expect(capabilities.systemAudio).toBe(false)
      expect(capabilities.mediaRecorder).toBe(true)
    })
  })

  describe('setCountdown', () => {
    it('should update countdown value', () => {
      const { setCountdown } = useRecorderStore.getState()

      setCountdown(3)
      expect(useRecorderStore.getState().countdownValue).toBe(3)

      setCountdown(2)
      expect(useRecorderStore.getState().countdownValue).toBe(2)
    })
  })

  describe('setCurrentDuration', () => {
    it('should update current duration', () => {
      const { setCurrentDuration } = useRecorderStore.getState()

      setCurrentDuration(10.5)
      expect(useRecorderStore.getState().currentDuration).toBe(10.5)
    })
  })

  describe('setAudioLevels', () => {
    it('should update audio levels', () => {
      const { setAudioLevels } = useRecorderStore.getState()

      setAudioLevels({ microphone: 0.5, system: 0.3 })

      const { audioLevels } = useRecorderStore.getState()
      expect(audioLevels.microphone).toBe(0.5)
      expect(audioLevels.system).toBe(0.3)
    })
  })

  describe('recordings management', () => {
    it('should add a recording', () => {
      const { addRecording } = useRecorderStore.getState()

      addRecording({
        id: 'test-1',
        name: 'Test Recording',
        duration: 60,
        createdAt: Date.now(),
        size: 1000000,
        hasWebcam: false,
        hasAudio: true,
      })

      const { recordings } = useRecorderStore.getState()
      expect(recordings).toHaveLength(1)
      expect(recordings[0].id).toBe('test-1')
      expect(recordings[0].name).toBe('Test Recording')
    })

    it('groups a recovered companion with the primary that was saved earlier', () => {
      const { addRecording } = useRecorderStore.getState()
      const part = { name: 'test', duration: 6, createdAt: 1, size: 10, hasWebcam: true, hasAudio: false, takeId: 'a' }
      addRecording({ ...part, id: 'audio', role: 'mic' })
      addRecording({ ...part, id: 'a', role: 'screen' })
      addRecording({ ...part, id: 'b', takeId: 'b', createdAt: 2 })
      addRecording({ ...part, id: 'camera', role: 'webcam' })
      expect(useRecorderStore.getState().recordings.map(row => row.id)).toEqual(['b', 'a', 'camera', 'audio'])
    })

    it('should remove a recording', () => {
      const { addRecording, removeRecording } = useRecorderStore.getState()

      addRecording({
        id: 'test-1',
        name: 'Test Recording 1',
        duration: 60,
        createdAt: Date.now(),
        size: 1000000,
        hasWebcam: false,
        hasAudio: true,
      })

      addRecording({
        id: 'test-2',
        name: 'Test Recording 2',
        duration: 120,
        createdAt: Date.now(),
        size: 2000000,
        hasWebcam: true,
        hasAudio: true,
      })

      expect(useRecorderStore.getState().recordings).toHaveLength(2)

      removeRecording('test-1')

      const { recordings } = useRecorderStore.getState()
      expect(recordings).toHaveLength(1)
      expect(recordings[0].id).toBe('test-2')
    })

    // ESCSUITE-103. `loadRecordings` mints one object URL per recording's
    // thumbnail, and nothing was revoking a deleted recording's — it used to
    // outlive the recording it named for the life of the tab.
    it('revokes a removed recording\'s thumbnail URL', () => {
      vi.mocked(revokeBlobUrl).mockClear()
      const { addRecording, removeRecording } = useRecorderStore.getState()

      addRecording({
        id: 'test-1',
        name: 'Has A Thumb',
        duration: 60,
        createdAt: Date.now(),
        size: 1000000,
        thumbnailUrl: 'blob:thumb-1',
        hasWebcam: false,
        hasAudio: true,
      })

      removeRecording('test-1')

      expect(revokeBlobUrl).toHaveBeenCalledWith('blob:thumb-1')
    })

    it('revokes nothing for a recording with no thumbnail', () => {
      vi.mocked(revokeBlobUrl).mockClear()
      const { addRecording, removeRecording } = useRecorderStore.getState()

      addRecording({
        id: 'test-1',
        name: 'No Thumb',
        duration: 60,
        createdAt: Date.now(),
        size: 1000000,
        hasWebcam: false,
        hasAudio: true,
      })

      removeRecording('test-1')

      expect(revokeBlobUrl).not.toHaveBeenCalled()
    })
  })

  describe('setStreams', () => {
    it('should update streams', () => {
      const { setStreams } = useRecorderStore.getState()
      const mockScreenStream = new MediaStream()
      const mockWebcamStream = new MediaStream()

      setStreams(mockScreenStream, mockWebcamStream)

      const { screenStream, webcamStream } = useRecorderStore.getState()
      expect(screenStream).toBe(mockScreenStream)
      expect(webcamStream).toBe(mockWebcamStream)
    })

    it('should allow null streams', () => {
      const { setStreams } = useRecorderStore.getState()

      setStreams(null, null)

      const { screenStream, webcamStream } = useRecorderStore.getState()
      expect(screenStream).toBeNull()
      expect(webcamStream).toBeNull()
    })
  })

  describe('setDetailedCapabilities', () => {
    it('should update detailed capabilities', () => {
      const { setDetailedCapabilities } = useRecorderStore.getState()
      const detailed: DetailedCapabilities = {
        screenCapture: { available: true },
        webcam: { available: false, reason: 'no_device', message: 'No camera found' },
        microphone: { available: true },
        systemAudio: { available: false, reason: 'browser_not_supported', message: 'Not supported' },
        mediaRecorder: { available: true },
      }

      setDetailedCapabilities(detailed)

      expect(useRecorderStore.getState().detailedCapabilities).toEqual(detailed)
    })
  })

  describe('setMp4Support', () => {
    it('should record the codec probe\'s answer, reason and all', () => {
      const { setMp4Support } = useRecorderStore.getState()

      // The silent-MP4 shape: offered, but without sound and saying so. The
      // sentence is `audioReason`, the answer about AAC alone (ESCSUITE-61).
      setMp4Support({
        state: 'ready',
        supported: true,
        audio: false,
        audioReason: 'MP4 will have no audio in this browser (no AAC encoder)',
      })

      expect(useRecorderStore.getState().mp4Support).toEqual({
        state: 'ready',
        supported: true,
        audio: false,
        audioReason: 'MP4 will have no audio in this browser (no AAC encoder)',
      })
    })
  })

  // ESCSUITE-669: which row the library marks "New".
  describe('savedTakeId', () => {
    const row = { name: 'test', duration: 6, createdAt: 1, size: 10, hasWebcam: false, hasAudio: false }
    const savedTakeId = () => useRecorderStore.getState().savedTakeId

    it('names a take saved as one file', () => {
      useRecorderStore.getState().addRecording({ ...row, id: 'plain' })
      expect(savedTakeId()).toBe('plain')
    })

    it('names a take of several files once, by its primary', () => {
      const { addRecording } = useRecorderStore.getState()
      addRecording({ ...row, id: 'mic', takeId: 'a', role: 'mic' })
      addRecording({ ...row, id: 'camera', takeId: 'a', role: 'webcam' })
      expect(savedTakeId()).toBeNull()
      addRecording({ ...row, id: 'a', takeId: 'a', role: 'screen' })
      expect(savedTakeId()).toBe('a')
    })

    it('names the primary when a recovery adds a track to a take already listed', () => {
      useRecorderStore.setState({ recordings: [{ ...row, id: 'a', takeId: 'a', role: 'screen' }] })
      useRecorderStore.getState().addRecording({ ...row, id: 'camera', takeId: 'a', role: 'webcam' })
      expect(savedTakeId()).toBe('a')
    })

    it('outlasts the save that set it, and goes when the next take starts', () => {
      const { addRecording, setState } = useRecorderStore.getState()
      setState('saving')
      addRecording({ ...row, id: 'plain' })
      setState('idle')
      expect(savedTakeId()).toBe('plain')
      setState('preparing')
      expect(savedTakeId()).toBeNull()
    })

    it('goes when it is cleared', () => {
      useRecorderStore.getState().addRecording({ ...row, id: 'plain' })
      useRecorderStore.getState().clearSavedTake()
      expect(savedTakeId()).toBeNull()
    })

    it('is not set by a library read back from storage', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        { id: 'stored', name: 'Stored', duration: 10, size: 100, recordedAt: 1000 } as SourceVideo,
      ])
      vi.mocked(getThumbnail).mockResolvedValue(undefined)
      await useRecorderStore.getState().loadRecordings()
      expect(useRecorderStore.getState().recordings).toHaveLength(1)
      expect(savedTakeId()).toBeNull()
    })
  })

  describe('loadRecordings', () => {
    beforeEach(() => {
      vi.mocked(getRecordingsMetadata).mockReset()
      vi.mocked(getThumbnail).mockReset()
      vi.mocked(createBlobUrl).mockReset()
      vi.mocked(revokeBlobUrl).mockReset()
    })

    it('sorts recordings newest-first and resolves thumbnail URLs where available', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        { id: 'older', name: 'Older', duration: 10, size: 100, recordedAt: 1000 } as SourceVideo,
        { id: 'newer', name: 'Newer', duration: 20, size: 200, recordedAt: 3000 } as SourceVideo,
      ])
      const thumbBlob = new Blob(['thumb'])
      vi.mocked(getThumbnail).mockImplementation(async (id: string) =>
        id === 'older' ? thumbBlob : undefined
      )
      vi.mocked(createBlobUrl).mockReturnValue('blob:thumb-url')

      await useRecorderStore.getState().loadRecordings()

      const { recordings } = useRecorderStore.getState()
      expect(recordings.map((r) => r.id)).toEqual(['newer', 'older'])
      expect(recordings.find((r) => r.id === 'older')?.thumbnailUrl).toBe('blob:thumb-url')
      expect(recordings.find((r) => r.id === 'newer')?.thumbnailUrl).toBeUndefined()
      expect(createBlobUrl).toHaveBeenCalledWith(thumbBlob)
      expect(recordings[0].hasWebcam).toBe(false)
      expect(recordings[0].hasAudio).toBe(true)
    })

    // ESCSUITE-14. Two stored records, one take: the library has to rebuild the
    // grouping the save path wrote, and `hasWebcam` — a hard-coded `false` with
    // a TODO beside it until now — has to come back from the metadata.
    it('rebuilds a take from its parts and reads hasWebcam back', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        {
          id: 'webcam-part',
          name: 'Recording — webcam',
          duration: 6,
          size: 200,
          recordedAt: 2001,
          takeId: 'screen-part',
          role: 'webcam',
          hasAudio: false,
          hasWebcam: true,
        } as SourceVideo,
        { id: 'plain', name: 'Plain', duration: 3, size: 50, recordedAt: 5000 } as SourceVideo,
        {
          id: 'screen-part',
          name: 'Recording',
          duration: 6,
          size: 900,
          recordedAt: 2000,
          takeId: 'screen-part',
          role: 'screen',
          hasAudio: true,
          hasWebcam: true,
          overlayPlacement: { position: 'bottom-right', size: 0.2, shape: 'circle' },
        } as SourceVideo,
      ])
      vi.mocked(getThumbnail).mockResolvedValue(undefined)

      await useRecorderStore.getState().loadRecordings()

      const { recordings } = useRecorderStore.getState()
      expect(recordings.map(r => r.id)).toEqual(['plain', 'screen-part', 'webcam-part'])
      expect(recordings.map(r => r.role)).toEqual([undefined, 'screen', 'webcam'])
      expect(recordings[1].takeId).toBe('screen-part')
      // The `hasWebcam: false // TODO` this replaces: a PiP take came back
      // claiming no camera however it was recorded.
      expect(recordings[1].hasWebcam).toBe(true)
      expect(recordings[0].hasWebcam).toBe(false)
    })

    // ESCSUITE-60. `hasAudio` gates the M4A button. It is written into the
    // stored metadata at save time, so a reloaded screen-only take must come
    // back silent rather than as the hard-coded `true` this used to return —
    // which offered an M4A download that could only fail into the notice.
    it('carries a stored take back as silent when that is what was recorded', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        { id: 'silent', name: 'Silent', duration: 5, size: 50, hasAudio: false } as SourceVideo,
      ])
      vi.mocked(getThumbnail).mockResolvedValue(undefined)

      await useRecorderStore.getState().loadRecordings()

      expect(useRecorderStore.getState().recordings[0].hasAudio).toBe(false)
    })

    // Recordings saved before ESCSUITE-60 have no `hasAudio` at all. They keep
    // the old answer rather than being demoted to silent, because a take that
    // did have audio would otherwise lose its M4A button for good.
    it('assumes audio for a recording saved before the field existed', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        { id: 'legacy', name: 'Legacy', duration: 5, size: 50 } as SourceVideo,
      ])
      vi.mocked(getThumbnail).mockResolvedValue(undefined)

      await useRecorderStore.getState().loadRecordings()

      expect(useRecorderStore.getState().recordings[0].hasAudio).toBe(true)
    })

    // ESCSUITE-143. `mediaType` is what keeps the MP4 button disabled for a
    // take with no picture across a reload, not only for the life of the tab
    // that saved it.
    it('reads mediaType back for a take with no picture', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        {
          id: 'mic-only',
          name: 'Mic only',
          duration: 5,
          size: 50,
          width: 0,
          height: 0,
          frameRate: 0,
          mediaType: 'audio',
          hasAudio: true,
        } as SourceVideo,
      ])
      vi.mocked(getThumbnail).mockResolvedValue(undefined)

      await useRecorderStore.getState().loadRecordings()

      expect(useRecorderStore.getState().recordings[0].mediaType).toBe('audio')
    })

    it('leaves mediaType off a recording saved before the field existed', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        { id: 'legacy', name: 'Legacy', duration: 5, size: 50 } as SourceVideo,
      ])
      vi.mocked(getThumbnail).mockResolvedValue(undefined)

      await useRecorderStore.getState().loadRecordings()

      expect('mediaType' in useRecorderStore.getState().recordings[0]).toBe(false)
    })

    it('defaults createdAt to 0 when recordedAt is missing', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        { id: 'no-date', name: 'No Date', duration: 5, size: 50 } as SourceVideo,
      ])
      vi.mocked(getThumbnail).mockResolvedValue(undefined)

      await useRecorderStore.getState().loadRecordings()

      expect(useRecorderStore.getState().recordings[0].createdAt).toBe(0)
    })

    it('sets an empty recordings list when there is nothing stored', async () => {
      vi.mocked(getRecordingsMetadata).mockResolvedValue([])

      await useRecorderStore.getState().loadRecordings()

      expect(useRecorderStore.getState().recordings).toEqual([])
    })

    // ESCSUITE-103. Every call mints a fresh thumbnail URL per recording, so a
    // second `loadRecordings` — a reload, the CRAFT/ARTIST handoff — used to
    // leak the whole outgoing set.
    it('revokes the outgoing set\'s thumbnail URLs before minting the new one', async () => {
      useRecorderStore.setState({
        recordings: [
          {
            id: 'old-1',
            name: 'Old One',
            duration: 5,
            createdAt: 1,
            size: 10,
            thumbnailUrl: 'blob:old-1',
            hasWebcam: false,
            hasAudio: true,
          },
          {
            id: 'old-2',
            name: 'Old Two',
            duration: 5,
            createdAt: 2,
            size: 10,
            hasWebcam: false,
            hasAudio: true,
          },
        ],
      })
      vi.mocked(getRecordingsMetadata).mockResolvedValue([
        { id: 'new-1', name: 'New One', duration: 5, size: 10, recordedAt: 3 } as SourceVideo,
      ])
      vi.mocked(getThumbnail).mockResolvedValue(undefined)

      await useRecorderStore.getState().loadRecordings()

      // The one recording with a blob URL is revoked; the one with none costs
      // nothing.
      expect(revokeBlobUrl).toHaveBeenCalledTimes(1)
      expect(revokeBlobUrl).toHaveBeenCalledWith('blob:old-1')
      expect(useRecorderStore.getState().recordings.map((r) => r.id)).toEqual(['new-1'])
    })

    // ESCSUITE-705. One rejected thumbnail read used to reject the whole load:
    // no row was shown, and the URLs already made for the others stayed live.
    describe('a thumbnail that cannot be read (ESCSUITE-705)', () => {
      const unreadable = new DOMException('read failed', 'UnknownError')
      const rows = (...ids: string[]) =>
        ids.map((id, i) => ({ id, name: id, duration: 5, size: 50, recordedAt: 3000 - i }) as SourceVideo)
      const shown = () => useRecorderStore.getState().recordings.map((r) => [r.id, r.thumbnailUrl])

      /** Each URL names its thumbnail and the order it was made in. */
      function urlsPerThumbnail(): void {
        let made = 0
        vi.mocked(createBlobUrl).mockImplementation((blob) => `blob:${(blob as File).name}-${++made}`)
      }
      const thumbnail = (id: string) => new File(['thumb'], id)

      beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        urlsPerThumbnail()
      })
      afterEach(() => {
        vi.mocked(console.warn).mockRestore()
      })

      it('shows every row, the unreadable one without a picture, and again on a second load', async () => {
        vi.mocked(getRecordingsMetadata).mockResolvedValue(rows('first', 'middle', 'last'))
        vi.mocked(getThumbnail).mockImplementation(async (id: string) => {
          if (id === 'middle') throw unreadable
          return thumbnail(id)
        })

        await useRecorderStore.getState().loadRecordings()

        expect(shown()).toEqual([['first', 'blob:first-1'], ['middle', undefined], ['last', 'blob:last-2']])
        expect(revokeBlobUrl).not.toHaveBeenCalled()
        expect(console.warn).toHaveBeenCalledWith("Could not read a recording's thumbnail:", 'middle', unreadable)

        await useRecorderStore.getState().loadRecordings()

        expect(shown()).toEqual([['first', 'blob:first-3'], ['middle', undefined], ['last', 'blob:last-4']])
        expect(vi.mocked(revokeBlobUrl).mock.calls.flat().sort()).toEqual(['blob:first-1', 'blob:last-2'])
      })

      it('keeps the newer load when an older one finishes after it, and frees the older one\'s URLs', async () => {
        vi.mocked(getRecordingsMetadata).mockResolvedValue(rows('first', 'second'))
        let answerOld!: (blob: Blob) => void
        vi.mocked(getThumbnail)
          .mockResolvedValueOnce(thumbnail('old-first'))
          .mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve }))
          .mockImplementation(async (id: string) => thumbnail(id))

        const older = useRecorderStore.getState().loadRecordings()
        await vi.waitFor(() => expect(getThumbnail).toHaveBeenCalledTimes(2))
        await useRecorderStore.getState().loadRecordings()
        const newer = shown()
        expect(newer).toEqual([['first', 'blob:first-2'], ['second', 'blob:second-3']])

        answerOld(thumbnail('old-second'))
        await older

        expect(shown()).toEqual(newer)
        expect(vi.mocked(revokeBlobUrl).mock.calls.flat().sort()).toEqual(['blob:old-first-1', 'blob:old-second-4'])
      })

      it('keeps an older load when the newer one fails', async () => {
        vi.mocked(getRecordingsMetadata)
          .mockResolvedValueOnce(rows('first'))
          .mockRejectedValueOnce(new Error('storage blocked'))
        let answerOld!: (blob: Blob) => void
        vi.mocked(getThumbnail).mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve }))

        const older = useRecorderStore.getState().loadRecordings()
        await vi.waitFor(() => expect(getThumbnail).toHaveBeenCalledTimes(1))
        await expect(useRecorderStore.getState().loadRecordings()).rejects.toThrow('storage blocked')
        answerOld(thumbnail('first'))
        await older

        expect(shown()).toEqual([['first', 'blob:first-1']])
      })

      it('shows nothing from a load that was called off, and frees its URLs', async () => {
        vi.mocked(getRecordingsMetadata).mockResolvedValue(rows('first', 'second'))
        let answer!: (blob: Blob) => void
        vi.mocked(getThumbnail)
          .mockResolvedValueOnce(thumbnail('first'))
          .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
        const screenGone = new AbortController()

        const load = useRecorderStore.getState().loadRecordings(screenGone.signal)
        await vi.waitFor(() => expect(getThumbnail).toHaveBeenCalledTimes(2))
        screenGone.abort()
        answer(thumbnail('second'))
        await load

        expect(shown()).toEqual([])
        expect(vi.mocked(revokeBlobUrl).mock.calls.flat().sort()).toEqual(['blob:first-1', 'blob:second-2'])
      })
    })
  })

  describe('refreshStorageSpace', () => {
    it('records that there is no room, so the Record button can say so before the click', async () => {
      vi.mocked(hasSpaceForRecording).mockResolvedValue(false)

      await useRecorderStore.getState().refreshStorageSpace()

      expect(useRecorderStore.getState().hasStorageSpace).toBe(false)
    })

    it('records that there is room', async () => {
      useRecorderStore.setState({ hasStorageSpace: false })
      vi.mocked(hasSpaceForRecording).mockResolvedValue(true)

      await useRecorderStore.getState().refreshStorageSpace()

      expect(useRecorderStore.getState().hasStorageSpace).toBe(true)
    })

    it('treats an estimate that threw as unknown rather than full', async () => {
      useRecorderStore.setState({ hasStorageSpace: false })
      vi.mocked(hasSpaceForRecording).mockRejectedValue(new Error('quota manager unavailable'))

      await useRecorderStore.getState().refreshStorageSpace()

      expect(useRecorderStore.getState().hasStorageSpace).toBe(true)
    })

    // ESCSUITE-14. Two encoders write two files, so the separate-tracks toggle
    // needs its own headroom answer — measured here, off the click path, beside
    // the one the record button reads.
    it('measures the headroom for two tracks as well as for one', async () => {
      vi.mocked(hasSpaceForRecording).mockImplementation(async (size: number) => size < 80 * 1024 * 1024)

      await useRecorderStore.getState().refreshStorageSpace()

      const { hasStorageSpace, hasSeparateTracksSpace } = useRecorderStore.getState()
      expect(hasStorageSpace).toBe(true)
      expect(hasSeparateTracksSpace).toBe(false)
      expect(hasSpaceForRecording).toHaveBeenCalledWith(50 * 1024 * 1024)
      expect(hasSpaceForRecording).toHaveBeenCalledWith(100 * 1024 * 1024)
    })

    it('treats an estimate that threw as room for both', async () => {
      vi.mocked(hasSpaceForRecording).mockRejectedValue(new Error('no estimate'))

      await useRecorderStore.getState().refreshStorageSpace()

      // Unknown is not full — the same direction this check errs in everywhere.
      expect(useRecorderStore.getState().hasStorageSpace).toBe(true)
      expect(useRecorderStore.getState().hasSeparateTracksSpace).toBe(true)
    })

    // ESCSUITE-703: two readings can be in flight at once, and the browser may
    // answer them in either order. The one asked for last is the one to keep.
    describe('with an earlier reading still in flight', () => {
      type Answer = { resolve: (hasSpace: boolean) => void; reject: (error: Error) => void }

      /** Start two readings, and hand back each one's pair of open answers. */
      function startTwo() {
        const asked: Answer[] = []
        vi.mocked(hasSpaceForRecording).mockImplementation(
          () => new Promise<boolean>((resolve, reject) => { asked.push({ resolve, reject }) })
        )
        const { refreshStorageSpace } = useRecorderStore.getState()
        const earlier = refreshStorageSpace()
        const later = refreshStorageSpace()
        return { earlier, later, early: asked.slice(0, 2), late: asked.slice(2) }
      }
      const spaces = () => {
        const { hasStorageSpace, hasSeparateTracksSpace } = useRecorderStore.getState()
        return [hasStorageSpace, hasSeparateTracksSpace]
      }

      it('does not let the earlier "no room" land on the later "room"', async () => {
        const { earlier, later, early, late } = startTwo()
        late.forEach((a) => a.resolve(true))
        await later
        early.forEach((a) => a.resolve(false))
        await earlier
        expect(spaces()).toEqual([true, true])
      })

      it('does not let the earlier "room" hide a genuine "no room"', async () => {
        const { earlier, later, early, late } = startTwo()
        late.forEach((a) => a.resolve(false))
        await later
        early.forEach((a) => a.resolve(true))
        await earlier
        expect(spaces()).toEqual([false, false])
      })

      it('does not let an earlier estimate that threw hide a genuine "no room"', async () => {
        const { earlier, later, early, late } = startTwo()
        late.forEach((a) => a.resolve(false))
        await later
        early.forEach((a) => a.reject(new Error('no estimate')))
        await earlier
        expect(spaces()).toEqual([false, false])
      })
    })
  })
})

// ESCSUITE-511: the chosen microphone and camera, and the "Voice processing"
// switch, are remembered on this device as they change.
describe('recorderStore device preferences', () => {
  beforeEach(() => {
    localStorage.clear()
    useRecorderStore.setState({
      devicePreferences: { microphoneId: null, cameraId: null, voiceProcessing: true },
    })
  })

  it('starts from the defaults: no device chosen, voice processing on', () => {
    expect(useRecorderStore.getState().devicePreferences).toEqual({
      microphoneId: null,
      cameraId: null,
      voiceProcessing: true,
    })
  })

  it('merges a change and remembers it on the device', () => {
    useRecorderStore.getState().setDevicePreferences({ microphoneId: 'mic-usb' })
    useRecorderStore.getState().setDevicePreferences({ voiceProcessing: false })

    expect(useRecorderStore.getState().devicePreferences).toEqual({
      microphoneId: 'mic-usb',
      cameraId: null,
      voiceProcessing: false,
    })
    expect(localStorage.getItem('escapecraft-microphone-device')).toBe('mic-usb')
    expect(localStorage.getItem('escapecraft-voice-processing')).toBe('off')
  })
})

// ESCSUITE-533: speaker notes are remembered on this device as they are typed.
describe('recorderStore speaker notes', () => {
  beforeEach(() => {
    localStorage.clear()
    useRecorderStore.setState({ speakerNotes: '' })
  })

  it('starts with no notes', () => {
    expect(useRecorderStore.getState().speakerNotes).toBe('')
  })

  it('keeps the notes and remembers them on the device', () => {
    useRecorderStore.getState().setSpeakerNotes('Intro\nThen the demo')

    expect(useRecorderStore.getState().speakerNotes).toBe('Intro\nThen the demo')
    expect(localStorage.getItem('escapecraft-speaker-notes')).toBe('Intro\nThen the demo')
  })
})
