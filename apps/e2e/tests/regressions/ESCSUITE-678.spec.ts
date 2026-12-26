import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-678: the hub's four ways into the tools were buttons that opened them
 * from script, so a middle-click did nothing, there was no address to copy, and
 * without the page's script they were dead. They are links now.
 *
 * `tests/production/prerender.spec.ts` clicks them with JavaScript off, on the
 * built site.
 */
const PLAN_URL = 'http://localhost:5173'
const LINKS = [
  { name: 'Start recording', address: 'http://localhost:5174/' },
  { name: 'Open the editor', address: 'http://localhost:5175/' },
  { name: 'Use ESCAPECRAFT', address: 'http://localhost:5174/' },
  { name: 'Use ESCAPEARTIST', address: 'http://localhost:5175/' },
]

for (const { name, address } of LINKS) {
  test(`"${name}" is a link to its tool, and a middle-click opens it in a new tab`, async ({ page, browserName }) => {
    await page.goto(PLAN_URL)
    await waitForAppReady(page, 'plan')
    const link = page.getByRole('link', { name, exact: true })
    expect(await link.evaluate((el: HTMLAnchorElement) => el.href)).toBe(address)

    // What a middle-click does is the browser's own; one is enough.
    if (browserName !== 'chromium') return
    const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click({ button: 'middle' })])
    await tab.waitForURL(address)
    await expect(page).toHaveURL(`${PLAN_URL}/`)
  })
}
