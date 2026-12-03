/**
 * Pins the security headers `vercel.json` sends on every hosted page
 * (ESCSUITE-340). `docs/reference/vercel-deployment.md` explains each one;
 * this test only checks they are present with the values that doc describes.
 *
 * `apps/e2e/scripts/serve-dist.mjs` serves the same `headers` block to the
 * production-layout e2e suite, so these headers are also live under
 * `pnpm test:e2e:production`.
 *
 * The Content-Security-Policy is not in `vercel.json` since ESCSUITE-543: the
 * build computes one per scope from the built pages (`scripts/hosted-csp.mjs`)
 * and writes it to `.vercel/output/config.json`. These tests pin its
 * directives through `hostedCsp`, check that the routes match the pages they
 * serve on a small fixture, and, after `pnpm build:deploy`, on the real build.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { scriptHash } from './offline-csp.mjs';
import {
  buildOutputProblems,
  hostedCsp,
  hostedCspPolicies,
  htmlFiles,
  inlineScriptHashes,
  removeBuildOutput,
  scopeForPath,
  writeBuildOutput,
} from './hosted-csp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const vercelConfig = JSON.parse(readFileSync(join(here, '..', 'vercel.json'), 'utf8'));

/**
 * The hosted policy with an example hash: every directive but the hashes is
 * the same for every scope and every build.
 */
const EXAMPLE_HASH = scriptHash('console.log(1)');
const hostedPolicy = hostedCsp([EXAMPLE_HASH]);

/** The headers of the catch-all `/(.*)` entry, keyed by lower-cased name. */
function siteWideHeaders() {
  const entry = vercelConfig.headers.find((h) => h.source === '/(.*)');
  assert.ok(entry, 'vercel.json has no catch-all /(.*) headers entry');
  return new Map(entry.headers.map(({ key, value }) => [key.toLowerCase(), value]));
}

/** Parses a Permissions-Policy value into feature → allowlist string. */
function parsePermissionsPolicy(value) {
  return new Map(
    value.split(',').map((directive) => {
      const [feature, allowlist] = directive.trim().split('=');
      return [feature, allowlist];
    })
  );
}

test('every page keeps its Content-Security-Policy and X-Frame-Options', () => {
  const headers = siteWideHeaders();
  assert.match(hostedPolicy, /frame-ancestors 'self'/);
  assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN');
});

test('vercel.json sends no Content-Security-Policy of its own; the build sends one per path (ESCSUITE-543)', () => {
  // A second, static policy beside the build's would either be overridden or,
  // enforced alongside it, block the inline scripts the build's policy hashes.
  for (const { source, headers } of vercelConfig.headers) {
    assert.ok(
      !headers.some(({ key }) => key.toLowerCase() === 'content-security-policy'),
      `${source}: vercel.json sets a Content-Security-Policy; it belongs to scripts/hosted-csp.mjs`
    );
  }
  // Every path is in exactly one scope, so it gets exactly one policy.
  for (const path of ['/', '/privacy', '/no-such-page', '/assets/index-abc.js', '/sw.js', '/craft', '/artist',
    '/craft/', '/craft/sw.js', '/craft/?video=x', '/artist/', '/artist/decodeWorker-abc.js', '/CRAFT/', '/craftsmanship']) {
    assert.ok(scopeForPath(path), `${path} is in no Content-Security-Policy scope`);
  }
  assert.equal(scopeForPath('/craft/').name, 'craft');
  assert.equal(scopeForPath('/CRAFT/').name, 'craft', 'Vercel matches routes case-insensitively');
  assert.equal(scopeForPath('/artist/decodeWorker-abc.js').name, 'artist');
  assert.equal(scopeForPath('/craftsmanship').name, 'hub');
  assert.equal(scopeForPath('/craft').name, 'hub', '/craft only redirects to /craft/');
});

/** Parses a Content-Security-Policy value into directive → source list. */
function parseCsp(value) {
  return new Map(
    value
      .split(';')
      .map((directive) => directive.trim())
      .filter(Boolean)
      .map((directive) => {
        const [name, ...sources] = directive.split(/\s+/);
        return [name.toLowerCase(), sources.join(' ')];
      })
  );
}

test("every CSP pins base-uri and form-action to 'self' (ESCSUITE-416)", () => {
  // Neither directive falls back to default-src, so without them an injected
  // <base href> could re-point relative loads and a form could post anywhere.
  for (const policy of [hostedCsp([]), hostedPolicy]) {
    const csp = parseCsp(policy);
    assert.equal(csp.get('base-uri'), "'self'", `${policy}: base-uri should be 'self'`);
    assert.equal(csp.get('form-action'), "'self'", `${policy}: form-action should be 'self'`);
  }
});

test('every page sends X-Content-Type-Options: nosniff', () => {
  assert.equal(siteWideHeaders().get('x-content-type-options'), 'nosniff');
});

test('every page sends Referrer-Policy: same-origin', () => {
  assert.equal(siteWideHeaders().get('referrer-policy'), 'same-origin');
});

test('Permissions-Policy limits camera, microphone and display-capture to the suite itself', () => {
  const value = siteWideHeaders().get('permissions-policy');
  assert.ok(value, 'vercel.json sends no Permissions-Policy');
  const policy = parsePermissionsPolicy(value);
  for (const feature of ['camera', 'microphone', 'display-capture']) {
    assert.equal(policy.get(feature), '(self)', `${feature} should be allowed for self only`);
  }
});

test('Permissions-Policy turns off features the suite never uses', () => {
  const policy = parsePermissionsPolicy(siteWideHeaders().get('permissions-policy') ?? '');
  for (const feature of ['geolocation', 'payment', 'usb', 'browsing-topics']) {
    assert.equal(policy.get(feature), '()', `${feature} should be disabled`);
  }
});

test('the CSP allows no Vercel preview-toolbar host (ESCSUITE-459)', () => {
  // vercel.live and api.vercel.com serve only Vercel's preview toolbar; the
  // hosted site's analytics is same-origin (`/_vercel/insights/`).
  const csp = hostedPolicy;
  for (const host of ['vercel.live', 'api.vercel.com']) {
    assert.ok(!csp.includes(host), `the CSP should not allow ${host}`);
  }
  // Media, workers and scripts built from blob: URLs must keep working.
  const policy = parseCsp(csp);
  assert.equal(policy.get('connect-src'), "'self'");
  assert.equal(policy.get('frame-src'), "'none'");
  assert.equal(policy.get('worker-src'), "'self' blob:");
  assert.equal(policy.get('media-src'), "'self' blob:");
  assert.match(policy.get('script-src') ?? '', /(^| )blob:( |$)/);
});

test('the CSP lets each app load its own service worker and web manifest (ESCSUITE-469)', () => {
  const policy = parseCsp(hostedPolicy);
  // 'self' covers /sw.js, /craft/sw.js and /artist/sw.js; blob: stays for the
  // apps' own blob-URL workers.
  assert.equal(policy.get('worker-src'), "'self' blob:");
  assert.equal(policy.get('manifest-src'), "'self'");
});

test('each app\'s service worker is served no-cache, never as an immutable asset (ESCSUITE-469)', () => {
  for (const source of ['/sw.js', '/craft/sw.js', '/artist/sw.js']) {
    const entries = vercelConfig.headers.filter((h) => h.source === source);
    assert.equal(entries.length, 1, `vercel.json has no headers entry for ${source}`);
    const cacheControl = entries[0].headers.find(({ key }) => key.toLowerCase() === 'cache-control');
    assert.equal(cacheControl?.value, 'no-cache', `${source} should be revalidated on every update check`);
    // No scope wider than the worker's own directory, so no Service-Worker-Allowed.
    assert.ok(
      !entries[0].headers.some(({ key }) => key.toLowerCase() === 'service-worker-allowed'),
      `${source} needs no Service-Worker-Allowed header`
    );
  }
});

test('every page sends Strict-Transport-Security with includeSubDomains, no preload (ESCSUITE-459)', () => {
  assert.equal(
    siteWideHeaders().get('strict-transport-security'),
    'max-age=63072000; includeSubDomains'
  );
});

test("no hosted script-src allows 'unsafe-inline' (ESCSUITE-543)", () => {
  // Hashes, not 'unsafe-inline': an injected inline script does not run.
  const policies = [
    hostedCsp([]),
    hostedPolicy,
    ...vercelConfig.headers.flatMap(({ headers }) =>
      headers.filter(({ key }) => key.toLowerCase() === 'content-security-policy').map(({ value }) => value)
    ),
  ];
  for (const policy of policies) {
    assert.ok(!(parseCsp(policy).get('script-src') ?? '').includes("'unsafe-inline'"), `script-src allows 'unsafe-inline': ${policy}`);
  }
  const scriptSrc = parseCsp(hostedPolicy).get('script-src');
  assert.equal(scriptSrc, `'self' ${EXAMPLE_HASH} blob:`, "script-src is 'self', the scope's hashes and blob:");
  // Every other directive is the one vercel.json sent before ESCSUITE-543.
  assert.equal(
    hostedPolicy.replace(` ${EXAMPLE_HASH}`, " 'unsafe-inline'"),
    "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; frame-src 'none'; " +
      "connect-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; manifest-src 'self'; " +
      "media-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self';"
  );
});

/** A small built site: hub pages, CRAFT and ARTIST, each with its own scripts. */
function fixtureDist() {
  const dir = mkdtempSync(join(tmpdir(), 'escsuite-543-'));
  const page = (path, scripts) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), `<!doctype html><html><head><meta charset="UTF-8" />${scripts}</head><body></body></html>`);
  };
  const ldJson = '<script type="application/ld+json">{"@type":"WebApplication"}</script>';
  const hubRegistration = '<script>register("plan")</script>';
  page('index.html', `${hubRegistration}${ldJson}<script type="module" crossorigin src="/assets/index-abc.js"></script>`);
  page('404.html', `${hubRegistration}<script type="module" crossorigin src="/assets/index-abc.js"></script>`);
  page('privacy/index.html', `${hubRegistration}<script>\r\nwindow.privacyOnly = 1\r\n</script>`);
  page('craft/index.html', `<script>register("craft")</script>${ldJson}<script type="module" crossorigin>craftBundle()</script>`);
  page('artist/index.html', `<script>register("artist")</script><script type="module" crossorigin>artistBundle()</script>`);
  writeFileSync(join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {})');
  return dir;
}

test('each scope hashes exactly its own pages\' executable inline scripts (ESCSUITE-543)', () => {
  const dir = fixtureDist();
  try {
    const byName = Object.fromEntries(hostedCspPolicies(dir).map((p) => [p.name, p]));
    assert.deepEqual(byName.hub.files, ['404.html', 'index.html', 'privacy/index.html']);
    assert.deepEqual(
      byName.hub.hashes,
      [scriptHash('register("plan")'), scriptHash('\nwindow.privacyOnly = 1\n')].sort(),
      'the hub: its registration script once, the CRLF one hashed as the browser parses it'
    );
    assert.deepEqual(byName.craft.hashes, [scriptHash('register("craft")'), scriptHash('craftBundle()')].sort());
    assert.deepEqual(byName.artist.hashes, [scriptHash('register("artist")'), scriptHash('artistBundle()')].sort());
    // A JSON-LD block never runs and a <script src> is covered by 'self'.
    assert.ok(!byName.craft.hashes.includes(scriptHash('{"@type":"WebApplication"}')));
    assert.ok(!byName.hub.policy.includes('craftBundle'));
    for (const { policy } of Object.values(byName)) assert.ok(!policy.includes("'unsafe-inline' blob:"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the build output serves every inline script under a policy with its hash, and catches drift (ESCSUITE-543)', () => {
  const dist = fixtureDist();
  const out = mkdtempSync(join(tmpdir(), 'escsuite-543-out-'));
  try {
    writeBuildOutput(dist, out);
    assert.deepEqual(htmlFiles(join(out, 'static')), htmlFiles(dist), 'static/ is the whole dist/');
    const config = JSON.parse(readFileSync(join(out, 'config.json'), 'utf8'));
    assert.equal(config.version, 3);
    assert.deepEqual(config.routes.map((r) => [r.src, r.continue]), [
      ['^/craft/.*$', true],
      ['^/artist/.*$', true],
      ['^/(?!craft/|artist/).*$', true],
    ]);
    assert.deepEqual(buildOutputProblems(out), []);

    // A page whose inline script changes after the policy was computed (a
    // hashed asset name rewritten inside inline code, say) is caught.
    const craft = join(out, 'static', 'craft', 'index.html');
    writeFileSync(craft, readFileSync(craft, 'utf8').replace('craftBundle()', 'craftBundle(2)'));
    const problems = buildOutputProblems(out);
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], /^\/craft\/index\.html: inline script 'sha256-[^']+' is not in \^\/craft\/\.\*\$'s script-src$/);

    // So is a route that falls back to 'unsafe-inline'.
    const configPath = join(out, 'config.json');
    writeFileSync(configPath, readFileSync(configPath, 'utf8').replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"));
    assert.ok(buildOutputProblems(out).some((p) => p.includes("allows 'unsafe-inline'")));
  } finally {
    rmSync(dist, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("the build output replaces its own files and keeps the Vercel CLI's builds.json (ESCSUITE-543)", () => {
  // `vercel build` empties .vercel/output and writes builds.json there before it
  // runs the build command; `vercel deploy --prebuilt` reads it to refuse a
  // failed build or a preview build sent to production.
  const dist = fixtureDist();
  const out = mkdtempSync(join(tmpdir(), 'escsuite-543-out-'));
  try {
    writeFileSync(join(out, 'builds.json'), '{"target":"preview"}');
    mkdirSync(join(out, 'static', 'stale'), { recursive: true });
    writeFileSync(join(out, 'static', 'stale', 'index.html'), '<script>stale()</script>');
    writeBuildOutput(dist, out);
    assert.equal(readFileSync(join(out, 'builds.json'), 'utf8'), '{"target":"preview"}');
    assert.ok(!existsSync(join(out, 'static', 'stale')), 'a file from an earlier build is not deployed');
    assert.deepEqual(buildOutputProblems(out), []);
    removeBuildOutput(out);
    assert.ok(!existsSync(join(out, 'static')) && !existsSync(join(out, 'config.json')));
    assert.ok(existsSync(join(out, 'builds.json')));
  } finally {
    rmSync(dist, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('the deploy build is the one that writes the hosted CSP (ESCSUITE-543)', () => {
  // vercel.json carries no CSP, so a deploy that skipped build-all.mjs would
  // ship with none at all. Keep Vercel's build command pointed at it.
  const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));
  assert.equal(vercelConfig.buildCommand, 'pnpm run build:deploy');
  assert.equal(pkg.scripts['build:deploy'], 'node scripts/build-all.mjs');
  assert.match(readFileSync(join(here, 'build-all.mjs'), 'utf8'), /writeBuildOutput\(distDir, buildOutputDir\)/);
});

test('a page whose script end the browser would place elsewhere is refused, not hashed wrongly', () => {
  assert.throws(() => inlineScriptHashes('<script>a = "<!--"; b = "<script>"</script>'), /<!--/);
});

const builtOutput = join(here, '..', '.vercel', 'output');
test(
  'the real build: every inline script on every built page has its hash in the policy that serves it (ESCSUITE-543)',
  { skip: existsSync(join(builtOutput, 'config.json')) ? false : 'no .vercel/output: run pnpm build:deploy first' },
  () => {
    assert.deepEqual(buildOutputProblems(builtOutput), []);
    const distDir = join(here, '..', 'dist');
    if (existsSync(distDir)) {
      // The deployed copy is the dist/ the e2e suite tests.
      for (const file of htmlFiles(distDir)) {
        assert.equal(
          readFileSync(join(builtOutput, 'static', file), 'utf8'),
          readFileSync(join(distDir, file), 'utf8'),
          `.vercel/output/static/${file} differs from dist/${file}`
        );
      }
    }
  }
);
