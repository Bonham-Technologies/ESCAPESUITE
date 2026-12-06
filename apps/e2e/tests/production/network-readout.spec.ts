import { test, expect, type BrowserContext } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'
import { openNetworkReadout, openSiteList, requestCount, requestSummary } from '../../utils/networkReadout'

/**
 * ESCSUITE-529: hosted ESCAPECRAFT and ESCAPEARTIST show, live, how many
 * network requests the page has made and to which sites, the analytics ones
 * named, and how many attempts the Content-Security-Policy blocked.
 *
 * Runs on the combined `dist/` from `pnpm build:deploy`, served by
 * `scripts/serve-dist.mjs` with the hosted CSP (`connect-src 'self'`). That
 * server 404s Vercel's platform route `/_vercel/insights/script.js`, so here a
 * stand-in script answers it and sends one page view to `/_vercel/insights/view`
 * the way Vercel's does, and the view is answered here too: both are real
 * same-origin requests the page makes, which is what the readout must count
 * and name. (`analytics-strip-query.spec.ts` drives Vercel's real script.)
 */

const ORIGIN = 'http://localhost:5190'
const HOST = 'localhost:5190'

/** `.invalid` never resolves (RFC 2606); anything that did get out is aborted anyway. */
const REMOTE = 'example.invalid'

const INSIGHTS_STAND_IN = `fetch('/_vercel/insights/view', { method: 'POST', body: '{}', keepalive: true })`

async function standInAnalytics(context: BrowserContext): Promise<void> {
  await context.route(`${ORIGIN}/_vercel/insights/script.js`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: INSIGHTS_STAND_IN })
  )
  await context.route(`${ORIGIN}/_vercel/insights/view`, (route) => route.fulfill({ status: 200, body: '' }))
  await context.route(`**://${REMOTE}/**`, (route) => route.abort('blockedbyclient'))
}

for (const app of ['craft', 'artist'] as const) {
  test.describe(`Hosted ${app === 'craft' ? 'ESCAPECRAFT' : 'ESCAPEARTIST'} network readout (ESCSUITE-529)`, () => {
    test.beforeEach(async ({ context, page }) => {
      await standInAnalytics(context)
      const viewSent = page.waitForRequest(`${ORIGIN}/_vercel/insights/view`)
      await page.goto(`${ORIGIN}/${app}/`)
      await waitForAppReady(page, app)
      await viewSent
    })

    test('counts the requests since load by site, analytics named, and updates live', async ({ page }) => {
      const dialog = await openNetworkReadout(page, app)
      await expect(requestSummary(dialog)).toHaveText(/^This session: \d+ requests?, all to this site$/)
      const list = await openSiteList(dialog)
      // The analytics script and its page view at least, each counted and named.
      await expect(list.getByRole('listitem')).toHaveCount(1)
      await expect(list.getByRole('listitem')).toHaveText(
        new RegExp(`^${HOST} \\(this site\\): \\d+ requests, (?:[2-9]|\\d{2,}) of them Vercel Web Analytics$`)
      )

      // Live: a request made while the sheet is open moves the count.
      const before = await requestCount(dialog)
      await page.evaluate(() => fetch('./?escsuite-529-probe').then((response) => response.text()))
      await expect.poll(() => requestCount(dialog)).toBe(before + 1)
      await expect(requestSummary(dialog)).toHaveText(/all to this site$/)
    })

    test('a blocked cross-origin fetch raises "Blocked attempts" and names the host', async ({ page }) => {
      const dialog = await openNetworkReadout(page, app)
      await expect(dialog.getByText(/^Blocked attempts: /)).toHaveText('Blocked attempts: 0')
      const before = await requestCount(dialog)

      const outcome = await page.evaluate(
        (target) => fetch(target).then(() => 'resolved', (error: Error) => `rejected: ${error.name}`),
        `https://${REMOTE}/escsuite-529-probe`
      )
      expect(outcome).toBe('rejected: TypeError')

      await expect(dialog.getByText(/^Blocked attempts: /)).toHaveText(`Blocked attempts: 1 (${REMOTE})`)
      // Refused by the policy, it never became a request.
      expect(await requestCount(dialog)).toBe(before)
      await expect(requestSummary(dialog)).toHaveText(/all to this site$/)
    })

    test('says it is the page’s own report and links to the Known limitations page', async ({ page }) => {
      const dialog = await openNetworkReadout(page, app)
      await expect(dialog.getByText('This is the page’s own report.', { exact: false })).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'What it can’t see' })).toHaveAttribute(
        'href',
        '/limitations#network-readout'
      )
      await expect(dialog.getByRole('link', { name: 'Check for yourself' })).toHaveAttribute(
        'href',
        '/limitations#check-it-yourself'
      )
    })
  })
}

test('the Known limitations page has the readout’s section and the steps it links to', async ({ page }) => {
  await page.goto(`${ORIGIN}/limitations#network-readout`)
  await waitForAppReady(page, 'plan')
  await expect(page.locator('#network-readout')).toBeVisible()
  await expect(page.locator('#network-readout h3')).toHaveText(/request count .* what it can’t see/i)
  await expect(page.locator('#check-it-yourself')).toBeVisible()
})
