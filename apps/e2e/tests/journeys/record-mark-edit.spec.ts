import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { playheadSeconds } from '../../utils/timeline'
import { closeFloatingControls, openFloatingControls } from '../../utils/floatControls'

/**
 * Journey: mark moments while recording, find them in the editor (ESCSUITE-567).
 *
 * A presenter in a long take knows where the mistakes and the section starts
 * are. In ESCAPECRAFT they press M (or the flag button) to mark the moment;
 * "Open in Editor" hands the take to ESCAPEARTIST, which shows one timeline
 * marker per mark, at the moment it was made in the recording.
 *
 *   1. M does nothing before the take starts.
 *   2. While recording, M marks the moment and says so to screen readers.
 *   3. While paused, M does nothing; after resuming, the flag button marks
 *      again — the one in the "Float controls" window where the browser has
 *      Document Picture-in-Picture, which says the mark too — and the paused
 *      time is not counted in the mark's time.
 *   4. The stored take carries both marks; "Open in Editor" names it.
 *   5. ESCAPEARTIST opens it and draws a marker per mark, and a click on each
 *      marker puts the playhead at that mark's time.
 *   6. With those markers deleted, adding the take to the timeline again from
 *      the library brings them back (ESCSUITE-577); undoing that add takes
 *      them off with its clip, and redo puts them back (ESCSUITE-578).
 *
 * The dev servers run the two apps on separate origins, so the IndexedDB they
 * share in production is two databases here (journey 01 says the same). The
 * take's stored record — its bytes and its metadata, marks included — is
 * copied across as it is, and ESCAPEARTIST is opened at the very
 * `?loadVideo=<id>` "Open in Editor" asked for. The single-origin hand-off
 * itself is covered by `tests/production/indexeddb-sharing.spec.ts`.
 */

const CRAFT_URL = 'http://localhost:5174'
const ARTIST_URL = 'http://localhost:5175'
const DB_NAME = 'video-editor-db'
/** `DB_VERSION` in `packages/shared/src/storage`. */
const DB_VERSION = 1
/** How long the take is paused for; none of it may show up in a mark's time. */
const PAUSE_MS = 3000

interface StoredTake {
  metadata: { id: string; duration: number; marks?: number[] } & Record<string, unknown>
  base64: string
  type: string
}

/** One stored record of ESCAPECRAFT's library, bytes included. */
async function readStoredTake(page: Page, id: string): Promise<StoredTake> {
  return page.evaluate(
    ({ dbName, id }) =>
      new Promise<StoredTake>((resolve, reject) => {
        const request = indexedDB.open(dbName)
        request.onerror = () => reject(new Error(`Failed to open ${dbName}`))
        request.onsuccess = () => {
          const get = request.result.transaction('videos', 'readonly').objectStore('videos').get(id)
          get.onerror = () => reject(new Error('Failed to read the take'))
          get.onsuccess = async () => {
            const record = get.result as { blob: Blob; metadata: StoredTake['metadata'] } | undefined
            if (!record) {
              reject(new Error(`No stored take ${id}`))
              return
            }
            const bytes = new Uint8Array(await record.blob.arrayBuffer())
            let binary = ''
            for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
            resolve({ metadata: record.metadata, base64: btoa(binary), type: record.blob.type })
          }
        }
      }),
    { dbName: DB_NAME, id }
  )
}

/** Put the record into ESCAPEARTIST's database, as the shared origin would hold it. */
async function seedStoredTake(page: Page, take: StoredTake): Promise<void> {
  await page.evaluate(
    ({ dbName, dbVersion, take }) =>
      new Promise<void>((resolve, reject) => {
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
          const binary = atob(take.base64)
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
          const tx = request.result.transaction('videos', 'readwrite')
          tx.objectStore('videos').put({
            id: take.metadata.id,
            blob: new Blob([bytes], { type: take.type }),
            metadata: take.metadata,
          })
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(new Error(`seed write failed: ${String(tx.error)}`))
        }
      }),
    { dbName: DB_NAME, dbVersion: DB_VERSION, take }
  )
}

/** ESCAPEARTIST's `formatTime`: `M:SS`, floored. */
function artistTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}

/** The newest mark, as the status live region says it (the header's on the page, the window's in Float controls). */
const markAnnouncements = (page: Page) =>
  page.locator('[aria-live="polite"] span').filter({ hasText: /^Mark \d+ at \d\d:\d\d$/ })

test.describe('Journey: mark moments while recording, find them in the editor', () => {
  test.skip(
    ({ browserName }) => browserName === 'webkit',
    'WebKit cannot store Blobs in IndexedDB under Playwright, so the take cannot reach the editor; its Linux build has no MediaRecorder to record one either'
  )

  test('M marks the moment while recording, and each mark is a marker in ESCAPEARTIST', async ({ page, context }) => {
    test.setTimeout(120_000)

    await test.step('ESCAPECRAFT opens, and M does nothing before a take', async () => {
      await mockSyntheticMedia(page)
      await grantMediaPermissions(page)
      await page.goto(CRAFT_URL)
      await waitForAppReady(page, 'craft')
      test.skip(
        !(await page.evaluate(() => typeof MediaRecorder === 'function')),
        'This browser has no MediaRecorder, so it cannot record a take'
      )
      const screenSource = page.locator('[class*="sourceToggle"]').filter({ hasText: 'Screen' }).last()
      await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })

      await page.keyboard.press('m')
      await expect(page.getByRole('button', { name: 'Mark this moment' })).toHaveCount(0)
      await expect(markAnnouncements(page)).toHaveCount(0)
    })

    let wallGap = 0
    await test.step('M marks the moment while recording, and says so', async () => {
      await page.getByRole('button', { name: 'Start recording' }).click()
      await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
      // The take's length so far, not a settle: the first mark is a second in.
      await page.waitForTimeout(1000)
      // Focus on the page, not on a field, as a presenter's would be.
      await page.locator('body').click({ position: { x: 1, y: 1 } })
      await page.keyboard.press('m')
      const firstMarkAt = Date.now()
      await expect(markAnnouncements(page)).toHaveText(/^Mark 1 at 00:0\d$/)
      await expect(page.getByRole('button', { name: 'Mark this moment' })).toContainText('1')

      await test.step('paused, M does nothing; resumed, the flag button marks again', async () => {
        await page.getByRole('button', { name: 'Pause recording' }).click()
        await expect(page.getByRole('button', { name: 'Resume recording' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Mark this moment' })).toBeDisabled()
        await page.keyboard.press('m')
        await page.waitForTimeout(PAUSE_MS)
        await expect(markAnnouncements(page)).toHaveText(/^Mark 1 at /)

        await page.getByRole('button', { name: 'Resume recording' }).click()
        await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible()
        const canFloat = await page.evaluate(() => 'documentPictureInPicture' in window)
        const floating = canFloat ? await openFloatingControls(page) : null
        try {
          // The rest of the second take segment, not a settle.
          await page.waitForTimeout(1000)
          await (floating ?? page).getByRole('button', { name: 'Mark this moment' }).click()
          wallGap = (Date.now() - firstMarkAt) / 1000
          await expect(markAnnouncements(page)).toHaveText(/^Mark 2 at 00:0\d$/)
          if (floating) await expect(markAnnouncements(floating)).toHaveText(/^Mark 2 at 00:0\d$/)
        } finally {
          if (floating) await closeFloatingControls(floating)
        }
      })

      await page.waitForTimeout(500)
      await page.getByRole('button', { name: 'Stop recording' }).click()
    })

    const takeId = await test.step('the take is saved, and "Open in Editor" names it', async () => {
      const open = page.getByRole('button', { name: /Open .+ in Editor/ })
      await expect(open).toBeVisible({ timeout: 30_000 })
      const popupPromise = context.waitForEvent('page')
      await open.click()
      const popup = await popupPromise
      await popup.waitForURL(/loadVideo=/)
      const match = /\/artist\/\?loadVideo=([0-9a-f-]+)$/.exec(popup.url())
      expect(match, `"Open in Editor" opened ${popup.url()}`).not.toBeNull()
      await popup.close()
      return match![1]
    })

    const take = await test.step('the stored take carries both marks, pauses left out', async () => {
      const stored = await readStoredTake(page, takeId)
      const marks = stored.metadata.marks ?? []
      expect(marks).toHaveLength(2)
      const [first, second] = marks
      expect(first).toBeGreaterThan(0.5)
      expect(second).toBeGreaterThan(first)
      expect(second).toBeLessThanOrEqual(stored.metadata.duration + 0.1)
      // Between the two presses the wall clock ran through the pause; the
      // take's clock did not.
      expect(second - first, 'the paused time was counted in the second mark').toBeLessThan(
        wallGap - (PAUSE_MS / 1000) * 0.8
      )
      return stored
    })

    const artist = await test.step('ESCAPEARTIST draws a marker at each mark', async () => {
      const artist = await context.newPage()
      await artist.goto(ARTIST_URL)
      await seedStoredTake(artist, take)
      await artist.goto(`${ARTIST_URL}?loadVideo=${takeId}&suppressRestore=1`)
      await waitForAppReady(artist, 'artist')
      await expect(artist.getByText(/^1 clip · 1 track$/)).toBeVisible({ timeout: 30_000 })

      const marks = take.metadata.marks!
      const flags = artist.getByRole('button', { name: /^Marker Mark \d+ at / })
      await expect(flags).toHaveCount(marks.length)
      for (const [index, time] of marks.entries()) {
        const flag = artist.getByRole('button', {
          name: `Marker Mark ${index + 1} at ${artistTime(time)} — Delete to remove`,
        })
        await expect(flag).toBeVisible()
        await flag.click()
        await expect.poll(() => playheadSeconds(artist), { message: `the playhead is not at mark ${index + 1}` }).toBeCloseTo(time, 1)
      }
      return artist
    })

    // ESCSUITE-577: not only the first hand-off. The take added to the
    // timeline again from the library brings its marks as markers, measured
    // from where it lands.
    await test.step('adding the take again from the library brings its markers again', async () => {
      const marks = take.metadata.marks!
      const flags = artist.getByRole('button', { name: /^Marker Mark \d+ at / })
      while ((await flags.count()) > 0) {
        await flags.first().focus()
        await artist.keyboard.press('Delete')
      }
      await expect(flags).toHaveCount(0)

      // Back to the start, so the copy lands at 0 and each marker at its mark.
      await artist.locator('body').click({ position: { x: 1, y: 1 } })
      await artist.keyboard.press('Home')
      await expect.poll(() => playheadSeconds(artist)).toBeCloseTo(0, 1)

      await artist.getByTitle('Add to timeline').first().click()
      await expect(artist.getByText(/^2 clips · 2 tracks$/)).toBeVisible()
      await expect(flags).toHaveCount(marks.length)
      for (const [index, time] of marks.entries()) {
        await expect(
          artist.getByRole('button', { name: `Marker Mark ${index + 1} at ${artistTime(time)} — Delete to remove` })
        ).toBeVisible()
      }

      // The markers belong to the add's undo step, as the hand-off's do.
      await artist.locator('body').click({ position: { x: 1, y: 1 } })
      await artist.keyboard.press('Control+z')
      await expect(artist.getByText(/^1 clip · 1 track$/)).toBeVisible()
      await expect(flags).toHaveCount(0)
      await artist.keyboard.press('Control+Shift+z')
      await expect(artist.getByText(/^2 clips · 2 tracks$/)).toBeVisible()
      await expect(flags).toHaveCount(marks.length)
    })
  })
})
