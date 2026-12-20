/**
 * Runs one model over the dataset in a process of its own (ESCSUITE-615), so
 * its peak memory is measured alone: `process.resourceUsage().maxRSS` at the
 * end covers loading and every clip. It is a Node figure: Node itself (about
 * 50 MB at start), the runtime the adapter imports (onnxruntime-web for the
 * Whisper rows) and the model's bytes as Node holds them. Nothing else runs
 * here: ARTIST's engine is bundled beforehand, in another process.
 *
 * Input, JSON on stdin: `{ candidate, modelsDir, datasetDir, engineDir, items }`.
 * Output, one JSON line on stdout: `{ outputs, loadSeconds, modelBytes,
 * runtime, peakRssMb }` or `{ error }` when the model could not load. Logs go
 * to stderr. Each clip's `seconds` is the wall time of its `transcribe` call
 * alone (loading excluded).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { primaryLanguage } from '../score.mjs'
import { decodeWav, toFloat32 } from '../wav.mjs'

const ADAPTERS = {
  stub: () => import('./stub.mjs'),
  'artist-whisper': () => import('./artist-whisper.mjs'),
  'sherpa-onnx': () => import('./sherpa-onnx.mjs'),
}

const input = JSON.parse(readFileSync(0, 'utf8'))
const { candidate, modelsDir, datasetDir, engineDir, items } = input
const answer = (value) => process.stdout.write(JSON.stringify(value) + '\n')

try {
  const adapterModule = await ADAPTERS[candidate.runtime]?.()
  if (!adapterModule) throw new Error(`no adapter for runtime ${candidate.runtime}`)
  const loadStart = performance.now()
  const model = await adapterModule.load({ candidate, modelsDir, datasetDir, engineDir })
  const loadSeconds = (performance.now() - loadStart) / 1000
  const outputs = {}
  for (const item of items) {
    const lang = primaryLanguage(item.language)
    if (!candidate.languages.includes(lang)) {
      outputs[item.id] = { skipped: `model has no ${lang}` }
      continue
    }
    const { sampleRate, samples } = decodeWav(readFileSync(join(datasetDir, item.file)))
    const floats = toFloat32(samples)
    const start = performance.now()
    const out = await model.transcribe(floats, { id: item.id, language: item.language, sampleRate })
    outputs[item.id] = { text: out.text, segments: out.segments ?? null, seconds: (performance.now() - start) / 1000 }
    process.stderr.write(`${candidate.id} ${item.id}: ${out.text}\n`)
  }
  await model.dispose?.()
  answer({ outputs, loadSeconds, modelBytes: model.modelBytes ?? null, runtime: model.runtime, peakRssMb: process.resourceUsage().maxRSS / 1024 })
} catch (error) {
  answer({ error: error instanceof Error ? error.message : String(error) })
}
