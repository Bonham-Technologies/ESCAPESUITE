// "Check captions" (ESCSUITE-569): the panel lists the captions that may be
// hard to read; Go to selects one and moves the playhead to it.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CaptionCheckButton, CaptionCheckDialog } from './CaptionCheckDialog'
import { resetStoreForTest, store } from '../test/fixtures/projectStore'
import { captionStyleFor } from '../core/captions'

const style = captionStyleFor({ width: 1920, height: 1080 })

const captionAt = (start: number) =>
  store().project.timeline.clips.find((clip) => clip.timelinePosition === start)!

describe('CaptionCheckDialog (ESCSUITE-569)', () => {
  beforeEach(() => {
    resetStoreForTest()
  })

  it('lists each caption that may be hard to read once, with every finding', () => {
    store().addCaptionCues(
      [
        { start: 1, end: 3, text: 'Fine.' },
        { start: 4, end: 4.5, text: 'a'.repeat(43) },
        { start: 6, end: 8, text: 'one\ntwo\nthree' },
      ],
      style
    )
    render(<CaptionCheckDialog onClose={vi.fn()} />)

    const dialog = screen.getByRole('dialog', { name: 'Check captions' })
    expect(within(dialog).getByRole('status')).toHaveTextContent('2 captions may be hard to read. Exports are not affected.')
    const list = within(dialog).getByRole('list', { name: 'Captions that may be hard to read' })
    const rows = within(list).getAllByRole('listitem').filter((li) => li.parentElement === list)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('0:04.00')
    expect(rows[0]).toHaveTextContent('Reads at 86 characters per second')
    expect(rows[0]).toHaveTextContent('A line has 43 characters')
    expect(rows[0]).toHaveTextContent('Shows for 0.50 s')
    expect(rows[1]).toHaveTextContent('Has 3 lines; at most 2 fit on screen.')
  })

  it('selects the caption and moves the playhead to it, keyboard only, and stays open', async () => {
    const user = userEvent.setup()
    store().addCaptionCues([{ start: 1, end: 3, text: 'Fine.' }, { start: 5, end: 5.4, text: 'Quick' }], style)
    store().setIsPlaying(true)
    render(<CaptionCheckDialog onClose={vi.fn()} />)

    const goTo = screen.getByRole('button', { name: 'Go to the caption at 0:05.00' })
    goTo.focus()
    await user.keyboard('{Enter}')

    expect(store().currentTime).toBe(5)
    expect(store().isPlaying).toBe(false)
    expect(store().selectedClipId).toBe(captionAt(5).id)
    expect(goTo.closest('li')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('says so when nothing is found, or there are no captions', () => {
    store().addCaptionCues([{ start: 1, end: 3, text: 'Fine.' }], style)
    const { unmount } = render(<CaptionCheckDialog onClose={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent('Every caption is within the reading limits.')
    expect(screen.queryByRole('list')).toBeNull()
    unmount()

    resetStoreForTest()
    render(<CaptionCheckDialog onClose={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent('There are no captions to check.')
  })

  it('closes with Close and with Escape', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<CaptionCheckDialog onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('CaptionCheckButton (ESCSUITE-569)', () => {
  beforeEach(() => {
    resetStoreForTest()
  })

  it('shows only while a caption track holds a caption', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    const { rerender } = render(<CaptionCheckButton onOpen={onOpen} />)
    expect(screen.queryByRole('button', { name: 'Check captions' })).toBeNull()

    store().addCaptionCues([{ start: 1, end: 3, text: 'Fine.' }], style)
    rerender(<CaptionCheckButton onOpen={onOpen} />)
    await user.click(screen.getByRole('button', { name: 'Check captions' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
