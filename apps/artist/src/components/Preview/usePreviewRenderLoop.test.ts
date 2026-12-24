// When the preview asks for a frame, and — just as importantly — when it stops.
//
// The component tests watch the canvas and so can only see the frames that
// were drawn. These watch the loop itself: that an animation frame is
// scheduled the moment playback starts and cancelled on pause and on unmount
// (a loop left running past unmount would draw to a dead canvas forever), that
// a scrub settles on the accurate frame once the seek reports back, and that
// the in/out points bound the loop.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import {
  usePreviewRenderLoop,
  type PreviewRenderLoop,
  type PreviewRenderLoopDeps,
} from './usePreviewRenderLoop'
import { addClip, resetStoreForTest, store, video } from '../../test/fixtures/projectStore'
import { useEditorStore } from '../../store/projectStore'
import { elementSeekTarget } from '../../core/elementSeek'
import * as transitions from './transitions'
import { FRAME_MS, installPreviewDoubles, last, settle, type PreviewDoubles } from '../../test/renderPreview'

let doubles: PreviewDoubles

beforeEach(() => {
  vi.useFakeTimers()
  doubles = installPreviewDoubles()
  resetStoreForTest()
})

afterEach(() => {
  doubles.uninstall()
  vi.useRealTimers()
  vi.clearAllMocks()
})

interface LoopHarness {
  deps: PreviewRenderLoopDeps
  /** Set the store playing and mirror it into the ref, as the component does. */
  play(): void
  pause(): void
  /** Move the playhead and mirror it into the ref, as the component does. */
  seek(time: number): void
}

/**
 * The deps the component hands the loop: two element maps, the playback
 * mirrors, and the three draw functions, each a spy.
 */
function harness(sources: string[] = [video.id]): LoopHarness {
  const videoElementsRef = { current: new Map<string, HTMLVideoElement>() }
  const extraVideoElementsRef = { current: new Map<string, HTMLVideoElement[]>() }
  const audioElementsRef = { current: new Map<string, HTMLAudioElement>() }
  for (const id of sources) {
    videoElementsRef.current.set(id, document.createElement('video'))
  }

  const isPlayingRef = { current: false }
  const currentTimeRef = { current: store().currentTime }

  const deps: PreviewRenderLoopDeps = {
    drawFrame: vi.fn(),
    drawSelectionHandles: vi.fn(),
    drawMultiSelectHandles: vi.fn(),
    videoElementsRef,
    extraVideoElementsRef,
    elementSlotsRef: { current: new Map<string, number>() },
    audioElementsRef,
    isPlayingRef,
    currentTimeRef,
    videoUrlsKey: sources.join(','),
    imageUrlsKey: '',
  }

  return {
    deps,
    play() {
      isPlayingRef.current = true
      store().setIsPlaying(true)
    },
    pause() {
      isPlayingRef.current = false
      store().setIsPlaying(false)
    },
    seek(time: number) {
      currentTimeRef.current = time
      store().setCurrentTime(time)
    },
  }
}

/** Every drawFrame call so far, as `[time]`. */
function draws(deps: PreviewRenderLoopDeps): unknown[][] {
  return vi.mocked(deps.drawFrame).mock.calls
}

/** The `time` argument of every drawFrame call so far. */
function drawnTimes(deps: PreviewRenderLoopDeps): number[] {
  return vi.mocked(deps.drawFrame).mock.calls.map((call) => call[0])
}

describe('usePreviewRenderLoop playback', () => {
  it('schedules a frame per rAF tick once playback starts', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()

    renderHook(() => usePreviewRenderLoop(deps))
    vi.mocked(deps.drawFrame).mockClear()

    play()
    await settle(FRAME_MS * 3)

    const times = drawnTimes(deps)
    expect(times.length).toBeGreaterThanOrEqual(3)
    // The loop runs off performance.now(), so each frame draws a later time.
    expect(times[times.length - 1]).toBeGreaterThan(times[0])
  })

  it('cancels the loop when playback stops', async () => {
    addClip('clip1', 0, 4)
    const { deps, play, pause } = harness()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(FRAME_MS * 3)

    expect(drawnTimes(deps).length).toBeGreaterThan(0)

    pause()
    // Long enough for the stop to settle its own frame and the 50ms redraw.
    await settle(100)
    const drawnWhenStopped = drawnTimes(deps).length

    await settle(FRAME_MS * 10)

    expect(drawnTimes(deps).length).toBe(drawnWhenStopped)
  })

  it('pauses every media element when playback stops', async () => {
    addClip('clip1', 0, 4)
    const { deps, play, pause } = harness()
    const element = deps.videoElementsRef.current.get(video.id)!

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(FRAME_MS)

    pause()
    await settle()

    expect(element.pause).toHaveBeenCalled()
    expect(element.muted).toBe(true)
  })

  it('cancels the pending frame on unmount', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()

    const { unmount } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(FRAME_MS * 2)

    act(() => unmount())
    const drawnAtUnmount = drawnTimes(deps).length

    await settle(FRAME_MS * 5)

    expect(drawnTimes(deps).length).toBe(drawnAtUnmount)
    expect(drawnAtUnmount).toBeGreaterThan(0)
  })

  it('loops back to the in point when it reaches the out point', async () => {
    addClip('clip1', 0, 4)
    store().setLoopPlayback(true)
    store().setInPoint(1)
    store().setOutPoint(2)
    store().setCurrentTime(1.9)
    const { deps, play } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(200)

    expect(store().isPlaying).toBe(true)
    expect(store().currentTime).toBeCloseTo(1, 1)
    // Back inside the in/out range, and running on from there.
    expect(result.current.getDisplayTime()).toBeGreaterThanOrEqual(1)
    expect(result.current.getDisplayTime()).toBeLessThan(2)
  })

  // ESCSUITE-462: Remove silences' Play suspends the loop for its span, so a
  // pause past the out point, or near the end, is heard where it is.
  it('plays straight past the out point while the loop is suspended', async () => {
    addClip('clip1', 0, 4)
    store().setLoopPlayback(true)
    store().setInPoint(1)
    store().setOutPoint(2)
    store().setLoopSuspended(true)
    store().setCurrentTime(1.9)
    const { deps, play } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(500)

    expect(store().isPlaying).toBe(true)
    expect(result.current.getDisplayTime()).toBeGreaterThan(2.2)
  })

  it('stops at the end of the timeline instead of looping while the loop is suspended', async () => {
    addClip('clip1', 0, 1)
    store().setLoopPlayback(true)
    store().setLoopSuspended(true)
    store().setCurrentTime(0.5)
    const { deps, play } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1200)

    expect(store().isPlaying).toBe(false)
    expect(store().currentTime).toBe(1)
    expect(result.current.getDisplayTime()).toBe(1)
  })

  it('stops at the end of the timeline when loop playback is off', async () => {
    addClip('clip1', 0, 1)
    const { deps, play } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1200)

    expect(store().isPlaying).toBe(false)
    expect(store().currentTime).toBe(1)
    expect(result.current.getDisplayTime()).toBe(1)
  })
})

/**
 * Replace the store's `setCurrentTime` with a spy that still writes, so a test
 * can count the loop's store writes. Install it after the test's own seeks.
 */
function spyOnStoreTimeWrites() {
  const write = vi.fn(store().setCurrentTime)
  useEditorStore.setState({ setCurrentTime: write })
  return write
}

// ESCSUITE-246: with loop playback on and the in and out points on the same
// frame, every animation frame was already past the out point, so the loop
// jumped back to the in point and wrote it to the store once a frame — about
// sixty writes a second, every subscriber re-running — while still "playing".
// A loop region shorter than one frame does not play: playback stops at the
// out point, the way it stops at the end of the timeline with the loop off.
describe('usePreviewRenderLoop and a loop region shorter than one frame', () => {
  it('stops at the out point when the in and out points are the same time', async () => {
    addClip('clip1', 0, 4)
    store().setLoopPlayback(true)
    // Exercise the defensive check directly. Setters no longer allow this state.
    useEditorStore.setState({ inPoint: 2, outPoint: 2 })
    const { deps, play, seek } = harness()
    seek(2)
    const writes = spyOnStoreTimeWrites()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(500)

    expect(store().isPlaying).toBe(false)
    expect(writes.mock.calls.length).toBeLessThanOrEqual(2)
    expect(store().currentTime).toBe(2)
    expect(result.current.getDisplayTime()).toBe(2)
  })

  it('plays up to a zero-length loop from before it, and stops there', async () => {
    addClip('clip1', 0, 4)
    store().setLoopPlayback(true)
    // Exercise the defensive check directly. Setters no longer allow this state.
    useEditorStore.setState({ inPoint: 2, outPoint: 2 })
    const { deps, play, seek } = harness()
    seek(1.5)

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1000)

    expect(store().isPlaying).toBe(false)
    expect(store().currentTime).toBe(2)
  })

  it('stops at the out point of a region shorter than a frame but not empty', async () => {
    addClip('clip1', 0, 4)
    store().setLoopPlayback(true)
    store().setInPoint(2)
    store().setOutPoint(2.01)
    const { deps, play, seek } = harness()
    seek(2)

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(500)

    expect(store().isPlaying).toBe(false)
    expect(store().currentTime).toBe(2.01)
  })

  it('still loops a half-second region', async () => {
    addClip('clip1', 0, 4)
    store().setLoopPlayback(true)
    store().setInPoint(1)
    store().setOutPoint(1.5)
    const { deps, play, seek } = harness()
    seek(1.4)
    const writes = spyOnStoreTimeWrites()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1000)

    expect(store().isPlaying).toBe(true)
    // Looped back to the in point more than once, and is inside the region.
    expect(writes.mock.calls.filter(([time]) => time === 1).length).toBeGreaterThanOrEqual(2)
    expect(result.current.getDisplayTime()).toBeGreaterThanOrEqual(1)
    expect(result.current.getDisplayTime()).toBeLessThan(1.5)
  })
})

// ESCSUITE-280: starting playback with the playhead in a gap between clips
// wrote the next clip's start to the store and returned without starting the
// animation loop — `currentTime` is not one of the playback effect's
// dependencies, so nothing started it later. The transport showed Pause,
// `isPlaying` stayed true and the playhead sat frozen on the next clip's start.
// The loop now starts in the same run, on its own clock, from that clip.
describe('usePreviewRenderLoop starting in a gap (ESCSUITE-280)', () => {
  it('plays on from the next clip when playback starts in a gap', async () => {
    addClip('first', 0, 2)
    addClip('second', 4, 2)
    const { deps, play, seek } = harness()
    seek(3)

    renderHook(() => usePreviewRenderLoop(deps))
    vi.mocked(deps.drawFrame).mockClear()
    play()
    await settle(500)

    expect(store().isPlaying).toBe(true)
    // Past the next clip's start, not parked on it.
    expect(store().currentTime).toBeGreaterThan(4)
    const times = drawnTimes(deps)
    expect(times.length).toBeGreaterThan(10)
    expect(times[0]).toBeGreaterThanOrEqual(4)
    expect(last(times)).toBeGreaterThan(4.4)
  })

  it('writes the jumped-to time to the store once, before the first frame', async () => {
    addClip('first', 0, 2)
    addClip('second', 4, 2)
    const { deps, play, seek } = harness()
    seek(3)
    const writes = spyOnStoreTimeWrites()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(0)

    expect(writes.mock.calls).toEqual([[4]])
    expect(store().currentTime).toBe(4)
  })

  it('starts the next clip\'s video from its own start once the loop reaches it', async () => {
    const second = addClip('second', 4, 2)
    store().updateClip(second.id, { startTime: 1, endTime: 3 })
    addClip('first', 0, 2)
    const { deps, play, seek } = harness()
    const element = deps.videoElementsRef.current.get(video.id)!
    seek(3)

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(FRAME_MS * 3)

    expect(element.play).toHaveBeenCalled()
    // Its source time: the clip's own start plus however far the loop has got.
    expect(element.currentTime).toBeGreaterThanOrEqual(1)
    expect(element.currentTime).toBeLessThan(1.2)
  })

  it('stops at the end, as before, when no clip follows the gap', async () => {
    addClip('only', 0, 2)
    const { deps, play, seek } = harness()
    seek(2.5)

    renderHook(() => usePreviewRenderLoop(deps))
    vi.mocked(deps.drawFrame).mockClear()
    play()
    await settle(500)

    expect(store().isPlaying).toBe(false)
    expect(store().currentTime).toBe(2)
  })
})

// ESCSUITE-281: the loop writes the store only every 200 ms of playback, and
// the pause path wrote no position, so a pause resumed from up to 200 ms plus
// a frame behind the frame on screen. The loop now publishes the time of the
// last frame it drew once, when it stops for a pause — and only when the store
// still holds the loop's own last write, so a pause that comes with a seek (a
// ruler click, Home) keeps the seek's target.
describe('usePreviewRenderLoop pausing (ESCSUITE-281)', () => {
  /** One frame at the fastest rate the preview targets. */
  const ONE_FRAME_S = 1 / 60

  it('leaves the store on the last frame drawn, not the last 200 ms write', async () => {
    addClip('clip1', 0, 4)
    const { deps, play, pause } = harness()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1150)
    const shown = last(drawnTimes(deps))

    pause()
    await settle(0)

    expect(store().isPlaying).toBe(false)
    expect(store().currentTime).toBe(shown)
    expect(store().currentTime).toBeGreaterThanOrEqual(1.15 - ONE_FRAME_S)
    expect(store().currentTime).toBeLessThanOrEqual(1.15)
  })

  it('lands on the frame shown when paused before the first 200 ms write', async () => {
    addClip('clip1', 0, 4)
    const { deps, play, pause } = harness()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(100)
    const shown = last(drawnTimes(deps))

    pause()
    await settle(0)

    expect(shown).toBeGreaterThan(0)
    expect(store().currentTime).toBe(shown)
  })

  it('writes the paused position once, and redraws from it', async () => {
    addClip('clip1', 0, 4)
    const { deps, play, pause } = harness()
    // Installed before the hook mounts: swapping the store's setter later
    // would re-run the playback effect with it.
    const writes = spyOnStoreTimeWrites()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1150)
    const shown = last(drawnTimes(deps))
    const throttled = last(writes.mock.calls)[0]
    writes.mockClear()
    vi.mocked(deps.drawFrame).mockClear()

    pause()
    await settle(0)

    expect(throttled).toBeLessThan(shown)
    expect(writes.mock.calls).toEqual([[shown]])
    // The paused frame is drawn at the position the store now holds, and
    // never at the stale one the store held when the pause was rendered.
    expect(drawnTimes(deps).length).toBeGreaterThan(0)
    expect(drawnTimes(deps).every((time) => time === shown)).toBe(true)
  })

  it('lands on the in point when paused between a loop-back and the next frame', async () => {
    addClip('clip1', 0, 4)
    store().setLoopPlayback(true)
    store().setInPoint(1)
    store().setOutPoint(2)
    const { deps, play, pause, seek } = harness()
    seek(1.9)

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    // 1.9 + 7 frames of 16 ms crosses the out point: the seventh frame loops
    // back and draws nothing, and the pause lands before the eighth.
    await settle(FRAME_MS * 7)
    expect(last(drawnTimes(deps))).toBeGreaterThan(1.9)
    expect(result.current.getDisplayTime()).toBe(1)

    pause()
    await settle(0)

    // What the readout showed, not the last frame drawn before the loop-back.
    expect(store().currentTime).toBe(1)
  })

  it('keeps a seek that pauses in the same batch on the seek\'s target', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1150)

    // The ruler click's shape: pause, then write the clicked time, one batch.
    act(() => {
      deps.isPlayingRef.current = false
      store().setIsPlaying(false)
      store().setCurrentTime(3.3)
    })
    await settle(0)

    expect(store().currentTime).toBe(3.3)
  })

  // ESCSUITE-287: the value check above cannot see a seek to the time the
  // store already holds, so every seeker counts itself in `seekSequence` and
  // the pause write yields to any seek since the loop's own last write.
  it('keeps a same-batch seek to the time the store already holds', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(100)
    // Drawn ahead of 0, not yet written: the store still holds 0.
    expect(last(drawnTimes(deps))).toBeGreaterThan(0)
    expect(store().currentTime).toBe(0)

    act(() => {
      deps.isPlayingRef.current = false
      store().setIsPlaying(false)
      store().seekTo(0)
    })
    await settle(0)

    expect(store().currentTime).toBe(0)
  })

  it('keeps a project reset made within the first 200 ms on 0', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(100)
    expect(last(drawnTimes(deps))).toBeGreaterThan(0)

    act(() => {
      deps.isPlayingRef.current = false
      store().resetProject()
    })
    await settle(0)

    expect(store().isPlaying).toBe(false)
    expect(store().currentTime).toBe(0)
  })

  it('still lands on the frame shown when a seek made mid-play was overwritten by the loop', async () => {
    addClip('clip1', 0, 4)
    store().addMarker(0.3)
    const { deps, play, pause } = harness()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(100)
    // Shift+M while playing: a seek that does not pause. The loop runs on its
    // own clock and its next 200 ms write replaces it.
    act(() => {
      store().goToNextMarker()
    })
    expect(store().currentTime).toBe(0.3)
    await settle(1050)
    const shown = last(drawnTimes(deps))

    pause()
    await settle(0)

    expect(store().currentTime).toBe(shown)
  })

  it('writes nothing when the loop restarts for an edit made during playback', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()
    const writes = spyOnStoreTimeWrites()

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1150)
    const before = store().currentTime
    writes.mockClear()

    // A new clip re-runs the playback effect while it is still playing.
    act(() => {
      addClip('extra', 6, 1)
    })
    await settle(0)

    expect(store().isPlaying).toBe(true)
    expect(writes).not.toHaveBeenCalled()
    expect(store().currentTime).toBe(before)
  })

  it('writes nothing when unmounted mid-playback', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()

    const writes = spyOnStoreTimeWrites()
    const { unmount } = renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(1150)
    const before = store().currentTime
    writes.mockClear()

    act(() => unmount())

    expect(writes).not.toHaveBeenCalled()
    expect(store().currentTime).toBe(before)
  })
})

describe('usePreviewRenderLoop scrubbing', () => {
  it('draws the uncached frame straight away when there is nothing to seek', async () => {
    const { deps } = harness()

    renderHook(() => usePreviewRenderLoop(deps))

    // No clips at all: black frame, drawn once.
    expect(vi.mocked(deps.drawFrame).mock.calls).toEqual([[0]])
    expect(deps.drawSelectionHandles).toHaveBeenCalledWith(0)
    expect(deps.drawMultiSelectHandles).toHaveBeenCalledWith(0)
  })

  it('seeks the active video and redraws once the seek reports back', async () => {
    const clip = addClip('clip1', 0, 4)
    store().updateClip(clip.id, { startTime: 3, endTime: 7 })
    const { deps, seek } = harness()
    const element = deps.videoElementsRef.current.get(video.id)!

    renderHook(() => usePreviewRenderLoop(deps))
    vi.mocked(deps.drawFrame).mockClear()

    seek(1)
    await settle(FRAME_MS)

    // Seeked to the clip's own start plus the offset into it.
    expect(element.currentTime).toBe(4)
    // Once immediately with whatever frame is showing, once after 'seeked'.
    expect(draws(deps).filter((call) => call[0] === 1).length).toBeGreaterThanOrEqual(2)
  })

  it('redraws on the fallback timeout when the seek never reports back', async () => {
    doubles.media.script({ video: { stallSeek: true } })
    addClip('clip1', 0, 4)
    const { deps, seek } = harness([])
    deps.videoElementsRef.current.set(video.id, document.createElement('video'))

    renderHook(() => usePreviewRenderLoop(deps))

    seek(1)
    // Long enough for the media-URL redraw at 50ms, short of the 300ms fallback.
    await settle(100)
    const drawnBeforeFallback = draws(deps).length

    await settle(250)

    expect(draws(deps).length).toBe(drawnBeforeFallback + 1)
    expect(draws(deps)[drawnBeforeFallback]).toEqual([1])
  })

  it('redraws after a media URL change, once the elements have settled', async () => {
    addClip('clip1', 0, 4)
    const { deps } = harness()

    const { rerender } = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), {
      initialProps: deps,
    })
    vi.mocked(deps.drawFrame).mockClear()

    rerender({ ...deps, videoUrlsKey: 'video1,video2' })
    expect(deps.drawFrame).not.toHaveBeenCalled()

    await settle(50)

    expect(deps.drawFrame).toHaveBeenCalledWith(store().currentTime)
  })
})

/**
 * A <video> as the preview creates it a moment before it has decoded anything:
 * metadata may or may not be in, but no frame is (`readyState` below
 * HAVE_CURRENT_DATA, 2). {@link becomeReady} is the browser getting there.
 */
function notReadyVideo(): HTMLVideoElement {
  doubles.media.script({ video: { readyState: 0 } })
  const element = document.createElement('video')
  doubles.media.script({ video: { readyState: 4 } })
  return element
}

function becomeReady(element: HTMLVideoElement): void {
  Object.defineProperty(element, 'readyState', { value: 2, configurable: true, writable: true })
  element.dispatchEvent(new Event('loadeddata'))
}

/**
 * The 'loadeddata' listeners added to and removed from `element`, as spies
 * that still pass through to the element.
 */
function watchLoadedData(element: HTMLVideoElement) {
  const added = vi.spyOn(element, 'addEventListener')
  const removed = vi.spyOn(element, 'removeEventListener')
  const of = (spy: typeof added | typeof removed) =>
    spy.mock.calls.filter(([type]) => type === 'loadeddata').map(([, listener]) => listener)
  return { added: () => of(added), removed: () => of(removed) }
}

describe('usePreviewRenderLoop readiness paint (ESCSUITE-264)', () => {
  it('paints once more when a paused clip\'s video decodes its first frame, and not before', async () => {
    addClip('clip1', 0, 4)
    const { deps } = harness([])
    deps.videoElementsRef.current.set(video.id, notReadyVideo())
    const element = deps.videoElementsRef.current.get(video.id)!

    renderHook(() => usePreviewRenderLoop(deps))
    // The mount paint and the media-URL paint, both drawn over a video with
    // nothing to draw — and nothing else is coming while the playhead is still.
    await settle(1000)
    const before = draws(deps).length
    expect(before).toBeGreaterThan(0)

    becomeReady(element)

    expect(draws(deps).length).toBe(before + 1)
    expect(last(draws(deps))).toEqual([store().currentTime])
    expect(deps.drawSelectionHandles).toHaveBeenLastCalledWith(store().currentTime)
    expect(deps.drawMultiSelectHandles).toHaveBeenLastCalledWith(store().currentTime)

    // Exactly one: the element reporting data again paints nothing more.
    element.dispatchEvent(new Event('loadeddata'))
    await settle(1000)
    expect(draws(deps).length).toBe(before + 1)
  })

  it('waits for a video that arrives after the clip, as a freshly added clip\'s does', async () => {
    addClip('clip1', 0, 4)
    const { deps } = harness([])

    // The clip is on the timeline before its source has an element at all.
    const { rerender } = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), {
      initialProps: deps,
    })
    await settle(1000)

    const element = notReadyVideo()
    deps.videoElementsRef.current.set(video.id, element)
    rerender({ ...deps, videoUrlsKey: video.id })
    await settle(1000)
    const before = draws(deps).length

    becomeReady(element)

    expect(draws(deps).length).toBe(before + 1)
  })

  it('leaves no listener behind for a video that is ready already', async () => {
    addClip('clip1', 0, 4)
    const { deps } = harness()
    const element = deps.videoElementsRef.current.get(video.id)!
    const listeners = watchLoadedData(element)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    const before = draws(deps).length

    expect(listeners.added()).toEqual([])
    element.dispatchEvent(new Event('loadeddata'))
    expect(draws(deps).length).toBe(before)
  })

  it('drops the pending paint when the clip leaves before its video is ready', async () => {
    const clip = addClip('clip1', 0, 4)
    const { deps } = harness([])
    const element = notReadyVideo()
    deps.videoElementsRef.current.set(video.id, element)
    const listeners = watchLoadedData(element)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    expect(listeners.added()).toHaveLength(1)
    expect(listeners.removed()).toEqual([])

    act(() => {
      store().removeClipFromTimeline(clip.id)
    })
    await settle(1000)
    // The one listener that was waiting is the one taken off.
    expect(listeners.removed()).toEqual(listeners.added())
    const before = draws(deps).length

    becomeReady(element)

    expect(draws(deps).length).toBe(before)
  })

  it('does not wait on readiness while playing — the next animation frame paints', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness([])
    const element = notReadyVideo()
    deps.videoElementsRef.current.set(video.id, element)
    const listeners = watchLoadedData(element)

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(FRAME_MS * 3)

    // Attached while paused at mount, taken off the moment playback began.
    expect(listeners.removed()).toEqual(listeners.added())
  })

  /**
   * Paused at 1.5 s inside a one-second fade from `a` (0-2 s) into `b` (2-4 s),
   * each off its own source. `getClipsAtTime` returns only `a` there — the
   * incoming clip has not started — but the frame draws `b`'s element too.
   */
  function pausedInTransition(incoming: HTMLVideoElement) {
    const trackId = store().project.timeline.tracks[0].id
    addClip('a', 0, 2, trackId)
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: 'video2', name: 'b', startTime: 0, endTime: 2, duration: 2 },
      trackId,
      2
    )
    store().updateClipTransition('a', { type: 'fade', duration: 1 })
    const loop = harness()
    loop.deps.videoElementsRef.current.set('video2', incoming)
    loop.seek(1.5)
    return loop
  }

  it('waits for a transition\'s incoming video, which the frame draws though its clip has not started', async () => {
    const incoming = notReadyVideo()
    const { deps } = pausedInTransition(incoming)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    const before = draws(deps).length

    becomeReady(incoming)

    expect(draws(deps).length).toBe(before + 1)
    expect(last(draws(deps))).toEqual([1.5])
  })

  it('leaves no listener on a transition\'s incoming video that is ready already', async () => {
    const incoming = document.createElement('video')
    const listeners = watchLoadedData(incoming)
    const { deps } = pausedInTransition(incoming)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)

    expect(listeners.added()).toEqual([])
  })

  it('a frame step ends on a paint that follows the seek, not only the one before it', async () => {
    doubles.media.script({ video: { stallSeek: true } })
    addClip('clip1', 0, 4)
    const { deps, seek } = harness([])
    const element = document.createElement('video')
    deps.videoElementsRef.current.set(video.id, element)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    seek(1)
    await settle(FRAME_MS)
    // Before the seek reports back: only the provisional paint, over the
    // frame the element was showing.
    expect(element.currentTime).toBe(1)
    expect(drawnTimes(deps)).toEqual([1])

    element.dispatchEvent(new Event('seeked'))
    await settle(FRAME_MS)
    // After it: the paint of the frame the seek landed on — and the fallback
    // does not paint a third time.
    expect(drawnTimes(deps)).toEqual([1, 1])
    await settle(1000)
    expect(drawnTimes(deps)).toEqual([1, 1])
  })
})

/**
 * A <video> whose seeks report back only when the test says so, through
 * {@link seeked}. `readyState` as the double scripts it unless one is given.
 */
function stalledVideo(readyState?: number): HTMLVideoElement {
  doubles.media.script({ video: { stallSeek: true, ...(readyState === undefined ? {} : { readyState }) } })
  const element = document.createElement('video')
  doubles.media.script({ video: { stallSeek: false, readyState: 4 } })
  return element
}

function seeked(element: HTMLVideoElement): void {
  element.dispatchEvent(new Event('seeked'))
}

/** The 'seeked' listeners added to and removed from `element`. */
function watchSeeked(element: HTMLVideoElement) {
  const added = vi.spyOn(element, 'addEventListener')
  const removed = vi.spyOn(element, 'removeEventListener')
  const of = (spy: typeof added | typeof removed) =>
    spy.mock.calls.filter(([type]) => type === 'seeked').map(([, listener]) => listener)
  return { added: () => of(added), removed: () => of(removed) }
}

/**
 * Two clips at the playhead, each off its own source, on two tracks — a
 * picture-in-picture arrangement: `a` (video1, source 0-4) and `b` (video2,
 * source 2-6), both at timeline 0-4. At timeline 1, `a` wants source 1 and `b`
 * source 3. Both elements' seeks are stalled.
 */
function pausedOverTwoClips() {
  addClip('a', 0, 4)
  store().addClipToTimeline(
    { id: 'b', sourceVideoId: 'video2', name: 'b', startTime: 2, endTime: 6, duration: 4 },
    undefined,
    0
  )
  const loop = harness([])
  const a = stalledVideo()
  const b = stalledVideo()
  loop.deps.videoElementsRef.current.set(video.id, a)
  loop.deps.videoElementsRef.current.set('video2', b)
  return { ...loop, a, b }
}

// A paused element within 0.05 s of the playhead is left where it is, which is
// wider than a frame: a step moved the timecode and kept the old picture. An
// exact seek asks for the frame itself.
describe('usePreviewRenderLoop exact seeks (ESCSUITE-670)', () => {
  /** A paused preview over one 4 s clip, its element's seeks held back. */
  async function pausedOverOneClip() {
    addClip('clip1', 0, 4)
    const { deps } = harness([])
    const element = stalledVideo()
    deps.videoElementsRef.current.set(video.id, element)
    const view = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), { initialProps: deps })
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()
    return { deps, element, rerender: view.rerender }
  }

  it.each([
    ['30 fps', 1 / 30],
    ['60 fps', 1 / 60],
  ])('seeks the video for a step of one frame at %s, just past its start, and paints after the seek', async (_, time) => {
    const { deps, element } = await pausedOverOneClip()

    act(() => store().seekTo(time, { exact: true }))
    await settle(FRAME_MS)
    expect(element.currentTime).toBe(elementSeekTarget(time))
    expect(drawnTimes(deps)).toEqual([time])

    seeked(element)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([time, time])
  })

  it('leaves the video alone for a scrub that short, as before', async () => {
    const { element } = await pausedOverOneClip()

    act(() => store().seekTo(1 / 30))
    await settle(FRAME_MS)

    expect(element.currentTime).toBe(0)
  })

  it('does not seek again while the playhead stays on the frame', async () => {
    const { deps, element, rerender } = await pausedOverOneClip()
    act(() => store().seekTo(1 / 30, { exact: true }))
    await settle(1000)
    const seeksBefore = doubles.media.seeks.length

    deps.videoElementsRef.current.set('video2', document.createElement('video'))
    rerender({ ...deps, videoUrlsKey: `${video.id},video2` })
    await settle(1000)

    expect(doubles.media.seeks.length).toBe(seeksBefore)
    expect(element.currentTime).toBe(elementSeekTarget(1 / 30))
  })
})

describe('usePreviewRenderLoop seeks (ESCSUITE-275)', () => {
  it('seeks a video that arrives while paused mid-clip, and paints after its seek', async () => {
    addClip('clip1', 0, 4)
    const { deps, seek } = harness([])
    seek(1)

    // The clip is under the playhead before its source has an element at all.
    const { rerender } = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), {
      initialProps: deps,
    })
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    const element = stalledVideo()
    deps.videoElementsRef.current.set(video.id, element)
    rerender({ ...deps, videoUrlsKey: video.id })
    await settle(100)

    // Seeked to the playhead's source time, not left at 0; and before the seek
    // reports back, only the media-change paint 50 ms after the arrival.
    expect(element.currentTime).toBe(1)
    expect(drawnTimes(deps)).toEqual([1])

    seeked(element)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1, 1])

    // The seek landed, so the fallback has nothing left to paint.
    await settle(1000)
    expect(drawnTimes(deps)).toEqual([1, 1])
  })

  it('does not seek a video that arrives within 0.05 s of the playhead, and paints once', async () => {
    addClip('clip1', 0, 4)
    const { deps, seek } = harness([])
    seek(1)

    const { rerender } = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), {
      initialProps: deps,
    })
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    const element = stalledVideo()
    element.currentTime = 1.02
    const seeksBefore = doubles.media.seeks.length
    deps.videoElementsRef.current.set(video.id, element)
    rerender({ ...deps, videoUrlsKey: video.id })
    await settle(1000)

    expect(doubles.media.seeks.length).toBe(seeksBefore)
    expect(element.currentTime).toBe(1.02)
    expect(drawnTimes(deps)).toEqual([1])
  })

  it.each([
    ['loadeddata then seeked', ['loadeddata', 'seeked']],
    ['seeked then loadeddata', ['seeked', 'loadeddata']],
  ])('a video that arrives unready and off the playhead ends on a paint after both its readiness and its seek (%s)', async (_, order) => {
    addClip('clip1', 0, 4)
    const { deps, seek } = harness([])
    seek(1)

    const { rerender } = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), {
      initialProps: deps,
    })
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    const element = stalledVideo(0)
    deps.videoElementsRef.current.set(video.id, element)
    rerender({ ...deps, videoUrlsKey: video.id })
    await settle(100)
    expect(element.currentTime).toBe(1)
    expect(drawnTimes(deps)).toEqual([1])

    const deliver = (type: string) => {
      if (type === 'loadeddata') becomeReady(element)
      else seeked(element)
    }

    deliver(order[0])
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1, 1])

    deliver(order[1])
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1, 1, 1])

    await settle(1000)
    expect(drawnTimes(deps)).toEqual([1, 1, 1])
  })

  it('waits for a seek still under way when the element set changes mid-scrub', async () => {
    addClip('clip1', 0, 4)
    const { deps, seek } = harness([])
    const element = stalledVideo()
    deps.videoElementsRef.current.set(video.id, element)
    const initialProps = { ...deps, videoUrlsKey: video.id }

    const { rerender } = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), {
      initialProps,
    })
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    seek(1)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1])
    // The browser has the seek in hand: currentTime already reads the target.
    Object.defineProperty(element, 'seeking', { value: true, configurable: true })

    // An unrelated source arrives before that seek reports back.
    deps.videoElementsRef.current.set('video2', document.createElement('video'))
    rerender({ ...initialProps, videoUrlsKey: `${video.id},video2` })
    await settle(100)
    expect(drawnTimes(deps)).toEqual([1, 1])

    Object.defineProperty(element, 'seeking', { value: false, configurable: true })
    seeked(element)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1, 1, 1])
    await settle(1000)
    expect(drawnTimes(deps)).toEqual([1, 1, 1])
  })

  it.each([
    ['a then b', (e: { a: HTMLVideoElement; b: HTMLVideoElement }) => [e.a, e.b]],
    ['b then a', (e: { a: HTMLVideoElement; b: HTMLVideoElement }) => [e.b, e.a]],
  ])('paints once after the last of two seeks, not the first (%s)', async (_, order) => {
    const loop = pausedOverTwoClips()
    const { deps, seek } = loop

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    seek(1)
    await settle(FRAME_MS)
    expect(loop.a.currentTime).toBe(1)
    expect(loop.b.currentTime).toBe(3)
    expect(drawnTimes(deps)).toEqual([1])

    const [first, second] = order(loop)
    seeked(first)
    await settle(FRAME_MS)
    // The other element still shows its old frame: no paint yet.
    expect(drawnTimes(deps)).toEqual([1])

    seeked(second)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1, 1])
    await settle(1000)
    expect(drawnTimes(deps)).toEqual([1, 1])
  })

  it('waits for a transition\'s incoming video as well as its outgoing one', async () => {
    const trackId = store().project.timeline.tracks[0].id
    addClip('a', 0, 2, trackId)
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: 'video2', name: 'b', startTime: 1, endTime: 3, duration: 2 },
      trackId,
      2
    )
    store().updateClipTransition('a', { type: 'fade', duration: 1 })
    const { deps, seek } = harness([])
    const outgoing = stalledVideo()
    const incoming = stalledVideo()
    deps.videoElementsRef.current.set(video.id, outgoing)
    deps.videoElementsRef.current.set('video2', incoming)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    seek(1.5)
    await settle(FRAME_MS)
    expect(outgoing.currentTime).toBe(1.5)
    expect(incoming.currentTime).toBe(1)
    expect(drawnTimes(deps)).toEqual([1.5])

    seeked(outgoing)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1.5])

    seeked(incoming)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1.5, 1.5])
  })

  it('paints the frame a seek lands on after the fallback, not only the fallback (ESCSUITE-358)', async () => {
    addClip('clip1', 0, 4)
    const { deps, seek } = harness([])
    const element = stalledVideo()
    deps.videoElementsRef.current.set(video.id, element)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    // A far seek into a long recording: it takes seconds, not 300 ms.
    seek(1)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1])

    await settle(300)
    // The fallback paints what the element has meanwhile...
    expect(drawnTimes(deps)).toEqual([1, 1])

    await settle(2000)
    seeked(element)
    await settle(FRAME_MS)
    // ...and the seek, landing seconds later, still paints its frame.
    expect(drawnTimes(deps)).toEqual([1, 1, 1])

    await settle(1000)
    expect(drawnTimes(deps)).toEqual([1, 1, 1])
  })

  it('paints on the fallback when only one of two seeks reports back, and again when the late one lands (ESCSUITE-358)', async () => {
    const loop = pausedOverTwoClips()
    const { deps, seek, a, b } = loop

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    seek(1)
    await settle(FRAME_MS)
    seeked(a)
    await settle(FRAME_MS)
    expect(drawnTimes(deps)).toEqual([1])

    // 300 ms after the scrub: the fallback paints, once.
    await settle(300)
    expect(drawnTimes(deps)).toEqual([1, 1])

    // The late seek is the frame the preview has to end on (before
    // ESCSUITE-358 it painted nothing, and the paused preview kept `b`'s old
    // frame until the next scrub).
    seeked(b)
    await settle(1000)
    expect(drawnTimes(deps)).toEqual([1, 1, 1])
  })

  it('a playhead move before the seeks land ends the old cycle: its listeners go and it paints nothing', async () => {
    const loop = pausedOverTwoClips()
    const { deps, seek, a, b } = loop
    const listenersA = watchSeeked(a)
    const listenersB = watchSeeked(b)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    seek(1)
    await settle(FRAME_MS)
    const addedA = listenersA.added().length
    const addedB = listenersB.added().length
    expect(addedA).toBeGreaterThan(0)
    expect(addedB).toBeGreaterThan(0)

    // One seek lands, and the playhead moves on before the other does.
    seeked(a)
    seek(2)

    // Every listener the first cycle armed has been taken off.
    for (const listener of listenersA.added().slice(0, addedA)) {
      expect(listenersA.removed()).toContain(listener)
    }
    for (const listener of listenersB.added().slice(0, addedB)) {
      expect(listenersB.removed()).toContain(listener)
    }

    await settle(1000)
    // Nothing at the old playhead: the immediate paint at 2 and its fallback.
    expect(drawnTimes(deps)).toEqual([1, 2, 2])
  })

  it('a playhead move after both seeks land but before their paint drops that paint', async () => {
    const loop = pausedOverTwoClips()
    const { deps, seek, a, b } = loop

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    seek(1)
    await settle(FRAME_MS)
    seeked(a)
    seeked(b)
    // The final paint is an animation frame away; the playhead moves first.
    seek(2)

    await settle(1000)
    expect(drawnTimes(deps)).toEqual([1, 2, 2])
  })
})

describe('usePreviewRenderLoop display time', () => {
  /**
   * Subscribe to the readout and record every position it is told about.
   * That list is the whole contract: how often React is asked to re-render the
   * timecode, and with what.
   */
  function watch(loop: PreviewRenderLoop): { published: number[]; unsubscribe: () => void } {
    const published: number[] = []
    const unsubscribe = loop.subscribeDisplayTime(() => {
      published.push(loop.getDisplayTime())
    })
    return { published, unsubscribe }
  }

  it('publishes at most ten times a second while playing', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    const { published } = watch(result.current)

    play()
    await settle(1000)

    // A second of 16ms frames is ~60 draws but must be at most 10 publishes
    // (plus the leading one the first frame of playback is allowed).
    expect(drawnTimes(deps).length).toBeGreaterThan(30)
    expect(published.length).toBeLessThanOrEqual(11)
    expect(published.length).toBeGreaterThanOrEqual(5)
    // Consecutive publishes are a throttle window apart, not a frame apart.
    for (let i = 1; i < published.length; i++) {
      expect(published[i] - published[i - 1]).toBeGreaterThanOrEqual(0.09)
    }
  })

  it('publishes the in point exactly when playback loops back', async () => {
    addClip('clip1', 0, 4)
    store().setLoopPlayback(true)
    store().setInPoint(1)
    store().setOutPoint(2)
    store().setCurrentTime(1.9)
    const { deps, play } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    const { published } = watch(result.current)

    play()
    await settle(200)

    expect(published).toContain(1)
  })

  it('publishes the timeline duration exactly when playback ends', async () => {
    addClip('clip1', 0, 1)
    const { deps, play } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    const { published } = watch(result.current)

    play()
    await settle(1200)

    expect(last(published)).toBe(1)
    expect(result.current.getDisplayTime()).toBe(1)
  })

  it('publishes a scrub straight away, with no throttle between scrubs', async () => {
    addClip('clip1', 0, 4)
    const { deps, seek } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    const { published } = watch(result.current)

    seek(2)
    await settle(0)
    seek(3)
    await settle(0)

    // Both, inside one throttle window — a scrub never lags the pointer.
    expect(published).toEqual([2, 3])
  })

  it('stops notifying a listener that has unsubscribed', async () => {
    addClip('clip1', 0, 4)
    const { deps, play } = harness()

    const { result } = renderHook(() => usePreviewRenderLoop(deps))
    const { published, unsubscribe } = watch(result.current)

    unsubscribe()
    play()
    await settle(500)

    expect(published).toEqual([])
    expect(result.current.getDisplayTime()).toBeGreaterThan(0)
  })
})

// ESCSUITE-313: two clips of one source live at the playhead each get an
// element of their own — the source's primary for the first in track order,
// a second one, created when first needed over the same URL, for the next.
describe('usePreviewRenderLoop with two clips of one source (ESCSUITE-313)', () => {
  /**
   * `a` shows video1 from 0 s and `b`, on a track above it, video1 from 10 s;
   * both span timeline 0-4. At timeline 1 `a` wants source 1 and `b` source 11.
   */
  function twoClipsOfOneSource() {
    addClip('a', 0, 4)
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: video.id, name: 'b', startTime: 10, endTime: 14, duration: 4 },
      undefined,
      0
    )
    const loop = harness()
    const primary = loop.deps.videoElementsRef.current.get(video.id)!
    primary.src = 'blob:video1'
    return { ...loop, primary }
  }

  /** The source's second element, once the loop has made it. */
  function secondElement(deps: PreviewRenderLoopDeps): HTMLVideoElement | undefined {
    return deps.extraVideoElementsRef.current.get(video.id)?.[0]
  }

  it('seeks each clip\'s own element to its own source time while paused', async () => {
    const { deps, seek, primary } = twoClipsOfOneSource()
    seek(1)

    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)

    const second = secondElement(deps)
    expect(second).toBeDefined()
    expect(second).not.toBe(primary)
    expect(second!.src).toBe('blob:video1')
    expect([primary.currentTime, second!.currentTime].sort((x, y) => x - y)).toEqual([1, 11])
    expect(drawnTimes(deps)).toContain(1)
  })

  it('makes the second element once, and moves both on the next scrub', async () => {
    const { deps, seek, primary } = twoClipsOfOneSource()
    seek(1)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    const second = secondElement(deps)

    seek(2)
    await settle(1000)

    expect(secondElement(deps)).toBe(second)
    expect(deps.extraVideoElementsRef.current.get(video.id)).toHaveLength(1)
    expect([primary.currentTime, second!.currentTime].sort((x, y) => x - y)).toEqual([2, 12])
  })

  it('plays both elements, each from its own source time', async () => {
    const { deps, seek, play, pause, primary } = twoClipsOfOneSource()
    seek(1)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    const second = secondElement(deps)!
    vi.mocked(primary.play).mockClear()
    vi.mocked(second.play).mockClear()

    play()
    await settle(FRAME_MS * 2)

    expect(primary.play).toHaveBeenCalled()
    expect(second.play).toHaveBeenCalled()
    expect([primary.currentTime, second.currentTime].sort((x, y) => x - y)).toEqual([1, 11])

    vi.mocked(second.pause).mockClear()
    pause()
    await settle(FRAME_MS * 2)
    expect(second.pause).toHaveBeenCalled()
  })

  it('pauses the second element when its clip ends mid-playback', async () => {
    addClip('a', 0, 4)
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: video.id, name: 'b', startTime: 10, endTime: 10.1, duration: 0.1 },
      undefined,
      0
    )
    const { deps, seek, play } = harness()
    seek(0)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    const second = secondElement(deps)!

    play()
    await settle(FRAME_MS * 2)
    vi.mocked(second.pause).mockClear()
    // `b` ends at 0.1 s; a few frames on, only `a` is live.
    await settle(200)

    expect(second.pause).toHaveBeenCalled()
  })

  it('holds the incoming side of a split clip\'s crossfade on its own element during playback', async () => {
    // `a` (source 0-2) fades over its last half second into `b`, the same
    // source from 5 s, which starts at timeline 2.
    addClip('a', 0, 2)
    store().updateClip('a', { transition: { type: 'fade', duration: 0.5 } })
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: video.id, name: 'b', startTime: 5, endTime: 7, duration: 2 },
      store().project.timeline.clips.find((c) => c.id === 'a')!.trackId,
      2
    )
    const { deps, seek, play } = harness()
    const primary = deps.videoElementsRef.current.get(video.id)!
    seek(1.4)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)

    play()
    // Into the fade (1.5-2 s), not yet past the cut.
    await settle(300)

    const second = secondElement(deps)
    expect(second).toBeDefined()
    expect(second!.currentTime).toBe(5)
    expect(second!.play).not.toHaveBeenCalled()
    expect(primary.currentTime).toBeLessThan(2)
  })

  // ESCSUITE-323: past the cut `b` plays on from the element its first frame
  // was held on — it is not moved onto the source's own element (which would
  // seek that element and waste the hold), and `a`'s element is let go.
  it('keeps a split clip\'s crossfade incoming side on the element it was held on, past the cut', async () => {
    addClip('a', 0, 2)
    store().updateClip('a', { transition: { type: 'fade', duration: 0.5 } })
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: video.id, name: 'b', startTime: 5, endTime: 7, duration: 2 },
      store().project.timeline.clips.find((c) => c.id === 'a')!.trackId,
      2
    )
    const { deps, seek, play } = harness()
    const primary = deps.videoElementsRef.current.get(video.id)!
    seek(1.4)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)

    play()
    await settle(300)
    const second = secondElement(deps)!
    expect(second.currentTime).toBe(5)
    const seeksBefore = doubles.media.seeks.length
    vi.mocked(primary.pause).mockClear()
    vi.mocked(second.pause).mockClear()

    // Past the cut (2 s): `b` is the only live clip.
    await settle(500)

    expect(second.currentTime).toBe(5)
    expect(second.play).toHaveBeenCalled()
    expect(second.pause).not.toHaveBeenCalled()
    expect(primary.currentTime).toBeLessThan(2)
    expect(primary.pause).toHaveBeenCalled()
    expect(doubles.media.seeks.length - seeksBefore).toBe(0)
  })

  // ESCSUITE-323: a picture-in-picture of one recording whose lower clip
  // starts after the upper one. The lower clip is first in track order, and
  // the stateless rule would hand it the upper clip's playing element.
  it('keeps the upper clip on its playing element when a clip of its source starts below it', async () => {
    addClip('l', 0.05, 4)
    store().addClipToTimeline(
      { id: 'u', sourceVideoId: video.id, name: 'u', startTime: 10, endTime: 14, duration: 4 },
      undefined,
      0
    )
    const { deps, seek, play } = harness()
    const primary = deps.videoElementsRef.current.get(video.id)!
    seek(0)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    expect(primary.currentTime).toBe(10)
    expect(secondElement(deps)).toBeUndefined()

    play()
    // Past 0.05 s: `l` has started below `u`.
    await settle(200)

    // `u`'s element was never sought away from where it plays.
    expect(primary.currentTime).toBe(10)
    // `l` plays on a fresh further element, from its own source time (within
    // a frame of its start at 0 s, so the new element needed no seek).
    const second = secondElement(deps)!
    expect(second).toBeDefined()
    expect(second.currentTime).toBeLessThan(0.1)
    expect(second.play).toHaveBeenCalled()
  })

  // ESCSUITE-323 review: the remembered slots outlive a change of the element
  // set. A slot names an element by index, resolved afresh on every lookup,
  // so it cannot bind a released element — and re-packing here would move a
  // picture-in-picture's two clips onto each other's elements and seek both.
  it('seeks neither element of a paused picture-in-picture when the element set changes', async () => {
    addClip('l', 0.05, 4)
    store().addClipToTimeline(
      { id: 'u', sourceVideoId: video.id, name: 'u', startTime: 10, endTime: 14, duration: 4 },
      undefined,
      0
    )
    const { deps, seek } = harness()
    const primary = deps.videoElementsRef.current.get(video.id)!
    seek(0)
    const { rerender } = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), {
      initialProps: deps,
    })
    await settle(1000)
    // `u` alone at 0 holds the source's own element; at 1 `l` joins on the next.
    seek(1)
    await settle(1000)
    expect(primary.currentTime).toBe(11)
    const seeksBefore = doubles.media.seeks.length

    rerender({ ...deps, videoUrlsKey: 'video1,video2' })
    await settle(1000)

    expect(doubles.media.seeks.length - seeksBefore).toBe(0)
    expect(primary.currentTime).toBe(11)
    expect(secondElement(deps)!.currentTime).toBeCloseTo(0.95)
  })

  // ESCSUITE-323 review: during playback nothing re-seeks the live clips after
  // an element-set change, so a re-pack at the next assignment — the
  // crossfade hold, with the live set unchanged — would swap the two
  // picture-in-picture clips in the map the draw reads, each then drawn from
  // the other's playing element for the rest of the fade.
  it('keeps a playing picture-in-picture\'s slots across an element-set change into a crossfade', async () => {
    // `l` (0.05-1.05, below) fades over its last half second into `c`, a later
    // part of the same source on the same track; `u`, above, spans it all.
    const l = addClip('l', 0.05, 1)
    store().updateClip('l', { transition: { type: 'fade', duration: 0.5 } })
    store().addClipToTimeline(
      { id: 'c', sourceVideoId: video.id, name: 'c', startTime: 20, endTime: 22, duration: 2 },
      l.trackId,
      1.05
    )
    store().addClipToTimeline(
      { id: 'u', sourceVideoId: video.id, name: 'u', startTime: 10, endTime: 14, duration: 4 },
      undefined,
      0
    )
    const { deps, seek, play } = harness()
    seek(0)
    const { rerender } = renderHook((props: PreviewRenderLoopDeps) => usePreviewRenderLoop(props), {
      initialProps: deps,
    })
    await settle(1000)

    play()
    // Past 0.05 s, before the fade (0.55 s): `u` kept 0, `l` took 1.
    await settle(200)
    expect(Object.fromEntries(deps.elementSlotsRef.current)).toEqual({ u: 0, l: 1 })

    rerender({ ...deps, videoUrlsKey: 'video1,video2' })
    // Into the fade: `c` is held on the next free slot.
    await settle(500)

    expect(Object.fromEntries(deps.elementSlotsRef.current)).toEqual({ l: 1, u: 0, c: 2 })
  })

  // ESCSUITE-323: and when another project is put in place, even one that
  // reuses the same clip ids.
  it('assigns afresh when the project changes', async () => {
    addClip('l', 0.05, 4)
    store().addClipToTimeline(
      { id: 'u', sourceVideoId: video.id, name: 'u', startTime: 10, endTime: 14, duration: 4 },
      undefined,
      0
    )
    const { deps, seek } = harness()
    const primary = deps.videoElementsRef.current.get(video.id)!
    seek(0)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    seek(1)
    await settle(1000)
    expect(primary.currentTime).toBe(11)

    act(() => {
      const { project } = store()
      store().setProject({
        ...project,
        id: 'another-project',
        timeline: { ...project.timeline, clips: project.timeline.clips.map((clip) => ({ ...clip })) },
      })
    })
    await settle(1000)

    expect(primary.currentTime).toBeCloseTo(0.95)
    expect(secondElement(deps)!.currentTime).toBe(11)
  })

  it('leaves a transition\'s incoming side alone when it is already playing on another track', async () => {
    // `a` fades out over 1.5-2 s; `b`, the same source on a track above, has
    // been live since 1 s, so it is the incoming side and already playing.
    addClip('a', 0, 2)
    store().updateClip('a', { transition: { type: 'fade', duration: 0.5 } })
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: video.id, name: 'b', startTime: 10, endTime: 13, duration: 3 },
      undefined,
      1
    )
    const { deps, seek, play } = harness()
    seek(1.4)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    const second = secondElement(deps)!

    play()
    await settle(FRAME_MS * 2)
    vi.mocked(second.pause).mockClear()
    await settle(250)

    expect(second.pause).not.toHaveBeenCalled()
    expect(second.currentTime).toBeGreaterThan(10)
  })

  it('holds another source\'s incoming side without a seek when it already sits on its first frame', async () => {
    addClip('a', 0, 2)
    store().updateClip('a', { transition: { type: 'fade', duration: 0.5 } })
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: 'video2', name: 'b', startTime: 0, endTime: 2, duration: 2 },
      store().project.timeline.clips.find((c) => c.id === 'a')!.trackId,
      2
    )
    const { deps, seek, play } = harness([video.id, 'video2'])
    const incoming = deps.videoElementsRef.current.get('video2')!
    seek(1.4)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    const seeksBefore = doubles.media.seeks.length
    vi.mocked(incoming.pause).mockClear()

    play()
    await settle(300)

    expect(incoming.pause).toHaveBeenCalled()
    expect(incoming.currentTime).toBe(0)
    // Only the outgoing side's own start seek: the incoming element was already there.
    expect(doubles.media.seeks.length - seeksBefore).toBe(1)
  })

  it('plays on through a transition into a clip whose source has no element', async () => {
    addClip('a', 0, 2)
    store().updateClip('a', { transition: { type: 'fade', duration: 0.5 } })
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: 'video2', name: 'b', startTime: 0, endTime: 2, duration: 2 },
      store().project.timeline.clips.find((c) => c.id === 'a')!.trackId,
      2
    )
    const { deps, seek, play } = harness()
    seek(1.4)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    vi.mocked(deps.drawFrame).mockClear()

    play()
    await settle(1000)

    // Into the fade, past the cut, and on: nothing to hold, nothing to play.
    const times = drawnTimes(deps)
    expect(times[times.length - 1]).toBeGreaterThan(2)
    expect(deps.extraVideoElementsRef.current.size).toBe(0)
  })

  // ESCSUITE-313 fix round: a timeline with no transition on it asks for none
  // on the playback path — the incoming-side hold is decided off once per run.
  it('looks for no transition during playback when no clip carries one', async () => {
    const { deps, seek, play } = twoClipsOfOneSource()
    seek(1)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    const lookups = vi.spyOn(transitions, 'getActiveTransition')

    try {
      play()
      await settle(FRAME_MS * 6)

      expect(drawnTimes(deps).length).toBeGreaterThan(3)
      expect(lookups).not.toHaveBeenCalled()
    } finally {
      lookups.mockRestore()
    }
  })

  it('holds a crossfade\'s incoming side once, not once a frame', async () => {
    addClip('a', 0, 2)
    store().updateClip('a', { transition: { type: 'fade', duration: 0.5 } })
    store().addClipToTimeline(
      { id: 'b', sourceVideoId: video.id, name: 'b', startTime: 5, endTime: 7, duration: 2 },
      store().project.timeline.clips.find((c) => c.id === 'a')!.trackId,
      2
    )
    const { deps, seek, play } = harness()
    seek(1.4)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)

    play()
    // Ten-odd frames inside the fade (1.5-2 s).
    await settle(400)

    const second = secondElement(deps)!
    expect(drawnTimes(deps).filter((t) => t >= 1.5 && t < 2).length).toBeGreaterThan(5)
    expect(second.pause).toHaveBeenCalledTimes(1)
  })

  it('repaints a paused frame once when a second element decodes its first frame (ESCSUITE-264)', async () => {
    const { deps, seek } = twoClipsOfOneSource()
    // The second element is made by the first scrub, and has no frame yet.
    doubles.media.script({ video: { readyState: 0, silent: true, stallSeek: true } })
    seek(1)
    renderHook(() => usePreviewRenderLoop(deps))
    await settle(1000)
    doubles.media.script({ video: { readyState: 4, silent: false, stallSeek: false } })
    const second = secondElement(deps)!
    expect(second.readyState).toBe(0)
    vi.mocked(deps.drawFrame).mockClear()

    becomeReady(second)
    await settle(FRAME_MS)

    expect(drawnTimes(deps)).toEqual([1])
  })
})

describe('usePreviewRenderLoop and a sped clip (ESCSUITE-471)', () => {
  it('seeks a scrub to the source time the speed puts under the playhead', async () => {
    addClip('clip1', 0, 10)
    store().setClipSpeed('clip1', 2)
    const { deps, seek } = harness()
    const element = deps.videoElementsRef.current.get(video.id)!

    renderHook(() => usePreviewRenderLoop(deps))
    seek(1.5)
    await settle(FRAME_MS)

    expect(element.currentTime).toBe(3)
  })

  it('plays the element at the speed, pitched with it, from the sped source time', async () => {
    addClip('clip1', 0, 10)
    store().setClipSpeed('clip1', 0.5)
    const { deps, play, seek } = harness()
    const element = deps.videoElementsRef.current.get(video.id)! as HTMLVideoElement & { preservesPitch?: boolean }

    renderHook(() => usePreviewRenderLoop(deps))
    seek(4)
    await settle(FRAME_MS)
    play()
    await settle(FRAME_MS)

    expect(element.playbackRate).toBe(0.5)
    expect(element.preservesPitch).toBe(false)
    expect(element.muted).toBe(false)
    expect(element.currentTime).toBeCloseTo(2, 1)
  })

  it('plays a clip faster than 2× silent', async () => {
    addClip('clip1', 0, 10)
    store().setClipSpeed('clip1', 4)
    const { deps, play } = harness()
    const element = deps.videoElementsRef.current.get(video.id)!

    renderHook(() => usePreviewRenderLoop(deps))
    play()
    await settle(FRAME_MS)

    expect(element.playbackRate).toBe(4)
    expect(element.muted).toBe(true)
  })
})
