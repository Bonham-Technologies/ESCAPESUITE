import { readFileSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { previewCanvas } from '../../utils/mediaHealth'

/**
 * ESCSUITE-601: the rounded corner of a handed-over webcam follows ESCAPECRAFT's
 * rule: a flat 8 px in the recording's own pixels below 1280 wide, drawn at the
 * fit scale. ARTIST read it as 8/1280 of the frame at every width, so a take
 * narrower than the cap got a smaller corner than the recording had.
 *
 * The take is a 640x360 flat grey screen (`fixtures/fit-on-add/grey-640x360.webm`)
 * with the webcam (`fixtures/zoom-region/quadrants.webm`, whose bottom-right
 * quadrant is white) recorded bottom right at 0.2 of the frame, as a rounded
 * rectangle. In the 1080p project the screen is fitted 3x, so the webcam is
 * 384 x 216, inset 20 x 3 = 60 px, spanning 1476..1860 across and 804..1020
 * down, and its corner is 8 x 3 = 24 px (the old arithmetic gave 12). Its
 * border (craft's flat 3 px, drawn 9 px, centred on the mask's outline) is
 * near-white too, so the sampled pixels read white under the border or the
 * webcam and grey only on the bare screen. The 24 px corner's circle is centred
 * (1836, 996): the pixel 4 px in from the corner along the diagonal is about
 * 0.5 px clear of the outer edge of that corner's border (grey), but under the
 * border of a 12 px corner (white); 7 px in is under the border of a 24 px
 * corner and inside the webcam of a 12 px one (white either way).
 *
 * Chromium only, as ESCSUITE-559: the take is seeded as Blobs in IndexedDB.
 */

const FIXTURES = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../fixtures')
const SCREEN_WEBM = resolvePath(FIXTURES, 'fit-on-add/grey-640x360.webm')
const WEBCAM_WEBM = resolvePath(FIXTURES, 'zoom-region/quadrants.webm')

const DB_NAME = 'video-editor-db'
/** `DB_VERSION` in `packages/shared/src/storage`, whose four stores the seed builds. */
const DB_VERSION = 1
const TAKE_ID = 'e2e-601-screen'
const WEBCAM_ID = 'e2e-601-webcam'

/** The two records ESCAPECRAFT's save path writes for a separate-tracks take. */
const TAKE_PARTS = [
  {
    id: TAKE_ID,
    name: 'Narrow share',
    duration: 2,
    width: 640,
    height: 360,
    frameRate: 30,
    mimeType: 'video/webm',
    mediaType: 'video',
    source: 'recording',
    recordedAt: 1_700_000_000_000,
    hasAudio: false,
    hasWebcam: true,
    takeId: TAKE_ID,
    role: 'screen',
    startOffset: 0,
    overlayPlacement: { position: 'bottom-right', size: 0.2, shape: 'rectangle' },
  },
  {
    id: WEBCAM_ID,
    name: 'Narrow share — webcam',
    duration: 2,
    width: 640,
    height: 360,
    frameRate: 30,
    mimeType: 'video/webm',
    mediaType: 'video',
    source: 'recording',
    recordedAt: 1_700_000_000_001,
    hasAudio: false,
    hasWebcam: true,
    takeId: TAKE_ID,
    role: 'webcam',
    startOffset: 0,
  },
]

/** Put both parts into the shared database, real WebM bytes and all. */
async function seedTake(page: Page): Promise<void> {
  const blobs: Record<string, string> = {
    [TAKE_ID]: readFileSync(SCREEN_WEBM).toString('base64'),
    [WEBCAM_ID]: readFileSync(WEBCAM_WEBM).toString('base64'),
  }
  await page.evaluate(
    ({ dbName, dbVersion, parts, blobs }) =>
      new Promise<void>((resolve, reject) => {
        const toBlob = (base64: string, type: string) => {
          const binary = atob(base64)
          const data = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i)
          return new Blob([data], { type })
        }
        const request = indexedDB.open(dbName, dbVersion)
        request.onupgradeneeded = () => {
          const db = request.result
          for (const name of ['videos', 'thumbnails', 'projects']) {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' })
          }
          if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings')
        }
        request.onerror = () => reject(new Error(`seed open failed: ${String(request.error)}`))
        request.onsuccess = () => {
          const tx = request.result.transaction('videos', 'readwrite')
          for (const metadata of parts) {
            const blob = toBlob(blobs[metadata.id], metadata.mimeType)
            tx.objectStore('videos').put({ id: metadata.id, blob, metadata: { ...metadata, size: blob.size } })
          }
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(new Error(`seed write failed: ${String(tx.error)}`))
        }
      }),
    { dbName: DB_NAME, dbVersion: DB_VERSION, parts: TAKE_PARTS, blobs }
  )
}

/** Canvas pixels, and what each must read: the webcam's white or the screen's grey. */
const POINTS: [string, [number, number], 'white' | 'grey'][] = [
  ['webcam, 7 px in from its corner (on the webcam or its border at either radius)', [1853, 1013], 'white'],
  ['corner, 4 px in (clear of a 24 px corner and its border, under a 12 px one’s)', [1856, 1016], 'grey'],
  ['screen, well clear of the webcam', [960, 540], 'grey'],
]

/** The preview canvas's colour at each point, in canvas pixels (the canvas is 1920 wide). */
async function previewReads(page: Page): Promise<string[]> {
  const reads = await previewCanvas(page).evaluate(
    (element, points) => {
      const canvas = element as HTMLCanvasElement
      if (canvas.width !== 1920 || canvas.height !== 1080) return [`canvas ${canvas.width}x${canvas.height}`]
      const ctx = canvas.getContext('2d')!
      return points.map(([x, y]) => {
        const { data } = ctx.getImageData(x, y, 1, 1)
        // Mid grey is 128 and the webcam's white quadrant 255: the midpoint tells them apart.
        return data[0] > 192 && data[1] > 192 && data[2] > 192 ? 'white' : 'grey'
      })
    },
    POINTS.map(([, point]) => point)
  )
  return reads.map((read, i) => `${POINTS[i]?.[0] ?? 'canvas'}: ${read}`)
}

test.describe('ESCSUITE-601: a narrow take’s webcam keeps the corner it was recorded with', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'The take is seeded as Blobs in IndexedDB: Chromium only')
  // The preview rasterises at the size it is shown (`previewRaster`, capped at the project's
  // resolution): a window big enough shows it at the full 1920x1080 the arithmetic below is in.
  test.use({ viewport: { width: 3840, height: 2160 } })

  test('a 640x360 screen take rounds the webcam’s corner by 24 canvas px, craft’s flat 8 px at the fit scale', async ({ page }) => {
    test.setTimeout(90_000)
    // Vercel Analytics' dev script is a third-party host: never reached from a test.
    await page.route('https://va.vercel-scripts.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
    )
    await page.goto(ARTIST_URL)
    await seedTake(page)
    await page.goto(`${ARTIST_URL}?loadVideo=${TAKE_ID}&suppressRestore=1`)
    await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('#resolution-select')).toHaveValue('1080p')

    // Stored on the webcam clip: 24 px on a 216 px shorter side.
    const mask = await webcamMask(page)
    expect(mask.kind).toBe('rounded')
    expect(mask.radius).toBeCloseTo(24 / 216, 10)

    // And what the preview draws.
    await expect
      .poll(() => previewReads(page), {
        message: 'the webcam’s corner is cut by 24 px, not 12',
        timeout: 20_000,
      })
      .toEqual(POINTS.map(([label, , colour]) => `${label}: ${colour}`))
  })
})

interface StoredMask {
  kind: string
  radius?: number
}

/** The webcam clip's mask, through `GET_STATE`. */
function webcamMask(page: Page): Promise<StoredMask> {
  return page.evaluate(
    (webcamId) =>
      new Promise<StoredMask>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('GET_STATE never answered')), 15_000)
        const onMessage = (event: Event) => {
          const detail = (event as CustomEvent).detail
          if (detail?.type !== 'STATE') return
          clearTimeout(timer)
          window.removeEventListener('videoeditor:message', onMessage)
          const clips = detail.payload.project.timeline.clips as { sourceVideoId: string; mask: StoredMask }[]
          resolve(clips.find((clip) => clip.sourceVideoId === webcamId)!.mask)
        }
        window.addEventListener('videoeditor:message', onMessage)
        window.postMessage({ type: 'GET_STATE' }, '*')
      }),
    WEBCAM_ID
  )
}
