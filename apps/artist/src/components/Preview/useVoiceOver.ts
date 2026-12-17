// "Record voice-over" (ESCSUITE-515): a microphone recording made while the
// preview plays, placed on the timeline where the playhead stood.
//
// Press → the microphone opens (the level meter runs from here) → a 3-2-1
// countdown → recording starts at the playhead and the preview plays from it,
// silent unless the user chose to hear the timeline → Stop. The recording is
// then imported exactly as a dropped audio file is (`processMediaFile`: stored
// in this browser's library with its waveform, so it survives a reload), and
// placed with one `addClipToTimeline` at the start position: one undo step
// takes the clip off. As with every import, the recording itself stays in the
// media library (adding media records no undo step, ESCSUITE-244).
//
// Nothing here sends anything anywhere: the microphone is read by a local
// `MediaRecorder` and an `AnalyserNode`, and the bytes go to IndexedDB.
//
// While recording and while the take is being written, closing or reloading
// the tab asks first (ESCSUITE-634): leaving would discard the take.
import { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { isEmbedded } from '@escapesuite/shared/config';
import { namedCaptureDevices, type CaptureDevice } from '@escapesuite/shared/media';
import { requestStoragePersistence } from '@escapesuite/shared/storage';
import { useEditorStore } from '../../store/projectStore';
import { processMediaFile } from '../../core/videoProcessor';
import {
  isQuotaExceeded,
  isStorageUnavailable,
  logStorageFailure,
  STORAGE_BLOCKED_MESSAGE,
  STORAGE_QUOTA_MESSAGE,
} from '../../core/storageErrors';
import {
  MICROPHONE_BLOCKED_BY_PAGE,
  MICROPHONE_BLOCKED_EMBEDDED,
  MICROPHONE_UNSUPPORTED,
  NOTHING_RECORDED,
  VOICE_OVER_PROJECT_CHANGED,
  VOICE_OVER_COUNTDOWN_SECONDS,
  VOICE_OVER_NOT_SAVED,
  microphoneLevel,
  microphonePolicyBlocks,
  openMicrophone,
  readVoiceOverDevice,
  recorderMimeType,
  storeVoiceOverDevice,
  voiceOverName,
  voiceOverRefusal,
} from '../../core/voiceOver';

export type VoiceOverPhase = 'idle' | 'opening' | 'countdown' | 'recording' | 'saving';

export interface VoiceOver {
  phase: VoiceOverPhase;
  /** The countdown's current number, 3 to 1, while `phase` is `countdown`. */
  countdown: number;
  /** The microphone's level, 0–1, while it is open. */
  level: number;
  /** Whole seconds recorded so far. */
  elapsed: number;
  /** Why the last try did not record, or why it cannot; null when there is nothing to say. */
  reason: string | null;
  /** True when the page's policy refuses the microphone outright: the control is disabled. */
  blocked: boolean;
  /** The microphones the browser names (none before permission). */
  devices: CaptureDevice[];
  /** The chosen microphone, or null for the default. */
  deviceId: string | null;
  chooseDevice: (deviceId: string | null) => void;
  /** Silence the timeline while recording. On by default. */
  muteTimeline: boolean;
  setMuteTimeline: (mute: boolean) => void;
  start: () => Promise<void>;
  /** Stop and keep a recording; before recording starts, cancel. */
  stop: () => void;
}

/** Everything one try holds, released in one place. */
interface Session {
  stream: MediaStream;
  context: AudioContext | null;
  analyser: AnalyserNode | null;
  frame: number | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  mimeType: string;
  startPosition: number;
  startedAt: number;
  /** The store's `loopSuspended` before recording, put back after. */
  loopWasSuspended: boolean;
  /** The project the recording is for: its clip goes on no other. */
  projectId: string;
  /** Set once the preview has its sound and loop back, so that happens once. */
  restored: boolean;
  /**
   * Ends the store watch: during the countdown it keeps the preview paused,
   * while recording it watches for another project.
   */
  unwatch: (() => void) | null;
}

function askBeforeLeaving(event: BeforeUnloadEvent): void {
  event.preventDefault();
  // Chromium before 119 asks only when this is set as well.
  event.returnValue = '';
}

/**
 * While `active`, closing or reloading the tab asks first; the browser words
 * the prompt. Removed as soon as `active` turns false, and on unmount.
 */
function useLeaveGuard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    window.addEventListener('beforeunload', askBeforeLeaving);
    return () => window.removeEventListener('beforeunload', askBeforeLeaving);
  }, [active]);
}

/** Pause the preview if it plays. */
function pausePreview(): void {
  const store = useEditorStore.getState();
  if (store.isPlaying) store.setIsPlaying(false);
}

/** Why the control cannot be used at all on this page, or null. */
function policyReason(): string | null {
  if (!microphonePolicyBlocks(document)) return null;
  return isEmbedded() ? MICROPHONE_BLOCKED_EMBEDDED : MICROPHONE_BLOCKED_BY_PAGE;
}

function saveFailure(error: unknown): string {
  if (isStorageUnavailable(error)) return `${STORAGE_BLOCKED_MESSAGE} The voice-over could not be saved.`;
  if (isQuotaExceeded(error)) return STORAGE_QUOTA_MESSAGE;
  return VOICE_OVER_NOT_SAVED;
}

export function useVoiceOver(): VoiceOver {
  const [blockedReason] = useState(policyReason);
  const [phase, setPhaseState] = useState<VoiceOverPhase>('idle');
  const [countdown, setCountdown] = useState(0);
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [reason, setReason] = useState<string | null>(blockedReason);
  const [devices, setDevices] = useState<CaptureDevice[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(readVoiceOverDevice);
  const [muteTimeline, setMuteState] = useState(true);

  // A take in progress, or finished and still being written, is lost on leaving.
  useLeaveGuard(phase === 'recording' || phase === 'saving');

  const phaseRef = useRef<VoiceOverPhase>('idle');
  const sessionRef = useRef<Session | null>(null);
  // Bumped by a cancel and by unmount, so a microphone that opens after either
  // is closed again rather than kept.
  const attemptRef = useRef(0);
  const muteRef = useRef(true);

  const setPhase = useCallback((next: VoiceOverPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const refreshDevices = useCallback(async () => {
    const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
    if (typeof mediaDevices?.enumerateDevices !== 'function') return;
    try {
      setDevices(namedCaptureDevices(await mediaDevices.enumerateDevices(), 'audioinput'));
    } catch {
      // The list stays as it was; "Default" always works.
    }
  }, []);

  useEffect(() => {
    void refreshDevices();
    const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
    if (typeof mediaDevices?.addEventListener !== 'function') return;
    const onChange = () => void refreshDevices();
    mediaDevices.addEventListener('devicechange', onChange);
    return () => mediaDevices.removeEventListener('devicechange', onChange);
  }, [refreshDevices]);

  /** Close the microphone, the meter and the timers. */
  const release = useCallback((session: Session) => {
    if (session.frame !== null) cancelAnimationFrame(session.frame);
    clearTimeout(session.timer);
    session.frame = null;
    session.timer = undefined;
    session.unwatch?.();
    session.unwatch = null;
    session.stream.getTracks().forEach((track) => track.stop());
    void session.context?.close().catch(() => {});
    session.context = null;
    sessionRef.current = null;
    setLevel(0);
  }, []);

  /**
   * Give the preview its sound and its loop back, and stop it if it still
   * plays. Once per recording, whichever way it ends: Stop, leaving, or the
   * recorder stopping on its own (the microphone unplugged).
   */
  const restorePlayback = useCallback((session: Session) => {
    if (session.restored) return;
    session.restored = true;
    const store = useEditorStore.getState();
    if (store.isPlaying) store.setIsPlaying(false);
    store.setPreviewMuted(false);
    store.setLoopSuspended(session.loopWasSuspended);
  }, []);

  const finish = useCallback(
    async (session: Session) => {
      // Also when the recorder stopped on its own: the row reads "Saving".
      setPhase('saving');
      restorePlayback(session);
      release(session);
      const type = session.mimeType.split(';')[0];
      const blob = new Blob(session.chunks, { type });
      if (blob.size === 0) {
        setReason(NOTHING_RECORDED);
        setPhase('idle');
        return;
      }
      const name = voiceOverName(useEditorStore.getState().sourceVideos, type);
      try {
        const metadata = await processMediaFile(new File([blob], name, { type }));
        const store = useEditorStore.getState();
        store.addSourceVideo(metadata);
        void requestStoragePersistence();
        if (store.project.id !== session.projectId) {
          // Another project was opened or started while recording: the
          // recording is kept in the library, but its position meant the
          // other project's timeline.
          setReason(VOICE_OVER_PROJECT_CHANGED);
          setPhase('idle');
          return;
        }
        store.addClipToTimeline(
          {
            id: uuidv4(),
            sourceVideoId: metadata.id,
            name: metadata.name,
            startTime: 0,
            endTime: metadata.duration,
            duration: metadata.duration,
          },
          undefined,
          session.startPosition
        );
      } catch (error) {
        logStorageFailure('Failed to save the voice-over:', error);
        setReason(saveFailure(error));
      }
      setPhase('idle');
    },
    [release, restorePlayback, setPhase]
  );

  /** Stop a running recording and keep it. */
  const stopRecording = useCallback(
    (session: Session) => {
      setPhase('saving');
      clearTimeout(session.timer);
      session.timer = undefined;
      session.unwatch?.();
      session.unwatch = null;
      restorePlayback(session);
      session.recorder!.stop();
    },
    [restorePlayback, setPhase]
  );

  const begin = useCallback(
    (session: Session) => {
      session.timer = undefined;
      // The countdown's watch kept the preview paused; it is still paused
      // here, so the play below starts a fresh run that reads the mute.
      session.unwatch?.();
      session.unwatch = null;
      pausePreview();
      const store = useEditorStore.getState();
      const isTypeSupported = (type: string) =>
        typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type);
      const asked = recorderMimeType(isTypeSupported);
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(session.stream, asked ? { mimeType: asked } : undefined);
      } catch {
        release(session);
        setReason(MICROPHONE_UNSUPPORTED);
        setPhase('idle');
        return;
      }
      session.recorder = recorder;
      session.mimeType = recorder.mimeType || asked || 'audio/webm';
      session.startPosition = store.currentTime;
      session.loopWasSuspended = store.loopSuspended;
      session.projectId = store.project.id;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) session.chunks.push(event.data);
      };
      recorder.onstop = () => void finish(session);
      try {
        recorder.start(1000);
      } catch (error) {
        // The microphone went away during the countdown, for one.
        recorder.onstop = null;
        release(session);
        setReason(voiceOverRefusal(error, isEmbedded()));
        setPhase('idle');
        return;
      }

      // Silence first, then play: the preview gives each element its sound
      // when playback starts, reading this flag.
      if (muteRef.current) store.setPreviewMuted(true);
      store.setLoopSuspended(true);
      session.startedAt = performance.now();
      setElapsed(0);
      setPhase('recording');
      const { clips, duration } = store.project.timeline;
      if (clips.length > 0 && store.currentTime < duration) store.setIsPlaying(true);
      // The user's pause or seek ends the recording as Stop does (ESCSUITE-600):
      // what is said after it would no longer line up with the picture. So
      // does a project opened or started mid-recording.
      const seekSequence = useEditorStore.getState().seekSequence;
      session.unwatch = useEditorStore.subscribe((state, previous) => {
        if (phaseRef.current !== 'recording') return;
        // Every seek counts itself (`seekTo`, the marker jumps, a project
        // reset; ESCSUITE-287); the render loop's own position writes do not.
        if (state.project.id !== session.projectId || state.seekSequence !== seekSequence) {
          stopRecording(session);
          return;
        }
        if (previous.isPlaying && !state.isPlaying) {
          // A pause: the user's, or the preview's own stop at the end of the
          // timeline, which writes `isPlaying: false` and then the end time in
          // the same task. Decide once that task's writes have landed.
          // Leaving mid-recording also pauses (its cleanup stops the recorder
          // itself and drops the session), so check this session still runs.
          queueMicrotask(() => {
            if (sessionRef.current !== session || phaseRef.current !== 'recording') return;
            const now = useEditorStore.getState();
            if (now.currentTime >= now.project.timeline.duration) return;
            stopRecording(session);
          });
        }
      });

      const tick = () => {
        setElapsed(Math.floor((performance.now() - session.startedAt) / 1000));
        session.timer = setTimeout(tick, 250);
      };
      session.timer = setTimeout(tick, 250);
    },
    [finish, release, setPhase, stopRecording]
  );

  const runCountdown = useCallback(
    (session: Session) => {
      const step = (value: number) => {
        setCountdown(value);
        session.timer = setTimeout(() => {
          if (value > 1) step(value - 1);
          else begin(session);
        }, 1000);
      };
      step(VOICE_OVER_COUNTDOWN_SECONDS);
    },
    [begin]
  );

  const start = useCallback(async () => {
    if (phaseRef.current !== 'idle' || blockedReason) return;
    setReason(null);
    const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
    if (typeof mediaDevices?.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') {
      setReason(MICROPHONE_UNSUPPORTED);
      return;
    }
    const attempt = ++attemptRef.current;
    // Nothing plays from the press to the start of recording: the preview
    // gives its media their sound only as a run starts, so a run already
    // going would not be silenced, and the start position must be the
    // playhead the countdown ends on.
    pausePreview();
    setPhase('opening');
    let stream: MediaStream;
    try {
      stream = await openMicrophone(mediaDevices, deviceId);
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      setReason(voiceOverRefusal(error, isEmbedded()));
      setPhase('idle');
      return;
    }
    if (attempt !== attemptRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const session: Session = {
      stream,
      context: null,
      analyser: null,
      frame: null,
      timer: undefined,
      recorder: null,
      chunks: [],
      mimeType: '',
      startPosition: 0,
      startedAt: 0,
      loopWasSuspended: false,
      projectId: '',
      restored: false,
      unwatch: null,
    };
    sessionRef.current = session;
    // Play pressed (Space) while the microphone opened or during the
    // countdown is undone at once.
    pausePreview();
    session.unwatch = useEditorStore.subscribe((state) => {
      if (state.isPlaying) state.setIsPlaying(false);
    });

    // The level meter, ESCAPECRAFT's reading. A meter that cannot be built
    // costs the meter, not the recording.
    try {
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
      void context.resume?.();
      session.context = context;
      session.analyser = analyser;
      const measure = () => {
        setLevel(microphoneLevel(analyser));
        session.frame = requestAnimationFrame(measure);
      };
      session.frame = requestAnimationFrame(measure);
    } catch (error) {
      console.warn('Could not show the microphone level:', error);
    }

    // Permission was just granted, so the browser names its microphones now.
    void refreshDevices();
    setPhase('countdown');
    runCountdown(session);
  }, [blockedReason, deviceId, refreshDevices, runCountdown, setPhase]);

  // Offered only during the countdown (Cancel) and the recording (Stop), so a
  // session is always open here; while the microphone is still opening, only
  // leaving the page cancels (the unmount below).
  const stop = useCallback(() => {
    const session = sessionRef.current;
    // A second press that lands before the button re-renders does nothing.
    if (!session) return;
    if (phaseRef.current === 'recording') {
      stopRecording(session);
      return;
    }
    if (phaseRef.current !== 'countdown') return;
    attemptRef.current++;
    release(session);
    setPhase('idle');
  }, [release, setPhase, stopRecording]);

  // Leaving mid-recording discards it: nothing half-made reaches the library.
  useEffect(
    () => () => {
      attemptRef.current++;
      const session = sessionRef.current;
      if (!session) return;
      if (session.recorder && session.recorder.state !== 'inactive') {
        session.recorder.onstop = null;
        session.recorder.stop();
        restorePlayback(session);
      }
      release(session);
    },
    [release, restorePlayback]
  );

  const setMuteTimeline = useCallback((mute: boolean) => {
    muteRef.current = mute;
    setMuteState(mute);
  }, []);

  const chooseDevice = useCallback((id: string | null) => {
    setDeviceId(id);
    storeVoiceOverDevice(id);
  }, []);

  return {
    phase,
    countdown,
    level,
    elapsed,
    reason,
    blocked: blockedReason !== null,
    devices,
    deviceId,
    chooseDevice,
    muteTimeline,
    setMuteTimeline,
    start,
    stop,
  };
}
