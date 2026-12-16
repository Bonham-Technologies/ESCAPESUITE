import { readFile } from 'node:fs/promises'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Locator, type Page } from '@playwright/test'
import {
  ARTIST_URL,
  exportButtonName,
  importMediaAndAddToTimeline,
  openExportAdvancedOptions,
  openExportDialog,
} from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-632: the export dialog's quick button above Advanced options ("Download WebM", or
 * "Export WebM…" where the save picker may open) exports WebM at Medium quality and the
 * project's size with no size limit, whatever Advanced options holds. Before the fix it kept
 * the same name as the Advanced button and stayed enabled beside a File size limit, so a click
 * on it ignored the limit, and beside a refused limit two buttons shared one name, the Advanced
 * one disabled and the quick one enabled.
 *
 * Under a File size limit, every enabled export button must keep to it or say in its name that
 * it has no limit, and no two export buttons share a name.
 *
 * The fixture is the fit-size suite's `fixtures/fit-size/busy-zoom.webm` (see
 * `tests/export/fit-size.spec.ts`): 5 s of busy footage in the default 1920×1080 frame.
 */

const FIXTURE = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../fixtures/fit-size/busy-zoom.webm')
const LIMIT_MB = 10

test.describe.configure({ timeout: 300_000 })

// Playwright's WebKit cannot import media (ESCSUITE-258).
test.skip(({ browserName }) => browserName === 'webkit', "Playwright's WebKit cannot import media (ESCSUITE-258)")

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export Video' })
const fileSize = (page: Page) => dialog(page).getByLabel('File size', { exact: true })
const exportButtons = (page: Page) => dialog(page).getByRole('button', { name: exportButtonName() })
/** The buttons' names: an `aria-label` where one is set, else the words on them. */
const namesOf = (buttons: Locator) =>
  buttons.evaluateAll((elements) => elements.map((el) => el.getAttribute('aria-label') ?? el.textContent ?? ''))

/** Open the export dialog with the fixture on the timeline and Advanced options on WebM. */
async function openOnWebM(page: Page): Promise<void> {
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
}

test.describe('ESCSUITE-632: the quick export beside a File size limit', () => {
  test(`under ${LIMIT_MB} MB, each enabled button keeps to it or says it has no limit`, async ({ page }) => {
    await openOnWebM(page)
    await fileSize(page).selectOption({ label: `Under ${LIMIT_MB} MB` })
    await expect(dialog(page).getByTestId('export-size-estimate')).toContainText(`under ${LIMIT_MB} MB`)

    // Before the fix: ["Download WebM", "Download WebM"], both enabled.
    const names = await namesOf(exportButtons(page))
    expect(names).toHaveLength(2)
    expect(new Set(names).size).toBe(names.length)

    let exportedUnderLimit = 0
    for (const name of names) {
      const button = dialog(page).getByRole('button', { name, exact: true })
      if (!(await button.isEnabled())) continue
      if (name.includes('no size limit')) continue
      const download = page.waitForEvent('download', { timeout: 240_000 })
      await button.click()
      const path = await (await download).path()
      expect(path).not.toBeNull()
      await expect(dialog(page).getByText('Export complete!').first()).toBeVisible({ timeout: 30_000 })
      expect((await readFile(path!)).byteLength).toBeLessThanOrEqual(LIMIT_MB * 1_000_000)
      exportedUnderLimit += 1
    }
    // The Advanced button is the one that keeps to the limit; it must have run.
    expect(exportedUnderLimit).toBe(1)
  })

  test('while a size is refused, no enabled button shares the refused one’s name', async ({ page }) => {
    await openOnWebM(page)
    await dialog(page).getByLabel('Resolution').selectOption('project')
    await fileSize(page).selectOption('custom')
    await dialog(page).getByLabel('Under (MB)').fill('1')
    await expect(dialog(page).getByTestId('export-fit-refusal')).toContainText(
      '1 MB is too small for this export at 1920×1080'
    )

    const refused = exportButtons(page).last()
    await expect(refused).toBeDisabled()
    const [refusedName] = await namesOf(refused)
    // Before the fix the quick button had the same name and stayed enabled.
    await expect(dialog(page).getByRole('button', { name: refusedName, exact: true })).toHaveCount(1)
    for (const button of await exportButtons(page).all()) await expect(button).toBeDisabled()
  })
})
