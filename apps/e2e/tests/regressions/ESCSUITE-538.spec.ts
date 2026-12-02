import { test, expect, type Page } from '@playwright/test'
import { resolve as resolvePath, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ARTIST_URL, exportButtonName, importMediaAndAddToTimeline, openExportDialog } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-538: importing a video left a detached `<video>` holding an object
 * URL that was then revoked. Nothing unloaded the element, so the browser kept
 * asking for the dead `blob:` URL: on the live site one import of a WebM made
 * 29 `net::ERR_FILE_NOT_FOUND` requests in DevTools over the next minute. For
 * an app whose promise is that nothing leaves your machine, and whose Known
 * limitations page tells users to check DevTools, that looks like a problem.
 *
 * How many retries a browser makes depends on the file's size and the engine,
 * so the deterministic check is the cause: every `<video>` and `<audio>` the
 * page creates is recorded, every revoked URL too, and no element may still
 * hold a URL that has been revoked, 10 s after an import or after an export.
 * Failed `blob:` loads with ERR_FILE_NOT_FOUND are counted as well. (An
 * ERR_ABORTED is not counted: emptying an element aborts its in-flight read,
 * which is the point.)
 */

const SOURCE = resolvePath(
  dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/frame-rate/testsrc-30fps.webm'
)

const QUIET_MS = 10_000

declare global {
  interface Window {
    __esc538: { media: HTMLMediaElement[]; revoked: Set<string> }
  }
}

/** Record every media element the page creates and every object URL it revokes. */
async function trackMediaAndRevokes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const record = { media: [] as HTMLMediaElement[], revoked: new Set<string>() }
    window.__esc538 = record
    const createElement = Document.prototype.createElement
    Document.prototype.createElement = function (this: Document, tag: string, options?: ElementCreationOptions) {
      const element = createElement.call(this, tag, options)
      if (element instanceof HTMLMediaElement) record.media.push(element)
      return element
    } as typeof Document.prototype.createElement
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = (url: string) => {
      record.revoked.add(url)
      revoke(url)
    }
  })
}

/** Elements still pointing at a URL the page has revoked. */
function elementsOnRevokedUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const { media, revoked } = window.__esc538
    return media
      .filter((element) => element.getAttribute('src') !== null && revoked.has(element.src))
      .map((element) => `<${element.localName}> ${element.src}`)
  })
}

/** Failed loads of a revoked `blob:` URL, from the network and the console. */
function watchDeadBlobRequests(page: Page): { reset: () => void; seen: () => string[] } {
  let seen: string[] = []
  page.on('requestfailed', (request) => {
    const error = request.failure()?.errorText ?? ''
    if (request.url().startsWith('blob:') && /ERR_FILE_NOT_FOUND/.test(error)) seen.push(`${request.url()} ${error}`)
  })
  page.on('console', (message) => {
    if (message.type() === 'error' && /ERR_FILE_NOT_FOUND/.test(message.text())) seen.push(message.text())
  })
  return { reset: () => (seen = []), seen: () => seen }
}

test('no element is left holding a revoked blob: URL after an import or an export', async ({ page }) => {
  test.setTimeout(150_000)
  await trackMediaAndRevokes(page)
  const dead = watchDeadBlobRequests(page)

  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')

  await test.step('import', async () => {
    dead.reset()
    await importMediaAndAddToTimeline(page, SOURCE)
    await page.waitForTimeout(QUIET_MS)
    expect(await elementsOnRevokedUrls(page)).toEqual([])
    expect(dead.seen()).toEqual([])
  })

  await test.step('export', async () => {
    dead.reset()
    await openExportDialog(page)
    const downloading = page.waitForEvent('download', { timeout: 90_000 })
    await page.getByRole('button', { name: exportButtonName('webm') }).click()
    await downloading
    await page.waitForTimeout(QUIET_MS)
    expect(await elementsOnRevokedUrls(page)).toEqual([])
    expect(dead.seen()).toEqual([])
  })
})
