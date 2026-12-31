import { useEffect, useRef } from 'react';
import { useDialogBehaviour } from '@escapesuite/shared/hooks';
import styles from './ProjectLoadDialog.module.css';

interface ProjectLoadDialogProps {
  isOpen: boolean;
  isSaving?: boolean;
  /** Why Save & Load did not save, while the question is still open. */
  saveError?: string | null;
  /**
   * What Save & Load's copy left out. The dialog then asks a second question,
   * whether to load all the same (ESCSUITE-696).
   */
  incompleteSave?: string | null;
  onCancel: () => void;
  onSaveAndLoad: () => void;
  onDiscardAndLoad: () => void;
}

/**
 * The "you have unsaved work" question asked in front of opening a project.
 *
 * **Escape cancels**, the same path as the Cancel button. The other two answers
 * — save then load, discard then load — both replace what is on the timeline, so
 * neither can be what a dismissal key does; cancelling is the only one of the
 * three that leaves the editor exactly as the user left it.
 *
 * After a save that left media out there are two answers: Cancel, or Load
 * Anyway, which is `onDiscardAndLoad`. Saving again is not one of them: over
 * the file just picked it would refuse, and as a download it would leave the
 * same media out again.
 *
 * Trap, initial focus and focus restore come from `useDialogBehaviour`. The
 * dialog returns `null` while closed but is mounted for the life of its parent,
 * so it passes `isOpen` and the effect opens and closes with the flag — the same
 * arrangement `ExportDialog` uses.
 */
export function ProjectLoadDialog({
  isOpen,
  isSaving,
  saveError,
  incompleteSave,
  onCancel,
  onSaveAndLoad,
  onDiscardAndLoad,
}: ProjectLoadDialogProps) {
  const dialogRef = useDialogBehaviour(onCancel, isOpen);

  // Disabling or removing the focused Save button would otherwise send focus
  // to the page.
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isOpen && (isSaving || incompleteSave)) cancelRef.current?.focus();
  }, [isOpen, isSaving, incompleteSave]);

  if (!isOpen) return null;

  return (
    <div className={styles.overlay} data-testid="project-load-dialog">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-load-title"
      >
        <div className={styles.header}>
          <h2 className={styles.title} id="project-load-title">Load Project</h2>
        </div>
        <div className={styles.body}>
          {/* The keys make the alert a new element, which is what screen readers announce. */}
          {incompleteSave ? (
            <p key="incomplete" className={styles.error} role="alert">
              The saved copy is incomplete. {incompleteSave} Loading now replaces your current work.
            </p>
          ) : (
            <p key="question" className={styles.message}>
              Loading a project will replace your current work.
            </p>
          )}
          {saveError && (
            <p className={styles.error} role="alert">
              {saveError}
            </p>
          )}
          <div className={styles.actions}>
            <button
              ref={cancelRef}
              className={styles.cancelButton}
              onClick={onCancel}
              data-testid="project-load-cancel"
            >
              Cancel
            </button>
            {!incompleteSave && (
              <button
                className={styles.saveButton}
                onClick={onSaveAndLoad}
                disabled={isSaving}
                data-testid="project-load-save"
              >
                Save &amp; Load
              </button>
            )}
            <button
              className={styles.discardButton}
              onClick={onDiscardAndLoad}
              disabled={isSaving}
              data-testid="project-load-discard"
            >
              {incompleteSave ? 'Load Anyway' : 'Discard & Load'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
