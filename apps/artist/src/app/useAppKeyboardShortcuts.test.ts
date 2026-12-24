// Every branch of the global keyboard cascade, driven the way a browser
// delivers a chord.
//
// `fireEvent.keyDown` returns false when a listener called `preventDefault`,
// which is how the tests tell "this shortcut claimed the key" from "this key
// was left to the browser" — the four page-zoom chords depend on the latter,
// and so does the Escape cascade's first branch, which deliberately does not
// prevent the default.
//
// Everything the cascade calls is a plain `vi.fn()`; only the playhead is
// real, because four branches read it through `useEditorStore.getState()`
// rather than taking it as a parameter.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, renderHook } from '@testing-library/react'
import {
  useAppKeyboardShortcuts,
  isTextEntryTarget,
  BOUND_SINGLE_KEYS,
  BOUND_CHORDS,
  BOUND_SHIFT_KEYS,
  type AppKeyboardShortcutsDeps,
} from './useAppKeyboardShortcuts'
import { setSingleKeyShortcuts } from '@escapesuite/shared/utils'
import { useEditorStore } from '../store/projectStore'
import { addClip, resetStoreForTest } from '../test/fixtures/projectStore'
import type { Clip } from '../store/types'

interface Chord {
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  repeat?: boolean
  altKey?: boolean
  code?: string
}

/** Send a key to the window the way a browser would while nothing is focused. */
const press = (key: string, chord: Chord = {}) => fireEvent.keyDown(window, { key, ...chord })

/** Send a key from inside a focused field, which the cascade ignores. */
const pressInto = (el: Element, key: string, chord: Chord = {}) =>
  fireEvent.keyDown(el, { key, ...chord, bubbles: true })

let deps: AppKeyboardShortcutsDeps
let clip: Clip

const mountShortcuts = (overrides: Partial<AppKeyboardShortcutsDeps> = {}) => {
  deps = { ...deps, ...overrides }
  return renderHook((props: AppKeyboardShortcutsDeps = deps) => useAppKeyboardShortcuts(props), {
    initialProps: deps,
  })
}

/** Move the playhead the branches that read `getState().currentTime` see. */
const movePlayhead = (time: number) => useEditorStore.getState().setCurrentTime(time)

beforeEach(() => {
  resetStoreForTest()
  clip = addClip('clip-1', 0, 4)
  deps = {
    canUndo: vi.fn(() => true),
    canRedo: vi.fn(() => true),
    undo: vi.fn(),
    redo: vi.fn(),
    selectedClipId: null,
    removeClipFromTimeline: vi.fn(() => true),
    rippleDeleteClip: vi.fn(() => true),
    activeTool: 'select',
    duplicateClip: vi.fn(),
    handleSaveProject: vi.fn(),
    handleLoadProject: vi.fn(),
    handleExportFrame: vi.fn(),
    clips: [clip],
    handleZoomIn: vi.fn(),
    handleZoomOut: vi.fn(),
    showNotification: vi.fn(),
    modalOpen: false,
    keyframePanelOpen: false,
    setKeyframePanelOpen: vi.fn(),
    setSelectedClipId: vi.fn(),
    setActiveTool: vi.fn(),
    snapEnabled: true,
    setSnapEnabled: vi.fn(),
    addMarker: vi.fn(),
    goToNextMarker: vi.fn(),
    goToPreviousMarker: vi.fn(),
    showShortcuts: false,
    setShowShortcuts: vi.fn(),
    setShowExport: vi.fn(),
    splitClip: vi.fn(),
    selectedClipIds: new Set<string>(),
    deleteSelectedClips: vi.fn(() => true),
    copySelectedClips: vi.fn(),
    pasteClips: vi.fn(() => true),
    clipboard: null,
    clearMultiSelection: vi.fn(),
    setInPoint: vi.fn(),
    setOutPoint: vi.fn(),
    clearInOutPoints: vi.fn(),
    inPoint: null,
    outPoint: null,
    cropClipId: null,
    setCropClipId: vi.fn(),
    zoomRegionClipId: null,
    setZoomRegionClipId: vi.fn(),
  }
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('the typing guard', () => {
  it('ignores keys typed into a text input', () => {
    mountShortcuts()
    const input = document.createElement('input')
    document.body.appendChild(input)

    pressInto(input, 'v')

    expect(deps.setActiveTool).not.toHaveBeenCalled()
  })

  it('ignores keys typed into a textarea', () => {
    mountShortcuts()
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)

    pressInto(textarea, 'c')

    expect(deps.setActiveTool).not.toHaveBeenCalled()
  })

  it('does not ignore keys chosen in a select (ESCSUITE-247)', () => {
    mountShortcuts()
    const select = document.createElement('select')
    document.body.appendChild(select)

    pressInto(select, 'v')

    expect(deps.setActiveTool).toHaveBeenCalledWith('select')
  })

  it('ignores keys typed into a contenteditable element', () => {
    mountShortcuts()
    const editable = document.createElement('div')
    Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true })
    document.body.appendChild(editable)

    pressInto(editable, 'v')

    expect(deps.setActiveTool).not.toHaveBeenCalled()
  })

  it.each(['range', 'checkbox', 'radio', 'color', 'file', 'button'])(
    'Ctrl+Z undoes with focus on a %s input',
    (type) => {
      mountShortcuts()
      const input = document.createElement('input')
      input.type = type
      document.body.appendChild(input)

      pressInto(input, 'z', { ctrlKey: true })

      expect(deps.undo).toHaveBeenCalledTimes(1)
    },
  )

  it.each(['text', 'search', 'url', 'email', 'password', 'number', 'tel'])(
    'Ctrl+Z is left to a %s input',
    (type) => {
      mountShortcuts()
      const input = document.createElement('input')
      input.type = type
      document.body.appendChild(input)

      pressInto(input, 'z', { ctrlKey: true })

      expect(deps.undo).not.toHaveBeenCalled()
    },
  )

  it('Ctrl+Z is left to a textarea', () => {
    mountShortcuts()
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)

    pressInto(textarea, 'z', { ctrlKey: true })

    expect(deps.undo).not.toHaveBeenCalled()
  })
})

describe('isTextEntryTarget', () => {
  it('is true for textarea, contenteditable and text-like inputs, false for the rest', () => {
    const input = (type?: string) => {
      const el = document.createElement('input')
      if (type) el.type = type
      return el
    }
    const editable = document.createElement('div')
    Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true })

    expect(isTextEntryTarget(document.createElement('textarea'))).toBe(true)
    expect(isTextEntryTarget(editable)).toBe(true)
    expect(isTextEntryTarget(input())).toBe(true)
    expect(isTextEntryTarget(input('number'))).toBe(true)
    expect(isTextEntryTarget(input('range'))).toBe(false)
    expect(isTextEntryTarget(input('checkbox'))).toBe(false)
    expect(isTextEntryTarget(document.createElement('select'))).toBe(false)
    expect(isTextEntryTarget(document.createElement('div'))).toBe(false)
    expect(isTextEntryTarget(window)).toBe(false)
    expect(isTextEntryTarget(null)).toBe(false)
  })
})

describe('letter case (ESCSUITE-247)', () => {
  it('Ctrl+Z arriving as Z (Caps Lock) undoes', () => {
    mountShortcuts()
    press('Z', { ctrlKey: true })
    expect(deps.undo).toHaveBeenCalledTimes(1)
    expect(deps.redo).not.toHaveBeenCalled()
  })

  it('Ctrl+Shift+Z arriving as Z (Windows, Linux) redoes and does not undo', () => {
    mountShortcuts()
    press('Z', { ctrlKey: true, shiftKey: true })
    expect(deps.redo).toHaveBeenCalledTimes(1)
    expect(deps.undo).not.toHaveBeenCalled()
  })

  it('Ctrl+Y arriving as Y redoes', () => {
    mountShortcuts()
    press('Y', { ctrlKey: true })
    expect(deps.redo).toHaveBeenCalledTimes(1)
  })

  it('every other chord fires with the letter upper-cased', () => {
    mountShortcuts({
      selectedClipId: 'clip-1',
      selectedClipIds: new Set(['clip-1']),
      clipboard: [clip],
    })
    useEditorStore.getState().setCurrentTime(1)
    for (const key of ['C', 'V', 'D', 'S', 'O', 'E', 'B', 'M']) {
      press(key, { ctrlKey: true })
    }
    expect(deps.copySelectedClips).toHaveBeenCalledTimes(1)
    expect(deps.pasteClips).toHaveBeenCalledTimes(1)
    expect(deps.duplicateClip).toHaveBeenCalledWith('clip-1')
    expect(deps.handleSaveProject).toHaveBeenCalledTimes(1)
    expect(deps.handleLoadProject).toHaveBeenCalledTimes(1)
    expect(deps.setShowExport).toHaveBeenCalledWith(true)
    expect(deps.splitClip).toHaveBeenCalledTimes(1)
    expect(deps.goToPreviousMarker).toHaveBeenCalledTimes(1)
  })

  it('Shift+M is still its own shortcut, distinct from M', () => {
    mountShortcuts()
    press('M', { shiftKey: true })
    expect(deps.goToNextMarker).toHaveBeenCalledTimes(1)
    expect(deps.addMarker).not.toHaveBeenCalled()
    press('m')
    expect(deps.addMarker).toHaveBeenCalledTimes(1)
  })

  it('does not widen the lowercase-only single keys (K, S, C, M, I, O with Caps Lock)', () => {
    mountShortcuts()
    for (const key of ['K', 'S', 'C', 'I', 'O', 'M']) press(key)
    expect(deps.setKeyframePanelOpen).not.toHaveBeenCalled()
    expect(deps.setSnapEnabled).not.toHaveBeenCalled()
    expect(deps.setActiveTool).not.toHaveBeenCalled()
    expect(deps.setInPoint).not.toHaveBeenCalled()
    expect(deps.setOutPoint).not.toHaveBeenCalled()
    expect(deps.addMarker).not.toHaveBeenCalled()
    expect(deps.goToNextMarker).not.toHaveBeenCalled()
  })

  it.each(['C', 'V', 'D', 'S', 'O', 'E', 'B', 'M'])(
    'Ctrl+Shift+%s (arriving upper-case) is not claimed and does nothing',
    (key) => {
      mountShortcuts({
        selectedClipId: 'clip-1',
        selectedClipIds: new Set(['clip-1']),
        clipboard: [clip],
      })
      useEditorStore.getState().setCurrentTime(1)

      expect(press(key, { ctrlKey: true, shiftKey: true })).toBe(true)
      expect(press(key, { metaKey: true, shiftKey: true })).toBe(true)

      for (const fn of [
        deps.copySelectedClips, deps.pasteClips, deps.duplicateClip, deps.handleSaveProject,
        deps.handleLoadProject, deps.setShowExport, deps.splitClip, deps.goToPreviousMarker,
        deps.goToNextMarker, deps.handleExportFrame,
      ]) {
        expect(fn).not.toHaveBeenCalled()
      }
    },
  )

  it('Shift+M reaches next-marker even when Caps Lock reports a lower-case m', () => {
    mountShortcuts()
    press('m', { shiftKey: true })
    expect(deps.goToNextMarker).toHaveBeenCalledTimes(1)
    expect(deps.addMarker).not.toHaveBeenCalled()
  })
})

describe('the key table the shortcut sheet is pinned to', () => {
  it.each([...BOUND_SINGLE_KEYS])('%s is claimed by the cascade', (key) => {
    mountShortcuts({ selectedClipId: 'clip-1', selectedClipIds: new Set(['clip-1']) })
    expect(press(key)).toBe(false)
  })
})

describe('the Shift table the sheet and the File menu are pinned to (ESCSUITE-568)', () => {
  it.each([...BOUND_SHIFT_KEYS])('Shift+%s is claimed by the cascade', (key) => {
    mountShortcuts()
    expect(press(key.toUpperCase(), { shiftKey: true })).toBe(false)
  })
})

describe('the chord table the sheet and the File menu are pinned to', () => {
  it.each([...BOUND_CHORDS])('Ctrl+$key (shift: $shift) is claimed by the cascade', (chord) => {
    mountShortcuts({ selectedClipId: 'clip-1', selectedClipIds: new Set(['clip-1']), clipboard: [clip] })
    expect(press(chord.key, { ctrlKey: true, shiftKey: chord.shift })).toBe(false)
  })

  it('does not claim Ctrl+N, which the browser keeps for a new window', () => {
    mountShortcuts({ selectedClipId: 'clip-1', selectedClipIds: new Set(['clip-1']), clipboard: [clip] })
    expect(press('n', { ctrlKey: true })).toBe(true)
    expect(BOUND_CHORDS.some((c) => c.key === 'n')).toBe(false)
  })
})

describe('with single-key shortcuts switched off (ESCSUITE-663)', () => {
  beforeEach(() => setSingleKeyShortcuts('escapeartist', false))
  afterEach(() => setSingleKeyShortcuts('escapeartist', true))
  const mountAll = () =>
    mountShortcuts({ selectedClipId: 'clip-1', selectedClipIds: new Set(['clip-1']), clipboard: [clip] })
  const isCharacter = (key: string) => key.length === 1

  it.each(BOUND_SINGLE_KEYS.filter(isCharacter))('%s is left alone', (key) => {
    mountAll()
    expect(press(key)).toBe(true)
  })

  it.each([...BOUND_SHIFT_KEYS])('Shift+%s is left alone', (key) => {
    mountAll()
    expect(press(key.toUpperCase(), { shiftKey: true })).toBe(true)
  })

  it.each(BOUND_SINGLE_KEYS.filter((key) => !isCharacter(key)))('%s still works', (key) => {
    mountAll()
    expect(press(key)).toBe(false)
  })

  it.each([...BOUND_CHORDS])('Ctrl+$key (shift: $shift) still works', (chord) => {
    mountAll()
    expect(press(chord.key, { ctrlKey: true, shiftKey: chord.shift })).toBe(false)
  })

  it('works again as soon as it is switched back on', () => {
    mountAll()
    setSingleKeyShortcuts('escapeartist', true)
    expect(press('v')).toBe(false)
  })
})

describe('undo and redo', () => {
  it('Ctrl+Z undoes', () => {
    mountShortcuts()

    expect(press('z', { ctrlKey: true })).toBe(false)
    expect(deps.undo).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Undo', 'info')
  })

  it('Cmd+Z undoes too', () => {
    mountShortcuts()

    press('z', { metaKey: true })

    expect(deps.undo).toHaveBeenCalled()
  })

  it('Ctrl+Z with nothing to undo still claims the key', () => {
    mountShortcuts({ canUndo: vi.fn(() => false) })

    expect(press('z', { ctrlKey: true })).toBe(false)
    expect(deps.undo).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  it('Ctrl+Y redoes', () => {
    mountShortcuts()

    press('y', { ctrlKey: true })

    expect(deps.redo).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Redo', 'info')
  })

  it('Ctrl+Shift+Z redoes', () => {
    mountShortcuts()

    press('z', { ctrlKey: true, shiftKey: true })

    expect(deps.redo).toHaveBeenCalled()
    expect(deps.undo).not.toHaveBeenCalled()
  })

  it('Ctrl+Y with nothing to redo still claims the key', () => {
    mountShortcuts({ canRedo: vi.fn(() => false) })

    expect(press('y', { ctrlKey: true })).toBe(false)
    expect(deps.redo).not.toHaveBeenCalled()
  })
})

describe('deleting', () => {
  it('Delete removes a multi-selection, pluralised', () => {
    mountShortcuts({ selectedClipIds: new Set(['a', 'b']) })

    press('Delete')

    expect(deps.deleteSelectedClips).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('2 clips deleted', 'info')
  })

  it('Delete removes the single selected clip', () => {
    mountShortcuts({ selectedClipId: 'clip-1' })

    press('Delete')

    expect(deps.removeClipFromTimeline).toHaveBeenCalledWith('clip-1', false)
    expect(deps.showNotification).toHaveBeenCalledWith('Clip deleted', 'info')
  })

  it('Alt+Delete removes the clip alone, leaving its linked clips (ESCSUITE-355)', () => {
    mountShortcuts({ selectedClipId: 'clip-1' })

    press('Delete', { altKey: true })

    expect(deps.removeClipFromTimeline).toHaveBeenCalledWith('clip-1', true)
  })

  it('Alt+Backspace ripple-deletes the clip alone while the ripple tool is active (ESCSUITE-355)', () => {
    mountShortcuts({ selectedClipId: 'clip-1', activeTool: 'ripple' })

    press('Backspace', { altKey: true })

    expect(deps.rippleDeleteClip).toHaveBeenCalledWith('clip-1', true)
  })

  it('Backspace ripple-deletes while the ripple tool is active', () => {
    mountShortcuts({ selectedClipId: 'clip-1', activeTool: 'ripple' })

    press('Backspace')

    expect(deps.rippleDeleteClip).toHaveBeenCalledWith('clip-1', false)
    expect(deps.removeClipFromTimeline).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Clip deleted (ripple)', 'info')
  })

  it('stays silent when the ripple selection is stale', () => {
    mountShortcuts({ selectedClipId: 'gone', activeTool: 'ripple', rippleDeleteClip: () => false })
    press('Delete')
    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  it('does not announce a deletion when the linked ripple was refused', () => {
    mountShortcuts({ selectedClipId: 'clip-1', activeTool: 'ripple', rippleDeleteClip: () => false })
    press('Delete')
    expect(deps.showNotification).toHaveBeenCalledWith(expect.stringContaining('Could not ripple delete'), 'info')
    expect(deps.showNotification).toHaveBeenCalledTimes(1)
  })

  it('Delete with nothing selected leaves the key to the browser', () => {
    mountShortcuts()

    expect(press('Delete')).toBe(true)
    expect(deps.deleteSelectedClips).not.toHaveBeenCalled()
    expect(deps.removeClipFromTimeline).not.toHaveBeenCalled()
  })

  // ESCSUITE-101: a selection that names only ghosts (ids the store already
  // pruned some other way, or a genuinely stale multi-selection) refuses
  // silently — no toast, the same way a locked-track veto elsewhere in this
  // file says nothing when there is nothing worth announcing.
  it('Delete on a selection of ghosts claims the key but toasts nothing', () => {
    mountShortcuts({ selectedClipIds: new Set(['a', 'b']), deleteSelectedClips: vi.fn(() => false) })

    expect(press('Delete')).toBe(false)
    expect(deps.deleteSelectedClips).toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  // ESCSUITE-115: the single-clip path refuses the same way — an id that
  // names no clip toasts nothing.
  it('Delete on a single ghost selection claims the key but toasts nothing', () => {
    mountShortcuts({ selectedClipId: 'clip-1', removeClipFromTimeline: vi.fn(() => false) })

    expect(press('Delete')).toBe(false)
    expect(deps.removeClipFromTimeline).toHaveBeenCalledWith('clip-1', false)
    expect(deps.showNotification).not.toHaveBeenCalled()
  })
})

describe('copy, paste and duplicate', () => {
  it('Ctrl+C copies the selection, pluralised', () => {
    mountShortcuts({ selectedClipIds: new Set(['a']) })

    press('c', { ctrlKey: true })

    expect(deps.copySelectedClips).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('1 clip copied', 'info')
  })

  it('Ctrl+C with nothing selected does not fall through to the razor tool', () => {
    mountShortcuts()

    press('c', { ctrlKey: true })

    expect(deps.copySelectedClips).not.toHaveBeenCalled()
    expect(deps.setActiveTool).not.toHaveBeenCalled()
  })

  it('Ctrl+V pastes the clipboard, pluralised', () => {
    mountShortcuts({ clipboard: [clip] })

    press('v', { ctrlKey: true })

    expect(deps.pasteClips).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('1 clip pasted', 'info')
  })

  it('Ctrl+V with an empty clipboard does not fall through to the selection tool', () => {
    mountShortcuts({ clipboard: [] })

    press('v', { ctrlKey: true })

    expect(deps.pasteClips).not.toHaveBeenCalled()
    expect(deps.setActiveTool).not.toHaveBeenCalled()
  })

  // ESCSUITE-100: pasteClips refuses (and writes nothing) when a clone would
  // land on a track that is no longer on the timeline — the lock check above
  // it can't see that, so the cascade has to look at the store's own answer.
  it('Ctrl+V toasts and does not claim success when pasteClips refuses', () => {
    mountShortcuts({ clipboard: [clip], pasteClips: vi.fn(() => false) })

    press('v', { ctrlKey: true })

    expect(deps.pasteClips).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Nothing to paste here', 'info')
    expect(deps.showNotification).not.toHaveBeenCalledWith(expect.stringContaining('pasted'), 'info')
  })

  it('Ctrl+D duplicates the selected clip', () => {
    mountShortcuts({ selectedClipId: 'clip-1' })

    press('d', { ctrlKey: true })

    expect(deps.duplicateClip).toHaveBeenCalledWith('clip-1')
    expect(deps.showNotification).toHaveBeenCalledWith('Clip duplicated', 'info')
  })

  it('Ctrl+D with nothing selected duplicates nothing', () => {
    mountShortcuts()

    press('d', { ctrlKey: true })

    expect(deps.duplicateClip).not.toHaveBeenCalled()
  })
})

describe('the file and export chords', () => {
  it('Ctrl+S saves', () => {
    mountShortcuts()

    press('s', { ctrlKey: true })

    expect(deps.handleSaveProject).toHaveBeenCalled()
    expect(deps.setSnapEnabled).not.toHaveBeenCalled()
  })

  it('Ctrl+O opens', () => {
    mountShortcuts()

    press('o', { ctrlKey: true })

    expect(deps.handleLoadProject).toHaveBeenCalled()
    expect(deps.setOutPoint).not.toHaveBeenCalled()
  })

  it('Ctrl+E exports when there is something on the timeline', () => {
    mountShortcuts()

    press('e', { ctrlKey: true })

    expect(deps.setShowExport).toHaveBeenCalledWith(true)
  })

  it('Ctrl+E does nothing on an empty timeline', () => {
    mountShortcuts({ clips: [] })

    expect(press('e', { ctrlKey: true })).toBe(true)
    expect(deps.setShowExport).not.toHaveBeenCalled()
  })

  // ESCSUITE-568: File > Export Frame...
  it.each(['E', 'e'])('Shift+E (reported as %s) exports the playhead’s frame', (key) => {
    mountShortcuts()

    expect(press(key, { shiftKey: true })).toBe(false)
    expect(deps.handleExportFrame).toHaveBeenCalledTimes(1)
    expect(deps.setShowExport).not.toHaveBeenCalled()
  })

  it('a held Shift+E (repeated keydown) exports once', () => {
    mountShortcuts()

    press('E', { shiftKey: true })
    press('E', { shiftKey: true, repeat: true })
    press('E', { shiftKey: true, repeat: true })

    expect(deps.handleExportFrame).toHaveBeenCalledTimes(1)
  })

  it('Shift+E does nothing on an empty timeline', () => {
    mountShortcuts({ clips: [] })

    expect(press('E', { shiftKey: true })).toBe(true)
    expect(deps.handleExportFrame).not.toHaveBeenCalled()
  })

  it('a bare E, Alt+Shift+E and Ctrl+Shift+E are not Export Frame', () => {
    mountShortcuts()

    expect(press('e')).toBe(true)
    expect(press('E', { shiftKey: true, altKey: true })).toBe(true)
    expect(press('E', { shiftKey: true, ctrlKey: true })).toBe(true)
    expect(press('E', { shiftKey: true, metaKey: true })).toBe(true)
    expect(deps.handleExportFrame).not.toHaveBeenCalled()
  })

  it('Shift+E typed into a text field stays a capital E', () => {
    mountShortcuts()
    const field = document.createElement('input')
    document.body.appendChild(field)

    expect(pressInto(field, 'E', { shiftKey: true })).toBe(true)
    expect(deps.handleExportFrame).not.toHaveBeenCalled()
  })
})

describe('zoom', () => {
  it('+ and = zoom in', () => {
    mountShortcuts()

    press('+')
    press('=')

    expect(deps.handleZoomIn).toHaveBeenCalledTimes(2)
  })

  it('- zooms out', () => {
    mountShortcuts()

    press('-')

    expect(deps.handleZoomOut).toHaveBeenCalled()
  })

  it.each([
    ['=', { ctrlKey: true }],
    ['+', { metaKey: true }],
    ['-', { ctrlKey: true }],
    ['-', { metaKey: true }],
  ] as const)('leaves the browser its own page zoom: %s', (key, chord) => {
    mountShortcuts()

    // Not prevented — the browser still gets to zoom the page.
    expect(press(key, chord)).toBe(true)
    expect(deps.handleZoomIn).not.toHaveBeenCalled()
    expect(deps.handleZoomOut).not.toHaveBeenCalled()
  })
})

describe('the tool and panel keys', () => {
  it('K opens the keyframe panel', () => {
    mountShortcuts({ keyframePanelOpen: false })

    press('k')

    expect(deps.setKeyframePanelOpen).toHaveBeenCalledWith(true)
    expect(deps.showNotification).toHaveBeenCalledWith('Keyframe panel opened', 'info')
  })

  it('K closes it again', () => {
    mountShortcuts({ keyframePanelOpen: true })

    press('k')

    expect(deps.setKeyframePanelOpen).toHaveBeenCalledWith(false)
    expect(deps.showNotification).toHaveBeenCalledWith('Keyframe panel closed', 'info')
  })

  it.each(['v', 'V'])('%s picks the selection tool', (key) => {
    mountShortcuts()

    press(key)

    expect(deps.setActiveTool).toHaveBeenCalledWith('select')
    expect(deps.showNotification).toHaveBeenCalledWith('Selection Tool', 'info')
  })

  it('C picks the razor tool', () => {
    mountShortcuts()

    press('c')

    expect(deps.setActiveTool).toHaveBeenCalledWith('razor')
    expect(deps.showNotification).toHaveBeenCalledWith('Razor Tool', 'info')
  })

  it.each(['b', 'B'])('%s picks the ripple tool', (key) => {
    mountShortcuts()

    press(key)

    expect(deps.setActiveTool).toHaveBeenCalledWith('ripple')
    expect(deps.showNotification).toHaveBeenCalledWith('Ripple Edit Tool', 'info')
  })

  it('S turns snapping off when it is on', () => {
    mountShortcuts({ snapEnabled: true })

    press('s')

    expect(deps.setSnapEnabled).toHaveBeenCalledWith(false)
    expect(deps.showNotification).toHaveBeenCalledWith('Snapping Off', 'info')
  })

  it('S turns snapping on when it is off', () => {
    mountShortcuts({ snapEnabled: false })

    press('s')

    expect(deps.setSnapEnabled).toHaveBeenCalledWith(true)
    expect(deps.showNotification).toHaveBeenCalledWith('Snapping On', 'info')
  })
})

describe('L, toggling loop playback (ESCSUITE-597)', () => {
  it('turns loop on, then off, in the store the Toolbar button reads', () => {
    mountShortcuts()
    expect(useEditorStore.getState().loopPlayback).toBe(false)

    expect(press('l')).toBe(false)
    expect(useEditorStore.getState().loopPlayback).toBe(true)
    expect(deps.showNotification).toHaveBeenLastCalledWith('Loop On', 'info')

    press('l')
    expect(useEditorStore.getState().loopPlayback).toBe(false)
    expect(deps.showNotification).toHaveBeenLastCalledWith('Loop Off', 'info')
  })

  it('leaves Ctrl+L, Shift+L and Alt+L to the browser', () => {
    mountShortcuts()
    expect(press('l', { ctrlKey: true })).toBe(true)
    expect(press('L', { shiftKey: true })).toBe(true)
    expect(press('l', { altKey: true })).toBe(true)
    expect(useEditorStore.getState().loopPlayback).toBe(false)
  })

  it('ignores L typed into a text field', () => {
    mountShortcuts()
    const input = document.createElement('input')
    document.body.appendChild(input)
    pressInto(input, 'l')
    input.remove()
    expect(useEditorStore.getState().loopPlayback).toBe(false)
  })

  it('does not act behind a modal', () => {
    mountShortcuts({ modalOpen: true })
    expect(press('l')).toBe(true)
    expect(useEditorStore.getState().loopPlayback).toBe(false)
  })
})

describe('Ctrl+B, splitting at the playhead', () => {
  it('splits the selected clip at the playhead offset', () => {
    mountShortcuts({ selectedClipId: 'clip-1' })
    movePlayhead(2)

    press('b', { ctrlKey: true })

    expect(deps.splitClip).toHaveBeenCalledWith('clip-1', 2, false)
    expect(deps.showNotification).toHaveBeenCalledWith('Clip split', 'info')
  })

  it('Ctrl+Alt+B splits the clip alone, matched on the physical key (ESCSUITE-355)', () => {
    mountShortcuts({ selectedClipId: 'clip-1' })
    movePlayhead(2)

    // macOS reports Option+B as '∫'.
    press('∫', { ctrlKey: true, altKey: true, code: 'KeyB' })

    expect(deps.splitClip).toHaveBeenCalledWith('clip-1', 2, true)
  })

  it('splits against the clip as it is now, not as it was when the listener last bound (ESCSUITE-593)', () => {
    // `clips` keeps the same length, so the effect does not re-bind, and the
    // hook's `clips` prop still holds the pre-edit clip: 0 to 4 s.
    mountShortcuts({ selectedClipId: 'clip-1' })
    // A trim/move that leaves the count alone: the store's clip is now 5 to 9 s.
    useEditorStore.setState((s) => ({
      project: {
        ...s.project,
        timeline: {
          ...s.project.timeline,
          clips: s.project.timeline.clips.map((c) => (c.id === 'clip-1' ? { ...c, timelinePosition: 5 } : c)),
        },
      },
    }))
    movePlayhead(7)

    press('b', { ctrlKey: true })

    // The stale clip (0 to 4 s) would put the playhead outside it and skip the split.
    expect(deps.splitClip).toHaveBeenCalledWith('clip-1', 2, false)
    expect(deps.showNotification).toHaveBeenCalledWith('Clip split', 'info')
  })

  it('does nothing with the playhead outside the clip', () => {
    mountShortcuts({ selectedClipId: 'clip-1' })
    movePlayhead(0)

    press('b', { ctrlKey: true })

    expect(deps.splitClip).not.toHaveBeenCalled()
  })

  it('does nothing when the selected id is not on the timeline', () => {
    mountShortcuts({ selectedClipId: 'gone' })
    movePlayhead(2)

    press('b', { ctrlKey: true })

    expect(deps.splitClip).not.toHaveBeenCalled()
  })
})

describe('markers and in/out points', () => {
  it('M drops a marker at the playhead', () => {
    mountShortcuts()
    movePlayhead(3)

    press('m')

    expect(deps.addMarker).toHaveBeenCalledWith(3)
    expect(deps.showNotification).toHaveBeenCalledWith('Marker added', 'info')
  })

  it('Shift+M goes to the next marker', () => {
    mountShortcuts()

    press('M', { shiftKey: true })

    expect(deps.goToNextMarker).toHaveBeenCalled()
    expect(deps.addMarker).not.toHaveBeenCalled()
  })

  it('Ctrl+M goes to the previous marker', () => {
    mountShortcuts()

    press('m', { ctrlKey: true })

    expect(deps.goToPreviousMarker).toHaveBeenCalled()
  })

  it('I sets the in point and names the time', () => {
    mountShortcuts()
    movePlayhead(4)

    press('i')

    expect(deps.setInPoint).toHaveBeenCalledWith(4)
    expect(deps.showNotification).toHaveBeenCalledWith('In point: 0:04', 'info')
  })

  it('O sets the out point and names the time', () => {
    mountShortcuts()
    movePlayhead(4)

    press('o')

    expect(deps.setOutPoint).toHaveBeenCalledWith(4)
    expect(deps.showNotification).toHaveBeenCalledWith('Out point: 0:04', 'info')
  })
})

describe('the shortcuts sheet', () => {
  it('? opens it', () => {
    mountShortcuts()

    press('?')

    expect(deps.setShowShortcuts).toHaveBeenCalledWith(true)
  })

  it('Shift+/ opens it too', () => {
    mountShortcuts()

    press('/', { shiftKey: true })

    expect(deps.setShowShortcuts).toHaveBeenCalledWith(true)
  })

  it('? closes it again', () => {
    mountShortcuts({ showShortcuts: true })

    press('?')

    expect(deps.setShowShortcuts).toHaveBeenCalledWith(false)
  })
})

describe('the Escape cascade, in order', () => {
  /** Everything Escape could act on, all at once. */
  const everything = {
    showShortcuts: true,
    inPoint: 1,
    outPoint: 3,
    selectedClipIds: new Set(['a']),
    selectedClipId: 'clip-1',
  }

  it('first closes the shortcuts sheet — and leaves the key unclaimed', () => {
    mountShortcuts(everything)

    // The only branch of the cascade that does not call preventDefault.
    expect(press('Escape')).toBe(true)
    expect(deps.setShowShortcuts).toHaveBeenCalledWith(false)
    expect(deps.clearInOutPoints).not.toHaveBeenCalled()
  })

  it('then leaves crop mode', () => {
    mountShortcuts({ ...everything, showShortcuts: false, cropClipId: 'clip-1' })

    expect(press('Escape')).toBe(false)
    expect(deps.setCropClipId).toHaveBeenCalledWith(null)
    expect(deps.clearInOutPoints).not.toHaveBeenCalled()
  })

  it('leaves the shortcuts sheet ahead of it', () => {
    mountShortcuts({ ...everything, cropClipId: 'clip-1' })

    press('Escape')

    expect(deps.setShowShortcuts).toHaveBeenCalledWith(false)
    expect(deps.setCropClipId).not.toHaveBeenCalled()
  })

  it('falls through an INERT crop latch and clears the in/out points instead (ESCSUITE-170)', () => {
    // The latch names a clip ('clip-2') that is not the selection
    // ('clip-1' from `everything`) — crop mode is already off on screen, the
    // way it is after the selection changed without Escape ever touching the
    // latch. Reading the raw `cropClipId` here used to claim Escape for a mode
    // that was already off and return before the in/out points were touched.
    mountShortcuts({ ...everything, showShortcuts: false, cropClipId: 'clip-2' })

    expect(press('Escape')).toBe(false)
    expect(deps.setCropClipId).not.toHaveBeenCalled()
    expect(deps.clearInOutPoints).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('In/Out points cleared', 'info')
  })

  it('leaves the key unclaimed when an INERT crop latch is the only thing set (ESCSUITE-170)', () => {
    mountShortcuts({
      showShortcuts: false,
      cropClipId: 'clip-2',
      selectedClipId: null,
      inPoint: null,
      outPoint: null,
      selectedClipIds: new Set<string>(),
    })

    expect(press('Escape')).toBe(true)
    expect(deps.setCropClipId).not.toHaveBeenCalled()
    expect(deps.clearInOutPoints).not.toHaveBeenCalled()
    expect(deps.clearMultiSelection).not.toHaveBeenCalled()
    expect(deps.setSelectedClipId).not.toHaveBeenCalled()
  })

  it('then closes Zoom to region, keeping the selection (ESCSUITE-475)', () => {
    mountShortcuts({ ...everything, showShortcuts: false, zoomRegionClipId: 'clip-1' })

    expect(press('Escape')).toBe(false)
    expect(deps.setZoomRegionClipId).toHaveBeenCalledWith(null)
    expect(deps.clearInOutPoints).not.toHaveBeenCalled()
    expect(deps.setSelectedClipId).not.toHaveBeenCalled()
  })

  it('falls through a Zoom to region latch that names another clip (ESCSUITE-475)', () => {
    mountShortcuts({ ...everything, showShortcuts: false, zoomRegionClipId: 'clip-2' })

    expect(press('Escape')).toBe(false)
    expect(deps.setZoomRegionClipId).not.toHaveBeenCalled()
    expect(deps.clearInOutPoints).toHaveBeenCalled()
  })

  it('then clears the in/out points', () => {
    mountShortcuts({ ...everything, showShortcuts: false })

    expect(press('Escape')).toBe(false)
    expect(deps.clearInOutPoints).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('In/Out points cleared', 'info')
    expect(deps.clearMultiSelection).not.toHaveBeenCalled()
  })

  it('clears them from an out point alone', () => {
    mountShortcuts({ ...everything, showShortcuts: false, inPoint: null })

    press('Escape')

    expect(deps.clearInOutPoints).toHaveBeenCalled()
  })

  it('then clears the multi-selection', () => {
    mountShortcuts({ ...everything, showShortcuts: false, inPoint: null, outPoint: null })

    press('Escape')

    expect(deps.clearMultiSelection).toHaveBeenCalled()
    expect(deps.setSelectedClipId).not.toHaveBeenCalled()
  })

  it('then deselects the single clip', () => {
    mountShortcuts({
      ...everything,
      showShortcuts: false,
      inPoint: null,
      outPoint: null,
      selectedClipIds: new Set<string>(),
    })

    press('Escape')

    expect(deps.setSelectedClipId).toHaveBeenCalledWith(null)
  })

  it('and with nothing to clear, leaves the key alone', () => {
    mountShortcuts()

    expect(press('Escape')).toBe(true)
    expect(deps.setSelectedClipId).not.toHaveBeenCalled()
    expect(deps.clearMultiSelection).not.toHaveBeenCalled()
  })
})

describe('a modal in front of the editor', () => {
  /** Everything the cascade could act on, so a silent key is the gate and not an empty store. */
  const loaded = {
    modalOpen: true,
    selectedClipId: 'clip-1',
    selectedClipIds: new Set(['clip-1']),
    clipboard: [] as Clip[],
    inPoint: 1,
    outPoint: 3,
  }

  it('takes no key at all', () => {
    mountShortcuts(loaded)

    // Each of these claims the key and acts on it when nothing is in front.
    expect(press('z', { ctrlKey: true })).toBe(true)
    expect(press('Delete')).toBe(true)
    expect(press('v')).toBe(true)
    expect(press('?')).toBe(true)
    expect(press('Escape')).toBe(true)

    expect(deps.undo).not.toHaveBeenCalled()
    expect(deps.deleteSelectedClips).not.toHaveBeenCalled()
    expect(deps.removeClipFromTimeline).not.toHaveBeenCalled()
    expect(deps.setActiveTool).not.toHaveBeenCalled()
    expect(deps.setShowShortcuts).not.toHaveBeenCalled()
    expect(deps.clearInOutPoints).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  it('takes them again the moment the modal closes', () => {
    const { rerender } = mountShortcuts(loaded)

    press('v')
    expect(deps.setActiveTool).not.toHaveBeenCalled()

    rerender({ ...deps, modalOpen: false })
    press('v')

    expect(deps.setActiveTool).toHaveBeenCalledWith('select')
  })
})

describe('the listener itself', () => {
  it('holds exactly one keydown listener while mounted', () => {
    const add = vi.spyOn(window, 'addEventListener')
    mountShortcuts()

    expect(add.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(1)
  })

  it('re-binds when a dependency changes, so the handler is never stale', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const { rerender } = mountShortcuts()

    rerender({ ...deps, selectedClipId: 'clip-1' })

    expect(add.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(2)
    expect(remove.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(1)
    // And the new handler is the live one.
    press('Delete')
    expect(deps.removeClipFromTimeline).toHaveBeenCalledWith('clip-1', false)
  })

  it('stops listening on unmount', () => {
    const { unmount } = mountShortcuts()

    unmount()
    press('v')

    expect(deps.setActiveTool).not.toHaveBeenCalled()
  })
})
