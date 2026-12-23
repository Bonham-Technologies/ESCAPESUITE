/**
 * The switch for shortcuts made of one character key (ESCSUITE-663): a letter,
 * a digit or a punctuation mark, with or without Shift, and no other modifier.
 * Someone who dictates, or who hits keys by accident, can set off a run of
 * them by speaking or leaning on one word (WCAG 2.1.4, Character Key
 * Shortcuts). Off, the tool answers none of them. Space, the arrows, Escape,
 * Delete and the like, and every Ctrl, Cmd or Alt combination, keep working.
 *
 * One switch per tool, on by default, remembered in this browser. Where storage
 * is blocked it lasts until the page closes.
 */
export type ShortcutTool = 'escapecraft' | 'escapeartist'

/** The `localStorage` key a tool's switch is kept under; it holds `off` or is absent. */
export function singleKeyStorageKey(tool: ShortcutTool): string {
  return `${tool}-single-key-shortcuts`
}

/** What storage would not keep: blocked, or full. Lasts until the page closes. */
const unsaved = new Map<ShortcutTool, boolean>()
const listeners = new Set<() => void>()
const tellAll = () => listeners.forEach((listener) => listener())

/** Whether `tool`'s single-key shortcuts are on. */
export function singleKeyShortcutsOn(tool: ShortcutTool): boolean {
  const kept = unsaved.get(tool)
  if (kept !== undefined) return kept
  try {
    return localStorage.getItem(singleKeyStorageKey(tool)) !== 'off'
  } catch {
    return true
  }
}

/** Turn `tool`'s single-key shortcuts on or off, and remember it. */
export function setSingleKeyShortcuts(tool: ShortcutTool, on: boolean): void {
  try {
    if (on) localStorage.removeItem(singleKeyStorageKey(tool))
    else localStorage.setItem(singleKeyStorageKey(tool), 'off')
    unsaved.delete(tool)
  } catch {
    unsaved.set(tool, on)
  }
  tellAll()
}

/** Call `listener` when a switch changes, in this tab or another. Returns the way to stop. */
export function subscribeSingleKeyShortcuts(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', tellAll)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', tellAll)
  }
}

/** Whether a key press is one character on its own: what the switch is about. */
export function isSingleCharacterKey(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>
): boolean {
  // A named key ("Enter", "ArrowLeft") is longer than one character. Space is
  // one, but no letter, number or symbol: it presses buttons.
  return [...event.key].length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey
}

/** Whether `tool` must leave this key press alone because its switch is off. */
export function singleKeyIsOff(
  tool: ShortcutTool,
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>
): boolean {
  return isSingleCharacterKey(event) && !singleKeyShortcutsOn(tool)
}
