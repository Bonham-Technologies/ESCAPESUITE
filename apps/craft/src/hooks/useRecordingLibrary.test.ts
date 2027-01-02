// The recordings already in storage: playing one back, downloading it, handing
// it to the editor, deleting it.
//
// Storage is real (fake-indexeddb) and so are the object-URL helpers — the URL
// stubs in src/test/setup.ts count what was created and revoked, which is the
// point of most of these tests. Only the editor handoff and analytics delivery
// are doubled, the way the App tests double them.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { act, renderHook } from '@testing-library/react'
import { useRecordingLibrary } from './useRecordingLibrary'
import { storeVideo, getVideoBlob, deleteVideo } from '../core/storage'
import { clearAllRecordings } from '../test/recordingsDb'
import { preserveBlobsInStorage } from '../test/blobStorage'
import { analyticsModule, sendToEditorModule, resetAppDoubles } from '../test/appDoubles'
import { DELETE_FAILED, RECORDING_UNAVAILABLE } from '../utils/notices'
import type { Recording, SourceVideo } from '../store/types'

vi.mock('../utils/sendToEditor', async () => (await import('../test/appDoubles')).sendToEditorModule)
vi.mock('@vercel/analytics', async () => (await import('../test/appDoubles')).analyticsModule)
// `deleteVideo` stays wired to the real (fake-indexeddb) implementation — this
// suite's other tests rely on it actually deleting — but wrapped in a `vi.fn`
// so the cascade-delete tests below can read back the order it was called in.
vi.mock('../core/storage', async () => {
  const actual = await vi.importActual<typeof import('../core/storage')>('../core/storage')
  return { ...actual, deleteVideo: vi.fn(actual.deleteVideo) }
})

let removeRecording: ReturnType<typeof vi.fn<(id: string) => void>>
let refreshStorageSpace: ReturnType<typeof vi.fn>
let setNotice: ReturnType<typeof vi.fn<(notice: string | null) => void>>
let clicks: Array<{ href: string; download: string }>
let removed: string[]

/** The take's own timestamp, local time — the download stem is built from it. */
const AT = new Date(2026, 9, 10, 15, 4, 5).getTime()

function listed(id: string, name: string, duration: number): Recording {
  return { id, name, duration, createdAt: 1_000, size: 1024, hasWebcam: false, hasAudio: true }
}

/** A recording at a fixed 10s duration — the tests below don't care about it. */
function recording(id: string, name: string): Recording {
  return listed(id, name, 10)
}

function metadata(id: string, name: string): SourceVideo {
  return {
    id,
    name,
    duration: 30,
    width: 1920,
    height: 1080,
    frameRate: 30,
    mimeType: 'video/webm',
    size: 1024,
    mediaType: 'video',
    source: 'recording',
    recordedAt: 1_000,
  }
}

async function seed(id: string, name: string, type = 'video/webm'): Promise<void> {
  await storeVideo(id, new Blob(['video-bytes'], { type }), metadata(id, name))
}

beforeEach(async () => {
  resetAppDoubles()
  removed = []
  removeRecording = vi.fn<(id: string) => void>((id) => { removed.push(id) })
  refreshStorageSpace = vi.fn(async () => {})
  setNotice = vi.fn<(notice: string | null) => void>()
  clicks = []
  vi.mocked(URL.createObjectURL).mockClear()
  vi.mocked(URL.revokeObjectURL).mockClear()
  vi.mocked(deleteVideo).mockClear()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push({ href: this.getAttribute('href') ?? '', download: this.download })
  })
  await clearAllRecordings()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function mountLibrary(recordings: Recording[] = []) {
  return renderHook(() =>
    useRecordingLibrary({
      recordings,
      removeRecording,
      refreshStorageSpace: refreshStorageSpace as unknown as () => Promise<void>,
      setNotice,
    })
  )
}

describe('useRecordingLibrary playback', () => {
  it('opens the chosen recording with its name and its known duration', async () => {
    await seed('take-1', 'Standup Demo')
    const { result } = mountLibrary([listed('take-1', 'Standup Demo', 65)])

    await act(async () => {
      await result.current.handlePlayRecording('take-1', 'Standup Demo')
    })

    expect(result.current.playbackUrl).toBe('blob:mock-url')
    expect(result.current.playbackName).toBe('Standup Demo')
    expect(result.current.playbackDuration).toBe(65)
  })

  it('falls back to no known duration when the list has forgotten the recording', async () => {
    await seed('take-1', 'Orphan')
    const { result } = mountLibrary([])

    await act(async () => {
      await result.current.handlePlayRecording('take-1', 'Orphan')
    })

    expect(result.current.playbackDuration).toBe(0)
  })

  // ESCSUITE-233: the dialog draws a speaker glyph, not a black box, for a
  // take with no picture, so the row's media type travels with the URL.
  it('carries an audio row\'s media type to the dialog, and a video or unmarked row\'s as video', async () => {
    await seed('take-1', 'Voice memo')
    await seed('take-2', 'Screen')
    await seed('take-3', 'Old')
    const { result } = mountLibrary([
      { ...listed('take-1', 'Voice memo', 3), mediaType: 'audio' },
      { ...listed('take-2', 'Screen', 3), mediaType: 'video' },
      listed('take-3', 'Old', 3),
    ])

    await act(async () => { await result.current.handlePlayRecording('take-1', 'Voice memo') })
    expect(result.current.playbackMediaType).toBe('audio')
    await act(async () => { await result.current.handlePlayRecording('take-2', 'Screen') })
    expect(result.current.playbackMediaType).toBe('video')
    await act(async () => { await result.current.handlePlayRecording('take-1', 'Voice memo') })
    await act(async () => { await result.current.handlePlayRecording('take-3', 'Old') })
    expect(result.current.playbackMediaType).toBe('video')

    await act(async () => { await result.current.handlePlayRecording('take-1', 'Voice memo') })
    act(() => { result.current.handleClosePlayback() })
    expect(result.current.playbackMediaType).toBe('video')
  })

  it('revokes the previous object URL before opening the next recording', async () => {
    await seed('take-1', 'First')
    await seed('take-2', 'Second')
    const { result } = mountLibrary([listed('take-1', 'First', 10), listed('take-2', 'Second', 20)])

    await act(async () => {
      await result.current.handlePlayRecording('take-1', 'First')
    })
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.handlePlayRecording('take-2', 'Second')
    })

    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(result.current.playbackName).toBe('Second')
  })

  it('opens nothing when the blob has gone missing, and says so (ESCSUITE-146)', async () => {
    // Deleted from ARTIST's media library in another tab, most commonly: the
    // row is still listed here, but its bytes are gone from the shared
    // IndexedDB. Silence used to be indistinguishable from a dialog that just
    // never opened; now it is the one thing the app's notice channel is for.
    await seed('memo', 'Memo')
    const { result } = mountLibrary([
      { ...listed('memo', 'Memo', 3), mediaType: 'audio' },
      listed('gone', 'Gone', 10),
    ])
    await act(async () => {
      await result.current.handlePlayRecording('memo', 'Memo')
    })
    expect(result.current.playbackMediaType).toBe('audio')

    await act(async () => {
      await result.current.handlePlayRecording('gone', 'Gone')
    })

    expect(result.current.playbackUrl).toBeNull()
    expect(result.current.playbackName).toBe('')
    expect(result.current.playbackMediaType).toBe('video')
    expect(setNotice).toHaveBeenCalledWith(RECORDING_UNAVAILABLE)
    // The freed room is another tab's doing, but this tab's headroom reading
    // is stale the moment it discovers the bytes are gone.
    expect(refreshStorageSpace).toHaveBeenCalled()
  })

  // Changed assertion: closing used to leave playbackDuration standing, so a
  // recording opened straight afterwards whose own duration could not be found
  // was handed the *previous* one's.
  it('revokes and clears all three of url, name and duration on close', async () => {
    await seed('take-1', 'First')
    const { result } = mountLibrary([listed('take-1', 'First', 42)])
    await act(async () => {
      await result.current.handlePlayRecording('take-1', 'First')
    })

    act(() => {
      result.current.handleClosePlayback()
    })

    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(result.current.playbackUrl).toBeNull()
    expect(result.current.playbackName).toBe('')
    expect(result.current.playbackDuration).toBe(0)
  })

  // ESCSUITE-229: the live handle is tracked in a ref, not read from the state
  // a click's closure captured.
  describe('one live playback URL (ESCSUITE-229)', () => {
    function mintDistinct(...urls: string[]) {
      for (const u of urls) vi.mocked(URL.createObjectURL).mockReturnValueOnce(u)
    }

    it('two synchronous Plays leave exactly one live URL, the one shown', async () => {
      await seed('take-1', 'First')
      mintDistinct('blob:a', 'blob:b')
      const { result } = mountLibrary([listed('take-1', 'First', 10)])

      await act(async () => {
        await Promise.all([
          result.current.handlePlayRecording('take-1', 'First'),
          result.current.handlePlayRecording('take-1', 'First'),
        ])
      })

      expect(URL.createObjectURL).toHaveBeenCalledTimes(2)
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a')
      expect(result.current.playbackUrl).toBe('blob:b')
    })

    it('a Play whose read lands after a later Play is revoked, never shown', async () => {
      await seed('take-1', 'A')
      await seed('take-2', 'B')
      mintDistinct('blob:a', 'blob:b')
      const { result } = mountLibrary([listed('take-1', 'A', 10), listed('take-2', 'B', 20)])

      await act(async () => {
        const first = result.current.handlePlayRecording('take-1', 'A')
        const second = result.current.handlePlayRecording('take-2', 'B')
        await second
        await first
      })

      expect(result.current.playbackUrl).toBe('blob:b')
      expect(result.current.playbackName).toBe('B')
      expect(vi.mocked(URL.revokeObjectURL).mock.calls.map(([u]) => u)).toEqual(['blob:a'])
    })

    it('a superseded Play whose bytes are gone mints nothing and raises no notice', async () => {
      await seed('take-2', 'B')
      mintDistinct('blob:b')
      const { result } = mountLibrary([listed('take-2', 'B', 20)])

      await act(async () => {
        await Promise.all([
          result.current.handlePlayRecording('gone', 'Gone'),
          result.current.handlePlayRecording('take-2', 'B'),
        ])
      })

      expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
      expect(setNotice).not.toHaveBeenCalled()
      expect(result.current.playbackUrl).toBe('blob:b')
    })

    it('a Play still reading when Close is pressed does not reopen the dialog', async () => {
      await seed('take-1', 'First')
      const { result } = mountLibrary([listed('take-1', 'First', 10)])

      await act(async () => {
        const pending = result.current.handlePlayRecording('take-1', 'First')
        result.current.handleClosePlayback()
        await pending
      })

      expect(result.current.playbackUrl).toBeNull()
      expect(result.current.playbackName).toBe('')
      expect(vi.mocked(URL.revokeObjectURL).mock.calls.length).toBe(
        vi.mocked(URL.createObjectURL).mock.calls.length,
      )
      expect(setNotice).not.toHaveBeenCalled()
    })

    it('a Play whose read lands after unmount revokes its own mint', async () => {
      await seed('take-1', 'First')
      const { result, unmount } = mountLibrary([listed('take-1', 'First', 10)])

      let pending!: Promise<void>
      await act(async () => {
        pending = result.current.handlePlayRecording('take-1', 'First')
        unmount()
        await pending
      })

      expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    })

    it('Play then Close mints once and revokes once', async () => {
      await seed('take-1', 'First')
      const { result } = mountLibrary([listed('take-1', 'First', 10)])
      await act(async () => {
        await result.current.handlePlayRecording('take-1', 'First')
      })
      act(() => {
        result.current.handleClosePlayback()
      })

      expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    })

    it('revokes the live URL when the app unmounts with the dialog open', async () => {
      await seed('take-1', 'First')
      mintDistinct('blob:live')
      const { result, unmount } = mountLibrary([listed('take-1', 'First', 10)])
      await act(async () => {
        await result.current.handlePlayRecording('take-1', 'First')
      })
      expect(URL.revokeObjectURL).not.toHaveBeenCalled()

      unmount()

      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:live')
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    })

    it('unmounting with the dialog closed revokes nothing', () => {
      const { unmount } = mountLibrary()
      unmount()
      expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    })
  })

  it('has nothing to revoke when closing a dialog that was never opened', () => {
    const { result } = mountLibrary()

    act(() => {
      result.current.handleClosePlayback()
    })

    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    expect(result.current.playbackUrl).toBeNull()
  })
})

// ESCSUITE-704. Its own describe, because the name comes from the stored blob's
// type, which fake-indexeddb drops without this.
describe('useRecordingLibrary downloading an MP4 take', () => {
  preserveBlobsInStorage()

  it('names an MP4 take .mp4', async () => {
    await seed('take-1', 'Standup Demo', 'video/mp4')
    const { result } = mountLibrary([listed('take-1', 'Standup Demo', 12)])

    await act(async () => {
      await result.current.handleDownload('take-1', 'Standup Demo', AT)
    })

    expect(clicks.map((click) => click.download)).toEqual(['recording_2026-10-10_15-04-05.mp4'])
    // The download's own URL is revoked a turn later; let it, before the next test.
    await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledOnce())
  })
})

describe('useRecordingLibrary downloading', () => {
  // Changed assertion: the revoke used to happen in the same tick as click(),
  // which cancels the download outside Chrome. It is deferred by one turn now,
  // so this test has to let that turn run.
  //
  // Fake timers drive that turn deterministically. Two independently-scheduled
  // zero-delay macrotasks (the helper's revoke and this test's own advance)
  // have no ordering guarantee beyond registration order — under coverage
  // instrumentation or CI load that ordering can flip, so a real setTimeout
  // sleep here was a ~1-in-9 flake.
  //
  // Only setTimeout/clearTimeout are faked, not the vitest default (which
  // also covers setImmediate): fake-indexeddb — what getVideoBlob runs on —
  // schedules its own callbacks via a jsdom-sandbox-escaped setImmediate
  // (see fake-indexeddb's lib/scheduling.js), and faking that too leaves it
  // waiting on a tick that never comes, hanging the test.
  it('clicks an anchor with a file-safe name and cleans the URL up after it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await seed('take-1', 'Standup Demo: 9/9')
      const { result } = mountLibrary([listed('take-1', 'Standup Demo: 9/9', 12)])

      await act(async () => {
        await result.current.handleDownload('take-1', 'Standup Demo: 9/9', AT)
      })

      expect(clicks).toEqual([{ href: 'blob:mock-url', download: 'recording_2026-10-10_15-04-05.webm' }])
      expect(analyticsModule.track).toHaveBeenCalledWith('Recording Downloaded', undefined)
      expect(document.querySelector('a[download]')).toBeNull()
      // The browser has not necessarily started reading the blob yet, so the URL
      // must still be live when click() returns.
      expect(URL.revokeObjectURL).not.toHaveBeenCalled()

      await act(async () => { await vi.advanceTimersByTimeAsync(0) })

      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url')
    } finally {
      vi.useRealTimers()
    }
  })

  it('downloads nothing when the blob has gone missing, and says so (ESCSUITE-146)', async () => {
    const { result } = mountLibrary([listed('gone', 'Gone', 10)])

    await act(async () => {
      await result.current.handleDownload('gone', 'Gone', AT)
    })

    expect(clicks).toEqual([])
    expect(analyticsModule.track).not.toHaveBeenCalled()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(setNotice).toHaveBeenCalledWith(RECORDING_UNAVAILABLE)
    expect(refreshStorageSpace).toHaveBeenCalled()
  })
})

describe('useRecordingLibrary list actions', () => {
  it('deletes the stored video and takes the row out of the list', async () => {
    await seed('take-1', 'First')
    const { result } = mountLibrary([listed('take-1', 'First', 10)])

    await act(async () => {
      await result.current.handleDeleteRecording('take-1')
    })

    await expect(getVideoBlob('take-1')).resolves.toBeUndefined()
    expect(removeRecording).toHaveBeenCalledWith('take-1')
    // Deleting is the remedy the blocked Record button recommends, so the
    // headroom has to be re-read or the button stays disabled afterwards.
    expect(refreshStorageSpace).toHaveBeenCalledTimes(1)
    // ESCSUITE-31: declared and tested in isolation but never called — wire it
    // to the one deletion that actually succeeded.
    expect(analyticsModule.track).toHaveBeenCalledWith('Recording Deleted', undefined)
  })

  it('hands a recording to the editor by id', () => {
    const { result } = mountLibrary([listed('take-1', 'First', 10)])

    act(() => {
      result.current.handleSendToEditor('take-1')
    })

    expect(sendToEditorModule.sendToEditor).toHaveBeenCalledWith('take-1')
  })

  it('deletes a take with its webcam companion, the companion first', async () => {
    const primary = recording('take-1', 'Standup Demo')
    const companion = { ...recording('part-2', 'Standup Demo — webcam'), takeId: 'take-1', role: 'webcam' as const }
    const { result } = mountLibrary([{ ...primary, takeId: 'take-1', role: 'screen' as const }, companion])

    await act(async () => { await result.current.handleDeleteRecording('take-1') })

    // Companions go first and the primary last (ESCSUITE-103): the other order
    // could leave a primary-less companion behind if the second delete threw —
    // a webcam file with no take, taking room the user thought they freed.
    expect(vi.mocked(deleteVideo).mock.calls.map(([id]) => id)).toEqual(['part-2', 'take-1'])
    expect(removed).toEqual(['part-2', 'take-1'])
    expect(setNotice).not.toHaveBeenCalled()
    // Once for the take the user deleted, not once per part the cascade took with it.
    expect(analyticsModule.track).toHaveBeenCalledTimes(1)
    expect(analyticsModule.track).toHaveBeenCalledWith('Recording Deleted', undefined)
  })

  it('leaves the primary alone when the companion is deleted', async () => {
    const companion = { ...recording('part-2', 'Standup Demo — webcam'), takeId: 'take-1', role: 'webcam' as const }
    const { result } = mountLibrary([{ ...recording('take-1', 'Standup Demo'), takeId: 'take-1', role: 'screen' as const }, companion])

    await act(async () => { await result.current.handleDeleteRecording('part-2') })

    // The primary keeps its own takeId; with nothing grouped under it the row
    // renders as a plain take, so no stored metadata is rewritten.
    expect(vi.mocked(deleteVideo).mock.calls.map(([id]) => id)).toEqual(['part-2'])
    expect(removed).toEqual(['part-2'])
  })

  it('deletes the remaining companions and the primary when one companion fails, and says so once', async () => {
    // ESCSUITE-103. A `deleteVideo` that throws mid-cascade used to leave
    // whatever came after it undeleted and the rejection unhandled at this
    // call site. One throw now costs one file — the rest of the cascade still
    // runs — and is worth exactly one notice, not a silent gap in the library.
    const primary = recording('take-1', 'Standup Demo')
    const webcam = { ...recording('part-2', 'Standup Demo — webcam'), takeId: 'take-1', role: 'webcam' as const }
    const mic = { ...recording('part-3', 'Standup Demo — mic'), takeId: 'take-1', role: 'mic' as const }
    const { result } = mountLibrary([
      { ...primary, takeId: 'take-1', role: 'screen' as const },
      webcam,
      mic,
    ])
    vi.mocked(deleteVideo).mockImplementationOnce(async () => {
      throw new Error('IndexedDB is blocked')
    })

    await act(async () => { await result.current.handleDeleteRecording('take-1') })

    // The failing delete is the first one called (the webcam companion); the
    // microphone companion and the primary are still attempted and still
    // removed from the list.
    expect(vi.mocked(deleteVideo).mock.calls.map(([id]) => id)).toEqual(['part-2', 'part-3', 'take-1'])
    expect(removed).toEqual(['part-3', 'take-1'])
    expect(setNotice).toHaveBeenCalledTimes(1)
    expect(setNotice).toHaveBeenCalledWith(DELETE_FAILED)
    // The remedy is still re-measured — a failed delete may still have freed
    // some space.
    expect(refreshStorageSpace).toHaveBeenCalledTimes(1)
    // The primary — the row the user actually asked to delete — still succeeded,
    // so it is still reported, exactly once, despite the companion that failed.
    expect(analyticsModule.track).toHaveBeenCalledTimes(1)
    expect(analyticsModule.track).toHaveBeenCalledWith('Recording Deleted', undefined)
  })

  it('says so once when the primary itself cannot be deleted', async () => {
    // The primary's own delete is a separate try/catch from the companions'
    // loop — a take with no companions at all still has to raise the notice
    // rather than let the rejection go unhandled.
    const { result } = mountLibrary([listed('take-1', 'Standup Demo', 10)])
    vi.mocked(deleteVideo).mockImplementationOnce(async () => {
      throw new Error('IndexedDB is blocked')
    })

    await act(async () => { await result.current.handleDeleteRecording('take-1') })

    expect(removed).toEqual([])
    expect(setNotice).toHaveBeenCalledTimes(1)
    expect(setNotice).toHaveBeenCalledWith(DELETE_FAILED)
    expect(refreshStorageSpace).toHaveBeenCalledTimes(1)
    // Nothing was actually deleted, so there is nothing to report.
    expect(analyticsModule.track).not.toHaveBeenCalled()
  })
})
