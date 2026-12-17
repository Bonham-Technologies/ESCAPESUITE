/**
 * Speech Worker (ESCSUITE-607)
 *
 * Runs Whisper on ONNX Runtime Web, off the page, from the speech model folder
 * the user picked. This file is only glue: `speechWorkerCore.ts` holds the
 * logic (and its tests), and runs only inside a Web Worker; the e2e specs in
 * `apps/e2e/tests/speech-model/` cover it.
 *
 * `onnxruntime-web/wasm` resolves to ORT's bundle with its Emscripten glue
 * built in, so the runtime imports no second script. Its binary comes only
 * from the picked folder (`configureRuntime`); the build's ORT URL guard in
 * vite.config.ts keeps Vite from emitting or inlining a copy of it.
 */
import * as ort from 'onnxruntime-web/wasm';
import { createSpeechWorkerCore } from '../core/speechModel/speechWorkerCore';
import type { FromSpeechWorker, ToSpeechWorker } from '../core/speechModel/speechWorkerProtocol';
import type { OrtLike } from '../core/speechModel/whisperSession';

declare const self: {
  postMessage(message: FromSpeechWorker): void;
  onmessage: ((event: MessageEvent<ToSpeechWorker>) => void) | null;
};

const runtime: OrtLike = ort;
const core = createSpeechWorkerCore({
  ort: async () => runtime,
  post: (message) => self.postMessage(message),
});

self.onmessage = (event) => {
  void core.handle(event.data);
};
