// The startup session question: what the editor finds in storage, and the two
// answers to it.
//
// Session storage is the App suite's recording double; every store write is a
// plain `vi.fn()`, so each test names the writes an answer actually made.
//
// `sessionRestored` is the flag the autosave gates on, so every case asserts
// where it ends up — including the suppressed one, which settles the question
// without ever looking in storage.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import {
  SESSION_KEPT_NOTICE,
  SESSION_NEWER_NOTICE,
  SESSION_REMOVED_NOTICE,
  useSessionRestore,
  type SessionRestoreDeps,
} from './useSessionRestore'
import { holdTabLock, offerLockName } from './sessionLock'
import { TAB_ID_KEY } from './tabId'
import { __resetDeclinedSlotsForTests } from './declinedSlots'
import {
  clearSessionState,
  getThumbnail,
  getVideo,
  listSessionStates,
  revokeSourceThumbnails,
  saveSessionState,
  type SessionSlot,
  type SessionState,
} from '../core/storage'
import { useEditorStore } from '../store/projectStore'
import { resetStoreForTest, store } from '../test/fixtures/projectStore'
import { sampleVideo, slotOf } from '../test/appDoubles'
import { lastObjectUrl } from '../test/objectUrls'
import { createFakeLocks, flushLocks, type FakeLocks } from '../test/doubles/locks'

vi.mock('../core/storage', async () => (await import('../test/appDoubles')).storageDouble())
// The tab locks (ESCSUITE-274) are the real module: jsdom has no Web Locks, so
// unless a case installs the double every other tab counts as gone — a lone
// tab, which is what every case before ESCSUITE-227 assumed.

/** This tab's id, seeded the way a tab that has run before has one. */
const THIS_TAB = 'this-tab'

let deps: SessionRestoreDeps

/** The row `getVideo` hands back for a source whose bytes are still stored. */
const storedRow = (id: string) => ({ blob: new Blob(['bytes']), metadata: { ...sampleVideo, id } })

const savedSession = (overrides: Partial<SessionState> = {}): SessionState => ({
  tabId: 'earlier-tab',
  project: { ...useEditorStore.getState().project, name: 'From Storage' },
  sourceVideos: [{ ...sampleVideo }],
  currentTime: 7,
  selectedClipId: 'clip-1',
  zoom: 2,
  // Recent: a slot older than SESSION_SLOT_MAX_AGE_MS is pruned, not offered.
  timestamp: Date.now() - 60_000,
  ...overrides,
})

const mountRestore = (overrides: Partial<SessionRestoreDeps> = {}) => {
  deps = { ...deps, ...overrides }
  return renderHook(() => useSessionRestore(deps))
}

beforeEach(() => {
  resetStoreForTest()
  // resetStoreForTest() drives the REAL store's resetProject(), which calls
  // the same (mocked) revokeSourceThumbnails this file asserts on — clear
  // that setup call so a test's own assertion only sees what it did itself.
  vi.mocked(revokeSourceThumbnails).mockClear()
  vi.mocked(listSessionStates).mockResolvedValue([])
  vi.mocked(getThumbnail).mockResolvedValue(undefined)
  // Every source a session names still has its bytes in storage — the case
  // every restore before ESCSUITE-307 assumed. A case about a source whose row
  // is gone scripts that itself.
  vi.mocked(getVideo).mockImplementation(async (id) => storedRow(id))
  sessionStorage.clear()
  sessionStorage.setItem(TAB_ID_KEY, THIS_TAB)
  deps = {
    suppressRestore: false,
    tabKey: null,
    setProject: vi.fn(),
    addSourceVideo: vi.fn(),
    seekTo: vi.fn(),
    setSelectedClipId: vi.fn(),
    setZoom: vi.fn(),
    clearHistory: vi.fn(),
    showNotification: vi.fn(),
  }
})

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  sessionStorage.clear()
  // The declined list's same-document fallback (ESCSUITE-306) is module state:
  // the throwing-sessionStorage case fills it, and it must not reach the next.
  __resetDeclinedSlotsForTests()
})

describe('the startup session check', () => {
  it('settles the question without looking when the host suppresses it', async () => {
    const fake = createFakeLocks()
    Object.defineProperty(navigator, 'locks', { value: fake.locks, configurable: true })
    try {
      const { result } = mountRestore({ suppressRestore: true })

      await waitFor(() => expect(result.current.sessionRestored).toBe(true))
      expect(listSessionStates).not.toHaveBeenCalled()
      expect(result.current.showSessionPrompt).toBe(false)
      // Nor asks after any tab's lock, its own included (fix round 1, MINOR-2).
      expect(fake.log).toEqual([])
    } finally {
      delete (navigator as { locks?: LockManager }).locks
    }
  })

  it('leaves the question open while the storage read is still in flight', async () => {
    // The flag is false from the first render, before the read comes back —
    // not only once a prompt is on screen. `App` hands `!sessionRestored` to
    // `useHostIntegration` precisely for this window: `showSessionPrompt` is
    // still false here, and a handed-over take placed now would be replaced by
    // the Restore the user has not even been offered yet.
    let answer: (slots: SessionSlot[]) => void = () => {}
    vi.mocked(listSessionStates).mockImplementation(
      () => new Promise((resolve) => { answer = resolve })
    )

    const { result } = mountRestore()

    expect(result.current.sessionRestored).toBe(false)
    expect(result.current.showSessionPrompt).toBe(false)

    // The read starts once this tab's own lock probe (ESCSUITE-274) has
    // answered; the question is still open while it is out.
    await waitFor(() => expect(listSessionStates).toHaveBeenCalledTimes(1))
    expect(result.current.sessionRestored).toBe(false)

    await act(async () => {
      answer([])
      await Promise.resolve()
    })

    expect(result.current.sessionRestored).toBe(true)
  })

  it('offers a session that has media in it', async () => {
    const session = savedSession()
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])

    const { result } = mountRestore()

    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))
    expect(result.current.pendingSession).toBe(session)
    // Still unanswered: the autosave stays off until the user decides.
    expect(result.current.sessionRestored).toBe(false)
  })

  it('does not offer a session with no sources and no clips', async () => {
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(savedSession({ sourceVideos: [] }))])

    const { result } = mountRestore()

    await waitFor(() => expect(result.current.sessionRestored).toBe(true))
    expect(result.current.showSessionPrompt).toBe(false)
    expect(result.current.pendingSession).toBeNull()
  })

  it('settles the question when storage holds nothing', async () => {
    const { result } = mountRestore()

    await waitFor(() => expect(result.current.sessionRestored).toBe(true))
    expect(result.current.showSessionPrompt).toBe(false)
  })

  it('settles the question when the lookup fails, and says why', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(listSessionStates).mockRejectedValue(new Error('no database'))

    const { result } = mountRestore()

    await waitFor(() => expect(result.current.sessionRestored).toBe(true))
    expect(consoleError).toHaveBeenCalledWith('Failed to check session:', expect.any(Error))
  })

  it('only looks once — an answered question is not asked again', async () => {
    const { result, rerender } = mountRestore()
    await waitFor(() => expect(result.current.sessionRestored).toBe(true))

    rerender()

    expect(listSessionStates).toHaveBeenCalledTimes(1)
  })

  it('only looks once under StrictMode, which runs the effect twice', async () => {
    // A second probe of this tab's own lock would find the first one's
    // momentary hold and call this tab a duplicate of itself (ESCSUITE-227,
    // ESCSUITE-274).
    const fake = createFakeLocks()
    Object.defineProperty(navigator, 'locks', { value: fake.locks, configurable: true })
    try {
      const { result } = renderHook(() => useSessionRestore(deps), { wrapper: StrictMode })

      await waitFor(() => expect(result.current.sessionRestored).toBe(true))
      expect(fake.log).toEqual(['probe'])
      expect(listSessionStates).toHaveBeenCalledTimes(1)
      expect(result.current.tabId).toBe(THIS_TAB)
    } finally {
      delete (navigator as { locks?: LockManager }).locks
    }
  })
})

// ESCSUITE-274: every tab keeps its own slot and holds `escapeartist-tab:<id>`
// for its lifetime. The prompt offers the newest slot whose tab is gone — a tab
// that closed or crashed — and never one whose tab is still alive.
describe('one slot per tab (ESCSUITE-274)', () => {
  let fake: FakeLocks

  beforeEach(() => {
    fake = createFakeLocks()
    Object.defineProperty(navigator, 'locks', { value: fake.locks, configurable: true })
  })

  afterEach(() => {
    delete (navigator as { locks?: LockManager }).locks
  })

  /** Another tab, still open: it holds its own tab lock. */
  const aliveTab = async (tabId: string) => {
    holdTabLock(tabId, fake.locks)
    await flushLocks()
  }

  it('keeps this tab\'s id across a reload, and offers its own slot back', async () => {
    sessionStorage.setItem(TAB_ID_KEY, 'reloaded-tab')
    const mine = savedSession({ tabId: 'reloaded-tab' })
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(mine, 'reloaded-tab')])

    const { result } = mountRestore()

    expect(result.current.tabId).toBe('reloaded-tab')
    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))
    expect(result.current.pendingSession).toBe(mine)
  })

  it('gives a new tab an id of its own', async () => {
    sessionStorage.clear()

    const { result } = mountRestore()

    await waitFor(() => expect(result.current.sessionRestored).toBe(true))
    expect(result.current.tabId).toMatch(/^[0-9a-f-]{36}$/)
    expect(sessionStorage.getItem(TAB_ID_KEY)).toBe(result.current.tabId)
  })

  it('asks whether its own id is alive elsewhere as the effect runs, before any storage read', async () => {
    // Synchronously, so the probe is queued ahead of this tab's own hold on
    // the lock — the autosave's effect, after this one.
    const { result } = mountRestore()

    expect(fake.log).toEqual(['probe'])
    expect(listSessionStates).not.toHaveBeenCalled()
    await waitFor(() => expect(result.current.sessionRestored).toBe(true))
    expect(listSessionStates).toHaveBeenCalledTimes(1)
  })

  it('a tab opened with a live tab\'s id — a duplicated tab — takes a new id and is not offered that tab\'s session', async () => {
    // Duplicating a tab copies its sessionStorage, id and all.
    sessionStorage.setItem(TAB_ID_KEY, 'original')
    await aliveTab('original')
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(savedSession({ tabId: 'original' }), 'original')])

    const { result } = mountRestore()

    await waitFor(() => expect(result.current.sessionRestored).toBe(true))
    expect(result.current.tabId).not.toBe('original')
    expect(sessionStorage.getItem(TAB_ID_KEY)).toBe(result.current.tabId)
    expect(result.current.showSessionPrompt).toBe(false)
    expect(clearSessionState).not.toHaveBeenCalled()
  })

  it('offers a closed tab\'s session while a live tab has saved a newer one', async () => {
    const closed = savedSession({ tabId: 'tab-a', project: { ...savedSession().project, name: 'Tab A' } })
    const live = savedSession({ tabId: 'tab-b', timestamp: Date.now() - 1_000 })
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(closed, 'tab-a'), slotOf(live, 'tab-b')])
    await aliveTab('tab-b')

    const { result } = mountRestore()

    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))
    expect(result.current.pendingSession).toBe(closed)
    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  it('offers nothing and throws nothing away when the only slot belongs to a live tab', async () => {
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(savedSession({ tabId: 'tab-b' }), 'tab-b')])
    await aliveTab('tab-b')

    const { result } = mountRestore()

    await waitFor(() => expect(result.current.sessionRestored).toBe(true))
    expect(result.current.showSessionPrompt).toBe(false)
    expect(clearSessionState).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  // Fix round 1 (MAJOR-1): after a browser crash the browser restores every
  // tab with its sessionStorage, and the tabs start together — before any has
  // its lock back, so each finds every other's slot free. Each must be offered
  // its own, not whichever slot is newest.
  it('two tabs restored together after a browser crash are each offered their own slot', async () => {
    const sessionA = savedSession({ tabId: 'tab-a', timestamp: Date.now() - 1_000 })
    const sessionB = savedSession({ tabId: 'tab-b', timestamp: Date.now() - 60_000 })
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(sessionA, 'tab-a'), slotOf(sessionB, 'tab-b')])

    sessionStorage.setItem(TAB_ID_KEY, 'tab-b')
    const tabB = mountRestore()
    await waitFor(() => expect(tabB.result.current.showSessionPrompt).toBe(true))
    sessionStorage.setItem(TAB_ID_KEY, 'tab-a')
    const tabA = mountRestore()
    await waitFor(() => expect(tabA.result.current.showSessionPrompt).toBe(true))

    expect(tabB.result.current.pendingSession).toBe(sessionB)
    expect(tabA.result.current.pendingSession).toBe(sessionA)

    // Restoring its own slot is no adoption: nothing is rewritten or deleted.
    await act(async () => {
      await tabB.result.current.handleRestoreSession(sessionB)
    })
    expect(saveSessionState).not.toHaveBeenCalled()
    expect(clearSessionState).not.toHaveBeenCalled()
  })

  it('restoring another tab\'s slot adopts it: rewritten under this tab\'s id, the old row deleted', async () => {
    const crashed = savedSession({ tabId: 'crashed' })
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(crashed, 'crashed')])
    const { result } = mountRestore()
    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

    await act(async () => {
      await result.current.handleRestoreSession(crashed)
    })

    await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalledWith('crashed'))
    expect(saveSessionState).toHaveBeenCalledWith({ ...crashed, tabId: THIS_TAB, timestamp: expect.any(Number) })
  })

  it('restoring this tab\'s own slot rewrites and deletes nothing', async () => {
    const mine = savedSession({ tabId: THIS_TAB })
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(mine, THIS_TAB)])
    const { result } = mountRestore()
    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

    await act(async () => {
      await result.current.handleRestoreSession(mine)
    })

    expect(deps.showNotification).toHaveBeenCalledWith('Session restored', 'success')
    expect(saveSessionState).not.toHaveBeenCalled()
    expect(clearSessionState).not.toHaveBeenCalled()
  })

  // ESCSUITE-306 changed this case: declining used to delete any slot it was
  // offered. Another tab's slot is now left (that tab may only be discarded).
  it('declining another tab\'s slot deletes nothing', async () => {
    const crashed = savedSession({ tabId: 'crashed' })
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(crashed, 'crashed')])
    const { result } = mountRestore()
    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

    act(() => result.current.handleDeclineSession())

    await vi.waitFor(() =>
      expect(JSON.parse(sessionStorage.getItem('escapeartist-declined-slots') ?? '[]')).toEqual([
        { tabId: 'crashed', timestamp: crashed.timestamp },
      ])
    )
    expect(clearSessionState).not.toHaveBeenCalled()
  })

  it('offers the row an older build shared between tabs, and deletes it when declined', async () => {
    const legacy: Partial<SessionState> = { ...savedSession() }
    delete legacy.tabId
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(legacy as SessionState, null)])
    const { result } = mountRestore()
    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

    act(() => result.current.handleDeclineSession())

    await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalledWith(null))
  })

  it('adopts the row an older build shared between tabs when it is restored', async () => {
    const legacy: Partial<SessionState> = { ...savedSession() }
    delete legacy.tabId
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(legacy as SessionState, null)])
    const { result } = mountRestore()
    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

    await act(async () => {
      await result.current.handleRestoreSession(legacy as SessionState)
    })

    await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalledWith(null))
    expect(saveSessionState).toHaveBeenCalledWith({ ...legacy, tabId: THIS_TAB, timestamp: expect.any(Number) })
  })

  // ESCSUITE-306: a free tab lock does not mean the tab is gone for good. Chrome's
  // Memory Saver (on by default) discards a background tab — its page, and so
  // its lock, is gone — but the tab stays in the strip with its sessionStorage,
  // id and all, and comes back for its own slot when it is clicked. Start Fresh
  // in another tab therefore deletes only this tab's own slot or the ownerless
  // legacy row; another tab's slot is left, and this tab does not offer it again.
  describe('Start Fresh on another tab\'s slot leaves it in storage (ESCSUITE-306)', () => {
    /** The `sessionStorage` key this tab's declined slots are kept under. */
    const DECLINED_KEY = 'escapeartist-declined-slots'
    const declinedHere = (): unknown => JSON.parse(sessionStorage.getItem(DECLINED_KEY) ?? 'null')

    it('deletes nothing, lets go of the offer and remembers the slot as declined', async () => {
      const discarded = savedSession({ tabId: 'discarded-a' })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(discarded, 'discarded-a')])
      const { result } = mountRestore()
      await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))
      await flushLocks()
      expect(fake.isHeld(offerLockName('discarded-a'))).toBe(true)

      act(() => result.current.handleDeclineSession())

      expect(result.current.showSessionPrompt).toBe(false)
      expect(result.current.sessionRestored).toBe(true)
      await vi.waitFor(() => expect(fake.isHeld(offerLockName('discarded-a'))).toBe(false))
      expect(clearSessionState).not.toHaveBeenCalled()
      expect(declinedHere()).toEqual([{ tabId: 'discarded-a', timestamp: discarded.timestamp }])
      expect(deps.showNotification).not.toHaveBeenCalled()
    })

    it('still deletes this tab\'s own slot — a reload — when it is declined', async () => {
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(savedSession({ tabId: THIS_TAB }), THIS_TAB)])
      const { result } = mountRestore()
      await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalledWith(THIS_TAB))
      expect(clearSessionState).toHaveBeenCalledTimes(1)
      expect(declinedHere()).toBeNull()
    })

    it('still deletes the row an older build shared between tabs when it is declined', async () => {
      const legacy: Partial<SessionState> = { ...savedSession() }
      delete legacy.tabId
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(legacy as SessionState, null)])
      const { result } = mountRestore()
      await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalledWith(null))
      expect(declinedHere()).toBeNull()
    })

    it('does not offer a declined slot to this tab again after a reload, and still offers another tab\'s', async () => {
      const discarded = savedSession({ tabId: 'discarded-a', timestamp: Date.now() - 1_000 })
      const closed = savedSession({ tabId: 'closed-b', timestamp: Date.now() - 60_000 })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(discarded, 'discarded-a'), slotOf(closed, 'closed-b')])
      const first = mountRestore()
      await waitFor(() => expect(first.result.current.showSessionPrompt).toBe(true))
      expect(first.result.current.pendingSession).toBe(discarded)
      act(() => first.result.current.handleDeclineSession())
      await vi.waitFor(() => expect(fake.isHeld(offerLockName('discarded-a'))).toBe(false))
      first.unmount()

      // A reload: the same tab, the same sessionStorage, both slots still there.
      const reloaded = mountRestore()

      await waitFor(() => expect(reloaded.result.current.showSessionPrompt).toBe(true))
      expect(reloaded.result.current.pendingSession).toBe(closed)
      expect(reloaded.result.current.tabId).toBe(THIS_TAB)
    })

    it('offers the slot again after a reload once its tab has saved newer work into it (fix round 1)', async () => {
      const declined = savedSession({ tabId: 'discarded-a', timestamp: Date.now() - 60_000 })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(declined, 'discarded-a')])
      const first = mountRestore()
      await waitFor(() => expect(first.result.current.showSessionPrompt).toBe(true))
      act(() => first.result.current.handleDeclineSession())
      await vi.waitFor(() => expect(fake.isHeld(offerLockName('discarded-a'))).toBe(false))
      first.unmount()

      // The discarded tab came back, saved newer work and was discarded again.
      const newer = savedSession({ tabId: 'discarded-a', timestamp: Date.now() - 1_000 })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(newer, 'discarded-a')])
      const reloaded = mountRestore()

      await waitFor(() => expect(reloaded.result.current.showSessionPrompt).toBe(true))
      expect(reloaded.result.current.pendingSession).toBe(newer)
    })

    it('a declined slot is still offered to another fresh tab, whose list does not name it', async () => {
      const discarded = savedSession({ tabId: 'discarded-a' })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(discarded, 'discarded-a')])
      const first = mountRestore()
      await waitFor(() => expect(first.result.current.showSessionPrompt).toBe(true))
      act(() => first.result.current.handleDeclineSession())
      await vi.waitFor(() => expect(fake.isHeld(offerLockName('discarded-a'))).toBe(false))
      first.unmount()

      // Another tab: its own (empty) sessionStorage and its own id.
      sessionStorage.clear()
      sessionStorage.setItem(TAB_ID_KEY, 'another-fresh-tab')
      const other = mountRestore()

      await waitFor(() => expect(other.result.current.showSessionPrompt).toBe(true))
      expect(other.result.current.pendingSession).toBe(discarded)
    })

    it('completes the decline when sessionStorage throws, and skips the slot for the rest of this document', async () => {
      const discarded = savedSession({ tabId: 'discarded-no-storage' })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(discarded, 'discarded-no-storage')])
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('sandboxed', 'SecurityError')
      })
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('sandboxed', 'SecurityError')
      })
      const first = mountRestore()
      await waitFor(() => expect(first.result.current.showSessionPrompt).toBe(true))

      act(() => first.result.current.handleDeclineSession())

      expect(first.result.current.showSessionPrompt).toBe(false)
      expect(first.result.current.sessionRestored).toBe(true)
      await vi.waitFor(() => expect(fake.isHeld(offerLockName('discarded-no-storage'))).toBe(false))
      expect(clearSessionState).not.toHaveBeenCalled()
      first.unmount()

      const again = mountRestore()
      await waitFor(() => expect(again.result.current.sessionRestored).toBe(true))
      expect(again.result.current.showSessionPrompt).toBe(false)
    })
  })

  // ESCSUITE-283: the tab a departed tab's slot is offered to holds that
  // slot's offer lock (`escapeartist-offer:<id>`) until it answers, so two fresh
  // tabs opened together after a crash are not both offered — and do not both
  // adopt — the same session. Fix round 1: the departed tab's liveness lock is
  // never held by another tab, so that tab coming back is offered its own slot,
  // and an answer to the stale offer leaves the returned tab's slot alone.
  describe('a departed tab\'s slot is claimed while it is on offer (ESCSUITE-283)', () => {
    const crashedEarly = () => savedSession({ tabId: 'crashed-early', timestamp: Date.now() - 60_000 })
    const crashedLate = () => savedSession({ tabId: 'crashed-late', timestamp: Date.now() - 1_000 })

    /** Mount a tab under `tabId` — a fresh tab, or a departed tab coming back. */
    const mountTab = (tabId: string) => {
      sessionStorage.setItem(TAB_ID_KEY, tabId)
      return mountRestore()
    }

    it('two fresh tabs opened one after the other: the second is offered the next slot, not the first one\'s', async () => {
      const early = crashedEarly()
      const late = crashedLate()
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(early, 'crashed-early'), slotOf(late, 'crashed-late')])

      const first = mountTab('fresh-1')
      await waitFor(() => expect(first.result.current.showSessionPrompt).toBe(true))
      const second = mountTab('fresh-2')
      await waitFor(() => expect(second.result.current.showSessionPrompt).toBe(true))

      expect(first.result.current.pendingSession).toBe(late)
      expect(second.result.current.pendingSession).toBe(early)
      expect(fake.isHeld(offerLockName('crashed-late'))).toBe(true)
      expect(fake.isHeld(offerLockName('crashed-early'))).toBe(true)
    })

    it('two fresh tabs opened in the same tick: exactly one is offered the one slot', async () => {
      // Both mounts before either startup check has run a single step. This
      // pins the outcome (exactly one prompt), not the offer claim: the two
      // tabs' simultaneous probes of the departed tab's lock collide in the
      // locks double — as they would in a browser — so the second skips the
      // slot before it ever asks for the offer, and this case stays green with
      // the claim removed. The claim itself is pinned by the sequential case
      // above and by sessionSlots.test.ts / sessionLock.test.ts.
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(crashedLate(), 'crashed-late')])

      const tabs = [mountTab('fresh-1'), mountTab('fresh-2')]
      await Promise.all(tabs.map((tab) => waitFor(() => expect(tab.result.current.sessionRestored || tab.result.current.showSessionPrompt).toBe(true))))

      expect(tabs.filter((tab) => tab.result.current.showSessionPrompt)).toHaveLength(1)
      expect(tabs.filter((tab) => tab.result.current.sessionRestored)).toHaveLength(1)
      expect(clearSessionState).not.toHaveBeenCalled()
    })

    it('a departed tab coming back while its slot is on offer elsewhere keeps its id and is offered its own slot', async () => {
      // Tab A reloads after a renderer crash (or is restored lazily by the
      // browser) while a fresh tab's prompt is offering A's slot.
      const sessionA = savedSession({ tabId: 'tab-a' })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(sessionA, 'tab-a')])
      const fresh = mountTab('fresh-b')
      await waitFor(() => expect(fresh.result.current.showSessionPrompt).toBe(true))

      const tabA = mountTab('tab-a')
      await waitFor(() => expect(tabA.result.current.showSessionPrompt).toBe(true))

      expect(tabA.result.current.tabId).toBe('tab-a')
      expect(sessionStorage.getItem(TAB_ID_KEY)).toBe('tab-a')
      expect(tabA.result.current.pendingSession).toBe(sessionA)
    })

    it('the stale offer\'s Start Fresh leaves the returned tab\'s slot alone, and lets go of the offer', async () => {
      const sessionA = savedSession({ tabId: 'tab-a' })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(sessionA, 'tab-a')])
      const fresh = mountTab('fresh-b')
      await waitFor(() => expect(fresh.result.current.showSessionPrompt).toBe(true))
      // Tab A is back and holds its own lock, as its autosave does.
      holdTabLock('tab-a', fake.locks)
      await flushLocks()

      act(() => fresh.result.current.handleDeclineSession())

      expect(fresh.result.current.showSessionPrompt).toBe(false)
      expect(fresh.result.current.sessionRestored).toBe(true)
      await vi.waitFor(() => expect(fake.isHeld(offerLockName('tab-a'))).toBe(false))
      expect(clearSessionState).not.toHaveBeenCalled()
    })

    it('the stale offer\'s Restore is refused the way a failed restore is: nothing adopted, the offer let go', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const sessionA = savedSession({ tabId: 'tab-a' })
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(sessionA, 'tab-a')])
      const fresh = mountTab('fresh-b')
      await waitFor(() => expect(fresh.result.current.showSessionPrompt).toBe(true))
      holdTabLock('tab-a', fake.locks)
      await flushLocks()

      await act(async () => {
        await fresh.result.current.handleRestoreSession(sessionA)
      })

      expect(deps.setProject).not.toHaveBeenCalled()
      expect(deps.addSourceVideo).not.toHaveBeenCalled()
      expect(deps.showNotification).toHaveBeenCalledWith('Failed to restore session', 'error')
      expect(fresh.result.current.showSessionPrompt).toBe(false)
      expect(fresh.result.current.sessionRestored).toBe(true)
      await flushLocks()
      expect(fake.isHeld(offerLockName('tab-a'))).toBe(false)
      expect(saveSessionState).not.toHaveBeenCalled()
      expect(clearSessionState).not.toHaveBeenCalled()
    })

    // ESCSUITE-306 changed these two cases: they declined a departed tab's
    // slot and waited on its delete, and that slot is no longer deleted. The
    // claim is still let go once the answer has settled.
    it('declining releases the claim, deleting nothing', async () => {
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(crashedLate(), 'crashed-late')])
      const { result } = mountTab('fresh-1')
      await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))
      await flushLocks()
      expect(fake.isHeld(offerLockName('crashed-late'))).toBe(true)

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() => expect(fake.isHeld(offerLockName('crashed-late'))).toBe(false))
      expect(clearSessionState).not.toHaveBeenCalled()
    })

    it('declining releases the claim even when the re-read of the slot fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(crashedLate(), 'crashed-late')])
      const { result } = mountTab('fresh-1')
      await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))
      vi.mocked(listSessionStates).mockRejectedValue(new Error('db closed'))

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() => expect(fake.isHeld(offerLockName('crashed-late'))).toBe(false))
      expect(clearSessionState).not.toHaveBeenCalled()
    })

    it('restoring releases the claim once the adoption has deleted the old row', async () => {
      let deleted: () => void = () => {}
      vi.mocked(clearSessionState).mockImplementationOnce(
        () => new Promise<void>((resolve) => { deleted = resolve })
      )
      const late = crashedLate()
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(late, 'crashed-late')])
      const { result } = mountTab('fresh-1')
      await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

      await act(async () => {
        await result.current.handleRestoreSession(late)
      })
      await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalledWith('crashed-late'))
      await flushLocks()
      expect(fake.isHeld(offerLockName('crashed-late'))).toBe(true)

      deleted()
      await flushLocks()
      expect(fake.isHeld(offerLockName('crashed-late'))).toBe(false)
    })

    it('a restore whose adoption fails keeps the claim, so no other tab adopts a second copy of the row still there', async () => {
      // LOW-1: the session landed here, but the old row is still in storage.
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(saveSessionState).mockRejectedValueOnce(new Error('quota'))
      const late = crashedLate()
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(late, 'crashed-late')])
      const { result } = mountTab('fresh-1')
      await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

      await act(async () => {
        await result.current.handleRestoreSession(late)
      })
      await vi.waitFor(() => expect(saveSessionState).toHaveBeenCalled())
      await flushLocks()

      expect(deps.showNotification).toHaveBeenCalledWith('Session restored', 'success')
      expect(clearSessionState).not.toHaveBeenCalled()
      expect(fake.isHeld(offerLockName('crashed-late'))).toBe(true)
      const next = mountTab('fresh-2')
      await waitFor(() => expect(next.result.current.sessionRestored).toBe(true))
      expect(next.result.current.showSessionPrompt).toBe(false)
    })

    it('a failed restore releases the claim and leaves the slot for the next tab', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(getThumbnail).mockRejectedValue(new Error('storage exploded'))
      const late = crashedLate()
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(late, 'crashed-late')])
      const first = mountTab('fresh-1')
      await waitFor(() => expect(first.result.current.showSessionPrompt).toBe(true))

      await act(async () => {
        await first.result.current.handleRestoreSession(late)
      })
      await flushLocks()

      expect(fake.isHeld(offerLockName('crashed-late'))).toBe(false)
      expect(clearSessionState).not.toHaveBeenCalled()
      const next = mountTab('fresh-2')
      await waitFor(() => expect(next.result.current.showSessionPrompt).toBe(true))
      expect(next.result.current.pendingSession).toBe(late)
    })
  })

  // ESCSUITE-289: the prompt is built from the slot as it was when it was
  // offered, and it can stay up indefinitely. The departed tab can come back,
  // save newer work into the same slot and close again — its lock free once
  // more, so ESCSUITE-283's owner probe says "gone" — or come back and start
  // fresh, deleting the slot. Both answers read the slot again first, and a
  // slot that changed or went is not deleted or adopted on the old prompt's say.
  describe('an answer reads the offered slot again first (ESCSUITE-289)', () => {
    const offeredAt = () => savedSession({ tabId: 'tab-a', timestamp: Date.now() - 60_000 })
    const savedLater = () =>
      savedSession({
        tabId: 'tab-a',
        timestamp: Date.now() - 1_000,
        project: { ...savedSession().project, name: 'Newer work' },
      })

    /** A fresh tab with tab A's slot on offer. */
    const offerTabA = async (session: SessionState) => {
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(session, 'tab-a')])
      sessionStorage.setItem(TAB_ID_KEY, 'fresh-b')
      const view = mountRestore()
      await waitFor(() => expect(view.result.current.showSessionPrompt).toBe(true))
      return view
    }

    /** Tab A comes back, saves newer work into its slot, and closes again. */
    const tabASavesAndCloses = async (newer: SessionState) => {
      const release = holdTabLock('tab-a', fake.locks)
      await flushLocks()
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(newer, 'tab-a')])
      release()
      await flushLocks()
    }

    /** Tab A comes back, starts fresh, and its slot is gone. */
    const tabARemovesItsSlot = () => {
      vi.mocked(listSessionStates).mockResolvedValue([])
    }

    it('Start Fresh leaves a slot saved again since the offer alone, says so, and lets go of the offer', async () => {
      const { result } = await offerTabA(offeredAt())
      await tabASavesAndCloses(savedLater())

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() =>
        expect(deps.showNotification).toHaveBeenCalledWith(SESSION_KEPT_NOTICE, 'info')
      )
      await flushLocks()
      expect(clearSessionState).not.toHaveBeenCalled()
      expect(fake.isHeld(offerLockName('tab-a'))).toBe(false)
      expect(result.current.showSessionPrompt).toBe(false)
      expect(result.current.sessionRestored).toBe(true)
    })

    it('Restore of a slot saved again since the offer adopts nothing and offers the newer save instead', async () => {
      const older = offeredAt()
      const newer = savedLater()
      const { result } = await offerTabA(older)
      await tabASavesAndCloses(newer)

      await act(async () => {
        await result.current.handleRestoreSession(older)
      })

      expect(deps.setProject).not.toHaveBeenCalled()
      expect(deps.addSourceVideo).not.toHaveBeenCalled()
      expect(saveSessionState).not.toHaveBeenCalled()
      expect(clearSessionState).not.toHaveBeenCalled()
      expect(deps.showNotification).toHaveBeenCalledWith(SESSION_NEWER_NOTICE, 'info')
      // The notice is under the prompt, so the prompt says it too (ESCSUITE-675).
      expect(result.current.sessionReoffered).toBe(true)
      expect(deps.showNotification).not.toHaveBeenCalledWith('Session restored', 'success')
      // The prompt stays up, rebuilt from the newer save, and the offer is
      // still this tab's: the slot is the same tab's, and that tab is gone.
      expect(result.current.showSessionPrompt).toBe(true)
      expect(result.current.sessionRestored).toBe(false)
      expect(result.current.pendingSession).toBe(newer)
      expect(fake.isHeld(offerLockName('tab-a'))).toBe(true)
    })

    it('restoring the re-offered save adopts that save, and lets go of the offer', async () => {
      const older = offeredAt()
      const newer = savedLater()
      const { result } = await offerTabA(older)
      await tabASavesAndCloses(newer)
      await act(async () => {
        await result.current.handleRestoreSession(older)
      })

      await act(async () => {
        await result.current.handleRestoreSession(newer)
      })

      expect(deps.setProject).toHaveBeenCalledTimes(1)
      expect(deps.setProject).toHaveBeenCalledWith(newer.project)
      expect(deps.showNotification).toHaveBeenCalledWith('Session restored', 'success')
      await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalledWith('tab-a'))
      expect(saveSessionState).toHaveBeenCalledWith({ ...newer, tabId: 'fresh-b', timestamp: expect.any(Number) })
      await flushLocks()
      expect(fake.isHeld(offerLockName('tab-a'))).toBe(false)
    })

    // ESCSUITE-306 changed this case: it used to delete the re-offered save.
    it('Start Fresh on the re-offered save leaves it, like any other tab\'s slot', async () => {
      const older = offeredAt()
      const { result } = await offerTabA(older)
      await tabASavesAndCloses(savedLater())
      await act(async () => {
        await result.current.handleRestoreSession(older)
      })

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() => expect(fake.isHeld(offerLockName('tab-a'))).toBe(false))
      expect(clearSessionState).not.toHaveBeenCalled()
    })

    it('a Restore that read thumbnails for the stale save frees them', async () => {
      vi.mocked(getThumbnail).mockResolvedValue(new Blob(['thumb'], { type: 'image/jpeg' }))
      const older = offeredAt()
      const { result } = await offerTabA(older)
      await tabASavesAndCloses(savedLater())

      await act(async () => {
        await result.current.handleRestoreSession(older)
      })

      expect(revokeSourceThumbnails).toHaveBeenCalledWith([
        { ...older.sourceVideos[0], thumbnailUrl: lastObjectUrl() },
      ])
    })

    it('Start Fresh on a slot removed since the offer deletes nothing, throws nothing, and says so', async () => {
      const { result } = await offerTabA(offeredAt())
      tabARemovesItsSlot()

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() =>
        expect(deps.showNotification).toHaveBeenCalledWith(SESSION_REMOVED_NOTICE, 'info')
      )
      await flushLocks()
      expect(clearSessionState).not.toHaveBeenCalled()
      expect(fake.isHeld(offerLockName('tab-a'))).toBe(false)
      expect(result.current.showSessionPrompt).toBe(false)
      expect(result.current.sessionRestored).toBe(true)
    })

    it('Restore of a slot removed since the offer adopts nothing, closes the prompt and says so', async () => {
      const older = offeredAt()
      const { result } = await offerTabA(older)
      tabARemovesItsSlot()

      await act(async () => {
        await result.current.handleRestoreSession(older)
      })

      expect(deps.setProject).not.toHaveBeenCalled()
      expect(saveSessionState).not.toHaveBeenCalled()
      expect(clearSessionState).not.toHaveBeenCalled()
      expect(deps.showNotification).toHaveBeenCalledWith(SESSION_REMOVED_NOTICE, 'info')
      expect(result.current.showSessionPrompt).toBe(false)
      expect(result.current.pendingSession).toBeNull()
      expect(result.current.sessionRestored).toBe(true)
      await flushLocks()
      expect(fake.isHeld(offerLockName('tab-a'))).toBe(false)
    })

    it('a Start Fresh whose re-read fails deletes nothing and still lets go of the offer', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { result } = await offerTabA(offeredAt())
      vi.mocked(listSessionStates).mockRejectedValue(new Error('db closed'))

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() => expect(fake.isHeld(offerLockName('tab-a'))).toBe(false))
      expect(clearSessionState).not.toHaveBeenCalled()
      expect(deps.showNotification).not.toHaveBeenCalled()
    })

    it('a Restore whose re-read fails is refused the way a failed read is, frees what it read, and the slot is left', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(getThumbnail).mockResolvedValue(new Blob(['thumb'], { type: 'image/jpeg' }))
      const older = offeredAt()
      const { result } = await offerTabA(older)
      vi.mocked(listSessionStates).mockRejectedValue(new Error('db closed'))

      await act(async () => {
        await result.current.handleRestoreSession(older)
      })

      expect(deps.setProject).not.toHaveBeenCalled()
      expect(deps.showNotification).toHaveBeenCalledWith('Failed to restore session', 'error')
      expect(revokeSourceThumbnails).toHaveBeenCalledWith([{ ...older.sourceVideos[0], thumbnailUrl: lastObjectUrl() }])
      expect(clearSessionState).not.toHaveBeenCalled()
      await flushLocks()
      expect(fake.isHeld(offerLockName('tab-a'))).toBe(false)
    })

    // ESCSUITE-306 changed this case: Start Fresh used to delete the slot.
    it('a slot unchanged since the offer is answered as before: Start Fresh leaves it and says nothing', async () => {
      const { result } = await offerTabA(offeredAt())

      act(() => result.current.handleDeclineSession())

      await vi.waitFor(() => expect(fake.isHeld(offerLockName('tab-a'))).toBe(false))
      expect(clearSessionState).not.toHaveBeenCalled()
      expect(deps.showNotification).not.toHaveBeenCalled()
    })

    it('a slot unchanged since the offer is answered as before: Restore adopts it', async () => {
      const older = offeredAt()
      const { result } = await offerTabA(older)

      await act(async () => {
        await result.current.handleRestoreSession(older)
      })

      expect(deps.setProject).toHaveBeenCalledWith(older.project)
      expect(deps.showNotification).toHaveBeenCalledWith('Session restored', 'success')
      await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalledWith('tab-a'))
    })
  })

  it('still offers a session when the browser rejects the lock requests', async () => {
    // A lock manager that rejects (SecurityError on an opaque origin) is
    // treated as no lock manager at all: a lone tab, which is offered its
    // session (ESCSUITE-227 fix round 1).
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rejecting = {
      request: () => Promise.reject(new DOMException('opaque origin', 'SecurityError')),
    } as unknown as LockManager
    Object.defineProperty(navigator, 'locks', { value: rejecting, configurable: true })
    const session = savedSession()
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])

    const { result } = mountRestore()

    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))
    expect(result.current.pendingSession).toBe(session)
    expect(result.current.tabId).toBe(THIS_TAB)
  })
})

describe('answering the prompt', () => {
  /** Mount with a session waiting, the way the prompt is reached in the app. */
  const mountWithPendingSession = async (session: SessionState, slotTabId: string | null = 'earlier-tab') => {
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session, slotTabId)])
    const view = mountRestore()
    await waitFor(() => expect(view.result.current.showSessionPrompt).toBe(true))
    return view
  }

  // ESCSUITE-244: the restore adds its sources through the same action an
  // import uses, which now records nothing; the history it ends with is empty
  // on the real store, whatever stood on it before.
  it('ends with an empty history on the real store, and the restored sources are not undoable (ESCSUITE-244)', async () => {
    const session = savedSession()
    store().setProjectResolution(1280, 720)
    expect(store().history.past).toHaveLength(1)
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])
    const view = mountRestore({
      setProject: (p) => store().setProject(p),
      addSourceVideo: (v) => store().addSourceVideo(v),
      clearHistory: () => store().clearHistory(),
    })
    await waitFor(() => expect(view.result.current.showSessionPrompt).toBe(true))

    await act(async () => {
      await view.result.current.handleRestoreSession(session)
    })

    expect(useEditorStore.getState().history).toEqual({ past: [], future: [] })
    expect(useEditorStore.getState().sourceVideos.map((v) => v.id)).toEqual([sampleVideo.id])
    act(() => { store().undo() })
    expect(useEditorStore.getState().sourceVideos.map((v) => v.id)).toEqual([sampleVideo.id])
  })

  it('restoring writes the whole session into the store and clears the history', async () => {
    const session = savedSession()
    const { result } = await mountWithPendingSession(session)

    // Rebuilding the thumbnail is an await away (ESCSUITE-96), so restoring
    // is no longer synchronous.
    await act(async () => {
      await result.current.handleRestoreSession(session)
    })

    expect(deps.setProject).toHaveBeenCalledWith(session.project)
    // getThumbnail resolves undefined by default, so the rebuilt source
    // carries no thumbnail — value-equal to the untouched fixture, which
    // never had the field either.
    expect(deps.addSourceVideo).toHaveBeenCalledWith(
      session.sourceVideos[0],
      0,
      session.sourceVideos
    )
    expect(deps.seekTo).toHaveBeenCalledWith(7)
    expect(deps.setSelectedClipId).toHaveBeenCalledWith('clip-1')
    expect(deps.setZoom).toHaveBeenCalledWith(2)
    expect(deps.clearHistory).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Session restored', 'success')

    expect(result.current.showSessionPrompt).toBe(false)
    expect(result.current.pendingSession).toBeNull()
    expect(result.current.sessionRestored).toBe(true)
    // The question is settled, so the effect must not go looking again: one
    // read for the startup check, and one for the answer's own look at the
    // offered slot (ESCSUITE-289).
    expect(listSessionStates).toHaveBeenCalledTimes(2)
  })

  it('rebuilds a source thumbnail from what is actually stored, not the dead handle the session carried', async () => {
    const staleVideo = { ...sampleVideo, thumbnailUrl: 'blob:stale' }
    const session = savedSession({ sourceVideos: [staleVideo] })
    const freshThumbnail = new Blob(['thumb'], { type: 'image/jpeg' })
    vi.mocked(getThumbnail).mockResolvedValue(freshThumbnail)
    const { result } = await mountWithPendingSession(session)

    await act(async () => {
      await result.current.handleRestoreSession(session)
    })

    expect(getThumbnail).toHaveBeenCalledWith(staleVideo.id)
    expect(deps.addSourceVideo).toHaveBeenCalledWith(
      expect.objectContaining({ id: staleVideo.id, thumbnailUrl: lastObjectUrl() }),
      0,
      expect.anything()
    )
  })

  // ESCSUITE-113: the library is not reliably empty when a restore lands —
  // the CRAFT handoff (`importTake`) adds a take's parts to it as soon as
  // they arrive, well before the placement that waits on this question
  // settling. A restore must not blanket-revoke "whatever is here": it would
  // kill the handoff's still-live thumbnails. Wired to the REAL store's
  // `addSourceVideo` (not the `vi.fn()` every other case in this file uses),
  // because the fix this pins lives there, not in this hook.
  it('restoring over a handoff-filled library leaves the handoff\'s thumbnails live and revokes only the id it actually replaces', async () => {
    const handoffOnly = { ...sampleVideo, id: 'handoff-only', thumbnailUrl: 'blob:handoff-only' }
    const handoffShared = { ...sampleVideo, id: 'shared', thumbnailUrl: 'blob:handoff-shared' }
    store().addSourceVideo(handoffOnly)
    store().addSourceVideo(handoffShared)
    const session = savedSession({ sourceVideos: [{ ...sampleVideo, id: 'shared' }] })
    vi.mocked(getThumbnail).mockResolvedValue(new Blob(['thumb'], { type: 'image/jpeg' }))
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])
    const { result } = mountRestore({ addSourceVideo: (v) => store().addSourceVideo(v) })
    await waitFor(() => expect(result.current.showSessionPrompt).toBe(true))

    await act(async () => {
      await result.current.handleRestoreSession(session)
    })

    // Never touched — no clip of this take is even in the session.
    expect(store().sourceVideos.find((v) => v.id === 'handoff-only')?.thumbnailUrl).toBe('blob:handoff-only')
    expect(revokeSourceThumbnails).not.toHaveBeenCalledWith([handoffOnly])
    // The shared id's stale (handoff) URL is what actually gets revoked —
    // by addSourceVideo's replace-in-place, not by this hook up front.
    expect(revokeSourceThumbnails).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'shared', thumbnailUrl: 'blob:handoff-shared' }),
    ])
    expect(store().sourceVideos.find((v) => v.id === 'shared')?.thumbnailUrl).toBe(lastObjectUrl())
  })

  it('restores with no thumbnail — not the dead handle — when nothing is stored for it', async () => {
    const staleVideo = { ...sampleVideo, thumbnailUrl: 'blob:stale' }
    const session = savedSession({ sourceVideos: [staleVideo] })
    vi.mocked(getThumbnail).mockResolvedValue(undefined)
    const { result } = await mountWithPendingSession(session)

    await act(async () => {
      await result.current.handleRestoreSession(session)
    })

    expect(deps.addSourceVideo).toHaveBeenCalledWith(
      expect.objectContaining({ id: staleVideo.id, thumbnailUrl: undefined }),
      0,
      expect.anything()
    )
  })

  it('rebuilds every source before writing the store once, not one card at a time', async () => {
    const videoA = { ...sampleVideo, id: 'videoA', thumbnailUrl: 'blob:stale-a' }
    const videoB = { ...sampleVideo, id: 'videoB', thumbnailUrl: 'blob:stale-b' }
    const session = savedSession({ sourceVideos: [videoA, videoB] })
    vi.mocked(getThumbnail).mockResolvedValue(new Blob(['thumb'], { type: 'image/jpeg' }))
    const { result } = await mountWithPendingSession(session)

    await act(async () => {
      await result.current.handleRestoreSession(session)
    })

    expect(deps.addSourceVideo).toHaveBeenCalledTimes(2)
    expect(getThumbnail).toHaveBeenCalledWith('videoA')
    expect(getThumbnail).toHaveBeenCalledWith('videoB')
    // Every rebuilt source is already resolved by the time the first write
    // happens — no intermediate render carries a dead handle.
    expect(vi.mocked(deps.setProject).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps.addSourceVideo).mock.invocationCallOrder[0]
    )
  })

  it('a decline that lands while the restore is still reading thumbnails wins — the restore must not commit after it', async () => {
    let releaseThumbnail: (thumbnail: Blob | undefined) => void = () => {}
    vi.mocked(getThumbnail).mockImplementation(
      () => new Promise((resolve) => { releaseThumbnail = resolve })
    )
    const session = savedSession()
    const { result } = await mountWithPendingSession(session)

    let restorePromise!: Promise<void>
    act(() => {
      restorePromise = result.current.handleRestoreSession(session)
    })
    // "Start Fresh" while the restore's reads are still in flight.
    act(() => result.current.handleDeclineSession())

    // The decline has settled: another tab's slot is remembered as declined
    // rather than deleted (ESCSUITE-306; this case used to wait on the delete).
    await vi.waitFor(() =>
      expect(JSON.parse(sessionStorage.getItem('escapeartist-declined-slots') ?? '[]')).toEqual([
        { tabId: 'earlier-tab', timestamp: session.timestamp },
      ])
    )
    expect(result.current.showSessionPrompt).toBe(false)
    expect(result.current.sessionRestored).toBe(true)

    // The restore's read finally comes back — it must find its answer
    // overruled rather than write over the decline that already ran.
    await act(async () => {
      releaseThumbnail(undefined)
      await restorePromise
    })

    expect(deps.setProject).not.toHaveBeenCalled()
    expect(deps.addSourceVideo).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
    // Nor adopt the slot the decline already answered.
    expect(saveSessionState).not.toHaveBeenCalled()
  })

  it('a second restore call while the first is still reading thumbnails is a no-op', async () => {
    vi.mocked(getThumbnail).mockResolvedValue(undefined)
    const session = savedSession()
    const { result } = await mountWithPendingSession(session)

    // Two clicks (or a click and a repeated Enter) before the first
    // resolves — each source must still be added exactly once.
    await act(async () => {
      await Promise.all([
        result.current.handleRestoreSession(session),
        result.current.handleRestoreSession(session),
      ])
    })

    expect(deps.addSourceVideo).toHaveBeenCalledTimes(1)
    expect(deps.showNotification).toHaveBeenCalledTimes(1)
  })

  it('a rejected thumbnail read fails the restore instead of leaving it stuck', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getThumbnail).mockRejectedValue(new Error('storage exploded'))
    const session = savedSession()
    const { result } = await mountWithPendingSession(session)

    await act(async () => {
      await result.current.handleRestoreSession(session)
    })

    expect(consoleError).toHaveBeenCalledWith('Failed to restore session:', expect.any(Error))
    expect(deps.setProject).not.toHaveBeenCalled()
    expect(deps.addSourceVideo).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Failed to restore session', 'error')
    expect(result.current.showSessionPrompt).toBe(false)
    expect(result.current.pendingSession).toBeNull()
    expect(result.current.sessionRestored).toBe(true)
    // This was not the user's answer — the saved session stays in storage so
    // a reload can offer it again, unlike a decline.
    expect(clearSessionState).not.toHaveBeenCalled()
    expect(saveSessionState).not.toHaveBeenCalled()

    consoleError.mockRestore()
  })

  it('a failed restore clears its attempt, so it does not permanently block a later one', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getThumbnail).mockRejectedValueOnce(new Error('storage exploded'))
    const session = savedSession()
    const { result } = await mountWithPendingSession(session)

    await act(async () => {
      await result.current.handleRestoreSession(session)
    })
    expect(deps.addSourceVideo).not.toHaveBeenCalled()

    // The saved session is still there to offer again; drive the same
    // handler a second time the way a reload's "Restore Session" would.
    vi.mocked(getThumbnail).mockResolvedValue(undefined)
    await act(async () => {
      await result.current.handleRestoreSession(session)
    })

    expect(deps.addSourceVideo).toHaveBeenCalledTimes(1)
    expect(deps.showNotification).toHaveBeenLastCalledWith('Session restored', 'success')

    consoleError.mockRestore()
  })

  it('a rejected read that lands after a decline logs but does not re-announce a failure over it', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    let rejectThumbnail: (error: Error) => void = () => {}
    vi.mocked(getThumbnail).mockImplementation(
      () => new Promise((_resolve, reject) => { rejectThumbnail = reject })
    )
    const session = savedSession()
    const { result } = await mountWithPendingSession(session)

    let restorePromise!: Promise<void>
    act(() => {
      restorePromise = result.current.handleRestoreSession(session)
    })
    // "Start Fresh" while the restore's read is still in flight — same as
    // the decline-wins-the-race case above, except this read is doomed.
    act(() => result.current.handleDeclineSession())

    await act(async () => {
      rejectThumbnail(new Error('storage exploded'))
      await restorePromise
    })

    // The decline already settled the question and answered nothing wrong;
    // the failed read arriving afterwards logs it and stops there — no
    // second notification fighting over state that already moved on.
    expect(consoleError).toHaveBeenCalledWith('Failed to restore session:', expect.any(Error))
    expect(deps.showNotification).not.toHaveBeenCalled()

    consoleError.mockRestore()
  })

  // ESCSUITE-306: these two decline this tab's own slot (a reload); another
  // tab's is no longer thrown away.
  it('declining throws the stored session away and writes nothing', async () => {
    const { result } = await mountWithPendingSession(savedSession({ tabId: THIS_TAB }), THIS_TAB)

    act(() => result.current.handleDeclineSession())

    await vi.waitFor(() => expect(clearSessionState).toHaveBeenCalled())
    expect(deps.setProject).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
    expect(result.current.showSessionPrompt).toBe(false)
    expect(result.current.pendingSession).toBeNull()
    expect(result.current.sessionRestored).toBe(true)
  })

  it('logs a throw-away that fails rather than leaving it unhandled', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(clearSessionState).mockRejectedValueOnce(new Error('blocked'))
    const { result } = await mountWithPendingSession(savedSession({ tabId: THIS_TAB }), THIS_TAB)

    act(() => result.current.handleDeclineSession())

    // The user's answer lands synchronously whatever storage does about it.
    expect(result.current.showSessionPrompt).toBe(false)
    expect(result.current.pendingSession).toBeNull()
    expect(result.current.sessionRestored).toBe(true)

    await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(expect.any(Error)))
    consoleError.mockRestore()
  })
})

describe('the editor block (ESCSUITE-245)', () => {
  const clip = (duration: number) => ({
    ...useEditorStore.getState().project.timeline,
    clips: [{ id: 'c1', timelinePosition: 0, duration }],
  })
  const sessionWithClip = (editor: unknown, duration = 10) =>
    savedSession({
      project: { ...useEditorStore.getState().project, timeline: clip(duration) as never },
      editor: editor as never,
    })
  const marker = (id: string, time: number) => ({ id, time, label: id, color: '#ffcc00' })

  const restore = async (session: SessionState) => {
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])
    const view = mountRestore()
    await waitFor(() => expect(view.result.current.showSessionPrompt).toBe(true))
    await act(async () => {
      await view.result.current.handleRestoreSession(session)
    })
  }

  it('applies the saved range and markers, sorted, with no undo entry', async () => {
    const undoableBefore = useEditorStore.getState().canUndo()
    await restore(sessionWithClip({ inPoint: 1, outPoint: 4, markers: [marker('b', 6), marker('a', 2)] }))

    const state = useEditorStore.getState()
    expect(state.inPoint).toBe(1)
    expect(state.outPoint).toBe(4)
    expect(state.markers).toEqual([marker('a', 2), marker('b', 6)])
    expect(state.canUndo()).toBe(undoableBefore)
  })

  it('clears a stale range and markers when the snapshot has no block', async () => {
    store().setInPoint(2)
    store().addMarker(3)
    await restore(savedSession())

    expect(useEditorStore.getState().inPoint).toBeNull()
    expect(useEditorStore.getState().outPoint).toBeNull()
    expect(useEditorStore.getState().markers).toEqual([])
  })

  it('drops a malformed block to defaults with one warning and still restores the rest', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await restore(sessionWithClip({ inPoint: 4, outPoint: 1, markers: [marker('a', 1)] }))

    expect(warn).toHaveBeenCalledTimes(1)
    expect(useEditorStore.getState().inPoint).toBeNull()
    expect(useEditorStore.getState().markers).toEqual([])
    expect(deps.setProject).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Session restored', 'success')
    warn.mockRestore()
  })

  it('clamps a range past the timeline and keeps a marker past the end', async () => {
    await restore(sessionWithClip({ inPoint: 2, outPoint: 99, markers: [marker('late', 50)] }, 8))

    expect(useEditorStore.getState().inPoint).toBe(2)
    expect(useEditorStore.getState().outPoint).toBe(8)
    expect(useEditorStore.getState().markers).toEqual([marker('late', 50)])
  })
})


// ESCSUITE-307: a saved session can outlive its sources' bytes — a storage
// clear in another tab, ESCAPECRAFT deleting a recording, or (before this
// ticket) a clear in this tab that the autosave never wrote over. A restore
// that added such a source put a tile in the library nothing could play,
// place or export. The row is read beside the thumbnail, and a source whose
// row is gone is left out with every clip that plays it.
describe('a source whose bytes are no longer in storage (ESCSUITE-307)', () => {
  const videoOne = { ...sampleVideo, id: 'video1' }
  const videoTwo = { ...sampleVideo, id: 'video2', name: 'two.mp4' }

  /**
   * A session naming both sources: clip-two (video2) at 0–4, clip-one (video1)
   * at 4–10, so leaving video1 out shortens the timeline from 10 to 4.
   */
  const twoSourceSession = (overrides: Partial<SessionState> = {}): SessionState => {
    const timeline = useEditorStore.getState().project.timeline
    const trackId = timeline.tracks[0].id
    const clipOn = (id: string, sourceVideoId: string, timelinePosition: number, duration: number) => ({
      id, sourceVideoId, trackId, name: id, startTime: 0, endTime: duration, duration, timelinePosition,
    })
    return savedSession({
      project: {
        ...useEditorStore.getState().project,
        timeline: {
          ...timeline,
          clips: [clipOn('clip-two', 'video2', 0, 4), clipOn('clip-one', 'video1', 4, 6)] as never,
          duration: 10,
        },
      },
      sourceVideos: [videoOne, videoTwo],
      selectedClipId: 'clip-two',
      editor: { inPoint: 1, outPoint: 9, markers: [] },
      ...overrides,
    })
  }

  /** Only these ids still have a row in storage. */
  const storedOnly = (...ids: string[]) =>
    vi.mocked(getVideo).mockImplementation(async (id) => (ids.includes(id) ? storedRow(id) : undefined))

  /** Restore `session` through the real store, from an empty library. */
  const restoreIntoStore = async (session: SessionState) => {
    store().removeSourceVideosPermanently(['video1'])
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])
    const view = mountRestore({
      setProject: (p) => store().setProject(p),
      addSourceVideo: (v) => store().addSourceVideo(v),
      seekTo: (t) => store().seekTo(t),
      setSelectedClipId: (id) => store().setSelectedClipId(id),
      clearHistory: () => store().clearHistory(),
    })
    await waitFor(() => expect(view.result.current.showSessionPrompt).toBe(true))
    await act(async () => {
      await view.result.current.handleRestoreSession(session)
    })
    return view
  }

  it('leaves out a source whose row is gone, with its clips, and says so once', async () => {
    storedOnly('video2')

    await restoreIntoStore(twoSourceSession())

    const state = useEditorStore.getState()
    expect(state.sourceVideos.map((v) => v.id)).toEqual(['video2'])
    expect(state.project.timeline.clips.map((c) => c.id)).toEqual(['clip-two'])
    // Recalculated from the clips that are left, not carried over from the save.
    expect(state.project.timeline.duration).toBe(4)
    // The selection named a clip that stayed, so it stays.
    expect(state.selectedClipId).toBe('clip-two')
    // The saved range is clamped to the timeline that was restored, not the saved one.
    expect(state.outPoint).toBe(4)
    expect(getVideo).toHaveBeenCalledWith('video1')
    expect(getVideo).toHaveBeenCalledWith('video2')
    // One notice, in place of "Session restored" — the toast is one slot.
    expect(deps.showNotification).toHaveBeenCalledTimes(1)
    expect(deps.showNotification).toHaveBeenCalledWith(
      '1 file in the saved session is no longer in storage and was left out',
      'info'
    )
  })

  it('restores everything, and says nothing more, when every row is still there', async () => {
    const session = twoSourceSession()
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])
    const view = mountRestore()
    await waitFor(() => expect(view.result.current.showSessionPrompt).toBe(true))

    await act(async () => {
      await view.result.current.handleRestoreSession(session)
    })

    // The saved project itself, not a copy with clips filtered out of it.
    expect(deps.setProject).toHaveBeenCalledWith(session.project)
    expect(vi.mocked(deps.setProject).mock.calls[0][0]).toBe(session.project)
    expect(vi.mocked(deps.addSourceVideo).mock.calls.map(([v]) => v.id)).toEqual(['video1', 'video2'])
    expect(deps.setSelectedClipId).toHaveBeenCalledWith('clip-two')
    expect(deps.showNotification).toHaveBeenCalledTimes(1)
    expect(deps.showNotification).toHaveBeenCalledWith('Session restored', 'success')
  })

  it('restores an empty project when every row is gone, and still says so', async () => {
    storedOnly()

    await restoreIntoStore(twoSourceSession({ selectedClipId: 'clip-one' }))

    const state = useEditorStore.getState()
    expect(state.sourceVideos).toEqual([])
    expect(state.project.timeline.clips).toEqual([])
    expect(state.project.timeline.duration).toBe(0)
    // The selected clip was left out with its source, so nothing is selected.
    expect(state.selectedClipId).toBeNull()
    expect(deps.showNotification).toHaveBeenCalledTimes(1)
    expect(deps.showNotification).toHaveBeenCalledWith(
      '2 files in the saved session are no longer in storage and were left out',
      'info'
    )
  })

  // Review round 1: a row read that REJECTS is not a missing row. It fails the
  // restore the way a rejected thumbnail read does — nothing written, the slot
  // left for a reload — rather than being read as "gone" and dropping a source
  // whose bytes may well still be there. And every thumbnail handle minted
  // before the failure is freed, including ones whose read lands after it.
  it('a row read that rejects fails the restore, keeps the slot, and frees every thumbnail it minted', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getVideo).mockImplementation(async (id) => {
      if (id === 'video2') throw new Error('storage exploded')
      return storedRow(id)
    })
    vi.mocked(getThumbnail).mockImplementation(async (id) => new Blob([`thumb-${id}`], { type: 'image/jpeg' }))
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL')
    const session = twoSourceSession()
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])
    const view = mountRestore()
    await waitFor(() => expect(view.result.current.showSessionPrompt).toBe(true))
    const mintedBefore = vi.mocked(URL.createObjectURL).mock.results.length

    await act(async () => {
      await view.result.current.handleRestoreSession(session)
    })

    expect(deps.setProject).not.toHaveBeenCalled()
    expect(deps.addSourceVideo).not.toHaveBeenCalled()
    expect(clearSessionState).not.toHaveBeenCalled()
    expect(saveSessionState).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Failed to restore session', 'error')
    expect(consoleError).toHaveBeenCalledWith('Failed to restore session:', expect.any(Error))
    expect(view.result.current.showSessionPrompt).toBe(false)
    expect(view.result.current.sessionRestored).toBe(true)
    // Both sources' thumbnails were read and minted; neither handle is left live.
    const minted = vi.mocked(URL.createObjectURL).mock.results.slice(mintedBefore).map((r) => r.value as string)
    expect(minted).toHaveLength(2)
    for (const url of minted) {
      expect(revokeObjectURL.mock.calls.filter(([u]) => u === url)).toHaveLength(1)
    }
    consoleError.mockRestore()
  })

  it('frees the thumbnail it read for a source it left out, and keeps the one it restored', async () => {
    storedOnly('video2')
    vi.mocked(getThumbnail).mockImplementation(async (id) => new Blob([`thumb-${id}`], { type: 'image/jpeg' }))
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL')

    await restoreIntoStore(twoSourceSession())

    const kept = useEditorStore.getState().sourceVideos.find((v) => v.id === 'video2')!
    expect(kept.thumbnailUrl).toMatch(/^blob:/)
    // The handle minted for video1 during the restore: the one freed with a
    // thumbnail on it (emptying the library first freed the seeded video1,
    // which had none).
    const leftOutUrl = vi.mocked(revokeSourceThumbnails).mock.calls
      .flatMap(([sources]) => sources)
      .find((v) => v.id === 'video1' && v.thumbnailUrl)?.thumbnailUrl
    expect(leftOutUrl).toMatch(/^blob:/)
    expect(leftOutUrl).not.toBe(kept.thumbnailUrl)
    expect(revokeObjectURL).toHaveBeenCalledWith(leftOutUrl)
    expect(revokeObjectURL).not.toHaveBeenCalledWith(kept.thumbnailUrl)
  })
})
