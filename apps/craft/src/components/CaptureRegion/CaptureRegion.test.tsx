import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RegionSelector } from './RegionSelector'
import { RegionSetting, REGION_NEEDS_SCREEN_REASON } from './RegionSetting'
import { useRecorderStore } from '../../store/recorderStore'
import { defaultConfig } from '../../store/types'

beforeEach(() => {
  useRecorderStore.setState({ config: { ...defaultConfig }, captureRegion: null, framing: null })
})

describe('RegionSetting', () => {
  const box = () => screen.getByRole('checkbox', { name: 'Record only a region of the screen' })

  it('is off by default and turns the setting on for the session', async () => {
    render(<RegionSetting disabled={false} />)
    expect(box()).not.toBeChecked()
    expect(screen.getByText('Records everything you share.')).toBeInTheDocument()

    await userEvent.click(box())

    expect(useRecorderStore.getState().config.recordRegion).toBe(true)
    expect(box()).toBeChecked()
    expect(box()).toHaveAccessibleDescription(
      'After you choose what to share, draw the region on the preview. Nothing outside it is saved.'
    )
  })

  it('is disabled, and says why, when there is no screen to crop', () => {
    useRecorderStore.setState({ config: { ...defaultConfig, screenEnabled: false, recordRegion: true } })
    render(<RegionSetting disabled={false} />)
    expect(box()).toBeDisabled()
    expect(box()).not.toBeChecked()
    expect(box()).toHaveAccessibleDescription(REGION_NEEDS_SCREEN_REASON)
  })

  it('is frozen while a take is under way', () => {
    render(<RegionSetting disabled />)
    expect(box()).toBeDisabled()
  })
})

describe('RegionSelector', () => {
  const field = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement
  const values = () => ['Left', 'Top', 'Width', 'Height'].map((name) => field(name).value)

  function renderSelector(framing = { sourceWidth: 640, sourceHeight: 360 }) {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    act(() => useRecorderStore.setState({ framing }))
    render(<RegionSelector onConfirm={onConfirm} onCancel={onCancel} />)
    return { onConfirm, onCancel }
  }

  // QC, ESCSUITE-566: the size the step starts with can be a guess until the
  // preview's first frame, and a shared window can be resized while the
  // region is drawn; the step starts again for the real size.
  it('starts again for the real size when the size of what was shared changes', () => {
    renderSelector({ sourceWidth: 1920, sourceHeight: 1080 })
    expect(values()).toEqual(['0', '0', '1920', '1080'])

    act(() => useRecorderStore.setState({ framing: { sourceWidth: 2560, sourceHeight: 1440 } }))

    expect(values()).toEqual(['0', '0', '2560', '1440'])
    expect(screen.getByText(/pixels of what you shared \(2560 × 1440\)/)).toBeInTheDocument()
  })

  it('puts its form in the host under the preview when given one, so it covers none of the picture', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    act(() => useRecorderStore.setState({ framing: { sourceWidth: 640, sourceHeight: 360 } }))
    const { container } = render(<RegionSelector onConfirm={() => {}} onCancel={() => {}} panelHost={host} />)

    expect(host.querySelector('form')).not.toBeNull()
    expect(container.querySelector('form')).toBeNull()
    host.remove()
  })

  it('reads an emptied field as 0, fitted to what can be recorded', async () => {
    renderSelector()
    const user = userEvent.setup()
    await user.clear(field('Width'))
    await user.tab()
    expect(values()).toEqual(['0', '0', '32', '360'])
  })

  it('draws nothing when the pointer moves without having been pressed on the picture', () => {
    renderSelector()
    const surface = screen.getByTestId('region-surface')
    fireEvent.pointerMove(surface, { clientX: 300, clientY: 200, pointerId: 1 })
    expect(values()).toEqual(['0', '0', '640', '360'])
  })

  it('draws nothing while no take is waiting for a region', () => {
    const { container } = render(<RegionSelector onConfirm={() => {}} onCancel={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('starts from the whole source, with the first field focused', () => {
    renderSelector()
    expect(screen.getByRole('form', { name: 'Choose the region to record' })).toBeInTheDocument()
    expect(values()).toEqual(['0', '0', '640', '360'])
    expect(field('Left')).toHaveFocus()
    expect(screen.getByText('Recording the whole of what you shared.')).toBeInTheDocument()
  })

  it('starts from the region remembered this session, fitted to this source', () => {
    useRecorderStore.setState({ captureRegion: { x: 0.5, y: 0, width: 0.5, height: 1 } })
    renderSelector({ sourceWidth: 1280, sourceHeight: 720 })
    expect(values()).toEqual(['640', '0', '640', '720'])
  })

  it('is set from the keyboard alone: type the fields, then press Enter', async () => {
    const { onConfirm } = renderSelector()
    const user = userEvent.setup()
    // Width first: a left edge of 320 leaves room only for a region 320 wide.
    await user.clear(field('Width'))
    await user.type(field('Width'), '320')
    await user.clear(field('Left'))
    await user.type(field('Left'), '320')
    await user.tab()
    expect(screen.getByText('Recording 320 × 360 pixels, 320 from the left and 0 from the top.')).toBeInTheDocument()

    await user.type(field('Height'), '{Enter}')

    expect(onConfirm).toHaveBeenCalledWith({ x: 0.5, y: 0, width: 0.5, height: 1 })
  })

  it('fits a typed value to what can be recorded when the field is left', async () => {
    renderSelector()
    const user = userEvent.setup()
    await user.clear(field('Width'))
    await user.type(field('Width'), '301')
    await user.clear(field('Left'))
    await user.type(field('Left'), '9999')
    await user.tab()
    expect(values()).toEqual(['338', '0', '302', '360'])
  })

  it('resets to the whole screen, which records with no region at all', async () => {
    useRecorderStore.setState({ captureRegion: { x: 0.5, y: 0, width: 0.5, height: 1 } })
    const { onConfirm } = renderSelector()
    await userEvent.click(screen.getByRole('button', { name: 'Reset to whole screen' }))
    expect(values()).toEqual(['0', '0', '640', '360'])
    await userEvent.click(screen.getByRole('button', { name: 'Record this region' }))
    expect(onConfirm).toHaveBeenCalledWith(null)
  })

  it('calls the take off from its own Cancel', async () => {
    const { onCancel, onConfirm } = renderSelector()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('calls the take off with Escape from a field', async () => {
    const { onCancel } = renderSelector()
    await userEvent.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('draws the region with a drag over the letterboxed picture', () => {
    renderSelector()
    const surface = screen.getByTestId('region-surface')
    // A 400×400 surface shows a 640×360 source 400×225, 87.5 px down.
    surface.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400, x: 0, y: 0, toJSON() {} }) as DOMRect
    fireEvent.pointerDown(surface, { clientX: 200, clientY: 87.5, pointerId: 1 })
    fireEvent.pointerMove(surface, { clientX: 300, clientY: 200, pointerId: 1 })
    fireEvent.pointerUp(surface, { clientX: 400, clientY: 312.5, pointerId: 1 })

    expect(values()).toEqual(['320', '0', '320', '360'])
  })

  it('keeps the region when the picture is only clicked, not dragged', () => {
    useRecorderStore.setState({ captureRegion: { x: 0.5, y: 0, width: 0.5, height: 1 } })
    renderSelector()
    const surface = screen.getByTestId('region-surface')
    surface.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400, x: 0, y: 0, toJSON() {} }) as DOMRect
    fireEvent.pointerDown(surface, { clientX: 100, clientY: 150, pointerId: 1 })
    fireEvent.pointerMove(surface, { clientX: 101, clientY: 151, pointerId: 1 })
    fireEvent.pointerUp(surface, { clientX: 101, clientY: 151, pointerId: 1 })

    expect(values()).toEqual(['320', '0', '320', '360'])
  })
})
