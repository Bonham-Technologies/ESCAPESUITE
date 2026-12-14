import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-572: holding Shift+E repeats the keydown, and each repeat started
 * another Export Frame. A held key now starts one export; only a fresh press
 * starts the next.
 *
 * Every e2e config launches Chromium without the local file pickers
 * (`utils/filePickers.ts`), so an export is a download we can count.
 */

async function openScene(page: Page): Promise<void> {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await seedTextClip(page)
  // Nothing focused, so the key is the editor's.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

test('a held Shift+E starts one Export Frame, not one per repeat', async ({ page }) => {
  await openScene(page)
  let downloads = 0
  page.on('download', () => downloads++)

  // Playwright marks a key pressed again while still down as a repeat.
  await page.keyboard.down('Shift')
  const first = page.waitForEvent('download')
  await page.keyboard.down('E')
  await first
  // The first export is done; the held key now repeats.
  for (let i = 0; i < 3; i++) await page.keyboard.down('E')
  await page.waitForTimeout(1500)
  await page.keyboard.up('E')
  await page.keyboard.up('Shift')

  expect(downloads).toBe(1)

  // A fresh press still exports.
  const second = page.waitForEvent('download')
  await page.keyboard.press('Shift+E')
  await second
  expect(downloads).toBe(2)
})
