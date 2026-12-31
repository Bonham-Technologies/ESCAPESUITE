// Recording doubles for App's collaborators.
//
// App talks to four modules that reach outside the editor: IndexedDB storage,
// the project file reader/writer, the host integration channel, and the media
// probe. Each test file replaces them with these doubles through
//
//   vi.mock('./core/storage', async () => (await import('./test/appDoubles')).storageDouble())
//
// — an async factory, so it is safe against vi.mock's hoisting. Every function
// records its calls, and the defaults are the quiet case (no saved session, no
// stored video, the user cancelling the file picker), which each test overrides
// with vi.mocked(...).mockResolvedValue for the case it is about.
//
// Lives under src/test/ so neither the vitest `include` glob nor the coverage
// `include` glob picks it up.
import { vi } from 'vitest'
import type { SourceVideo } from '../store/types'
import type { SessionSlot, SessionState } from '../core/storage'

export const sampleVideo: SourceVideo = {
  id: 'video1',
  name: 'test.mp4',
  duration: 10,
  width: 1920,
  height: 1080,
  frameRate: 30,
  mimeType: 'video/mp4',
  size: 1000000,
}

/**
 * A saved session as `listSessionStates` hands it back: the slot of a tab that
 * is gone (ESCSUITE-274). jsdom has no Web Locks, so with no double installed
 * every other tab counts as gone and the slot is offered.
 */
export function slotOf(session: SessionState, tabId: string | null = 'earlier-tab'): SessionSlot {
  return { tabId, session }
}

export function storageDouble() {
  const getThumbnail = vi.fn((_id: string) => Promise.resolve(undefined as Blob | undefined))
  return {
    getVideoBlob: vi.fn(() => Promise.resolve(new Blob(['test'], { type: 'video/mp4' }))),
    getStorageEstimate: vi.fn(() =>
      Promise.resolve({ used: 0, quota: 100000000, available: 100000000 })
    ),
    deleteVideo: vi.fn(() => Promise.resolve()),
    saveSessionState: vi.fn(() => Promise.resolve()),
    // One slot per tab (ESCSUITE-274): the quiet case is no slot at all.
    listSessionStates: vi.fn(() => Promise.resolve([] as SessionSlot[])),
    clearSessionState: vi.fn((_tabId: string | null) => Promise.resolve()),
    getVideo: vi.fn(() => Promise.resolve(undefined)),
    // The handoff rewrites a take's primary in place when it remuxes it with
    // a seek index (ESCSUITE-305).
    storeVideo: vi.fn((_id: string, _blob: Blob, _metadata: SourceVideo) => Promise.resolve()),
    // The handoff asks for the whole library when the take it was given has a
    // takeId — that is how it finds the take's other parts (ESCSUITE-14).
    getAllVideoMetadata: vi.fn(() => Promise.resolve([] as SourceVideo[])),
    getThumbnail,
    // The real function reads getThumbnail and, if it found one, hands it to
    // URL.createObjectURL — this mirrors that so a test can drive the whole
    // rebuild by mocking getThumbnail alone, the way it already does (ESCSUITE-96).
    resolveThumbnailUrl: vi.fn(async (id: string) => {
      const thumbnail = await getThumbnail(id)
      return thumbnail ? URL.createObjectURL(thumbnail) : undefined
    }),
    // The mirror image: frees a thumbnailUrl a source is done with —
    // removeSourceVideosPermanently's batch, resetProject's teardown,
    // addSourceVideo's replace-in-place branch (the previous entry's stale
    // handle), and a refused load's incoming sources (ESCSUITE-113).
    revokeSourceThumbnails: vi.fn((sources: SourceVideo[]) => {
      for (const source of sources) {
        if (source.thumbnailUrl?.startsWith('blob:')) URL.revokeObjectURL(source.thumbnailUrl)
      }
    }),
    // The one-URL entry point the two share: `setSourceThumbnail` frees a
    // rebuilt handle that lost its race with a real load (ESCSUITE-117).
    revokeThumbnailUrl: vi.fn((url: string | undefined) => {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
    }),
    getSetting: vi.fn(() => Promise.resolve(null)),
    setSetting: vi.fn(() => Promise.resolve()),
  }
}

export function projectManagerDouble() {
  // `ProjectFileError` is not here: it lives in core/projectFileFormat, which
  // no suite mocks, so `instanceof` means the same in the hook under test and
  // in the test that throws it (ESCSUITE-260).
  return {
    // Both writers answer the names of the sources they left out (ESCSUITE-497,
    // ESCSUITE-696): none.
    saveProject: vi.fn(() => Promise.resolve([] as string[])),
    loadProject: vi.fn(() => Promise.resolve({ project: {}, sourceVideos: [] })),
    showOpenProjectDialog: vi.fn(() => Promise.resolve(null)),
    saveProjectToFile: vi.fn(() => Promise.resolve([] as string[])),
    // The in-place Save's check (ESCSUITE-497): every source is stored.
    findMissingSources: vi.fn(() => Promise.resolve([] as string[])),
    PROJECT_FILE_TYPE: { description: 'Video Editor Project', accept: { 'application/octet-stream': ['.veditor'] } },
  }
}

/** The shape parseUrlParams returns when nothing was passed in the URL. */
export const defaultUrlParams = () => ({
  videos: [] as string[],
  projectData: null,
  autoPlay: false,
  loadVideoId: null as string | null,
  suppressRestore: false,
  title: null as string | null,
  hostOrigin: null as string | null,
  tabKey: null as string | null,
})

export function integrationDouble() {
  return {
    initIntegration: vi.fn(() => () => {}),
    parseUrlParams: vi.fn(() => defaultUrlParams()),
    loadVideoFromUrl: vi.fn(() => Promise.resolve({ blob: new Blob(), name: 'test.mp4' })),
    sendMessage: vi.fn(),
  }
}

export function videoProcessorDouble() {
  return {
    processVideoFile: vi.fn(() => Promise.resolve({ ...sampleVideo })),
    // ESCSUITE-255: the one entry the uploader and both host paths import through.
    processMediaFile: vi.fn(() => Promise.resolve({ ...sampleVideo })),
    // The quiet case: a stored recording whose duration needs no recovery.
    resolveStoredDuration: vi.fn((_blob: Blob, metadata: SourceVideo) =>
      Promise.resolve(metadata.duration)
    ),
    processImageFile: vi.fn(() =>
      Promise.resolve({
        id: 'image1',
        name: 'test.png',
        duration: 5,
        width: 800,
        height: 600,
        frameRate: 1,
        mimeType: 'image/png',
        size: 500000,
        mediaType: 'image',
      })
    ),
    processAudioFile: vi.fn(() =>
      Promise.resolve({
        id: 'audio1',
        name: 'test.mp3',
        duration: 120,
        width: 0,
        height: 0,
        frameRate: 0,
        mimeType: 'audio/mp3',
        size: 3000000,
        mediaType: 'audio',
      })
    ),
  }
}
