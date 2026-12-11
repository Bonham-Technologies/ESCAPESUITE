import vercelConfig from '../../../vercel.json'
import userDocs from 'virtual:user-docs'
import { HUB_PATHS } from './routes'
import { ROUTE_PATHS, routeHtmlFile, type HubPath } from './lib/routeMeta'

/**
 * ESCSUITE-455: `vercel.json` used to rewrite every path outside craft, artist and
 * assets to the hub's `index.html`, so a made-up URL answered 200 with the home page
 * (a soft 404). It now rewrites exactly the hub's own routes, so anything else falls
 * through to `404.html` with status 404. This pins the two lists to each other:
 * add a hub page without its rewrite (or the reverse) and this fails.
 */
const rewrites: ReadonlyArray<{ source: string; destination: string }> = vercelConfig.rewrites

describe('vercel.json rewrites and the hub routes (ESCSUITE-455)', () => {
  // ESCSUITE-458: each route is rewritten to its own copy of the hub's page (the
  // build writes `privacy/index.html` and so on with that route's head).
  it('rewrites exactly the hub routes to the hub, each to its own HTML file', () => {
    const hubRewrites = rewrites.filter(
      ({ source }) => !source.startsWith('/craft/') && !source.startsWith('/artist/')
    )
    expect([...hubRewrites].sort((a, b) => a.source.localeCompare(b.source))).toEqual(
      [...HUB_PATHS]
        .sort()
        .map((path) => ({ source: path, destination: `/${routeHtmlFile(path as HubPath)}` }))
    )
  })

  it('has a served head for exactly the hub routes', () => {
    expect([...ROUTE_PATHS].sort()).toEqual([...HUB_PATHS].sort())
  })

  it('keeps the CRAFT and ARTIST SPA fallbacks', () => {
    expect(rewrites).toContainEqual({ source: '/craft/(.*)', destination: '/craft/index.html' })
    expect(rewrites).toContainEqual({ source: '/artist/(.*)', destination: '/artist/index.html' })
    expect(rewrites).toHaveLength(HUB_PATHS.length + 2)
  })

  // Before ESCSUITE-455 the catch-all also served `/privacy/` (with the slash) as
  // the page. Without a rewrite for it, it would now 404, breaking any link that
  // used it; a permanent redirect to the canonical path keeps those links working.
  it('redirects each hub page with a trailing slash to its canonical path', () => {
    const redirects: ReadonlyArray<{ source: string; destination: string; permanent?: boolean }> =
      vercelConfig.redirects
    for (const path of HUB_PATHS.filter((p) => p !== '/')) {
      expect(redirects).toContainEqual({ source: `${path}/`, destination: path, permanent: true })
    }
  })

  it('lists the hub routes as plain paths', () => {
    expect(HUB_PATHS).toEqual([
      '/',
      '/privacy',
      '/terms',
      '/limitations',
      '/docs',
      '/docs/captions',
      '/docs/editing',
      '/docs/export',
      '/docs/faq',
      '/docs/getting-started',
      '/docs/offline',
      '/docs/privacy',
      '/docs/recording',
      '/docs/remove-silences',
    ])
  })
})

// ESCSUITE-558: each file in docs/user/ is a page at /docs/<name>.
describe('the user docs and the hub routes (ESCSUITE-558)', () => {
  it('has a route for every file in docs/user/, and no docs route without one', () => {
    expect(HUB_PATHS.filter((path) => path === '/docs' || path.startsWith('/docs/'))).toEqual(
      userDocs.map(({ path }) => path)
    )
  })

  it('rewrites each docs page to its own HTML file and redirects it with a trailing slash', () => {
    for (const path of ['/docs', '/docs/captions', '/docs/editing', '/docs/export', '/docs/faq', '/docs/getting-started', '/docs/offline', '/docs/privacy', '/docs/recording', '/docs/remove-silences']) {
      expect(rewrites).toContainEqual({ source: path, destination: `${path}/index.html` })
      expect(vercelConfig.redirects).toContainEqual({ source: `${path}/`, destination: path, permanent: true })
    }
    expect(rewrites).toHaveLength(16)
  })
})
