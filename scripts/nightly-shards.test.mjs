/**
 * ESCSUITE-727: the Nightly's three-browser run is a matrix of Playwright shards, in a job of
 * its own, because one job had grown to its 120-minute limit. This guards that wiring, reading
 * `.github/workflows/nightly.yml` as text like the other workflow tests: every shard runs, with
 * every browser project and the nightly's knobs, and `e2e-report` joins the shards' flaky lists
 * into the one `nightly-e2e-flaky` artifact that docs/reference/ci-cd-pipeline.md reads.
 *
 * Node's built-in runner, no dependencies:
 *
 *   node --test scripts/nightly-shards.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const nightly = readFileSync(join(repoRoot, '.github/workflows/nightly.yml'), 'utf8');

/** The text of one job, comments taken out so a commented-out line does not count. */
function jobText(name) {
  const [, rest] = nightly.replace(/^\s*#.*\n/gm, '').split(new RegExp(`^  ${name}:$`, 'm'));
  return rest?.split(/^ {2}[\w-]+:$/m)[0] ?? '';
}

/** One step of a job, from its `- name:` line to the next step. */
function step(job, name) {
  const text = job.split(/^ {6}- name: /m).find((s) => s.startsWith(`${name}\n`));
  assert.ok(text, `there is no step "${name}"`);
  return text;
}

/** The shell of a step's `run: |` block. */
const script = (text) =>
  text
    .slice(text.indexOf('run: |\n') + 'run: |\n'.length)
    .split('\n')
    .filter((line) => /^ {10}/.test(line))
    .map((line) => line.slice(10))
    .join('\n');

const e2e = jobText('e2e');
const report = jobText('e2e-report');
const total = Number(nightly.match(/^ {2}E2E_SHARD_TOTAL: '(\d+)'$/m)?.[1]);
const shards = Array.from({ length: total }, (_, i) => i + 1);

test('the shards are 1 to E2E_SHARD_TOTAL, and one red shard does not stop the others', () => {
  const matrix = e2e.match(/^ {8}shard: \[([^\]]*)\]$/m)?.[1].split(',').map(Number);
  assert.ok(total >= 2, 'nightly.yml has no E2E_SHARD_TOTAL');
  assert.deepEqual(matrix, shards);
  assert.match(e2e, /^ {6}fail-fast: false$/m);
});

test('each shard runs its share of every browser project, with the nightly knobs', () => {
  const run = step(e2e, 'Run E2E tests (Chromium, Firefox, WebKit)');
  assert.match(run, /^ {8}run: pnpm test:e2e:browsers --shard="\$E2E_SHARD"$/m);
  assert.match(run, /^ {10}E2E_SHARD: \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}$/m);
  for (const knob of ["E2E_CROSS_BROWSER: '1'", "E2E_NIGHTLY: '1'", "E2E_PULSE_NULL_SINK: '1'", "SOAK_CYCLES: '200'", "SOAK_RELOADS: '30'"]) {
    assert.ok(run.includes(knob), `the e2e step does not set ${knob}`);
  }
  // Retries are each project's own: chromium-strict has none.
  assert.doesNotMatch(e2e, /--retries|--project/);
  assert.equal(nightly.match(/run: pnpm test:e2e:browsers/g).length, 1, 'only the shards run the suite');
  const scripts = JSON.parse(readFileSync(join(repoRoot, 'apps/e2e/package.json'), 'utf8')).scripts;
  for (const project of ['chromium', 'chromium-strict', 'firefox', 'webkit']) {
    assert.match(scripts['test:browsers'], new RegExp(`--project=${project}( |$)`));
  }
});

test('the browser caches never mix: all three in the shards, Chromium alone elsewhere', () => {
  assert.match(e2e, /^ {10}key: playwright-all-/m);
  assert.match(jobText('nightly'), /^ {10}key: playwright-\$\{\{ runner\.os \}\}/m);
  assert.match(jobText('nightly'), /playwright install chromium;/);
});

test('every artifact a shard uploads has the shard in its name', () => {
  const names = [...e2e.matchAll(/^ {10}name: (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(names, [
    'nightly-playwright-report-shard-${{ matrix.shard }}',
    'nightly-test-results-shard-${{ matrix.shard }}',
  ]);
});

test('every shard hands its flaky list to e2e-report, whatever the tests did', () => {
  const handOver = step(e2e, 'Hand the flaky list to e2e-report');
  assert.match(handOver, /^ {8}id: flaky-output$/m);
  const listFlaky = step(e2e, 'Report flaky tests');
  assert.match(listFlaky, /^ {8}run: node scripts\/report-flaky\.mjs playwright-results\.json flaky\.json$/m);
  assert.ok(e2e.indexOf(listFlaky) < e2e.indexOf(handOver), 'the list is handed over before it is written');
  // Any of these missing would leave the Nightly green with every list lost.
  for (const text of [listFlaky, handOver]) {
    assert.match(text, /^ {8}if: always\(\)$/m);
    assert.match(text, /^ {8}working-directory: apps\/e2e$/m);
    assert.match(text, /^ {10}E2E_SHARD: \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}$/m);
  }
  const outputs = [...e2e.matchAll(/^ {6}flaky-(\d+): \$\{\{ steps\.flaky-output\.outputs\.flaky-(\d+) \}\}$/gm)];
  assert.deepEqual(outputs.map((m) => [Number(m[1]), Number(m[2])]), shards.map((n) => [n, n]));
  const merge = step(report, 'Merge flaky test lists');
  const env = [...merge.matchAll(/^ {10}FLAKY_(\d+): \$\{\{ needs\.e2e\.outputs\.flaky-(\d+) \}\}$/gm)];
  assert.deepEqual(env.map((m) => [Number(m[1]), Number(m[2])]), shards.map((n) => [n, n]));
  // A test title reaches the shell only through `env`, never expanded into the script.
  assert.doesNotMatch(script(merge), /\$\{\{/);
  assert.doesNotMatch(script(handOver), /\$\{\{/);
  // Outputs, because actions.lock does not list download-artifact for this workflow.
  const uses = [...report.matchAll(/^ +uses: ([^@]+)@/gm)].map((m) => m[1]);
  assert.deepEqual(uses, ['actions/checkout', 'actions/upload-artifact']);
});

test('a red shard still writes its summary and uploads its Playwright report', () => {
  const summary = step(e2e, 'Nightly summary');
  assert.match(summary, /^ {8}if: always\(\)$/m);
  assert.match(summary, /^ {10}E2E_SHARD: \$\{\{ matrix\.shard \}\}/m);
  assert.match(step(e2e, 'Upload Playwright Report'), /^ {8}if: always\(\)$/m);
  assert.doesNotMatch(e2e, /continue-on-error/);
});

test('e2e-report runs whatever the shards concluded, and keeps the artifact the recipe reads', () => {
  assert.match(report, /^ {4}needs: e2e$/m);
  // always(), not !cancelled(): a shard stopped at its time limit must still be reported.
  assert.match(report, /^ {4}if: \$\{\{ always\(\) && needs\.e2e\.result != 'skipped' \}\}$/m);
  const upload = step(report, 'Upload flaky test list');
  assert.match(upload, /^ {10}name: nightly-e2e-flaky$/m);
  assert.match(upload, /^ {10}path: apps\/e2e\/flaky\.json$/m);
  assert.match(upload, /^ {10}retention-days: 30$/m);
  assert.equal(nightly.match(/name: nightly-e2e-flaky$/gm).length, 1);
});

/** Run the workflow's own two scripts: each shard's hand-over, then the merge. */
function handOverAndMerge(lists) {
  const dir = mkdtempSync(join(tmpdir(), 'nightly-shards-'));
  try {
    const sh = (code, cwd, env) =>
      execFileSync('bash', ['-eo', 'pipefail', '-c', code], { cwd, env: { ...process.env, GITHUB_STEP_SUMMARY: '', ...env }, encoding: 'utf8' });
    const env = { E2E_SHARD_TOTAL: String(total) };
    for (const n of shards) {
      const cwd = join(dir, `runner-${n}`);
      const output = join(cwd, 'output');
      mkdirSync(cwd);
      writeFileSync(output, '');
      if (lists[n]) writeFileSync(join(cwd, 'flaky.json'), JSON.stringify(lists[n], null, 2));
      sh(script(step(e2e, 'Hand the flaky list to e2e-report')), cwd, { GITHUB_OUTPUT: output, E2E_SHARD: `${n}/${total}` });
      const line = readFileSync(output, 'utf8');
      assert.ok(line === '' || new RegExp(`^flaky-${n}=.*\\n$`).test(line), 'a shard writes one line, its own');
      env[`FLAKY_${n}`] = line.replace(/^flaky-\d+=/, '').trimEnd();
    }
    mkdirSync(join(dir, 'apps/e2e'), { recursive: true });
    const merge = script(step(report, 'Merge flaky test lists')).replace(
      'node apps/e2e/scripts/',
      `node ${join(repoRoot, 'apps/e2e/scripts')}/`
    );
    sh(merge, dir, env);
    return JSON.parse(readFileSync(join(dir, 'apps/e2e/flaky.json'), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const entry = (title) => ({ file: 'a.spec.ts', line: 1, title, project: 'firefox', retries: 1 });
const list = (n, titles = []) => ({ shard: `${n}/${total}`, reportMissing: false, flaky: titles.map(entry), annotated: [] });

test('the workflow scripts carry every list across, quotes and expansions in a title included', () => {
  const odd = 'says "it\'s $HOME" › `date` 100%\nnext';
  const merged = handOverAndMerge(Object.fromEntries(shards.map((n) => [n, list(n, n === 2 ? [odd] : [])])));
  assert.equal(merged.reportMissing, false);
  assert.deepEqual(merged.shards.reported, shards);
  assert.deepEqual(merged.flaky.map((t) => t.title), [odd]);
});

test('a shard with no list, or one too long to hand over, makes the merged list say so', () => {
  const lists = Object.fromEntries(shards.map((n) => [n, list(n)]));
  delete lists[1];
  lists[2] = list(2, Array.from({ length: 2000 }, (_, i) => `flaky ${i} ${'x'.repeat(60)}`));
  const merged = handOverAndMerge(lists);
  assert.equal(merged.reportMissing, true);
  assert.deepEqual(merged.shards.missing, [1, 2]);
});
