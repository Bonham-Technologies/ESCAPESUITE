/**
 * Regression guard for ESCSUITE-509: the offline ESCAPECRAFT and ESCAPEARTIST
 * files rebuild byte for byte, CI proves it on every change, and the release
 * workflow proves it for every release it publishes.
 *
 * Like release-verification.test.mjs, this greps the repository files the
 * guarantee depends on; it cannot run a workflow. compare-builds.test.mjs
 * tests the comparison itself.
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
const repoRoot = join(here, '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

/** The text of one top-level job, from its key to the next job's key. */
function job(text, name) {
  const start = text.match(new RegExp(`^  ${name}:\\s*$`, 'm'));
  assert.ok(start, `expected a job named ${name}`);
  const rest = text.slice(start.index + start[0].length);
  const end = rest.match(/^ {2}\S.*:\s*$/m);
  return end ? rest.slice(0, end.index) : rest;
}

/** Every step of a job, as its text, in order. */
function steps(jobText) {
  return jobText.split(/^(?= {6}- )/m).slice(1);
}

test('every checkout gets LF line endings, so a Windows checkout builds the same bytes', () => {
  // With core.autocrlf=true, git writes CRLF into the working tree and the
  // built HTML changes (measured: both files differ from offset 15).
  const attributes = read('.gitattributes');
  assert.match(attributes, /^\*\s+text=auto\s+eol=lf\s*$/m);
});

test('build:standalone pins NODE_ENV=production in both apps', () => {
  // NODE_ENV=development in the shell made Vite build React's development
  // bundle: different bytes from the release.
  for (const app of ['craft', 'artist']) {
    const script = JSON.parse(read(`apps/${app}/package.json`)).scripts['build:standalone'];
    assert.match(script, /\bNODE_ENV=production\b/, `${app}: ${script}`);
    assert.match(script, /\bVITE_BUILD_MODE=standalone\b/, `${app}: ${script}`);
  }
});

test('the reproducible-build workflow builds twice in separate directories and compares', () => {
  const yml = read('.github/workflows/reproducible-build.yml');
  // Line by line, not one regex over the block (CodeQL: backtracking).
  const lines = yml.split('\n');
  const on = lines.findIndex((line) => /^on:\s*$/.test(line));
  assert.ok(on >= 0, 'expected an on: block');
  const triggers = [];
  for (const line of lines.slice(on + 1)) {
    if (!/^[ \t]/.test(line)) break;
    triggers.push(line.trim());
  }
  assert.ok(triggers.includes('pull_request:'), `expected a pull_request trigger, got ${triggers}`);
  assert.match(yml, /^permissions:\s*\n\s+contents: read\s*$/m);
  // Each checkout pinned by a commit SHA, or locked in actions.lock (BORG-198).
  const checkout = pinnedUses(readActionsLock(repoRoot), 'reproducible-build.yml', 'actions/checkout').source;
  const checkouts = [...yml.matchAll(new RegExp(`${checkout}[^\\n]*\\n(?:\\s+with:\\s*\\n)?((?:\\s{10}.*\\n)+)`, 'g'))];
  const paths = checkouts.map((match) => match[1].match(/path:\s*(\S+)/)?.[1]);
  assert.equal(paths.length, 2, 'expected two checkouts');
  assert.ok(paths[0] && paths[1] && paths[0] !== paths[1], `expected two different paths, got ${paths}`);
  for (const path of paths) {
    assert.match(yml, new RegExp(`working-directory:\\s*${path.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\s*\\n`));
  }
  assert.equal((yml.match(/pnpm install --frozen-lockfile/g) ?? []).length, 2);
  assert.equal((yml.match(/pnpm build:standalone/g) ?? []).length, 2);
  assert.match(yml, /node \S*scripts\/compare-builds\.mjs \S+ \S+/);
  assert.doesNotMatch(yml, /continue-on-error:\s*true/);
  // Not part of the required check: no job here reports as ci-status.
  assert.doesNotMatch(yml, /^\s+(?:name:\s*)?ci-status:?\s*$/m);
});

test('the release verify job rebuilds from the tag and compares against SHA256SUMS.txt', () => {
  const verify = job(read('.github/workflows/standalone-release.yml'), 'verify-release');
  const all = steps(verify);
  const checkout = all.find((s) => /actions\/checkout@/.test(s) && /path:\s*rebuild\b/.test(s));
  assert.ok(checkout, 'expected a checkout into rebuild/');
  assert.match(checkout, /ref:\s*refs\/tags\/v\$\{\{ needs\.prepare\.outputs\.version \}\}/);
  assert.match(verify, /working-directory:\s*rebuild\b[\s\S]*pnpm install --frozen-lockfile[\s\S]*pnpm build:standalone/);
  assert.match(verify, /gh release download "v\$\{VERSION\}"[^\n]*--pattern SHA256SUMS\.txt/);
  assert.match(verify, /node scripts\/compare-builds\.mjs --sums \S*SHA256SUMS\.txt rebuild/);
  assert.doesNotMatch(verify, /continue-on-error:\s*true/);
  assert.doesNotMatch(verify, /id-token:\s*write|attestations:\s*write|contents:\s*write/);
  // The rebuild runs dependencies' install scripts: no checkout leaves a token behind.
  for (const step of all.filter((s) => /actions\/checkout@/.test(s))) {
    assert.match(step, /persist-credentials:\s*false/, step);
  }
});

test('docs/VERIFY.md says how to rebuild and what is and is not reproducible', () => {
  const doc = read('docs/VERIFY.md');
  assert.match(doc, /^## \d+\. Rebuild it yourself$/m);
  assert.doesNotMatch(doc, /builds are not reproducible/);
  for (const needle of [
    'git clone',
    'corepack enable',
    'pnpm install --frozen-lockfile',
    'pnpm build:standalone',
    'node scripts/compare-builds.mjs --sums',
    'Node.js 24',
    'pnpm 9.15.4',
  ]) {
    assert.ok(doc.includes(needle), `docs/VERIFY.md should mention ${needle}`);
  }
  // The kit tarball is out of scope and the docs say so.
  assert.match(doc, /escapesuite-headless-artist-<version>\.tgz`, is not\s+reproducible/);
});
