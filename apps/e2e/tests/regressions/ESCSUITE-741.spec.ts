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
import { hideTab, hideableTab, mediaHeldBack, showTab } from '../../utils/hiddenTab'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-741: an export loads its own `<video>` for a WebM recording, and
 * Chromium puts that load off while the tab is hidden if nothing has played in
 * it, as after restoring a session. The load's 15-second deadline ran on, so an
 * export left in the background failed with "Could not read ...". It now counts
 * only the time the page is visible.
 */

/** Two seconds of 640×360 VP8. A WebM, so MP4 export reads it with a `<video>` too. */
const FIXTURE = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../fixtures/fit-on-add/grey-640x360.webm')

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export Video' })

test.describe('ESCSUITE-741: an export in a hidden tab', () => {
  // Playwright's WebKit cannot import media (ESCSUITE-258).
  test.skip(({ browserName }) => browserName === 'webkit', "Playwright's WebKit cannot import media (ESCSUITE-258)")
  test.beforeEach(() => test.setTimeout(180_000))

  for (const [format, label] of [['webm', 'WebM'], ['mp4', 'MP4'], ['gif', 'GIF']] as const) {
    test(`a ${label} export left hidden for a minute finishes when the tab is shown again`, async ({ page }) => {
      await page.clock.install()
      await hideableTab(page)
      await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
      await waitForAppReady(page, 'artist')
      await importMediaAndAddToTimeline(page, FIXTURE)
      await openExportDialog(page)
      await openExportAdvancedOptions(page)
      const choice = dialog(page).getByRole('radio', { name: new RegExp(`^${label}`) })
      test.skip(!(await choice.isEnabled()), `this browser cannot export ${label}`)
      await choice.check()

      await hideTab(page)
      const download = page.waitForEvent('download', { timeout: 150_000 })
      // Awaited below; if an assertion fails first, this one must not be the error reported.
      download.catch(() => {})
      await dialog(page).getByRole('button', { name: exportButtonName(format) }).last().click()
      await expect.poll(() => mediaHeldBack(page), { message: 'the export is loading its video', timeout: 60_000 }).toBeGreaterThan(0)
      await page.clock.fastForward(60_000)
      await expect(dialog(page).getByText('Loading media files...').first()).toBeVisible()
      await expect(dialog(page).getByText(/Could not read/)).toHaveCount(0)

      await showTab(page)
      await download
      await expect(dialog(page).getByText('Export complete!').first()).toBeVisible({ timeout: 30_000 })
    })
  }
})
