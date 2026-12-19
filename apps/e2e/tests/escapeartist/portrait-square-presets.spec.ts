import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, exportButtonName, openExportAdvancedOptions, openExportDialog, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { readWebmLayout } from '../../utils/webmLayout'

/**
 * ESCSUITE-535: ESCAPEARTIST projects can be portrait or square, not only
 * 16:9. The resolution picker offers 1080x1920 (9:16), 1080x1080 (1:1) and
 * 1080x1350 (4:5) beside the four landscape presets, through the same
 * "Change Resolution" confirm, and an export at the project's resolution comes
 * out at that size.
 *
 * Each case switches a new project to one preset, adds a text clip and exports
 * it as WebM at "Project" resolution, then reads the size twice: in Node from
 * the file's own track header (Video > PixelWidth, PixelHeight), and in the
 * page from what a `<video>` decodes. WebM because that is the export every
 * engine this suite runs can encode; MP4 (H.264) is not checked here, since
 * the export path draws the same project-sized frame for both formats.
 */

const PRESETS = [
  { key: 'portrait-9x16', label: 'Portrait 9:16 — Shorts, Reels (1080x1920)', width: 1080, height: 1920 },
  { key: 'square-1x1', label: 'Square 1:1 (1080x1080)', width: 1080, height: 1080 },
  { key: 'portrait-4x5', label: 'Portrait 4:5 (1080x1350)', width: 1080, height: 1350 },
] as const

async function openArtist(page: Page): Promise<void> {
  // Vercel Analytics' dev script is a third-party host: never reached from a test.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await expect(page.locator('#resolution-select')).toHaveValue('1080p')
}

/** Pick a preset and answer the confirm, as a user does. */
async function choosePreset(page: Page, preset: (typeof PRESETS)[number]): Promise<void> {
  await page.locator('#resolution-select').selectOption(preset.key)
  const confirm = page.getByRole('dialog', { name: 'Change Resolution' })
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText(`1920x1080 → ${preset.width}x${preset.height}`)
  await confirm.getByRole('button', { name: 'Change Resolution' }).click()
  await expect(confirm).toBeHidden()
  await expect(page.locator('#resolution-select')).toHaveValue(preset.key)
}

/** Export the timeline as a WebM at the project's own resolution and return its bytes. */
async function exportWebmAtProjectSize(page: Page): Promise<Buffer> {
  await openExportDialog(page)
  await openExportAdvancedOptions(page)
  await page.getByRole('radio', { name: /WebM/ }).check()
  const resolution = page.locator('select').filter({ has: page.locator('option[value="project"]') })
  await expect(resolution).toHaveValue('project')
  const download = page.waitForEvent('download', { timeout: 120_000 })
  await page.getByRole('button', { name: exportButtonName('webm') }).last().click()
  return readFileSync(await (await download).path())
}

/** The picture size a `<video>` decodes `bytes` (a WebM) to. */
async function decodedSize(page: Page, bytes: Buffer): Promise<{ width: number; height: number }> {
  return page.evaluate(async (base64) => {
    const binary = atob(base64)
    const array = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) array[i] = binary.charCodeAt(i)
    const url = URL.createObjectURL(new Blob([array], { type: 'video/webm' }))
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'auto'
    video.src = url
    try {
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve()
        video.onerror = () => reject(new Error(`the exported WebM does not decode: ${video.error?.message}`))
      })
      return { width: video.videoWidth, height: video.videoHeight }
    } finally {
      URL.revokeObjectURL(url)
    }
  }, bytes.toString('base64'))
}

test.describe('ESCSUITE-535: portrait and square project presets', () => {
  test('the picker offers the three new presets after the four landscape ones', async ({ page }) => {
    await openArtist(page)

    await expect(page.locator('#resolution-select option')).toHaveText([
      '720p (1280x720)',
      '1080p (1920x1080)',
      '1440p (2560x1440)',
      '4K (3840x2160)',
      ...PRESETS.map((p) => p.label),
    ])
  })

  // ESCSUITE-637: a preset scales the short side of a portrait project, so 720p
  // of 9:16 is 720x1280, and the preset equal to the project (1080p) is not
  // listed twice. Square keeps the landscape rule and the whole list.
  const EXPORT_RESOLUTIONS = {
    'portrait-9x16': ['Project — 1080×1920', '720p — 720×1280', '480p — 480×854'],
    'square-1x1': ['Project — 1080×1080', '1080p — 1080×1080', '720p — 720×720', '480p — 480×480'],
  } as const
  for (const preset of PRESETS.filter((p) => p.key in EXPORT_RESOLUTIONS)) {
    test(`a ${preset.width}x${preset.height} project lists its export resolutions`, async ({ page }) => {
      await openArtist(page)
      await choosePreset(page, preset)
      await seedTextClip(page)

      await openExportDialog(page)
      await openExportAdvancedOptions(page)
      await expect(page.locator('#export-resolution option')).toHaveText([
        ...EXPORT_RESOLUTIONS[preset.key as keyof typeof EXPORT_RESOLUTIONS],
      ])
    })
  }

  for (const preset of PRESETS) {
    test(`a ${preset.width}x${preset.height} project exports a ${preset.width}x${preset.height} WebM`, async ({ page }) => {
      test.setTimeout(180_000)
      await openArtist(page)
      await choosePreset(page, preset)
      await seedTextClip(page)

      const bytes = await exportWebmAtProjectSize(page)

      const layout = readWebmLayout(bytes)
      expect(layout.videoPixelSize, 'the size the WebM track header records').toEqual({
        width: preset.width,
        height: preset.height,
      })
      expect(layout.videoBlocks.length, 'the export holds video frames').toBeGreaterThan(0)
      expect(await decodedSize(page, bytes), 'the size a <video> decodes').toEqual({
        width: preset.width,
        height: preset.height,
      })
    })
  }
})
