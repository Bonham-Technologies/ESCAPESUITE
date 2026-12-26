import { test, expect, type Locator, type Page } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'
import { waitForWorker } from '../../utils/serviceWorker'

/**
 * ESCSUITE-730: a warning when the browser looks set to delete saved work.
 *
 * A browser that deletes site data when it closes keeps its HTTP cache, so the
 * next visit finds a page the browser already had and storage that is empty.
 * Here the storage is cleared from outside the page, as the browser does it,
 * with every page closed and the cache left alone. `tests/stig/storage.spec.ts` checks the
 * same against a browser that is really set up that way and really closed.
 *
 * On the server that lets the browser keep a copy of a page, as the hosted
 * site does (`serve-dist.mjs --revalidate`); the suite's usual one does not.
 */

const ORIGIN = 'http://localhost:5192'
const APPS = ['craft', 'artist'] as const

async function visit(page: Page, app: (typeof APPS)[number], query = ''): Promise<void> {
  await page.goto(`${ORIGIN}/${app}/${query}`)
  await waitForAppReady(page, app)
}

const warning = (page: Page) => page.getByRole('region', { name: 'Saved work warning' })

/** The WCAG contrast of the strip's text on its own background. */
const contrast = (strip: Locator) =>
  strip.evaluate((element) => {
    const luminance = (colour: string) => {
      const [r, g, b] = colour.match(/[\d.]+/g)!.map((part) => {
        const c = Number(part) / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const { color, backgroundColor } = getComputedStyle(element)
    const [dim, bright] = [luminance(color), luminance(backgroundColor)].sort((a, b) => a - b)
    return (bright + 0.05) / (dim + 0.05)
  })

for (const app of APPS) {
  for (const theme of ['dark', 'light']) {
    test(`${app}, ${theme}: warns after the browser deleted its storage, until dismissed`, async ({ context }) => {
      const first = await context.newPage()
      await visit(first, app)
      await expect(warning(first)).toHaveCount(0)
      await first.close()

      const page = await context.newPage()
      const session = await context.newCDPSession(page)
      await session.send('Storage.clearDataForOrigin', {
        origin: ORIGIN,
        storageTypes: 'cookies,local_storage,indexeddb,service_workers,cache_storage',
      })
      await visit(page, app)
      await expect(warning(page).getByRole('status')).toContainText('Your browser may delete your work when you close it')
      await expect(warning(page).getByRole('link')).toHaveAttribute('href', '/limitations#stig-browser')
      // The chosen theme went with the rest, so the app is back in its default, dark.
      if (theme === 'light') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
      expect(await contrast(warning(page))).toBeGreaterThan(7)
      await page.screenshot({ path: test.info().outputPath('warning.png') })

      // Everything the app needs still fits under it.
      const box = await warning(page).boundingBox()
      expect(box!.height).toBeLessThan(90)
      expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0)

      // Still there after a reload: nobody has read it yet.
      await page.reload()
      await waitForAppReady(page, app)
      const dismiss = warning(page).getByRole('button', { name: 'Dismiss' })
      await dismiss.focus()
      await page.keyboard.press('Enter')
      await expect(warning(page)).toHaveCount(0)

      await page.reload()
      await waitForAppReady(page, app)
      await expect(warning(page)).toHaveCount(0)
    })
  }
}

test('no warning on ordinary visits: the first, a return, and the other app', async ({ context }) => {
  for (const app of ['craft', 'craft', 'artist', 'artist', 'craft'] as const) {
    const page = await context.newPage()
    await visit(page, app)
    // Longer than the words take to arrive; the region itself is there from the start.
    await expect(warning(page)).toHaveCount(0)
    await page.close()
  }
})

// The later tabs find in the cache the page that the first is still loading.
test('no warning on a first visit in several tabs at once', async ({ browser }) => {
  for (let round = 0; round < 8; round++) {
    const context = await browser.newContext()
    const pages = await Promise.all([1, 2, 3].map(() => context.newPage()))
    await Promise.all(pages.map((page) => visit(page, 'craft')))
    for (const page of pages) await expect(warning(page)).toHaveCount(0)
    await context.close()
  }
})

test('the link opens the section about locked-down browsers', async ({ page }) => {
  await page.goto(`${ORIGIN}/limitations#stig-browser`)
  await expect(page.locator('#stig-browser')).toContainText('DISA Chrome STIG')
})

test('no warning where the offline copy is still there: the storage was not deleted', async ({ page }) => {
  await visit(page, 'craft')
  await waitForWorker(page, ORIGIN, '/craft/')
  // As for someone who last came before there was a note.
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await waitForAppReady(page, 'craft')
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
  await expect(warning(page)).toHaveCount(0)
})
