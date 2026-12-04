// The lifecycle of the preview's media: what gets created, and what gets let go.
//
// The component tests already prove the elements *draw* correctly. What they
// cannot show — because they never watch the hook alone across a change of
// timeline — is the bookkeeping: one object URL per source and no more, the
// right element type per media type, and the release of both when a clip
// stops needing them or the editor goes away.
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { previewVideoForSlot, usePreviewMedia } from './usePreviewMedia'
import { addClip, resetStoreForTest, store, video } from '../../test/fixtures/projectStore'
import {
  audioSource,
  imageSource,
  installPreviewDoubles,
  settle,
  type PreviewDoubles,
} from '../../test/renderPreview'
import { lastObjectUrl, OBJECT_URL_PATTERN } from '../../test/objectUrls'
import { getVideoBlob } from '../../core/storage'
import { useEditorStore } from '../../store/projectStore'

vi.mock('../../core/storage', async () => (await import('../../test/appDoubles')).storageDouble())

let doubles: PreviewDoubles

beforeEach(() => {
  vi.useFakeTimers()
  doubles = installPreviewDoubles()
  resetStoreForTest()

  // These tests are about which URL belongs to which source; src/test/setup.ts
  // mints a distinct handle per call (ESCSUITE-117), so they read the handles
  // back from the mock rather than installing a per-source stub of their own.
  // The clear stays: resetStoreForTest() above drives the real resetProject(),
  // which revokes a previous test's library, and one case below asserts
  // revokeObjectURL was not called at all.
  vi.mocked(URL.revokeObjectURL).mockClear()
})

afterEach(() => {
  doubles.uninstall()
  vi.useRealTimers()
  vi.clearAllMocks()
})

/** Put a media clip of a non-video source on the first track. */
function addMediaClip(id: string, sourceVideoId: string, duration = 4): void {
  store().addClipToTimeline(
    { id, sourceVideoId, name: id, startTime: 0, endTime: duration, duration },
    store().project.timeline.tracks[0].id,
    0
  )
}

/** Mount the hook and let the mount-time media load resolve. */
async function mountMedia() {
  const rendered = renderHook(() => usePreviewMedia())
  await settle()
  return rendered
}

describe('usePreviewMedia element creation', () => {
  it('creates one object URL and one <video> for a video source', async () => {
    addClip('clip1', 0, 2)

    const { result } = await mountMedia()

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(doubles.media.videos).toHaveLength(1)
    expect(result.current.videoElementsRef.current.get(video.id)).toBe(doubles.media.videos[0])
    expect(doubles.media.srcAssignments).toEqual([lastObjectUrl()])
  })

  // ESCSUITE-399: WebKit draws a video's frames only while it is laid out on
  // screen, so a detached element left the preview black in Safari.
  it('puts each <video> in the document, in one 1 px transparent host on screen', async () => {
    addClip('clip1', 0, 2)
    const { result } = await mountMedia()
    const videos = result.current.videoElementsRef.current
    const second = previewVideoForSlot(videos, result.current.extraVideoElementsRef.current, video.id, 1)!

    const host = document.getElementById('artist-preview-videos')!
    expect(host.parentElement).toBe(document.body)
    expect(host.getAttribute('aria-hidden')).toBe('true')
    expect(host.style.opacity).toBe('0')
    expect(host.style.width).toBe('1px')
    expect(host.style.visibility).toBe('')
    expect(host.style.display).toBe('')
    expect(videos.get(video.id)!.parentElement).toBe(host)
    expect(second.parentElement).toBe(host)
  })

  it('creates an <img> for an image source and an <audio> for an audio one', async () => {
    store().addSourceVideo(imageSource)
    store().addSourceVideo(audioSource)
    addMediaClip('pic', imageSource.id)
    addMediaClip('song', audioSource.id)

    const { result } = await mountMedia()

    expect(result.current.imageElementsRef.current.get(imageSource.id)).toBe(doubles.media.images[0])
    expect(result.current.audioElementsRef.current.get(audioSource.id)).toBe(doubles.media.audios[0])
    expect(result.current.videoElementsRef.current.size).toBe(0)
  })

  it('loads each source once, however many clips share it', async () => {
    addClip('clip1', 0, 2)
    addClip('clip2', 4, 2)

    const { result } = await mountMedia()

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(result.current.videoElementsRef.current.size).toBe(1)
  })

  it('reports the loaded sources as redraw keys', async () => {
    store().addSourceVideo(imageSource)
    addClip('clip1', 0, 2)
    addMediaClip('pic', imageSource.id)

    const { result } = await mountMedia()

    expect(result.current.videoUrlsKey).toBe(video.id)
    expect(result.current.imageUrlsKey).toBe(imageSource.id)
  })

  it('clears the loading flag once the blobs have resolved', async () => {
    addClip('clip1', 0, 2)

    const { result } = await mountMedia()

    expect(result.current.isLoading).toBe(false)
  })
})

describe('usePreviewMedia release', () => {
  it('revokes the URL and empties the element when a source stops being used', async () => {
    const clip = addClip('clip1', 0, 2)

    const { result } = await mountMedia()
    const element = doubles.media.videos[0]
    const loadedUrl = element.src

    store().removeClipFromTimeline(clip.id)
    await settle()

    expect(URL.revokeObjectURL).toHaveBeenCalledWith(loadedUrl)
    expect(result.current.videoElementsRef.current.size).toBe(0)
    expect(element.pause).toHaveBeenCalled()
    expect(element.src).toBe('')
    expect(element.isConnected).toBe(false)
  })

  it('keeps the element it already has when the timeline changes around it', async () => {
    addClip('clip1', 0, 2)

    const { result } = await mountMedia()
    const element = result.current.videoElementsRef.current.get(video.id)

    addClip('clip2', 4, 2)
    await settle()

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    expect(result.current.videoElementsRef.current.get(video.id)).toBe(element)
  })

  it('pauses and empties every media element on unmount', async () => {
    store().addSourceVideo(audioSource)
    addClip('clip1', 0, 2)
    addMediaClip('song', audioSource.id)

    const { unmount } = await mountMedia()
    const videoElement = doubles.media.videos[0]
    const audioElement = doubles.media.audios[0]

    unmount()

    expect(videoElement.pause).toHaveBeenCalled()
    expect(videoElement.src).toBe('')
    expect(videoElement.isConnected).toBe(false)
    expect(audioElement.pause).toHaveBeenCalled()
    expect(audioElement.src).toBe('')
  })

  it('revokes every live object URL on unmount', async () => {
    store().addSourceVideo(audioSource)
    addClip('clip1', 0, 2)
    addMediaClip('song', audioSource.id)

    const { unmount } = await mountMedia()
    const live = vi.mocked(URL.createObjectURL).mock.results.map((r) => r.value as string)
    expect(live).toHaveLength(2)

    unmount()

    // Emptying the elements is not enough: the blobs behind those URLs stay
    // alive in the browser until each URL is revoked.
    for (const url of live) {
      expect(URL.revokeObjectURL).toHaveBeenCalledWith(url)
    }
  })
})

// ESCSUITE-313: a source with two clips live at once has a second <video>,
// made on demand over the first one's URL, kept while the source is used and
// let go with it.
describe('usePreviewMedia second elements for one source', () => {
  it('starts with none, and makes one over the same URL when a slot asks for it', async () => {
    addClip('clip1', 0, 2)
    const { result } = await mountMedia()
    const videos = result.current.videoElementsRef.current
    const extras = result.current.extraVideoElementsRef.current
    expect(extras.size).toBe(0)

    const second = previewVideoForSlot(videos, extras, video.id, 1)

    expect(second).toBe(doubles.media.videos[1])
    expect(second!.src).toBe(videos.get(video.id)!.src)
    expect(second!.muted).toBe(true)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    // Slot 0 is the source's own element, and asking again makes nothing new.
    expect(previewVideoForSlot(videos, extras, video.id, 0)).toBe(videos.get(video.id))
    expect(previewVideoForSlot(videos, extras, video.id, 1)).toBe(second)
    expect(doubles.media.videos).toHaveLength(2)
  })

  it('makes nothing for a source that has no element of its own', async () => {
    const { result } = await mountMedia()

    expect(
      previewVideoForSlot(
        result.current.videoElementsRef.current,
        result.current.extraVideoElementsRef.current,
        'nowhere',
        1
      )
    ).toBeUndefined()
    expect(doubles.media.videos).toHaveLength(0)
  })

  it('empties the second element when its source stops being used', async () => {
    const clip = addClip('clip1', 0, 2)
    const { result } = await mountMedia()
    const second = previewVideoForSlot(
      result.current.videoElementsRef.current,
      result.current.extraVideoElementsRef.current,
      video.id,
      1
    )!

    store().removeClipFromTimeline(clip.id)
    await settle()

    expect(second.pause).toHaveBeenCalled()
    expect(second.src).toBe('')
    expect(result.current.extraVideoElementsRef.current.size).toBe(0)
  })

  it('keeps the second element while its source is still used', async () => {
    addClip('clip1', 0, 2)
    const { result } = await mountMedia()
    const second = previewVideoForSlot(
      result.current.videoElementsRef.current,
      result.current.extraVideoElementsRef.current,
      video.id,
      1
    )!

    addClip('clip2', 4, 2)
    await settle()

    expect(result.current.extraVideoElementsRef.current.get(video.id)).toEqual([second])
    expect(second.src).not.toBe('')
  })

  it('pauses and empties the second element on unmount, revoking the shared URL once', async () => {
    addClip('clip1', 0, 2)
    const { result, unmount } = await mountMedia()
    const second = previewVideoForSlot(
      result.current.videoElementsRef.current,
      result.current.extraVideoElementsRef.current,
      video.id,
      1
    )!

    unmount()

    expect(second.pause).toHaveBeenCalled()
    expect(second.src).toBe('')
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
  })
})

// ESCSUITE-546: an element still holding a revoked object URL keeps asking for
// it, each attempt a net::ERR_FILE_NOT_FOUND in DevTools (ESCSUITE-538). The
// preview empties a source's elements before it revokes that source's URL.
describe('usePreviewMedia empties elements before revoking their URL', () => {
  /** Check `element` was emptied (`unloadMediaElement`) before `url` was revoked. */
  function expectEmptiedBeforeRevoke(
    removeAttribute: MockInstance<Element['removeAttribute']>,
    element: HTMLMediaElement,
    url: string
  ): void {
    const revoke = vi.mocked(URL.revokeObjectURL)
    const revokeCall = revoke.mock.calls.findIndex(([revoked]) => revoked === url)
    expect(revokeCall).toBeGreaterThanOrEqual(0)
    const revokedAt = revoke.mock.invocationCallOrder[revokeCall]
    const emptyCall = removeAttribute.mock.calls.findIndex(
      ([name], i) => name === 'src' && removeAttribute.mock.contexts[i] === element
    )
    expect(emptyCall).toBeGreaterThanOrEqual(0)
    expect(removeAttribute.mock.invocationCallOrder[emptyCall]).toBeLessThan(revokedAt)
    const loads = vi.mocked(element.load).mock.invocationCallOrder
    expect(loads.length).toBeGreaterThan(0)
    expect(loads[0]).toBeLessThan(revokedAt)
  }

  it('when a source stops being used, for its <video>, its second <video> and an <audio>', async () => {
    store().addSourceVideo(audioSource)
    const clip = addClip('clip1', 0, 2)
    addMediaClip('song', audioSource.id)
    const { result } = await mountMedia()
    const first = result.current.videoElementsRef.current.get(video.id)!
    const second = previewVideoForSlot(
      result.current.videoElementsRef.current,
      result.current.extraVideoElementsRef.current,
      video.id,
      1
    )!
    const audio = result.current.audioElementsRef.current.get(audioSource.id)!
    const videoUrl = first.src
    const audioUrl = audio.src
    const removeAttribute = vi.spyOn(Element.prototype, 'removeAttribute')
    try {
      store().removeClipFromTimeline(clip.id)
      store().removeClipFromTimeline('song')
      await settle()

      expectEmptiedBeforeRevoke(removeAttribute, first, videoUrl)
      expectEmptiedBeforeRevoke(removeAttribute, second, videoUrl)
      expectEmptiedBeforeRevoke(removeAttribute, audio, audioUrl)
    } finally {
      removeAttribute.mockRestore()
    }
  })

  it('on unmount, for every <video> and <audio>', async () => {
    store().addSourceVideo(audioSource)
    addClip('clip1', 0, 2)
    addMediaClip('song', audioSource.id)
    const { result, unmount } = await mountMedia()
    const first = result.current.videoElementsRef.current.get(video.id)!
    const second = previewVideoForSlot(
      result.current.videoElementsRef.current,
      result.current.extraVideoElementsRef.current,
      video.id,
      1
    )!
    const audio = result.current.audioElementsRef.current.get(audioSource.id)!
    const videoUrl = first.src
    const audioUrl = audio.src
    const removeAttribute = vi.spyOn(Element.prototype, 'removeAttribute')
    try {
      unmount()

      expectEmptiedBeforeRevoke(removeAttribute, first, videoUrl)
      expectEmptiedBeforeRevoke(removeAttribute, second, videoUrl)
      expectEmptiedBeforeRevoke(removeAttribute, audio, audioUrl)
    } finally {
      removeAttribute.mockRestore()
    }
  })
})

// ESCSUITE-549: the load is async — it waits on IndexedDB once per new source —
// so a run can still be waiting when the timeline changes again, or when the
// editor goes away. A run something newer has superseded, or that finishes
// after unmount, must neither revoke a URL the newer state still uses nor
// publish its maps, and must revoke the URLs it made itself.
describe('usePreviewMedia drops a load that something newer superseded', () => {
  let releaseHeld: () => void = () => {}

  /** Make every `getVideoBlob(sourceId)` wait until `releaseBlobs()` is called. */
  function holdBlobsOf(sourceId: string): void {
    const fallback = vi.mocked(getVideoBlob).getMockImplementation()!
    const waiting: Array<() => void> = []
    vi.mocked(getVideoBlob).mockImplementation((id, options) =>
      id === sourceId
        ? new Promise((resolve) => waiting.push(() => resolve(new Blob(['held']))))
        : fallback(id, options)
    )
    releaseHeld = () => {
      vi.mocked(getVideoBlob).mockImplementation(fallback)
      for (const resolve of waiting.splice(0)) resolve()
    }
  }

  async function releaseBlobs(): Promise<void> {
    releaseHeld()
    await settle()
  }

  afterEach(() => {
    releaseHeld()
    releaseHeld = () => {}
  })

  /** Every handle minted so far that no live element reads has been revoked. */
  function expectNoLeakedUrls(held: readonly HTMLMediaElement[]): void {
    const inUse = new Set(held.map((element) => element.src))
    const minted = vi.mocked(URL.createObjectURL).mock.results.map((r) => r.value as string)
    for (const url of minted) {
      if (!inUse.has(url)) expect(URL.revokeObjectURL).toHaveBeenCalledWith(url)
    }
  }

  it('keeps a source removed and re-added while an earlier load waits on IndexedDB', async () => {
    store().addSourceVideo(audioSource)
    const clip = addClip('clip1', 0, 2)
    const { result } = await mountMedia()
    const loadedUrl = result.current.videoElementsRef.current.get(video.id)!.src
    holdBlobsOf(audioSource.id)

    // Delete the clip and, in the same edit, bring in a source that has to be
    // fetched: this run waits on IndexedDB holding the maps as they were.
    act(() => {
      useEditorStore.getState().removeClipFromTimeline(clip.id)
      useEditorStore.getState().addClipToTimeline(
        { id: 'song', sourceVideoId: audioSource.id, name: 'song', startTime: 0, endTime: 4, duration: 4 },
        useEditorStore.getState().project.timeline.tracks[0].id,
        4
      )
    })
    // Put it back (an undo, say) before that fetch returns.
    addClip('clip1', 0, 2)
    await releaseBlobs()

    const element = result.current.videoElementsRef.current.get(video.id)!
    expect(element.src).toBe(loadedUrl)
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(loadedUrl)
    const audio = result.current.audioElementsRef.current.get(audioSource.id)!
    expect(audio.src).toMatch(OBJECT_URL_PATTERN)
    expectNoLeakedUrls([element, audio])
  })

  it('revokes what a load made when the editor unmounts while it waits', async () => {
    store().addSourceVideo(audioSource)
    addClip('clip1', 0, 2)
    addMediaClip('song', audioSource.id)
    holdBlobsOf(audioSource.id)

    // The video's blob resolves and gets a URL; the audio's is still pending.
    const { result, unmount } = await mountMedia()
    expect(result.current.isLoading).toBe(true)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)

    unmount()
    await releaseBlobs()

    expectNoLeakedUrls([])
  })
})
