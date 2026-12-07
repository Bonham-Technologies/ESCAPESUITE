import { readFileSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, exportButtonName, importMediaAndAddToTimeline, openExportAdvancedOptions, openExportDialog } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { previewCanvas } from '../../utils/mediaHealth'

/**
 * ESCSUITE-540: fit on add. A clip whose picture is not the project canvas's
 * size used to be added at native pixels (scale 1): a 2560x1440 WebM in a new
 * 1920x1080 project showed only its centre 1920x1080, edges cut off in the
 * preview and the export, and a 640x360 clip sat as a small box in a black
 * frame. Now "Add to timeline" scales it to fit: letterboxed, centred, fully
 * visible, filling one axis.
 *
 * `fixtures/fit-on-add/corners-2560x1440.webm` is mid grey with a flat square
 * in each corner (red, green / blue, white). At native pixels the canvas shows
 * only grey (the squares lie outside the centre 1920x1080); fitted, the four
 * squares are in the canvas's four corners, in the preview and in the export.
 * `fixtures/zoom-region/quadrants.webm` is 640x360, four flat quadrants: at
 * native pixels the canvas's corners are black; fitted (3x) they are the four
 * quadrant colours.
 *
 * The export runs at 480p to keep the encode short: the export scales the
 * whole project frame, so the corners are still the corners.
 *
 * WebKit's Linux port paints a `<video>` outside the document black, so the
 * in-page WebM export there has no picture to check (see ESCSUITE-454 and
 * ESCSUITE-475): the first case probes that by reading the fixture itself the
 * way it reads the export, and skips only its export half in WebKit when the
 * probe sees black, after the preview and the stored scale have been checked.
 * Anywhere else a black export fails.
 */

const FIXTURES = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../fixtures')
const LARGE = resolvePath(FIXTURES, 'fit-on-add/corners-2560x1440.webm')
const SMALL = resolvePath(FIXTURES, 'zoom-region/quadrants.webm')

type Colour = 'red' | 'green' | 'blue' | 'white' | 'grey' | 'black'
const COLOURS: Record<Colour, [number, number, number]> = {
  red: [255, 0, 0],
  green: [0, 255, 0],
  blue: [0, 0, 255],
  white: [255, 255, 255],
  grey: [128, 128, 128],
  black: [0, 0, 0],
}

/**
 * Points as fractions of the frame, and the colour each must be once the clip
 * fills the frame. The corner points sit 3% in: inside the large fixture's
 * corner squares once fitted (256 source px is 13% of 1920 wide at 0.75), and
 * well outside them — on grey — at native pixels.
 */
const CORNERS: [number, number][] = [
  [0.03, 0.03],
  [0.97, 0.03],
  [0.03, 0.97],
  [0.97, 0.97],
]
const CORNER_COLOURS: Colour[] = ['red', 'green', 'blue', 'white']

/** Name the nearest of {@link COLOURS} for each 5x5-averaged sample. */
function nameColours(samples: [number, number, number][]): Colour[] {
  return samples.map(([r, g, b]) => {
    let best: Colour = 'black'
    let bestDistance = Infinity
    for (const [name, [cr, cg, cb]] of Object.entries(COLOURS) as [Colour, [number, number, number]][]) {
      const distance = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2
      if (distance < bestDistance) {
        best = name
        bestDistance = distance
      }
    }
    return best
  })
}

/** The preview canvas's colour at each of `points` (fractions of its backing store). */
async function previewColours(page: Page, points: [number, number][]): Promise<Colour[]> {
  const samples = await previewCanvas(page).evaluate((element, points) => {
    const canvas = element as HTMLCanvasElement
    const ctx = canvas.getContext('2d')!
    return points.map(([fx, fy]) => {
      const x = Math.min(canvas.width - 3, Math.max(2, Math.round(fx * canvas.width)))
      const y = Math.min(canvas.height - 3, Math.max(2, Math.round(fy * canvas.height)))
      const { data } = ctx.getImageData(x - 2, y - 2, 5, 5)
      const sum = [0, 0, 0]
      for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c]
      return sum.map((s) => s / (data.length / 4)) as [number, number, number]
    })
  }, points)
  return nameColours(samples)
}

/** The one clip's stored scale, through `GET_STATE`. */
function clipScale(page: Page): Promise<{ scaleX: number; scaleY: number }> {
  return page.evaluate(
    () =>
      new Promise<{ scaleX: number; scaleY: number }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('GET_STATE never answered')), 15_000)
        const onMessage = (event: Event) => {
          const detail = (event as CustomEvent).detail
          if (detail?.type !== 'STATE') return
          clearTimeout(timer)
          window.removeEventListener('videoeditor:message', onMessage)
          const { scaleX, scaleY } = detail.payload.project.timeline.clips[0].transform
          resolve({ scaleX, scaleY })
        }
        window.addEventListener('videoeditor:message', onMessage)
        window.postMessage({ type: 'GET_STATE' }, '*')
      })
  )
}

/** Export the timeline as a 480p WebM and return its bytes. */
async function exportWebm480p(page: Page): Promise<Buffer> {
  await openExportDialog(page)
  await openExportAdvancedOptions(page)
  await page.getByRole('radio', { name: /WebM/ }).check()
  await page.locator('select').filter({ has: page.locator('option[value="480p"]') }).selectOption('480p')
  const download = page.waitForEvent('download', { timeout: 120_000 })
  await page.getByRole('button', { name: exportButtonName('webm') }).last().click()
  return readFileSync(await (await download).path())
}

/** Decode `bytes` (a WebM) outside the document and name the colour at each of `points` at 0.5 s. */
async function exportedColours(page: Page, bytes: Buffer, points: [number, number][]): Promise<Colour[]> {
  const samples = await page.evaluate(
    async ({ base64, points }) => {
      const binary = atob(base64)
      const array = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) array[i] = binary.charCodeAt(i)
      const url = URL.createObjectURL(new Blob([array], { type: 'video/webm' }))
      const video = document.createElement('video')
      video.muted = true
      video.preload = 'auto'
      video.src = url
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve()
        video.onerror = () => reject(new Error('the exported WebM did not load'))
      })
      const presented = new Promise<void>((resolve) => {
        const fallback = setTimeout(resolve, 2_000)
        video.requestVideoFrameCallback(() => {
          clearTimeout(fallback)
          resolve()
        })
      })
      const seeked = new Promise<void>((resolve) => {
        video.onseeked = () => resolve()
      })
      video.currentTime = 0.5
      await seeked
      await presented
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(video, 0, 0)
      URL.revokeObjectURL(url)
      return points.map(([fx, fy]) => {
        const x = Math.min(canvas.width - 3, Math.max(2, Math.round(fx * canvas.width)))
        const y = Math.min(canvas.height - 3, Math.max(2, Math.round(fy * canvas.height)))
        const { data } = ctx.getImageData(x - 2, y - 2, 5, 5)
        const sum = [0, 0, 0]
        for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c]
        return sum.map((s) => s / (data.length / 4)) as [number, number, number]
      })
    },
    { base64: bytes.toString('base64'), points }
  )
  return nameColours(samples)
}

async function openArtist(page: Page): Promise<void> {
  // Vercel Analytics' dev script is a third-party host: never reached from a test.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await expect(page.locator('#resolution-select')).toHaveValue('1080p')
}

test.describe('ESCSUITE-540: a clip added to the timeline fits the canvas', () => {
  test('a 2560x1440 clip in a 1080p project shows all four corners, in the preview and the export', async ({ page, browserName }) => {
    test.setTimeout(180_000)
    await openArtist(page)

    // Read the source the way the export is read below: an engine that paints
    // a detached <video> black sees black here too, so its export can't be judged.
    const probe = await exportedColours(page, readFileSync(LARGE), CORNERS)
    const blackDetachedVideo = browserName === 'webkit' && probe.every((c) => c === 'black')
    if (!blackDetachedVideo) {
      expect(probe, 'the fixture read by the detached-element reader').toEqual(CORNER_COLOURS)
    }

    await importMediaAndAddToTimeline(page, LARGE)

    // The preview's four corners are the source's four corners, and its
    // middle is the source's grey. At native pixels every point read grey.
    await expect
      .poll(() => previewColours(page, [...CORNERS, [0.5, 0.5]]), {
        message: 'the preview shows the whole 2560x1440 picture',
        timeout: 20_000,
      })
      .toEqual([...CORNER_COLOURS, 'grey'])

    // Stored on the clip, so a saved project reopens as it is: 1920 / 2560.
    const scale = await clipScale(page)
    expect(scale.scaleX).toBeCloseTo(0.75, 10)
    expect(scale.scaleY).toBeCloseTo(0.75, 10)

    // The export draws what the preview drew.
    test.skip(
      blackDetachedVideo,
      'This engine paints a <video> outside the document black (WebKit’s Linux port does), so the in-page export draws no picture to check'
    )
    const bytes = await exportWebm480p(page)
    expect(await exportedColours(page, bytes, [...CORNERS, [0.5, 0.5]]), 'the exported frame').toEqual([
      ...CORNER_COLOURS,
      'grey',
    ])
  })

  test('a 640x360 clip in a 1080p project fills the frame instead of sitting in a black border', async ({ page }) => {
    test.setTimeout(90_000)
    await openArtist(page)
    await importMediaAndAddToTimeline(page, SMALL)

    // 640x360 is 16:9 like the canvas, so it fills both axes: the corners are
    // the quadrants' colours, not the black around a 640x360 box.
    await expect
      .poll(() => previewColours(page, CORNERS), { message: 'the preview is filled by the clip', timeout: 20_000 })
      .toEqual(CORNER_COLOURS)
    expect(await clipScale(page)).toEqual({ scaleX: 3, scaleY: 3 })
  })
})
