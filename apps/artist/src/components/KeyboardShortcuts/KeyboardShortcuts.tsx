// The shortcut sheet, and the one key that is still its own.
//
// It is a modal, so `App` counts it in `modalOpen` and the global cascade
// (`app/useAppKeyboardShortcuts.ts`) stops taking keys while it is up. That
// cascade is also what used to *open and close* it, so the second `?` that
// toggles it shut is bound here instead — the same arrangement ESCAPECRAFT's
// playback dialog uses, and what keeps the footer's "Press ? to toggle this
// panel" true.
//
// **Escape closes the sheet, and it is `useDialogBehaviour`'s.** It was bound
// here too until the sheet adopted the shared hook; two listeners for one key
// was one Escape path too many. Closing the sheet costs nothing — it holds no
// state and destroys nothing — so the hook's unconditional Escape is exactly
// the right meaning here. The hook also claims the key in the capture phase on
// `document` and `stopPropagation()`s it, which the sheet's own listener never
// did (it did not need to: the cascades below were already gated).
import { useEffect, useRef } from 'react';
import { OFFLINE_DOCS_NOTE, appVersionLabel, docsUrl, isStandaloneMode } from '@escapesuite/shared/config';
import { NetworkReadout, SingleKeySwitch } from '@escapesuite/shared/components';
import { useDialogBehaviour, useSingleKeyShortcuts } from '@escapesuite/shared/hooks';
import { isSingleCharacterKey, singleKeyIsOff } from '@escapesuite/shared/utils';
import { isTextEntryTarget } from '../../app/useAppKeyboardShortcuts';
import {
  currentShortcutPlatform,
  modifierKey,
  modifierKeyName,
  type ShortcutPlatform,
} from '../../utils/shortcutKeys';
import styles from './KeyboardShortcuts.module.css';

interface KeyboardShortcutsProps {
  isOpen: boolean;
  onClose: () => void;
  /** Whose modifier the chord rows name; read from the browser when absent (ESCSUITE-491). */
  platform?: ShortcutPlatform;
}

/**
 * The chord modifier, which the sheet shows as the platform names it: ⌘ on
 * Apple platforms, Ctrl elsewhere, and Command / Control to a screen reader
 * (ESCSUITE-491). Every chord answers either key; a chord macOS keeps for
 * itself (⌘M) shows Control on a Mac (⌃M).
 */
const MOD = 'Mod';

/** The arrow keys as the sheet draws them: one character each, and no character key. */
const ARROWS: ReadonlySet<string> = new Set(['←', '→', '↑', '↓']);

interface ShortcutGroup {
  title: string;
  shortcuts: { keys: string[]; description: string }[];
}

const shortcutGroups: ShortcutGroup[] = [
  {
    title: 'Tools',
    shortcuts: [
      { keys: ['V'], description: 'Selection Tool' },
      { keys: ['C'], description: 'Razor Tool (Split Clip)' },
      { keys: ['B'], description: 'Ripple Edit Tool' },
    ],
  },
  {
    title: 'Playback',
    shortcuts: [
      { keys: ['Space'], description: 'Play / Pause' },
      { keys: ['←'], description: 'Previous Frame' },
      { keys: ['→'], description: 'Next Frame' },
      { keys: ['Shift', '←'], description: 'Back One Second' },
      { keys: ['Shift', '→'], description: 'Forward One Second' },
      { keys: ['Home'], description: 'Go to Start' },
      { keys: ['End'], description: 'Go to End' },
    ],
  },
  {
    title: 'Editing',
    shortcuts: [
      { keys: [MOD, 'Z'], description: 'Undo' },
      { keys: [MOD, 'Y'], description: 'Redo' },
      { keys: [MOD, 'Shift', 'Z'], description: 'Redo' },
      { keys: ['Delete'], description: 'Delete Selected Clip (Alt: without its linked clips)' },
      { keys: [MOD, 'D'], description: 'Duplicate Clip' },
      { keys: [MOD, 'B'], description: 'Split Clip at Playhead (Alt: without its linked clips)' },
      { keys: ['Escape'], description: 'Deselect' },
    ],
  },
  {
    title: 'Timeline',
    shortcuts: [
      { keys: ['+'], description: 'Zoom In' },
      { keys: ['-'], description: 'Zoom Out' },
      { keys: ['S'], description: 'Toggle Snapping' },
      { keys: ['L'], description: 'Toggle Loop Playback' },
      { keys: ['M'], description: 'Add Marker' },
      { keys: ['Shift', 'M'], description: 'Go to Next Marker' },
      { keys: [MOD, 'M'], description: 'Go to Previous Marker' },
    ],
  },
  {
    // Owned by the focused list of clips (`Timeline/useClipKeyboard.ts`), not by
    // the app cascade; `Timeline.keyboard.test.tsx` presses every row.
    title: 'Timeline Clips',
    shortcuts: [
      { keys: ['←'], description: 'Previous Clip (Tab to the timeline first)' },
      { keys: ['→'], description: 'Next Clip' },
      { keys: ['↑'], description: 'Clip on the Track Above' },
      { keys: ['↓'], description: 'Clip on the Track Below' },
      { keys: ['Enter'], description: 'Select Clip' },
      { keys: [MOD, '←'], description: 'Previous Clip, Keeping the Selection' },
      { keys: [MOD, '→'], description: 'Next Clip, Keeping the Selection' },
      { keys: [MOD, 'Enter'], description: 'Add Clip to the Selection or Take It Out' },
      { keys: ['Alt', '←'], description: 'Move Clip Back a Frame' },
      { keys: ['Alt', '→'], description: 'Move Clip Forward a Frame' },
      { keys: ['Alt', 'Shift', '←'], description: 'Move Clip Back a Second' },
      { keys: ['Alt', 'Shift', '→'], description: 'Move Clip Forward a Second' },
      { keys: ['Alt', '↑'], description: 'Move Clip to the Track Above' },
      { keys: ['Alt', '↓'], description: 'Move Clip to the Track Below' },
      { keys: ['Shift', 'Enter'], description: 'Switch Alt + Left and Right to Trimming the Start, the End, or Back' },
    ],
  },
  {
    title: 'Panels',
    shortcuts: [
      { keys: ['K'], description: 'Toggle Keyframe Panel' },
      { keys: ['?'], description: 'Show Keyboard Shortcuts' },
    ],
  },
  {
    title: 'Keyframe Graph',
    shortcuts: [
      { keys: ['←'], description: 'Previous Keyframe' },
      { keys: ['→'], description: 'Next Keyframe' },
      { keys: ['Home'], description: 'First Keyframe' },
      { keys: ['End'], description: 'Last Keyframe' },
      { keys: ['↑'], description: 'Nudge Value Up' },
      { keys: ['↓'], description: 'Nudge Value Down' },
      { keys: ['Shift', '↑'], description: 'Nudge Value Up (Coarse)' },
      { keys: ['Shift', '↓'], description: 'Nudge Value Down (Coarse)' },
      { keys: ['Alt', '←'], description: 'Nudge Time Back' },
      { keys: ['Alt', '→'], description: 'Nudge Time Forward' },
      { keys: ['Alt', 'Shift', '←'], description: 'Nudge Time Back (Coarse)' },
      { keys: ['Alt', 'Shift', '→'], description: 'Nudge Time Forward (Coarse)' },
      { keys: ['Enter'], description: 'Add Keyframe at Playhead' },
      { keys: ['Delete'], description: 'Delete Keyframe' },
      { keys: ['Backspace'], description: 'Delete Keyframe' },
      { keys: ['Escape'], description: 'Clear Keyframe Selection' },
    ],
  },
  {
    title: 'File',
    shortcuts: [
      { keys: [MOD, 'S'], description: 'Save Project' },
      { keys: [MOD, 'O'], description: 'Open Project' },
      { keys: [MOD, 'E'], description: 'Export Video' },
      { keys: ['Shift', 'E'], description: 'Export Frame as PNG' },
    ],
  },
];

/** Whether a row is one character key, alone or with Shift: what the switch turns off. */
const isSingleKeyRow = (keys: string[]) =>
  isSingleCharacterKey({ key: keys[keys.length - 1], ctrlKey: false, metaKey: false, altKey: false }) &&
  keys.slice(0, -1).every((key) => key === 'Shift') &&
  !ARROWS.has(keys[keys.length - 1]);

export function KeyboardShortcuts({ isOpen, onClose, platform }: KeyboardShortcutsProps) {
  // `onClose` is read through a ref because `App` passes a fresh arrow every
  // render; depending on it directly would re-bind the listener on every
  // keystroke the app re-renders for. Same reason as `useDialogBehaviour`'s —
  // and this is **not** a duplicate of the hook's: the hook's ref serves its
  // own Escape listener, this one serves the `?` listener below. Both are
  // needed; neither can be removed in favour of the other.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const dialogRef = useDialogBehaviour(onClose, isOpen);
  const { on: singleKeysOn } = useSingleKeyShortcuts('escapeartist');

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // The same typing guard the other two window listeners open with. The
      // sheet traps focus now, so no field inside it can take a keystroke and
      // the header's project-name input is no longer Tab-reachable behind it —
      // but this listener is on `window`, which every field in the document
      // reaches, so the guard is still what keeps a typed `?` a `?`.
      // The sheet's own switch is an input too, and takes no text.
      if (isTextEntryTarget(e.target) || singleKeyIsOff('escapeartist', e)) {
        return;
      }

      // No stopPropagation and no preventDefault: the editor's two cascades
      // are already gated on `App`'s `modalOpen` while the sheet is up, so
      // there is nothing below to stop, and `?` has no default worth taking
      // away.
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  if (!isOpen) return null;

  const onPlatform = platform ?? currentShortcutPlatform();
  // `letter` is the row's last key: a chord macOS keeps for itself (⌘M
  // minimises the window) names Control on a Mac instead (ESCSUITE-491).
  const shown = (key: string, letter: string) => (key === MOD ? modifierKey(onPlatform, letter) : key);
  const spoken = (key: string, letter: string) => (key === MOD ? modifierKeyName(onPlatform, letter) : key);

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={styles.panel}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="keyboard-shortcuts-title"
      >
        <div className={styles.header}>
          <h2 id="keyboard-shortcuts-title">Keyboard Shortcuts</h2>
          <button className={styles.closeButton} onClick={onClose} title="Close (Escape)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Above the list it switches, so it is seen before any of it (ESCSUITE-663). */}
        <div className={styles.singleKeys}>
          <SingleKeySwitch tool="escapeartist" keys="the letters, + and −, and ?, with Shift or without" />
        </div>

        {/* The groups scroll and hold no controls of their own, so the region
            itself has to be in the tab order for a keyboard to scroll it
            (axe: scrollable-region-focusable). */}
        <div className={styles.content} tabIndex={0}>
          {shortcutGroups.map((group) => (
            <div key={group.title} className={styles.group}>
              <h3 className={styles.groupTitle}>{group.title}</h3>
              <div className={styles.shortcuts}>
                {group.shortcuts.map((shortcut, index) => (
                  <div
                    key={index}
                    className={`${styles.shortcutRow} ${!singleKeysOn && isSingleKeyRow(shortcut.keys) ? styles.off : ''}`}
                  >
                    {/* The keys as drawn are hidden from a screen reader, which
                        is read the chord spelled out instead ("Command+Z"). */}
                    <div className={styles.keys} aria-hidden="true">
                      {shortcut.keys.map((key, keyIndex) => (
                        <span key={keyIndex}>
                          <kbd className={styles.key}>{shown(key, shortcut.keys[shortcut.keys.length - 1])}</kbd>
                          {keyIndex < shortcut.keys.length - 1 && (
                            <span className={styles.plus}>+</span>
                          )}
                        </span>
                      ))}
                    </div>
                    <span className="visually-hidden">{shortcut.keys.map((key) => spoken(key, shortcut.keys[shortcut.keys.length - 1])).join('+')}</span>
                    <span className={styles.description}>
                      {shortcut.description}
                      {!singleKeysOn && isSingleKeyRow(shortcut.keys) && ' (off)'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* The sheet lists keys; the hub's docs page is the full guide (ESCSUITE-586).
            In a new tab, so the edit is not navigated away from; before the
            readout, whose last link ends the focus trap. */}
        <p className={styles.guide}>
          <a href={docsUrl('editing')} target="_blank" rel="noopener noreferrer">
            Full guide: Editing with ESCAPEARTIST
          </a>
        </p>
        {/* The offline file's link above needs a network; the release has the guide as one file too (ESCSUITE-588). */}
        {isStandaloneMode() && <p className={styles.guideNote}>{OFFLINE_DOCS_NOTE}</p>}

        {/* What this page has requested so far, as it reports it itself (ESCSUITE-529). */}
        <div className={styles.network}>
          <NetworkReadout />
        </div>

        <div className={styles.footer}>
          <span className={styles.tip}>
            {singleKeysOn ? (
              <>Press <kbd className={styles.key}>?</kbd> to toggle this panel</>
            ) : (
              <>Press <kbd className={styles.key}>Escape</kbd> to close this panel</>
            )}
          </span>
          {/* Which build this is, for a bug report (ESCSUITE-369). */}
          <span className={styles.version}>{appVersionLabel('ESCAPEARTIST', __APP_VERSION__)}</span>
        </div>
      </div>
    </div>
  );
}
