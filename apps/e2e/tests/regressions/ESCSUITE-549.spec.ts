import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { deleteClip, timelineClips } from '../../utils/timeline'
import { AV_FIXTURE_WEBM, expectPreviewAlive, installMediaHealthProbe } from '../../utils/mediaHealth'

/**
 * ESCSUITE-549: the preview's media load (`usePreviewMedia`) waits on
 * IndexedDB once per source it has no URL for yet, and each run used to
 * decide which object URLs to keep from the maps its render closed over. When
 * the timeline changed while a run still waited, two runs decided from the
 * same stale maps. Here: V plays; X goes on the timeline (run A waits for X);
 * V's clip is deleted (run B, which no longer wants V, waits for X); the
 * delete is undone (run C, which keeps V's URL, waits for X). When the reads
 * return, B revoked V's URL and C published it again, so the preview's V
 * `<video>` sat on a revoked `blob:` URL (or, if C landed first, V had no
 * element at all): V's clip played as a dead, silent picture. Now a run that
 * something newer superseded publishes nothing and revokes only its own URLs.
 *
 * The race needs the edits to land while a read is still pending, which a
 * real read of a small file never waits long enough for. So an init script
 * holds the 'success' handlers of `get` requests on the `videos` store while
 * `window.__escsuite549.hold` is set, and the test releases them, in order,
 * once all three runs wait. `idb`'s `promisifyRequest` listens with
 * `addEventListener('success')` and reads `request.result` in the handler;
 * the result stays readable after the transaction finishes, so a late handler
 * resolves to the same record. Only reads are held: the preview's load is
 * the only `videos` read while editing (playback and export read later).
 *
 * X is a different file (the VP9 `testsrc` fixture, no audio) so it is a new
 * source that needs a read, and it goes at the end of V on a track of its own
 * so the start of the timeline shows V alone. Both are VP9 so the Chromium
 * here decodes them.
 */

const X_FIXTURE_WEBM = resolvePath(
  dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/frame-rate/testsrc-30fps.webm'
)

/** Hold `videos` store reads while `__escsuite549.hold` is set; `release()` runs them in order. */
async function installVideoReadHold(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Hold = { hold: boolean; held: number; queue: Array<() => void>; release: () => void }
    const state: Hold = {
      hold: false,
      held: 0,
      queue: [],
      release() {
        state.hold = false
        for (const run of state.queue.splice(0)) run()
      },
    }
    ;(window as unknown as { __escsuite549: Hold }).__escsuite549 = state

    const originalGet = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
      const request = originalGet.call(this, query)
      if (this.name !== 'videos' || !state.hold) return request
      state.held++
      const add = request.addEventListener.bind(request)
      request.addEventListener = ((
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions
      ) => {
        if (type !== 'success') return add(type, listener, options)
        add(
          type,
          (event: Event) => {
            const run = () =>
              typeof listener === 'function' ? listener.call(request, event) : listener.handleEvent(event)
            if (state.hold) state.queue.push(run)
            else run()
          },
          options
        )
      }) as typeof request.addEventListener
      return request
    }
  })
}

/** How many `videos` reads are waiting to be released. */
function heldReads(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __escsuite549: { queue: unknown[] } }).__escsuite549.queue.length)
}

/** Every preview `<video>` that has a source: its picture width and its MediaError code, if any. */
function previewVideos(page: Page): Promise<Array<{ width: number; error: number | null }>> {
  return page.evaluate(() =>
    (window as unknown as { __mediaHealth: { elements: HTMLMediaElement[] } }).__mediaHealth.elements
      .filter((el): el is HTMLVideoElement => el instanceof HTMLVideoElement && !!el.getAttribute('src'))
      .map((el) => ({ width: el.videoWidth, error: el.error?.code ?? null }))
  )
}

test.describe('ESCSUITE-549: a source removed and restored while a preview load waits keeps playing', () => {
  test.beforeEach(async ({ page }) => {
    // Vercel Analytics' dev script is a third-party host: never reached from a test.
    await page.route('https://va.vercel-scripts.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
    )
    await installMediaHealthProbe(page)
    await installVideoReadHold(page)
    await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, AV_FIXTURE_WEBM)
  })

  test('delete and undo while the next source loads leaves the first clip playing', async ({ page }) => {
    test.setTimeout(90_000)
    const vClip = timelineClips(page).first()
    const vClipId = await vClip.getAttribute('data-clip-id')
    // V's preview <video> exists and has its picture before anything races.
    await expect
      .poll(async () => (await previewVideos(page)).some((v) => v.width === 640 && v.error === null))
      .toBe(true)

    // Import X, park the playhead at V's end so X lands after it, and hold
    // the reads before X goes on the timeline.
    await page.locator('input[type="file"]').setInputFiles(X_FIXTURE_WEBM)
    const addButtons = page.getByRole('button', { name: 'Add to timeline' })
    await expect(addButtons).toHaveCount(2, { timeout: 30_000 })
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('End')
    await page.evaluate(() => {
      ;(window as unknown as { __escsuite549: { hold: boolean } }).__escsuite549.hold = true
    })
    const xItem = page.locator('[class*="videoInfo"]', { hasText: 'testsrc-30fps' }).locator('..')
    await xItem.getByRole('button', { name: 'Add to timeline' }).click()
    await expect(timelineClips(page)).toHaveCount(2)
    await expect.poll(() => heldReads(page), { message: 'run A waits on X' }).toBe(1)

    // Delete V's clip, then undo it, while X's read is still held.
    await deleteClip(page, page.locator(`[data-clip-id="${vClipId}"]`))
    await expect(timelineClips(page)).toHaveCount(1)
    await expect.poll(() => heldReads(page), { message: 'run B waits on X' }).toBe(2)
    await page.keyboard.press('Control+z')
    await expect(page.locator(`[data-clip-id="${vClipId}"]`)).toHaveCount(1)
    await expect.poll(() => heldReads(page), { message: 'run C waits on X' }).toBe(3)

    await page.evaluate(() => (window as unknown as { __escsuite549: { release: () => void } }).__escsuite549.release())

    // Wait until X's <video> (160x120) is up: a load has published. Then the
    // user's view: V's clip plays, picture and sound, from the start. Before
    // the fix V's <video> was rebuilt over the revoked URL (a MediaError), or
    // dropped when the runs landed the other way round, and nothing played.
    await expect
      .poll(async () => (await previewVideos(page)).some((v) => v.width === 160 && v.error === null), {
        message: "X's preview <video> loaded",
        timeout: 15_000,
      })
      .toBe(true)
    await page.getByTitle('Go to start (Home)').click()
    await page.getByTitle('Play (Space)').click()
    await expectPreviewAlive(page, { forMs: 800 })

    // Every load has finished by now. No preview <video> sits on a revoked
    // URL, and one shows V's 640x360 picture.
    const videos = await previewVideos(page)
    expect(videos.filter((v) => v.error !== null), 'no preview <video> sits on a revoked URL').toEqual([])
    expect(videos.some((v) => v.width === 640), "V's preview <video> is live").toBe(true)
  })
})
