import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpeechModelFiles } from './manifest';
import { STOP_GRACE_MS, createSpeechWorker, loadSpeechModel, type WorkerLike } from './speechModelEngine';
import type { FromSpeechWorker, ToSpeechWorker } from './speechWorkerProtocol';

const FILES = Object.fromEntries(
  ['config', 'generation', 'vocab', 'encoder', 'decoder', 'runtime'].map((r) => [r, new File([r], `${r}.bin`)])
) as SpeechModelFiles<File>;

/** A worker the test answers by hand. */
class FakeWorker implements WorkerLike {
  sent: ToSpeechWorker[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<FromSpeechWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  /** Answer each message as it arrives (set by the test). */
  answer: (message: ToSpeechWorker, worker: FakeWorker) => void = () => {};
  postMessage(message: ToSpeechWorker) {
    this.sent.push(message);
    this.answer(message, this);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: FromSpeechWorker) {
    this.onmessage?.({ data } as MessageEvent<FromSpeechWorker>);
  }
  fail(message = 'boom') {
    this.onerror?.({ message } as ErrorEvent);
  }
}

/** Answers a load as a healthy worker does. */
const loads = (message: ToSpeechWorker, w: FakeWorker) => {
  if (message.type !== 'load') return;
  w.emit({ type: 'load-progress', step: 'checking', file: 'config.json', index: 0, count: 6 });
  w.emit({ type: 'load-progress', step: 'starting' });
  w.emit({ type: 'loaded', name: 'Whisper base' });
};

function workers(answer: FakeWorker['answer'] = loads) {
  const made: FakeWorker[] = [];
  const createWorker = () => {
    const w = new FakeWorker();
    w.answer = answer;
    made.push(w);
    return w;
  };
  return { made, createWorker };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('loadSpeechModel', () => {
  it('sends the files to a new worker and reports each step until the model is up', async () => {
    const { made, createWorker } = workers();
    const onStatus = vi.fn();
    const engine = await loadSpeechModel(FILES, { createWorker, onStatus });
    expect(engine.name).toBe('Whisper base');
    expect(made[0].sent).toEqual([{ type: 'load', files: FILES }]);
    expect(onStatus.mock.calls).toEqual([
      [{ step: 'checking', file: 'config.json', index: 0, count: 6 }],
      [{ step: 'starting' }],
    ]);
  });

  it('passes on the worker’s refusal and stops it', async () => {
    const { made, createWorker } = workers((_m, w) => w.emit({ type: 'load-error', code: 'wrong-file', message: 'x is not it' }));
    await expect(loadSpeechModel(FILES, { createWorker })).rejects.toMatchObject({ code: 'wrong-file', message: 'x is not it' });
    expect(made[0].terminated).toBe(true);
  });

  it('says the runtime failed when the worker itself errors', async () => {
    const { createWorker } = workers((_m, w) => w.fail('SyntaxError'));
    await expect(loadSpeechModel(FILES, { createWorker })).rejects.toMatchObject({
      code: 'runtime-failed',
      message: 'The speech worker stopped: SyntaxError',
    });
    const quiet = workers((_m, w) => w.onerror?.({} as ErrorEvent));
    await expect(loadSpeechModel(FILES, { createWorker: quiet.createWorker })).rejects.toThrow('The speech worker stopped.');
  });
});

/** A worker that loads, then answers a transcription with `script`. */
function transcribing(script: (message: Extract<ToSpeechWorker, { type: 'transcribe' }>, w: FakeWorker) => void) {
  return workers((message, w) => {
    loads(message, w);
    if (message.type === 'transcribe') script(message, w);
  });
}

describe('engine.transcribe', () => {
  const samples = new Float32Array(16000);

  it('sends the samples and language, streams segments and progress, and resolves when done', async () => {
    const segment = { start: 0, end: 1, text: 'hello' };
    const { made, createWorker } = transcribing((m, w) => {
      w.emit({ type: 'segment', id: m.id + 1, segment: { start: 9, end: 9, text: 'another run' } });
      w.emit({ type: 'load-progress', step: 'starting' });
      w.emit({ type: 'segment', id: m.id, segment });
      w.emit({ type: 'progress', id: m.id, done: 1, total: 1 });
      w.emit({ type: 'done', id: m.id, stopped: false });
    });
    const engine = await loadSpeechModel(FILES, { createWorker });
    const onSegment = vi.fn();
    const onProgress = vi.fn();
    const result = await engine.transcribe(samples, 'en-US', { onSegment, onProgress });
    expect(result).toEqual({ segments: [segment], stopped: false });
    expect(onSegment).toHaveBeenCalledWith(segment);
    expect(onProgress).toHaveBeenCalledWith(1, 1);
    expect(made[0].sent[1]).toEqual({ type: 'transcribe', id: 1, samples, language: 'en-US' });
    // A second run gets the next id, on the same worker.
    await engine.transcribe(samples, 'en-US');
    expect(made).toHaveLength(1);
    expect(made[0].sent[2]).toMatchObject({ type: 'transcribe', id: 2 });
  });

  it('rejects with the worker’s error', async () => {
    const { createWorker } = transcribing((m, w) => w.emit({ type: 'error', id: m.id, code: 'unsupported-language', message: 'no' }));
    const engine = await loadSpeechModel(FILES, { createWorker });
    await expect(engine.transcribe(samples, 'tlh')).rejects.toMatchObject({ code: 'unsupported-language' });
  });

  it('refuses a second run while one is going, and does nothing for an already aborted signal', async () => {
    const { made, createWorker } = transcribing(() => {});
    const engine = await loadSpeechModel(FILES, { createWorker });
    void engine.transcribe(samples, 'en');
    await vi.waitFor(() => expect(made[0].sent).toHaveLength(2));
    await expect(engine.transcribe(samples, 'en')).rejects.toThrow('already running');
    const aborted = AbortSignal.abort();
    expect(made[0].sent).toHaveLength(2);
    engine.dispose();
    const fresh = await loadSpeechModel(FILES, { createWorker });
    expect(await fresh.transcribe(samples, 'en', { signal: aborted })).toEqual({ segments: [], stopped: true });
  });

  it('asks the worker to stop, and keeps what it answers', async () => {
    const { made, createWorker } = transcribing((m, w) => w.emit({ type: 'segment', id: m.id, segment: { start: 0, end: 1, text: 'a' } }));
    const engine = await loadSpeechModel(FILES, { createWorker });
    const controller = new AbortController();
    const run = engine.transcribe(samples, 'en', { signal: controller.signal });
    await vi.waitFor(() => expect(made[0].sent).toHaveLength(2));
    made[0].answer = (m, w) => {
      if (m.type === 'cancel') w.emit({ type: 'done', id: m.id, stopped: true });
    };
    controller.abort();
    expect(await run).toEqual({ segments: [{ start: 0, end: 1, text: 'a' }], stopped: true });
    expect(made[0].sent[2]).toEqual({ type: 'cancel', id: 1 });
    expect(made[0].terminated).toBe(false);
  });

  it('terminates a worker that does not answer Stop in time, keeps the segments, and starts a new one next time', async () => {
    vi.useFakeTimers();
    // The first run hangs after one segment (a long encoder pass); later runs finish.
    const { made, createWorker } = transcribing((m, w) => {
      w.emit({ type: 'segment', id: m.id, segment: { start: 0, end: 2, text: 'kept' } });
      if (m.id > 1) w.emit({ type: 'done', id: m.id, stopped: false });
    });
    const engine = await loadSpeechModel(FILES, { createWorker });
    const controller = new AbortController();
    const run = engine.transcribe(samples, 'en', { signal: controller.signal });
    await vi.waitFor(() => expect(made[0].sent).toHaveLength(2));
    controller.abort();
    await vi.advanceTimersByTimeAsync(STOP_GRACE_MS - 1);
    expect(made[0].terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await run).toEqual({ segments: [{ start: 0, end: 2, text: 'kept' }], stopped: true });
    expect(made[0].terminated).toBe(true);

    expect(await engine.transcribe(samples, 'en')).toEqual({ segments: [{ start: 0, end: 2, text: 'kept' }], stopped: false });
    expect(made).toHaveLength(2);
    expect(made[1].sent.map((m) => m.type)).toEqual(['load', 'transcribe']);
  });

  it('hears a Stop pressed while a new worker is still starting', async () => {
    // The first worker died, so the next run starts a new one; Stop lands before it is up.
    let release: () => void = () => {};
    const { made, createWorker } = workers((m, w) => {
      if (m.type === 'load' && made.length === 1) loads(m, w);
      else if (m.type === 'load') release = () => loads(m, w);
      else if (m.type === 'transcribe') w.emit({ type: 'done', id: m.id, stopped: false });
    });
    const engine = await loadSpeechModel(FILES, { createWorker });
    made[0].fail();
    const controller = new AbortController();
    const run = engine.transcribe(samples, 'en', { signal: controller.signal });
    await vi.waitFor(() => expect(made).toHaveLength(2));
    controller.abort();
    release();
    expect(await run).toEqual({ segments: [], stopped: true });
    expect(made[1].sent.map((m) => m.type)).toEqual(['load']);
    // The new worker stays up for the next run.
    expect(made[1].terminated).toBe(false);
    expect(await engine.transcribe(samples, 'en')).toEqual({ segments: [], stopped: false });
  });

  it('says when a worker is up: after the first load and after each restart (ESCSUITE-621)', async () => {
    const { made, createWorker } = transcribing((m, w) => w.emit({ type: 'done', id: m.id, stopped: false }));
    const order: string[] = [];
    const engine = await loadSpeechModel(FILES, {
      createWorker,
      onStatus: (s) => order.push(s.step),
      onReady: () => order.push('ready'),
    });
    expect(order).toEqual(['checking', 'starting', 'ready']);
    made[0].fail();
    await engine.transcribe(samples, 'en');
    expect(order).toEqual(['checking', 'starting', 'ready', 'checking', 'starting', 'ready']);
    // Up before the transcription is sent to the new worker.
    expect(made[1].sent.map((m) => m.type)).toEqual(['load', 'transcribe']);
  });

  it('settles a run whose new worker is let go of before it is up (ESCSUITE-621)', async () => {
    // Stop during a restart ends the run on screen at once, which offers
    // "Forget speech model" while the new worker still checks the folder.
    // Disposing then must settle the run, or the next one waits for it forever.
    const { made, createWorker } = workers((m, w) => {
      if (m.type === 'load' && made.length === 1) loads(m, w);
      else if (m.type === 'load') w.emit({ type: 'load-progress', step: 'checking', file: 'config.json', index: 0, count: 6 });
    });
    const engine = await loadSpeechModel(FILES, { createWorker });
    made[0].fail();
    const controller = new AbortController();
    const run = engine.transcribe(samples, 'en', { signal: controller.signal });
    await vi.waitFor(() => expect(made).toHaveLength(2));
    controller.abort();
    engine.dispose();
    expect(made[1].terminated).toBe(true);
    await expect(run).rejects.toMatchObject({ code: 'runtime-failed' });
    // A late message from the terminated worker changes nothing.
    made[1].emit({ type: 'loaded', name: 'Whisper base' });
  });

  it('rejects, and starts afresh next time, when the worker dies mid-run', async () => {
    const { made, createWorker } = transcribing((_m, w) => w.fail('out of memory'));
    const engine = await loadSpeechModel(FILES, { createWorker });
    await expect(engine.transcribe(samples, 'en')).rejects.toMatchObject({
      code: 'runtime-failed',
      message: 'The speech worker stopped: out of memory',
    });
    expect(made[0].terminated).toBe(true);
    await expect(engine.transcribe(samples, 'en')).rejects.toBeDefined();
    expect(made).toHaveLength(2);
  });

  it('starts afresh after the worker dies while idle', async () => {
    const { made, createWorker } = transcribing((m, w) => w.emit({ type: 'done', id: m.id, stopped: false }));
    const engine = await loadSpeechModel(FILES, { createWorker });
    made[0].fail();
    expect(made[0].terminated).toBe(true);
    await engine.transcribe(samples, 'en');
    expect(made).toHaveLength(2);
  });

  it('dispose terminates the worker', async () => {
    const { made, createWorker } = workers();
    (await loadSpeechModel(FILES, { createWorker })).dispose();
    expect(made[0].terminated).toBe(true);
  });
});

describe('createSpeechWorker', () => {
  it('starts the speech worker module', () => {
    const constructed: unknown[][] = [];
    vi.stubGlobal(
      'Worker',
      class {
        constructor(...args: unknown[]) {
          constructed.push(args);
        }
      }
    );
    createSpeechWorker();
    expect(String(constructed[0][0])).toMatch(/workers\/speechWorker\.ts(\?|$)/);
    expect(constructed[0][1]).toEqual({ type: 'module' });
  });
});
