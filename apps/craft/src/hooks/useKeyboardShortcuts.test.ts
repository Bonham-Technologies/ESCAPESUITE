// The window-level shortcuts: which handler each key reaches, in which state,
// and when the listener is bound and unbound.
//
// Nothing here is mocked — the hook takes its handlers as arguments, so the
// tests hand it counted stand-ins and drive real keydown events.
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { setSingleKeyShortcuts } from '@escapesuite/shared/utils'
import { useKeyboardShortcuts, type KeyboardShortcutsDeps } from './useKeyboardShortcuts'
import type { RecordingState } from '../store/types'

function makeHandlers() {
  return {
    handleStartRecording: vi.fn<() => void>(),
    handlePauseRecording: vi.fn<() => void>(),
    handleResumeRecording: vi.fn<() => void>(),
    handleStopRecording: vi.fn<() => void>(),
    cancelCountdown: vi.fn<() => void>(),
    handleCancelRecording: vi.fn<() => void>(),
    handleMark: vi.fn<() => void>(),
  }
}

let handlers: ReturnType<typeof makeHandlers>
let addListener: MockInstance
let removeListener: MockInstance

beforeEach(() => {
  handlers = makeHandlers()
  addListener = vi.spyOn(window, 'addEventListener')
  removeListener = vi.spyOn(window, 'removeEventListener')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function deps(state: RecordingState, canRecord = true, modalOpen = false): KeyboardShortcutsDeps {
  return { state, canRecord, modalOpen, ...handlers }
}

function mountShortcuts(state: RecordingState, canRecord = true, modalOpen = false) {
  return renderHook((props: KeyboardShortcutsDeps) => useKeyboardShortcuts(props), {
    initialProps: deps(state, canRecord, modalOpen),
  })
}

function press(key: string, target: EventTarget = window): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
}

/** How many keydown listeners the hook currently holds on the window. */
function keydownBindings(): number {
  const added = addListener.mock.calls.filter(([type]) => type === 'keydown').length
  const removed = removeListener.mock.calls.filter(([type]) => type === 'keydown').length
  return added - removed
}

describe('useKeyboardShortcuts R', () => {
  it('starts a recording when idle', () => {
    mountShortcuts('idle')

    press('r')

    expect(handlers.handleStartRecording).toHaveBeenCalledTimes(1)
  })

  it('accepts the shifted key as well', () => {
    mountShortcuts('idle')

    press('R')

    expect(handlers.handleStartRecording).toHaveBeenCalledTimes(1)
  })

  it('does nothing while a recording is already running', () => {
    mountShortcuts('recording')

    press('r')

    expect(handlers.handleStartRecording).not.toHaveBeenCalled()
  })

  it('does nothing while the record button itself is blocked', () => {
    mountShortcuts('idle', false)

    press('r')

    expect(handlers.handleStartRecording).not.toHaveBeenCalled()
  })
})

describe('useKeyboardShortcuts P and S', () => {
  it('pauses a running recording and resumes a paused one', () => {
    const { rerender } = mountShortcuts('recording')

    press('p')
    expect(handlers.handlePauseRecording).toHaveBeenCalledTimes(1)

    rerender(deps('paused'))
    press('P')
    expect(handlers.handleResumeRecording).toHaveBeenCalledTimes(1)
  })

  it('ignores P when there is nothing to pause', () => {
    mountShortcuts('idle')

    press('p')

    expect(handlers.handlePauseRecording).not.toHaveBeenCalled()
    expect(handlers.handleResumeRecording).not.toHaveBeenCalled()
  })

  it('stops a running or paused recording', () => {
    const { rerender } = mountShortcuts('recording')

    press('s')
    rerender(deps('paused'))
    press('s')

    expect(handlers.handleStopRecording).toHaveBeenCalledTimes(2)
  })

  it('ignores S when idle', () => {
    mountShortcuts('idle')

    press('s')

    expect(handlers.handleStopRecording).not.toHaveBeenCalled()
  })

  // ESCSUITE-106: recorder.stop() is a no-op before start(), so S must stay
  // gated away from the countdown the same way it always has — the button
  // fix is a separate concern from this shortcut's own gate.
  it('ignores S during the countdown', () => {
    mountShortcuts('countdown')

    press('s')

    expect(handlers.handleStopRecording).not.toHaveBeenCalled()
  })
})

describe('useKeyboardShortcuts Escape', () => {
  it('cancels a countdown', () => {
    mountShortcuts('countdown')

    press('Escape')

    expect(handlers.cancelCountdown).toHaveBeenCalledTimes(1)
    expect(handlers.handleCancelRecording).not.toHaveBeenCalled()
  })

  it('cancels a live take, running or paused', () => {
    const { rerender } = mountShortcuts('recording')

    press('Escape')
    rerender(deps('paused'))
    press('Escape')

    expect(handlers.handleCancelRecording).toHaveBeenCalledTimes(2)
    expect(handlers.cancelCountdown).not.toHaveBeenCalled()
  })

  // ESCSUITE-93/109, pinned here so the 'saving' gate below cannot widen into
  // it: a take whose capture request is still outstanding — the share picker
  // or the camera prompt is on screen — IS cancellable, and Escape is how it
  // is cancelled. The attempt that resumes afterwards finds a token that is no
  // longer its own and releases what it was handed.
  it('cancels an attempt that is still preparing', () => {
    mountShortcuts('preparing')

    press('Escape')

    expect(handlers.handleCancelRecording).toHaveBeenCalledTimes(1)
    expect(handlers.cancelCountdown).not.toHaveBeenCalled()
  })

  // ESCSUITE-174. 'saving' is neither 'idle' nor 'countdown', so Escape used to
  // run handleCancelRecording() over a take that was already gone: the store
  // went back to 'idle', the sidebar unlocked mid-write, and Record was live
  // again while the write carried on behind it. There is nothing left to
  // cancel by then — only the write — which is the same posture the Record
  // button takes in 'preparing'/'saving' (ESCSUITE-106).
  it('does nothing while the finished take is being saved', () => {
    mountShortcuts('saving')

    press('Escape')

    expect(handlers.handleCancelRecording).not.toHaveBeenCalled()
    expect(handlers.cancelCountdown).not.toHaveBeenCalled()
  })

  it('does nothing when idle', () => {
    mountShortcuts('idle')

    press('Escape')

    expect(handlers.cancelCountdown).not.toHaveBeenCalled()
    expect(handlers.handleCancelRecording).not.toHaveBeenCalled()
  })
})

// ESCSUITE-567: M marks the moment, and only while a take is recording.
describe('useKeyboardShortcuts M', () => {
  it('marks the moment while recording, shifted or not', () => {
    mountShortcuts('recording')

    press('m')
    press('M')

    expect(handlers.handleMark).toHaveBeenCalledTimes(2)
  })

  for (const state of ['idle', 'preparing', 'countdown', 'paused', 'saving'] as const) {
    it(`does nothing in ${state}`, () => {
      mountShortcuts(state)

      press('m')

      expect(handlers.handleMark).not.toHaveBeenCalled()
    })
  }

  it('does nothing while the user types in a field, on the page or in the Float controls window', () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const inner = frame.contentWindow! as Window & typeof globalThis
    const notes = inner.document.createElement('textarea')
    inner.document.body.append(notes)
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    const select = document.createElement('select')
    document.body.append(input, textarea, select)
    renderHook((props: KeyboardShortcutsDeps) => useKeyboardShortcuts(props), {
      initialProps: { ...deps('recording'), floatingWindow: inner },
    })

    for (const field of [input, textarea, select]) press('m', field)
    act(() => {
      notes.dispatchEvent(new inner.KeyboardEvent('keydown', { key: 'm', bubbles: true }))
    })

    expect(handlers.handleMark).not.toHaveBeenCalled()
  })

  it('answers M pressed in the Float controls window', () => {
    const floating = new EventTarget() as unknown as Window
    renderHook((props: KeyboardShortcutsDeps) => useKeyboardShortcuts(props), {
      initialProps: { ...deps('recording'), floatingWindow: floating },
    })

    press('m', floating)

    expect(handlers.handleMark).toHaveBeenCalledTimes(1)
  })

  it('does nothing while a modal is open (the playback dialog keeps M for mute)', () => {
    mountShortcuts('recording', true, true)

    press('m')

    expect(handlers.handleMark).not.toHaveBeenCalled()
  })

  it('is no other shortcut', () => {
    mountShortcuts('recording')

    press('m')

    expect(handlers.handlePauseRecording).not.toHaveBeenCalled()
    expect(handlers.handleStopRecording).not.toHaveBeenCalled()
    expect(handlers.handleCancelRecording).not.toHaveBeenCalled()
  })
})

describe('useKeyboardShortcuts binding', () => {
  it('ignores keys it has no shortcut for', () => {
    mountShortcuts('idle')

    press('x')

    expect(handlers.handleStartRecording).not.toHaveBeenCalled()
  })

  it('stays out of the way while the user is typing', () => {
    mountShortcuts('idle')
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    document.body.append(input, textarea)

    press('r', input)
    press('r', textarea)

    expect(handlers.handleStartRecording).not.toHaveBeenCalled()
  })

  // ESCSUITE-511: a letter typed in a device picker jumps to an option, and
  // must not start a take as well.
  it('stays out of the way of a focused select', () => {
    mountShortcuts('idle')
    const select = document.createElement('select')
    document.body.append(select)

    press('r', select)

    expect(handlers.handleStartRecording).not.toHaveBeenCalled()
  })

  it('stops listening once the screen goes away', () => {
    const { unmount } = mountShortcuts('idle')

    unmount()
    press('r')

    expect(keydownBindings()).toBe(0)
    expect(handlers.handleStartRecording).not.toHaveBeenCalled()
  })

  it('re-binds when a handler changes identity, holding one listener at a time', () => {
    const { rerender } = mountShortcuts('idle')
    expect(keydownBindings()).toBe(1)

    // handleStartRecording is rebuilt on every config change; the listener
    // follows it rather than keeping the stale closure.
    const replacement = vi.fn<() => void>()
    rerender({ ...deps('idle'), handleStartRecording: replacement })

    expect(keydownBindings()).toBe(1)
    press('r')
    expect(replacement).toHaveBeenCalledTimes(1)
    expect(handlers.handleStartRecording).not.toHaveBeenCalled()
  })
})

describe('useKeyboardShortcuts in the "Float controls" window (ESCSUITE-400)', () => {
  // A stand-in for the Picture-in-Picture window: a real EventTarget, which is
  // all the hook asks of it.
  function floatingWindow(): Window {
    return new EventTarget() as unknown as Window
  }

  it('answers R, P and S pressed in the floating window', () => {
    const floating = floatingWindow()
    const { rerender } = renderHook((props: KeyboardShortcutsDeps) => useKeyboardShortcuts(props), {
      initialProps: { ...deps('idle'), floatingWindow: floating },
    })

    press('r', floating)
    expect(handlers.handleStartRecording).toHaveBeenCalledTimes(1)

    rerender({ ...deps('recording'), floatingWindow: floating })
    press('p', floating)
    expect(handlers.handlePauseRecording).toHaveBeenCalledTimes(1)
    press('s', floating)
    expect(handlers.handleStopRecording).toHaveBeenCalledTimes(1)
  })

  it('still answers on the page while the floating window is open', () => {
    renderHook((props: KeyboardShortcutsDeps) => useKeyboardShortcuts(props), {
      initialProps: { ...deps('recording'), floatingWindow: floatingWindow() },
    })

    press('p')

    expect(handlers.handlePauseRecording).toHaveBeenCalledTimes(1)
  })

  // ESCSUITE-533: the speaker notes box in the window is an element of that
  // window's own realm, so the page's `HTMLTextAreaElement` does not match it.
  // Typing "s" in the notes must not stop the take.
  it('stays out of the way while the user types in a field inside the window', () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const inner = frame.contentWindow! as Window & typeof globalThis
    const textarea = inner.document.createElement('textarea')
    const input = inner.document.createElement('input')
    const select = inner.document.createElement('select')
    inner.document.body.append(textarea, input, select)
    expect(textarea).not.toBeInstanceOf(HTMLTextAreaElement)
    renderHook((props: KeyboardShortcutsDeps) => useKeyboardShortcuts(props), {
      initialProps: { ...deps('recording'), floatingWindow: inner },
    })

    for (const field of [textarea, input, select]) {
      act(() => {
        field.dispatchEvent(new inner.KeyboardEvent('keydown', { key: 's', bubbles: true }))
        field.dispatchEvent(new inner.KeyboardEvent('keydown', { key: 'p', bubbles: true }))
      })
    }

    expect(handlers.handleStopRecording).not.toHaveBeenCalled()
    expect(handlers.handlePauseRecording).not.toHaveBeenCalled()
  })

  it('stops listening to the window once it has closed', () => {
    const floating = floatingWindow()
    const { rerender } = renderHook((props: KeyboardShortcutsDeps) => useKeyboardShortcuts(props), {
      initialProps: { ...deps('recording'), floatingWindow: floating } as KeyboardShortcutsDeps,
    })

    rerender({ ...deps('recording'), floatingWindow: null })
    press('p', floating)

    expect(handlers.handlePauseRecording).not.toHaveBeenCalled()
    expect(keydownBindings()).toBe(1)
  })
})

describe('useKeyboardShortcuts while a modal is open', () => {
  it('lets no shortcut through', () => {
    const { rerender } = mountShortcuts('idle', true, true)

    press('r')
    rerender(deps('recording', true, true))
    press('p')
    press('s')
    press('Escape')
    rerender(deps('countdown', true, true))
    press('Escape')

    expect(handlers.handleStartRecording).not.toHaveBeenCalled()
    expect(handlers.handlePauseRecording).not.toHaveBeenCalled()
    expect(handlers.handleStopRecording).not.toHaveBeenCalled()
    expect(handlers.handleCancelRecording).not.toHaveBeenCalled()
    expect(handlers.cancelCountdown).not.toHaveBeenCalled()
  })

  it('goes back to listening once the modal closes', () => {
    const { rerender } = mountShortcuts('idle', true, true)

    press('r')
    expect(handlers.handleStartRecording).not.toHaveBeenCalled()

    rerender(deps('idle', true, false))
    press('r')

    expect(handlers.handleStartRecording).toHaveBeenCalledTimes(1)
    expect(keydownBindings()).toBe(1)
  })
})

describe('modifier chords and held keys are not recorder shortcuts (ESCSUITE-222)', () => {
  function pressWith(key: string, init: KeyboardEventInit) {
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))
    })
  }
  const modifiers: Array<[string, KeyboardEventInit]> = [
    ['Cmd', { metaKey: true }],
    ['Ctrl', { ctrlKey: true }],
    ['Alt', { altKey: true }],
  ]
  const keys: Array<[string, RecordingState, keyof ReturnType<typeof makeHandlers>]> = [
    ['r', 'idle', 'handleStartRecording'],
    ['p', 'recording', 'handlePauseRecording'],
    ['p', 'paused', 'handleResumeRecording'],
    ['s', 'recording', 'handleStopRecording'],
    ['Escape', 'countdown', 'cancelCountdown'],
    ['Escape', 'recording', 'handleCancelRecording'],
    ['m', 'recording', 'handleMark'],
  ]

  for (const [key, state, handler] of keys) {
    for (const [name, init] of modifiers) {
      it(`${name}+${key} in ${state} does not reach ${handler}`, () => {
        mountShortcuts(state)
        pressWith(key, init)
        expect(handlers[handler]).not.toHaveBeenCalled()
      })
    }
    it(`${key} in ${state} still reaches ${handler} with no modifier`, () => {
      mountShortcuts(state)
      pressWith(key, {})
      expect(handlers[handler]).toHaveBeenCalledTimes(1)
    })
    it(`Shift+${key} in ${state} is untouched and reaches ${handler}`, () => {
      mountShortcuts(state)
      pressWith(key, { shiftKey: true })
      expect(handlers[handler]).toHaveBeenCalledTimes(1)
    })
    it(`a held ${key} in ${state} (repeat) does not reach ${handler}`, () => {
      mountShortcuts(state)
      pressWith(key, { repeat: true })
      expect(handlers[handler]).not.toHaveBeenCalled()
    })
  }
})

describe('with single-key shortcuts switched off (ESCSUITE-663)', () => {
  beforeEach(() => setSingleKeyShortcuts('escapecraft', false))
  afterEach(() => setSingleKeyShortcuts('escapecraft', true))

  it.each(['idle', 'recording', 'paused'] as RecordingState[])('R, P, S and M do nothing in %s', (state) => {
    mountShortcuts(state)
    for (const key of ['r', 'p', 's', 'm', 'R', 'P', 'S', 'M']) press(key)
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled()
  })

  it('Escape still cancels', () => {
    mountShortcuts('recording')
    press('Escape')
    expect(handlers.handleCancelRecording).toHaveBeenCalledTimes(1)
  })

  it('works again as soon as it is switched back on, from the switch itself', () => {
    mountShortcuts('recording')
    const control = Object.assign(document.createElement('input'), { type: 'checkbox' })
    document.body.append(control)
    press('s', control)
    expect(handlers.handleStopRecording).not.toHaveBeenCalled()
    setSingleKeyShortcuts('escapecraft', true)
    press('s', control)
    expect(handlers.handleStopRecording).toHaveBeenCalledTimes(1)
  })
})
