// Greedy decoding of one Whisper window, with Whisper's own timestamp rules
// (ESCSUITE-607). The model is behind `DecoderSteps`, so this file is plain
// arithmetic over logits and the tests drive it with scripted ones.
//
// Each step, before the most likely token is taken (openai/whisper's
// `SuppressTokens`, `SuppressBlank` and `ApplyTimestampRules`):
// - the generation config's `suppress_tokens` and every special token but
//   end-of-text (language, task, start-of-transcript, no-speech,
//   no-timestamps) are never taken; at the first step neither are
//   `begin_suppress_tokens` (a bare space, end-of-text);
// - the first token is a timestamp, at most `max_initial_timestamp_index`
//   (1 s) into the window;
// - timestamps come in pairs: after a lone timestamp comes text or a second
//   timestamp; after a pair, text or end-of-text, never a third;
// - timestamps never go back, and a segment is never empty;
// - when all timestamps together are likelier than the likeliest text token,
//   a timestamp is taken.
// A window ends at end-of-text, at `maxTokens` (224, half the decoder's 448
// positions, as openai/whisper's `sample_len`), or when its tail starts to
// repeat (`repetitionStart`). It never conditions on the previous window's
// text, so one window's mistake does not carry into the next.

export interface WhisperTokenIds {
  /** <|startoftranscript|> */
  sot: number;
  /** <|endoftext|>: the first special id; text ids are below it. */
  eot: number;
  /** <|transcribe|> */
  transcribe: number;
  /** <|notimestamps|> */
  noTimestamps: number;
  /** <|nospeech|>, the id just before <|notimestamps|> in Whisper's multilingual vocabulary. */
  noSpeech: number;
  /** <|0.00|>; each id after it is 0.02 s later. */
  timestampBegin: number;
  /** The latest the first timestamp may be, in 0.02 s steps. */
  maxInitialTimestampIndex: number;
  /** Never taken. */
  suppress: readonly number[];
  /** Never taken first. */
  beginSuppress: readonly number[];
  /** `<|en|>` and so on, to their ids. */
  langToId: Readonly<Record<string, number>>;
}

/** Seconds per timestamp step. */
export const TIMESTAMP_SECONDS = 0.02;
/** The most tokens one window may add after its prompt. */
export const MAX_WINDOW_TOKENS = 224;

const isIdList = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every((v) => Number.isInteger(v) && v >= 0);

/**
 * The ids decoding needs, read from `generation_config.json`. Throws when a
 * field is missing or of the wrong kind: the file is pinned by its SHA-256,
 * so that only happens for a manifest entry pointing at another model.
 */
export function tokenIdsFromGenerationConfig(generation: unknown): WhisperTokenIds {
  const g = (generation ?? {}) as Record<string, unknown>;
  const int = (key: string): number => {
    const value = g[key];
    if (!Number.isInteger(value)) throw new Error(`generation_config.json has no ${key}.`);
    return value as number;
  };
  const tasks = (g.task_to_id ?? {}) as Record<string, unknown>;
  const langs = g.lang_to_id;
  if (!Number.isInteger(tasks.transcribe)) throw new Error('generation_config.json has no task_to_id.transcribe.');
  if (!langs || typeof langs !== 'object' || !Object.values(langs).every((v) => Number.isInteger(v))) {
    throw new Error('generation_config.json has no lang_to_id.');
  }
  const suppress = g.suppress_tokens;
  const beginSuppress = g.begin_suppress_tokens;
  if (!isIdList(suppress) || !isIdList(beginSuppress)) throw new Error('generation_config.json has no suppress_tokens.');
  const noTimestamps = int('no_timestamps_token_id');
  return {
    sot: int('decoder_start_token_id'),
    eot: int('eos_token_id'),
    transcribe: tasks.transcribe as number,
    noTimestamps,
    noSpeech: noTimestamps - 1,
    timestampBegin: noTimestamps + 1,
    maxInitialTimestampIndex: int('max_initial_timestamp_index'),
    suppress,
    beginSuppress,
    langToId: langs as Record<string, number>,
  };
}

/** BCP 47 primary subtags whose Whisper code differs. */
const WHISPER_LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  nb: 'no',
  iw: 'he',
  in: 'id',
  jv: 'jw',
  fil: 'tl',
};

/**
 * The language token for a BCP 47 tag such as `en-US` (its primary subtag),
 * or `null` when Whisper does not know that language.
 */
export function whisperLanguageId(tag: string, langToId: Readonly<Record<string, number>>): number | null {
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  const code = WHISPER_LANGUAGE_ALIASES[primary] ?? primary;
  const id = langToId[`<|${code}|>`];
  return Number.isInteger(id) ? id : null;
}

/** log(sum(exp(x))) over x[from, to). */
function logSumExp(x: Float32Array, from: number, to: number): number {
  let max = -Infinity;
  for (let i = from; i < to; i++) if (x[i] > max) max = x[i];
  if (max === -Infinity) return -Infinity;
  let sum = 0;
  for (let i = from; i < to; i++) sum += Math.exp(x[i] - max);
  return max + Math.log(sum);
}

function maxOf(x: Float32Array, from: number, to: number): number {
  let max = -Infinity;
  for (let i = from; i < to; i++) if (x[i] > max) max = x[i];
  return max;
}

/** The probability of `id` under `logits`, before any rule. */
export function probabilityOf(logits: Float32Array, id: number): number {
  return Math.exp(logits[id] - logSumExp(logits, 0, logits.length));
}

/**
 * Apply the rules above to the logits for the token after `tokens` (the
 * window's own tokens so far, prompt excluded), in place.
 */
export function applyTokenRules(logits: Float32Array, tokens: readonly number[], ids: WhisperTokenIds): void {
  const { eot, timestampBegin: tb } = ids;
  const n = logits.length;
  for (const id of ids.suppress) if (id < n) logits[id] = -Infinity;
  for (let id = eot + 1; id < tb && id < n; id++) logits[id] = -Infinity;
  if (tokens.length === 0) for (const id of ids.beginSuppress) if (id < n) logits[id] = -Infinity;

  const last = tokens.length >= 1 && tokens[tokens.length - 1] >= tb;
  const penultimate = tokens.length < 2 || tokens[tokens.length - 2] >= tb;
  if (last) {
    if (penultimate) logits.fill(-Infinity, tb, n);
    else logits.fill(-Infinity, 0, eot);
  }
  let lastTimestamp = -1;
  for (const t of tokens) if (t >= tb) lastTimestamp = t;
  if (lastTimestamp >= 0) {
    // Never back in time; after a segment's text, its end is later than its start.
    const from = last && !penultimate ? lastTimestamp : lastTimestamp + 1;
    logits.fill(-Infinity, tb, Math.min(from, n));
  }
  if (tokens.length === 0) {
    logits.fill(-Infinity, 0, tb);
    logits.fill(-Infinity, Math.min(n, tb + ids.maxInitialTimestampIndex + 1), n);
  }
  if (logSumExp(logits, tb, n) > maxOf(logits, 0, tb)) logits.fill(-Infinity, 0, tb);
}

/**
 * Where the tail of `tokens` starts repeating a block of 1 to 32 tokens: the
 * index just past the block's first copy, when the tail is that block at least
 * four times over (and at least 12 tokens); otherwise -1. Whisper can loop on
 * music or noise; this cuts the loop to one copy.
 */
export function repetitionStart(tokens: readonly number[]): number {
  const n = tokens.length;
  for (let p = 1; p <= 32; p++) {
    const span = Math.max(4 * p, 12);
    if (span > n) break;
    let periodic = true;
    for (let i = n - span; i < n - p; i++) {
      if (tokens[i] !== tokens[i + p]) {
        periodic = false;
        break;
      }
    }
    if (periodic) return n - span + p;
  }
  return -1;
}

/** The model, one call per step. */
export interface DecoderSteps {
  /** Run the whole prompt. `sot` is the logits at the start-of-transcript position, `last` at the prompt's end. */
  first(prompt: readonly number[]): Promise<{ sot: Float32Array; last: Float32Array }>;
  /** Run one more token; the logits for the token after it. */
  next(token: number): Promise<Float32Array>;
}

export interface WindowResult {
  /** The window's tokens, prompt and end-of-text excluded. */
  tokens: number[];
  /** Mean log-probability of the tokens taken (end-of-text included). */
  avgLogProb: number;
  /** The probability of <|nospeech|> at the start of the window. */
  noSpeechProb: number;
  /** True when `shouldStop` ended it early. */
  stopped: boolean;
}

export interface DecodeWindowOptions {
  maxTokens?: number;
  /**
   * Awaited before each step. The worker passes a macrotask yield here, so a
   * Stop message is delivered between steps (ESCSUITE-607 review): a
   * microtask would not let it in.
   */
  beforeStep?: () => Promise<void>;
  /** Checked after `beforeStep`; true ends the window as it stands. */
  shouldStop?: () => boolean;
}

/** The prompt for one window: start of transcript, the language, transcribe (timestamps on). */
export function windowPrompt(ids: WhisperTokenIds, languageId: number): number[] {
  return [ids.sot, languageId, ids.transcribe];
}

/** Decode one window greedily. */
export async function decodeWindow(
  steps: DecoderSteps,
  prompt: readonly number[],
  ids: WhisperTokenIds,
  options: DecodeWindowOptions = {}
): Promise<WindowResult> {
  const maxTokens = options.maxTokens ?? MAX_WINDOW_TOKENS;
  const { sot, last } = await steps.first(prompt);
  const noSpeechProb = probabilityOf(sot, ids.noSpeech);
  let logits = last;
  const tokens: number[] = [];
  let sumLogProb = 0;
  let taken = 0;
  let stopped = false;
  for (;;) {
    applyTokenRules(logits, tokens, ids);
    let best = 0;
    for (let i = 1; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
    sumLogProb += logits[best] - logSumExp(logits, 0, logits.length);
    taken++;
    if (best === ids.eot) break;
    tokens.push(best);
    const repeat = repetitionStart(tokens);
    if (repeat >= 0) {
      tokens.length = repeat;
      break;
    }
    if (tokens.length >= maxTokens) break;
    await options.beforeStep?.();
    if (options.shouldStop?.()) {
      stopped = true;
      break;
    }
    logits = await steps.next(best);
  }
  return { tokens, avgLogProb: sumLogProb / taken, noSpeechProb, stopped };
}
