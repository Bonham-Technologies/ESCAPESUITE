#!/usr/bin/env node
/**
 * One-off builder of the captions bake-off's dataset (ESCSUITE-615). Kept for
 * the record and for the next suite version; the suite itself reads only the
 * committed files under `dataset/`, never the network.
 *
 *   node scripts/bakeoff/captions/make-dataset.mjs [--work <dir>] [--check]
 *
 * What it does, for every pick in `PICKS` below:
 *
 * 1. Fetches **one row** of the source dataset through the Hugging Face
 *    datasets-server rows API (`/rows?offset=<n>&length=1`), which answers the
 *    row's text and a link to that one clip: LibriSpeech, Multilingual
 *    LibriSpeech, and VCTK through a Parquet conversion of its release (its
 *    own Hugging Face repo is a loader script with no rows to serve, and
 *    DataShare refuses scripted downloads). No archive is ever downloaded.
 * 2. Checks the row is the one pinned here (its id, and the dataset revision
 *    the datasets-server link names).
 * 3. Decodes it to 16 kHz mono 16-bit PCM with **ffmpeg** (it must be on PATH;
 *    a system tool, not a dependency of the repo, because only this builder
 *    needs a FLAC/Opus decoder), trims silence at both ends to 0.1 s, and for
 *    the noisy picks mixes in seeded pink noise at 5 dB SNR.
 * 4. Writes `dataset/audio/<id>.wav` and `dataset/items.json` (sha256, bytes,
 *    duration, reference text, source and changes for every clip).
 *
 * The timing item joins four clips, used nowhere else, with known silences, so
 * the reference times of its four segments are exact.
 *
 * `--check` builds into the work folder and compares with the committed files
 * instead of writing them. Network: datasets-server.huggingface.co only. Scratch files go in `--work` (default: a folder in
 * the OS temp dir), never in the repo.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeWav, SAMPLE_RATE, toFloat32, toInt16 } from './wav.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const DATASET_DIR = join(HERE, 'dataset')

/** The suite version these clips belong to; a new set of clips is a new version. */
export const DATASET_VERSION = 1

export const SOURCES = {
  librispeech: {
    name: 'LibriSpeech ASR corpus',
    hf: 'openslr/librispeech_asr',
    revision: '71cacbfb7e2354c4226d01e70d77d5fca3d04ba1',
    card: 'https://huggingface.co/datasets/openslr/librispeech_asr',
    origin: 'https://www.openslr.org/12',
    licence: 'CC-BY-4.0',
    attribution: 'V. Panayotov, G. Chen, D. Povey and S. Khudanpur, "LibriSpeech: an ASR corpus based on public domain audio books", ICASSP 2015. Audio from LibriVox.',
  },
  mls: {
    name: 'Multilingual LibriSpeech (MLS)',
    hf: 'facebook/multilingual_librispeech',
    revision: '2e83e61823b4c47dcbcb1980bb88601274127609',
    card: 'https://huggingface.co/datasets/facebook/multilingual_librispeech',
    origin: 'https://www.openslr.org/94',
    licence: 'CC-BY-4.0',
    attribution: 'V. Pratap, Q. Xu, A. Sriram, G. Synnaeve and R. Collobert, "MLS: A Large-Scale Multilingual Dataset for Speech Research", Interspeech 2020. Audio from LibriVox.',
  },
  vctk: {
    name: 'CSTR VCTK Corpus 0.92',
    // The corpus's own Hugging Face repo is a loader script with no rows to
    // serve, and DataShare refuses scripted downloads, so the clips come from a
    // Parquet conversion of the same release (wav48_silence_trimmed, mic1),
    // one row at a time. That mirror's card states no licence; the licence is
    // the corpus's own, stated on its card and on DataShare.
    hf: 'sanchit-gandhi/vctk',
    revision: '73ef4ee7d49a6fed4ea1efd65f82b4c95faeb9de',
    mirror: 'https://huggingface.co/datasets/sanchit-gandhi/vctk',
    card: 'https://huggingface.co/datasets/CSTR-Edinburgh/vctk',
    origin: 'https://datashare.ed.ac.uk/handle/10283/3443',
    licence: 'CC-BY-4.0',
    attribution: 'J. Yamagishi, C. Veaux and K. MacDonald, "CSTR VCTK Corpus: English Multi-speaker Corpus for CSTR Voice Cloning Toolkit (version 0.92)", University of Edinburgh, The Centre for Speech Technology Research (CSTR), 2019.',
  },
}

/** Seconds of silence kept at each end of a clip after trimming. */
export const TRIM_MARGIN_S = 0.1
/** Signal-to-noise ratio of the noisy mixes, in dB, against the clip's own RMS. */
export const NOISE_SNR_DB = 5
/** Silences in the timing item: before the first clip, between clips, after the last. */
export const TIMING_GAPS_S = { lead: 1, between: 1.5, tail: 1 }

const ls = (config, offset, rowId) => ({ source: 'librispeech', config, split: 'test', offset, rowId })
const mls = (config, offset, rowId) => ({ source: 'mls', config, split: 'test', offset, rowId })
const vctk = (offset, speaker, utterance, accent) => ({ source: 'vctk', config: 'default', split: 'train', offset, speaker, utterance, accent })

/**
 * Every clip in the set. `offset` is the row's index in the datasets-server
 * split; `rowId` is the row's own id (VCTK: speaker, prompt and accent),
 * checked on fetch. Chosen by hand from short utterances (about 3 to 4 s in
 * English; MLS has nothing under 10 s), one speaker per clip within each
 * condition.
 */
export const PICKS = [
  // en-clean: LibriSpeech test-clean.
  { id: 'en-clean-01', language: 'en-US', condition: 'en-clean', ...ls('clean', 0, '6930-75918-0000') },
  { id: 'en-clean-02', language: 'en-US', condition: 'en-clean', ...ls('clean', 312, '2094-142345-0004') },
  { id: 'en-clean-03', language: 'en-US', condition: 'en-clean', ...ls('clean', 373, '3575-170457-0004') },
  { id: 'en-clean-04', language: 'en-US', condition: 'en-clean', ...ls('clean', 620, '8230-279154-0003') },
  { id: 'en-clean-05', language: 'en-US', condition: 'en-clean', ...ls('clean', 663, '7176-92135-0002') },
  { id: 'en-clean-06', language: 'en-US', condition: 'en-clean', ...ls('clean', 1830, '2300-131720-0014') },
  { id: 'en-clean-07', language: 'en-US', condition: 'en-clean', ...ls('clean', 2129, '4992-41797-0012') },
  { id: 'en-clean-08', language: 'en-US', condition: 'en-clean', ...ls('clean', 2486, '5683-32865-0003') },
  // en-noisy: LibriSpeech test-other as recorded, and test-clean with pink noise at 5 dB SNR.
  { id: 'en-noisy-01', language: 'en-US', condition: 'en-noisy', ...ls('other', 347, '8280-266249-0008') },
  { id: 'en-noisy-02', language: 'en-US', condition: 'en-noisy', ...ls('other', 1216, '6938-70848-0000') },
  { id: 'en-noisy-03', language: 'en-US', condition: 'en-noisy', ...ls('other', 1506, '3538-163619-0006') },
  { id: 'en-noisy-04', language: 'en-US', condition: 'en-noisy', ...ls('other', 1597, '8461-281231-0003') },
  { id: 'en-noisy-05', language: 'en-US', condition: 'en-noisy', noise: 1, ...ls('clean', 1242, '4077-13754-0001') },
  { id: 'en-noisy-06', language: 'en-US', condition: 'en-noisy', noise: 2, ...ls('clean', 1288, '1221-135767-0008') },
  { id: 'en-noisy-07', language: 'en-US', condition: 'en-noisy', noise: 3, ...ls('clean', 1529, '672-122797-0000') },
  { id: 'en-noisy-08', language: 'en-US', condition: 'en-noisy', noise: 4, ...ls('clean', 1868, '6829-68769-0010') },
  // en-accented: VCTK, four speakers with four different accents.
  { id: 'en-accented-01', language: 'en-GB', condition: 'en-accented', ...vctk(6774, 'p234', '032', 'Scottish') },
  { id: 'en-accented-02', language: 'en-GB', condition: 'en-accented', ...vctk(31068, 'p266', '030', 'Irish') },
  { id: 'en-accented-03', language: 'en-GB', condition: 'en-accented', ...vctk(18910, 'p251', '034', 'Indian') },
  { id: 'en-accented-04', language: 'en-GB', condition: 'en-accented', ...vctk(20428, 'p253', '036', 'Welsh') },
  // Non-English: MLS test, three speakers each.
  { id: 'de-01', language: 'de-DE', condition: 'de', ...mls('german', 819, '4748_2620_000070') },
  { id: 'de-02', language: 'de-DE', condition: 'de', ...mls('german', 1029, '4739_3957_000015') },
  { id: 'de-03', language: 'de-DE', condition: 'de', ...mls('german', 1835, '8450_6660_000074') },
  { id: 'fr-01', language: 'fr-FR', condition: 'fr', ...mls('french', 19, '1406_1028_000019') },
  { id: 'fr-02', language: 'fr-FR', condition: 'fr', ...mls('french', 1410, '2154_2576_000024') },
  { id: 'fr-03', language: 'fr-FR', condition: 'fr', ...mls('french', 1484, '7400_2928_000012') },
  { id: 'es-01', language: 'es-ES', condition: 'es', ...mls('spanish', 304, '12525_11991_000080') },
  { id: 'es-02', language: 'es-ES', condition: 'es', ...mls('spanish', 1306, '97_567_000029') },
  { id: 'es-03', language: 'es-ES', condition: 'es', ...mls('spanish', 1865, '7510_7613_000025') },
]

/** The timing item: four test-clean clips used nowhere else, joined with known silences. */
export const TIMING = {
  id: 'en-timing-01',
  language: 'en-US',
  condition: 'en-timing',
  parts: [ls('clean', 1800, '1188-133604-0029'), ls('clean', 2101, '4970-29093-0008'), ls('clean', 2180, '61-70968-0001'), ls('clean', 2411, '237-126133-0004')],
}

// ---------------------------------------------------------------- pure helpers

/** mulberry32: a small seeded PRNG, so the noise is the same on every build. */
export function seededRandom(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Pink (1/f) noise by Paul Kellet's refined filter over seeded white noise, unit RMS. */
export function pinkNoise(length, seed) {
  const random = seededRandom(seed)
  const out = new Float32Array(length)
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
  for (let i = 0; i < length; i++) {
    const white = random() * 2 - 1
    b0 = 0.99886 * b0 + white * 0.0555179
    b1 = 0.99332 * b1 + white * 0.0750759
    b2 = 0.969 * b2 + white * 0.153852
    b3 = 0.8665 * b3 + white * 0.3104856
    b4 = 0.55 * b4 + white * 0.5329522
    b5 = -0.7616 * b5 - white * 0.016898
    out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362
    b6 = white * 0.115926
  }
  const r = rms(out)
  for (let i = 0; i < length; i++) out[i] /= r
  return out
}

export function rms(samples) {
  let sum = 0
  for (const s of samples) sum += s * s
  return Math.sqrt(sum / Math.max(1, samples.length))
}

/** `speech` with `noise` (unit RMS) added at `snrDb` below the speech's RMS. */
export function mixAtSnr(speech, noise, snrDb) {
  const gain = rms(speech) / 10 ** (snrDb / 20)
  const out = new Float32Array(speech.length)
  for (let i = 0; i < speech.length; i++) out[i] = speech[i] + noise[i] * gain
  return out
}

/**
 * Trim leading and trailing silence: the first and last 10 ms frame whose RMS
 * is within 40 dB of the loudest frame, widened by `marginS` on each side.
 */
export function trimSilence(samples, marginS = TRIM_MARGIN_S, sampleRate = SAMPLE_RATE) {
  const frame = Math.round(sampleRate / 100)
  const levels = []
  for (let i = 0; i + frame <= samples.length; i += frame) levels.push(rms(samples.subarray(i, i + frame)))
  const peak = Math.max(...levels)
  const threshold = peak / 100
  const first = levels.findIndex((l) => l >= threshold)
  const last = levels.length - 1 - [...levels].reverse().findIndex((l) => l >= threshold)
  const margin = Math.round(marginS * sampleRate)
  const start = Math.max(0, first * frame - margin)
  const end = Math.min(samples.length, (last + 1) * frame + margin)
  return samples.slice(start, end)
}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex')

// ---------------------------------------------------------------- network

async function fetchOk(url, init) {
  const response = await fetch(url, init)
  if (!response.ok && response.status !== 206) throw new Error(`${response.status} ${response.statusText} for ${url.split('?')[0]}`)
  return response
}

/** One row of a Hugging Face dataset, by the datasets-server rows API. */
export async function fetchHfRow(dataset, config, split, offset) {
  const url = `https://datasets-server.huggingface.co/rows?dataset=${encodeURIComponent(dataset)}&config=${config}&split=${split}&offset=${offset}&length=1`
  const body = await (await fetchOk(url)).json()
  if (!body.rows?.length) throw new Error(`no row ${offset} in ${dataset} ${config}/${split}`)
  return body.rows[0].row
}

// ---------------------------------------------------------------- decoding

/** Any audio file to 16 kHz mono floats, by ffmpeg. */
export function decodeToPcm(path) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-acodec', 'pcm_s16le', '-'], {
    maxBuffer: 64 * 1024 * 1024,
  })
  return toFloat32(new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2))
}

async function download(url, path) {
  writeFileSync(path, Buffer.from(await (await fetchOk(url)).arrayBuffer()))
  return path
}

const audioSrc = (row) => {
  const audio = Array.isArray(row.audio) ? row.audio[0] : row.audio
  if (!audio?.src) throw new Error('row has no audio link')
  return audio.src
}

/** The dataset revision a datasets-server asset link names (`/--/<sha>/--/`). */
export const revisionOfAssetLink = (src) => src.match(/\/--\/([0-9a-f]{40})\/--\//)?.[1] ?? null

async function fetchHfClip(pick, work) {
  const source = SOURCES[pick.source]
  const row = await fetchHfRow(source.hf, pick.config, pick.split, pick.offset)
  if (row.id !== pick.rowId) throw new Error(`${source.hf} ${pick.config}/${pick.split} row ${pick.offset} is ${row.id}, expected ${pick.rowId}`)
  const src = audioSrc(row)
  const revision = revisionOfAssetLink(src)
  if (revision !== source.revision) throw new Error(`${source.hf} is now at ${revision}, pinned ${source.revision}: check the rows still match`)
  const ext = (src.split('?')[0].match(/\.(\w+)$/) ?? [, 'audio'])[1]
  const file = await download(src, join(work, `${pick.source}-${pick.rowId}.${ext}`))
  return { pcm: decodeToPcm(file), text: pick.source === 'mls' ? row.transcript : row.text }
}

/**
 * One VCTK clip from the Parquet mirror's row. Only the audio, the prompt
 * text and the accent label are used; the row's age, gender and region are
 * read by no code and kept nowhere.
 */
async function fetchVctkClip(pick, work) {
  const source = SOURCES.vctk
  const row = await fetchHfRow(source.hf, pick.config, pick.split, pick.offset)
  const name = `${pick.speaker}_${pick.utterance}_mic1.flac`
  if (!row.file?.endsWith(`/wav48_silence_trimmed/${pick.speaker}/${name}`)) throw new Error(`${source.hf} row ${pick.offset} is ${row.file}, expected ${name}`)
  if (row.accent !== pick.accent) throw new Error(`VCTK ${pick.speaker} is listed as ${row.accent}, expected ${pick.accent}`)
  const src = audioSrc(row)
  const revision = revisionOfAssetLink(src)
  if (revision !== source.revision) throw new Error(`${source.hf} is now at ${revision}, pinned ${source.revision}: check the rows still match`)
  const file = await download(src, join(work, `vctk-${name}`))
  return { pcm: decodeToPcm(file), text: row.text.trim() }
}

// ---------------------------------------------------------------- build

const seconds = (n) => Math.round((n / SAMPLE_RATE) * 1000) / 1000

function sourceRecord(pick) {
  const s = SOURCES[pick.source]
  if (pick.source === 'vctk') {
    return { dataset: s.name, item: `${pick.speaker}_${pick.utterance}_mic1`, accent: pick.accent, via: `${s.hf} row ${pick.offset}`, revision: s.revision, url: s.card, licence: s.licence }
  }
  return { dataset: s.name, item: pick.rowId, subset: `${pick.config}/${pick.split}`, revision: s.revision, url: s.card, licence: s.licence }
}

function clipEntry(pick, int16, reference, changes, extra = {}) {
  const wav = encodeWav(int16)
  return {
    wav,
    item: {
      id: pick.id,
      file: `audio/${pick.id}.wav`,
      sha256: sha256(wav),
      bytes: wav.length,
      duration_s: seconds(int16.length),
      language: pick.language,
      condition: pick.condition,
      reference,
      ...extra,
      source: Array.isArray(pick.sources) ? pick.sources : [sourceRecord(pick)],
      licence: SOURCES[pick.source ?? 'librispeech'].licence,
      changes,
    },
  }
}

export async function build(work) {
  const built = []
  const base = 'decoded to 16 kHz mono 16-bit PCM; silence at each end trimmed to 0.1 s'
  for (const pick of PICKS) {
    process.stderr.write(`${pick.id} `)
    if (pick.source === 'vctk') {
      const { pcm, text } = await fetchVctkClip(pick, work)
      built.push(clipEntry(pick, toInt16(trimSilence(pcm)), text, `${base} (from 48 kHz)`))
      continue
    }
    const { pcm, text } = await fetchHfClip(pick, work)
    let samples = trimSilence(pcm)
    let changes = base
    if (pick.noise) {
      samples = mixAtSnr(samples, pinkNoise(samples.length, pick.noise), NOISE_SNR_DB)
      changes += `; pink noise (seed ${pick.noise}) mixed in at ${NOISE_SNR_DB} dB SNR`
    }
    built.push(clipEntry(pick, toInt16(samples), text, changes))
  }
  // Timing item.
  process.stderr.write(`${TIMING.id}\n`)
  const parts = []
  for (const part of TIMING.parts) {
    const { pcm, text } = await fetchHfClip(part, work)
    parts.push({ part, samples: trimSilence(pcm), text })
  }
  const gap = (s) => new Float32Array(Math.round(s * SAMPLE_RATE))
  const pieces = [gap(TIMING_GAPS_S.lead)]
  const segments = []
  let at = pieces[0].length
  for (const [i, p] of parts.entries()) {
    if (i > 0) { pieces.push(gap(TIMING_GAPS_S.between)); at += pieces.at(-1).length }
    segments.push({ start: seconds(at), end: seconds(at + p.samples.length), text: p.text })
    pieces.push(p.samples)
    at += p.samples.length
  }
  pieces.push(gap(TIMING_GAPS_S.tail))
  const joined = new Float32Array(pieces.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of pieces) { joined.set(p, o); o += p.length }
  const timingPick = { ...TIMING, sources: parts.map((p) => sourceRecord(p.part)) }
  built.push(
    clipEntry(timingPick, toInt16(joined), segments.map((s) => s.text).join(' '), `four clips, ${base}, joined with ${TIMING_GAPS_S.lead} s of silence before, ${TIMING_GAPS_S.between} s between and ${TIMING_GAPS_S.tail} s after; segment times are where each trimmed clip was placed`, { segments })
  )
  const items = built.map((b) => b.item)
  const manifest = {
    suite: 'escapesuite-captions',
    dataset_version: DATASET_VERSION,
    format: 'WAV, 16 kHz, mono, 16-bit PCM',
    built_by: 'scripts/bakeoff/captions/make-dataset.mjs',
    items,
  }
  return { built, manifest }
}

async function main() {
  const args = process.argv.slice(2)
  const workArg = args.indexOf('--work')
  const work = workArg >= 0 ? args[workArg + 1] : mkdtempSync(join(tmpdir(), 'captions-dataset-'))
  mkdirSync(work, { recursive: true })
  const check = args.includes('--check')
  const { built, manifest } = await build(work)
  const json = JSON.stringify(manifest, null, 2) + '\n'
  if (check) {
    let same = readFileSync(join(DATASET_DIR, 'items.json'), 'utf8') === json
    for (const b of built) {
      const path = join(DATASET_DIR, b.item.file)
      if (!existsSync(path) || sha256(readFileSync(path)) !== b.item.sha256) {
        console.error(`differs: ${b.item.file}`)
        same = false
      }
    }
    console.log(same ? 'dataset matches the committed files' : 'dataset differs from the committed files')
    process.exit(same ? 0 : 1)
  }
  mkdirSync(join(DATASET_DIR, 'audio'), { recursive: true })
  for (const b of built) writeFileSync(join(DATASET_DIR, b.item.file), b.wav)
  writeFileSync(join(DATASET_DIR, 'items.json'), json)
  const total = manifest.items.reduce((n, i) => n + i.duration_s, 0)
  const bytes = manifest.items.reduce((n, i) => n + i.bytes, 0)
  console.log(`${manifest.items.length} clips, ${total.toFixed(1)} s, ${bytes} bytes; scratch in ${work}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
