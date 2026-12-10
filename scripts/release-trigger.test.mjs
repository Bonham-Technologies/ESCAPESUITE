/**
 * Weak regression guard for ESCSUITE-575: the "Version Packages" release PR
 * is refreshed nightly and on demand, not on every push to `main`. Each push
 * to its branch needs the owner's "Approve and run" before CI reports
 * `ci-status`, so refreshing it after every merge kept it from ever going
 * green. A push to `main` still publishes when it is the release PR's merge.
 *
 * Like `ci-main-concurrency.test.mjs`, this greps the YAML text rather than
 * executing the workflow (that needs a real GitHub Actions run). It checks:
 *
 * - the triggers: a nightly `schedule`, `workflow_dispatch` and `push` to
 *   `main`, nothing else;
 * - the release job runs on `main` only, whatever branch a manual run names;
 * - on a push, `changesets/action` runs only when
 *   `scripts/release-untagged.mjs` found a package version without its tag
 *   (the release PR's merge), which first moves leftover changesets aside so
 *   the action takes its publish path; on a schedule or manual run the
 *   action always runs and so refreshes the PR.
 *
 * `scripts/release-untagged.test.mjs` tests the script itself.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { pinnedUses, readActionsLock } from './actions-lock.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const releaseYml = readFileSync(join(here, '..', '.github/workflows/release.yml'), 'utf8');

/** The workflow's `on:` block, up to the next top-level key. */
const on = (() => {
  const rest = releaseYml.slice(releaseYml.search(/^on:/m));
  const end = rest.search(/\n[a-z]/);
  return end < 0 ? rest : rest.slice(0, end + 1);
})();

/** The text of one top-level job, from its key to the next job's key. */
function job(name) {
  const start = releaseYml.match(new RegExp(`^  ${name}:\\s*$`, 'm'));
  assert.ok(start, `expected a job named ${name}`);
  const rest = releaseYml.slice(start.index + start[0].length);
  const end = rest.match(/^ {2}\S.*:\s*$/m);
  return end ? rest.slice(0, end.index) : rest;
}

/** The text of one step in `jobText`, from its `- name:` line to the next step. */
function step(jobText, namePattern) {
  const start = jobText.match(new RegExp(`^\\s*- name:.*${namePattern.source}.*$`, 'm'));
  assert.ok(start, `expected a step matching ${namePattern}`);
  const rest = jobText.slice(start.index + start[0].length);
  const end = rest.match(/^\s*- name:/m);
  return { text: end ? rest.slice(0, end.index) : rest, index: start.index };
}

/** A step's own `if:` with its continuation lines. */
function stepCondition(stepText) {
  return stepText.match(/^ {8}if:.*\n(?:(?: {10,}.*)?\n)*/m)?.[0] ?? '';
}

test('release.yml triggers nightly, on demand and on a push to main, and on nothing else', () => {
  assert.match(on, /^ {2}schedule:\s*\n\s+- cron:\s*['"]0 9 \* \* \*['"]/m, 'expected a nightly 09:00 UTC schedule');
  assert.match(on, /^ {2}workflow_dispatch:/m, 'expected workflow_dispatch');
  assert.match(on, /^ {2}push:\s*\n\s+branches:\s*\n\s+- main\s*$/m, 'expected push to main');
  const triggers = [...on.matchAll(/^ {2}([a-z_]+):/gm)].map((match) => match[1]).sort();
  assert.deepEqual(triggers, ['push', 'schedule', 'workflow_dispatch']);
});

test('the release job runs on main only, whatever branch a manual run names', () => {
  const release = job('release');
  assert.match(release, /^ {4}if:\s*github\.ref == 'refs\/heads\/main'\s*$/m);
});

test('the checkout fetches every tag, so the untagged check sees them', () => {
  const checkout = step(job('release'), /Checkout/).text;
  assert.match(checkout, /fetch-depth:\s*0/);
});

test('a push runs the untagged check, moving leftover changesets outside the checkout', () => {
  const release = job('release');
  const check = step(release, /untagged/);
  assert.match(check.text, /^ {8}id: untagged\s*$/m);
  assert.match(check.text, /node scripts\/release-untagged\.mjs --move-leftovers-to "\$RUNNER_TEMP\//);
  assert.match(check.text, /node scripts\/release-untagged\.mjs --fail-if-stranded/);
  assert.match(check.text, /EVENT_NAME: \$\{\{ github\.event_name \}\}/);
  assert.match(check.text, /if \[ "\$EVENT_NAME" = "push" \]/);
  assert.ok(check.index < step(release, /Create Release Pull Request or Tag/).index, 'the check runs before the action');
});

test('on a push, changesets/action runs only for the release PR merge; on a refresh it always runs', () => {
  const action = step(job('release'), /Create Release Pull Request or Tag/).text;
  // Pinned by a commit SHA, or locked in actions.lock (BORG-198).
  assert.match(action, pinnedUses(readActionsLock(join(here, '..')), 'release.yml', 'changesets/action'));
  assert.equal(
    stepCondition(action).replace(/\s+/g, ' ').trim(),
    "if: github.event_name != 'push' || steps.untagged.outputs.untagged == 'true'"
  );
});

test('an ordinary merge skips pnpm and Node setup, whose pnpm cache post-step fails without an install', () => {
  const release = job('release');
  const check = step(release, /untagged/);
  for (const name of [/Setup pnpm/, /Setup Node\.js/, /Install dependencies/]) {
    const setup = step(release, name);
    assert.ok(check.index < setup.index, `the check runs before ${name}`);
    assert.equal(
      stepCondition(setup.text).replace(/\s+/g, ' ').trim(),
      "if: github.event_name != 'push' || steps.untagged.outputs.untagged == 'true'",
      `${name} is skipped on an ordinary merge`
    );
  }
});

test('the job after the release still keys off what the action published', () => {
  assert.match(job('release'), /published: \$\{\{ steps\.changesets\.outputs\.published \}\}/);
  // The only follow-up job since ESCSUITE-585 removed the attach job.
  const name = 'mark-per-package-releases-not-latest';
  assert.match(job(name), /^ {4}if: needs\.release\.outputs\.published == 'true'\s*$/m, name);
});

test('one Release run at a time per ref, never cancelled', () => {
  assert.match(releaseYml, /^concurrency: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}\s*$/m);
});
