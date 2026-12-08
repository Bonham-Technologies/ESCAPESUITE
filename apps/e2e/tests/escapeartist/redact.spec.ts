import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { ARTIST_URL, exportButtonName, inspector, openExportAdvancedOptions, openExportDialog, seedTextClip } from '../../utils/artist'
import { previewCanvas } from '../../utils/mediaHealth'
import { waitForAppReady } from '../../utils/ready'

/**
 * Redact (ESCSUITE-565): an opaque box over something secret, exported.
 *
 * The secret is ARTIST's default text overlay — white "Text" at the centre of
 * the frame. A Redact box goes on top of it from the inspector's empty state,
 * recoloured to a mid blue so that a decoder that paints black (Linux WebKit's
 * off-document `<video>`, ESCSUITE-475) cannot pass for a black redaction.
 * Then:
 *
 * - the preview's pixels under the box are the fill exactly — the renderer is
 *   the same function every export draws with, and the preview is a lossless
 *   2D canvas, so here the check is exact;
 * - each format the browser can export (GIF always; WebM and MP4 where its
 *   encoders allow) is exported, decoded in the page and sampled over the
 *   middle of the box. MP4 and WebM are lossy and GIF is a 256-colour
 *   palette, so the decoded pixels are held to the fill *within a tolerance*
 *   and to being uniform; the white text under the box is 150+ code values
 *   away from that blue on every channel, so a box that let any of it through
 *   fails. The sample keeps clear of the box's edges, where chroma
 *   subsampling may bleed a pixel or two of the neighbouring black.
 *
 * The unit tests (`canvasRenderer.redaction.test.ts` and one per exporter)
 * prove the frame handed to each encoder is the fill exactly; this proves it
 * survives a real browser's encoders.
 */

/** The fill the spec picks, and its channels. */
const FILL_HEX = '#3366cc'
const FILL = [0x33, 0x66, 0xcc]

/** The middle of the default 20% x 20% box centred in the frame, clear of its edges. */
const SAMPLE = { x0: 0.43, x1: 0.57, y0: 0.43, y1: 0.57 }

/**
 * How far a decoded channel may sit from the fill: a palette's or a lossy
 * codec's rounding. Measured in headless Chromium (2026-12-08): GIF exact,
 * WebM and MP4 one code value off and perfectly uniform. Video gets room for
 * another browser's colour conversion (Firefox's VP9 path has measured
 * BT.601/709 shifts of several code values, ESCSUITE-503); the text under the
 * box is 150+ away on every channel either way.
 */
const TOLERANCE = { gif: 4, webm: 12, mp4: 12 } as const

interface BoxSample {
  /** Per channel R, G, B: the smallest and largest value inside the sample. */
  min: number[]
  max: number[]
}

/** Read the sample region of whatever `source` names, drawn into a canvas the size of its frame. */
async function sampleFile(page: Page, bytes: Buffer, mimeType: string, kind: 'image' | 'video'): Promise<BoxSample | null> {
  return page.evaluate(
    async ({ base64, mimeType, kind, sample }) => {
      const binary = atob(base64)
      const data = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i)
      const url = URL.createObjectURL(new Blob([data], { type: mimeType }))
      let source: HTMLImageElement | HTMLVideoElement
      let width: number
      let height: number
      if (kind === 'image') {
        const img = new Image()
        img.src = url
        await img.decode()
        source = img
        width = img.naturalWidth
        height = img.naturalHeight
      } else {
        const video = document.createElement('video')
        if (video.canPlayType(mimeType) === '') return null
        video.muted = true
        video.src = url
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve()
          video.onerror = () => reject(new Error(`the exported ${mimeType} does not decode`))
        })
        video.currentTime = Math.min(1, video.duration / 2)
        await new Promise<void>((resolve) => {
          video.onseeked = () => resolve()
        })
        source = video
        width = video.videoWidth
        height = video.videoHeight
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(source, 0, 0, width, height)
      const x0 = Math.ceil(sample.x0 * width)
      const y0 = Math.ceil(sample.y0 * height)
      const pixels = ctx.getImageData(x0, y0, Math.floor(sample.x1 * width) - x0, Math.floor(sample.y1 * height) - y0).data
      URL.revokeObjectURL(url)
      const min = [255, 255, 255]
      const max = [0, 0, 0]
      for (let i = 0; i < pixels.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          min[c] = Math.min(min[c], pixels[i + c])
          max[c] = Math.max(max[c], pixels[i + c])
        }
      }
      return { min, max }
    },
    { base64: bytes.toString('base64'), mimeType, kind, sample: SAMPLE }
  )
}

/** The same region of the live preview canvas. */
async function samplePreview(page: Page): Promise<BoxSample> {
  return previewCanvas(page).evaluate((el, sample) => {
    const canvas = el as HTMLCanvasElement
    const ctx = canvas.getContext('2d')!
    const x0 = Math.ceil(sample.x0 * canvas.width)
    const y0 = Math.ceil(sample.y0 * canvas.height)
    const pixels = ctx.getImageData(x0, y0, Math.floor(sample.x1 * canvas.width) - x0, Math.floor(sample.y1 * canvas.height) - y0).data
    const min = [255, 255, 255]
    const max = [0, 0, 0]
    for (let i = 0; i < pixels.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c], pixels[i + c])
        max[c] = Math.max(max[c], pixels[i + c])
      }
    }
    return { min, max }
  }, SAMPLE)
}

/** Every channel of every sampled pixel within `tolerance` of the fill. */
function expectFill(sample: BoxSample, tolerance: number, what: string): void {
  for (let c = 0; c < 3; c++) {
    expect(sample.min[c], `${what}: channel ${'RGB'[c]} lowest`).toBeGreaterThanOrEqual(FILL[c] - tolerance)
    expect(sample.max[c], `${what}: channel ${'RGB'[c]} highest`).toBeLessThanOrEqual(FILL[c] + tolerance)
  }
  test.info().annotations.push({ type: what, description: `min ${sample.min.join(',')} max ${sample.max.join(',')}` })
}

/** Export in `format` through the dialog's Advanced options and return the file's bytes, or null when the browser cannot. */
async function exportAs(page: Page, format: 'gif' | 'webm' | 'mp4'): Promise<Buffer | null> {
  await openExportDialog(page)
  await openExportAdvancedOptions(page)
  const radio = page.getByRole('radio', { name: new RegExp(format === 'gif' ? 'GIF' : format === 'mp4' ? 'MP4' : 'WebM') })
  if (!(await radio.isEnabled())) return null
  await radio.check()
  const button = page.getByRole('button', { name: exportButtonName(format) }).last()
  if (!(await button.isEnabled())) return null
  const downloadPromise = page.waitForEvent('download', { timeout: 120_000 })
  await button.click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`))
  const path = await download.path()
  expect(path, 'the export has no file').toBeTruthy()
  return readFile(path!)
}

test.describe('Redact (ESCSUITE-565)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')

    // The secret: white text in the middle of the frame. Before the box, the
    // preview shows it there.
    await seedTextClip(page)
    await expect.poll(async () => Math.max(...(await samplePreview(page)).max), {
      message: 'the text under where the box will go is drawn in the preview',
    }).toBeGreaterThan(128)

    // Deselect, then add the box from the empty inspector.
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Redact' }).click()
    await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible()

    const panel = inspector(page)
    await expect(panel.getByText(/A solid box: nothing under it is in the preview or an export/)).toBeVisible()
    // Its opacity is held at 100%.
    await expect(panel.getByRole('slider', { name: 'Opacity' })).toBeDisabled()
    await panel.getByLabel('Fill color').fill(FILL_HEX)
  })

  test('covers the text in the preview with the fill, exactly', async ({ page }) => {
    await expect.poll(async () => samplePreview(page)).toEqual({ min: FILL, max: FILL })
  })

  test('exports as GIF with the box a uniform fill', async ({ page }) => {
    const bytes = await exportAs(page, 'gif')
    expect(bytes, 'GIF export needs no WebCodecs, so every browser offers it').not.toBeNull()
    const sample = await sampleFile(page, bytes!, 'image/gif', 'image')
    expectFill(sample!, TOLERANCE.gif, 'GIF box')
  })

  for (const format of ['webm', 'mp4'] as const) {
    test(`exports as ${format === 'webm' ? 'WebM' : 'MP4'} with the box a uniform fill`, async ({ page, browserName }) => {
      const bytes = await exportAs(page, format)
      test.skip(bytes === null, `this browser cannot encode ${format}; CI's Chromium proves it`)
      const mimeType = format === 'webm' ? 'video/webm' : 'video/mp4'
      const sample = await sampleFile(page, bytes!, mimeType, 'video')
      test.skip(sample === null, `this browser cannot play its own ${format} export back to sample it`)
      // WebKit's Linux port paints a <video> outside the document black
      // (ESCSUITE-475), so the reader sees pure black there whatever the file
      // holds. The fill is mid blue, so black is never a pass: elsewhere it
      // fails below, and only this engine's all-black read is skipped.
      test.skip(
        browserName === 'webkit' && sample!.max.every((c) => c === 0),
        'This engine paints a <video> outside the document black (WebKit’s Linux port does), so the export cannot be sampled here',
      )
      expectFill(sample!, TOLERANCE[format], `${format} box`)
    })
  }
})
