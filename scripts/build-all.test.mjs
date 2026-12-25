/**
 * Unit tests for the postcondition guard in `build-all.mjs` — the combined
 * build script that assembles each app's dist output into the single
 * `dist/` Vercel publishes.
 *
 * `turbo build --filter=<pkg>` exits 0 when a filtered package has no
 * `build` task at all ("0 successful, 0 total"), so a rename or a task moved
 * in `turbo.json` can leave `build-all.mjs` copying nothing for an app while
 * still reporting success. These tests pin the pure filesystem checks that
 * decide whether an app (or the assembled `dist/`) actually produced
 * something to publish, so that decision can be exercised without running a
 * real build.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import {
  BUILT_APPS,
  analyticsFailureMessage,
  buildEnv,
  checkAppDist,
  cleanAppDists,
  isNonEmptyFile,
  notFoundHeadProblems,
  parseBuildArgs,
  verifyDistLayout,
  writeAndCheckServerConfigs,
} from './build-all.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const tmpDirs = [];
function makeTmpDir() {
  const dir = mkdtempSync(join(tmpdir(), 'build-all-test-'));
  tmpDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isNonEmptyFile: false when the file does not exist', () => {
  const dir = makeTmpDir();
  assert.equal(isNonEmptyFile(join(dir, 'index.html')), false);
});

test('isNonEmptyFile: false when the file exists but is empty', () => {
  const dir = makeTmpDir();
  const file = join(dir, 'index.html');
  writeFileSync(file, '');
  assert.equal(isNonEmptyFile(file), false);
});

test('isNonEmptyFile: false when the path is a directory, not a file', () => {
  const dir = makeTmpDir();
  const sub = join(dir, 'index.html');
  mkdirSync(sub);
  assert.equal(isNonEmptyFile(sub), false);
});

test('isNonEmptyFile: true when the file exists and has content', () => {
  const dir = makeTmpDir();
  const file = join(dir, 'index.html');
  writeFileSync(file, '<html></html>');
  assert.equal(isNonEmptyFile(file), true);
});

test('checkAppDist: fails when the app dist directory is missing entirely', () => {
  const dir = makeTmpDir();
  const appDist = join(dir, 'apps', 'craft', 'dist');
  assert.equal(checkAppDist(appDist), false);
});

test('checkAppDist: fails when the dist directory exists but has no index.html', () => {
  const dir = makeTmpDir();
  const appDist = join(dir, 'apps', 'craft', 'dist');
  mkdirSync(appDist, { recursive: true });
  writeFileSync(join(appDist, 'other-file.txt'), 'not the entry point');
  assert.equal(checkAppDist(appDist), false);
});

test('checkAppDist: fails when index.html exists but is empty', () => {
  const dir = makeTmpDir();
  const appDist = join(dir, 'apps', 'craft', 'dist');
  mkdirSync(appDist, { recursive: true });
  writeFileSync(join(appDist, 'index.html'), '');
  assert.equal(checkAppDist(appDist), false);
});

test('checkAppDist: succeeds for a populated app dist', () => {
  const dir = makeTmpDir();
  const appDist = join(dir, 'apps', 'craft', 'dist');
  mkdirSync(appDist, { recursive: true });
  writeFileSync(join(appDist, 'index.html'), '<html>craft</html>');
  assert.equal(checkAppDist(appDist), true);
});

function makeCompleteDist(dir) {
  mkdirSync(join(dir, 'craft'), { recursive: true });
  mkdirSync(join(dir, 'artist'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<html>plan</html>');
  writeFileSync(join(dir, '404.html'), '<html>404</html>');
  writeFileSync(join(dir, 'craft', 'index.html'), '<html>craft</html>');
  writeFileSync(join(dir, 'artist', 'index.html'), '<html>artist</html>');
}

test('verifyDistLayout: empty list when every required output is present and non-empty', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  assert.deepEqual(verifyDistLayout(dir), []);
});

test('verifyDistLayout: reports dist/craft/index.html missing when craft produced no dist', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  rmSync(join(dir, 'craft'), { recursive: true, force: true });
  const missing = verifyDistLayout(dir);
  assert.equal(missing.length, 1);
  assert.equal(missing[0], join(dir, 'craft', 'index.html'));
});

test('verifyDistLayout: reports dist/artist/index.html when it exists but is empty', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  writeFileSync(join(dir, 'artist', 'index.html'), '');
  const missing = verifyDistLayout(dir);
  assert.deepEqual(missing, [join(dir, 'artist', 'index.html')]);
});

test('verifyDistLayout: reports every missing output when the whole dist is empty', () => {
  const dir = makeTmpDir();
  const missing = verifyDistLayout(dir);
  assert.equal(missing.length, 4);
});

// ESCSUITE-458: the hub's routes are rewritten to their own HTML files
// (`privacy/index.html`, ...). One missing from dist/ would make Vercel answer
// that route with the 404 page, so the build must refuse to publish.
const hubRewrites = [
  { source: '/craft/(.*)', destination: '/craft/index.html' },
  { source: '/', destination: '/index.html' },
  { source: '/privacy', destination: '/privacy/index.html' },
];

test('verifyDistLayout: reports a vercel.json rewrite destination missing from dist/', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  assert.deepEqual(verifyDistLayout(dir, hubRewrites), [join(dir, 'privacy', 'index.html')]);
});

test('verifyDistLayout: control — passes when every rewrite destination is present, and checks its assets', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  mkdirSync(join(dir, 'privacy'));
  writeFileSync(join(dir, 'privacy', 'index.html'), '<html>privacy</html>');
  assert.deepEqual(verifyDistLayout(dir, hubRewrites), []);

  writeFileSync(join(dir, 'privacy', 'index.html'), '<script type="module" src="/assets/gone-1.js"></script>');
  assert.deepEqual(verifyDistLayout(dir, hubRewrites), [join(dir, 'assets', 'gone-1.js')]);
});

test('verifyDistLayout: the real vercel.json names only files a full build produces', () => {
  const { rewrites } = JSON.parse(readFileSync(join(here, '..', 'vercel.json'), 'utf8'));
  const destinations = rewrites.map(({ destination }) => destination).sort();
  assert.deepEqual(destinations, [
    '/artist/index.html',
    '/craft/index.html',
    '/docs/captions/index.html',
    '/docs/editing/index.html',
    '/docs/export/index.html',
    '/docs/faq/index.html',
    '/docs/getting-started/index.html',
    '/docs/index.html',
    '/docs/offline/index.html',
    '/docs/privacy/index.html',
    '/docs/recording/index.html',
    '/docs/remove-silences/index.html',
    '/index.html',
    '/limitations/index.html',
    '/privacy/index.html',
    '/terms/index.html',
  ]);
});

/**
 * ESCSUITE-194 follow-up (hunt I verification pass): the four-HTML check
 * above passes for a `dist/` whose HTML survived but whose JS did not — a
 * `turbo build` cache hit restores `outputs: ["dist/**"]` wholesale, but a
 * narrowed glob, a moved task, or a plan build-target change could one day
 * leave `dist/index.html` referencing a `/assets/index-<hash>.js` that was
 * never copied, or `dist/artist/index.html` referencing a
 * `decodeWorker-<hash>.js` chunk that is not beside it. `verifyDistLayout`
 * now also scans each present entry HTML for its own same-origin
 * script/stylesheet/worker references and checks those actually exist —
 * scanning the HTML rather than hard-coding a filename pattern is what keeps
 * this from going stale as the bundler's hashed output names change.
 */
test('verifyDistLayout: reports a hub asset referenced by index.html but missing from dist/assets', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  writeFileSync(
    join(dir, 'index.html'),
    '<html><head><link rel="stylesheet" crossorigin href="/assets/index-ABC123.css"></head>' +
      '<body><script type="module" crossorigin src="/assets/index-ABC123.js"></script></body></html>'
  );
  // Deliberately absent: dist/assets/index-ABC123.js and dist/assets/index-ABC123.css
  const missing = verifyDistLayout(dir);
  assert.ok(missing.includes(join(dir, 'assets', 'index-ABC123.js')));
  assert.ok(missing.includes(join(dir, 'assets', 'index-ABC123.css')));
});

test('verifyDistLayout: control — passes when the referenced hub assets are present', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  writeFileSync(
    join(dir, 'index.html'),
    '<html><head><link rel="stylesheet" crossorigin href="/assets/index-ABC123.css"></head>' +
      '<body><script type="module" crossorigin src="/assets/index-ABC123.js"></script></body></html>'
  );
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'assets', 'index-ABC123.js'), 'console.log(1)');
  writeFileSync(join(dir, 'assets', 'index-ABC123.css'), 'body{}');
  assert.deepEqual(verifyDistLayout(dir), []);
});

test('verifyDistLayout: reports the ARTIST decode worker chunk when artist/index.html references it but it is not on disk', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  writeFileSync(
    join(dir, 'artist', 'index.html'),
    '<html><script>new Worker(new URL(`decodeWorker-XYZ789.js`,import.meta.url))</script></html>'
  );
  // Deliberately absent: dist/artist/decodeWorker-XYZ789.js
  const missing = verifyDistLayout(dir);
  assert.ok(missing.includes(join(dir, 'artist', 'decodeWorker-XYZ789.js')));
});

test('verifyDistLayout: control — passes when the referenced ARTIST decode worker chunk is present', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  writeFileSync(
    join(dir, 'artist', 'index.html'),
    '<html><script>new Worker(new URL(`decodeWorker-XYZ789.js`,import.meta.url))</script></html>'
  );
  writeFileSync(join(dir, 'artist', 'decodeWorker-XYZ789.js'), 'self.onmessage=()=>{}');
  assert.deepEqual(verifyDistLayout(dir), []);
});

test('verifyDistLayout: reports the ARTIST speech worker chunk too, whatever its hash (ESCSUITE-607)', () => {
  const dir = makeTmpDir();
  makeCompleteDist(dir);
  writeFileSync(
    join(dir, 'artist', 'index.html'),
    '<html><script>new Worker(new URL(`decodeWorker-XYZ789.js`,import.meta.url));' +
      'new Worker(new URL(`speechWorker-lGaVR_My.js`,import.meta.url))</script></html>'
  );
  writeFileSync(join(dir, 'artist', 'decodeWorker-XYZ789.js'), 'self.onmessage=()=>{}');
  // Deliberately absent: dist/artist/speechWorker-lGaVR_My.js
  assert.deepEqual(verifyDistLayout(dir), [join(dir, 'artist', 'speechWorker-lGaVR_My.js')]);
  writeFileSync(join(dir, 'artist', 'speechWorker-lGaVR_My.js'), 'self.onmessage=()=>{}');
  assert.deepEqual(verifyDistLayout(dir), []);
});

/**
 * ESCSUITE-489: `dist/404.html` used to be a byte-for-byte copy of the hub's
 * `index.html`, so every dead URL was served the home page's title,
 * description, canonical and og:url, with nothing telling search engines not
 * to index it. The hub's build now writes `404.html` with its own head (the
 * same writer that gives each hub route its head, ESCSUITE-458), and this
 * script refuses to publish a `404.html` that still carries the home page's.
 */
const homeHead =
  '<head><title>ESCAPE Suite — Home</title>' +
  '<meta name="description" content="The home page." />' +
  '<link rel="canonical" href="https://escapesuite.tech/" />' +
  '<meta property="og:url" content="https://escapesuite.tech/" /></head>';
const notFoundHead =
  '<head><title>Page not found — ESCAPE Suite</title>' +
  '<meta name="description" content="This page does not exist." />' +
  '<meta name="robots" content="noindex" /></head>';

test('notFoundHeadProblems: a copy of the home page is not a 404 page', () => {
  assert.deepEqual(notFoundHeadProblems(homeHead, homeHead), [
    'has the home page\'s <title>',
    'has the home page\'s meta description',
    'has no <meta name="robots" content="noindex">',
    'has a rel="canonical" link',
    'has an og:url',
  ]);
});

test('notFoundHeadProblems: control — a not-found head passes', () => {
  assert.deepEqual(notFoundHeadProblems(notFoundHead, homeHead), []);
});

test('notFoundHeadProblems: names each problem on its own', () => {
  assert.deepEqual(notFoundHeadProblems(notFoundHead.replace(' name="robots" content="noindex"', ' name="robots" content="index"'), homeHead), [
    'has no <meta name="robots" content="noindex">',
  ]);
  assert.deepEqual(
    notFoundHeadProblems(notFoundHead.replace('</head>', '<meta property="og:url" content="https://escapesuite.tech/x" /></head>'), homeHead),
    ['has an og:url']
  );
});

test('notFoundHeadProblems: the real hub build writes 404.html with a not-found head', async () => {
  // The writer is the hub's own (apps/plan/src/lib/routeMeta.ts), applied to the
  // hub's index.html exactly as its build does. Node (>=24, package.json's
  // engines) loads the .ts file itself by stripping its types.
  const routeMeta = await import('../apps/plan/src/lib/routeMeta.ts');
  const indexHtml = readFileSync(join(here, '..', 'apps', 'plan', 'index.html'), 'utf8');
  const homeHtml = routeMeta.applyRouteHead(indexHtml, '/');
  assert.equal(routeMeta.NOT_FOUND_HTML_FILE, '404.html');
  assert.deepEqual(notFoundHeadProblems(routeMeta.applyNotFoundHead(indexHtml), homeHtml), []);
  assert.match(routeMeta.applyNotFoundHead(indexHtml), /<title>Page not found — ESCAPE Suite<\/title>/);
});

/**
 * `main()` is only meant to run when this file is executed directly, not when
 * its helpers are imported for testing. The guard used to compare
 * `import.meta.url` (which percent-encodes the path) against `process.argv[1]`
 * (which does not) — so a checkout under a path containing a space (or any
 * other character a URL encodes) made the guard false, and the script printed
 * nothing and exited 0 having built nothing. These two cases run the real
 * file as a subprocess, once from a plain directory and once from a directory
 * whose name contains a space, and assert both reach the first line `main()`
 * prints — `pnpm turbo build` has nothing to build here (no package.json), so
 * both runs fail loudly after that line, which is the point: they ran at all.
 */
function runEntryGuardFrom(dirName, { seed = () => {}, check = () => {} } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'build-all-entry-'));
  seed(join(base, dirName));
  const scripts = join(base, dirName, 'scripts');
  mkdirSync(scripts, { recursive: true });
  cpSync(join(here, 'build-all.mjs'), join(scripts, 'build-all.mjs'));
  // build-all.mjs imports its offline-support step (ESCSUITE-469).
  cpSync(join(here, 'offline.mjs'), join(scripts, 'offline.mjs'));
  // ...and its hosted Content-Security-Policy step (ESCSUITE-543), which
  // hashes with offline-csp.mjs.
  cpSync(join(here, 'hosted-csp.mjs'), join(scripts, 'hosted-csp.mjs'));
  cpSync(join(here, 'offline-csp.mjs'), join(scripts, 'offline-csp.mjs'));
  // hosted-csp.mjs reads a page's how-to video against release-videos.mjs (ESCSUITE-641).
  cpSync(join(here, 'release-videos.mjs'), join(scripts, 'release-videos.mjs'));
  // ...and the intranet build's checks and server configs (ESCSUITE-608).
  for (const file of ['intranet-build.mjs', 'server-headers.mjs', 'server-config-readback.mjs']) {
    cpSync(join(here, file), join(scripts, file));
  }
  // offline.mjs copies the mark's icons, listed in brand-icons.mjs (ESCSUITE-613).
  cpSync(join(here, 'brand-icons.mjs'), join(scripts, 'brand-icons.mjs'));
  try {
    return execFileSync(process.execPath, [join(scripts, 'build-all.mjs')], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    // A real run reaches `pnpm turbo build` and fails (no package.json here),
    // which is the point: it RAN.
    return `${err.stdout ?? ''}${err.stderr ?? ''}`;
  } finally {
    try {
      check(join(base, dirName));
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }
}

test('entry guard: build-all.mjs runs when invoked from a path with no space (control)', () => {
  assert.match(runEntryGuardFrom('plain'), /Building ESCAPE Suite for production/);
});

test('entry guard: build-all.mjs runs when invoked from a path containing a space', () => {
  assert.match(runEntryGuardFrom('with space'), /Building ESCAPE Suite for production/);
});

// ESCSUITE-649: a turbo cache hit restores an app's `dist/**` on top of what is
// already there, so a deploy build's analytics chunk survived into the next
// intranet build in the same checkout. Each app's dist/ is emptied first.
test('cleanAppDists empties each built app\'s dist/ and nothing else', () => {
  const apps = join(makeTmpDir(), 'apps');
  for (const app of BUILT_APPS) {
    mkdirSync(join(apps, app, 'dist', 'assets'), { recursive: true });
    writeFileSync(join(apps, app, 'dist', 'assets', 'stale-analytics.js'), 'va.vercel-scripts.com');
    mkdirSync(join(apps, app, 'src'), { recursive: true });
    writeFileSync(join(apps, app, 'src', 'main.ts'), '');
  }
  mkdirSync(join(apps, 'plan', 'dist-ssr'), { recursive: true });
  writeFileSync(join(apps, 'plan', 'dist-ssr', 'entry.js'), '');
  mkdirSync(join(apps, 'artist', 'dist-headless'), { recursive: true });
  writeFileSync(join(apps, 'artist', 'dist-headless', 'kit.js'), '');

  cleanAppDists(apps);

  for (const app of BUILT_APPS) {
    assert.equal(existsSync(join(apps, app, 'dist')), false, `apps/${app}/dist still there`);
    assert.equal(existsSync(join(apps, app, 'src', 'main.ts')), true, `apps/${app}/src removed`);
  }
  assert.equal(existsSync(join(apps, 'plan', 'dist-ssr', 'entry.js')), true, 'dist-ssr is not a turbo output');
  assert.equal(existsSync(join(apps, 'artist', 'dist-headless', 'kit.js')), true, 'dist-headless is not a turbo output');
});

test('cleanAppDists tolerates apps with no dist/ and a missing apps/ folder', () => {
  const base = makeTmpDir();
  assert.doesNotThrow(() => cleanAppDists(join(base, 'apps')));
  mkdirSync(join(base, 'apps', 'plan'), { recursive: true });
  assert.doesNotThrow(() => cleanAppDists(join(base, 'apps')));
});

test('BUILT_APPS are the three apps the combined build asks turbo for', () => {
  assert.deepEqual([...BUILT_APPS].sort(), ['artist', 'craft', 'plan']);
});

test('entry guard: build-all.mjs empties apps/*/dist before it calls turbo', () => {
  const output = runEntryGuardFrom('cleans', {
    seed: (root) => {
      mkdirSync(join(root, 'apps', 'plan', 'dist', 'assets'), { recursive: true });
      writeFileSync(join(root, 'apps', 'plan', 'dist', 'assets', 'stale.js'), 'from an earlier build');
    },
    check: (root) => {
      assert.equal(existsSync(join(root, 'apps', 'plan', 'dist')), false, 'apps/plan/dist survived into the turbo call');
    },
  });
  assert.match(output, /Building ESCAPE Suite for production/);
});

test('the intranet analytics failure says how to rerun past a stale turbo cache', () => {
  const message = analyticsFailureMessage(['assets/index-abc.js carries the analytics runtime ("sdkn:")']);
  assert.match(message, /the intranet build still carries analytics/);
  assert.match(message, /assets\/index-abc\.js carries the analytics runtime/);
  assert.match(message, /TURBO_FORCE=true/);
});

// ESCSUITE-608: `pnpm build:intranet` is `build-all.mjs --intranet`.
test('parseBuildArgs: no argument is the hosted build, --intranet the intranet one', () => {
  assert.deepEqual(parseBuildArgs([]), { intranet: false });
  assert.deepEqual(parseBuildArgs(['--intranet']), { intranet: true });
});

test('parseBuildArgs: an unknown argument stops the build rather than building the hosted site', () => {
  assert.throws(() => parseBuildArgs(['--intranett']), /unknown argument "--intranett"/);
  assert.throws(() => parseBuildArgs(['intranet']), /unknown argument/);
});

test('buildEnv: the intranet build compiles the apps with VITE_ANALYTICS=off, the hosted one leaves the environment alone', () => {
  const env = { PATH: '/bin', VITE_ANALYTICS: 'on' };
  assert.equal(buildEnv({ intranet: true }, env).VITE_ANALYTICS, 'off');
  assert.equal(buildEnv({ intranet: true }, env).PATH, '/bin');
  assert.equal(buildEnv({ intranet: false }, env), env);
});

test('writeAndCheckServerConfigs: writes dist-server/ and reads it back clean for a site with the real layout', () => {
  const dist = makeTmpDir();
  const out = join(makeTmpDir(), 'dist-server');
  const vercel = JSON.parse(readFileSync(join(here, '..', 'vercel.json'), 'utf8'));
  const files = {
    'index.html': '<script>hub()</script>',
    '404.html': '<script>nf()</script>',
    'craft/index.html': '<script>craft()</script>',
    'artist/index.html': '<script>artist()</script>',
  };
  for (const { destination } of vercel.rewrites) files[destination.slice(1)] ??= '<p>route</p>';
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, file)), { recursive: true });
    writeFileSync(join(dist, file), text);
  }
  assert.deepEqual(writeAndCheckServerConfigs(dist, out, vercel), []);
  // ESCSUITE-729: the same answer where file names ignore case (Windows, macOS). A link stands in
  // for that here: /CRAFT/index.html opens, but is not one of the site's files.
  if (process.platform === 'linux') symlinkSync(join(dist, 'craft'), join(dist, 'CRAFT'));
  assert.deepEqual(writeAndCheckServerConfigs(dist, out, vercel), []);
  for (const file of ['nginx.conf', 'Caddyfile', 'apache.conf']) assert.ok(isNonEmptyFile(join(out, file)), file);
  // A vercel.json the configs cannot express stops the build.
  assert.throws(() => writeAndCheckServerConfigs(dist, out, { ...vercel, cleanUrls: true }), /cleanUrls/);
});
