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

// The sizes measured here are of the imported clip's frames; Playwright's WebKit cannot import
// media (ESCSUITE-258), so it exports an empty timeline far under any estimate.
test.skip(({ browserName }) => browserName === 'webkit', "Playwright's WebKit cannot import media (ESCSUITE-258)")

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
 * Whether this browser has a video encoder for `format` at the dialog's first probe: the
 * project's 1920×1080, 5 Mbps, 30 fps, over the codecs of `webMVideoCodecConfigs` and
 * `mp4VideoCodecConfigs` (`apps/artist/src/core/exportTypes.ts`). Asked in the page because
 * it has to run there; kept in step with those ladders by hand.
 */
async function canEncodeVideo(page: Page, format: Format): Promise<boolean> {
  return page.evaluate(async (fmt) => {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return false
    const codecs =
      fmt === 'webm'
        ? ['vp09.00.10.08', 'vp8']
        : ['avc1.640028', 'avc1.4d0028', 'avc1.42001f', 'avc1.640033', 'avc1.4d0033']
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference'] as const) {
      for (const codec of codecs) {
        try {
          const { supported } = await VideoEncoder.isConfigSupported({
            codec,
            width: 1920,
            height: 1080,
            bitrate: 5_000_000,
            framerate: 30,
            latencyMode: 'quality',
            ...(fmt === 'mp4' ? { hardwareAcceleration } : {}),
          })
          if (supported) return true
        } catch {
          // Refused: try the next rung.
        }
      }
    }
    return false
  }, format)
}

/**
 * Open Advanced options on `format`, or skip where this browser's own probe refuses it, the
 * one reason a format is not offered (the radio is disabled, "Not supported in this browser").
 */
async function chooseFormat(page: Page, format: Format): Promise<void> {
  await openExportDialog(page)
  await openExportAdvancedOptions(page)
  const radio = formatRadio(page, format)
  // The dialog's probes are asynchronous and start optimistic (the radio enabled), so a
  // fixed wait could read it before a refusal lands. Ask the browser the same question
  // and wait for the radio to say that answer.
  const supported = await canEncodeVideo(page, format)
  if (supported) {
    await expect(radio).toBeEnabled()
  } else {
    await expect(radio).toBeDisabled()
  }
  test.skip(!supported, `this browser cannot export ${format}`)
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

/**
 * ESCSUITE-632: the quick export above Advanced options exports WebM at Medium quality and the
 * project's size, with no size limit. Beside a File size limit no button may start an export that
 * ignores it unless its name says there is no limit, and no two export buttons share a name.
 */
test.describe('the quick export beside a File size limit (ESCSUITE-632)', () => {
  const LIMIT_MB = 10
  const exportButtons = (page: Page) => dialog(page).getByRole('button', { name: exportButtonName() })
  /** The buttons' names: an `aria-label` where one is set, else the words on them. */
  const namesOf = (buttons: Locator) =>
    buttons.evaluateAll((elements) => elements.map((el) => el.getAttribute('aria-label') ?? el.textContent ?? ''))

  test(`under ${LIMIT_MB} MB, each enabled button keeps to it or says it has no limit`, async ({ page }) => {
    await loadFixture(page)
    await chooseFormat(page, 'webm')
    await fileSize(page).selectOption({ label: `Under ${LIMIT_MB} MB` })
    await expect(estimate(page)).toContainText(`under ${LIMIT_MB} MB`)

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
    await loadFixture(page)
    await chooseFormat(page, 'webm')
    await dialog(page).getByLabel('Resolution').selectOption('project')
    await fileSize(page).selectOption('custom')
    await dialog(page).getByLabel('Under (MB)').fill('1')
    await expect(dialog(page).getByTestId('export-fit-refusal')).toContainText(
      '1 MB is too small for this export at 1920×1080'
    )

    const refused = advancedExport(page, 'webm')
    await expect(refused).toBeDisabled()
    const [refusedName] = await namesOf(refused)
    const sameName = dialog(page).getByRole('button', { name: refusedName, exact: true })
    await expect(sameName).toHaveCount(1)
    for (const button of await exportButtons(page).all()) await expect(button).toBeDisabled()
  })
})
