// ESCSUITE-663: with the shortcut sheet's switch off, no button, menu or sheet
// row names a key that no longer answers. The keys themselves are
// `useAppKeyboardShortcuts.test.ts`'s.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setSingleKeyShortcuts } from '@escapesuite/shared/utils'
import { FileMenu } from './FileMenu'
import { KeyboardShortcuts } from '../components/KeyboardShortcuts/KeyboardShortcuts'
import keyStyles from '../components/KeyboardShortcuts/KeyboardShortcuts.module.css'
import { Toolbar } from '../components/Toolbar/Toolbar'
import { resetStoreForTest } from '../test/fixtures/projectStore'

const turn = (on: boolean) => act(() => setSingleKeyShortcuts('escapeartist', on))

beforeEach(resetStoreForTest)
afterEach(() => turn(true))

const fileMenu = () =>
  render(
    <FileMenu
      isOpen
      onToggle={vi.fn()}
      onClose={vi.fn()}
      onNewProject={vi.fn()}
      onLoadProject={vi.fn()}
      onSaveProject={vi.fn()}
      onExport={vi.fn()}
      onExportFrame={vi.fn()}
      isLoading={false}
      isSaving={false}
      canExport
      platform="other"
    />
  )

describe('hints', () => {
  it('leave the toolbar with the keys, and come back with them', () => {
    render(<Toolbar onShowShortcuts={vi.fn()} />)
    const titles = () => screen.getAllByRole('button').map((b) => b.title)
    const withKeys = titles().filter((title) => / \([A-Z?]\)/.test(title))
    expect(withKeys).toHaveLength(9)
    turn(false)
    expect(titles().filter((title) => / \([A-Z?]\)/.test(title))).toEqual([])
    expect(screen.getByTitle('Razor Tool - Click on clip to split')).toBeInTheDocument()
    turn(true)
    expect(titles().filter((title) => / \([A-Z?]\)/.test(title))).toEqual(withKeys)
  })

  it('leave the File menu for Shift+E alone', () => {
    fileMenu()
    expect(screen.getByRole('menuitem', { name: /^Export Frame.*Shift\+E$/ })).toBeInTheDocument()
    turn(false)
    expect(screen.getByRole('menuitem', { name: 'Export Frame...' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /^Save Project.*Control\+S$/ })).toBeInTheDocument()
  })
})

describe('the shortcut sheet', () => {
  const sheet = () => {
    const onClose = vi.fn()
    render(<KeyboardShortcuts isOpen onClose={onClose} platform="other" />)
    return onClose
  }

  it('has the switch, and marks exactly the keys it turns off', async () => {
    sheet()
    await userEvent.click(screen.getByRole('switch', { name: 'Single-key shortcuts' }))
    const off = [...document.querySelectorAll(`.${keyStyles.off}`)].map((row) =>
      [...row.querySelectorAll('kbd')].map((key) => key.textContent).join('+')
    )
    expect(off).toEqual(['V', 'C', 'B', '+', '-', 'S', 'L', 'M', 'Shift+M', 'K', '?', 'Shift+E'])
    expect(screen.getByText('Razor Tool (Split Clip) (off)')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByText(/to close this panel/)).toHaveTextContent('Press Escape')
  })

  it('answers ? from the switch itself while on, and not while off', () => {
    const onClose = sheet()
    const control = screen.getByRole('switch')
    turn(false)
    fireEvent.keyDown(control, { key: '?', shiftKey: true })
    expect(onClose).not.toHaveBeenCalled()
    turn(true)
    fireEvent.keyDown(control, { key: '?', shiftKey: true })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
