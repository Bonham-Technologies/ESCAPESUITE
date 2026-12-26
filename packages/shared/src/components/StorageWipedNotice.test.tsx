import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkForWipedStorage, dismissStorageWiped } from '../storage/wipedStorage'
import { StorageWipedNotice } from './StorageWipedNotice'

beforeEach(() => {
  localStorage.clear()
  delete window.escapesuiteStorageNote
})
afterEach(() => {
  vi.useRealTimers()
  act(() => dismissStorageWiped())
})

/** As the page before this one left it: a wipe seen and not dismissed. */
function wipedStorage(): void {
  window.escapesuiteStorageNote = 'wiped'
  checkForWipedStorage()
}

describe('StorageWipedNotice', () => {
  it('shows nothing in a browser that keeps its data', () => {
    checkForWipedStorage()
    const { container } = render(<StorageWipedNotice />)
    expect(container).toBeEmptyDOMElement()
  })

  it('puts the warning into a live region that was there first', () => {
    vi.useFakeTimers()
    wipedStorage()
    render(<StorageWipedNotice />)
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    act(() => vi.runAllTimers())
    expect(status).toHaveTextContent('Your browser may delete your work when you close it')
    expect(status).toHaveTextContent('download each recording and save each project to a file')
  })

  it('links to what the guide says about locked-down browsers, in a new tab', () => {
    wipedStorage()
    render(<StorageWipedNotice />)
    const link = screen.getByRole('link', { name: 'About locked-down browsers' })
    expect(link).toHaveAttribute('href', '/limitations#stig-browser')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('goes away with the keyboard and stays away', async () => {
    wipedStorage()
    render(<StorageWipedNotice />)
    await userEvent.tab()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('region', { name: 'Saved work warning' })).not.toBeInTheDocument()

    window.escapesuiteStorageNote = localStorage.getItem('escapesuite-storage-note')
    checkForWipedStorage()
    render(<StorageWipedNotice />)
    expect(screen.queryByRole('region', { name: 'Saved work warning' })).not.toBeInTheDocument()
  })
})
