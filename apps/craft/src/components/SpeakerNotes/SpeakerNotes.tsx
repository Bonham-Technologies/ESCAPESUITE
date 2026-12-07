import { useId } from 'react';
import { useRecorderStore } from '../../store/recorderStore';
import styles from '../../App.module.css';

/** Where the "Float controls" window stands, as far as the notes are concerned. */
export type NotesFloatState =
  /** No window open (or none can be). */
  | 'closed'
  /** A window is open and shows the notes; the page's box steps aside. */
  | 'notes'
  /** A window is open without the notes: it opened while there were none. */
  | 'controls-only';

/** What the box says about itself on the page and in the window. */
export const NOT_RECORDED_HINT = 'Stays on this device and isn’t recorded.';

interface SpeakerNotesProps {
  /** `page`: the sidebar section. `floating`: the box in the Float controls window. */
  variant: 'page' | 'floating';
  /** Page only: whether this browser can float the controls at all. */
  canFloat?: boolean;
  /** Page only: the Float controls window's state. */
  floatState?: NotesFloatState;
}

/**
 * Speaker notes (ESCSUITE-533): a script to read from while recording, kept
 * on this device (`core/speakerNotes.ts`) and never part of a take.
 *
 * On the page it is a sidebar section with a resizable box. While the "Float
 * controls" window is open with the notes in it, the page's box steps aside
 * and says where they are, so there is one place to type and a capture of
 * CRAFT's own tab does not carry the script. In the window it is the same box,
 * bound to the same store, filling the space under the controls; it scrolls,
 * and grows when the window is resized.
 *
 * It subscribes to `speakerNotes` itself, so a keystroke redraws this and not
 * App.
 */
export function SpeakerNotes({ variant, canFloat = false, floatState = 'closed' }: SpeakerNotesProps) {
  const notes = useRecorderStore((s) => s.speakerNotes);
  const setNotes = useRecorderStore((s) => s.setSpeakerNotes);
  const headingId = useId();
  const hintId = useId();

  const box = (
    <textarea
      className={styles.speakerNotesBox}
      value={notes}
      onChange={(e) => setNotes(e.target.value)}
      aria-labelledby={headingId}
      aria-describedby={hintId}
      rows={variant === 'page' ? 6 : undefined}
    />
  );

  if (variant === 'floating') {
    return (
      <section className={styles.floatingNotes} aria-labelledby={headingId}>
        <h2 className={styles.floatingNotesTitle} id={headingId}>
          Speaker notes
        </h2>
        {box}
        <p className={styles.storagePersistence} id={hintId}>
          {NOT_RECORDED_HINT}
        </p>
      </section>
    );
  }

  const hint =
    floatState === 'notes'
      ? NOT_RECORDED_HINT
      : floatState === 'controls-only'
      ? `${NOT_RECORDED_HINT} Close and reopen Float controls to read them there.`
      : canFloat
      ? `${NOT_RECORDED_HINT} Float controls shows them on top of what you record; record a window or a tab, not your whole screen, to keep them out of view.`
      : NOT_RECORDED_HINT;

  return (
    <section className={styles.sidebarSection} aria-labelledby={headingId}>
      <h2 className={styles.sidebarTitle} id={headingId}>
        Speaker notes
      </h2>
      {floatState === 'notes' ? (
        <p className={styles.speakerNotesElsewhere}>Your notes are in the Float controls window.</p>
      ) : (
        box
      )}
      <p className={styles.storagePersistence} id={hintId}>
        {hint}
      </p>
    </section>
  );
}
