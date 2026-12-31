import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-697: playback re-armed the session autosave on every tick, so an
 * edit made while a project played was not saved until playback stopped, and a
 * crash or a reload before that lost it. An edit is now saved within 10
 * seconds, however long playback runs.
 *
 * A synthesised WAV, so no browser needs a codec for it.
 */

/** Far longer than the bound, so playback cannot settle and save by itself. */
const TONE_SECONDS = 60
/**
 * The app's 10 s bound (`AUTO_SAVE_MAX_DELAY`), with room for a slow machine and
 * still well inside the tone. The exact bound is pinned by `useSessionAutosave.test.ts`.
 */
const SAVED_WITHIN_MS = 25_000

/** This tab's stored session: its clip and marker counts, or null before the first save. */
const storedWork = (page: Page) =>
  page.evaluate(() => new Promise<{ clips: number; markers: number } | null>((resolve, reject) => {
    const request = indexedDB.open('video-editor-db')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const key = 'session:' + sessionStorage.getItem('escapeartist-tab-id')
      const read = db.transaction('settings').objectStore('settings').get(key)
      read.onerror = () => reject(read.error)
      read.onsuccess = () => resolve(read.result
        ? { clips: read.result.project.timeline.clips.length, markers: read.result.editor.markers.length }
        : null)
      db.close()
    }
  }))

const markers = (page: Page) => page.getByRole('button', { name: /^Marker / })

test('ESCSUITE-697: a marker added during playback is saved while it still plays', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, { name: 'tone.wav', mimeType: 'audio/wav', buffer: makeToneWav(TONE_SECONDS) })
  // The clip is saved before playback starts, so the marker is the only edit left.
  await expect.poll(() => storedWork(page), { timeout: 15_000 }).toEqual({ clips: 1, markers: 0 })

  await page.getByTitle('Play (Space)').click()
  await expect(page.getByTitle('Pause (Space)')).toBeVisible()
  await page.keyboard.press('m')
  await expect(markers(page)).toHaveCount(1)

  await expect
    .poll(() => storedWork(page), { message: 'the marker is saved during playback', timeout: SAVED_WITHIN_MS })
    .toEqual({ clips: 1, markers: 1 })
  await expect(page.getByTitle('Pause (Space)'), 'the project is still playing').toBeVisible()

  // Leaving mid-playback, as a crash would: the marker comes back.
  await page.reload()
  await page.getByRole('dialog', { name: 'Resume Previous Session?' }).getByRole('button', { name: 'Restore Session' }).click()
  await expect(markers(page)).toHaveCount(1)
})
