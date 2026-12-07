import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { CONNECTION_ALLOWLIST, connectionAllowlistProblems } from '../../../../scripts/connection-allowlist.mjs'
import { waitForAppReady } from '../../utils/ready'
import { openNetworkReadout } from '../../utils/networkReadout'

/**
 * ESCSUITE-512: hosted ESCAPECRAFT and ESCAPEARTIST send
 * `Connection-Allowlist: (response-origin)`, so Chromium (152 and later)
 * refuses every connection from them to anywhere but the site itself, the
 * routes the Content-Security-Policy does not cover (navigations, WebRTC, DNS
 * prefetch) included. Firefox and Safari ignore the header.
 *
 * Runs on the combined `dist/` from `pnpm build:deploy`, served by
 * `scripts/serve-dist.mjs`, which sends `vercel.json`'s headers. A second
 * local server on another origin (127.0.0.1 rather than localhost) counts
 * every request and WebSocket handshake that reaches it.
 *
 * `fetch`, WebSockets and `sendBeacon` are refused by the CSP's
 * `connect-src 'self'` before the allowlist is consulted, so those checks run
 * in a context with the CSP bypassed: what blocks them there is the allowlist
 * alone. Navigations are outside the CSP, so that check keeps it.
 */

const BASE = 'http://localhost:5190'

const APPS = [
  { path: '/craft/', app: 'craft', workers: ['/craft/sw.js'] },
  { path: '/artist/', app: 'artist', workers: ['/artist/sw.js'] },
] as const

/** Another origin that records what reaches it. */
interface Elsewhere {
  origin: string
  hits: string[]
  close(): Promise<void>
}

async function startElsewhere(): Promise<Elsewhere> {
  const hits: string[] = []
  const server: Server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`)
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.end('reached')
  })
  server.on('upgrade', (req, socket) => {
    hits.push(`UPGRADE ${req.url}`)
    socket.destroy()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    hits,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

let elsewhere: Elsewhere
test.beforeAll(async () => {
  elsewhere = await startElsewhere()
})
test.afterAll(async () => {
  await elsewhere.close()
})
test.beforeEach(() => {
  elsewhere.hits.length = 0
})

async function openApp(browser: Browser, path: string, app: 'craft' | 'artist', options: { bypassCSP?: boolean } = {}) {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  const response = await page.goto(`${BASE}${path}`)
  expect(response?.status()).toBe(200)
  await waitForAppReady(page, app)
  return { context, page, response: response! }
}

/** Every way off the page the test tries, each answering what happened. */
async function tryEveryWayOut(page: Page, origin: string) {
  return page.evaluate(async (elsewhereOrigin) => {
    const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const result: Record<string, string | number | boolean> = {}

    try {
      const answer = await fetch(`${elsewhereOrigin}/fetch`)
      result.fetch = `answered ${answer.status}`
    } catch (error) {
      result.fetch = `refused: ${(error as Error).message}`
    }
    try {
      result.sameOriginFetch = `answered ${(await fetch('./manifest.webmanifest')).status}`
    } catch (error) {
      result.sameOriginFetch = `refused: ${(error as Error).message}`
    }
    // Redirects are refused too, even on this site (`/craft` answers 308 to `/craft/`).
    try {
      result.sameOriginRedirect = `answered ${(await fetch('/craft')).status}`
    } catch (error) {
      result.sameOriginRedirect = `refused: ${(error as Error).message}`
    }

    result.webSocket = await new Promise<string>((resolve) => {
      try {
        const socket = new WebSocket(`${elsewhereOrigin.replace(/^http/, 'ws')}/socket`)
        socket.onopen = () => resolve('open')
        socket.onerror = () => resolve('error')
        setTimeout(() => resolve('timeout'), 5000)
      } catch (error) {
        resolve(`threw ${(error as Error).name}`)
      }
    })

    // Queued either way: whether it left is what the other origin saw.
    result.beaconQueued = navigator.sendBeacon(`${elsewhereOrigin}/beacon`, 'ping')

    // A blob: worker inherits its page's allowlist (CRAFT's recorder uses blob: workers).
    result.blobWorkerFetch = await new Promise<string>((resolve) => {
      const source = `fetch(${JSON.stringify(`${elsewhereOrigin}/worker`)}).then((r) => postMessage('answered ' + r.status), (e) => postMessage('refused: ' + e.message))`
      const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })))
      worker.onmessage = (event) => resolve(String(event.data))
      worker.onerror = (event) => resolve(`worker error: ${event.message}`)
      setTimeout(() => resolve('timeout'), 5000)
    })

    // WebRTC: with the allowlist, Chromium gathers no ICE candidate at all, not even a host one.
    const peer = new RTCPeerConnection({ iceServers: [{ urls: `stun:${new URL(elsewhereOrigin).host}` }] })
    let candidates = 0
    peer.onicecandidate = (event) => {
      if (event.candidate) candidates += 1
    }
    peer.createDataChannel('probe')
    await peer.setLocalDescription(await peer.createOffer())
    await settle(3000)
    result.iceCandidates = candidates
    peer.close()

    await settle(1000)
    return result
  }, origin)
}

for (const { path, app, workers } of APPS) {
  test.describe(`${path} (ESCSUITE-512)`, () => {
    test('is served with Connection-Allowlist: (response-origin), and so are its service worker and workers', async ({ browser }) => {
      const { context, page, response } = await openApp(browser, path, app)
      try {
        const value = response.headers()['connection-allowlist']
        expect(value, `${path} was served with no Connection-Allowlist`).toBe(CONNECTION_ALLOWLIST)
        expect(connectionAllowlistProblems(value)).toEqual([])

        const workerScripts: string[] = [...workers]
        if (app === 'artist') {
          // The decode worker's hashed file name, read from the page that loads it.
          const decodeWorker = /decodeWorker-[\w-]+\.js/.exec(await response.text())?.[0]
          expect(decodeWorker, 'ARTIST names its decode worker').toBeTruthy()
          workerScripts.push(`/artist/${decodeWorker}`)
        }
        for (const script of workerScripts) {
          const answer = await page.request.get(`${BASE}${script}`)
          expect(answer.status(), script).toBe(200)
          expect(answer.headers()['connection-allowlist'], script).toBe(CONNECTION_ALLOWLIST)
        }
      } finally {
        await context.close()
      }
    })

    test('fetch, WebSocket, sendBeacon, a blob: worker and RTCPeerConnection cannot reach another origin, even with the CSP bypassed', async ({ browser }) => {
      test.setTimeout(60_000)
      const { context, page } = await openApp(browser, path, app, { bypassCSP: true })
      try {
        const result = await tryEveryWayOut(page, elsewhere.origin)
        const reached = (what: string) => elsewhere.hits.filter((hit) => hit.endsWith(` /${what}`))
        expect(result.sameOriginFetch, 'the page can still reach its own origin').toBe('answered 200')
        // Soft, so a regression names every channel that got through, not just the first.
        expect.soft(result.fetch, 'fetch').toMatch(/^refused/)
        expect.soft(result.sameOriginRedirect, 'a redirect, even on this site').toMatch(/^refused/)
        expect.soft(reached('socket'), 'the WebSocket handshake reached the other origin').toEqual([])
        expect.soft(result.webSocket, 'WebSocket').not.toBe('open')
        expect.soft(reached('beacon'), 'sendBeacon reached the other origin').toEqual([])
        expect.soft(result.blobWorkerFetch, 'fetch from a blob: worker').toMatch(/^refused/)
        expect.soft(result.iceCandidates, 'RTCPeerConnection gathered ICE candidates').toBe(0)
        expect(elsewhere.hits, 'requests that reached the other origin').toEqual([])
      } finally {
        await context.close()
      }
    })

    test('a link to another origin does not open, so the apps must not link out', async ({ browser }) => {
      // The CSP has no say over navigations; the allowlist blocks them.
      const { context, page } = await openApp(browser, path, app)
      try {
        const popupPromise = context.waitForEvent('page')
        await page.evaluate((href) => {
          const link = document.createElement('a')
          link.href = href
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
          document.body.append(link)
          link.click()
          link.remove()
        }, `${elsewhere.origin}/navigation`)
        const popup = await popupPromise
        await popup.waitForLoadState('domcontentloaded').catch(() => {})
        await expect.poll(() => popup.url()).not.toBe('about:blank')
        expect(popup.url(), 'the navigation went through').not.toContain(elsewhere.origin)
        expect(elsewhere.hits).toEqual([])
      } finally {
        await context.close()
      }
    })

    test('every in-app link and the hand-off still open, all on this origin', async ({ browser }) => {
      test.setTimeout(90_000)
      const { context, page } = await openApp(browser, path, app)
      try {
        // The help sheet holds the network readout's links to the hub's Known limitations page.
        await openNetworkReadout(page, app)
        const links = await page.locator('a[href]').evaluateAll((anchors) =>
          anchors.map((a) => ({ href: (a as HTMLAnchorElement).href, target: (a as HTMLAnchorElement).target }))
        )
        expect(links.length, 'no links found').toBeGreaterThan(0)
        for (const { href } of links) {
          expect(new URL(href).origin, `${href} leaves the site: add it to the allowlist or drop the link`).toBe(BASE)
        }
        for (const { href, target } of links) {
          const opener = await context.newPage()
          await opener.goto(`${BASE}${path}`)
          await waitForAppReady(opener, app)
          if (target === '_blank') await openNetworkReadout(opener, app)
          const link = opener.locator(`a[href="${new URL(href).pathname}${new URL(href).hash}"]`).first()
          const landed =
            target === '_blank'
              ? await Promise.all([context.waitForEvent('page'), link.click()]).then(([popup]) => popup)
              : await link.click().then(() => opener)
          await landed.waitForURL((url) => url.href.startsWith(href.replace(/#.*$/, '')))
          await waitForAppReady(landed, href.includes('/artist/') ? 'artist' : href.includes('/craft/') ? 'craft' : 'plan')
          expect(landed.url(), `${href} did not open`).toBe(href)
          if (landed !== opener) await landed.close()
          await opener.close()
        }

        if (app === 'craft') {
          // "Open Editor" opens ARTIST in a new window (window.open), the hand-off's path.
          const opener = await context.newPage()
          await opener.goto(`${BASE}/craft/`)
          await waitForAppReady(opener, 'craft')
          const [editor] = await Promise.all([
            context.waitForEvent('page'),
            opener.getByRole('button', { name: 'Open Editor in new window' }).click(),
          ])
          await editor.waitForURL(`${BASE}/artist/`)
          await waitForAppReady(editor, 'artist')
        }
        expect(elsewhere.hits).toEqual([])
      } finally {
        await context.close()
      }
    })
  })
}
