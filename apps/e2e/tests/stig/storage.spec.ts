import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'
import { ALLOWLISTED, BROWSER, PLACES, STIG_FINDINGS, UNDER_POLICY, browserVersion, openBrowser, policiesInForce, report } from '../../utils/stig'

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
  if (BROWSER === 'msedge') {
    await page.goto('edge://policy')
    await page.waitForTimeout(4000)
    console.log('PROBE ' + JSON.stringify(await page.evaluate(() => {
      const out: string[] = []
      const walk = (root: Document | ShadowRoot | Element, depth: number) => {
        for (const el of root.children) {
          const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join('')
          if (!['STYLE', 'SCRIPT', 'svg'].includes(el.tagName)) out.push(`${depth}${el.tagName}.${el.className}#${el.id}:${own.slice(0, 60)}`)
          if (el.shadowRoot) walk(el.shadowRoot, depth + 1)
          walk(el, depth + 1)
        }
      }
      walk(document.body, 0)
      return [location.href, ...out.slice(0, 260)]
    })))
  }
  const inForce = await policiesInForce(page)
  await context.close()

  const applied = STIG_FINDINGS.filter(({ state }) => state !== 'not-applied').map(({ policy }) => policy!)
  const ignored = UNDER_POLICY ? applied.filter((name) => !['OK', 'Deprecated'].includes(inForce[name]?.status)) : []
  report('policy page', {
    version,
    DefaultCookiesSetting: inForce.DefaultCookiesSetting ?? null,
    CookiesAllowedForUrls: inForce.CookiesAllowedForUrls ?? null,
    ignored: ignored.map((name) => `${name}: ${inForce[name]?.status ?? 'not listed'}`),
  })

  if (UNDER_POLICY) expect(inForce.DefaultCookiesSetting).toEqual({ value: '4', status: 'OK' })
  else expect(inForce).not.toHaveProperty('DefaultCookiesSetting')
  if (ALLOWLISTED) {
    expect(inForce.CookiesAllowedForUrls).toEqual({ value: '["https://localhost:5191","file:///*"]', status: 'OK' })
  } else expect(inForce).not.toHaveProperty('CookiesAllowedForUrls')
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
