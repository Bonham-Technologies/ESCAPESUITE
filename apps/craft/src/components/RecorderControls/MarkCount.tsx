import { useRecorderStore } from '../../store/recorderStore';
import styles from '../../App.module.css';

/**
 * How many marks the current take has (ESCSUITE-567), drawn on the flag
 * button so a presenter sees a mark land. Hidden from assistive tech: the
 * live regions say each mark out loud (`AppHeader/MarkAnnouncement`).
 * Subscribes to the marks itself, like `RecordingDurationReadout`, so a mark
 * redraws this and not the bar. Nothing before the first mark.
 */
export function MarkCount() {
  const count = useRecorderStore((s) => s.takeMarks.length);
  if (count === 0) return null;
  return (
    <span className={styles.markCount} aria-hidden="true">
      {count}
    </span>
  );
}
