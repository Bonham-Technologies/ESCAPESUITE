/**
 * Whisper on ONNX Runtime Web (ESCSUITE-607): the encoder and the merged
 * decoder with its key/value cache, over an injected ORT so the logic runs
 * under test without the runtime.
 *
 * The runtime never fetches anything: `configureRuntime` hands it the
 * `ort-wasm-simd-threaded.wasm` bytes the user picked (already checked against
 * their SHA-256), with one thread and no proxy worker, so ORT neither imports
 * a glue script nor fetches a binary. See
 * docs/reference/on-device-transcription.md, "Speech model folder".
 */

import type { DecoderSteps } from './whisperDecode';
import { WINDOW_FRAMES } from './whisperFeatures';
import { SpeechModelError } from './speechModelError';

/** The parts of an ORT tensor this module reads. */
export interface TensorLike {
  readonly type: string;
  readonly data: unknown;
  readonly dims: readonly number[];
}

/** The parts of an ORT inference session this module uses. */
export interface SessionLike {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>>;
  release(): Promise<void>;
}

/** The parts of `onnxruntime-web/wasm` this module uses. */
export interface OrtLike {
  env: { wasm: { wasmBinary?: ArrayBufferLike | Uint8Array; numThreads?: number; proxy?: boolean } };
  Tensor: {
    new (type: 'float32', data: Float32Array, dims: readonly number[]): TensorLike;
    new (type: 'int64', data: BigInt64Array, dims: readonly number[]): TensorLike;
    new (type: 'bool', data: Uint8Array, dims: readonly number[]): TensorLike;
  };
  InferenceSession: {
    create(
      model: Uint8Array,
      options: { executionProviders: string[]; graphOptimizationLevel: 'all' }
    ): Promise<SessionLike>;
  };
}

/** What the decoder's cache looks like, from config.json. */
export interface WhisperShape {
  layers: number;
  heads: number;
  headDim: number;
  vocab: number;
  nMels: number;
}

function positiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** Read the decoder's shape from a parsed config.json; throws `bad-config` if it isn't Whisper's. */
export function whisperShapeFromConfig(config: unknown): WhisperShape {
  const c = (config ?? {}) as Record<string, unknown>;
  const layers = positiveInt(c.decoder_layers);
  const heads = positiveInt(c.decoder_attention_heads);
  const dModel = positiveInt(c.d_model);
  const vocab = positiveInt(c.vocab_size);
  const nMels = positiveInt(c.num_mel_bins);
  if (c.model_type !== 'whisper' || !layers || !heads || !dModel || !vocab || !nMels || dModel % heads !== 0) {
    throw new SpeechModelError('bad-config', 'config.json does not describe a Whisper model.');
  }
  return { layers, heads, headDim: dModel / heads, vocab, nMels };
}

/** Point ORT at the picked runtime binary: no fetch, no import, no extra worker. */
export function configureRuntime(ort: OrtLike, wasmBinary: Uint8Array): void {
  ort.env.wasm.wasmBinary = wasmBinary;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
}

/** The decoder's cache inputs, in order, as `[past name, present name]` pairs. */
export function cacheNames(layers: number): { past: string; present: string; kind: 'decoder' | 'encoder' }[] {
  const names: { past: string; present: string; kind: 'decoder' | 'encoder' }[] = [];
  for (let i = 0; i < layers; i++) {
    for (const kind of ['decoder', 'encoder'] as const) {
      for (const kv of ['key', 'value']) {
        names.push({ past: `past_key_values.${i}.${kind}.${kv}`, present: `present.${i}.${kind}.${kv}`, kind });
      }
    }
  }
  return names;
}

function requireNames(session: SessionLike, inputs: readonly string[], outputs: readonly string[], which: string) {
  const missing = [
    ...inputs.filter((n) => !session.inputNames.includes(n)),
    ...outputs.filter((n) => !session.outputNames.includes(n)),
  ];
  if (missing.length > 0) {
    throw new SpeechModelError('model-failed', `The ${which} model is not the one this version expects (no ${missing[0]}).`);
  }
}

export interface WhisperModel {
  readonly shape: WhisperShape;
  /** Run the encoder over one window's log-mel; decoder steps over its output. */
  encode(features: Float32Array): Promise<DecoderSteps>;
  release(): Promise<void>;
}

/** Create the two sessions from verified buffers. The runtime must already be configured. */
export async function createWhisperModel(
  ort: OrtLike,
  buffers: { encoder: Uint8Array; decoder: Uint8Array },
  shape: WhisperShape
): Promise<WhisperModel> {
  const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' as const };
  let encoder: SessionLike;
  let decoder: SessionLike;
  try {
    encoder = await ort.InferenceSession.create(buffers.encoder, options);
  } catch (error) {
    throw new SpeechModelError('runtime-failed', `The speech runtime could not start: ${String(error)}`);
  }
  try {
    decoder = await ort.InferenceSession.create(buffers.decoder, options);
  } catch (error) {
    await encoder.release();
    throw new SpeechModelError('runtime-failed', `The speech runtime could not load the decoder: ${String(error)}`);
  }
  const cache = cacheNames(shape.layers);
  try {
    requireNames(encoder, ['input_features'], ['last_hidden_state'], 'encoder');
    requireNames(
      decoder,
      ['input_ids', 'encoder_hidden_states', 'use_cache_branch', ...cache.map((c) => c.past)],
      ['logits', ...cache.map((c) => c.present)],
      'decoder'
    );
  } catch (error) {
    await Promise.all([encoder.release(), decoder.release()]);
    throw error;
  }

  const ids = (tokens: readonly number[]) =>
    new ort.Tensor('int64', BigInt64Array.from(tokens, (t) => BigInt(t)), [1, tokens.length]);
  const flag = (on: boolean) => new ort.Tensor('bool', Uint8Array.of(on ? 1 : 0), [1]);
  const emptyCache = () => new ort.Tensor('float32', new Float32Array(0), [1, shape.heads, 0, shape.headDim]);

  /** Row `row` of a [1, n, vocab] logits tensor, copied (the decoder rules write to it). */
  const logitsRow = (logits: TensorLike, row: number) => {
    const data = logits.data as Float32Array;
    if (logits.dims[2] !== shape.vocab) {
      throw new SpeechModelError('model-failed', 'The decoder answered with an unexpected vocabulary size.');
    }
    return data.slice(row * shape.vocab, (row + 1) * shape.vocab);
  };

  return {
    shape,
    async encode(features) {
      const out = await encoder.run({
        input_features: new ort.Tensor('float32', features, [1, shape.nMels, WINDOW_FRAMES]),
      });
      const hidden = out.last_hidden_state;
      // The decoder's own cache grows each step; the cross-attention cache is
      // computed once, on the first pass: the cache branch hands back empty
      // encoder presents, so those from the first pass are kept (ESCSUITE-607 review).
      const past = new Map<string, TensorLike>();
      const keep = (out: Record<string, TensorLike>, kinds: 'decoder' | 'both') => {
        for (const c of cache) if (kinds === 'both' || c.kind === 'decoder') past.set(c.past, out[c.present]);
      };
      const feeds = (tokens: readonly number[], cached: boolean) => {
        const f: Record<string, TensorLike> = {
          input_ids: ids(tokens),
          encoder_hidden_states: hidden,
          use_cache_branch: flag(cached),
        };
        for (const c of cache) f[c.past] = cached ? (past.get(c.past) as TensorLike) : emptyCache();
        return f;
      };
      return {
        async first(prompt) {
          const out = await decoder.run(feeds(prompt, false));
          keep(out, 'both');
          return { sot: logitsRow(out.logits, 0), last: logitsRow(out.logits, prompt.length - 1) };
        },
        async next(token) {
          const out = await decoder.run(feeds([token], true));
          keep(out, 'decoder');
          return logitsRow(out.logits, 0);
        },
      };
    },
    async release() {
      await Promise.all([encoder.release(), decoder.release()]);
    },
  };
}
