/**
 * Guards ci.yml's `test` job checkout (ESCSUITE-616). That job runs `pnpm test:scripts`,
 * whose how-it-is-built test rebuilds the figures on docs/HOW-IT-IS-BUILT.md from git
 * history and skips on a shallow clone. Without `fetch-depth: 0` the skip would hide a
 * stale figure from `ci-status`.
 *
 * It reads the YAML as text, like the other workflow tests here.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ciYml = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');

/** The text of the top-level job `name`, up to the next job. */
function job(name) {
  const body = ciYml.slice(ciYml.search(/^jobs:\s*$/m));
  const start = body.search(new RegExp(`^ {2}${name}:\\s*$`, 'm'));
  assert.ok(start >= 0, `ci.yml has no job named ${name}`);
  const rest = body.slice(start + 1);
  const next = rest.search(/^ {2}[A-Za-z0-9_-]+:\s*$/m);
  return next < 0 ? rest : rest.slice(0, next);
}

test('the job that runs pnpm test:scripts checks out the full history', () => {
  const text = job('test');
  assert.match(text, /run: pnpm test:scripts\s*$/m, 'the test job no longer runs pnpm test:scripts');
  const checkout = text.match(/- name: Checkout code\n((?: {8,}.*\n|\n)+)/);
  assert.ok(checkout, 'the test job has no "Checkout code" step');
  assert.match(checkout[1], /uses: actions\/checkout@v\d+\.\d+\.\d+/, 'checkout is pinned to a version');
  assert.match(checkout[1], /^\s+fetch-depth: 0\s*$/m);
});

test('the test job stays read-only', () => {
  assert.doesNotMatch(job('test'), /^ {4}permissions:/m, 'the test job widens the workflow-level contents: read');
});
