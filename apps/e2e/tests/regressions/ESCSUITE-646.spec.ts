import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import {
  ARTIST_URL,
  exportButtonName,
  importMediaAndAddToTimeline,
  openExportAdvancedOptions,
  openExportDialog,
} from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-646: after ESCSUITE-632 the quick export buttons are off while a File size limit is
 * chosen, and the dialog restores the last Advanced export's settings on every open. Picking
 * No limit and using the quick button did not save the cleared limit, so the quick buttons
 * started off on every later open. Now a quick export with No limit clears the saved limit.
 *
 * Same fixture as ESCSUITE-632's spec: 5 s of busy footage in the default 1920×1080 frame.
 */

const FIXTURE = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../fixtures/fit-size/busy-zoom.webm')

test.describe.configure({ timeout: 300_000 })

// Playwright's WebKit cannot import media (ESCSUITE-258).
test.skip(({ browserName }) => browserName === 'webkit', "Playwright's WebKit cannot import media (ESCSUITE-258)")

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export Video' })
const fileSize = (page: Page) => dialog(page).getByLabel('File size', { exact: true })
const exportButtons = (page: Page) => dialog(page).getByRole('button', { name: exportButtonName() })

/** Run the enabled export button named by `which` and wait for the dialog to close itself. */
async function exportWith(page: Page, which: 'first' | 'last'): Promise<void> {
  const buttons = exportButtons(page)
  const button = which === 'first' ? buttons.first() : buttons.last()
  await expect(button).toBeEnabled()
  const download = page.waitForEvent('download', { timeout: 240_000 })
  await button.click()
  await download
  await expect(dialog(page).getByText('Export complete!').first()).toBeVisible({ timeout: 30_000 })
  await expect(dialog(page)).toBeHidden({ timeout: 30_000 })
}

test('a quick export with No limit clears the saved File size limit', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, FIXTURE)
  await openExportDialog(page)
  await openExportAdvancedOptions(page)
  const supported = await page.evaluate(async () => {
    if (typeof VideoEncoder === 'undefined') return false
    for (const codec of ['vp09.00.10.08', 'vp8']) {
      try {
        const { supported } = await VideoEncoder.isConfigSupported({
          codec,
          width: 1920,
          height: 1080,
          bitrate: 5_000_000,
          framerate: 30,
        })
        if (supported) return true
      } catch {
        // Refused: try the next codec.
      }
    }
    return false
  })
  test.skip(!supported, 'this browser cannot export WebM')
  await dialog(page).getByRole('radio', { name: /^WebM/ }).check()

  // An Advanced export with a limit: the limit is saved.
  await fileSize(page).selectOption({ label: 'Under 10 MB' })
  await exportWith(page, 'last')

  // Reopening restores the limit, so the quick button is off.
  await openExportDialog(page)
  await expect(fileSize(page)).toHaveValue(String(10_000_000))
  await expect(exportButtons(page).first()).toBeDisabled()

  // No limit, then the quick button.
  await fileSize(page).selectOption('off')
  await exportWith(page, 'first')

  // Before the fix the limit came back here and the quick button was off again.
  await openExportDialog(page)
  await expect(fileSize(page)).toHaveValue('off')
  await expect(exportButtons(page).first()).toBeEnabled()
})
