import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline } from '../../utils/artist'
import { BARCODE_BITS } from '../../utils/frameBarcode'
import { previewCanvas } from '../../utils/mediaHealth'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-670: ← and → moved ESCAPEARTIST's playhead a whole second, so no
 * key could step to a frame. They now step one frame, Shift+← and Shift+→ a
 * second, and the step buttons do the same.
 *
 * The timecode is only half of it: the paused preview left a `<video>` within
 * 50 ms of the playhead where it was, so a 33 ms step would have moved the
 * readout and kept the old picture. The source,
 * `fixtures/presented-frame/frame-barcode-30fps.webm`, shows each frame's own
 * index as a barcode, so the frame on the canvas is read, not inferred. Its
 * frames 2, 5, 8, … are stored a third of a millisecond after their nominal
 * start (ESCSUITE-495), so a step that seeks to exactly k / 30 s shows the
 * frame before them.
 */

const FIXTURE = resolvePath(
  dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/presented-frame/frame-barcode-30fps.webm'
)
const FPS = 30

const timecode = (page: Page) => page.locator('[class*="timecode"]').first()

/** Frame `n`'s start as the readout shows it: whole milliseconds, rounded down. */
const at = (n: number) => `00:${(Math.floor((n * 1000) / FPS) / 1000).toFixed(3).padStart(6, '0')}`

/** The index of the source frame the preview canvas shows. */
function shownFrame(page: Page): Promise<number> {
  return previewCanvas(page).evaluate((element, bits) => {
    const canvas = element as HTMLCanvasElement
    const row = canvas.getContext('2d')!.getImageData(0, Math.floor(canvas.height * 0.4), canvas.width, 1).data
    let value = 0
    for (let k = 0; k < bits; k++) {
      const i = Math.floor(((k + 0.5) * canvas.width) / bits) * 4
      if (0.299 * row[i] + 0.587 * row[i + 1] + 0.114 * row[i + 2] > 128) value |= 1 << k
    }
    return value
  }, BARCODE_BITS)
}

/** The readout and the picture are both on frame `n`. */
async function expectOnFrame(page: Page, n: number) {
  await expect(timecode(page)).toHaveText(at(n))
  await expect.poll(() => shownFrame(page), { message: `the picture is source frame ${n}` }).toBe(n)
}

test.describe('ESCSUITE-670: the arrows step one frame, with Shift one second', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, FIXTURE)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Home')
    await expect(timecode(page)).toHaveText('00:00.000')
  })

  test('the timecode follows →, ←, Shift+→, Shift+←, a held key and the buttons', async ({ page }) => {
    await page.keyboard.press('ArrowRight')
    await expect(timecode(page)).toHaveText('00:00.033')
    await page.keyboard.press('Shift+ArrowRight')
    await expect(timecode(page)).toHaveText('00:01.033')
    await page.keyboard.press('ArrowLeft')
    await expect(timecode(page)).toHaveText('00:01.000')
    await page.keyboard.press('Shift+ArrowLeft')
    await expect(timecode(page)).toHaveText('00:00.000')
    await page.keyboard.press('ArrowLeft')
    await expect(timecode(page)).toHaveText('00:00.000')

    // Held: the first keydown and nine repeats, none of them lost.
    for (let i = 0; i < 10; i++) await page.keyboard.down('ArrowRight')
    await page.keyboard.up('ArrowRight')
    await expect(timecode(page)).toHaveText(at(10))

    await page.getByRole('button', { name: 'Previous frame', exact: true }).click()
    await expect(timecode(page)).toHaveText(at(9))
    await page.getByRole('button', { name: 'Next frame', exact: true }).click({ modifiers: ['Shift'] })
    await expect(timecode(page)).toHaveText(at(39))

    // The end: one more step stays there, and one back is the last frame.
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowRight')
    await expect(timecode(page)).toHaveText('00:05.000')
    await page.keyboard.press('ArrowLeft')
    await expect(timecode(page)).toHaveText(at(149))
  })

  test('the preview shows the frame each step lands on', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'The canvas readback was measured on Chromium only, like ESCSUITE-358')

    for (let n = 1; n <= 9; n++) {
      await page.keyboard.press('ArrowRight')
      await expectOnFrame(page, n)
    }
    for (let n = 8; n >= 5; n--) {
      await page.keyboard.press('ArrowLeft')
      await expectOnFrame(page, n)
    }
    await page.keyboard.press('Shift+ArrowRight')
    await expectOnFrame(page, 35)

    for (let i = 0; i < 12; i++) await page.keyboard.down('ArrowRight')
    await page.keyboard.up('ArrowRight')
    await expectOnFrame(page, 47)

    // Home from the next frame: the transport's other keys show their frame too.
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await expectOnFrame(page, 1)
    await page.keyboard.press('Home')
    await expectOnFrame(page, 0)
  })
})
