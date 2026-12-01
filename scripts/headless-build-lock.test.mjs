/**
 * Unit tests for `headless-build-lock.mjs` (ESCSUITE-528): concurrent callers in separate
 * processes build the headless bundle once per run id, one build at a time.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { buildHeadlessOnce, headlessRunId, RUN_ID_ENV, withHeadlessBuildLock } from './headless-build-lock.mjs'

const MODULE = fileURLToPath(new URL('./headless-build-lock.mjs', import.meta.url))

const tmpDirs = []
after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true })
})

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'headless-build-lock-'))
  tmpDirs.push(dir)
  return {
    dir,
    lockDir: join(dir, 'state/lock'),
    markerFile: join(dir, 'state/built-for-run'),
    bundle: join(dir, 'dist-headless/headless.html'),
    log: join(dir, 'builds.log'),
  }
}

/**
 * One separate Node process calling buildHeadlessOnce, as one Playwright worker would. Its
 * "build" logs start and end lines around a pause, so overlapping builds show in the log.
 */
function worker(box, runId, { buildMs = 300, pollMs = 20 } = {}) {
  const script = `
    import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
    import { dirname } from 'node:path'
    import { buildHeadlessOnce } from ${JSON.stringify(MODULE)}
    const box = ${JSON.stringify(box)}
    const result = buildHeadlessOnce({
      runId: ${JSON.stringify(runId)},
      bundle: box.bundle,
      markerFile: box.markerFile,
      lockDir: box.lockDir,
      pollMs: ${pollMs},
      timeoutMs: 20000,
      build() {
        appendFileSync(box.log, 'start ' + process.pid + '\\n')
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${buildMs})
        mkdirSync(dirname(box.bundle), { recursive: true })
        writeFileSync(box.bundle, '<html></html>')
        appendFileSync(box.log, 'end ' + process.pid + '\\n')
      },
    })
    process.stdout.write(result)
  `
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`worker exited ${code}`))))
  })
}

function builds(box) {
  return existsSync(box.log) ? readFileSync(box.log, 'utf8').trim().split('\n') : []
}

test('workers of one run build the bundle once between them', async () => {
  const box = sandbox()
  const results = await Promise.all([worker(box, 'run-1'), worker(box, 'run-1'), worker(box, 'run-1')])
  assert.deepEqual(results.toSorted(), ['built', 'reused', 'reused'])
  const lines = builds(box)
  assert.equal(lines.length, 2, lines.join('\n'))
  assert.match(lines[0], /^start /)
  assert.match(lines[1], /^end /)
  assert.equal(existsSync(box.lockDir), false, 'the lock is released')
})

test('builds for different runs never overlap, and each run builds', async () => {
  const box = sandbox()
  const results = await Promise.all([worker(box, 'run-a'), worker(box, 'run-b')])
  assert.deepEqual(results, ['built', 'built'])
  const lines = builds(box)
  assert.equal(lines.length, 4, lines.join('\n'))
  // Strictly start, end, start, end: the second build starts only after the first ends.
  assert.deepEqual(
    lines.map((line) => line.split(' ')[0]),
    ['start', 'end', 'start', 'end'],
  )
  assert.equal(lines[0].split(' ')[1], lines[1].split(' ')[1])
})

test('a later run, or the spec run alone, builds again', () => {
  const box = sandbox()
  let count = 0
  const build = () => {
    count++
    mkdirSync(join(box.dir, 'dist-headless'), { recursive: true })
    writeFileSync(box.bundle, 'x')
  }
  const opts = { bundle: box.bundle, markerFile: box.markerFile, lockDir: box.lockDir, build }
  assert.equal(buildHeadlessOnce({ ...opts, runId: 'one' }), 'built')
  assert.equal(buildHeadlessOnce({ ...opts, runId: 'one' }), 'reused')
  assert.equal(buildHeadlessOnce({ ...opts, runId: 'two' }), 'built')
  assert.equal(count, 2)
})

test('a missing bundle is rebuilt even when the run id matches', () => {
  const box = sandbox()
  let count = 0
  const build = () => {
    count++
    mkdirSync(join(box.dir, 'dist-headless'), { recursive: true })
    writeFileSync(box.bundle, 'x')
  }
  const opts = { bundle: box.bundle, markerFile: box.markerFile, lockDir: box.lockDir, build, runId: 'r' }
  buildHeadlessOnce(opts)
  rmSync(box.bundle)
  assert.equal(buildHeadlessOnce(opts), 'built')
  assert.equal(count, 2)
})

test('a failed build releases the lock and records nothing', () => {
  const box = sandbox()
  const opts = { bundle: box.bundle, markerFile: box.markerFile, lockDir: box.lockDir, runId: 'r' }
  assert.throws(
    () =>
      buildHeadlessOnce({
        ...opts,
        build() {
          throw new Error('vite failed')
        },
      }),
    /vite failed/,
  )
  assert.equal(existsSync(box.lockDir), false)
  assert.equal(existsSync(box.markerFile), false)
})

test('a lock left by a process that died is taken over', () => {
  const box = sandbox()
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' })
  mkdirSync(box.lockDir, { recursive: true })
  writeFileSync(join(box.lockDir, 'pid'), dead.stdout)
  assert.equal(withHeadlessBuildLock(() => 'ran', { lockDir: box.lockDir, pollMs: 10, timeoutMs: 5000 }), 'ran')
})

test('waiters that all find the same dead holder never build at once', async () => {
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' })
  for (let round = 0; round < 5; round++) {
    const box = sandbox()
    mkdirSync(box.lockDir, { recursive: true })
    writeFileSync(join(box.lockDir, 'pid'), dead.stdout)
    const runs = Array.from({ length: 8 }, (_, i) => worker(box, `run-${i}`, { buildMs: 30, pollMs: 2 }))
    assert.deepEqual(await Promise.all(runs), Array(8).fill('built'))
    const order = builds(box).map((line) => line.split(' ')[0])
    assert.deepEqual(order, Array(8).fill(['start', 'end']).flat(), `round ${round}: builds overlapped`)
  }
})

test('a lock held by a live process times out with its pid named', () => {
  const box = sandbox()
  mkdirSync(box.lockDir, { recursive: true })
  writeFileSync(join(box.lockDir, 'pid'), String(process.pid))
  assert.throws(
    () => withHeadlessBuildLock(() => 'ran', { lockDir: box.lockDir, pollMs: 10, timeoutMs: 100 }),
    new RegExp(`held by pid ${process.pid}`),
  )
})

test('the run id comes from the runner, else from this process alone', () => {
  assert.equal(headlessRunId({ [RUN_ID_ENV]: 'abc' }), 'abc')
  assert.equal(headlessRunId({}), `pid-${process.pid}`)
})
