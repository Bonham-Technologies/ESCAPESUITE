import { test, expect } from '@playwright/test'
import { ARTIST_URL, openExportAdvancedOptions, openExportDialog, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-637: on a portrait project the export Resolution presets scale the
 * short side, so "720p" of a 1080x1920 project is 720x1280, and "1080p" (the
 * project's own size) is not listed beside "Project". Before the fix a preset
 * was always the height: the list read 1080p — 608×1080, 720p — 406×720 and
 * 480p — 270×480, with no 720×1280 at all.
 */

test.describe('ESCSUITE-637: portrait export presets scale the short side', () => {
  test('a 9:16 project lists Project, 720×1280 and 480×854', async ({ page }) => {
    // Vercel Analytics' dev script is a third-party host: never reached from a test.
    await page.route('https://va.vercel-scripts.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
    )
    await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
    await waitForAppReady(page, 'artist')

    await page.locator('#resolution-select').selectOption('portrait-9x16')
    const confirm = page.getByRole('dialog', { name: 'Change Resolution' })
    await confirm.getByRole('button', { name: 'Change Resolution' }).click()
    await expect(confirm).toBeHidden()
    await seedTextClip(page)

    await openExportDialog(page)
    await openExportAdvancedOptions(page)
    await expect(page.locator('#export-resolution option')).toHaveText([
      'Project — 1080×1920',
      '720p — 720×1280',
      '480p — 480×854',
    ])
  })
})
