import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import {
  hiddenTabReadings,
  hideTab,
  hideableTab,
  mediaHeldBack,
  showTab,
  slowEncoderInAHiddenTab,
} from '../../utils/hiddenTab'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-725: "Try a sample project" in a hidden tab. The encode took about
 * 14 seconds, not one, because it waited for the encoder on a page timer, and
 * a browser runs a hidden tab's timers about once a second. It now waits for
 * the encoder's own `dequeue` event.
 *
 * And 15 seconds after that the sample failed, as any import did: Chromium
 * loads no media element in a hidden tab, and the import's deadline ran on. It
 * now counts only the time the page is visible.
 */

/** Frames the encoder may hold before the sample waits (`ENCODE_QUEUE_LIMIT`). */
const QUEUE_LIMIT = 4

async function openArtist(page: Page): Promise<void> {
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  test.skip(!(await page.evaluate(() => typeof VideoEncoder !== 'undefined')), 'This browser has no WebCodecs')
}

test.describe('ESCSUITE-725: the sample project in a hidden tab', () => {
  test.beforeEach(() => test.setTimeout(120_000))

  test('no wait for the encoder sleeps out a throttled timer', async ({ page }) => {
    await slowEncoderInAHiddenTab(page)
    await openArtist(page)

    await page.getByRole('button', { name: 'Try a sample project' }).click()
    await expect(page.getByText('Sample clip.webm').first()).toBeVisible({ timeout: 90_000 })

    const { ranOut, deepest } = await hiddenTabReadings(page)
    expect(deepest, 'the encoder fell behind, so the sample had to wait').toBeGreaterThan(QUEUE_LIMIT)
    expect(ranOut, 'waits that slept a whole throttled timer').toBe(0)
  })

  test('a tab left hidden for a minute finishes the sample when it is shown again', async ({ page }) => {
    await page.clock.install()
    await hideableTab(page)
    await openArtist(page)

    await page.getByRole('button', { name: 'Try a sample project' }).click()
    await hideTab(page)
    await expect.poll(() => mediaHeldBack(page), { message: 'the import has started', timeout: 60_000 }).toBeGreaterThan(0)
    await page.clock.fastForward(60_000)
    await expect(page.getByRole('button', { name: 'Making the sample…' })).toBeVisible()

    await showTab(page)
    await expect(page.getByText('Sample clip.webm').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText("Couldn't make the sample project.")).toHaveCount(0)
  })
})
