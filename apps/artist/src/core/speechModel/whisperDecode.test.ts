import { describe, expect, it } from 'vitest';
import generation from './__fixtures__/whisperBaseGeneration.json';
import {
  MAX_WINDOW_TOKENS,
  applyTokenRules,
  decodeWindow,
  probabilityOf,
  repetitionStart,
  tokenIdsFromGenerationConfig,
  whisperLanguageId,
  windowPrompt,
} from './whisperDecode';
import { IDS, TS, V, favour, scripted } from '../../test/toyWhisper';

describe('tokenIdsFromGenerationConfig', () => {
  it("reads Whisper base's ids", () => {
    const ids = tokenIdsFromGenerationConfig(generation);
    expect(ids).toMatchObject({
      sot: 50258,
      eot: 50257,
      transcribe: 50359,
      noTimestamps: 50363,
      noSpeech: 50362,
      timestampBegin: 50364,
      maxInitialTimestampIndex: 50,
    });
    expect(ids.langToId['<|en|>']).toBe(50259);
    expect(ids.suppress).toContain(50362);
    expect(ids.beginSuppress).toEqual([220, 50257]);
  });

  it('refuses a config without the ids it needs', () => {
    expect(() => tokenIdsFromGenerationConfig(null)).toThrow('task_to_id.transcribe');
    const g = generation as Record<string, unknown>;
    expect(() => tokenIdsFromGenerationConfig({ ...g, lang_to_id: undefined })).toThrow('lang_to_id');
    expect(() => tokenIdsFromGenerationConfig({ ...g, lang_to_id: { '<|en|>': 'x' } })).toThrow('lang_to_id');
    expect(() => tokenIdsFromGenerationConfig({ ...g, suppress_tokens: ['x'] })).toThrow('suppress_tokens');
    expect(() => tokenIdsFromGenerationConfig({ ...g, begin_suppress_tokens: undefined })).toThrow('suppress_tokens');
    expect(() => tokenIdsFromGenerationConfig({ ...g, no_timestamps_token_id: undefined })).toThrow('no_timestamps_token_id');
  });
});

describe('whisperLanguageId', () => {
  const langs = tokenIdsFromGenerationConfig(generation).langToId;
  it('maps a BCP 47 tag by its primary subtag', () => {
    expect(whisperLanguageId('en-US', langs)).toBe(50259);
    expect(whisperLanguageId('fr_CA', langs)).toBe(langs['<|fr|>']);
    expect(whisperLanguageId(' DE ', langs)).toBe(langs['<|de|>']);
  });
  it("maps the tags whose Whisper code differs", () => {
    expect(whisperLanguageId('nb-NO', langs)).toBe(langs['<|no|>']);
    expect(whisperLanguageId('iw', langs)).toBe(langs['<|he|>']);
    expect(whisperLanguageId('in', langs)).toBe(langs['<|id|>']);
    expect(whisperLanguageId('jv', langs)).toBe(langs['<|jw|>']);
    expect(whisperLanguageId('fil-PH', langs)).toBe(langs['<|tl|>']);
  });
  it('answers null for a language Whisper lacks', () => {
    expect(whisperLanguageId('chr', langs)).toBeNull();
    expect(whisperLanguageId('', langs)).toBeNull();
  });
});

describe('applyTokenRules', () => {
  const ones = () => new Float32Array(V).fill(1);
  it('starts with a timestamp no later than the maximum initial one, never a suppressed or special id', () => {
    const x = ones();
    applyTokenRules(x, [], IDS);
    for (let i = 0; i < IDS.timestampBegin; i++) expect(x[i]).toBe(-Infinity);
    for (let i = IDS.timestampBegin; i <= TS(50); i++) expect(x[i]).toBe(1);
    for (let i = TS(51); i < V; i++) expect(x[i]).toBe(-Infinity);
  });

  it('keeps suppressed and special ids out later too, but allows end-of-text', () => {
    // Text and end-of-text are made likely, so the timestamp-mass rule leaves them alone.
    const x = ones();
    x[0] = 10;
    x[IDS.eot] = 10;
    applyTokenRules(x, [TS(0), 1], IDS);
    expect(x[3]).toBe(-Infinity);
    for (let i = IDS.eot + 1; i < IDS.timestampBegin; i++) expect(x[i]).toBe(-Infinity);
    expect(x[IDS.eot]).toBe(10);
    expect(x[0]).toBe(10);
  });

  it('after a lone timestamp allows end-of-text or a later-or-equal timestamp, not text', () => {
    const x = ones();
    x[IDS.eot] = 10;
    applyTokenRules(x, [TS(0), 1, 2, TS(10)], IDS);
    for (let i = 0; i < IDS.eot; i++) expect(x[i]).toBe(-Infinity);
    expect(x[IDS.eot]).toBe(10);
    expect(x[TS(9)]).toBe(-Infinity);
    expect(x[TS(10)]).toBe(1);
  });

  it('after a pair of timestamps allows text, not a third timestamp', () => {
    const x = ones();
    applyTokenRules(x, [TS(0), 1, TS(10), TS(10)], IDS);
    for (let i = IDS.timestampBegin; i < V; i++) expect(x[i]).toBe(-Infinity);
    expect(x[1]).toBe(1);
  });

  it('after text, the closing timestamp is later than the opening one', () => {
    const x = ones();
    applyTokenRules(x, [TS(5), 1], IDS);
    expect(x[TS(5)]).toBe(-Infinity);
    expect(x[TS(6)]).toBe(1);
  });

  it('takes a timestamp when all timestamps together are likelier than any text', () => {
    const x = new Float32Array(V);
    x[1] = 2;
    for (let i = IDS.timestampBegin; i < V; i++) x[i] = 0;
    applyTokenRules(x, [TS(0), 2], IDS);
    expect(x[1]).toBe(-Infinity);
    const y = new Float32Array(V);
    y[1] = 20;
    applyTokenRules(y, [TS(0), 2], IDS);
    expect(y[1]).toBe(20);
  });
});

describe('repetitionStart', () => {
  it('finds a tail that repeats a block four times or more and cuts it to one copy', () => {
    expect(repetitionStart([9, 1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3])).toBe(4);
    expect(repetitionStart([5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5])).toBe(1);
  });
  it('lets short or broken repeats be', () => {
    expect(repetitionStart([1, 2, 1, 2, 1, 2])).toBe(-1);
    expect(repetitionStart([5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5])).toBe(-1);
    expect(repetitionStart([1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2, 3, 4])).toBe(-1);
  });
});

describe('decodeWindow', () => {
  it('feeds the prompt, then each token taken, and stops at end-of-text', async () => {
    const { steps, fed, prompt } = scripted([favour(TS(0)), favour(1), favour(2), favour(TS(25)), favour(IDS.eot)]);
    const result = await decodeWindow(steps, windowPrompt(IDS, 12), IDS);
    expect(prompt()).toEqual([11, 12, 14]);
    expect(result.tokens).toEqual([TS(0), 1, 2, TS(25)]);
    expect(fed).toEqual([TS(0), 1, 2, TS(25)]);
    expect(result.stopped).toBe(false);
    expect(result.avgLogProb).toBeLessThan(0);
    expect(result.avgLogProb).toBeGreaterThan(-0.01);
  });

  it('reports the no-speech probability from the start-of-transcript position', async () => {
    const sot = new Float32Array(V);
    sot[IDS.noSpeech] = Math.log(3 * (V - 1));
    const { steps } = scripted([favour(IDS.eot)], sot);
    const result = await decodeWindow(steps, windowPrompt(IDS, 12), IDS);
    expect(result.noSpeechProb).toBeCloseTo(0.75, 5);
    expect(probabilityOf(favour(4, 0), 4)).toBeCloseTo(1 / V, 6);
  });

  it('stops at the token cap without end-of-text', async () => {
    const script = [favour(TS(0)), ...Array.from({ length: 10 }, (_, i) => favour(i % 2 ? 1 : 2))];
    const { steps } = scripted(script);
    const result = await decodeWindow(steps, [11, 12, 14], IDS, { maxTokens: 5 });
    expect(result.tokens).toHaveLength(5);
    expect(MAX_WINDOW_TOKENS).toBe(224);
  });

  it('cuts a loop to one copy and ends the window', async () => {
    const script = [favour(TS(0)), ...Array.from({ length: 20 }, () => favour(7))];
    const { steps } = scripted(script);
    const result = await decodeWindow(steps, [11, 12, 14], IDS);
    expect(result.tokens).toEqual([TS(0), 7]);
  });

  it('yields before every step and ends early when told to stop', async () => {
    const { steps, fed } = scripted([favour(TS(0)), favour(1), favour(2), favour(4), favour(IDS.eot)]);
    let yields = 0;
    const result = await decodeWindow(steps, [11, 12, 14], IDS, {
      beforeStep: async () => {
        yields++;
      },
      shouldStop: () => yields >= 2,
    });
    expect(result.stopped).toBe(true);
    expect(result.tokens).toEqual([TS(0), 1]);
    expect(fed).toEqual([TS(0)]);
  });
});
