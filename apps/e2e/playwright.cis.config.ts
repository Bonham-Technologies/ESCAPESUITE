import { defineConfig } from '@playwright/test'

/**
 * ESCSUITE-737: the suite in a browser whose organisation turned screen, camera
 * and microphone capture off, as the CIS Google Chrome benchmark's Level 2 does.
 *
 * Run it three times on the two builds the STIG suite uses
 * (`playwright.stig.config.ts` says how to make them), on a machine with a
 * display, or under `xvfb-run`: a browser with no window has no share picker.
 *
 *   CIS_RUN=control xvfb-run -a pnpm exec playwright test --config=playwright.cis.config.ts
 *   sudo node scripts/cis-policy.mjs install
 *   CIS_RUN=policy xvfb-run -a pnpm exec playwright test --config=playwright.cis.config.ts
 *   sudo node scripts/cis-policy.mjs install --allowlist
 *   CIS_RUN=allowlist xvfb-run -a pnpm exec playwright test --config=playwright.cis.config.ts
 *   sudo node scripts/cis-policy.mjs remove
 *
 * No retries, as for the STIG: a recording that works only sometimes is the finding.
 */
const run = process.env.CIS_RUN
if (run !== 'control' && run !== 'policy' && run !== 'allowlist') {
  throw new Error('Set CIS_RUN=control, CIS_RUN=policy or CIS_RUN=allowlist (see this file)')
}

export default defineConfig({
  testDir: './tests/cis',
  outputDir: `test-results/cis-${run}`,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  projects: [{ name: 'chromium' }],
  webServer: {
    command: 'node scripts/serve-dist.mjs --port 5191 --https',
    url: 'https://localhost:5191/craft/',
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 30_000,
  },
})
