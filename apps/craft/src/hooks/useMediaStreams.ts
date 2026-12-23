// Everything the recorder screen captures with, and everything that releases
// it again: the preview stream, the picture-in-picture compositor, the
// microphone stream the store does not hold, and the two DOM handles the
// preview is shown through.
//
// The hook owns these refs because four concerns read them and only one may
// create them: a second useRef() somewhere else would hand the recorder a
// compositor the teardown never disposes.
//
// It registers two effects, in this order — the preview attach, then the
// stopAllStreams mirror — because that is the order they ran in when they were
// inline, and the unmount teardown (registered later, by
// useRecordingController) reaches the live stopAllStreams through that mirror.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  requestScreenCapture,
  requestWebcam,
  requestMicrophone,
  stopStream,
} from '../core/permissions';
import { isMissingDeviceError, type CaptureDeviceKind } from '../core/captureDevices';
import type { Compositor } from '../core/compositor';
import { useRecorderStore } from '../store/recorderStore';
import type { EnvironmentCapabilities, RecordingConfig } from '../store/types';

/** What stream acquisition needs from the store. */
export interface MediaStreamsDeps {
  config: RecordingConfig;
  capabilities: EnvironmentCapabilities;
  setStreams: (screen: MediaStream | null, webcam: MediaStream | null) => void;
}

/** The three captures one attempt can produce; any of them may be null. */
export interface AcquiredStreams {
  screen: MediaStream | null;
  webcam: MediaStream | null;
  mic: MediaStream | null;
}

/**
 * What one acquisition attempt produced: the captures, plus whether the
 * microphone request failed and the take is going ahead without it
 * (ESCSUITE-184).
 *
 * Separate from `AcquiredStreams` on purpose — `onPartial` reports captures
 * for the deadline to release (ESCSUITE-116) and has no use for this, so the
 * reporter's shape stays exactly what it was.
 *
 * The controller cannot work this out for itself: `mic: null` with the toggle
 * on is *also* what a machine with no microphone looks like (ESCSUITE-70), and
 * the controller has no `capabilities` to tell the two apart.
 */
export interface AcquisitionResult extends AcquiredStreams {
  micUnavailable: boolean;
  /**
   * Why the camera could not be opened, in a take that is going ahead as a
   * screen take without it (ESCSUITE-342); `null` when the camera opened or
   * was never asked for. The error itself rather than a flag, so the
   * controller can say *why*, the way a failed start does (ESCSUITE-341).
   */
  webcamError: unknown;
  /**
   * The sources whose chosen device was not there, so the browser's default
   * was opened instead (ESCSUITE-511), webcam first; empty when every source
   * opened the device chosen for it, or none was chosen. The controller says
   * so through the notice channel.
   */
  defaultedDevices: CaptureDeviceKind[];
}

/**
 * Open the chosen device, or the default when none was chosen. A chosen device
 * that is not there any more (unplugged, or its id rotated by the browser)
 * fails with `OverconstrainedError` or `NotFoundError`; the default is then
 * asked for instead, and `defaulted` says so. Any other failure — a refusal, a
 * device in use — is the caller's, exactly as before.
 */
async function openChosen(
  deviceId: string | null,
  open: (deviceId: string | null) => Promise<MediaStream>,
  signal?: AbortSignal
): Promise<{ stream: MediaStream; defaulted: boolean }> {
  if (deviceId === null) return { stream: await open(null), defaulted: false };
  try {
    return { stream: await open(deviceId), defaulted: false };
  } catch (error) {
    if (signal?.aborted || !isMissingDeviceError(error)) throw error;
    console.warn('The chosen device is not connected — opening the default instead:', error);
    return { stream: await open(null), defaulted: true };
  }
}

export interface MediaStreams {
  /** The stream the preview mirrors: a raw capture, or the compositor's output. */
  previewStream: MediaStream | null;
  setPreviewStream: (stream: MediaStream | null) => void;
  /** True while the compositor is running, i.e. its canvas is the preview. */
  isPiPActive: boolean;
  setIsPiPActive: (active: boolean) => void;
  /** The compositor for a screen+webcam take; disposed only by stopAllStreams. */
  compositorRef: RefObject<Compositor | null>;
  /** The microphone stream — held here, not in the store. */
  micStreamRef: RefObject<MediaStream | null>;
  /** The preview <video>. */
  previewRef: RefObject<HTMLVideoElement | null>;
  /** The host element the compositor's canvas is moved into. */
  canvasPreviewRef: RefObject<HTMLDivElement | null>;
  /** Release every capture and the compositor with it. */
  stopAllStreams: () => void;
  /** The current stopAllStreams, for the unmount teardown to reach. */
  stopAllStreamsRef: RefObject<() => void>;
  /**
   * Request the enabled, available sources; releases what it got if one
   * fails. `onPartial`, when given, is called after each stage lands with
   * the streams acquired so far (nulls for stages not yet reached) — so a
   * caller racing this against a deadline can stop what the browser has
   * already handed over instead of waiting for the whole request to settle
   * (ESCSUITE-116). An aborted signal prevents any further prompts,
   * including fallback requests. Outstanding prompts still report results.
   *
   * The microphone (ESCSUITE-184) and, in a take with a screen, the camera
   * (ESCSUITE-342) are the exceptions to "releases what it got if one fails":
   * see the catches around their requests below.
   */
  acquireStreams: (onPartial?: (partial: AcquiredStreams) => void, signal?: AbortSignal) => Promise<AcquisitionResult>;
}

export function useMediaStreams({ config, capabilities, setStreams }: MediaStreamsDeps): MediaStreams {
  const compositorRef = useRef<Compositor | null>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const canvasPreviewRef = useRef<HTMLDivElement>(null);
  // The screen and webcam streams live in the store (the preview reads them);
  // the microphone stream is only ever handed to the recorder, so it is held
  // here purely so stopAllStreams() can release it with the others.
  const micStreamRef = useRef<MediaStream | null>(null);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [isPiPActive, setIsPiPActive] = useState(false);

  // Update preview — use canvas directly for PiP, video element for other modes
  useEffect(() => {
    if (compositorRef.current && canvasPreviewRef.current) {
      // PiP mode: attach compositor canvas directly to the preview div
      const canvas = compositorRef.current.getCanvas();
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.objectFit = 'contain';
      canvasPreviewRef.current.innerHTML = '';
      canvasPreviewRef.current.appendChild(canvas);
    } else if (previewRef.current && previewStream) {
      previewRef.current.srcObject = previewStream;
      previewRef.current.play().catch(() => {});
    }
    // `isPiPActive` too (ESCSUITE-566): a take with a region shows the raw
    // screen while the region is drawn, then the compositor's canvas with the
    // same `previewStream` still set, so the stream alone does not change.
  }, [previewStream, isPiPActive]);

  // Stop all streams helper.
  // Read the streams from the store rather than from this render's closure:
  // the recorder's onStop/onError callbacks are captured while handleStart-
  // Recording runs, i.e. one render before setStreams() lands, so a closed-over
  // screenStream/webcamStream would still be null there and the capture would
  // keep running after the take ended.
  const stopAllStreams = useCallback(() => {
    const { screenStream: activeScreen, webcamStream: activeWebcam } = useRecorderStore.getState();
    stopStream(activeScreen);
    stopStream(activeWebcam);
    stopStream(micStreamRef.current);
    micStreamRef.current = null;
    setStreams(null, null);
    setPreviewStream(null);

    if (compositorRef.current) {
      compositorRef.current.dispose();
      compositorRef.current = null;
      setIsPiPActive(false);
    }

    // Clear the canvas preview container (removes stale last frame)
    if (canvasPreviewRef.current) {
      canvasPreviewRef.current.innerHTML = '';
    }
  }, [setStreams]);

  // Release everything when the recorder screen goes away.
  //
  // Nothing else runs on the way out: an unmount mid-countdown would leave the
  // countdown interval ticking, and an unmount mid-take would leave the
  // duration ticker, the recorder and the camera/microphone lights on. The
  // cleanup has to run only on unmount, so it reaches the current
  // stopAllStreams through a ref instead of closing over one render's copy.
  const stopAllStreamsRef = useRef(stopAllStreams);
  useEffect(() => {
    stopAllStreamsRef.current = stopAllStreams;
  }, [stopAllStreams]);

  // Acquire streams based on config
  const acquireStreams = useCallback(async (
    onPartial?: (partial: AcquiredStreams) => void,
    signal?: AbortSignal
  ): Promise<AcquisitionResult> => {
    let screen: MediaStream | null = null;
    let webcam: MediaStream | null = null;
    let mic: MediaStream | null = null;
    let micUnavailable = false;
    let webcamError: unknown = null;
    const defaultedDevices: CaptureDeviceKind[] = [];
    // Read here, synchronously, rather than closed over: a choice made in the
    // Sources panel is in the store the moment it is made, and nothing may be
    // awaited before the share picker's request (see useRecordingController).
    const { devicePreferences } = useRecorderStore.getState();

    try {
      // Get screen capture if enabled
      if (!signal?.aborted && config.screenEnabled && capabilities.screenCapture) {
        // A region take locks the shared surface (ESCSUITE-566); any other
        // take asks exactly as before.
        screen = await (config.recordRegion
          ? requestScreenCapture(config.systemAudioEnabled, { lockSurface: true })
          : requestScreenCapture(config.systemAudioEnabled));
        onPartial?.({ screen, webcam, mic });
      }

      // Get webcam if enabled
      if (!signal?.aborted && config.webcamEnabled && capabilities.webcam) {
        try {
          const opened = await openChosen(devicePreferences.cameraId, (id) => requestWebcam(id), signal);
          webcam = opened.stream;
          if (opened.defaulted) defaultedDevices.push('webcam');
        } catch (error) {
          // ESCSUITE-342 (owner decision A1): a camera that cannot be opened
          // degrades the take instead of costing it, the way the microphone
          // does (ESCSUITE-184). It is asked for after the share picker has
          // been answered, so throwing the share away here meant picking the
          // same window again. The take goes ahead as a screen take — no
          // compositor, no empty overlay box — and the controller says the
          // camera is not in it.
          //
          // Unless there is no screen: a webcam-only take would record no
          // picture at all, so it still fails, with the start path's own
          // notice naming the camera.
          if (!screen) throw error;
          console.warn('Camera could not be opened — recording the screen without it:', error);
          webcamError = error;
        }
        // Reported whether or not it produced a stream, for the same reason
        // as the microphone stage below: the deadline release reads the
        // latest report (ESCSUITE-116).
        onPartial?.({ screen, webcam, mic });
      }

      // Get microphone if enabled (separate from webcam)
      if (!signal?.aborted && config.microphoneEnabled && capabilities.microphone) {
        try {
          const opened = await openChosen(
            devicePreferences.microphoneId,
            (id) => requestMicrophone({ deviceId: id, voiceProcessing: devicePreferences.voiceProcessing }),
            signal
          );
          mic = opened.stream;
          if (opened.defaulted) defaultedDevices.push('microphone');
        } catch (error) {
          // ESCSUITE-184: the microphone is the one source whose refusal does
          // not cost the take. It is asked for last, so by the time this
          // throws the user has already answered the share picker and, in a
          // PiP take, the camera prompt — and releasing those over a prompt
          // they said no to meant picking the same window again to record
          // silently, which is what they were going to do anyway. A take with
          // no sound is a take: the ESCSUITE-14 companion shape with the mic
          // part absent, which every consumer already reads (a machine with no
          // microphone has produced exactly this since ESCSUITE-70).
          //
          // Unless there is nothing else: a microphone-only take whose prompt
          // is refused has nothing left to record, so that one still fails the
          // way it always did, with the start path's own notice.
          if (!screen && !webcam) throw error;
          console.warn('Microphone could not be opened — recording without it:', error);
          micUnavailable = true;
        }
        // Reported whether or not it produced a stream: the deadline release
        // reads `onPartial`'s latest report (ESCSUITE-116), and a screen
        // capture that landed before a refused microphone still has to be in
        // it.
        onPartial?.({ screen, webcam, mic });
      }

      return { screen, webcam, mic, micUnavailable, webcamError, defaultedDevices };
    } catch (error) {
      // Clean up any acquired streams on error
      stopStream(screen);
      stopStream(webcam);
      stopStream(mic);
      throw error;
    }
  }, [config, capabilities]);

  return {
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
  };
}
