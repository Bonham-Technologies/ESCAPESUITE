/**
 * ESCSUITE-729: the repo builds on Windows and macOS, whose file systems ignore
 * case. Two modules in one folder whose names differ only in case, such as
 * `Limitations.tsx` beside `limitations.ts`, are one import path there: the
 * type check picks the wrong one and the build fails.
 *
 *   node --test scripts/case-collisions.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/** Pairs of paths that a case-ignoring file system, or an import with no extension, confuses. */
function caseCollisions(files) {
  const seen = new Map();
  const pairs = new Set();
  for (const file of files) {
    for (const name of new Set([file, file.replace(/\.(?:[cm]?[jt]s|[jt]sx)$/, '')])) {
      const other = seen.get(name.toLowerCase());
      if (other && other.name !== name) pairs.add(`${other.file} and ${file}`);
      else if (!other) seen.set(name.toLowerCase(), { name, file });
    }
  }
  return [...pairs];
}

test('no two files in the repo differ only in case', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.deepEqual(caseCollisions(files.split('\0').filter(Boolean)), []);
});

test('the check sees a pair of modules, a pair of files, and nothing in ordinary neighbours', () => {
  assert.deepEqual(caseCollisions(['a/Page.tsx', 'a/page.ts']), ['a/Page.tsx and a/page.ts']);
  assert.deepEqual(caseCollisions(['README.md', 'readme.md']), ['README.md and readme.md']);
  assert.deepEqual(caseCollisions(['a/Page.tsx', 'a/Page.test.tsx', 'a/Page.module.css', 'a/index.ts', 'b/page.ts', 'a/x.ts', 'a/x.mjs']), []);
});
