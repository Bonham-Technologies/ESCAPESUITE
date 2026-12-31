// The debounced session autosave.
//
// Its effects are the editor's **third** (the debounce) and **fourth** (the
// hold on this tab's own lock, ESCSUITE-274), so `App` calls this hook fourth —
// immediately after `useSessionRestore`, whose `sessionRestored` flag gates it
// and whose `tabId` names the slot it writes. Registering it any earlier would
// change which render first arms the debounce, and would queue this tab for
// its own lock before the restore check had asked whether a live tab already
// holds this id (see `sessionLock.ts`). `useProjectActions` comes right after
// it, because New Project calls `clearSession`.
//
// `suppressRestore` arrives as a boolean for the same reason it does in
// `useSessionRestore`: `urlParams.suppressRestore` was the inline dependency.
import { useCallback, useEffect, useRef } from 'react';
import { useEditorStore } from '../store/projectStore';
import { clearSessionState, saveSessionState, type SessionState } from '../core/storage';
import {
  STORAGE_QUOTA_MESSAGE,
  isQuotaExceeded,
  isStorageUnavailable,
  logStorageFailure,
} from '../core/storageErrors';
import { AUTO_SAVE_DELAY, AUTO_SAVE_MAX_DELAY } from './appConstants';
import { buildSessionSnapshot, isEmptySession } from './sessionSnapshot';
import { holdTabLock } from './sessionLock';
import type { EditorState, Project, SourceVideo } from '../store/types';
import type { ShowNotification } from './useNotification';

/**
 * The same sentence `components/VideoUploader.tsx` already shows for a quota
 * failure on import — one constant (`core/storageErrors.ts`) so a quota error
 * reads the same way wherever ESCAPEARTIST hits it.
 */
export const AUTOSAVE_QUOTA_NOTICE = STORAGE_QUOTA_MESSAGE;

/** What the autosave says when the rejection is not a quota error at all. */
export const AUTOSAVE_GENERIC_NOTICE = 'Your session could not be saved — storage may be full.';

/**
 * What the editor's notice says about a rejected autosave: the media
 * library's own quota sentence when the browser's error says
 * `QuotaExceededError` — read through `error.cause ?? error`
 * (`isQuotaExceeded`, the ESCSUITE-210 shape) — and the generic one for
 * anything else: a session write can fail for reasons a quota check cannot
 * name.
 */
export function autosaveFailureNotice(error: unknown): string {
  return isQuotaExceeded(error) ? AUTOSAVE_QUOTA_NOTICE : AUTOSAVE_GENERIC_NOTICE;
}

/** The parts of the state that are the user's work: a change to one is an edit (ESCSUITE-697). */
const EDITED_PARTS = ['project', 'sourceVideos', 'inPoint', 'outPoint', 'markers'] as const;

/** Where the autosave stands, kept across the effect's re-runs. */
interface AutosaveProgress {
  /** The state last handed to storage. Null until the first save, and after one that failed. */
  saved: EditorState | null;
  /** When unsaved edits must be saved by (`performance.now()`). Null while there are none. */
  deadline: number | null;
  /** A write is outstanding. */
  writing: boolean;
  /** A save came due while a write was outstanding. */
  due: boolean;
}

/** What re-arms the autosave, and what switches it off. */
export interface SessionAutosaveDeps {
  /** The startup session question has been settled; nothing is written before it is. */
  sessionRestored: boolean;
  /** `?suppressRestore=1`: the host drives its own state, so write nothing. */
  suppressRestore: boolean;
  /** This tab's id (`useSessionRestore`): the slot written is `session:<tabId>`. */
  tabId: string;
  project: Project;
  sourceVideos: SourceVideo[];
  selectedClipId: string | null;
  zoom: number;
  /** Raised once, not on every failed tick, while writes keep failing. */
  showNotification: ShowNotification;
}

/** What the autosave tells the rest of the editor. */
export interface SessionAutosave {
  /**
   * Empty this tab's own slot, and no other tab's (ESCSUITE-274) — New
   * Project's. A no-op under `?suppressRestore=1`, where the editor writes
   * nothing to storage at all.
   */
  clearSession: () => void;
}

export function useSessionAutosave({
  sessionRestored,
  suppressRestore,
  tabId,
  project,
  sourceVideos,
  selectedClipId,
  zoom,
  showNotification,
}: SessionAutosaveDeps): SessionAutosave {
  // The latch: raised the moment a write first fails, so a run of failing
  // ticks reports once rather than once per tick. It clears on the next
  // SUCCESSFUL write, so a later failure — a fresh run, not the same one —
  // is reported again. A ref, not state: it must survive the effect
  // re-running on every edit (the dependency array below) without itself
  // causing a render.
  const hasReportedFailureRef = useRef(false);

  // Refs for the same reason. `saveRef` is the running effect's `save`, so a
  // write that settles after a re-run saves for the current tab id, and after
  // an unmount saves nothing.
  const progressRef = useRef<AutosaveProgress>({ saved: null, deadline: null, writing: false, due: false });
  const saveRef = useRef<(() => void) | null>(null);

  // Auto-save session on state changes (debounced)
  //
  // `currentTime` re-arms the debounce but is deliberately NOT a dependency:
  // playback writes it every ~200 ms, and a dependency would re-render App —
  // and with it the whole timeline — on every tick. A store subscription gets
  // the same re-arming without the render: a playhead that only moves is
  // written AUTO_SAVE_DELAY after it settles, not on every tick. An unsaved
  // edit is not held off that long: it is written AUTO_SAVE_MAX_DELAY after it
  // was made at the latest, however long playback runs (ESCSUITE-697). The
  // payload is read at fire time rather than closed over, so it is always the
  // latest state.
  useEffect(() => {
    if (!sessionRestored) return;

    // ?suppressRestore=1 means the host drives its own state: ESCAPEARTIST
    // neither offers the saved session nor writes over it.
    if (suppressRestore) return;

    const progress = progressRef.current;
    let timeoutId: ReturnType<typeof setTimeout>;

    // One write at a time (ESCSUITE-697). IndexedDB runs overlapping writes in
    // the order they were issued, so an older one could not land last anyway;
    // this keeps slow storage from collecting a queue of whole projects.
    const save = () => {
      if (progress.writing) {
        progress.due = true;
        return;
      }
      const state = useEditorStore.getState();
      progress.saved = state;
      progress.deadline = null;
      // This tab's own slot (ESCSUITE-274): no other tab writes it, so a
      // tab that crashes keeps its session however long another edits.
      const session: SessionState = buildSessionSnapshot(state, Date.now(), tabId);
      // An empty project never overwrites the slot — Start Fresh, New
      // Project's own clear and a media-library storage clear that leaves
      // no source and no clip (ESCSUITE-307, `components/VideoUploader.tsx`)
      // are the ways a slot is emptied on purpose.
      if (isEmptySession(session)) return;
      progress.writing = true;
      saveSessionState(session)
        .then(
          () => {
            hasReportedFailureRef.current = false;
          },
          (error: unknown) => {
            // Nothing was stored, so everything is unsaved again. The next
            // re-arm retries it, within the bound counted from here.
            progress.saved = null;
            progress.deadline ??= performance.now() + AUTO_SAVE_MAX_DELAY;
            // Storage the browser will not open (ESCSUITE-414) fails every
            // tick: logged once for the page, and no toast, because the media
            // library's notice already says why and "storage may be full"
            // would not be true.
            if (isStorageUnavailable(error)) {
              logStorageFailure('Failed to save the session:', error);
              return;
            }
            console.error(error);
            if (!hasReportedFailureRef.current) {
              hasReportedFailureRef.current = true;
              showNotification(autosaveFailureNotice(error), 'error');
            }
          }
        )
        .then(() => {
          const { due } = progress;
          progress.writing = false;
          progress.due = false;
          if (due) saveRef.current?.();
        });
    };
    saveRef.current = save;

    const arm = () => {
      clearTimeout(timeoutId);
      // The save already due writes whatever is latest when it runs.
      if (progress.due) return;
      const { saved } = progress;
      const state = useEditorStore.getState();
      const now = performance.now();
      if (saved === null || EDITED_PARTS.some((part) => state[part] !== saved[part])) {
        progress.deadline ??= now + AUTO_SAVE_MAX_DELAY;
      } else {
        progress.deadline = null;
      }
      const untilDeadline = progress.deadline === null ? Infinity : progress.deadline - now;
      timeoutId = setTimeout(save, Math.max(0, Math.min(AUTO_SAVE_DELAY, untilDeadline)));
    };

    arm();
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      // The playhead, and the in/out points and markers (ESCSUITE-245): none
      // is an effect dependency, so none re-renders App, but each is part of
      // what gets written and should re-arm the debounce all the same.
      if (
        state.currentTime !== previous.currentTime ||
        state.inPoint !== previous.inPoint ||
        state.outPoint !== previous.outPoint ||
        state.markers !== previous.markers
      ) arm();
    });

    return () => {
      saveRef.current = null;
      clearTimeout(timeoutId);
      unsubscribe();
    };
  }, [sessionRestored, suppressRestore, tabId, project, sourceVideos, selectedClipId, zoom, showNotification]);

  // Hold this tab's lock for the life of the editor (ESCSUITE-274): it is how
  // a later tab's startup check tells that this tab's slot is live work and
  // not a session to offer. Registered after the debounce, and — the part that
  // matters — after `useSessionRestore`'s startup check, whose probe of this
  // same id must be requested first or it would answer "held" against this
  // tab. Re-held under the new id when a duplicated tab is given one. A
  // host-driven editor (`?suppressRestore=1`) writes no slot, so it holds none.
  useEffect(() => {
    if (suppressRestore) return;
    return holdTabLock(tabId);
  }, [suppressRestore, tabId]);

  const clearSession = useCallback(() => {
    if (suppressRestore) return;
    // Nothing is stored after this, and no save of the old project is owed. A
    // write still outstanding was issued first, so the clear lands after it.
    const progress = progressRef.current;
    progress.saved = null;
    progress.deadline = null;
    progress.due = false;
    // Not awaited: New Project lands now whatever storage does about it.
    clearSessionState(tabId).catch((error: unknown) => logStorageFailure('Failed to clear the session:', error));
  }, [suppressRestore, tabId]);

  return { clearSession };
}
