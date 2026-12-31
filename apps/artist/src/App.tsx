import { useCallback, useEffect, useState } from 'react';
import { StorageWipedNotice } from '@escapesuite/shared/components';
import { useEditorStore } from './store/projectStore';
import { PreviewPlayer } from './components/Preview/PreviewPlayer';
import { PlaybackControls } from './components/Preview/PlaybackControls';
import { VoiceOverControl } from './components/Preview/VoiceOverControl';
import { ExportDialog } from './components/Export/ExportDialog';
import { KeyframePanel } from './components/KeyframePanel';
import { Toolbar } from './components/Toolbar';
import { KeyboardShortcuts } from './components/KeyboardShortcuts';
import { ProjectLoadDialog } from './components/ProjectLoadDialog';
import { SilenceDialog } from './components/SilenceDialog';
import { CaptionCheckDialog } from './components/CaptionCheckDialog';
import { ConfirmDialog } from './components/ConfirmDialog';
import { useConfirmRequest } from './app/confirmAction';
import { parseUrlParams } from './utils/integration';
import { AppHeader } from './app/AppHeader';
import { MediaLibrarySidebar } from './app/MediaLibrarySidebar';
import { InspectorSidebar } from './app/InspectorSidebar';
import { MobileInspectorToggle } from './app/MobileInspectorToggle';
import { TimelineResizeHandle } from './app/TimelineResizeHandle';
import { TimelinePane } from './app/TimelinePane';
import { NotificationToast } from './app/NotificationToast';
import { LoadingOverlay } from './app/LoadingOverlay';
import { SessionRestorePrompt } from './app/SessionRestorePrompt';
import { useThemeLifecycle } from './app/useThemeLifecycle';
import { useNotification } from './app/useNotification';
import { useMarkerNotices } from './app/useMarkerNotices';
import { useProjectActions } from './app/useProjectActions';
import { SESSION_NEWER_NOTICE, useSessionRestore } from './app/useSessionRestore';
import { useSessionAutosave } from './app/useSessionAutosave';
import { useTimelineZoom } from './app/useTimelineZoom';
import { useAppKeyboardShortcuts } from './app/useAppKeyboardShortcuts';
import { useTimelineHeight } from './app/useTimelineHeight';
import { useHostIntegration } from './app/useHostIntegration';
import { useInspectorCollapsed, useMediaLibraryCollapsed } from './app/useInspectorCollapsed';
import { useFrameExport } from './app/useFrameExport';
import { canPickSaveFile } from './core/saveFile';
import type { Project } from './store/types';
import styles from './App.module.css';

function App() {
  const [showExport, setShowExport] = useState(false);
  const [exportTimeRange, setExportTimeRange] = useState<{ start: number; end: number } | undefined>(undefined);
  const [showFileMenu, setShowFileMenu] = useState(false);
  // Starts shut below the 900px breakpoint too, where it opens as an overlay
  // over the preview (ESCSUITE-630).
  const { collapsed: sidebarCollapsed, toggle: toggleSidebar } = useMediaLibraryCollapsed();
  // Starts shut below the 900px breakpoint, where it is a slide-out panel
  // over the editor (ESCSUITE-345).
  const { collapsed: inspectorCollapsed, toggle: toggleInspector } = useInspectorCollapsed();
  const [showShortcuts, setShowShortcuts] = useState(false);
  // The media library's resolution-change confirm, reported up from
  // `ResolutionPicker` through `MediaLibrarySidebar`. It is the one modal whose
  // open flag is not App's own state to begin with; two hops of prop rather than
  // a field in the store's ui slice, which nothing else would read.
  const [resolutionConfirmOpen, setResolutionConfirmOpen] = useState(false);
  // "Transcribe to captions"'s "Replace or add" dialog (ESCSUITE-442), reported by the control.
  const [transcribeDialogOpen, setTranscribeDialogOpen] = useState(false);
  // "Check captions" (ESCSUITE-569), from the timeline's controls or the export dialog.
  const [showCaptionCheck, setShowCaptionCheck] = useState(false);
  // The editor's own confirm (ESCSUITE-448), asked through `confirmAction`.
  const confirmOpen = useConfirmRequest() !== null;

  // URL parameters are read once at startup; later URL changes are ignored.
  const [urlParams] = useState(parseUrlParams);

  const project = useEditorStore((state) => state.project);
  const sourceVideos = useEditorStore((state) => state.sourceVideos);
  const clips = useEditorStore((state) => state.project.timeline.clips);
  const zoom = useEditorStore((state) => state.zoom);
  const selectedClipId = useEditorStore((state) => state.selectedClipId);

  const setProject = useEditorStore((state) => state.setProject);
  const addSourceVideo = useEditorStore((state) => state.addSourceVideo);
  const setZoom = useEditorStore((state) => state.setZoom);
  const resetProject = useEditorStore((state) => state.resetProject);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const canUndo = useEditorStore((state) => state.canUndo);
  const canRedo = useEditorStore((state) => state.canRedo);
  const removeClipFromTimeline = useEditorStore((state) => state.removeClipFromTimeline);
  const rippleDeleteClip = useEditorStore((state) => state.rippleDeleteClip);
  const activeTool = useEditorStore((state) => state.activeTool);
  const duplicateClip = useEditorStore((state) => state.duplicateClip);
  const seekTo = useEditorStore((state) => state.seekTo);
  const setSelectedClipId = useEditorStore((state) => state.setSelectedClipId);
  const clearHistory = useEditorStore((state) => state.clearHistory);
  const keyframePanelOpen = useEditorStore((state) => state.keyframePanelState.isOpen);
  const setKeyframePanelOpen = useEditorStore((state) => state.setKeyframePanelOpen);
  const addTrack = useEditorStore((state) => state.addTrack);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const snapEnabled = useEditorStore((state) => state.snapEnabled);
  const setSnapEnabled = useEditorStore((state) => state.setSnapEnabled);
  const addMarker = useEditorStore((state) => state.addMarker);
  const goToNextMarker = useEditorStore((state) => state.goToNextMarker);
  const goToPreviousMarker = useEditorStore((state) => state.goToPreviousMarker);
  const splitClip = useEditorStore((state) => state.splitClip);
  const selectedClipIds = useEditorStore((state) => state.selectedClipIds);
  const deleteSelectedClips = useEditorStore((state) => state.deleteSelectedClips);
  const copySelectedClips = useEditorStore((state) => state.copySelectedClips);
  const pasteClips = useEditorStore((state) => state.pasteClips);
  const clipboard = useEditorStore((state) => state.clipboard);
  const clearMultiSelection = useEditorStore((state) => state.clearMultiSelection);
  const inPoint = useEditorStore((state) => state.inPoint);
  const outPoint = useEditorStore((state) => state.outPoint);
  const setInPoint = useEditorStore((state) => state.setInPoint);
  const setOutPoint = useEditorStore((state) => state.setOutPoint);
  const clearInOutPoints = useEditorStore((state) => state.clearInOutPoints);
  const cropClipId = useEditorStore((state) => state.cropClipId);
  const zoomRegionClipId = useEditorStore((state) => state.zoomRegionClipId);
  // A boolean, so the review's list changing does not re-render App (ESCSUITE-403).
  const silenceReviewOpen = useEditorStore((state) => state.silenceReview !== null);
  const setCropClipId = useEditorStore((state) => state.setCropClipId);
  const setZoomRegionClipId = useEditorStore((state) => state.setZoomRegionClipId);

  // The hooks below are called in a fixed order, because that order is the
  // order their effects run in — and it is the order the six effects ran in
  // when they were all inline in this file: theme, session check, autosave,
  // keydown, timeline resize, host integration. The picker callback in
  // useProjectActions updates in a layout effect before those passive effects.
  useThemeLifecycle();

  const { notification, showNotification, holdNotifications } = useNotification();

  const {
    sessionRestored,
    showSessionPrompt,
    pendingSession,
    sessionReoffered,
    tabId,
    handleRestoreSession,
    handleDeclineSession,
  } = useSessionRestore({
    suppressRestore: urlParams.suppressRestore,
    tabKey: urlParams.tabKey,
    setProject,
    addSourceVideo,
    seekTo,
    setSelectedClipId,
    setZoom,
    clearHistory,
    showNotification,
  });

  const { clearSession } = useSessionAutosave({
    sessionRestored,
    suppressRestore: urlParams.suppressRestore,
    tabId,
    project,
    sourceVideos,
    selectedClipId,
    zoom,
    showNotification,
  });

  const {
    isSaving,
    isLoading,
    showProjectLoadDialog,
    projectLoadSaveError,
    projectLoadIncompleteSave,
    handleSaveProject,
    handleSaveProjectAs,
    forgetProjectFile,
    handleLoadProject,
    handleProjectFile,
    handleNewProject,
    handleProjectLoadCancel,
    handleProjectLoadSaveAndLoad,
    handleProjectLoadDiscardAndLoad,
  } = useProjectActions({
    project,
    sourceVideos,
    clipCount: clips.length,
    resetProject,
    setProject,
    addSourceVideo,
    clearHistory,
    showNotification,
    clearSession,
  });

  // File > Export Frame... / Copy Frame and Shift+E (ESCSUITE-568).
  const { exportFrame, copyFrame, isExportingFrame } = useFrameExport(showNotification);

  // A host's LOAD_PROJECT replaces the project, so Save must not write it over
  // the file the previous one was opened from (ESCSUITE-470). Both are stable,
  // so the host listener installed once on mount calls the live pair.
  const setHostProject = useCallback(
    (hostProject: Project) => {
      forgetProjectFile();
      setProject(hostProject);
    },
    [forgetProjectFile, setProject]
  );

  const { handleZoomIn, handleZoomOut } = useTimelineZoom({ zoom, setZoom });

  // A modal is on screen, so the editor behind it takes no key — not Space,
  // not Delete, not Ctrl+Z. Both of the app's window listeners read this: the
  // shortcut cascade below and the transport's own, in PlaybackControls.
  //
  // The loading overlay counts too (ESCSUITE-718). The user has already given
  // up the outgoing project, or saved it, so an edit made while the next one is
  // read would vanish when the load finishes.
  const modalOpen =
    showExport ||
    showShortcuts ||
    showSessionPrompt ||
    showProjectLoadDialog ||
    resolutionConfirmOpen ||
    silenceReviewOpen ||
    transcribeDialogOpen ||
    showCaptionCheck ||
    confirmOpen ||
    isLoading;

  // A toast paints below a dialog (ESCSUITE-675); one raised while a dialog is
  // open waits, and gets its three seconds once the dialog closes.
  useEffect(() => holdNotifications(modalOpen), [holdNotifications, modalOpen]);

  useAppKeyboardShortcuts({
    canUndo,
    canRedo,
    undo,
    redo,
    selectedClipId,
    removeClipFromTimeline,
    rippleDeleteClip,
    activeTool,
    duplicateClip,
    handleSaveProject,
    handleLoadProject,
    handleExportFrame: exportFrame,
    clips,
    handleZoomIn,
    handleZoomOut,
    showNotification,
    modalOpen,
    keyframePanelOpen,
    setKeyframePanelOpen,
    setSelectedClipId,
    setActiveTool,
    snapEnabled,
    setSnapEnabled,
    addMarker,
    goToNextMarker,
    goToPreviousMarker,
    showShortcuts,
    setShowShortcuts,
    setShowExport,
    splitClip,
    selectedClipIds,
    deleteSelectedClips,
    copySelectedClips,
    pasteClips,
    clipboard,
    clearMultiSelection,
    setInPoint,
    setOutPoint,
    clearInOutPoints,
    inPoint,
    outPoint,
    cropClipId,
    setCropClipId,
    zoomRegionClipId,
    setZoomRegionClipId,
  });

  const { timelineHeight, isResizing, handleResizeStart, handleResizeDoubleClick } = useTimelineHeight({
    showNotification,
  });

  // The handoff holds its take back until the restore question is answered.
  // `sessionRestored` is that question, not `showSessionPrompt`: the prompt is
  // still false for the first moments of a load, while `listSessionStates()` is
  // in flight, and a take placed in that window is discarded by the "Restore"
  // that follows it. Both are this component's own state, so App gains no new
  // store subscription either way (App.rerender.test.tsx). The sample offer in
  // the media library waits on the same flag (ESCSUITE-618).
  useHostIntegration({
    urlParams,
    addSourceVideo,
    setProject: setHostProject,
    showNotification,
    sessionDecisionPending: !sessionRestored,
  });

  // "Marker deleted" and "is back" (ESCSUITE-732). It only subscribes to the
  // store, so its place in the order does not matter.
  useMarkerNotices(showNotification);

  return (
    <div className={styles.app}>
      {/* Header */}
      <AppHeader
        projectName={project.name}
        onRenameProject={(name) => setProject({ ...project, name, modified: Date.now() })}
        fileMenuOpen={showFileMenu}
        onToggleFileMenu={() => setShowFileMenu(!showFileMenu)}
        onCloseFileMenu={() => setShowFileMenu(false)}
        onNewProject={handleNewProject}
        onLoadProject={handleLoadProject}
        onSaveProject={handleSaveProject}
        onSaveProjectAs={canPickSaveFile() ? handleSaveProjectAs : undefined}
        onExport={() => setShowExport(true)}
        onExportFrame={exportFrame}
        onCopyFrame={copyFrame}
        isExportingFrame={isExportingFrame}
        isLoading={isLoading}
        isSaving={isSaving}
        canExport={clips.length > 0}
      />

      <StorageWipedNotice />

      {/* Toolbar */}
      <Toolbar onShowShortcuts={() => setShowShortcuts(true)} onNotify={showNotification} />

      {/* Main content */}
      <main className={styles.main}>
        {/* Left sidebar - Video library */}
        <MediaLibrarySidebar
          collapsed={sidebarCollapsed}
          onToggle={toggleSidebar}
          onConfirmOpenChange={setResolutionConfirmOpen}
          onProjectFile={handleProjectFile}
          showNotification={showNotification}
          clearSession={clearSession}
          sessionDecisionPending={!sessionRestored}
        />

        {/* Center - Preview */}
        <section className={styles.previewSection}>
          <PreviewPlayer />
          <PlaybackControls modalOpen={modalOpen} />
          <VoiceOverControl />
        </section>

        {/* Right sidebar - Clip Inspector */}
        <InspectorSidebar
          collapsed={inspectorCollapsed}
          onToggle={toggleInspector}
          showNotification={showNotification}
        />

        {/* Mobile inspector toggle button */}
        <MobileInspectorToggle
          collapsed={inspectorCollapsed}
          onToggle={toggleInspector}
        />
      </main>

      {/* Resize handle */}
      <TimelineResizeHandle
        isResizing={isResizing}
        onMouseDown={handleResizeStart}
        onDoubleClick={handleResizeDoubleClick}
      />

      {/* Timeline */}
      <TimelinePane
        height={timelineHeight}
        zoom={zoom}
        onAddTrack={addTrack}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onExportSection={(timeRange) => { setExportTimeRange(timeRange); setShowExport(true); }}
        showNotification={showNotification}
        onTranscribeDialogOpenChange={setTranscribeDialogOpen}
        onCheckCaptions={() => setShowCaptionCheck(true)}
      />

      {/* Export dialog */}
      <ExportDialog isOpen={showExport} onClose={() => { setShowExport(false); setExportTimeRange(undefined); }} timeRange={exportTimeRange} onCheckCaptions={() => setShowCaptionCheck(true)} />

      {/* "Remove silences" review, opened from the inspector (ESCSUITE-403) */}
      {silenceReviewOpen && <SilenceDialog onRemoved={(message) => showNotification(message, 'success')} />}

      {/* "Check captions" (ESCSUITE-569) */}
      {showCaptionCheck && <CaptionCheckDialog onClose={() => setShowCaptionCheck(false)} />}

      {/* Delete, Remove and New Project ask here, not in confirm() (ESCSUITE-448) */}
      <ConfirmDialog />

      {/* Keyframe panel */}
      <KeyframePanel />

      {/* Notification */}
      {notification && <NotificationToast notification={notification} />}

      {/* Loading overlay */}
      {isLoading && <LoadingOverlay />}

      {/* Session restore prompt. Keyed on the save it offers: a Restore that
          finds the slot saved again since rebuilds the prompt from the newer
          save (ESCSUITE-289), and that is a new question — mounted afresh, so
          the click that answered the old one does not leave both buttons
          disabled. */}
      {showSessionPrompt && pendingSession && (
        <SessionRestorePrompt
          key={pendingSession.timestamp}
          session={pendingSession}
          notice={sessionReoffered ? SESSION_NEWER_NOTICE : undefined}
          onRestore={handleRestoreSession}
          onDecline={handleDeclineSession}
        />
      )}

      {/* Keyboard shortcuts panel */}
      <KeyboardShortcuts isOpen={showShortcuts} onClose={() => setShowShortcuts(false)} />

      {/* Project load safety dialog */}
      <ProjectLoadDialog
        isOpen={showProjectLoadDialog}
        isSaving={isSaving}
        saveError={projectLoadSaveError}
        incompleteSave={projectLoadIncompleteSave}
        onCancel={handleProjectLoadCancel}
        onSaveAndLoad={handleProjectLoadSaveAndLoad}
        onDiscardAndLoad={handleProjectLoadDiscardAndLoad}
      />
    </div>
  );
}

export default App;
