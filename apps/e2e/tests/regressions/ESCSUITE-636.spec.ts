import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-636: the user guide (`docs/user/*.md`) writes its links to the
 * hub and the apps as full https://escapesuite.tech addresses, and the hub's
 * /docs pages kept them as written. On a self-hosted or intranet copy those
 * links left the copy for the hosted site (or went nowhere on an air-gapped
 * network). The hub now writes them origin-relative, so they stay on
 * whichever copy serves the page; the single-file offline docs keep them
 * absolute (offlineDocs.test.ts, standalone/offline-docs.spec.ts).
 *
 * Reads each link's href only; no page behind a link is opened.
 */

const HUB = 'http://localhost:5173'
const HOSTED = /^https:\/\/escapesuite\.tech(?:[/?#:]|$)/i

/** The user guide pages that link the hosted site in their Markdown. */
const PAGES = [
  '/docs',
  '/docs/getting-started',
  '/docs/captions',
  '/docs/editing',
  '/docs/export',
  '/docs/faq',
  '/docs/offline',
  '/docs/privacy',
  '/docs/recording',
]

test.describe('ESCSUITE-636: the user guide links stay on this copy', () => {
  for (const path of PAGES) {
    test(`${path} links nothing on escapesuite.tech`, async ({ page }) => {
      await page.goto(`${HUB}${path}`)
      await waitForAppReady(page, 'plan')
      const main = page.getByRole('main')
      await expect(main.getByRole('heading', { level: 1 })).toBeVisible()

      const hrefs = await main.locator('a[href]').evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''))
      expect(hrefs.length).toBeGreaterThan(0)
      expect(hrefs.filter((href) => HOSTED.test(href))).toEqual([])
    })
  }

  test('the getting-started links open the apps on this copy', async ({ page }) => {
    await page.goto(`${HUB}/docs/getting-started`)
    await waitForAppReady(page, 'plan')
    const main = page.getByRole('main')

    await expect(main.getByRole('link', { name: 'escapesuite.tech/craft' })).toHaveAttribute('href', '/craft/')
    await expect(main.getByRole('link', { name: 'escapesuite.tech/artist' })).toHaveAttribute('href', '/artist/')
  })
})
