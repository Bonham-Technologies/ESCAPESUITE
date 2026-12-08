import { useRecorderStore } from '../../store/recorderStore';
import { markAnnouncement } from '../../core/takeMarks';
import styles from '../../App.module.css';

/**
 * The newest mark of the take (ESCSUITE-567) — "Mark 2 at 00:14" — and its
 * own subscription to the marks, so a mark re-renders one phrase rather than
 * `App` (the reason `CountdownAnnouncement` subscribes for itself).
 *
 * Rendered while a take is live inside the two status live regions: the
 * header's, where it is also the sighted presenter's sign that the mark
 * landed, and the "Float controls" window's. Like a notice, it carries no
 * `role` of its own: each region keeps its one `role="status"` span, and the
 * region's `aria-live` is what announces it. Nothing before the first mark.
 */
export function MarkAnnouncement() {
  const phrase = useRecorderStore((s) => markAnnouncement(s.takeMarks));
  if (phrase === null) return null;
  return <span className={styles.markIndicator}>{phrase}</span>;
}
