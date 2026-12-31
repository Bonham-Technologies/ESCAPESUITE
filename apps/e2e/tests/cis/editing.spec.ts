import { statSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { exportButtonName, importMediaAndAddToTimeline, makeToneWav, openExportDialog } from '../../utils/artist'
import { openCaptureBrowser } from '../../utils/cis'
import { waitForAppReady } from '../../utils/ready'
import { PLACES } from '../../utils/stig'

/**
 * ESCSUITE-737: ESCAPEARTIST captures nothing to import, edit and export, so
 * turning capture off must not change them. The same in all three runs.
 */
for (const [place, urls] of Object.entries(PLACES)) {
  test(`imports, edits and exports: ${place}`, async ({ browserName }, testInfo) => {
    expect(browserName).toBe('chromium')
    test.setTimeout(180_000)
    const context = await openCaptureBrowser(testInfo.outputPath('profile'))
    const page = await context.newPage()
    await page.goto(urls.artist)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, { name: 'tone.wav', mimeType: 'audio/wav', buffer: makeToneWav(2) })
    await page.getByRole('button', { name: 'Add Text' }).click()
    await expect(page.getByText(/^2 clips ·/)).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Play (Space)' }).click()
    await expect(page.getByRole('button', { name: 'Pause (Space)' })).toBeVisible()
    await page.getByRole('button', { name: 'Pause (Space)' }).click()

    await openExportDialog(page)
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120_000 }),
      page.getByRole('button', { name: exportButtonName('webm') }).first().click(),
    ])
    expect(download.suggestedFilename()).toMatch(/\.webm$/)
    expect(statSync(await download.path()).size).toBeGreaterThan(1000)
    await context.close()
  })
}
