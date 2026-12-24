import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-671: on a phone the hub's `/limitations` page was wider than the
 * screen (590px at a 390px viewport), because one paragraph names the speech
 * model's six files with their SHA-256 values, 64 characters with no place to
 * break.
 *
 * The values now wrap. This also checks that each one is still there whole for
 * someone comparing it with their own download: in the page's text, and in
 * what a selection of it copies.
 */
const URL_ = 'http://localhost:5173/limitations'

const manifest = JSON.parse(
  readFileSync(
    new URL('../../../artist/src/core/speechModel/manifest.json', import.meta.url),
    'utf8'
  )
) as { files: { sha256: string }[] }
const hashes = manifest.files.map((file) => file.sha256)

for (const width of [320, 375, 390]) {
  test(`limitations fits a ${width}px screen with each SHA-256 whole`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    await page.goto(URL_)
    await waitForAppReady(page, 'plan')
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Known limitations')

    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth)

    expect(hashes).toHaveLength(6)
    const text = await page.locator('main').innerText()
    for (const hash of hashes) {
      expect(text).toContain(hash)

      const selected = await page.evaluate((wanted) => {
        const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent!.includes(wanted)) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          const selection = window.getSelection()!
          selection.removeAllRanges()
          selection.addRange(range)
          return selection.toString()
        }
        return null
      }, hash)
      expect(selected).toContain(hash)
    }
  })
}
