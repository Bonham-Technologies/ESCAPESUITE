import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-553: on a 1920px-wide desktop the hub's "Free & open source" paragraphs
 * wrapped one word per line. Their right padding was `calc(100% - 44rem)`, and a
 * percentage padding resolves against the section's width, not the paragraph's
 * 1200px cap, so once the section was wider than about 1900px the padding ate
 * almost the whole paragraph box.
 *
 * At each width the ticket names, both paragraphs must keep a readable text
 * column (at least 600px) and stay a few lines tall.
 */

const PLAN_URL = 'http://localhost:5173'
const WIDTHS = [1280, 1440, 1920, 2560]

for (const width of WIDTHS) {
  test(`"Free & open source" reads as normal paragraphs at ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1080 })
    await page.goto(PLAN_URL)
    await waitForAppReady(page, 'plan')

    const section = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Free & open source' }),
    })
    const paragraphs = section.locator(':scope > p')
    await expect(paragraphs).toHaveCount(2)

    for (const paragraph of await paragraphs.all()) {
      await paragraph.scrollIntoViewIfNeeded()
      const box = await paragraph.evaluate((el) => {
        const style = getComputedStyle(el)
        const textWidth =
          el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        const lineHeight =
          style.lineHeight === 'normal'
            ? parseFloat(style.fontSize) * 1.2
            : parseFloat(style.lineHeight)
        return { textWidth, lines: Math.round(el.clientHeight / lineHeight) }
      })
      expect(box.textWidth, 'text column width in px').toBeGreaterThanOrEqual(600)
      expect(box.lines, 'rendered line count').toBeLessThanOrEqual(6)
    }
  })
}
