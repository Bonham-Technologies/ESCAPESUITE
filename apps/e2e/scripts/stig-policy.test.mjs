/**
 * ESCSUITE-654: the STIG policy file and its installer.
 *
 *   node --test scripts/stig-policy.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  allowlist,
  INSTALLED_NAME,
  REGISTRY_KEYS,
  chromePolicy,
  install,
  readFindings,
  registryAdds,
  registryDeletes,
  remove,
} from './stig-policy.mjs'

const e2e = fileURLToPath(new URL('..', import.meta.url))
const findings = readFindings()

/** Every finding of V2R11 (2025-05-15), from the STIG's own list. */
const V2R11 = [
  221558, 221559, 221561, 221562, 221563, 221564, 221565, 221566, 221567, 221570, 221571, 221572, 221573, 221574,
  221575, 221576, 221577, 221578, 221579, 221580, 221581, 221584, 221586, 221587, 221588, 221590, 221591, 221594,
  221595, 221596, 221597, 221598, 221599, 226401, 226402, 226403, 226404, 241787, 245538, 245539, 275780, 275781,
  275782, 275783, 275784, 275785,
].map((n) => `V-${n}`)

test('the policy file lists all 46 findings, once each', () => {
  assert.equal(V2R11.length, 46)
  assert.deepEqual(findings.map(({ finding }) => finding).sort(), V2R11)
})

test('every finding has a known state and says why', () => {
  for (const { finding, state, why, policy, value } of findings) {
    assert.ok(['measured', 'applied', 'automation-overrides', 'not-applied'].includes(state), `${finding}: ${state}`)
    assert.ok(why?.length > 10, `${finding} has no reason`)
    if (state !== 'not-applied') assert.ok(policy && value !== undefined, `${finding} is applied but has no policy or value`)
  }
})

test('every measured finding names a test that exists, and no other finding names one', () => {
  for (const { finding, state, test: proof } of findings) {
    assert.equal(Boolean(proof), state === 'measured', finding)
    if (proof) assert.ok(readFileSync(join(e2e, proof.file), 'utf8').includes(proof.title), `${finding}: no test "${proof.title}" in ${proof.file}`)
  }
})

test('Chrome is given every setting but the ones marked not-applied', () => {
  const policy = chromePolicy()
  assert.equal(policy.DefaultCookiesSetting, 4)
  // Playwright cannot start a browser with DevTools turned off.
  assert.equal('DeveloperToolsAvailability' in policy, false)
  assert.equal(Object.keys(policy).length, findings.filter(({ state }) => state !== 'not-applied').length)
})

test('install writes one file and remove takes away only that one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stig-'))
  try {
    writeFileSync(join(dir, 'someone-elses.json'), '{}')
    install(dir)
    assert.deepEqual(JSON.parse(readFileSync(join(dir, INSTALLED_NAME), 'utf8')), chromePolicy())
    remove(dir)
    remove(dir)
    assert.deepEqual(readdirSync(dir), ['someone-elses.json'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ESCSUITE-729: the allowlist is not part of the STIG, so a plain install never sets it.
test('the allowlist is only in a policy that asks for it', () => {
  for (const name of ['CookiesAllowedForUrls', 'SaveCookiesOnExit']) {
    assert.equal(name in chromePolicy(), false)
    assert.equal(findings.some(({ policy }) => policy === name), false)
  }
  const dir = mkdtempSync(join(tmpdir(), 'stig-'))
  try {
    install(dir, { ...chromePolicy(), ...allowlist('chromium') })
    const installed = JSON.parse(readFileSync(join(dir, INSTALLED_NAME), 'utf8'))
    assert.deepEqual(installed.CookiesAllowedForUrls, ['https://localhost:5191', 'file:///*'])
    assert.equal(installed.DefaultCookiesSetting, 4)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ESCSUITE-729: on Windows an administrator sets the same policies in the registry.
test('the registry gets numbers and switches as DWORD, text as SZ and a list as numbered values', () => {
  const key = 'HKLM\\SOFTWARE\\Policies\\Test'
  assert.deepEqual(registryAdds(key, { On: true, Off: false, Four: 4, Text: 'a b', List: ['x', 'y'] }), [
    ['add', key, '/v', 'On', '/t', 'REG_DWORD', '/d', '1', '/f'],
    ['add', key, '/v', 'Off', '/t', 'REG_DWORD', '/d', '0', '/f'],
    ['add', key, '/v', 'Four', '/t', 'REG_DWORD', '/d', '4', '/f'],
    ['add', key, '/v', 'Text', '/t', 'REG_SZ', '/d', 'a b', '/f'],
    ['add', `${key}\\List`, '/v', '1', '/t', 'REG_SZ', '/d', 'x', '/f'],
    ['add', `${key}\\List`, '/v', '2', '/t', 'REG_SZ', '/d', 'y', '/f'],
  ])
})

test('the registry clean-up names each value it wrote and never the whole key', () => {
  assert.deepEqual(Object.keys(allowlist('chrome')), ['CookiesAllowedForUrls'])
  assert.deepEqual(Object.keys(allowlist('msedge')), ['SaveCookiesOnExit'])
  for (const [browser, key] of Object.entries(REGISTRY_KEYS)) {
    const policy = { ...chromePolicy(), ...allowlist(browser) }
    const deletes = registryDeletes(key, policy)
    assert.equal(deletes.length, Object.keys(policy).length)
    for (const [verb, at, ...rest] of deletes) {
      assert.equal(verb, 'delete')
      if (at === key) assert.deepEqual([rest[0], rest[2]], ['/v', '/f'])
      else assert.ok(Array.isArray(policy[at.slice(key.length + 1)]), at)
    }
  }
})
