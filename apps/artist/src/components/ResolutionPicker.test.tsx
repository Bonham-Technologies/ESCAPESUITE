import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ResolutionPicker } from './ResolutionPicker'
import { addClip, resetStoreForTest, store, video } from '../test/fixtures/projectStore'
import { createEmptyProject } from '../store/projectFactory'
import { pretendElementsAreVisible } from '../test/doubles/layout'

const select = () => screen.getByLabelText('Resolution') as HTMLSelectElement

describe('ResolutionPicker', () => {
  beforeEach(() => {
    resetStoreForTest()
  })

  it('shows the preset matching the project resolution', () => {
    render(<ResolutionPicker />)

    // The default project is 1080p.
    expect(store().project.resolution).toEqual({ width: 1920, height: 1080 })
    expect(select().value).toBe('1080p')
    expect(screen.queryByRole('option', { name: /^Custom/ })).not.toBeInTheDocument()
  })

  it('offers a custom entry describing a resolution no preset matches', () => {
    store().setProjectResolution(1234, 567)

    render(<ResolutionPicker />)

    expect(select().value).toBe('custom')
    expect(screen.getByRole('option', { name: 'Custom (1234x567)' })).toBeInTheDocument()
  })

  it('lists every preset with its pixel dimensions', () => {
    render(<ResolutionPicker />)

    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      '720p (1280x720)',
      '1080p (1920x1080)',
      '1440p (2560x1440)',
      '4K (3840x2160)',
      'Portrait 9:16 — Shorts, Reels (1080x1920)',
      'Square 1:1 (1080x1080)',
      'Portrait 4:5 (1080x1350)',
    ])
  })

  describe('portrait and square presets (ESCSUITE-535)', () => {
    it.each([
      ['portrait-9x16', 1080, 1920],
      ['square-1x1', 1080, 1080],
      ['portrait-4x5', 1080, 1350],
    ])('changes the project to %s (%ix%i) after the same confirm', async (key, width, height) => {
      const user = userEvent.setup()
      render(<ResolutionPicker />)

      await user.selectOptions(select(), key)
      expect(screen.getByText(`1920x1080 → ${width}x${height}`)).toBeInTheDocument()
      expect(store().project.resolution).toEqual({ width: 1920, height: 1080 })

      await user.click(screen.getByRole('button', { name: 'Change Resolution' }))

      expect(store().project.resolution).toEqual({ width, height })
      expect(select().value).toBe(key)
      expect(screen.queryByRole('option', { name: /^Custom/ })).not.toBeInTheDocument()
    })

    it.each([
      ['portrait-9x16', 1080, 1920],
      ['square-1x1', 1080, 1080],
      ['portrait-4x5', 1080, 1350],
    ])('selects %s for a loaded project saved at %ix%i', (key, width, height) => {
      store().setProject({ ...createEmptyProject(), resolution: { width, height } })

      render(<ResolutionPicker />)

      expect(select().value).toBe(key)
    })

    it('refits a fitted clip on confirm, so the whole picture stays in the portrait frame', async () => {
      const user = userEvent.setup()
      // Added at 1080p, a 1920x1080 source fits at exactly 1.
      const clip = addClip('a', 0)
      expect(clip.transform.scaleX).toBe(1)
      render(<ResolutionPicker />)

      await user.selectOptions(select(), 'portrait-9x16')
      // Nothing moves until the user says yes.
      expect(store().project.timeline.clips[0].transform.scaleX).toBe(1)
      await user.click(screen.getByRole('button', { name: 'Change Resolution' }))

      const { scaleX, scaleY } = store().project.timeline.clips[0].transform
      expect(scaleX).toBe(1080 / video.width)
      expect(scaleY).toBe(1080 / video.width)
    })

    it('says before the change what happens to fitted and hand-placed clips', async () => {
      const user = userEvent.setup()
      render(<ResolutionPicker />)

      await user.selectOptions(select(), 'square-1x1')

      expect(screen.getByTestId('resolution-change-confirm')).toHaveTextContent(
        /Clips that fit the canvas are refitted to the new size/
      )
      expect(screen.getByTestId('resolution-change-confirm')).toHaveTextContent(
        /clips you scaled or placed yourself keep their size and position/i
      )
      // Honest about what a hand-placed clip can do on a narrower canvas.
      expect(screen.getByTestId('resolution-change-confirm')).toHaveTextContent(
        /part of one may fall outside a narrower frame/
      )
      // ESCSUITE-599: and plain about what happens to text and captions.
      expect(screen.getByTestId('resolution-change-confirm')).toHaveTextContent(
        /Text is resized with the frame, and captions are rewrapped to its width/
      )
    })

    it('refits captions made on the old frame when confirmed (ESCSUITE-599)', async () => {
      const user = userEvent.setup()
      store().addCaptionCues(
        [{ start: 0, end: 2, text: 'Every caption made before the change must,\nstill fit inside the narrower frame after.' }],
        { x: 0.5, y: 0.88, textAlign: 'center', fontSize: 49, fontFamily: 'Arial', color: '#ffffff', backgroundColor: '#000000b3', fontWeight: 'normal', fontStyle: 'normal' }
      )
      render(<ResolutionPicker />)

      await user.selectOptions(select(), 'square-1x1')
      await user.click(screen.getByRole('button', { name: 'Change Resolution' }))

      const lines = store().project.timeline.clips[0].textData!.text.split('\n')
      expect(lines.length).toBeGreaterThan(2)
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(36)
    })
  })

  it('asks for confirmation before changing the project resolution', async () => {
    const user = userEvent.setup()
    render(<ResolutionPicker />)

    await user.selectOptions(select(), '4K')

    expect(screen.getByTestId('resolution-change-confirm')).toBeInTheDocument()
    expect(screen.getByText('1920x1080 → 3840x2160')).toBeInTheDocument()
    // Nothing is committed until the confirm button is used.
    expect(store().project.resolution).toEqual({ width: 1920, height: 1080 })
  })

  it('applies the pending resolution to the store when confirmed', async () => {
    const user = userEvent.setup()
    render(<ResolutionPicker />)

    await user.selectOptions(select(), '720p')
    await user.click(screen.getByRole('button', { name: 'Change Resolution' }))

    expect(store().project.resolution).toEqual({ width: 1280, height: 720 })
    expect(screen.queryByTestId('resolution-change-confirm')).not.toBeInTheDocument()
    expect(select().value).toBe('720p')
  })

  it('leaves the resolution alone when the change is cancelled', async () => {
    const user = userEvent.setup()
    render(<ResolutionPicker />)

    await user.selectOptions(select(), '1440p')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(store().project.resolution).toEqual({ width: 1920, height: 1080 })
    expect(screen.queryByTestId('resolution-change-confirm')).not.toBeInTheDocument()
    expect(select().value).toBe('1080p')
  })

  it('does not prompt when the chosen preset is already the project resolution', async () => {
    const user = userEvent.setup()
    render(<ResolutionPicker />)

    await user.selectOptions(select(), '1080p')

    expect(screen.queryByTestId('resolution-change-confirm')).not.toBeInTheDocument()
  })

  it('ignores a selection of the custom entry itself', async () => {
    const user = userEvent.setup()
    store().setProjectResolution(1234, 567)
    render(<ResolutionPicker />)

    await user.selectOptions(select(), 'custom')

    expect(screen.queryByTestId('resolution-change-confirm')).not.toBeInTheDocument()
    expect(store().project.resolution).toEqual({ width: 1234, height: 567 })
  })

  describe('the confirm as a modal dialog', () => {
    // Trap, initial focus, Escape and focus restore all come from the shared
    // `useDialogBehaviour` — the same five things ARTIST's other four modals
    // carry. These pin the wiring, not the mechanics.
    let restoreVisibility: () => void

    beforeEach(() => {
      restoreVisibility = pretendElementsAreVisible()
    })

    afterEach(() => {
      restoreVisibility()
    })

    const openConfirm = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.selectOptions(select(), '4K')
      expect(screen.getByTestId('resolution-change-confirm')).toBeInTheDocument()
    }

    it('is a modal dialog labelled by its own heading', async () => {
      const user = userEvent.setup()
      render(<ResolutionPicker />)

      await openConfirm(user)

      const dialog = screen.getByRole('dialog')
      expect(dialog).toHaveAttribute('aria-modal', 'true')
      expect(dialog).toHaveAttribute('aria-labelledby', 'resolution-confirm-title')
      // `<h2>`, like the other four: the page's only `<h1>` is the logo, so an
      // `<h3>` here would skip a level (axe: `heading-order`).
      expect(
        screen.getByRole('heading', { level: 2, name: 'Change Resolution' })
      ).toHaveAttribute('id', 'resolution-confirm-title')
    })

    it('moves focus into the dialog when it opens and back to the select when it closes', async () => {
      const user = userEvent.setup()
      render(<ResolutionPicker />)

      await openConfirm(user)
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()

      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(select()).toHaveFocus()
    })

    it('wraps Tab from the last control back to the first', async () => {
      const user = userEvent.setup()
      render(<ResolutionPicker />)
      await openConfirm(user)
      screen.getByRole('button', { name: 'Change Resolution' }).focus()

      fireEvent.keyDown(document, { key: 'Tab' })

      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    })

    it('cancels on Escape, leaving the resolution and the select as they were', async () => {
      // The ruling: Escape means Cancel. Confirming is the only other answer and
      // it rewrites the project's resolution, which a dismissal key must never
      // do. Cancelling costs nothing — the select is controlled by the store's
      // resolution, so it snaps back to the preset that is still in force.
      const user = userEvent.setup()
      render(<ResolutionPicker />)
      await openConfirm(user)

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(screen.queryByTestId('resolution-change-confirm')).not.toBeInTheDocument()
      expect(store().project.resolution).toEqual({ width: 1920, height: 1080 })
      expect(select().value).toBe('1080p')
    })

    it('keeps Escape from reaching the editor behind it', async () => {
      const user = userEvent.setup()
      render(<ResolutionPicker />)
      await openConfirm(user)
      const behind = vi.fn()
      window.addEventListener('keydown', behind)

      try {
        fireEvent.keyDown(document, { key: 'Escape' })

        expect(behind).not.toHaveBeenCalled()
      } finally {
        window.removeEventListener('keydown', behind)
      }
    })

    it('tells its caller when the confirm opens and when it closes', async () => {
      const user = userEvent.setup()
      const onConfirmOpenChange = vi.fn()
      render(<ResolutionPicker onConfirmOpenChange={onConfirmOpenChange} />)

      await openConfirm(user)
      expect(onConfirmOpenChange.mock.calls).toEqual([[true]])

      await user.click(screen.getByRole('button', { name: 'Change Resolution' }))

      expect(onConfirmOpenChange.mock.calls).toEqual([[true], [false]])
    })

    it('tells its caller the confirm is gone when the picker unmounts with it open', async () => {
      // Collapsing the sidebar unmounts the picker. Nothing can reach the
      // collapse control from behind the overlay today, but `App` counts this
      // flag in `modalOpen` — a flag left true would leave the editor deaf.
      const user = userEvent.setup()
      const onConfirmOpenChange = vi.fn()
      const { unmount } = render(<ResolutionPicker onConfirmOpenChange={onConfirmOpenChange} />)
      await openConfirm(user)

      unmount()

      expect(onConfirmOpenChange.mock.calls).toEqual([[true], [false]])
    })
  })
})
