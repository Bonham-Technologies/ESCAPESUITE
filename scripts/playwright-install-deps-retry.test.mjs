/**
 * Regression guard for ESCSUITE-552: a stalled apt mirror must not use up a
 * "playwright install-deps" step's whole `timeout-minutes` on its first try.
 *
 * On 2026-12-03 two `main` runs went red because the first install-deps
 * attempt hung on a mirror serving a few KB/s until the 8-minute step timeout
 * killed the step, so the retry loop around it never ran. Each attempt is now
 * bounded on its own with coreutils `timeout`, and the step timeout leaves
 * room for every attempt (plus `timeout`'s kill grace) and the sleeps between
 * them.
 *
 * Like `ci-main-concurrency.test.mjs`, this reads the YAML text rather than
 * running the workflow. It checks every step in `.github/workflows/*.yml`
 * whose script runs `playwright install-deps`.
 *
 * Node's built-in runner, no dependencies:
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

/** `4m` -> 240, `30s` -> 30, `90` -> 90 (coreutils `timeout` durations). */
export function durationSeconds(text) {
  const match = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(text);
  assert.ok(match, `unreadable duration "${text}"`);
  const unit = { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return Number(match[1]) * unit;
}

/**
 * The steps of a workflow's text whose script runs `playwright install-deps`:
 * each as `{ name, text }`, where `text` runs from the step's `- <key>:` line
 * (whichever key comes first, `name:` or not) to the next step or job.
 */
export function installDepsSteps(yml) {
  const lines = yml.split('\n');
  const steps = [];
  for (let i = 0; i < lines.length; i += 1) {
    const head = /^(\s*)- [\w-]+:/.exec(lines[i]);
    if (!head) continue;
    const indent = head[1].length;
    let end = i + 1;
    while (end < lines.length) {
      const line = lines[end];
      const lead = line.length - line.trimStart().length;
      if (line.trim() !== '' && lead <= indent) break;
      end += 1;
    }
    const text = lines.slice(i, end).join('\n');
    if (!/playwright install-deps/.test(text)) continue;
    const name = /^\s*-?\s*name:\s*(.*)$/m.exec(text);
    steps.push({ name: name ? name[1].trim() : `(unnamed step, line ${i + 1})`, text });
  }
  return steps;
}

/**
 * Reads one install-deps step's retry budget. Returns the problems found, an
 * empty list when the step is sound.
 */
export function retryBudgetProblems(stepText) {
  const problems = [];
  const stepTimeout = /^\s*timeout-minutes:\s*(\d+)\s*$/m.exec(stepText);
  if (!stepTimeout) problems.push('no timeout-minutes on the step');

  const loop = /for attempt in ([\d ]+); do/.exec(stepText);
  if (!loop) problems.push('no `for attempt in ...` retry loop');
  const attempts = loop ? loop[1].trim().split(/\s+/).length : 0;
  if (loop && attempts < 2) problems.push('the retry loop makes only one attempt');

  const bound = /\btimeout\s+(?:-k\s+(\S+)\s+)?(\S+)\s+pnpm\b[^\n]*playwright install-deps/.exec(
    stepText,
  );
  if (!bound) problems.push('the install-deps attempt has no per-attempt `timeout <duration>`');

  // `timeout` returns as soon as pnpm dies; anything under sudo that outlived
  // its SIGTERM would keep apt's lock into the next attempt.
  if (bound && !/\bkill\s+-KILL\s+--\s+"-\$pid"/.test(stepText)) {
    problems.push("a failed attempt doesn't kill what is left of its process group");
  }

  const sleeps = [...stepText.matchAll(/\bsleep\s+(\d+)/g)].map((m) => Number(m[1]));
  const sleep = sleeps.length ? Math.max(...sleeps) : 0;

  if (stepTimeout && loop && bound) {
    const perAttempt = durationSeconds(bound[2]) + (bound[1] ? durationSeconds(bound[1]) : 0);
    const worstCase = attempts * perAttempt + (attempts - 1) * sleep;
    const budget = Number(stepTimeout[1]) * 60;
    if (worstCase > budget) {
      problems.push(
        `${attempts} attempts x ${perAttempt}s + ${attempts - 1} x ${sleep}s sleep = ` +
          `${worstCase}s exceeds timeout-minutes (${budget}s), so the last retry can't finish`,
      );
    }
  }
  return problems;
}

const workflows = readdirSync(workflowsDir)
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => ({ file, yml: readFileSync(join(workflowsDir, file), 'utf8') }));

const found = workflows.flatMap(({ file, yml }) =>
  installDepsSteps(yml).map((step) => ({ file, ...step })),
);

test('ci.yml has the three install-deps steps this guard is about', () => {
  assert.equal(found.filter((s) => s.file === 'ci.yml').length, 3);
});

for (const step of found) {
  test(`${step.file}: "${step.name}" bounds each attempt inside the step timeout`, () => {
    assert.deepEqual(retryBudgetProblems(step.text), []);
  });
}

test('the checker flags the 2026-12-03 shape: two unbounded attempts in 8 minutes', () => {
  const old = [
    '      - name: Install Playwright system dependencies',
    '        timeout-minutes: 8',
    '        run: |',
    '          for attempt in 1 2; do',
    '            if pnpm --filter=@escapesuite/e2e exec playwright install-deps chromium; then',
    '              exit 0',
    '            fi',
    '            [ "$attempt" = "2" ] || sleep 20',
    '          done',
  ].join('\n');
  assert.deepEqual(retryBudgetProblems(old), [
    'the install-deps attempt has no per-attempt `timeout <duration>`',
  ]);
});

test('the checker flags attempts that cannot all fit in the step timeout', () => {
  const tight = [
    '      - name: Install Playwright system dependencies',
    '        timeout-minutes: 8',
    '        run: |',
    '          for attempt in 1 2 3; do',
    '            timeout -k 30s 4m pnpm --filter=@escapesuite/e2e exec playwright install-deps chromium &',
    '            pid=$!',
    '            if wait "$pid"; then',
    '              exit 0',
    '            fi',
    '            sudo kill -KILL -- "-$pid" 2>/dev/null || true',
    '            [ "$attempt" = "3" ] || sleep 20',
    '          done',
  ].join('\n');
  const problems = retryBudgetProblems(tight);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /850s exceeds timeout-minutes \(480s\)/);
});

test('the checker flags a bounded attempt that leaves its process group behind', () => {
  const leaky = [
    '      - name: Install Playwright system dependencies',
    '        timeout-minutes: 15',
    '        run: |',
    '          for attempt in 1 2 3; do',
    '            if timeout -k 30s 4m pnpm --filter=@escapesuite/e2e exec playwright install-deps chromium; then',
    '              exit 0',
    '            fi',
    '            [ "$attempt" = "3" ] || sleep 20',
    '          done',
  ].join('\n');
  assert.deepEqual(retryBudgetProblems(leaky), [
    "a failed attempt doesn't kill what is left of its process group",
  ]);
});

test('a step whose first key is not `name:` is still found', () => {
  const yml = [
    '    steps:',
    '      - id: deps',
    '        name: Install Playwright system dependencies',
    '        run: pnpm exec playwright install-deps chromium',
    '      - name: Next',
    '        run: echo next',
  ].join('\n');
  const steps = installDepsSteps(yml);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].name, 'Install Playwright system dependencies');
  assert.ok(retryBudgetProblems(steps[0].text).length > 0);
});
