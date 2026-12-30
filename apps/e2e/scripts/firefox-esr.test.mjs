/**
 * ESCSUITE-736: the Firefox ESR check (`firefox-esr.mjs`, `firefox-bidi.mjs`),
 * without a Firefox: the pin, what `install` refuses, how a played-back file
 * is judged, and what the job summary says of a failure. The real run is the
 * Nightly's `firefox-esr` job; `scripts/firefox-esr-nightly.test.mjs` guards
 * its wiring.
 *
 *   node --test scripts/firefox-esr.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Firefox, userJs, waitFor } from './firefox-bidi.mjs'
import { PIN, download, preferences, problemWith, summary, twice } from './firefox-esr.mjs'

const BYTES = Buffer.from('an archive')
const GOOD = { url: 'https://example.test/firefox.tar.xz', sha256: createHash('sha256').update(BYTES).digest('hex') }
const answer = (bytes, ok = true) => ({ ok, status: ok ? 200 : 503, arrayBuffer: async () => bytes })

test('the pin names one ESR in Mozilla’s archive, and its checksum', () => {
  assert.match(PIN.version, /^\d+(\.\d+)+esr$/)
  assert.equal(PIN.url, `https://archive.mozilla.org/pub/firefox/releases/${PIN.version}/linux-x86_64/en-US/firefox-${PIN.version}.tar.xz`)
  assert.match(PIN.sha256, /^[0-9a-f]{64}$/)
})

test('a download with another checksum is refused, and not tried again', async () => {
  let calls = 0
  const get = async () => (calls++, answer(Buffer.from('something else')))
  await assert.rejects(download(GOOD, { get, pause: 0 }), /has SHA-256 [0-9a-f]{64}, not the pinned/)
  assert.equal(calls, 1)
})

test('a failed download is tried three times', async () => {
  let calls = 0
  await assert.rejects(download(GOOD, { get: async () => (calls++, answer(BYTES, false)), pause: 0 }), /answered 503/)
  assert.equal(calls, 3)
  const flaky = async () => { if (++calls < 6) throw new Error('reset'); return answer(BYTES) }
  assert.deepEqual(await download(GOOD, { get: flaky, pause: 0 }), BYTES)
})

test('Firefox is given no way off this computer', () => {
  const prefs = preferences('/downloads')
  assert.equal(prefs['network.proxy.type'], 1)
  assert.equal(prefs['network.proxy.ssl'], '127.0.0.1')
  assert.equal(prefs['network.proxy.no_proxies_on'], 'localhost')
  assert.equal(userJs({ 'a.b': true, 'c.d': 'x"y' }), 'user_pref("a.b", true);\nuser_pref("c.d", "x\\"y");\n')
})

test('a file with no picture, a black one, or no sound where there should be some is a failure', () => {
  const good = { width: 1920, height: 1080, brightest: 255, loudest: 0.4 }
  assert.equal(problemWith(good, true), null)
  assert.equal(problemWith({ ...good, loudest: 0 }, false), null)
  assert.match(problemWith({ ...good, width: 0 }, true), /no picture/)
  assert.match(problemWith({ ...good, brightest: 16 }, true), /black/)
  assert.match(problemWith({ ...good, loudest: 0 }, true), /silent/)
})

test('the summary names what worked before a failure, on one table row each', () => {
  const text = summary({
    pinned: '153.9.0esr',
    version: '153.9.0',
    places: [{ place: 'Combined build', steps: [{ step: 'Export WebM', detail: '640x360', worked: true }, { step: 'Export MP4', detail: 'a | b \\| c', worked: false }], failure: 'Timed out | waiting\nfor it' }],
  })
  assert.match(text, /^## Firefox ESR 153\.9\.0esr \(the browser says 153\.9\.0\)$/m)
  assert.match(text, /^\| Combined build \| Export WebM \| Works: 640x360 \|$/m)
  assert.match(text, /^\| Combined build \| Export MP4 \| Does not work: a \\\| b \\\\\\\| c \|$/m)
  assert.match(text, /^\| Combined build \| After that \| \*\*Failed\*\*: Timed out \\\| waiting for it \|$/m)
})

test('a place that fails gets one more try, and both are kept', async () => {
  const taking = (...failures) => async (place) => ({ place, failure: failures.shift() })
  assert.deepEqual(await twice('Here', taking(null)), [{ place: 'Here', failure: null }])
  assert.deepEqual(await twice('Here', taking('no', null)), [
    { place: 'Here', failure: 'no' },
    { place: 'Here, second try', failure: null },
  ])
  assert.equal((await twice('Here', taking('no', 'still no', null))).at(-1).failure, 'still no')
})

test('waiting gives up by name', async () => {
  await assert.rejects(waitFor('the moon', () => false, 20, 5), /Timed out after 0\.02 s waiting for the moon/)
})

test('a browser that will not start says why', { skip: process.platform === 'win32' }, async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'firefox-esr-test-'))
  try {
    const binary = path.join(folder, 'firefox')
    writeFileSync(binary, '#!/bin/sh\necho "no DISPLAY environment variable specified" >&2\nexit 1\n', { mode: 0o755 })
    await assert.rejects(Firefox.launch(binary, folder, {}), /Firefox exited with 1:\nno DISPLAY/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

/** A stand-in Firefox: a process that says it listens on `url`, and a server there giving `reply` to the first message. */
async function standIn(reply, use) {
  const folder = mkdtempSync(path.join(tmpdir(), 'firefox-esr-test-'))
  const sockets = []
  const server = createServer().on('upgrade', ({ headers }, socket) => {
    sockets.push(socket)
    socket.on('error', () => {})
    const accept = createHash('sha1').update(`${headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    const text = Buffer.from(JSON.stringify({ id: 1, ...reply }))
    socket.once('data', () => socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text])))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const pidFile = path.join(folder, 'pid')
  const pid = () => Number(readFileSync(pidFile, 'utf8'))
  try {
    const binary = path.join(folder, 'firefox')
    writeFileSync(binary, `#!/bin/sh\necho $$ > "${pidFile}"\necho "WebDriver BiDi listening on ws://127.0.0.1:${server.address().port}" >&2\nexec sleep 60\n`, { mode: 0o755 })
    await use({ launch: () => Firefox.launch(binary, folder, {}), pid })
  } finally {
    try { process.kill(pid(), 'SIGKILL') } catch { /* already gone */ }
    for (const socket of sockets) socket.destroy()
    server.close()
    rmSync(folder, { recursive: true, force: true })
  }
}
const running = (pid) => { try { return process.kill(pid, 0) } catch { return false } }

test('a browser that refuses a session is not left running', { skip: process.platform === 'win32' }, () =>
  standIn({ type: 'error', error: 'session not created', message: 'no' }, async ({ launch, pid }) => {
    await assert.rejects(launch(), /session\.new: session not created: no/)
    await waitFor('the browser to be gone', () => !running(pid()), 5_000, 20)
  }))

test('closing a browser that crashed returns at once', { skip: process.platform === 'win32', timeout: 10_000 }, () =>
  standIn({ type: 'success', result: { capabilities: { browserVersion: '1.0' } } }, async ({ launch, pid }) => {
    const firefox = await launch()
    assert.equal(firefox.version, '1.0')
    process.kill(pid(), 'SIGSEGV')
    await waitFor('the crash', () => !running(pid()), 5_000, 20)
    await firefox.close()
  }))
