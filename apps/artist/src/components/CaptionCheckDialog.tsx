import { useId, useMemo, useState } from 'react';
import { useDialogBehaviour } from '@escapesuite/shared/hooks';
import { useEditorStore } from '../store/projectStore';
import {
  captionCuesOf,
  checkCaptions,
  hardToReadText,
  type CaptionFinding,
  type CheckedCue,
} from '../core/captionCheck';
// The "Remove silences" review's shape: a modal list whose rows move the playhead.
import styles from './SilenceDialog.module.css';
import buttonStyles from './Timeline/TranscribeControl.module.css';

/** A timeline time as `m:ss.cc`, as the "Remove silences" list writes it. */
function clock(t: number): string {
  const ms = Math.round(t * 1000);
  const minutes = Math.floor(ms / 60_000);
  return `${minutes}:${((ms % 60_000) / 1000).toFixed(2).padStart(5, '0')}`;
}

/** The captions to check and what was found, read from the timeline as it stands. */
function useCaptionCheck() {
  const clips = useEditorStore((state) => state.project.timeline.clips);
  const tracks = useEditorStore((state) => state.project.timeline.tracks);
  return useMemo(() => {
    const cues = captionCuesOf(clips, tracks);
    return { cues, findings: checkCaptions(cues) };
  }, [clips, tracks]);
}

/**
 * "Check captions" in the timeline's controls (ESCSUITE-569), beside
 * "Transcribe to captions". Only while a caption track holds a caption.
 */
export function CaptionCheckButton({ onOpen }: { onOpen: () => void }) {
  const { cues } = useCaptionCheck();
  if (cues.length === 0) return null;
  return (
    <button type="button" className={buttonStyles.button} onClick={onOpen}>
      Check captions
    </button>
  );
}

/**
 * "Check captions" (ESCSUITE-569): every caption that may be hard to read —
 * too fast, too many lines, a line too long, up too briefly, or over another
 * on its track (`core/captionCheck.ts`) — one row per caption. "Go to" selects
 * the caption and moves the playhead to its start; the panel stays open so the
 * next one can be gone to. Advice only: it changes nothing and blocks no export.
 * Opened from the timeline's controls and from the export dialog's count.
 */
export function CaptionCheckDialog({ onClose }: { onClose: () => void }) {
  const { cues, findings } = useCaptionCheck();
  const titleId = useId();
  const dialogRef = useDialogBehaviour(onClose);
  const [active, setActive] = useState<string | null>(null);

  const rows = useMemo(() => {
    const byId = new Map(cues.map((cue) => [cue.id, cue]));
    const grouped = new Map<string, { cue: CheckedCue; findings: CaptionFinding[] }>();
    for (const finding of findings) {
      const row = grouped.get(finding.cueId) ?? { cue: byId.get(finding.cueId)!, findings: [] };
      row.findings.push(finding);
      grouped.set(finding.cueId, row);
    }
    return [...grouped.values()];
  }, [cues, findings]);

  const goTo = (cue: CheckedCue) => {
    const { isPlaying, setIsPlaying, seekTo, setSelectedClipId } = useEditorStore.getState();
    // A seek while playing does not hold (the loop overwrites it): pause too.
    if (isPlaying) setIsPlaying(false);
    seekTo(cue.start);
    setSelectedClipId(cue.id);
    setActive(cue.id);
  };

  return (
    <div className={styles.overlay} data-testid="caption-check-dialog">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className={styles.header}>
          <h2 className={styles.title} id={titleId}>Check captions</h2>
        </div>
        <div className={styles.body}>
          <p className={styles.summary} role="status">
            {cues.length === 0
              ? 'There are no captions to check.'
              : rows.length === 0
              ? 'Every caption is within the reading limits.'
              : `${hardToReadText(rows.length)}. Exports are not affected.`}
          </p>
          {rows.length > 0 && (
            <ul className={styles.list} aria-label="Captions that may be hard to read" tabIndex={0}>
              {rows.map(({ cue, findings: found }) => {
                const isActive = active === cue.id;
                return (
                  <li
                    key={cue.id}
                    className={isActive ? `${styles.item} ${styles.itemActive}` : styles.item}
                    aria-current={isActive ? 'true' : undefined}
                  >
                    <span className={styles.range}>
                      {clock(cue.start)}
                      <span className={styles.length}> · {cue.text.replace(/\n/g, ' ')}</span>
                      <ul className={styles.hint} style={{ margin: 0, paddingLeft: '1.2em' }}>
                        {found.map((finding) => (
                          <li key={finding.rule}>{finding.message}</li>
                        ))}
                      </ul>
                    </span>
                    <span className={styles.rowActions}>
                      <button
                        type="button"
                        className={styles.rowButton}
                        onClick={() => goTo(cue)}
                        aria-label={`Go to the caption at ${clock(cue.start)}`}
                      >
                        Go to
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <div className={styles.actions}>
            <button type="button" className={styles.cancelButton} onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
