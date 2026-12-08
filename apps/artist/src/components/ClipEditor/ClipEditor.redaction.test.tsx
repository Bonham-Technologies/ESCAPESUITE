// ESCSUITE-565: Redact in the real inspector, wired to the real store. Add one
// from the empty panel, see that nothing in it can make it see-through, and
// turn a blur region into one.
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ClipEditor } from './ClipEditor'
import { resetStoreForTest, store } from '../../test/fixtures/projectStore'
import { rowControl } from '../../test/domQueries'

const selected = () => store().project.timeline.clips.find((c) => c.id === store().selectedClipId)!

beforeEach(() => {
  resetStoreForTest()
})

describe('ClipEditor: Redact', () => {
  it('adds an opaque box from the empty panel and selects it', async () => {
    const user = userEvent.setup()
    render(<ClipEditor />)

    await user.click(screen.getByRole('button', { name: 'Redact' }))

    expect(selected()).toMatchObject({
      name: 'Redact',
      overlayType: 'shape',
      shapeData: { type: 'rectangle', fillColor: '#000000ff', redact: true },
      transform: { opacity: 1 },
    })
    // Its inspector: the opacity slider is held at 100%.
    expect(rowControl('Opacity')).toBeDisabled()
    fireEvent.change(rowControl('Opacity'), { target: { value: '0.3' } })
    expect(selected().transform.opacity).toBe(1)
  })

  it('turns a blur region into a redaction of the same box', async () => {
    const user = userEvent.setup()
    store().addShapeOverlayClip({ type: 'blur', x: 0.3, y: 0.4, width: 0.25, height: 0.1 })
    render(<ClipEditor />)

    expect(screen.getByRole('note')).toHaveTextContent(/not safe for secrets/)
    await user.click(screen.getByRole('button', { name: 'Convert to Redact' }))

    expect(selected()).toMatchObject({
      name: 'Redact',
      shapeData: { type: 'rectangle', redact: true, fillColor: '#000000ff', x: 0.3, y: 0.4, width: 0.25, height: 0.1 },
    })
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    expect(screen.getByText(/A solid box/)).toBeInTheDocument()
  })
})
