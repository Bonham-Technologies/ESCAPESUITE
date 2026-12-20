/**
 * A candidate's model folder (ESCSUITE-615): `<models-dir>/<candidate id>/`
 * holds the files `candidates.json` pins, by their base names. The runner never
 * downloads them; `run.mjs --print-fetch <id>` prints the commands that do.
 * Every file is checked for its pinned size and SHA-256 before a model loads,
 * so a row always names exactly the weights that produced it.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

export const fileName = (file) => basename(file.path)

/** Paths of the candidate's files by role, after checking each one. */
export function checkedModelFiles(candidate, modelsDir) {
  const folder = join(modelsDir, candidate.id)
  const out = {}
  for (const file of candidate.weights.files) {
    const path = join(folder, fileName(file))
    if (!existsSync(path)) throw new Error(`${candidate.id}: ${path} is missing (node scripts/bakeoff/captions/run.mjs --print-fetch ${candidate.id})`)
    if (statSync(path).size !== file.bytes) throw new Error(`${candidate.id}: ${fileName(file)} is ${statSync(path).size} bytes, pinned ${file.bytes}`)
    const sha = createHash('sha256').update(readFileSync(path)).digest('hex')
    if (sha !== file.sha256) throw new Error(`${candidate.id}: ${fileName(file)} has SHA-256 ${sha}, pinned ${file.sha256}`)
    out[file.role] = path
  }
  return out
}

/** Bytes of the candidate's pinned files: the model's size on disk. */
export const pinnedBytes = (candidate) => candidate.weights.files.reduce((n, f) => n + f.bytes, 0)

/** Shell commands that fetch a candidate's files into its folder and check them. */
export function fetchCommands(candidate, modelsDir) {
  const folder = join(modelsDir, candidate.id)
  const lines = [`mkdir -p '${folder}'`]
  for (const file of candidate.weights.files) {
    const url = `https://huggingface.co/${candidate.weights.repo}/resolve/${candidate.weights.revision}/${file.path}`
    lines.push(`curl -fL -o '${join(folder, fileName(file))}' '${url}'`)
  }
  lines.push(`( cd '${folder}' && sha256sum -c - <<'EOF'`)
  for (const file of candidate.weights.files) lines.push(`${file.sha256}  ${fileName(file)}`)
  lines.push('EOF', ')')
  return lines.join('\n')
}
