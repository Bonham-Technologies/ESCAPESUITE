#!/usr/bin/env node
/**
 * List every e2e test that passed only on a retry (ESCSUITE-352).
 *
 * Usage (from apps/e2e, after a CI run of `playwright test`):
 *   node scripts/report-flaky.mjs [playwright-results.json] [flaky.json]
 * and, once every shard of a sharded run has uploaded its list (ESCSUITE-541):
 *   node scripts/report-flaky.mjs --merge <dir with the shards' flaky.json> <flaky.json> --total <n>
 *
 * CI retries the default projects twice, so a test that fails once and then
 * passes counts as passed and the job goes green. Playwright's JSON reporter
 * still marks it `flaky`. This script reads that report and, for every flaky
 * test:
 *
 * - prints a `::warning` workflow command (an annotation on the run, with the
 *   spec file and test title);
 * - appends a table to `$GITHUB_STEP_SUMMARY` when it is set;
 * - writes the list to `flaky.json` (uploaded as the `e2e-flaky` artifact, which
 *   is what the steward reads; see docs/reference/ci-cd-pipeline.md).
 *
 * ci.yml's `e2e` job runs as shards (ESCSUITE-541): each shard writes its own list, with
 * `shard: "<n>/<total>"` from `E2E_SHARD`, and the `e2e-report` job's `--merge` joins them
 * into the one `flaky.json` of the same shape that `e2e-flaky` has always carried, plus a
 * `shards` field, and `reportMissing: true` when a shard's list is missing or its report could not be read.
 * nightly.yml's `e2e` and `e2e-report` jobs do the same for `nightly-e2e-flaky` (ESCSUITE-727).
 *
 * It also lists every test, whatever its status, that carries an annotation of a
 * type in `REPORTED_ANNOTATION_TYPES` (ESCSUITE-450): a `::notice` per entry, an
 * "E2E reported annotations" table in the summary when there are any, and an
 * `annotated` array in the same `flaky.json`. Specs add such annotations with
 * `utils/consoleAnnotation.ts`; journey 01 adds `reload-fired` when ARTIST logs
 * that an export had to reload a wedged video.
 *
 * It never fails the job: the strict project is what turns a pass-on-retry red,
 * and a missing report (the run died before writing it) is noted, not fatal.
 *
 * Node built-ins only, like every other script here. Tests: report-flaky.test.mjs.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Walk a Playwright JSON report and return its flaky tests.
 *
 * @param {object} report parsed JSON reporter output
 * @param {{ repoRoot?: string }} [options] when given, `file` is made relative to it
 *   (annotations need repo-relative paths); otherwise it stays relative to the
 *   report's rootDir
 * @returns {{ file: string, line: number, title: string, project: string, retries: number }[]}
 */
export function findFlakyTests(report, { repoRoot } = {}) {
  const flaky = []
  forEachTest(report, repoRoot, ({ file, line, title, test }) => {
    if (test.status !== 'flaky') return
    const results = test.results ?? []
    flaky.push({
      file,
      line,
      title,
      project: test.projectName ?? '',
      retries: results.length ? Math.max(...results.map((r) => r.retry ?? 0)) : 0,
    })
  })
  return flaky
}

/** Call `visitTest` with each test in the report, its file, line and full title. */
function forEachTest(report, repoRoot, visitTest) {
  const rootDir = report?.config?.rootDir ?? ''

  const fileFor = (file) => {
    if (!repoRoot || !rootDir) return file
    return path.relative(repoRoot, path.resolve(rootDir, file)).split(path.sep).join('/')
  }

  const visit = (suite, titles) => {
    // The top-level suites are files; their title is the file name, not a describe.
    const ownTitles = suite.title && suite.title !== suite.file ? [...titles, suite.title] : titles
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        visitTest({
          file: fileFor(spec.file ?? suite.file ?? ''),
          line: spec.line ?? 0,
          title: [...ownTitles, spec.title].join(' › '),
          test,
        })
      }
    }
    for (const child of suite.suites ?? []) visit(child, ownTitles)
  }

  for (const suite of report?.suites ?? []) visit(suite, [])
}

/**
 * Annotation types worth surfacing from a passing run. `reload-fired`: ARTIST's
 * export reloaded a video that stopped completing seeks (ESCSUITE-412), recorded
 * by journey 01; ESCSUITE-417 counts these across nightly runs.
 */
export const REPORTED_ANNOTATION_TYPES = ['reload-fired']

/**
 * Walk a Playwright JSON report and return one entry per reported annotation.
 *
 * Runtime annotations sit on each attempt's result, and Playwright also copies
 * them to the test, so the two are merged: an entry on the test that matches one
 * on a result is not listed twice.
 *
 * @param {object} report parsed JSON reporter output
 * @param {{ repoRoot?: string, types?: string[] }} [options] `repoRoot` as for
 *   {@link findFlakyTests}; `types` defaults to {@link REPORTED_ANNOTATION_TYPES}
 * @returns {{ file: string, line: number, title: string, project: string, status: string,
 *   retry: number | null, type: string, description: string }[]}
 */
export function findAnnotatedTests(report, { repoRoot, types = REPORTED_ANNOTATION_TYPES } = {}) {
  const wanted = new Set(types)
  const annotated = []
  forEachTest(report, repoRoot, ({ file, line, title, test }) => {
    const seen = new Set()
    const add = (annotation, retry) => {
      if (!wanted.has(annotation?.type)) return
      const key = `${annotation.type}\n${annotation.description ?? ''}`
      if (retry === null && seen.has(key)) return
      seen.add(key)
      annotated.push({
        file,
        line,
        title,
        project: test.projectName ?? '',
        status: test.status ?? '',
        retry,
        type: annotation.type,
        description: annotation.description ?? '',
      })
    }
    for (const result of test.results ?? []) {
      for (const annotation of result.annotations ?? []) add(annotation, result.retry ?? 0)
    }
    for (const annotation of test.annotations ?? []) add(annotation, null)
  })
  return annotated
}

/** Escape a workflow-command message (GitHub's `escapeData`). */
const escapeData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
/** Escape a workflow-command property (GitHub's `escapeProperty`). */
const escapeProperty = (s) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C')

/** A Markdown table cell: backslashes first, then pipes, and no line breaks. */
const cell = (s) => String(s).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')

/** One `::warning` line per flaky test. */
export function toAnnotations(flaky) {
  return flaky.map(
    (t) =>
      `::warning file=${escapeProperty(t.file)},line=${t.line},title=${escapeProperty('Flaky e2e test')}::` +
      escapeData(`${t.file} › ${t.title} [${t.project}] failed, then passed on retry ${t.retries}`)
  )
}

/** One `::notice` line per reported annotation. */
export function toNotices(annotated) {
  return annotated.map(
    (t) =>
      `::notice file=${escapeProperty(t.file)},line=${t.line},title=${escapeProperty(`e2e annotation: ${t.type}`)}::` +
      escapeData(`${t.file} › ${t.title} [${t.project}]: ${t.description}`)
  )
}

/** Markdown for the job summary's annotations section; empty when there are none. */
export function toAnnotatedSummary(annotated) {
  if (annotated.length === 0) return ''
  const rows = annotated.map(
    (t) =>
      `| \`${cell(t.file)}:${t.line}\` | ${cell(t.title)} | ${cell(t.project)} | ${cell(t.type)} | ${cell(t.description)} |`
  )
  return [
    `\n### E2E reported annotations (${annotated.length})`,
    '',
    'Tests that recorded one of the annotation types `scripts/report-flaky.mjs` reports. They do not fail the run.',
    '',
    '| Spec | Test | Project | Type | Message |',
    '|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n')
}

/** Markdown for the job summary. Always says something, so a clean run is visible too. */
export function toSummary(flaky) {
  if (flaky.length === 0) return '### E2E flaky tests\n\nNone: every test passed on its first attempt.\n'
  const rows = flaky.map(
    (t) => `| \`${cell(t.file)}:${t.line}\` | ${cell(t.title)} | ${cell(t.project)} | ${t.retries} |`
  )
  return [
    `### E2E flaky tests (${flaky.length})`,
    '',
    'These failed at least once and passed on a retry, so the job stayed green. Fix them or file a ticket.',
    '',
    '| Spec | Test | Project | Passed on retry |',
    '|---|---|---|---|',
    ...rows,
    '',
  ].join('\n')
}

/**
 * The shard a `flaky.json` came from: its `shard` field ("2/4", written when `E2E_SHARD` is
 * set), else a `shard-<n>` in its path (the artifact folder `e2e-flaky-shard-<n>`).
 *
 * @returns {number | null}
 */
export function shardOf(data, source = '') {
  const fromField = /^(\d+)\/\d+$/.exec(String(data?.shard ?? ''))
  if (fromField) return Number(fromField[1])
  const fromPath = /shard-(\d+)(?:[\\/]|$)/.exec(source)
  return fromPath ? Number(fromPath[1]) : null
}

/**
 * Merge the per-shard `flaky.json` lists of one sharded e2e run (ESCSUITE-541) into one list
 * of the same shape, so a reader of the `e2e-flaky` artifact sees one file for the whole run.
 *
 * `reportMissing` is true when any shard's list is absent (its job never delivered one) or says
 * `reportMissing` itself, because the merged list is then incomplete; `shards` says which.
 *
 * @param {{ source: string, data: object | null }[]} parts one per `flaky.json` found; `data`
 *   is null when the file could not be parsed
 * @param {{ total: number, sha?: string | null, ref?: string | null, runId?: string | null }} options
 */
export function mergeFlakyLists(parts, { total, sha = null, ref = null, runId = null }) {
  const byShard = new Map()
  const unattributed = []
  for (const part of parts) {
    const shard = shardOf(part.data, part.source)
    if (shard === null || shard < 1 || shard > total || byShard.has(shard)) unattributed.push(part.source)
    else byShard.set(shard, part)
  }
  const ordered = [...byShard.entries()].sort(([a], [b]) => a - b)
  const all = Array.from({ length: total }, (_, i) => i + 1)
  const missing = all.filter((n) => !byShard.has(n))
  const reportMissing = ordered.filter(([, p]) => p.data === null || p.data.reportMissing === true).map(([n]) => n)
  const pick = (key) => ordered.map(([, p]) => p.data?.[key]).find((v) => v !== undefined && v !== null) ?? null
  return {
    sha: sha ?? pick('sha'),
    ref: ref ?? pick('ref'),
    runId: runId ?? pick('runId'),
    reportMissing: missing.length > 0 || reportMissing.length > 0,
    shards: { total, reported: ordered.map(([n]) => n), missing, reportMissing, unattributed },
    flaky: ordered.flatMap(([, p]) => p.data?.flaky ?? []),
    annotated: ordered.flatMap(([, p]) => p.data?.annotated ?? []),
  }
}

/** A note for the job summary when the merged list is incomplete; empty when it is whole. */
export function toShardNote(merged) {
  const { total, missing, reportMissing } = merged.shards
  const notes = []
  if (missing.length) notes.push(`no list from shard(s) ${missing.join(', ')} of ${total} (its job did not deliver one)`)
  if (reportMissing.length) notes.push(`shard(s) ${reportMissing.join(', ')} of ${total} had no readable Playwright report`)
  return notes.length ? `Incomplete: ${notes.join('; ')}. Flaky tests in those shards are not listed.` : ''
}

/** Every `flaky.json` under `dir`, at any depth (each shard's is in its own folder). */
function findFlakyFiles(dir) {
  if (!existsSync(dir)) return []
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) found.push(...findFlakyFiles(full))
    else if (entry.name === 'flaky.json') found.push(full)
  }
  return found.sort()
}

/**
 * `--merge <dir> <out.json> --total <n>`: merge the shards' lists under `dir` into `out.json`
 * and write the whole run's summary. The shards already printed their own annotations.
 */
function mergeMain(args) {
  const [dir, outPath, flag, totalArg] = args
  const total = Number(totalArg)
  if (!dir || !outPath || flag !== '--total' || !Number.isInteger(total) || total < 1) {
    console.error('Usage: report-flaky.mjs --merge <dir> <out.json> --total <number of shards>')
    process.exitCode = 2
    return
  }
  const parts = findFlakyFiles(dir).map((source) => {
    try {
      return { source, data: JSON.parse(readFileSync(source, 'utf8')) }
    } catch {
      return { source, data: null }
    }
  })
  const merged = mergeFlakyLists(parts, {
    total,
    sha: process.env.GITHUB_SHA ?? null,
    ref: process.env.GITHUB_REF ?? null,
    runId: process.env.GITHUB_RUN_ID ?? null,
  })
  const note = toShardNote(merged)
  if (note) console.log(`::warning title=Flaky e2e report incomplete::${escapeData(note)}`)
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  if (summaryPath) {
    const header = `Merged from ${merged.shards.reported.length} of ${total} e2e shards.${note ? ` ${note}` : ''}\n\n`
    appendFileSync(summaryPath, header + toSummary(merged.flaky) + toAnnotatedSummary(merged.annotated))
  }
  writeFileSync(outPath, JSON.stringify(merged, null, 2) + '\n')
  console.log(
    `${merged.flaky.length} flaky test(s) and ${merged.annotated.length} reported annotation(s) ` +
      `from ${merged.shards.reported.length} of ${total} shard(s) written to ${outPath}`
  )
}

function main(argv) {
  if (argv[2] === '--merge') {
    mergeMain(argv.slice(3))
    return
  }
  const reportPath = argv[2] ?? 'playwright-results.json'
  const outPath = argv[3] ?? 'flaky.json'
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  const repoRoot = process.env.GITHUB_WORKSPACE
  // A sharded run (ESCSUITE-541) names its shard, "2/4", so the merge can tell which is missing.
  const shard = process.env.E2E_SHARD ? { shard: process.env.E2E_SHARD } : {}

  // A missing or unreadable report (the run died before or while writing it) is
  // noted, never fatal: this step must not turn a green job red.
  const giveUp = (note) => {
    console.log(`::warning title=Flaky e2e report missing::${escapeData(note)}`)
    if (summaryPath) appendFileSync(summaryPath, `### E2E flaky tests\n\n${note}\n`)
    writeFileSync(outPath, JSON.stringify({ ...shard, reportMissing: true, flaky: [], annotated: [] }, null, 2) + '\n')
  }

  if (!existsSync(reportPath)) {
    giveUp(`No Playwright JSON report at ${reportPath}; the e2e run ended before writing it, so flaky tests could not be listed.`)
    return
  }

  let report
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'))
  } catch (error) {
    giveUp(`The Playwright JSON report at ${reportPath} could not be parsed (${error.message}), so flaky tests could not be listed.`)
    return
  }
  const flaky = findFlakyTests(report, { repoRoot })
  const annotated = findAnnotatedTests(report, { repoRoot })
  for (const line of toAnnotations(flaky)) console.log(line)
  for (const line of toNotices(annotated)) console.log(line)
  if (summaryPath) appendFileSync(summaryPath, toSummary(flaky) + toAnnotatedSummary(annotated))
  writeFileSync(
    outPath,
    JSON.stringify(
      {
        sha: process.env.GITHUB_SHA ?? null,
        ref: process.env.GITHUB_REF ?? null,
        runId: process.env.GITHUB_RUN_ID ?? null,
        ...shard,
        flaky,
        annotated,
      },
      null,
      2
    ) + '\n'
  )
  console.log(`${flaky.length} flaky test(s) and ${annotated.length} reported annotation(s) written to ${outPath}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv)
}
