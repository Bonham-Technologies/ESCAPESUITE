#!/usr/bin/env node

/**
 * ESCSUITE-654: put the Chrome STIG's settings where Playwright's Chromium
 * reads them, and take them away again.
 *
 *   node scripts/stig-policy.mjs install
 *   node scripts/stig-policy.mjs remove
 *
 * `fixtures/stig/chrome-stig-policy.json` lists all 46 findings of the STIG,
 * each with one state:
 *   measured              in force, and the named test shows what it does to the suite
 *   applied               in force (tests/stig/browser.spec.ts reads chrome://policy), effect not measured
 *   automation-overrides  in force, but Playwright replaces the behaviour it controls
 *   not-applied           left out; `why` says so
 *
 * Playwright's full Chromium is Chrome for Testing, which reads managed policy
 * from /etc/opt/chrome_for_testing/policies/managed on Linux. That folder is
 * machine-wide: every Chrome for Testing on the machine obeys it until
 * `remove`. This script only ever touches its own file there. It needs write
 * access to the folder (`sudo` on a CI runner).
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const POLICY_FILE = fileURLToPath(new URL('../fixtures/stig/chrome-stig-policy.json', import.meta.url))
export const MANAGED_DIR = '/etc/opt/chrome_for_testing/policies/managed'
export const INSTALLED_NAME = 'escapesuite-chrome-stig.json'

export const readFindings = () => JSON.parse(readFileSync(POLICY_FILE, 'utf8')).findings

/** The findings Chrome is given, in Chrome's own format: `{ PolicyName: value }`. */
export function chromePolicy(findings = readFindings()) {
  return Object.fromEntries(
    findings.filter(({ state }) => state !== 'not-applied').map(({ policy, value }) => [policy, value])
  )
}

export function install(dir = MANAGED_DIR) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, INSTALLED_NAME)
  writeFileSync(file, JSON.stringify(chromePolicy(), null, 2) + '\n', { mode: 0o644 })
  return file
}

export function remove(dir = MANAGED_DIR) {
  const file = join(dir, INSTALLED_NAME)
  rmSync(file, { force: true })
  return file
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = { install, remove }[process.argv[2]]
  if (!action) {
    console.error('Usage: node scripts/stig-policy.mjs install|remove')
    process.exit(2)
  }
  console.log(`${process.argv[2]}: ${action()}`)
}
