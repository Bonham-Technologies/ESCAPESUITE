// "Try a sample project" (ESCSUITE-611): where the offer shows, and what a
// press does. The sample's file and its import are collaborators here
// (`core/sampleProject.test.ts` covers the file); the store is the real one.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { VideoLibrary } from './VideoUploader'
import { SAMPLE_FAILED_MESSAGE, SAMPLE_NO_CAPTION_MESSAGE, SAMPLE_NOT_PLACED_MESSAGE, SampleProjectOffer } from './SampleProjectOffer'
import { useEditorStore } from '../store/projectStore'
import { resetStoreForTest, store } from '../test/fixtures/projectStore'
import { STORAGE_BLOCKED_IMPORT_MESSAGE, STORAGE_QUOTA_MESSAGE } from '../core/storageErrors'
import { SAMPLE_HEIGHT, SAMPLE_SECONDS, SAMPLE_WIDTH } from '../core/sampleProject'
import type { SourceVideo } from '../store/types'
import { makeTrack } from '../test/fixtures/clipFixtures'

const { mockCreateSampleMedia, mockProcessMediaFile, mockIsStorageUnavailable } = vi.hoisted(() => ({
  mockCreateSampleMedia: vi.fn<() => Promise<File>>(),
  mockProcessMediaFile: vi.fn<(file: File) => Promise<SourceVideo>>(),
  mockIsStorageUnavailable: vi.fn<(error: unknown) => boolean>(),
}))

// Whether storage refused to open is the shared module's call, made once per
// page; here it is simply answered.
vi.mock('../core/storageErrors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/storageErrors')>()),
  isStorageUnavailable: mockIsStorageUnavailable,
}))

vi.mock('../core/sampleProject', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/sampleProject')>()),
  createSampleMedia: mockCreateSampleMedia,
}))

vi.mock('../core/videoProcessor', () => ({
  processMediaFile: mockProcessMediaFile,
}))

const OFFER = 'Try a sample project'

const sampleFile = () => new File(['webm'], 'Sample clip.webm', { type: 'video/webm' })

const sampleMeta: SourceVideo = {
  id: 'sample',
  name: 'Sample clip.webm',
  duration: SAMPLE_SECONDS,
  width: SAMPLE_WIDTH,
  height: SAMPLE_HEIGHT,
  frameRate: 30,
  mimeType: 'video/webm',
  size: 4,
}

beforeEach(() => {
  // The fixture leaves one video in the library; the offer is about an empty one.
  resetStoreForTest()
  store().resetProject()
  useEditorStore.setState({ history: { past: [], future: [] } })
  mockIsStorageUnavailable.mockReset().mockReturnValue(false)
  mockCreateSampleMedia.mockReset().mockResolvedValue(sampleFile())
  mockProcessMediaFile.mockReset().mockResolvedValue(sampleMeta)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('where the offer shows', () => {
  it('is in the empty library', () => {
    render(<VideoLibrary clearSession={vi.fn()} />)
    expect(screen.getByText('No media uploaded yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: OFFER })).toHaveAccessibleDescription(
      'A five-second clip made in this browser, with a caption, a Redact box and a marker. Nothing is downloaded.'
    )
  })

  it('is gone once there is media', () => {
    store().addSourceVideo(sampleMeta)
    render(<VideoLibrary clearSession={vi.fn()} />)
    expect(screen.queryByRole('button', { name: OFFER })).not.toBeInTheDocument()
  })

  it('is gone while the timeline holds a clip, even with no media', () => {
    store().addTextOverlayClip({ text: 'Mine' })
    render(<VideoLibrary clearSession={vi.fn()} />)
    expect(screen.getByText('No media uploaded yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: OFFER })).not.toBeInTheDocument()
  })

  // ESCSUITE-618: a Restore would bring work back over a sample made meanwhile.
  it('waits until the startup session question is settled', () => {
    const { rerender } = render(<VideoLibrary clearSession={vi.fn()} sessionDecisionPending />)
    expect(screen.getByText('No media uploaded yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: OFFER })).not.toBeInTheDocument()

    rerender(<VideoLibrary clearSession={vi.fn()} sessionDecisionPending={false} />)
    expect(screen.getByRole('button', { name: OFFER })).toBeEnabled()
  })
})

describe('pressing it', () => {
  it('imports the sample and places it as one undo step; the library then shows it instead of the offer', async () => {
    const showNotification = vi.fn()
    render(<VideoLibrary clearSession={vi.fn()} showNotification={showNotification} />)

    fireEvent.click(screen.getByRole('button', { name: OFFER }))

    expect(await screen.findByText('Sample clip.webm')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: OFFER })).not.toBeInTheDocument()
    expect(mockProcessMediaFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Sample clip.webm' }))
    const state = useEditorStore.getState()
    expect(state.project.timeline.clips).toHaveLength(3)
    expect(state.markers).toHaveLength(1)
    expect(state.history.past).toHaveLength(1)
    expect(showNotification).not.toHaveBeenCalled()

    store().undo()
    expect(useEditorStore.getState().project.timeline.clips).toEqual([])
    expect(useEditorStore.getState().markers).toEqual([])
  })

  it('says it is working, and takes no second press, until the sample is in', async () => {
    let finish!: (file: File) => void
    mockCreateSampleMedia.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<SampleProjectOffer />)

    fireEvent.click(screen.getByRole('button', { name: OFFER }))
    const busy = screen.getByRole('button', { name: 'Making the sample…' })
    expect(busy).toBeDisabled()

    finish(sampleFile())
    await waitFor(() => expect(screen.getByRole('button', { name: OFFER })).toBeEnabled())
    expect(mockCreateSampleMedia).toHaveBeenCalledTimes(1)
  })

  it('says so when something else reached the editor while the sample was being made', async () => {
    const showNotification = vi.fn()
    mockProcessMediaFile.mockImplementation(async () => {
      store().addSourceVideo({ ...sampleMeta, id: 'theirs', name: 'theirs.mp4' })
      return sampleMeta
    })
    render(<SampleProjectOffer showNotification={showNotification} />)

    fireEvent.click(screen.getByRole('button', { name: OFFER }))

    await waitFor(() => expect(showNotification).toHaveBeenCalledWith(SAMPLE_NOT_PLACED_MESSAGE, 'info'))
    expect(useEditorStore.getState().sourceVideos.map((v) => v.id)).toEqual(['theirs', 'sample'])
    expect(useEditorStore.getState().project.timeline.clips).toEqual([])
  })

  // ESCSUITE-618: a locked Captions track takes no caption, and no second one is made.
  it('places it without the caption, and says why, when the Captions track is locked', async () => {
    const showNotification = vi.fn()
    useEditorStore.setState((state) => ({
      project: {
        ...state.project,
        timeline: {
          ...state.project.timeline,
          tracks: [
            ...state.project.timeline.tracks,
            makeTrack({ id: 'cap', name: 'Captions', index: 9, locked: true, kind: 'captions' }),
          ],
        },
      },
    }))
    render(<SampleProjectOffer showNotification={showNotification} />)

    fireEvent.click(screen.getByRole('button', { name: OFFER }))

    await waitFor(() => expect(showNotification).toHaveBeenCalledWith(SAMPLE_NO_CAPTION_MESSAGE, 'info'))
    const { clips, tracks } = useEditorStore.getState().project.timeline
    expect(clips.map((c) => c.overlayType ?? 'media')).toEqual(['media', 'shape'])
    expect(tracks.filter((t) => t.kind === 'captions').map((t) => t.id)).toEqual(['cap'])
  })

  it('says it could not make the sample when that fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const showNotification = vi.fn()
    mockCreateSampleMedia.mockRejectedValue(new Error('no canvas'))
    render(<SampleProjectOffer showNotification={showNotification} />)

    fireEvent.click(screen.getByRole('button', { name: OFFER }))

    await waitFor(() => expect(showNotification).toHaveBeenCalledWith(SAMPLE_FAILED_MESSAGE, 'error'))
    expect(consoleError).toHaveBeenCalledWith('Failed to make the sample project:', expect.any(Error))
    expect(screen.getByRole('button', { name: OFFER })).toBeEnabled()
    expect(useEditorStore.getState().sourceVideos).toEqual([])
  })

  it('says storage is blocked when the browser will not open it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockProcessMediaFile.mockRejectedValue(new DOMException('The operation is insecure.', 'SecurityError'))
    mockIsStorageUnavailable.mockReturnValue(true)
    const showNotification = vi.fn()
    render(<SampleProjectOffer showNotification={showNotification} />)

    fireEvent.click(screen.getByRole('button', { name: OFFER }))

    await waitFor(() => expect(showNotification).toHaveBeenCalledWith(STORAGE_BLOCKED_IMPORT_MESSAGE, 'error'))
  })

  // ESCSUITE-639: a full quota said only "Couldn't make the sample project.".
  it('says storage is full when the store rejects with a quota error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockProcessMediaFile.mockRejectedValue(new DOMException('The quota has been exceeded.', 'QuotaExceededError'))
    const showNotification = vi.fn()
    render(<SampleProjectOffer showNotification={showNotification} />)

    fireEvent.click(screen.getByRole('button', { name: OFFER }))

    await waitFor(() => expect(showNotification).toHaveBeenCalledWith(STORAGE_QUOTA_MESSAGE, 'error'))
    expect(showNotification).toHaveBeenCalledTimes(1)
  })

  it('says storage is full when the quota error comes wrapped as a cause', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const quota = new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    mockProcessMediaFile.mockRejectedValue(Object.assign(new Error('Could not store the sample'), { cause: quota }))
    const showNotification = vi.fn()
    render(<SampleProjectOffer showNotification={showNotification} />)

    fireEvent.click(screen.getByRole('button', { name: OFFER }))

    await waitFor(() => expect(showNotification).toHaveBeenCalledWith(STORAGE_QUOTA_MESSAGE, 'error'))
  })

  it('works with nobody to tell', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockCreateSampleMedia.mockRejectedValue(new Error('no canvas'))
    render(<SampleProjectOffer />)
    fireEvent.click(screen.getByRole('button', { name: OFFER }))
    await waitFor(() => expect(screen.getByRole('button', { name: OFFER })).toBeEnabled())

    mockCreateSampleMedia.mockResolvedValue(sampleFile())
    store().addTextOverlayClip({ text: 'Mine' })
    fireEvent.click(screen.getByRole('button', { name: OFFER }))
    await waitFor(() => expect(useEditorStore.getState().sourceVideos).toHaveLength(1))
  })
})
