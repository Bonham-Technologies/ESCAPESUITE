import { useCallback, useState } from 'react';
import { useEditorStore } from '../store/projectStore';
import { createSampleMedia } from '../core/sampleProject';
import { processMediaFile } from '../core/videoProcessor';
import {
  STORAGE_BLOCKED_IMPORT_MESSAGE,
  STORAGE_QUOTA_MESSAGE,
  isQuotaExceeded,
  isStorageUnavailable,
  logStorageFailure,
} from '../core/storageErrors';
import styles from './VideoUploader.module.css';

/** Said when the sample could not be made or stored for any reason but blocked or full storage. */
export const SAMPLE_FAILED_MESSAGE = "Couldn't make the sample project.";

/** Said when the sample was placed but its caption was not: the Captions track is locked (ESCSUITE-618). */
export const SAMPLE_NO_CAPTION_MESSAGE =
  'The Captions track is locked, so the sample has no caption. Unlock it to add captions.';

/** Said when the sample's file arrived but something else had reached the editor first. */
export const SAMPLE_NOT_PLACED_MESSAGE =
  'The sample clip is in the media library. Something else was added meanwhile, so it was not put on the timeline.';

/**
 * What a failed press says: blocked storage and a full quota (ESCSUITE-639)
 * each get the sentence the rest of the editor uses for them, so a first-time
 * user learns that space is the problem; anything else keeps the plain line.
 */
function sampleFailureMessage(error: unknown): string {
  if (isStorageUnavailable(error)) return STORAGE_BLOCKED_IMPORT_MESSAGE;
  if (isQuotaExceeded(error)) return STORAGE_QUOTA_MESSAGE;
  return SAMPLE_FAILED_MESSAGE;
}

interface SampleProjectOfferProps {
  /** How the offer reports a failure; typed inline, as `VideoLibrary`'s own prop is. */
  showNotification?: (message: string, type: 'error' | 'success' | 'info') => void;
}

/**
 * "Try a sample project" (ESCSUITE-611), shown in the empty media library: it
 * makes the sample clip in the page (`core/sampleProject.ts`), imports it like
 * a dropped file and places it with a caption, a Redact box and a marker, as
 * one undo step (`placeSampleProject`). The library renders this only while
 * the editor holds no media and no clip, so it is gone once there is any.
 */
export function SampleProjectOffer({ showNotification }: SampleProjectOfferProps) {
  const [busy, setBusy] = useState(false);
  const addSourceVideo = useEditorStore((state) => state.addSourceVideo);
  const placeSampleProject = useEditorStore((state) => state.placeSampleProject);

  const handleClick = useCallback(async () => {
    setBusy(true);
    try {
      const source = await processMediaFile(await createSampleMedia());
      addSourceVideo(source);
      const placed = placeSampleProject(source);
      if (!placed) showNotification?.(SAMPLE_NOT_PLACED_MESSAGE, 'info');
      else if (placed === 'placed-without-caption') showNotification?.(SAMPLE_NO_CAPTION_MESSAGE, 'info');
    } catch (error) {
      logStorageFailure('Failed to make the sample project:', error);
      showNotification?.(sampleFailureMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }, [addSourceVideo, placeSampleProject, showNotification]);

  return (
    <div className={styles.sampleOffer}>
      <button
        type="button"
        className={styles.sampleButton}
        onClick={handleClick}
        disabled={busy}
        aria-describedby="sample-project-hint"
      >
        {busy ? 'Making the sample…' : 'Try a sample project'}
      </button>
      <p id="sample-project-hint" className={styles.sampleHint}>
        A five-second clip made in this browser, with a caption, a Redact box and a marker. Nothing is downloaded.
      </p>
    </div>
  );
}
