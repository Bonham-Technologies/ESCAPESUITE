import type { Page } from '@playwright/test'

/**
 * Tracks the cause of dead `blob:` requests (ESCSUITE-538, ESCSUITE-546): every
 * media element the page creates, and every object URL it revokes. An element
 * that still holds a revoked URL keeps asking the browser for it, and each
 * attempt is a `net::ERR_FILE_NOT_FOUND` in DevTools. How many retries a browser
 * makes depends on the file and the engine, so specs assert on the cause first.
 */

declare global {
  interface Window {
    __escBlobTracker: { media: HTMLMediaElement[]; revoked: Set<string> }
  }
}

/** Record every media element the page creates and every object URL it revokes. Call before `goto`. */
export async function trackMediaAndRevokes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const record = { media: [] as HTMLMediaElement[], revoked: new Set<string>() }
    window.__escBlobTracker = record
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
export function elementsOnRevokedUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const { media, revoked } = window.__escBlobTracker
    return media
      .filter((element) => element.getAttribute('src') !== null && revoked.has(element.src))
      .map((element) => `<${element.localName}> ${element.src}`)
  })
}

/** `blob:` URLs that elements still hold and the page has not revoked: what is loaded right now. */
export function liveBlobUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const { media, revoked } = window.__escBlobTracker
    return media
      .filter((element) => element.getAttribute('src') !== null && element.src.startsWith('blob:'))
      .map((element) => element.src)
      .filter((url) => !revoked.has(url))
  })
}

/** Every object URL the page has revoked so far. */
export function revokedUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => [...window.__escBlobTracker.revoked])
}

/** Failed loads of a revoked `blob:` URL (ERR_FILE_NOT_FOUND), from the network and the console. */
export function watchDeadBlobRequests(page: Page): { reset: () => void; seen: () => string[] } {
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
