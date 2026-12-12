/**
 * Guards ci.yml's `secret-scan` job (ESCSUITE-592): gitleaks over the commits a pull
 * request adds and the commits a push brings, from a release pinned by version and
 * checksum, with redacted output, least privilege and no secrets.
 *
 * It reads the YAML as text, like the other workflow tests here. It can't prove the
 * scan finds anything; the job's own run on a PR does that.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const ciYml = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');

/** Every top-level job of ci.yml, as a map of key to its text. */
function jobs(text) {
  const body = text.slice(text.search(/^jobs:\s*$/m));
  const starts = [...body.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)];
  return new Map(
    starts.map((match, i) => [match[1], body.slice(match.index, i + 1 < starts.length ? starts[i + 1].index : undefined)]),
  );
}

/** A job's `needs:` as a list (`needs: x` or `needs: [x, y]`). */
function needsOf(jobText) {
  const raw = jobText.match(/^ {4}needs:\s*(.+)$/m)?.[1] ?? '';
  return raw
    .replace(/[[\]]/g, '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/** One step of a job, by its `- name:`, up to the next step. */
function step(jobText, name) {
  const at = jobText.indexOf(`- name: ${name}`);
  assert.ok(at >= 0, `secret-scan has no "${name}" step`);
  const next = jobText.indexOf('\n      - name:', at + 1);
  return jobText.slice(at, next < 0 ? undefined : next);
}

const all = jobs(ciYml);
const scan = all.get('secret-scan');

test('ci.yml has a secret-scan job that runs on every push and pull request', () => {
  assert.ok(scan, 'ci.yml has no secret-scan job');
  // No job-level `if:`: ci.yml runs on push and pull_request (forks and Dependabot
  // included), and the scan needs no secret, so it runs for all of them.
  assert.doesNotMatch(scan, /^ {4}if:/m, 'secret-scan must not narrow the events it runs on');
  assert.deepEqual(needsOf(scan), [], 'secret-scan needs no other job');
  assert.match(scan, /^ {4}timeout-minutes:\s*\d+\s*$/m);
});

test('secret-scan has least privilege and reads no secrets', () => {
  const block = scan.match(/^ {4}permissions:[ \t]*\n((?: {6,}.*\n)+)/m);
  assert.ok(block, 'secret-scan declares no permissions block');
  const perms = block[1]
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean);
  assert.deepEqual(perms, ['contents: read']);
  assert.doesNotMatch(scan, /secrets\./, 'secret-scan must not read a secret');
  assert.doesNotMatch(scan, /^ {4}environment:/m);
});

test('the checkout has full history and keeps no token', () => {
  const checkout = step(scan, 'Checkout code');
  assert.match(checkout, /uses: actions\/checkout@/);
  assert.match(checkout, /fetch-depth: 0/);
  assert.match(checkout, /persist-credentials: false/);
  assert.doesNotMatch(checkout, /^\s+ref:/m, 'scan the checkout GitHub chose, not an event-named ref');
});

test('gitleaks is pinned by version and by a sha256 written in the workflow', () => {
  const version = scan.match(/^ {6}GITLEAKS_VERSION:\s*'(\d+\.\d+\.\d+)'\s*$/m);
  assert.ok(version, 'expected GITLEAKS_VERSION: \'X.Y.Z\' in the job env');
  assert.match(scan, /^ {6}GITLEAKS_SHA256:\s*'[0-9a-f]{64}'\s*$/m, 'expected a 64-hex GITLEAKS_SHA256');

  const install = step(scan, 'Install gitleaks');
  assert.match(install, /https:\/\/github\.com\/gitleaks\/gitleaks\/releases\/download\/v\$\{?GITLEAKS_VERSION/);
  assert.match(install, /gitleaks_\$\{GITLEAKS_VERSION\}_linux_x64\.tar\.gz/);
  assert.match(install, /gitleaks_\$\{GITLEAKS_VERSION\}_checksums\.txt/);
  // Checked twice: against the release's checksums file, and against the pin here,
  // so a swapped release asset with a matching swapped checksums file still fails.
  assert.equal((install.match(/sha256sum -c/g) ?? []).length, 2, 'expected two sha256sum -c checks');
  assert.match(install, /"\$GITLEAKS_SHA256 {2}\$T" \| sha256sum -c/);
  // Unpacked only after both checks.
  assert.ok(install.lastIndexOf('sha256sum -c') < install.indexOf('tar -xzf'), 'unpack only after the checks');
});

test('the scan covers exactly the PR\'s commits or the push\'s, and checks the range is real', () => {
  const run = step(scan, 'Scan the new commits');
  // Pull request: GitHub's merge commit, parent 1 the base branch tip, parent 2 the PR head.
  assert.match(run, /HEAD\^1/);
  assert.match(run, /HEAD\^2/);
  assert.match(run, /rev-list --parents -n 1 HEAD/, 'assert the checkout is a two-parent merge commit');
  assert.doesNotMatch(run, /pull_request\.base\.sha/, 'the payload base sha goes stale after update-branch merges');
  // Push: before..sha, `before` reaching the script through env only.
  assert.match(scan, /^\s+EVENT_BEFORE: \$\{\{ github\.event\.before \}\}\s*$/m);
  assert.match(run, /\$EVENT_BEFORE\.\.\$TO|\$FROM\.\.\$TO/);
  // gitleaks exits 0 on a range git can't read, so the shas are checked first.
  assert.match(run, /git cat-file -e "\$SHA\^\{commit\}"/);
});

test('gitleaks runs redacted, writes a JSON report it never prints, and an ERR line fails the step', () => {
  const run = step(scan, 'Scan the new commits');
  const invocation = run.match(/gitleaks" git [^\n]*/)?.[0];
  assert.ok(invocation, 'expected a `gitleaks git` invocation');
  assert.match(invocation, /--redact(\s|$)/);
  assert.match(invocation, /--log-opts="\$RANGE"/);
  assert.match(invocation, /--report-format json/);
  assert.match(invocation, /--report-path "\$REPORT"/);
  assert.match(invocation, /--exit-code 2/);
  assert.doesNotMatch(invocation, /\s(-v|--verbose)(\s|$)/, 'verbose output prints each finding');
  assert.doesNotMatch(invocation, /--report-path -/, 'the report must not go to the log');
  assert.doesNotMatch(run, /cat "\$REPORT"|jq .*"\$REPORT"/, 'the report must not be printed');
  assert.match(run, /ERR/, 'expected a check for ERR lines in gitleaks\' log');
});

test('both run steps use strict shell mode', () => {
  // ci.yml sets no default shell, so a run step is `bash -e`, without -u or pipefail.
  // Defence in depth: an unset variable, or a failure early in a pipeline that has no
  // `|| true`, then fails the step instead of passing unnoticed.
  for (const name of ['Install gitleaks', 'Scan the new commits']) {
    assert.match(step(scan, name), /run: \|\n\s+set -euo pipefail\n/, `${name} must start with set -euo pipefail`);
  }
});

test('the summary and annotations are written before the step fails', () => {
  const run = step(scan, 'Scan the new commits');
  const summary = run.indexOf('node scripts/gitleaks-summary.mjs "$REPORT"');
  assert.ok(summary >= 0, 'expected the summary script to read the report');
  const scanAt = run.indexOf('gitleaks" git ');
  const firstExitAfterScan = run.indexOf('exit ', scanAt);
  assert.ok(summary < firstExitAfterScan, 'write the summary before any exit');
});

test('secret-scan is report-only until it joins ci-status, and gates once it does', () => {
  const status = all.get('ci-status');
  assert.ok(status, 'ci.yml has no ci-status job');
  const reportOnly = /^ {4}continue-on-error:\s*true\s*$/m.test(scan);
  if (needsOf(status).includes('secret-scan')) {
    // Blocking: a finding fails the job and ci-status checks its result.
    assert.ok(!reportOnly, 'a ci-status need must not have continue-on-error');
    assert.match(status, /needs\.secret-scan\.result/);
  } else {
    // Report-only (ESCSUITE-592's first week): a finding shows on the job, but neither
    // fails the CI run (standalone-release.yml waits for a successful one) nor ci-status.
    assert.ok(reportOnly, 'outside ci-status, secret-scan keeps continue-on-error: true');
  }
});
