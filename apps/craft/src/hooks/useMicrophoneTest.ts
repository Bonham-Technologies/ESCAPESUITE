// "Test microphone" in the Sources panel (ESCSUITE-554).
//
// CRAFT opens no camera or microphone before Start (owner decision B2, see
// "Errors and notices"), so with nothing more the level meter can only show
// the chosen microphone once a take's countdown has begun. This is the opt-in
// exception, and only ever on a click: it opens exactly the chosen microphone
// (the same constraints a take would ask for), shows its level, and closes it
// again — all tracks stopped, so the browser's recording indicator goes off —
// after ten seconds, on a second click, when the microphone choice or the
// "Voice processing" switch changes, when the Microphone source is switched
// off, when a take starts, when the device goes away, or when the panel does.
//
// A granted test is also the first moment the browser names the devices, so
// `grants` counts the tests that opened a microphone: `useCaptureDevices`
// reads the list again on each one, and both pickers fill in.
import { useCallback, useEffect, useRef, useState } from 'react';
import { requestMicrophone, stopStream } from '../core/permissions';
import { isMissingDeviceError } from '../core/captureDevices';
import { useRecorderStore } from '../store/recorderStore';

/** How long a test keeps the microphone open. */
export const MICROPHONE_TEST_MS = 10_000;

/** How often the test's meter is redrawn: the recorders' own ~12.5 Hz. */
const LEVEL_INTERVAL_MS = 80;

export type MicrophoneTestStatus = 'off' | 'opening' | 'listening';

export interface MicrophoneTest {
  status: MicrophoneTestStatus;
  /** The microphone's level, 0–1, while listening; 0 otherwise. */
  level: number;
  /** What the panel's live region says about the test: its state, or why it could not run. */
  message: string;
  /** How many tests have opened a microphone, i.e. been granted by the browser. */
  grants: number;
  /** Start a test, or end the one that is running. */
  toggle: () => void;
}

export const MICROPHONE_TEST_LISTENING =
  'Testing the microphone: speak and watch the meter. It closes after 10 seconds.';
export const MICROPHONE_TEST_OPENING = 'Opening the microphone…';
export const MICROPHONE_TEST_OVER = 'Microphone test over. The microphone is closed.';

/** Why a test could not open the microphone, in one sentence. */
export function microphoneTestFailure(error: unknown): string {
  if (isMissingDeviceError(error)) return 'The chosen microphone is not connected.';
  const err = error as { name?: unknown; cause?: unknown } | null | undefined;
  const name =
    typeof err === 'object' && err !== null
      ? ((err.cause ?? err) as { name?: unknown } | null)?.name
      : undefined;
  if (name === 'NotAllowedError') {
    return 'The microphone could not be tested: permission refused or blocked in site settings.';
  }
  return 'The microphone could not be opened (it may be in use by another app).';
}

interface Session {
  stream: MediaStream;
  context: AudioContext | null;
  frame: number;
  timer: ReturnType<typeof setTimeout>;
  onEnded: () => void;
}

/** RMS of the analyser's spectrum, 0–1 — the same reading the recorders' meters use. */
function readLevel(analyser: AnalyserNode, data: Uint8Array<ArrayBuffer>): number {
  analyser.getByteFrequencyData(data);
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return Math.min(1, Math.sqrt(sum / data.length) / 128);
}

/** Close the meter's AudioContext, whatever shape the browser's `close()` takes. */
function closeContext(context: AudioContext | null): void {
  if (!context) return;
  try {
    void Promise.resolve(context.close()).catch(() => {});
  } catch {
    // Already closed.
  }
}

export function useMicrophoneTest(): MicrophoneTest {
  const [status, setStatus] = useState<MicrophoneTestStatus>('off');
  const [level, setLevel] = useState(0);
  const [message, setMessage] = useState('');
  const [grants, setGrants] = useState(0);
  const sessionRef = useRef<Session | null>(null);
  // Bumped by every start and every stop, so a request still waiting on the
  // browser knows, when it lands, whether the test was called off meanwhile.
  const attemptRef = useRef(0);
  const pendingRef = useRef(false);

  const stop = useCallback((said: string) => {
    const session = sessionRef.current;
    if (!session && !pendingRef.current) return;
    attemptRef.current++;
    pendingRef.current = false;
    sessionRef.current = null;
    if (session) {
      cancelAnimationFrame(session.frame);
      clearTimeout(session.timer);
      session.stream.getTracks().forEach((track) => track.removeEventListener('ended', session.onEnded));
      stopStream(session.stream);
      closeContext(session.context);
    }
    setStatus('off');
    setLevel(0);
    setMessage(session ? said : '');
  }, []);

  const start = useCallback(async () => {
    const store = useRecorderStore.getState();
    if (store.state !== 'idle') return;
    const attempt = ++attemptRef.current;
    pendingRef.current = true;
    setStatus('opening');
    setMessage(MICROPHONE_TEST_OPENING);

    const { microphoneId, voiceProcessing } = store.devicePreferences;
    let stream: MediaStream;
    try {
      stream = await requestMicrophone({ deviceId: microphoneId, voiceProcessing });
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      pendingRef.current = false;
      setStatus('off');
      setMessage(microphoneTestFailure(error));
      return;
    }
    if (attempt !== attemptRef.current) {
      // Called off while the browser was asking: close what it handed over.
      stopStream(stream);
      return;
    }
    pendingRef.current = false;

    // The meter. Where Web Audio cannot be built the test still runs, and
    // still closes; the meter just stays still.
    let context: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    try {
      context = new AudioContext();
      // A test closed before the context has started (a second click, a take
      // starting) closes it under this resume(), which then rejects.
      void Promise.resolve(context.resume()).catch(() => {});
      analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
    } catch {
      analyser = null;
    }
    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const onEnded = () => stop(MICROPHONE_TEST_OVER);
    const session: Session = {
      stream,
      context,
      frame: 0,
      timer: setTimeout(onEnded, MICROPHONE_TEST_MS),
      onEnded,
    };
    stream.getTracks().forEach((track) => track.addEventListener('ended', onEnded));
    sessionRef.current = session;

    let lastUpdate = -Infinity;
    const monitor = () => {
      const now = performance.now();
      if (analyser && data && now - lastUpdate >= LEVEL_INTERVAL_MS) {
        lastUpdate = now;
        setLevel(readLevel(analyser, data));
      }
      session.frame = requestAnimationFrame(monitor);
    };
    session.frame = requestAnimationFrame(monitor);

    setStatus('listening');
    setMessage(MICROPHONE_TEST_LISTENING);
    setGrants((n) => n + 1);
  }, [stop]);

  const toggle = useCallback(() => {
    if (sessionRef.current || pendingRef.current) stop(MICROPHONE_TEST_OVER);
    else void start();
  }, [start, stop]);

  // Closed the moment anything it depends on changes. A store subscription,
  // not an effect on selected values: it runs synchronously with the change,
  // so a take's own microphone request never finds the test's still open.
  useEffect(() => {
    const unsubscribe = useRecorderStore.subscribe((next, previous) => {
      if (
        next.state !== 'idle' ||
        !next.config.microphoneEnabled ||
        next.devicePreferences.microphoneId !== previous.devicePreferences.microphoneId ||
        next.devicePreferences.voiceProcessing !== previous.devicePreferences.voiceProcessing
      ) {
        stop(MICROPHONE_TEST_OVER);
      }
    });
    return () => {
      unsubscribe();
      stop('');
    };
  }, [stop]);

  return { status, level, message, grants, toggle };
}
