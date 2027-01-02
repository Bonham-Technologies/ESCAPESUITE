import { OFFLINE_DOCS_NOTE, appVersionLabel, docsUrl, isStandaloneMode } from '@escapesuite/shared/config';
import { useDialogBehaviour, useSingleKeyShortcuts } from '@escapesuite/shared/hooks';
import { NetworkReadout, SingleKeySwitch } from '@escapesuite/shared/components';
import { CloseIcon } from '../icons';
import { canFloatControls } from '../../hooks/useFloatingControlsWindow';
import { SINGLE_KEYS } from '../RecorderControls/singleKeys';
import styles from '../../App.module.css';

interface HelpDialogProps {
  onClose: () => void;
}

/**
 * The Recording Tips modal — static copy about what to capture, how to get a
 * clean take, the six recording modes, and the two download formats, ending
 * with a link to the full guide on the hub's docs (`/docs/recording`,
 * ESCSUITE-586), in a new tab so a take is not navigated away from.
 *
 * Like the playback dialog, the backdrop closes it and the panel swallows the
 * click, and it is named through `aria-labelledby="help-title"`. Whether it is
 * open is the App's state; this component is the contents.
 *
 * `useDialogBehaviour` supplies the rest of what a modal owes the keyboard —
 * Escape, the focus trap, and focus back to the Help button on close.
 */
export function HelpDialog({ onClose }: HelpDialogProps) {
  const dialogRef = useDialogBehaviour(onClose);
  const { on: singleKeysOn } = useSingleKeyShortcuts('escapecraft');

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className={styles.helpModal}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-title"
    >
      <div className={styles.helpContent} onClick={(e) => e.stopPropagation()}>
        <div className={styles.helpHeader}>
          <h2 id="help-title" className={styles.helpTitle}>Recording Tips</h2>
          <button
            className={styles.helpClose}
            onClick={onClose}
            title="Close"
            aria-label="Close help"
          >
            <CloseIcon />
          </button>
        </div>

        {/* The tips scroll and hold no controls of their own, so the region
            itself has to be in the tab order for a keyboard to scroll it
            (axe: scrollable-region-focusable). */}
        <div className={styles.helpBody} tabIndex={0}>
          <section className={styles.helpSection}>
            <h3>Choosing What to Record</h3>
            <p>When you start recording, your browser will ask what you want to capture:</p>
            <ul>
              <li>
                <strong>Entire Screen</strong> (Recommended) - Captures everything on your monitor.
                Best for tutorials and demos where you switch between apps.
              </li>
              <li>
                <strong>Window</strong> - Captures a specific application window.
                Note: For browser windows, only the active tab is visible.
              </li>
              <li>
                <strong>Browser Tab</strong> - Captures a single browser tab.
                Good for recording web content without distractions.
              </li>
            </ul>
          </section>

          <section className={styles.helpSection}>
            <h3>Best Practices</h3>
            <ul>
              <li>
                <strong>Use "Entire Screen" for multi-app recordings</strong> - This ensures
                everything you do is captured, regardless of which window is focused.
              </li>
              <li>
                <strong>Keep ESCAPECRAFT in a separate window</strong> - If using window capture,
                run ESCAPECRAFT in its own browser window so it doesn't appear in your recording.
              </li>
              <li>
                <strong>Check "Share system audio"</strong> - Enable this in the capture dialog
                to record sounds from videos, games, and other applications.
              </li>
              <li>
                <strong>Use keyboard shortcuts</strong> -{' '}
                {singleKeysOn ? (
                  <>
                    Press <kbd>R</kbd> to start, <kbd>P</kbd> to pause, <kbd>S</kbd> to stop,
                    and <kbd>Esc</kbd> to cancel. If you dictate or press keys by accident, turn
                    the letters off below.
                  </>
                ) : (
                  <>
                    Press <kbd>Esc</kbd> to cancel. The letter keys are off: turn them on below.
                  </>
                )}
              </li>
              <li>
                <strong>Mark the moments you will want to find</strong> -{' '}
                {singleKeysOn ? <>Press <kbd>M</kbd> (or the flag button)</> : 'Press the flag button'} while recording to mark a mistake or the start of a
                section. Open the recording in the Editor, or add it to the timeline again from
                the Editor's library, and each mark is a marker on its timeline. If you save
                recordings to a folder, a recording with marks also gets a text file there
                listing each mark's time (its name ending in _marks.txt).
              </li>
              {/* Only where the Float controls button is drawn (ESCSUITE-446). */}
              {canFloatControls() && (
                <li>
                  <strong>Float controls</strong> - Opens a small window that stays on top of
                  whatever you are recording, with the timer, level meters and the record, pause
                  and stop buttons, so you never have to switch back to this tab.
                </li>
              )}
            </ul>
          </section>

          <section className={styles.helpSection}>
            <h3>Recording Modes</h3>
            <ul>
              <li><strong>Screen Only</strong> - Just your screen, no audio</li>
              <li><strong>Screen + Mic</strong> - Screen with your voice narration</li>
              <li><strong>Screen + System Audio</strong> - Screen with app sounds</li>
              <li><strong>Screen + Both</strong> - Screen with mic and system audio</li>
              <li><strong>Webcam Only</strong> - Just your camera with microphone</li>
              <li><strong>Picture-in-Picture</strong> - Screen with webcam overlay</li>
            </ul>
          </section>

          <section className={styles.helpSection}>
            <h3>Download Formats</h3>
            <ul>
              <li>
                <strong>WebM</strong> - Native browser format. Instant download, works great
                in Chrome, Firefox, and most video editors. A browser that can only record
                MP4, such as Safari before 18.4, gives you its MP4 here instead.
              </li>
              <li>
                <strong>MP4</strong> - Universal format, and it plays everywhere including
                Windows Media Player and QuickTime. Your browser converts it here on your
                machine, which takes roughly as long as the recording itself - you will see
                the progress and can cancel at any point. One at a time, and Chrome or Edge
                only.
              </li>
            </ul>
          </section>

          {/* The tips stay short; the hub's docs page is the full guide (ESCSUITE-586). */}
          <p className={styles.helpGuide}>
            <a href={docsUrl('recording')} target="_blank" rel="noopener noreferrer">
              Full guide: Recording with ESCAPECRAFT
            </a>
          </p>
          {/* The offline file's link above needs a network; the release has the guide as one file too (ESCSUITE-588). */}
          {isStandaloneMode() && <p className={styles.helpGuideNote}>{OFFLINE_DOCS_NOTE}</p>}
        </div>

        {/* The keys the tips name, and the way to turn them off (ESCSUITE-663). */}
        <div className={styles.helpNetwork}>
          <SingleKeySwitch tool="escapecraft" keys={SINGLE_KEYS} />
        </div>

        {/* What this page has requested so far, as it reports it itself (ESCSUITE-529). */}
        <div className={styles.helpNetwork}>
          <NetworkReadout />
        </div>

        {/* Which build this is, for a bug report (ESCSUITE-369). */}
        <p className={styles.helpVersion}>{appVersionLabel('ESCAPECRAFT', __APP_VERSION__)}</p>
      </div>
    </div>
  );
}
