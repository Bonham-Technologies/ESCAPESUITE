/**
 * Regression guard for ESCSUITE-552 and ESCSUITE-583: an apt mirror that
 * stalls or goes down must not turn a "playwright install-deps" step red
 * before its retries have had a fair chance, and the step and its job must
 * leave room for every retry.
 *
 * ESCSUITE-552: on 2026-12-03 two `main` runs went red because the first
 * install-deps attempt hung on a mirror serving a few KB/s until the 8-minute
 * step timeout killed the step, so the retry loop never ran. Each attempt got
 * its own coreutils `timeout`.
 *
 * ESCSUITE-583: three attempts 20 s apart all failed during an Ubuntu mirror
 * outage and turned PR e2e shards red. Every install-deps step now runs
 * `scripts/playwright-install-deps.sh`, which makes 4 attempts with longer
 * waits between them (each runs `apt-get update` first), and the step and job
 * timeouts were raised to fit them. The script's behaviour is tested in
 * `playwright-install-deps-script.test.mjs`; this file checks the budget.
 *
 * Like `ci-main-concurrency.test.mjs`, this reads the YAML (and the script's
 * constants) as text rather than running the workflow. It checks every step
 * in `.github/workflows/*.yml` that runs `playwright install-deps`, directly
 * or through the script.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const workflowsDir = join(here, '..', '.github/workflows');
const scriptPath = join(here, 'playwright-install-deps.sh');
const SCRIPT_CALL = /^\s*(?:run:\s*)?bash scripts\/playwright-install-deps\.sh((?: [a-z]+)+)\s*$/m;

/**
 * Minutes a job needs before its install-deps step even starts, on top of the
 * browser download step. Most jobs only check out and `pnpm install` (well
 * under a minute on recent `main` runs); `standalone` also builds the
 * standalone bundles first (about 1 minute before install-deps on the last
 * `main` runs), so it gets more.
 */
const SETUP_MINUTES = { standalone: 5 };
const DEFAULT_SETUP_MINUTES = 2;

/** `4m` -> 240, `30s` -> 30, `90` -> 90 (coreutils `timeout` durations). */
export function durationSeconds(text) {
  const match = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(text);
  assert.ok(match, `unreadable duration "${text}"`);
  const unit = { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return Number(match[1]) * unit;
}

/**
 * The retry budget of `scripts/playwright-install-deps.sh`, read from its own
 * constants: `{ attempts, attemptSeconds, sleeps, dpkgSeconds, worstCase }`,
 * where `attemptSeconds` is one attempt's bound plus `timeout`'s kill grace
 * (and `dpkgSeconds` likewise for the `dpkg --configure -a` repair).
 * Throws if a constant is missing or the script stops using it.
 */
export function scriptBudget(script) {
  const read = (re, what) => {
    const match = re.exec(script);
    assert.ok(match, `scripts/playwright-install-deps.sh has no ${what}`);
    return match[1];
  };
  const attempts = Number(read(/^ATTEMPTS=(\d+)$/m, 'ATTEMPTS=<n>'));
  const bound = read(
    /^ATTEMPT_TIMEOUT="\$\{ATTEMPT_TIMEOUT:-(\S+)\}"$/m,
    'ATTEMPT_TIMEOUT default',
  );
  const grace = read(/^KILL_GRACE=(\S+)$/m, 'KILL_GRACE=<duration>');
  const sleeps = read(/^SLEEPS=\(([\d ]+)\)$/m, 'SLEEPS=(...)')
    .trim()
    .split(/\s+/)
    .map(Number);
  const dpkg = read(/^DPKG_TIMEOUT=(\S+)$/m, 'DPKG_TIMEOUT=<duration>');
  const dpkgGrace = read(/^DPKG_KILL_GRACE=(\S+)$/m, 'DPKG_KILL_GRACE=<duration>');

  // The constants only bound anything if the commands use them.
  assert.match(script, /\btimeout -k "\$KILL_GRACE" "\$ATTEMPT_TIMEOUT" bash -c\b/);
  assert.match(
    script,
    /"\$SUDO" timeout -k "\$DPKG_KILL_GRACE" "\$DPKG_TIMEOUT" dpkg --configure -a/,
  );
  assert.match(script, /"\$SUDO" kill -KILL -- "-\$pid"/);
  assert.equal(sleeps.length, attempts - 1, 'one sleep between each pair of attempts');

  const attemptSeconds = durationSeconds(bound) + durationSeconds(grace);
  const dpkgSeconds = durationSeconds(dpkg) + durationSeconds(dpkgGrace);
  const worstCase =
    attempts * attemptSeconds +
    sleeps.reduce((sum, s) => sum + s, 0) +
    (attempts - 1) * dpkgSeconds;
  return { attempts, attemptSeconds, sleeps, dpkgSeconds, worstCase };
}

/** The top-level jobs of a workflow: `[{ name, line, text }]`. */
export function jobsOf(yml) {
  const lines = yml.split('\n');
  const top = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (top < 0) return [];
  const heads = [];
  for (let i = top + 1; i < lines.length; i += 1) {
    const head = /^ {2}([\w-]+):\s*$/.exec(lines[i]);
    if (head) heads.push({ name: head[1], line: i });
  }
  return heads.map((head, k) => ({
    ...head,
    text: lines
      .slice(head.line, k + 1 < heads.length ? heads[k + 1].line : lines.length)
      .join('\n'),
  }));
}

/**
 * The steps of a workflow's (or a job's) text whose script runs `playwright
 * install-deps`, directly or through the script: each as `{ name, text }`,
 * where `text` runs from the step's `- <key>:` line (whichever key comes
 * first, `name:` or not) to the next step or job.
 */
export function installDepsSteps(yml) {
  return stepsOf(yml).filter((step) => /playwright[ -]install-deps/.test(step.text));
}

function stepsOf(yml) {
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
    const name = /^\s*-?\s*name:\s*(.*)$/m.exec(text);
    steps.push({ name: name ? name[1].trim() : `(unnamed step, line ${i + 1})`, text });
  }
  return steps;
}

/** A step's `timeout-minutes`, or null. */
function timeoutMinutes(text) {
  const match = /^\s*timeout-minutes:\s*(\d+)\s*$/m.exec(text);
  return match ? Number(match[1]) : null;
}

/** The step's lines without YAML comments, so a comment never passes for a command. */
function code(stepText) {
  return stepText
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

/**
 * Checks one install-deps step against the script's budget. Returns the
 * problems found, an empty list when the step is sound.
 */
export function stepProblems(stepText, budget) {
  const problems = [];
  const body = code(stepText);
  if (!SCRIPT_CALL.test(body)) {
    problems.push('the step does not run `bash scripts/playwright-install-deps.sh <browsers>`');
  }
  if (/playwright install-deps/.test(body)) {
    problems.push('the step runs `playwright install-deps` itself instead of through the script');
  }
  // The script calls sudo where it needs it; run as root, its pnpm would too.
  if (/\bsudo\b[^\n]*playwright-install-deps\.sh/.test(body)) {
    problems.push('the script must not run under sudo');
  }
  const minutes = timeoutMinutes(stepText);
  if (minutes === null) {
    problems.push('no timeout-minutes on the step');
  } else if (budget.worstCase > minutes * 60) {
    problems.push(
      `the script's worst case (${budget.worstCase}s) exceeds timeout-minutes ` +
        `(${minutes * 60}s), so the last attempt can't finish`,
    );
  }
  return problems;
}

/**
 * Checks that a job leaves room for its setup, its browser download step and
 * its install-deps step at their full timeouts. Returns the problems found.
 */
export function jobProblems(job) {
  const problems = [];
  const jobMinutes = /^ {4}timeout-minutes:\s*(\d+)\s*$/m.exec(job.text);
  if (!jobMinutes) return [`job ${job.name} has no timeout-minutes`];
  const steps = stepsOf(job.text);
  const deps = steps.filter((step) => /playwright[ -]install-deps/.test(step.text));
  const browsers = steps.filter((step) => /playwright install (?!-)/.test(code(step.text)));
  const stepMinutes = [...deps, ...browsers].reduce(
    (sum, step) => sum + (timeoutMinutes(step.text) ?? Infinity),
    0,
  );
  const setup = SETUP_MINUTES[job.name] ?? DEFAULT_SETUP_MINUTES;
  const need = stepMinutes + setup;
  if (need > Number(jobMinutes[1])) {
    problems.push(
      `job ${job.name}: install steps (${stepMinutes} min) + setup (${setup} min) = ` +
        `${need} min exceeds its timeout-minutes (${jobMinutes[1]})`,
    );
  }
  return problems;
}

const workflows = readdirSync(workflowsDir)
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => ({ file, yml: readFileSync(join(workflowsDir, file), 'utf8') }));

const found = workflows.flatMap(({ file, yml }) =>
  jobsOf(yml).flatMap((job) => installDepsSteps(job.text).map((step) => ({ file, job, ...step }))),
);

test('scripts/playwright-install-deps.sh exists and is executable', () => {
  assert.ok(existsSync(scriptPath), 'scripts/playwright-install-deps.sh is missing');
  assert.ok(
    statSync(scriptPath).mode & 0o111,
    'scripts/playwright-install-deps.sh has no exec bit',
  );
});

const budget = () => scriptBudget(readFileSync(scriptPath, 'utf8'));

test('the script makes 4 attempts with growing waits, about 10 minutes of retrying', () => {
  const { attempts, sleeps } = budget();
  assert.equal(attempts, 4);
  for (let i = 1; i < sleeps.length; i += 1) assert.ok(sleeps[i] > sleeps[i - 1], 'waits grow');
  assert.ok(sleeps[0] >= 60, 'the first wait is at least a minute');
});

test('the install-deps steps this guard is about are all found', () => {
  const count = (file) => found.filter((s) => s.file === file).length;
  assert.equal(count('ci.yml'), 4); // standalone, e2e, e2e-cross-browser and speech-model (ESCSUITE-607)
  assert.equal(count('nightly.yml'), 4); // nightly, e2e (ESCSUITE-727), stig (ESCSUITE-654) and firefox-esr (ESCSUITE-736)
  assert.equal(count('perf.yml'), 1);
});

for (const step of found) {
  test(`${step.file}: "${step.name}" (${step.job.name}) runs the script inside its timeout`, () => {
    assert.deepEqual(stepProblems(step.text, budget()), []);
  });
}

for (const job of new Set(found.map((s) => s.job))) {
  const file = found.find((s) => s.job === job).file;
  test(`${file}: job ${job.name} has room for its installs at their full timeouts`, () => {
    assert.deepEqual(jobProblems(job), []);
  });
}

test('nightly.yml keeps the step id and `!cancelled()` its later steps rely on', () => {
  const step = found.find((s) => s.file === 'nightly.yml');
  assert.match(step.text, /^\s*id: install-deps\s*$/m);
  assert.match(step.text, /^\s*if: \$\{\{ !cancelled\(\) \}\}\s*$/m);
});

const BUDGET = { worstCase: 28 * 60 };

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
  assert.deepEqual(stepProblems(old, BUDGET), [
    'the step does not run `bash scripts/playwright-install-deps.sh <browsers>`',
    'the step runs `playwright install-deps` itself instead of through the script',
    "the script's worst case (1680s) exceeds timeout-minutes (480s), so the last attempt can't finish",
  ]);
});

test('the checker flags a step timeout too short for the script', () => {
  const tight = [
    '      - name: Install Playwright system dependencies',
    '        timeout-minutes: 15',
    '        run: bash scripts/playwright-install-deps.sh chromium',
  ].join('\n');
  assert.deepEqual(stepProblems(tight, BUDGET), [
    "the script's worst case (1680s) exceeds timeout-minutes (900s), so the last attempt can't finish",
  ]);
});

test('the checker flags the script run under sudo', () => {
  const root = [
    '      - name: Install Playwright system dependencies',
    '        timeout-minutes: 29',
    '        run: |',
    '          sudo bash scripts/playwright-install-deps.sh chromium',
  ].join('\n');
  assert.deepEqual(stepProblems(root, BUDGET), [
    'the step does not run `bash scripts/playwright-install-deps.sh <browsers>`',
    'the script must not run under sudo',
  ]);
});

test('a sound step passes, and a comment naming install-deps is not a command', () => {
  const sound = [
    '      - name: Install Playwright system dependencies',
    '        # Wraps playwright install-deps in retries (ESCSUITE-583).',
    '        timeout-minutes: 29',
    '        run: bash scripts/playwright-install-deps.sh firefox webkit',
  ].join('\n');
  assert.deepEqual(stepProblems(sound, BUDGET), []);
});

test('the checker flags a job too short for its installs', () => {
  const [job] = jobsOf(
    [
      'jobs:',
      '  e2e:',
      '    runs-on: ubuntu-latest',
      '    timeout-minutes: 30',
      '    steps:',
      '      - name: Install Playwright browser (cache miss)',
      '        timeout-minutes: 8',
      '        run: pnpm --filter=@escapesuite/e2e exec playwright install chromium',
      '      - name: Install Playwright system dependencies',
      '        timeout-minutes: 29',
      '        run: bash scripts/playwright-install-deps.sh chromium',
    ].join('\n'),
  );
  assert.deepEqual(jobProblems(job), [
    'job e2e: install steps (37 min) + setup (2 min) = 39 min exceeds its timeout-minutes (30)',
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
  assert.ok(stepProblems(steps[0].text, BUDGET).length > 0);
});
