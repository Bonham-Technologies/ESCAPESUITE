import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium, expect, type BrowserContext, type Page } from '@playwright/test'
import { NO_LOCAL_FILE_PICKERS } from './filePickers'

/** ESCSUITE-654: what the `tests/stig/` specs share (`playwright.stig.config.ts`). */

const HERE = path.dirname(fileURLToPath(import.meta.url))

export interface StigFinding {
  finding: string
  policy: string | null
  value?: unknown
  state: 'measured' | 'applied' | 'automation-overrides' | 'not-applied'
  why: string
  test?: { file: string; title: string }
}

export const STIG_FINDINGS = (
  JSON.parse(readFileSync(path.join(HERE, '../fixtures/stig/chrome-stig-policy.json'), 'utf8')) as { findings: StigFinding[] }
).findings

/**
 * Which run this is. The suite runs twice, with the same tests and the same
 * launch options: once as the control, on the machine as it is, and once after
 * `scripts/stig-policy.mjs install`. `tests/stig/browser.spec.ts` checks the
 * browser agrees.
 */
export const UNDER_POLICY = process.env.STIG_RUN === 'policy'

/** Where each build is opened from: the offline files from disk, the combined build over HTTPS. */
export const PLACES = {
  'offline files (file://)': {
    craft: pathToFileURL(path.resolve(HERE, '../../craft/dist/index.html')).href,
    artist: pathToFileURL(path.resolve(HERE, '../../artist/dist/index.html')).href,
  },
  'combined build (https://)': {
    craft: 'https://localhost:5191/craft/',
    artist: 'https://localhost:5191/artist/',
  },
} as const

/**
 * Open a browser on a profile folder. Always a profile of its own on disk:
 * Playwright's usual contexts are private windows, which the STIG turns off and
 * which keep nothing anyway. The full browser (`channel: 'chromium'`), because
 * the headless shell reads no managed policy. Without Playwright's
 * `--disable-popup-blocking`, so that pop-ups are blocked as in a real Chrome.
 */
export async function openBrowser(profile: string): Promise<BrowserContext> {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    args: [NO_LOCAL_FILE_PICKERS],
    ignoreDefaultArgs: ['--disable-popup-blocking'],
    // The combined build's certificate is made for the run (`scripts/serve-dist.mjs --https`).
    ignoreHTTPSErrors: true,
    acceptDownloads: true,
    viewport: { width: 1280, height: 720 },
  })
  // A click on something that is not there fails here, not at the end of the test.
  context.setDefaultTimeout(30_000)
  return context
}

/** Every policy `chrome://policy` lists, as `{ name: { value, status } }`. */
export async function policiesInForce(page: Page): Promise<Record<string, { value: string; status: string }>> {
  await page.goto('chrome://policy')
  await expect(page.getByText('DefaultCookiesSetting', { exact: true }).first()).toBeAttached()
  return page.evaluate(() => {
    const found: Record<string, { value: string; status: string }> = {}
    const text = (row: Element, selector: string) => row.shadowRoot?.querySelector(selector)?.textContent?.trim() ?? ''
    const walk = (root: Document | ShadowRoot) => {
      for (const element of root.querySelectorAll('*')) {
        if (element.tagName === 'POLICY-ROW') {
          const value = text(element, '.policy.row .value')
          // The page also lists policies that are not set; those rows have no value.
          if (value) found[text(element, '.policy.row .name')] = { value, status: text(element, '.policy.row .messages') }
        } else if (element.shadowRoot) walk(element.shadowRoot)
      }
    }
    walk(document)
    return found
  })
}
