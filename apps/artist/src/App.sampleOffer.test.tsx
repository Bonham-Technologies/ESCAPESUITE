// "Try a sample project" and the startup session question (ESCSUITE-618).
//
// `components/SampleProjectOffer.test.tsx` pins the library's half: the offer
// is hidden while `sessionDecisionPending` is true. What only the whole app can
// show is what App fills that flag from, and the window that makes it matter:
// on a cold load `listSessionStates()` has not come back yet, so the restore
// prompt is not up while the question is still open. A sample made in that
// window would be left in the library by the Restore that follows, its
// placement refused or written over, which is why App passes `!sessionRestored`
// (the flag the ESCAPECRAFT hand-off waits on, `App.takeHandoff.test.tsx`) and
// not `showSessionPrompt`.
//
// The session read is held open here on purpose: in practice it is one small
// get and wins, but nothing makes it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen } from '@testing-library/react'
import { store, resetStoreForTest } from './test/fixtures/projectStore'
import { renderApp } from './test/renderApp'
import { installCanvasDouble, uninstallCanvasDouble } from './test/doubles/canvas'
import { installMediaPlaybackStubs } from './test/doubles/media'
import { defaultUrlParams, sampleVideo, slotOf } from './test/appDoubles'
import { parseUrlParams } from './utils/integration'
import { listSessionStates } from './core/storage'
import type { SessionState } from './core/storage'

vi.mock('./core/storage', async () => (await import('./test/appDoubles')).storageDouble())
vi.mock('./core/projectManager', async () =>
  (await import('./test/appDoubles')).projectManagerDouble()
)
vi.mock('./utils/integration', async () => (await import('./test/appDoubles')).integrationDouble())
vi.mock('./core/videoProcessor', async () =>
  (await import('./test/appDoubles')).videoProcessorDouble()
)

installMediaPlaybackStubs()

const OFFER = 'Try a sample project'

/** Answer the session read whenever the test chooses to, not when it lands. */
let answerSessionRead: (session: SessionState | undefined) => void

const savedSession = (): SessionState => ({
  tabId: 'earlier-tab',
  project: { ...store().project, name: 'From Storage' },
  sourceVideos: [{ ...sampleVideo }],
  currentTime: 0,
  selectedClipId: null,
  zoom: 1,
  // Recent: a slot older than SESSION_SLOT_MAX_AGE_MS is pruned, not offered.
  timestamp: Date.now() - 60_000,
})

const answer = (session: SessionState | undefined) =>
  act(async () => {
    answerSessionRead(session)
    await Promise.resolve()
  })

beforeEach(() => {
  resetStoreForTest()
  // The fixture leaves one video in the library; the offer is about an empty one.
  store().resetProject()
  store().clearHistory()
  installCanvasDouble()
  vi.mocked(parseUrlParams).mockReturnValue(defaultUrlParams())
  vi.mocked(listSessionStates).mockImplementation(
    () =>
      new Promise((resolve) => {
        answerSessionRead = (session) => resolve(session ? [slotOf(session)] : [])
      })
  )
})

afterEach(() => {
  uninstallCanvasDouble()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('the sample offer and the startup session question', () => {
  it('is not offered while the session read is still in flight, before any prompt is up', async () => {
    await renderApp()

    expect(screen.queryByText('Resume Previous Session?')).toBeNull()
    expect(screen.getByText('No media uploaded yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: OFFER })).toBeNull()
  })

  it('is offered once the read finds nothing to restore', async () => {
    await renderApp()
    await answer(undefined)

    expect(await screen.findByRole('button', { name: OFFER })).toBeEnabled()
  })

  it('is not offered behind the restore prompt, and is once the user starts fresh', async () => {
    await renderApp()
    const session = savedSession()
    await answer(session)
    expect(await screen.findByText('Resume Previous Session?')).toBeVisible()
    expect(screen.queryByRole('button', { name: OFFER })).toBeNull()

    // The answer reads the offered slot again (ESCSUITE-289): unchanged.
    vi.mocked(listSessionStates).mockResolvedValue([slotOf(session)])
    await act(async () => {
      screen.getByText('Start Fresh').click()
      await Promise.resolve()
    })

    expect(await screen.findByRole('button', { name: OFFER })).toBeEnabled()
  })
})
