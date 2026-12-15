import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-597: the Loop button's tooltip read `Loop Playback On/Off (L)` but no
 * L key was bound, so pressing it did nothing. A tooltip and a key binding must
 * agree: the button's title either names no key, or pressing that key toggles
 * loop. The test reads the title, and when it names a key presses it and expects
 * the loop state to flip, then flip back. Every browser.
 */

async function openArtist(page: Page): Promise<void> {
  // Vercel Analytics' dev script is a third-party host: never reached from a test.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
}

test.describe('ESCSUITE-597: the Loop tooltip and the key binding agree', () => {
  test('the key the Loop button names toggles loop', async ({ page }) => {
    await openArtist(page)
    const loop = page.locator('button[title^="Loop Playback"]')
    await expect(loop).toHaveAttribute('title', /^Loop Playback Off/)

    const title = (await loop.getAttribute('title')) ?? ''
    const named = /\(([^)]+)\)\s*$/.exec(title)?.[1]
    // A tooltip with no key is consistent with there being no binding.
    if (named === undefined) return
    // Tooltips print a letter key in capitals; pressing it unshifted sends the lower-case key.
    const key = named.length === 1 ? named.toLowerCase() : named

    // Focus is on the page body, not a field, so the key reaches the shortcuts.
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press(key)
    await expect(loop).toHaveAttribute('title', /^Loop Playback On/)
    await page.keyboard.press(key)
    await expect(loop).toHaveAttribute('title', /^Loop Playback Off/)
  })
})
