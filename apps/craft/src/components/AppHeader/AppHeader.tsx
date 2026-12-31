import { isStandaloneMode, editorUrl } from '@escapesuite/shared/config';
import type { RecordingState } from '../../store/types';
import { editorBlockedReasonFor } from '../../utils/sendToEditor';
import { LOCKED_DOWN_GUIDE_LABEL, noticeGuideUrl } from '../../utils/notices';
import { CountdownAnnouncement } from './CountdownAnnouncement';
import { MarkAnnouncement } from './MarkAnnouncement';
import styles from '../../App.module.css';

interface AppHeaderProps {
  /** The recorder's state machine — the only thing the status region reports. */
  state: RecordingState;
  /**
   * The app's one notice — a failed save, an unreadable library, a source that
   * did not arrive — or null. Announced through the same live region.
   */
  notice: string | null;
  /** Opens the recording-tips dialog; the dialog itself is the App's state. */
  onOpenHelp: () => void;
}

/**
 * The app bar: the suite link (hidden in the standalone build), the wordmark,
 * the live status region, and the two header buttons.
 *
 * The header owns its two navigation decisions rather than taking them as
 * props, because both are deployment facts and not App state: whether there is
 * a suite to go back to (`isStandaloneMode()`) and where the editor lives
 * (`editorUrl()`). The "Open Editor" button deliberately opens the editor
 * itself even when CRAFT is embedded — only "Send to Editor", which hands over
 * one specific recording, is routed through the host.
 *
 * The status region is `aria-live="polite" aria-atomic="true"` and holds at
 * most one `role="status"` span, so a screen reader hears the whole phrase
 * ("Recording", "Paused", "Saving...") each time the state changes. During the
 * 3-2-1 countdown it says "Recording starts in 3", 2, 1 — the cancel window must
 * not be silent (ESCSUITE-231) — through `CountdownAnnouncement`, which owns the
 * `countdownValue` subscription so `App` never reads it.
 *
 * Each mark made during a take (ESCSUITE-567) is said there too, as
 * "Mark 2 at 00:14" after the state phrase, by `MarkAnnouncement`, which like
 * a notice has no `role` of its own.
 *
 * A `notice` is announced through that same region, and deliberately carries
 * **no** `role` of its own: the region's `aria-live` is what announces it, and
 * a second `role="status"` would both break the one-status promise above and
 * make an atomic region announce two independent things as one phrase. A
 * notice and a running take can be on screen at once — "System audio was not
 * shared" during a recording is exactly that case. One notice has a link beside
 * it, to the guide (`noticeGuideUrl`, ESCSUITE-737).
 */
export function AppHeader({ state, notice, onOpenHelp }: AppHeaderProps) {
  // Opened from disk, `/artist/` is `file:///artist/` — an error page — and a
  // standalone build with a relative editor URL has nothing at that path on a
  // plain web server either, so the button stays but says why it cannot work.
  // This button opens the editor itself even when embedded, so it never gets
  // the embedded exemption (ESCSUITE-221, 259).
  const editorBlockedReason = editorBlockedReasonFor({ embedded: false });
  const guideUrl = notice === null ? null : noticeGuideUrl(notice);
  return (
    <header className={styles.header}>
      <div className={styles.headerLeft}>
        {!isStandaloneMode() && (
          <a href="/" className={styles.dashboardLink} title="Back to ESCAPE Suite">
            {/* The words are hidden visually (not from assistive tech) in a narrow
                window, so the link stays one arrow wide and its name stays
                "← ESCAPE Suite" (ESCSUITE-344). */}
            ←<span className={styles.dashboardLinkLabel}> ESCAPE Suite</span>
          </a>
        )}
        <h1 className={styles.logo}>ESCAPECRAFT</h1>
      </div>

      <div className={styles.headerCenter} aria-live="polite" aria-atomic="true">
        {state === 'countdown' && <CountdownAnnouncement />}
        {state === 'recording' && (
          <span className={styles.recordingIndicator} role="status">
            <span className={styles.recordingDot} aria-hidden="true" />
            Recording
          </span>
        )}
        {state === 'paused' && (
          <span className={styles.pausedIndicator} role="status">Paused</span>
        )}
        {state === 'saving' && (
          <span className={styles.pausedIndicator} role="status">Saving...</span>
        )}
        {(state === 'recording' || state === 'paused') && <MarkAnnouncement />}
        {notice && <span className={styles.noticeIndicator}>{notice}</span>}
        {guideUrl !== null && (
          <a className={styles.noticeLink} href={guideUrl} target="_blank" rel="noopener noreferrer">
            {LOCKED_DOWN_GUIDE_LABEL}
          </a>
        )}
      </div>

      <div className={styles.headerRight}>
        <button
          className={styles.headerButton}
          onClick={onOpenHelp}
          title="Recording Tips"
          aria-label="Help - Recording Tips"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          Help
        </button>
        {editorBlockedReason !== null && (
          <span className={styles.editorReason} id="editor-reason">
            {editorBlockedReason}
          </span>
        )}
        <button
          className={`${styles.headerButton} ${styles.editorButton}`}
          onClick={() => window.open(editorUrl(), 'escapeartist')}
          title={editorBlockedReason ?? 'Open Editor'}
          aria-label="Open Editor in new window"
          aria-describedby={editorBlockedReason !== null ? 'editor-reason' : undefined}
          disabled={editorBlockedReason !== null}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" />
            <polyline points="15 3 21 3 21 9" />
            <line x1="10" y1="14" x2="21" y2="3" />
          </svg>
          Open Editor
        </button>
      </div>
    </header>
  );
}
