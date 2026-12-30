/**
 * ESCSUITE-736: the Nightly runs the suite in the pinned Firefox ESR. This
 * guards that wiring, reading `.github/workflows/nightly.yml` as text like
 * `stig-nightly.test.mjs`.
 *
 * Node's built-in runner, no dependencies:
 *
 *   node --test scripts/firefox-esr-nightly.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const nightly = read('.github/workflows/nightly.yml');

/** The text of one job, comments taken out so a commented-out step does not count. */
function jobText(text, name) {
  const [, rest] = text.replace(/^\s*#.*\n/gm, '').split(new RegExp(`^ {2}${name}:$`, 'm'));
  return rest?.split(/^ {2}[\w-]+:$/m)[0];
}

/** What is wrong with the Nightly's Firefox ESR job; empty when nothing is. */
function esrNightlyProblems(text) {
  const job = jobText(text, 'firefox-esr');
  if (!job) return ['there is no `firefox-esr` job'];
  const steps = job.split(/^ {6}- name: /m).slice(1);
  const wanted = {
    'the sound output': (step) => step.includes('pulseaudio --start'),
    'the intranet build': (step) => /run: pnpm build:intranet$/m.test(step),
    'the offline build': (step) => /run: pnpm build:standalone$/m.test(step) && /VITE_BUILD_MODE: standalone$/m.test(step),
    'the checked download': (step) => step.includes('run: node scripts/firefox-esr.mjs install "$RUNNER_TEMP/firefox-esr"'),
    'the run on a display': (step) => step.includes('run: xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/firefox-esr.mjs run "$RUNNER_TEMP/firefox-esr"'),
    'the results': (step) => step.includes('path: apps/e2e/test-results/firefox-esr/') && /if: always\(\)$/m.test(step),
  };
  const problems = [];
  const at = Object.entries(wanted).map(([name, is]) => {
    const index = steps.findIndex(is);
    if (index === -1) problems.push(`${name} is missing`);
    return index;
  });
  if (problems.length > 0) return problems;
  if (at.some((index, i) => i > 0 && index <= at[i - 1])) return ['the steps are out of order'];
  if (/continue-on-error/.test(job)) problems.push('a failure would not turn the job red');
  if (/\bsecrets\./.test(job)) problems.push('the job reads a secret');
  if (/github\.event\b/.test(job)) problems.push('the job expands event text');
  if (/^\s*permissions:/m.test(job)) problems.push("the job changes the workflow's read-only permissions");
  return problems;
}

test('the Nightly records and exports in the pinned Firefox ESR, in a job of its own', () => {
  assert.deepEqual(esrNightlyProblems(nightly), []);
});

test('the checker flags a missing run, an unchecked order, a swallowed failure and a secret', () => {
  const [before, after] = nightly.split(/^(?= {2}firefox-esr:$)/m);
  const changed = (from, to) => esrNightlyProblems(before + after.replace(from, to));
  assert.deepEqual(changed('xvfb-run -a -s "-screen 0 1920x1080x24" ', ''), ['the run on a display is missing']);
  assert.deepEqual(changed('if: always()', 'if: failure()'), ['the results is missing']);
  assert.deepEqual(changed('timeout-minutes: 75', 'timeout-minutes: 75\n    continue-on-error: true'), ['a failure would not turn the job red']);
  assert.deepEqual(changed('VITE_BUILD_MODE: standalone', 'VITE_BUILD_MODE: standalone\n          KEY: ${{ secrets.X }}'), ['the job reads a secret']);
  assert.deepEqual(esrNightlyProblems(nightly.replace(/^ {2}firefox-esr:$/m, '  other:')), ['there is no `firefox-esr` job']);
});
