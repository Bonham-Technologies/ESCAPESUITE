import { describe, expect, it, vi } from 'vitest';
import configJson from './__fixtures__/whisperBaseConfig.json';
import generationJson from './__fixtures__/whisperBaseGeneration.json';
import type { SpeechModelFile, SpeechModelManifest, SpeechModelRole } from './manifest';
import { createSpeechWorkerCore, sha256Hex, yieldToEvents } from './speechWorkerCore';
import type { FromSpeechWorker } from './speechWorkerProtocol';
import { tokenIdsFromGenerationConfig } from './whisperDecode';
import { cacheNames, type OrtLike, type SessionLike, type TensorLike } from './whisperSession';

// Real log-mel features over 30-second windows: slow under coverage on a busy machine.
const SLOW = { timeout: 60_000 };

const IDS = tokenIdsFromGenerationConfig(generationJson);
const last = <T,>(list: readonly T[]): T | undefined => list[list.length - 1];
const VOCAB = configJson.vocab_size;
const TS = (n: number) => IDS.timestampBegin + n;
const cache = cacheNames(configJson.decoder_layers);
const encode = (text: string) => new TextEncoder().encode(text);

// A vocabulary with two words; byte-level BPE spells a leading space "Ġ".
const VOCAB_JSON = { 'Ġhello': 1000, 'Ġworld': 1001 };

const BYTES: Record<SpeechModelRole, Uint8Array> = {
  config: encode(JSON.stringify(configJson)),
  generation: encode(JSON.stringify(generationJson)),
  vocab: encode(JSON.stringify(VOCAB_JSON)),
  encoder: Uint8Array.of(1, 2, 3),
  decoder: Uint8Array.of(4, 5, 6),
  runtime: Uint8Array.of(0, 97, 115, 109),
};
const ROLES = Object.keys(BYTES) as SpeechModelRole[];

async function manifestFor(bytes = BYTES): Promise<SpeechModelManifest> {
  const files: SpeechModelFile[] = [];
  for (const role of ROLES) {
    files.push({ role, name: `${role}.bin`, url: `https://example.invalid/${role}`, bytes: bytes[role].byteLength, sha256: await sha256Hex(bytes[role]) });
  }
  return {
    id: 'toy',
    name: 'Toy Whisper',
    source: { model: 'm', revision: 'r', page: 'p', runtimePackage: 'onnxruntime-web', runtimeVersion: '0' },
    files,
  };
}

const blobs = (bytes = BYTES) =>
  Object.fromEntries(ROLES.map((r) => [r, new Blob([bytes[r] as Uint8Array<ArrayBuffer>])])) as Record<SpeechModelRole, Blob>;

class FakeTensor implements TensorLike {
  constructor(
    readonly type: string,
    readonly data: unknown,
    readonly dims: readonly number[]
  ) {}
}

/** Logits for one position that pick `id`. */
function pick(id: number): number[] {
  const row = new Array<number>(VOCAB).fill(0);
  row[id] = 30;
  return row;
}

/**
 * A fake runtime whose decoder emits `script(window, step)`, resolving in
 * microtasks only, as ONNX Runtime's wasm backend does.
 */
function fakeOrt(script: (window: number, step: number) => number) {
  const created: Uint8Array[] = [];
  let window = -1;
  let step = 0;
  const runs = { decoder: 0 };
  const session = (inputs: string[], outputs: string[], run: SessionLike['run']): SessionLike => ({
    inputNames: inputs,
    outputNames: outputs,
    run,
    release: vi.fn(async () => {}),
  });
  const encoder = session(['input_features'], ['last_hidden_state'], async () => {
    window++;
    step = 0;
    return { last_hidden_state: new FakeTensor('float32', new Float32Array(0), [1, 1500, 512]) };
  });
  const decoder = session(
    ['input_ids', 'encoder_hidden_states', 'use_cache_branch', ...cache.map((c) => c.past)],
    ['logits', ...cache.map((c) => c.present)],
    async (feeds) => {
      runs.decoder++;
      const n = feeds.input_ids.dims[1];
      const rows = Array.from({ length: n }, (_, r) => (r === n - 1 ? pick(script(window, step)) : new Array<number>(VOCAB).fill(0)));
      step++;
      const out: Record<string, TensorLike> = { logits: new FakeTensor('float32', Float32Array.from(rows.flat()), [1, n, VOCAB]) };
      for (const c of cache) out[c.present] = new FakeTensor('float32', new Float32Array(0), [1, 8, n, 64]);
      return out;
    }
  );
  const sessions = [encoder, decoder];
  const ort: OrtLike = {
    env: { wasm: {} },
    Tensor: FakeTensor as unknown as OrtLike['Tensor'],
    InferenceSession: {
      create: vi.fn(async (model: Uint8Array) => {
        created.push(model);
        return sessions.shift() as SessionLike;
      }),
    },
  };
  return { ort, created, runs, encoder, decoder };
}

/** "hello world" from 0 to 1 s in every window. */
const helloWorld = (_window: number, step: number) => [TS(0), 1000, 1001, TS(50), IDS.eot][step] ?? IDS.eot;

async function setUp(script = helloWorld, extra: Partial<Parameters<typeof createSpeechWorkerCore>[0]> = {}) {
  const posted: FromSpeechWorker[] = [];
  const fake = fakeOrt(script);
  const core = createSpeechWorkerCore({
    ort: async () => fake.ort,
    post: (m) => posted.push(m),
    manifest: await manifestFor(),
    ...extra,
  });
  return { core, posted, ...fake };
}

describe('sha256Hex', () => {
  it('is the lower-case hex digest', async () => {
    expect(await sha256Hex(encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('yieldToEvents', () => {
  it('lets a macrotask queued before it run first', async () => {
    const order: string[] = [];
    setTimeout(() => order.push('timer'), 0);
    await new Promise((r) => setTimeout(r, 0));
    const channel = new MessageChannel();
    channel.port1.onmessage = () => order.push('message');
    channel.port2.postMessage(null);
    await yieldToEvents();
    order.push('after');
    channel.port1.close();
    expect(order).toEqual(['timer', 'message', 'after']);
  });
});

describe('the speech worker core: load', () => {
  it('checks every file, then starts the runtime from those same buffers', async () => {
    const { core, posted, ort, created } = await setUp();
    await core.handle({ type: 'load', files: blobs() });
    expect(posted.filter((m) => m.type === 'load-progress' && m.step === 'checking')).toHaveLength(6);
    expect(last(posted)).toEqual({ type: 'loaded', name: 'Toy Whisper' });
    expect(Array.from(ort.env.wasm.wasmBinary as Uint8Array)).toEqual([0, 97, 115, 109]);
    expect(ort.env.wasm).toMatchObject({ numThreads: 1, proxy: false });
    expect(created.map((b) => Array.from(b))).toEqual([[1, 2, 3], [4, 5, 6]]);
  });

  it('refuses a file whose bytes differ, though its size matches, before starting anything', async () => {
    const { core, posted, ort } = await setUp();
    const files = blobs({ ...BYTES, decoder: Uint8Array.of(4, 5, 7) });
    await core.handle({ type: 'load', files });
    expect(last(posted)).toMatchObject({ type: 'load-error', code: 'wrong-file', message: expect.stringContaining('decoder.bin') });
    expect(ort.InferenceSession.create).not.toHaveBeenCalled();
    expect(ort.env.wasm.wasmBinary).toBeUndefined();
  });

  it('refuses a file of another size', async () => {
    const { core, posted } = await setUp();
    await core.handle({ type: 'load', files: blobs({ ...BYTES, runtime: Uint8Array.of(0) }) });
    expect(last(posted)).toMatchObject({ type: 'load-error', code: 'wrong-file' });
  });

  it('says the configuration is bad when a checked file is not what this version reads', async () => {
    const bytes = { ...BYTES, generation: encode('{"not":"whisper"}') };
    const { core, posted } = await setUp(helloWorld, { manifest: await manifestFor(bytes) });
    await core.handle({ type: 'load', files: blobs(bytes) });
    expect(last(posted)).toMatchObject({ type: 'load-error', code: 'bad-config' });
  });

  it('passes on a runtime that cannot start', async () => {
    const { core, posted } = await setUp(helloWorld, { ort: async () => Promise.reject(new Error('no wasm')) });
    await core.handle({ type: 'load', files: blobs() });
    expect(last(posted)).toEqual({ type: 'load-error', code: 'runtime-failed', message: 'no wasm' });
  });

  it('releases the model it had before loading another', async () => {
    const { core, encoder, decoder, posted } = await setUp();
    await core.handle({ type: 'load', files: blobs() });
    await core.handle({ type: 'load', files: blobs() });
    expect(encoder.release).toHaveBeenCalled();
    expect(decoder.release).toHaveBeenCalled();
    // The fake has no third session: the second load fails, but only after the release.
    expect(last(posted)).toMatchObject({ type: 'load-error' });
  });
});

describe('the speech worker core: transcribe', SLOW, () => {
  it('streams segments and progress, then says it is done', async () => {
    const { core, posted } = await setUp();
    await core.handle({ type: 'load', files: blobs() });
    posted.length = 0;
    await core.handle({ type: 'transcribe', id: 7, samples: new Float32Array(16000 * 2), language: 'en-GB' });
    expect(posted).toEqual([
      { type: 'segment', id: 7, segment: { start: 0, end: 1, text: 'hello world' } },
      { type: 'progress', id: 7, done: 2, total: 2 },
      { type: 'done', id: 7, stopped: false },
    ]);
  });

  it('refuses before a model is loaded, and in a language the model lacks', async () => {
    const { core, posted } = await setUp();
    await core.handle({ type: 'transcribe', id: 1, samples: new Float32Array(10), language: 'en' });
    expect(last(posted)).toMatchObject({ type: 'error', id: 1, code: 'model-failed' });
    await core.handle({ type: 'load', files: blobs() });
    await core.handle({ type: 'transcribe', id: 2, samples: new Float32Array(10), language: 'tlh' });
    expect(last(posted)).toEqual({
      type: 'error',
      id: 2,
      code: 'unsupported-language',
      message: 'Toy Whisper does not know the language "tlh".',
    });
  });

  it('reports a model that fails mid-run', async () => {
    const { core, posted, decoder } = await setUp();
    await core.handle({ type: 'load', files: blobs() });
    decoder.run = async () => {
      throw new Error('memory access out of bounds');
    };
    await core.handle({ type: 'transcribe', id: 3, samples: new Float32Array(16000), language: 'en' });
    expect(last(posted)).toEqual({ type: 'error', id: 3, code: 'model-failed', message: 'memory access out of bounds' });
  });

  /** Words that never close a timestamp pair: each window runs until the repetition guard ends it. */
  const endless = (_window: number, step: number) => (step === 0 ? TS(0) : 1000 + (step % 2));

  /** Transcribe two minutes, and send Stop as the page would: a message, after the run has begun. */
  async function stopMidway(pause?: () => Promise<void>) {
    const { core, posted, runs } = await setUp(endless, pause ? { yieldToEvents: pause } : {});
    await core.handle({ type: 'load', files: blobs() });
    const run = core.handle({ type: 'transcribe', id: 9, samples: new Float32Array(16000 * 120), language: 'en' });
    const channel = new MessageChannel();
    channel.port1.onmessage = () => void core.handle({ type: 'cancel', id: 9 });
    channel.port2.postMessage(null);
    await run;
    channel.port1.close();
    return { posted, runs };
  }

  it('stops between decoder steps when Stop arrives as a message', async () => {
    const { posted, runs } = await stopMidway();
    expect(last(posted)).toEqual({ type: 'done', id: 9, stopped: true });
    expect(runs.decoder).toBeLessThan(10);
    expect(posted.some((m) => m.type === 'progress')).toBe(false);
  });

  it('would not let Stop in with a microtask pause (why the worker yields a macrotask)', async () => {
    const { posted, runs } = await stopMidway(async () => {});
    expect(last(posted)).toEqual({ type: 'done', id: 9, stopped: false });
    // Every window ran: the Stop was only handled once the whole run was over.
    expect(posted).toContainEqual({ type: 'progress', id: 9, done: 120, total: 120 });
    expect(runs.decoder).toBeGreaterThan(40);
  });

  it('ignores a Stop for a run that is not going', async () => {
    const { core, posted } = await setUp();
    await core.handle({ type: 'load', files: blobs() });
    await core.handle({ type: 'cancel', id: 4 });
    await core.handle({ type: 'transcribe', id: 5, samples: new Float32Array(16000), language: 'en' });
    expect(last(posted)).toEqual({ type: 'done', id: 5, stopped: false });
  });
});
