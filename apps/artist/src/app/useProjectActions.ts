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
// Binds no effects, so its position in `App`'s hook order does not affect the
// effect order; it sits after `useSessionAutosave`, whose `clearSession` it
// takes (ESCSUITE-227, ESCSUITE-274), and before the keyboard-shortcut hook, which takes
// `handleSaveProject` and `handleLoadProject` as parameters.
//
// `clipCount` arrives as a number rather than the clips array: the two
// callbacks that need it only ever read `clips.length`, and it is the
// dependency both of them carried inline.
import { useCallback, useRef, useState } from 'react';
import {
  PROJECT_FILE_TYPE,
  findMissingSources,
  saveProject,
  saveProjectToFile,
  loadProject,
  showOpenProjectDialog,
} from '../core/projectManager';
import { FileWriteError, canPickSaveFile, chooseSaveDestination, fileHandleOf, mayWrite } from '../core/saveFile';
import { ProjectFileError, missingSourcesRefusal } from '../core/projectFileFormat';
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
 * What a save that wrote a new file without some sources' media says
 * (ESCSUITE-497). `leftOut` holds each source's quoted name. It does not say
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
  const projectFileRef = useRef<FileSystemFileHandle | null>(null);

  // Write the project: over the file it came from, to a file picked now, or
  // (in a browser with no picker) as a download. Null when the user cancelled
  // the picker; otherwise the quoted names of the sources a new file left out
  // because their media is no longer stored (ESCSUITE-497), usually none. The
  // picker needs the click's activation, so it is reached before anything is
  // awaited.
  const writeFile = useCallback(async (saveAs: boolean): Promise<string[] | null> => {
    const editor = currentEditorBlock();
    if (!canPickSaveFile()) {
      await saveProject(project, sourceVideos, undefined, editor);
      return [];
    }
    const current = saveAs ? null : projectFileRef.current;
    if (current) {
      // In place, every source or nothing (ESCSUITE-470), checked before the
      // permission prompt (ESCSUITE-497): a save that would refuse asks for
      // nothing. `saveProjectToFile` still refuses a source that went in the
      // meantime.
      const missing = await findMissingSources(project, sourceVideos);
      if (missing.length > 0) throw missingSourcesRefusal(missing);
      if (!(await mayWrite(current))) {
        throw new FileWriteError(
          `Not saved: permission to write to "${current.name}" was not given. Use Save Project As... to choose a file.`
        );
      }
      await saveProjectToFile(current, project, sourceVideos, undefined, editor);
      return [];
    }
    // Save As from a project that has a file suggests another name, so the
    // default answer is a copy rather than the project's own file: replacing
    // it would empty it, and the media only it may hold would be left out
    // (ESCSUITE-497). Known now, so the picker is still reached first.
    const base = project.name || 'project';
    const suggestedName = saveAs && projectFileRef.current ? `${base} copy.veditor` : `${base}.veditor`;
    const destination = await chooseSaveDestination(suggestedName, PROJECT_FILE_TYPE);
    if (destination.kind === 'cancelled') return null;
    if (destination.kind === 'download') {
      await saveProject(project, sourceVideos, undefined, editor);
      return [];
    }
    // A file the picker just made (Chromium empties a chosen file as it is
    // picked), so nothing in it can be lost: a source with no stored bytes is
    // left out, as the download leaves it out, and the save says so.
    const leftOut = await saveProjectToFile(destination.handle, project, sourceVideos, undefined, editor, {
      leaveOutMissing: true,
    });
    projectFileRef.current = destination.handle;
    return leftOut;
  }, [project, sourceVideos]);
  // A dialog may disappear before its write settles. Keep the result on
  // that write, so the original question can still report any omitted media.
  const writeProject = useCallback(async (saveAs: boolean) => {
    const owner = activeSave.current;
    const leftOut = await writeFile(saveAs);
    if (owner?.question && leftOut) owner.leftOut = leftOut;
    return leftOut;
  }, [writeFile]);

  const forgetProjectFile = useCallback(() => {
    projectFileRef.current = null;
  }, []);

  // One save at a time, whichever way it was asked for (the button, the menu,
  // Ctrl+S): a second one would open a second picker, and its `finally` would
  // clear isSaving while the first was still writing. A ref, not the state,
  // so a press in the same tick as the first is refused too.
  const savingRef = useRef(false);
  const save = useCallback(async (saveAs: boolean) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const leftOut = await writeProject(saveAs);
      if (!leftOut) return;
      analytics.projectSaved();
      reportSave(leftOut, showNotification);
      // ESCSUITE-468: ask the browser to keep the library the project's media
      // sits in (only the session's first save or import actually asks).
      void requestStoragePersistence();
    } catch (error) {
      console.error('Save failed:', error);
      showNotification(
        error instanceof ProjectFileError || error instanceof FileWriteError ? error.message : 'Failed to save project',
        'error'
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [writeProject, showNotification]);

  // Two callbacks rather than a flag: both are handed straight to `onClick`,
  // which would pass its event as the flag.
  const handleSaveProject = useCallback(() => withSaveLock(() => save(false)), [save, withSaveLock]);
  const handleSaveProjectAs = useCallback(() => withSaveLock(() => save(true)), [save, withSaveLock]);

  const forgetHostProjectFile = useCallback(() => {
    forgetProjectFile();
    clearActions();
  }, [forgetProjectFile, clearActions]);

  // Load a project file (shared by Ctrl+O and drag-drop paths)
  const loadProjectFile = useCallback(async (file: File) => {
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
      projectFileRef.current = openedFrom;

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
      setIsLoading(false);
    }
  }, [resetProject, setProject, addSourceVideo, clearHistory, showNotification]);

  // Given a project file: ask before replacing work in progress, load it
  // straight away when there is none. Shared by Ctrl+O / the File menu (which
  // picks the file first) and the uploader's drop and pick paths (which are
  // handed one).
  const handleProjectFile = useCallback((file: File) => {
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

  // Handle load project (Ctrl+O / File menu)
  const handleLoadProject = useCallback(async () => {
    const file = await showOpenProjectDialog();
    if (!file) return;

    handleProjectFile(file);
  }, [handleProjectFile]);

  const handleProjectLoadCancel = useCallback(() => {
    decision.current = null;
    setPendingProjectFile(null);
    setShowProjectLoadDialog(false);
  }, []);

  const saveAndLoad = useCallback(async () => {
    const file = pendingProjectFile?.file;
    if (!file) {
      setShowProjectLoadDialog(false);
      return;
    }
    // The dialog and its file stay put until the save settles: a save that
    // fails for any reason did not happen, so the load must not either, and
    // the user has to be able to choose again.
    try {
      // A cancelled picker saves nothing. If the question was dismissed,
      // report the save below. Only a load that goes ahead skips the warning
      // here: the project it was in is being closed.
      if (!(await writeProject(false))) return;
    } catch (error) {
      console.error('Failed to save current project:', error);
      showNotification(
        error instanceof ProjectFileError || error instanceof FileWriteError ? error.message : 'Failed to save project',
        'error'
      );
      return;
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
    decision.current = null;
    showNotification('Project saved', 'success');
    setShowProjectLoadDialog(false);
    setPendingProjectFile(null);
    await loadProjectFile(file);
  }, [pendingProjectFile, writeProject, loadProjectFile, showNotification]);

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
    clearHistory();
    // A new project has no file yet: its first save asks for one.
    projectFileRef.current = null;
    // This tab's own slot, and no other tab's (ESCSUITE-274).
    clearSession();
    analytics.projectCreated();
    showNotification('New project created', 'info');
  }, [clipCount, resetProject, clearHistory, showNotification, clearSession]);

  return {
    isSaving,
    isLoading,
    showProjectLoadDialog,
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
