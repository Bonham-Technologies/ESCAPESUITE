import { useEffect, useRef } from 'react';
import { useDialogBehaviour } from '@escapesuite/shared/hooks';
import styles from './ProjectLoadDialog.module.css';

interface ProjectLoadDialogProps {
  isOpen: boolean;
  isSaving?: boolean;
  /** Why Save & Load did not save, while the question is still open. */
  saveError?: string | null;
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
 * Trap, initial focus and focus restore come from `useDialogBehaviour`. The
 * dialog returns `null` while closed but is mounted for the life of its parent,
 * so it passes `isOpen` and the effect opens and closes with the flag — the same
 * arrangement `ExportDialog` uses.
 */
export function ProjectLoadDialog({
  isOpen,
  isSaving,
  saveError,
  onCancel,
  onSaveAndLoad,
  onDiscardAndLoad,
}: ProjectLoadDialogProps) {
  const dialogRef = useDialogBehaviour(onCancel, isOpen);

  // Disabling the focused Save button would otherwise send focus to the page.
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isOpen && isSaving) cancelRef.current?.focus();
  }, [isOpen, isSaving]);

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
          <p className={styles.message}>
            Loading a project will replace your current work.
          </p>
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
            <button
              className={styles.saveButton}
              onClick={onSaveAndLoad}
              disabled={isSaving}
              data-testid="project-load-save"
            >
              Save &amp; Load
            </button>
            <button
              className={styles.discardButton}
              onClick={onDiscardAndLoad}
              disabled={isSaving}
              data-testid="project-load-discard"
            >
              Discard &amp; Load
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
