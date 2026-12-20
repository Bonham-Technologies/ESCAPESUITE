/**
 * ESCSUITE-615: the captions model bake-off (`scripts/bakeoff/captions/`).
 *
 * The scorer on hand-worked cases, the committed clips (their SHA-256, format,
 * size caps and licences), the candidates, the suite manifest against the
 * bake-off manifest schema, the ledger rows' rules, and the runner end to end
 * on a generated one-second clip with the stub adapter. No network, no model
 * download, no real model: the real adapters are never run here.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { mixAtSnr, pinkNoise, rms, seededRandom, trimSilence, revisionOfAssetLink, PICKS, TIMING } from './bakeoff/captions/make-dataset.mjs'
import {
  appendProblems,
  csvLine,
  LEDGER_COLUMNS,
  ledgerProblems,
  ledgerText,
  parseCsv,
  readLedger,
  rowFor,
} from './bakeoff/captions/ledger.mjs'
import {
  charErrors,
  editCounts,
  normalise,
  pooledRate,
  realTimeFactor,
  scoreRun,
  timingError,
  wordErrors,
  words,
} from './bakeoff/captions/score.mjs'
import { decodeWav, encodeWav, toFloat32, toInt16 } from './bakeoff/captions/wav.mjs'
import { fetchCommands } from './bakeoff/captions/adapters/model-files.mjs'
import { harnessCommit } from './bakeoff/captions/run.mjs'
import { recognizerConfig, segmentsFromTokens } from './bakeoff/captions/adapters/sherpa-onnx.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const suiteDir = join(root, 'scripts/bakeoff/captions')
const datasetDir = join(suiteDir, 'dataset')
const read = (path) => readFileSync(join(root, path), 'utf8')
const json = (path) => JSON.parse(read(path))
const dataset = json('scripts/bakeoff/captions/dataset/items.json')
const manifest = json('scripts/bakeoff/captions/manifest.json')
const candidates = json('scripts/bakeoff/captions/candidates.json')
const schema = json('scripts/bakeoff/suite-manifest.schema.json')

// ------------------------------------------------------------------ scorer

test('normalisation: NFKC, case-folded, apostrophes kept only inside words, punctuation gone, numerals kept', () => {
  assert.equal(normalise('  Last night, Mr. Robertson said he was DELIGHTED!  '), 'last night mr robertson said he was delighted')
  assert.equal(normalise('It\u2019s l\u2019hôtel — d\u2019accord?'), "it's l'hôtel d'accord")
  assert.equal(normalise("'quoted' words'"), 'quoted words')
  assert.equal(normalise('se disait-il'), 'se disait il')
  assert.equal(normalise('ﬁnal Ｆｕｌｌ'), 'final full') // NFKC folds the ligature and full-width letters
  assert.equal(normalise('In 1837, 20%'), 'in 1837 20')
  assert.equal(normalise('Straße'), 'straße')
  assert.deepEqual(words(''), [])
  assert.deepEqual(words('  ...  '), [])
})

test('word error rate, hand-worked: substitutions, deletions and insertions all count', () => {
  // the cat sat on the mat -> the cat sit on mat: 1 substitution (sat/sit), 1 deletion (the).
  const a = wordErrors('the cat sat on the mat', 'The cat sit on mat.')
  assert.deepEqual([a.substitutions, a.deletions, a.insertions, a.errors, a.referenceWords], [1, 1, 0, 2, 6])
  assert.equal(a.wer.toFixed(4), (200 / 6).toFixed(4))
  // One inserted word.
  const b = wordErrors('the cat sat on the mat', 'the cat sat on the mat today')
  assert.deepEqual([b.insertions, b.errors], [1, 1])
  // Nothing heard: every reference word deleted.
  assert.equal(wordErrors('one two three', '').wer, 100)
  // Insertions can take WER past 100 %.
  assert.equal(wordErrors('yes', 'no no no').wer, 300)
  assert.equal(wordErrors('', 'anything').wer, null)
  assert.equal(editCounts(['a', 'b'], ['a', 'b']).distance, 0)
})

test('character error rate counts characters of the normalised text, spaces included', () => {
  assert.deepEqual(charErrors('abc', 'abd'), { errors: 1, referenceChars: 3, cer: 100 / 3 })
  assert.equal(charErrors('a b', 'ab').errors, 1) // the space is a character
  assert.equal(charErrors('Hello, World', 'hello world').cer, 0)
})

test('a set pools errors and reference words over its clips, not per-clip rates', () => {
  // 1 error in 1 word and 0 in 9: pooled 10 %, where a mean of rates would say 50 %.
  assert.equal(pooledRate([{ errors: 1, referenceWords: 1 }, { errors: 0, referenceWords: 9 }]), 10)
  assert.equal(pooledRate([]), null)
})

test('timing error: segments matched in order by overlap, mean absolute start and end error, unmatched counted', () => {
  const reference = [{ start: 0, end: 1 }, { start: 2, end: 3 }]
  const t = timingError(reference, [{ start: 0.1, end: 1.2 }, { start: 2, end: 2.9 }, { start: 4, end: 5 }])
  assert.equal(t.measured, true)
  assert.equal(t.matched, 2)
  assert.equal(t.unmatchedReference, 0)
  assert.equal(t.unmatchedHypothesis, 1)
  assert.equal(Math.round(t.meanStartErrorMs), 50) // 100 and 0
  assert.equal(Math.round(t.meanEndErrorMs), 150) // 200 and 100
  assert.equal(Math.round(t.meanErrorMs), 100)
  // A hypothesis that overlaps the second reference segment only: the first is unmatched.
  const u = timingError(reference, [{ start: 2.5, end: 3.5 }])
  assert.deepEqual([u.matched, u.unmatchedReference, Math.round(u.meanStartErrorMs)], [1, 1, 500])
  // In order: a hypothesis segment used once cannot be matched again.
  const v = timingError([{ start: 0, end: 1 }, { start: 1, end: 2 }], [{ start: 0, end: 2 }])
  assert.deepEqual([v.matched, v.unmatchedReference], [1, 1])
  assert.equal(timingError(reference, []).measured, false)
  assert.equal(timingError(reference, null).reason, 'model returned no segments')
  assert.equal(timingError([], [{ start: 0, end: 1 }]).reason, 'no reference times')
})

test('real-time factor is processing time over audio time', () => {
  assert.equal(realTimeFactor(5, 10), 0.5)
  assert.equal(realTimeFactor(30, 10), 3)
  assert.throws(() => realTimeFactor(1, 0))
})

test('scoreRun: the English headline pools every English clip, other languages unsupported are "not measured"', () => {
  const items = [
    { id: 'a', condition: 'en-clean', language: 'en-US', reference: 'one two three four', duration_s: 2 },
    { id: 'b', condition: 'en-noisy', language: 'en-US', reference: 'five six', duration_s: 2 },
    { id: 'c', condition: 'en-timing', language: 'en-US', reference: 'seven eight', duration_s: 4, segments: [{ start: 0, end: 1, text: 'seven' }, { start: 2, end: 3, text: 'eight' }] },
    { id: 'd', condition: 'de', language: 'de-DE', reference: 'eins zwei', duration_s: 2 },
  ]
  const outputs = {
    a: { text: 'one two three four', seconds: 1 },
    b: { text: 'five sex extra', seconds: 1 }, // 1 substitution + 1 insertion
    c: { text: 'seven eight', segments: [{ start: 0.1, end: 1, text: 'seven' }, { start: 2, end: 3.1, text: 'eight' }], seconds: 2 },
    d: { skipped: 'model has no de' },
  }
  const r = scoreRun(items, outputs)
  assert.equal(r.englishWer, 25) // 2 errors in 8 English words
  assert.equal(r.englishWordAccuracy, 75)
  assert.equal(r.byCondition['en-noisy'].wer, 100)
  assert.equal(r.byCondition.de.notMeasured, 'model has no de')
  assert.equal(r.byLanguage.de.notMeasured, 'model has no de')
  assert.equal(r.byLanguage.en.clips, 3)
  assert.equal(r.realTimeFactor, 0.5) // 4 s over 8 s, the skipped clip left out
  assert.equal(r.timing.matched, 2)
  assert.equal(Math.round(r.timing.meanStartErrorMs), 50)
  // Accuracy is floored at 0, and a skipped English clip means no headline at all.
  assert.equal(scoreRun(items.slice(0, 1), { a: { text: 'x y z w q r s t u', seconds: 1 } }).englishWordAccuracy, 0)
  assert.equal(scoreRun(items.slice(0, 2), { a: { text: 'one', seconds: 1 }, b: { skipped: 'model has no en' } }).englishWordAccuracy, null)
})

test('sherpa-onnx segments split at token gaps and join BPE word pieces', () => {
  const result = {
    tokens: ['\u2581HE', 'L', 'LO', '\u2581WORLD', '\u2581AGAIN'],
    timestamps: [0.0, 0.08, 0.16, 0.4, 2.0],
  }
  assert.deepEqual(segmentsFromTokens(result), [
    { start: 0, end: 0.48, text: 'HELLO WORLD' },
    { start: 2, end: 2.08, text: 'AGAIN' },
  ])
  assert.deepEqual(segmentsFromTokens({ tokens: ['a'], timestamps: [] }), [])
  assert.equal(segmentsFromTokens({ tokens: ['\u2581a'], timestamps: [1], durations: [0.5] })[0].end, 1.5)
})

test('each sherpa-onnx model kind gets its own config, one CPU thread, greedy search', () => {
  const byKind = Object.fromEntries(candidates.candidates.filter((c) => c.runtime === 'sherpa-onnx').map((c) => [c.sherpa.kind, c]))
  const paths = new Proxy({}, { get: (_, role) => `/m/${String(role)}` })
  const moon = recognizerConfig(byKind.moonshine, paths)
  assert.deepEqual(Object.keys(moon.modelConfig.moonshine), ['preprocessor', 'encoder', 'uncachedDecoder', 'cachedDecoder'])
  const tdt = recognizerConfig(byKind['nemo-transducer'], paths)
  assert.equal(tdt.modelConfig.modelType, 'nemo_transducer')
  const canary = recognizerConfig(byKind.canary, paths, 'fr')
  assert.deepEqual([canary.modelConfig.canary.srcLang, canary.modelConfig.canary.tgtLang], ['fr', 'fr'])
  for (const config of [moon, tdt, canary]) {
    assert.equal(config.modelConfig.numThreads, 1)
    assert.equal(config.modelConfig.provider, 'cpu')
    assert.equal(config.decodingMethod, 'greedy_search')
  }
})

// ------------------------------------------------------------------ audio

test('WAV round trip, and anything but 16-bit mono PCM is refused', () => {
  const samples = new Int16Array([0, 1, -1, 32767, -32768, 1234])
  const wav = encodeWav(samples, 16000)
  assert.equal(wav.length, 44 + 12)
  const back = decodeWav(wav)
  assert.equal(back.sampleRate, 16000)
  assert.deepEqual([...back.samples], [...samples])
  const stereo = Buffer.from(wav)
  stereo.writeUInt16LE(2, 22)
  assert.throws(() => decodeWav(stereo), /16-bit mono PCM/)
  assert.throws(() => decodeWav(Buffer.from('not a wav file at all')), /RIFF/)
  assert.deepEqual([...toInt16(toFloat32(samples))], [...samples])
  assert.deepEqual([...toInt16(new Float32Array([2, -2]))], [32767, -32768])
})

test("the dataset builder's noise is seeded, unit RMS, mixed at the stated SNR; silence is trimmed to the margin", () => {
  assert.deepEqual([...pinkNoise(8, 3)], [...pinkNoise(8, 3)])
  assert.notDeepEqual([...pinkNoise(8, 3)], [...pinkNoise(8, 4)])
  assert.ok(Math.abs(rms(pinkNoise(16000, 1)) - 1) < 1e-6)
  const random = seededRandom(7)
  const speech = Float32Array.from({ length: 16000 }, () => (random() * 2 - 1) * 0.3)
  const noise = pinkNoise(16000, 1)
  const mixed = mixAtSnr(speech, noise, 5)
  const added = mixed.map((v, i) => v - speech[i])
  assert.ok(Math.abs(20 * Math.log10(rms(speech) / rms(added)) - 5) < 1e-3)
  const padded = new Float32Array(16000 * 3)
  padded.fill(0.5, 16000, 32000) // 1 s of sound between 1 s of silence on each side
  assert.equal(trimSilence(padded, 0.1).length, 16000 + 2 * 1600)
  assert.equal(revisionOfAssetLink('https://x/cached-assets/a/b/--/71cacbfb7e2354c4226d01e70d77d5fca3d04ba1/--/clean/test/0/audio/audio.flac?Expires=1'), '71cacbfb7e2354c4226d01e70d77d5fca3d04ba1')
})

// ------------------------------------------------------------------ dataset

const ALLOWED_LICENCES = ['CC-BY-4.0', 'CC0-1.0']
const transcriptionLanguages = () => {
  const source = read('apps/artist/src/core/transcriptionLanguage.ts')
  const block = source.slice(source.indexOf('export const TRANSCRIPTION_LANGUAGES'), source.indexOf('] as const'))
  return [...block.matchAll(/'([a-z]{2}-[A-Z]{2})'/g)].map((m) => m[1])
}

test('every clip is committed, matches its SHA-256 and is 16 kHz mono 16-bit PCM of the recorded length', () => {
  assert.equal(dataset.items.length, 30)
  assert.equal(new Set(dataset.items.map((i) => i.id)).size, dataset.items.length)
  for (const item of dataset.items) {
    const bytes = readFileSync(join(datasetDir, item.file))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256, item.file)
    assert.equal(bytes.length, item.bytes, item.file)
    const { sampleRate, samples } = decodeWav(bytes)
    assert.equal(sampleRate, 16000, item.file)
    assert.equal(Math.round((samples.length / 16000) * 1000) / 1000, item.duration_s, item.file)
    assert.ok(item.reference.trim(), `${item.id} has no reference`)
  }
})

test('the dataset is under its caps: at most 6 MB and 190 s in all, 12 s a clip (the timing item 30 s)', () => {
  const bytes = dataset.items.reduce((n, i) => n + i.bytes, 0)
  const seconds = dataset.items.reduce((n, i) => n + i.duration_s, 0)
  assert.ok(bytes <= 6_000_000, `${bytes} bytes`)
  assert.ok(seconds <= 190, `${seconds} s`)
  for (const item of dataset.items) assert.ok(item.duration_s <= (item.condition === 'en-timing' ? 30 : 12), `${item.id}: ${item.duration_s} s`)
})

test('the sets: clean, noisy and accented English, a timing item, and three languages ARTIST offers', () => {
  const count = (c) => dataset.items.filter((i) => i.condition === c).length
  assert.deepEqual(
    ['en-clean', 'en-noisy', 'en-accented', 'en-timing', 'de', 'fr', 'es'].map(count),
    [8, 8, 4, 1, 3, 3, 3]
  )
  const offered = transcriptionLanguages()
  assert.ok(offered.length >= 10, 'could not read TRANSCRIPTION_LANGUAGES')
  for (const item of dataset.items) assert.ok(offered.includes(item.language), `${item.id}: ${item.language} is not a language ARTIST offers`)
  assert.equal(manifest.dataset.items, dataset.items.length)
  assert.equal(dataset.items.length, PICKS.length + 1)
})

test('the timing item has exact, ordered reference segments from clips used nowhere else', () => {
  const timing = dataset.items.find((i) => i.condition === 'en-timing')
  assert.equal(timing.segments.length, 4)
  let last = 0
  for (const s of timing.segments) {
    assert.ok(s.start >= last && s.end > s.start && s.end <= timing.duration_s, JSON.stringify(s))
    last = s.end
  }
  assert.equal(timing.reference, timing.segments.map((s) => s.text).join(' '))
  const used = new Set(dataset.items.filter((i) => i !== timing).flatMap((i) => i.source.map((s) => s.item)))
  for (const s of timing.source) assert.ok(!used.has(s.item), `${s.item} is used twice`)
  assert.deepEqual(timing.source.map((s) => s.item), TIMING.parts.map((p) => p.rowId))
})

test('every clip and source is under an allowed licence, cited with its card, and SOURCES.md attributes them', () => {
  const sources = read('scripts/bakeoff/captions/dataset/SOURCES.md')
  for (const item of dataset.items) {
    assert.ok(ALLOWED_LICENCES.includes(item.licence), `${item.id}: ${item.licence}`)
    assert.ok(item.changes, `${item.id} does not say what was changed`)
    for (const s of item.source) {
      assert.ok(ALLOWED_LICENCES.includes(s.licence), `${item.id}: ${s.licence}`)
      assert.match(s.url, /^https:\/\/huggingface\.co\/datasets\//)
      assert.ok(sources.includes(s.url), `SOURCES.md does not cite ${s.url}`)
      assert.ok(sources.includes(s.dataset.replace(/ ASR corpus| \(MLS\)| 0\.92/g, '')), `SOURCES.md does not name ${s.dataset}`)
      if (s.revision) assert.ok(sources.includes(s.revision), `SOURCES.md does not give revision ${s.revision}`)
    }
  }
  assert.match(manifest.dataset.licence, /CC-BY-4\.0/)
  assert.match(sources, /agree not\s+to attempt to determine the identity/)
  for (const item of dataset.items.filter((i) => i.condition === 'en-accented')) {
    assert.deepEqual(Object.keys(item.source[0]).sort(), ['accent', 'dataset', 'item', 'licence', 'revision', 'url', 'via'])
  }
})

test('.gitattributes keeps text files LF and marks the clips binary', () => {
  const attributes = read('.gitattributes').split('\n')
  assert.ok(attributes.includes('* text=auto eol=lf'))
  assert.ok(attributes.includes('*.wav binary'))
})

// ------------------------------------------------------------------ manifest and candidates

/** A small JSON Schema validator for the keywords the bake-off manifest schema uses. */
function validate(schemaNode, value, path = '$') {
  const errors = []
  const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v)
  const is = (t, v) => (t === 'number' ? typeof v === 'number' : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t)
  const known = new Set(['$schema', '$comment', 'title', 'type', 'required', 'properties', 'additionalProperties', 'const', 'enum', 'pattern', 'minLength', 'minimum', 'minItems', 'items', 'allOf', 'if', 'then'])
  for (const key of Object.keys(schemaNode)) if (!known.has(key)) errors.push(`${path}: schema keyword ${key} is not supported by this validator`)
  if (schemaNode.type && !is(schemaNode.type, value)) return [...errors, `${path}: expected ${schemaNode.type}, got ${typeOf(value)}`]
  if ('const' in schemaNode && value !== schemaNode.const) errors.push(`${path}: must be ${JSON.stringify(schemaNode.const)}`)
  if (schemaNode.enum && !schemaNode.enum.includes(value)) errors.push(`${path}: ${JSON.stringify(value)} is not one of ${schemaNode.enum.join(', ')}`)
  if (schemaNode.pattern && !new RegExp(schemaNode.pattern, 'u').test(value)) errors.push(`${path}: does not match ${schemaNode.pattern}`)
  if ('minLength' in schemaNode && [...value].length < schemaNode.minLength) errors.push(`${path}: shorter than ${schemaNode.minLength}`)
  if ('minimum' in schemaNode && value < schemaNode.minimum) errors.push(`${path}: below ${schemaNode.minimum}`)
  if ('minItems' in schemaNode && value.length < schemaNode.minItems) errors.push(`${path}: fewer than ${schemaNode.minItems} items`)
  if (schemaNode.items) value.forEach((v, i) => errors.push(...validate(schemaNode.items, v, `${path}[${i}]`)))
  if (typeOf(value) === 'object') {
    for (const key of schemaNode.required ?? []) if (!(key in value)) errors.push(`${path}: ${key} is required`)
    for (const [key, v] of Object.entries(value)) {
      if (schemaNode.properties?.[key]) errors.push(...validate(schemaNode.properties[key], v, `${path}.${key}`))
      else if (schemaNode.additionalProperties === false) errors.push(`${path}: ${key} is not allowed`)
    }
  }
  for (const sub of schemaNode.allOf ?? []) {
    if (sub.if && validate(sub.if, value, path).length === 0 && sub.then) {
      errors.push(...validate(sub.then, value, path))
    }
  }
  return errors
}

test('the vendored schema names its source commit and keeps only keywords this validator checks', () => {
  assert.match(schema.$comment, /suite-manifest\.schema\.json at commit 031dd1c, SHA-256 [0-9a-f]{64}/)
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
  assert.deepEqual(validate(schema, manifest).filter((e) => e.includes('not supported')), [])
})

test('the validator catches what the schema forbids', () => {
  const broken = structuredClone(manifest)
  broken.dataset.redistributable = false
  broken.dataset.personal_data = true
  delete broken.run_command
  broken.add_model_command = 'node run.mjs --model'
  broken.grader = { kind: 'rubric' }
  broken.settings.provider_routing.allow_fallbacks = true
  broken.surprise = 1
  const errors = validate(schema, broken)
  for (const expected of ['$.dataset.redistributable: must be true', '$.dataset.personal_data: must be false', '$: run_command is required', '$.add_model_command: does not match', '$.grader: rubric is required', '$.settings.provider_routing.allow_fallbacks: must be false', '$: surprise is not allowed']) {
    assert.ok(errors.some((e) => e.startsWith(expected)), `missing: ${expected}\n${errors.join('\n')}`)
  }
})

test('the suite manifest validates against the bake-off manifest schema', () => {
  assert.deepEqual(validate(schema, manifest), [])
  assert.equal(manifest.suite, 'escapesuite-captions')
  assert.equal(manifest.job, 'captions')
  assert.equal(manifest.unit, 'audio hour')
  assert.equal(manifest.grader.kind, 'metric')
  assert.deepEqual(manifest.settings, { temperature: 0, reasoning_effort: 'none', max_output_tokens: 448, provider_routing: { open_weight_providers: ['local'], allow_fallbacks: false } })
  assert.ok(existsSync(join(root, manifest.dataset.path, 'items.json')))
  assert.equal(dataset.suite, manifest.suite)
  assert.equal(dataset.dataset_version, manifest.suite_version)
  assert.equal(candidates.suite_version, manifest.suite_version)
})

test('the quality floor names a metric of the manifest, on its scale', () => {
  const metric = manifest.metrics.find((m) => m.name === manifest.quality_floor.metric)
  assert.ok(metric, `${manifest.quality_floor.metric} is not in metrics`)
  assert.equal(metric.higher_is_better, false)
  assert.ok(manifest.quality_floor.value > 0 && manifest.quality_floor.value < 100, 'a WER floor is a percentage')
  assert.ok(manifest.quality_floor.reason)
  assert.equal(new Set(manifest.metrics.map((m) => m.name)).size, manifest.metrics.length)
  assert.equal(manifest.metrics[0].name, 'english_word_accuracy')
})

test('every candidate cites its card and licence, pins its weights and has an adapter', () => {
  const adapters = ['artist-whisper', 'sherpa-onnx']
  assert.ok(candidates.candidates.length >= 6)
  for (const c of candidates.candidates) {
    assert.match(c.card, /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+$/, c.id)
    assert.match(c.card_revision, /^[0-9a-f]{40}$/, c.id)
    assert.ok(['Apache-2.0', 'MIT', 'CC-BY-4.0'].includes(c.licence), `${c.id}: ${c.licence}`)
    assert.deepEqual([c.open_weight, c.self_hostable], ['yes', 'yes'], c.id)
    assert.match(c.params_total, /^\d+(\.\d+)?[MB]$/, c.id)
    assert.equal(c.serve_memory_gb, '', `${c.id}: no card states a serving-memory figure`)
    assert.ok(c.quantisation, c.id)
    assert.ok(adapters.includes(c.runtime), `${c.id}: ${c.runtime}`)
    assert.ok(c.languages.includes('en'), c.id)
    assert.match(c.weights.revision, /^[0-9a-f]{40}$/, c.id)
    for (const f of c.weights.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/, `${c.id} ${f.path}`)
      assert.ok(Number.isInteger(f.bytes) && f.bytes > 0, `${c.id} ${f.path}`)
    }
    if (c.runtime === 'sherpa-onnx') assert.match(c.note, /not ARTIST's runtime/)
  }
  assert.ok(candidates.not_tested.every((c) => /^not tested/i.test(c.reason)), 'every model considered and not tested says why')
  for (const id of ['browser-chrome', 'browser-edge', 'browser-safari']) assert.ok(candidates.not_tested.some((c) => c.id === id), id)
})

test("whisper-base's pinned files are the ones ARTIST documents for its speech model folder", () => {
  const artist = json('apps/artist/src/core/speechModel/manifest.json')
  const base = candidates.candidates.find((c) => c.id === 'whisper-base')
  assert.equal(base.weights.repo, artist.source.model)
  assert.equal(base.weights.revision, artist.source.revision)
  for (const f of base.weights.files) {
    const documented = artist.files.find((a) => a.role === f.role)
    assert.deepEqual([f.bytes, f.sha256, f.path.split('/').at(-1)], [documented.bytes, documented.sha256, documented.name], f.role)
  }
})

test('--print-fetch commands fetch the pinned revision and check every SHA-256', () => {
  const tiny = candidates.candidates.find((c) => c.id === 'whisper-tiny')
  const commands = fetchCommands(tiny, '/models')
  for (const f of tiny.weights.files) {
    assert.ok(commands.includes(`https://huggingface.co/${tiny.weights.repo}/resolve/${tiny.weights.revision}/${f.path}`))
    assert.ok(commands.includes(`${f.sha256}  ${f.path.split('/').at(-1)}`))
  }
})

// ------------------------------------------------------------------ ledger

test('the ledger columns, in order', () => {
  assert.equal(
    LEDGER_COLUMNS.join(','),
    'date,test,role,model,provider,open_weight,self_hostable,reasoning_effort,runs,score,score_max,score_unit,hard_rule_violations,cost_usd,cost_per_unit,unit,grader,notes,source,suite,suite_version,harness_commit,licence,params_total,params_active,serve_memory_gb,quantisation'
  )
})

test('CSV fields with commas, quotes and line breaks round-trip', () => {
  const values = ['plain', 'a, b', 'say "hi"', 'two\nlines', '', '0']
  assert.deepEqual(parseCsv(csvLine(values) + '\n'), [values])
})

const goodResult = { englishWordAccuracy: 91.234, englishWer: 8.766, byCondition: { 'en-clean': { wer: 5 }, de: { notMeasured: 'model has no de' } }, byLanguage: { en: { cer: 3 } }, timing: { measured: false, reason: 'model returned no segments' }, realTimeFactor: 0.12 }
const goodRun = { date: '2026-12-20', suite: 'escapesuite-captions', suiteVersion: 1, harnessCommit: 'Bonham-Technologies/ESCAPESUITE@abc1234', cpu: 'test CPU', threads: 1, runtime: 'test', modelBytes: 1e6, peakRssMb: 100, loadSeconds: 1 }

test('a model row keeps every ledger rule; broken rows are caught', () => {
  const whisper = candidates.candidates.find((c) => c.id === 'whisper-small')
  const row = rowFor(whisper, goodResult, goodRun)
  assert.deepEqual(ledgerProblems(row), [])
  assert.deepEqual(Object.keys(row), LEDGER_COLUMNS)
  assert.equal(row.score, '91.23')
  assert.match(row.notes, /de not measured \(model has no de\)/)
  assert.match(row.notes, /caption timing error not measured/)
  const broken = (change) => ledgerProblems({ ...row, ...change })
  assert.ok(broken({ score: '101' }).some((p) => p.includes('outside')))
  assert.ok(broken({ runs: '0' }).some((p) => p.includes('runs')))
  assert.ok(broken({ date: '20/12/2026' }).some((p) => p.includes('date')))
  assert.ok(broken({ unit: '' }).some((p) => p.includes('cost_per_unit needs a unit')))
  assert.ok(broken({ cost_per_unit: '' }).some((p) => p.includes('cost_per_unit needs a unit')))
  assert.ok(broken({ open_weight: 'no' }).some((p) => p.includes('self-hostable without open weights')))
  assert.ok(broken({ open_weight: 'no', self_hostable: 'no' }).some((p) => p.includes('licence must be blank')))
  assert.ok(broken({ open_weight: '', notes: '' }).some((p) => p.includes('needs a note')))
  assert.ok(broken({ model: '' }).some((p) => p.includes('model is empty')))
  assert.throws(() => rowFor(whisper, { ...goodResult, englishWordAccuracy: null }, goodRun), /no English score/)
})

// ------------------------------------------------------------------ runner end to end

const RUN = join(suiteDir, 'run.mjs')
const runner = (args) => spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' })

function oneSecondDataset() {
  const dir = mkdtempSync(join(tmpdir(), 'captions-stub-'))
  mkdirSync(join(dir, 'audio'))
  const samples = toInt16(Float32Array.from({ length: 16000 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 440 * i) / 16000)))
  const wav = encodeWav(samples)
  writeFileSync(join(dir, 'audio', 'tone.wav'), wav)
  const item = (id, condition, language, reference) => ({ id, file: 'audio/tone.wav', sha256: createHash('sha256').update(wav).digest('hex'), bytes: wav.length, duration_s: 1, language, condition, reference, source: [], licence: 'CC0-1.0', changes: 'generated' })
  writeFileSync(
    join(dir, 'items.json'),
    JSON.stringify({ suite: 'escapesuite-captions', dataset_version: 1, items: [item('tone-en', 'en-clean', 'en-US', 'a test tone, not speech'), item('tone-de', 'de', 'de-DE', 'ein Testton')] })
  )
  return dir
}

test('the runner, end to end with the stub on a generated one-second clip: rows keep the ledger rules, --append joins the same version only, one row per model', () => {
  const dir = oneSecondDataset()
  try {
    const out = join(dir, 'out.csv')
    const base = ['--model', 'stub', '--dataset', dir, '--out', out, '--harness-commit', 'Bonham-Technologies/ESCAPESUITE@abc1234', '--date', '2026-12-20']
    const first = runner(base)
    assert.equal(first.status, 0, first.stderr)
    const { header, rows } = readLedger(out)
    assert.deepEqual(header, LEDGER_COLUMNS)
    assert.equal(rows.length, 1)
    for (const row of rows) assert.deepEqual(ledgerProblems(row), [])
    const [row] = rows
    assert.deepEqual(
      [row.test, row.role, row.runs, row.score, row.score_max, row.cost_usd, row.cost_per_unit, row.unit, row.suite, row.suite_version, row.reasoning_effort, row.date],
      ['bakeoff-escapesuite', 'captions', '1', '100.00', '100', '0', '0', 'audio hour', 'escapesuite-captions', '1', 'none', '2026-12-20']
    )
    assert.match(row.notes, /Harness check only/)
    const details = JSON.parse(readFileSync(join(dir, 'out.details.json'), 'utf8'))
    assert.equal(details.runs[0].result.perItem.length, 2)

    // Without --append an existing file is never written over.
    const again = runner(base)
    assert.equal(again.status, 2)
    assert.match(again.stderr, /exists: pass --append/)
    // With --append, rows of the same suite version join the file, but never a
    // second row for a model that already has one (one row per model, test and role).
    const twice = runner([...base, '--append'])
    assert.equal(twice.status, 2)
    assert.match(twice.stderr, /already has a row for/)
    assert.equal(readLedger(out).rows.length, 1)
    assert.deepEqual(appendProblems(out, 'escapesuite-captions', 1, ['another-model']), [])
    assert.equal(appendProblems(out, 'escapesuite-captions', 1, [readLedger(out).rows[0].model]).length, 1)

    // A file holding another suite version is refused.
    const other = join(dir, 'other.csv')
    writeFileSync(other, ledgerText([{ ...readLedger(out).rows[0], suite_version: '2' }]))
    const mixed = runner(['--model', 'stub', '--dataset', dir, '--out', other, '--append', '--harness-commit', 'Bonham-Technologies/ESCAPESUITE@abc1234'])
    assert.equal(mixed.status, 2)
    assert.match(mixed.stderr, /another suite or version/)
    assert.equal(readLedger(other).rows.length, 1)
    assert.equal(appendProblems(other, 'escapesuite-captions', 1).length, 1)
    assert.deepEqual(appendProblems(join(dir, 'none.csv'), 'escapesuite-captions', 1), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the runner refuses what would mix stub rows, other clips or missing models into results', () => {
  const stubToResults = runner(['--model', 'stub'])
  assert.equal(stubToResults.status, 2)
  assert.match(stubToResults.stderr, /stub rows never go in the results file/)
  const otherClips = runner(['--model', 'whisper-tiny', '--dataset', '/tmp', '--out', '/tmp/x.csv'])
  assert.match(otherClips.stderr, /--dataset is for the stub only/)
  assert.match(runner(['--model', 'whisper-medium', '--out', '/tmp/x.csv']).stderr, /listed as not tested/)
  assert.match(runner(['--model', 'nope', '--out', '/tmp/x.csv']).stderr, /no candidate nope/)
  assert.match(runner(['--model', 'stub', '--model', 'whisper-tiny', '--out', '/tmp/x.csv']).stderr, /the stub runs alone/)
})

test('harness_commit: results/ neither dirties the harness nor moves its commit, so --append runs keep one harness', () => {
  const repo = mkdtempSync(join(tmpdir(), 'captions-harness-'))
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout.trim()
  }
  try {
    git('init', '-q')
    const dir = join(repo, 'scripts', 'bakeoff', 'captions')
    mkdirSync(join(dir, 'results'), { recursive: true })
    writeFileSync(join(dir, 'score.mjs'), 'export {}\n')
    git('add', '.')
    git('commit', '-q', '-m', 'harness')
    const sha = git('log', '-1', '--format=%h')
    assert.deepEqual(harnessCommit(repo, dir), { commit: `Bonham-Technologies/ESCAPESUITE@${sha}`, dirty: false })
    // The first model's rows, uncommitted: the next --append run is not blocked.
    writeFileSync(join(dir, 'results', 'results-v1.csv'), 'date\n')
    assert.equal(harnessCommit(repo, dir).dirty, false)
    // Committed: the harness commit stays the harness's.
    git('add', '.')
    git('commit', '-q', '-m', 'rows')
    assert.deepEqual(harnessCommit(repo, dir), { commit: `Bonham-Technologies/ESCAPESUITE@${sha}`, dirty: false })
    // A change to the harness itself, even a new untracked file, is dirty.
    writeFileSync(join(dir, 'adapters.mjs'), 'export {}\n')
    assert.equal(harnessCommit(repo, dir).dirty, true)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('a model that cannot load gets no ledger row, and is reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'captions-empty-models-'))
  try {
    const out = join(dir, 'out.csv')
    // whisper-tiny with an empty models folder: its files are missing, so it fails before any model code runs.
    const r = runner(['--model', 'whisper-tiny', '--models-dir', dir, '--out', out, '--harness-commit', 'Bonham-Technologies/ESCAPESUITE@abc1234'])
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /whisper-tiny: failed to load or run, no ledger row: .*is missing/)
    assert.equal(existsSync(out), false)
    const details = JSON.parse(readFileSync(join(dir, 'out.details.json'), 'utf8'))
    assert.match(details.runs[0].failed, /is missing/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------------------------ results page

test('docs/model-bakeoff.md is the results page skeleton: what it measures, how to rerun, not run yet', () => {
  const page = read('docs/model-bakeoff.md')
  for (const heading of ['## Why on-device only', '## What it measures (suite version 1)', '### Best value, free choice', '### Best open-weight / self-host', '### Full table', '## Candidates', '### Considered and not tested', '## Run it']) {
    assert.ok(page.includes(heading), heading)
  }
  assert.match(page, /not run yet/i)
  assert.match(page, /\$0/)
  assert.match(page, /compute is the cost/i)
  assert.match(page, /Hosted\s+speech APIs are out of scope/)
  assert.ok(page.includes('--model stub'))
  assert.ok(page.includes(manifest.add_model_command.split(' --append')[0].replace('{model}', 'whisper-small')))
  for (const c of [...candidates.candidates, ...candidates.not_tested]) assert.ok(page.includes(`\`${c.id}\``), `${c.id} is not on the page`)
  // Word counts per set, as the scorer counts them.
  for (const condition of ['en-clean', 'en-noisy', 'en-accented', 'en-timing', 'de', 'fr', 'es']) {
    const n = dataset.items.filter((i) => i.condition === condition).reduce((sum, i) => sum + words(i.reference).length, 0)
    assert.match(page, new RegExp(`\\| \`${condition}\` \\| \\d+ \\| ${n} \\|`), `${condition}: ${n} words`)
  }
  assert.match(read('docs/reference/testing.md'), /\(\.\.\/model-bakeoff\.md\)/)
  assert.match(read('apps/artist/docs/reference/on-device-transcription.md'), /\(\.\.\/\.\.\/\.\.\/\.\.\/docs\/model-bakeoff\.md\)/)
})

test("ARTIST's engine is bundled outside the process whose peak memory is reported", async () => {
  const adapter = readFileSync(join(root, 'scripts', 'bakeoff', 'captions', 'adapters', 'artist-whisper.mjs'), 'utf8')
  const load = adapter.slice(adapter.indexOf('export async function load('))
  assert.ok(!/buildEngine\(|vite/.test(load.slice(0, load.indexOf('\n}\n'))), 'load() must not run Vite in the measuring process')
  const { importEngine } = await import('./bakeoff/captions/adapters/artist-whisper.mjs')
  await assert.rejects(importEngine(undefined), /no bundled ARTIST speech engine/)
  const { bundleEngineFor } = await import('./bakeoff/captions/run.mjs')
  assert.equal(bundleEngineFor([{ runtime: 'stub' }, { runtime: 'sherpa-onnx' }]), null)
})
