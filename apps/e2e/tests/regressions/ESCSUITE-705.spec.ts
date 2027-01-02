import { test, expect } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { recordATake } from '../../utils/craft'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-705: CRAFT reads a small picture for every saved recording. When the
 * browser could not read one of them, the whole library load failed and no
 * recording was listed, though every one was still stored. Now that row is
 * listed without its picture.
 *
 * The test records one take, copies it into two more rows, then makes the
 * browser abort every read of the middle row's thumbnail.
 */
const MIDDLE = 'escsuite-705-middle'

test('one unreadable thumbnail costs its own picture, not the library', async ({ page, browserName }) => {
  test.skip(
    browserName === 'webkit',
    "Playwright's Linux WebKit has no MediaRecorder, and cannot store the take's Blob in IndexedDB"
  )
  test.setTimeout(120_000)
  await page.addInitScript((middle) => {
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key)
      if (this.name === 'thumbnails' && key === middle) {
        document.documentElement.dataset.refused = 'yes'
        this.transaction.abort()
      }
      return request
    }
  }, MIDDLE)
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')
  await recordATake(page)

  // First, middle and last: the recorded take is renamed and becomes the newest.
  await page.evaluate(async (middle) => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const db = await done(indexedDB.open('video-editor-db'))
    const stores = db.transaction(['videos', 'thumbnails'], 'readwrite')
    const videos = stores.objectStore('videos')
    const thumbnails = stores.objectStore('thumbnails')
    const [video] = await done(videos.getAll())
    const [thumbnail] = await done(thumbnails.getAll())
    const { recordedAt } = video.metadata
    const row = (id: string, name: string, age: number) => {
      videos.put({ ...video, id, metadata: { ...video.metadata, id, name, recordedAt: recordedAt - age } })
      thumbnails.put({ ...thumbnail, id })
    }
    row(video.id, 'First take', 0)
    row(middle, 'Middle take', 1000)
    row('escsuite-705-last', 'Last take', 2000)
    await new Promise<void>((resolve, reject) => {
      stores.oncomplete = () => resolve()
      stores.onerror = () => reject(stores.error)
    })
    db.close()
  }, MIDDLE)

  // Twice, so a second load is no worse than the first.
  for (let load = 0; load < 2; load++) {
    await page.reload()
    await waitForAppReady(page, 'craft')
    await expect(page.locator('html')).toHaveAttribute('data-refused', 'yes')

    const rows = page.locator('[class*="recordingItem"]')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toContainText('First take')
    await expect(rows.nth(1)).toContainText('Middle take')
    await expect(rows.nth(2)).toContainText('Last take')
    await expect(rows.nth(0).locator('img')).toHaveJSProperty('complete', true)
    await expect(rows.nth(1).locator('img')).toHaveCount(0)
    await expect(rows.nth(2).locator('img')).toHaveJSProperty('complete', true)
    expect(await rows.locator('img').evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth > 0))).toEqual([true, true])
  }

  // The rows around it still play, and so does the one without a picture.
  for (const name of ['First take', 'Middle take', 'Last take']) {
    await page.getByRole('button', { name: `Play ${name}` }).click()
    const dialog = page.getByRole('dialog')
    const video = dialog.locator('video')
    await expect
      .poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime), { timeout: 15_000 })
      .toBeGreaterThan(0.2)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})
