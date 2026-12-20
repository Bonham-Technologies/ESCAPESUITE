#!/usr/bin/env node
/**
 * The captions bake-off runner (ESCSUITE-615).
 *
 *   node scripts/bakeoff/captions/run.mjs --all --models-dir <folder>
 *   node scripts/bakeoff/captions/run.mjs --model <id> --append --models-dir <folder>
 *   node scripts/bakeoff/captions/run.mjs --print-fetch <id> --models-dir <folder>
 *   node scripts/bakeoff/captions/run.mjs --model stub --out <file.csv>   (dry run, no model)
 *
 * For each model it checks the committed clips against their SHA-256, runs the
 * model over every clip in a child process of its own (`adapters/child.mjs`:
 * one CPU thread, peak memory measured alone), scores the transcripts
 * (`score.mjs`) and writes one ledger row (`ledger.mjs`) to `--out`
 * (default `results/results-v<suite version>.csv`), with the full per-clip
 * table beside it in `<out>.details.json` for the results page.
 *
 * - **One model can run alone and join the rows of the same suite version**
 *   (`--append`). Appending to a CSV that holds rows of another suite or
 *   version is refused; so is writing over an existing CSV without `--append`.
 * - A model that fails to load, or has no English, gets **no ledger row**: it
 *   is reported, and listed on the results page only.
 * - The runner never downloads a model. `--print-fetch <id>` prints the
 *   commands that fetch a candidate's pinned files into `<models-dir>/<id>/`.
 * - `harness_commit` is the last commit that changed this folder, `results/`
 *   aside; a real model is refused while the harness has uncommitted changes,
 *   so every row names the harness it ran on. (`--harness-commit` overrides it, for tests.)
 * - `--dataset` (a different clip set) is accepted only with the stub.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { cpus, homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchCommands } from './adapters/model-files.mjs'
import { appendProblems, ledgerProblems, ledgerText, readLedger, rowFor } from './ledger.mjs'
import { scoreRun } from './score.mjs'

export const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..', '..', '..')
export const DEFAULT_DATASET = join(HERE, 'dataset')
const MANIFEST = JSON.parse(readFileSync(join(HERE, 'manifest.json'), 'utf8'))
const CANDIDATES = JSON.parse(readFileSync(join(HERE, 'candidates.json'), 'utf8'))

/** The harness check: not a model, never a result. */
export const STUB = {
  id: 'stub',
  name: 'stub',
  model: 'stub (harness check, not a model)',
  provider: 'none (harness check)',
  runtime: 'stub',
  languages: ['en', 'de', 'fr', 'es'],
  open_weight: '',
  self_hostable: '',
  note: 'Harness check only: it returns the reference transcripts, so it scores 100 by construction; never a result',
}

export function parseArgs(argv) {
  const args = { models: [], all: false, append: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`)
      return argv[++i]
    }
    if (a === '--all') args.all = true
    else if (a === '--model') args.models.push(value())
    else if (a === '--append') args.append = true
    else if (a === '--out') args.out = value()
    else if (a === '--models-dir') args.modelsDir = value()
    else if (a === '--dataset') args.dataset = value()
    else if (a === '--date') args.date = value()
    else if (a === '--harness-commit') args.harnessCommit = value()
    else if (a === '--print-fetch') args.printFetch = value()
    else throw new Error(`unknown argument ${a}`)
  }
  return args
}

export function candidateById(id) {
  if (id === 'stub') return STUB
  const found = CANDIDATES.candidates.find((c) => c.id === id)
  if (found) return found
  const notTested = CANDIDATES.not_tested.find((c) => c.id === id)
  if (notTested) throw new Error(`${id} is listed as not tested: ${notTested.reason}`)
  throw new Error(`no candidate ${id}; known: ${CANDIDATES.candidates.map((c) => c.id).join(', ')}`)
}

/** The dataset's items, each clip checked against its recorded SHA-256. */
export function loadDataset(dir) {
  const data = JSON.parse(readFileSync(join(dir, 'items.json'), 'utf8'))
  for (const item of data.items) {
    const bytes = readFileSync(join(dir, item.file))
    const sha = createHash('sha256').update(bytes).digest('hex')
    if (sha !== item.sha256) throw new Error(`${item.file}: SHA-256 ${sha} is not the recorded ${item.sha256}`)
  }
  return data.items
}

/**
 * The last commit that changed the harness, and whether it has uncommitted
 * changes. `results/` is not the harness: the rows a run writes there, and
 * their commit, must neither block the next `--append` run nor change the
 * `harness_commit` of the rows of the same suite version.
 */
export function harnessCommit(repo = REPO, dir = HERE) {
  const git = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  const path = relative(repo, dir) || '.'
  const pathspec = ['--', path, `:(exclude)${path === '.' ? '' : `${path}/`}results`]
  const sha = git(['log', '-1', '--format=%h', ...pathspec])
  const dirty = !sha || git(['status', '--porcelain', '--untracked-files=all', ...pathspec]) !== ''
  return { commit: `Bonham-Technologies/ESCAPESUITE@${sha || 'uncommitted'}`, dirty }
}

/** Run one candidate in a child process; resolves with the child's JSON answer. */
export function runChild(payload) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(HERE, 'adapters', 'child.mjs')], { stdio: ['pipe', 'pipe', 'inherit'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.on('error', reject)
    child.on('close', (code) => {
      const last = out.trim().split('\n').at(-1)
      try {
        resolvePromise(JSON.parse(last))
      } catch {
        reject(new Error(`the model's process exited with ${code} and no answer`))
      }
    })
    child.stdin.end(JSON.stringify(payload))
  })
}

/**
 * Bundle ARTIST's speech engine for the Whisper candidates, in a short-lived
 * process of its own, so the bundler's memory never counts toward a model's
 * peak. Returns the folder (or null when no candidate needs it).
 */
export function bundleEngineFor(candidates) {
  if (!candidates.some((c) => c.runtime === 'artist-whisper')) return null
  const dir = mkdtempSync(join(tmpdir(), 'captions-artist-engine-'))
  execFileSync(process.execPath, [join(HERE, 'adapters', 'artist-whisper.mjs'), '--bundle', dir], { stdio: ['ignore', 'inherit', 'inherit'] })
  return dir
}

const cpuName = () => {
  const list = cpus()
  return list.length ? `${list[0].model.trim()} (${list.length} logical CPUs, ${process.arch})` : process.arch
}

export async function main(argv) {
  const args = parseArgs(argv)
  const modelsDir = resolve(args.modelsDir ?? process.env.BAKEOFF_MODELS_DIR ?? join(homedir(), '.cache', 'escapesuite-bakeoff', 'models'))
  if (args.printFetch) {
    console.log(fetchCommands(candidateById(args.printFetch), modelsDir))
    return 0
  }
  const ids = args.all ? CANDIDATES.candidates.map((c) => c.id) : args.models
  if (!ids.length) throw new Error('name a model with --model <id>, or --all')
  const candidates = ids.map(candidateById)
  const stubOnly = candidates.every((c) => c === STUB)
  if (candidates.includes(STUB) && !stubOnly) throw new Error('the stub runs alone, never beside real models')
  const defaultOut = join(HERE, 'results', `results-v${MANIFEST.suite_version}.csv`)
  const out = resolve(args.out ?? defaultOut)
  if (stubOnly && out === defaultOut) throw new Error('stub rows never go in the results file: pass --out <file.csv>')
  if (args.dataset && !stubOnly) throw new Error('--dataset is for the stub only: real models run on the committed clips')
  const datasetDir = resolve(args.dataset ?? DEFAULT_DATASET)

  let commit = args.harnessCommit
  if (!commit) {
    const h = harnessCommit()
    if (h.dirty && !stubOnly) throw new Error('scripts/bakeoff/captions has uncommitted changes: commit them first, so the rows name the harness they ran on')
    commit = h.commit
  }
  if (existsSync(out) && !args.append) throw new Error(`${out} exists: pass --append to add rows of the same suite version`)
  const refused = appendProblems(out, MANIFEST.suite, MANIFEST.suite_version, candidates.map((c) => c.model))
  if (refused.length) throw new Error(refused.join('; '))

  const items = loadDataset(datasetDir)
  const date = args.date ?? new Date().toISOString().slice(0, 10)
  const detailsPath = out.replace(/\.csv$/, '') + '.details.json'
  const details = existsSync(detailsPath) ? JSON.parse(readFileSync(detailsPath, 'utf8')) : { suite: MANIFEST.suite, suite_version: MANIFEST.suite_version, runs: [] }
  const rows = []
  let failures = 0
  const engineDir = bundleEngineFor(candidates)
  try {
    for (const candidate of candidates) {
      process.stderr.write(`\n== ${candidate.id}\n`)
      const answer = await runChild({
        candidate,
        modelsDir,
        datasetDir,
        engineDir,
        items: items.map(({ id, file, language, duration_s }) => ({ id, file, language, duration_s })),
      })
      if (answer.error) {
        failures++
        console.error(`${candidate.id}: failed to load or run, no ledger row: ${answer.error}`)
        details.runs.push({ model: candidate.id, date, harness_commit: commit, failed: answer.error })
        continue
      }
      const result = scoreRun(items, answer.outputs)
      const run = {
        date,
        suite: MANIFEST.suite,
        suiteVersion: MANIFEST.suite_version,
        harnessCommit: commit,
        cpu: cpuName(),
        threads: 1,
        runtime: answer.runtime,
        modelBytes: answer.modelBytes,
        peakRssMb: answer.peakRssMb,
        loadSeconds: answer.loadSeconds,
      }
      if (result.englishWordAccuracy === null) {
        failures++
        console.error(`${candidate.id}: no English score, no ledger row`)
        details.runs.push({ model: candidate.id, date, harness_commit: commit, failed: 'no English score', result })
        continue
      }
      const row = rowFor(candidate, result, run)
      const problems = ledgerProblems(row)
      if (problems.length) throw new Error(`${candidate.id}: the row breaks the ledger's rules: ${problems.join('; ')}`)
      rows.push(row)
      details.runs.push({ model: candidate.id, date, harness_commit: commit, run, result })
      console.log(`${candidate.id}: English word accuracy ${row.score} (WER ${result.englishWer.toFixed(2)} %), RTF ${result.realTimeFactor.toFixed(3)}`)
    }
  } finally {
    if (engineDir) rmSync(engineDir, { recursive: true, force: true })
  }
  mkdirSync(dirname(out), { recursive: true })
  if (rows.length) {
    if (existsSync(out)) appendFileSync(out, ledgerText(rows, false))
    else writeFileSync(out, ledgerText(rows))
    readLedger(out) // parses back, or throws
  }
  writeFileSync(detailsPath, JSON.stringify(details, null, 2) + '\n')
  console.log(`${rows.length} row(s) written to ${out}${failures ? `; ${failures} model(s) without a row` : ''}`)
  return failures ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : error)
      process.exit(2)
    }
  )
}
