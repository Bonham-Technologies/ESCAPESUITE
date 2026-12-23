// The Recording Tips modal, driven by props only.
//
// The copy is static, so the tests pin the shape rather than every sentence:
// the accessible name the App suite queries, the four sections in order, and
// the three dismissal paths — backdrop yes, close button yes, a click inside
// the panel no.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setSingleKeyShortcuts, singleKeyShortcutsOn } from '@escapesuite/shared/utils'
import { HelpDialog } from './HelpDialog'
import { installGetClientRectsStub } from '../../test/doubles/browser'
import {
  installDocumentPictureInPicture,
  type DocumentPictureInPictureDouble,
} from '../../test/doubles/documentPictureInPicture'
import styles from '../../App.module.css'
import { readFileSync } from 'node:fs'
import { OFFLINE_DOCS_NOTE } from '@escapesuite/shared/config'
import { join } from 'node:path'

const { isStandaloneMode } = vi.hoisted(() => ({ isStandaloneMode: vi.fn(() => false) }))
vi.mock('@escapesuite/shared/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@escapesuite/shared/config')>()),
  isStandaloneMode,
}))

let restoreGetClientRects: () => void
let pip: DocumentPictureInPictureDouble | null = null

beforeEach(() => {
  isStandaloneMode.mockReturnValue(false)
  restoreGetClientRects = installGetClientRectsStub()
  pip = null
})

afterEach(() => {
  restoreGetClientRects()
  pip?.restore()
  document.body.innerHTML = ''
})

function renderDialog() {
  const onClose = vi.fn()
  const { container } = render(<HelpDialog onClose={onClose} />)
  return { onClose, container }
}

describe('HelpDialog framing', () => {
  it('is a modal dialog named by its own heading', () => {
    renderDialog()

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleName('Recording Tips')

    const title = document.getElementById('help-title') as HTMLElement
    expect(title.tagName).toBe('H2')
    expect(title).toHaveClass(styles.helpTitle)
  })

  it('covers what to capture, how, the modes and the formats — in that order', () => {
    renderDialog()

    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Choosing What to Record',
      'Best Practices',
      'Recording Modes',
      'Download Formats',
    ])
  })

  it('recommends whole-screen capture and names the six recording modes', () => {
    const { container } = renderDialog()

    expect(screen.getAllByText('Entire Screen')[0]).toBeInTheDocument()
    expect(container).toHaveTextContent('(Recommended)')
    expect(screen.getByText('Picture-in-Picture')).toBeInTheDocument()
    expect(screen.getByText('WebM')).toBeInTheDocument()
    expect(screen.getByText('MP4')).toBeInTheDocument()
  })

  it('repeats the keyboard shortcuts as keycaps', () => {
    const { container } = renderDialog()

    expect([...container.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual([
      'R',
      'P',
      'S',
      'Esc',
      // ESCSUITE-567: marking a moment while recording.
      'M',
    ])
  })
})

describe('HelpDialog single-key switch (ESCSUITE-663)', () => {
  afterEach(() => act(() => setSingleKeyShortcuts('escapecraft', true)))

  it('turns the letters off, and the tips stop naming them', () => {
    const { container } = renderDialog()
    act(() => screen.getByRole('switch', { name: 'Single-key shortcuts' }).click())
    expect(singleKeyShortcutsOn('escapecraft')).toBe(false)
    expect([...container.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Esc'])
    expect(screen.getByText(/Press the flag button while recording/)).toBeInTheDocument()
  })
})

// ESCSUITE-577: where a take's marks go, besides the first hand-off.
describe('HelpDialog on marks', () => {
  it('says the marks come with the recording from the library, and to a chosen folder', () => {
    const { container } = renderDialog()

    expect(container).toHaveTextContent(
      'Open the recording in the Editor, or add it to the timeline again from the Editor\'s library, and each mark is a marker on its timeline.',
    )
    expect(container).toHaveTextContent(
      'If you save recordings to a folder, a recording with marks also gets a text file there listing each mark\'s time (its name ending in _marks.txt).',
    )
  })
})

describe('HelpDialog dismissal', () => {
  it('closes when the backdrop is clicked', async () => {
    const user = userEvent.setup()
    const { onClose } = renderDialog()

    await user.click(screen.getByRole('dialog'))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('stays open when the click lands inside the panel', async () => {
    const user = userEvent.setup()
    const { onClose, container } = renderDialog()

    await user.click(container.querySelector(`.${styles.helpContent}`) as HTMLElement)
    await user.click(screen.getByRole('heading', { name: 'Recording Tips' }))

    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes from its own close button', async () => {
    const user = userEvent.setup()
    const { onClose } = renderDialog()

    const close = screen.getByRole('button', { name: 'Close help' })
    expect(close).toHaveAttribute('title', 'Close')

    await user.click(close)

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('HelpDialog keyboard and focus', () => {
  it('closes on Escape', () => {
    const { onClose } = renderDialog()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('moves focus into the dialog when it opens', () => {
    renderDialog()

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close help' }))
  })

  it('keeps Tab inside the dialog', () => {
    const { container } = renderDialog()

    const focusable = [
      ...container.querySelectorAll<HTMLElement>('button, [href], summary, [tabindex]:not([tabindex="-1"])'),
    ]
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    expect(focusable.length).toBeGreaterThan(1)
    // The network readout's last link closes the sheet's Tab order (ESCSUITE-529).
    expect(last).toHaveAccessibleName('Check for yourself')

    last.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(first)

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('returns focus to whatever opened it', () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const { unmount } = render(<HelpDialog onClose={vi.fn()} />)
    expect(document.activeElement).not.toBe(trigger)

    unmount()

    expect(document.activeElement).toBe(trigger)
  })

  it('gives its scrolling body keyboard access', () => {
    const { container } = renderDialog()

    // axe's `scrollable-region-focusable`: the tips are a scrolling region with
    // no controls of its own, so it has to be reachable by Tab to be scrollable
    // from the keyboard at all.
    expect(container.querySelector(`.${styles.helpBody}`)).toHaveAttribute('tabindex', '0')
  })
})

// ESCSUITE-369: a bug report can say which build it came from.
describe('HelpDialog version line', () => {
  it("shows this app's package.json version", () => {
    const { version } = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
    renderDialog()

    expect(screen.getByRole('dialog')).toHaveTextContent(`ESCAPECRAFT v${version}`)
    expect(screen.getByText(`ESCAPECRAFT v${version}`)).toHaveClass(styles.helpVersion)
  })
})

// ESCSUITE-529: the page's own count of its network requests.
describe('HelpDialog network readout', () => {
  it('shows the request count, blocked attempts and the self-report note', () => {
    renderDialog()
    const dialog = screen.getByRole('dialog')

    expect(dialog).toHaveTextContent(/This session: /)
    expect(dialog).toHaveTextContent('Blocked attempts: 0')
    expect(dialog).toHaveTextContent('This is the page’s own report.')
    expect(screen.getByRole('link', { name: 'Check for yourself' })).toHaveAttribute('href', '/limitations#check-it-yourself')
  })
})

describe('HelpDialog Float controls line (ESCSUITE-446)', () => {
  it('names Float controls where Document Picture-in-Picture is available', () => {
    pip = installDocumentPictureInPicture()
    renderDialog()

    expect(screen.getByText('Float controls')).toBeInTheDocument()
    expect(screen.getByText(/stays on top of whatever you are recording/)).toBeInTheDocument()
  })

  it('leaves it out where the browser has no Document Picture-in-Picture', () => {
    expect('documentPictureInPicture' in window).toBe(false)
    renderDialog()

    expect(screen.queryByText('Float controls')).not.toBeInTheDocument()
  })

  it('leaves it out when CRAFT is embedded, where the Float controls button is not drawn either', () => {
    pip = installDocumentPictureInPicture()
    const originalParent = window.parent
    Object.defineProperty(window, 'parent', { value: {}, configurable: true })
    try {
      renderDialog()

      expect(screen.queryByText('Float controls')).not.toBeInTheDocument()
    } finally {
      Object.defineProperty(window, 'parent', { value: originalParent, configurable: true })
    }
  })
})

// ESCSUITE-586: the tips stay short; the full guide is the hub's docs page.
describe('HelpDialog full guide link', () => {
  it('links to the recording guide on the hub, in a new tab', () => {
    renderDialog()

    const link = screen.getByRole('link', { name: 'Full guide: Recording with ESCAPECRAFT' })
    expect(link).toHaveAttribute('href', '/docs/recording')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('ends the tips, before the network readout', () => {
    const { container } = renderDialog()

    const link = screen.getByRole('link', { name: 'Full guide: Recording with ESCAPECRAFT' })
    expect(container.querySelector(`.${styles.helpBody}`)).toContainElement(link)
    const readout = screen.getByRole('link', { name: 'What it can’t see' })
    expect(link.compareDocumentPosition(readout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

// ESCSUITE-588: the offline file's "Full guide" link needs a network, so it
// also names the one-file guide on the same release.
describe('HelpDialog offline guide note', () => {
  it('names the offline docs file in the offline build, after the full guide link', () => {
    isStandaloneMode.mockReturnValue(true)
    renderDialog()

    const note = screen.getByText(OFFLINE_DOCS_NOTE)
    const link = screen.getByRole('link', { name: 'Full guide: Recording with ESCAPECRAFT' })
    expect(link.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('says nothing about it in the hosted build', () => {
    renderDialog()

    expect(screen.queryByText(OFFLINE_DOCS_NOTE)).not.toBeInTheDocument()
  })
})
