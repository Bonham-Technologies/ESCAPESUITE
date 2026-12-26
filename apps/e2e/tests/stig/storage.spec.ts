import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'
import {
  ALLOWLISTED,
  BROWSER,
  PLACES,
  STIG_FINDINGS,
  UNDER_POLICY,
  browserVersion,
  closeBrowser,
  openBrowser,
  policiesInForce,
  report,
} from '../../utils/stig'

/**
 * ESCSUITE-729: can a page tell that the browser will delete its data on
 * close? What `navigator.storage` answers under the policy, beside an ordinary
 * browser. It also checks, from the browser's own policy page, that the
 * setting `persistence.spec.ts` measures is in force, or absent in the control.
 *
 * Installed Chrome and Edge do not obey every STIG setting on every machine
 * (some need one that is joined to a domain, and Edge does not have them all),
 * so the settings they ignore are reported, not failed. For Playwright's
 * Chromium, `browser.spec.ts` requires every one.
 */

test('the policy page shows the site data settings of this run', async ({ browserName }, testInfo) => {
  expect(browserName).toBe('chromium')
  const context = await openBrowser(testInfo.outputPath('profile'))
  const page = await context.newPage()
  const version = await browserVersion(page)
  const inForce = await policiesInForce(page)
  await context.close()

  const applied = STIG_FINDINGS.filter(({ state }) => state !== 'not-applied').map(({ policy }) => policy!)
  const ignored = UNDER_POLICY ? applied.filter((name) => !['OK', 'Deprecated'].includes(inForce[name]?.status)) : []
  // Chrome and Edge each have their own name for the setting that keeps the sites it lists.
  const allowlist = BROWSER === 'msedge' ? 'SaveCookiesOnExit' : 'CookiesAllowedForUrls'
  report('policy page', {
    version,
    DefaultCookiesSetting: inForce.DefaultCookiesSetting ?? null,
    [allowlist]: inForce[allowlist] ?? null,
    ignored: ignored.map((name) => `${name}: ${inForce[name]?.status ?? 'not listed'}`),
  })

  if (UNDER_POLICY) expect(inForce.DefaultCookiesSetting).toEqual({ value: '4', status: 'OK' })
  else expect(inForce).not.toHaveProperty('DefaultCookiesSetting')
  if (ALLOWLISTED) {
    expect(inForce[allowlist]).toEqual({ value: '["https://localhost:5191","file:///*"]', status: 'OK' })
  } else expect(inForce).not.toHaveProperty(allowlist)
})

for (const [place, urls] of Object.entries(PLACES)) {
  test(`what a page is told about its storage: ${place}`, async ({ browserName }, testInfo) => {
    expect(browserName).toBe('chromium')
    const context = await openBrowser(testInfo.outputPath('profile'))
    const page = await context.newPage()
    await page.goto(urls.craft)
    await waitForAppReady(page, 'craft')
    const seen = await page.evaluate(async () => {
      const ask = <T,>(question: () => Promise<T>): Promise<T | string> =>
        Promise.resolve().then(question).catch((error: Error) => `${error.name}: ${error.message}`)
      return {
        persisted: await ask(() => navigator.storage.persisted()),
        persist: await ask(() => navigator.storage.persist()),
        quota: await ask(async () => (await navigator.storage.estimate()).quota),
        usage: await ask(async () => (await navigator.storage.estimate()).usage),
      }
    })
    report('storage', { place, version: await browserVersion(page), ...seen })
    await context.close()
    expect(typeof seen.quota).toBe('number')
  })
}

/**
 * ESCSUITE-730: none of the answers above gives the setting away, but the page
 * itself does. The browser still has its copy of it, and the note it left in
 * storage is gone. On Playwright's Chromium the warning must follow the policy.
 * Installed Chrome and Edge are reported, and must only never warn for nothing.
 */
test('the apps warn after the browser closed and deleted their storage', async ({ browserName }, testInfo) => {
  expect(browserName).toBe('chromium')
  const profile = testInfo.outputPath('profile')
  const seen: Record<string, { warned: boolean; transferSize: number }[]> = { craft: [], artist: [] }
  for (let visit = 0; visit < 2; visit++) {
    for (const app of ['craft', 'artist'] as const) {
      // Each app in a browser of its own: the two share the note.
      const context = await openBrowser(`${profile}-${app}`)
      const page = await context.newPage()
      await page.goto(`http://localhost:5192/${app}/`)
      await waitForAppReady(page, app)
      // The app takes two seconds to be sure of a wipe.
      await page.waitForTimeout(2500)
      seen[app].push({
        warned: await page.getByRole('region', { name: 'Saved work warning' }).isVisible(),
        transferSize: await page.evaluate(
          () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).transferSize
        ),
      })
      await closeBrowser(context, `${profile}-${app}`)
    }
  }
  report('warning', seen)
  for (const app of ['craft', 'artist']) {
    expect(seen[app][0].warned, `${app}, first visit`).toBe(false)
    // The allowlist run lists the suite's other addresses, not this one.
    if (!UNDER_POLICY) expect(seen[app][1].warned, `${app}, back in an ordinary browser`).toBe(false)
    else if (BROWSER === 'chromium') expect(seen[app][1].warned, `${app}, back under the policy`).toBe(true)
  }
})
