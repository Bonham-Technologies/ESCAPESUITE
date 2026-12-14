/**
 * Tests for scripts/compare-builds.mjs (ESCSUITE-509): the check that the
 * offline ESCAPECRAFT and ESCAPEARTIST files rebuild byte for byte.
 *
 * Each test lays out one or two fake checkouts in a temporary directory (each
 * app's package.json and its built dist/index.html), then runs the script as
 * CI and docs/VERIFY.md do and checks its exit code and what it prints.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';

import { buildInputs, firstDifference, parseSums } from './compare-builds.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'compare-builds.mjs');

const CRAFT_HTML = '<!doctype html><title>ESCAPECRAFT</title><script>craft()</script>\n';
const ARTIST_HTML = '<!doctype html><title>ESCAPEARTIST</title><script>artist()</script>\n';
const DOCS_HTML = '<!doctype html><title>ESCAPE Suite documentation</title>\n';

let work;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'compare-builds-'));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/**
 * A fake checkout at `work/<name>` with both apps and the offline docs file
 * (ESCSUITE-588) built (unless a build is `null`).
 */
function checkout(
  name,
  { craft = CRAFT_HTML, artist = ARTIST_HTML, docs = DOCS_HTML, craftVersion = '2.21.2', artistVersion = '2.21.3' } = {}
) {
  const root = join(work, name);
  for (const [app, html, version] of [
    ['craft', craft, craftVersion],
    ['artist', artist, artistVersion],
  ]) {
    mkdirSync(join(root, 'apps', app), { recursive: true });
    writeFileSync(join(root, 'apps', app, 'package.json'), JSON.stringify({ name: `@escapesuite/${app}`, version }));
    if (html !== null) {
      mkdirSync(join(root, 'apps', app, 'dist'), { recursive: true });
      writeFileSync(join(root, 'apps', app, 'dist', 'index.html'), html);
    }
  }
  if (docs !== null) {
    mkdirSync(join(root, 'apps', 'plan', 'dist-docs'), { recursive: true });
    writeFileSync(join(root, 'apps', 'plan', 'dist-docs', 'docs.html'), docs);
  }
  return root;
}

/** Writes a SHA256SUMS.txt in coreutils format and returns its path. */
function sums(lines) {
  const path = join(work, 'SHA256SUMS.txt');
  writeFileSync(path, lines.map(([hash, file]) => `${hash}  ${file}\n`).join(''));
  return path;
}

/** Runs the script with a clean build environment unless `env` says otherwise. */
function run(args, env = {}) {
  const clean = { ...process.env };
  for (const key of Object.keys(clean)) {
    if (key === 'NODE_ENV' || key.startsWith('VITE_')) delete clean[key];
  }
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...clean, ...env } });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

// --- Two checkouts -------------------------------------------------------

test('two checkouts with identical builds pass and print each file\'s SHA-256', () => {
  const a = checkout('a');
  const b = checkout('b');
  const { status, out } = run([a, b]);
  assert.equal(status, 0, out);
  assert.match(out, new RegExp(`ESCAPECRAFT.*${sha256(CRAFT_HTML)}`));
  assert.match(out, new RegExp(`ESCAPEARTIST.*${sha256(ARTIST_HTML)}`));
  assert.match(out, new RegExp(`ESCAPESUITE-docs.*${sha256(DOCS_HTML)}`));
  assert.match(out, /identical/i);
});

test('one changed byte fails, names the file and the offset of the first difference', () => {
  const a = checkout('a');
  const changed = ARTIST_HTML.replace('artist()', 'artisT()');
  const b = checkout('b', { artist: changed });
  const { status, out } = run([a, b]);
  assert.equal(status, 1, out);
  assert.match(out, /ESCAPEARTIST/);
  assert.match(out, new RegExp(`offset ${ARTIST_HTML.indexOf('artist()') + 5}\\b`));
  // ESCAPECRAFT still matches, and the report says so.
  assert.match(out, /ESCAPECRAFT[^\n]*identical/i);
});

test('a build that is a prefix of the other fails at the shorter file\'s end', () => {
  const a = checkout('a');
  const b = checkout('b', { craft: CRAFT_HTML.slice(0, 20) });
  const { status, out } = run([a, b]);
  assert.equal(status, 1, out);
  assert.match(out, /ESCAPECRAFT/);
  assert.match(out, /offset 20\b/);
});

test('a checkout with no build fails and says to run pnpm build:standalone', () => {
  const a = checkout('a');
  const b = checkout('b', { artist: null });
  const { status, out } = run([a, b]);
  assert.equal(status, 1, out);
  assert.match(out, /apps\/artist\/dist\/index\.html/);
  assert.match(out, /pnpm build:standalone/);
});

test('no arguments is a usage error', () => {
  const { status, out } = run([]);
  assert.equal(status, 2, out);
  assert.match(out, /usage/i);
});

// --- Against a release's SHA256SUMS.txt ---------------------------------

test('--sums passes when both builds match the versioned names in SHA256SUMS.txt', () => {
  const root = checkout('rebuild');
  const file = sums([
    [sha256(ARTIST_HTML), 'ESCAPEARTIST-2.21.3.html'],
    [sha256(ARTIST_HTML), 'ESCAPEARTIST-latest.html'],
    [sha256(CRAFT_HTML), 'ESCAPECRAFT-2.21.2.html'],
    [sha256(CRAFT_HTML), 'ESCAPECRAFT-latest.html'],
    [sha256(DOCS_HTML), 'ESCAPESUITE-docs-2.21.3.html'],
    [sha256(DOCS_HTML), 'ESCAPESUITE-docs-latest.html'],
    ['0'.repeat(64), 'escapesuite-headless-artist-2.21.3.tgz'],
  ]);
  const { status, out } = run(['--sums', file, root]);
  assert.equal(status, 0, out);
  assert.match(out, /ESCAPECRAFT-2\.21\.2\.html/);
  assert.match(out, /ESCAPEARTIST-2\.21\.3\.html/);
  // The kit tarball is out of scope and never compared.
  assert.doesNotMatch(out, /headless-artist-2\.21\.3\.tgz: /);
});

test('--sums fails on a mismatch, names the file and lists build inputs that are set', () => {
  const root = checkout('rebuild');
  writeFileSync(join(root, 'apps', 'craft', '.env.local'), 'VITE_EDITOR_URL=https://example.org/\n');
  const file = sums([
    [sha256(ARTIST_HTML), 'ESCAPEARTIST-2.21.3.html'],
    [sha256('something else'), 'ESCAPECRAFT-2.21.2.html'],
  ]);
  const { status, out } = run(['--sums', file, root], { NODE_ENV: 'development' });
  assert.equal(status, 1, out);
  assert.match(out, /ESCAPECRAFT-2\.21\.2\.html[^\n]*differ/i);
  assert.match(out, /ESCAPEARTIST-2\.21\.3\.html[^\n]*match/i);
  assert.match(out, /NODE_ENV=development/);
  assert.match(out, /apps\/craft\/\.env\.local/);
});

test('--sums fails when SHA256SUMS.txt has no entry for a build', () => {
  const root = checkout('rebuild');
  const file = sums([[sha256(CRAFT_HTML), 'ESCAPECRAFT-2.21.2.html']]);
  const { status, out } = run(['--sums', file, root]);
  assert.equal(status, 1, out);
  assert.match(out, /ESCAPEARTIST-2\.21\.3\.html/);
  assert.match(out, /not listed/i);
});

test('--sums fails when a -latest.html alias is listed with other bytes', () => {
  const root = checkout('rebuild');
  const file = sums([
    [sha256(ARTIST_HTML), 'ESCAPEARTIST-2.21.3.html'],
    [sha256('older build'), 'ESCAPEARTIST-latest.html'],
    [sha256(CRAFT_HTML), 'ESCAPECRAFT-2.21.2.html'],
  ]);
  const { status, out } = run(['--sums', file, root]);
  assert.equal(status, 1, out);
  assert.match(out, /ESCAPEARTIST-latest\.html[^\n]*differ/i);
});

test('--sums rejects a malformed SHA256SUMS.txt', () => {
  const root = checkout('rebuild');
  const file = join(work, 'SHA256SUMS.txt');
  writeFileSync(file, 'not a checksum line\n');
  const { status, out } = run(['--sums', file, root]);
  assert.equal(status, 2, out);
  assert.match(out, /malformed/i);
});

// --- Helpers -------------------------------------------------------------

test('parseSums reads coreutils lines, binary-mode markers included', () => {
  const hash = 'a'.repeat(64);
  const parsed = parseSums(`${hash}  ESCAPECRAFT-1.0.0.html\n${'b'.repeat(64)} *ESCAPEARTIST-1.0.0.html\n\n`);
  assert.equal(parsed.get('ESCAPECRAFT-1.0.0.html'), hash);
  assert.equal(parsed.get('ESCAPEARTIST-1.0.0.html'), 'b'.repeat(64));
  assert.throws(() => parseSums('xyz  file\n'), /malformed/i);
});

test('firstDifference finds the first differing byte, or null for equal buffers', () => {
  assert.equal(firstDifference(Buffer.from('abc'), Buffer.from('abc')), null);
  assert.equal(firstDifference(Buffer.from('abc'), Buffer.from('abd')).offset, 2);
  assert.equal(firstDifference(Buffer.from('ab'), Buffer.from('abc')).offset, 2);
});

test('buildInputs names what changes the bytes: NODE_ENV, VITE_ variables and .env files', () => {
  const root = checkout('rebuild');
  writeFileSync(join(root, 'apps', 'artist', '.env.production'), 'VITE_EDITOR_URL=/x/\n');
  writeFileSync(join(root, 'apps', 'artist', '.env.example'), '# documentation only\n');
  const found = buildInputs({ NODE_ENV: 'development', VITE_EDITOR_URL: '/x/', VITE_BUILD_MODE: 'saas', PATH: '/bin' }, root);
  assert.ok(found.includes('NODE_ENV=development'), found.join('\n'));
  assert.ok(found.includes('VITE_EDITOR_URL=/x/'), found.join('\n'));
  assert.ok(found.some((line) => line.includes('apps/artist/.env.production')), found.join('\n'));
  // build:standalone sets VITE_BUILD_MODE itself; .env.example is never loaded.
  assert.ok(!found.some((line) => line.startsWith('VITE_BUILD_MODE')), found.join('\n'));
  assert.ok(!found.some((line) => line.includes('.env.example')), found.join('\n'));
  // NODE_ENV=production is what the build uses anyway.
  assert.deepEqual(buildInputs({ NODE_ENV: 'production' }, checkout('clean')), []);
});
