import { test, expect } from '@playwright/test'
import { resolve as resolvePath, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav } from '../../utils/artist'
import {
  elementsOnRevokedUrls,
  liveBlobUrls,
  revokedUrls,
  trackMediaAndRevokes,
  watchDeadBlobRequests,
} from '../../utils/blobRequestTracker'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-546: ESCSUITE-538 emptied the preview's media elements before
 * revoking their object URLs on import and export, but the preview's cleanup of
 * a source that leaves the timeline (`usePreviewMedia`) still took the
 * element out of the document and revoked its URL without emptying it. A
 * detached `<video>` or `<audio>` holding a revoked `blob:` URL keeps asking
 * for it: `net::ERR_FILE_NOT_FOUND` over and over in DevTools.
 *
 * The user action: remove a source from the media library ("Remove media" on
 * its tile, then "Remove" in the confirmation). That deletes the source and the
 * clips that use it, so the preview drops its element and revokes its URL. Run
 * once for a video source and once for an audio-only one, which the preview
 * plays through different elements.
 *
 * As in 538 the deterministic check is the cause: no element the page created
 * may still hold a URL it revoked, 10 s after the removal. Failed `blob:` loads
 * with ERR_FILE_NOT_FOUND are counted as well.
 */

const VIDEO = resolvePath(
  dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/frame-rate/testsrc-30fps.webm'
)

const QUIET_MS = 10_000

// A video source plays through a preview `<video>` (`releasePreviewVideo`), an
// audio-only one through a preview `<audio>` (`releasePreviewAudio`).
const SOURCES = [
  { kind: 'a video', file: VIDEO },
  { kind: 'an audio', file: { name: 'tone.wav', mimeType: 'audio/wav', buffer: makeToneWav(3) } },
]

for (const { kind, file } of SOURCES) {
  test(`removing ${kind} source from the library leaves no element holding its revoked blob: URL`, async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await trackMediaAndRevokes(page)
    const dead = watchDeadBlobRequests(page)

    await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, file)

    // The preview's element over the source: the one element still holding a
    // live blob: URL once the import has settled.
    await expect.poll(() => liveBlobUrls(page), { timeout: 15_000 }).toHaveLength(1)
    const held = await liveBlobUrls(page)
    expect(await elementsOnRevokedUrls(page)).toEqual([])
    dead.reset()

    await page.getByRole('button', { name: 'Remove media' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(page.getByText('No media uploaded yet')).toBeVisible()

    // The preview revoked the removed source's URL...
    await expect.poll(() => revokedUrls(page)).toEqual(expect.arrayContaining(held))
    // ...and nothing still reads it, however long the browser keeps retrying.
    await page.waitForTimeout(QUIET_MS)
    expect(await elementsOnRevokedUrls(page)).toEqual([])
    expect(dead.seen()).toEqual([])
  })
}
