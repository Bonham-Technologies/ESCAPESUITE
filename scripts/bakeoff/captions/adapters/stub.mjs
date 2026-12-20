/**
 * The `stub` adapter (ESCSUITE-615): a harness check, not a model. It loads
 * nothing, downloads nothing and "transcribes" a clip by returning its
 * reference transcript (and reference segments, or one segment over the whole
 * clip), so a stub run scores 100 by construction. It exists so CI and a dry
 * run can drive the runner, the scorer and the ledger writer end to end.
 * Real adapters never read the references.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export async function load({ datasetDir }) {
  const { items } = JSON.parse(readFileSync(join(datasetDir, 'items.json'), 'utf8'))
  const byId = new Map(items.map((i) => [i.id, i]))
  return {
    runtime: 'stub (no model)',
    modelBytes: 0,
    async transcribe(samples, { id, sampleRate }) {
      const item = byId.get(id)
      if (!item) throw new Error(`stub: no item ${id}`)
      const segments = item.segments ?? [{ start: 0, end: samples.length / sampleRate, text: item.reference }]
      return { text: item.reference, segments }
    },
    async dispose() {},
  }
}
