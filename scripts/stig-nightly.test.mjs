/**
 * ESCSUITE-654: the Nightly runs the STIG suite twice, without the policy and
 * then with it. This guards that wiring, reading `.github/workflows/nightly.yml`
 * as text like `intranet-nightly.test.mjs`: the order of the steps, that the
 * machine-wide policy is always taken away again, and that the steps use no
 * action, secret or event text.
 *
 * Node's built-in runner, no dependencies:
 *
 *   node --test scripts/stig-nightly.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const nightly = read('.github/workflows/nightly.yml');

/** What is wrong with the Nightly's STIG steps; empty when nothing is. */
function stigNightlyProblems(text) {
  // Comments go first, so a commented-out step does not count.
  const steps = text.replace(/^\s*#.*\n/gm, '').split(/^ {6}- name: /m).slice(1);
  const suite = 'playwright test --config=playwright.stig.config.ts';
  const wanted = {
    'the intranet build': (step) => /run: pnpm build:intranet$/m.test(step),
    'the intranet suite': (step) => step.includes('playwright.production.config.ts'),
    'the offline rebuild': (step) => step.includes('id: stig-build') && /run: pnpm build:standalone$/m.test(step),
    'the control run': (step) => step.includes(suite) && /STIG_RUN: control$/m.test(step),
    'the policy install': (step) => /scripts\/stig-policy\.mjs install$/m.test(step),
    'the policy run': (step) => step.includes(suite) && /STIG_RUN: policy$/m.test(step),
    'the policy removal': (step) => /scripts\/stig-policy\.mjs remove$/m.test(step),
  };
  const problems = [];
  const at = Object.entries(wanted).map(([name, is]) => {
    const index = steps.findIndex(is);
    if (index === -1) problems.push(`${name} is missing`);
    return index;
  });
  if (problems.length > 0) return problems;
  if (at.some((index, i) => i > 0 && index <= at[i - 1])) return ['the steps are out of order'];

  const [, , rebuild, control, install, policy, removal] = at.map((index) => steps[index]);
  if (!rebuild.includes("steps.intranet-build.outcome == 'success'")) problems.push('the rebuild does not wait for the intranet build');
  if (!/^\s*VITE_BUILD_MODE: standalone$/m.test(rebuild)) problems.push('the rebuild is not in standalone mode');
  if (!control.includes("steps.stig-build.outcome == 'success'")) problems.push('the control run does not wait for the rebuild');
  if (!policy.includes("steps.stig-policy.outcome == 'success'")) problems.push('the policy run does not wait for the install');
  if (!install.includes('id: stig-policy')) problems.push('the install has no `id: stig-policy`');
  if (!/^\s*if: .*always\(\)/m.test(removal)) problems.push('the removal does not always run');
  for (const step of [control, policy]) {
    if (!/PULSE_SERVER: unix:\/nonexistent\//.test(step)) problems.push('a run does not keep Chromium off the PulseAudio sink');
  }
  for (const step of [rebuild, control, install, policy, removal]) {
    const name = step.split('\n')[0];
    if (/^\s*uses:/m.test(step)) problems.push(`"${name}" uses an action`);
    if (/\bsecrets\./.test(step)) problems.push(`"${name}" reads a secret`);
    if (/github\.event\b/.test(step)) problems.push(`"${name}" expands event text`);
  }
  return problems;
}

test('the Nightly runs the STIG suite without the policy, then with it, then removes it', () => {
  assert.deepEqual(stigNightlyProblems(nightly), []);
});

test('the checker flags a missing control, a policy left behind and a policy installed too early', () => {
  assert.deepEqual(stigNightlyProblems(nightly.replace('STIG_RUN: control', 'STIG_RUN: policy')), ['the control run is missing']);
  assert.deepEqual(stigNightlyProblems(nightly.replace("always() && steps.stig-policy", "success() && steps.stig-policy")), [
    'the removal does not always run',
  ]);
  const swapped = nightly.replace('STIG_RUN: control', 'STIG_RUN: x').replace('STIG_RUN: policy', 'STIG_RUN: control').replace('STIG_RUN: x', 'STIG_RUN: policy');
  assert.deepEqual(stigNightlyProblems(swapped), ['the steps are out of order']);
});

test('the guide and the limitations page count the findings in force as the policy file does', () => {
  const { findings } = JSON.parse(read('apps/e2e/fixtures/stig/chrome-stig-policy.json'));
  const inForce = findings.filter(({ state }) => state !== 'not-applied').length;
  const guide = read('docs/user/offline.md');
  const section = guide.slice(guide.indexOf('## On a STIG-configured browser'), guide.indexOf('## The shared `file://` origin'));
  assert.match(section, new RegExp(`^- ${inForce} of the ${findings.length} findings were in force`, 'm'));
  assert.match(
    read('apps/plan/src/pages/Limitations/limitations.ts'),
    new RegExp(`with ${inForce} of the STIG’s ${findings.length} settings in force`)
  );
  for (const [id] of section.matchAll(/V-\d{6}/g)) assert.ok(findings.some(({ finding }) => finding === id), `${id} is not in the policy file`);
});
