#!/usr/bin/env node
/**
 * Root changelog roll-up (ESCSUITE-542). The Version Packages PR runs it right
 * after `changeset version` (the `changeset:version` script in package.json,
 * which `changesets/action` runs in `.github/workflows/release.yml`).
 *
 *   node scripts/changelog-rollup.mjs
 *
 * It moves every line under `## Unreleased` in the root CHANGELOG.md, then the
 * line of every `changelog.d/*.md` fragment (in ticket-number order), under a
 * new `## <version> - <YYYY-MM-DD>` heading, leaves `## Unreleased` empty and
 * deletes the fragments it consumed. The version is the umbrella release's,
 * the higher of the ESCAPECRAFT and ESCAPEARTIST versions (as
 * `standalone-release.yml` names `v<version>`); the date is today in UTC.
 *
 * It changes nothing when there is nothing to roll, and when that version
 * already has a heading. Since ESCSUITE-595 every release moves the umbrella
 * version (`release-umbrella-bump.mjs` runs before `changeset version`), so
 * the second case is only a guard. Unit tests in
 * `scripts/changelog-rollup.test.mjs`.
 */
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The heading alone, without a CRLF file's `\r` (so the body starts at its line break).
const UNRELEASED = /^## Unreleased[ \t]*(?=\r?$)/m;

/** The non-blank lines of a block of text, without a BOM or trailing whitespace. */
function entryLines(text) {
  return text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line !== '');
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Pure roll-up. `fragments` is `[{ name, text }]` in the order to append.
 * Returns `{ changelog, rolled, consumed, reason? }`.
 */
export function rollUp(changelog, fragments, { version, date }) {
  const match = UNRELEASED.exec(changelog);
  if (!match) throw new Error('CHANGELOG.md has no "## Unreleased" heading to roll up');

  const bodyStart = match.index + match[0].length;
  const next = changelog.slice(bodyStart).search(/^## /m);
  const bodyEnd = next === -1 ? changelog.length : bodyStart + next;

  const lines = [
    ...entryLines(changelog.slice(bodyStart, bodyEnd)),
    ...fragments.flatMap((fragment) => entryLines(fragment.text)),
  ];
  if (lines.length === 0) {
    return { changelog, rolled: false, consumed: [], reason: 'nothing to roll up' };
  }
  if (new RegExp(`^## ${escapeRegExp(version)}([ \\t]|\\r?$)`, 'm').test(changelog)) {
    return {
      changelog,
      rolled: false,
      consumed: [],
      reason: `CHANGELOG.md already has a ${version} heading; the entries wait for the next app release`,
    };
  }

  // Keep a CRLF checkout's line endings (core.autocrlf on Windows).
  const eol = changelog.includes('\r\n') ? '\r\n' : '\n';
  const rest = changelog.slice(bodyEnd);
  const section = `## ${version} - ${date}${eol}${eol}${lines.join(eol)}${eol}`;
  return {
    changelog: `${changelog.slice(0, bodyStart)}${eol}${eol}${section}${rest ? `${eol}${rest}` : ''}`,
    rolled: true,
    consumed: fragments.map((fragment) => fragment.name),
  };
}

/** The umbrella release version: the higher of the ESCAPECRAFT and ESCAPEARTIST versions. */
export function umbrellaVersion(root) {
  const read = (app) => JSON.parse(readFileSync(join(root, 'apps', app, 'package.json'), 'utf8')).version;
  const craft = read('craft');
  const artist = read('artist');
  const parts = (v) => v.split('-')[0].split('.').map(Number);
  const [a, b] = [parts(craft), parts(artist)];
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) >= 0 ? craft : artist;
}

/** The `changelog.d/*.md` fragments, in natural (ticket-number) order. */
export function readFragments(root) {
  const dir = join(root, 'changelog.d');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md') && name.toLowerCase() !== 'readme.md')
    .sort((x, y) => x.localeCompare(y, 'en', { numeric: true }))
    .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
}

/** Rolls up the repository at `root` in place. */
export function rollUpRepo(root, { today = new Date() } = {}) {
  const changelogPath = join(root, 'CHANGELOG.md');
  const version = umbrellaVersion(root);
  const date = today.toISOString().slice(0, 10);
  const result = rollUp(readFileSync(changelogPath, 'utf8'), readFragments(root), { version, date });
  if (result.rolled) {
    writeFileSync(changelogPath, result.changelog);
    for (const name of result.consumed) rmSync(join(root, 'changelog.d', name));
  }
  return { ...result, version, date };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = rollUpRepo(REPO_ROOT);
  console.log(
    result.rolled
      ? `CHANGELOG.md: rolled Unreleased and ${result.consumed.length} fragment(s) under ${result.version} - ${result.date}`
      : `CHANGELOG.md: not rolled (${result.reason})`,
  );
}
