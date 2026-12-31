import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProjectLoadDialog } from './ProjectLoadDialog'
import { pretendElementsAreVisible } from '../test/doubles/layout'

function handlers() {
  return {
    onCancel: vi.fn(),
    onSaveAndLoad: vi.fn(),
    onDiscardAndLoad: vi.fn(),
  }
}

describe('ProjectLoadDialog', () => {
  it('renders nothing while closed', () => {
    render(<ProjectLoadDialog isOpen={false} {...handlers()} />)

    expect(screen.queryByTestId('project-load-dialog')).not.toBeInTheDocument()
  })

  it('warns that loading replaces the current work', () => {
    render(<ProjectLoadDialog isOpen={true} {...handlers()} />)

    expect(screen.getByRole('heading', { name: 'Load Project' })).toBeInTheDocument()
    expect(
      screen.getByText('Loading a project will replace your current work.')
    ).toBeInTheDocument()
  })

  it('keeps only Cancel available during Save & Load', () => {
    render(<ProjectLoadDialog isOpen isSaving {...handlers()} />)
    expect(screen.getByTestId('project-load-save')).toBeDisabled()
    expect(screen.getByTestId('project-load-discard')).toBeDisabled()
    expect(screen.getByTestId('project-load-cancel')).toBeEnabled()
  })

  it('says why Save & Load did not save (ESCSUITE-675)', () => {
    const { rerender } = render(<ProjectLoadDialog isOpen {...handlers()} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    rerender(<ProjectLoadDialog isOpen saveError="The disk is full." {...handlers()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('The disk is full.')
  })

  describe('after a save that left media out (ESCSUITE-696)', () => {
    const notice = 'Project saved without the media for "tone.wav".'

    it('says the copy is incomplete and offers only Cancel and Load Anyway', async () => {
      const user = userEvent.setup()
      const spies = handlers()
      render(<ProjectLoadDialog isOpen incompleteSave={notice} {...spies} />)

      expect(screen.getByRole('dialog', { name: 'Load Project' })).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent(
        `The saved copy is incomplete. ${notice} Loading now replaces your current work.`
      )
      expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Cancel', 'Load Anyway'])

      await user.click(screen.getByRole('button', { name: 'Load Anyway' }))
      expect(spies.onDiscardAndLoad).toHaveBeenCalledTimes(1)
      expect(spies.onSaveAndLoad).not.toHaveBeenCalled()
      expect(spies.onCancel).not.toHaveBeenCalled()
    })

    it('puts focus on Cancel, keeps Tab inside, and cancels on Escape', () => {
      const restoreVisibility = pretendElementsAreVisible()
      const spies = handlers()
      const { rerender } = render(<ProjectLoadDialog isOpen {...spies} />)
      screen.getByTestId('project-load-save').focus()

      rerender(<ProjectLoadDialog isOpen incompleteSave={notice} {...spies} />)
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()

      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
      expect(screen.getByRole('button', { name: 'Load Anyway' })).toHaveFocus()
      fireEvent.keyDown(document, { key: 'Tab' })
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()

      fireEvent.keyDown(document, { key: 'Escape' })
      expect(spies.onCancel).toHaveBeenCalledTimes(1)
      expect(spies.onDiscardAndLoad).not.toHaveBeenCalled()
      restoreVisibility()
    })
  })

  it('reports a cancel and nothing else', async () => {
    const user = userEvent.setup()
    const spies = handlers()
    render(<ProjectLoadDialog isOpen={true} {...spies} />)

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(spies.onCancel).toHaveBeenCalledTimes(1)
    expect(spies.onSaveAndLoad).not.toHaveBeenCalled()
    expect(spies.onDiscardAndLoad).not.toHaveBeenCalled()
  })

  it('reports save-and-load and nothing else', async () => {
    const user = userEvent.setup()
    const spies = handlers()
    render(<ProjectLoadDialog isOpen={true} {...spies} />)

    await user.click(screen.getByRole('button', { name: 'Save & Load' }))

    expect(spies.onSaveAndLoad).toHaveBeenCalledTimes(1)
    expect(spies.onCancel).not.toHaveBeenCalled()
    expect(spies.onDiscardAndLoad).not.toHaveBeenCalled()
  })

  it('reports discard-and-load and nothing else', async () => {
    const user = userEvent.setup()
    const spies = handlers()
    render(<ProjectLoadDialog isOpen={true} {...spies} />)

    await user.click(screen.getByRole('button', { name: 'Discard & Load' }))

    expect(spies.onDiscardAndLoad).toHaveBeenCalledTimes(1)
    expect(spies.onCancel).not.toHaveBeenCalled()
    expect(spies.onSaveAndLoad).not.toHaveBeenCalled()
  })

  it('is a modal dialog labelled by its own heading', () => {
    render(<ProjectLoadDialog isOpen={true} {...handlers()} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAttribute('aria-labelledby', 'project-load-title')
    expect(screen.getByRole('heading', { name: 'Load Project' })).toHaveAttribute(
      'id',
      'project-load-title'
    )
  })

  describe('modal keyboard behaviour', () => {
    // Trap, initial focus and focus restore come from the shared
    // `useDialogBehaviour`; these pin the wiring, not the mechanics.
    let restoreVisibility: () => void

    beforeEach(() => {
      restoreVisibility = pretendElementsAreVisible()
    })

    afterEach(() => {
      restoreVisibility()
    })

    it('moves focus into the dialog when it opens and back to the opener when it closes', () => {
      const opener = document.createElement('button')
      document.body.appendChild(opener)
      opener.focus()

      const { rerender } = render(<ProjectLoadDialog isOpen={true} {...handlers()} />)
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()

      rerender(<ProjectLoadDialog isOpen={false} {...handlers()} />)

      expect(opener).toHaveFocus()
      opener.remove()
    })

    it('returns focus to the opener if the dialog opened during a save', () => {
      const opener = document.createElement('button')
      document.body.appendChild(opener)
      opener.focus()
      const { unmount } = render(<ProjectLoadDialog isOpen isSaving {...handlers()} />)
      expect(screen.getByTestId('project-load-cancel')).toHaveFocus()
      unmount()
      expect(opener).toHaveFocus()
      opener.remove()
    })

    it('keeps keyboard focus on Cancel while the other answers are disabled', () => {
      const spies = handlers()
      const { rerender } = render(<ProjectLoadDialog isOpen {...spies} />)
      screen.getByTestId('project-load-save').focus()
      rerender(<ProjectLoadDialog isOpen isSaving {...spies} />)
      expect(screen.getByTestId('project-load-cancel')).toHaveFocus()
    })

    it('wraps Tab from the last control back to the first', () => {
      render(<ProjectLoadDialog isOpen={true} {...handlers()} />)
      screen.getByRole('button', { name: 'Discard & Load' }).focus()

      fireEvent.keyDown(document, { key: 'Tab' })

      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    })

    it('wraps Shift+Tab from the first control round to the last', () => {
      render(<ProjectLoadDialog isOpen={true} {...handlers()} />)
      screen.getByRole('button', { name: 'Cancel' }).focus()

      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })

      expect(screen.getByRole('button', { name: 'Discard & Load' })).toHaveFocus()
    })

    it('cancels on Escape, and loads nothing', () => {
      // The ruling: Escape means Cancel here, the same path as the Cancel
      // button. Both of the other two answers replace the current work, so
      // neither can be what a dismissal key does.
      const spies = handlers()
      render(<ProjectLoadDialog isOpen={true} {...spies} />)

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(spies.onCancel).toHaveBeenCalledTimes(1)
      expect(spies.onSaveAndLoad).not.toHaveBeenCalled()
      expect(spies.onDiscardAndLoad).not.toHaveBeenCalled()
    })
  })
})
