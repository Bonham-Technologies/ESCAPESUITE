import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { keptTakes, syncAccessHandlesAvailable, waitForKeptBytes } from '../../utils/craftTakes'
import { runAxeCheck } from '../../utils/accessibility'

/**
 * ESCSUITE-566: CRAFT records only the region of the screen the user draws,
 * so nothing else that was shared reaches the file.
 *
 * The shared "screen" here is a 640×360 canvas painted red on its left half
 * and blue on its right half. Each take records the right half, so the stored
 * file must be 320×360 and every sampled pixel blue: a red pixel anywhere is
 * the left half leaking into the file. One pair of takes then doubles the
 * shared picture's size mid-take, where the same crop would land on the red
 * half: the rest of those takes must be black.
 *
 * Chromium only: it is the one browser whose capture permissions can be
 * granted headlessly, and Linux WebKit in CI has no MediaRecorder and paints
 * an off-document <video> black, which the pixel checks read.
 */

const CRAFT_URL = 'http://localhost:5174'
const SOURCE = { width: 640, height: 360 }
const RIGHT_HALF = { left: 320, top: 0, width: 320, height: 360 }
/** The notice a take raises when it loses its region (ESCSUITE-571). */
const REGION_LOST =
  'The region was lost because the shared window changed size: the rest of this recording is black. Stop and start again to carry on.'

interface Picture {
  width: number
  height: number
  /** [r, g, b] at the four corners (3 px in) and the centre of a middle frame. */
  samples: number[][]
}

/** Replace the share picker's answer with the two-colour screen described above. */
async function shareTwoColourScreen(page: Page): Promise<void> {
  await page.addInitScript(({ width, height }) => {
    const w = window as unknown as {
      __layerMediaDevices: (o: Record<string, unknown>) => void
      __syntheticMedia: { makeAudioTrack: () => MediaStreamTrack }
      __resizeSharedScreen?: (width: number, height: number) => void
    }
    const getDisplayMedia = async (constraints?: DisplayMediaStreamOptions) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')!
      const paint = () => {
        ctx.fillStyle = '#ff0000'
        ctx.fillRect(0, 0, canvas.width / 2, canvas.height)
        ctx.fillStyle = '#0000ff'
        ctx.fillRect(canvas.width / 2, 0, canvas.width / 2, canvas.height)
      }
      // The shared window is resized, or the capture rescaled: the same picture at a new pixel size.
      w.__resizeSharedScreen = (newWidth, newHeight) => {
        canvas.width = newWidth
        canvas.height = newHeight
        paint()
      }
      paint()
      const timer = setInterval(paint, 33)
      const stream = canvas.captureStream(30)
      stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer))
      if (constraints?.audio) stream.addTrack(w.__syntheticMedia.makeAudioTrack())
      return stream
    }
    w.__layerMediaDevices({ getDisplayMedia })
  }, SOURCE)
}

/** Take WebCodecs away, so a screen take falls back to MediaRecorder. */
async function withoutWebCodecs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).VideoEncoder
  })
}

async function openCraft(page: Page): Promise<void> {
  await mockSyntheticMedia(page)
  await shareTwoColourScreen(page)
  await grantMediaPermissions(page)
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }),
  )
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')
}

const regionSetting = (page: Page) => page.getByRole('checkbox', { name: 'Record only a region of the screen' })
const framingStep = (page: Page) => page.getByRole('form', { name: 'Choose the region to record' })
const field = (page: Page, name: string) => page.getByRole('spinbutton', { name, exact: true })
const sourceButton = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true })

/** Turn the setting on and start a take; return once the region can be drawn. */
async function startToFraming(page: Page, pip = false): Promise<void> {
  await expect(sourceButton(page, 'Screen')).toBeEnabled({ timeout: 30_000 })
  if (pip) {
    await expect(sourceButton(page, 'Webcam')).toBeEnabled({ timeout: 30_000 })
    await sourceButton(page, 'Webcam').click()
    await expect(sourceButton(page, 'Webcam')).toHaveAttribute('aria-pressed', 'true')
  }
  if (!(await regionSetting(page).isChecked())) await regionSetting(page).check()
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(framingStep(page)).toBeVisible({ timeout: 30_000 })
  await expect(field(page, 'Left')).toBeFocused()
}

/** Set the region from the keyboard: the fields, then Enter. */
async function typeRegion(page: Page, region: typeof RIGHT_HALF): Promise<void> {
  // Size first: a left edge of 320 leaves room only for a region 320 wide.
  for (const [name, value] of [
    ['Width', region.width],
    ['Height', region.height],
    ['Left', region.left],
    ['Top', region.top],
  ] as const) {
    await field(page, name).fill(String(value))
  }
  await field(page, 'Top').press('Enter')
}

/** Record for two seconds, stop, and wait for the library row. */
async function recordAndStop(page: Page): Promise<void> {
  await expect(framingStep(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(2000)
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect(page.getByRole('button', { name: /^Play / }).first()).toBeVisible({ timeout: 30_000 })
}

/**
 * The size of a stored take's picture, and a few of its pixels from a frame in
 * the middle. `from` is the library (the one recording in `video-editor-db`)
 * or a folder in the origin-private file system (the first `recording_` file).
 */
async function storedPicture(page: Page, from: { folder: string } | 'library' = 'library'): Promise<Picture> {
  return page.evaluate(async (from) => {
    let blob: Blob
    if (from === 'library') {
      blob = await new Promise<Blob>((resolve, reject) => {
        const request = indexedDB.open('video-editor-db')
        request.onerror = () => reject(new Error('Failed to open video-editor-db'))
        request.onsuccess = () => {
          const getAll = request.result.transaction('videos', 'readonly').objectStore('videos').getAll()
          getAll.onsuccess = () => {
            const records = getAll.result as Array<{ blob: Blob; metadata?: { source?: string; role?: string } }>
            const takes = records.filter((r) => r.metadata?.source === 'recording' && r.metadata?.role !== 'webcam')
            if (takes.length !== 1) reject(new Error(`Expected one recording, found ${takes.length}`))
            else resolve(takes[0].blob)
          }
          getAll.onerror = () => reject(new Error('Failed to read videos store'))
        }
      })
    } else {
      type Entries = { entries(): AsyncIterable<[string, FileSystemHandle]> }
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(from.folder)
      let found: Blob | null = null
      for await (const [name, handle] of (dir as unknown as Entries).entries()) {
        if (handle.kind === 'file' && name.startsWith('recording_') && name.endsWith('.webm')) {
          found = await (handle as FileSystemFileHandle).getFile()
        }
      }
      if (!found) throw new Error('No recording in the folder')
      blob = found
    }
    const url = URL.createObjectURL(blob)
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'auto'
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve()
      video.onerror = () => reject(new Error('The take would not load in a <video>'))
      video.src = url
    })
    const middle = Number.isFinite(video.duration) ? video.duration / 2 : 1
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 5000)
      video.onseeked = () => {
        clearTimeout(timer)
        resolve()
      }
      video.currentTime = middle
    })
    const { videoWidth: width, videoHeight: height } = video
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(video, 0, 0)
    URL.revokeObjectURL(url)
    const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3))
    const samples = [
      at(3, 3),
      at(width - 4, 3),
      at(3, height - 4),
      at(width - 4, height - 4),
      at(Math.floor(width / 2), Math.floor(height / 2)),
    ]
    return { width, height, samples }
  }, from)
}

/** Black: the region was given up, and nothing else was read. */
function expectBlack(sample: number[], where: string): void {
  sample.forEach((channel) => expect(channel, `${where}: ${sample}`).toBeLessThan(40))
}

/** Blue, and nothing of the red half: VP9 shifts colours a little, not this far. */
function expectBlue(sample: number[], where: string): void {
  const [r, g, b] = sample
  expect(b, `${where}: ${sample}`).toBeGreaterThan(150)
  expect(r, `${where}: ${sample}`).toBeLessThan(90)
  expect(g, `${where}: ${sample}`).toBeLessThan(90)
}

test.describe('ESCSUITE-566: recording a region of the screen', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Only Chromium can be granted capture permissions headlessly; Linux WebKit has no MediaRecorder and paints off-document video black',
  )

  for (const { name, webcodecs } of [
    { name: 'WebCodecs', webcodecs: true },
    { name: 'MediaRecorder', webcodecs: false },
  ]) {
    test(`a screen-only ${name} take is stored at the region's size, with nothing from outside it`, async ({ page }) => {
      test.setTimeout(90_000)
      if (!webcodecs) await withoutWebCodecs(page)
      await openCraft(page)

      await startToFraming(page)
      await expect(page.getByText(`(${SOURCE.width} × ${SOURCE.height})`)).toBeVisible()
      await typeRegion(page, RIGHT_HALF)
      await recordAndStop(page)

      const picture = await storedPicture(page)
      expect([picture.width, picture.height]).toEqual([RIGHT_HALF.width, RIGHT_HALF.height])
      picture.samples.forEach((sample, i) => expectBlue(sample, `sample ${i}`))
    })
  }

  // QC, ESCSUITE-566: the crop is in the pixels of the frame it was fitted
  // against. When the shared picture changes size mid-take (a window resized,
  // a capture rescaled to the 1920×1080 limit, a move to another display) the
  // same pixels show something else: at twice the size, the right half's crop
  // lands on the red half. The rest of the take must be black instead.
  for (const { name, webcodecs } of [
    { name: 'WebCodecs', webcodecs: true },
    { name: 'MediaRecorder', webcodecs: false },
  ]) {
    test(`a ${name} region take goes black, never red, once the shared picture changes size`, async ({ page }) => {
      test.setTimeout(90_000)
      if (!webcodecs) await withoutWebCodecs(page)
      await openCraft(page)

      await startToFraming(page)
      await typeRegion(page, RIGHT_HALF)
      await expect(framingStep(page)).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
      await page.evaluate(
        ({ width, height }) => {
          ;(window as unknown as { __resizeSharedScreen: (w: number, h: number) => void }).__resizeSharedScreen(width, height)
        },
        { width: SOURCE.width * 2, height: SOURCE.height * 2 },
      )
      // ESCSUITE-571: the presenter is told, in the app's one live region,
      // while the take is still recording.
      const lost = page.locator('[aria-live="polite"]').getByText(REGION_LOST)
      await expect(lost).toBeVisible({ timeout: 10_000 })
      await expect(lost).toHaveCount(1)
      await page.waitForTimeout(2500)
      await page.getByRole('button', { name: 'Stop recording' }).click()
      await expect(page.getByRole('button', { name: /^Play / }).first()).toBeVisible({ timeout: 30_000 })

      const picture = await storedPicture(page)
      expect([picture.width, picture.height]).toEqual([RIGHT_HALF.width, RIGHT_HALF.height])
      picture.samples.forEach((sample, i) => expectBlack(sample, `sample ${i}`))
    })
  }

  test('a composited picture-in-picture take is stored at the region drawn with the mouse', async ({ page }) => {
    test.setTimeout(90_000)
    await openCraft(page)
    await startToFraming(page, true)

    // Drag over the right half of the letterboxed preview.
    const surface = page.getByTestId('region-surface')
    const box = (await surface.boundingBox())!
    const scale = Math.min(box.width / SOURCE.width, box.height / SOURCE.height)
    const picture = { x: box.x + (box.width - SOURCE.width * scale) / 2, y: box.y + (box.height - SOURCE.height * scale) / 2 }
    await page.mouse.move(picture.x + 330 * scale, picture.y + 10 * scale)
    await page.mouse.down()
    await page.mouse.move(picture.x + 630 * scale, picture.y + 350 * scale, { steps: 5 })
    await page.mouse.up()
    const drawn = { width: Number(await field(page, 'Width').inputValue()), height: Number(await field(page, 'Height').inputValue()) }
    expect(Number(await field(page, 'Left').inputValue())).toBeGreaterThanOrEqual(320)
    expect(drawn.width % 2).toBe(0)
    expect(drawn.height % 2).toBe(0)

    await page.getByRole('button', { name: 'Record this region' }).click()
    await recordAndStop(page)

    const stored = await storedPicture(page)
    expect([stored.width, stored.height]).toEqual([drawn.width, drawn.height])
    // The webcam sits in the bottom-right corner: the other corners are the region's own.
    stored.samples.slice(0, 3).forEach((sample, i) => expectBlue(sample, `corner ${i}`))
  })

  test('the region is remembered for the next take, and Cancel goes back to idle', async ({ page }) => {
    test.setTimeout(90_000)
    await openCraft(page)
    await startToFraming(page)
    await typeRegion(page, RIGHT_HALF)
    await recordAndStop(page)

    await startToFraming(page)
    for (const [name, value] of Object.entries({ Left: 320, Top: 0, Width: 320, Height: 360 })) {
      await expect(field(page, name)).toHaveValue(String(value))
    }
    // Every control in the step is labelled and reachable.
    expect((await runAxeCheck(page, { includeSelector: 'form' })).violations).toEqual([])
    await framingStep(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(framingStep(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Start recording' })).toBeEnabled()

    // With no screen there is nothing to crop, and the setting says so.
    await sourceButton(page, 'Screen').click()
    await expect(regionSetting(page)).toBeDisabled()
    await expect(regionSetting(page)).toHaveAccessibleDescription(/turn on Screen/)
  })

  test('a region take whose page closed mid-recording is recovered at the region’s size (ESCSUITE-466)', async ({
    browser,
  }) => {
    test.setTimeout(150_000)
    const context = await newContext(browser)
    try {
      const first = await context.newPage()
      await openCraft(first)
      test.skip(
        !(await syncAccessHandlesAvailable(first)),
        'This browser hands workers no OPFS sync access handle, so takes are not kept on the device',
      )
      await startToFraming(first)
      await typeRegion(first, RIGHT_HALF)
      await expect(first.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
      await first.waitForTimeout(4000)
      await waitForKeptBytes(first, 5_000)
      await first.close({ runBeforeUnload: false })

      const page = await context.newPage()
      await openCraft(page)
      await expect(page.getByRole('alertdialog', { name: 'Recover unfinished recording?' })).toBeVisible({ timeout: 15_000 })
      await page.getByRole('button', { name: 'Recover' }).click()
      await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })

      const picture = await storedPicture(page)
      expect([picture.width, picture.height]).toEqual([RIGHT_HALF.width, RIGHT_HALF.height])
      picture.samples.forEach((sample, i) => expectBlue(sample, `sample ${i}`))
      await expect.poll(() => keptTakes(page)).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('a region take is written to the chosen folder at the region’s size (ESCSUITE-530)', async ({ page }) => {
    test.setTimeout(90_000)
    const FOLDER = 'region-folder'
    // A stand-in folder picker in the origin-private file system, as ESCSUITE-530's own spec uses.
    await page.addInitScript((folderName: string) => {
      const w = window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }
      w.showDirectoryPicker = async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle(folderName, { create: true })
      const proto = FileSystemHandle.prototype as unknown as {
        queryPermission: () => Promise<PermissionState>
        requestPermission: () => Promise<PermissionState>
      }
      proto.queryPermission = async () => 'granted'
      proto.requestPermission = async () => 'granted'
    }, FOLDER)
    await openCraft(page)
    const setting = page.getByRole('checkbox', { name: 'Save recordings to a folder' })
    await setting.click()
    await expect(setting).toBeChecked()

    await startToFraming(page)
    await typeRegion(page, RIGHT_HALF)
    await recordAndStop(page)

    await expect
      .poll(async () => (await storedPicture(page, { folder: FOLDER }).catch(() => null))?.width ?? 0, {
        timeout: 15_000,
      })
      .toBe(RIGHT_HALF.width)
    const picture = await storedPicture(page, { folder: FOLDER })
    expect(picture.height).toBe(RIGHT_HALF.height)
    picture.samples.forEach((sample, i) => expectBlue(sample, `sample ${i}`))
  })
})

async function newContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext()
  await context.route('https://va.vercel-scripts.com/**', (route) => route.abort())
  return context
}
