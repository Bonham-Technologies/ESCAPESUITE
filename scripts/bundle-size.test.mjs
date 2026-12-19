/**
 * Tests for scripts/bundle-size.mjs (ESCSUITE-640), the `pnpm size` report.
 *
 * Each test lays out a small fake dist/ in a temporary directory and checks
 * what the script measures, prints and exits with.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import { brotliCompressSync, constants } from 'node:zlib';

import {
  BROTLI_QUALITY,
  brotliSize,
  formatKB,
  measure,
  referencedAssets,
  workerChunks,
} from './bundle-size.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'bundle-size.mjs');

const HUB_HTML =
  '<!doctype html><script type="module" src="/assets/index-abc.js"></script>' +
  '<link rel="stylesheet" href="/assets/index-def.css"><link rel="icon" href="/icon.svg">\n';
const HUB_JS = 'console.log("hub");'.repeat(200);
const HUB_CSS = 'body{color:red}'.repeat(100);
const UNUSED_JS = 'console.log("lazy chunk the first visit never loads");'.repeat(50);
const CRAFT_HTML = '<!doctype html><title>ESCAPECRAFT</title><script>craft()</script>'.repeat(40);
const ARTIST_HTML =
  '<!doctype html><script>new Worker(new URL("decodeWorker-A1b2.js", import.meta.url));' +
  'new Worker(new URL("speechWorker-C3d4.js", import.meta.url));</script>';
const DECODE_JS = 'self.onmessage=()=>{};'.repeat(100);
const SPEECH_JS = 'self.onmessage=(e)=>e;'.repeat(60);

let dist;

function write(file, text) {
  const path = join(dist, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function fullDist() {
  write('index.html', HUB_HTML);
  write('assets/index-abc.js', HUB_JS);
  write('assets/index-def.css', HUB_CSS);
  write('assets/lazy-xyz.js', UNUSED_JS);
  write('craft/index.html', CRAFT_HTML);
  write('artist/index.html', ARTIST_HTML);
  write('artist/decodeWorker-A1b2.js', DECODE_JS);
  write('artist/speechWorker-C3d4.js', SPEECH_JS);
}

const q4 = (text) =>
  brotliCompressSync(Buffer.from(text), { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).length;

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'bundle-size-'));
});

afterEach(() => {
  rmSync(dist, { recursive: true, force: true });
});

test('the method is brotli at quality 4', () => {
  assert.equal(BROTLI_QUALITY, 4);
  assert.equal(brotliSize(Buffer.from(HUB_JS)), q4(HUB_JS));
});

test('the hub row is index.html plus the JS and CSS it references, nothing else', () => {
  fullDist();
  const { rows, missing } = measure(dist);
  assert.deepEqual(missing, []);
  const hub = rows.find((r) => r.name === 'hub');
  assert.deepEqual(hub.files, ['index.html', 'assets/index-abc.js', 'assets/index-def.css']);
  assert.equal(hub.brotli, q4(HUB_HTML) + q4(HUB_JS) + q4(HUB_CSS));
  assert.equal(hub.raw, HUB_HTML.length + HUB_JS.length + HUB_CSS.length);
});

test('CRAFT and ARTIST are their index.html; each ARTIST worker gets its own row', () => {
  fullDist();
  const { rows } = measure(dist);
  assert.deepEqual(
    rows.map((r) => r.name),
    ['hub', 'CRAFT', 'ARTIST', 'ARTIST decodeWorker', 'ARTIST speechWorker'],
  );
  assert.equal(rows.find((r) => r.name === 'CRAFT').brotli, q4(CRAFT_HTML));
  assert.equal(rows.find((r) => r.name === 'ARTIST').brotli, q4(ARTIST_HTML));
  assert.equal(rows.find((r) => r.name === 'ARTIST decodeWorker').brotli, q4(DECODE_JS));
  assert.equal(rows.find((r) => r.name === 'ARTIST speechWorker').brotli, q4(SPEECH_JS));
});

test('referencedAssets and workerChunks read only what the page names', () => {
  assert.deepEqual(referencedAssets(HUB_HTML), ['/assets/index-abc.js', '/assets/index-def.css']);
  assert.deepEqual(workerChunks(ARTIST_HTML), ['decodeWorker-A1b2.js', 'speechWorker-C3d4.js']);
  assert.deepEqual(workerChunks(CRAFT_HTML), []);
});

test('formatKB uses 1 kB = 1000 bytes', () => {
  assert.equal(formatKB(211769), '211.8 kB');
  assert.equal(formatKB(0), '0.0 kB');
});

test('pnpm size prints every row with the stated quality and exits 0', () => {
  fullDist();
  const result = spawnSync(process.execPath, [script, dist], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Brotli \(quality 4\) sizes, 1 kB = 1000 bytes/);
  for (const name of ['hub', 'CRAFT', 'ARTIST', 'ARTIST decodeWorker']) {
    assert.match(result.stdout, new RegExp(`^${name}\\s`, 'm'));
  }
  assert.match(result.stdout, new RegExp(`^CRAFT\\s+${formatKB(q4(CRAFT_HTML)).replace('.', '\\.')}`, 'm'));
});

test('--json prints the rows and the quality', () => {
  fullDist();
  const result = spawnSync(process.execPath, [script, '--json', dist], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.quality, 4);
  assert.equal(report.rows.length, 5);
});

test('a missing entry or referenced file fails with exit 1 and names it', () => {
  fullDist();
  rmSync(join(dist, 'assets/index-def.css'));
  rmSync(join(dist, 'craft/index.html'));
  rmSync(join(dist, 'artist/decodeWorker-A1b2.js'));
  const { missing } = measure(dist);
  assert.deepEqual(missing, ['assets/index-def.css', 'craft/index.html', 'artist/decodeWorker-A1b2.js']);
  const result = spawnSync(process.execPath, [script, dist], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /craft\/index\.html/);
  assert.match(result.stderr, /pnpm build:deploy/);
});

test('an ARTIST page that names no decode worker fails with exit 1', () => {
  fullDist();
  write('artist/index.html', '<!doctype html><script>artist()</script>');
  const { missing } = measure(dist);
  assert.deepEqual(missing, ['artist/decodeWorker-<hash>.js']);
  const result = spawnSync(process.execPath, [script, dist], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /decodeWorker/);
});

test('an empty directory fails with exit 1', () => {
  const result = spawnSync(process.execPath, [script, dist], { encoding: 'utf8' });
  assert.equal(result.status, 1);
});

test('a usage error exits 2', () => {
  const result = spawnSync(process.execPath, [script, '--wat'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
});
