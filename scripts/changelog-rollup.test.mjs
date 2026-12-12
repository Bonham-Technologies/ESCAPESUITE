/**
 * Unit tests for `changelog-rollup.mjs` (ESCSUITE-542): the release PR's roll-up
 * of the root CHANGELOG.md's `## Unreleased` lines and every `changelog.d/*.md`
 * fragment under the version being released.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

import { rollUp, rollUpRepo, umbrellaVersion } from './changelog-rollup.mjs';

const tmpDirs = [];
after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

const HEADER = `# Changelog

Notable changes, newest first.
`;

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'changelog-rollup-'));
  tmpDirs.push(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

function appVersions(craft, artist) {
  return {
    'apps/craft/package.json': JSON.stringify({ name: '@escapesuite/craft', version: craft }),
    'apps/artist/package.json': JSON.stringify({ name: '@escapesuite/artist', version: artist }),
  };
}

const RELEASED = `## 2.21.1 - 2026-12-02

- Fixed: an older entry (ESCSUITE-1).
`;

test('rolls the Unreleased lines and two fragments under the new version and deletes the fragments', () => {
  const root = fixture({
    ...appVersions('2.22.0', '2.22.0'),
    'CHANGELOG.md': `${HEADER}
## Unreleased

- Docs: an entry edited in directly (ESCSUITE-10).
- Fixed: another direct entry (ESCSUITE-9).

${RELEASED}`,
    'changelog.d/ESCSUITE-12.md': '- CI: a fragment entry (ESCSUITE-12).\n',
    'changelog.d/ESCSUITE-100.md': '- Fixed: a fragment with no trailing newline (ESCSUITE-100).',
  });

  const result = rollUpRepo(root, { today: new Date('2026-12-09T23:30:00Z') });

  assert.equal(result.rolled, true);
  assert.equal(result.version, '2.22.0');
  assert.deepEqual(result.consumed, ['ESCSUITE-12.md', 'ESCSUITE-100.md']);
  assert.equal(
    readFileSync(join(root, 'CHANGELOG.md'), 'utf8'),
    `${HEADER}
## Unreleased

## 2.22.0 - 2026-12-09

- Docs: an entry edited in directly (ESCSUITE-10).
- Fixed: another direct entry (ESCSUITE-9).
- CI: a fragment entry (ESCSUITE-12).
- Fixed: a fragment with no trailing newline (ESCSUITE-100).

${RELEASED}`,
  );
  assert.deepEqual(readdirSync(join(root, 'changelog.d')), []);
});

test('rolls fragments alone when Unreleased is empty, and Unreleased lines alone when there are no fragments', () => {
  const empty = `${HEADER}\n## Unreleased\n\n${RELEASED}`;
  const fromFragments = rollUp(empty, [{ name: 'ESCSUITE-5.md', text: '- Fixed: five (ESCSUITE-5).\n' }], {
    version: '3.0.0',
    date: '2027-01-02',
  });
  assert.equal(
    fromFragments.changelog,
    `${HEADER}\n## Unreleased\n\n## 3.0.0 - 2027-01-02\n\n- Fixed: five (ESCSUITE-5).\n\n${RELEASED}`,
  );

  const direct = `${HEADER}\n## Unreleased\n\n- Fixed: direct (ESCSUITE-6).\n`;
  const fromUnreleased = rollUp(direct, [], { version: '3.0.0', date: '2027-01-02' });
  assert.equal(
    fromUnreleased.changelog,
    `${HEADER}\n## Unreleased\n\n## 3.0.0 - 2027-01-02\n\n- Fixed: direct (ESCSUITE-6).\n`,
  );
});

test('nothing to roll changes nothing and adds no empty heading', () => {
  const text = `${HEADER}\n## Unreleased\n\n${RELEASED}`;
  const root = fixture({ ...appVersions('2.22.0', '2.21.1'), 'CHANGELOG.md': text });

  const result = rollUpRepo(root, { today: new Date('2026-12-09T12:00:00Z') });

  assert.equal(result.rolled, false);
  assert.equal(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), text);
});

test('running it a second time is a no-op', () => {
  const root = fixture({
    ...appVersions('2.22.0', '2.22.0'),
    'CHANGELOG.md': `${HEADER}\n## Unreleased\n\n- Fixed: once (ESCSUITE-7).\n\n${RELEASED}`,
    'changelog.d/ESCSUITE-8.md': '- Fixed: eight (ESCSUITE-8).\n',
  });
  const today = new Date('2026-12-09T12:00:00Z');
  rollUpRepo(root, { today });
  const once = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');

  const again = rollUpRepo(root, { today });

  assert.equal(again.rolled, false);
  assert.equal(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), once);
});

test('a version that already has a heading is not rolled into again; entries and fragments wait', () => {
  // A guard: since ESCSUITE-595 every release moves the umbrella version, but
  // a version that has already shipped is never rolled into again.
  const text = `${HEADER}\n## Unreleased\n\n- Fixed: waiting (ESCSUITE-11).\n\n${RELEASED}`;
  const root = fixture({
    ...appVersions('2.21.1', '2.21.1'),
    'CHANGELOG.md': text,
    'changelog.d/ESCSUITE-13.md': '- Fixed: thirteen (ESCSUITE-13).\n',
  });

  const result = rollUpRepo(root, { today: new Date('2026-12-09T12:00:00Z') });

  assert.equal(result.rolled, false);
  assert.match(result.reason, /2\.21\.1/);
  assert.equal(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), text);
  assert.ok(existsSync(join(root, 'changelog.d/ESCSUITE-13.md')));
});

test('a CRLF changelog keeps CRLF, and a fragment saved with a BOM or CRLF loses neither its line nor gains a stray character', () => {
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  const changelog = crlf(`${HEADER}\n## Unreleased\n\n- Fixed: direct (ESCSUITE-20).\n\n${RELEASED}`);
  const result = rollUp(changelog, [{ name: 'ESCSUITE-21.md', text: '﻿- Fixed: bom (ESCSUITE-21).\r\n' }], {
    version: '3.0.0',
    date: '2027-01-02',
  });
  assert.equal(result.rolled, true);
  assert.equal(
    result.changelog,
    crlf(
      `${HEADER}\n## Unreleased\n\n## 3.0.0 - 2027-01-02\n\n- Fixed: direct (ESCSUITE-20).\n- Fixed: bom (ESCSUITE-21).\n\n${RELEASED}`,
    ),
  );
  // ...and the already-released guard still sees a CRLF heading.
  assert.equal(rollUp(result.changelog, [{ name: 'x.md', text: '- y\r\n' }], { version: '2.21.1', date: 'd' }).rolled, false);
});

test('a changelog without an Unreleased heading fails loudly', () => {
  assert.throws(() => rollUp(`${HEADER}\n${RELEASED}`, [], { version: '1.0.0', date: '2027-01-01' }), /## Unreleased/);
});

test('the version is the higher of the ESCAPECRAFT and ESCAPEARTIST versions, as the umbrella release uses', () => {
  assert.equal(umbrellaVersion(fixture(appVersions('2.21.1', '2.22.0'))), '2.22.0');
  assert.equal(umbrellaVersion(fixture(appVersions('2.23.0', '2.22.4'))), '2.23.0');
  assert.equal(umbrellaVersion(fixture(appVersions('2.10.0', '2.9.0'))), '2.10.0');
});

test('the release PR runs the roll-up right after changeset version', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  // The umbrella bump runs first (ESCSUITE-595); the roll-up stays last.
  assert.match(pkg.scripts['changeset:version'], /(?:^|&& )changeset version && node scripts\/changelog-rollup\.mjs$/);
});
