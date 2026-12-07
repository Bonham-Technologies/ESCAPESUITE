/**
 * Tests for the post-deploy check `scripts/verify-live-csp.mjs`
 * (ESCSUITE-550): the header parsing on fixture responses, and the fetch
 * path against a local server that sends real duplicate header lines.
 *
 *   node --test scripts/verify-live-csp.test.mjs
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { hostedCsp } from './hosted-csp.mjs'
import { CONNECTION_ALLOWLIST } from './connection-allowlist.mjs'
import {
  LIVE_CONNECTION_ALLOWLIST_PATHS,
  LIVE_CSP_PATHS,
  checkLiveCsp,
  liveConnectionAllowlistProblems,
  liveCspProblems,
  livePageProblems,
} from './verify-live-csp.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const cli = join(here, 'verify-live-csp.mjs')
const run = promisify(execFile)

const HASH_A = "'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='"
const HASH_B = "'sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='"
const GOOD = hostedCsp([HASH_A, HASH_B])
const UNSAFE = GOOD.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")

/** A response as the check sees it: a status and Node's flat `rawHeaders`. */
const response = (statusCode, ...headers) => ({ statusCode, rawHeaders: headers.flat() })
const csp = (value) => ['Content-Security-Policy', value]
const other = ['X-Frame-Options', 'SAMEORIGIN']

test('the check requests the hub, CRAFT and ARTIST pages', () => {
  assert.deepEqual([...LIVE_CSP_PATHS], ['/', '/craft/', '/artist/'])
})

test('a 200 with one hashed policy and no unsafe-inline passes', () => {
  assert.deepEqual(liveCspProblems('/', response(200, other, csp(GOOD))), [])
  // Header names are case-insensitive on the wire (HTTP/2 sends them lower-case).
  assert.deepEqual(liveCspProblems('/craft/', response(200, ['content-security-policy', GOOD])), [])
})

const failures = [
  ['no Content-Security-Policy', response(200, other), /\/: no Content-Security-Policy header/],
  ['two Content-Security-Policy headers', response(200, csp(GOOD), other, csp(GOOD)), /\/: 2 Content-Security-Policy policies, not 1/],
  ['two policies in one comma-joined header', response(200, csp(`${GOOD}, ${GOOD}`)), /\/: 2 Content-Security-Policy policies, not 1/],
  ["script-src allows 'unsafe-inline'", response(200, csp(UNSAFE)), /\/: script-src allows 'unsafe-inline'/],
  ['script-src lists no hash', response(200, csp(hostedCsp([]))), /\/: script-src lists no 'sha256-…' hash/],
  ['no script-src at all', response(200, csp("default-src 'self'")), /\/: the policy has no script-src/],
  ['a redirect instead of the page', response(308, ['Location', '/craft/']), /\/: answered 308 \(Location: \/craft\/\), not 200/],
  ['Deployment Protection refuses the request', response(401, csp(GOOD)), /\/: answered 401, not 200 .*protection-bypass/],
]

for (const [name, fixture, expected] of failures) {
  test(`fails: ${name}`, () => {
    const problems = liveCspProblems('/', fixture)
    assert.ok(problems.length > 0, 'expected at least one problem')
    assert.match(problems.join('\n'), expected)
  })
}

/** A local server that answers each path with the given status and header lines. */
async function serve(answers, seen = []) {
  const server = createServer((req, res) => {
    seen.push({ path: req.url, bypass: req.headers['x-vercel-protection-bypass'] })
    const answer = answers[req.url] ?? { status: 404, headers: [] }
    // A header given twice goes out as two separate lines, as a misconfigured edge would send it.
    const grouped = new Map()
    for (const [key, value] of answer.headers) grouped.set(key, [...(grouped.get(key) ?? []), value])
    for (const [key, values] of grouped) res.setHeader(key, values.length === 1 ? values[0] : values)
    res.statusCode = answer.status
    res.end('<!doctype html>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return { base: `http://127.0.0.1:${port}`, seen, close: () => new Promise((resolve) => server.close(resolve)) }
}

const allow = (value) => ['Connection-Allowlist', value]

test('the Connection-Allowlist is checked on CRAFT and ARTIST, not on the hub (ESCSUITE-512)', () => {
  assert.deepEqual([...LIVE_CONNECTION_ALLOWLIST_PATHS], ['/craft/', '/artist/'])
  assert.deepEqual(livePageProblems('/craft/', response(200, csp(GOOD), allow(CONNECTION_ALLOWLIST))), [])
  // Insignificant spacing is not a failure: the value is compared parsed.
  assert.deepEqual(livePageProblems('/artist/', response(200, csp(GOOD), ['connection-allowlist', ' (  response-origin ) '])), [])
  assert.deepEqual(livePageProblems('/', response(200, csp(GOOD))), [], 'the hub needs none')
  // A page that is not a 200 reports that, not a missing header as well.
  assert.equal(livePageProblems('/craft/', response(404)).length, 1)
})

const allowlistFailures = [
  ['no Connection-Allowlist', [], /\/craft\/: no Connection-Allowlist header/],
  ['two header lines', [allow(CONNECTION_ALLOWLIST), allow(CONNECTION_ALLOWLIST)], /2 Connection-Allowlist header lines, not 1/],
  ['a malformed value (Chromium then blocks everything)', [allow("('self')")], /Connection-Allowlist not a Structured Field List/],
  ['a value that allows WebRTC', [allow('(response-origin);webrtc=allow')], /webrtc="allow" allows webrtc/],
  ['a report-to endpoint', [allow('(response-origin);report-to=e')], /report-to sends violation reports/],
  ['another origin', [allow('(response-origin "https://other.example")')], /is "\(response-origin \\"https:\/\/other\.example\\"\)", not "\(response-origin\)"/],
]

for (const [name, headers, expected] of allowlistFailures) {
  test(`fails: ${name} on /craft/ (ESCSUITE-512)`, () => {
    const problems = liveConnectionAllowlistProblems('/craft/', response(200, csp(GOOD), ...headers))
    assert.ok(problems.length > 0, 'expected at least one problem')
    assert.match(problems.join('\n'), expected)
    assert.deepEqual(livePageProblems('/craft/', response(200, csp(GOOD), ...headers)), problems)
  })
}

const pageHeaders = (path) => [
  ['Content-Security-Policy', GOOD],
  ...(LIVE_CONNECTION_ALLOWLIST_PATHS.includes(path) ? [['Connection-Allowlist', CONNECTION_ALLOWLIST]] : []),
]
const allGood = Object.fromEntries(LIVE_CSP_PATHS.map((path) => [path, { status: 200, headers: pageHeaders(path) }]))

test('checkLiveCsp passes a deployment that serves every page its hashed policy, and sends the bypass secret', async () => {
  const server = await serve(allGood)
  try {
    const results = await checkLiveCsp(server.base, { bypassSecret: 'fixture-bypass', attempts: 1 })
    assert.deepEqual(results.map((r) => [r.path, r.problems]), LIVE_CSP_PATHS.map((path) => [path, []]))
    assert.deepEqual(server.seen.map((s) => s.path).sort(), [...LIVE_CSP_PATHS].sort())
    assert.ok(server.seen.every((s) => s.bypass === 'fixture-bypass'))
  } finally {
    await server.close()
  }
})

test('checkLiveCsp counts duplicate header lines that Node would merge', async () => {
  const server = await serve({
    ...allGood,
    '/artist/': { status: 200, headers: [...pageHeaders('/artist/'), ['Content-Security-Policy', GOOD]] },
  })
  try {
    const results = await checkLiveCsp(server.base, { attempts: 1 })
    const artist = results.find((r) => r.path === '/artist/')
    assert.match(artist.problems.join('\n'), /2 Content-Security-Policy policies, not 1/)
    assert.ok(server.seen.every((s) => s.bypass === undefined), 'no bypass header without a secret')
  } finally {
    await server.close()
  }
})

test('checkLiveCsp retries a page until it passes', async () => {
  let calls = 0
  const flaky = await new Promise((resolve) => {
    const s = createServer((req, res) => {
      calls += 1
      if (calls === 1) res.statusCode = 404
      else res.setHeader('Content-Security-Policy', GOOD)
      res.end()
    })
    s.listen(0, '127.0.0.1', () => resolve(s))
  })
  try {
    const base = `http://127.0.0.1:${flaky.address().port}`
    const results = await checkLiveCsp(base, { paths: ['/'], attempts: 3, delayMs: 0 })
    assert.deepEqual(results, [{ path: '/', problems: [] }])
    assert.equal(calls, 2)
  } finally {
    await new Promise((resolve) => flaky.close(resolve))
  }
})

test('the CLI exits non-zero naming each failing page', async () => {
  const server = await serve({
    ...allGood,
    '/craft/': { status: 200, headers: [['Content-Security-Policy', UNSAFE], ['Connection-Allowlist', CONNECTION_ALLOWLIST]] },
    '/artist/': { status: 200, headers: [['Content-Security-Policy', GOOD]] },
  })
  try {
    const env = { ...process.env, LIVE_CSP_ATTEMPTS: '1', VERCEL_AUTOMATION_BYPASS_SECRET: '' }
    await assert.rejects(run(process.execPath, [cli, server.base], { env }), (error) => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /\/craft\/: script-src allows 'unsafe-inline'/)
      assert.match(error.stderr, /\/artist\/: no Connection-Allowlist header/)
      return true
    })
  } finally {
    await server.close()
  }
})

test('the CLI skips a preview with a notice when there is no bypass secret, and checks it when there is one', async () => {
  const server = await serve(allGood)
  try {
    const env = { ...process.env, LIVE_CSP_ATTEMPTS: '1', VERCEL_AUTOMATION_BYPASS_SECRET: '' }
    const skipped = await run(process.execPath, [cli, server.base, '--preview'], { env })
    assert.match(skipped.stdout, /^::notice::.*VERCEL_AUTOMATION_BYPASS_SECRET/m)
    assert.equal(server.seen.length, 0, 'a skipped preview is not requested at all')

    const checked = await run(process.execPath, [cli, server.base, '--preview'], {
      env: { ...env, VERCEL_AUTOMATION_BYPASS_SECRET: 'fixture-bypass' },
    })
    assert.match(checked.stdout, /✅.*Connection-Allowlist: \(response-origin\)/)
    assert.doesNotMatch(checked.stdout, /fixture-bypass/, 'the secret is never printed')
    assert.equal(server.seen.length, LIVE_CSP_PATHS.length)
  } finally {
    await server.close()
  }
})

test('the CLI never prints the bypass secret, even when the check fails', async () => {
  const secret = 'fixture-bypass-must-not-print'
  const refused = await serve(Object.fromEntries(LIVE_CSP_PATHS.map((path) => [path, { status: 401, headers: [] }])))
  // A port nothing listens on: the request itself fails.
  const unreachable = await serve({})
  const unreachableBase = unreachable.base
  await unreachable.close()
  try {
    const env = { ...process.env, LIVE_CSP_ATTEMPTS: '1', VERCEL_AUTOMATION_BYPASS_SECRET: secret }
    for (const base of [refused.base, unreachableBase]) {
      await assert.rejects(run(process.execPath, [cli, base, '--preview'], { env }), (error) => {
        assert.equal(error.code, 1)
        assert.match(error.stderr, /\/craft\//)
        assert.doesNotMatch(`${error.stdout}${error.stderr}`, new RegExp(secret))
        return true
      })
    }
    assert.ok(refused.seen.every((s) => s.bypass === secret))
  } finally {
    await refused.close()
  }
})

test('the CLI refuses a missing or non-http base URL', async () => {
  const env = { ...process.env, LIVE_CSP_ATTEMPTS: '1' }
  for (const args of [[], ['not a url'], ['ftp://example.test']]) {
    await assert.rejects(run(process.execPath, [cli, ...args], { env }), (error) => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /base URL/)
      return true
    })
  }
})
