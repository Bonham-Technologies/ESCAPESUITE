import { test, expect, type BrowserContext } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'
import { distFlavour } from '../../utils/distFlavour'
import {
  blockedAttempts,
  loadImage,
  onlyThisSiteSummary,
  openNetworkReadout,
  openSiteList,
  requestCount,
  requestSummary,
  withStylesheetInHead,
} from '../../utils/networkReadout'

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
 *
 * ESCSUITE-608: the intranet build (`pnpm build:intranet`) never asks for the
 * script. CRAFT's and ARTIST's pages carry their code inline, so there the
 * readout starts at "0 requests" and names no analytics at all
 * (`utils/distFlavour.ts`; CI builds only the hosted flavour).
 */

const ORIGIN = 'http://localhost:5190'
const INTRANET = distFlavour() === 'intranet'
const HOST = 'localhost:5190'
const ONLY_THIS_SITE = onlyThisSiteSummary({ allowNone: INTRANET })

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
      const viewSent = INTRANET ? null : page.waitForRequest(`${ORIGIN}/_vercel/insights/view`)
      await page.goto(`${ORIGIN}/${app}/`)
      await waitForAppReady(page, app)
      await viewSent
    })

    test('counts the requests since load by site, analytics named, and updates live', async ({ page }) => {
      const dialog = await openNetworkReadout(page, app)
      if (INTRANET) {
        // No analytics, and the page's code is inline: nothing since load.
        await expect(requestSummary(dialog)).toHaveText('This session: 0 requests')
      } else {
        await expect(requestSummary(dialog)).toHaveText(/^This session: \d+ requests?, all to this site$/)
        const list = await openSiteList(dialog)
        // The analytics script and its page view at least, each counted and named.
        await expect(list.getByRole('listitem')).toHaveCount(1)
        await expect(list.getByRole('listitem')).toHaveText(
          new RegExp(`^${HOST} \\(this site\\): \\d+ requests, (?:[2-9]|\\d{2,}) of them Vercel Web Analytics$`)
        )
      }

      // Live: a request made while the sheet is open moves the count.
      const before = await requestCount(dialog)
      await page.evaluate(() => fetch('./?escsuite-529-probe').then((response) => response.text()))
      await expect.poll(() => requestCount(dialog)).toBe(before + 1)
      await expect(requestSummary(dialog)).toHaveText(/all to this site$/)
      if (INTRANET) {
        // The probe, and no analytics named.
        const list = await openSiteList(dialog)
        await expect(list.getByRole('listitem')).toHaveText([`${HOST} (this site): 1 request`])
      }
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
      await expect(requestSummary(dialog)).toHaveText(ONLY_THIS_SITE)
    })

    test('a blocked image load is a blocked attempt, not a request', async ({ page }) => {
      const dialog = await openNetworkReadout(page, app)
      if (INTRANET) {
        // One request to this site first, so the list by site exists to check.
        await page.evaluate(() => fetch('./?escsuite-608-probe').then((response) => response.text()))
        await expect.poll(() => requestCount(dialog)).toBe(1)
      }
      await expect(blockedAttempts(dialog)).toHaveText('Blocked attempts: 0')
      const before = await requestCount(dialog)

      // Chromium lists a load the policy refused as a resource entry all the same.
      await loadImage(page, `https://${REMOTE}/escsuite-529-pixel.png`)

      await expect(blockedAttempts(dialog)).toHaveText(`Blocked attempts: 1 (${REMOTE})`)
      await expect(requestSummary(dialog)).toHaveText(/all to this site$/)
      expect(await requestCount(dialog)).toBe(before)
      const list = await openSiteList(dialog)
      await expect(list.getByRole('listitem')).toHaveCount(1)
      await expect(list).not.toContainText(REMOTE)
    })

    test('a redirect the policy refuses partway is a request to this site and a blocked attempt named after it', async ({
      page,
    }) => {
      // Firefox and Safari ignore the Connection-Allowlist (ESCSUITE-512), so there
      // the CSP is what refuses this redirect, and that is the case shown here.
      // Chromium's allowlist refuses the redirect itself, before the CSP is
      // asked, and reports that to no page API, so the readout cannot count it;
      // the page is served without that header for this test.
      await page.context().route(`${ORIGIN}/${app}/`, async (route) => {
        const response = await route.fetch()
        const headers = { ...response.headers() }
        delete headers['connection-allowlist']
        await route.fulfill({ response, headers })
      })
      const reloaded = await page.goto(`${ORIGIN}/${app}/`)
      expect(reloaded?.headers()['connection-allowlist']).toBeUndefined()
      await waitForAppReady(page, app)

      // This site answers, then sends the image on to another site, which the policy refuses.
      await page.context().route(`${ORIGIN}/escsuite-529-redirect.png`, (route) =>
        route.fulfill({ status: 302, headers: { Location: `https://${REMOTE}/escsuite-529-redirected.png` } })
      )
      const dialog = await openNetworkReadout(page, app)
      await expect(blockedAttempts(dialog)).toHaveText('Blocked attempts: 0')
      const before = await requestCount(dialog)

      await loadImage(page, `${ORIGIN}/escsuite-529-redirect.png`)

      // Chromium names only the address first asked for, on this site; the request did reach it.
      await expect(blockedAttempts(dialog)).toHaveText(`Blocked attempts: 1 (${HOST})`)
      await expect.poll(() => requestCount(dialog)).toBe(before + 1)
      await expect(requestSummary(dialog)).toHaveText(/all to this site$/)
      const list = await openSiteList(dialog)
      await expect(list).not.toContainText(REMOTE)
    })

    test('in Chromium the Connection-Allowlist refuses that redirect first: a request to this site, no blocked attempt (ESCSUITE-512)', async ({
      page,
    }) => {
      // What a Chromium user of the hosted app sees, and what /limitations#network-readout says.
      await page.context().route(`${ORIGIN}/escsuite-529-redirect.png`, (route) =>
        route.fulfill({ status: 302, headers: { Location: `https://${REMOTE}/escsuite-529-redirected.png` } })
      )
      const dialog = await openNetworkReadout(page, app)
      await expect(blockedAttempts(dialog)).toHaveText('Blocked attempts: 0')
      const before = await requestCount(dialog)

      await loadImage(page, `${ORIGIN}/escsuite-529-redirect.png`)

      await expect.poll(() => requestCount(dialog)).toBe(before + 1)
      await expect(requestSummary(dialog)).toHaveText(/all to this site$/)
      await expect(blockedAttempts(dialog)).toHaveText('Blocked attempts: 0')
      const list = await openSiteList(dialog)
      await expect(list).not.toContainText(REMOTE)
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

for (const app of ['craft', 'artist'] as const) {
  test(`Hosted ${app === 'craft' ? 'ESCAPECRAFT' : 'ESCAPEARTIST'}: an attempt blocked while the page loads is counted, not a request (ESCSUITE-529)`, async ({
    context,
    page,
  }) => {
    await standInAnalytics(context)
    // Asked for by the page's <head>, before the app's scripts run.
    await withStylesheetInHead(page, `${ORIGIN}/${app}/`, `https://${REMOTE}/escsuite-529-early.css`)
    await page.goto(`${ORIGIN}/${app}/`)
    await waitForAppReady(page, app)

    const dialog = await openNetworkReadout(page, app)
    await expect(blockedAttempts(dialog)).toHaveText(`Blocked attempts: 1 (${REMOTE})`)
    await expect(requestSummary(dialog)).toHaveText(ONLY_THIS_SITE)
  })
}

test('the Known limitations page has the readout’s section and the steps it links to', async ({ page }) => {
  await page.goto(`${ORIGIN}/limitations#network-readout`)
  await waitForAppReady(page, 'plan')
  await expect(page.locator('#network-readout')).toBeVisible()
  await expect(page.locator('#network-readout h3')).toHaveText(/request count .* what it can’t see/i)
  await expect(page.locator('#check-it-yourself')).toBeVisible()
})
