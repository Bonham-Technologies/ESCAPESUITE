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
import { assertNoA11yViolations } from '../../utils/accessibility'

/**
 * ESCSUITE-609: the export dialog shows a WebM or MP4 export's expected size before it runs,
 * and a File size target ("Under 10 MB", or a custom size) derives the bitrates, so the file
 * lands at or under it. A target the chosen resolution cannot meet is refused up front, with
 * the largest smaller preset that can meet it offered, and the export button stays disabled.
 *
 * The fixture is `fixtures/fit-size/busy-zoom.webm` (generator: `make-fixture.sh` beside it):
 * 5 s of a zoom and pan into a detailed Mandelbrot frame, with pink noise under a loud tone on
 * both channels. It is chosen to saturate the bitrate: a Quality preset's estimate is its
 * bitrate over the length, and simple footage (the A/V fixture's testsrc2 and tone gap) comes
 * in well under that, so "within 15%" is a claim about footage busy enough to spend the bitrate.
 * The dialog says as much ("Simple footage often comes out smaller"). Under a target the
 * exporter uses constant-bitrate rate control, so the size tracks the plan on any footage
 * busy enough to need it; the hard cap behind it is pinned by the unit suites.
 *
 * Imported into a fresh project, the clip sits in the default 1920×1080 frame, so "Project" is
 * 1080p. Each export is 5 s at 1280×720; a run is about a minute in Chromium.
 */

const FIXTURE = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../fixtures/fit-size/busy-zoom.webm')

/** Within 15% of the estimate, the ticket's measure. */
const TOLERANCE = 0.15
const CUSTOM_TARGET_MB = 1.5
const CUSTOM_TARGET_BYTES = CUSTOM_TARGET_MB * 1_000_000

type Format = 'webm' | 'mp4'

test.describe.configure({ timeout: 300_000 })

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export Video' })
const fileSize = (page: Page) => dialog(page).getByLabel('File size', { exact: true })
const estimate = (page: Page) => dialog(page).getByTestId('export-size-estimate')
const advancedExport = (page: Page, format: Format) =>
  dialog(page).getByRole('button', { name: exportButtonName(format) }).last()
const formatRadio = (page: Page, format: Format) =>
  dialog(page).getByRole('radio', { name: format === 'mp4' ? /^MP4/ : /^WebM/ })

async function loadFixture(page: Page): Promise<void> {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, FIXTURE)
}

/**
 * Open Advanced options on `format`, or skip where this browser's own probe refuses it, the
 * one reason a format is not offered (the radio is disabled, "Not supported in this browser").
 */
async function chooseFormat(page: Page, format: Format): Promise<void> {
  await openExportDialog(page)
  await openExportAdvancedOptions(page)
  const radio = formatRadio(page, format)
  // The probes are asynchronous and start optimistic; let them settle before reading.
  await page.waitForTimeout(1000)
  test.skip(await radio.isDisabled(), `this browser cannot export ${format}`)
  await radio.check()
}

/** Export with the dialog as it stands, and the bytes of the file it downloads. */
async function exportedBytes(page: Page, format: Format): Promise<number> {
  const download = page.waitForEvent('download', { timeout: 240_000 })
  await advancedExport(page, format).click()
  const path = await (await download).path()
  expect(path).not.toBeNull()
  await expect(dialog(page).getByText('Export complete!').first()).toBeVisible({ timeout: 30_000 })
  return (await readFile(path!)).byteLength
}

async function estimatedBytes(locator: Locator): Promise<number> {
  await expect(locator).toBeVisible()
  return Number(await locator.getAttribute('data-bytes'))
}

for (const format of ['webm', 'mp4'] as const) {
  test.describe(`${format}`, () => {
    test('the estimate for a Quality preset is within 15% of the file', async ({ page }) => {
      await loadFixture(page)
      await chooseFormat(page, format)
      await dialog(page).getByLabel('Resolution').selectOption('720p')
      await dialog(page).getByLabel('Quality').selectOption('low')
      await expect(fileSize(page)).toHaveValue('off')

      const estimated = await estimatedBytes(estimate(page))
      await expect(estimate(page)).toContainText('Estimated size: about')
      const actual = await exportedBytes(page, format)

      expect(Math.abs(actual - estimated) / estimated).toBeLessThanOrEqual(TOLERANCE)
    })

    test('a target the resolution cannot meet is refused, and the offered preset lands under it', async ({ page }) => {
      await loadFixture(page)
      await chooseFormat(page, format)
      await dialog(page).getByLabel('Resolution').selectOption('project')
      await fileSize(page).selectOption('custom')
      await dialog(page).getByLabel('Under (MB)').fill(String(CUSTOM_TARGET_MB))

      // 1.5 MB cannot hold 5 s at 1920×1080: refused before any work, nothing to click.
      const refusal = dialog(page).getByTestId('export-fit-refusal')
      await expect(refusal).toContainText(`${CUSTOM_TARGET_MB} MB is too small for this export at 1920×1080`)
      await expect(advancedExport(page, format)).toBeDisabled()
      await expect(estimate(page)).toHaveCount(0)
      await expect(dialog(page).getByLabel('Quality')).toBeDisabled()
      await assertNoA11yViolations(page)

      // The offer is a smaller preset; taking it clears the refusal.
      const offer = refusal.getByRole('button', { name: /^Use (720p|480p) \(\d+×\d+\)$/ })
      await offer.click()
      await expect(refusal).toHaveCount(0)
      await expect(estimate(page)).toContainText(`under ${CUSTOM_TARGET_MB} MB`)

      const estimated = await estimatedBytes(estimate(page))
      const actual = await exportedBytes(page, format)

      expect(actual).toBeLessThanOrEqual(CUSTOM_TARGET_BYTES)
      expect(Math.abs(actual - estimated) / estimated).toBeLessThanOrEqual(TOLERANCE)
    })
  })
}
