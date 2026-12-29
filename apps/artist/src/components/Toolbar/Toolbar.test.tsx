import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toolbar } from './Toolbar'
import { useEditorStore } from '../../store/projectStore'
import { resetStoreForTest, store, addClip } from '../../test/fixtures/projectStore'
import styles from './Toolbar.module.css'

const button = (title: RegExp | string) => screen.getByTitle(title)

function renderToolbar() {
  const onShowShortcuts = vi.fn()
  const view = render(<Toolbar onShowShortcuts={onShowShortcuts} />)
  return { ...view, onShowShortcuts }
}

/** Two clips on separate tracks, both selected. */
function selectTwoClips() {
  addClip('clip1', 0, 2)
  store().addTrack()
  const secondTrack = store().project.timeline.tracks[1]
  addClip('clip2', 0, 2, secondTrack.id)
  store().selectClipsInRange(['clip1', 'clip2'])
}

describe('Toolbar', () => {
  beforeEach(() => {
    resetStoreForTest()
  })

  describe('tools', () => {
    it('starts on the selection tool', () => {
      renderToolbar()

      expect(store().activeTool).toBe('select')
      expect(button(/Selection Tool/)).toHaveClass(styles.active)
      expect(button(/Razor Tool/)).not.toHaveClass(styles.active)
    })

    it('switches to the razor tool', async () => {
      const user = userEvent.setup()
      renderToolbar()

      await user.click(button(/Razor Tool/))

      expect(store().activeTool).toBe('razor')
      expect(button(/Razor Tool/)).toHaveClass(styles.active)
    })

    it('switches to the ripple tool', async () => {
      const user = userEvent.setup()
      renderToolbar()

      await user.click(button(/Ripple Edit/))

      expect(store().activeTool).toBe('ripple')
      expect(button(/Ripple Edit/)).toHaveClass(styles.active)
    })

    it('switches back to the selection tool', async () => {
      const user = userEvent.setup()
      store().setActiveTool('razor')
      renderToolbar()

      await user.click(button(/Selection Tool/))

      expect(store().activeTool).toBe('select')
    })
  })

  // ESCSUITE-491: the chords answer Ctrl or Cmd, so the tooltip names the
  // platform's own modifier and the button's name spells it out.
  describe('history hints', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('shows ⌘ on a Mac, and names the buttons with Command', () => {
      vi.stubGlobal('navigator', { ...navigator, platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)' })
      renderToolbar()

      expect(screen.getByRole('button', { name: 'Undo (Command+Z)' })).toHaveAttribute('title', 'Undo (⌘Z)')
      expect(screen.getByRole('button', { name: 'Redo (Command+Y)' })).toHaveAttribute('title', 'Redo (⌘Y)')
    })

    it('shows Ctrl anywhere else, and names the buttons with Control', () => {
      vi.stubGlobal('navigator', { ...navigator, platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })
      renderToolbar()

      expect(screen.getByRole('button', { name: 'Undo (Control+Z)' })).toHaveAttribute('title', 'Undo (Ctrl+Z)')
      expect(screen.getByRole('button', { name: 'Redo (Control+Y)' })).toHaveAttribute('title', 'Redo (Ctrl+Y)')
    })
  })

  describe('history', () => {
    it('disables undo and redo with nothing in the history', () => {
      useEditorStore.setState({ history: { past: [], future: [] } })
      renderToolbar()

      expect(button(/Undo/)).toBeDisabled()
      expect(button(/Redo/)).toBeDisabled()
    })

    it('offers undo as soon as a marker is deleted, which leaves the project as it was (ESCSUITE-732)', () => {
      const marker = store().addMarker(1, 'Intro')
      renderToolbar()
      expect(button(/Undo/)).toBeDisabled()

      act(() => store().removeMarker(marker.id))
      expect(button(/Undo/)).toBeEnabled()

      act(() => store().undo())
      expect(button(/Undo/)).toBeDisabled()
      expect(button(/Redo/)).toBeEnabled()
    })

    it('undoes the last edit', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      renderToolbar()

      expect(button(/Undo/)).toBeEnabled()
      await user.click(button(/Undo/))

      expect(store().project.timeline.clips).toHaveLength(0)
    })

    it('redoes an undone edit', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      store().undo()
      renderToolbar()

      expect(button(/Redo/)).toBeEnabled()
      await user.click(button(/Redo/))

      expect(store().project.timeline.clips.map((c) => c.id)).toEqual(['clip1'])
    })
  })

  describe('toggles', () => {
    it('turns snapping off and back on', async () => {
      const user = userEvent.setup()
      renderToolbar()

      expect(button(/Snapping On/)).toHaveTextContent('On')
      await user.click(button(/Snapping On/))
      expect(store().snapEnabled).toBe(false)
      expect(button(/Snapping Off/)).toHaveTextContent('Off')

      await user.click(button(/Snapping Off/))
      expect(store().snapEnabled).toBe(true)
    })

    it('turns loop playback on and back off', async () => {
      const user = userEvent.setup()
      renderToolbar()

      expect(button(/Loop Playback Off/)).toHaveTextContent('Off')
      await user.click(button(/Loop Playback Off/))
      expect(store().loopPlayback).toBe(true)
      expect(button(/Loop Playback On/)).toHaveTextContent('On')

      await user.click(button(/Loop Playback On/))
      expect(store().loopPlayback).toBe(false)
    })
  })

  it('adds a marker at the playhead', async () => {
    const user = userEvent.setup()
    store().setCurrentTime(3.5)
    renderToolbar()

    await user.click(button(/Add Marker at Playhead/))

    expect(store().markers.map((m) => m.time)).toEqual([3.5])
  })

  describe('in and out points', () => {
    it('sets the in point at the playhead and shows it in the tooltip', async () => {
      const user = userEvent.setup()
      store().setCurrentTime(2)
      renderToolbar()

      await user.click(button(/Set in point/))

      expect(store().inPoint).toBe(2)
      expect(button(/Set in point/).title).toBe('Set in point (I) — 00:02.000')
      expect(button(/Set in point/)).toHaveClass(styles.active)
    })

    it('sets the out point at the playhead', async () => {
      const user = userEvent.setup()
      store().setCurrentTime(5)
      renderToolbar()

      await user.click(button(/Set out point/))

      expect(store().outPoint).toBe(5)
      expect(button(/Set out point/).title).toBe('Set out point (O) — 00:05.000')
    })

    it('clicking the in point again at the same playhead clears both points', async () => {
      const user = userEvent.setup()
      store().setCurrentTime(2)
      renderToolbar()

      await user.click(button(/Set in point/))
      await user.click(button(/Set in point/))

      expect(store().inPoint).toBeNull()
      expect(store().outPoint).toBeNull()
    })

    it('clicking the out point again at the same playhead clears both points', async () => {
      const user = userEvent.setup()
      store().setCurrentTime(4)
      renderToolbar()

      await user.click(button(/Set out point/))
      await user.click(button(/Set out point/))

      expect(store().outPoint).toBeNull()
    })

    it('offers a clear button only once a point is set', async () => {
      const user = userEvent.setup()
      store().setCurrentTime(1)
      renderToolbar()

      expect(screen.queryByTitle('Clear in/out points')).not.toBeInTheDocument()

      await user.click(button(/Set in point/))
      await user.click(screen.getByTitle('Clear in/out points'))

      expect(store().inPoint).toBeNull()
      expect(screen.queryByTitle('Clear in/out points')).not.toBeInTheDocument()
    })
  })

  describe('Silence section (ESCSUITE-612)', () => {
    const silenceButton = () => screen.queryByRole('button', { name: 'Silence section' })

    it('is offered only while both points are set', () => {
      addClip('clip1', 0, 5)
      renderToolbar()
      expect(silenceButton()).not.toBeInTheDocument()
      store().setInPoint(1)
      expect(silenceButton()).not.toBeInTheDocument()
      store().setOutPoint(2)
      expect(silenceButton()).toBeInTheDocument()
    })

    it('silences the range as one undo step and says what it did', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 5)
      store().setInPoint(1)
      store().setOutPoint(2)
      const onNotify = vi.fn()
      render(<Toolbar onShowShortcuts={vi.fn()} onNotify={onNotify} />)
      const steps = store().history.past.length

      await user.click(silenceButton()!)

      expect(store().project.timeline.clips.map((c) => c.name).sort()).toEqual(['clip1', 'clip1', 'clip1 (silenced)'])
      expect(store().history.past).toHaveLength(steps + 1)
      expect(onNotify).toHaveBeenCalledWith('Silenced 00:01.000–00:02.000.', 'success')
    })

    it('clears the points it silenced between, and keeps the focus in the group (ESCSUITE-675)', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 5)
      store().setInPoint(1)
      store().setOutPoint(2)
      renderToolbar()

      await user.click(silenceButton()!)

      expect(store().inPoint).toBeNull()
      expect(store().outPoint).toBeNull()
      expect(silenceButton()).not.toBeInTheDocument()
      expect(button(/Set in point/)).toHaveFocus()

      act(() => store().undo())
      expect(silenceButton()).toBeInTheDocument()
    })

    it('says why when a locked track holds it back', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 5)
      store().updateTrack(store().project.timeline.tracks[0].id, { locked: true })
      store().setInPoint(1)
      store().setOutPoint(2)
      const onNotify = vi.fn()
      render(<Toolbar onShowShortcuts={vi.fn()} onNotify={onNotify} />)

      await user.click(silenceButton()!)

      expect(onNotify).toHaveBeenCalledWith('Nothing was silenced: unlock Track 1 first.', 'error')
      // Nothing was done, so the section stays marked for the next try.
      expect(silenceButton()).toHaveFocus()
      expect(store().project.timeline.clips).toHaveLength(1)
    })
  })

  describe('multi-selection actions', () => {
    it('hides the group until more than one clip is selected', () => {
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      renderToolbar()

      expect(screen.queryByText(/clips selected/)).not.toBeInTheDocument()
    })

    it('reports how many clips are selected', () => {
      selectTwoClips()
      renderToolbar()

      expect(screen.getByText('2 clips selected')).toBeInTheDocument()
    })

    it('mutes the tracks holding the selected clips', async () => {
      const user = userEvent.setup()
      selectTwoClips()
      renderToolbar()

      await user.click(screen.getByTitle('Mute selected clips'))

      expect(store().project.timeline.tracks.map((t) => t.muted)).toEqual([true, true])
    })

    it('unmutes the tracks holding the selected clips', async () => {
      const user = userEvent.setup()
      selectTwoClips()
      store().muteSelectedClips()
      renderToolbar()

      await user.click(screen.getByTitle('Unmute selected clips'))

      expect(store().project.timeline.tracks.map((t) => t.muted)).toEqual([false, false])
    })

    it('deletes every selected clip', async () => {
      const user = userEvent.setup()
      selectTwoClips()
      renderToolbar()

      await user.click(screen.getByTitle(/Delete selected clips/))

      expect(store().project.timeline.clips).toHaveLength(0)
    })

    it('disables Delete while a selected clip sits on a locked track, and says why (ESCSUITE-91)', () => {
      selectTwoClips()
      const lockedTrack = store().project.timeline.clips[0].trackId
      store().updateTrack(lockedTrack, { locked: true })
      renderToolbar()

      const del = screen.getByTitle('Track is locked')
      expect(del).toBeDisabled()
      expect(screen.queryByTitle(/Delete selected clips/)).not.toBeInTheDocument()
      // Mute writes a track property, which the lock does not freeze.
      expect(screen.getByTitle('Mute selected clips')).toBeEnabled()
    })

    it('still mutes the tracks of a selection that touches a locked track', async () => {
      const user = userEvent.setup()
      selectTwoClips()
      store().updateTrack(store().project.timeline.clips[0].trackId, { locked: true })
      renderToolbar()

      await user.click(screen.getByTitle('Mute selected clips'))

      expect(store().project.timeline.tracks.map((t) => t.muted)).toEqual([true, true])
    })

    it('enables Delete again once the track is unlocked', () => {
      selectTwoClips()
      const lockedTrack = store().project.timeline.clips[0].trackId
      store().updateTrack(lockedTrack, { locked: true })
      renderToolbar()
      expect(screen.getByTitle('Track is locked')).toBeDisabled()

      store().updateTrack(lockedTrack, { locked: false })

      expect(screen.getByTitle(/Delete selected clips/)).toBeEnabled()
    })

    it('clears the selection', async () => {
      const user = userEvent.setup()
      selectTwoClips()
      renderToolbar()

      await user.click(screen.getByRole('button', { name: 'Clear' }))

      expect(useEditorStore.getState().selectedClipIds.size).toBe(0)
      expect(screen.queryByText(/clips selected/)).not.toBeInTheDocument()
    })
  })

  it('asks the host to show the shortcuts sheet', async () => {
    const user = userEvent.setup()
    const { onShowShortcuts } = renderToolbar()

    await user.click(screen.getByRole('button', { name: /Shortcuts/ }))

    expect(onShowShortcuts).toHaveBeenCalledTimes(1)
  })

  it('is a landmark named "Editing tools" that holds every tool (ESCSUITE-415)', () => {
    renderToolbar()

    const region = screen.getByRole('region', { name: 'Editing tools' })
    expect(region).toHaveClass(styles.toolbar)
    expect(region).toContainElement(button(/Selection Tool/))
    expect(region).toContainElement(screen.getByRole('button', { name: /Shortcuts/ }))
  })
})
