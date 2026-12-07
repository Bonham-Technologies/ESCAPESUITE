/**
 * Keeps the README's "How we know it works" section true (ESCSUITE-532):
 * its links exist, its coverage figures match the packages' vitest
 * thresholds, and the Nightly badge sits under the CI badge. The checks live
 * in `scripts/readme-evidence.mjs`; here they run on the real README and on
 * copies broken on purpose, to show each one bites.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  MAX_SECTION_LINES,
  NIGHTLY_BADGE,
  SECTION_HEADING,
  coverageThresholds,
  readmeEvidenceProblems,
  sectionLines,
} from './readme-evidence.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readme = readFileSync(join(root, 'README.md'), 'utf8');

test('the README passes every evidence check', () => {
  assert.deepEqual(readmeEvidenceProblems(readme, root), []);
});

test('the Nightly badge is the line right after the CI badge, on README line 4', () => {
  const lines = readme.split('\n');
  assert.match(lines[2], /^\[!\[CI\]/);
  assert.equal(lines[3], NIGHTLY_BADGE);
});

test('the section follows "## Testing" and is at most the line budget', () => {
  const lines = readme.split('\n');
  const testing = lines.indexOf('## Testing');
  const section = lines.indexOf(SECTION_HEADING);
  assert.ok(testing !== -1 && section > testing, 'section comes after ## Testing');
  assert.ok(
    !lines.slice(testing + 1, section).some((line) => line.startsWith('## ')),
    'no other section between ## Testing and the evidence section',
  );
  assert.ok(sectionLines(readme).length <= MAX_SECTION_LINES);
});

test('coverageThresholds finds every package with a test:coverage script', () => {
  const dirs = coverageThresholds(root).map((t) => t.dir);
  assert.deepEqual(dirs, [
    'apps/artist',
    'apps/craft',
    'apps/plan',
    'packages/shared',
    'services/headless-artist',
  ]);
  for (const { thresholds } of coverageThresholds(root)) {
    assert.deepEqual(Object.keys(thresholds).sort(), ['branches', 'functions', 'lines', 'statements']);
  }
});

test('coverageThresholds reads a fractional floor whole, not just its integer part', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'readme-evidence-'));
  try {
    const dir = join(fixture, 'packages', 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { 'test:coverage': 'vitest run --coverage' } }));
    writeFileSync(
      join(dir, 'vitest.config.ts'),
      'export default { test: { coverage: { thresholds: { lines: 99.5, statements: 99, branches: 93.25, functions: 100 } } } };\n',
    );
    assert.deepEqual(coverageThresholds(fixture), [
      { dir: 'packages/demo', thresholds: { lines: 99.5, statements: 99, branches: 93.25, functions: 100 } },
    ]);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

/** Replace the first `from` inside the evidence section only. */
function breakSection(from, to) {
  const at = readme.indexOf(SECTION_HEADING);
  const head = readme.slice(0, at);
  const tail = readme.slice(at);
  assert.ok(tail.includes(from), `section contains ${JSON.stringify(from)}`);
  return head + tail.replace(from, to);
}

test('a coverage figure that no longer matches the floors fails', () => {
  const lowestLines = Math.min(...coverageThresholds(root).map((t) => t.thresholds.lines));
  const broken = breakSection(`${lowestLines}% line coverage`, `${lowestLines - 1}% line coverage`);
  const problems = readmeEvidenceProblems(broken, root);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /does not match the lowest lines floor/);
});

test('a number with no source check fails', () => {
  const broken = breakSection('Chromium, Firefox and WebKit', 'Chromium, Firefox and WebKit (3 browsers)');
  assert.deepEqual(readmeEvidenceProblems(broken, root), ['the number "3" is not checked against a source']);
});

test('a link to a path that does not exist fails', () => {
  const broken = breakSection('apps/artist/src/test/fuzz.ts', 'apps/artist/src/test/fuzzing.ts');
  assert.deepEqual(readmeEvidenceProblems(broken, root), [
    'link target apps/artist/src/test/fuzzing.ts does not exist',
  ]);
});

test('a renamed required link fails twice: missing and not found', () => {
  const broken = breakSection(
    '(apps/e2e/tests/production/network-silence.spec.ts)',
    '(apps/e2e/tests/production/network-quiet.spec.ts)',
  );
  assert.deepEqual(readmeEvidenceProblems(broken, root), [
    'the section does not link apps/e2e/tests/production/network-silence.spec.ts',
    'link target apps/e2e/tests/production/network-quiet.spec.ts does not exist',
  ]);
});

test('a section over the line budget fails', () => {
  const padding = Array.from({ length: MAX_SECTION_LINES }, () => 'More words.').join('\n') + '\n';
  const broken = breakSection(`${SECTION_HEADING}\n`, `${SECTION_HEADING}\n${padding}`);
  assert.ok(readmeEvidenceProblems(broken, root).some((p) => /lines long; at most/.test(p)));
});

test('a moved or missing Nightly badge fails', () => {
  const moved = readme.replace(`${NIGHTLY_BADGE}\n`, '').replace('## Testing', `${NIGHTLY_BADGE}\n\n## Testing`);
  assert.deepEqual(readmeEvidenceProblems(moved, root), ['the line after the CI badge is not the Nightly badge']);
});

test('a README without the section fails', () => {
  const removed = readme.replace(SECTION_HEADING, '## Something else');
  assert.deepEqual(readmeEvidenceProblems(removed, root), [`no "${SECTION_HEADING}" section`]);
});
