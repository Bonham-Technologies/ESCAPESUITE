import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { installMediaHealthProbe } from '../../utils/mediaHealth'
import { waitForAppReady } from '../../utils/ready'
import { canConvertToMp4 } from '../../utils/webcodecs'

/**
 * ESCSUITE-594: a webcam file that never loads no longer hangs the MP4
 * conversion. Converting a separate-tracks take reads the webcam part's header
 * in a `<video>` of its own, and that wait used to end only on `loadedmetadata`
 * or `error`: an element that reported neither held the conversion forever,
 * with no message. It now gives up after `COMPANION_LOAD_TIMEOUT_MS` (15 s in
 * `apps/craft/src/core/converter.ts`), writes the screen alone and says the
 * webcam was left out.
 *
 * A real Chromium always settles a media load one way or the other (an empty
 * or truncated blob fires `error`), so no file reproduces the hang. The init
 * script below makes one: once armed with the webcam part's size, the first
 * `<video>` whose `src` is a blob URL of exactly that many bytes never hears
 * its `loadedmetadata` or `error`. A capturing listener on the element itself
 * runs before the converter's `on…` handlers and stops each event there. The
 * script arms itself only for the conversion, after the take is saved, and
 * holds one element, so the library's own reads of the part are untouched.
 *
 * The 15 s wait runs on Playwright's clock: installed after the take is
 * recorded (so the recorder runs on real timers), with time flowing as usual,
 * and fast-forwarded past the bound once the webcam element is held. Before
 * the fix there is no timer to fire, so the conversion never finishes and
 * the download wait times out.
 *
 * The take is real (`mockSyntheticMedia`: canvases for the screen and the
 * camera, an oscillator for the microphone), and so is the conversion:
 * WebCodecs H.264. Chromium only, as `escapecraft/separate-tracks.spec.ts`:
 * the mode needs WebCodecs and `MediaStreamTrackProcessor`, and only Chromium
 * can be granted camera permission headlessly.
 */

const CRAFT_URL = 'http://localhost:5174'

/** `COMPANION_LOAD_TIMEOUT_MS` in `apps/craft/src/core/converter.ts`. */
const COMPANION_LOAD_TIMEOUT_MS = 15_000

/** `MP4_SAVED_WITHOUT_WEBCAM` in `apps/craft/src/utils/notices.ts`. */
const CAMERA_LEFT_OUT = 'Saved as MP4 — without the webcam: its own track could not be read'

interface HoldState {
  /** Size in bytes of the blob whose element is to be held; null while disarmed. */
  bytes: number | null
  /** Set once an element has been held. */
  held: boolean
  /** Blob URL to blob size, for every URL made from a Blob. */
  sizes: Map<string, number>
}

/** The init script: see the file comment. Disarmed until {@link armHold}. */
async function installWebcamHold(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: HoldState = { bytes: null, held: false, sizes: new Map() }
    ;(window as unknown as { __webcamHold: HoldState }).__webcamHold = state

    const createObjectURL = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = createObjectURL(object)
      if (object instanceof Blob) state.sizes.set(url, object.size)
      return url
    }

    const swallow = (event: Event) => event.stopImmediatePropagation()
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      ...descriptor,
      set(this: HTMLMediaElement, value: string) {
        if (
          state.bytes !== null &&
          !state.held &&
          this instanceof HTMLVideoElement &&
          state.sizes.get(value) === state.bytes
        ) {
          state.held = true
          // At the target, capturing listeners run before the non-capturing
          // `onloadedmetadata`/`onerror` handlers, whenever they were added.
          this.addEventListener('loadedmetadata', swallow, true)
          this.addEventListener('error', swallow, true)
        }
        descriptor.set!.call(this, value)
      },
    })
  })
}

/** Arm the hold for the blob of `bytes` bytes. */
async function armHold(page: Page, bytes: number): Promise<void> {
  await page.evaluate((size) => {
    ;(window as unknown as { __webcamHold: HoldState }).__webcamHold.bytes = size
  }, bytes)
}

interface StoredPart {
  role?: string
  width: number
  height: number
  size: number
}

/** Every stored recording's role, size in pixels and size in bytes. */
async function readStoredParts(page: Page): Promise<StoredPart[]> {
  return page.evaluate(
    () =>
      new Promise<StoredPart[]>((resolve, reject) => {
        const request = indexedDB.open('video-editor-db')
        request.onerror = () => reject(new Error('could not open video-editor-db'))
        request.onsuccess = () => {
          const getAll = request.result.transaction('videos', 'readonly').objectStore('videos').getAll()
          getAll.onerror = () => reject(new Error('could not read the videos store'))
          getAll.onsuccess = () => {
            const records = getAll.result as { blob: Blob; metadata: Record<string, unknown> }[]
            resolve(
              records.map((record) => ({
                role: record.metadata.role as string | undefined,
                width: record.metadata.width as number,
                height: record.metadata.height as number,
                size: record.blob.size,
              }))
            )
          }
        }
      })
  )
}

/** Record a screen plus webcam take with the webcam as its own track. */
async function recordScreenAndWebcamTake(page: Page): Promise<void> {
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')

  // Exact names: "Webcam" is a substring of the separate-track toggle's name.
  const sourceButton = (label: string) => page.getByRole('button', { name: label, exact: true })
  await expect(sourceButton('Screen')).toBeEnabled({ timeout: 30_000 })
  const webcam = sourceButton('Webcam')
  await expect(webcam).toBeEnabled({ timeout: 30_000 })
  await webcam.click()
  await expect(webcam).toHaveAttribute('aria-pressed', 'true')

  const separateTracks = page.getByRole('button', { name: 'Record webcam as a separate track' })
  await expect(separateTracks).toBeEnabled({ timeout: 30_000 })
  await separateTracks.click()
  await expect(separateTracks).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(2000) // the take's length, not a wait for something
  await page.getByRole('button', { name: 'Stop recording' }).click()
}

/** What the page makes of a downloaded MP4 while it plays. */
interface Mp4Playback {
  width: number
  height: number
  duration: number
  /** How far `currentTime` moved in the second it was left playing. */
  advanced: number
  /** Frames presented in that second, counted by the media-health probe. */
  presentedFrames: number
  /** Widest per-channel pixel range inside the webcam overlay's box, mid-file. */
  overlaySpread: number
}

/**
 * Load `base64` as an MP4 in a `<video>` made with `document.createElement`,
 * which `installMediaHealthProbe` tracks; play it for a second; then seek to
 * the middle and measure the box the webcam would have been drawn in.
 */
async function playMp4(page: Page, base64: string): Promise<Mp4Playback> {
  return page.evaluate(async (encoded) => {
    const probe = (window as unknown as {
      __mediaHealth?: { frames: WeakMap<HTMLMediaElement, number> }
    }).__mediaHealth
    if (!probe) throw new Error('installMediaHealthProbe must run before the page loads')

    const binary = atob(encoded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    const url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }))
    const video = document.createElement('video')
    video.muted = true
    try {
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve()
        video.onerror = () => reject(new Error('the downloaded MP4 would not load in a <video>'))
        video.src = url
      })

      const startTime = video.currentTime
      const startFrames = probe.frames.get(video) ?? 0
      await video.play()
      await new Promise((resolve) => window.setTimeout(resolve, 1000))
      video.pause()
      const advanced = video.currentTime - startTime
      const presentedFrames = (probe.frames.get(video) ?? 0) - startFrames

      await new Promise<void>((resolve, reject) => {
        video.onseeked = () => resolve()
        video.onerror = () => reject(new Error('the downloaded MP4 would not seek'))
        video.currentTime = video.duration / 2
      })
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(video, 0, 0)
      // The default overlay box: bottom right, 20% of the width, 16:9, 20 px in.
      const boxWidth = Math.round(canvas.width * 0.2)
      const boxHeight = Math.round((boxWidth * 9) / 16)
      const inset = 20
      const { data } = ctx.getImageData(
        canvas.width - boxWidth - inset,
        canvas.height - boxHeight - inset,
        boxWidth,
        boxHeight
      )
      const min = [255, 255, 255]
      const max = [0, 0, 0]
      for (let i = 0; i < data.length; i += 4) {
        for (let channel = 0; channel < 3; channel++) {
          min[channel] = Math.min(min[channel], data[i + channel])
          max[channel] = Math.max(max[channel], data[i + channel])
        }
      }

      return {
        width: video.videoWidth,
        height: video.videoHeight,
        duration: video.duration,
        advanced,
        presentedFrames,
        overlaySpread: Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]),
      }
    } finally {
      URL.revokeObjectURL(url)
    }
  }, base64)
}

test.describe('ESCSUITE-594: a webcam part that never loads', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Separate-tracks recording needs WebCodecs and MediaStreamTrackProcessor, and only Chromium can be granted camera permission headlessly'
  )

  test('converts to MP4 with the screen alone and says the webcam was left out', async ({ page }) => {
    test.setTimeout(150_000)

    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await installMediaHealthProbe(page)
    await installWebcamHold(page)
    await recordScreenAndWebcamTake(page)

    // Screen, webcam and microphone: three rows, so every part was saved.
    await expect(page.getByRole('button', { name: /Open .+ in Editor/ })).toHaveCount(3, {
      timeout: 60_000,
    })
    test.skip(!(await canConvertToMp4(page)), 'This browser cannot encode H.264')

    const parts = await readStoredParts(page)
    const screen = parts.find((part) => part.role === 'screen')
    const webcamPart = parts.find((part) => part.role === 'webcam')
    expect(screen, 'the take has a screen part').toBeDefined()
    expect(webcamPart, 'the take has a webcam part').toBeDefined()
    // The hold finds the webcam's blob by its size, so no other part may share it.
    expect(parts.filter((part) => part.size === webcamPart!.size)).toHaveLength(1)

    // Timers from here on are Playwright's, flowing in real time until the
    // fast-forward below.
    await page.clock.install()
    await armHold(page, webcamPart!.size)

    const mp4Button = page.getByRole('button', { name: /Download .+ as MP4/ })
    await expect(mp4Button).toBeEnabled()
    const downloadPromise = page.waitForEvent('download', { timeout: 60_000 })
    await mp4Button.click()

    // The converter set the webcam element's source, and that element will
    // now never report a header or an error.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __webcamHold: HoldState }).__webcamHold.held), {
        message: 'the conversion never loaded the webcam part',
        timeout: 30_000,
      })
      .toBe(true)
    // The row shows the conversion under way while the webcam is held, so the
    // progress bar's absence below means it cleared, not that it never came.
    const progress = page.getByRole('progressbar', { name: /Converting .+ to MP4/ })
    await expect(progress).toBeVisible()
    await page.clock.fastForward(COMPANION_LOAD_TIMEOUT_MS + 1000)

    // The conversion finishes on the screen alone, and says so.
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/\.mp4$/)
    await expect(page.getByText(CAMERA_LEFT_OUT)).toBeVisible()
    await expect(progress).toHaveCount(0)
    await expect(mp4Button).toBeEnabled()

    // The file plays: it loads, its clock runs and it presents new frames.
    const bytes = readFileSync(await download.path())
    expect(bytes.byteLength).toBeGreaterThan(1000)
    const playback = await playMp4(page, bytes.toString('base64'))
    expect(playback.width).toBe(screen!.width)
    expect(playback.height).toBe(screen!.height)
    expect(playback.duration).toBeGreaterThan(1)
    expect(playback.advanced).toBeGreaterThan(0.4)
    expect(playback.presentedFrames).toBeGreaterThanOrEqual(2)
    // …and it is the screen alone: the synthetic screen is a flat fill, so the
    // corner the webcam is drawn in holds only codec noise (a composited
    // webcam measures over 60 there, see escapecraft/separate-tracks.spec.ts).
    expect(playback.overlaySpread).toBeLessThanOrEqual(12)
  })
})
