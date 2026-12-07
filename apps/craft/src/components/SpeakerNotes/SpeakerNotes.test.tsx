// Speaker notes (ESCSUITE-533): the box on the page and in the Float controls
// window, what each says about itself, and that typing keeps the notes on the
// device.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SpeakerNotes, NOT_RECORDED_HINT } from './SpeakerNotes'
import { useRecorderStore } from '../../store/recorderStore'
import { SPEAKER_NOTES_KEY } from '../../core/speakerNotes'

beforeEach(() => {
  localStorage.clear()
  useRecorderStore.setState({ speakerNotes: '' })
})

afterEach(() => {
  localStorage.clear()
})

function notesBox() {
  return screen.getByRole('textbox', { name: 'Speaker notes' })
}

describe('SpeakerNotes on the page', () => {
  it('is a labelled section whose box says it stays on the device and is not recorded', () => {
    render(<SpeakerNotes variant="page" />)

    expect(screen.getByRole('region', { name: 'Speaker notes' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Speaker notes' })).toBeInTheDocument()
    expect(notesBox()).toHaveAccessibleDescription(NOT_RECORDED_HINT)
    expect(NOT_RECORDED_HINT).toBe('Stays on this device and isn’t recorded.')
  })

  it('keeps what is typed in the store and on the device', async () => {
    render(<SpeakerNotes variant="page" />)

    await userEvent.type(notesBox(), 'Intro{Enter}Then the demo')

    expect(useRecorderStore.getState().speakerNotes).toBe('Intro\nThen the demo')
    expect(localStorage.getItem(SPEAKER_NOTES_KEY)).toBe('Intro\nThen the demo')
  })

  it('shows the notes it starts with', () => {
    useRecorderStore.setState({ speakerNotes: 'Remembered script' })
    render(<SpeakerNotes variant="page" />)

    expect(notesBox()).toHaveValue('Remembered script')
  })

  it('points at Float controls, and at what a whole-screen recording shows, where the window can open', () => {
    render(<SpeakerNotes variant="page" canFloat />)

    expect(notesBox()).toHaveAccessibleDescription(
      `${NOT_RECORDED_HINT} Float controls shows them on top of what you record; record a window or a tab, not your whole screen, to keep them out of view.`
    )
  })

  it('steps aside, saying where the notes are, while the Float controls window shows them', () => {
    useRecorderStore.setState({ speakerNotes: 'Remembered script' })
    render(<SpeakerNotes variant="page" canFloat floatState="notes" />)

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByText('Remembered script')).not.toBeInTheDocument()
    expect(screen.getByText('Your notes are in the Float controls window.')).toBeInTheDocument()
    expect(screen.getByText(NOT_RECORDED_HINT)).toBeInTheDocument()
  })

  it('stays on the page, saying how to float it, when the window opened with no notes', () => {
    render(<SpeakerNotes variant="page" canFloat floatState="controls-only" />)

    expect(notesBox()).toHaveAccessibleDescription(
      `${NOT_RECORDED_HINT} Close and reopen Float controls to read them there.`
    )
  })
})

describe('SpeakerNotes in the Float controls window', () => {
  it('is the same labelled box, bound to the same notes', async () => {
    useRecorderStore.setState({ speakerNotes: 'Intro' })
    render(<SpeakerNotes variant="floating" />)

    expect(screen.getByRole('region', { name: 'Speaker notes' })).toBeInTheDocument()
    expect(notesBox()).toHaveValue('Intro')
    expect(notesBox()).toHaveAccessibleDescription(NOT_RECORDED_HINT)

    await userEvent.type(notesBox(), '!')
    expect(useRecorderStore.getState().speakerNotes).toBe('Intro!')
  })
})
