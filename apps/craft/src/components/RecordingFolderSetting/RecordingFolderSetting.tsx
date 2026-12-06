import { useRecordingFolder } from '../../hooks/useRecordingFolder';
import { allowFolder, chooseFolder, forgetFolder } from '../../core/recordingFolder';
import { useRecorderStore } from '../../store/recorderStore';
import { folderNotChosen, folderNotForgotten } from '../../utils/notices';
import styles from '../../App.module.css';

/**
 * "Save recordings to a folder" (ESCSUITE-530): where the browser has a
 * directory picker, every take saved while this is on is also written into
 * the chosen folder as ordinary files (`core/recordingFolder.ts`). Off by
 * default; ticking it asks for a folder, unticking forgets it (the files
 * already there stay). A browser without the picker draws nothing at all.
 *
 * The folder is remembered across reloads, but the browser may want to be
 * asked again before CRAFT writes there: then the line says so and "Allow
 * again" asks, from its own click (the prompt needs one). Until then takes are
 * saved to the library only, each with a notice saying the copy failed.
 */
export function RecordingFolderSetting() {
  const { available, loaded, folder, permission } = useRecordingFolder();
  const setNotice = useRecorderStore((s) => s.setNotice);

  if (!available || !loaded) return null;

  // Each reaches the picker or the permission prompt before any await, so the
  // click's user activation is still there.
  const chooseFromClick = () => {
    chooseFolder().catch((error: unknown) => setNotice(folderNotChosen(error)));
  };
  // A storage write that fails leaves the folder remembered, so the box stays
  // ticked; say why rather than leave an unhandled rejection.
  const forget = () => {
    forgetFolder().catch((error: unknown) => setNotice(folderNotForgotten(error)));
  };

  const on = folder !== null;
  const granted = permission === 'granted';

  return (
    <section className={styles.sidebarSection} aria-label="Save recordings to a folder">
      <label className={styles.folderToggle}>
        <input
          type="checkbox"
          checked={on}
          onChange={() => (on ? forget() : chooseFromClick())}
        />
        Save recordings to a folder
      </label>
      {!on && (
        <p className={styles.storagePersistence}>
          Each recording is then also saved there as a file, not only in this browser’s storage.
        </p>
      )}
      {on && (
        <>
          <p className={styles.storagePersistence}>
            {granted
              ? `Saving each recording to “${folder.name}”.`
              : `Not saving to “${folder.name}” until you allow it again.`}
          </p>
          <div className={styles.folderActions}>
            {!granted && (
              <button type="button" className={styles.folderButton} onClick={() => void allowFolder(folder)}>
                Allow again
              </button>
            )}
            <button type="button" className={styles.folderButton} onClick={chooseFromClick}>
              Change folder…
            </button>
          </div>
        </>
      )}
    </section>
  );
}
