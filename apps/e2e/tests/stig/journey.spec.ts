import { statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import { exportButtonName, importMediaAndAddToTimeline, openExportDialog } from '../../utils/artist'
import { recordATake } from '../../utils/craft'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { openNetworkReadout, requestSummary } from '../../utils/networkReadout'
import { waitForAppReady } from '../../utils/ready'
import { PLACES, openBrowser } from '../../utils/stig'

/**
 * ESCSUITE-654: record, hand off, edit and export in a browser set up to the
 * Chrome STIG, for the offline files opened from disk and for the combined
 * build. Downloads land as files here, but without the STIG's "ask where to
 * save" prompt (V-221587) and its download checks (V-221588): Playwright takes
 * over downloads.
 */

/** Run `click` and answer the path of the file it downloads. */
async function downloaded(page: Page, extension: RegExp, click: () => Promise<void>): Promise<string> {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), click()])
  expect(download.suggestedFilename()).toMatch(extension)
  const path = await download.path()
  expect(statSync(path).size).toBeGreaterThan(1000)
  return path
}

for (const [place, urls] of Object.entries(PLACES)) {
  test(`records, hands off, edits and exports: ${place}`, async ({ browserName }, testInfo) => {
    expect(browserName).toBe('chromium')
    test.setTimeout(240_000)
    const context = await openBrowser(testInfo.outputPath('profile'))
    const craft = await context.newPage()
    await mockSyntheticMedia(craft)
    await grantMediaPermissions(craft)
    await craft.goto(urls.craft)
    await waitForAppReady(craft, 'craft')
    await recordATake(craft)

    const handOff = craft.getByRole('button', { name: /^Open .+ in Editor$/ })
    let artist: Page
    if (urls.craft.startsWith('file:')) {
      // From disk the hand-off is a download and an import (docs/user/offline.md).
      await expect(handOff).toBeDisabled()
      const take = await downloaded(craft, /\.webm$/, () => craft.getByRole('button', { name: /^Download (?!.* as )/ }).click())
      artist = await context.newPage()
      await artist.goto(urls.artist)
      await waitForAppReady(artist, 'artist')
      await importMediaAndAddToTimeline(artist, { name: 'take.webm', mimeType: 'video/webm', buffer: await readFile(take) })
    } else {
      // Pop-ups are blocked (V-221561); this one comes from the click.
      const popup = context.waitForEvent('page')
      await handOff.click()
      artist = await popup
      await waitForAppReady(artist, 'artist')
      expect(artist.url()).toMatch(/\/artist\/\?loadVideo=/)
    }
    await expect(artist.getByText(/^1 clip · 1 track$/)).toBeVisible({ timeout: 30_000 })

    await artist.getByRole('button', { name: 'Add Text' }).click()
    await expect(artist.getByText(/^2 clips ·/)).toBeVisible({ timeout: 15_000 })

    // Autoplay is off (V-221595); the preview plays from a click.
    await artist.getByRole('button', { name: 'Play (Space)' }).click()
    await expect(artist.getByRole('button', { name: 'Pause (Space)' })).toBeVisible()
    await artist.getByRole('button', { name: 'Pause (Space)' }).click()

    // DevTools is off on a STIG browser (V-221599, not applied here): this readout does not need it.
    for (const [page, app] of [[craft, 'craft'], [artist, 'artist']] as const) {
      await page.bringToFront()
      const readout = await openNetworkReadout(page, app)
      await expect(requestSummary(readout)).toHaveText(/^This session: (0 requests|\d+ requests?, all to this site)$/)
      await page.keyboard.press('Escape')
      await expect(readout).toBeHidden()
    }

    await openExportDialog(artist)
    await downloaded(artist, /\.webm$/, () => artist.getByRole('button', { name: exportButtonName('webm') }).first().click())
    await context.close()
  })
}
