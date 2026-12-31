/**
 * ESCSUITE-737: at the end of the Nightly's `stig` job the CIS suite runs three
 * times: without the capture settings, with them, and with the suite's
 * addresses allowed. This guards that wiring as text, like
 * `stig-nightly.test.mjs`: the order, that the STIG's settings are gone first,
 * that a red run stops none of the others, and that each run has a display.
 *
 *   node --test scripts/cis-nightly.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const nightly = read('.github/workflows/nightly.yml');

/** What is wrong with the CIS steps; empty when nothing is. */
function cisNightlyProblems(text) {
  const [, rest] = text.replace(/^\s*#.*\n/gm, '').split(/^ {2}stig:$/m);
  const steps = (rest?.split(/^ {2}[\w-]+:$/m)[0] ?? '').split(/^ {6}- name: /m).slice(1);
  const run = (name) => (step) =>
    step.includes('playwright test --config=playwright.cis.config.ts') && new RegExp(`CIS_RUN: ${name}$`, 'm').test(step);
  const wanted = {
    'the STIG policy run': (step) => /STIG_RUN: policy$/m.test(step),
    'the STIG removal': (step) => /scripts\/stig-policy\.mjs remove$/m.test(step),
    'the control run': run('control'),
    'the policy install': (step) => /scripts\/cis-policy\.mjs install$/m.test(step),
    'the policy run': run('policy'),
    'the allowlist install': (step) => /scripts\/cis-policy\.mjs install --allowlist$/m.test(step),
    'the allowlist run': run('allowlist'),
  };
  const at = Object.values(wanted).map((is) => steps.findIndex(is));
  const missing = Object.keys(wanted).filter((_, i) => at[i] === -1);
  if (missing.length > 0) return missing.map((name) => `${name} is missing`);
  if (at.some((index, i) => i > 0 && index <= at[i - 1])) return ['the steps are out of order'];

  const problems = [];
  const [, removed, control, install, policy, allow, allowed] = at.map((index) => steps[index]);
  const waits = (step, id) => step.includes(`if: \${{ !cancelled() && steps.${id}.outcome == 'success' }}`);
  const wiring = [
    [removed, 'stig-build', 'stig-removed'],
    [control, 'stig-removed'],
    [install, 'stig-removed', 'cis-policy'],
    [policy, 'cis-policy'],
    [allow, 'stig-removed', 'cis-allowlist'],
    [allowed, 'cis-allowlist'],
  ];
  for (const [step, after, id] of wiring) {
    const name = step.split('\n')[0];
    if (!waits(step, after)) problems.push(`"${name}" does not wait for ${after} alone`);
    if (id && !step.includes(`id: ${id}`)) problems.push(`"${name}" has no \`id: ${id}\``);
  }
  if ([control, policy, allowed].some((step) => !step.includes('run: xvfb-run '))) problems.push('a run has no display');
  return problems;
}

test('the Nightly runs the CIS suite three times, after the STIG policy is removed', () => {
  assert.deepEqual(cisNightlyProblems(nightly), []);
});

test('the checker flags a missing run, a STIG policy left in place, a red run that stops the rest and a missing display', () => {
  assert.deepEqual(cisNightlyProblems(nightly.replace('CIS_RUN: allowlist', 'CIS_RUN: policy')), ['the allowlist run is missing']);
  assert.deepEqual(cisNightlyProblems(nightly.replace('stig-policy.mjs remove', 'stig-policy.mjs')), ['the STIG removal is missing']);
  assert.deepEqual(cisNightlyProblems(nightly.replace('!cancelled() && steps.cis-policy', 'steps.cis-policy')), [
    '"Run the CIS suite under the policy" does not wait for cis-policy alone',
  ]);
  const at = nightly.indexOf('CIS suite under the policy');
  assert.deepEqual(cisNightlyProblems(nightly.slice(0, at) + nightly.slice(at).replace('xvfb-run', 'nice')), ['a run has no display']);
});

test('the guide has the section the app links to, and names each setting with its list', async () => {
  const { CAPTURE_POLICIES } = await import('../apps/e2e/scripts/cis-policy.mjs');
  const guide = read('docs/user/offline.md');
  const section = guide.split(/^## /m).find((part) => part.startsWith('On a CIS-hardened browser\n'));
  assert.ok(section, 'the section is missing');
  for (const [setting, list] of Object.entries(CAPTURE_POLICIES)) {
    const row = section.split('\n').find((line) => line.startsWith(`| \`${setting}\``));
    assert.ok(row?.includes(`\`${list}\``), `${setting} has no row with ${list}`);
  }
});
