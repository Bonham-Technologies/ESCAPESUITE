#!/usr/bin/env node

/**
 * ESCSUITE-654: put the Chrome STIG's settings where the browser under test
 * reads them, and take them away again.
 *
 *   node scripts/stig-policy.mjs install
 *   node scripts/stig-policy.mjs install --allowlist
 *   node scripts/stig-policy.mjs remove
 *
 * `--allowlist` adds one setting that no finding sets, for the suite's two
 * addresses: what an administrator would add so that saved work is kept
 * (ESCSUITE-729). V-245539 names Chrome's as optional, for approved URLs.
 * Chrome and Edge each have their own name for it (`allowlist`).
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
 *
 * On Windows it writes the same settings to the registry, where Group Policy
 * puts them, for both Google Chrome and Microsoft Edge (`REGISTRY_KEYS`), and
 * `remove` takes away only the settings it writes. It goes by their names: a list
 * goes with everything in it, and a setting of the same name that was there
 * before is replaced, then removed. So use a machine whose browsers have no
 * policy of their own. It needs an administrator.
 */

import { execFileSync } from 'node:child_process'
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

/** The combined build as the STIG suite serves it, and every page opened from disk. */
export const ADDRESSES = ['https://localhost:5191', 'file:///*']

/**
 * The setting that keeps the data of the sites it lists. Edge has Chrome's
 * `CookiesAllowedForUrls` too, but its documentation names `SaveCookiesOnExit`
 * for this, and the one run with only the other name (Edge 159) lost the work.
 */
export const allowlist = (browser) =>
  browser === 'msedge' ? { SaveCookiesOnExit: ADDRESSES } : { CookiesAllowedForUrls: ADDRESSES }

export function install(dir = MANAGED_DIR, policy = chromePolicy(), name = INSTALLED_NAME) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(file, JSON.stringify(policy, null, 2) + '\n', { mode: 0o644 })
  return file
}

export function remove(dir = MANAGED_DIR, name = INSTALLED_NAME) {
  const file = join(dir, name)
  rmSync(file, { force: true })
  return file
}

export const REGISTRY_KEYS = {
  chrome: 'HKLM\\SOFTWARE\\Policies\\Google\\Chrome',
  msedge: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge',
}

/** `reg.exe` arguments that write a policy under one browser's key: a list is a subkey of values 1, 2, ... */
export function registryAdds(key, policy) {
  const add = (at, name, type, data) => ['add', at, '/v', name, '/t', type, '/d', String(data), '/f']
  return Object.entries(policy).flatMap(([name, value]) => {
    if (Array.isArray(value)) return value.map((item, i) => add(`${key}\\${name}`, String(i + 1), 'REG_SZ', item))
    if (typeof value === 'string') return [add(key, name, 'REG_SZ', value)]
    return [add(key, name, 'REG_DWORD', Number(value))]
  })
}

/** `reg.exe` arguments that take away what `registryAdds` writes, and nothing else under the key. */
export function registryDeletes(key, policy) {
  return Object.entries(policy).map(([name, value]) =>
    Array.isArray(value) ? ['delete', `${key}\\${name}`, '/f'] : ['delete', key, '/v', name, '/f']
  )
}

const reg = (args, options = {}) => execFileSync('reg.exe', args, { stdio: ['ignore', 'ignore', 'pipe'], ...options })

function installInRegistry(withAllowlist) {
  removeFromRegistry()
  for (const [browser, key] of Object.entries(REGISTRY_KEYS)) {
    const policy = { ...chromePolicy(), ...(withAllowlist ? allowlist(browser) : {}) }
    for (const args of registryAdds(key, policy)) reg(args)
  }
  return Object.values(REGISTRY_KEYS).join(', ')
}

function removeFromRegistry() {
  for (const [browser, key] of Object.entries(REGISTRY_KEYS)) {
    for (const args of registryDeletes(key, { ...chromePolicy(), ...allowlist(browser) })) {
      // Only what is there: `reg query` fails for a value or subkey that is not.
      try {
        reg(['query', ...args.slice(1, -1)])
      } catch {
        continue
      }
      reg(args)
    }
  }
  return Object.values(REGISTRY_KEYS).join(', ')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, option, ...rest] = process.argv.slice(2)
  const known = action === 'install' || (action === 'remove' && option === undefined)
  if (!known || ![undefined, '--allowlist'].includes(option) || rest.length > 0) {
    console.error('Usage: node scripts/stig-policy.mjs install [--allowlist] | remove')
    process.exit(2)
  }
  const windows = process.platform === 'win32'
  const where =
    action === 'install'
      ? windows
        ? installInRegistry(option !== undefined)
        : install(MANAGED_DIR, { ...chromePolicy(), ...(option ? allowlist('chromium') : {}) })
      : windows
        ? removeFromRegistry()
        : remove()
  console.log(`${process.argv.slice(2).join(' ')}: ${where}`)
}
