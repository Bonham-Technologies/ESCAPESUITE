/**
 * The page's side of the speech-model engine (ESCSUITE-607): starts the
 * speech worker on the picked files, sends it the mixed audio, and gathers
 * the segments it streams back.
 *
 * Stop: the worker checks for a Stop message between decoder steps, but one
 * encoder pass cannot be interrupted. If the worker has not answered a Stop
 * within {@link STOP_GRACE_MS}, it is terminated; the segments it had already
 * sent are kept, and the next transcription starts a new worker on the same
 * files (checking them again).
 */
import type { SpeechModelFiles } from './manifest';
import { SpeechModelError } from './speechModelError';
import type { FromSpeechWorker, ToSpeechWorker } from './speechWorkerProtocol';
import type { TimedSegment } from './whisperLongForm';

/** How long a Stop may take before the worker is terminated. */
export const STOP_GRACE_MS = 2000;

/** The parts of a `Worker` the engine uses. */
export interface WorkerLike {
  postMessage(message: ToSpeechWorker): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromSpeechWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

/** The speech worker. The single-file builds turn this into a classic worker from a blob: URL (vite.config.ts). */
export function createSpeechWorker(): WorkerLike {
  return new Worker(new URL('../../workers/speechWorker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
}

export type SpeechModelStatus =
  | { step: 'checking'; file: string; index: number; count: number }
  | { step: 'starting' };

export interface SpeechModelEngineOptions {
  /** Each file being checked, then the runtime starting. */
  onStatus?(status: SpeechModelStatus): void;
  /**
   * The worker is up and its checks are done: after the first load, and after
   * each restart a transcription made (ESCSUITE-621).
   */
  onReady?(): void;
  createWorker?: () => WorkerLike;
  stopGraceMs?: number;
}

export interface TranscribeWithModelOptions {
  signal?: AbortSignal;
  onProgress?(doneSeconds: number, totalSeconds: number): void;
  onSegment?(segment: TimedSegment): void;
}

export interface SpeechModelEngine {
  /** The model's name, as the worker reported it once loaded. */
  readonly name: string;
  /**
   * Transcribe 16 kHz mono samples in a BCP 47 language. Resolves with every
   * segment; `stopped` when the signal ended it early.
   */
  transcribe(
    samples: Float32Array,
    language: string,
    options?: TranscribeWithModelOptions
  ): Promise<{ segments: TimedSegment[]; stopped: boolean }>;
  /** Stop the worker and let go of the model. */
  dispose(): void;
}

const workerFailed = (event?: ErrorEvent) =>
  new SpeechModelError('runtime-failed', `The speech worker stopped${event?.message ? `: ${event.message}` : '.'}`);

/** Start the model in a worker: resolves once every file is checked and the runtime is up. */
export async function loadSpeechModel(
  files: SpeechModelFiles<File>,
  options: SpeechModelEngineOptions = {}
): Promise<SpeechModelEngine> {
  const createWorker = options.createWorker ?? createSpeechWorker;
  const grace = options.stopGraceMs ?? STOP_GRACE_MS;
  let worker: WorkerLike | null = null;
  let name = '';
  let nextId = 1;
  let busy = false;
  // ESCSUITE-621: rejects the worker still starting, if one is. A run that
  // restarted the worker can be stopped on screen before it is up, which
  // offers "Forget speech model": disposing then must settle that run, or the
  // next one waits for it forever.
  let abandonStart: (() => void) | null = null;

  const stop = () => {
    worker?.terminate();
    worker = null;
    const abandon = abandonStart;
    abandonStart = null;
    abandon?.();
  };

  /** A new worker with the model loaded in it. */
  const start = () =>
    new Promise<WorkerLike>((resolve, reject) => {
      const w = createWorker();
      worker = w;
      const abandon = () => {
        w.onmessage = null;
        w.onerror = null;
        reject(new SpeechModelError('runtime-failed', 'The speech model was let go of before it started.'));
      };
      const fail = (error: SpeechModelError) => {
        if (abandonStart === abandon) abandonStart = null;
        stop();
        reject(error);
      };
      abandonStart = abandon;
      w.onerror = (event) => fail(workerFailed(event));
      w.onmessage = ({ data }) => {
        if (data.type === 'load-progress') {
          options.onStatus?.(
            data.step === 'checking'
              ? { step: 'checking', file: data.file, index: data.index, count: data.count }
              : { step: 'starting' }
          );
        } else if (data.type === 'loaded') {
          if (abandonStart === abandon) abandonStart = null;
          name = data.name;
          options.onReady?.();
          resolve(w);
        } else if (data.type === 'load-error') {
          fail(new SpeechModelError(data.code, data.message));
        }
      };
      w.postMessage({ type: 'load', files });
    });

  await start();

  return {
    get name() {
      return name;
    },
    async transcribe(samples, language, run = {}) {
      if (busy) throw new SpeechModelError('model-failed', 'A transcription is already running.');
      if (run.signal?.aborted) return { segments: [], stopped: true };
      busy = true;
      try {
        const w = worker ?? (await start());
        // A Stop while a new worker was starting (it checks every file again)
        // came before the listener below: answer it here, or it is never heard.
        if (run.signal?.aborted) return { segments: [], stopped: true };
        const id = nextId++;
        const segments: TimedSegment[] = [];
        return await new Promise<{ segments: TimedSegment[]; stopped: boolean }>((resolve, reject) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const finish = () => {
            clearTimeout(timer);
            run.signal?.removeEventListener('abort', onAbort);
            w.onmessage = null;
            w.onerror = null;
          };
          const onAbort = () => {
            w.postMessage({ type: 'cancel', id });
            timer = setTimeout(() => {
              finish();
              stop();
              resolve({ segments, stopped: true });
            }, grace);
          };
          run.signal?.addEventListener('abort', onAbort, { once: true });
          w.onerror = (event) => {
            finish();
            stop();
            reject(workerFailed(event));
          };
          w.onmessage = ({ data }) => {
            if (!('id' in data) || data.id !== id) return;
            if (data.type === 'segment') {
              segments.push(data.segment);
              run.onSegment?.(data.segment);
            } else if (data.type === 'progress') {
              run.onProgress?.(data.done, data.total);
            } else if (data.type === 'done') {
              finish();
              resolve({ segments, stopped: data.stopped });
            } else {
              finish();
              reject(new SpeechModelError(data.code, data.message));
            }
          };
          w.postMessage({ type: 'transcribe', id, samples, language });
        });
      } finally {
        busy = false;
      }
    },
    dispose: stop,
  };
}
