import { useDialogBehaviour } from '@escapesuite/shared/hooks';
import styles from '../App.module.css';

/** Nothing here can be dismissed: a load ends by finishing or by rolling back. */
const ignoreEscape = () => {};

/**
 * The modal spinner shown while a project loads.
 *
 * It holds nothing to interact with, but it takes the focus and keeps it, so
 * that no key reaches a control of the outgoing project behind it
 * (ESCSUITE-718). Focus goes back where it was when the load ends.
 *
 * The `{isLoading && …}` guard stays in `App`, so this renders only when
 * there is something to wait for.
 */
export function LoadingOverlay() {
  const dialogRef = useDialogBehaviour(ignoreEscape);
  return (
    <div
      ref={dialogRef}
      className={styles.loadingOverlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="loading-message"
      tabIndex={-1}
    >
      <div className={styles.spinner} aria-hidden="true" />
      <p id="loading-message">Loading project...</p>
    </div>
  );
}
