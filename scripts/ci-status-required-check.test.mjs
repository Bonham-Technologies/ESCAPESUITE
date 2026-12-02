/**
 * Regression guard for ESCSUITE-477: no workflow may report a *skipped* check
 * run named `ci-status`.
 *
 * `ci-status` is the one check `main`'s ruleset requires, by name, and GitHub
 * counts a skipped check run as passing. ci.yml also runs on
 * `pull_request_target` (for the changesets release PR), and on that event
 * every job is skipped for any PR not opened by `github-actions[bot]`. When
 * the skipped `ci-status` job carried the name `ci-status`, the ruleset was
 * satisfied seconds after a push, while the real `pull_request` run was still
 * going, and auto-merge merged Dependabot #1102 and #1104 on it.
 *
 * The fix gives the job a `name:` expression that is `ci-status` exactly when
 * the job runs. GitHub does not evaluate a skipped job's name expression: the
 * check run carries the expression's raw text (probed on 2026-11-17: a skipped
 * job named `${{ a && 'x' || 'y' }}` reported the check run `a && 'x' || 'y'`).
 * And were that ever to change, the expression gives the skipped job a
 * different name anyway.
 *
 * Like the other workflow tests here, this reads the YAML text (no YAML
 * dependency) and evaluates the two expressions with a small translation to
 * JavaScript; GitHub's `==`, `!=`, `&&`, `||` and parentheses behave the same
 * for these string operands.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const workflowsDir = join(here, '..', '.github/workflows');
const REPO = 'Bonham-Technologies/ESCAPESUITE';
const REQUIRED = 'ci-status';

const workflows = readdirSync(workflowsDir)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((file) => ({ file, text: readFileSync(join(workflowsDir, file), 'utf8') }));

/** The value of a two-space-deeper key in a job block, folding a `|` block scalar. */
function jobKey(block, key) {
  const lines = block.split('\n');
  const at = lines.findIndex((l) => l.startsWith(`    ${key}:`));
  if (at < 0) return undefined;
  const inline = lines[at].slice(`    ${key}:`.length).trim();
  if (inline !== '|' && inline !== '>') return inline;
  const body = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() !== '' && !line.startsWith('      ')) break;
    body.push(line.trim());
  }
  return body.join(' ').trim();
}

/** Every top-level job of a workflow: its key, `name:` and `if:`. */
function jobs(text) {
  const body = text.slice(text.indexOf('\njobs:\n') + '\njobs:\n'.length);
  const starts = [...body.matchAll(/^ {2}([A-Za-z_][\w-]*):\s*$/gm)];
  return starts.map((m, i) => {
    const block = body.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : undefined);
    return { key: m[1], name: jobKey(block, 'name'), if: jobKey(block, 'if') };
  });
}

function unquote(s) {
  return s.replace(/^(['"])(.*)\1$/, '$2');
}

/** `${{ expr }}` -> `expr`; undefined when the value is not one expression. */
function expressionOf(value) {
  const m = value?.match(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/);
  return m ? m[1] : undefined;
}

/**
 * The check run name a job reports when it is skipped: its key without a
 * `name:`, the literal name, or the raw text of a name expression (which
 * GitHub leaves unevaluated for a skipped job).
 */
function skippedCheckName(job) {
  if (job.name === undefined) return job.key;
  return expressionOf(job.name) ?? unquote(job.name);
}

/** Evaluate a GitHub expression over `github` (subset: ==, !=, &&, ||, (), always()). */
function evaluate(expr, github) {
  const js = expr.replace(/\$\{\{|\}\}/g, '').replace(/!=/g, '!==').replace(/([^!=])==/g, '$1===');
  return new Function('github', 'always', `return (${js});`)(github, () => true);
}

function context(event_name, actor, headRepo = REPO) {
  return {
    event_name,
    actor,
    repository: REPO,
    event: { pull_request: event_name.startsWith('pull_request') ? { head: { repo: { full_name: headRepo } } } : undefined },
  };
}

const RUNS_FOR_REAL = [
  ['push to main', context('push', 'mrbonha')],
  ['pull_request from the owner', context('pull_request', 'mrbonha')],
  ['pull_request from Dependabot', context('pull_request', 'dependabot[bot]')],
  ['pull_request_target for the changesets release PR', context('pull_request_target', 'github-actions[bot]')],
];
const SKIPPED = [
  ['pull_request_target from the owner', context('pull_request_target', 'mrbonha')],
  ['pull_request_target from Dependabot', context('pull_request_target', 'dependabot[bot]')],
  ['pull_request_target from a fork', context('pull_request_target', 'someone', 'someone/ESCAPESUITE')],
  [
    'pull_request_target as github-actions[bot] from a fork',
    context('pull_request_target', 'github-actions[bot]', 'someone/ESCAPESUITE'),
  ],
];

const ciStatus = jobs(workflows.find((w) => w.file === 'ci.yml').text).find((j) => j.key === REQUIRED);

test('no workflow job reports a skipped check run named ci-status', () => {
  for (const { file, text } of workflows) {
    for (const job of jobs(text)) {
      assert.notEqual(
        skippedCheckName(job),
        REQUIRED,
        `${file}: job \`${job.key}\` would report a skipped \`${REQUIRED}\` check run, which the ruleset counts as passing`
      );
    }
  }
});

test('ci.yml still has the ci-status job, gated on pull_request_target', () => {
  assert.ok(ciStatus, 'ci.yml has no ci-status job');
  assert.ok(ciStatus.if, 'ci-status has no if:');
  assert.ok(expressionOf(ciStatus.name), `ci-status's name is not an expression: ${ciStatus.name}`);
});

for (const [label, github] of RUNS_FOR_REAL) {
  test(`ci-status runs and reports \`ci-status\` on a ${label}`, () => {
    assert.equal(evaluate(ciStatus.if, github), true, 'the job would be skipped');
    assert.equal(evaluate(expressionOf(ciStatus.name), github), REQUIRED);
  });
}

for (const [label, github] of SKIPPED) {
  test(`ci-status is skipped, under another name, on a ${label}`, () => {
    assert.equal(evaluate(ciStatus.if, github), false, 'the job would run');
    assert.notEqual(evaluate(expressionOf(ciStatus.name), github), REQUIRED);
  });
}

// --- ESCSUITE-541: e2e runs as `--shard` legs that still feed ci-status ---------------
//
// The e2e job is a matrix of shards. A `needs: e2e` waits for every leg, and the job's
// result is `success` only when every leg succeeded, so ci-status and deploy keep reading
// `needs.e2e.result`. These tests pin the wiring that makes that hold, and the merge of the
// legs' flaky lists into the one `e2e-flaky` artifact the steward reads.

const ciYml = workflows.find((w) => w.file === 'ci.yml').text;

/** A top-level ci.yml job's text, from its key to the next job. */
function jobBlock(key) {
  const body = ciYml.slice(ciYml.indexOf('\njobs:\n'));
  const starts = [...body.matchAll(/^ {2}([A-Za-z_][\w-]*):\s*$/gm)];
  const i = starts.findIndex((m) => m[1] === key);
  if (i < 0) return undefined;
  return body.slice(starts[i].index, i + 1 < starts.length ? starts[i + 1].index : undefined);
}

/** A job's `needs:` as a list (`needs: x` or `needs: [x, y]`). */
function needsOf(block) {
  const raw = block.match(/^ {4}needs:\s*(.+)$/m)?.[1].trim() ?? '';
  return raw.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** One step of a job, from its `- name:` line to the next step. */
function step(block, name) {
  const starts = [...block.matchAll(/^ {6}- name: (.+)$/gm)];
  const i = starts.findIndex((m) => m[1].trim() === name);
  if (i < 0) return undefined;
  return block.slice(starts[i].index, i + 1 < starts.length ? starts[i + 1].index : undefined);
}

/** Evaluate a job `if:` over `needs` results (subset: ==, !=, &&, ||, !, (), cancelled()). */
function evaluateIf(expr, needs, { cancelled = false } = {}) {
  const js = expressionOf(expr) ?? expr;
  const code = js.replace(/!=/g, '!==').replace(/([^!=])==/g, '$1===').replace(/needs\.([\w-]+)\.result/g, (_, k) => `needs[${JSON.stringify(k)}].result`);
  return new Function('needs', 'cancelled', 'always', `return (${code});`)(needs, () => cancelled, () => true);
}

const e2e = jobBlock('e2e');
const e2eReport = jobBlock('e2e-report');
const shardTotal = Number(ciYml.match(/^ {2}E2E_SHARD_TOTAL: '(\d+)'$/m)?.[1]);
const shards = e2e?.match(/^ {8}shard: \[([^\]]*)\]$/m)?.[1].split(',').map((s) => Number(s.trim())) ?? [];

test('e2e is a matrix of 3-4 shards, 1..E2E_SHARD_TOTAL, that all run to the end', () => {
  assert.ok(e2e, 'ci.yml has no e2e job');
  assert.ok(shardTotal >= 3 && shardTotal <= 4, `E2E_SHARD_TOTAL is ${shardTotal}; the ticket asks for 3-4 shards`);
  assert.deepEqual(shards, Array.from({ length: shardTotal }, (_, i) => i + 1), 'the matrix must list shards 1..E2E_SHARD_TOTAL');
  // fail-fast would cancel the other legs on the first failure: their failures and flaky
  // tests would go unreported, and the job's result would still be failure.
  assert.match(e2e, /^ {6}fail-fast: false$/m);
  // The job key stays `e2e`, so `needs: e2e` (ci-status, deploy, e2e-report) waits for every leg.
  assert.deepEqual(needsOf(e2e), ['build']);
  assert.doesNotMatch(e2e, /^ {4}if:/m, 'a skipped e2e would fail ci-status on every run');
});

test('each leg runs its own shard of the suite, with no CLI retries over chromium-strict', () => {
  const run = step(e2e, 'Run E2E tests');
  assert.ok(run, 'e2e has no "Run E2E tests" step');
  assert.match(run, /playwright test --shard="\$E2E_SHARD"$/m);
  // The leg's total comes from the matrix, so it can never disagree with the number of legs.
  assert.match(run, /E2E_SHARD: \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}/);
  const code = e2e.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(code, /--retries/, '--retries would override chromium-strict\'s retries: 0');
  assert.doesNotMatch(code, /--project/, 'every CI project runs in every shard');
  // The headless-artist suite is not an apps/e2e project, so exactly one leg runs it.
  assert.match(step(e2e, 'Run headless-artist Chromium tests'), /^ {8}if: matrix\.shard == 1$/m);
});

test('chromium-strict keeps zero retries', () => {
  const config = readFileSync(join(here, '..', 'apps/e2e/playwright.config.ts'), 'utf8');
  const strict = config.slice(config.indexOf("name: 'chromium-strict'"));
  assert.ok(strict.length < config.length, 'playwright.config.ts has no chromium-strict project');
  assert.match(strict.slice(0, strict.indexOf('\n    },')), /\n\s+retries: 0,/);
});

test('each leg uploads its artifacts under its own name; none claims e2e-flaky', () => {
  const names = [...e2e.matchAll(/^ {10}name: (.+)$/gm)].map((m) => m[1].trim());
  assert.ok(names.length >= 3, `expected the shard uploads, found ${names}`);
  for (const name of names) {
    assert.match(name, /\$\{\{ matrix\.shard \}\}$/, `${name}: an artifact name every leg shares makes the second upload fail`);
  }
  assert.ok(names.includes('e2e-flaky-shard-${{ matrix.shard }}'));
  assert.match(step(e2e, 'Report flaky tests'), /E2E_SHARD: \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}/);
  assert.match(step(e2e, 'Report flaky tests'), /^ {8}if: always\(\)$/m);
  assert.match(step(e2e, 'Upload flaky test list'), /^ {8}if: always\(\)$/m);
});

test('e2e-report merges every shard\'s list into the e2e-flaky artifact', () => {
  assert.ok(e2eReport, 'ci.yml has no e2e-report job');
  assert.deepEqual(needsOf(e2eReport), ['e2e']);
  const download = step(e2eReport, "Download the shards' flaky lists");
  assert.match(download, /pattern: e2e-flaky-shard-\*$/m);
  assert.match(download, /path: flaky-shards$/m);
  assert.match(
    step(e2eReport, 'Merge flaky test lists'),
    /node apps\/e2e\/scripts\/report-flaky\.mjs --merge flaky-shards apps\/e2e\/flaky\.json --total "\$E2E_SHARD_TOTAL"/
  );
  const upload = step(e2eReport, 'Upload flaky test list');
  // The steward's recipe asks for `artifacts?name=e2e-flaky` and unzips `flaky.json`.
  assert.match(upload, /^ {10}name: e2e-flaky$/m);
  assert.match(upload, /^ {10}path: apps\/e2e\/flaky\.json$/m);
  assert.match(upload, /^ {10}retention-days: 30$/m);
  const others = workflows.flatMap(({ file, text }) =>
    [...text.matchAll(/^ +name: e2e-flaky$/gm)].map(() => file)
  );
  assert.deepEqual(others, ['ci.yml'], 'exactly one upload is named e2e-flaky');
});

test('e2e-report runs whenever e2e ran, whatever its legs concluded, and not when it was skipped', () => {
  const cond = jobKey(e2eReport, 'if');
  for (const result of ['success', 'failure', 'cancelled']) {
    assert.equal(evaluateIf(cond, { e2e: { result } }), true, `e2e ${result}: the flaky lists must still be merged`);
  }
  assert.equal(evaluateIf(cond, { e2e: { result: 'skipped' } }), false, 'nothing to merge when e2e was skipped');
  assert.equal(evaluateIf(cond, { e2e: { result: 'failure' } }, { cancelled: true }), false);
});

test('ci-status and deploy fail on anything but a fully successful e2e', () => {
  const status = jobBlock('ci-status');
  assert.ok(needsOf(status).includes('e2e'), 'ci-status does not need e2e');
  assert.match(status, /if \[ "\$\{\{ needs\.e2e\.result \}\}" != "success" \]; then\n\s+echo "E2E tests failed[^"]*"\n\s+exit 1/);
  // The report job is not a gate: a broken merge must not hold a merge.
  assert.ok(!needsOf(status).includes('e2e-report'));
  const deploy = jobBlock('deploy');
  assert.ok(needsOf(deploy).includes('e2e'));
  assert.match(jobKey(deploy, 'if'), /needs\.e2e\.result == 'success'/);
  // Every job that needs e2e is one of these three; a new one must be looked at too.
  const dependants = jobs(ciYml).filter((j) => needsOf(jobBlock(j.key)).includes('e2e')).map((j) => j.key);
  assert.deepEqual(dependants.sort(), ['ci-status', 'deploy', 'e2e-report']);
});
