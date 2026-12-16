/**
 * The intranet build's nginx, Caddy and Apache configurations (ESCSUITE-608):
 * generated from `vercel.json` and the hosted CSP, and pinned to them path by
 * path so they cannot drift apart.
 *
 * The conformance tests build a small `dist/` with the real `vercel.json`'s
 * layout, generate all three configs from it, and read each back with its
 * interpreter (`scripts/server-config-readback.mjs`): every path's status,
 * redirect target, file and headers must be what the model says Vercel
 * sends. The interpreters agreed with real nginx 1.24, Caddy 2.6 and Apache
 * 2.4.58 serving a real build (docs/reference/vercel-deployment.md, "Self-hosted
 * server configs"); CI has none of those servers, so it runs these.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { scriptHash } from './offline-csp.mjs'
import {
  APACHE_NOT_FOUND_HEADERS,
  PLATFORM_DEFAULT_HEADERS,
  SERVER_CONFIG_FILES,
  apacheConfig,
  caddyConfig,
  expectedHeaders,
  headerPlan,
  modelResponse,
  nginxConfig,
  normalizePath,
  parseScopes,
  pcre,
  routingPlan,
  serverConfigs,
  serverPlans,
  writeServerConfigs,
} from './server-headers.mjs'
import {
  READERS,
  REFUSED_400,
  REFUSED_404,
  conformancePaths,
  engineRegex,
  expectedResponse,
  readApache,
  readCaddy,
  readNginx,
  serverConfigProblems,
  serverPath,
} from './server-config-readback.mjs'
import { headersFor, hostedCspFor } from '../apps/e2e/scripts/serve-dist.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const vercelConfig = JSON.parse(readFileSync(join(here, '..', 'vercel.json'), 'utf8'))

const tmpDirs = []
after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true })
})

const page = (script) => `<!doctype html><html><head><script>${script}</script></head><body></body></html>`

/** A built site with the real layout: every rewrite destination, each app, its worker and assets. */
function fixtureDist() {
  const dist = mkdtempSync(join(tmpdir(), 'server-headers-test-'))
  tmpDirs.push(dist)
  const files = {
    'index.html': page('hub()'),
    '404.html': page('notFound()'),
    'assets/index-abc.js': 'hub()',
    'sw.js': 'self.hub = 1',
    'craft/index.html': page('craft()'),
    'craft/sw.js': 'self.craft = 1',
    'artist/index.html': page('artist()'),
    'artist/sw.js': 'self.artist = 1',
    'artist/decodeWorker-abc.js': 'decode()',
  }
  for (const { destination } of vercelConfig.rewrites) {
    files[destination.slice(1)] ??= page(`route(${JSON.stringify(destination)})`)
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, file)), { recursive: true })
    writeFileSync(join(dist, file), text)
  }
  return dist
}

function fsOf(dist) {
  const stat = (p) => {
    try {
      return statSync(join(dist, p))
    } catch {
      return null
    }
  }
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else files.push(`/${relative(dist, path).split(sep).join('/')}`)
    }
  }
  walk(dist)
  return { isFile: (p) => Boolean(stat(p)?.isFile()), isDirectory: (p) => Boolean(stat(p)?.isDirectory()), files }
}

const dist = fixtureDist()
const fs = fsOf(dist)
const plans = serverPlans(vercelConfig, dist)
const configs = serverConfigs(plans)
const header = (response, name) => response.headers.find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1]
const scopeOf = (response) => header(response, 'Content-Security-Policy')

test('all three configs answer every path as the model says Vercel does', () => {
  assert.deepEqual(serverConfigProblems(plans, configs, { ...fs, paths: conformancePaths(fs.files) }), [])
})

test('the model: redirects keep the query, deep app paths go to the app, misses are the 404 page', () => {
  const at = (url) => {
    const [path, query = ''] = url.split('?')
    return modelResponse(plans, path, query, fs.isFile)
  }
  assert.deepEqual([at('/craft').status, at('/craft').location], [308, '/craft/'])
  assert.equal(at('/artist?video=x&title=t').location, '/artist/?video=x&title=t', 'the integration API passes its parameters through the redirect')
  assert.deepEqual([at('/craft/foo/bar').status, at('/craft/foo/bar').location], [307, '/craft/'])
  // A missing file under an app is the app's page, under the app's headers: no 404 there.
  const missing = at('/craft/nope.js')
  assert.deepEqual([missing.status, missing.file], [200, '/craft/index.html'])
  assert.equal(header(missing, 'Connection-Allowlist'), '(response-origin)')
  assert.equal(header(missing, 'Content-Security-Policy'), header(at('/craft/'), 'Content-Security-Policy'))
  const notFound = at('/nope')
  assert.deepEqual([notFound.status, notFound.file], [404, '/404.html'])
  assert.equal(header(notFound, 'Cache-Control'), PLATFORM_DEFAULT_HEADERS['Cache-Control'])
  assert.equal(header(notFound, 'Connection-Allowlist'), undefined)
  assert.equal(header(at('/assets/index-abc.js'), 'Cache-Control'), 'public, max-age=31536000, immutable')
  assert.equal(header(at('/craft/sw.js'), 'Cache-Control'), 'no-cache')
})

test('every rule matches case-insensitively, so a differently cased path keeps its app\'s headers', () => {
  const upper = modelResponse(plans, '/CRAFT/', '', fs.isFile)
  assert.deepEqual([upper.status, upper.file], [200, '/craft/index.html'])
  assert.equal(header(upper, 'Connection-Allowlist'), '(response-origin)')
  assert.equal(header(upper, 'Content-Security-Policy'), header(modelResponse(plans, '/craft/', '', fs.isFile), 'Content-Security-Policy'))
  assert.equal(modelResponse(plans, '/Artist', '', fs.isFile).location, '/artist/')
})

test('normalizePath decodes, merges slashes and resolves dot segments, as nginx does for $uri', () => {
  const cases = {
    '/': '/', '//': '/', '/craft/': '/craft/', '/%63raft/': '/craft/', '/c%72aft': '/craft', '/craft%2F': '/craft/', '/%2Fcraft/': '/craft/',
    '//craft/': '/craft/', '/craft//sw.js': '/craft/sw.js', '/x/../craft/': '/craft/', '/craft/./': '/craft/', '/craft/.': '/craft/',
    '/craft/%2e%2e/': '/', '/artist/%2E%2E/craft/': '/craft/', '/craft/..%2fartist/': '/artist/', '/craft/foo/..': '/craft/',
    '/a%20b': '/a b',
  }
  for (const [raw, want] of Object.entries(cases)) assert.equal(normalizePath(raw), want, raw)
  // What nginx answers 400 instead.
  for (const raw of ['/..', '/craft/../..', '/%2e%2e/craft/', '/craft%2', '/craft%zz', '/a%00b', 'craft/']) assert.equal(normalizePath(raw), null, raw)
})

test('serverPath: Caddy drops the trailing slash of a last dot segment; Apache resolves dot segments before it refuses %2F', () => {
  for (const [raw, nginx, caddy, apache] of [
    ['/craft/.', '/craft/', '/craft', '/craft/'],
    ['/craft/foo/..', '/craft/', '/craft', '/craft/'],
    ['/artist/%2e', '/artist/', '/artist', '/artist/'],
    ['/craft/./', '/craft/', '/craft/', '/craft/'],
    ['/craft%2F', '/craft/', '/craft/', REFUSED_404],
    ['/craft/..%2fartist/', '/artist/', '/artist/', REFUSED_404],
    ['/x%2Fy/../craft/', '/x/craft/', '/x/craft/', '/craft/'],
    ['/%63raft/%2e%2e/artist/', '/artist/', '/artist/', '/artist/'],
    ['/craft/%252e%252e/', '/craft/%2e%2e/', '/craft/%2e%2e/', '/craft/%2e%2e/'],
    ['/', '/', '/', '/'],
  ]) {
    assert.deepEqual(['nginx', 'caddy', 'apache'].map((server) => serverPath(server, raw)), [nginx, caddy, apache], raw)
  }
})

test('serverPath: a path above the root, an encoded NUL or a stray % is refused, except where Caddy accepts it (ESCSUITE-624)', () => {
  for (const [raw, nginx, caddy, apache] of [
    ['/..', REFUSED_400, '/', REFUSED_400],
    ['/../craft/', REFUSED_400, '/craft/', REFUSED_400],
    ['/%2e%2e/craft/', REFUSED_400, '/craft/', REFUSED_400],
    ['/craft/../..', REFUSED_400, '/', REFUSED_400],
    ['/x/../../craft/sw.js', REFUSED_400, '/craft/sw.js', REFUSED_400],
    // Apache sees no ".." segment until it decodes the %2F, and then refuses the %2F.
    ['/craft/..%2f..%2fartist/', REFUSED_400, '/artist/', REFUSED_404],
    ['/craft/%00', REFUSED_400, '/craft/\0', REFUSED_404],
    ['/craft%zz', REFUSED_400, REFUSED_400, REFUSED_400],
    ['/%2', REFUSED_400, REFUSED_400, REFUSED_400],
    ['/craft/%0Afoo', '/craft/\nfoo', '/craft/\nfoo', '/craft/\nfoo'],
  ]) {
    assert.deepEqual(['nginx', 'caddy', 'apache'].map((server) => serverPath(server, raw)), [nginx, caddy, apache], raw)
  }
  for (const server of ['nginx', 'caddy', 'apache']) assert.equal(serverPath(server, 'craft/'), null, 'not a request path')
})

test("engineRegex reads `.`, `$` and case as each server's engine does", () => {
  const on = (server, source, path) => engineRegex(server, source).test(path)
  // nginx's PCRE: `$` also matches before a final line feed; `.` matches neither a line feed nor, in Caddy, one.
  assert.deepEqual(['nginx', 'caddy', 'apache'].map((s) => on(s, '(?i)^/craft$', '/craft\n')), [true, false, false])
  assert.deepEqual(['nginx', 'caddy', 'apache'].map((s) => on(s, '^/craft/.+$', '/craft/\nfoo')), [false, false, true])
  assert.deepEqual(['nginx', 'caddy', 'apache'].map((s) => on(s, '^/craft/.+$', '/craft/x\r')), [true, true, true])
  assert.deepEqual(['nginx', 'caddy', 'apache'].map((s) => on(s, '\\.[A-Za-z0-9]+$', '/x.js\r')), [false, false, false])
  // A `.` inside a character class, or escaped, stays literal.
  assert.deepEqual(['nginx', 'caddy', 'apache'].map((s) => on(s, '^/[.]x\\.y$', '/.x.y')), [true, true, true])
  assert.deepEqual(['nginx', 'caddy', 'apache'].map((s) => on(s, '^/[.]x\\.y$', '/ax.y')), [false, false, false])
  // Go folds case by Unicode: "\u017f" (the long s, bytes C5 BF) is an "s" there, and nowhere else.
  assert.deepEqual(['nginx', 'caddy', 'apache'].map((s) => on(s, '(?i)^/artist/', '/arti\xc5\xbft/')), [false, true, false])
  assert.throws(() => engineRegex('lighttpd', '^/'), /no regex engine/)
  assert.throws(() => engineRegex('nginx', '^/[a'), /unclosed character class/)
})

test("the servers' answers to control characters, NUL and paths above the root, as nginx, Caddy and Apache gave them (ESCSUITE-624)", () => {
  const answer = (server, url) => {
    const [path, query = ''] = url.split('?')
    const got = READERS[server](configs[server]).respond(path, query, fs)
    assert.deepEqual(got, expectedResponse(server, plans, path, query, fs.isFile), `${server} ${url}: read-back and model`)
    return { status: got.status, at: got.location ?? got.file, csp: scopeOf(got), allowlist: header(got, 'Connection-Allowlist'), cache: header(got, 'Cache-Control') }
  }
  const hub = scopeOf(modelResponse(plans, '/', '', fs.isFile))
  const craft = scopeOf(modelResponse(plans, '/craft/', '', fs.isFile))
  const artist = scopeOf(modelResponse(plans, '/artist/', '', fs.isFile))
  const page = PLATFORM_DEFAULT_HEADERS['Cache-Control']
  // nginx's `$` matches before the final line feed: the slashless redirect, under the hub's headers.
  assert.deepEqual(answer('nginx', '/craft%0A'), { status: 308, at: '/craft/', csp: hub, allowlist: undefined, cache: page })
  assert.deepEqual(answer('caddy', '/craft%0A').status, 404)
  assert.deepEqual(answer('apache', '/craft%0A').status, 404)
  // ...and its service worker's no-cache, on ARTIST's page.
  assert.deepEqual(answer('nginx', '/artist/sw.js%0A'), { status: 200, at: '/artist/index.html', csp: artist, allowlist: '(response-origin)', cache: 'no-cache' })
  // A line feed stops `.` in nginx and Caddy, not in Apache: the app's page, or its redirect, both under its headers.
  for (const url of ['/craft/%0Afoo', '/craft/%0A', '/craft/a%0Ab/c']) {
    for (const server of ['nginx', 'caddy']) {
      assert.deepEqual(answer(server, url), { status: 200, at: '/craft/index.html', csp: craft, allowlist: '(response-origin)', cache: page }, `${server} ${url}`)
    }
    assert.deepEqual(answer('apache', url), { status: 307, at: '/craft/', csp: craft, allowlist: '(response-origin)', cache: page }, `apache ${url}`)
  }
  assert.deepEqual(answer('nginx', '/artist/%0D%0Ax').at, '/artist/index.html')
  assert.deepEqual(answer('apache', '/artist/%0D%0Ax').at, '/artist/')
  // Above the root: nginx refuses under its maps' empty-path headers, Apache with none, Caddy clamps to the root.
  for (const url of ['/%2e%2e/', '/craft/../../']) {
    assert.deepEqual(answer('nginx', url), { status: 400, at: null, csp: hub, allowlist: undefined, cache: page }, url)
    assert.deepEqual(answer('apache', url), { status: 400, at: null, csp: undefined, allowlist: undefined, cache: undefined }, url)
    assert.deepEqual(answer('caddy', url), { status: 200, at: '/index.html', csp: hub, allowlist: undefined, cache: page }, url)
  }
  assert.equal(answer('caddy', '/%2e%2e/craft/').at, '/craft/index.html')
  assert.equal(header(READERS.nginx(configs.nginx).respond('/..', '', fs), 'Strict-Transport-Security'), undefined, 'no map matches the empty $uri')
  // An encoded NUL: nginx 400, Apache its 404 page, Caddy a character like any other (a 500 where it reaches file_server).
  assert.equal(answer('nginx', '/craft/%00').status, 400)
  assert.deepEqual(answer('apache', '/craft/%00'), { status: 404, at: '/404.html', csp: hub, allowlist: undefined, cache: page })
  assert.deepEqual(answer('caddy', '/craft/%00'), { status: 307, at: '/craft/', csp: craft, allowlist: '(response-origin)', cache: page })
  assert.deepEqual(answer('caddy', '/craft%00'), { status: 500, at: null, csp: hub, allowlist: undefined, cache: page })
  // A stray %: every server's 400, Caddy's and Apache's before any of the config runs.
  assert.deepEqual(answer('caddy', '/craft%zz'), { status: 400, at: null, csp: undefined, allowlist: undefined, cache: undefined })
  // Caddy folds "\u017f" to "s": ARTIST's page under ARTIST's headers, where the others answer 404 under the hub's.
  assert.deepEqual(answer('caddy', '/arti%C5%BFt/'), { status: 200, at: '/artist/index.html', csp: artist, allowlist: '(response-origin)', cache: page })
  for (const server of ['nginx', 'apache']) assert.deepEqual(answer(server, '/arti%C5%BFt/').status, 404, server)
})

test("each page is served only with its own scope's headers, however its path is spelled", () => {
  const spellings = conformancePaths().filter((url) => /%|\/\/|\/\.\.?(\/|$)/.test(url))
  assert.ok(spellings.length >= 15, 'the conformance paths spell the apps\' paths in other ways')
  const scoped = (response) => ['Content-Security-Policy', 'Connection-Allowlist'].map((name) => header(response, name))
  for (const [server, read] of Object.entries(READERS)) {
    const reader = read(configs[server])
    for (const url of spellings) {
      const [path, query = ''] = url.split('?')
      const got = reader.respond(path, query, fs)
      if (got.file === null) continue
      assert.deepEqual(scoped(got), scoped(modelResponse(plans, got.file, '', fs.isFile)), `${server} ${url} serves ${got.file}`)
    }
  }
  // The reviewers' cases, by name.
  const nginx = readNginx(configs.nginx)
  for (const url of ['/%63raft/', '//craft/', '/x/../craft/', '/craft%2F']) assert.equal(nginx.respond(url, '', fs).file, '/craft/index.html', url)
  assert.equal(nginx.respond('/craft/%2e%2e/', '', fs).file, '/index.html')
  assert.equal(header(nginx.respond('/craft/%2e%2e/', '', fs), 'Connection-Allowlist'), undefined)
  assert.equal(nginx.respond('/artist/%2e%2e/craft/', '', fs).file, '/craft/index.html')
})

test('the read-back catches nginx headers keyed on the path as sent ($request_uri)', () => {
  const raw = configs.nginx
    .replace('map $uri $escapesuite_path {\n    default $uri;\n}', 'map $request_uri $escapesuite_path {\n    "~^(?<escapesuite_request_path>[^?]*)" $escapesuite_request_path;\n}')
    .replace('    set $escapesuite_path_read $escapesuite_path;\n', '')
  assert.notEqual(raw, configs.nginx)
  const problems = serverConfigProblems(plans, { ...configs, nginx: raw }, { ...fs, paths: conformancePaths(fs.files) })
  for (const url of ['/%63raft/', '//craft/', '/x/../craft/', '/craft%2F', '/craft/%2e%2e/', '/artist/%2e%2e/craft/']) {
    assert.ok(problems.some((p) => p.startsWith(`nginx ${url}: `) && p.includes('content-security-policy')), url)
  }
  assert.ok(problems.every((p) => p.startsWith('nginx ')), 'only nginx differs')
})

test("the model's headers are serve-dist's (the production e2e suite's) on lower-case paths, plus Vercel's platform Cache-Control", () => {
  for (const path of ['/', '/privacy', '/nope', '/assets/index-abc.js', '/sw.js', '/craft/', '/craft/sw.js', '/craftsmanship',
    '/artist/', '/artist/decodeWorker-abc.js', '/artist/sw.js', '/404.html']) {
    const served = new Map(headersFor(path).map(({ key, value }) => [key.toLowerCase(), value]))
    served.set('content-security-policy', hostedCspFor(path, dist))
    for (const [name, value] of Object.entries(PLATFORM_DEFAULT_HEADERS)) {
      if (!served.has(name.toLowerCase())) served.set(name.toLowerCase(), value)
    }
    assert.deepEqual(
      new Map(expectedHeaders(plans.headers, path).map(([n, v]) => [n.toLowerCase(), v])),
      served,
      path
    )
  }
})

test("each config carries every page's script hashes, for the scope that serves it", () => {
  const hashes = ['hub()', 'notFound()', 'craft()', 'artist()'].map(scriptHash)
  for (const [server, text] of Object.entries(configs)) {
    for (const hash of hashes) assert.ok(text.includes(hash), `${server} lacks ${hash}`)
  }
  const craftPolicy = header(modelResponse(plans, '/craft/', '', fs.isFile), 'Content-Security-Policy')
  assert.ok(craftPolicy.includes(scriptHash('craft()')))
  assert.ok(!craftPolicy.includes(scriptHash('hub()')), 'a scope lists only its own pages\' hashes')
})

test('a header added to vercel.json reaches all three configs', () => {
  const changed = structuredClone(vercelConfig)
  changed.headers.push({ source: '/artist/decodeWorker-abc.js', headers: [{ key: 'X-Escsuite-608', value: 'probe' }] })
  const changedPlans = serverPlans(changed, dist)
  const changedConfigs = serverConfigs(changedPlans)
  for (const text of Object.values(changedConfigs)) assert.ok(text.includes('X-Escsuite-608'))
  assert.deepEqual(serverConfigProblems(changedPlans, changedConfigs, { ...fs, paths: conformancePaths(fs.files) }), [])
  // The old configs no longer match the source: this is the drift the build refuses.
  assert.ok(serverConfigProblems(changedPlans, configs, { ...fs, paths: conformancePaths(fs.files) }).some((p) => p.includes('does not send x-escsuite-608: probe')))
})

test('the read-back catches a config that differs from the model', () => {
  const paths = conformancePaths(fs.files)
  const tampered = {
    ...configs,
    nginx: configs.nginx.replace('"SAMEORIGIN"', '"DENY"'),
    caddy: configs.caddy.replace('Referrer-Policy "same-origin"', 'Referrer-Policy "no-referrer"'),
    apache: configs.apache.replace('"(response-origin)"', '"()"'),
  }
  const problems = serverConfigProblems(plans, tampered, { ...fs, paths })
  assert.ok(problems.some((p) => p.startsWith('nginx ') && p.includes('x-frame-options: DENY')), 'nginx')
  assert.ok(problems.some((p) => p.startsWith('caddy ') && p.includes('referrer-policy: no-referrer')), 'caddy')
  assert.ok(problems.some((p) => p.startsWith('apache ') && p.includes('connection-allowlist')), 'apache')
})

test('the read-back catches a widened or unanchored header matcher (ESCSUITE-625)', () => {
  const paths = conformancePaths(fs.files)
  const tampered = (server, from, to) => {
    assert.ok(configs[server].includes(from), from)
    return serverConfigProblems(plans, { ...configs, [server]: configs[server].replace(from, to) }, { ...fs, paths })
  }
  // A Caddy or Apache matcher widened past its scope also matches where the default does, which then wins only by
  // order: on /craft (a redirect), and for Caddy's error headers on /craftsmanship (a miss).
  for (const [server, from, to, url] of [
    ['caddy', '@escapesuite_h7_0 path_regexp (?i)^/craft/', '@escapesuite_h7_0 path_regexp (?i)^/craf', '/craft'],
    ['caddy', '@escapesuite_error_h7_0 path_regexp (?i)^/craft/', '@escapesuite_error_h7_0 path_regexp (?i)^/craf', '/craftsmanship'],
    ['apache', '<LocationMatch "(?i)^/craft/">\n    Header always set Content-Security-Policy', '<LocationMatch "(?i)^/craf">\n    Header always set Content-Security-Policy', '/craft'],
  ]) {
    const problems = tampered(server, from, to)
    assert.ok(problems.some((p) => p.startsWith(`${server} ${url}: `) && p.includes('depends on their order')), `${server}: ${to}`)
  }
  // nginx's service-worker rule without its `$` also covers /artist/sw.jsx.
  const problems = tampered('nginx', '"~*^/artist/sw\\.js$"', '"~*^/artist/sw\\.js"')
  assert.ok(problems.some((p) => p.startsWith('nginx /artist/sw.jsx: ') && p.includes('cache-control')))
})

test('pcre() writes no regex for the scopes\' "every other path" kind: its value is each header\'s fallback (ESCSUITE-625)', () => {
  const rest = parseScopes().find(({ match }) => match.kind === 'rest')
  assert.ok(rest, 'the hub scope is the rest of the site')
  assert.throws(() => pcre(rest.match), /unknown match kind rest/)
  assert.ok(plans.headers.headers.every((header) => header.rules.every(({ match }) => match.kind !== 'rest')))
})

test('the read-back refuses what would silently drop headers', () => {
  // nginx drops every server-level add_header in a location that has its own.
  assert.throws(
    () => readNginx(configs.nginx.replace('location / { try_files $uri =404; }', 'location / { add_header X-Probe 1; try_files $uri =404; }')),
    /sets a header inside a location/
  )
  // `expires` sends a second Cache-Control.
  assert.throws(() => readNginx(configs.nginx.replace('    absolute_redirect off;', '    absolute_redirect off;\n    expires 1h;')), /expires 1h/)
  // Without mod_headers, an <IfModule> wrapper would serve every page with no headers.
  assert.throws(() => readApache(configs.apache.replace('<LocationMatch', '<IfModule mod_headers.c>\n<LocationMatch')), /IfModule/)
  // Caddy's canonical-URI redirects would answer /privacy/index.html with a redirect.
  assert.throws(() => readCaddy(configs.caddy.replace('\t\t\tdisable_canonical_uris\n', '')), /caddy config/)
  assert.throws(() => readNginx(`${configs.nginx}\nserver_tokens off;\n`), /server_tokens off/)
  // A map on $uri first read by add_header would key on the file served or /404.html, not the path asked for.
  assert.throws(() => readNginx(configs.nginx.replace('    set $escapesuite_path_read $escapesuite_path;\n', '')), /not read at server level/)
  // With encoded slashes allowed, %2F would reach mod_rewrite and <LocationMatch> undecoded.
  assert.throws(() => readApache(configs.apache.replace('AllowEncodedSlashes Off\n', '')), /AllowEncodedSlashes Off/)
})

test('the emitters refuse what the three servers cannot all express', () => {
  const withHeaders = (headers) => ({ ...vercelConfig, headers: [...vercelConfig.headers, ...headers] })
  const policies = [{ name: 'craft', policy: "default-src 'self';" }, { name: 'artist', policy: "default-src 'self';" }, { name: 'hub', policy: "default-src 'self';" }]
  // Two rules setting one header on overlapping paths: nginx's first match and Apache's last match disagree.
  assert.throws(() => headerPlan(withHeaders([{ source: '/(.*)', headers: [{ key: 'Cache-Control', value: 'no-store' }] }]), policies), /Cache-Control is set by both/)
  assert.throws(() => headerPlan(withHeaders([{ source: '/craft/sw.js', headers: [{ key: 'Connection-Allowlist', value: '()' }] }]), policies), /Connection-Allowlist is set by both/)
  // Conditions, parameters and regexes in a source.
  assert.throws(() => headerPlan(withHeaders([{ source: '/x', has: [{ type: 'query', key: 'a' }], headers: [{ key: 'X-A', value: 'b' }] }]), policies), /has\/missing/)
  assert.throws(() => headerPlan(withHeaders([{ source: '/:slug', headers: [{ key: 'X-A', value: 'b' }] }]), policies), /neither a literal path/)
  assert.throws(() => headerPlan(withHeaders([{ source: '/x/(.+)', headers: [{ key: 'X-A', value: 'b' }] }]), policies), /neither a literal path/)
  assert.throws(() => headerPlan(withHeaders([{ source: '/x', headers: [{ key: 'Content-Security-Policy', value: "default-src 'none'" }] }]), policies), /belongs to scripts\/hosted-csp.mjs/)
  assert.throws(() => routingPlan({ ...vercelConfig, cleanUrls: true }), /cleanUrls/)
  assert.throws(() => routingPlan({ ...vercelConfig, redirects: [{ source: '/old/(.*)', destination: '/new/$1', permanent: true }] }), /capture/)
  assert.throws(() => routingPlan({ ...vercelConfig, rewrites: [{ source: '/api/(.*)', destination: 'https://api.example/$1' }] }), /not a literal path/)
  // A value one config language would read as syntax.
  const valued = (value) => ({ headers: headerPlan(withHeaders([{ source: '/x', headers: [{ key: 'X-A', value }] }]), policies), routing: routingPlan(vercelConfig) })
  assert.throws(() => nginxConfig(valued('a$b')), /nginx would read as syntax/)
  assert.throws(() => apacheConfig(valued('50%')), /Apache would read as syntax/)
  assert.throws(() => caddyConfig(valued('{x}')), /Caddy would read as syntax/)
  assert.throws(() => nginxConfig(valued('say "hi"')), /syntax/)
  assert.throws(() => valued('line\nbreak'), /printable ASCII/)
})

test('an Apache 404 differs from the model only in the headers APACHE_NOT_FOUND_HEADERS names', () => {
  assert.deepEqual([...APACHE_NOT_FOUND_HEADERS], ['Cache-Control'])
  const got = readApache(configs.apache).respond('/assets/nope.js', '', fs)
  const want = modelResponse(plans, '/assets/nope.js', '', fs.isFile)
  assert.equal(got.status, 404)
  const differing = want.headers.filter(([name, value]) => header(got, name) !== value).map(([name]) => name)
  assert.deepEqual(differing, ['Cache-Control'])
})

test('writeServerConfigs writes the three files the docs name', () => {
  const out = mkdtempSync(join(tmpdir(), 'server-headers-out-'))
  tmpDirs.push(out)
  const { configs: written } = writeServerConfigs(dist, out, vercelConfig)
  for (const [server, file] of Object.entries(SERVER_CONFIG_FILES)) {
    assert.equal(readFileSync(join(out, file), 'utf8'), written[server])
  }
  assert.deepEqual(Object.values(SERVER_CONFIG_FILES).sort(), ['Caddyfile', 'apache.conf', 'nginx.conf'])
})
