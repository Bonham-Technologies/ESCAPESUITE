/**
 * ESCSUITE-654: the Nightly runs the STIG suite twice, without the policy and
 * then with it. This guards that wiring, reading `.github/workflows/nightly.yml`
 * as text like `intranet-nightly.test.mjs`: the order of the steps, that they
 * have a job of their own (the policy is machine-wide), that a red control run
 * does not stop the policy run, and that the job uses no secret or event text.
 * ESCSUITE-729's `stig-windows` job is held to the same, for its three runs.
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

/** The text of one job, comments taken out so a commented-out step does not count. */
function jobText(text, name) {
  const [, rest] = text.replace(/^\s*#.*\n/gm, '').split(new RegExp(`^ {2}${name}:$`, 'm'));
  return rest?.split(/^ {2}[\w-]+:$/m)[0];
}

/** What is wrong with the Nightly's STIG job; empty when nothing is. */
function stigNightlyProblems(text) {
  const job = jobText(text, 'stig');
  if (!job) return ['there is no `stig` job'];
  const steps = job.split(/^ {6}- name: /m).slice(1);
  const suite = 'playwright test --config=playwright.stig.config.ts';
  const wanted = {
    'the intranet build': (step) => /run: pnpm build:intranet$/m.test(step),
    'the offline build': (step) => step.includes('id: stig-build') && /run: pnpm build:standalone$/m.test(step),
    'the control run': (step) => step.includes(suite) && /STIG_RUN: control$/m.test(step),
    'the policy install': (step) => /scripts\/stig-policy\.mjs install$/m.test(step),
    'the policy run': (step) => step.includes(suite) && /STIG_RUN: policy$/m.test(step),
  };
  const problems = [];
  const at = Object.entries(wanted).map(([name, is]) => {
    const index = steps.findIndex(is);
    if (index === -1) problems.push(`${name} is missing`);
    return index;
  });
  if (problems.length > 0) return problems;
  if (at.some((index, i) => i > 0 && index <= at[i - 1])) return ['the steps are out of order'];

  const [, offline, , install, policy] = at.map((index) => steps[index]);
  if (!/^\s*VITE_BUILD_MODE: standalone$/m.test(offline)) problems.push('the offline build is not in standalone mode');
  if (!install.includes('id: stig-policy')) problems.push('the install has no `id: stig-policy`');
  if (!install.includes("!cancelled() && steps.stig-build.outcome == 'success'")) problems.push('a red control run stops the policy run');
  if (!policy.includes("steps.stig-policy.outcome == 'success'")) problems.push('the policy run does not wait for the install');
  if (/\bsecrets\./.test(job)) problems.push('the job reads a secret');
  if (/github\.event\b/.test(job)) problems.push('the job expands event text');
  if (/^\s*permissions:/m.test(job)) problems.push("the job changes the workflow's read-only permissions");
  // The policy folder is machine-wide: installed in another job, it would change that job's suites.
  // The Windows job, below, runs on a machine of its own and is checked by itself.
  const windows = jobText(text, 'stig-windows') ?? '';
  const installs = (part) => part.split('stig-policy.mjs install').length - 1;
  if (installs(text) - installs(windows) !== 1) problems.push('the policy is installed more than once');
  return problems;
}

/** What is wrong with the Nightly's Windows job (ESCSUITE-729); empty when nothing is. */
function stigWindowsProblems(text) {
  const job = jobText(text, 'stig-windows');
  if (!job) return ['there is no `stig-windows` job'];
  const steps = job.split(/^ {6}- name: /m).slice(1);
  const suite = 'playwright test --config=playwright.stig.config.ts';
  const wanted = {
    'the intranet build': (step) => /run: pnpm build:intranet$/m.test(step),
    'the offline build': (step) => step.includes('id: stig-build') && /run: pnpm build:standalone$/m.test(step),
    'the control run': (step) => step.includes(suite) && /STIG_RUN: control$/m.test(step),
    'the policy install': (step) => /run: node scripts\/stig-policy\.mjs install$/m.test(step),
    'the policy run': (step) => step.includes(suite) && /STIG_RUN: policy$/m.test(step),
    'the allowlist install': (step) => /run: node scripts\/stig-policy\.mjs install --allowlist$/m.test(step),
    'the allowlist run': (step) => step.includes(suite) && /STIG_RUN: allowlist$/m.test(step),
  };
  const problems = [];
  const at = Object.entries(wanted).map(([name, is]) => {
    const index = steps.findIndex(is);
    if (index === -1) problems.push(`${name} is missing`);
    return index;
  });
  if (problems.length > 0) return problems;
  if (at.some((index, i) => i > 0 && index <= at[i - 1])) return ['the steps are out of order'];

  const [, , , install, policy, allow, allowed] = at.map((index) => steps[index]);
  for (const step of [install, allow]) {
    if (!step.includes("!cancelled() && steps.stig-build.outcome == 'success'")) problems.push('a red run stops the ones after it');
  }
  if (!install.includes('id: stig-policy') || !policy.includes("steps.stig-policy.outcome == 'success'")) {
    problems.push('the policy run does not wait for the install');
  }
  if (!allow.includes('id: stig-allowlist') || !allowed.includes("steps.stig-allowlist.outcome == 'success'")) {
    problems.push('the allowlist run does not wait for the install');
  }
  if (!/^ {4}runs-on: windows-latest$/m.test(job)) problems.push('the job is not on a GitHub-hosted Windows runner');
  if (!/^ {8}browser: \[chrome, msedge\]$/m.test(job)) problems.push('the job does not run Chrome and Edge');
  if (!/^ {6}STIG_BROWSER: \$\{\{ matrix\.browser \}\}$/m.test(job)) problems.push('the specs are not told which browser to run');
  if (/\bsecrets\./.test(job)) problems.push('the job reads a secret');
  if (/github\.event\b/.test(job)) problems.push('the job expands event text');
  if (/^\s*permissions:/m.test(job)) problems.push("the job changes the workflow's read-only permissions");
  return problems;
}

test('the Nightly runs the STIG suite without the policy, then with it, in a job of its own', () => {
  assert.deepEqual(stigNightlyProblems(nightly), []);
});

test('the checker flags a missing control, a policy that a red control stops and one installed too early', () => {
  assert.deepEqual(stigNightlyProblems(nightly.replace('STIG_RUN: control', 'STIG_RUN: policy')), ['the control run is missing']);
  assert.deepEqual(stigNightlyProblems(nightly.replace("!cancelled() && steps.stig-build", 'steps.stig-build')), [
    'a red control run stops the policy run',
  ]);
  const swapped = nightly.replace('STIG_RUN: control', 'STIG_RUN: x').replace('STIG_RUN: policy', 'STIG_RUN: control').replace('STIG_RUN: x', 'STIG_RUN: policy');
  assert.deepEqual(stigNightlyProblems(swapped), ['the steps are out of order']);
  assert.deepEqual(stigNightlyProblems(nightly.replace(/^ {2}stig:$/m, '  other:')), ['there is no `stig` job']);
});

test('the Nightly checks saved work in Chrome and Edge on Windows: control, policy, policy with the allowlist', () => {
  assert.deepEqual(stigWindowsProblems(nightly), []);
});

test('the Windows checker flags a missing browser, a missing allowlist, a red run that stops the rest and a secret', () => {
  assert.deepEqual(stigWindowsProblems(nightly.replace('browser: [chrome, msedge]', 'browser: [chrome]')), ['the job does not run Chrome and Edge']);
  assert.deepEqual(stigWindowsProblems(nightly.replace('stig-policy.mjs install --allowlist', 'stig-policy.mjs install')), ['the allowlist install is missing']);
  const [before, after] = nightly.split(/^(?= {2}stig-windows:$)/m);
  assert.deepEqual(stigWindowsProblems(before + after.replace('!cancelled() && steps.stig-build', 'steps.stig-build')), ['a red run stops the ones after it']);
  assert.deepEqual(stigWindowsProblems(before + after.replace('CI: true', 'CI: ${{ secrets.X }}')), ['the job reads a secret']);
  assert.deepEqual(stigWindowsProblems(before), ['there is no `stig-windows` job']);
});

test('the guide and the limitations page count the findings set as the policy file does', () => {
  const { findings } = JSON.parse(read('apps/e2e/fixtures/stig/chrome-stig-policy.json'));
  const set = findings.filter(({ state }) => state !== 'not-applied').length;
  const guide = read('docs/user/offline.md');
  const section = guide.slice(guide.indexOf('## On a STIG-configured browser'), guide.indexOf('## The shared `file://` origin'));
  assert.match(section, new RegExp(`^- ${set} of the ${findings.length} findings were set`, 'm'));
  assert.match(
    read('apps/plan/src/pages/Limitations/limitationsData.ts'),
    new RegExp(`with ${set} of the STIG’s ${findings.length} settings turned on`)
  );
  for (const [id] of section.matchAll(/V-\d{6}/g)) assert.ok(findings.some(({ finding }) => finding === id), `${id} is not in the policy file`);
});
