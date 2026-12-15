import { describe, expect, it, vi } from 'vitest';
import config from './__fixtures__/whisperBaseConfig.json';
import {
  cacheNames,
  configureRuntime,
  createWhisperModel,
  whisperShapeFromConfig,
  type OrtLike,
  type SessionLike,
  type TensorLike,
  type WhisperShape,
} from './whisperSession';
import { SpeechModelError } from './speechModelError';

const SHAPE: WhisperShape = { layers: 2, heads: 2, headDim: 3, vocab: 5, nMels: 80 };

class FakeTensor implements TensorLike {
  constructor(
    readonly type: string,
    readonly data: unknown,
    readonly dims: readonly number[]
  ) {}
}

/** A tensor tagged with where it came from, so the test can follow it through the cache. */
const tagged = (tag: string, dims: number[]) => Object.assign(new FakeTensor('float32', new Float32Array(0), dims), { tag });
const tagOf = (t: TensorLike | undefined) => (t as { tag?: string } | undefined)?.tag;

function logits(rows: number[][]): TensorLike {
  return new FakeTensor('float32', Float32Array.from(rows.flat()), [1, rows.length, SHAPE.vocab]);
}

function fakeSession(inputNames: string[], outputNames: string[], run: SessionLike['run']): SessionLike & { release: ReturnType<typeof vi.fn> } {
  return { inputNames, outputNames, run: vi.fn(run), release: vi.fn(async () => {}) };
}

function fakeOrt(sessions: (SessionLike | Error)[]) {
  const create = vi.fn(async (_model: Uint8Array, _options: unknown) => {
    const next = sessions.shift();
    if (next instanceof Error) throw next;
    return next as SessionLike;
  });
  const ort: OrtLike = {
    env: { wasm: {} },
    Tensor: FakeTensor as unknown as OrtLike['Tensor'],
    InferenceSession: { create },
  };
  return { ort, create };
}

const cache = cacheNames(SHAPE.layers);

function encoderSession() {
  return fakeSession(['input_features'], ['last_hidden_state'], async (feeds) => {
    expect(feeds.input_features.dims).toEqual([1, 80, 3000]);
    return { last_hidden_state: tagged('hidden', [1, 1500, 6]) };
  });
}

/** A merged decoder: a full pass, then cached passes, each tagging its presents with the step number. */
function decoderSession() {
  let step = 0;
  const seen: Record<string, TensorLike>[] = [];
  const session = fakeSession(
    ['input_ids', 'encoder_hidden_states', 'use_cache_branch', ...cache.map((c) => c.past)],
    ['logits', ...cache.map((c) => c.present)],
    async (feeds) => {
      seen.push(feeds);
      const cached = (feeds.use_cache_branch.data as Uint8Array)[0] === 1;
      const n = feeds.input_ids.dims[1];
      const out: Record<string, TensorLike> = {
        logits: logits(Array.from({ length: n }, (_, r) => [r, step, 0, 0, 0])),
      };
      for (const c of cache) {
        // The cache branch hands back empty cross-attention presents.
        out[c.present] = c.kind === 'encoder' && cached ? tagged('empty', [0, 2, 1, 3]) : tagged(`${c.kind}@${step}`, [1, 2, n, 3]);
      }
      step++;
      return out;
    }
  );
  return { session, seen };
}

describe('whisperShapeFromConfig', () => {
  it("reads Whisper base's decoder shape", () => {
    expect(whisperShapeFromConfig(config)).toEqual({ layers: 6, heads: 8, headDim: 64, vocab: 51865, nMels: 80 });
  });

  it.each([
    [null],
    [{ ...config, model_type: 'bert' }],
    [{ ...config, decoder_layers: 0 }],
    [{ ...config, d_model: 500 }],
    [{ ...config, vocab_size: '51865' }],
  ])('refuses a config that is not Whisper (%#)', (bad) => {
    expect(() => whisperShapeFromConfig(bad)).toThrow(SpeechModelError);
  });
});

describe('configureRuntime', () => {
  it('hands ORT the picked binary, one thread and no proxy, and nothing else', () => {
    const { ort } = fakeOrt([]);
    const binary = Uint8Array.of(0, 97, 115, 109);
    configureRuntime(ort, binary);
    expect(ort.env.wasm).toEqual({ wasmBinary: binary, numThreads: 1, proxy: false });
  });
});

describe('createWhisperModel', () => {
  const buffers = { encoder: Uint8Array.of(1), decoder: Uint8Array.of(2) };

  it('creates both sessions from the given buffers on the wasm backend', async () => {
    const { ort, create } = fakeOrt([encoderSession(), decoderSession().session]);
    await createWhisperModel(ort, buffers, SHAPE);
    expect(create).toHaveBeenNthCalledWith(1, buffers.encoder, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    expect(create.mock.calls[1][0]).toBe(buffers.decoder);
  });

  it('runs a full first pass, then cached steps that keep the first pass cross-attention cache', async () => {
    const decoder = decoderSession();
    const { ort } = fakeOrt([encoderSession(), decoder.session]);
    const model = await createWhisperModel(ort, buffers, SHAPE);
    const steps = await model.encode(new Float32Array(80 * 3000));

    const { sot, last } = await steps.first([7, 8, 9]);
    expect(Array.from(sot)).toEqual([0, 0, 0, 0, 0]);
    expect(Array.from(last)).toEqual([2, 0, 0, 0, 0]);
    const first = decoder.seen[0];
    expect(Array.from(first.input_ids.data as BigInt64Array)).toEqual([7n, 8n, 9n]);
    expect(first.input_ids.dims).toEqual([1, 3]);
    expect((first.use_cache_branch.data as Uint8Array)[0]).toBe(0);
    expect(tagOf(first.encoder_hidden_states)).toBe('hidden');
    for (const c of cache) expect(first[c.past].dims).toEqual([1, 2, 0, 3]);

    expect(Array.from(await steps.next(4))).toEqual([0, 1, 0, 0, 0]);
    expect(Array.from(await steps.next(5))).toEqual([0, 2, 0, 0, 0]);
    const [, second, third] = decoder.seen;
    expect(Array.from(second.input_ids.data as BigInt64Array)).toEqual([4n]);
    expect((second.use_cache_branch.data as Uint8Array)[0]).toBe(1);
    for (const c of cache) {
      // The decoder's cache moves on each step; the encoder's stays the first pass's.
      expect(tagOf(second[c.past])).toBe(c.kind === 'decoder' ? 'decoder@0' : 'encoder@0');
      expect(tagOf(third[c.past])).toBe(c.kind === 'decoder' ? 'decoder@1' : 'encoder@0');
    }
    expect(tagOf(third.encoder_hidden_states)).toBe('hidden');
  });

  it('copies logits rows, so the decoding rules cannot write into the model output', async () => {
    const decoder = decoderSession();
    const { ort } = fakeOrt([encoderSession(), decoder.session]);
    const steps = await (await createWhisperModel(ort, buffers, SHAPE)).encode(new Float32Array(80 * 3000));
    const { last } = await steps.first([1]);
    last[0] = -Infinity;
    const out = await (decoder.session.run as ReturnType<typeof vi.fn>).mock.results[0].value;
    expect((out.logits.data as Float32Array)[0]).toBe(0);
  });

  it('refuses logits of another vocabulary size', async () => {
    const decoder = fakeSession(
      ['input_ids', 'encoder_hidden_states', 'use_cache_branch', ...cache.map((c) => c.past)],
      ['logits', ...cache.map((c) => c.present)],
      async () => ({ logits: new FakeTensor('float32', new Float32Array(9), [1, 1, 9]) })
    );
    const { ort } = fakeOrt([encoderSession(), decoder]);
    const steps = await (await createWhisperModel(ort, buffers, SHAPE)).encode(new Float32Array(80 * 3000));
    await expect(steps.first([1])).rejects.toMatchObject({ code: 'model-failed' });
  });

  it('says the runtime failed when the encoder session cannot be created', async () => {
    const { ort } = fakeOrt([new Error('no SIMD')]);
    await expect(createWhisperModel(ort, buffers, SHAPE)).rejects.toMatchObject({
      code: 'runtime-failed',
      message: expect.stringContaining('no SIMD'),
    });
  });

  it('releases the encoder when the decoder session cannot be created', async () => {
    const encoder = encoderSession();
    const { ort } = fakeOrt([encoder, new Error('out of memory')]);
    await expect(createWhisperModel(ort, buffers, SHAPE)).rejects.toMatchObject({ code: 'runtime-failed' });
    expect(encoder.release).toHaveBeenCalled();
  });

  it('refuses sessions without the expected inputs and outputs, releasing both', async () => {
    const encoder = fakeSession(['input_features'], ['encoder_out'], async () => ({}));
    const decoder = decoderSession().session;
    const { ort } = fakeOrt([encoder, decoder]);
    await expect(createWhisperModel(ort, buffers, SHAPE)).rejects.toMatchObject({
      code: 'model-failed',
      message: expect.stringContaining('last_hidden_state'),
    });
    expect(encoder.release).toHaveBeenCalled();
    expect(decoder.release).toHaveBeenCalled();
  });

  it('refuses a decoder without the cache branch', async () => {
    const decoder = fakeSession(['input_ids', 'encoder_hidden_states'], ['logits'], async () => ({}));
    const { ort } = fakeOrt([encoderSession(), decoder]);
    await expect(createWhisperModel(ort, buffers, SHAPE)).rejects.toMatchObject({
      message: expect.stringContaining('use_cache_branch'),
    });
  });

  it('releases both sessions', async () => {
    const encoder = encoderSession();
    const decoder = decoderSession().session;
    const { ort } = fakeOrt([encoder, decoder]);
    await (await createWhisperModel(ort, buffers, SHAPE)).release();
    expect(encoder.release).toHaveBeenCalledOnce();
    expect(decoder.release).toHaveBeenCalledOnce();
  });
});
