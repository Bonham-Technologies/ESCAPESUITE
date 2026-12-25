import { statSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, exportButtonName, openExportDialog, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-674: a finished export said "Export complete!" and closed itself two
 * seconds later, so the file's name and size were never shown and a screen
 * reader user had a time limit on the message. The finished screen now stays
 * until Done (which holds focus) closes it.
 */

test.describe.configure({ timeout: 180_000 })

/** The dialog's size wording: MB of 1,000,000 bytes, KB below 100 KB. */
function sizeText(bytes: number): string {
  if (bytes < 100_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`
  const mb = Math.round(bytes / 100_000) / 10
  return `${Number.isInteger(mb) ? mb.toFixed(0) : mb.toFixed(1)} MB`
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export Video' })

test('the finished export shows the file and its size, and stays until Done', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  const supported = await page.evaluate(async () => {
    if (typeof VideoEncoder === 'undefined') return false
    for (const codec of ['vp09.00.10.08', 'vp8']) {
      try {
        const config = { codec, width: 1920, height: 1080, bitrate: 5_000_000, framerate: 30 }
        if ((await VideoEncoder.isConfigSupported(config)).supported) return true
      } catch {
        // Refused: try the next codec.
      }
    }
    return false
  })
  test.skip(!supported, 'this browser cannot export WebM')

  await seedTextClip(page)
  // One word: WebKit's download hands Playwright the name with spaces turned into underscores.
  const name = page.getByRole('textbox', { name: 'Project name' })
  await name.fill('Briefing')
  await name.press('Enter')
  await openExportDialog(page)
  const downloading = page.waitForEvent('download', { timeout: 150_000 })
  await dialog(page).getByRole('button', { name: exportButtonName('webm') }).first().click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('Briefing.webm')

  const done = dialog(page).getByRole('button', { name: 'Done' })
  await expect(done).toBeFocused()

  // Past the old two-second close.
  await page.waitForTimeout(3000)
  await expect(dialog(page)).toBeVisible()
  await expect(done).toBeFocused()

  const size = sizeText(statSync(await download.path()).size)
  const detail = (term: string) => dialog(page).locator('dt', { hasText: term }).locator('+ dd')
  await expect(detail('File')).toHaveText(download.suggestedFilename())
  await expect(detail('Size')).toHaveText(size)
  await expect(dialog(page).getByRole('status')).toContainText(
    `File ${download.suggestedFilename()}. Size ${size}.`
  )

  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
})
