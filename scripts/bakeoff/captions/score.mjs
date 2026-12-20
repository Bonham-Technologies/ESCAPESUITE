/**
 * The captions bake-off's scorer (ESCSUITE-615): pure functions, no model and
 * no I/O but `folderBytes`. Every number on docs/model-bakeoff.md is computed
 * here from a model's transcripts and the dataset's references.
 *
 * - **Normalisation** before any comparison: Unicode NFKC, case-folded,
 *   apostrophes unified to `'` and kept only between letters (`don't`,
 *   `l'hôtel`), every other punctuation mark and symbol replaced by a space,
 *   whitespace collapsed. Numerals are left as written: the references spell
 *   numbers out, so a model that writes "1837" for "eighteen thirty seven" is
 *   charged for it (the results page says so).
 * - **Word error rate**: word-level Levenshtein distance (substitutions +
 *   deletions + insertions) over the number of reference words. Insertions
 *   count, so it can pass 100 %. A set's WER sums the errors and the reference
 *   words of all its clips (not a mean of per-clip rates).
 * - **Character error rate**: the same over the characters of the normalised
 *   text, single spaces included. Reported for every language; it is the
 *   primary measure for a language written without spaces (none in v1).
 * - **Timing error**: reference segments matched in order to the model's
 *   segments by largest overlap; the mean absolute start and end error in ms
 *   over the matched ones, with the unmatched counted on both sides. Only for
 *   an item with reference times and a model that returns segments; otherwise
 *   "not measured".
 * - **Real-time factor**: processing seconds over audio seconds (lower is
 *   faster; 0.1 is ten times faster than real time).
 */
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const APOSTROPHES = /[\u2019\u2018\u02bc\u0060\u00b4\u2032]/g

/** Normalise a transcript for scoring (see the header). */
export function normalise(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(APOSTROPHES, "'")
    .replace(/(?<=\p{L})'(?=\p{L})/gu, '\u0000') // keep in-word apostrophes
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\u0000/g, "'")
    .replace(/\s+/gu, ' ')
    .trim()
}

/** The normalised words of a transcript. */
export const words = (text) => {
  const n = normalise(text)
  return n ? n.split(' ') : []
}

/**
 * Levenshtein alignment of two token arrays: the distance and how it splits
 * into substitutions, deletions (reference tokens missing) and insertions.
 */
export function editCounts(reference, hypothesis) {
  const r = reference.length
  const h = hypothesis.length
  // cost[j], plus per-cell operation counts, one row at a time.
  let prev = Array.from({ length: h + 1 }, (_, j) => ({ d: j, s: 0, del: 0, ins: j }))
  for (let i = 1; i <= r; i++) {
    const row = [{ d: i, s: 0, del: i, ins: 0 }]
    for (let j = 1; j <= h; j++) {
      const same = reference[i - 1] === hypothesis[j - 1]
      const diag = prev[j - 1]
      const up = prev[j] // deletion
      const left = row[j - 1] // insertion
      const options = [
        { d: diag.d + (same ? 0 : 1), s: diag.s + (same ? 0 : 1), del: diag.del, ins: diag.ins },
        { d: up.d + 1, s: up.s, del: up.del + 1, ins: up.ins },
        { d: left.d + 1, s: left.s, del: left.del, ins: left.ins + 1 },
      ]
      row.push(options.reduce((best, o) => (o.d < best.d ? o : best)))
    }
    prev = row
  }
  const last = prev[h]
  return { distance: last.d, substitutions: last.s, deletions: last.del, insertions: last.ins, referenceLength: r }
}

/** Word errors of one transcript: `{ errors, referenceWords, wer }` with wer in % (null when the reference is empty). */
export function wordErrors(reference, hypothesis) {
  const c = editCounts(words(reference), words(hypothesis))
  return { errors: c.distance, referenceWords: c.referenceLength, wer: c.referenceLength ? (100 * c.distance) / c.referenceLength : null, ...c }
}

/** Character errors of one transcript, on the normalised text with single spaces. */
export function charErrors(reference, hypothesis) {
  const c = editCounts([...normalise(reference)], [...normalise(hypothesis)])
  return { errors: c.distance, referenceChars: c.referenceLength, cer: c.referenceLength ? (100 * c.distance) / c.referenceLength : null }
}

/** Pooled error rate in % over clips: sum of errors over sum of reference units. */
export function pooledRate(results, errorsKey = 'errors', lengthKey = 'referenceWords') {
  let errors = 0
  let length = 0
  for (const r of results) {
    errors += r[errorsKey]
    length += r[lengthKey]
  }
  return length ? (100 * errors) / length : null
}

const overlap = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))

/**
 * Match reference segments to hypothesis segments, in order: each reference
 * segment takes the not-yet-used hypothesis segment after the last match that
 * overlaps it most. Returns the matched pairs and the mean absolute start and
 * end errors in ms, or `measured: false` when either side has no segments.
 */
export function timingError(referenceSegments, hypothesisSegments) {
  if (!referenceSegments?.length || !hypothesisSegments?.length) {
    return { measured: false, reason: !referenceSegments?.length ? 'no reference times' : 'model returned no segments' }
  }
  const hyp = [...hypothesisSegments].sort((a, b) => a.start - b.start)
  const pairs = []
  let next = 0
  for (const ref of referenceSegments) {
    let best = -1
    let bestOverlap = 0
    for (let j = next; j < hyp.length; j++) {
      const o = overlap(ref, hyp[j])
      if (o > bestOverlap) {
        best = j
        bestOverlap = o
      }
    }
    if (best >= 0) {
      pairs.push({ reference: ref, hypothesis: hyp[best] })
      next = best + 1
    }
  }
  const mean = (f) => (pairs.length ? pairs.reduce((n, p) => n + f(p), 0) / pairs.length : null)
  const startMs = mean((p) => Math.abs(p.hypothesis.start - p.reference.start) * 1000)
  const endMs = mean((p) => Math.abs(p.hypothesis.end - p.reference.end) * 1000)
  return {
    measured: pairs.length > 0,
    reason: pairs.length ? undefined : 'no segment overlapped a reference segment',
    matched: pairs.length,
    unmatchedReference: referenceSegments.length - pairs.length,
    unmatchedHypothesis: hyp.length - pairs.length,
    meanStartErrorMs: startMs,
    meanEndErrorMs: endMs,
    meanErrorMs: pairs.length ? (startMs + endMs) / 2 : null,
  }
}

/** Real-time factor: processing time over audio time. */
export function realTimeFactor(processingSeconds, audioSeconds) {
  if (!(audioSeconds > 0)) throw new Error('audio length must be positive')
  return processingSeconds / audioSeconds
}

/** Total bytes of the files under `path` (a file or a folder, recursively). */
export function folderBytes(path) {
  const st = statSync(path)
  if (!st.isDirectory()) return st.size
  return readdirSync(path).reduce((n, name) => n + folderBytes(join(path, name)), 0)
}

/** The English conditions the headline score pools. */
export const ENGLISH_CONDITIONS = ['en-clean', 'en-noisy', 'en-accented', 'en-timing']

/** Primary language subtag of a BCP 47 tag (`en-GB` to `en`). */
export const primaryLanguage = (tag) => String(tag).split('-')[0].toLowerCase()

/**
 * Score one model's transcripts against the dataset.
 *
 * `items` are the dataset's items; `outputs` maps item id to
 * `{ text, segments?, seconds }` or `{ skipped: '<reason>' }`. Returns per-item
 * rows, pooled WER/CER by condition and by language (primary subtag), the
 * English headline
 * (word accuracy = max(0, 100 - WER) over every English clip, insertions
 * included), the timing error and the real-time factor.
 */
export function scoreRun(items, outputs) {
  const perItem = []
  for (const item of items) {
    const out = outputs[item.id]
    if (!out || out.skipped) {
      perItem.push({ id: item.id, condition: item.condition, language: item.language, lang: primaryLanguage(item.language), skipped: out?.skipped ?? 'no output' })
      continue
    }
    const w = wordErrors(item.reference, out.text)
    const c = charErrors(item.reference, out.text)
    const timing = item.segments ? timingError(item.segments, out.segments) : null
    perItem.push({
      id: item.id,
      condition: item.condition,
      language: item.language,
      lang: primaryLanguage(item.language),
      hypothesis: out.text,
      errors: w.errors,
      referenceWords: w.referenceWords,
      wer: w.wer,
      charErrors: c.errors,
      referenceChars: c.referenceChars,
      cer: c.cer,
      seconds: out.seconds,
      audioSeconds: item.duration_s,
      timing,
    })
  }
  const scored = perItem.filter((r) => !r.skipped)
  const group = (key) => {
    const out = {}
    for (const value of [...new Set(perItem.map((r) => r[key]))]) {
      const all = perItem.filter((r) => r[key] === value)
      const done = all.filter((r) => !r.skipped)
      out[value] = done.length
        ? {
            clips: done.length,
            words: done.reduce((n, r) => n + r.referenceWords, 0),
            wer: pooledRate(done),
            cer: pooledRate(done, 'charErrors', 'referenceChars'),
          }
        : { clips: 0, words: all.reduce((n, r) => n + words(items.find((i) => i.id === r.id).reference).length, 0), notMeasured: all[0].skipped }
    }
    return out
  }
  const english = scored.filter((r) => ENGLISH_CONDITIONS.includes(r.condition))
  const englishItems = perItem.filter((r) => ENGLISH_CONDITIONS.includes(r.condition))
  const englishWer = english.length === englishItems.length && english.length ? pooledRate(english) : null
  const timings = scored.filter((r) => r.timing).map((r) => r.timing)
  const measuredTimings = timings.filter((t) => t.measured)
  const processing = scored.reduce((n, r) => n + (r.seconds ?? 0), 0)
  const audio = scored.reduce((n, r) => n + r.audioSeconds, 0)
  return {
    perItem,
    byCondition: group('condition'),
    byLanguage: group('lang'),
    englishWer,
    englishWordAccuracy: englishWer === null ? null : Math.max(0, 100 - englishWer),
    timing: measuredTimings.length
      ? {
          measured: true,
          matched: measuredTimings.reduce((n, t) => n + t.matched, 0),
          unmatchedReference: measuredTimings.reduce((n, t) => n + t.unmatchedReference, 0),
          unmatchedHypothesis: measuredTimings.reduce((n, t) => n + t.unmatchedHypothesis, 0),
          meanStartErrorMs: measuredTimings.reduce((n, t) => n + t.meanStartErrorMs * t.matched, 0) / measuredTimings.reduce((n, t) => n + t.matched, 0),
          meanEndErrorMs: measuredTimings.reduce((n, t) => n + t.meanEndErrorMs * t.matched, 0) / measuredTimings.reduce((n, t) => n + t.matched, 0),
        }
      : { measured: false, reason: timings[0]?.reason ?? 'no item with reference times was scored' },
    realTimeFactor: audio > 0 ? realTimeFactor(processing, audio) : null,
    processingSeconds: processing,
    audioSeconds: audio,
  }
}
