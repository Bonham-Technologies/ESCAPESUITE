/**
 * `scripts/verify-headers.mjs` (ESCSUITE-608): exits 0 for a server that
 * answers as the hosted site does, and non-zero, naming the problem, when a
 * deployed copy lacks a header, sends one where the hosted site does not, or
 * answers a probe with the wrong status or redirect.
 *
 * The server here answers from the model (`scripts/server-headers.mjs`) for a
 * small built site, then has one thing broken at a time. The script runs as a
 * child process, as an administrator would run it.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { after, before, test } from 'node:test'
import { modelResponse, serverPlans } from './server-headers.mjs'
import { NOT_FOUND_PROBE, PROBES, parseArgs } from './verify-headers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const vercelConfig = JSON.parse(readFileSync(join(here, '..', 'vercel.json'), 'utf8'))
const run = promisify(execFile)

const dist = mkdtempSync(join(tmpdir(), 'verify-headers-test-'))
const files = {
  'index.html': '<script>hub()</script>',
  '404.html': '<script>nf()</script>',
  'sw.js': 'hub',
  'craft/index.html': '<script>craft()</script>',
  'craft/sw.js': 'craft',
  'artist/index.html': '<script>artist()</script>',
  'artist/sw.js': 'artist',
}
for (const { destination } of vercelConfig.rewrites) files[destination.slice(1)] ??= '<p>route</p>'
for (const [file, text] of Object.entries(files)) {
  mkdirSync(dirname(join(dist, file)), { recursive: true })
  writeFileSync(join(dist, file), text)
}
/** `path` as a file under `dist`, or null for anything that would leave it. */
const inDist = (path) => {
  const full = resolve(dist, `.${path}`)
  return full.startsWith(dist + sep) ? full : null
}
const isFile = (path) => {
  const full = inDist(path)
  if (full === null) return false
  try {
    return statSync(full).isFile()
  } catch {
    return false
  }
}
const plans = serverPlans(vercelConfig, dist)

/** How the test server breaks the next responses: `(path, response) => response`. */
let breakIt = (path, response) => response
let server
let base

before(async () => {
  server = createServer((req, res) => {
    const [path, query = ''] = req.url.split('?')
    const response = breakIt(path, structuredClone(modelResponse(plans, path, query, isFile)))
    const headers = []
    for (const [name, value] of response.headers) headers.push(name, value)
    if (response.location) headers.push('Location', response.location)
    res.writeHead(response.status, headers)
    const file = response.file ? inDist(`/${response.file}`) : null
    res.end(file ? readFileSync(file) : '')
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${server.address().port}/`
})

after(() => {
  server.close()
  rmSync(dist, { recursive: true, force: true })
})

async function verify(...args) {
  try {
    const { stdout } = await run(process.execPath, [join(here, 'verify-headers.mjs'), ...args], { encoding: 'utf8' })
    return { code: 0, output: stdout }
  } catch (error) {
    return { code: error.code, output: `${error.stdout}${error.stderr}` }
  }
}

const without = (name) => (path, response) => ({ ...response, headers: response.headers.filter(([n]) => n !== name) })

test('a server that answers as the hosted site does passes, with and without --dist', async () => {
  breakIt = (path, response) => response
  const { code, output } = await verify(base)
  assert.equal(code, 0, output)
  const exact = await verify(base, '--dist', dist)
  assert.equal(exact.code, 0, exact.output)
  assert.match(exact.output, /Content-Security-Policy of the pages in/)
})

test('a missing header on any page fails, naming it', async () => {
  breakIt = without('X-Content-Type-Options')
  const { code, output } = await verify(base)
  assert.equal(code, 1)
  assert.match(output, /\/craft\/: no X-Content-Type-Options header/)
  assert.match(output, new RegExp(`${NOT_FOUND_PROBE}: no X-Content-Type-Options header`))
})

test("a CSP that allows 'unsafe-inline' or lists no hash fails", async () => {
  breakIt = (path, response) => ({
    ...response,
    headers: response.headers.map(([n, v]) => [n, n === 'Content-Security-Policy' ? "default-src 'self'; script-src 'self' 'unsafe-inline';" : v]),
  })
  const { code, output } = await verify(base)
  assert.equal(code, 1)
  assert.match(output, /\/: script-src allows 'unsafe-inline'/)
  assert.match(output, /script-src lists no 'sha256-…' hash/)
})

test("with --dist, a CSP that is not the built pages' own fails", async () => {
  breakIt = (path, response) => ({
    ...response,
    headers: response.headers.map(([n, v]) => [n, n === 'Content-Security-Policy' ? v.replace(/'sha256-[^']+'/, "'sha256-AAAA'") : v]),
  })
  assert.equal((await verify(base)).code, 0, 'structurally it is still a hashed policy')
  const { code, output } = await verify(base, '--dist', dist)
  assert.equal(code, 1)
  assert.match(output, /Content-Security-Policy is "/)
})

test('Connection-Allowlist missing from an app, or sent by the hub, fails', async () => {
  breakIt = (path, response) =>
    path === '/'
      ? { ...response, headers: [...response.headers, ['Connection-Allowlist', '(response-origin)']] }
      : without('Connection-Allowlist')(path, response)
  const { code, output } = await verify(base)
  assert.equal(code, 1)
  assert.match(output, /\/: sends Connection-Allowlist, which the hosted site does not send there/)
  assert.match(output, /\/artist\/: no Connection-Allowlist header/)
})

test('a header sent twice fails', async () => {
  breakIt = (path, response) => ({ ...response, headers: [...response.headers, ['Referrer-Policy', 'same-origin']] })
  const { code, output } = await verify(base)
  assert.equal(code, 1)
  assert.match(output, /2 Referrer-Policy header lines, not 1/)
})

test('an app served without its slash, or a miss answered 200, fails', async () => {
  breakIt = (path, response) => {
    if (path === '/craft') return { ...modelResponse(plans, '/craft/', '', isFile) }
    if (path === NOT_FOUND_PROBE) return { ...response, status: 200, file: '/index.html' }
    return response
  }
  const { code, output } = await verify(base)
  assert.equal(code, 1)
  assert.match(output, /\/craft: answered 200, not 308/)
  assert.match(output, /\/craft: redirects to nowhere, not \/craft\//)
  assert.match(output, new RegExp(`${NOT_FOUND_PROBE}: answered 200, not 404`))
})

test('an unreachable server fails', async () => {
  const { code, output } = await verify('http://127.0.0.1:9/')
  assert.equal(code, 1)
  assert.match(output, /request failed/)
})

test('the probes cover each app, its service worker, both slashless redirects and a 404', () => {
  assert.deepEqual(
    PROBES.map(({ path, status }) => `${status} ${path}`),
    ['200 /', '200 /craft/', '200 /artist/', '200 /sw.js', '200 /craft/sw.js', '200 /artist/sw.js', '308 /craft', '308 /artist', `404 ${NOT_FOUND_PROBE}`]
  )
})

test('usage errors exit non-zero', async () => {
  assert.match(parseArgs([]).error, /base URL/)
  assert.match(parseArgs(['ftp://x/']).error, /http\(s\)/)
  assert.match(parseArgs(['https://x/', '--dist']).error, /--dist needs/)
  assert.match(parseArgs(['https://x/', '--insecure']).error, /unknown option/)
  assert.equal(parseArgs(['https://x/', '--dist', 'dist']).url.origin, 'https://x')
  const { code, output } = await verify()
  assert.equal(code, 1)
  assert.match(output, /Usage/)
})
