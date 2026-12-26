/**
 * Unit tests for `serve-dist.mjs`'s pure header-selection helpers.
 *
 * ESCSUITE-121 part 1 fixed the hosted CSP (`media-src 'self' blob:`) after it
 * shipped broken to production with the whole e2e suite green — because the
 * production-layout suite's server sent none of `vercel.json`'s `headers`
 * block at all. Part 2 (this file plus `serve-dist.mjs` and
 * `tests/production/csp-media.spec.ts`) closes that gap: the server now reads
 * `vercel.json` and sends whatever it declares, and these tests pin the two
 * pieces that decide *what* gets sent — the `source` pattern matcher, and the
 * per-path header selection built on it.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm --filter @escapesuite/e2e run test:scripts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  assertVercelSettingsSupported,
  createServer,
  headersFor,
  hostedCspFor,
  matchesSource,
  resolveFile,
  resolveRequestPath,
  throwawayCertificate,
} from './serve-dist.mjs'
import * as serveDist from './serve-dist.mjs'
import realVercelConfig from '../../../vercel.json' with { type: 'json' }

test('matchesSource anchors the pattern at both ends', () => {
  assert.equal(matchesSource('/(.*)', '/anything/at/all'), true)
  assert.equal(matchesSource('/(.*)', '/'), true)
  assert.equal(matchesSource('/craft/(.*)', '/craft/index.html'), true)
  assert.equal(matchesSource('/craft/(.*)', '/artist/index.html'), false)
  // Anchored at the end too: a pattern that matches only a PREFIX of the path
  // must not match the whole thing, or every header would apply everywhere.
  assert.equal(matchesSource('/craft', '/craft/index.html'), false)
  // A negative lookahead (the shape the hub's old catch-all used before
  // ESCSUITE-455): everything except the named prefixes.
  assert.equal(
    matchesSource('/((?!craft|artist|assets|favicon).*)', '/legal/privacy'),
    true
  )
  assert.equal(matchesSource('/((?!craft|artist|assets|favicon).*)', '/craft/x'), false)
})

test('headersFor concatenates every matching entry, in declaration order', () => {
  const config = {
    headers: [
      { source: '/(.*)', headers: [{ key: 'X-One', value: 'a' }] },
      { source: '/craft/(.*)', headers: [{ key: 'X-Two', value: 'b' }] },
      { source: '/artist/(.*)', headers: [{ key: 'X-Three', value: 'c' }] },
    ],
  }
  assert.deepEqual(headersFor('/craft/index.html', config), [
    { key: 'X-One', value: 'a' },
    { key: 'X-Two', value: 'b' },
  ])
})

test('headersFor returns nothing when no entry matches the path', () => {
  const config = { headers: [{ source: '/craft/(.*)', headers: [{ key: 'X', value: 'y' }] }] }
  assert.deepEqual(headersFor('/artist/index.html', config), [])
})

test('headersFor tolerates a config with no headers array', () => {
  assert.deepEqual(headersFor('/anything', {}), [])
})

test('headersFor, called with no config, reads the real vercel.json — the server and this test cannot drift apart', () => {
  const headers = headersFor('/artist/')
  // The Content-Security-Policy comes from the build since ESCSUITE-543
  // (`hostedCspFor`, below), not from vercel.json.
  assert.equal(headers.find((header) => header.key === 'Content-Security-Policy'), undefined)
  const empty = mkdtempSync(join(tmpdir(), 'serve-dist-543-'))
  const csp = { value: hostedCspFor('/artist/', empty) }
  rmSync(empty, { recursive: true })
  // The ESCSUITE-121 hotfix this whole ticket exists to keep exercised — read
  // out of the policy the server sends rather than retyped here, so an edit to
  // the policy can never silently stop being covered by this assertion.
  assert.match(csp.value, /media-src 'self' blob:/)
  // ESCSUITE-299: ESCAPECRAFT loads its AudioWorklet module from a blob: URL,
  // and a worklet module is fetched under script-src — without this the hosted
  // recorder silently falls back to the ScriptProcessorNode.
  assert.match(csp.value, /script-src [^;]*blob:/)

  const frameOptions = headers.find((header) => header.key === 'X-Frame-Options')
  assert.ok(frameOptions, 'vercel.json should also declare X-Frame-Options')

  // And the whole thing is literally vercel.json's own arrays for every
  // pattern that matches the path, in order — proof this reads the file rather
  // than a copy of it. For ARTIST's page that is its Connection-Allowlist
  // (ESCSUITE-512) and then the site-wide headers.
  assert.deepEqual(headers, [
    ...realVercelConfig.headers.find((entry) => entry.source === '/artist/(.*)').headers,
    ...realVercelConfig.headers.find((entry) => entry.source === '/(.*)').headers,
  ])
  assert.deepEqual(
    headers.filter((header) => header.key === 'Connection-Allowlist').map((header) => header.value),
    ['(response-origin)']
  )
  // The hub sends none: it links out, which the allowlist would block.
  assert.deepEqual(headersFor('/limitations'), realVercelConfig.headers.find((entry) => entry.source === '/(.*)').headers)
})

// ESCSUITE-240: the hub's content-hashed /assets/* chunks are immutable, so
// they carry a year-long cache header, and nothing else does.
test('headersFor gives /assets/* an immutable Cache-Control and no page or chunk one', () => {
  const cacheControl = (path) =>
    headersFor(path).filter((header) => header.key === 'Cache-Control')
  assert.deepEqual(cacheControl('/assets/index-Ch5NE3Oq.js'), [
    { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
  ])
  assert.deepEqual(cacheControl('/'), [])
  assert.deepEqual(cacheControl('/artist/decodeWorker-abc.js'), [])
  assert.deepEqual(cacheControl('/craft/'), [])
})

// ESCSUITE-469: each app's service worker is revalidated on every update check
// (no-cache), never given the immutable header, so a new deploy reaches it.
test('headersFor gives each app\'s sw.js no-cache, and serves a manifest as a manifest', async () => {
  for (const path of ['/sw.js', '/craft/sw.js', '/artist/sw.js']) {
    assert.deepEqual(
      headersFor(path).filter((header) => header.key === 'Cache-Control'),
      [{ key: 'Cache-Control', value: 'no-cache' }],
      path
    )
  }
  const dir = mkdtempSync(join(tmpdir(), 'serve-dist-469-'))
  mkdirSync(join(dir, 'craft'))
  writeFileSync(join(dir, 'craft', 'sw.js'), '/* worker */')
  writeFileSync(join(dir, 'craft', 'manifest.webmanifest'), '{}')
  const server = createServer(dir)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  try {
    const base = `http://127.0.0.1:${server.address().port}`
    const worker = await fetch(`${base}/craft/sw.js`)
    assert.equal(worker.headers.get('cache-control'), 'no-cache')
    assert.match(worker.headers.get('content-type'), /^text\/javascript/)
    const manifest = await fetch(`${base}/craft/manifest.webmanifest`)
    assert.match(manifest.headers.get('content-type'), /^application\/manifest\+json/)
  } finally {
    await new Promise((done) => server.close(done))
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a served /assets file keeps vercel.json\'s Cache-Control; other files stay no-store (ESCSUITE-240)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'serve-dist-240-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'assets', 'index-abc.js'), 'export {}')
  writeFileSync(join(dir, 'index.html'), '<!doctype html>')
  const server = createServer(dir)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  try {
    const base = `http://127.0.0.1:${server.address().port}`
    const asset = await fetch(`${base}/assets/index-abc.js`)
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
    const hub = await fetch(`${base}/`)
    assert.equal(hub.headers.get('cache-control'), 'no-store')
  } finally {
    await new Promise((done) => server.close(done))
    rmSync(dir, { recursive: true, force: true })
  }
})

// ESCSUITE-240: /favicon.ico used to be answered with the hub page (200
// text/html) because the catch-all excluded only `favicon` the segment.
// ESCSUITE-455 removed the catch-all: neither is a hub route, so both miss.
test('/favicon.ico is not rewritten to the hub and is a miss when absent', () => {
  const rewrites = realVercelConfig.rewrites ?? []
  const fileExists = (path) => new Set(['/index.html']).has(path)
  assert.equal(resolveRequestPath('/favicon.ico', rewrites, fileExists), null)
  assert.equal(resolveRequestPath('/favicon', rewrites, fileExists), null)
})

// ESCSUITE-140: `/_vercel/*` (the @vercel/analytics beacon endpoint,
// `/_vercel/insights/script.js` in practice) has no local build output. Before
// this fix it fell through vercel.json's SPA catch-all to dist/index.html,
// which the browser then failed to parse as JS on every ESCAPEARTIST page
// load under this local server ("Unexpected token '<'"). It must 404 instead,
// the same way an unmatched /assets or /favicon path already does.
test('resolveFile 404s a /_vercel path instead of falling through to the SPA', () => {
  assert.equal(resolveFile('/_vercel/insights/script.js'), null)
  assert.equal(resolveFile('/_vercel/speed-insights/script.js'), null)
  // The bare prefix with nothing after it, and no trailing slash either.
  assert.equal(resolveFile('/_vercel'), null)
})

/**
 * Builds a minimal real `dist/` layout: the hub's `index.html` and its
 * `404.html` (the same bytes here; the real build gives it the not-found
 * head, ESCSUITE-489 — either way the "SPA fallback body" a miss is supposed
 * to come back with), ESCAPECRAFT's and ESCAPEARTIST's own `index.html`, and two
 * ordinary root-level static files (one with an extension, one without —
 * `robots.txt` and a `CNAME`-shaped file) to stand in for ESCAPEPLAN's own
 * build output, plus the hub routes' own copies of its page
 * (`privacy/index.html`, ...). Callers must remove the returned directory when done.
 */
function buildTempDist() {
  const dir = mkdtempSync(join(tmpdir(), 'serve-dist-test-'))
  const hubHtml = '<html><body>HUB SPA SHELL</body></html>'
  writeFileSync(join(dir, 'index.html'), hubHtml)
  writeFileSync(join(dir, '404.html'), hubHtml)
  writeFileSync(join(dir, 'robots.txt'), 'User-agent: *\n')
  writeFileSync(join(dir, 'CNAME'), 'escapesuite.io\n')
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)')
  mkdirSync(join(dir, 'craft'))
  writeFileSync(join(dir, 'craft', 'index.html'), '<html><body>CRAFT</body></html>')
  mkdirSync(join(dir, 'artist'))
  writeFileSync(join(dir, 'artist', 'index.html'), '<html><body>ARTIST</body></html>')
  // ESCSUITE-458: each hub route has its own copy of the hub's page.
  for (const page of ['privacy', 'terms', 'limitations']) {
    mkdirSync(join(dir, page))
    writeFileSync(join(dir, page, 'index.html'), `<html><body>HUB SPA SHELL (${page})</body></html>`)
  }
  return { dir, hubHtml }
}

// ESCSUITE-196: before this fix, `resolveFile`'s craft/artist checks were
// SEGMENT tests (`startsWith('/craft/')`) while `vercel.json`'s catch-all
// was a PREFIX test (`/((?!craft|artist|assets|favicon).*)`, no segment
// boundary) — so the two disagreed on any path that merely *starts with*
// one of those words without actually being under that directory.
//
// What this test actually guards: `resolveFile`/`resolveRequestPath`'s OWN
// logic agreeing with whatever `vercel.json` currently says — for every
// path below, the answer `resolveFile` gives must equal the answer computed
// independently, straight from `realVercelConfig.rewrites`, through the
// same `matchesSource` the production matcher uses. Edit `resolveFile`'s
// own logic without updating it to match `vercel.json` (or vice versa in
// spirit, though there's no second hand-coded table left to edit) and this
// goes red.
//
// What it CANNOT guard: `vercel.json`'s *content* regressing to the old
// prefix-test shape. Both sides of this comparison read the SAME live
// `vercel.json` at test time, so they move together — reverting the
// catch-all `source` to the pre-fix pattern and rerunning this exact test
// leaves it green (verified: that's precisely the gap review round 1 found).
// The hardcoded-expectation test directly below this one is the regression
// pin for `vercel.json`'s own content; it does not read the file's rewrites
// at all, so it alone would catch that regression.
test('resolveFile agrees with vercel.json\'s own rewrite table for every path (drift guard)', () => {
  const { dir } = buildTempDist()
  try {
    const fileExists = (requestPath) => {
      try {
        return statSync(join(dir, requestPath)).isFile()
      } catch {
        return false
      }
    }

    // Computed directly from vercel.json's real `rewrites`, independently of
    // resolveFile's own implementation.
    const expectedPath = (requestPath) => {
      if (fileExists(requestPath)) return requestPath
      for (const { source, destination } of realVercelConfig.rewrites ?? []) {
        if (matchesSource(source, requestPath)) {
          return fileExists(destination) ? destination : null
        }
      }
      return null
    }

    const paths = [
      '/',
      '/privacy',
      '/about',
      '/craft',
      '/craft/',
      '/craft/x',
      '/artist/',
      '/craftsmanship',
      '/artistry',
      '/artist-guide',
      '/assets-x',
      '/assets/app.js', // exists
      '/robots.txt', // exists
      '/CNAME', // exists, no extension
      '/no-such',
      '/assets/does-not-exist.js', // a genuine miss: segment-excluded AND absent
    ]

    const mismatches = []
    for (const requestPath of paths) {
      const want = expectedPath(requestPath)
      const wantFile = want ? join(dir, want) : null
      const got = resolveFile(requestPath, dir)
      if (got !== wantFile) {
        mismatches.push(`${requestPath}: resolveFile=${got} vercel.json=${wantFile}`)
      }
    }
    assert.deepEqual(mismatches, [])

    // And a path in that table that is a genuine miss really is one — claimed
    // by no rewrite and not on disk — so the drift guard above isn't
    // vacuously true for it.
    assert.equal(resolveFile('/assets/does-not-exist.js', dir), null)
    assert.equal(expectedPath('/assets/does-not-exist.js'), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ESCSUITE-196 review round 1, finding 1: a HARDCODED regression pin for
// vercel.json's own content, not derived from reading the file at test
// time. Defect #1's own write-up (hunter I-3) makes one concrete claim:
// `/craftsmanship`, `/artistry`, `/artist-guide` and `/crafting-tips` — none
// of them actually under /craft, /artist, /assets or /favicon, all of them
// merely sharing a word-prefix with one — must reach the hub SPA, not 404.
// Before the segment-anchor fix, vercel.json's old prefix-test pattern
// (`/((?!craft|artist|assets|favicon).*)`) excluded every one of these from
// the catch-all, and they 404'd on the real deployment. If vercel.json's
// catch-all ever regresses to that shape, this test — unlike the drift
// guard above, which reads vercel.json on both sides and would move with
// it — keeps expecting the FIXED answer and goes red.
//
// ESCSUITE-455 changed the answer for these look-alikes: the hub's catch-all is
// gone, so a path that is not a hub route is a 404 (it is not a page that
// exists). What still holds from ESCSUITE-196 is the segment boundary: none of
// them reaches CRAFT or ARTIST.
test('resolveFile sends a path that only shares a word-prefix with craft/artist/assets/favicon to neither app (regression pin for the pre-fix prefix-test bug)', () => {
  const { dir } = buildTempDist()
  try {
    const craft = join(dir, 'craft', 'index.html')
    const artist = join(dir, 'artist', 'index.html')

    assert.equal(resolveFile('/craftsmanship', dir), null)
    assert.equal(resolveFile('/artistry', dir), null)
    assert.equal(resolveFile('/artist-guide', dir), null)
    assert.equal(resolveFile('/crafting-tips', dir), null)
    assert.equal(resolveFile('/assets-licence', dir), null)

    // Real app paths still reach their own app, not the hub.
    assert.equal(resolveFile('/craft/x', dir), craft)
    assert.equal(resolveFile('/artist/', dir), artist)

    // A path genuinely under /assets/ that isn't on disk is a real miss,
    // not the hub.
    assert.equal(resolveFile('/assets/does-not-exist.js', dir), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('resolveRequestPath: a path no rewrite claims and absent from disk is a miss', () => {
  const rewrites = realVercelConfig.rewrites ?? []
  const fileExists = (path) =>
    new Set(['/index.html', '/privacy/index.html', '/craft/index.html', '/artist/index.html']).has(path)
  assert.equal(resolveRequestPath('/assets/does-not-exist.js', rewrites, fileExists), null)
  // /favicon.ico (ESCSUITE-240): absent from disk, a real miss.
  assert.equal(resolveRequestPath('/favicon.ico', rewrites, fileExists), null)
  assert.equal(resolveRequestPath('/favicon/does-not-exist.ico', rewrites, fileExists), null)
  // ESCSUITE-455: a hub-shaped path that is not a hub route is a miss too.
  assert.equal(resolveRequestPath('/about', rewrites, fileExists), null)
  // A real hub route still resolves to the hub SPA, in its own copy (ESCSUITE-458).
  assert.equal(resolveRequestPath('/privacy', rewrites, fileExists), '/privacy/index.html')
})

// ESCSUITE-455: vercel.json's last rewrite used to send every path outside
// craft, artist and assets to the hub's index.html, so a made-up URL answered
// 200 with the home page (a "soft 404"). A HARDCODED pin, not derived from
// vercel.json: the hub's own routes and everything under /craft/ and /artist/
// still resolve; a made-up path is a miss, which the server answers with
// dist/404.html and status 404.
test('resolveFile: the hub routes and the app fallbacks resolve, a made-up path is a miss (ESCSUITE-455)', () => {
  const { dir } = buildTempDist()
  try {
    const hub = join(dir, 'index.html')
    const craft = join(dir, 'craft', 'index.html')
    const artist = join(dir, 'artist', 'index.html')

    assert.equal(resolveFile('/', dir), hub)
    // ESCSUITE-458: each other hub route has its own copy of the hub's page.
    for (const path of ['/privacy', '/terms', '/limitations']) {
      assert.equal(resolveFile(path, dir), join(dir, path, 'index.html'), path)
    }
    for (const path of ['/craft/', '/craft/x', '/craft/deep/link']) {
      assert.equal(resolveFile(path, dir), craft, path)
    }
    for (const path of ['/artist/', '/artist/x', '/artist/deep/link']) {
      assert.equal(resolveFile(path, dir), artist, path)
    }
    for (const path of ['/no-such-page-xyz', '/about', '/privacy/extra', '/terms-of-use', '/a/b/c']) {
      assert.equal(resolveFile(path, dir), null, path)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('assertVercelSettingsSupported throws if cleanUrls or trailingSlash is ever set, and passes today\'s config through', () => {
  assert.throws(() => assertVercelSettingsSupported({ cleanUrls: true }), /cleanUrls/)
  assert.throws(() => assertVercelSettingsSupported({ trailingSlash: false }), /trailingSlash/)
  assert.throws(() => assertVercelSettingsSupported({ trailingSlash: true }), /trailingSlash/)
  assert.doesNotThrow(() => assertVercelSettingsSupported({}))
  // The real file, today: neither setting is present.
  assert.doesNotThrow(() => assertVercelSettingsSupported(realVercelConfig))
})

// HTTP-level: proves the behaviour through a real server and real response,
// not just the pure resolver — a genuine miss comes back 404 with the SPA
// fallback body (dist/404.html, the hub's own page; this fixture's copy has
// the same bytes as its index.html), and an ordinary hub route comes
// back 200 with its own copy of the hub's page (ESCSUITE-458).
test('HTTP: a genuine miss serves 404.html with status 404; a hub route serves index.html with 200', async () => {
  const { dir, hubHtml } = buildTempDist()
  const server = createServer(dir)
  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen)
      server.listen(0, '127.0.0.1', resolveListen)
    })
    const { port } = server.address()

    const missResponse = await fetch(`http://127.0.0.1:${port}/assets/does-not-exist.js`)
    assert.equal(missResponse.status, 404)
    assert.equal(await missResponse.text(), hubHtml)

    const hitResponse = await fetch(`http://127.0.0.1:${port}/privacy`)
    assert.equal(hitResponse.status, 200)
    assert.equal(await hitResponse.text(), '<html><body>HUB SPA SHELL (privacy)</body></html>')

    // ESCSUITE-455: a made-up hub-shaped path is a real 404 now, not the hub with 200.
    const madeUp = await fetch(`http://127.0.0.1:${port}/no-such-page-xyz`)
    assert.equal(madeUp.status, 404)
    assert.equal(await madeUp.text(), hubHtml)
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ESCSUITE-196 review round 1, finding 2: the plain-text 404 fallback is
// only reached when `dist/404.html` ITSELF is absent (in practice,
// `scripts/build-all.mjs` refuses to publish a `dist/` missing it — see
// root CLAUDE.md's `verifyDistLayout` — but the branch exists and was
// untested).
test('HTTP: falls back to plain text 404 when dist/404.html is itself missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'serve-dist-test-'))
  writeFileSync(join(dir, 'index.html'), '<html><body>HUB</body></html>')
  // Deliberately no 404.html written.
  const server = createServer(dir)
  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen)
      server.listen(0, '127.0.0.1', resolveListen)
    })
    const { port } = server.address()

    const response = await fetch(`http://127.0.0.1:${port}/assets/does-not-exist.js`)
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8')
    assert.equal(await response.text(), 'Not found')
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ESCSUITE-234: `/artist` and `/craft` used to be REWRITTEN to their index.html,
// so the document URL stayed slashless and a relative URL (the hosted worker
// chunk) resolved against the site root. They are redirected now, and this
// server derives that from `vercel.json`'s `redirects` array the way it derives
// rewrites. `redirectFor` is looked up through the namespace so a missing export
// fails these cases rather than the whole file.
const REDIRECT_CASES = [
  ['/craft', '/craft/'],
  ['/artist', '/artist/'],
  ['/craft/foo/', '/craft/'],
  ['/artist/foo/', '/artist/'],
  ['/artist/foo', '/artist/'],
  ['/artist/deep/er/path', '/artist/'],
]
// Bare paths are permanent (308); deep paths are temporary (307) so a browser
// never caches them and a future real sub-route stays reachable.
const statusFor = (from) => (from === '/craft' || from === '/artist' ? 308 : 307)

test('redirectFor: vercel.json redirects /craft and /artist (and deep paths) to the slashed document, 308', () => {
  for (const [from, to] of REDIRECT_CASES) {
    const hit = serveDist.redirectFor?.(from, realVercelConfig.redirects ?? [])
    assert.deepEqual(hit, { destination: to, statusCode: statusFor(from) }, from)
  }
})

test('redirectFor: the slashed documents, the hub and look-alikes are not redirected', () => {
  for (const path of ['/', '/craft/', '/artist/', '/privacy', '/artist-guide', '/craftsmanship',
    // files under the app directory (the hosted worker chunk, index.html) are NOT deep paths
    '/artist/decodeWorker-Cl2tg16F.js', '/artist/index.html', '/craft/index.html']) {
    assert.equal(serveDist.redirectFor?.(path, realVercelConfig.redirects ?? []), null, path)
  }
})

test('redirectFor: honours permanent flag and statusCode, and substitutes captures', () => {
  const redirects = [
    { source: '/a', destination: '/b', permanent: false },
    { source: '/c/(.+)', destination: '/d/$1', statusCode: 301 },
  ]
  assert.deepEqual(serveDist.redirectFor?.('/a', redirects), { destination: '/b', statusCode: 307 })
  assert.deepEqual(serveDist.redirectFor?.('/c/x', redirects), { destination: '/d/x', statusCode: 301 })
})

test('HTTP: redirects answer 308 with Location, keeping the query string', async () => {
  const { dir } = buildTempDist()
  const server = createServer(dir)
  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen)
      server.listen(0, '127.0.0.1', resolveListen)
    })
    const { port } = server.address()
    const get = (path) => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' })

    for (const [from, to] of REDIRECT_CASES) {
      const response = await get(from)
      assert.equal(response.status, statusFor(from), from)
      assert.equal(response.headers.get('location'), to, from)
    }

    const withQuery = await get('/artist?loadVideo=abc&x=1')
    assert.equal(withQuery.status, 308)
    assert.equal(withQuery.headers.get('location'), '/artist/?loadVideo=abc&x=1')
    const deepStatus = await get('/artist/foo/')
    assert.equal(deepStatus.status, 307)
    const deepQuery = await get('/artist/foo/?loadVideo=abc')
    assert.equal(deepQuery.headers.get('location'), '/artist/?loadVideo=abc')

    // The slashed document is served, not redirected.
    const doc = await get('/artist/?loadVideo=abc')
    assert.equal(doc.status, 200)
    assert.match(await doc.text(), /ARTIST/)
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ESCSUITE-543: the server sends the policy a deploy of the bytes it serves
// would get, one per scope, and follows a page that changes on disk.
test('HTTP: each scope gets its own hashed Content-Security-Policy, recomputed when a page changes (ESCSUITE-543)', async () => {
  const { scriptHash } = await import('../../../scripts/offline-csp.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'serve-dist-543-'))
  const page = (path, script) => {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), `<!doctype html><meta charset="utf-8"><script>${script}</script>`)
  }
  page('index.html', 'hub()')
  page('404.html', 'hub()')
  page('craft/index.html', 'craft()')
  page('artist/index.html', 'artist()')
  const server = createServer(dir)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${server.address().port}`
  const scriptSrc = async (path) =>
    /script-src ([^;]*)/.exec((await fetch(`${base}${path}`)).headers.get('content-security-policy') ?? '')?.[1]
  try {
    assert.equal(await scriptSrc('/'), `'self' ${scriptHash('hub()')} blob:`)
    assert.equal(await scriptSrc('/no-such-page'), `'self' ${scriptHash('hub()')} blob:`)
    assert.equal(await scriptSrc('/craft/'), `'self' ${scriptHash('craft()')} blob:`)
    // ARTIST alone adds 'wasm-unsafe-eval', for the speech model runtime (ESCSUITE-607).
    assert.equal(await scriptSrc('/artist/?video=x'), `'self' ${scriptHash('artist()')} blob: 'wasm-unsafe-eval'`)
    page('craft/index.html', 'craft(2)')
    assert.equal(await scriptSrc('/craft/'), `'self' ${scriptHash('craft(2)')} blob:`)
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ESCSUITE-654: `--https`, for the STIG runs, with a certificate made on the spot.
test('HTTP: with revalidate, a page the browser already has is answered 304 (ESCSUITE-730)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'serve-dist-test-'))
  writeFileSync(join(dir, 'index.html'), '<html><body>HUB</body></html>')
  const server = createServer(dir, null, { revalidate: true })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${server.address().port}/`
  try {
    const first = await fetch(url)
    assert.equal(first.status, 200)
    assert.equal(first.headers.get('cache-control'), 'public, max-age=0, must-revalidate')
    const headers = { 'If-None-Match': first.headers.get('etag') }
    assert.equal((await fetch(url, { headers })).status, 304)

    writeFileSync(join(dir, 'index.html'), '<html><body>NEW</body></html>')
    const changed = await fetch(url, { headers })
    assert.equal(changed.status, 200)
    assert.match(await changed.text(), /NEW/)
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('HTTPS: the same pages and headers, with a throwaway certificate for localhost', async () => {
  const { get } = await import('node:https')
  const dir = mkdtempSync(join(tmpdir(), 'serve-dist-654-'))
  mkdirSync(join(dir, 'craft'))
  writeFileSync(join(dir, 'craft/index.html'), '<!doctype html><meta charset="utf-8"><title>CRAFT</title>')
  const tls = throwawayCertificate()
  const server = createServer(dir, tls)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  try {
    // The certificate itself is the only authority, so this also checks it names localhost.
    const response = await new Promise((resolve, reject) => {
      get({ host: '127.0.0.1', servername: 'localhost', port: server.address().port, path: '/craft/', ca: tls.cert, agent: false }, resolve).on('error', reject)
    })
    response.resume()
    assert.equal(response.statusCode, 200)
    assert.ok(response.headers['content-security-policy'])
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
