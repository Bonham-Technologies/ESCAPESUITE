/**
 * The `sherpa-onnx` adapter (ESCSUITE-615): Moonshine, Parakeet and Canary,
 * which ARTIST's engine can't load (it runs only Whisper). Rows from it say
 * "not ARTIST's runtime".
 *
 * sherpa-onnx-node is **not** a dependency of the repo. On first use it is
 * installed with npm into a scratch folder (`<models-dir>/.sherpa-onnx-node/`,
 * pinned to `SHERPA_VERSION`), never into the workspace or its lockfile. It
 * brings its own native onnxruntime. Every model runs on the CPU with one
 * thread and greedy search.
 *
 * Segments for the timing score come from the token timestamps sherpa-onnx
 * returns: a new segment starts where two tokens are more than
 * `SEGMENT_GAP_S` apart. A model that returns no timestamps gets no segments,
 * so its timing is "not measured".
 *
 * Not run in CI: it needs a model folder and the native package. Written
 * against sherpa-onnx-node 2.0.4's `OfflineRecognizer` (its types.js).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { checkedModelFiles, pinnedBytes } from './model-files.mjs'

export const SHERPA_VERSION = '2.0.4'
export const SEGMENT_GAP_S = 0.6

/** Install (once) and require sherpa-onnx-node from a scratch folder under the models folder. */
export function requireSherpa(modelsDir) {
  const dir = join(modelsDir, '.sherpa-onnx-node')
  const installed = join(dir, 'node_modules', 'sherpa-onnx-node', 'package.json')
  const require = createRequire(join(dir, 'package.json'))
  if (!existsSync(installed) || require('sherpa-onnx-node/package.json').version !== SHERPA_VERSION) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, description: 'scratch install for the captions bake-off' }) + '\n')
    process.stderr.write(`installing sherpa-onnx-node@${SHERPA_VERSION} into ${dir}\n`)
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--no-save', `sherpa-onnx-node@${SHERPA_VERSION}`], { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'] })
  }
  return require('sherpa-onnx-node')
}

/** sherpa-onnx's offline recognizer config for one candidate. */
export function recognizerConfig(candidate, paths, language = 'en') {
  const modelConfig = { tokens: paths.tokens, numThreads: 1, provider: 'cpu', debug: 0 }
  switch (candidate.sherpa.kind) {
    case 'moonshine':
      modelConfig.moonshine = { preprocessor: paths.preprocessor, encoder: paths.encoder, uncachedDecoder: paths.uncachedDecoder, cachedDecoder: paths.cachedDecoder }
      break
    case 'nemo-transducer':
      modelConfig.transducer = { encoder: paths.encoder, decoder: paths.decoder, joiner: paths.joiner }
      modelConfig.modelType = 'nemo_transducer'
      break
    case 'canary':
      modelConfig.canary = { encoder: paths.encoder, decoder: paths.decoder, srcLang: language, tgtLang: language, usePnc: 1 }
      break
    default:
      throw new Error(`${candidate.id}: unknown sherpa-onnx model kind ${candidate.sherpa.kind}`)
  }
  return { featConfig: { sampleRate: 16000, featureDim: candidate.sherpa.featureDim ?? 80 }, modelConfig, decodingMethod: 'greedy_search' }
}

/**
 * Segments from sherpa-onnx's tokens and their start times (seconds): split
 * where consecutive tokens are more than `gap` apart. A token's end is its
 * start plus its duration where sherpa-onnx gives one, else the next token's
 * start or `tokenSeconds`. Text joins the tokens as sherpa-onnx does (BPE `▁`
 * marks a word start).
 */
export function segmentsFromTokens(result, gap = SEGMENT_GAP_S, tokenSeconds = 0.08) {
  const tokens = result.tokens ?? []
  const times = result.timestamps ?? []
  if (!tokens.length || times.length !== tokens.length) return []
  const segments = []
  let current = null
  for (let i = 0; i < tokens.length; i++) {
    const start = times[i]
    // Without durations a token runs to the next one when that follows within the gap,
    // and otherwise lasts tokenSeconds (one encoder frame stride is a guess, not a measure).
    const next = times[i + 1]
    const end = result.durations?.length === tokens.length
      ? start + result.durations[i]
      : next !== undefined && next - start <= gap ? next : start + tokenSeconds
    if (!current || start - current.end > gap) {
      current = { start, end, text: '' }
      segments.push(current)
    }
    current.text += tokens[i]
    current.end = Math.max(current.end, end)
  }
  const ms = (t) => Math.round(t * 1000) / 1000
  for (const s of segments) {
    s.text = s.text.replace(/\u2581/g, ' ').replace(/\s+/g, ' ').trim()
    s.start = ms(s.start)
    s.end = ms(s.end)
  }
  return segments.filter((s) => s.text)
}

export async function load({ candidate, modelsDir }) {
  const paths = checkedModelFiles(candidate, modelsDir)
  const sherpa = requireSherpa(modelsDir)
  let language = 'en'
  const config = recognizerConfig(candidate, paths, language)
  const recognizer = new sherpa.OfflineRecognizer(config)
  return {
    runtime: `sherpa-onnx-node ${SHERPA_VERSION} (onnxruntime ${sherpa.onnxruntimeVersion ?? 'unknown'}, CPU), not ARTIST's runtime`,
    modelBytes: pinnedBytes(candidate),
    async transcribe(samples, { language: tag, sampleRate }) {
      const wanted = tag.split('-')[0]
      if (candidate.sherpa.kind === 'canary' && wanted !== language) {
        language = wanted
        recognizer.setConfig(recognizerConfig(candidate, paths, language))
      }
      const stream = recognizer.createStream()
      stream.acceptWaveform({ samples, sampleRate })
      recognizer.decode(stream)
      const result = recognizer.getResult(stream)
      return { text: result.text ?? '', segments: segmentsFromTokens(result) }
    },
    async dispose() {},
  }
}
