import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isSingleCharacterKey,
  setSingleKeyShortcuts,
  singleKeyIsOff,
  singleKeyShortcutsOn,
  singleKeyStorageKey,
  subscribeSingleKeyShortcuts,
} from './singleKeyShortcuts'

const press = (key: string, init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key, ...init })

afterEach(() => {
  vi.restoreAllMocks()
  setSingleKeyShortcuts('escapecraft', true)
  setSingleKeyShortcuts('escapeartist', true)
})

describe('single-key shortcut switch', () => {
  it('is on until someone turns it off, and remembers that in this browser', () => {
    expect(singleKeyShortcutsOn('escapecraft')).toBe(true)
    setSingleKeyShortcuts('escapecraft', false)
    expect(singleKeyShortcutsOn('escapecraft')).toBe(false)
    expect(localStorage.getItem(singleKeyStorageKey('escapecraft'))).toBe('off')
    setSingleKeyShortcuts('escapecraft', true)
    expect(singleKeyShortcutsOn('escapecraft')).toBe(true)
    expect(localStorage.getItem(singleKeyStorageKey('escapecraft'))).toBeNull()
  })

  it('is one switch per tool', () => {
    setSingleKeyShortcuts('escapecraft', false)
    expect(singleKeyShortcutsOn('escapeartist')).toBe(true)
  })

  it('is on where storage cannot be read, and holds for the page where it cannot be written', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(singleKeyShortcutsOn('escapeartist')).toBe(true)
    setSingleKeyShortcuts('escapeartist', false)
    expect(singleKeyShortcutsOn('escapeartist')).toBe(false)
  })

  it('tells its listeners about a change here and in another tab, until they stop listening', () => {
    const first = vi.fn()
    const second = vi.fn()
    const stopFirst = subscribeSingleKeyShortcuts(first)
    const stopSecond = subscribeSingleKeyShortcuts(second)
    setSingleKeyShortcuts('escapecraft', false)
    expect(first).toHaveBeenCalledTimes(1)
    stopFirst()
    window.dispatchEvent(new StorageEvent('storage', { key: singleKeyStorageKey('escapecraft') }))
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(2)
    stopSecond()
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    expect(second).toHaveBeenCalledTimes(2)
  })
})

describe('isSingleCharacterKey', () => {
  it.each(['r', 'R', '0', '?', '+', '=', 'é', 'ж'])('takes %s', (key) => {
    expect(isSingleCharacterKey(press(key))).toBe(true)
    expect(isSingleCharacterKey(press(key, { shiftKey: true }))).toBe(true)
  })

  it.each([' ', 'Escape', 'Enter', 'Delete', 'ArrowLeft', 'Home', 'F1'])('leaves %j', (key) => {
    expect(isSingleCharacterKey(press(key))).toBe(false)
  })

  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }])('leaves a combination: %j', (init) => {
    expect(isSingleCharacterKey(press('s', init))).toBe(false)
  })
})

it('singleKeyIsOff is true for a character key alone, and only while the switch is off', () => {
  expect(singleKeyIsOff('escapecraft', press('r'))).toBe(false)
  setSingleKeyShortcuts('escapecraft', false)
  expect(singleKeyIsOff('escapecraft', press('r'))).toBe(true)
  expect(singleKeyIsOff('escapecraft', press('Escape'))).toBe(false)
  expect(singleKeyIsOff('escapeartist', press('r'))).toBe(false)
})
