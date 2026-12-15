import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-597: the Loop button's tooltip read `Loop Playback On/Off (L)` but no
 * L key was bound, so pressing it did nothing. The tooltip still names L, so
 * pressing L must turn loop on, and pressing it again must turn it off. The
 * button's title shows the state, so it is read back after each press.
 */

async function openArtist(page: Page): Promise<void> {
  // Vercel Analytics' dev script is a third-party host: never reached from a test.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
}

test.describe('ESCSUITE-597: the Loop tooltip names L, and L toggles loop', () => {
  test('pressing L turns loop on, then off', async ({ page }) => {
    await openArtist(page)
    const loop = page.locator('button[title^="Loop Playback"]')
    await expect(loop).toHaveAttribute('title', 'Loop Playback Off (L)')

    // Focus is on the page body, not a field, so the key reaches the shortcuts.
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    // Unshifted L: the tooltip prints the letter in capitals, as the shortcut sheet does.
    await page.keyboard.press('l')
    await expect(loop).toHaveAttribute('title', 'Loop Playback On (L)')
    await page.keyboard.press('l')
    await expect(loop).toHaveAttribute('title', 'Loop Playback Off (L)')
  })
})
