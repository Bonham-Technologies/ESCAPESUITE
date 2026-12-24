import { test, expect, type Page } from '@playwright/test'
import { startAndWaitForRecording } from '../../utils/craft'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-669: on a laptop-height window a finished take's row landed below
 * the fold of the CRAFT sidebar, so after Stop nothing on screen changed. The
 * row is now scrolled into view, marked "New" for a few seconds and announced
 * by a polite live region, and none of it touches keyboard focus.
 *
 * The takes are stopped with the S key while the header's Help button holds
 * focus. A pressed Stop button is disabled while the take saves, and the
 * browser may drop its focus for that alone, which would prove nothing.
 *
 * `toBeInViewport` is an IntersectionObserver, so a row clipped by the
 * sidebar's own scroller counts as out of view. It never scrolls by itself,
 * and nothing here clicks a row before it is asserted.
 */

const CRAFT_URL = 'http://localhost:5174'

const LAPTOPS = [
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
]

type ScrollLog = { __sidebarScrolls: number[] }

async function openCraft(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // The e2e browsers have no folder picker (utils/filePickers.ts); Chrome
    // does, and draws the folder setting under the library with it.
    ;(window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker =
      async () => (await navigator.storage.getDirectory()).getDirectoryHandle('picked-folder', { create: true })
    // Every position the sidebar scrolls through: one for a jump, many for a
    // smooth scroll.
    const log: number[] = []
    ;(window as unknown as ScrollLog).__sidebarScrolls = log
    document.addEventListener(
      'scroll',
      (event) => {
        if (event.target instanceof HTMLElement && event.target.matches('aside')) log.push(event.target.scrollTop)
      },
      { capture: true },
    )
  })
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  // Vercel Analytics' dev debug script: served empty, so a CDN hiccup is not a failure here.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }),
  )
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')
  await expect(page.getByRole('region', { name: 'Save recordings to a folder' })).toBeAttached()
}

const playButtons = (page: Page) => page.getByRole('button', { name: /^Play / })
const helpButton = (page: Page) => page.locator('header').getByRole('button', { name: /help/i })
const announcement = (page: Page) => page.locator('aside [aria-live="polite"]').filter({ hasText: /^Saved: / })
const sidebarScrolls = (page: Page) =>
  page.evaluate(() => [...new Set((window as unknown as ScrollLog).__sidebarScrolls)])

/** Record a second of real frames, stopped from the keyboard with Help focused. */
async function recordWithHelpFocused(page: Page, takesBefore: number): Promise<void> {
  await startAndWaitForRecording(page)
  // The take's length, not a settle.
  await page.waitForTimeout(1000)
  // In the stacked layout `main` is the scroller, and pressing Start left it at
  // the recorder, with the library just above. From the top, the row is below
  // the fold in every layout.
  await page.locator('main').evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }))
  await helpButton(page).focus()
  await page.keyboard.press('s')
  await expect(playButtons(page)).toHaveCount(takesBefore + 1, { timeout: 30_000 })
}

async function expectNewestTakeShown(page: Page): Promise<void> {
  const play = playButtons(page).first()
  await expect(play).toBeInViewport({ ratio: 1 })
  const name = ((await play.getAttribute('aria-label')) ?? '').replace(/^Play /, '')
  expect(name).not.toBe('')
  await expect(announcement(page)).toHaveText(`Saved: ${name}`)
  await expect(announcement(page)).toHaveAttribute('aria-atomic', 'true')
  await expect(page.locator('[class*="recordingItem"]').first().getByText('New', { exact: true })).toBeVisible()
  await expect(helpButton(page)).toBeFocused()
}

test.describe('ESCSUITE-669: a finished take is shown and announced', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'The ticket was measured in Chromium; CI runs it there')

  for (const viewport of LAPTOPS) {
    test(`at ${viewport.width}x${viewport.height}, the new row scrolls into view, is announced and leaves focus alone`, async ({
      page,
    }) => {
      test.setTimeout(90_000)
      await page.setViewportSize(viewport)
      await openCraft(page)
      await expect(announcement(page)).toHaveCount(0)
      await recordWithHelpFocused(page, 0)
      await expectNewestTakeShown(page)
      // The sidebar did the scrolling: the page itself has nothing to scroll.
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight),
      ).toBeLessThanOrEqual(0)
      expect((await sidebarScrolls(page)).length, 'a smooth scroll passes through several positions').toBeGreaterThan(1)

      // The mark is brief, and the announcement goes with it.
      await expect(page.locator('aside').getByText('New', { exact: true })).toHaveCount(0, { timeout: 15_000 })
      await expect(announcement(page)).toHaveCount(0)
    })
  }

  test('a second take is shown in its turn, and a reload marks nothing', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize(LAPTOPS[0])
    await openCraft(page)
    await recordWithHelpFocused(page, 0)
    await expectNewestTakeShown(page)

    // Back at the top of the sidebar, where the rows are below the fold again.
    await page.locator('aside').evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }))
    await expect(playButtons(page).first()).not.toBeInViewport()
    await recordWithHelpFocused(page, 1)
    await expectNewestTakeShown(page)
    await expect(page.locator('aside').getByText('New', { exact: true })).toHaveCount(1)

    await page.reload()
    await waitForAppReady(page, 'craft')
    await expect(playButtons(page)).toHaveCount(2)
    await expect(page.locator('aside').getByText('New', { exact: true })).toHaveCount(0)
    await expect(announcement(page)).toHaveCount(0)
    expect(await sidebarScrolls(page)).toEqual([])
  })

  test('in the stacked layout (600 px wide), the new row is shown too', async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 600, height: 800 })
    await openCraft(page)
    await recordWithHelpFocused(page, 0)
    await expectNewestTakeShown(page)
  })

  test('with reduced motion the row is there at once', async ({ page }) => {
    test.setTimeout(90_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize(LAPTOPS[0])
    await openCraft(page)
    await recordWithHelpFocused(page, 0)
    await expectNewestTakeShown(page)
    expect(await sidebarScrolls(page), 'one jump, no positions in between').toHaveLength(1)
    // Unmarking is a colour change; it does not animate either.
    const row = page.locator('[class*="recordingItem"]').first()
    expect(await row.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s')
  })
})
