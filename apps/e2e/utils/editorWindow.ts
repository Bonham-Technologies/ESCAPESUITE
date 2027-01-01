import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, type BrowserContext, type Page } from '@playwright/test'
import { waitForIndexedDB } from './indexeddb'
import { waitForAppReady } from './ready'

/**
 * ESCSUITE-700: ESCAPECRAFT with a take in its library and an editor it opened.
 * Shared by the dev-server spec (two origins) and the production one (a single
 * origin, where the two apps share their database).
 */

const DB_NAME = 'video-editor-db'

/** The name of the seeded take, as ESCAPECRAFT's row and ESCAPEARTIST's clip show it. */
export const TAKE_NAME = 'Second take'

/**
 * One origin for the two dev servers, as they have once deployed: ESCAPECRAFT at
 * `/` and ESCAPEARTIST at `/artist/`, the address "Open Editor" goes to. On its
 * own, ESCAPECRAFT's dev server answers that address with ESCAPECRAFT. Only the
 * editor's page is served from here; its scripts still come from its own server,
 * which allows that.
 */
export async function serveOnOneOrigin(
  craftUrl: string,
  artistUrl: string
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    const answer = async () => {
      const path = request.url ?? '/'
      const isEditor = path.startsWith('/artist/')
      const upstream = await fetch(isEditor ? `${artistUrl}/` : `${craftUrl}${path}`, {
        headers: { accept: request.headers.accept ?? '*/*' },
      })
      let body = Buffer.from(await upstream.arrayBuffer())
      if (isEditor) {
        body = Buffer.from(body.toString().replace(/(src=|href=|from )"\//g, `$1"${artistUrl}/`))
      }
      response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      })
      response.end(body)
    }
    answer().catch((error: unknown) => {
      console.error('ESCSUITE-700 proxy:', error)
      response.writeHead(502, { 'content-type': 'text/plain' })
      response.end('The dev server did not answer')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

/** ESCAPECRAFT, with one take in its library. Nothing plays it, so its bytes are placeholders. */
export async function openCraftWithTake(page: Page, url: string): Promise<void> {
  await page.goto(url)
  await waitForAppReady(page, 'craft')
  await waitForIndexedDB(page, DB_NAME)
  await page.evaluate(
    ({ dbName, name }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(dbName)
        request.onerror = () => reject(new Error(`seed open failed: ${String(request.error)}`))
        request.onsuccess = () => {
          const tx = request.result.transaction('videos', 'readwrite')
          tx.objectStore('videos').put({
            id: 'e2e-700-take',
            blob: new Blob([new Uint8Array([26, 69, 223, 163])], { type: 'video/webm' }),
            metadata: {
              id: 'e2e-700-take',
              name,
              duration: 6,
              width: 1920,
              height: 1080,
              frameRate: 30,
              mimeType: 'video/webm',
              size: 4,
              mediaType: 'video',
              source: 'recording',
              recordedAt: 1_700_000_000_000,
              hasAudio: false,
            },
          })
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(new Error(`seed write failed: ${String(tx.error)}`))
        }
      }),
    { dbName: DB_NAME, name: TAKE_NAME }
  )
  await page.reload()
  await waitForAppReady(page, 'craft')
  await expect(openTakeButton(page)).toBeVisible()
}

export const openEditorButton = (craft: Page) =>
  craft.getByRole('button', { name: 'Open Editor in new window' })

export const openTakeButton = (craft: Page) =>
  craft.getByRole('button', { name: `Open ${TAKE_NAME} in Editor` })

/** Press "Open Editor" and wait for the editor window it opens. */
export async function openEditorFrom(context: BrowserContext, craft: Page): Promise<Page> {
  const opened = context.waitForEvent('page')
  await openEditorButton(craft).click()
  const editor = await opened
  await waitForAppReady(editor, 'artist')
  return editor
}

/** Leave a mark on the page that only a navigation or a reload takes away. */
export const markPage = (page: Page): Promise<void> =>
  page.evaluate(() => {
    Object.assign(window, { __neverReloaded: true })
  })

export const stillMarked = (page: Page): Promise<boolean> =>
  page.evaluate(() => '__neverReloaded' in window)
