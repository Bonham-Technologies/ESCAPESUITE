import { test, expect } from '@playwright/test'
import { resolve as resolvePath, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ARTIST_URL, importMediaAndAddToTimeline } from '../../utils/artist'
import {
  elementsOnRevokedUrls,
  revokedUrlCount,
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
 * clips that use it, so the preview drops its element and revokes its URL.
 *
 * As in 538 the deterministic check is the cause: no element the page created
 * may still hold a URL it revoked, 10 s after the removal. Failed `blob:` loads
 * with ERR_FILE_NOT_FOUND are counted as well.
 */

const SOURCE = resolvePath(
  dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/frame-rate/testsrc-30fps.webm'
)

const QUIET_MS = 10_000

test('removing a source from the library leaves no element holding its revoked blob: URL', async ({ page }) => {
  test.setTimeout(90_000)
  await trackMediaAndRevokes(page)
  const dead = watchDeadBlobRequests(page)

  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, SOURCE)

  // Let the preview load the source and settle, so its element exists and the
  // revokes counted below are the removal's.
  await page.waitForTimeout(2_000)
  expect(await elementsOnRevokedUrls(page)).toEqual([])
  const revokedBefore = await revokedUrlCount(page)
  dead.reset()

  await page.getByRole('button', { name: 'Remove media' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByText('No media uploaded yet')).toBeVisible()

  // The preview revoked the removed source's URL...
  await expect.poll(() => revokedUrlCount(page)).toBeGreaterThan(revokedBefore)
  // ...and nothing still reads it, however long the browser keeps retrying.
  await page.waitForTimeout(QUIET_MS)
  expect(await elementsOnRevokedUrls(page)).toEqual([])
  expect(dead.seen()).toEqual([])
})
