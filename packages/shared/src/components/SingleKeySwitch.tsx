import { useId } from 'react'
import { useSingleKeyShortcuts } from '../hooks/useSingleKeyShortcuts'
import type { ShortcutTool } from '../utils/singleKeyShortcuts'
import styles from './SingleKeySwitch.module.css'

interface SingleKeySwitchProps {
  tool: ShortcutTool
  /** The tool's own keys, named: "R, P, S and M". */
  keys: string
  /** The switch alone, in a row of keys: the note is there for a screen reader and as a tooltip. */
  compact?: boolean
}

/** The switch that turns a tool's single-key shortcuts off, shown where they are listed (ESCSUITE-663). */
export function SingleKeySwitch({ tool, keys, compact = false }: SingleKeySwitchProps) {
  const { on, setOn } = useSingleKeyShortcuts(tool)
  const noteId = useId()
  const note = `Turn this off if you dictate, or press keys by accident. It covers ${keys}. Space, the arrows, Escape and combinations with Ctrl, ⌘ or Alt keep working.`
  return (
    <div className={compact ? styles.compact : styles.field} title={compact ? note : undefined}>
      <label className={styles.label}>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          onChange={(event) => setOn(event.target.checked)}
          aria-describedby={noteId}
        />
        Single-key shortcuts
      </label>
      <p id={noteId} className={compact ? styles.hiddenNote : styles.note}>
        {note}
      </p>
    </div>
  )
}
