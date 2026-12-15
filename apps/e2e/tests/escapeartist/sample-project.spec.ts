import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { ARTIST_URL, exportButtonName, openExportAdvancedOptions, openExportDialog } from '../../utils/artist'
import { previewCanvas } from '../../utils/mediaHealth'
import { playheadSeconds } from '../../utils/timeline'
import { waitForAppReady } from '../../utils/ready'

/**
 * "Try a sample project" (ESCSUITE-611): a first visitor with nothing to
 * import presses one button in the empty media library and gets a short clip
 * with a caption, a Redact box and a marker, ready to play and export.
 *
 * The clip is made in the page. Where the browser has a WebM encoder (every
 * Chromium) it is a five-second WebM; where it has none (Linux WebKit, say) it
 * is a PNG still of the same picture, so the button works in every browser and
 * the spec asserts the same things everywhere. The offline build's run of the
 * same press, under its Content-Security-Policy and with the network watched,
 * is `tests/standalone/artist-sample-project.spec.ts`.
 */

const OFFER = 'Try a sample project'

/** The middle of the sample's Redact box, clear of its edges (`SAMPLE_REDACT` in `core/sampleProject.ts`). */
const BOX = { x0: 0.62, x1: 0.78, y0: 0.37, y1: 0.47 }

/** A patch of the sample's plain navy background (`#14213d`), left of the title's baseline. */
const BACKGROUND = { x0: 0.01, x1: 0.04, y0: 0.25, y1: 0.3 }

/** The smallest and largest value of each channel over `box` in the preview. */
async function sampleBox(page: Page, box = BOX): Promise<{ min: number[]; max: number[] }> {
  return previewCanvas(page).evaluate((el, box) => {
    const canvas = el as HTMLCanvasElement
    const ctx = canvas.getContext('2d')!
    const x0 = Math.ceil(box.x0 * canvas.width)
    const y0 = Math.ceil(box.y0 * canvas.height)
    const pixels = ctx.getImageData(x0, y0, Math.floor(box.x1 * canvas.width) - x0, Math.floor(box.y1 * canvas.height) - y0).data
    const min = [255, 255, 255]
    const max = [0, 0, 0]
    for (let i = 0; i < pixels.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c], pixels[i + c])
        max[c] = Math.max(max[c], pixels[i + c])
      }
    }
    return { min, max }
  }, box)
}

async function loadSample(page: Page): Promise<void> {
  await page.getByRole('button', { name: OFFER }).click()
  await expect(page.getByText(/^3 clips · 3 tracks$/)).toBeVisible({ timeout: 60_000 })
}

test.describe('Try a sample project (ESCSUITE-611)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
  })

  test('loads a clip with a caption, a Redact box over the secret and a marker; one undo takes it off', async ({ page, browserName }) => {
    await expect(page.getByText('No media uploaded yet')).toBeVisible()
    await loadSample(page)

    // The file is in the library like any import, and the offer is gone.
    const name = browserName === 'chromium' ? /^Sample clip\.webm$/ : /^Sample (clip\.webm|picture\.png)$/
    await expect(page.getByText(name).first()).toBeVisible()
    await expect(page.getByRole('button', { name: OFFER })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Marker Sample marker at / })).toBeVisible()
    await expect(page.getByText('This is a caption.', { exact: false }).first()).toBeVisible()

    // The picture is in the preview: the sample's navy background beside the
    // title. WebKit's Linux port paints a <video> outside the document black
    // (ESCSUITE-475), so there, and only there, an all-black read is let pass.
    await expect
      .poll(
        async () => {
          const { max } = await sampleBox(page, BACKGROUND)
          if (browserName === 'webkit' && max.every((c) => c === 0)) return 'navy'
          return max[2] > 40 && max[2] > max[0] + 20 ? 'navy' : `not navy: ${max.join(',')}`
        },
        { timeout: 15_000 }
      )
      .toBe('navy')

    // The Redact box hides the made-up account number: the preview is the
    // box's black fill there, exactly (the preview is a lossless 2D canvas),
    // not the yellow card under it.
    await expect.poll(async () => sampleBox(page), { timeout: 15_000 }).toEqual({ min: [0, 0, 0], max: [0, 0, 0] })

    // It plays.
    await page.getByTitle('Play (Space)').click()
    await expect.poll(async () => playheadSeconds(page), { timeout: 15_000 }).toBeGreaterThan(0.5)
    await page.keyboard.press('Space')

    // One undo takes the clip, the caption, the box and the marker off.
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press('Control+z')
    await expect(page.getByText(/^0 clips · 1 track$/)).toBeVisible()
    await expect(page.getByRole('button', { name: /^Marker Sample marker at / })).toHaveCount(0)
    // The file stays in the library, like any import, so the offer does not come back.
    await expect(page.getByText(name).first()).toBeVisible()
    await expect(page.getByRole('button', { name: OFFER })).toHaveCount(0)
  })

  test('exports as a GIF, which every browser can make', async ({ page }) => {
    test.setTimeout(180_000)
    await loadSample(page)
    await openExportDialog(page)
    await openExportAdvancedOptions(page)
    await page.getByRole('radio', { name: /GIF/ }).check()
    const downloadPromise = page.waitForEvent('download', { timeout: 150_000 })
    await page.getByRole('button', { name: exportButtonName('gif') }).last().click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/\.gif$/)
    const bytes = await readFile((await download.path())!)
    expect(bytes.subarray(0, 6).toString('latin1')).toMatch(/^GIF8[79]a$/)
  })
})
