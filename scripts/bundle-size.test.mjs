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
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import { brotliCompressSync, constants } from 'node:zlib';

import {
  BROTLI_QUALITY,
  LANDING_JS_CEILING,
  brotliSize,
  checkLanding,
  formatKB,
  mainSentences,
  measure,
  referencedAssets,
  squash,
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

/* ---- --check: the hub's landing page (ESCSUITE-673) ---- */

const page = (route, main, description = '') =>
  `<!doctype html><meta name="description" content="${description}">` +
  `<div id="root" data-prerendered="${route}"><header>ESCAPE Suite, by Bonham Technologies, on every page.</header>` +
  `<main id="main">${main}</main><footer>The footer is on every page and is the landing page's too.</footer></div>`;
const DESCRIPTION = 'A page description, which the landing bundle carries for every route it can open.';
const DOC_TEXT = 'It&#x27;s the recorder&#x27;s own guide: press “Start”, pick a window &amp; talk.';
const PAGE_TEXT = {
  '/privacy': '<h1>Privacy</h1><p>Recordings are processed on your device and are never uploaded.</p>',
  '/terms': '<h1>Terms</h1><p>You own everything that you record and edit with this software.</p>',
  '/limitations': '<h1>Limits</h1><p>Firefox has no AAC encoder, so an MP4 file made there is silent.</p>',
  '/docs': `<h1>Docs</h1><p>${DOC_TEXT}</p>`,
};

/** `apps/plan/dist` as the hub's build leaves it: no craft/ or artist/ beside it. */
function hubDist() {
  write('index.html', HUB_HTML.replace('</script>', '</script><link rel="modulepreload" crossorigin href="/assets/shared-ghi.js">'));
  write('assets/index-abc.js', `${HUB_JS}const meta=${JSON.stringify(DESCRIPTION)};`);
  write('assets/shared-ghi.js', UNUSED_JS);
  write('assets/index-def.css', HUB_CSS);
  for (const [route, main] of Object.entries(PAGE_TEXT)) {
    write(`${route.slice(1)}/index.html`, page(route, main, DESCRIPTION));
    write(`assets/${route.slice(1)}-lazy.js`, `export default ${JSON.stringify(main)}`);
  }
}

const runCheck = (...args) => spawnSync(process.execPath, [script, '--check', ...args], { encoding: 'utf8' });

/** Text brotli cannot shrink much, the same on every run. */
function incompressible(length) {
  let seed = 673;
  let text = '';
  while (text.length < length) {
    seed = (seed * 48271) % 2147483647;
    text += seed.toString(36);
  }
  return text.slice(0, length);
}

test('--check passes on the hub build alone, and prints each landing script, the total and the ceiling', () => {
  hubDist();
  const total = q4(`${HUB_JS}const meta=${JSON.stringify(DESCRIPTION)};`) + q4(UNUSED_JS);
  assert.deepEqual(checkLanding(dist), {
    files: [
      { file: 'assets/index-abc.js', brotli: q4(`${HUB_JS}const meta=${JSON.stringify(DESCRIPTION)};`) },
      { file: 'assets/shared-ghi.js', brotli: q4(UNUSED_JS) },
    ],
    total,
    problems: [],
  });
  const result = runCheck(dist);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /assets\/index-abc\.js/);
  assert.match(result.stdout, /assets\/shared-ghi\.js/);
  assert.match(result.stdout, /total \(ceiling 95\.0 kB\)/);
});

test('--check fails when the landing JavaScript is over 95 kB, with the size per file, the total and the ceiling', () => {
  assert.equal(LANDING_JS_CEILING, 95_000);
  hubDist();
  const big = `const x="${incompressible(200_000)}"`;
  write('assets/shared-ghi.js', big);
  const result = runCheck(dist);
  assert.equal(result.status, 1);
  const { total } = checkLanding(dist);
  assert.ok(total > LANDING_JS_CEILING, `${total}`);
  assert.ok(result.stderr.includes(`${formatKB(q4(big))}  assets/shared-ghi.js`), result.stderr);
  assert.match(result.stderr, /assets\/index-abc\.js/);
  assert.ok(result.stderr.includes(`${formatKB(total)}  total (ceiling 95.0 kB)`), result.stderr);
  assert.ok(result.stderr.includes(`${total - 95_000} bytes over its ceiling`), result.stderr);
});

test('--check fails when the landing JavaScript holds a sentence of another page, however it is escaped', () => {
  const forms = {
    '/privacy': 'x("Recordings are processed on your device and are never uploaded.")',
    '/terms': 'x(`You own everything that you\\nrecord and edit with this software.`)',
    '/docs': String.raw`x('<p>It&#39;s the recorder\'s own guide: press \u201cStart\u201d, pick a window &amp; talk.</p>')`,
  };
  for (const [route, code] of Object.entries(forms)) {
    hubDist();
    write('assets/shared-ghi.js', code);
    const { problems } = checkLanding(dist);
    assert.equal(problems.length, 1, `${route}: ${problems}`);
    assert.ok(problems[0].includes(`holds text from ${route},`), problems[0]);
    assert.equal(runCheck(dist).status, 1);
  }
});

test('--check reads sentences from <main> alone, so heads, headers and footers may be in the landing bundle', () => {
  hubDist();
  write(
    'assets/shared-ghi.js',
    `x("${DESCRIPTION}","ESCAPE Suite, by Bonham Technologies, on every page.","The footer is on every page and is the landing page's too.")`,
  );
  assert.deepEqual(checkLanding(dist).problems, []);
  assert.deepEqual(mainSentences(page('/docs', PAGE_TEXT['/docs'], DESCRIPTION)), [DOC_TEXT]);
});

test('--check lets the landing bundle hold a description a page repeats in its text, but not the rest of the text', () => {
  hubDist();
  write('docs/index.html', page('/docs', `<p>${DESCRIPTION}</p>`, DESCRIPTION));
  assert.deepEqual(checkLanding(dist).problems, []);
  write('docs/index.html', page('/docs', `<p>${DOC_TEXT}</p><p>${DESCRIPTION}</p>`, DESCRIPTION));
  write('assets/shared-ghi.js', String.raw`x("${DESCRIPTION}", "It's the recorder's own guide: press “Start”, pick a window & talk.")`);
  assert.equal(checkLanding(dist).problems.length, 1);
});

test('squash reads a sentence the same in HTML and in JavaScript', () => {
  assert.equal(squash('It&#x27;s &amp; “fine”.'), 'itsfine');
  assert.equal(squash(String.raw`It\'s\n & \u201cfine\u201d.`), 'itsfine');
});

test('--check fails rather than pass on a build it cannot check', () => {
  assert.match(runCheck(dist).stderr, /index\.html is missing: build the hub first/);
  assert.equal(runCheck(dist).status, 1);

  hubDist();
  rmSync(join(dist, 'assets/shared-ghi.js'));
  rmSync(join(dist, 'terms'), { recursive: true });
  write('privacy/index.html', page('/privacy', '<h1>Privacy</h1>'));
  assert.deepEqual(checkLanding(dist).problems, [
    'assets/shared-ghi.js is missing, and index.html references it',
    '/terms has no pre-rendered page to compare with',
    'privacy/index.html has no sentence in its <main> to look for',
  ]);

  write('index.html', '<!doctype html><div id="root"></div>');
  assert.ok(checkLanding(dist).problems.includes('index.html references no script'));
});

test('--check takes one directory and no --json', () => {
  assert.equal(runCheck('--json', dist).status, 2);
  assert.equal(runCheck(dist, dist).status, 2);
});

test("ci.yml's build job runs --check on the hub's own build, after the size report", () => {
  const ci = readFileSync(join(here, '../.github/workflows/ci.yml'), 'utf8');
  const build = /^ {2}build:\n([\s\S]*?)(?=^ {2}\S)/m.exec(ci)?.[1] ?? '';
  const steps = build.split(/^ {6}- /m).slice(1);
  const index = steps.findIndex((step) => step.includes('scripts/bundle-size.mjs'));
  assert.notEqual(index, -1, 'the build job runs scripts/bundle-size.mjs');
  assert.match(steps[index], /^ {8}run: node scripts\/bundle-size\.mjs --check apps\/plan\/dist$/m);
  assert.match(steps[index - 1], /^name: Report bundle sizes$/m);
  // A step that may be skipped or may fail quietly would gate nothing.
  assert.doesNotMatch(steps[index], /^ {8}(?:if|continue-on-error):/m);
});
