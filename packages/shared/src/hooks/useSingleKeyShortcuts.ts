import { useCallback, useSyncExternalStore } from 'react'
import {
  setSingleKeyShortcuts,
  singleKeyShortcutsOn,
  subscribeSingleKeyShortcuts,
  type ShortcutTool,
} from '../utils/singleKeyShortcuts'

export interface SingleKeyShortcuts {
  /** Whether the tool's single-key shortcuts are on. */
  on: boolean
  setOn: (on: boolean) => void
  /** A button's hint with its key, "Mute (M)", or without it while the key does nothing. */
  hint: (label: string, key: string) => string
}

/** A tool's single-key shortcut switch, and hints that follow it (ESCSUITE-663). */
export function useSingleKeyShortcuts(tool: ShortcutTool): SingleKeyShortcuts {
  const read = () => singleKeyShortcutsOn(tool)
  const on = useSyncExternalStore(subscribeSingleKeyShortcuts, read, read)
  const setOn = useCallback((next: boolean) => setSingleKeyShortcuts(tool, next), [tool])
  return { on, setOn, hint: (label, key) => (on ? `${label} (${key})` : label) }
}
