import { defineConfig } from '@playwright/test'
import { HOWTO_LAUNCH_ARGS, HOWTO_PORT } from './scripts/howto.mjs'

/**
 * How-to videos (ESCSUITE-596): ESCAPECRAFT records a real tab of the app being
 * shown while Playwright drives it, and the headless ARTIST kit renders the
 * committed ARTIST project over the take. Not a test suite: `pnpm howto` runs
 * it, under Xvfb (`xvfb-run -a pnpm howto`) on a machine with no display. See
 * docs/reference/howto-videos.md.
 *
 * Headed, because headless Chromium refuses tab capture. The one launch
 * argument picks the demo tab when CRAFT asks to share one, in place of the
 * person who would click it; the take is a real capture of that tab, and no
 * flag that substitutes a fake screen or device is ever used
 * (`scripts/howto.test.mjs` checks this file and the specs).
 *
 * Serves the combined `dist/` (`pnpm build:deploy`) on one origin, as the
 * production specs do, so CRAFT, ARTIST and the hub share it.
 */
export default defineConfig({
  testDir: './howto',
  testMatch: '*.howto.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // A take is about twelve seconds, and the render that follows it runs a
  // Chromium of its own.
  timeout: 5 * 60_000,
  reporter: [['list']],
  outputDir: 'howto-out/test-results',

  use: {
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
    baseURL: `http://localhost:${HOWTO_PORT}`,
    launchOptions: { headless: false, args: HOWTO_LAUNCH_ARGS },
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
  },

  webServer: {
    command: `node scripts/serve-dist.mjs --port ${HOWTO_PORT}`,
    port: HOWTO_PORT,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
})
