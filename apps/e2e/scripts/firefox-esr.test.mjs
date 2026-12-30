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
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
    places: [{ place: 'Combined build', steps: [{ step: 'Export WebM', detail: '640x360', worked: true }, { step: 'Export MP4', detail: 'a | b', worked: false }], failure: 'Timed out | waiting\nfor it' }],
  })
  assert.match(text, /^## Firefox ESR 153\.9\.0esr \(the browser says 153\.9\.0\)$/m)
  assert.match(text, /^\| Combined build \| Export WebM \| Works: 640x360 \|$/m)
  assert.match(text, /^\| Combined build \| Export MP4 \| Does not work: a \\\| b \|$/m)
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
