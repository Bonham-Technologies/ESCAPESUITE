/**
 * Unit tests for `report-nightly.mjs` (ESCSUITE-353), plus a weak guard on
 * `.github/workflows/nightly.yml`: it greps the YAML for the tokens the nightly
 * depends on (it cannot run the workflow; a workflow_dispatch run does that).
 *
 *   pnpm --filter @escapesuite/e2e run test:scripts
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { findFailedTests, toE2eSummary, toPropertySummary } from './report-nightly.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.join(here, 'report-nightly.mjs')
const repoRoot = path.resolve(here, '../../..')

const result = (retry, status) => ({ retry, status })

/** Shaped like Playwright's JSON reporter output. */
const report = {
  config: { rootDir: '/repo/apps/e2e/tests' },
  suites: [
    {
      title: 'escapeplan/home.spec.ts',
      file: 'escapeplan/home.spec.ts',
      specs: [
        {
          title: 'loads',
          file: 'escapeplan/home.spec.ts',
          line: 4,
          tests: [
            { projectName: 'chromium', status: 'expected', results: [result(0, 'passed')] },
            {
              projectName: 'webkit',
              status: 'unexpected',
              results: [result(0, 'failed'), result(1, 'failed'), result(2, 'timedOut')],
            },
          ],
        },
      ],
      suites: [
        {
          title: 'Hero',
          file: 'escapeplan/home.spec.ts',
          specs: [
            {
              title: 'plays | the reel',
              file: 'escapeplan/home.spec.ts',
              line: 12,
              tests: [
                { projectName: 'firefox', status: 'flaky', results: [result(0, 'failed'), result(1, 'passed')] },
                { projectName: 'firefox', status: 'skipped', results: [] },
                { projectName: 'chromium-strict', status: 'unexpected', results: [result(0, 'failed')] },
              ],
            },
          ],
        },
      ],
    },
  ],
}

test('finds only tests that failed on every attempt, with project and last result', () => {
  assert.deepEqual(findFailedTests(report), [
    { file: 'escapeplan/home.spec.ts', line: 4, title: 'loads', project: 'webkit', status: 'timedOut' },
    {
      file: 'escapeplan/home.spec.ts',
      line: 12,
      title: 'Hero › plays | the reel',
      project: 'chromium-strict',
      status: 'failed',
    },
  ])
  assert.deepEqual(findFailedTests({}), [])
})

test('the property summary names the seed with its replay command', () => {
  const md = toPropertySummary({ seed: '1234', runs: '5000', outcome: 'failure' })
  assert.match(md, /Seed \*\*1234\*\*, 5000 runs: failure\./)
  assert.match(md, /ARTIST_FUZZ_SEED=1234 ARTIST_FUZZ_RUNS=5000 pnpm --filter=@escapesuite\/artist exec vitest run/)
})

test('an empty seed or outcome (a step that never ran) reads as unknown, not blank', () => {
  const md = toPropertySummary({ seed: '', runs: '', outcome: '' })
  assert.match(md, /Seed \*\*unknown\*\*, unknown runs: unknown\./)
  assert.match(md, /ARTIST_FUZZ_SEED=<seed> ARTIST_FUZZ_RUNS=5000 pnpm/)
})

test('the e2e summary lists the failures and names its shard', () => {
  const md = toE2eSummary({ failed: findFailedTests(report), shard: '2/4' })
  assert.match(md, /^### Nightly: e2e \(Chromium, Firefox, WebKit\), shard 2\/4$/m)
  assert.match(md, /2 failing test\(s\)/)
  assert.match(md, /\| `escapeplan\/home.spec.ts:12` \| Hero › plays \\\| the reel \| chromium-strict \| failed \|/)
  assert.match(toE2eSummary({ failed: [] }), /No failing tests\./)
  assert.match(toE2eSummary({ failed: null, reportNote: 'gone' }), /gone/)
})

test('the CLI appends one part to the step summary, and notes a missing or broken report without failing', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-nightly-'))
  const reportPath = path.join(dir, 'results.json')
  const brokenPath = path.join(dir, 'broken.json')
  const summaryPath = path.join(dir, 'summary.md')
  writeFileSync(reportPath, JSON.stringify(report))
  writeFileSync(brokenPath, '{')
  writeFileSync(summaryPath, '')
  const env = { ...process.env, GITHUB_STEP_SUMMARY: summaryPath, ARTIST_FUZZ_SEED: '42', ARTIST_FUZZ_RUNS: '5000', PROPERTY_OUTCOME: 'success', E2E_SHARD: '3/4' }
  // execFileSync throws on a non-zero exit, so returning at all proves exit 0.
  const run = (args, extra = {}) => execFileSync(process.execPath, [script, ...args], { env: { ...env, ...extra }, encoding: 'utf8' })
  run(['--property'])
  const property = readFileSync(summaryPath, 'utf8')
  assert.match(property, /Seed \*\*42\*\*, 5000 runs: success\./)
  assert.doesNotMatch(property, /Nightly: e2e/)
  run(['--e2e', reportPath])
  const both = readFileSync(summaryPath, 'utf8')
  assert.ok(both.startsWith(property), 'the second call appends')
  assert.match(both, /shard 3\/4\n\n2 failing test\(s\)/)

  const stdout = { GITHUB_STEP_SUMMARY: '' }
  assert.match(run(['--e2e', path.join(dir, 'nope.json')], stdout), /No Playwright JSON report at .*nope\.json/)
  assert.match(run(['--e2e', brokenPath], stdout), /broken\.json could not be parsed/)
})

test('the CLI refuses to guess which part to write', () => {
  const { status, stderr } = spawnSync(process.execPath, [script, 'playwright-results.json'], { encoding: 'utf8' })
  assert.equal(status, 2)
  assert.match(stderr, /Usage: .*--property/)
})

const nightlyYml = readFileSync(path.join(repoRoot, '.github/workflows/nightly.yml'), 'utf8')
const ciYml = readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8')

test('nightly.yml runs at 11:00 UTC and on dispatch, with every nightly knob set', () => {
  assert.match(nightlyYml, /cron: '0 11 \* \* \*'/)
  assert.match(nightlyYml, /^\s{2}workflow_dispatch:/m)
  assert.match(nightlyYml, /run: pnpm test:e2e:browsers/)
  for (const knob of [/E2E_CROSS_BROWSER: '1'/, /E2E_NIGHTLY: '1'/, /SOAK_CYCLES: '200'/, /SOAK_RELOADS: '30'/, /ARTIST_FUZZ_RUNS: '5000'/]) {
    assert.match(nightlyYml, knob)
  }
  assert.match(nightlyYml, /GITHUB_RUN_ID % 2147483647/)
  assert.match(nightlyYml, /playwright install chromium firefox webkit/)
  assert.match(nightlyYml, /node scripts\/report-nightly\.mjs --property$/m)
  assert.match(nightlyYml, /node scripts\/report-nightly\.mjs --e2e playwright-results\.json$/m)
  assert.match(nightlyYml, /path: apps\/e2e\/playwright-report\//)
})

// ESCSUITE-389: the runner has no sound device, and without one Firefox's AudioContext
// never leaves `suspended`, so CRAFT's recorder waits on `resume()` forever and every
// Firefox recording test times out at Start. The nightly starts a PulseAudio sink first.
test('nightly.yml gives Firefox an audio sink before the e2e step', () => {
  const sinkStep = nightlyYml.indexOf('- name: Start a PulseAudio sink')
  const e2eStep = nightlyYml.indexOf('- name: Run E2E tests (Chromium, Firefox, WebKit)')
  assert.ok(sinkStep > 0, 'nightly.yml has no PulseAudio step')
  assert.ok(sinkStep < e2eStep, 'the PulseAudio step must come before the e2e step')
  const step = nightlyYml.slice(sinkStep, e2eStep)
  assert.match(step, /apt-get install -y[^\n]*pulseaudio/)
  assert.match(step, /pulseaudio --start/)
  // ESCSUITE-396: a sink timed by the system clock. On module-null-sink an unmuted <video>
  // in Firefox stalls at currentTime 0 (muted, or with no PulseAudio, it plays).
  assert.match(step, /module-pipe-sink[^\n]*\\\n[^\n]*use_system_clock_for_timing=yes/)
  assert.doesNotMatch(step, /module-null-sink/)
  // A sink that never came up must fail this step, not 35 tests an hour later.
  assert.match(step, /pactl list short sinks/)
  assert.match(nightlyYml.slice(e2eStep), /^\s+if: .*steps\.audio-sink\.outcome == 'success'/m)
  // playwright.config.ts keeps Chromium off the sink only when the e2e step sets this: on it,
  // Chromium's <video> clock stalls.
  const nextStep = nightlyYml.indexOf('\n      - name:', e2eStep + 1)
  assert.match(nightlyYml.slice(e2eStep, nextStep), /^\s+E2E_PULSE_NULL_SINK: '1'$/m)
  const playwrightConfig = readFileSync(path.join(repoRoot, 'apps/e2e/playwright.config.ts'), 'utf8')
  assert.match(playwrightConfig, /process\.env\.E2E_PULSE_NULL_SINK === '1'/)
  assert.match(playwrightConfig, /PULSE_SERVER: /)
})

// ESCSUITE-531: playwright.config.ts ignores tests/standalone/, so the nightly builds the
// offline files and runs the air-gapped journey on them in a step of its own.
test('nightly.yml runs the air-gapped journey on freshly built offline files', () => {
  const build = nightlyYml.indexOf('- name: Build the offline single-file builds')
  const run = nightlyYml.indexOf('- name: Run the air-gapped journey (offline files, network off)')
  assert.ok(build > 0 && run > build, 'the nightly builds the offline files, then runs the journey')
  assert.match(nightlyYml.slice(build, run), /run: pnpm build:standalone/)
  const step = nightlyYml.slice(run, nightlyYml.indexOf('\n      - name:', run + 1))
  assert.match(step, /--config=playwright\.standalone\.config\.ts tests\/standalone\/air-gapped\.spec\.ts/)
  // Its own output folder: Playwright empties its output folder first, and the intranet suite
  // runs after this one.
  assert.match(step, /--output=test-results\/air-gapped/)
  assert.match(step, /PULSE_SERVER: /)
})

test('ci-status does not depend on the nightly', () => {
  const ciStatus = ciYml.slice(ciYml.indexOf('\n  ci-status:'))
  assert.ok(ciStatus.length > 1, 'ci.yml has no ci-status job')
  assert.doesNotMatch(ciStatus, /nightly/i)
})

test('the nightly pins its actions the way ci.yml does', () => {
  const uses = (yml) => new Set([...yml.matchAll(/uses: (\S+)/g)].map((m) => m[1]))
  const ciUses = uses(ciYml)
  for (const action of uses(nightlyYml)) assert.ok(ciUses.has(action), `${action} is not pinned as in ci.yml`)
})
