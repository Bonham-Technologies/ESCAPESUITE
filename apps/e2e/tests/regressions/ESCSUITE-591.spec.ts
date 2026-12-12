import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { captureConsole } from '../../utils/seekable'
import { keptTakes, TAKES_DIRECTORY } from '../../utils/craftTakes'

/**
 * ESCSUITE-591: when CRAFT opened, its search for unfinished takes deleted
 * any take whose journal (`take.json`) could not be read or parsed, along with
 * the take's recorded part files. A journal torn by the very crash recovery
 * exists for, or a transient storage error, cost the user the recording
 * without asking.
 *
 * Here a take is laid out in the origin private file system the way a damaged
 * one would be left: a recorded `primary.webm` beside a torn journal. A second,
 * valid take is laid out beside it, so the recovery prompt appearing says the
 * search has finished. Before the fix the damaged take's directory was gone by
 * then; now its files are still there, and the console names it.
 */

const CRAFT_URL = 'http://localhost:5174'
const DAMAGED = 'escsuite-591-damaged'
const VALID = 'escsuite-591-valid'

/** The bytes the damaged take recorded (the content does not matter: nothing reads it). */
const RECORDED_BYTES = 4096

async function openCraft(page: Page): Promise<void> {
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  // Vercel Analytics' dev debug script: served empty, so a CDN hiccup is not a failure here.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }),
  )
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')
}

/** Lay both takes out in OPFS, as tabs that died would leave them. */
async function leaveTakes(page: Page): Promise<void> {
  await page.evaluate(
    async ({ dirName, damaged, valid, recordedBytes }) => {
      const root = await navigator.storage.getDirectory()
      const takes = await root.getDirectoryHandle(dirName, { create: true })
      const write = async (takeId: string, name: string, data: BlobPart) => {
        const dir = await takes.getDirectoryHandle(takeId, { create: true })
        const writable = await (await dir.getFileHandle(name, { create: true })).createWritable()
        await writable.write(new Blob([data]))
        await writable.close()
      }
      // A WebM's magic, then bytes: a part that recorded something.
      const media = new Uint8Array(recordedBytes)
      media.set([0x1a, 0x45, 0xdf, 0xa3])
      const journal = (takeId: string) =>
        JSON.stringify({
          version: 1,
          takeId,
          startedAt: Date.now(),
          recorder: 'webcodecs',
          captured: {
            micAcquired: false,
            separateTracks: false,
            systemAudioEnabled: false,
            webcamEnabled: false,
            overlayPlacement: { position: 'bottom-right', size: 0.2, shape: 'circle' },
            hasVideoSource: true,
          },
          systemAudioShared: false,
        })
      // The journal cut off mid-write: it does not parse.
      await write(damaged, 'take.json', journal(damaged).slice(0, 25))
      await write(damaged, 'primary.webm', media)
      await write(valid, 'take.json', journal(valid))
      await write(valid, 'primary.webm', media)
    },
    { dirName: TAKES_DIRECTORY, damaged: DAMAGED, valid: VALID, recordedBytes: RECORDED_BYTES },
  )
}

test.describe('ESCSUITE-591: a take whose journal cannot be read is kept', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Seeds OPFS with createWritable(), which this suite relies on Chromium for')

  test('the damaged take is neither offered nor deleted, and the valid one is still offered', async ({ page }) => {
    await openCraft(page)
    await leaveTakes(page)
    const seeded = await keptTakes(page)
    expect(seeded.map((take) => take.takeId).sort()).toEqual([DAMAGED, VALID])

    const log = captureConsole(page)
    await page.reload()
    await waitForAppReady(page, 'craft')

    // The prompt for the valid take: the search for unfinished takes is done.
    await expect(page.getByRole('alertdialog', { name: 'Recover unfinished recording?' })).toBeVisible({
      timeout: 15_000,
    })

    const kept = await keptTakes(page)
    const damaged = kept.find((take) => take.takeId === DAMAGED)
    expect(damaged, 'the take with an unreadable journal was deleted').toBeDefined()
    expect(damaged!.files['primary.webm']).toBe(RECORDED_BYTES)
    // At least once: the search can run more than once while CRAFT starts.
    expect(log.matching(new RegExp(`\\[warning\\].*${DAMAGED}.*could not be read`)).length).toBeGreaterThan(0)
  })
})
