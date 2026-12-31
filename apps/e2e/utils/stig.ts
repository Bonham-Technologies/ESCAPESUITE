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
 * Which run this is. The suite runs with the same tests and the same launch
 * options as the control, on the machine as it is; after
 * `scripts/stig-policy.mjs install`; and after `install --allowlist`, which
 * lists the suite's addresses as ones whose data is kept (ESCSUITE-729).
 * `tests/stig/browser.spec.ts` and `storage.spec.ts` check the browser agrees.
 */
export const RUN = process.env.STIG_RUN as 'control' | 'policy' | 'allowlist'
export const UNDER_POLICY = RUN === 'policy' || RUN === 'allowlist'
export const ALLOWLISTED = RUN === 'allowlist'

/** Playwright's Chromium, or the Chrome or Edge installed on the machine. */
export const BROWSER = (process.env.STIG_BROWSER ?? 'chromium') as 'chromium' | 'chrome' | 'msedge'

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
 * which keep nothing anyway. The full browser (a `channel`), because
 * the headless shell reads no managed policy. Without Playwright's
 * `--disable-popup-blocking`, so that pop-ups are blocked as in a real Chrome.
 * `options` are the CIS suite's (`utils/cis.ts`): it needs a window.
 */
export async function openBrowser(profile: string, options: { args?: string[]; headless?: boolean } = {}): Promise<BrowserContext> {
  const context = await chromium.launchPersistentContext(profile, {
    channel: BROWSER,
    headless: options.headless,
    args: [NO_LOCAL_FILE_PICKERS, ...(options.args ?? [])],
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

/**
 * Close the browser and check it shut down by itself. Playwright kills one that
 * does not, and a killed browser never gets to delete session-only site data,
 * which would read as "the work survived".
 */
export async function closeBrowser(context: BrowserContext, profile: string): Promise<void> {
  await context.close()
  const { profile: saved } = JSON.parse(readFileSync(path.join(profile, 'Default/Preferences'), 'utf8')) as {
    profile: { exit_type?: string }
  }
  expect(saved.exit_type, 'how the browser says it closed').toBe('Normal')
}

/** The browser and its version, such as `Chrome/140.0.7339.80`. */
export async function browserVersion(page: Page): Promise<string> {
  const session = await page.context().newCDPSession(page)
  const { product } = await session.send('Browser.getVersion')
  await session.detach()
  return product
}

/** One line of what a run saw, for the job's log. */
export function report(what: string, seen: Record<string, unknown>): void {
  console.log(`STIG ${what}: ${JSON.stringify({ browser: BROWSER, run: RUN, ...seen })}`)
}

/** Every policy `chrome://policy` lists, as `{ name: { value, status } }`. */
export async function policiesInForce(page: Page): Promise<Record<string, { value: string; status: string }>> {
  if (BROWSER === 'msedge') return edgePoliciesInForce(page)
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

/** The same from Edge's own page, a plain table that lists only the policies that are set. */
async function edgePoliciesInForce(page: Page): Promise<Record<string, { value: string; status: string }>> {
  await page.goto('edge://policy')
  await expect(page.locator('#main-section h2').first()).toBeAttached()
  const rows = page.locator('#chrome-table .entry').filter({ has: page.locator('a') })
  if (UNDER_POLICY) await expect(rows.first()).toBeAttached()
  // Its columns: name, value, source, applies to, level, status, a button.
  const cells = await rows.evaluateAll((entries) =>
    entries.map((entry) => [...entry.children].map((cell) => cell.textContent?.trim() ?? ''))
  )
  return Object.fromEntries(cells.map(([name, value, , , , status]) => [name, { value, status }]))
}
