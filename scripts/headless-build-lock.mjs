/**
 * One headless ARTIST bundle build at a time, and one per e2e run (ESCSUITE-528).
 *
 * `apps/e2e/tests/headless/render-bundle.spec.ts` builds `apps/artist/dist-headless/` in its
 * `beforeAll`. Run locally, Playwright gives that spec one worker per browser project, so two
 * workers used to run `build:headless` at once into the same folder: a silent race before
 * Vite 8.4, and since then a hard failure, because Vite 8.4 refuses a second `vite build` of
 * the same root ("Found another Vite build process"). The kit assembler
 * (`services/headless-artist/scripts/assemble-kit.mjs`) runs the same build, so it takes the
 * same lock.
 *
 * - `withHeadlessBuildLock(fn)` runs `fn` while holding a cross-process lock: a directory
 *   created with `mkdirSync`, which is atomic. The holder's pid is written inside it, so a lock
 *   left behind by a process that died is taken over instead of waited on.
 * - `buildHeadlessOnce({ runId, build })` builds under that lock unless a build for the same
 *   `runId` already finished, which it records in a marker file. Workers of one `playwright test`
 *   run share a run id (`headlessRunId()`), so the first builds and the rest reuse it; a new run,
 *   or the spec run on its own, has a new id and builds again. Where the config sets no id (UI
 *   mode, watch mode, the test server), each worker process has its own and builds once.
 *
 * Node built-ins only. Types: `headless-build-lock.d.mts`. Tests: `headless-build-lock.test.mjs`.
 */
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ARTIST = join(REPO_ROOT, 'apps/artist')

/** Where the bundle lands; `vite build` empties this folder, so nothing of ours lives in it. */
export const HEADLESS_BUNDLE = join(ARTIST, 'dist-headless/headless.html')

/** Git-ignored (node_modules), and outside the output folder the build empties. */
const STATE_DIR = join(ARTIST, 'node_modules/.cache/escapesuite-headless-build')
export const DEFAULT_LOCK_DIR = join(STATE_DIR, 'lock')
export const DEFAULT_MARKER_FILE = join(STATE_DIR, 'built-for-run')

/** The environment variable that carries one e2e run's id to all its workers. */
export const RUN_ID_ENV = 'ESCSUITE_E2E_RUN_ID'

const sleepCell = new Int32Array(new SharedArrayBuffer(4))
function sleepSync(ms) {
  Atomics.wait(sleepCell, 0, 0, ms)
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error.code === 'EPERM'
  }
}

function readHolder(lockDir) {
  try {
    return Number.parseInt(readFileSync(join(lockDir, 'pid'), 'utf8'), 10)
  } catch {
    return Number.NaN
  }
}

/**
 * Runs `fn` while holding the lock and returns what it returns. Waits while another live
 * process holds it, takes it over from a dead one, and throws after `timeoutMs`.
 */
export function withHeadlessBuildLock(fn, { lockDir = DEFAULT_LOCK_DIR, timeoutMs = 10 * 60_000, pollMs = 200 } = {}) {
  mkdirSync(dirname(lockDir), { recursive: true })
  const deadline = Date.now() + timeoutMs
  let missingPidSince = null
  for (;;) {
    try {
      mkdirSync(lockDir)
      writeFileSync(join(lockDir, 'pid'), String(process.pid))
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    const holder = readHolder(lockDir)
    if (Number.isNaN(holder)) {
      // The holder made the folder but hasn't written its pid yet; only a holder that died in
      // between leaves it that way for long.
      missingPidSince ??= Date.now()
      if (Date.now() - missingPidSince > 5_000) clearStaleLock(lockDir, Number.NaN)
    } else {
      missingPidSince = null
      if (!isAlive(holder)) clearStaleLock(lockDir, holder)
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeoutMs} ms waiting for the headless build lock at ${lockDir} (held by pid ${holder})`)
    }
    sleepSync(pollMs)
  }
  try {
    return fn()
  } finally {
    // Only our own lock: never one a waiter took over while we ran.
    if (readHolder(lockDir) === process.pid) rmSync(lockDir, { recursive: true, force: true })
  }
}

/**
 * Removes a lock whose holder is gone. Two waiters can see the same dead holder, so the removal
 * runs under a second, short-lived lock and re-reads the holder there: a waiter that comes second
 * finds the lock gone or held by the first waiter's live pid, and leaves it alone. A takeover lock
 * left by a waiter that died inside this function is cleared after a few seconds.
 */
function clearStaleLock(lockDir, expected) {
  const takeover = `${lockDir}.takeover`
  try {
    mkdirSync(takeover)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    try {
      if (Date.now() - statSync(takeover).mtimeMs > 5_000) rmSync(takeover, { recursive: true, force: true })
    } catch {
      // Gone already.
    }
    return
  }
  try {
    let made
    try {
      made = statSync(lockDir).mtimeMs
    } catch {
      return // Gone already.
    }
    const now = readHolder(lockDir)
    // A lock with no pid yet may be one a waiter has only just made: clear it only when old.
    const oldEnough = !Number.isNaN(expected) || Date.now() - made > 5_000
    if (Object.is(now, expected) && oldEnough) rmSync(lockDir, { recursive: true, force: true })
  } finally {
    rmSync(takeover, { recursive: true, force: true })
  }
}

function defaultBuild() {
  execSync('pnpm --filter=@escapesuite/artist run build:headless', { cwd: REPO_ROOT, stdio: 'inherit' })
}

/**
 * Builds the headless bundle unless a build for `runId` already finished, all under the lock.
 * Returns `'built'` or `'reused'`.
 */
export function buildHeadlessOnce({
  runId = headlessRunId(),
  build = defaultBuild,
  bundle = HEADLESS_BUNDLE,
  markerFile = DEFAULT_MARKER_FILE,
  lockDir = DEFAULT_LOCK_DIR,
  timeoutMs,
  pollMs,
} = {}) {
  return withHeadlessBuildLock(
    () => {
      let builtFor = null
      try {
        builtFor = readFileSync(markerFile, 'utf8')
      } catch {
        // No build recorded yet.
      }
      if (builtFor === runId && existsSync(bundle)) return 'reused'
      // Clear the marker first: a build that fails half-way must not count as done.
      rmSync(markerFile, { force: true })
      build()
      mkdirSync(dirname(markerFile), { recursive: true })
      writeFileSync(markerFile, runId)
      return 'built'
    },
    { lockDir, timeoutMs, pollMs },
  )
}

/**
 * The id shared by every worker of one `playwright test` run: the runner sets `RUN_ID_ENV` while
 * it loads its config and its workers inherit it. Without it, this process stands in, so each
 * worker builds once for itself. Not the parent pid: a UI-mode or watch-mode runner lives across
 * many runs, and its pid would let a later run reuse a bundle built before an edit.
 */
export function headlessRunId(env = process.env) {
  return env[RUN_ID_ENV] || `pid-${process.pid}`
}
