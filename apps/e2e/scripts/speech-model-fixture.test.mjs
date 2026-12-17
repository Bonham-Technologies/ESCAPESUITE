/**
 * The speech model fixture (ESCSUITE-607): every file verified by size and
 * SHA-256, downloads tried 3 times with a wait between, the runtime copied
 * from the installed package, nothing half-written left looking complete.
 *
 *   node --test scripts/speech-model-fixture.test.mjs
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  FIXTURE_AUDIO,
  MANIFEST,
  RETRY_DELAYS_MS,
  checkFixture,
  fixtureFiles,
  installedRuntimePath,
  prepareFixture,
  sha256File,
  withRetries,
} from './speech-model-fixture.mjs'

const sha = (buffer) => createHash('sha256').update(buffer).digest('hex')

/**
 * The real plan with small stand-in bodies in a temporary folder, so the
 * tests move bytes, not 92 MB. The runtime is "installed" in `pkg`.
 */
function standInPlan() {
  const dir = mkdtempSync(join(tmpdir(), 'escsuite-607-'))
  const pkg = join(dir, 'pkg')
  mkdirSync(pkg)
  const bodies = new Map()
  const plan = fixtureFiles(join(dir, 'fixture'), { runtimePath: (name) => join(pkg, name) }).map((file, i) => {
    const body = Buffer.from(`stand-in ${i} ${file.name}`)
    bodies.set(file.url, body)
    if (file.copyFrom) writeFileSync(file.copyFrom, body)
    return { ...file, bytes: body.length, sha256: sha(body) }
  })
  return { dir, plan, bodies, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const serve = (bodies, fetched = []) => async (url) => {
  fetched.push(url)
  return bodies.has(url) ? { ok: true, arrayBuffer: async () => bodies.get(url) } : { ok: false, status: 404 }
}

test('the plan: six model files in one flat folder, the runtime from the installed package, and the speech', () => {
  const plan = fixtureFiles('/fx', { runtimePath: (name) => `/pkg/${name}` })
  assert.deepEqual(
    plan.map((f) => f.dest),
    [...MANIFEST.files.map((f) => `/fx/${MANIFEST.id}/${f.name}`), '/fx/audio/jfk.wav']
  )
  assert.deepEqual(plan.filter((f) => f.copyFrom).map((f) => [f.name, f.copyFrom]), [
    ['ort-wasm-simd-threaded.wasm', '/pkg/ort-wasm-simd-threaded.wasm'],
  ])
  for (const file of plan) assert.match(file.sha256, /^[0-9a-f]{64}$/)
  // Everything downloaded is pinned to a revision, never a moving branch.
  for (const file of plan.filter((f) => !f.copyFrom)) assert.match(file.url, /\/resolve\/[0-9a-f]{40}\//, file.url)
  assert.equal(plan.at(-1).sha256, FIXTURE_AUDIO.sha256)
})

test('the installed onnxruntime-web runtime is the documented file, byte for byte', async () => {
  const runtime = MANIFEST.files.find((f) => f.role === 'runtime')
  const path = installedRuntimePath(runtime.name)
  assert.equal(await sha256File(path), runtime.sha256)
  const pkg = JSON.parse(readFileSync(join(path, '../../package.json'), 'utf8'))
  assert.equal(pkg.version, MANIFEST.source.runtimeVersion)
})

test('withRetries tries 3 times, waiting 5 s and then 20 s, and gives up with the last error', async () => {
  assert.deepEqual([...RETRY_DELAYS_MS], [5_000, 20_000])
  const waits = []
  let tries = 0
  const sleep = async (ms) => waits.push(ms)
  await assert.rejects(
    withRetries(async (attempt) => {
      tries = attempt
      throw new Error(`fail ${attempt}`)
    }, { sleep }),
    /fail 3/
  )
  assert.equal(tries, 3)
  assert.deepEqual(waits, [5_000, 20_000])
  waits.length = 0
  assert.equal(await withRetries(async (attempt) => (attempt < 2 ? Promise.reject(new Error('x')) : 'ok'), { sleep }), 'ok')
  assert.deepEqual(waits, [5_000])
})

test('prepareFixture downloads what is missing, retries a failed try, copies the runtime, and keeps what is already right', async () => {
  const { plan, bodies, cleanup } = standInPlan()
  try {
    const fetched = []
    let failOnce = true
    const fetchImpl = async (url) => {
      if (failOnce && url.endsWith('vocab.json')) {
        failOnce = false
        fetched.push(url)
        return { ok: false, status: 503 }
      }
      return serve(bodies, fetched)(url)
    }
    const waits = []
    const result = await prepareFixture({ plan, fetchImpl, sleep: async (ms) => waits.push(ms) })
    assert.equal(result.written.length, plan.length)
    for (const file of plan) assert.equal(readFileSync(file.dest).toString(), bodies.get(file.url).toString(), file.name)
    assert.ok(!fetched.some((url) => url.includes('onnxruntime-web')), 'the runtime is copied, never downloaded')
    assert.equal(fetched.filter((url) => url.endsWith('vocab.json')).length, 2)
    assert.deepEqual(waits, [5_000])
    assert.deepEqual(await checkFixture(undefined, plan), [])

    // A second run keeps every verified file and fetches nothing.
    fetched.length = 0
    assert.deepEqual(await prepareFixture({ plan, fetchImpl: serve(bodies, fetched) }), { kept: plan.map((f) => f.name), written: [] })
    assert.deepEqual(fetched, [])
  } finally {
    cleanup()
  }
})

test('a download with the wrong bytes is refused after 3 tries and never left in place', async () => {
  const { plan, cleanup } = standInPlan()
  try {
    const waits = []
    const fetchImpl = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('not the model at all, longer') })
    await assert.rejects(prepareFixture({ plan, fetchImpl, sleep: async (ms) => waits.push(ms) }), /config\.json is \d+ bytes, not \d+/)
    assert.deepEqual(waits, [5_000, 20_000])
    assert.ok(!existsSync(plan[0].dest))
    assert.ok(!existsSync(`${plan[0].dest}.part`))
  } finally {
    cleanup()
  }
})

test('--from copies from a local folder, two levels down, without the network, and names a file it lacks', async () => {
  const { dir, plan, bodies, cleanup } = standInPlan()
  try {
    const from = join(dir, 'carried')
    mkdirSync(join(from, 'onnx'), { recursive: true })
    for (const file of plan.filter((f) => !f.copyFrom && f.name !== 'jfk.wav')) {
      writeFileSync(join(from, file.name.endsWith('.onnx') ? 'onnx' : '', file.name), bodies.get(file.url))
    }
    const fetchImpl = async () => assert.fail('no download with --from')
    await assert.rejects(prepareFixture({ plan, from, fetchImpl }), /jfk\.wav is not in/)
    for (const file of plan.slice(0, -1)) assert.ok(existsSync(file.dest), file.name)
  } finally {
    cleanup()
  }
})

test('checkFixture names every file that is missing or wrong', async () => {
  const { plan, cleanup } = standInPlan()
  try {
    mkdirSync(join(plan[0].dest, '..'), { recursive: true })
    writeFileSync(plan[0].dest, 'x')
    const problems = await checkFixture(undefined, plan)
    assert.equal(problems.length, plan.length)
    assert.equal(problems[0], `config.json is 1 bytes, not ${plan[0].bytes}`)
    assert.equal(problems.at(-1), 'jfk.wav is missing')
    writeFileSync(plan[0].dest, 'y'.repeat(plan[0].bytes))
    assert.match((await checkFixture(undefined, plan))[0], /^config\.json has SHA-256 [0-9a-f]{64}, not [0-9a-f]{64}$/)
  } finally {
    cleanup()
  }
})
