#!/usr/bin/env node

/**
 * ESCSUITE-737: turn off screen, camera and microphone capture in the browser
 * under test, as the CIS Google Chrome benchmark's Level 2 does, and turn it on
 * again. Only those three settings, not the rest of the benchmark.
 *
 *   node scripts/cis-policy.mjs install
 *   node scripts/cis-policy.mjs install --allowlist
 *   node scripts/cis-policy.mjs remove
 *
 * `--allowlist` keeps the three off and adds what an administrator would add so
 * that the suite can record: its two addresses, in the list each setting has.
 *
 * Linux only, and machine-wide until `remove`, like `stig-policy.mjs`, whose
 * folder and functions it uses. It has a file of its own there and touches no
 * other. Remove the STIG's first: the two were never measured together.
 */

import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADDRESSES, MANAGED_DIR, install, remove } from './stig-policy.mjs'

export const CIS_NAME = 'escapesuite-chrome-cis.json'

/** Each capture setting and the setting that lists the addresses it does not apply to. */
export const CAPTURE_POLICIES = {
  ScreenCaptureAllowed: 'ScreenCaptureAllowedByOrigins',
  VideoCaptureAllowed: 'VideoCaptureAllowedUrls',
  AudioCaptureAllowed: 'AudioCaptureAllowedUrls',
}

/** The three settings off, and with `allowlisted` the suite's addresses let through. */
export const cisPolicy = (allowlisted = false) =>
  Object.fromEntries(
    Object.entries(CAPTURE_POLICIES).flatMap(([setting, list]) => [
      [setting, false],
      ...(allowlisted ? [[list, ADDRESSES]] : []),
    ])
  )

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, option, ...rest] = process.argv.slice(2)
  const known = action === 'install' || (action === 'remove' && option === undefined)
  if (!known || ![undefined, '--allowlist'].includes(option) || rest.length > 0) {
    console.error('Usage: node scripts/cis-policy.mjs install [--allowlist] | remove')
    process.exit(2)
  }
  const where =
    action === 'install' ? install(MANAGED_DIR, cisPolicy(option !== undefined), CIS_NAME) : remove(MANAGED_DIR, CIS_NAME)
  console.log(`${process.argv.slice(2).join(' ')}: ${where}`)
}
