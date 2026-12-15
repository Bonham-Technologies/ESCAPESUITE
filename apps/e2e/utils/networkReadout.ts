import { expect, type Locator, type Page } from '@playwright/test'

/**
 * The network readout in ESCAPECRAFT's Recording Tips and ESCAPEARTIST's
 * keyboard shortcuts sheet (ESCSUITE-529): the page's own count of its network
 * requests (`packages/shared/src/components/NetworkReadout.tsx`).
 */

/** Open the app's help sheet and answer it. */
export async function openNetworkReadout(page: Page, app: 'craft' | 'artist'): Promise<Locator> {
  if (app === 'craft') {
    await page.getByRole('button', { name: /help - recording tips/i }).click()
    const dialog = page.getByRole('dialog', { name: 'Recording Tips' })
    await expect(dialog).toBeVisible()
    return dialog
  }
  // The toolbar's Shortcuts button rather than `?`, which a focused text field
  // (a selected text clip's inspector) keeps for itself.
  await page.getByRole('button', { name: 'Shortcuts', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' })
  await expect(dialog).toBeVisible()
  return dialog
}

/** The readout's headline, the `<summary>` that opens the list by site. */
export function requestSummary(dialog: Locator): Locator {
  return dialog.locator('summary', { hasText: /^This session: / })
}

/**
 * The headline when every request went to this site. With `allowNone`, also
 * "This session: 0 requests": the intranet build (ESCSUITE-608) has no
 * analytics, and CRAFT's and ARTIST's pages carry their code inline, so a page
 * can show it until it makes its first request.
 */
export function onlyThisSiteSummary({ allowNone = false }: { allowNone?: boolean } = {}): RegExp {
  return allowNone
    ? /^This session: (?:0 requests|\d+ requests?, all to this site)$/
    : /^This session: \d+ requests?, all to this site$/
}

/** The number in "This session: N requests…". */
export async function requestCount(dialog: Locator): Promise<number> {
  const text = await requestSummary(dialog).innerText()
  const match = /^This session: (\d+) requests?/.exec(text)
  if (!match) throw new Error(`Unexpected readout: ${text}`)
  return Number(match[1])
}

/** Open the list by site (a native `<details>`, opened from the keyboard) and answer it. */
export async function openSiteList(dialog: Locator): Promise<Locator> {
  const summary = requestSummary(dialog)
  await summary.focus()
  await summary.press('Enter')
  const list = dialog.getByRole('list', { name: 'Requests by site' })
  await expect(list).toBeVisible()
  return list
}

/** The readout's "Blocked attempts: N (hosts)" line. */
export function blockedAttempts(dialog: Locator): Locator {
  return dialog.getByText(/^Blocked attempts: /)
}

/**
 * Load `address` as an `<img>`, and settle once the load has failed or finished
 * and the page has listed it as a resource entry, as Chromium does even for a
 * load the Content-Security-Policy refused. The page's own observers, started
 * earlier, have seen the entry by then, so a readout that counted it as a
 * request already would. A browser that lists no entry for it settles a second
 * after the load fails.
 */
export async function loadImage(page: Page, address: string): Promise<void> {
  await page.evaluate(
    (target) =>
      new Promise<void>((resolve) => {
        let listed = false
        let settled = false
        const finish = () => {
          if (listed && settled) resolve()
        }
        new PerformanceObserver((list, observer) => {
          if (!list.getEntries().some((entry) => entry.name === target)) return
          observer.disconnect()
          listed = true
          finish()
        }).observe({ type: 'resource', buffered: true })
        const image = new Image()
        image.onload = image.onerror = () => {
          settled = true
          setTimeout(() => {
            listed = true
            finish()
          }, 1000)
          finish()
        }
        image.src = target
      }),
    address
  )
}

/**
 * Serve `url`'s page with a stylesheet from `href` added at the end of its
 * `<head>`, so the page asks for it while still loading, before its scripts run.
 */
export async function withStylesheetInHead(page: Page, url: string, href: string): Promise<void> {
  await page.route((requested) => requested.href === new URL(url).href, async (route) => {
    const response = await route.fetch()
    const html = await response.text()
    // The last </head>: an offline file's inlined scripts can hold the text
    // "</head>" (ARTIST's player page template), and the page's own head ends
    // after them. Editing a script's text would also break its CSP hash.
    const end = html.lastIndexOf('</head>')
    if (end < 0) throw new Error(`No </head> in ${url}`)
    const body = `${html.slice(0, end)}<link rel="stylesheet" href="${href}">${html.slice(end)}`
    await route.fulfill({ response, body })
  })
}
