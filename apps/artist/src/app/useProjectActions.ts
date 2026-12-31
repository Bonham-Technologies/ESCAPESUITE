// Project lifecycle for the editor shell: saving to disk, opening from disk
// (with the "you have unsaved work" safety dialog in front of it), and
// starting over.
//
// It owns the *only* project-load dialog in the editor. `VideoUploader` used to
// render a second one for a dropped `.veditor`, with its own pending file and
// its own copies of the replace/merge handlers — and a flag `App`'s `modalOpen`
// knew nothing about, so Ctrl+O stacked App's dialog on top of it (ESCSUITE-63).
// `handleProjectFile` is the entry that path now calls instead.
//
// Sits after `useSessionAutosave`, whose `clearSession` it
// takes (ESCSUITE-227, ESCSUITE-274), and before the keyboard-shortcut hook, which takes
// `handleSaveProject` and `handleLoadProject` as parameters.
//
// `clipCount` arrives as a number rather than the clips array: the two
// callbacks that need it only ever read `clips.length`, and it is the
// dependency both of them carried inline.
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  PROJECT_FILE_TYPE,
  findMissingSources,
  saveProject,
  saveProjectToFile,
  loadProject,
  showOpenProjectDialog,
} from '../core/projectManager';
import { FileWriteError, canPickSaveFile, chooseSaveDestination, fileHandleOf, mayWrite } from '../core/saveFile';
import { ProjectFileError, assertEditorForSave, missingSourcesRefusal } from '../core/projectFileFormat';
import { revokeSourceThumbnails } from '../core/storage';
import { requestStoragePersistence } from '@escapesuite/shared/storage';
import { analytics } from '../utils/analytics';
import { parseProject } from '../store/projectMigration';
import { applyEditorBlock, currentEditorBlock } from './editorBlock';
import type { Project, SourceVideo } from '../store/types';
import type { ShowNotification } from './useNotification';
import { confirmAction } from './confirmAction';

/** What the project actions need that they cannot reach on their own. */
export interface ProjectActionsDeps {
  /** The project being edited — the thing a save writes. */
  project: Project;
  /** The media library, saved alongside the project. */
  sourceVideos: SourceVideo[];
  /** How many clips are on the timeline; decides whether work is at risk. */
  clipCount: number;
  resetProject: () => void;
  setProject: (project: Project) => void;
  addSourceVideo: (video: SourceVideo) => void;
  clearHistory: () => void;
  showNotification: ShowNotification;
  /**
   * Empty this tab's own session slot (ESCSUITE-274) — the autosave's, which
   * knows the tab id. Every tab has a slot of its own, so New Project never
   * touches another tab's saved session.
   */
  clearSession: () => void;
}

/** The project actions, and the two flags the chrome shows while they run. */
export interface ProjectActions {
  /** A save is in flight. */
  isSaving: boolean;
  /** A load is in flight; `App` renders the blocking overlay from it. */
  isLoading: boolean;
  /** The "you have unsaved work" dialog is up. */
  showProjectLoadDialog: boolean;
  /**
   * Why the last Save & Load failed, for that dialog, which stays open and
   * says it alone (ESCSUITE-675, ESCSUITE-733). Null otherwise.
   */
  projectLoadSaveError: string | null;
  /**
   * What the last Save & Load's copy left out, for that dialog, which stays
   * open and asks again before it replaces the project (ESCSUITE-696). The
   * load that goes ahead anyway is `handleProjectLoadDiscardAndLoad`. Null
   * otherwise.
   */
  projectLoadIncompleteSave: string | null;
  handleSaveProject: () => Promise<void>;
  /**
   * Save to a file picked now, which later saves then write over
   * (ESCSUITE-470). Only where the browser can pick one (`canPickSaveFile`).
   */
  handleSaveProjectAs: () => Promise<void>;
  /**
   * Forget the file Save writes over (ESCSUITE-470), for a project that
   * replaced the current one some other way than Open or Save (a host's
   * `LOAD_PROJECT`), so the next Save asks rather than overwrite a file that
   * holds a different project. Stable across renders.
   */
  forgetProjectFile: () => void;
  handleLoadProject: () => Promise<void>;
  /**
   * Open the project in `file`: ask first if the timeline holds work, load it
   * outright if it does not.
   *
   * For callers that already have the file — the uploader's drop and pick paths
   * — where `handleLoadProject` is for the ones that need it picked first.
   */
  handleProjectFile: (file: File) => void;
  handleNewProject: () => Promise<void>;
  handleProjectLoadCancel: () => void;
  handleProjectLoadSaveAndLoad: () => Promise<void>;
  handleProjectLoadDiscardAndLoad: () => Promise<void>;
}

function reportSave(leftOut: string[], showNotification: ShowNotification) {
  if (leftOut.length > 0) showNotification(leftOutNotice(leftOut), 'info');
  else showNotification('Project saved successfully', 'success');
}

/**
 * What a save that wrote a new file, picked or downloaded, without some
 * sources' media says (ESCSUITE-497). `leftOut` holds each source's quoted name. It does not say
 * "import it again": an import makes a new source, which the clips that use
 * the missing one do not pick up.
 */
function leftOutNotice(leftOut: string[]): string {
  const one = leftOut.length === 1;
  return (
    `Project saved without the media for ${leftOut.join(', ')}, which ${one ? 'is' : 'are'} no longer stored in this browser. ` +
    `The clips that use ${one ? 'it' : 'them'} stay in the project, without media.`
  );
}

interface PendingWrite {
  target: Promise<FileSystemFileHandle | null>;
  done: Promise<void>;
}

async function sameFile(a: FileSystemFileHandle, b: FileSystemFileHandle): Promise<boolean> {
  if (a === b) return true;
  try {
    return await (a.isSameEntry?.(b) ?? b.isSameEntry?.(a) ?? (a.name === b.name));
  } catch {
    // If the browser cannot tell, wait rather than race a possible overwrite.
    return true;
  }
}

// Reserve before a picker or media check can yield. Opening the same file
// can produce a different handle. Only writes to that entry need to queue,
// and the picker and permission prompt still have the click's activation.
function reserveFile(pending: Set<PendingWrite>) {
  const earlier = [...pending];
  let identify!: (file: FileSystemFileHandle | null) => void;
  let finish!: () => void;
  const entry = {
    target: new Promise<FileSystemFileHandle | null>((resolve) => { identify = resolve; }),
    done: new Promise<void>((resolve) => { finish = resolve; }),
  };
  pending.add(entry);
  return {
    identify,
    async wait(file: FileSystemFileHandle) {
      for (const previous of earlier) {
        const other = await previous.target;
        if (other && await sameFile(file, other)) await previous.done;
      }
    },
    release() {
      pending.delete(entry);
      identify(null); // Also unblock a picker that cancelled or threw before identifying a file.
      finish();
    },
  };
}

export function useProjectActions({
  project,
  sourceVideos,
  clipCount,
  resetProject: resetEditor,
  setProject,
  addSourceVideo,
  clearHistory,
  showNotification,
  clearSession,
}: ProjectActionsDeps): ProjectActions {
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showProjectLoadDialog, setShowProjectLoadDialog] = useState(false);
  // The same File can be offered twice. Give each question its own identity
  // and claim its answer synchronously, before React disables the buttons.
  type Request = { file: File };
  const [pendingProjectFile, setPendingProjectFile] = useState<Request | null>(null);
  const decision = useRef<Request | null>(null);
  // Kept with the question it belongs to, so another question never shows it.
  const [saveFailure, setSaveFailure] = useState<{ question: Request; reason: string } | null>(null);
  const [incompleteSave, setIncompleteSave] = useState<{ question: Request; notice: string } | null>(null);

  // Cancelling a question revokes only the replacement, never the write.
  // Keep all save entry points locked, including same-tick shortcuts, until
  // that write settles. Ordinary Save and Save As manage their own busy
  // indicator. A replacement must never clear it on the writer's behalf.
  type Save = { question: Request | null; leftOut?: string[] };
  const activeSave = useRef<Save | null>(null);
  const withSaveLock = useCallback(async (run: () => Promise<void>, fromDialog = false) => {
    if (isSaving || activeSave.current) return;
    const owner: Save = { question: fromDialog ? decision.current : null };
    activeSave.current = owner;
    if (fromDialog) setIsSaving(true);
    try {
      await run();
    } finally {
      if (!activeSave.current || activeSave.current === owner) {
        activeSave.current = null;
        if (fromDialog) setIsSaving(false);
      }
    }
  }, [isSaving]);

  const clearActions = useCallback(() => {
    decision.current = null;
    activeSave.current = null;
    setPendingProjectFile(null);
    setShowProjectLoadDialog(false);
  }, []);
  const resetProject = useCallback(() => {
    resetEditor();
    clearActions();
  }, [resetEditor, clearActions]);

  // ESCSUITE-470: the file Save writes over, where the browser can write to
  // one: the file Open read through the picker, or the one the first save
  // picked. None after New Project, or after opening a file that arrived any
  // other way (a drop, the `<input>` fallback), so the next save asks.
  // A new object per document, even if a host or Open reuses a project id.
  // A pending write can finish against its own file, but cannot install that
  // handle on the next document or release its save lock (ESCSUITE-684).
  const documentRef = useRef<{ file: FileSystemFileHandle | null; saving: boolean }>({ file: null, saving: false });
  const pendingWrites = useRef(new Set<PendingWrite>());
  const forgetProjectFile = useCallback(() => {
    documentRef.current = { file: null, saving: false };
    setIsSaving(false);
    setPendingProjectFile(null);
    setShowProjectLoadDialog(false);
  }, []);

  // Write the project: over the file it came from, to a file picked now, or
  // (in a browser with no picker) as a download. Null when the user cancelled
  // the picker; otherwise the quoted names of the sources a new file left out
  // because their media is no longer stored (ESCSUITE-497), usually none. The
  // picker needs the click's activation, so it is reached before anything is
  // awaited.
  const writeFile = useCallback(async (saveAs: boolean): Promise<string[] | null> => {
    const editor = currentEditorBlock();
    assertEditorForSave(editor);
    if (!canPickSaveFile()) return saveProject(project, sourceVideos, undefined, editor);
    const owner = documentRef.current;
    const current = saveAs ? null : owner.file;
    const reservation = reserveFile(pendingWrites.current);
    try {
      if (current) {
        reservation.identify(current);
        // Refuse missing media before permission (ESCSUITE-497). The writer
        // checks again after any wait, before replacing the file.
        const missing = await findMissingSources(project, sourceVideos);
        if (missing.length > 0) throw missingSourcesRefusal(missing);
        if (!(await mayWrite(current))) {
          throw new FileWriteError(
            `Not saved: permission to write to "${current.name}" was not given. Use Save Project As... to choose a file.`
          );
        }
        await reservation.wait(current);
        await saveProjectToFile(current, project, sourceVideos, undefined, editor);
        return [];
      }
      // Suggest a copy for Save As: Chromium empties the chosen file as
      // soon as it is picked, before the write can check for missing media.
      const base = project.name || 'project';
      const suggestedName = saveAs && owner.file ? `${base} copy.veditor` : `${base}.veditor`;
      const destination = await chooseSaveDestination(suggestedName, PROJECT_FILE_TYPE);
      if (destination.kind === 'cancelled') return null;
      if (destination.kind === 'download') {
        reservation.identify(null);
        return await saveProject(project, sourceVideos, undefined, editor);
      }
      reservation.identify(destination.handle);
      await reservation.wait(destination.handle);
      const leftOut = await saveProjectToFile(destination.handle, project, sourceVideos, undefined, editor, {
        leaveOutMissing: true,
      });
      owner.file = destination.handle;
      return leftOut;
    } finally {
      reservation.release();
    }
  }, [project, sourceVideos]);
  // A dialog may disappear before its write settles. Keep the result on
  // that write, so the original question can still report any omitted media.
  const writeProject = useCallback(async (saveAs: boolean) => {
    const owner = activeSave.current;
    const leftOut = await writeFile(saveAs);
    if (owner?.question && leftOut) owner.leftOut = leftOut;
    return leftOut;
  }, [writeFile]);

  // Every Save entry point shares this document's lock. A ref catches
  // another click or shortcut even before React renders the disabled buttons.
  const beginSave = useCallback(() => {
    const owner = documentRef.current;
    if (owner.saving) return null;
    owner.saving = true;
    setIsSaving(true);
    const isCurrent = () => owner === documentRef.current;
    // A user who has moved on still needs to know if the old project
    // never made it to disk, or if the saved file left out media.
    const earlier = `Earlier save of "${project.name || 'Untitled Project'}" — `;
    return {
      accept(leftOut: string[]) {
        if (isCurrent()) return true;
        if (leftOut.length > 0) {
          const message = earlier + leftOutNotice(leftOut);
          console.warn(message);
          showNotification(message, 'info');
        }
        return false;
      },
      // `askedAgain`: the unsaved-work question is still open and shows the
      // reason itself, so a toast would only repeat it (ESCSUITE-733).
      reportFailure(error: unknown, context: string, askedAgain = false) {
        const prefix = isCurrent() ? '' : earlier;
        console.error(prefix + context, error);
        const reason = error instanceof ProjectFileError || error instanceof FileWriteError
          ? error.message : 'Failed to save project';
        if (!askedAgain || !isCurrent()) showNotification(prefix + reason, 'error');
        return reason;
      },
      finish() {
        owner.saving = false;
        if (isCurrent()) setIsSaving(false);
      },
    };
  }, [project.name, showNotification]);

  const save = useCallback(async (saveAs: boolean) => {
    const attempt = beginSave();
    if (!attempt) return;
    try {
      const leftOut = await writeProject(saveAs);
      if (!leftOut || !attempt.accept(leftOut)) return;
      analytics.projectSaved();
      reportSave(leftOut, showNotification);
      // ESCSUITE-468: ask the browser to keep the library the project's media
      // sits in (only the session's first save or import actually asks).
      void requestStoragePersistence();
    } catch (error) {
      attempt.reportFailure(error, 'Save failed:');
    } finally {
      attempt.finish();
    }
  }, [beginSave, writeProject, showNotification]);

  // Two callbacks rather than a flag: both are handed straight to `onClick`,
  // which would pass its event as the flag.
  const handleSaveProject = useCallback(() => withSaveLock(() => save(false)), [save, withSaveLock]);
  const handleSaveProjectAs = useCallback(() => withSaveLock(() => save(true)), [save, withSaveLock]);

  const forgetHostProjectFile = useCallback(() => {
    forgetProjectFile();
    clearActions();
  }, [forgetProjectFile, clearActions]);

  // A picker or unsaved-work question can be superseded. A read cannot:
  // loadProject restores shared media and rolls its own writes back on failure.
  const opening = useRef<symbol | 'loading' | null>(null);

  // Load a project file (shared by Ctrl+O and drag-drop paths)
  const loadProjectFile = useCallback(async (file: File) => {
    if (opening.current === 'loading') return;
    opening.current = 'loading';
    setIsLoading(true);
    // Set once `loadProject(file)` returns, so a throw between here and the
    // reset below (ESCSUITE-113) knows there is something to clean up; and
    // set back to `undefined` once `resetProject()`/`addSourceVideo` have
    // actually taken the sources in, so the catch below never revokes a
    // thumbnail that is already live in the store and on screen.
    let mintedButNotYetOwned: SourceVideo[] | undefined;
    try {
      const { project: loadedProject, sourceVideos: loadedVideos, editor: loadedEditor } = await loadProject(file);
      // Taken up only once the load has gone through, below.
      const openedFrom = fileHandleOf(file) ?? null;
      mintedButNotYetOwned = loadedVideos;

      // Validate (and migrate) before touching anything: ensureTimelineHasTracks
      // assumes a shape a malformed .veditor does not have, and used to throw
      // *after* resetProject() had already emptied the editor (ESCSUITE-102).
      const parsed = parseProject(loadedProject, loadedEditor);
      if (!parsed.ok) {
        // loadProject already minted a thumbnailUrl for each of these —
        // nothing is ever going to render them now, and nothing else would
        // ever free them either (ESCSUITE-113).
        revokeSourceThumbnails(loadedVideos);
        mintedButNotYetOwned = undefined;
        showNotification(`Failed to load project: ${parsed.reason}`, 'error');
        return;
      }

      // Reset current state and load new project. resetProject() owns
      // revoking the OUTGOING library's thumbnails itself (ESCSUITE-113) —
      // this callback does not also revoke `sourceVideos`, or the same URLs
      // would be freed twice.
      // This load's question was already answered before the read. A
      // question still open now belongs to a later selection, so carry it
      // across the document reset and leave that choice to the user.
      const next = decision.current;
      resetProject();
      // From here even a partial load must never save over the old project.
      forgetProjectFile();
      setProject(parsed.project);
      if (next) {
        decision.current = next;
        setPendingProjectFile(next);
        setShowProjectLoadDialog(true);
      }
      // A plain `forEach` would leave `mintedButNotYetOwned` covering every
      // source until the whole loop finished — if `addSourceVideo` threw
      // partway through, the catch below would revoke sources that had
      // already been handed to the store and were already on screen. Shrinking
      // it after each one keeps the catch's cleanup limited to sources that
      // genuinely never made it in.
      for (let i = 0; i < loadedVideos.length; i++) {
        addSourceVideo(loadedVideos[i]);
        mintedButNotYetOwned = loadedVideos.slice(i + 1);
      }
      mintedButNotYetOwned = undefined;

      // ESCSUITE-245: the file's range and markers, validated and clamped by
      // parseProject. resetProject() has already cleared the outgoing ones, so
      // a file without the block simply keeps those defaults.
      if (parsed.editor) applyEditorBlock(parsed.editor);

      // Save now writes back over this file, where it came through the picker.
      documentRef.current.file = openedFrom;

      // ESCSUITE-164: resetProject() and setProject() each push a history
      // entry (addSourceVideo pushes none; it grafts its source into every
      // snapshot) — left alone, one Ctrl+Z
      // after a load lands on "loaded project, one source missing" rather
      // than whatever was open before. Opening a file is a new document, not
      // an edit, so it is not undoable at all: parity with the session
      // restore and New Project, which already clearHistory() once their
      // own sources are in.
      clearHistory();

      showNotification('Project loaded successfully', 'success');
    } catch (error) {
      console.error('Load failed:', error);
      if (mintedButNotYetOwned) revokeSourceThumbnails(mintedButNotYetOwned);
      // A refused file names its reason (ESCSUITE-260): a damaged or cut-off
      // v2 file, or one that will not fit in storage. Anything else, such as a
      // v1 file that is not JSON, keeps the bare sentence.
      showNotification(
        error instanceof ProjectFileError ? `Failed to load project: ${error.message}` : 'Failed to load project',
        'error'
      );
    } finally {
      opening.current = null;
      setIsLoading(false);
    }
  }, [resetProject, setProject, addSourceVideo, clearHistory, showNotification, forgetProjectFile]);

  // Given a project file: ask before replacing work in progress, load it
  // straight away when there is none. Shared by Ctrl+O / the File menu (which
  // picks the file first) and the uploader's drop and pick paths (which are
  // handed one).
  const handleProjectFile = useCallback((file: File) => {
    if (opening.current === 'loading') return;
    opening.current = Symbol();
    if (clipCount > 0) {
      const request = { file };
      decision.current = request;
      setPendingProjectFile(request);
      setShowProjectLoadDialog(true);
    } else {
      decision.current = null;
      setPendingProjectFile(null);
      setShowProjectLoadDialog(false);
      loadProjectFile(file);
    }
  }, [clipCount, loadProjectFile]);

  // Recheck the timeline that exists when the picker returns. An empty
  // timeline at the click may have acquired work while getFile() waited.
  const receiveFile = useRef(handleProjectFile);
  useLayoutEffect(() => {
    receiveFile.current = handleProjectFile;
  }, [handleProjectFile]);

  // Handle load project (Ctrl+O / File menu)
  const handleLoadProject = useCallback(async () => {
    if (opening.current === 'loading' || showProjectLoadDialog) return;
    // Older file inputs may never report dismissal. Let a new picker or
    // drop take over and ignore any late answer from this one.
    const request = Symbol();
    opening.current = request;
    const file = await showOpenProjectDialog();
    if (opening.current !== request) return;
    opening.current = null;
    if (file) receiveFile.current(file);
  }, [showProjectLoadDialog]);

  const handleProjectLoadCancel = useCallback(() => {
    decision.current = null;
    setPendingProjectFile(null);
    if (opening.current !== 'loading') opening.current = null;
    setShowProjectLoadDialog(false);
  }, []);

  const saveAndLoad = useCallback(async () => {
    const file = pendingProjectFile?.file;
    if (!file) {
      setShowProjectLoadDialog(false);
      return;
    }
    const attempt = beginSave();
    if (!attempt) return;
    setSaveFailure(null);
    // The dialog and its file stay put until the save settles: a save that
    // fails for any reason did not happen, so the load must not either, and
    // the user has to be able to choose again.
    const request = opening.current;
    let leftOut: string[] | null;
    try {
      // A cancelled picker saves nothing. If the question was dismissed,
      // report the save below.
      leftOut = await writeProject(false);
      if (!leftOut || !attempt.accept(leftOut)) return;
    } catch (error) {
      const askedAgain = decision.current === pendingProjectFile;
      const reason = attempt.reportFailure(error, 'Failed to save current project:', askedAgain);
      setSaveFailure({ question: pendingProjectFile, reason });
      return;
    } finally {
      attempt.finish();
    }
    // Cancel, Escape or another selection can happen while the write is
    // pending. The file may finish saving, but only this question can load.
    if (decision.current !== pendingProjectFile) {
      const save = activeSave.current;
      if (save?.question === pendingProjectFile && save.leftOut) {
        reportSave(save.leftOut, showNotification);
      }
      return;
    }
    // The copy is not the whole project, so replacing the project is a new
    // choice. The question stays open and says so itself: no toast repeats
    // it (ESCSUITE-696).
    if (leftOut.length > 0) {
      setIncompleteSave({ question: pendingProjectFile, notice: leftOutNotice(leftOut) });
      return;
    }
    decision.current = null;
    showNotification('Project saved', 'success');
    // The save can finish after Cancel or a new Open. Only the original
    // request may dismiss its question and start reading its file.
    if (typeof request !== 'symbol' || opening.current !== request) return;
    setShowProjectLoadDialog(false);
    setPendingProjectFile(null);
    await loadProjectFile(file);
  }, [pendingProjectFile, beginSave, writeProject, loadProjectFile, showNotification]);

  const handleProjectLoadSaveAndLoad = useCallback(async () => {
    if (!pendingProjectFile || decision.current !== pendingProjectFile) return;
    await withSaveLock(saveAndLoad, true);
  }, [pendingProjectFile, saveAndLoad, withSaveLock]);

  const handleProjectLoadDiscardAndLoad = useCallback(async () => {
    if (!pendingProjectFile || decision.current !== pendingProjectFile || isSaving || activeSave.current) return;
    handleProjectLoadCancel();
    await loadProjectFile(pendingProjectFile.file);
  }, [pendingProjectFile, loadProjectFile, handleProjectLoadCancel, isSaving]);

  // Handle new project
  const handleNewProject = useCallback(async () => {
    if (clipCount > 0) {
      if (!(await confirmAction('Start a new project? Unsaved changes will be lost.', 'Start new project'))) {
        return;
      }
    }
    resetProject();
    forgetProjectFile();
    clearHistory();
    // This tab's own slot, and no other tab's (ESCSUITE-274).
    clearSession();
    analytics.projectCreated();
    showNotification('New project created', 'info');
  }, [clipCount, resetProject, clearHistory, showNotification, clearSession, forgetProjectFile]);

  return {
    isSaving,
    isLoading,
    showProjectLoadDialog,
    projectLoadSaveError: saveFailure && saveFailure.question === pendingProjectFile ? saveFailure.reason : null,
    projectLoadIncompleteSave:
      incompleteSave && incompleteSave.question === pendingProjectFile ? incompleteSave.notice : null,
    handleSaveProject,
    handleSaveProjectAs,
    forgetProjectFile: forgetHostProjectFile,
    handleLoadProject,
    handleProjectFile,
    handleNewProject,
    handleProjectLoadCancel,
    handleProjectLoadSaveAndLoad,
    handleProjectLoadDiscardAndLoad,
  };
}
