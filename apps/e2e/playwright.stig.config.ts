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
 * A third run, `STIG_RUN=allowlist` after `install --allowlist`, adds the one
 * setting an administrator can add to keep saved work (ESCSUITE-729).
 *
 * `STIG_BROWSER=chrome` or `msedge` runs the installed browser instead, which
 * is how the Nightly's `stig-windows` job checks real Windows, with the policy
 * in the registry. There only the two specs about saved work run: the other
 * two are about what the suite does while the browser is open.
 *
 * The policy folder is machine-wide, so nothing here installs it by itself.
 * Each test opens its own full Chromium on a profile folder (`utils/stig.ts`).
 * No retries: a take that survives, or is lost, only sometimes is the finding.
 */
const run = process.env.STIG_RUN
if (run !== 'control' && run !== 'policy' && run !== 'allowlist') {
  throw new Error('Set STIG_RUN=control, STIG_RUN=policy or STIG_RUN=allowlist (see this file)')
}
const browser = process.env.STIG_BROWSER ?? 'chromium'
if (browser !== 'chromium' && browser !== 'chrome' && browser !== 'msedge') {
  throw new Error('STIG_BROWSER is chromium (the default), chrome or msedge (see this file)')
}

export default defineConfig({
  testDir: './tests/stig',
  testMatch: browser === 'chromium' ? '*.spec.ts' : ['persistence.spec.ts', 'storage.spec.ts'],
  outputDir: `test-results/stig-${run}`,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      command: 'node scripts/serve-dist.mjs --port 5191 --https',
      url: 'https://localhost:5191/craft/',
      ignoreHTTPSErrors: true,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    // Without a certificate, because Chromium keeps no copy of a page whose
    // certificate it does not trust (ESCSUITE-730, `storage.spec.ts`).
    {
      command: 'node scripts/serve-dist.mjs --port 5192 --revalidate',
      port: 5192,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
})
