import { readFileSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { previewCanvas } from '../../utils/mediaHealth'

/**
 * ESCSUITE-559: a take handed over from ESCAPECRAFT fits the canvas, and its
 * webcam stays in the same corner of the picture. ESCSUITE-540 fitted a clip
 * added with "Add to timeline", but the one-click hand-off
 * (`placeTakeOnTimeline`) still placed the take at native pixels: a 2560x1440
 * screen take in a 1080p project showed only its centre, and its webcam,
 * measured from that native rectangle, sat mostly off the canvas's right edge.
 *
 * The take is seeded into the shared database as ESCAPECRAFT writes a
 * separate-tracks take, with real pictures: the screen part is
 * `fixtures/fit-on-add/corners-2560x1440.webm` (grey, a flat square in each
 * corner: red, green / blue, white) and the webcam part is
 * `fixtures/zoom-region/quadrants.webm` (640x360, four flat quadrants: red,
 * green / blue, white), recorded bottom right at 0.2 of the frame, as a
 * rounded rectangle.
 *
 * Fitted, the screen is drawn at 0.75 and fills the canvas: its corner squares
 * are the canvas's corners. The webcam is 0.2 x 1920 = 384 by 216, inset
 * 2560 x 20/1280 = 40 recorded px = 30 canvas px from the bottom right, so it
 * spans 1506..1890 across and 834..1050 down: the 1080p take's own corner. At
 * native pixels every corner read grey and the webcam's quadrants were off the
 * canvas or covered.
 *
 * Chromium only, as ESCSUITE-578: the take is seeded as Blobs in IndexedDB.
 */

const FIXTURES = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../fixtures')
const SCREEN_WEBM = resolvePath(FIXTURES, 'fit-on-add/corners-2560x1440.webm')
const WEBCAM_WEBM = resolvePath(FIXTURES, 'zoom-region/quadrants.webm')

const DB_NAME = 'video-editor-db'
/** `DB_VERSION` in `packages/shared/src/storage`, whose four stores the seed builds. */
const DB_VERSION = 1
const TAKE_ID = 'e2e-559-screen'
const WEBCAM_ID = 'e2e-559-webcam'

/** The two records ESCAPECRAFT's save path writes for a separate-tracks take. */
const TAKE_PARTS = [
  {
    id: TAKE_ID,
    name: 'Wide share',
    duration: 2,
    width: 2560,
    height: 1440,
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
    name: 'Wide share — webcam',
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
 * Points as fractions of the canvas, and the colour each must be.
 *
 * The screen's corner squares are 256 recorded px, 192 canvas px once fitted;
 * the bottom-right point sits right of and below the webcam (which ends at
 * 1890 across and 1050 down), so it reads the screen's white square.
 * The webcam's quadrant centres are 96 px either side of its centre across and
 * 54 above and below: (1602, 888), (1794, 888) and (1602, 996). Its white
 * quadrant is left out, because the screen's white square is behind it there.
 * Two points just outside the webcam, left of it and above it, are the
 * screen's grey: they pin where it ends.
 */
const EXPECTED: [string, [number, number], Colour][] = [
  ['screen top left', [0.03, 0.03], 'red'],
  ['screen top right', [0.97, 0.03], 'green'],
  ['screen bottom left', [0.03, 0.97], 'blue'],
  ['screen bottom right, beside the webcam', [0.99, 0.99], 'white'],
  ['screen middle', [0.5, 0.5], 'grey'],
  ['webcam top-left quadrant', [1602 / 1920, 888 / 1080], 'red'],
  ['webcam top-right quadrant', [1794 / 1920, 888 / 1080], 'green'],
  ['webcam bottom-left quadrant', [1602 / 1920, 996 / 1080], 'blue'],
  ['left of the webcam', [1470 / 1920, 942 / 1080], 'grey'],
  ['above the webcam', [1698 / 1920, 810 / 1080], 'grey'],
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

/** Name the nearest of {@link COLOURS} for a 5x5-averaged sample. */
function nameColour([r, g, b]: [number, number, number]): Colour {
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
}

/** The preview canvas's colour at each point, labelled, as fractions of its backing store. */
async function previewColours(page: Page): Promise<string[]> {
  const samples = await previewCanvas(page).evaluate(
    (element, points) => {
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
    },
    EXPECTED.map(([, point]) => point)
  )
  return samples.map((sample, i) => `${EXPECTED[i][0]}: ${nameColour(sample)}`)
}

interface StoredTransform {
  x: number
  y: number
  scaleX: number
  scaleY: number
}

/** Each part's clip transform, through `GET_STATE`. */
function transforms(page: Page): Promise<{ screen: StoredTransform; webcam: StoredTransform }> {
  return page.evaluate(
    ({ screenId, webcamId }) =>
      new Promise<{ screen: StoredTransform; webcam: StoredTransform }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('GET_STATE never answered')), 15_000)
        const onMessage = (event: Event) => {
          const detail = (event as CustomEvent).detail
          if (detail?.type !== 'STATE') return
          clearTimeout(timer)
          window.removeEventListener('videoeditor:message', onMessage)
          const clips = detail.payload.project.timeline.clips as { sourceVideoId: string; transform: StoredTransform }[]
          const of = (id: string) => clips.find((clip) => clip.sourceVideoId === id)!.transform
          resolve({ screen: of(screenId), webcam: of(webcamId) })
        }
        window.addEventListener('videoeditor:message', onMessage)
        window.postMessage({ type: 'GET_STATE' }, '*')
      }),
    { screenId: TAKE_ID, webcamId: WEBCAM_ID }
  )
}

test.describe('ESCSUITE-559: a handed-over take fits the canvas, webcam in the same corner', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'The take is seeded as Blobs in IndexedDB: Chromium only')

  test('a 2560x1440 screen take with a webcam shows all four corners, the webcam in the picture’s bottom right', async ({ page }) => {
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

    // Stored on the clips: the screen at 1920 / 2560, the webcam centred at
    // (1698, 942) of 1920x1080, drawn at 384 / 640 of its own pixels. At native
    // pixels the screen was 1 and the webcam 0.8, centred at (1944, 1076).
    const stored = await transforms(page)
    expect(stored.screen).toMatchObject({ x: 0.5, y: 0.5 })
    expect(stored.screen.scaleX).toBeCloseTo(0.75, 10)
    expect(stored.screen.scaleY).toBeCloseTo(0.75, 10)
    expect(stored.webcam.x).toBeCloseTo(1698 / 1920, 10)
    expect(stored.webcam.y).toBeCloseTo(942 / 1080, 10)
    expect(stored.webcam.scaleX).toBeCloseTo(0.6, 10)
    expect(stored.webcam.scaleY).toBeCloseTo(0.6, 10)

    // And what the preview draws.
    await expect
      .poll(() => previewColours(page), {
        message: 'the preview shows the whole screen take with the webcam in its bottom-right corner',
        timeout: 20_000,
      })
      .toEqual(EXPECTED.map(([label, , colour]) => `${label}: ${colour}`))
  })
})
