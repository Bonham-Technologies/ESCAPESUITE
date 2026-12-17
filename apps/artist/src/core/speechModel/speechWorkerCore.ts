/**
 * The speech worker's logic (ESCSUITE-607), apart from the worker global so
 * it runs under test: `src/workers/speechWorker.ts` only wires it to
 * `self.postMessage` and the real ONNX Runtime.
 *
 * Every file is read into a buffer, checked for its documented size and
 * SHA-256, and that same buffer goes to the runtime: nothing is read twice, so
 * nothing can change between the check and its use (ESCSUITE-607 review).
 */
import { SPEECH_MODEL, type SpeechModelFiles, type SpeechModelManifest } from './manifest';
import { SpeechModelError, type SpeechModelErrorCode } from './speechModelError';
import type { FromSpeechWorker, ToSpeechWorker } from './speechWorkerProtocol';
import { tokenIdsFromGenerationConfig, whisperLanguageId, type WhisperTokenIds } from './whisperDecode';
import { melFilterBank } from './whisperFeatures';
import { transcribeLongForm } from './whisperLongForm';
import { configureRuntime, createWhisperModel, whisperShapeFromConfig, type OrtLike, type WhisperModel } from './whisperSession';
import { createDetokenizer } from './whisperTokens';

/** Lower-case hex SHA-256 of `data`. */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Resolve after a macrotask, so a message already queued for this worker
 * (Stop) is handled first. ONNX Runtime's wasm `run` resolves in microtasks
 * only, so awaiting it alone would never let a Stop in (ESCSUITE-607 review).
 */
export function yieldToEvents(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

export interface SpeechWorkerDeps {
  ort(): Promise<OrtLike>;
  post(message: FromSpeechWorker): void;
  digest?: (data: Uint8Array) => Promise<string>;
  yieldToEvents?: () => Promise<void>;
  /** The files to expect; Whisper base's by default. */
  manifest?: SpeechModelManifest;
}

interface Loaded {
  model: WhisperModel;
  ids: WhisperTokenIds;
  detokenize: (tokens: readonly number[]) => string;
  filters: Float32Array;
}

function failure(error: unknown, fallback: SpeechModelErrorCode): { code: SpeechModelErrorCode; message: string } {
  if (error instanceof SpeechModelError) return { code: error.code, message: error.message };
  return { code: fallback, message: error instanceof Error ? error.message : String(error) };
}

export function createSpeechWorkerCore(deps: SpeechWorkerDeps) {
  const digest = deps.digest ?? sha256Hex;
  const pause = deps.yieldToEvents ?? yieldToEvents;
  const manifest = deps.manifest ?? SPEECH_MODEL;
  let loaded: Loaded | null = null;
  let running: number | null = null;
  let cancelled = false;

  async function load(files: SpeechModelFiles<Blob>): Promise<void> {
    if (loaded) {
      await loaded.model.release();
      loaded = null;
    }
    const buffers = {} as SpeechModelFiles<Uint8Array>;
    const count = manifest.files.length;
    for (const [index, f] of manifest.files.entries()) {
      deps.post({ type: 'load-progress', step: 'checking', file: f.name, index, count });
      const buffer = new Uint8Array(await files[f.role].arrayBuffer());
      if (buffer.byteLength !== f.bytes || (await digest(buffer)) !== f.sha256) {
        throw new SpeechModelError(
          'wrong-file',
          `${f.name} is not the documented file (its SHA-256 does not match). Get it again from the address in the offline guide.`
        );
      }
      buffers[f.role] = buffer;
    }
    let shape, ids, detokenize;
    try {
      const json = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b)) as unknown;
      shape = whisperShapeFromConfig(json(buffers.config));
      ids = tokenIdsFromGenerationConfig(json(buffers.generation));
      detokenize = createDetokenizer(json(buffers.vocab) as Record<string, number>, ids.eot);
    } catch (error) {
      throw new SpeechModelError('bad-config', failure(error, 'bad-config').message);
    }
    deps.post({ type: 'load-progress', step: 'starting' });
    const ort = await deps.ort();
    configureRuntime(ort, buffers.runtime);
    const model = await createWhisperModel(ort, { encoder: buffers.encoder, decoder: buffers.decoder }, shape);
    loaded = { model, ids, detokenize, filters: melFilterBank(shape.nMels) };
    deps.post({ type: 'loaded', name: manifest.name });
  }

  async function transcribe(id: number, samples: Float32Array, language: string): Promise<void> {
    const state = loaded;
    if (!state) throw new SpeechModelError('model-failed', 'No speech model is loaded.');
    const languageId = whisperLanguageId(language, state.ids.langToId);
    if (languageId === null) {
      throw new SpeechModelError('unsupported-language', `${manifest.name} does not know the language "${language}".`);
    }
    running = id;
    cancelled = false;
    try {
      const result = await transcribeLongForm({
        samples,
        filters: state.filters,
        nMels: state.model.shape.nMels,
        ids: state.ids,
        languageId,
        detokenize: state.detokenize,
        encode: (features) => state.model.encode(features),
        onProgress: (done, total) => deps.post({ type: 'progress', id, done, total }),
        onSegment: (segment) => deps.post({ type: 'segment', id, segment }),
        beforeStep: pause,
        shouldStop: () => cancelled,
      });
      deps.post({ type: 'done', id, stopped: result.stopped });
    } finally {
      running = null;
    }
  }

  return {
    async handle(message: ToSpeechWorker): Promise<void> {
      switch (message.type) {
        case 'load':
          try {
            await load(message.files);
          } catch (error) {
            deps.post({ type: 'load-error', ...failure(error, 'runtime-failed') });
          }
          return;
        case 'transcribe':
          try {
            await transcribe(message.id, message.samples, message.language);
          } catch (error) {
            deps.post({ type: 'error', id: message.id, ...failure(error, 'model-failed') });
          }
          return;
        case 'cancel':
          if (running === message.id) cancelled = true;
          return;
      }
    },
  };
}
