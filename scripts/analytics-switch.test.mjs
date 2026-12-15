/**
 * The analytics switch every app's vite config reads (ESCSUITE-608).
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyticsSwitch } from './analytics-switch.mjs'

test('unset or empty VITE_ANALYTICS means on: Vercel never sets it', () => {
  assert.equal(analyticsSwitch(undefined), 'on')
  assert.equal(analyticsSwitch(''), 'on')
})

test('on and off are the only values', () => {
  assert.equal(analyticsSwitch('on'), 'on')
  assert.equal(analyticsSwitch('off'), 'off')
})

test('any other value stops the build rather than shipping analytics by mistake', () => {
  for (const value of ['false', '0', 'OFF', 'no', ' off']) {
    assert.throws(() => analyticsSwitch(value), /VITE_ANALYTICS must be "on" or "off"/, value)
  }
})
