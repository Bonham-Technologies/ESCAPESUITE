import { test, expect } from '@playwright/test'
import { withoutRouteHead } from '../../utils/routeHead'

/**
 * ESCSUITE-196: `vercel.json`'s SPA catch-all used to be a PREFIX test
 * (`/((?!craft|artist|assets|favicon).*)`), so a path that merely *started
 * with* one of those words — without actually being under that directory —
 * matched no rewrite and 404'd on the real deployment (`/artist-guide`,
 * `/crafting-tips`, `/craftsmanship`, ...). The segment-anchored fix
 * (`/((?!(?:craft|artist|assets|favicon\\.ico)(?:/|$)).*)`) routes every one of
 * those look-alikes to the hub SPA instead — verified directly: with the
 * fix applied, `resolveFile('/craftsmanship', ...)` resolves to the hub's
 * `index.html`, not a miss. `scripts/serve-dist.mjs` now derives its
 * rewrite table from `vercel.json` itself (see `serve-dist.test.mjs`'s
 * drift-guard test), so a genuine miss — a path actually excluded from the
 * catch-all (its first segment literally `assets`, or the file `favicon.ico`) that isn't
 * on disk either — reaches `dist/404.html` (the hub's page with a not-found
 * head since ESCSUITE-489, so the SPA shell can still render its own
 * not-found UI) with a real 404 status, rather than silently falling through to the
 * hub with a 200 the way the old hand-coded table did, or to serve-dist's
 * old plain-text 404 body, which this suite could never exercise before.
 */
test.describe('production: vercel.json rewrite parity (ESCSUITE-196)', () => {
  test('a path excluded from the catch-all with no file on disk gets the custom 404 page', async ({
    request,
  }) => {
    const missResponse = await request.get(
      'http://localhost:5190/assets/does-not-exist-escsuite-196.js'
    )
    expect(missResponse.status()).toBe(404)

    // dist/404.html is the hub's own page (the "SPA fallback body"): it loads
    // the same script, so the hub's router renders its not-found page. Since
    // ESCSUITE-489 its head is the not-found one; everything else (scripts,
    // stylesheets, body) still matches the hub's page byte for byte.
    const hubScript = (html: string) => /<script type="module"[^>]*src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1]
    const withoutNotFoundHead = (html: string) =>
      withoutRouteHead(html)
        .replace(/\n?[ \t]*<link\s+rel="canonical"[^>]*>/, '')
        .replace(/\n?[ \t]*<meta\s+property="og:url"[^>]*>/, '')
        .replace(/\n?[ \t]*<meta\s+name="robots"[^>]*>/, '')
    const indexHtml = await (await request.get('http://localhost:5190/')).text()
    const missHtml = await missResponse.text()
    expect(hubScript(missHtml), 'the 404 page loads the hub').toBeTruthy()
    expect(hubScript(missHtml)).toBe(hubScript(indexHtml))
    expect(withoutNotFoundHead(missHtml)).toBe(withoutNotFoundHead(indexHtml))
  })

  // ESCSUITE-489: dist/404.html was a byte-for-byte copy of the home page, so a
  // dead URL was served the home page's title, canonical and og:url. Its head
  // is its own now, and tells search engines not to index it.
  test('an unknown path is served the not-found head, not the home page\'s', async ({ request }) => {
    const response = await request.get('http://localhost:5190/no-such-page-escsuite-489')
    expect(response.status()).toBe(404)
    const html = await response.text()

    expect(html).toContain('<title>Page not found — ESCAPE Suite</title>')
    expect(html).toMatch(/<meta\s+name="robots"\s+content="noindex"/)
    expect(html).not.toMatch(/<link\s+rel="canonical"/)
    expect(html).not.toMatch(/<meta\s+property="og:url"/)

    const home = await (await request.get('http://localhost:5190/')).text()
    const description = (source: string) => /<meta\s+name="description"\s+content="([^"]*)"/.exec(source)?.[1]
    expect(description(html)).toBeTruthy()
    expect(description(html)).not.toBe(description(home))
  })

  test('/privacy reaches the hub SPA with a 200', async ({ request }) => {
    const response = await request.get('http://localhost:5190/privacy')
    expect(response.status()).toBe(200)
  })

  // ESCSUITE-402: the Known limitations page is a hub route like /privacy, served
  // by its own rewrite (ESCSUITE-455) to the hub's page with its own head
  // (ESCSUITE-458), so everything but those head values matches the hub's.
  test('/limitations reaches the hub SPA with a 200', async ({ request }) => {
    const response = await request.get('http://localhost:5190/limitations')
    expect(response.status()).toBe(200)
    const indexResponse = await request.get('http://localhost:5190/')
    expect(withoutRouteHead(await response.text())).toBe(withoutRouteHead(await indexResponse.text()))
  })

  // Review round 1, finding 1: pin a look-alike path end to end against the
  // real production layout too. `/artist-guide` only shares a word-prefix with
  // `artist` — it isn't under /artist/ — so it must not reach the artist app.
  // Since ESCSUITE-455 it is not a hub page either: a real 404.
  test('/artist-guide (a look-alike, not the artist app) is a 404, not the artist app', async ({
    request,
  }) => {
    const response = await request.get('http://localhost:5190/artist-guide')
    expect(response.status()).toBe(404)

    const artistResponse = await request.get('http://localhost:5190/artist/')
    expect(await response.text()).not.toBe(await artistResponse.text())
  })

  // ESCSUITE-240: /favicon.ico used to come back 200 text/html (the hub page)
  // because the catch-all excluded only the segment `favicon`. Since
  // ESCSUITE-613 the hub ships a real favicon.ico (the ESCAPE Suite mark), so
  // it answers 200 with the icon itself, never with the hub page.
  test('/favicon.ico is the icon, not the hub page served as 200', async ({ request }) => {
    const response = await request.get('http://localhost:5190/favicon.ico')
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toBe('image/x-icon')
    const bytes = await response.body()
    // An ICO header (reserved 0, type 1), not an HTML document.
    expect([bytes.readUInt16LE(0), bytes.readUInt16LE(2)]).toEqual([0, 1])
  })
})

test.describe('production: hub cache headers (ESCSUITE-240)', () => {
  test('a hashed /assets chunk is cached immutably for a year; the hub document is not', async ({
    request,
  }) => {
    const html = await (await request.get('http://localhost:5190/')).text()
    const chunk = /(?:src|href)="(\/assets\/[^"]+\.js)"/.exec(html)?.[1]
    expect(chunk, 'the hub references a hashed /assets script').toBeTruthy()

    const asset = await request.get(`http://localhost:5190${chunk}`)
    expect(asset.status()).toBe(200)
    expect(asset.headers()['cache-control']).toBe('public, max-age=31536000, immutable')

    const hub = await request.get('http://localhost:5190/')
    expect(hub.headers()['cache-control'] ?? '').not.toContain('immutable')
  })
})
