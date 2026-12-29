// Every global keyboard shortcut App installs on window.
//
// The handler reads e.key and the modifier flags directly, so the tests
// dispatch precise KeyboardEvents rather than typing: a chord like
// Ctrl+Shift+Z has to arrive with exactly those flags, and user-event's
// key mapping would decide for itself whether that is 'z' or 'Z'.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEditorStore } from './store/projectStore'
import { resetStoreForTest, store, addClip } from './test/fixtures/projectStore'
import { renderApp, settleApp } from './test/renderApp'
import { installCanvasDouble, uninstallCanvasDouble } from './test/doubles/canvas'
import { installMediaPlaybackStubs } from './test/doubles/media'
import { saveProject, showOpenProjectDialog } from './core/projectManager'

vi.mock('./core/storage', async () => (await import('./test/appDoubles')).storageDouble())
vi.mock('./core/projectManager', async () =>
  (await import('./test/appDoubles')).projectManagerDouble()
)
vi.mock('./utils/integration', async () => (await import('./test/appDoubles')).integrationDouble())
vi.mock('./core/videoProcessor', async () =>
  (await import('./test/appDoubles')).videoProcessorDouble()
)

// jsdom's <video> pause()/play()/load() only report "Not implemented" to the
// virtual console, and the preview player pauses on every clip change. Patch
// them for the whole file — including the unmount that testing-library's
// cleanup triggers, which is outside any afterEach this file could own.
installMediaPlaybackStubs()

interface Chord {
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
}

/** Send a key to the window the way a browser would while nothing is focused. */
const press = (key: string, chord: Chord = {}) => fireEvent.keyDown(window, { key, ...chord })

const notification = () => screen.queryByRole('status')?.textContent

describe('App keyboard shortcuts', () => {
  beforeEach(() => {
    resetStoreForTest()
    store().clearHistory()
    installCanvasDouble()
  })

  afterEach(() => {
    uninstallCanvasDouble()
    vi.clearAllMocks()
  })

  describe('the typing guard', () => {
    it('ignores a shortcut aimed at a text field', async () => {
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      await renderApp()

      fireEvent.keyDown(screen.getByLabelText('Project name'), { key: 'Delete' })

      expect(store().project.timeline.clips).toHaveLength(1)
    })

    it('ignores a shortcut aimed at a textarea', async () => {
      const clip = store().addTextOverlayClip()!
      await renderApp()
      const textarea = screen.getByPlaceholderText('Enter text...')

      fireEvent.keyDown(textarea, { key: 'Delete' })
      fireEvent.keyDown(textarea, { key: 'm' })

      expect(store().project.timeline.clips.map((c) => c.id)).toEqual([clip.id])
      expect(store().markers).toHaveLength(0)
    })
  })

  describe('undo and redo', () => {
    beforeEach(() => {
      addClip('clip1', 0, 2)
    })

    it('undoes the last edit with ctrl+z', async () => {
      await renderApp()

      press('z', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(0)
      expect(notification()).toBe('Undo')
    })

    it('undoes with cmd+z as well', async () => {
      await renderApp()

      press('z', { metaKey: true })

      expect(store().project.timeline.clips).toHaveLength(0)
    })

    it('does nothing when there is nothing to undo', async () => {
      store().clearHistory()
      await renderApp()

      press('z', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
      expect(notification()).toBeUndefined()
    })

    it('redoes with ctrl+shift+z', async () => {
      await renderApp()
      press('z', { ctrlKey: true })

      press('z', { ctrlKey: true, shiftKey: true })
      // The restored clip sends the preview back to its media; let that land.
      await settleApp()

      expect(store().project.timeline.clips).toHaveLength(1)
      expect(notification()).toBe('Redo')
    })

    it('redoes with ctrl+y', async () => {
      await renderApp()
      press('z', { ctrlKey: true })

      press('y', { ctrlKey: true })
      await settleApp()

      expect(store().project.timeline.clips).toHaveLength(1)
    })

    it('does nothing when there is nothing to redo', async () => {
      await renderApp()

      press('y', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
      expect(notification()).toBeUndefined()
    })
  })

  describe('deleting clips', () => {
    it.each(['Delete', 'Backspace'])('removes the selected clip with %s', async (key) => {
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      await renderApp()

      press(key)

      expect(store().project.timeline.clips).toHaveLength(0)
      expect(notification()).toBe('Clip deleted')
    })

    it('ripple-deletes while the ripple tool is out', async () => {
      addClip('clip1', 0, 2)
      const trackId = store().project.timeline.clips[0].trackId
      addClip('clip2', 2, 2, trackId)
      store().setSelectedClipId('clip1')
      store().setActiveTool('ripple')
      await renderApp()

      press('Delete')

      expect(notification()).toBe('Clip deleted (ripple)')
      expect(store().project.timeline.clips[0]).toMatchObject({ id: 'clip2', timelinePosition: 0 })
    })

    it('removes the whole multi-selection', async () => {
      addClip('clip1', 0, 2)
      addClip('clip2', 4, 2)
      store().selectClipsInRange(['clip1', 'clip2'])
      await renderApp()

      press('Delete')

      expect(store().project.timeline.clips).toHaveLength(0)
      expect(notification()).toBe('2 clips deleted')
    })

    it.each(['Delete', 'Backspace'])(
      'leaves the selected clip alone when %s is aimed at a focused marker flag',
      async (key) => {
        addClip('clip1', 0, 2)
        store().setSelectedClipId('clip1')
        store().addMarker(1, 'Cut here')
        await renderApp()

        fireEvent.keyDown(screen.getByRole('button', { name: /^Marker Cut here/ }), { key })

        expect(store().markers).toHaveLength(0)
        expect(store().project.timeline.clips).toHaveLength(1)
        // Only the marker went, and the toast says how to get it back (ESCSUITE-732).
        expect(notification()).toBe('Marker “Cut here” deleted. Ctrl+Z brings it back.')

        press('z', { ctrlKey: true })
        expect(store().markers).toEqual([expect.objectContaining({ time: 1, label: 'Cut here' })])
        expect(store().project.timeline.clips).toHaveLength(1)
        expect(notification()).toBe('Marker “Cut here” is back.')
      }
    )

    it('does nothing with no clip selected', async () => {
      addClip('clip1', 0, 2)
      store().setSelectedClipId(null)
      await renderApp()

      press('Delete')

      expect(store().project.timeline.clips).toHaveLength(1)
    })

    it('leaves a clip on a locked track alone (ESCSUITE-84)', async () => {
      const clip = addClip('clip1', 0, 2)
      store().updateTrack(clip.trackId, { locked: true })
      store().setSelectedClipId('clip1')
      await renderApp()

      press('Delete')

      expect(store().project.timeline.clips).toHaveLength(1)
      expect(notification()).toBe('Track is locked')
    })

    it('leaves a multi-selection alone when one member is on a locked track (ESCSUITE-84)', async () => {
      const clip1 = addClip('clip1', 0, 2)
      addClip('clip2', 4, 2)
      store().updateTrack(clip1.trackId, { locked: true })
      store().selectClipsInRange(['clip1', 'clip2'])
      await renderApp()

      press('Delete')

      expect(store().project.timeline.clips).toHaveLength(2)
      expect(notification()).toBe('Track is locked')
    })
  })

  describe('copy, paste and duplicate', () => {
    beforeEach(() => {
      addClip('clip1', 0, 2)
    })

    it('copies the multi-selection', async () => {
      store().selectClipsInRange(['clip1'])
      await renderApp()

      press('c', { ctrlKey: true })

      expect(store().clipboard).toHaveLength(1)
      expect(notification()).toBe('1 clip copied')
    })

    it('copies nothing with no multi-selection', async () => {
      store().setSelectedClipId('clip1')
      await renderApp()

      press('c', { ctrlKey: true })

      expect(store().clipboard).toBeNull()
    })

    it('pastes what was copied', async () => {
      store().selectClipsInRange(['clip1'])
      await renderApp()
      press('c', { ctrlKey: true })

      press('v', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(2)
      expect(notification()).toBe('1 clip pasted')
    })

    it('pastes nothing with an empty clipboard', async () => {
      await renderApp()

      press('v', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
    })

    it('pastes nothing when the copied clip landed on a locked track (ESCSUITE-84)', async () => {
      const clip1 = store().project.timeline.clips[0]
      store().selectClipsInRange(['clip1'])
      await renderApp()
      press('c', { ctrlKey: true })
      store().updateTrack(clip1.trackId, { locked: true })

      press('v', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
      expect(notification()).toBe('Track is locked')
    })

    it('duplicates the selected clip', async () => {
      store().setSelectedClipId('clip1')
      await renderApp()

      press('d', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(2)
      expect(notification()).toBe('Clip duplicated')
    })

    it('duplicates nothing on a locked track (ESCSUITE-84)', async () => {
      const clip1 = store().project.timeline.clips[0]
      store().updateTrack(clip1.trackId, { locked: true })
      store().setSelectedClipId('clip1')
      await renderApp()

      press('d', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
      expect(notification()).toBe('Track is locked')
    })

    it('duplicates nothing with no clip selected', async () => {
      store().setSelectedClipId(null)
      await renderApp()

      press('d', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
    })
  })

  describe('project shortcuts', () => {
    it('saves the project with ctrl+s', async () => {
      await renderApp()

      press('s', { ctrlKey: true })

      await waitFor(() => expect(notification()).toBe('Project saved successfully'))
      expect(saveProject).toHaveBeenCalledWith(
        store().project,
        store().sourceVideos,
        undefined,
        { inPoint: null, outPoint: null, markers: [] }
      )
    })

    it('reports a failed save', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(saveProject).mockRejectedValueOnce(new Error('disk full'))
      await renderApp()

      press('s', { ctrlKey: true })

      await waitFor(() => expect(notification()).toBe('Failed to save project'))
      expect(consoleError).toHaveBeenCalledWith('Save failed:', expect.any(Error))
      consoleError.mockRestore()
    })

    it('opens the project picker with ctrl+o', async () => {
      await renderApp()

      press('o', { ctrlKey: true })

      await waitFor(() => expect(showOpenProjectDialog).toHaveBeenCalled())
    })

    it('opens the export dialog with ctrl+e once there is something to export', async () => {
      addClip('clip1', 0, 2)
      await renderApp()

      press('e', { ctrlKey: true })

      expect(await screen.findByRole('heading', { name: 'Export Video' })).toBeInTheDocument()
    })

    it('leaves the export dialog shut with an empty timeline', async () => {
      await renderApp()

      press('e', { ctrlKey: true })

      expect(screen.queryByRole('heading', { name: 'Export Video' })).not.toBeInTheDocument()
    })
  })

  describe('zoom', () => {
    it.each(['+', '='])('zooms in with %s', async (key) => {
      await renderApp()

      press(key)

      expect(store().zoom).toBeCloseTo(1.25)
    })

    it('zooms out with -', async () => {
      await renderApp()

      press('-')

      expect(store().zoom).toBeCloseTo(0.8)
    })

    // Ctrl/Cmd + = and Ctrl/Cmd + - are the browser's own page zoom. The
    // timeline must not answer them, and must not preventDefault them either —
    // swallowing the chord is what stops the browser acting on it.
    it.each([
      ['ctrl', '=', { ctrlKey: true }],
      ['ctrl', '-', { ctrlKey: true }],
      ['cmd', '=', { metaKey: true }],
      ['cmd', '-', { metaKey: true }],
    ] as const)('leaves %s+%s to the browser', async (_name, key, chord) => {
      await renderApp()
      const before = store().zoom

      const notPrevented = press(key, chord)

      expect(store().zoom).toBe(before)
      expect(notPrevented).toBe(true)
    })
  })

  describe('panels and tools', () => {
    it('toggles the keyframe panel with k', async () => {
      await renderApp()

      press('k')
      expect(store().keyframePanelState.isOpen).toBe(true)
      expect(notification()).toBe('Keyframe panel opened')

      press('k')
      expect(store().keyframePanelState.isOpen).toBe(false)
      expect(notification()).toBe('Keyframe panel closed')
    })

    it.each(['v', 'V'])('picks the selection tool with %s', async (key) => {
      store().setActiveTool('razor')
      await renderApp()

      press(key)

      expect(store().activeTool).toBe('select')
      expect(notification()).toBe('Selection Tool')
    })

    it('picks the razor tool with c', async () => {
      await renderApp()

      press('c')

      expect(store().activeTool).toBe('razor')
      expect(notification()).toBe('Razor Tool')
    })

    it.each(['b', 'B'])('picks the ripple tool with %s', async (key) => {
      await renderApp()

      press(key)

      expect(store().activeTool).toBe('ripple')
      expect(notification()).toBe('Ripple Edit Tool')
    })

    it('leaves the tool alone when ctrl+v has nothing to paste', async () => {
      addClip('clip1', 0, 2)
      store().setActiveTool('razor')
      await renderApp()

      press('v', { ctrlKey: true })

      expect(store().activeTool).toBe('razor')
    })

    it('toggles snapping with s', async () => {
      await renderApp()

      press('s')
      expect(store().snapEnabled).toBe(false)
      expect(notification()).toBe('Snapping Off')

      press('s')
      expect(store().snapEnabled).toBe(true)
      expect(notification()).toBe('Snapping On')
    })

    it('shows and hides the shortcut sheet with ?', async () => {
      await renderApp()

      press('?')
      expect(screen.getByRole('heading', { name: 'Keyboard Shortcuts' })).toBeInTheDocument()

      press('?')
      expect(screen.queryByRole('heading', { name: 'Keyboard Shortcuts' })).not.toBeInTheDocument()
    })

    it('shows the shortcut sheet for shift+/ too', async () => {
      await renderApp()

      press('/', { shiftKey: true })

      expect(screen.getByRole('heading', { name: 'Keyboard Shortcuts' })).toBeInTheDocument()
    })
  })

  describe('splitting', () => {
    beforeEach(() => {
      addClip('clip1', 0, 4)
      store().setSelectedClipId('clip1')
      store().setCurrentTime(1)
    })

    it('splits the selected clip at the playhead with ctrl+b', async () => {
      await renderApp()

      press('b', { ctrlKey: true })

      expect(store().project.timeline.clips.map((c) => c.duration)).toEqual([1, 3])
      expect(notification()).toBe('Clip split')
    })

    it('does not split when the playhead sits outside the clip', async () => {
      store().setCurrentTime(9)
      await renderApp()

      press('b', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
    })

    it('does not split a clip on a locked track (ESCSUITE-84)', async () => {
      const clip1 = store().project.timeline.clips[0]
      store().updateTrack(clip1.trackId, { locked: true })
      await renderApp()

      press('b', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
      expect(notification()).toBe('Track is locked')
    })

    it('reports the lock even at the clip edge, before the split-time check (ESCSUITE-84)', async () => {
      const clip1 = store().project.timeline.clips[0]
      store().updateTrack(clip1.trackId, { locked: true })
      store().setCurrentTime(9)
      await renderApp()

      press('b', { ctrlKey: true })

      expect(store().project.timeline.clips).toHaveLength(1)
      expect(notification()).toBe('Track is locked')
    })
  })

  describe('markers', () => {
    it('drops a marker at the playhead with m', async () => {
      store().setCurrentTime(3)
      await renderApp()

      press('m')

      expect(store().markers).toMatchObject([{ time: 3 }])
      expect(notification()).toBe('Marker added')
    })

    it('jumps to the next marker with shift+m', async () => {
      store().addMarker(2)
      store().addMarker(6)
      await renderApp()

      press('M', { shiftKey: true })

      expect(store().currentTime).toBe(2)
    })

    it('jumps to the previous marker with ctrl+m', async () => {
      store().addMarker(2)
      store().addMarker(6)
      store().setCurrentTime(8)
      await renderApp()

      press('m', { ctrlKey: true })

      expect(store().currentTime).toBe(6)
    })
  })

  describe('in and out points', () => {
    beforeEach(() => {
      addClip('clip1', 0, 10)
      store().setCurrentTime(4)
    })

    it('sets the in point with i', async () => {
      await renderApp()

      press('i')

      expect(store().inPoint).toBe(4)
      expect(notification()).toBe('In point: 0:04')
    })

    it('sets the out point with o', async () => {
      await renderApp()

      press('o')

      expect(store().outPoint).toBe(4)
      expect(notification()).toBe('Out point: 0:04')
    })
  })

  describe('a modal in front of the editor', () => {
    // A dialog is modal: nothing behind it may act on a key. The gate is
    // App's `modalOpen`, read by both window listeners — the shortcut cascade
    // and the transport's.
    //
    // Each case seeds one selected clip, so Delete has something to take. The
    // three keys are asserted one at a time rather than in a batch: Delete
    // followed by Ctrl+Z would otherwise put the clip back and read as a pass.
    const expectNoKeysTaken = () => {
      press('Delete')
      expect(store().project.timeline.clips).toHaveLength(1)

      press('z', { ctrlKey: true })
      fireEvent.keyDown(window, { code: 'Space' })
      expect(store().isPlaying).toBe(false)
      // Every branch the three keys could have reached announces itself.
      expect(notification()).toBeUndefined()
    }

    it('stops the editor shortcuts while the export dialog is open', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      await renderApp()

      await user.click(screen.getByRole('button', { name: 'Export video' }))
      expect(await screen.findByRole('heading', { name: 'Export Video' })).toBeInTheDocument()

      expectNoKeysTaken()
    })

    it('stops them while the project-load safety dialog is open', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      vi.mocked(showOpenProjectDialog).mockResolvedValueOnce(
        new File(['{}'], 'demo.escape', { type: 'application/json' })
      )
      await renderApp()

      await user.click(screen.getByRole('button', { name: 'File menu' }))
      await user.click(screen.getByRole('menuitem', { name: /Open Project/ }))
      expect(await screen.findByTestId('project-load-dialog')).toBeInTheDocument()

      expectNoKeysTaken()
    })

    it('stops them while the shortcut sheet is open', async () => {
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      await renderApp()
      press('?')

      expectNoKeysTaken()
    })

    it('stops them while the resolution-change confirm is open', async () => {
      // The fifth modal, and the one that reaches `modalOpen` through a prop
      // rather than App's own state: the picker reports its confirm open to
      // MediaLibrarySidebar, which hands it up.
      //
      // No `pretendElementsAreVisible()` here, unlike ResolutionPicker's own
      // dialog describe: with every `getClientRects()` empty the hook finds
      // nothing focusable and focuses the container instead of Cancel. That is
      // not the browser's focus path, and it does not matter to what this case
      // asserts — the three keys go to `window`, which the hook never touches,
      // so the only thing that can make them inert is the gate.
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      await renderApp()

      await user.selectOptions(screen.getByLabelText('Resolution'), '4K')
      expect(screen.getByTestId('resolution-change-confirm')).toBeInTheDocument()

      expectNoKeysTaken()
    })

    it('stops them while the transcribe "Replace or add" dialog is open (ESCSUITE-442)', async () => {
      // Reaches `modalOpen` through a prop, like the resolution confirm:
      // TranscribeControl reports it to TimelinePane, which hands it up.
      function SpeechRecognition() {}
      Object.defineProperty(SpeechRecognition.prototype, 'processLocally', { value: false, writable: true })
      Object.assign(SpeechRecognition, { available: vi.fn(), install: vi.fn() })
      // Set and put back by hand: `vi.unstubAllGlobals()` would also take the
      // setup file's own stubs (ResizeObserver) away from the tests after this.
      const target = globalThis as { SpeechRecognition?: unknown }
      const had = 'SpeechRecognition' in target
      const previous = target.SpeechRecognition
      target.SpeechRecognition = SpeechRecognition
      try {
        const user = userEvent.setup()
        addClip('clip1', 0, 2)
        store().addCaptionCues([{ start: 3, end: 4, text: 'existing' }], { fontSize: 40 } as never)
        store().setSelectedClipId('clip1')
        await renderApp()

        await user.click(screen.getByRole('button', { name: 'Transcribe to captions' }))
        expect(screen.getByRole('dialog', { name: 'Replace the existing captions, or add to them?' })).toBeInTheDocument()

        press('Delete')
        expect(store().project.timeline.clips).toHaveLength(2)
        press('z', { ctrlKey: true })
        expect(store().project.timeline.clips).toHaveLength(2)
        fireEvent.keyDown(window, { code: 'Space' })
        expect(store().isPlaying).toBe(false)
        expect(notification()).toBeUndefined()
      } finally {
        if (had) target.SpeechRecognition = previous
        else delete target.SpeechRecognition
      }
    })

    it('stops them while "Check captions" is open, after Go to selects a caption (ESCSUITE-569)', async () => {
      // App's own `showCaptionCheck`. Go to selects the caption behind the
      // panel, so Delete would have a caption to take if the gate let it by.
      const user = userEvent.setup()
      store().addCaptionCues([{ start: 3, end: 3.4, text: 'Too quick to read' }], { fontSize: 40 } as never)
      await renderApp()

      await user.click(screen.getByRole('button', { name: 'Check captions' }))
      expect(screen.getByRole('dialog', { name: 'Check captions' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Go to the caption at 0:03.00' }))
      expect(store().selectedClipId).toBe(store().project.timeline.clips[0].id)

      // Spelled out rather than `expectNoKeysTaken()`: the panel's own summary
      // is a `role="status"`, which that helper reads as a notification.
      press('Delete')
      expect(store().project.timeline.clips).toHaveLength(1)
      press('z', { ctrlKey: true })
      expect(store().project.timeline.clips).toHaveLength(1)
      fireEvent.keyDown(window, { code: 'Space' })
      expect(store().isPlaying).toBe(false)
      expect(screen.getAllByRole('status').map((el) => el.textContent)).toEqual([
        '1 caption may be hard to read. Exports are not affected.',
      ])
    })
  })

  describe('escape', () => {
    it('closes the shortcut sheet, and the cascade below it takes nothing', async () => {
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      await renderApp()
      press('?')

      // Escape goes to `document`, not `window`: the sheet closes on it through
      // `useDialogBehaviour` now, which listens on `document` in the capture
      // phase — above the cascade's `window` listener, and above where a
      // window-dispatched event would ever be seen. It used to be the sheet's
      // own `window` listener, which is what `press` reaches. Same outcome, one
      // Escape path: the hook `stopPropagation()`s the key, so the clip below
      // stays selected for that reason as well as the `modalOpen` gate's.
      fireEvent.keyDown(document, { key: 'Escape' })

      expect(screen.queryByRole('heading', { name: 'Keyboard Shortcuts' })).not.toBeInTheDocument()
      expect(store().selectedClipId).toBe('clip1')
    })

    it('clears the in and out points next', async () => {
      addClip('clip1', 0, 10)
      store().setSelectedClipId('clip1')
      store().setInPoint(1)
      store().setOutPoint(4)
      await renderApp()

      press('Escape')

      expect(store().inPoint).toBeNull()
      expect(store().outPoint).toBeNull()
      expect(notification()).toBe('In/Out points cleared')
      expect(store().selectedClipId).toBe('clip1')
    })

    it('clears the multi-selection next', async () => {
      addClip('clip1', 0, 2)
      addClip('clip2', 4, 2)
      store().selectClipsInRange(['clip1', 'clip2'])
      await renderApp()

      press('Escape')

      expect(store().selectedClipIds.size).toBe(0)
    })

    it('deselects the single selected clip last', async () => {
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      await renderApp()

      press('Escape')

      expect(store().selectedClipId).toBeNull()
    })

    it('does nothing with a clean slate', async () => {
      await renderApp()

      press('Escape')

      expect(useEditorStore.getState().selectedClipId).toBeNull()
    })
  })
})
