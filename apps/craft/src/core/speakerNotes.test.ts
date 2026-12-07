// ESCSUITE-533: speaker notes are remembered on this device, in `localStorage`
// like the device choices, and quietly kept for the page's lifetime only where
// storage is blocked.
import { afterEach, describe, expect, it } from 'vitest'
import { SPEAKER_NOTES_KEY, hasSpeakerNotes, readSpeakerNotes, storeSpeakerNotes } from './speakerNotes'

afterEach(() => {
  localStorage.clear()
})

// A sandboxed frame without allow-same-origin throws on the very access to
// `localStorage`.
function blockStorage() {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')!
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('blocked', 'SecurityError')
    },
  })
  return () => Object.defineProperty(window, 'localStorage', descriptor)
}

describe('speaker notes on this device', () => {
  it('starts empty', () => {
    expect(readSpeakerNotes()).toBe('')
  })

  it('reads back exactly what was stored, line breaks and spacing included', () => {
    storeSpeakerNotes('Intro\n\n  1. Open the menu ')
    expect(localStorage.getItem(SPEAKER_NOTES_KEY)).toBe('Intro\n\n  1. Open the menu ')
    expect(readSpeakerNotes()).toBe('Intro\n\n  1. Open the menu ')
  })

  it('forgets the key once the notes are cleared', () => {
    storeSpeakerNotes('Intro')
    storeSpeakerNotes('')
    expect(localStorage.getItem(SPEAKER_NOTES_KEY)).toBeNull()
    expect(readSpeakerNotes()).toBe('')
  })

  it('reads nothing, and does not throw, where storage cannot be read', () => {
    localStorage.setItem(SPEAKER_NOTES_KEY, 'Intro')
    const restore = blockStorage()
    try {
      expect(readSpeakerNotes()).toBe('')
    } finally {
      restore()
    }
  })

  it('does not throw where storage cannot be written', () => {
    const restore = blockStorage()
    try {
      expect(() => storeSpeakerNotes('Intro')).not.toThrow()
      expect(() => storeSpeakerNotes('')).not.toThrow()
    } finally {
      restore()
    }
  })
})

describe('hasSpeakerNotes', () => {
  it('is false for nothing but whitespace', () => {
    expect(hasSpeakerNotes('')).toBe(false)
    expect(hasSpeakerNotes(' \n\t ')).toBe(false)
  })

  it('is true for any visible text', () => {
    expect(hasSpeakerNotes(' Intro ')).toBe(true)
  })
})
