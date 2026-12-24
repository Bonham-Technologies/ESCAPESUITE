import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { KeyboardShortcuts } from './KeyboardShortcuts'
import { pretendElementsAreVisible } from '../../test/doubles/layout'
import styles from './KeyboardShortcuts.module.css'
import { BOUND_SINGLE_KEYS, BOUND_CHORDS, BOUND_SHIFT_KEYS } from '../../app/useAppKeyboardShortcuts'
import { TRANSPORT_KEYS, TRANSPORT_SHIFT_KEYS } from '../Preview/transportKeys'
import { modifierKey } from '../../utils/shortcutKeys'
import { readFileSync } from 'node:fs'
import { OFFLINE_DOCS_NOTE } from '@escapesuite/shared/config'

const { isStandaloneMode } = vi.hoisted(() => ({ isStandaloneMode: vi.fn(() => false) }))
vi.mock('@escapesuite/shared/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@escapesuite/shared/config')>()),
  isStandaloneMode,
}))
import { join } from 'node:path'

describe('KeyboardShortcuts', () => {
  it('renders nothing while closed', () => {
    render(<KeyboardShortcuts isOpen={false} onClose={vi.fn()} />)

    expect(screen.queryByRole('heading', { name: 'Keyboard Shortcuts' })).not.toBeInTheDocument()
  })

  it('lists every shortcut group', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)

    for (const group of ['Tools', 'Playback', 'Editing', 'Timeline', 'Timeline Clips', 'Panels', 'Keyframe Graph', 'File']) {
      expect(screen.getByRole('heading', { name: group, level: 3 })).toBeInTheDocument()
    }
  })

  it('renders a multi-key shortcut as separate keys joined by a plus', () => {
    const { container } = render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)

    const undoRow = screen.getByText('Undo').closest(`.${styles.shortcutRow}`)!
    const keys = Array.from(undoRow.querySelectorAll('kbd')).map((k) => k.textContent)
    expect(keys).toEqual(['Ctrl', 'Z'])
    expect(undoRow.querySelectorAll(`.${styles.plus}`)).toHaveLength(1)

    // A single-key shortcut gets no separator at all.
    const splitRow = screen.getByText('Selection Tool').closest(`.${styles.shortcutRow}`)!
    expect(Array.from(splitRow.querySelectorAll('kbd')).map((k) => k.textContent)).toEqual(['V'])
    expect(splitRow.querySelectorAll(`.${styles.plus}`)).toHaveLength(0)
    expect(container.querySelectorAll(`.${styles.group}`)).toHaveLength(8)
  })

  it('lists both keys the keyframe graph deletes with', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)

    // The graph claims Delete *and* Backspace (see apps/artist/CLAUDE.md's key
    // map); a sheet that only names one of them is a sheet that disagrees with
    // the code. Two rows rather than one, because the renderer joins the keys
    // of a row with '+' — these are alternatives, not a chord.
    const rows = screen.getAllByText('Delete Keyframe')
      .map((label) => label.closest(`.${styles.shortcutRow}`)!)
    expect(rows.map((row) => Array.from(row.querySelectorAll('kbd')).map((k) => k.textContent)))
      .toEqual([['Delete'], ['Backspace']])
  })

  it('closes when the close button is used', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

    await user.click(screen.getByRole('button', { name: /close/i }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes when the backdrop is clicked', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const { container } = render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

    await user.click(container.querySelector<HTMLElement>(`.${styles.overlay}`)!)

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  describe('its own keys', () => {
    // The sheet is a modal, so `useAppKeyboardShortcuts` stops taking keys
    // while it is up (App's `modalOpen`). The key that is still the sheet's
    // own — a second `?` — is bound here, which is why the global cascade
    // never sees it and the footer's promise still holds.
    //
    // Escape used to be bound here too and is not any more: it belongs to
    // `useDialogBehaviour` now, so there is exactly one Escape path for the
    // sheet, the same one every other dialog in the suite uses. It is pinned
    // under 'modal keyboard behaviour' below.
    it('closes on a second ?', () => {
      const onClose = vi.fn()
      render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

      fireEvent.keyDown(window, { key: '?' })

      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('closes on Shift+/ too', () => {
      const onClose = vi.fn()
      render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

      fireEvent.keyDown(window, { key: '/', shiftKey: true })

      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('leaves every other key alone', () => {
      const onClose = vi.fn()
      render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

      fireEvent.keyDown(window, { key: 'v' })

      expect(onClose).not.toHaveBeenCalled()
    })

    it('leaves a `?` typed into a field alone', () => {
      // The guard the `?` listener opens with. The sheet traps focus now, so no
      // field inside it can take a keystroke and the header's project-name
      // input is no longer Tab-reachable behind it — but `?` is bound on
      // `window`, where any field in the document reaches it, so the guard is
      // still what keeps a typed `?` a `?`. Escape has no such guard and needs
      // none: it is the shared hook's, and every dialog in the suite closes on
      // it unconditionally.
      const onClose = vi.fn()
      const input = document.createElement('input')
      const textarea = document.createElement('textarea')
      document.body.append(input, textarea)
      render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

      fireEvent.keyDown(input, { key: '?', bubbles: true })
      fireEvent.keyDown(textarea, { key: '/', shiftKey: true, bubbles: true })

      expect(onClose).not.toHaveBeenCalled()
      input.remove()
      textarea.remove()
    })

    it('stops listening once it is closed', () => {
      const onClose = vi.fn()
      const { rerender } = render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

      rerender(<KeyboardShortcuts isOpen={false} onClose={onClose} />)
      fireEvent.keyDown(window, { key: '?' })
      // ...and so does the hook's, which is bound on `document` in the capture
      // phase rather than on `window`.
      fireEvent.keyDown(document, { key: 'Escape' })

      expect(onClose).not.toHaveBeenCalled()
    })
  })

  it('stays open when a click lands inside the panel', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

    await user.click(screen.getByRole('heading', { name: 'Keyboard Shortcuts' }))

    expect(onClose).not.toHaveBeenCalled()
  })

  describe('modal keyboard behaviour', () => {
    // The sheet's trap, initial focus, Escape and focus restore all come from
    // the shared `useDialogBehaviour`. These pin the wiring; the mechanics are
    // the hook's own suite's job.
    let restoreVisibility: () => void

    beforeEach(() => {
      restoreVisibility = pretendElementsAreVisible()
    })

    afterEach(() => {
      restoreVisibility()
    })

    it('is a modal dialog labelled by its own heading', () => {
      render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)

      const dialog = screen.getByRole('dialog')
      expect(dialog).toHaveAttribute('aria-modal', 'true')
      expect(dialog).toHaveAttribute('aria-labelledby', 'keyboard-shortcuts-title')
      expect(screen.getByRole('heading', { name: 'Keyboard Shortcuts' })).toHaveAttribute(
        'id',
        'keyboard-shortcuts-title'
      )
    })

    it('moves focus into the sheet when it opens and back to the opener when it closes', () => {
      const opener = document.createElement('button')
      document.body.appendChild(opener)
      opener.focus()

      const { rerender } = render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
      expect(screen.getByRole('button', { name: /close/i })).toHaveFocus()

      rerender(<KeyboardShortcuts isOpen={false} onClose={vi.fn()} />)

      expect(opener).toHaveFocus()
      opener.remove()
    })

    it('wraps Tab from the last focusable back to the first', () => {
      const { container } = render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
      // The scrolling body holds no controls of its own, so it carries
      // tabIndex={0} for a keyboard to scroll it (axe:
      // scrollable-region-focusable).
      expect(container.querySelector(`.${styles.content}`)).toHaveAttribute('tabindex', '0')
      // The network readout below it (ESCSUITE-529) ends the sheet's Tab
      // order with its "Check for yourself" link.
      screen.getByRole('link', { name: 'Check for yourself' }).focus()

      fireEvent.keyDown(document, { key: 'Tab' })

      expect(screen.getByRole('button', { name: /close/i })).toHaveFocus()
    })

    it('wraps Shift+Tab from the first focusable round to the last', () => {
      render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
      screen.getByRole('button', { name: /close/i }).focus()

      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })

      expect(screen.getByRole('link', { name: 'Check for yourself' })).toHaveFocus()
    })

    it('closes on Escape, through the shared hook rather than its own listener', () => {
      // The ruling: Escape closes the sheet, which it always did — the sheet
      // holds nothing and destroys nothing, so dismissing it is free. What
      // changed is the route: one `document` capture listener in the hook,
      // which also `stopPropagation()`s the key, instead of a second `window`
      // listener here.
      const onClose = vi.fn()
      render(<KeyboardShortcuts isOpen={true} onClose={onClose} />)

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })
})

// ESCSUITE-247: the sheet once listed J / K / L playback keys and a loop toggle
// that nothing implemented. The sheet may list only keys something binds
// (ESCSUITE-597 bound L, so it lists it again).
/**
 * Groups whose keys the focused widget binds, not the app cascade: the graph's
 * (`KeyframeGraph.tsx`) and the timeline's clips' (`Timeline/useClipKeyboard.ts`,
 * whose own test presses every row of its group).
 */
const OWNED_BY_THE_FOCUSED = ['Keyframe Graph', 'Timeline Clips']

describe('KeyboardShortcuts matches the keys the app binds', () => {
  const rows = () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
    return Array.from(document.querySelectorAll(`.${styles.shortcutRow}`)).map((row) => ({
      keys: Array.from(row.querySelectorAll('kbd')).map((k) => k.textContent ?? ''),
      description: row.textContent ?? '',
    }))
  }

  it('lists no J row and no Play Backward / Forward / Pause rows, and lists L as the loop toggle', () => {
    const listed = rows()
    expect(listed.filter((r) => r.keys.length === 1 && r.keys[0] === 'J')).toEqual([])
    const lRows = listed.filter((r) => r.keys.length === 1 && r.keys[0] === 'L')
    expect(lRows).toHaveLength(1)
    expect(lRows[0].description).toContain('Toggle Loop Playback')
    expect(screen.queryByText('Play Backward')).not.toBeInTheDocument()
    expect(screen.queryByText('Play Forward')).not.toBeInTheDocument()
    expect(screen.queryByText('Pause')).not.toBeInTheDocument()
    expect(screen.getByText('Toggle Keyframe Panel')).toBeInTheDocument()
  })

  it('every single key outside the keyframe graph group is bound by the cascade or the transport', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
    const bound = new Set([...BOUND_SINGLE_KEYS, ...TRANSPORT_KEYS].map((k) => k.toLowerCase()))
    const unbound: string[] = []
    for (const heading of screen.getAllByRole('heading', { level: 3 })) {
      if (OWNED_BY_THE_FOCUSED.includes(heading.textContent!)) continue
      const group = heading.parentElement!
      for (const row of Array.from(group.querySelectorAll(`.${styles.shortcutRow}`))) {
        const keys = Array.from(row.querySelectorAll('kbd')).map((k) => k.textContent ?? '')
        if (keys.length === 1 && !bound.has(keys[0].toLowerCase())) unbound.push(keys[0])
      }
    }
    expect(unbound).toEqual([])
  })

  it('every Shift row outside the keyframe graph group is bound by the cascade or the transport (ESCSUITE-568, ESCSUITE-670)', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
    const bound = [...BOUND_SHIFT_KEYS, ...TRANSPORT_SHIFT_KEYS]
    const shiftRows: string[] = []
    const unbound: string[] = []
    for (const heading of screen.getAllByRole('heading', { level: 3 })) {
      if (OWNED_BY_THE_FOCUSED.includes(heading.textContent!)) continue
      for (const row of Array.from(heading.parentElement!.querySelectorAll(`.${styles.shortcutRow}`))) {
        const keys = Array.from(row.querySelectorAll('kbd')).map((k) => k.textContent ?? '')
        if (keys.length !== 2 || keys[0] !== 'Shift') continue
        shiftRows.push(keys[1])
        if (!bound.includes(keys[1].toLowerCase())) unbound.push(keys.join('+'))
      }
    }
    expect(shiftRows).toEqual(['←', '→', 'M', 'E'])
    expect(unbound).toEqual([])
  })

  it('lists the arrows as a frame, and with Shift a second (ESCSUITE-670)', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
    const keysOf = (description: string) =>
      Array.from(screen.getByText(description).closest(`.${styles.shortcutRow}`)!.querySelectorAll('kbd')).map((k) => k.textContent)
    expect(keysOf('Previous Frame')).toEqual(['←'])
    expect(keysOf('Next Frame')).toEqual(['→'])
    expect(keysOf('Back One Second')).toEqual(['Shift', '←'])
    expect(keysOf('Forward One Second')).toEqual(['Shift', '→'])
  })

  it('lists Export Frame as Shift+E in the File group (ESCSUITE-568)', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
    const row = screen.getByText('Export Frame as PNG').closest(`.${styles.shortcutRow}`)!
    expect(Array.from(row.querySelectorAll('kbd')).map((k) => k.textContent)).toEqual(['Shift', 'E'])
  })

  it.each(['other', 'apple'] as const)('every Ctrl/Cmd chord row is bound by the cascade (ESCSUITE-269, %s)', (platform) => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} platform={platform} />)
    const bound = new Set(BOUND_CHORDS.map((c) => `${c.key}${c.shift ? '+shift' : ''}`))
    const chordRows: string[] = []
    const unbound: string[] = []
    for (const row of Array.from(document.querySelectorAll(`.${styles.shortcutRow}`))) {
      const group = row.closest(`.${styles.group}`)!.querySelector('h3')!.textContent!
      if (OWNED_BY_THE_FOCUSED.includes(group)) continue
      const keys = Array.from(row.querySelectorAll('kbd')).map((k) => k.textContent ?? '')
      if (keys[0] !== modifierKey(platform, keys[keys.length - 1])) continue
      const id = `${keys[keys.length - 1].toLowerCase()}${keys.includes('Shift') ? '+shift' : ''}`
      chordRows.push(id)
      if (!bound.has(id)) unbound.push(keys.join('+'))
    }
    expect(chordRows.length).toBeGreaterThan(5)
    expect(unbound).toEqual([])
  })
})

// ESCSUITE-529: the page's own count of its network requests.
describe('KeyboardShortcuts network readout', () => {
  it('shows the request count, blocked attempts and the self-report note', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog')

    expect(dialog).toHaveTextContent(/This session: /)
    expect(dialog).toHaveTextContent('Blocked attempts: 0')
    expect(dialog).toHaveTextContent('This is the page’s own report.')
    expect(screen.getByRole('link', { name: 'What it can’t see' })).toHaveAttribute('href', '/limitations#network-readout')
  })
})

// ESCSUITE-369: a bug report can say which build it came from.
describe('KeyboardShortcuts version line', () => {
  it("shows this app's package.json version", () => {
    const { version } = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
    render(<KeyboardShortcuts isOpen onClose={vi.fn()} />)

    expect(screen.getByRole('dialog')).toHaveTextContent(`ESCAPEARTIST v${version}`)
    expect(screen.getByText(`ESCAPEARTIST v${version}`)).toHaveClass(styles.version)
  })
})

// ESCSUITE-491: every chord answers Ctrl or Cmd, so the sheet names the
// platform's own modifier, and spells it out for a screen reader.
describe('KeyboardShortcuts names the platform\'s modifier', () => {
  const keysOf = (description: string) =>
    Array.from(
      screen.getAllByText(description, { selector: `.${styles.description}` })[0]
        .closest(`.${styles.shortcutRow}`)!
        .querySelectorAll('kbd'),
    ).map((k) => k.textContent)
  const allKeys = () => Array.from(document.querySelectorAll('kbd')).map((k) => k.textContent)

  it('shows ⌘ on an Apple platform, and says Command', () => {
    render(<KeyboardShortcuts isOpen onClose={vi.fn()} platform="apple" />)

    expect(keysOf('Undo')).toEqual(['⌘', 'Z'])
    expect(keysOf('Save Project')).toEqual(['⌘', 'S'])
    // ⌘M minimises the window before the page sees it; Control+M reaches it.
    expect(keysOf('Go to Previous Marker')).toEqual(['⌃', 'M'])
    expect(screen.getByText('Control+M')).toBeInTheDocument()
    expect(screen.queryByText('Command+M')).not.toBeInTheDocument()
    expect(allKeys()).not.toContain('Ctrl')
    const undoRow = screen.getByText('Undo').closest(`.${styles.shortcutRow}`)!
    expect(undoRow.querySelector(`.${styles.keys}`)).toHaveAttribute('aria-hidden', 'true')
    expect(undoRow).toHaveTextContent('Command+Z')
    expect(screen.getAllByText('Command+Shift+Z')).toHaveLength(1)
  })

  it('shows Ctrl anywhere else, and says Control', () => {
    render(<KeyboardShortcuts isOpen onClose={vi.fn()} platform="other" />)

    expect(keysOf('Undo')).toEqual(['Ctrl', 'Z'])
    expect(keysOf('Export Video')).toEqual(['Ctrl', 'E'])
    expect(keysOf('Go to Previous Marker')).toEqual(['Ctrl', 'M'])
    expect(allKeys()).not.toContain('⌘')
    expect(screen.getByText('Undo').closest(`.${styles.shortcutRow}`)).toHaveTextContent('Control+Z')
  })

  it('leaves keys that are not the modifier as they are, spoken as shown', () => {
    render(<KeyboardShortcuts isOpen onClose={vi.fn()} platform="apple" />)

    expect(keysOf('Go to Next Marker')).toEqual(['Shift', 'M'])
    expect(screen.getByText('Shift+M')).toBeInTheDocument()
    expect(keysOf('Selection Tool')).toEqual(['V'])
  })

  describe('read from the browser when not given', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('reads a Mac as Apple', () => {
      vi.stubGlobal('navigator', { ...navigator, platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)' })
      render(<KeyboardShortcuts isOpen onClose={vi.fn()} />)
      expect(keysOf('Undo')).toEqual(['⌘', 'Z'])
    })

    it('reads Windows as Ctrl', () => {
      vi.stubGlobal('navigator', { ...navigator, platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })
      render(<KeyboardShortcuts isOpen onClose={vi.fn()} />)
      expect(keysOf('Undo')).toEqual(['Ctrl', 'Z'])
    })
  })
})

// ESCSUITE-586: the sheet stays a list of keys; the full guide is the hub's docs.
describe('KeyboardShortcuts full guide link', () => {
  it('links to the editing guide on the hub, in a new tab', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)

    const link = screen.getByRole('link', { name: 'Full guide: Editing with ESCAPEARTIST' })
    expect(link).toHaveAttribute('href', '/docs/editing')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('sits after the shortcut list and before the network readout', () => {
    const { container } = render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)

    const link = screen.getByRole('link', { name: 'Full guide: Editing with ESCAPEARTIST' })
    const list = container.querySelector(`.${styles.content}`) as HTMLElement
    expect(list.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const readout = screen.getByRole('link', { name: 'What it can’t see' })
    expect(link.compareDocumentPosition(readout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

// ESCSUITE-588: the offline file's "Full guide" link needs a network, so it
// also names the one-file guide on the same release.
describe('KeyboardShortcuts offline guide note', () => {
  afterEach(() => {
    isStandaloneMode.mockReturnValue(false)
  })

  it('names the offline docs file in the offline build, after the full guide link', () => {
    isStandaloneMode.mockReturnValue(true)
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)

    const note = screen.getByText(OFFLINE_DOCS_NOTE)
    const link = screen.getByRole('link', { name: 'Full guide: Editing with ESCAPEARTIST' })
    expect(link.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('says nothing about it in the hosted build', () => {
    render(<KeyboardShortcuts isOpen={true} onClose={vi.fn()} />)

    expect(screen.queryByText(OFFLINE_DOCS_NOTE)).not.toBeInTheDocument()
  })
})
