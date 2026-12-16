import { test, expect, type Page } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'
import { distFlavour } from '../../utils/distFlavour'

/**
 * ESCSUITE-406: no Vercel Web Analytics record carries the page's query string
 * or fragment.
 *
 * A website that embeds ESCAPEARTIST puts `?title=`, `?project=` (a whole
 * base64 project), `?video=` and the like in the editor's address. Vercel's
 * insights script reports `location.href` with every page view and every
 * custom event, so without the shared `analyticsBeforeSend` hook on each
 * `<Analytics />` mount all of it went to Vercel.
 *
 * Runs against the combined `dist/` from `pnpm build:deploy`: the hosted build,
 * with `<Analytics />` compiled in and `vercel.json`'s CSP enforced. What that
 * layout lacks is Vercel's platform route `/_vercel/insights/script.js` (the
 * script `@vercel/analytics` injects; `serve-dist.mjs` 404s it), so without
 * help nothing would ever be sent and the test would prove nothing. So:
 *
 * - the script request is fulfilled with Vercel's real script, fetched from
 *   its CDN (`INSIGHTS_SCRIPT_URL`) once per worker, so the app's own
 *   `beforeSend` runs through the code it meets on Vercel today. It is fetched
 *   rather than committed because Vercel publishes that script under no
 *   licence (`@vercel/analytics`, which is MIT, only injects it and does not
 *   ship it), and this is how Vercel's own e2e suite for the package gets it
 *   (`apps/nextjs/e2e/utils.ts` in vercel/analytics). When the script cannot
 *   be had for want of the network or the CDN (a network error, or HTTP 403,
 *   408, 429 or 5xx: CI runners have met a 403 from that CDN), the cases are
 *   skipped with the reason and a CI warning, since an outage at Vercel says
 *   nothing about this code; the `beforeSend` and mount unit tests still hold
 *   the hook (ESCSUITE-626). Any other answer that is not 2xx (a 404, say),
 *   and a script that no longer offers `beforeSend`, still fail;
 * - the script skips automated browsers (`navigator.webdriver`), so an init
 *   script reports `false` there, which is all it checks besides a "Headless"
 *   user agent (the Desktop Chrome device's has none);
 * - its `view` and `event` posts are caught, recorded and answered here, so
 *   nothing leaves the machine.
 *
 * Every case first proves records were actually sent, so a broken send path
 * fails it rather than passing it vacuously.
 *
 * ESCSUITE-608: on the intranet build (`pnpm build:intranet`) each case runs
 * the same steps and proves the opposite: the insights script is never asked
 * for and no record is sent, because the build has no analytics runtime. That
 * branch needs no CDN script; PR CI builds only the hosted flavour, and the
 * Nightly runs it on the intranet build (ESCSUITE-631, `utils/distFlavour.ts`).
 */

const ORIGIN = 'http://localhost:5190'
const INTRANET = distFlavour() === 'intranet'

/**
 * Where Vercel serves the Web Analytics script outside a deployment: the
 * non-debug twin of the `script.debug.js` URL `@vercel/analytics` injects in
 * development. On a deployment the same script is served at
 * `/_vercel/insights/script.js`.
 */
const INSIGHTS_SCRIPT_URL = 'https://va.vercel-scripts.com/v1/script.js'

let insightsScript = ''

test.beforeAll(async ({ playwright }) => {
  // The intranet build never asks for the script, so it needs no copy.
  if (INTRANET) return
  const request = await playwright.request.newContext()
  /** Why the last attempt got no script: Vercel's side or the network's. */
  let unavailable = ''
  try {
    for (let attempt = 1; attempt <= 3 && !insightsScript; attempt++) {
      let status: number
      let body: string
      try {
        const response = await request.get(INSIGHTS_SCRIPT_URL, { timeout: 15_000 })
        status = response.status()
        body = await response.text()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // The first line only: Playwright appends its call log to the message.
        unavailable = `network error: ${message.split('\n')[0]}`
        continue
      }
      // An outage or a block by the CDN: worth another try, then a skip.
      if (status === 403 || status === 408 || status === 429 || status >= 500) {
        unavailable = `HTTP ${status}, ${body.length} bytes`
        continue
      }
      // Any other answer that is not 2xx (a 404 or 410: the script moved or
      // is gone) needs a fix here, so it fails rather than skips.
      if (status < 200 || status > 299) {
        throw new Error(
          `Vercel's insights script from ${INSIGHTS_SCRIPT_URL} answered HTTP ${status} ` +
            `(${body.length} bytes)`
        )
      }
      // The script must still offer the hook this suite exercises, or the
      // test would be proving something about a different script. That is a
      // finding, not an outage, so it fails rather than skips.
      if (!body.includes('beforeSend')) {
        throw new Error(
          `Vercel's insights script from ${INSIGHTS_SCRIPT_URL} (HTTP ${status}, ` +
            `${body.length} bytes) has no beforeSend hook`
        )
      }
      insightsScript = body
    }
  } finally {
    await request.dispose()
  }
  if (!insightsScript) {
    const reason =
      `Could not fetch Vercel's insights script from ${INSIGHTS_SCRIPT_URL} ` +
      `(${unavailable}), so the analytics records could not be checked end to end`
    // A workflow command, so the skip shows on the CI run's summary. Its
    // message is one line, with `%` and line breaks escaped as GitHub reads them.
    if (process.env.GITHUB_ACTIONS) {
      const message = reason.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
      console.log(`::warning title=analytics-strip-query skipped::${message}`)
    }
    test.skip(true, reason)
  }
})

const SECRET_TITLE = 'secret-title-406'
const SECRET_FRAGMENT = 'secret-fragment-406'
/** A whole project, base64 encoded, the way an integration host passes one. */
const SECRET_PROJECT = Buffer.from(
  JSON.stringify({ name: 'secret-project-406', tracks: [], clips: [] })
).toString('base64')

/** A 1×1 PNG, so a real import fires ESCAPEARTIST's `Video Imported` event. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

interface InsightsRecord {
  /** `view` or `event`, the endpoint it was posted to. */
  endpoint: string
  /** The request URL, query included. */
  url: string
  /** The raw JSON body. */
  body: string
  /** The page address the record reports. */
  o: string | undefined
  /** The custom event's name, for an `event` record. */
  en: string | undefined
}

interface InsightsCapture {
  records: InsightsRecord[]
  /** Every request for the insights script itself. */
  scriptRequests: string[]
}

/** Serve the real insights script and record everything it posts. */
async function captureInsights(page: Page): Promise<InsightsCapture> {
  const records: InsightsRecord[] = []
  const scriptRequests: string[] = []

  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', {
      configurable: true,
      get: () => false,
    })
  })

  await page.route(`${ORIGIN}/_vercel/insights/**`, async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname === '/_vercel/insights/script.js') {
      scriptRequests.push(request.url())
      await route.fulfill({
        status: 200,
        contentType: 'text/javascript; charset=utf-8',
        body: insightsScript,
      })
      return
    }

    const body = request.postData() ?? ''
    let parsed: { o?: string; en?: string } = {}
    try {
      parsed = JSON.parse(body)
    } catch {
      // Recorded raw all the same: the leak check reads `body`, not `o`.
    }
    records.push({
      endpoint: pathname.replace('/_vercel/insights/', ''),
      url: request.url(),
      body,
      o: parsed.o,
      en: parsed.en,
    })
    await route.fulfill({ status: 200, body: 'OK' })
  })

  return { records, scriptRequests }
}

/**
 * The intranet build's verdict: after a moment for anything late, the
 * insights script was never requested and nothing was posted.
 */
async function expectNoAnalytics(page: Page, { records, scriptRequests }: InsightsCapture): Promise<void> {
  await page.waitForTimeout(1000)
  expect(scriptRequests, 'the intranet build asked for the insights script').toEqual([])
  expect(records.map((r) => `${r.endpoint} ${r.url}`), 'the intranet build sent analytics records').toEqual([])
}

/** Assert no record, URL or body, holds any of `secrets`, and each reports `expectedPage`. */
function expectNoLeak(records: InsightsRecord[], secrets: string[], expectedPage: string): void {
  for (const record of records) {
    for (const secret of secrets) {
      expect(record.url, `${record.endpoint} request URL`).not.toContain(secret)
      expect(record.body, `${record.endpoint} request body`).not.toContain(secret)
    }
    expect(record.o, `${record.endpoint} record's page address`).toBe(expectedPage)
  }
}

test.describe('analytics records carry the page path only (ESCSUITE-406)', () => {
  test('ESCAPEARTIST opened with a host query sends neither the title nor the project', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const capture = await captureInsights(page)
    const { records } = capture

    await page.goto(
      `${ORIGIN}/artist/?title=${SECRET_TITLE}&project=${encodeURIComponent(SECRET_PROJECT)}` +
        `#${SECRET_FRAGMENT}`
    )
    await waitForAppReady(page, 'artist')

    // The page view (the intranet build sends none: checked below).
    if (!INTRANET) {
      await expect
        .poll(() => records.filter((r) => r.endpoint === 'view').length, {
          message: 'the insights script posted no page view',
        })
        .toBeGreaterThan(0)
    }

    // A custom event, from a real import: `trackEvent()` → `track()` →
    // the script's `event` post.
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: 'still.png', mimeType: 'image/png', buffer: PNG_1X1 })
    await expect(page.getByRole('button', { name: 'Add to timeline' })).toBeVisible({
      timeout: 30_000,
    })
    if (INTRANET) {
      await expectNoAnalytics(page, capture)
      return
    }
    await expect
      .poll(() => records.filter((r) => r.en === 'Video Imported').length, {
        message: 'the insights script posted no Video Imported event',
      })
      .toBeGreaterThan(0)

    expectNoLeak(
      records,
      [
        SECRET_TITLE,
        SECRET_PROJECT,
        encodeURIComponent(SECRET_PROJECT),
        // The base64 without its padding, in case only part of it survives.
        SECRET_PROJECT.replace(/=+$/, ''),
        SECRET_FRAGMENT,
      ],
      `${ORIGIN}/artist/`
    )
  })

  for (const { app, path, query } of [
    { app: 'craft', path: '/craft/', query: '?hostOrigin=https%3A%2F%2Fhost.example&tabKey=secret-tab-406' },
    { app: 'plan', path: '/', query: '?ref=secret-ref-406' },
  ] as const) {
    test(`${app === 'craft' ? 'ESCAPECRAFT' : 'ESCAPEPLAN'}'s page view drops the query too`, async ({
      page,
    }) => {
      const capture = await captureInsights(page)
      const { records } = capture

      await page.goto(`${ORIGIN}${path}${query}#${SECRET_FRAGMENT}`)
      await waitForAppReady(page, app)
      if (INTRANET) {
        await expectNoAnalytics(page, capture)
        return
      }

      await expect
        .poll(() => records.filter((r) => r.endpoint === 'view').length, {
          message: 'the insights script posted no page view',
        })
        .toBeGreaterThan(0)

      expectNoLeak(records, ['secret-', 'host.example'], `${ORIGIN}${path}`)
    })
  }
})
