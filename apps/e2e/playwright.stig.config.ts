import { defineConfig } from '@playwright/test'

/**
 * ESCSUITE-654: the suite in a browser set up to the DISA Chrome STIG.
 *
 * Run it twice, on the same two builds (`pnpm build:intranet` or
 * `build:deploy` for the root `dist/`, then `pnpm build:standalone` for the
 * offline files, in that order: the first rebuilds `apps/*\/dist`):
 *
 *   STIG_RUN=control pnpm exec playwright test --config=playwright.stig.config.ts
 *   sudo node scripts/stig-policy.mjs install
 *   STIG_RUN=policy pnpm exec playwright test --config=playwright.stig.config.ts
 *   sudo node scripts/stig-policy.mjs remove
 *
 * The policy folder is machine-wide, so nothing here installs it by itself.
 * Each test opens its own full Chromium on a profile folder (`utils/stig.ts`).
 * No retries: a take that survives, or is lost, only sometimes is the finding.
 */
const run = process.env.STIG_RUN
if (run !== 'control' && run !== 'policy') throw new Error('Set STIG_RUN=control or STIG_RUN=policy (see this file)')

export default defineConfig({
  testDir: './tests/stig',
  outputDir: `test-results/stig-${run}`,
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
