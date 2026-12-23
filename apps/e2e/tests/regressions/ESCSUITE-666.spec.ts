import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-666: a Media Library file's "Add to timeline" (+) and remove (×)
 * buttons had `opacity: 0` until the pointer was over the file. A keyboard user
 * tabbed onto a button they couldn't see, and a touch screen, which has no
 * hover, might never show the only way to put a file on the timeline.
 */
async function importTone(page: Page): Promise<void> {
  // Vercel Analytics' dev script is a third-party host: never reached from a test.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: makeToneWav(1) })
  await expect(page.getByRole('button', { name: 'Add to timeline' })).toHaveCount(1, { timeout: 30_000 })
}

test.describe('ESCSUITE-666: the Media Library buttons show without a mouse', () => {
  test('tabbing to + and × shows them, and Enter on + adds the clip', async ({ page }) => {
    await importTone(page)
    const add = page.getByRole('button', { name: 'Add to timeline' })
    const remove = page.getByRole('button', { name: 'Remove media' })
    const actions = add.locator('..')

    // At rest, with the pointer elsewhere, nothing changes for a mouse user.
    await page.mouse.move(0, 0)
    await expect(actions).toHaveCSS('opacity', '0')

    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab')
      if (await add.evaluate((el) => el === document.activeElement)) break
    }
    await expect(add).toBeFocused()
    await expect(actions).toHaveCSS('opacity', '1')
    await expect(add).toHaveCSS('outline-style', 'solid')
    await expect(add).toHaveCSS('outline-width', '2px')

    await page.keyboard.press('Tab')
    await expect(remove).toBeFocused()
    await expect(actions).toHaveCSS('opacity', '1')
    await expect(remove).toHaveCSS('outline-style', 'solid')

    await page.keyboard.press('Shift+Tab')
    await expect(add).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText(/^1 clip · 1 track$/)).toBeVisible({ timeout: 15_000 })
  })

  test('a mouse click does not leave them showing', async ({ page }) => {
    await importTone(page)
    const add = page.getByRole('button', { name: 'Add to timeline' })
    await add.click()
    await expect(page.getByText(/^1 clip · 1 track$/)).toBeVisible({ timeout: 15_000 })
    await page.mouse.move(0, 0)
    await expect(add.locator('..')).toHaveCSS('opacity', '0')
  })

  test('a screen with no hover always shows them', async ({ browser, browserName }) => {
    // Firefox has no mobile emulation, and touch alone is enough there.
    const context = await browser.newContext({ hasTouch: true, ...(browserName !== 'firefox' && { isMobile: true }) })
    const page = await context.newPage()
    await importTone(page)
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true)

    await expect(page.getByRole('button', { name: 'Add to timeline' }).locator('..')).toHaveCSS('opacity', '1')
    await context.close()
  })
})
