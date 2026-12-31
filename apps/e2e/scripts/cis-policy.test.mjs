/**
 * ESCSUITE-737: the three capture settings and their installer.
 *
 *   node --test scripts/cis-policy.test.mjs   (or pnpm test:scripts)
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CIS_NAME, cisPolicy } from './cis-policy.mjs'
import { INSTALLED_NAME, chromePolicy, install, remove } from './stig-policy.mjs'

test('a plain install turns the three captures off and lets no address through', () => {
  assert.deepEqual(cisPolicy(), { ScreenCaptureAllowed: false, VideoCaptureAllowed: false, AudioCaptureAllowed: false })
})

test("the allowlist keeps them off and adds the suite's two addresses to each setting's list", () => {
  const addresses = ['https://localhost:5191', 'file:///*']
  assert.deepEqual(cisPolicy(true), {
    ...cisPolicy(),
    ScreenCaptureAllowedByOrigins: addresses,
    VideoCaptureAllowedUrls: addresses,
    AudioCaptureAllowedUrls: addresses,
  })
})

test("its file stands beside the STIG's, and remove takes away only its own", () => {
  const dir = mkdtempSync(join(tmpdir(), 'cis-'))
  try {
    install(dir)
    install(dir, cisPolicy(), CIS_NAME)
    assert.deepEqual(JSON.parse(readFileSync(join(dir, CIS_NAME), 'utf8')), cisPolicy())
    assert.deepEqual(JSON.parse(readFileSync(join(dir, INSTALLED_NAME), 'utf8')), chromePolicy())
    remove(dir, CIS_NAME)
    assert.deepEqual(readdirSync(dir), [INSTALLED_NAME])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
