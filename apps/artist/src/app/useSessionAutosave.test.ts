// The debounced session autosave: when it writes, when it re-arms, and when
// it does nothing at all.
//
// This file uses the App suite's storage double plus vitest's fake timers,
// rather than real IndexedDB — what matters here is the timer arithmetic and
// the store subscription, and the double says precisely what was handed to
// `saveSessionState`. (`App.session.test.tsx` covers the other half, against
// real storage.)
//
// The playhead deliberately is not a dependency of the effect: it re-arms the
// debounce through a store subscription instead, so that playback does not
// re-render the editor every ~200 ms. The re-arm test below is what pins that.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
  useSessionAutosave,
  autosaveFailureNotice,
  AUTOSAVE_QUOTA_NOTICE,
  AUTOSAVE_GENERIC_NOTICE,
  type SessionAutosaveDeps,
} from './useSessionAutosave'
import { clearSessionState, saveSessionState, type SessionState } from '../core/storage'
import { getDB } from '@escapesuite/shared/storage'
import { useEditorStore } from '../store/projectStore'
import { resetStoreForTest, video } from '../test/fixtures/projectStore'
import { AUTO_SAVE_DELAY, AUTO_SAVE_MAX_DELAY } from './appConstants'
import { holdTabLock, tabLockName } from './sessionLock'
import { createFakeLocks, flushLocks, type FakeLocks } from '../test/doubles/locks'

vi.mock('../core/storage', async () => (await import('../test/appDoubles')).storageDouble())

let deps: SessionAutosaveDeps

const mountAutosave = (overrides: Partial<SessionAutosaveDeps> = {}) => {
  deps = { ...deps, ...overrides }
  return renderHook((props: SessionAutosaveDeps = deps) => useSessionAutosave(props), {
    initialProps: deps,
  })
}

/** Move the playhead without rendering anything — the way playback does. */
const movePlayhead = (time: number) => useEditorStore.getState().setCurrentTime(time)

beforeEach(() => {
  resetStoreForTest()
  vi.useFakeTimers()
  const state = useEditorStore.getState()
  deps = {
    sessionRestored: true,
    suppressRestore: false,
    tabId: 'this-tab',
    project: state.project,
    sourceVideos: state.sourceVideos,
    selectedClipId: state.selectedClipId,
    zoom: state.zoom,
    showNotification: vi.fn(),
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('useSessionAutosave', () => {
  it('writes the session once the debounce elapses', () => {
    mountAutosave()

    vi.advanceTimersByTime(AUTO_SAVE_DELAY)

    expect(saveSessionState).toHaveBeenCalledTimes(1)
    expect(saveSessionState).toHaveBeenCalledWith({
      tabId: 'this-tab',
      project: deps.project,
      sourceVideos: deps.sourceVideos,
      currentTime: 0,
      selectedClipId: null,
      zoom: 1,
      editor: { inPoint: null, outPoint: null, markers: [] },
      timestamp: expect.any(Number),
    })
  })

  it('writes nothing before the debounce elapses', () => {
    mountAutosave()

    vi.advanceTimersByTime(AUTO_SAVE_DELAY - 1)

    expect(saveSessionState).not.toHaveBeenCalled()
  })

  it('reads the payload at fire time, not at arm time', () => {
    mountAutosave()

    movePlayhead(5)
    vi.advanceTimersByTime(AUTO_SAVE_DELAY)

    expect(saveSessionState).toHaveBeenCalledWith(expect.objectContaining({ currentTime: 5 }))
  })

  it('re-arms on a playhead move, through the store subscription', () => {
    mountAutosave()

    vi.advanceTimersByTime(AUTO_SAVE_DELAY - 500)
    movePlayhead(1)
    vi.advanceTimersByTime(AUTO_SAVE_DELAY - 500)
    // The first timer would have fired by now; the move pushed it out.
    expect(saveSessionState).not.toHaveBeenCalled()

    vi.advanceTimersByTime(500)
    expect(saveSessionState).toHaveBeenCalledTimes(1)
  })

  it('is off until the startup session question has been settled', () => {
    mountAutosave({ sessionRestored: false })

    vi.advanceTimersByTime(AUTO_SAVE_DELAY * 2)
    movePlayhead(3)
    vi.advanceTimersByTime(AUTO_SAVE_DELAY * 2)

    expect(saveSessionState).not.toHaveBeenCalled()
  })

  it('is off entirely when the host drives its own state', () => {
    mountAutosave({ suppressRestore: true })

    vi.advanceTimersByTime(AUTO_SAVE_DELAY * 2)

    expect(saveSessionState).not.toHaveBeenCalled()
  })

  it('re-arms when an edit changes one of its dependencies', () => {
    const { rerender } = mountAutosave()

    vi.advanceTimersByTime(AUTO_SAVE_DELAY - 500)
    rerender({ ...deps, zoom: 2 })
    vi.advanceTimersByTime(AUTO_SAVE_DELAY - 500)
    expect(saveSessionState).not.toHaveBeenCalled()

    vi.advanceTimersByTime(500)
    expect(saveSessionState).toHaveBeenCalledTimes(1)
  })

  it('drops the pending write and stops listening on unmount', () => {
    const { unmount } = mountAutosave()
    vi.advanceTimersByTime(AUTO_SAVE_DELAY - 1)

    unmount()

    vi.advanceTimersByTime(AUTO_SAVE_DELAY)
    expect(saveSessionState).not.toHaveBeenCalled()

    // And the subscription is gone with it: a later move arms nothing.
    movePlayhead(9)
    vi.advanceTimersByTime(AUTO_SAVE_DELAY * 2)
    expect(saveSessionState).not.toHaveBeenCalled()
  })

  it('logs a rejected write rather than leaving it unhandled', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(saveSessionState).mockRejectedValueOnce(new Error('quota exceeded'))
    mountAutosave()

    vi.advanceTimersByTime(AUTO_SAVE_DELAY)
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(expect.any(Error)))

    consoleError.mockRestore()
  })

  it('raises nothing when the write resolves', () => {
    mountAutosave()

    vi.advanceTimersByTime(AUTO_SAVE_DELAY)

    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  it('reports a rejected write through the editor notice, once', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('disk full')
    // Three separate `...Once` rejections, not a persistent `mockRejectedValue`
    // — the latter would replace the double's base implementation for every
    // later test in this file, not just the three ticks this one drives.
    vi.mocked(saveSessionState)
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error)
    mountAutosave()

    // Three ticks, all failing. `advanceTimersByTimeAsync` — unlike the sync
    // `advanceTimersByTime` the other tests use — flushes the promise chain
    // after each timer fires, so the latch set inside this tick's `.catch`
    // has actually run before the next tick is armed.
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    movePlayhead(1)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    movePlayhead(2)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    expect(saveSessionState).toHaveBeenCalledTimes(3)
    expect(deps.showNotification).toHaveBeenCalledTimes(1)
    expect(deps.showNotification).toHaveBeenCalledWith(AUTOSAVE_GENERIC_NOTICE, 'error')
    // The detail is still logged on every failure, latch or no latch.
    expect(consoleError).toHaveBeenCalledTimes(3)

    consoleError.mockRestore()
  })

  it('reports a later failure again once a write in between has succeeded', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('disk full')
    mountAutosave()

    vi.mocked(saveSessionState).mockRejectedValueOnce(error)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    expect(deps.showNotification).toHaveBeenCalledTimes(1)

    // This tick succeeds (the double's default), clearing the latch.
    movePlayhead(1)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    expect(saveSessionState).toHaveBeenCalledTimes(2)

    vi.mocked(saveSessionState).mockRejectedValueOnce(error)
    movePlayhead(2)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    expect(deps.showNotification).toHaveBeenCalledTimes(2)

    consoleError.mockRestore()
  })

  it('shows the quota sentence for a bare QuotaExceededError', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(saveSessionState).mockRejectedValueOnce(
      new DOMException('full', 'QuotaExceededError')
    )
    mountAutosave()

    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    expect(deps.showNotification).toHaveBeenCalledWith(AUTOSAVE_QUOTA_NOTICE, 'error')

    consoleError.mockRestore()
  })

  it('shows the generic sentence for a rejection that is not a quota error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(saveSessionState).mockRejectedValueOnce(new Error('disk full'))
    mountAutosave()

    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    expect(deps.showNotification).toHaveBeenCalledWith(AUTOSAVE_GENERIC_NOTICE, 'error')

    consoleError.mockRestore()
  })
})

/**
 * A real refusal (ESCSUITE-414): the error `getDB` rejects with when the
 * browser will not open the database. `../core/storage` is a double here, so
 * nothing in this file has opened it and the open really is attempted.
 */
async function refusedOpen(): Promise<unknown> {
  const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  })
  try {
    return await getDB().catch((error: unknown) => error)
  } finally {
    open.mockRestore()
  }
}

// ESCSUITE-414: storage the browser will not open fails every tick, and the
// media library's notice already says why.
describe('storage the browser will not open', () => {
  it('is logged once and raises no toast, however many ticks fail', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const refused = await refusedOpen()
    vi.mocked(saveSessionState)
      .mockRejectedValueOnce(refused)
      .mockRejectedValueOnce(refused)
      .mockRejectedValueOnce(refused)
    mountAutosave()

    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    movePlayhead(1)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    movePlayhead(2)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    expect(saveSessionState).toHaveBeenCalledTimes(3)
    expect(deps.showNotification).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledTimes(1)
    expect(consoleError.mock.calls[0][1]).toBe(refused)

    // A clear that is refused too adds nothing.
    vi.mocked(clearSessionState).mockRejectedValueOnce(refused)
    mountAutosave().result.current.clearSession()
    await vi.advanceTimersByTimeAsync(0)
    expect(clearSessionState).toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledTimes(1)

    consoleError.mockRestore()
  })
})

describe('autosaveFailureNotice', () => {
  it('reads the quota sentence from a bare DOMException', () => {
    expect(autosaveFailureNotice(new DOMException('full', 'QuotaExceededError'))).toBe(
      AUTOSAVE_QUOTA_NOTICE
    )
  })

  it('reads the quota sentence through a wrapped cause (ESCSUITE-210 shape)', () => {
    // The shape `core/permissions.ts`'s ESCAPECRAFT counterpart actually
    // produces is `new Error('…', { cause })`, but the lib this project
    // targets (ES2020, unlike ESCAPECRAFT's ES2022) has no typed `cause`
    // option on `Error` itself — the real wrapper only ever reaches
    // `autosaveFailureNotice` as `unknown` regardless, so a plain object of
    // the same shape exercises the same `error.cause ?? error` read.
    const quotaError = new DOMException('full', 'QuotaExceededError')
    expect(autosaveFailureNotice({ cause: quotaError })).toBe(AUTOSAVE_QUOTA_NOTICE)
  })

  it('falls back to the generic sentence for a wrapped cause that is not a quota error', () => {
    const otherError = new DOMException('nope', 'UnknownError')
    expect(autosaveFailureNotice({ cause: otherError })).toBe(AUTOSAVE_GENERIC_NOTICE)
  })

  it('falls back to the generic sentence for a plain Error with no cause', () => {
    expect(autosaveFailureNotice(new Error('disk full'))).toBe(AUTOSAVE_GENERIC_NOTICE)
  })

  it('falls back to the generic sentence for a rejection that is not an object at all', () => {
    // Nothing today rejects `saveSessionState` with a bare value; this pins
    // that the optional chains hold if something ever does, rather than
    // turning a rejection into a crash.
    expect(autosaveFailureNotice(undefined)).toBe(AUTOSAVE_GENERIC_NOTICE)
  })
})

describe('the editor block re-arms the debounce (ESCSUITE-245)', () => {
  it.each([
    ['an in point', () => useEditorStore.getState().setInPoint(1)],
    ['an out point', () => useEditorStore.getState().setOutPoint(2)],
    ['a marker', () => useEditorStore.getState().addMarker(3)],
  ])('writes the session after %s changes, without a render', (_label, change) => {
    mountAutosave()
    vi.advanceTimersByTime(AUTO_SAVE_DELAY - 1)
    change()
    vi.advanceTimersByTime(AUTO_SAVE_DELAY - 1)
    expect(saveSessionState).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(saveSessionState).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveSessionState).mock.calls[0][0].editor).toBeDefined()
  })
})


// ESCSUITE-274: every tab writes its own slot, `session:<tabId>`, and holds
// `escapeartist-tab:<tabId>` for its lifetime so the startup check of a later
// tab can tell its slot is a live tab's work and not a session to resume.
// jsdom has no `navigator.locks`, so these install the double for themselves.
describe('one slot per tab (ESCSUITE-274)', () => {
  let fake: FakeLocks

  beforeEach(() => {
    fake = createFakeLocks()
    Object.defineProperty(navigator, 'locks', { value: fake.locks, configurable: true })
  })

  afterEach(() => {
    delete (navigator as { locks?: LockManager }).locks
  })

  it('writes its own slot while another tab is alive and writing its own', async () => {
    holdTabLock('other-tab', fake.locks)
    await flushLocks()
    mountAutosave()

    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    expect(saveSessionState).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveSessionState).mock.calls[0][0].tabId).toBe('this-tab')
  })

  it('holds this tab\'s lock while mounted, and lets it go on unmount', async () => {
    const { unmount } = mountAutosave()
    await flushLocks()
    expect(fake.log).toEqual(['acquire'])
    expect(fake.isHeld(tabLockName('this-tab'))).toBe(true)

    unmount()
    await flushLocks()

    expect(fake.isHeld(tabLockName('this-tab'))).toBe(false)
  })

  it('moves its lock and its writes to a new id when the tab is given one', async () => {
    // The startup check renews the id of a duplicated tab (useSessionRestore).
    const { rerender } = mountAutosave()
    await flushLocks()

    rerender({ ...deps, tabId: 'renewed-tab' })
    await flushLocks()
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    expect(fake.isHeld(tabLockName('this-tab'))).toBe(false)
    expect(fake.isHeld(tabLockName('renewed-tab'))).toBe(true)
    expect(vi.mocked(saveSessionState).mock.lastCall?.[0].tabId).toBe('renewed-tab')
  })

  it('does not hold a lock at all when the host drives its own state', async () => {
    // A host-driven editor writes no slot, so it has no slot to vouch for.
    mountAutosave({ suppressRestore: true })
    await flushLocks()

    expect(fake.log).toEqual([])
  })
})

describe('clearSession (ESCSUITE-274)', () => {
  it('clears this tab\'s slot and no other', () => {
    const { result } = mountAutosave()

    result.current.clearSession()

    expect(clearSessionState).toHaveBeenCalledTimes(1)
    expect(clearSessionState).toHaveBeenCalledWith('this-tab')
  })

  it('clears nothing when the host drives its own state', () => {
    // ESCAPEARTIST neither offers nor writes the saved session under
    // ?suppressRestore=1, and emptying a slot is a write.
    const { result } = mountAutosave({ suppressRestore: true })

    result.current.clearSession()

    expect(clearSessionState).not.toHaveBeenCalled()
  })

  it('logs a clear that fails rather than leaving it unhandled', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('blocked')
    vi.mocked(clearSessionState).mockRejectedValueOnce(error)
    const { result } = mountAutosave()

    result.current.clearSession()

    await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith('Failed to clear the session:', error))
    consoleError.mockRestore()
  })

  it('keeps one identity across renders that change nothing it reads', () => {
    const { result, rerender } = mountAutosave()
    const first = result.current.clearSession

    rerender({ ...deps, zoom: 2 })

    expect(result.current.clearSession).toBe(first)
  })
})

describe('an empty project never overwrites the slot (ESCSUITE-227)', () => {
  it('skips the write while the project has no sources and no clips', () => {
    useEditorStore.getState().resetProject()
    mountAutosave({ sourceVideos: useEditorStore.getState().sourceVideos })

    vi.advanceTimersByTime(AUTO_SAVE_DELAY * 2)

    expect(saveSessionState).not.toHaveBeenCalled()
  })

  it('writes as soon as the project holds something again', () => {
    useEditorStore.getState().resetProject()
    const { rerender } = mountAutosave({ sourceVideos: useEditorStore.getState().sourceVideos })
    vi.advanceTimersByTime(AUTO_SAVE_DELAY)

    useEditorStore.getState().addSourceVideo(video)
    rerender({ ...deps, sourceVideos: useEditorStore.getState().sourceVideos })
    vi.advanceTimersByTime(AUTO_SAVE_DELAY)

    expect(saveSessionState).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveSessionState).mock.calls[0][0].sourceVideos).toEqual([video])
  })
  // ESCSUITE-307: only a storage clear that leaves nothing empties the slot.
  // Deleting every clip while its sources stay is not one — their bytes are
  // still stored, so the snapshot holding them is still written, and the slot
  // is never cleared.
  it('keeps writing, and never clears the slot, when every clip is deleted but the sources stay', () => {
    const trackId = useEditorStore.getState().project.timeline.tracks[0].id
    useEditorStore.getState().addClipToTimeline(
      { id: 'clip1', sourceVideoId: video.id, name: 'clip1', startTime: 0, endTime: 2, duration: 2 },
      trackId,
      0
    )
    const { rerender } = mountAutosave({ project: useEditorStore.getState().project })

    useEditorStore.getState().removeClipFromTimeline('clip1')
    rerender({ ...deps, project: useEditorStore.getState().project })
    vi.advanceTimersByTime(AUTO_SAVE_DELAY * 2)

    expect(clearSessionState).not.toHaveBeenCalled()
    expect(saveSessionState).toHaveBeenCalledTimes(1)
    const written = vi.mocked(saveSessionState).mock.calls[0][0]
    expect(written.project.timeline.clips).toEqual([])
    expect(written.sourceVideos.map((v) => v.id)).toEqual([video.id])
  })
})

// ESCSUITE-697: playback re-arms the debounce on every tick, so an edit made
// before or during it used to wait until playback stopped.
describe('an edit is saved within AUTO_SAVE_MAX_DELAY (ESCSUITE-697)', () => {
  const TICK = 200

  /** Play for `ms`: the playhead moves every tick. `onTick` gets the time played so far. */
  const play = async (ms: number, onTick?: (elapsed: number) => void) => {
    for (let elapsed = 0; elapsed < ms; elapsed += TICK) {
      onTick?.(elapsed)
      movePlayhead(useEditorStore.getState().currentTime + TICK / 1000)
      await vi.advanceTimersByTimeAsync(TICK)
    }
  }

  const addMarker = (time: number) => useEditorStore.getState().addMarker(time)
  const markerTimesOf = (session: SessionState) => session.editor!.markers.map((m) => m.time)
  const saves = () => vi.mocked(saveSessionState).mock.calls.map(([session]) => session)
  /** When each save happened, in ms after `start`. */
  const savedAt = (start: number) => saves().map((session) => session.timestamp - start)

  /** Mounted, with what the editor opened with already saved. */
  const mountSaved = async () => {
    const view = mountAutosave()
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    expect(saveSessionState).toHaveBeenCalledTimes(1)
    vi.mocked(saveSessionState).mockClear()
    return view
  }

  /** Hold the next write open until the test lets it finish. */
  const holdNextWrite = () => {
    let finish!: () => void
    vi.mocked(saveSessionState).mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
    return {
      resolve: async () => {
        finish()
        await vi.advanceTimersByTimeAsync(0)
      },
    }
  }

  it('saves a marker 10 s after it was added, once, while a minute plays', async () => {
    await mountSaved()
    const start = Date.now()
    addMarker(3)

    await play(60_000)

    expect(savedAt(start)).toEqual([AUTO_SAVE_MAX_DELAY])
    expect(markerTimesOf(saves()[0])).toEqual([3])

    // The playhead's own save, once it settles.
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY * 5)
    expect(saveSessionState).toHaveBeenCalledTimes(2)
    expect(saves()[1].currentTime).toBeCloseTo(60)
  })

  it('counts the bound across the re-run a project edit causes', async () => {
    const { rerender } = await mountSaved()
    const start = Date.now()

    await play(30_000, (elapsed) => {
      if (elapsed !== 4_000) return
      useEditorStore.getState().addTextOverlayClip({ text: 'Title' })
      rerender({ ...deps, project: useEditorStore.getState().project })
    })

    expect(savedAt(start)).toEqual([4_000 + AUTO_SAVE_MAX_DELAY])
    expect(saves()[0].project).toBe(useEditorStore.getState().project)
    expect(saves()[0].project.timeline.clips).toHaveLength(1)
  })

  it('does not let selection or zoom restart the bound', async () => {
    const { rerender } = await mountSaved()
    const start = Date.now()
    addMarker(3)

    await play(20_000, (elapsed) => {
      if (elapsed % 1_000 === 0) rerender({ ...deps, zoom: 1 + elapsed / 1_000 })
    })

    expect(savedAt(start)).toEqual([AUTO_SAVE_MAX_DELAY])
  })

  it('saves nothing while the playhead only moves, then once', async () => {
    await mountSaved()

    await play(60_000)
    expect(saveSessionState).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY * 5)
    expect(saveSessionState).toHaveBeenCalledTimes(1)
  })

  it('saves what the editor opened with, though playback started before the first save', async () => {
    mountAutosave()
    const start = Date.now()

    await play(30_000)

    expect(savedAt(start)).toEqual([AUTO_SAVE_MAX_DELAY])
  })

  it('saves every 10 s while edits keep coming, not on every tick', async () => {
    await mountSaved()
    const start = Date.now()

    await play(60_000, (elapsed) => {
      if (elapsed % 1_000 === 0) addMarker(elapsed / 1_000)
    })

    expect(savedAt(start)).toEqual([10_000, 20_000, 30_000, 40_000, 50_000, 60_000])
    expect(markerTimesOf(saves()[5])).toHaveLength(60)
  })

  it('still saves a brief edit 2 s after it, with nothing playing', async () => {
    await mountSaved()
    const start = Date.now()
    addMarker(3)

    await vi.advanceTimersByTimeAsync(60_000)

    expect(savedAt(start)).toEqual([AUTO_SAVE_DELAY])
    expect(markerTimesOf(saves()[0])).toEqual([3])
  })

  it('saves an edit made just before the tab is hidden, within the bound', async () => {
    await mountSaved()
    const start = Date.now()
    addMarker(3)
    await play(5_000)

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    // A hidden tab draws no frames, so nothing moves the playhead or re-arms.
    await vi.advanceTimersByTimeAsync(60_000)
    visibility.mockRestore()

    expect(saveSessionState).toHaveBeenCalledTimes(1)
    expect(savedAt(start)[0]).toBeLessThanOrEqual(AUTO_SAVE_MAX_DELAY)
    expect(markerTimesOf(saves()[0])).toEqual([3])
  })

  it('starts no second write while one is outstanding, and then saves the latest edit', async () => {
    await mountSaved()
    const slow = holdNextWrite()
    addMarker(1)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    // Two more edits, far past the bound, while the first write is still out.
    addMarker(2)
    await play(15_000)
    addMarker(3)
    await play(15_000)
    expect(saves().map(markerTimesOf)).toEqual([[1]])

    await slow.resolve()
    expect(saves().map(markerTimesOf)).toEqual([[1], [1, 2, 3]])
    const { project, markers } = useEditorStore.getState()
    expect(saves()[1].project).toBe(project)
    expect(saves()[1].editor!.markers).toBe(markers)
  })

  it('leaves an edit made during a write to its own debounce when the write settles first', async () => {
    await mountSaved()
    const slow = holdNextWrite()
    addMarker(1)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    addMarker(2)
    await slow.resolve()
    expect(saveSessionState).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    expect(saves().map(markerTimesOf)).toEqual([[1], [1, 2]])
  })

  it('retries a rejected write 10 s later while playback goes on, and says so once', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountSaved()
    vi.mocked(saveSessionState)
      .mockRejectedValueOnce(new Error('disk full'))
      .mockRejectedValueOnce(new Error('disk full'))
    const start = Date.now()
    addMarker(3)

    await play(60_000)

    expect(savedAt(start)).toEqual([10_000, 20_000, 30_000])
    expect(markerTimesOf(saves()[2])).toEqual([3])
    expect(deps.showNotification).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })

  it('does not write the old project back when New Project lands during a write', async () => {
    const { result, rerender } = await mountSaved()
    const slow = holdNextWrite()
    addMarker(1)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    // A save of the old project comes due while the write is out.
    addMarker(2)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    useEditorStore.getState().resetProject()
    result.current.clearSession()
    const { project, sourceVideos } = useEditorStore.getState()
    rerender({ ...deps, project, sourceVideos })
    await slow.resolve()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(clearSessionState).toHaveBeenCalledTimes(1)
    expect(saveSessionState).toHaveBeenCalledTimes(1)

    // And the new project's own work is saved as ever.
    useEditorStore.getState().addSourceVideo(video)
    rerender({ ...deps, project, sourceVideos: useEditorStore.getState().sourceVideos })
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    expect(saveSessionState).toHaveBeenCalledTimes(2)
    expect(saves()[1].project).toBe(project)
    expect(markerTimesOf(saves()[1])).toEqual([])
  })

  it('bounds an undo that brings back work whose slot was cleared', async () => {
    const { result } = await mountSaved()
    const start = Date.now()
    // The state is the very one last saved, but its slot is gone.
    result.current.clearSession()

    await play(30_000)

    expect(savedAt(start)).toEqual([AUTO_SAVE_MAX_DELAY])
  })

  it('drops a save that is due when the editor unmounts', async () => {
    const { unmount } = await mountSaved()
    const slow = holdNextWrite()
    addMarker(1)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    addMarker(2)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    unmount()
    await slow.resolve()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(saveSessionState).toHaveBeenCalledTimes(1)
  })

  it('writes a save that is due into the slot of the id the tab has by then', async () => {
    const { rerender } = await mountSaved()
    const slow = holdNextWrite()
    addMarker(1)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)
    addMarker(2)
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DELAY)

    rerender({ ...deps, tabId: 'renewed-tab' })
    await slow.resolve()

    expect(saves().map((session) => session.tabId)).toEqual(['this-tab', 'renewed-tab'])
  })
})
