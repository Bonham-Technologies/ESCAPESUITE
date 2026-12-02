/**
 * Regression guard for ESCSUITE-477 and ESCSUITE-547: no workflow may report a
 * *skipped* check run named `ci-status`.
 *
 * `ci-status` is the one check `main`'s ruleset requires, by name, and GitHub
 * counts a skipped check run as passing. ci.yml used to run on
 * `pull_request_target` as well (for the changesets release PR), and on that
 * event every job was skipped for any PR not opened by `github-actions[bot]`.
 * While the skipped `ci-status` job carried the name `ci-status`, the ruleset
 * was satisfied seconds after a push, before the real `pull_request` run had
 * finished, and auto-merge merged Dependabot #1102 and #1104 on it.
 *
 * GitHub blocks `pull_request_target` by default from 2026-12-02, so ci.yml now
 * runs on `push` and `pull_request` only, and the release PR gets its CI on
 * `pull_request` once the owner approves the run (ESCSUITE-547). With no event
 * left on which the job is skipped, `ci-status` is named the literal `ci-status`
 * and runs on `if: always()`. These tests keep it that way: no workflow uses
 * `pull_request_target`, the only job named `ci-status` is ci.yml's, and its
 * `if:` is `always()` (a job without it is skipped when a need fails, and that
 * skipped `ci-status` would pass the ruleset).
 *
 * Like the other workflow tests here, this reads the YAML text (no YAML
 * dependency) and evaluates `if:` with a small translation to JavaScript;
 * GitHub's `==`, `!=`, `&&`, `||` and parentheses behave the same for these
 * string operands.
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

/** The events ci.yml runs on: the top-level keys under `on:`. */
function triggers(text) {
  const on = text.match(/^on:\n((?:(?: {2,}.*)?\n)*)/m);
  assert.ok(on, 'no on: block');
  return [...on[1].matchAll(/^ {2}([A-Za-z_]+):/gm)].map((m) => m[1]);
}

const EVERY_EVENT = [
  ['push to main', context('push', 'mrbonha')],
  ['pull_request from the owner', context('pull_request', 'mrbonha')],
  ['pull_request from Dependabot', context('pull_request', 'dependabot[bot]')],
  ['pull_request from a fork', context('pull_request', 'someone', 'someone/ESCAPESUITE')],
  ['pull_request for the changesets release PR', context('pull_request', 'github-actions[bot]')],
];

const ciYml = workflows.find((w) => w.file === 'ci.yml').text;
const ciStatus = jobs(ciYml).find((j) => j.key === REQUIRED);

test('no workflow uses pull_request_target (blocked by default from 2026-12-02)', () => {
  for (const { file, text } of workflows) {
    assert.doesNotMatch(text, /pull_request_target/, `${file} mentions pull_request_target`);
  }
});

test('ci.yml runs on push and pull_request only', () => {
  assert.deepEqual(triggers(ciYml).sort(), ['pull_request', 'push']);
});

test('no workflow job reports a skipped check run named ci-status', () => {
  for (const { file, text } of workflows) {
    for (const job of jobs(text)) {
      if (skippedCheckName(job) !== REQUIRED) continue;
      assert.ok(
        file === 'ci.yml' && job.key === REQUIRED && job.if === 'always()',
        `${file}: job \`${job.key}\` is named \`${REQUIRED}\` but can be skipped, and the ruleset counts a skipped check run as passing`
      );
    }
  }
});

test('ci.yml has the ci-status job, named the literal ci-status, on if: always()', () => {
  assert.ok(ciStatus, 'ci.yml has no ci-status job');
  assert.equal(unquote(ciStatus.name ?? ''), REQUIRED, `ci-status's name is not the literal ci-status: ${ciStatus.name}`);
  assert.equal(expressionOf(ciStatus.name), undefined, 'ci-status\'s name must not be an expression');
  assert.equal(ciStatus.if, 'always()', `ci-status's if: must be exactly always(): ${ciStatus.if}`);
});

for (const [label, github] of EVERY_EVENT) {
  test(`ci-status runs and reports \`ci-status\` on a ${label}`, () => {
    assert.equal(evaluate(ciStatus.if, github), true, 'the job would be skipped');
    assert.equal(unquote(ciStatus.name), REQUIRED);
  });
}
