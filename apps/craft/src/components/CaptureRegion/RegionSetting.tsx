import { useId } from 'react';
import { useRecorderStore } from '../../store/recorderStore';
import styles from './CaptureRegion.module.css';
import appStyles from '../../App.module.css';

/** Why the region setting cannot be turned on, shown beside it. */
export const REGION_NEEDS_SCREEN_REASON = 'A region is part of the screen: turn on Screen to record one.';

interface RegionSettingProps {
  /** True while a take is being prepared, recorded or saved. */
  disabled: boolean;
}

/**
 * "Record only a region of the screen" (ESCSUITE-566). Off by default and for
 * the session only. When on, a take with a screen stops after the share picker
 * so the region can be drawn on the preview (`RegionSelector`), and only that
 * region is recorded. A take with no screen has nothing to crop, so the box is
 * disabled there and says why.
 */
export function RegionSetting({ disabled }: RegionSettingProps) {
  const screenEnabled = useRecorderStore((s) => s.config.screenEnabled);
  const recordRegion = useRecorderStore((s) => s.config.recordRegion ?? false);
  const setConfig = useRecorderStore((s) => s.setConfig);
  const noteId = useId();

  return (
    <section className={appStyles.sidebarSection} aria-label="Record a region">
      <label className={styles.setting}>
        <input
          type="checkbox"
          checked={recordRegion && screenEnabled}
          disabled={disabled || !screenEnabled}
          aria-describedby={noteId}
          onChange={() => setConfig({ recordRegion: !recordRegion })}
        />
        Record only a region of the screen
      </label>
      <p id={noteId} className={styles.note}>
        {!screenEnabled
          ? REGION_NEEDS_SCREEN_REASON
          : recordRegion
            ? 'After you choose what to share, draw the region on the preview. Nothing outside it is saved.'
            : 'Records everything you share.'}
      </p>
    </section>
  );
}
