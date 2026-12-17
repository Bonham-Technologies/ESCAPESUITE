#!/usr/bin/env node
/**
 * The speech model folder the `@speech-model` e2e suite picks (ESCSUITE-607),
 * and the speech it transcribes.
 *
 * ARTIST never downloads a model: the user brings the documented files in a
 * folder of their own (`apps/artist/src/core/speechModel/manifest.json`,
 * `docs/user/offline.md`). The test suite needs the same folder, so this
 * script assembles it before any browser opens, then the specs run with the
 * network off:
 *
 * - The model files come from the manifest's pinned Hugging Face revision.
 * - The WebAssembly runtime is copied from the installed `onnxruntime-web`
 *   package (the same bytes the manifest documents; the test below pins that),
 *   so it needs no network at all.
 * - The speech is the 11-second JFK inaugural clip (a US government work, in
 *   the public domain) at a pinned revision, used to make the 10-minute
 *   timing fixture.
 *
 * Every file is checked against its documented size and SHA-256 and written
 * under a `.part` name first, so a cut-off download never looks complete. A
 * file already there with the right digest is kept (the CI cache restores
 * them). Each download is tried 3 times, waiting 5 s and then 20 s between
 * tries; after that the script fails, and so does the job.
 *
 *   node scripts/speech-model-fixture.mjs            # fetch what is missing
 *   node scripts/speech-model-fixture.mjs --from DIR # copy from a local folder instead (no network)
 *   node scripts/speech-model-fixture.mjs --check    # verify only; exit 1 if anything is missing
 *
 * Nothing here is committed or redistributed: `apps/e2e/.speech-model/` is
 * ignored by git.
 */
import { createHash } from 'node:crypto'
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ARTIST = resolve(HERE, '../../artist')

export const MANIFEST = JSON.parse(readFileSync(join(ARTIST, 'src/core/speechModel/manifest.json'), 'utf8'))

/** Where the e2e suite finds the fixture. */
export const DEFAULT_FIXTURE_DIR = resolve(HERE, '../.speech-model')

/** The speech the suite transcribes: the JFK clip at a pinned dataset revision. */
export const FIXTURE_AUDIO = Object.freeze({
  name: 'jfk.wav',
  url: 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/542437c29cc5273cfd29e25c77696f2b349badd7/jfk.wav',
  bytes: 1940478,
  sha256: 'aa81c2552465568567e670f3823117e633900d16bd6202346a72f3c8464c74c8',
})

/** Waits between download tries: 5 s, then 20 s (3 tries in all). */
export const RETRY_DELAYS_MS = Object.freeze([5_000, 20_000])

/** The installed runtime binary the manifest's `runtime` file names. */
export function installedRuntimePath(name) {
  return realpathSync(join(ARTIST, 'node_modules/onnxruntime-web/dist', name))
}

/**
 * Every file the fixture holds: `{ name, url, bytes, sha256, dest, copyFrom? }`.
 * The model folder is `<dir>/<model id>/`, flat, as a user would carry it; the
 * speech is `<dir>/audio/`.
 */
export function fixtureFiles(dir = DEFAULT_FIXTURE_DIR, { runtimePath = installedRuntimePath } = {}) {
  const modelDir = join(dir, MANIFEST.id)
  return [
    ...MANIFEST.files.map((file) => ({
      ...file,
      dest: join(modelDir, file.name),
      ...(file.role === 'runtime' ? { copyFrom: runtimePath(file.name) } : {}),
    })),
    { ...FIXTURE_AUDIO, dest: join(dir, 'audio', FIXTURE_AUDIO.name) },
  ]
}

/** The SHA-256 of a file on disk, hex. */
export function sha256File(path) {
  return new Promise((done, fail) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('error', fail)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => done(hash.digest('hex')))
  })
}

/** Why `path` is not `file`, or null when it is (size first, then digest). */
export async function fileProblem(path, file) {
  if (!existsSync(path)) return `${file.name} is missing`
  const bytes = statSync(path).size
  if (bytes !== file.bytes) return `${file.name} is ${bytes} bytes, not ${file.bytes}`
  const digest = await sha256File(path)
  if (digest !== file.sha256) return `${file.name} has SHA-256 ${digest}, not ${file.sha256}`
  return null
}

/** Run `task(attempt)` up to `delays.length + 1` times, waiting `delays[i]` after try i fails. */
export async function withRetries(task, { delays = RETRY_DELAYS_MS, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), log = () => {} } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await task(attempt)
    } catch (error) {
      if (attempt > delays.length) throw error
      log(`try ${attempt} failed (${error.message}); trying again in ${delays[attempt - 1] / 1000} s`)
      await sleep(delays[attempt - 1])
    }
  }
}

/** A local copy of `name` under `dir`, searched two folders down, or undefined. */
function findLocal(dir, name, depth = 2) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    // Follow links: a folder of links to files kept elsewhere is fine.
    const target = entry.isSymbolicLink() ? statSync(path) : entry
    if (target.isFile() && entry.name === name) return path
    if (target.isDirectory() && depth > 0) {
      const found = findLocal(path, name, depth - 1)
      if (found) return found
    }
  }
  return undefined
}

/**
 * Put every file of `plan` (by default the fixture under `dir`) in place,
 * verified. `from` copies model and audio files from a local folder instead
 * of downloading them. Returns `{ kept, written }` file names.
 */
export async function prepareFixture({ dir = DEFAULT_FIXTURE_DIR, plan = fixtureFiles(dir), from, fetchImpl = fetch, sleep, log = () => {} } = {}) {
  const kept = []
  const written = []
  for (const file of plan) {
    if ((await fileProblem(file.dest, file)) === null) {
      kept.push(file.name)
      continue
    }
    mkdirSync(dirname(file.dest), { recursive: true })
    const part = `${file.dest}.part`
    const local = file.copyFrom ?? (from ? findLocal(from, file.name) : undefined)
    if (from && !local) throw new Error(`${file.name} is not in ${from}`)
    await withRetries(
      async () => {
        rmSync(part, { force: true })
        if (local) {
          copyFileSync(local, part)
        } else {
          log(`downloading ${file.url}`)
          const response = await fetchImpl(file.url, { redirect: 'follow' })
          if (!response.ok) throw new Error(`${file.url} answered ${response.status}`)
          writeFileSync(part, Buffer.from(await response.arrayBuffer()))
        }
        const problem = await fileProblem(part, file)
        if (problem) {
          rmSync(part, { force: true })
          throw new Error(problem)
        }
      },
      // A local copy that is wrong stays wrong: no point waiting to try it again.
      { ...(sleep ? { sleep } : {}), log, ...(local ? { delays: [] } : {}) }
    )
    renameSync(part, file.dest)
    written.push(file.name)
  }
  return { kept, written }
}

/** Every reason the files of `plan` (by default the fixture under `dir`) are not complete; empty when they are. */
export async function checkFixture(dir = DEFAULT_FIXTURE_DIR, plan = fixtureFiles(dir)) {
  const problems = []
  for (const file of plan) {
    const problem = await fileProblem(file.dest, file)
    if (problem) problems.push(problem)
  }
  return problems
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const value = (flag) => {
    const at = args.indexOf(flag)
    return at === -1 ? undefined : args[at + 1]
  }
  const dir = resolve(value('--dir') ?? DEFAULT_FIXTURE_DIR)
  try {
    if (args.includes('--check')) {
      const problems = await checkFixture(dir)
      if (problems.length > 0) {
        console.error(`The speech model fixture in ${dir} is not complete:\n- ${problems.join('\n- ')}\nRun node apps/e2e/scripts/speech-model-fixture.mjs first.`)
        process.exit(1)
      }
      console.log(`The speech model fixture in ${dir} is complete and verified.`)
    } else {
      const from = value('--from')
      const { kept, written } = await prepareFixture({ dir, from: from && resolve(from), log: (line) => console.log(line) })
      console.log(`Speech model fixture in ${dir}: ${written.length} written, ${kept.length} already verified.`)
    }
  } catch (error) {
    console.error(`speech-model-fixture: ${error.message}`)
    process.exit(1)
  }
}
