/**
 * Keeps the "Pinned dependencies" list in docs/reference/scorecard.md honest
 * against the files OpenSSF Scorecard's Pinned-Dependencies check reads
 * (ESCSUITE-602):
 *
 * - the headless-artist kit's Dockerfile pins its base image by sha256 digest;
 * - every `npm install` in a Dockerfile or a workflow has an entry in the
 *   list naming its file and the exact command (each is a "why not": an npm
 *   command can't be pinned by hash the way Scorecard asks);
 * - every workflow with an external `uses:` ref that is a tag, not a commit
 *   SHA, is named in the list.
 *
 * Nothing here keys on line numbers, so ordinary edits don't break it. Whether
 * each action ref is pinned (by SHA or through actions.lock) is
 * oss-workflow-hardening.test.mjs's job; the Dockerfile's tag-and-digest rule
 * in full is services/headless-artist/scripts/dockerfile-from.test.mjs's.
 *
 * Run with: node --test scripts/scorecard-pinned-dependencies.test.mjs
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

const SCORECARD_DOC = 'docs/reference/scorecard.md';
const DOCKERFILES = ['services/headless-artist/Dockerfile'];
const WORKFLOW_DIR = '.github/workflows';
const workflows = readdirSync(join(repoRoot, WORKFLOW_DIR))
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => `${WORKFLOW_DIR}/${name}`);

/** The doc's "## Pinned dependencies" section, up to the next `## ` heading. */
function pinnedSection() {
  const doc = read(SCORECARD_DOC);
  const start = doc.search(/^## Pinned dependencies\s*$/m);
  assert.notEqual(start, -1, `${SCORECARD_DOC} has no "## Pinned dependencies" section`);
  const rest = doc.slice(start + 1);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

/** Each `npm install ...` command in a file's text, cut at a shell separator or a comment. */
function npmInstalls(text) {
  return [...text.matchAll(/\bnpm\s+(?:install|i)\b[^\n&|;#]*/g)].map((m) => m[0].trim());
}

/** The external `uses:` refs that name a tag rather than a full commit SHA. */
function tagRefs(text) {
  return [...text.matchAll(/^\s*-?\s*uses:\s*["']?([^"'\s#]+)/gm)]
    .map((m) => m[1])
    .filter((ref) => !ref.startsWith('./') && !ref.startsWith('docker://'))
    .filter((ref) => !/@[0-9a-f]{40}$/.test(ref));
}

test('the kit Dockerfile pins every base image by sha256 digest', () => {
  for (const file of DOCKERFILES) {
    const froms = [...read(file).matchAll(/^FROM\s+(?:--\S+\s+)*(\S+)/gim)].map((m) => m[1]);
    assert.ok(froms.length > 0, `${file} has no FROM line`);
    for (const ref of froms) {
      assert.match(ref, /@sha256:[0-9a-f]{64}$/, `${file}: FROM ${ref} is not pinned by digest`);
    }
  }
});

test('every npm install in a Dockerfile or workflow has a "why not" entry', () => {
  const section = pinnedSection();
  let found = 0;
  for (const file of [...DOCKERFILES, ...workflows]) {
    for (const command of npmInstalls(read(file))) {
      found += 1;
      // One list item names the file and the exact command, so moving either is noticed.
      const entry = section.split(/\n(?=- )/).find((item) => item.includes(file) && item.includes(command));
      assert.ok(entry, `${SCORECARD_DOC}'s Pinned dependencies list has no entry naming ${file} and \`${command}\``);
    }
  }
  // Both commands Scorecard named on 2026-12-16 still exist; if one goes, drop this floor with it.
  assert.ok(found >= 2, `expected at least two npm install commands, found ${found}`);
});

test('every workflow with an external tag ref is named in the list', () => {
  const section = pinnedSection();
  const withTags = workflows.filter((file) => tagRefs(read(file)).length > 0);
  assert.ok(withTags.length > 0, 'no workflow has an external tag ref; rewrite the action-refs entry');
  for (const file of withTags) {
    assert.ok(section.includes(file), `${SCORECARD_DOC}'s Pinned dependencies list does not name ${file}`);
  }
});

/** The Pinned-Dependencies row of the doc's Scores table. */
function pinnedScoreRow() {
  const row = read(SCORECARD_DOC)
    .split('\n')
    .find((line) => line.startsWith('| Pinned-Dependencies |'));
  assert.ok(row, `${SCORECARD_DOC} has no Pinned-Dependencies row in its Scores table`);
  return row;
}

// ESCSUITE-602, criterion 4: the score after the change is recorded from a real
// Scorecard run on main, named by its date and the commit it scored.
test('the Pinned-Dependencies row records the run it is from', () => {
  const row = pinnedScoreRow();
  assert.match(row, /\b20\d\d-\d\d-\d\d\b/, 'the Pinned-Dependencies row names no run date');
  assert.match(row, /`[0-9a-f]{7,40}`/, 'the Pinned-Dependencies row names no scored commit');
  assert.doesNotMatch(row, /next run/i, 'the Pinned-Dependencies row still waits for the next run');
});

test('the helpers read what they claim to', () => {
  assert.deepEqual(npmInstalls('RUN npm install --omit=dev && npm cache clean --force\n'), [
    'npm install --omit=dev',
  ]);
  assert.deepEqual(npmInstalls('        run: npm install -g vercel@68.4.0 # pinned\n'), [
    'npm install -g vercel@68.4.0',
  ]);
  assert.deepEqual(
    tagRefs(
      [
        '      - uses: actions/checkout@v7.0.1',
        `        uses: actions/cache@${'a'.repeat(40)} # v6.1.0`,
        '        uses: ./.github/actions/local',
        "        uses: 'ossf/scorecard-action@v2.6.0'",
      ].join('\n'),
    ),
    ['actions/checkout@v7.0.1', 'ossf/scorecard-action@v2.6.0'],
  );
});
