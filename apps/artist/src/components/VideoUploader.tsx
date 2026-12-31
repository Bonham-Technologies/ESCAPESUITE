import { v4 as uuidv4 } from 'uuid';
import { Fragment, useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useEditorStore } from '../store/projectStore';
import { requestStoragePersistence, storagePersistenceMessage } from '@escapesuite/shared/storage';
import { useStoragePersisted } from '@escapesuite/shared/hooks';
import { processMediaFile } from '../core/videoProcessor';
import { getStorageEstimate, deleteVideo, resolveThumbnailUrl, getAllVideoMetadata, listSessionStates } from '../core/storage';
import { orphanedImports, editorSourceIds, totalBytes } from '../core/orphanedImports';
import { analytics } from '../utils/analytics';
import { formatFileSize, formatDuration } from '../utils/timeUtils';
import { DEFAULT_IMAGE_DURATION } from '../store/types';
import { lockedSourceVideoIds } from '../store/trackLock';
import { holdsNoWork } from '../store/projectFactory';
import { takeMarks } from '../utils/takeParts';
import type { SourceVideo } from '../store/types';
import {
  CaptionParseError,
  captionStyleFor,
  captionWrapColumns,
  describeDroppedFeatures,
  parseCaptions,
  wrapCaptionText,
  type ParsedCaptions,
} from '../core/captions';
import {
  STORAGE_BLOCKED_IMPORT_MESSAGE,
  STORAGE_BLOCKED_NOTICE,
  STORAGE_QUOTA_MESSAGE,
  isStorageUnavailable,
  logStorageFailure,
} from '../core/storageErrors';
import { confirmAction } from '../app/confirmAction';
import { SampleProjectOffer } from './SampleProjectOffer';
import styles from './VideoUploader.module.css';

/**
 * How long a finished upload's row fades before it leaves the list
 * (ESCSUITE-4) — matches `--transition-normal` in `styles/index.css`, which
 * `.uploadItem`'s own `transition: opacity` in `VideoUploader.module.css` is
 * declared in terms of, so the two stay in step without a shared constant.
 */
const UPLOAD_ROW_FADE_MS = 200;

/** A caption file, told apart by extension: a browser reports `.srt` with no MIME type at all (ESCSUITE-293). */
const CAPTION_FILE = /\.(srt|vtt)$/i;

/** The one notice a storage clear raises for the ids it could not delete (ESCSUITE-142's shape). */
function notRemovedMessage(failed: number): string {
  return `Could not remove ${failed} file${failed !== 1 ? 's' : ''} from storage`;
}

/**
 * Empty this tab's saved session slot when a storage clear has just left the
 * project holding no work at all — no source, no clip (ESCSUITE-307). Called
 * by all three clears (per-item Remove, Clear Unused, Clear All) right after
 * their `removeSourceVideosPermanently` write. The autosave never writes an
 * empty project over the slot (ESCSUITE-227), so without this the slot kept
 * the last snapshot that still had these sources in it, and a reload offered
 * them back: tiles whose bytes this very clear deleted. A clear that leaves
 * anything — a source still in use, a text clip — leaves the slot alone, and
 * so does deleting clips while their sources stay: those bytes are still
 * there, so the last snapshot with them is still worth offering.
 */
function clearSessionIfNothingLeft(clearSession: () => void): void {
  if (holdsNoWork(useEditorStore.getState())) clearSession();
}

/**
 * Every source id something here still references (ESCSUITE-268): the live
 * library, each undo/redo snapshot's, and every saved session slot's — each
 * tab's own since ESCSUITE-274, plus the legacy shared row if one is left. A
 * slot counts because the app keeps it on purpose while the live project does
 * not hold its sources — under `?suppressRestore=1`, after a restore that
 * failed, or for a tab that crashed — and its next restore needs those bytes
 * (review M1). The slots are read first, so the store is read as it stands
 * once that lands.
 */
async function referencedSourceIds(): Promise<Set<string>> {
  const slots = await listSessionStates();
  const { sourceVideos, history } = useEditorStore.getState();
  const ids = editorSourceIds(sourceVideos, [...history.past, ...history.future]);
  for (const slot of slots) for (const v of slot.session.sourceVideos) ids.add(v.id);
  return ids;
}

interface UploadProgress {
  /**
   * Minted per accepted file (ESCSUITE-249). Every state change and Dismiss
   * matches on this, never on `fileName`, which is for display only: two drops
   * of `clip.mp4` are two rows.
   */
  id: string;
  fileName: string;
  progress: number;
  status: 'uploading' | 'processing' | 'complete' | 'error';
  error?: string;
  /**
   * Set for the last stretch of a finished upload's "remove from the list"
   * timer (ESCSUITE-4), so its row fades via `.uploadItemRemoving` instead of
   * popping out of the list the instant the timer fires.
   */
  removing?: boolean;
}

interface StorageInfo {
  used: number;
  quota: number;
  available: number;
}

interface VideoUploaderProps {
  /**
   * Called with a `.veditor` the user dropped here or picked through the file
   * input. The uploader recognises a project file and hands it on; the "you
   * have unsaved work" question, the dialog and the load itself all belong to
   * `useProjectActions` (`App` passes its `handleProjectFile`).
   *
   * Required, and deliberately: this used to be a second `ProjectLoadDialog`
   * rendered right here, with its own pending file and its own copies of the
   * replace/merge handlers — a dialog `App`'s `modalOpen` knew nothing about, so
   * the editor behind it still took every key and Ctrl+O stacked App's copy on
   * top of it (ESCSUITE-63). A caller that forgets to wire this now fails to
   * compile rather than silently swallowing a dropped project.
   */
  onProjectFile: (file: File) => void;
  /**
   * Reports Clear All's outcome when it is not simply "nothing happened" —
   * today, only a partial failure (some ids deleted, some not). Required for
   * the same reason `onProjectFile` is: a caller that forgets it fails to
   * compile rather than a failed clear silently reaching only the console
   * (ESCSUITE-142 review, MINOR 2).
   *
   * Typed inline, matching `useNotification`'s `ShowNotification` union,
   * rather than importing that type from `../app/` — this is `components/`,
   * and nothing else here reaches into `app/` even for a type (ESCSUITE-142
   * review round 2, NIT).
   */
  showNotification: (message: string, type: 'error' | 'success' | 'info') => void;
  /**
   * Empty this tab's saved session slot — the autosave's `clearSession`
   * (`App` passes it down through `MediaLibrarySidebar`). Clear Unused and
   * Clear All call it when they leave the project with no source and no clip,
   * so a reload does not offer back the files they just deleted (ESCSUITE-307).
   * Required for the same reason `onProjectFile` is: a caller that forgets it
   * fails to compile rather than silently leaving a stale slot behind.
   */
  clearSession: () => void;
}

export function VideoUploader({ onProjectFile, showNotification, clearSession }: VideoUploaderProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploads, setUploads] = useState<UploadProgress[]>([]);
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);
  const [showStorageWarning, setShowStorageWarning] = useState(false);
  /**
   * The browser would not open storage at all (ESCSUITE-414): the library read
   * at mount, or an import, was refused. Shown as a notice that stays, and
   * cleared by a read or an import that gets through.
   */
  const [storageBlocked, setStorageBlocked] = useState(false);
  /**
   * Whether the browser has agreed to keep the library from its automatic
   * clean-up (ESCSUITE-468): read on mount, asked for after the session's
   * first import, re-read after every one. Shown under the storage figure.
   */
  const storagePersisted = useStoragePersisted();
  const fileInputRef = useRef<HTMLInputElement>(null);
  /**
   * The "remove from the list" timers still armed, one per finished upload.
   * Cleared on unmount so none can fire on a component that is gone: a timer
   * that outlived the uploader used to call `setUploads` after its test
   * file's document had been torn down, and react-dom threw
   * `window is not defined` from inside it (ESCSUITE-120). Created on first
   * use rather than passed to `useRef`, which would build a Set on every
   * render only to throw it away.
   */
  const removalTimersRef = useRef<Set<number> | null>(null);
  useEffect(() => () => {
    for (const id of removalTimersRef.current ?? []) clearTimeout(id);
    removalTimersRef.current = null;
  }, []);

  const sourceVideos = useEditorStore((state) => state.sourceVideos);
  const clips = useEditorStore((state) => state.project.timeline.clips);
  const tracks = useEditorStore((state) => state.project.timeline.tracks);
  const addSourceVideo = useEditorStore((state) => state.addSourceVideo);
  const addCaptionCues = useEditorStore((state) => state.addCaptionCues);
  // Clear Unused and Clear All both delete bytes from IndexedDB themselves —
  // a storage clear, not an edit — so neither makes an undoable write; both
  // batch the ids whose `deleteVideo` actually succeeded into one
  // `removeSourceVideosPermanently` call (ESCSUITE-149) — the per-item
  // Remove below does the same, a batch of one (ESCSUITE-154).
  const removeSourceVideosPermanently = useEditorStore((state) => state.removeSourceVideosPermanently);

  /**
   * The media a clip on a locked track uses, which nothing here may delete
   * (ESCSUITE-84). Clear All skips these ids the same way Clear Unused always
   * has — a locked source is in use, so it was never going to appear in
   * `unusedVideos` either — rather than refusing the whole action. This is
   * the render-time snapshot, good enough to decide what the button *offers*;
   * the loop that actually deletes reads a fresh copy per id instead (see
   * `handleClearAllStorage`'s comment).
   */
  const lockedMedia = useMemo(() => lockedSourceVideoIds(clips, tracks), [clips, tracks]);

  /** What Clear All would actually touch right now — everything but a source a locked track's clip uses. */
  const clearableVideos = useMemo(
    () => sourceVideos.filter((v) => !lockedMedia.has(v.id)),
    [sourceVideos, lockedMedia]
  );

  // Calculate which videos are unused (not referenced by any clip)
  const { unusedVideos, unusedSize } = useMemo(() => {
    const usedIds = new Set(
      clips
        .filter(c => c.sourceVideoId)
        .map(c => c.sourceVideoId)
    );
    const unused = sourceVideos.filter(v => !usedIds.has(v.id));
    const size = unused.reduce((sum, v) => sum + v.size, 0);
    return { unusedVideos: unused, unusedSize: size };
  }, [clips, sourceVideos]);

  // Load storage info on mount and after uploads
  const refreshStorageInfo = useCallback(async () => {
    try {
      const info = await getStorageEstimate();
      setStorageInfo(info);
      // Show warning if less than 100MB available
      setShowStorageWarning(info.available < 100 * 1024 * 1024);
    } catch (e) {
      console.error('Failed to get storage estimate:', e);
    }
  }, []);

  useEffect(() => {
    refreshStorageInfo();
  }, [refreshStorageInfo]);

  /**
   * Files imported in earlier sessions that nothing here references any more
   * (ESCSUITE-268) — see `orphanedImports`. Read from storage when the panel
   * mounts and again after each clear, never on render: a re-render filters
   * this list in memory and reads nothing.
   *
   * The ids the editor references are taken when the rows land, from the
   * store as it is then, rather than from the render that asked.
   */
  const [orphans, setOrphans] = useState<SourceVideo[]>([]);
  const refreshOrphans = useCallback(async () => {
    try {
      const rows = await getAllVideoMetadata();
      setStorageBlocked(false);
      setOrphans(orphanedImports(rows, await referencedSourceIds()));
    } catch (e) {
      if (isStorageUnavailable(e)) setStorageBlocked(true);
      logStorageFailure('Failed to read stored files:', e);
    }
  }, []);

  useEffect(() => {
    void refreshOrphans();
  }, [refreshOrphans]);

  // A row the project has claimed since the list was read — a session restore
  // landing after the panel mounted, say — is not an orphan, and stays off the
  // list until the next read even if the project lets go of it again: the
  // per-item Remove deletes its bytes before it does that. Adjusted during
  // render (React's "state from props" form), so the stale line never paints;
  // with nothing listed this is one empty `.some`.
  if (orphans.some((row) => sourceVideos.some((v) => v.id === row.id))) {
    setOrphans(orphans.filter((row) => !sourceVideos.some((v) => v.id === row.id)));
  }

  // Clear unused videos (not in any clip). A storage clear, not an edit
  // (ESCSUITE-149): the ids whose `deleteVideo` actually succeeded are
  // collected and handed to `removeSourceVideosPermanently` in one call after
  // the loop, rather than removed one at a time as each delete lands — that
  // single non-undoable write is what stops undo from handing back a source
  // whose bytes are already gone. "Unused" means no clip refers to it, so
  // this can never touch the timeline.
  const handleClearUnusedVideos = useCallback(async () => {
    if (unusedVideos.length === 0) return;
    const message = `Remove ${unusedVideos.length} unused media file${unusedVideos.length !== 1 ? 's' : ''}? This will free ${formatFileSize(unusedSize)}.`;
    if (await confirmAction(message, 'Remove')) {
      const removedIds: string[] = [];
      try {
        for (const video of unusedVideos) {
          // ESCSUITE-448: the list was read before the question; a host's
          // LOAD_PROJECT can land while it is up (or mid-loop), so a source a
          // clip uses by now is in use and keeps its bytes.
          if (useEditorStore.getState().project.timeline.clips.some((c) => c.sourceVideoId === video.id)) continue;
          await deleteVideo(video.id);
          removedIds.push(video.id);
        }
      } catch (e) {
        console.error('Failed to clear unused videos:', e);
      } finally {
        // Both run regardless of outcome (ESCSUITE-149 review, NIT 2): the
        // ids before a mid-loop failure are still permanently gone, and the
        // meter has to say so even when the clear as a whole did not finish.
        if (removedIds.length > 0) {
          removeSourceVideosPermanently(removedIds);
          clearSessionIfNothingLeft(clearSession);
        }
        refreshStorageInfo();
        void refreshOrphans();
      }
    }
  }, [unusedVideos, unusedSize, removeSourceVideosPermanently, clearSession, refreshStorageInfo, refreshOrphans]);

  // Clear all storage — the bulk form of Clear Unused (ESCSUITE-142): per id,
  // over the editor's own `sourceVideos`, so its blast radius can only ever be
  // what the library shows. `video-editor-db` is shared with ESCAPECRAFT,
  // which keeps recordings ARTIST never imported and has no row for — a
  // whole-object-store wipe used to take those too. A source a locked
  // track's clip still uses is left alone, the same way it was never counted
  // "unused" for Clear Unused either (ESCSUITE-84).
  //
  // The loop re-derives the locked set from live store state before each
  // delete, rather than trusting `clearableVideos` (a render-time snapshot
  // closed over at click time): a track locked while an earlier id's delete
  // is still in flight must not cost the later id its bytes, which is
  // exactly the hazard the old all-or-nothing design existed to avoid
  // (ESCSUITE-142 review, MINOR 3). A skip here is not a failure — it is
  // the same refusal Clear Unused's own filter makes by never seeing the id
  // in the first place.
  //
  // A per-id delete failure does not stop the rest of the batch — each id is
  // caught on its own, so one bad id cannot strand the ids after it — and is
  // reported once, by count, through the notice channel rather than the
  // console alone (ESCSUITE-142 review, MINOR 2). The permanent-removal write
  // and the meter refresh both run in `finally`, in that order (ESCSUITE-149
  // review, NIT 3 — the remove is no longer inside the per-id `try`, so it is
  // no longer part of what "per-id" above describes), so a partial failure
  // still removes exactly the ids whose bytes are actually gone and still
  // leaves the meter current.
  //
  // ESCSUITE-149: unlike Clear Unused, this can take clips on the timeline
  // with it (every clip that referenced a cleared source), which is why the
  // confirm copy says so. The ids whose `deleteVideo` succeeded are collected
  // across the whole loop and handed to `removeSourceVideosPermanently` once,
  // in `finally`, alongside the meter refresh — a storage clear is not an
  // edit, so it must not be undoable, and that single non-undoable write
  // (rather than one per id, as the loop used to make) is what stops undo
  // from handing back a source whose bytes this already deleted.
  const handleClearAllStorage = useCallback(async () => {
    if (clearableVideos.length === 0) return;
    if (await confirmAction('Remove every file this project imported, including any clip that still uses it? Files on a locked track stay. Another open editor tab could still be using them. This cannot be undone.', 'Remove all')) {
      let failed = 0;
      const removedIds: string[] = [];
      try {
        for (const video of clearableVideos) {
          const { clips: liveClips, tracks: liveTracks } = useEditorStore.getState().project.timeline;
          if (lockedSourceVideoIds(liveClips, liveTracks).has(video.id)) continue;
          try {
            await deleteVideo(video.id);
            removedIds.push(video.id);
          } catch (e) {
            failed += 1;
            console.error('Failed to clear storage:', e);
          }
        }
      } finally {
        if (removedIds.length > 0) {
          removeSourceVideosPermanently(removedIds);
          clearSessionIfNothingLeft(clearSession);
        }
        refreshStorageInfo();
        void refreshOrphans();
      }
      if (failed > 0) showNotification(notRemovedMessage(failed), 'error');
    }
  }, [clearableVideos, removeSourceVideosPermanently, clearSession, refreshStorageInfo, refreshOrphans, showNotification]);

  // Remove the files from earlier sessions (ESCSUITE-268). Only from this
  // click — nothing sweeps them on load. The same per-id `deleteVideo` (bytes
  // and thumbnail) and the same one notice by count as Clear All; but these
  // rows are not in the project, so nothing here writes the store or the undo
  // history. Each id is checked against the editor's sources again just before
  // its delete, from live store state: a project load landing mid-loop can
  // claim a row the click offered, and its bytes are then the project's.
  //
  // One removal at a time (review L3): a click while one is still awaiting
  // does nothing — no second confirm, no second loop over the same ids. A
  // reference read that fails counts as a failed delete, so an id is never
  // deleted without having been checked.
  const removingOrphansRef = useRef(false);
  const handleRemoveOrphans = useCallback(async () => {
    if (removingOrphansRef.current) return;
    const count = orphans.length;
    if (!(await confirmAction(`Remove ${count} file${count !== 1 ? 's' : ''} imported in earlier sessions (${formatFileSize(totalBytes(orphans))})? Another open editor tab could still be using them.`, 'Remove'))) return;
    removingOrphansRef.current = true;
    try {
      let failed = 0;
      for (const row of orphans) {
        try {
          if ((await referencedSourceIds()).has(row.id)) continue;
          await deleteVideo(row.id);
        } catch (e) {
          failed += 1;
          console.error('Failed to remove a file from an earlier session:', e);
        }
      }
      refreshStorageInfo();
      await refreshOrphans();
      if (failed > 0) showNotification(notRemovedMessage(failed), 'error');
    } finally {
      removingOrphansRef.current = false;
    }
  }, [orphans, refreshStorageInfo, refreshOrphans, showNotification]);

  // ESCSUITE-293: one caption file onto the Captions track. Every outcome is
  // one notice — how many were imported, or why none were — plus, when the
  // file used something an import does not keep, one more saying what.
  const importCaptions = useCallback(async (file: File) => {
    let parsed: ParsedCaptions;
    try {
      // `File.text()` decodes UTF-8 and already drops a byte-order mark;
      // `parseCaptions` drops one too, for a caller that hands it a string.
      parsed = parseCaptions(await file.text(), file.name.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt');
    } catch (error) {
      if (error instanceof CaptionParseError) {
        showNotification(error.message, 'error');
      } else {
        console.error('Failed to read caption file:', error);
        showNotification(`Could not read ${file.name}.`, 'error');
      }
      return;
    }
    const resolution = useEditorStore.getState().project.resolution;
    const style = captionStyleFor(resolution);
    const columns = captionWrapColumns(resolution, style.fontSize);
    const wrapped = parsed.cues.map((cue) => ({ ...cue, text: wrapCaptionText(cue.text, columns) }));
    const result = addCaptionCues(wrapped, style);
    if (!result) {
      showNotification('The Captions track is locked, so no captions were imported.', 'error');
      return;
    }
    // On a hidden track nothing appears in the picture: the same notice says
    // why (review M3).
    const hidden = useEditorStore
      .getState()
      .project.timeline.tracks.some((track) => track.id === result.trackId && !track.visible);
    showNotification(
      `Imported ${result.added} caption${result.added !== 1 ? 's' : ''} onto the Captions track.` +
        (hidden ? ' The Captions track is hidden.' : ''),
      'success'
    );
    if (parsed.dropped.length > 0) showNotification(describeDroppedFeatures(parsed.dropped), 'info');
  }, [addCaptionCues, showNotification]);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const allFiles = Array.from(files);

    // Check for .veditor project files first
    const projectFiles = allFiles.filter((file) => file.name.toLowerCase().endsWith('.veditor'));
    if (projectFiles.length > 0) {
      onProjectFile(projectFiles[0]);
      return;
    }

    const captionFiles = allFiles.filter((file) => CAPTION_FILE.test(file.name));
    const mediaFiles = allFiles.filter((file) =>
      file.type.startsWith('video/') || file.type.startsWith('image/') || file.type.startsWith('audio/')
    );

    if (mediaFiles.length === 0 && captionFiles.length === 0) {
      showNotification('Only video, image, audio, caption (.srt / .vtt) and .veditor files can be imported.', 'error');
      return;
    }

    for (const file of captionFiles) await importCaptions(file);

    for (const file of mediaFiles) {
      const uploadId = uuidv4();
      // Check available space before processing
      const currentInfo = await getStorageEstimate();
      if (currentInfo.available < file.size + 10 * 1024 * 1024) {
        setUploads((prev) => [
          ...prev,
          {
            id: uploadId,
            fileName: file.name,
            progress: 0,
            status: 'error',
            error: `Not enough storage space. Need ${formatFileSize(file.size)}, only ${formatFileSize(currentInfo.available)} available. Remove some media to free up space.`,
          },
        ]);
        continue;
      }

      setUploads((prev) => [
        ...prev,
        { id: uploadId, fileName: file.name, progress: 0, status: 'processing' },
      ]);

      try {
        // ESCSUITE-255: the type is whatever the probe found, not what the
        // extension suggested.
        const metadata = await processMediaFile(file);
        addSourceVideo(metadata);
        analytics.videoImported(metadata.mediaType ?? 'video');
        setStorageBlocked(false);

        setUploads((prev) =>
          prev.map((u) =>
            u.id === uploadId ? { ...u, progress: 100, status: 'complete' } : u
          )
        );

        // Refresh storage info
        refreshStorageInfo();
        // ESCSUITE-468: the file is stored, so ask the browser to keep the
        // library (only the session's first import actually asks) and re-read
        // its answer. Never rejects.
        void requestStoragePersistence();

        // Remove from upload list after a delay. The id is kept so the unmount
        // cleanup above can call it off (ESCSUITE-120). The removal is a fade
        // (ESCSUITE-4) rather than a pop: the row is marked `removing` for one
        // transition's length, and only then does it actually leave the array.
        const timers = (removalTimersRef.current ??= new Set());
        const id = window.setTimeout(() => {
          timers.delete(id);
          setUploads((prev) =>
            prev.map((u) => (u.id === uploadId ? { ...u, removing: true } : u))
          );
          const fadeId = window.setTimeout(() => {
            timers.delete(fadeId);
            setUploads((prev) => prev.filter((u) => u.id !== uploadId));
          }, UPLOAD_ROW_FADE_MS);
          timers.add(fadeId);
        }, 2000);
        timers.add(id);
      } catch (error) {
        logStorageFailure('Failed to process media:', error);

        // Provide more helpful error message for quota errors, and plain
        // words for storage that cannot be opened at all (ESCSUITE-414) in
        // place of the browser's own sentence.
        let errorMessage = error instanceof Error ? error.message : 'Unknown error';
        if (isStorageUnavailable(error)) {
          errorMessage = STORAGE_BLOCKED_IMPORT_MESSAGE;
          setStorageBlocked(true);
        } else if (errorMessage.includes('QuotaExceeded') || errorMessage.includes('quota')) {
          errorMessage = STORAGE_QUOTA_MESSAGE;
        }

        setUploads((prev) =>
          prev.map((u) =>
            u.id === uploadId
              ? {
                  ...u,
                  status: 'error',
                  error: errorMessage,
                }
              : u
          )
        );

        // Refresh storage info to show current state
        refreshStorageInfo();
      }
    }
  }, [addSourceVideo, refreshStorageInfo, onProjectFile, showNotification, importCaptions]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);

      const files = e.dataTransfer.files;
      handleFiles(files);
    },
    [handleFiles]
  );

  const handleClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files) {
        handleFiles(files);
      }
      // Reset input so the same file can be selected again
      e.target.value = '';
    },
    [handleFiles]
  );

  const handleClearError = useCallback((uploadId: string) => {
    setUploads((prev) => prev.filter((u) => u.id !== uploadId));
  }, []);

  return (
    <div className={styles.container}>
      {/* ESCSUITE-745: a button, so a keyboard reaches and works it. */}
      <button
        type="button"
        className={`${styles.dropZone} ${isDragOver ? styles.dragOver : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={handleClick}
      >
        <span className={styles.dropZoneIcon}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
        </span>
        <span className={styles.dropZoneText}>
          Drop media or click to browse
        </span>
      </button>
      {/* Outside the button, which may not contain one; the button opens it. */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,image/*,audio/*,.srt,.vtt,.veditor"
        multiple
        onChange={handleFileChange}
        className={styles.fileInput}
        aria-label="Add media files"
      />

      {/*
        ESCSUITE-414: role="status", as the import rows below: it is news when
        it appears, not an interruption, and it stays up rather than timing
        out like the toast.
      */}
      {storageBlocked && (
        <p id="storage-blocked-notice" className={styles.storageBlocked} role="status">
          {STORAGE_BLOCKED_NOTICE}
        </p>
      )}

      {/* Storage management bar */}
      {storageInfo && (
        <div className={`${styles.storageBar} ${showStorageWarning ? styles.storageWarning : ''}`}>
          <div className={styles.storageMain}>
            <div className={styles.storageInfo}>
              <span>{formatFileSize(storageInfo.used)} / {formatFileSize(storageInfo.quota)}</span>
            </div>
            <div className={styles.storageProgress}>
              <div
                className={styles.storageProgressFill}
                style={{ width: `${(storageInfo.used / storageInfo.quota) * 100}%` }}
              />
            </div>
          </div>
          {storagePersisted !== null && (
            <p className={styles.storagePersistence}>{storagePersistenceMessage(storagePersisted)}</p>
          )}
          <div className={styles.storageActions}>
            {storageInfo.used > 1024 * 1024 && (
              <button
                className={`${styles.storageClearButton} ${styles.clearAll}`}
                onClick={handleClearAllStorage}
                disabled={clearableVideos.length === 0}
                title={clearableVideos.length === 0
                  ? (sourceVideos.length === 0
                      ? 'Nothing to clear'
                      : 'Every file is on a locked track')
                  : 'Remove every file this project imported — files on a locked track stay'}
              >
                Clear All
              </button>
            )}
            {unusedVideos.length > 0 && (
              <button
                className={`${styles.storageClearButton} ${styles.clearUnused}`}
                onClick={handleClearUnusedVideos}
                title={`Remove ${unusedVideos.length} media files not used in timeline`}
              >
                Clear Unused ({formatFileSize(unusedSize)})
              </button>
            )}
            {orphans.length > 0 && (
              <div className={styles.orphanedImports}>
                <span>
                  {orphans.length} file{orphans.length !== 1 ? 's' : ''} from earlier sessions ({formatFileSize(totalBytes(orphans))})
                </span>
                <button
                  className={`${styles.storageClearButton} ${styles.clearAll}`}
                  onClick={handleRemoveOrphans}
                  aria-label={`Remove ${orphans.length} file${orphans.length !== 1 ? 's' : ''} from earlier sessions`}
                  title="Remove files imported in earlier sessions that no project here uses — ESCAPECRAFT recordings stay"
                >
                  Remove
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {uploads.length > 0 && (
        <div className={styles.uploadList}>
          {uploads.map((upload) => (
            <div
              key={upload.id}
              className={`${styles.uploadItem} ${upload.status === 'error' ? styles.uploadError : ''} ${upload.removing ? styles.uploadItemRemoving : ''}`}
            >
              <div className={styles.uploadInfo}>
                <span className={styles.uploadName}>{upload.fileName}</span>
                {/*
                  role="status" (ESCSUITE-4): this had no accessible announcement
                  at all — a screen reader heard nothing as an upload moved from
                  processing to complete or to an error.
                */}
                <span className={styles.uploadStatus} role="status">
                  {upload.status === 'processing' && 'Processing...'}
                  {upload.status === 'complete' && 'Complete'}
                  {upload.status === 'error' && upload.error}
                </span>
              </div>
              {upload.status === 'processing' && (
                <div className={styles.progressBar}>
                  <div className={styles.progressFill} style={{ width: '100%' }} />
                </div>
              )}
              {upload.status === 'error' && (
                <button
                  className={styles.dismissButton}
                  onClick={() => handleClearError(upload.id)}
                >
                  Dismiss
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface VideoLibraryProps {
  /**
   * Reports a per-item Remove whose `deleteVideo` rejected (ESCSUITE-154
   * review, MINOR 1) — optional, and the only thing it is used for, unlike
   * `VideoUploaderProps.showNotification`: a removal's tile staying put with
   * only a `console.error` behind it is the one failure this component can
   * have, where `VideoUploader`'s own Clear Unused/Clear All failures are
   * common enough to make the prop required there. Typed inline for the same
   * reason as `VideoUploaderProps.showNotification` — this is `components/`,
   * and nothing here reaches into `app/` even for a type.
   */
  showNotification?: (message: string, type: 'error' | 'success' | 'info') => void;
  /**
   * Empty this tab's saved session slot, as `VideoUploaderProps.clearSession`
   * does for Clear Unused and Clear All: a per-item Remove that leaves the
   * project with no source and no clip calls it (ESCSUITE-307). Required, the
   * way it is there.
   */
  clearSession: () => void;
  /**
   * The startup session question ("Resume Previous Session?") is still open:
   * its read is in flight or its prompt is up. "Try a sample project" stays
   * hidden until it is settled, as the ESCAPECRAFT hand-off holds its take
   * back (ESCSUITE-618): a sample made then would be left in the library by a
   * Restore, and its placement refused or written over. Defaults to settled,
   * for a library rendered outside the editor's shell.
   */
  sessionDecisionPending?: boolean;
}

// Video Library component to show uploaded videos
// Check if media dimensions differ significantly from project resolution
export function VideoLibrary({ showNotification, clearSession, sessionDecisionPending = false }: VideoLibraryProps) {
  const sourceVideos = useEditorStore((state) => state.sourceVideos);
  const clips = useEditorStore((state) => state.project.timeline.clips);
  const tracks = useEditorStore((state) => state.project.timeline.tracks);
  const addClipToTimeline = useEditorStore((state) => state.addClipToTimeline);
  // ESCSUITE-154: Remove deletes the source's bytes itself, the same storage
  // clear Clear Unused and Clear All already are (ESCSUITE-149), so it goes
  // through the non-undoable `removeSourceVideosPermanently` rather than an
  // undoable per-id removal.
  const removeSourceVideosPermanently = useEditorStore((state) => state.removeSourceVideosPermanently);
  const setSourceThumbnail = useEditorStore((state) => state.setSourceThumbnail);

  // The media the store will refuse to remove, because a clip on a locked
  // track uses it (ESCSUITE-84) — the row says so rather than doing nothing.
  const lockedMedia = useMemo(() => lockedSourceVideoIds(clips, tracks), [clips, tracks]);

  /**
   * Ids this mount has already asked storage about, so a re-render (a second
   * source arriving, a clip added) does not issue the read again. Never
   * emptied: one read per source per mount is enough — a source whose
   * thumbnail is not in storage will not grow one while the editor is open,
   * and one that IS rebuilt is no longer thumbnail-less.
   *
   * Created on first use rather than passed to `useRef`, which would build a
   * Set on every render and throw all but the first away.
   */
  const thumbnailReadsRef = useRef<Set<string> | null>(null);

  /**
   * False from the moment this component unmounts — for the whole component's
   * life, not one effect run's.
   *
   * It has to outlive the effect below. A rebuild that lands writes the store,
   * which hands this component a new `sourceVideos` array and re-runs that
   * effect; an effect-scoped flag flipped by the previous run's cleanup would
   * therefore tell every read still parked that the editor had gone, and each
   * would free the handle it had just minted instead of setting it — while the
   * re-run skipped those ids, having already read them. One tile repaired per
   * burst, where undo across a project load restores every source of the
   * project at once (review round 1).
   */
  const mountedRef = useRef(true);
  useEffect(() => {
    // Set on the way in as well as cleared on the way out, because StrictMode's
    // double mount runs the cleanup and then mounts the same instance again.
    mountedRef.current = true;
    return () => { mountedRef.current = false };
  }, []);

  /**
   * Rebuild a thumbnail the history scrubbed (ESCSUITE-117).
   *
   * A `thumbnailUrl` is an object URL, so ESCSUITE-113 revokes it when a source
   * leaves the library and scrubs the dead handle out of the history snapshots.
   * A source restored by undo — undo across the `resetProject` a project load
   * does is the realistic case — therefore comes back with no thumbnail, and
   * showed the placeholder tile until it was next genuinely loaded. The stored
   * thumbnail is still there, so read it again and hand the fresh handle to the
   * store. That also covers the older "restored with no thumbnail" case.
   *
   * The handle belongs to the library from the moment the store takes it. Until
   * then this owns it, and frees it if the tile it was for is gone — the source
   * removed, the editor unmounted (`mountedRef`, which is the component's
   * lifetime and deliberately not this effect's), or a real load having won the
   * race.
   *
   * An audio source — the ESCSUITE-14 companions, and since ESCSUITE-143 a
   * microphone-only take's own primary — never had a picture in the first
   * place, so its missing `thumbnailUrl` is not damage this rebuild undoes
   * (ESCSUITE-148): skip it rather than spend a storage read on a lookup that
   * can only come back empty.
   */
  useEffect(() => {
    const alreadyRead = (thumbnailReadsRef.current ??= new Set<string>());
    for (const source of sourceVideos) {
      if (source.thumbnailUrl || source.mediaType === 'audio' || alreadyRead.has(source.id)) continue;
      const id = source.id;
      alreadyRead.add(id);
      void (async () => {
        let url: string | undefined;
        try {
          url = await resolveThumbnailUrl(id);
        } catch (e) {
          console.error('Failed to rebuild thumbnail:', e);
          return;
        }
        if (!url) return;
        const current = useEditorStore.getState().sourceVideos.find((v) => v.id === id);
        if (!mountedRef.current || !current || current.thumbnailUrl) {
          URL.revokeObjectURL(url);
          return;
        }
        setSourceThumbnail(id, url);
      })();
    }
  }, [sourceVideos, setSourceThumbnail]);

  const handleAddToTimeline = useCallback(
    (media: typeof sourceVideos[0]) => {
      // Auto-fit: the store's addClipToTimeline computes uniform fit scale
      const duration = media.mediaType === 'image' ? DEFAULT_IMAGE_DURATION : media.duration;
      addClipToTimeline(
        {
          id: crypto.randomUUID(),
          sourceVideoId: media.id,
          name: media.name,
          startTime: 0,
          endTime: duration,
          duration: duration,
        },
        undefined,
        undefined,
        // ESCSUITE-577: a take's marks come with it every time, not only on
        // the first hand-off; none for anything else.
        takeMarks(media, duration)
      );
    },
    [addClipToTimeline]
  );

  const handleRemoveVideo = useCallback(
    async (id: string) => {
      // ESCSUITE-84: the blob goes before the store is asked, so a source a
      // locked-track clip uses is refused here, ahead of `deleteVideo` — the
      // disabled button is the visible half of the same rule.
      if (lockedMedia.has(id)) return;
      // ESCSUITE-154: say how many clips go with it, the same way Clear
      // All's own confirm clause does — rather than always claiming "any
      // clips" whether or not there are actually any.
      const affectedClips = clips.filter((c) => c.sourceVideoId === id).length;
      const message = affectedClips > 0
        ? `Remove this video? This will also remove ${affectedClips} clip${affectedClips !== 1 ? 's' : ''} that use${affectedClips === 1 ? 's' : ''} it. Another open editor tab could still be using it.`
        : 'Remove this video? Another open editor tab could still be using it.';
      if (await confirmAction(message, 'Remove')) {
        // ESCSUITE-448: the lock was read before the question; a host's
        // LOAD_PROJECT can land while it is up and put this source on a
        // locked track, so ask the live timeline again before deleting.
        const { clips: liveClips, tracks: liveTracks } = useEditorStore.getState().project.timeline;
        if (lockedSourceVideoIds(liveClips, liveTracks).has(id)) return;
        // ESCSUITE-154: `deleteVideo` deletes the source's bytes from
        // IndexedDB itself, exactly like Clear Unused and Clear All
        // (ESCSUITE-149) — so this is a storage clear, not an edit, and the
        // write that follows it must not be undoable: an undo that handed
        // the `SourceVideo` back would restore a tile nothing can play,
        // place or export again. A failed delete leaves the tile in place,
        // the same way a failed id is left out of Clear Unused/Clear All's
        // own batch.
        try {
          await deleteVideo(id);
        } catch (e) {
          console.error('Failed to delete video from storage:', e);
          showNotification?.("Couldn't remove that file from storage.", 'error');
          return;
        }
        removeSourceVideosPermanently([id]);
        clearSessionIfNothingLeft(clearSession);
      }
    },
    [lockedMedia, clips, removeSourceVideosPermanently, showNotification, clearSession]
  );

  if (sourceVideos.length === 0) {
    return (
      <div className={styles.emptyLibrary}>
        <p>No media uploaded yet</p>
        {/* ESCSUITE-611: only while the editor holds no work at all; a text clip is work too.
            ESCSUITE-618: and only once the session question is settled, since a Restore brings work back. */}
        {clips.length === 0 && !sessionDecisionPending && <SampleProjectOffer showNotification={showNotification} />}
      </div>
    );
  }

  return (
    <div className={styles.libraryContainer}>
      <div className={styles.libraryHeader}>
        <span>{sourceVideos.length} item{sourceVideos.length !== 1 ? 's' : ''}</span>
      </div>
      <div className={styles.library}>
        {sourceVideos.map((media) => {
          const isImage = media.mediaType === 'image';
          const isAudio = media.mediaType === 'audio';
          const locked = lockedMedia.has(media.id);
          return (
            <div key={media.id} className={styles.videoItem}>
              <div className={styles.thumbnail}>
                {media.thumbnailUrl ? (
                  <img src={media.thumbnailUrl} alt={media.name} />
                ) : (
                  <div className={styles.thumbnailPlaceholder}>
                    {isImage ? (
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <polyline points="21 15 16 10 5 21" />
                      </svg>
                    ) : isAudio ? (
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M9 18V5l12-2v13" />
                        <circle cx="6" cy="18" r="3" />
                        <circle cx="18" cy="16" r="3" />
                      </svg>
                    ) : (
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polygon points="23 7 16 12 23 17 23 7" />
                        <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                      </svg>
                    )}
                  </div>
                )}
                {isImage && (
                  <div className={styles.mediaTypeBadge}>IMG</div>
                )}
                {isAudio && (
                  <div className={`${styles.mediaTypeBadge} ${styles.audioBadge}`}>AUD</div>
                )}
              </div>
              <div className={styles.videoInfo}>
                <div className={styles.videoName} title={media.name}>
                  {media.name}
                </div>
                {/* One element per fact, separated by CSS: a wrap never leaves a
                    "·" dangling at either end of a line (ESCSUITE-581). The spaces
                    between them keep the facts apart for screen readers. */}
                <div className={styles.videoMeta}>
                  {[
                    isImage ? 'Image' : formatDuration(media.duration),
                    ...(isAudio ? [] : [`${media.width}x${media.height}`]),
                    formatFileSize(media.size),
                  ].map((fact, i) => (
                    <Fragment key={i}>
                      {i > 0 && ' '}
                      <span className={styles.metaItem}>{fact}</span>
                    </Fragment>
                  ))}
                </div>
              </div>
              <div className={styles.videoActions}>
                <button
                  className={styles.addButton}
                  onClick={() => handleAddToTimeline(media)}
                  title="Add to timeline"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>
                <button
                  className={styles.removeButton}
                  onClick={() => handleRemoveVideo(media.id)}
                  disabled={locked}
                  title={locked ? 'Used by a clip on a locked track' : 'Remove media'}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
      </div>

    </div>
  );
}
