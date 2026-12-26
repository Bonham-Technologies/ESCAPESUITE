import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { StorageWipedNotice } from '@escapesuite/shared/components';
import styles from './App.module.css';
import { useRecorderStore } from './store/recorderStore';
import { useThemeLifecycle } from './hooks/useThemeLifecycle';
import { useCapabilityBootstrap } from './hooks/useCapabilityBootstrap';
import { useMediaStreams } from './hooks/useMediaStreams';
import { useRecordingSave } from './hooks/useRecordingSave';
import { useRecordingController } from './hooks/useRecordingController';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useRecordingLibrary } from './hooks/useRecordingLibrary';
import { useFloatingControlsWindow } from './hooks/useFloatingControlsWindow';
import { hasSpeakerNotes } from './core/speakerNotes';
import { useTakeRecovery } from './hooks/useTakeRecovery';
import { recordBlockedReason } from './utils/recordReadiness';
import { AppHeader } from './components/AppHeader/AppHeader';
import type { RecordingSource } from './components/SourceToggles/SourceToggles';
import { SourceTogglesPanel } from './components/SourceToggles/SourceTogglesPanel';
import { WebcamOverlaySettingsPanel } from './components/WebcamOverlaySettings/WebcamOverlaySettingsPanel';
import { RecordingsListPanel } from './components/RecordingsList/RecordingsListPanel';
import { RecordingFolderSetting } from './components/RecordingFolderSetting/RecordingFolderSetting';
import { SpeakerNotes } from './components/SpeakerNotes/SpeakerNotes';
import { ConfirmDialog } from './components/ConfirmDialog/ConfirmDialog';
import { useConfirmRequest } from './utils/confirmAction';
import { RecordingPreview } from './components/RecordingPreview/RecordingPreview';
import { RegionSetting } from './components/CaptureRegion/RegionSetting';
import { RecorderControls } from './components/RecorderControls/RecorderControls';
import { FloatingControls } from './components/RecorderControls/FloatingControls';
import { PlaybackDialog } from './components/PlaybackDialog/PlaybackDialog';
import { HelpDialog } from './components/HelpDialog/HelpDialog';
import { RecoverTakeDialog } from './components/RecoverTakeDialog/RecoverTakeDialog';

/** Whether the Float controls window, as it opens, has speaker notes to show. */
function floatWithNotes(): boolean {
  return hasSpeakerNotes(useRecorderStore.getState().speakerNotes);
}

function App() {
  // One selector per field, not a whole-store `useRecorderStore()`: a
  // subscription with no selector re-renders App — and with it every component
  // below and every hook it calls — on *every* store write, including the ~12
  // audio levels a second a running take pushes. The fields only the Sources
  // panel draws (`detailedCapabilities`, `audioLevels`, `systemAudioShared`)
  // are deliberately absent, and so is `mp4Support`: `SourceTogglesPanel` and
  // `RecordingsListPanel` subscribe to those themselves, so a level push
  // redraws the meters and nothing else. The two fields that tick on their own
  // — `currentDuration`, once a second for the whole take, and `countdownValue`
  // — are absent for the same reason: `RecordingDurationReadout` and
  // `CountdownOverlay` subscribe to them where the numbers are drawn.
  // `App.rerender.test.tsx` counts all of it.
  //
  // The actions are selected the same way and cost nothing: zustand creates
  // them once, and `set` only ever merges state over them, so each is a stable
  // reference and no hook's dependency array changes identity because of this.
  const state = useRecorderStore((s) => s.state);
  const config = useRecorderStore((s) => s.config);
  const capabilities = useRecorderStore((s) => s.capabilities);
  const capabilitiesReady = useRecorderStore((s) => s.capabilitiesReady);
  const recordings = useRecorderStore((s) => s.recordings);
  const notice = useRecorderStore((s) => s.notice);
  const hasStorageSpace = useRecorderStore((s) => s.hasStorageSpace);
  const hasSeparateTracksSpace = useRecorderStore((s) => s.hasSeparateTracksSpace);
  const setConfig = useRecorderStore((s) => s.setConfig);
  const setCapabilities = useRecorderStore((s) => s.setCapabilities);
  const setDetailedCapabilities = useRecorderStore((s) => s.setDetailedCapabilities);
  const setCapabilitiesReady = useRecorderStore((s) => s.setCapabilitiesReady);
  const setMp4Support = useRecorderStore((s) => s.setMp4Support);
  const setNotice = useRecorderStore((s) => s.setNotice);
  const setSystemAudioShared = useRecorderStore((s) => s.setSystemAudioShared);
  const setState = useRecorderStore((s) => s.setState);
  const setCountdown = useRecorderStore((s) => s.setCountdown);
  const setCurrentDuration = useRecorderStore((s) => s.setCurrentDuration);
  const setAudioLevels = useRecorderStore((s) => s.setAudioLevels);
  const setStreams = useRecorderStore((s) => s.setStreams);
  const addRecording = useRecorderStore((s) => s.addRecording);
  const removeRecording = useRecorderStore((s) => s.removeRecording);
  const loadRecordings = useRecorderStore((s) => s.loadRecordings);
  const refreshStorageSpace = useRecorderStore((s) => s.refreshStorageSpace);

  // The two refs the take and the save share. They are created here, once, and
  // handed to both hooks: useRecordingSave is called before the controller
  // that writes them, and a ref recreated in either hook would leave the save
  // reading a recorder type and a thumbnail nobody wrote.
  const recorderTypeRef = useRef<'webcodecs' | 'mediarecorder'>('mediarecorder');
  const capturedThumbnailRef = useRef<Blob | null>(null);
  const [showHelpModal, setShowHelpModal] = useState(false);
  // The question the confirm dialog is asking, or null (ESCSUITE-483).
  const confirmRequest = useConfirmRequest();

  // The hooks are called in the order their effects ran in when they were
  // inline, because that order is the behaviour: theme, capability bootstrap,
  // the preview attach and the stopAllStreams mirror, then the unmount
  // teardown that reaches stopAllStreams through that mirror, then the
  // keyboard listener. useRecordingLibrary binds only its own unmount
  // cleanup, so where it sits among the others is free — it is called just before the shortcuts because
  // they need its playbackUrl.
  useThemeLifecycle();
  useCapabilityBootstrap({
    setCapabilities,
    setDetailedCapabilities,
    setCapabilitiesReady,
    setMp4Support,
    setNotice,
    loadRecordings,
    refreshStorageSpace,
  });

  const {
    previewStream,
    setPreviewStream,
    isPiPActive,
    setIsPiPActive,
    compositorRef,
    micStreamRef,
    previewRef,
    canvasPreviewRef,
    stopAllStreams,
    stopAllStreamsRef,
    acquireStreams,
  } = useMediaStreams({ config, capabilities, setStreams });

  // No `config`: every field the save path needs travels on the take itself
  // (`CapturedTake`, resolved by the controller at start), never read live —
  // see `apps/craft/CLAUDE.md`'s `useRecordingSave` row (ESCSUITE-104).
  const saveRecording = useRecordingSave({
    recorderTypeRef,
    capturedThumbnailRef,
    setState,
    addRecording,
    setNotice,
  });

  // Why the Record button (and the R shortcut with it) cannot start a take.
  // Computed here because it is a fact about the store, not about the bar.
  const blockedReason = recordBlockedReason(
    capabilitiesReady,
    config,
    capabilities,
    hasStorageSpace,
    hasSeparateTracksSpace
  );

  const {
    cancelCountdown,
    handleCancelRecording,
    handlePauseRecording,
    handleResumeRecording,
    handleStopRecording,
    handleStartRecording,
    confirmRegion,
    handleMark,
  } = useRecordingController({
    config,
    setState,
    setCountdown,
    setCurrentDuration,
    setAudioLevels,
    setStreams,
    acquireStreams,
    stopAllStreams,
    stopAllStreamsRef,
    compositorRef,
    micStreamRef,
    previewRef,
    setPreviewStream,
    setIsPiPActive,
    recorderTypeRef,
    capturedThumbnailRef,
    saveRecording,
    setNotice,
    setSystemAudioShared,
    refreshStorageSpace,
  });

  const {
    playbackUrl,
    playbackName,
    playbackDuration,
    playbackMediaType,
    handleDeleteRecording,
    handleSendToEditor,
    handlePlayRecording,
    handleClosePlayback,
    handleDownload,
  } = useRecordingLibrary({ recordings, removeRecording, refreshStorageSpace, setNotice });

  // A take whose page died before Stop, kept on the device as it recorded,
  // offered back while the app is idle (ESCSUITE-466). Its effects scan the
  // device and listen for a take this tab leaves behind; neither touches
  // anything the hooks above own.
  const { pendingTake, recover, discard, dismiss } = useTakeRecovery({
    state,
    saveRecording,
    setState,
    setNotice,
    refreshStorageSpace,
  });
  // The prompt waits behind the other two dialogs rather than stacking on them.
  const showRecoverPrompt = pendingTake !== null && !showHelpModal && playbackUrl === null && confirmRequest === null;

  // The "Float controls" Picture-in-Picture window (ESCSUITE-400). It registers
  // its own effects (theme mirroring, closing the window on unmount), which
  // touch nothing the hooks above own; it is called here because the
  // shortcuts below bind on its window as well as the page's. Whether it shows
  // the speaker notes (ESCSUITE-533) is read from the store as it opens, not
  // subscribed to, so typing a note does not redraw App.
  const { supported: canFloat, floatingWindow, notesShown, toggle: toggleFloatingControls } =
    useFloatingControlsWindow({ withNotes: floatWithNotes });

  useKeyboardShortcuts({
    state,
    canRecord: blockedReason === null,
    // Any dialog makes the app behind it deaf to R / P / S / Escape — the
    // delete confirmation included (ESCSUITE-483), which can be up mid-take.
    // useRecordingLibrary owns playbackUrl, which is why it is called above
    // rather than last; it registers no effect, so the effect order the
    // comment above describes is unchanged.
    modalOpen: showHelpModal || playbackUrl !== null || confirmRequest !== null || showRecoverPrompt,
    handleStartRecording,
    handlePauseRecording,
    handleResumeRecording,
    handleStopRecording,
    cancelCountdown,
    handleCancelRecording,
    handleMark,
    floatingWindow,
  });

  // Toggle source
  const toggleSource = (source: RecordingSource) => {
    switch (source) {
      case 'screen':
        setConfig({ screenEnabled: !config.screenEnabled });
        break;
      case 'webcam':
        setConfig({ webcamEnabled: !config.webcamEnabled });
        break;
      case 'microphone':
        setConfig({ microphoneEnabled: !config.microphoneEnabled });
        break;
      case 'systemAudio':
        setConfig({ systemAudioEnabled: !config.systemAudioEnabled });
        break;
    }
  };

  const isRecordingActive = state === 'recording' || state === 'paused' || state === 'countdown';
  // The sidebar's own lock, wider than the button's: `isRecordingActive` also
  // decides the transport bar's stop/cancel arm and label (ESCSUITE-106), and
  // neither 'preparing' nor 'saving' is a state that button may claim to be
  // able to stop or cancel — there is either no recorder yet or the take is
  // already gone, with only the write to storage left. The Sources panel and
  // the overlay settings have no such claim to protect: both feed a take
  // whose settings are captured (`CapturedTake`, ESCSUITE-104) after
  // `acquireStreams()` resolves, mid-'preparing', so a toggle flipped before
  // that snapshot is taken would otherwise look live for a take it will never
  // describe. They stay disabled for as long as the take is live — from the
  // moment it starts preparing until the write to storage is done — not just
  // while it is actively recording.
  const sidebarLocked = isRecordingActive || state === 'preparing' || state === 'saving';

  // The transport bar's props, shared by the page's bar and the floating one so
  // both are wired to the same controller actions.
  const transport = {
    state,
    isRecordingActive,
    onPause: handlePauseRecording,
    onResume: handleResumeRecording,
    onStart: handleStartRecording,
    onStop: handleStopRecording,
    onMark: handleMark,
    onCancel: state === 'countdown' ? cancelCountdown : handleCancelRecording,
    blockedReason,
  };

  return (
    <div className={styles.app}>
      {/* Header */}
      <AppHeader state={state} notice={notice} onOpenHelp={() => setShowHelpModal(true)} />

      <StorageWipedNotice />

      {/* Main content */}
      <main className={styles.main}>
        {/* Sidebar */}
        <aside className={styles.sidebar}>
          {/* Sources */}
          <SourceTogglesPanel
            disabled={sidebarLocked}
            showMeters={isRecordingActive}
            onToggleSource={toggleSource}
          />

          {/* Record only a region of the screen (ESCSUITE-566) */}
          <RegionSetting disabled={sidebarLocked} />

          {/* Webcam overlay settings — the panel owns the separate-tracks gate,
              so App gains no selector for it. */}
          {config.screenEnabled && config.webcamEnabled && (
            <WebcamOverlaySettingsPanel
              config={config}
              disabled={sidebarLocked}
              onChange={setConfig}
            />
          )}

          {/* Speaker notes (ESCSUITE-533) — the section subscribes to the
              notes itself, so a keystroke does not redraw App. */}
          <SpeakerNotes
            variant="page"
            canFloat={canFloat}
            floatState={floatingWindow === null ? 'closed' : notesShown ? 'notes' : 'controls-only'}
          />

          {/* Recordings list — the panel owns the MP4 conversion state, so a
              progress report redraws the library and not this whole tree. */}
          <RecordingsListPanel
            recordings={recordings}
            onPlay={handlePlayRecording}
            onDownload={handleDownload}
            onSendToEditor={handleSendToEditor}
            onDelete={handleDeleteRecording}
          />

          {/* ESCSUITE-530: drawn only where the browser has a directory picker. */}
          <RecordingFolderSetting />
        </aside>

        {/* Content area */}
        <div className={styles.content}>
          {/* Preview */}
          <RecordingPreview
            isPiPActive={isPiPActive}
            previewStream={previewStream}
            state={state}
            previewRef={previewRef}
            canvasPreviewRef={canvasPreviewRef}
            onConfirmRegion={confirmRegion}
            onCancelRegion={handleCancelRecording}
          />

          {/* Controls bar and keyboard shortcuts hint */}
          <RecorderControls
            {...transport}
            onToggleFloat={canFloat ? toggleFloatingControls : undefined}
            floating={floatingWindow !== null}
          />
        </div>
      </main>

      {/* Playback Modal */}
      {playbackUrl && (
        <PlaybackDialog
          url={playbackUrl}
          name={playbackName}
          duration={playbackDuration}
          mediaType={playbackMediaType}
          onClose={handleClosePlayback}
        />
      )}

      {/* An unfinished take from a page that died (ESCSUITE-466) */}
      {showRecoverPrompt && (
        <RecoverTakeDialog
          startedAt={pendingTake.journal.startedAt}
          size={pendingTake.size}
          onRecover={() => void recover()}
          onDiscard={() => void discard()}
          onClose={dismiss}
        />
      )}

      {/* Help Modal */}
      {showHelpModal && <HelpDialog onClose={() => setShowHelpModal(false)} />}

      {/* Confirm dialog — what the library asks before deleting a take. Always
          mounted; it draws nothing while no question is up (see its doc). */}
      <ConfirmDialog />

      {/* The "Float controls" window's contents, drawn into its own document */}
      {floatingWindow && createPortal(<FloatingControls {...transport} showNotes={notesShown} />, floatingWindow.document.body)}
    </div>
  );
}

export default App;
