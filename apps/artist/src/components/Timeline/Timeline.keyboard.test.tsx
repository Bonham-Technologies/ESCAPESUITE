// The timeline's clips from the keyboard (ESCSUITE-661), on the real store.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { KeyboardShortcuts } from '../KeyboardShortcuts/KeyboardShortcuts'
import shortcutStyles from '../KeyboardShortcuts/KeyboardShortcuts.module.css'
import { addClip as addClipTo, resetStoreForTest, store } from '../../test/fixtures/projectStore'
import { installResizeObserverDouble, type ResizeObserverDouble } from '../../test/doubles/resizeObserver'
import { useEditorStore } from '../../store/projectStore'
import { Timeline } from './Timeline'
import styles from './Timeline.module.css'

const FRAME = 1 / 30

let resizeObserver: ResizeObserverDouble

beforeEach(() => {
  resizeObserver = installResizeObserverDouble()
  resetStoreForTest()
})

afterEach(() => {
  cleanup()
  resizeObserver.uninstall()
  vi.restoreAllMocks()
})

/** Add a clip, on the first track unless told otherwise. */
const addClip = (id: string, position: number, duration = 2, trackId = store().project.timeline.tracks[0].id) =>
  addClipTo(id, position, duration, trackId)
const list = () => screen.getByRole('listbox', { name: 'Clips on the timeline' })
const clip = (id: string) => store().project.timeline.clips.find((c) => c.id === id)!
const active = () => list().getAttribute('aria-activedescendant')?.replace('timeline-clip-', '') ?? null
const said = () => screen.getByTestId('clip-keys-message').textContent
const undoDepth = () => store().history.past.length

/** Press a key on the list. True when the list claimed it. */
function press(key: string, init: KeyboardEventInit = {}, release = true): boolean {
  const seen = vi.fn()
  window.addEventListener('keydown', seen)
  const event = createEvent.keyDown(list(), { key, ...init })
  fireEvent(list(), event)
  window.removeEventListener('keydown', seen)
  // Claimed means both: no browser default, and no app shortcut.
  expect(event.defaultPrevented).toBe(seen.mock.calls.length === 0)
  if (release) fireEvent.keyUp(list(), { key })
  return event.defaultPrevented
}

/** Tab into the list. */
const enter = () => act(() => list().focus())

describe('one Tab stop', () => {
  it('has no list, and no Tab stop, without clips', () => {
    const { container } = render(<Timeline />)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(container.querySelector(`.${styles.clipList}`)).toHaveAttribute('tabindex', '-1')
    fireEvent.keyDown(container.querySelector(`.${styles.clipList}`)!, { key: 'Enter' })
    expect(store().selectedClipId).toBeNull()
  })

  it('names the list, its rows and its clips', () => {
    addClip('a', 0)
    addClip('b', 3)
    render(<Timeline />)
    expect(list()).toHaveAccessibleDescription(/arrow keys choose a clip/i)
    expect(screen.getByRole('group', { name: 'Track 1' })).toBeInTheDocument()
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      'a 0:02, video, starts at 0 seconds, 2 seconds long',
      'b 0:02, video, starts at 3 seconds, 2 seconds long',
    ])
  })

  it('starts on the selected clip, or on the first', () => {
    addClip('a', 0)
    addClip('b', 3)
    store().setSelectedClipId(null)
    render(<Timeline />)
    expect(active()).toBeNull()
    enter()
    expect(active()).toBe('a')
    act(() => list().blur())
    expect(active()).toBeNull()
    store().setSelectedClipId('b')
    enter()
    expect(active()).toBe('b')
    expect(screen.getByRole('option', { name: /^b / })).toHaveClass(styles.clipActive)
  })

  it('leaves the arrows to the playhead after a click, until a clip key is used', () => {
    addClip('a', 0)
    addClip('b', 3)
    render(<Timeline />)
    fireEvent.mouseDown(screen.getByRole('option', { name: /^a / }))
    act(() => list().focus())
    fireEvent.mouseUp(document)
    expect(active()).toBeNull()
    expect(press('ArrowRight')).toBe(false)
    expect(press('Enter')).toBe(true)
    expect(active()).toBe('a')
    expect(press('ArrowRight')).toBe(true)
    expect(store().selectedClipId).toBe('b')
  })

  it('does not take a press that focused nothing for the next focus', () => {
    vi.useFakeTimers()
    try {
      addClip('a', 0)
      render(<Timeline />)
      fireEvent.mouseDown(screen.getByRole('option'))
      fireEvent.mouseUp(document)
      act(() => void vi.runOnlyPendingTimers())
      enter()
      expect(active()).toBe('a')
    } finally {
      vi.useRealTimers()
    }
  })

  it('comes back from another window as it was', () => {
    addClip('a', 0)
    render(<Timeline />)
    fireEvent.mouseDown(screen.getByRole('option'))
    act(() => list().focus())
    fireEvent.mouseUp(document)
    // The window's blur leaves `document.activeElement` alone.
    fireEvent.blur(list())
    fireEvent.focus(list())
    expect(active()).toBeNull()
  })

  // Any focus that was not a press used to count as Tab, a closing dialog's too.
  describe('comes back from a dialog as it was', () => {
    const app = (isOpen: boolean) => (
      <>
        <Timeline />
        <KeyboardShortcuts isOpen={isOpen} onClose={() => {}} />
      </>
    )
    const throughTheDialog = (rerender: (ui: React.ReactElement) => void) => {
      rerender(app(true))
      expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
      rerender(app(false))
      expect(list()).toHaveFocus()
    }

    beforeEach(() => {
      addClip('a', 0)
      addClip('b', 3)
    })

    it('with the arrows still the playhead\'s after a click', async () => {
      const { rerender } = render(app(false))
      fireEvent.mouseDown(screen.getByRole('option', { name: /^a / }))
      act(() => list().focus())
      fireEvent.mouseUp(document)
      await act(() => new Promise((done) => setTimeout(done, 0)))
      const selected = store().selectedClipId
      throughTheDialog(rerender)
      expect(active()).toBeNull()
      expect(press('ArrowRight')).toBe(false)
      expect(store().selectedClipId).toBe(selected)
      // A Tab away and back is still the way in.
      act(() => list().blur())
      enter()
      expect(active()).toBe('a')
    })

    it('with the clip and the edge the keyboard was on', () => {
      const { rerender } = render(app(false))
      enter()
      press('ArrowRight')
      press('Enter', { shiftKey: true })
      throughTheDialog(rerender)
      expect(active()).toBe('b')
      press('ArrowRight', { altKey: true, shiftKey: true })
      expect(clip('b').timelinePosition).toBeCloseTo(4)
      expect(clip('b').duration).toBeCloseTo(1)
    })
  })

  it('goes to the clip nearest a deleted one', () => {
    addClip('a', 0)
    addClip('b', 3)
    addClip('c', 20)
    store().setSelectedClipId('b')
    render(<Timeline />)
    enter()
    press('ArrowRight')
    press('ArrowLeft')
    store().removeClipFromTimeline('b')
    expect(active()).toBe('a')
  })
})

describe('choosing a clip', () => {
  beforeEach(() => {
    store().addTrack()
    addClip('a', 0)
    addClip('b', 3)
    addClip('low', 3, 2, store().project.timeline.tracks[1].id)
    store().setSelectedClipId('a')
    render(<Timeline />)
    enter()
  })

  it('selects along the row and across the tracks', () => {
    press('ArrowRight')
    expect(store().selectedClipId).toBe('b')
    const across = list().firstElementChild!.querySelector('#timeline-clip-low') ? 'ArrowUp' : 'ArrowDown'
    press(across)
    expect(store().selectedClipId).toBe('low')
    expect(press(across)).toBe(true)
    expect(store().selectedClipId).toBe('low')
  })

  it('moves without selecting with Ctrl, and toggles with Ctrl+Enter', () => {
    press('ArrowRight', { ctrlKey: true })
    expect(active()).toBe('b')
    expect(store().selectedClipId).toBe('a')
    press('Enter', { ctrlKey: true })
    expect([...store().selectedClipIds].sort()).toEqual(['a', 'b'])
    expect(said()).toBe('Added to the selection, 2 selected')
    expect(active()).toBe('b')
    press('Enter', { ctrlKey: true, repeat: true })
    expect(store().selectedClipIds.size).toBe(2)
    press('Enter', { metaKey: true })
    expect(store().selectedClipIds.has('b')).toBe(false)
    expect(said()).toMatch(/^Taken out of the selection/)
    // What is said and what is exposed agree, and the keys stay on the clip.
    expect(screen.getAllByRole('option', { selected: true }).map((o) => o.dataset.clipId)).toEqual(['a'])
    expect(active()).toBe('b')
  })

  it('selects the clip it is on with Enter', () => {
    press('ArrowRight', { ctrlKey: true })
    press('Enter')
    expect(store().selectedClipId).toBe('b')
  })

  it.each([
    [' ', {}], ['Home', {}], ['End', {}], ['Delete', {}], ['Escape', {}], ['z', { ctrlKey: true }],
    ['ArrowLeft', { shiftKey: true }], ['ArrowLeft', { altKey: true, ctrlKey: true }],
    ['Enter', { altKey: true }], ['Enter', { ctrlKey: true, shiftKey: true }],
  ] as [string, KeyboardEventInit][])('leaves %j %j to the app', (key, init) => {
    expect(press(key, init)).toBe(false)
  })
})

describe('moving a clip', () => {
  it('moves a frame, and a second with Shift, one undo entry a press', () => {
    addClip('a', 5)
    render(<Timeline />)
    enter()
    const before = undoDepth()
    press('ArrowRight', { altKey: true })
    expect(clip('a').timelinePosition).toBeCloseTo(5 + FRAME)
    press('ArrowLeft', { altKey: true, shiftKey: true })
    expect(clip('a').timelinePosition).toBeCloseTo(4 + FRAME)
    expect(undoDepth()).toBe(before + 2)
    expect(said()).toBe('Starts at 4.03 seconds')
    store().undo()
    store().undo()
    expect(clip('a').timelinePosition).toBe(5)
  })

  it('is one undo entry for a held key', () => {
    addClip('a', 5)
    render(<Timeline />)
    enter()
    const before = undoDepth()
    press('ArrowRight', { altKey: true }, false)
    for (let i = 0; i < 4; i++) press('ArrowRight', { altKey: true, repeat: true }, false)
    fireEvent.keyUp(list(), { key: 'ArrowRight' })
    expect(clip('a').timelinePosition).toBeCloseTo(5 + 5 * FRAME)
    expect(undoDepth()).toBe(before + 1)
  })

  it.each([
    ['alone', {}],
    ['with Shift still down', { shiftKey: true }],
  ])('does nothing more when Alt comes up before the arrow (%s)', (_name, left) => {
    addClip('a', 5)
    addClip('b', 12)
    store().setSelectedClipId('a')
    render(<Timeline />)
    enter()
    press('ArrowRight', { altKey: true, ...left }, false)
    const moved = clip('a').timelinePosition
    expect(press('ArrowRight', { repeat: true, ...left })).toBe(true)
    expect(store().selectedClipId).toBe('a')
    expect(clip('a').timelinePosition).toBe(moved)
    press('ArrowRight')
    expect(store().selectedClipId).toBe('b')
  })

  it('says so when a clip that moves with it is on a locked track', () => {
    store().addTrack()
    addClip('a', 5)
    addClip('low', 5, 2, store().project.timeline.tracks[1].id)
    store().updateTrack(clip('low').trackId, { locked: true })
    store().selectClipsInRange(['low', 'a'])
    render(<Timeline />)
    enter()
    press('ArrowRight', { altKey: true })
    expect([clip('a'), clip('low')].map((c) => c.timelinePosition)).toEqual([5, 5])
    expect(said()).toBe('A clip that moves with it is on a locked track')
  })

  it('snaps to a neighbour, leaves it by a frame, and will not cross it', () => {
    addClip('a', 0)
    addClip('b', 2.5)
    store().setSelectedClipId('b')
    render(<Timeline />)
    enter()
    press('ArrowLeft', { altKey: true, shiftKey: true })
    expect(clip('b').timelinePosition).toBe(2)
    press('ArrowLeft', { altKey: true })
    expect(clip('b').timelinePosition).toBe(2)
    expect(said()).toBe('No room: another clip is in the way')
    press('ArrowRight', { altKey: true })
    expect(clip('b').timelinePosition).toBeCloseTo(2 + FRAME)
  })

  it('moves the plain step with snapping off, and stops at 0', () => {
    addClip('a', 0)
    addClip('b', 3.5)
    store().setSelectedClipId('b')
    useEditorStore.setState({ snapEnabled: false })
    render(<Timeline />)
    enter()
    press('ArrowLeft', { altKey: true, shiftKey: true })
    expect(clip('b').timelinePosition).toBe(2.5)
    press('ArrowUp')
    press('ArrowLeft')
    expect(store().selectedClipId).toBe('a')
    press('ArrowLeft', { altKey: true })
    expect(clip('a').timelinePosition).toBe(0)
    expect(said()).toBe('Already at the start of the timeline')
  })

  it('moves the whole selection, and selects a clip outside it', () => {
    addClip('a', 0)
    addClip('b', 5)
    addClip('c', 12)
    store().setSelectedClipId('a')
    render(<Timeline />)
    enter()
    press('ArrowRight', { ctrlKey: true })
    press('Enter', { ctrlKey: true })
    press('ArrowRight', { altKey: true, shiftKey: true })
    expect([clip('a'), clip('b'), clip('c')].map((c) => c.timelinePosition)).toEqual([1, 6, 12])
    press('ArrowRight', { ctrlKey: true })
    press('ArrowRight', { altKey: true, shiftKey: true })
    expect([clip('a'), clip('b'), clip('c')].map((c) => c.timelinePosition)).toEqual([1, 6, 13])
    expect(store().selectedClipId).toBe('c')
  })

  it('is one undo entry for a key held on a selection', () => {
    addClip('a', 0)
    addClip('b', 5)
    store().setSelectedClipId('a')
    render(<Timeline />)
    enter()
    press('ArrowRight', { ctrlKey: true })
    press('Enter', { ctrlKey: true })
    const before = undoDepth()
    press('ArrowRight', { altKey: true }, false)
    press('ArrowRight', { altKey: true, repeat: true }, false)
    fireEvent.keyUp(list(), { key: 'ArrowRight' })
    expect(clip('a').timelinePosition).toBeCloseTo(2 * FRAME)
    expect(clip('b').timelinePosition).toBeCloseTo(5 + 2 * FRAME)
    expect(undoDepth()).toBe(before + 1)
    store().undo()
    expect([clip('a'), clip('b')].map((c) => c.timelinePosition)).toEqual([0, 5])
  })

  it('moves to the next track with room, and says when there is none', () => {
    store().addTrack()
    addClip('a', 0)
    render(<Timeline />)
    enter()
    const home = clip('a').trackId
    const first = [...screen.getByRole('listbox').querySelectorAll<HTMLElement>('[data-track-id]')][0].dataset.trackId
    const [away, back] = first === home ? ['ArrowDown', 'ArrowUp'] : ['ArrowUp', 'ArrowDown']
    press(away, { altKey: true })
    expect(clip('a').trackId).not.toBe(home)
    expect(said()).toMatch(/^Moved to Track/)
    expect(active()).toBe('a')
    press(away, { altKey: true })
    expect(said()).toMatch(/^No track (above|below) has room/)
    press(back, { altKey: true, repeat: true })
    expect(clip('a').trackId).not.toBe(home)
  })

  it('selects a clip on a locked track and leaves it where it is', () => {
    addClip('a', 5)
    store().updateTrack(clip('a').trackId, { locked: true })
    render(<Timeline />)
    enter()
    store().setSelectedClipId(null)
    press('ArrowRight', { altKey: true })
    expect(clip('a').timelinePosition).toBe(5)
    expect(store().selectedClipId).toBe('a')
    expect(said()).toBe('The track is locked')
    press('ArrowUp', { altKey: true, repeat: true })
    expect(clip('a').timelinePosition).toBe(5)
  })
})

describe('trimming a clip', () => {
  const part = () => press('Enter', { shiftKey: true })

  it('switches between the clip, its start and its end', () => {
    addClip('a', 5)
    render(<Timeline />)
    enter()
    const handles = () =>
      [...screen.getByRole('option').querySelectorAll(`.${styles.trimHandle}`)].map((h) => h.classList.contains(styles.trimHandleActive))
    part()
    expect([said(), ...handles()]).toEqual(['Trimming the start', true, false])
    part()
    expect([said(), ...handles()]).toEqual(['Trimming the end', false, true])
    part()
    expect([said(), ...handles()]).toEqual(['Moving the clip', false, false])
  })

  it('trims both ends, one undo entry a hold, and says when an end is reached', () => {
    addClip('a', 5, 4)
    render(<Timeline />)
    enter()
    const before = undoDepth()
    part()
    press('ArrowRight', { altKey: true, shiftKey: true })
    expect(clip('a')).toMatchObject({ timelinePosition: 6, startTime: 1, duration: 3 })
    expect(said()).toBe('Starts at 6 seconds, 3 seconds long')
    part()
    press('ArrowLeft', { altKey: true, shiftKey: true }, false)
    press('ArrowLeft', { altKey: true, shiftKey: true, repeat: true }, false)
    fireEvent.keyUp(list(), { key: 'ArrowLeft' })
    expect(clip('a').duration).toBeCloseTo(1)
    expect(undoDepth()).toBe(before + 2)
    for (let i = 0; i < 3; i++) press('ArrowLeft', { altKey: true, shiftKey: true })
    expect(clip('a').duration).toBeGreaterThan(0)
    expect(said()).toBe("The end can't go further left")
  })

  it('stops at the neighbour, and closes the gap with the ripple tool', () => {
    addClip('a', 0)
    addClip('b', 2)
    store().setSelectedClipId('a')
    render(<Timeline />)
    enter()
    part()
    part()
    press('ArrowRight', { altKey: true, shiftKey: true })
    expect(clip('a').duration).toBe(2)
    expect(said()).toBe("The end can't go further right")
    store().setActiveTool('ripple')
    const before = undoDepth()
    press('ArrowRight', { altKey: true, shiftKey: true }, false)
    press('ArrowRight', { altKey: true, shiftKey: true, repeat: true }, false)
    fireEvent.keyUp(list(), { key: 'ArrowRight' })
    expect(clip('a').duration).toBeCloseTo(4)
    expect(clip('b').timelinePosition).toBeCloseTo(4)
    expect(undoDepth()).toBe(before + 1)
  })

  it('goes back to moving on another clip', () => {
    addClip('a', 0)
    addClip('b', 5)
    store().setSelectedClipId('a')
    render(<Timeline />)
    enter()
    part()
    press('ArrowRight')
    press('ArrowRight', { altKey: true, shiftKey: true })
    expect(clip('b')).toMatchObject({ timelinePosition: 6, duration: 2 })
  })
})

describe('keeping the clip in view', () => {
  it('scrolls to a clip outside the visible part, and mounts it', () => {
    addClip('a', 0)
    addClip('far', 200)
    store().setSelectedClipId('a')
    const { container } = render(<Timeline />)
    const area = container.querySelector<HTMLElement>(`.${styles.trackContainer}`)!
    Object.defineProperty(area, 'clientWidth', { value: 500 })
    Object.defineProperty(area, 'clientHeight', { value: 40 })
    enter()
    press('ArrowRight')
    expect(active()).toBe('far')
    expect(document.getElementById('timeline-clip-far')).not.toBeNull()
    // 200 to 202 s at 50 px a second, with 24 px beside it.
    expect(area.scrollLeft).toBe(202 * 50 - 500 + 24)
    press('ArrowLeft')
    expect(area.scrollLeft).toBe(0)
  })

  it('follows the end being trimmed of a clip wider than the view, and the row', () => {
    store().addTrack()
    addClip('long', 0, 28)
    addClip('low', 0, 2, store().project.timeline.tracks[1].id)
    store().setSelectedClipId('long')
    const { container } = render(<Timeline />)
    const area = container.querySelector<HTMLElement>(`.${styles.trackContainer}`)!
    Object.defineProperty(area, 'clientWidth', { value: 500 })
    Object.defineProperty(area, 'clientHeight', { value: 40 })
    enter()
    expect(area.scrollLeft).toBe(0)
    press('Enter', { shiftKey: true })
    press('Enter', { shiftKey: true })
    expect(area.scrollLeft).toBe(28 * 50 - 500 + 24)
    const down = area.scrollTop
    press('ArrowDown')
    press('ArrowUp')
    press(down === 0 ? 'ArrowDown' : 'ArrowUp')
    expect(area.scrollTop).not.toBe(down)
  })
})

it('binds every row the shortcuts sheet lists for it', () => {
  addClip('a', 5)
  addClip('b', 12)
  store().setSelectedClipId('a')
  render(<Timeline />)
  const sheet = render(<KeyboardShortcuts isOpen onClose={vi.fn()} />)
  const group = [...sheet.container.ownerDocument.querySelectorAll(`.${shortcutStyles.group}`)]
    .find((g) => g.querySelector('h3')!.textContent === 'Timeline Clips')!
  const rows = [...group.querySelectorAll(`.${shortcutStyles.shortcutRow}`)]
    .map((row) => [...row.querySelectorAll('kbd')].map((k) => k.textContent!))
  expect(rows).toHaveLength(15)
  const KEY: Record<string, string> = { '←': 'ArrowLeft', '→': 'ArrowRight', '↑': 'ArrowUp', '↓': 'ArrowDown' }
  enter()
  const unbound = rows.filter((keys) => {
    const key = keys[keys.length - 1]
    return !press(KEY[key] ?? key, {
      altKey: keys.includes('Alt'), shiftKey: keys.includes('Shift'), ctrlKey: keys.includes('Ctrl'),
    })
  })
  expect(unbound).toEqual([])
})
