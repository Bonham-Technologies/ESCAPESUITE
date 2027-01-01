// The app bar, rendered from props alone.
//
// Two of the header's decisions are not props — whether there is a suite to go
// back to, and where the editor lives — so `@escapesuite/shared/config` is
// doubled here the same way the App suite doubles it, and everything else is
// this component's own rendering.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppHeader } from './AppHeader'
import { useRecorderStore } from '../../store/recorderStore'
import type { RecordingState } from '../../store/types'
import { CAPTURE_REFUSED, SCREEN_BLOCKED } from '../../utils/notices'
import { EDITOR_UNREACHABLE_REASON } from '../../utils/sendToEditor'
import styles from '../../App.module.css'

const { isStandaloneMode, isFileOrigin, editorUrlIsRelative } = vi.hoisted(() => ({
  isStandaloneMode: vi.fn(() => false),
  isFileOrigin: vi.fn(() => false),
  editorUrlIsRelative: vi.fn(() => false),
}))
vi.mock('@escapesuite/shared/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@escapesuite/shared/config')>()),
  isStandaloneMode,
  isFileOrigin,
  editorUrlIsRelative,
}))

let openSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  useRecorderStore.setState({ countdownValue: 0, takeMarks: [] })
  isStandaloneMode.mockReturnValue(false)
  isFileOrigin.mockReturnValue(false)
  editorUrlIsRelative.mockReturnValue(false)
  openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function renderHeader(state: RecordingState = 'idle', notice: string | null = null) {
  const onOpenHelp = vi.fn()
  const { container } = render(<AppHeader state={state} notice={notice} onOpenHelp={onOpenHelp} />)
  return { onOpenHelp, container }
}

describe('AppHeader branding', () => {
  it('links back to the suite when it is not the standalone build', () => {
    renderHeader()

    const link = screen.getByTitle('Back to ESCAPE Suite')
    expect(link).toHaveAttribute('href', '/')
    expect(link).toHaveClass(styles.dashboardLink)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ESCAPECRAFT')
  })

  it('drops the suite link in the standalone build', () => {
    isStandaloneMode.mockReturnValue(true)

    renderHeader()

    expect(screen.queryByTitle('Back to ESCAPE Suite')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ESCAPECRAFT')
  })
})

describe('AppHeader status region', () => {
  it('is a polite, atomic live region that says nothing while idle', () => {
    const { container } = renderHeader('idle')

    const region = container.querySelector(`.${styles.headerCenter}`) as HTMLElement
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveAttribute('aria-atomic', 'true')
    expect(region).toBeEmptyDOMElement()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('announces a running take with its blinking dot', () => {
    const { container } = renderHeader('recording')

    expect(screen.getByRole('status')).toHaveTextContent('Recording')
    expect(container.querySelector(`.${styles.recordingDot}`)).toHaveAttribute('aria-hidden', 'true')
  })

  it('announces a paused take', () => {
    renderHeader('paused')

    expect(screen.getByRole('status')).toHaveTextContent('Paused')
    expect(screen.getByRole('status')).toHaveClass(styles.pausedIndicator)
  })

  it('announces a save in progress', () => {
    renderHeader('saving')

    expect(screen.getByRole('status')).toHaveTextContent('Saving...')
  })

  it('says nothing while preparing', () => {
    renderHeader('preparing')

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('says nothing during a countdown that has no number to show yet', () => {
    useRecorderStore.setState({ countdownValue: 0 })
    renderHeader('countdown')

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it.each([3, 2, 1])('announces "Recording starts in %i" at that tick (ESCSUITE-231)', (n) => {
    useRecorderStore.setState({ countdownValue: n })
    renderHeader('countdown')

    expect(screen.getByRole('status')).toHaveTextContent(`Recording starts in ${n}`)
  })

  it('re-announces each tick through the one status span', () => {
    useRecorderStore.setState({ countdownValue: 3 })
    renderHeader('countdown')

    act(() => {
      useRecorderStore.getState().setCountdown(2)
    })

    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Recording starts in 2')
  })

  it('does not announce a stale number outside the countdown', () => {
    useRecorderStore.setState({ countdownValue: 3 })
    renderHeader('recording')

    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent(/^Recording$/)
  })

  it('hands over from the countdown phrase to the recording phrase without a second status span', () => {
    useRecorderStore.setState({ countdownValue: 1 })
    const onOpenHelp = vi.fn()
    const { rerender } = render(<AppHeader state="countdown" notice={null} onOpenHelp={onOpenHelp} />)
    expect(screen.getByRole('status')).toHaveTextContent('Recording starts in 1')

    useRecorderStore.setState({ countdownValue: 0 })
    rerender(<AppHeader state="recording" notice={null} onOpenHelp={onOpenHelp} />)

    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent(/^Recording$/)
  })
})

describe('AppHeader notices', () => {
  it('carries an error through the same live region the state uses', () => {
    const { container } = renderHeader('idle', 'The recording could not be saved.')

    const region = container.querySelector(`.${styles.headerCenter}`) as HTMLElement
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveTextContent('The recording could not be saved.')
  })

  it('leaves the region with exactly one role="status" when a take is running too', () => {
    renderHeader('recording', 'System audio was not shared.')

    // The notice is announced by the region's own aria-live rather than by a
    // second role="status": the promise this header makes is one status node.
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Recording')
    expect(screen.getByText('System audio was not shared.')).toBeTruthy()
  })

  it('says nothing when there is no notice', () => {
    const { container } = renderHeader('idle', null)

    expect(container.querySelector(`.${styles.headerCenter}`)).toBeEmptyDOMElement()
  })
})

// ESCSUITE-567: a mark is announced through the same region, after the state
// phrase, as the presenter's visible sign that it landed.
describe('AppHeader marks', () => {
  const region = (container: HTMLElement) => container.querySelector(`.${styles.headerCenter}`) as HTMLElement

  it('says the newest mark of a running take, with the one status span unchanged', () => {
    const { container } = renderHeader('recording')
    expect(region(container)).toHaveTextContent(/^Recording$/)

    act(() => { useRecorderStore.setState({ takeMarks: [1.2] }) })
    expect(region(container)).toHaveTextContent(/^RecordingMark 1 at 00:01$/)
    act(() => { useRecorderStore.setState({ takeMarks: [1.2, 14.9] }) })
    expect(region(container)).toHaveTextContent(/^RecordingMark 2 at 00:14$/)
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent(/^Recording$/)
  })

  it('keeps it in view while paused', () => {
    useRecorderStore.setState({ takeMarks: [3] })
    const { container } = renderHeader('paused')
    expect(region(container)).toHaveTextContent(/^PausedMark 1 at 00:03$/)
  })

  it('says nothing about a finished take’s marks once it is saving, or after', () => {
    useRecorderStore.setState({ takeMarks: [3] })
    for (const state of ['saving', 'idle', 'countdown', 'preparing'] as const) {
      const { container, unmount } = { ...renderHeader(state), unmount: () => document.body.replaceChildren() }
      expect(region(container)).not.toHaveTextContent(/Mark/)
      unmount()
    }
  })
})

describe('AppHeader buttons', () => {
  it('opens the help dialog through its caller', async () => {
    const user = userEvent.setup()
    const { onOpenHelp } = renderHeader()

    const help = screen.getByRole('button', { name: 'Help - Recording Tips' })
    expect(help).toHaveAttribute('title', 'Recording Tips')

    await user.click(help)

    expect(onOpenHelp).toHaveBeenCalledTimes(1)
  })

  it('opens the editor itself, in a named window it can come back to', async () => {
    const replace = vi.fn()
    openSpy.mockReturnValue({ location: { href: 'about:blank', replace } } as never)
    const user = userEvent.setup()
    renderHeader()

    const editor = screen.getByRole('button', { name: 'Open Editor in new window' })
    expect(editor).toHaveAttribute('title', 'Open Editor')

    await user.click(editor)

    // Asked for by name with no address, so an editor already there is not
    // navigated (ESCSUITE-700, `editorWindow.test.ts`).
    expect(openSpy).toHaveBeenCalledWith('', 'escapeartist')
    expect(replace).toHaveBeenCalledWith(new URL('/artist/', window.location.href).href)
  })
})

describe('AppHeader Open Editor under a file origin (ESCSUITE-221)', () => {
  it('is disabled with a visible reason it is described by, and opens nothing', async () => {
    isFileOrigin.mockReturnValue(true)
    const user = userEvent.setup()
    renderHeader()

    const editor = screen.getByRole('button', { name: 'Open Editor in new window' })
    expect(editor).toBeDisabled()
    expect(editor).toHaveAttribute('title', EDITOR_UNREACHABLE_REASON)
    expect(editor).toHaveAccessibleDescription(EDITOR_UNREACHABLE_REASON)
    expect(screen.getByText(EDITOR_UNREACHABLE_REASON)).toBeVisible()

    await user.click(editor)
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('is enabled, titled "Open Editor" and carries no reason on an http origin', () => {
    renderHeader()

    const editor = screen.getByRole('button', { name: 'Open Editor in new window' })
    expect(editor).toBeEnabled()
    expect(editor).toHaveAttribute('title', 'Open Editor')
    expect(editor).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByText(EDITOR_UNREACHABLE_REASON)).not.toBeInTheDocument()
  })
})

describe('AppHeader Open Editor in a standalone build over http (ESCSUITE-259)', () => {
  it('is disabled with the reason when the editor URL is relative', async () => {
    isStandaloneMode.mockReturnValue(true)
    editorUrlIsRelative.mockReturnValue(true)
    const user = userEvent.setup()
    renderHeader()

    const editor = screen.getByRole('button', { name: 'Open Editor in new window' })
    expect(editor).toBeDisabled()
    expect(editor).toHaveAccessibleDescription(EDITOR_UNREACHABLE_REASON)
    expect(screen.getByText(EDITOR_UNREACHABLE_REASON)).toBeVisible()
    await user.click(editor)
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('stays enabled when the build was given an absolute editor URL', () => {
    isStandaloneMode.mockReturnValue(true)
    renderHeader()

    expect(screen.getByRole('button', { name: 'Open Editor in new window' })).toBeEnabled()
  })

  it('stays enabled in a hosted build, whatever the editor URL', () => {
    editorUrlIsRelative.mockReturnValue(true)
    renderHeader()

    expect(screen.getByRole('button', { name: 'Open Editor in new window' })).toBeEnabled()
  })
})

describe('AppHeader notice guide (ESCSUITE-737)', () => {
  it('links the blocked-share notice to the guide', () => {
    const { container } = renderHeader('idle', SCREEN_BLOCKED)
    const link = screen.getByRole('link', { name: 'Guide: On a CIS-hardened browser' })
    expect(link).toHaveAttribute('href', '/docs/offline#on-a-cis-hardened-browser')
    expect(link).toHaveAttribute('target', '_blank')
    expect(container.querySelector('[aria-live="polite"]')).toContainElement(link)
  })

  it('names the offline docs file, with no link, in the offline file', () => {
    isStandaloneMode.mockReturnValue(true)
    renderHeader('idle', SCREEN_BLOCKED)
    expect(screen.getByText('Guide: On a CIS-hardened browser (in ESCAPESUITE-docs-<version>.html)')).toBeVisible()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('gives no other notice a guide', () => {
    renderHeader('idle', CAPTURE_REFUSED)
    expect(screen.queryByText(/^Guide:/)).toBeNull()
  })
})
