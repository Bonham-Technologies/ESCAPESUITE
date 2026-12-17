import { defineConfig, devices } from '@playwright/test'
import { NO_LOCAL_FILE_PICKERS } from './utils/filePickers'

const isCI = !!process.env.CI

/**
 * ESCSUITE-607: the `@speech-model` suite. "Transcribe to captions" with a
 * speech model folder the user brings: real Whisper, real speech, network off.
 *
 * It needs the model folder, which is never committed (the owner's approved
 * scope: users bring the documented files themselves; nothing is
 * redistributed). `node scripts/speech-model-fixture.mjs` assembles it under
 * `.speech-model/`, checking every file's SHA-256, and the global setup below
 * refuses to run without it. CI's `speech-model` job restores it from its
 * cache, or fetches it, before the network-off tests start.
 *
 * Needs both builds: `pnpm build:standalone` (the offline file, opened from
 * `file://`) and `pnpm build:deploy` (the hosted layout, served here on 5190
 * by `scripts/serve-dist.mjs` with the hosted Content-Security-Policy).
 *
 * - `standalone-chromium`: the offline ARTIST file from disk, offline from the
 *   first request (`tests/standalone/air-gapped.spec.ts`, its `@speech-model`
 *   test, under the offline policy's guard).
 * - `production-chromium`, `production-firefox`, `production-webkit`: the
 *   hosted layout, offline once the page has loaded
 *   (`tests/speech-model/cross-browser.spec.ts`), and in Chromium the
 *   network-silence check (`tests/production/network-silence.spec.ts`).
 * - `timing-chromium`: ten minutes of speech in under ten minutes
 *   (`tests/speech-model/ten-minutes.spec.ts`), alone, with no retries.
 *
 * Every other config skips `@speech-model` tests and `tests/speech-model/`.
 */
const chromium = { ...devices['Desktop Chrome'], launchOptions: { args: [NO_LOCAL_FILE_PICKERS] } }

export default defineConfig({
  testDir: './tests',
  grep: /@speech-model/,
  globalSetup: './scripts/speech-model-global-setup.ts',
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  // One browser at a time: Whisper takes every core it is given.
  workers: 1,
  reporter: [['html', { outputFolder: 'playwright-report-speech-model', open: 'never' }], ['list']],

  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'standalone-chromium',
      testMatch: 'standalone/air-gapped.spec.ts',
      use: chromium,
    },
    {
      name: 'production-chromium',
      testMatch: ['speech-model/cross-browser.spec.ts', 'production/network-silence.spec.ts'],
      use: chromium,
    },
    {
      name: 'production-firefox',
      testMatch: 'speech-model/cross-browser.spec.ts',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'production-webkit',
      testMatch: 'speech-model/cross-browser.spec.ts',
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'timing-chromium',
      testMatch: 'speech-model/ten-minutes.spec.ts',
      retries: 0,
      use: chromium,
    },
  ],

  webServer: {
    command: 'node scripts/serve-dist.mjs --port 5190',
    port: 5190,
    reuseExistingServer: !isCI,
    timeout: 30000,
  },
})
