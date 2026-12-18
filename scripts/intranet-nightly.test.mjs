/**
 * ESCSUITE-631: the intranet build's proof that its pages talk only to your server
 * (`apps/e2e/tests/production/network-silence.spec.ts` on `pnpm build:intranet`)
 * used to be run by hand only. The Nightly now builds the intranet flavour and
 * runs the production-layout suite on it. This guards that wiring, reading
 * `.github/workflows/nightly.yml` as text like the other workflow tests, and
 * that the new steps stay within the repository's workflow hardening: no
 * action, no secret, no write permission.
 *
 * Node's built-in runner, no dependencies:
 *
 *   node --test scripts/intranet-nightly.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');
const nightly = read('.github/workflows/nightly.yml');

/** Each step of the workflow as `{ name, text }`, in order (a step starts at `      - name:`). */
export function workflowSteps(text) {
  const steps = [];
  for (const line of text.split('\n')) {
    const start = line.match(/^ {6}- name: (.+)$/);
    if (start) steps.push({ name: start[1].trim(), lines: [line] });
    else if (steps.length > 0 && (/^ {8}/.test(line) || line.trim() === '' || /^ {6}#/.test(line))) {
      steps.at(-1).lines.push(line);
    } else if (steps.length > 0 && /^\S/.test(line)) break;
  }
  return steps.map(({ name, lines }) => ({ name, text: lines.join('\n') }));
}

/** What is wrong with the Nightly's intranet steps; empty when nothing is. */
export function intranetNightlyProblems(text) {
  const problems = [];
  const steps = workflowSteps(text);
  const buildAt = steps.findIndex((step) => /^\s*run: pnpm build:intranet\s*$/m.test(step.text));
  if (buildAt === -1) return ['no step runs `pnpm build:intranet`'];
  const build = steps[buildAt];
  if (!/^\s*id: intranet-build\s*$/m.test(build.text)) problems.push('the build step has no `id: intranet-build`');
  const buildIf = build.text.match(/^\s*if: (.+)$/m)?.[1] ?? '';
  if (!buildIf.includes("steps.install-deps.outcome == 'success'")) {
    problems.push('the build step does not wait for the system dependencies to install');
  }
  if (!buildIf.includes("steps.install-browsers.outcome != 'failure'")) {
    problems.push('the build step does not skip when the browser install failed');
  }

  const suiteAt = steps.findIndex(
    (step, index) => index > buildAt && /playwright test --config=playwright\.production\.config\.ts/.test(step.text)
  );
  if (suiteAt === -1) {
    problems.push('no later step runs the production-layout suite');
    return problems;
  }
  const suite = steps[suiteAt];
  if (!suite.text.includes("steps.intranet-build.outcome == 'success'")) {
    problems.push('the suite step does not run only on a successful intranet build');
  }
  if (!/^\s*working-directory: apps\/e2e\s*$/m.test(suite.text)) problems.push('the suite step does not run in apps/e2e');
  if (!/--project=chromium\b/.test(suite.text)) problems.push('the suite step does not pick the chromium project');
  if (!/--output=test-results\/\S+/.test(suite.text)) {
    problems.push("the suite step writes into the e2e step's own test-results/ folder");
  }
  if (!/^\s*PULSE_SERVER: unix:\/nonexistent\//m.test(suite.text)) {
    problems.push('the suite step does not keep Chromium off the PulseAudio sink');
  }
  // A build:deploy between the two would replace the intranet dist/ with the hosted one.
  if (steps.slice(buildAt + 1, suiteAt).some((step) => /build:(deploy|standalone)\b/.test(step.text))) {
    problems.push('another build runs between the intranet build and its suite');
  }

  for (const step of [build, suite]) {
    if (/^\s*uses:/m.test(step.text)) problems.push(`"${step.name}" uses an action`);
    if (/\bsecrets\./.test(step.text)) problems.push(`"${step.name}" reads a secret`);
    if (/\$\{\{\s*github\.event\./.test(step.text)) problems.push(`"${step.name}" expands event text`);
  }
  if (/:\s*write\b|write-all/.test(text)) problems.push('the workflow grants a write permission');
  return problems;
}

test('the Nightly builds the intranet flavour and runs the production-layout suite on it', () => {
  assert.deepEqual(intranetNightlyProblems(nightly), []);
});

test('the docs say the Nightly runs the intranet proof, not that it is run by hand', () => {
  const offline = read('docs/user/offline.md');
  const section = offline.slice(offline.indexOf('**The pages talk only to your server'));
  const bullet = section.slice(0, section.indexOf('\n- '));
  assert.match(bullet, /Nightly/);
  assert.doesNotMatch(bullet, /run by hand/);
  assert.match(read('docs/reference/ci-cd-pipeline.md'), /build:intranet/);
});

const STEPS = `on: push
permissions:
  contents: read
jobs:
  nightly:
    steps:
      - name: Install Playwright system dependencies
        id: install-deps
        run: bash scripts/playwright-install-deps.sh chromium
      - name: Build the intranet flavour (no analytics)
        id: intranet-build
        if: \${{ !cancelled() && steps.install-deps.outcome == 'success' && steps.install-browsers.outcome != 'failure' }}
        run: pnpm build:intranet

      - name: Run the production-layout suite on the intranet build
        if: \${{ !cancelled() && steps.intranet-build.outcome == 'success' }}
        working-directory: apps/e2e
        run: pnpm exec playwright test --config=playwright.production.config.ts --project=chromium --output=test-results/intranet --reporter=list
        env:
          CI: true
          PULSE_SERVER: unix:/nonexistent/pulse-native
`;

test('the checker passes the intended shape', () => {
  assert.deepEqual(intranetNightlyProblems(STEPS), []);
});

test('the checker flags a Nightly that never builds the intranet flavour', () => {
  assert.deepEqual(intranetNightlyProblems(STEPS.replace('pnpm build:intranet', 'pnpm build:deploy')), [
    'no step runs `pnpm build:intranet`',
  ]);
});

test('the checker flags a suite that is missing, runs first, or runs on another build', () => {
  const noSuite = STEPS.replace('playwright.production.config.ts', 'playwright.standalone.config.ts');
  assert.deepEqual(intranetNightlyProblems(noSuite), ['no later step runs the production-layout suite']);
  const rebuilt = STEPS.replace(
    '      - name: Run the production-layout suite',
    '      - name: Rebuild\n        run: pnpm build:deploy\n      - name: Run the production-layout suite'
  );
  assert.deepEqual(intranetNightlyProblems(rebuilt), ['another build runs between the intranet build and its suite']);
});

test('the checker flags a build gated on `!cancelled()` alone', () => {
  const loose = STEPS.replace(
    "!cancelled() && steps.install-deps.outcome == 'success' && steps.install-browsers.outcome != 'failure'",
    '!cancelled()'
  );
  assert.deepEqual(intranetNightlyProblems(loose), [
    'the build step does not wait for the system dependencies to install',
    'the build step does not skip when the browser install failed',
  ]);
});

test('the checker flags an action, a secret or a write permission in the new steps', () => {
  const unsafe = STEPS.replace('        run: pnpm build:intranet', '        uses: some/action@v1\n        run: pnpm build:intranet')
    .replace('          CI: true', '          CI: true\n          TOKEN: ${{ secrets.SOME_TOKEN }}')
    .replace('  contents: read', '  contents: write');
  assert.deepEqual(intranetNightlyProblems(unsafe), [
    '"Build the intranet flavour (no analytics)" uses an action',
    '"Run the production-layout suite on the intranet build" reads a secret',
    'the workflow grants a write permission',
  ]);
});
