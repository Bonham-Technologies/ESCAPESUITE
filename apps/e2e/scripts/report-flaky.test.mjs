/**
 * Unit tests for `report-flaky.mjs` (ESCSUITE-352): it must find every test
 * Playwright marked `flaky`, and only those, wherever it sits in the suite tree.
 *
 *   pnpm --filter @escapesuite/e2e run test:scripts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  findAnnotatedTests,
  findFlakyTests,
  mergeFlakyLists,
  shardOf,
  toAnnotatedSummary,
  toAnnotations,
  toNotices,
  toShardNote,
  toSummary,
} from './report-flaky.mjs'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'report-flaky.mjs')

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
          tests: [{ projectName: 'chromium', status: 'expected', results: [result(0, 'passed')] }],
        },
      ],
      suites: [
        {
          title: 'Hero',
          file: 'escapeplan/home.spec.ts',
          specs: [
            {
              title: 'plays the reel',
              file: 'escapeplan/home.spec.ts',
              line: 12,
              tests: [
                {
                  projectName: 'chromium',
                  status: 'flaky',
                  results: [result(0, 'failed'), result(1, 'timedOut'), result(2, 'passed')],
                },
                {
                  projectName: 'mobile-chromium',
                  status: 'flaky',
                  results: [result(0, 'failed'), result(1, 'passed')],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      title: 'regressions/ESCSUITE-1.spec.ts',
      file: 'regressions/ESCSUITE-1.spec.ts',
      specs: [
        {
          title: 'stays fixed',
          file: 'regressions/ESCSUITE-1.spec.ts',
          line: 7,
          tests: [
            { projectName: 'chromium-strict', status: 'unexpected', results: [result(0, 'failed')] },
            { projectName: 'chromium-strict', status: 'skipped', results: [] },
          ],
        },
      ],
    },
  ],
}

test('finds only flaky tests, with describe titles, project and the retry that passed', () => {
  assert.deepEqual(findFlakyTests(report), [
    {
      file: 'escapeplan/home.spec.ts',
      line: 12,
      title: 'Hero › plays the reel',
      project: 'chromium',
      retries: 2,
    },
    {
      file: 'escapeplan/home.spec.ts',
      line: 12,
      title: 'Hero › plays the reel',
      project: 'mobile-chromium',
      retries: 1,
    },
  ])
})

test('makes file paths repo-relative when given the repo root', () => {
  const [first] = findFlakyTests(report, { repoRoot: '/repo' })
  assert.equal(first.file, 'apps/e2e/tests/escapeplan/home.spec.ts')
})

test('an empty or clean report has no flaky tests', () => {
  assert.deepEqual(findFlakyTests({}), [])
  assert.deepEqual(findFlakyTests({ config: { rootDir: '/x' }, suites: [] }), [])
})

test('annotations carry the spec and title, with workflow-command escaping', () => {
  const [line] = toAnnotations([
    { file: 'a,b:c.spec.ts', line: 3, title: '50% done\nnext', project: 'chromium', retries: 1 },
  ])
  assert.equal(
    line,
    '::warning file=a%2Cb%3Ac.spec.ts,line=3,title=Flaky e2e test::' +
      'a,b:c.spec.ts › 50%25 done%0Anext [chromium] failed, then passed on retry 1'
  )
})

test('the summary lists each flaky test, and says so when there are none', () => {
  const md = toSummary(findFlakyTests(report))
  assert.match(md, /E2E flaky tests \(2\)/)
  assert.match(md, /\| `escapeplan\/home.spec.ts:12` \| Hero › plays the reel \| chromium \| 2 \|/)
  assert.match(toSummary([]), /None: every test passed on its first attempt/)
})

test('the CLI writes annotations, the summary and flaky.json', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-flaky-'))
  const reportPath = path.join(dir, 'results.json')
  const outPath = path.join(dir, 'flaky.json')
  const summaryPath = path.join(dir, 'summary.md')
  writeFileSync(reportPath, JSON.stringify(report))
  writeFileSync(summaryPath, '')
  const stdout = execFileSync(process.execPath, [script, reportPath, outPath], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath, GITHUB_WORKSPACE: '/repo' },
    encoding: 'utf8',
  })
  assert.equal(stdout.match(/^::warning /gm)?.length, 2)
  assert.match(stdout, /file=apps\/e2e\/tests\/escapeplan\/home.spec.ts,line=12/)
  assert.match(readFileSync(summaryPath, 'utf8'), /E2E flaky tests \(2\)/)
  assert.equal(JSON.parse(readFileSync(outPath, 'utf8')).flaky.length, 2)
})

test('the CLI notes a missing report without failing', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-flaky-'))
  const outPath = path.join(dir, 'flaky.json')
  const stdout = execFileSync(process.execPath, [script, path.join(dir, 'nope.json'), outPath], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: '' },
    encoding: 'utf8',
  })
  assert.match(stdout, /::warning title=Flaky e2e report missing::/)
  assert.deepEqual(JSON.parse(readFileSync(outPath, 'utf8')), { reportMissing: true, flaky: [], annotated: [] })
})

test('the CLI treats a truncated report like a missing one and exits 0', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-flaky-'))
  const reportPath = path.join(dir, 'results.json')
  const outPath = path.join(dir, 'flaky.json')
  const summaryPath = path.join(dir, 'summary.md')
  writeFileSync(reportPath, JSON.stringify(report).slice(0, 100))
  writeFileSync(summaryPath, '')
  // execFileSync throws on a non-zero exit, so returning at all proves exit 0.
  const stdout = execFileSync(process.execPath, [script, reportPath, outPath], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath },
    encoding: 'utf8',
  })
  assert.match(stdout, /::warning title=Flaky e2e report missing::.*could not be parsed/)
  assert.match(readFileSync(summaryPath, 'utf8'), /could not be parsed/)
  assert.deepEqual(JSON.parse(readFileSync(outPath, 'utf8')), { reportMissing: true, flaky: [], annotated: [] })
})

// ESCSUITE-450: tests that carry a reported annotation (such as journey 01's
// `reload-fired`, from utils/consoleAnnotation.ts) are listed whatever their status.

const reload = 'Export: "e2e-recording.webm" stopped completing seeks; reloaded it from a fresh copy'

/** A journey that passed but logged the reload, beside unrelated annotations. */
const annotatedReport = {
  config: { rootDir: '/repo/apps/e2e/tests' },
  suites: [
    {
      title: 'journeys/01-record-edit-export.spec.ts',
      file: 'journeys/01-record-edit-export.spec.ts',
      suites: [
        {
          title: 'Journey: Record, Edit, Export',
          file: 'journeys/01-record-edit-export.spec.ts',
          specs: [
            {
              title: 'record in ESCAPECRAFT, edit in ESCAPEARTIST, export a file',
              file: 'journeys/01-record-edit-export.spec.ts',
              line: 60,
              tests: [
                {
                  projectName: 'chromium-strict',
                  status: 'expected',
                  // Playwright copies the last attempt's runtime annotations to the
                  // test, so the same entry shows up twice; it is listed once.
                  annotations: [{ type: 'reload-fired', description: reload }],
                  results: [
                    {
                      retry: 0,
                      status: 'passed',
                      annotations: [
                        { type: 'note', description: 'not reported' },
                        { type: 'reload-fired', description: reload },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      title: 'escapeartist/soak.spec.ts',
      file: 'escapeartist/soak.spec.ts',
      specs: [
        {
          title: 'soaks',
          file: 'escapeartist/soak.spec.ts',
          line: 9,
          tests: [
            {
              projectName: 'chromium-strict',
              status: 'expected',
              annotations: [{ type: 'live counts', description: '1 | 2' }],
              results: [{ retry: 0, status: 'passed', annotations: [{ type: 'live counts', description: '1 | 2' }] }],
            },
          ],
        },
      ],
    },
  ],
}

test('finds tests with a reported annotation, once each, with the attempt that logged it', () => {
  assert.deepEqual(findAnnotatedTests(annotatedReport), [
    {
      file: 'journeys/01-record-edit-export.spec.ts',
      line: 60,
      title: 'Journey: Record, Edit, Export › record in ESCAPECRAFT, edit in ESCAPEARTIST, export a file',
      project: 'chromium-strict',
      status: 'expected',
      retry: 0,
      type: 'reload-fired',
      description: reload,
    },
  ])
  assert.equal(findAnnotatedTests(annotatedReport, { repoRoot: '/repo' })[0].file,
    'apps/e2e/tests/journeys/01-record-edit-export.spec.ts')
  assert.deepEqual(findAnnotatedTests(annotatedReport, { types: ['live counts'] }).map((t) => t.description), ['1 | 2'])
  assert.deepEqual(findAnnotatedTests(report), [])
  assert.deepEqual(findAnnotatedTests({}), [])
})

test('a test-level annotation with no matching attempt is still listed', () => {
  const r = structuredClone(annotatedReport)
  r.suites[0].suites[0].specs[0].tests[0].results = [{ retry: 0, status: 'passed' }]
  const [only] = findAnnotatedTests(r)
  assert.equal(only.description, reload)
  assert.equal(only.retry, null)
})

test('notices and the summary section name the test and the message; nothing when none', () => {
  const annotated = findAnnotatedTests(annotatedReport, { repoRoot: '/repo' })
  const [notice] = toNotices(annotated)
  assert.match(notice, /^::notice file=apps\/e2e\/tests\/journeys\/01-record-edit-export.spec.ts,line=60,title=e2e annotation%3A reload-fired::/)
  assert.match(notice, /stopped completing seeks; reloaded it from a fresh copy/)
  const md = toAnnotatedSummary(annotated)
  assert.match(md, /### E2E reported annotations \(1\)/)
  assert.match(md, /\| reload-fired \| Export: "e2e-recording.webm" stopped completing seeks; reloaded it from a fresh copy \|/)
  assert.equal(toAnnotatedSummary([]), '')
})

test('the CLI writes annotated tests to the summary and to flaky.json', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-flaky-'))
  const reportPath = path.join(dir, 'results.json')
  const outPath = path.join(dir, 'flaky.json')
  const summaryPath = path.join(dir, 'summary.md')
  writeFileSync(reportPath, JSON.stringify(annotatedReport))
  writeFileSync(summaryPath, '')
  const stdout = execFileSync(process.execPath, [script, reportPath, outPath], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath, GITHUB_WORKSPACE: '/repo' },
    encoding: 'utf8',
  })
  assert.equal(stdout.match(/^::notice /gm)?.length, 1)
  const summary = readFileSync(summaryPath, 'utf8')
  assert.match(summary, /None: every test passed on its first attempt/)
  assert.match(summary, /E2E reported annotations \(1\)/)
  const out = JSON.parse(readFileSync(outPath, 'utf8'))
  assert.deepEqual(out.flaky, [])
  assert.equal(out.annotated.length, 1)
  assert.equal(out.annotated[0].type, 'reload-fired')
  assert.equal(out.annotated[0].file, 'apps/e2e/tests/journeys/01-record-edit-export.spec.ts')
})

test('toAnnotatedSummary escapes backslashes before pipes, so a cell cannot break out of its column', () => {
  const md = toAnnotatedSummary([
    { file: 'a.spec.ts', line: 1, title: 't', project: 'p', type: 'reload-fired', description: 'C:\\x\\|y|z\nw' },
  ])
  assert.match(md, /\| C:\\\\x\\\\\\\|y\\\|z w \|$/m)
})

// ESCSUITE-541: ci.yml's e2e job runs as shards. Each writes its own flaky.json, naming its
// shard, and e2e-report merges them into the one `e2e-flaky` list the steward reads.

const flakyEntry = (file, title, project = 'chromium') => ({ file, line: 1, title, project, retries: 1 })
const annotatedEntry = (file) => ({
  file, line: 2, title: 't', project: 'chromium-strict', status: 'expected', retry: 0, type: 'reload-fired', description: 'd',
})
const shardList = (n, total, flaky = [], annotated = []) => ({
  sha: 'abc', ref: 'refs/heads/main', runId: '42', shard: `${n}/${total}`, flaky, annotated,
})

test('a shard run names its shard in flaky.json, report or no report', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-flaky-'))
  const reportPath = path.join(dir, 'results.json')
  writeFileSync(reportPath, JSON.stringify(report))
  const env = { ...process.env, GITHUB_STEP_SUMMARY: '', E2E_SHARD: '3/4' }
  execFileSync(process.execPath, [script, reportPath, path.join(dir, 'a.json')], { env, encoding: 'utf8' })
  const written = JSON.parse(readFileSync(path.join(dir, 'a.json'), 'utf8'))
  assert.equal(written.shard, '3/4')
  assert.equal(written.flaky.length, 2)
  execFileSync(process.execPath, [script, path.join(dir, 'nope.json'), path.join(dir, 'b.json')], { env, encoding: 'utf8' })
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'b.json'), 'utf8')), {
    shard: '3/4', reportMissing: true, flaky: [], annotated: [],
  })
})

test('shardOf reads the shard field, else a shard-<n> folder in the path', () => {
  assert.equal(shardOf({ shard: '2/4' }), 2)
  assert.equal(shardOf({}, 'flaky-shards/e2e-flaky-shard-3/flaky.json'), 3)
  assert.equal(shardOf(null, 'flaky-shards/e2e-flaky-shard-4'), 4)
  assert.equal(shardOf({ shard: 'two' }, 'x/flaky.json'), null)
})

test('mergeFlakyLists joins every shard in shard order, in the shape the steward reads', () => {
  const merged = mergeFlakyLists(
    [
      { source: 's/e2e-flaky-shard-2/flaky.json', data: shardList(2, 3, [flakyEntry('b.spec.ts', 'B')]) },
      { source: 's/e2e-flaky-shard-1/flaky.json', data: shardList(1, 3, [flakyEntry('a.spec.ts', 'A')], [annotatedEntry('j.spec.ts')]) },
      { source: 's/e2e-flaky-shard-3/flaky.json', data: shardList(3, 3) },
    ],
    { total: 3, runId: '42' }
  )
  assert.equal(merged.reportMissing, false)
  assert.deepEqual(merged.shards, { total: 3, reported: [1, 2, 3], missing: [], reportMissing: [], unattributed: [] })
  assert.deepEqual(merged.flaky.map((t) => t.title), ['A', 'B'])
  assert.deepEqual(merged.annotated.map((t) => t.file), ['j.spec.ts'])
  assert.equal(merged.sha, 'abc')
  assert.equal(merged.runId, '42')
  // The steward's jq: `.flaky[] + {run: $run}`, then group by `.file + " › " + .title`.
  for (const t of merged.flaky) {
    assert.equal(typeof t.file, 'string')
    assert.equal(typeof t.title, 'string')
  }
  assert.equal(toShardNote(merged), '')
})

test('a shard with no list, or with no readable report, makes the merged list say reportMissing', () => {
  const merged = mergeFlakyLists(
    [
      { source: 'a/flaky.json', data: shardList(1, 4, [flakyEntry('a.spec.ts', 'A')]) },
      { source: 'b/flaky.json', data: { shard: '2/4', reportMissing: true, flaky: [], annotated: [] } },
      { source: 's/e2e-flaky-shard-4/flaky.json', data: null },
    ],
    { total: 4 }
  )
  assert.equal(merged.reportMissing, true)
  assert.deepEqual(merged.shards.reported, [1, 2, 4])
  assert.deepEqual(merged.shards.missing, [3])
  assert.deepEqual(merged.shards.reportMissing, [2, 4])
  // What the shards that did report found is still listed.
  assert.deepEqual(merged.flaky.map((t) => t.title), ['A'])
  assert.match(toShardNote(merged), /no list from shard\(s\) 3 of 4/)
  assert.match(toShardNote(merged), /shard\(s\) 2, 4 of 4 had no readable Playwright report/)
})

test('a list from no known shard, or a second list for one shard, is set aside, not double counted', () => {
  const merged = mergeFlakyLists(
    [
      { source: 'x/flaky.json', data: shardList(1, 2, [flakyEntry('a.spec.ts', 'A')]) },
      { source: 'y/flaky.json', data: shardList(1, 2, [flakyEntry('a.spec.ts', 'A')]) },
      { source: 'z/flaky.json', data: { flaky: [flakyEntry('z.spec.ts', 'Z')] } },
      { source: 'w/flaky.json', data: shardList(7, 2) },
    ],
    { total: 2 }
  )
  assert.deepEqual(merged.flaky.map((t) => t.title), ['A'])
  assert.deepEqual(merged.shards.unattributed, ['y/flaky.json', 'z/flaky.json', 'w/flaky.json'])
  assert.deepEqual(merged.shards.missing, [2])
})

test('the CLI --merge reads download-artifact\'s folders and writes one flaky.json and the summary', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-flaky-'))
  const shardsDir = path.join(dir, 'flaky-shards')
  // download-artifact with a pattern puts each artifact in a folder named after it.
  for (const [n, flaky] of [[1, [flakyEntry('a.spec.ts', 'A')]], [2, []], [4, [flakyEntry('d.spec.ts', 'D', 'mobile-chromium')]]]) {
    mkdirSync(path.join(shardsDir, `e2e-flaky-shard-${n}`), { recursive: true })
    writeFileSync(path.join(shardsDir, `e2e-flaky-shard-${n}`, 'flaky.json'), JSON.stringify(shardList(n, 4, flaky)))
  }
  const outPath = path.join(dir, 'flaky.json')
  const summaryPath = path.join(dir, 'summary.md')
  writeFileSync(summaryPath, '')
  const stdout = execFileSync(process.execPath, [script, '--merge', shardsDir, outPath, '--total', '4'], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath, GITHUB_RUN_ID: '99', GITHUB_SHA: 'def' },
    encoding: 'utf8',
  })
  // The shards printed their own ::warning per flaky test; the merge adds only the gap.
  assert.equal(stdout.match(/^::warning title=Flaky e2e test/gm), null)
  assert.match(stdout, /^::warning title=Flaky e2e report incomplete::.*shard\(s\) 3 of 4/m)
  const out = JSON.parse(readFileSync(outPath, 'utf8'))
  assert.deepEqual(out.flaky.map((t) => t.title), ['A', 'D'])
  assert.equal(out.runId, '99')
  assert.equal(out.sha, 'def')
  assert.equal(out.reportMissing, true)
  const summary = readFileSync(summaryPath, 'utf8')
  assert.match(summary, /Merged from 3 of 4 e2e shards\./)
  assert.match(summary, /E2E flaky tests \(2\)/)
})

test('the CLI --merge with every shard present and nothing flaky writes a clean list', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-flaky-'))
  for (const n of [1, 2]) {
    mkdirSync(path.join(dir, 'in', `e2e-flaky-shard-${n}`), { recursive: true })
    writeFileSync(path.join(dir, 'in', `e2e-flaky-shard-${n}`, 'flaky.json'), JSON.stringify(shardList(n, 2)))
  }
  const outPath = path.join(dir, 'flaky.json')
  const stdout = execFileSync(process.execPath, [script, '--merge', path.join(dir, 'in'), outPath, '--total', '2'], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: '' },
    encoding: 'utf8',
  })
  assert.doesNotMatch(stdout, /::warning/)
  const out = JSON.parse(readFileSync(outPath, 'utf8'))
  assert.equal(out.reportMissing, false)
  assert.deepEqual(out.flaky, [])
  assert.deepEqual(out.annotated, [])
})

test('the CLI --merge with no shard lists at all still writes a list that says reportMissing', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-flaky-'))
  const outPath = path.join(dir, 'flaky.json')
  execFileSync(process.execPath, [script, '--merge', path.join(dir, 'absent'), outPath, '--total', '4'], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: '' },
    encoding: 'utf8',
  })
  const out = JSON.parse(readFileSync(outPath, 'utf8'))
  assert.equal(out.reportMissing, true)
  assert.deepEqual(out.shards.missing, [1, 2, 3, 4])
})

test('the CLI --merge refuses a missing or bad --total', () => {
  for (const args of [['--merge', 'd', 'o.json'], ['--merge', 'd', 'o.json', '--total', '0'], ['--merge', 'd', 'o.json', '--total', 'x']]) {
    assert.throws(
      () => execFileSync(process.execPath, [script, ...args], { stdio: 'pipe', encoding: 'utf8' }),
      (error) => error.status === 2
    )
  }
})
