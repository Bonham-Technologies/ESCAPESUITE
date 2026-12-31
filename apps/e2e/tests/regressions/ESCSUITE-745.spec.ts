import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { expectFocusVisible, measureTabStops } from '../../utils/focusIndicator'

/**
 * ESCSUITE-745: a keyboard could not add the user's own media to ESCAPEARTIST.
 * "Drop media or click to browse" was a div with a click handler and its file
 * input was hidden, so Tab reached neither (WCAG 2.1.1).
 */

const ZONE = 'Drop media or click to browse'

async function tabToZone(page: Page, advance: string) {
  const zone = page.getByRole('button', { name: ZONE, exact: true })
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press(advance)
    if (await zone.evaluateAll(([el]) => el === document.activeElement)) break
  }
  await expect(zone).toBeFocused()
  return zone
}

test('media is added from the keyboard with Enter and with Space', async ({ page, browserName }) => {
  await page.goto(`${ARTIST_URL}?suppressRestore=1`)
  await waitForAppReady(page, 'artist')

  // Held for the whole test, so the browser hands choosers to it before the
  // first press: waitForEvent alone asks too late for a key that follows at once.
  page.on('filechooser', () => {})

  // WebKit moves to buttons with Alt+Tab, as keyboard-navigation.spec.ts does.
  await tabToZone(page, browserName === 'webkit' ? 'Alt+Tab' : 'Tab')

  for (const [key, name] of [
    ['Enter', 'by-enter.wav'],
    ['Space', 'by-space.wav'],
  ]) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press(key)])
    await chooser.setFiles({ name, mimeType: 'audio/wav', buffer: makeToneWav(1) })
    // The library's tile, by its title: the upload's own row shows the name too, before it is imported.
    await expect(page.getByTitle(name, { exact: true })).toBeVisible({ timeout: 30_000 })
  }
})

test('the drop zone still takes a drag and its drop', async ({ page }) => {
  await page.goto(`${ARTIST_URL}?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  const zone = page.getByRole('button', { name: ZONE, exact: true })

  // A real drag from the page, as no browser lets a test drag a file in: it
  // carries no file, so the notice below is the drop handler's answer to it.
  await page.evaluate(() => {
    const source = document.createElement('div')
    source.id = 'drag-source'
    source.draggable = true
    source.textContent = 'drag me'
    source.style.cssText = 'position:fixed;right:0;bottom:0;padding:20px;z-index:99999'
    source.addEventListener('dragstart', (e) => e.dataTransfer?.setData('text/plain', 'x'))
    document.body.append(source)
  })
  await page.locator('#drag-source').dragTo(zone)

  await expect(page.getByText('Only video, image, audio, caption (.srt / .vtt) and .veditor files can be imported.')).toBeVisible()
})

test('the drop zone shows the focus ring', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'measured in Chromium only, as focus-indicator.spec.ts is')
  await page.goto(`${ARTIST_URL}?suppressRestore=1`)
  await waitForAppReady(page, 'artist')

  const stops = await measureTabStops(page, page.locator('div:has(> input[aria-label="Add media files"])'))
  expect(stops.map((stop) => stop.name)).toContain(`button "${ZONE}"`)
  expectFocusVisible(stops, 'the media uploader')
})
