/**
 * A toy Whisper vocabulary and scripted decoders for the speech-model suites
 * (ESCSUITE-607): text 0-9, then the special ids, then timestamps 17-77
 * (0.00-1.20 s).
 */
import type { DecoderSteps, WhisperTokenIds } from '../core/speechModel/whisperDecode';

export const IDS: WhisperTokenIds = {
  eot: 10,
  sot: 11,
  transcribe: 14,
  noSpeech: 15,
  noTimestamps: 16,
  timestampBegin: 17,
  maxInitialTimestampIndex: 50,
  suppress: [3],
  beginSuppress: [0, 10],
  langToId: { '<|en|>': 12, '<|fr|>': 13 },
};
export const V = 78;
export const TS = (steps: number) => IDS.timestampBegin + steps;

/** Logits that favour `id` (strongly), everything else equal. */
export function favour(id: number, strength = 10): Float32Array {
  const x = new Float32Array(V);
  x[id] = strength;
  return x;
}

/** A decoder that answers each step with the next of `script`, recording what it was fed. */
export function scripted(script: Float32Array[], sot: Float32Array = new Float32Array(V)) {
  const fed: number[] = [];
  let prompt: readonly number[] = [];
  let i = 0;
  const steps: DecoderSteps = {
    async first(p) {
      prompt = p;
      return { sot, last: script[i++] ?? favour(IDS.eot) };
    },
    async next(token) {
      fed.push(token);
      return script[i++] ?? favour(IDS.eot);
    },
  };
  return { steps, fed, prompt: () => prompt };
}

/** Start-of-transcript logits whose <|nospeech|> probability is `p`. */
export function noSpeechLogits(p: number): Float32Array {
  const x = new Float32Array(V);
  // softmax: e^a / (e^a + (V - 1)) = p
  x[IDS.noSpeech] = Math.log((p * (V - 1)) / (1 - p));
  return x;
}

/** A detokenizer for the toy vocabulary: text id n is the word "wn". */
export function toyDetokenize(tokens: readonly number[]): string {
  return tokens
    .filter((t) => t < IDS.eot)
    .map((t) => ` w${t}`)
    .join('');
}
