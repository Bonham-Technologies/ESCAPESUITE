import { beforeAll, describe, it, expect } from 'vitest'
import { loadAllPages, render } from './entry-server'
import { injectPrerendered } from './lib/prerender'
import { ROUTE_META, ROUTE_PATHS, SITE_URL, applyRouteHead, type HubPath } from './lib/routeMeta'
import { sitemapEntries } from './lib/sitemap'
import indexHtml from '../index.html?raw'

/**
 * ESCSUITE-605 and ESCSUITE-606: a search engine must be able to find every
 * docs page by following plain `<a href>` links in the pre-rendered HTML, and
 * each page must carry its own title, description and canonical. These read the
 * same strings the build writes into each page's file.
 */

// As the build does before it renders any page (ESCSUITE-673).
beforeAll(loadAllPages)

const DOCS_PATHS = ROUTE_PATHS.filter((path) => path === '/docs' || path.startsWith('/docs/'))

/** A page as the build writes it: its own head, and its markup inside `#root`. */
function builtPage(path: HubPath): Document {
  const html = injectPrerendered(applyRouteHead(indexHtml, path), render(path), path)
  return new DOMParser().parseFromString(html, 'text/html')
}

/** The paths a built page links to with a plain `<a href>` to the hub, hash and query dropped. */
function hubLinks(doc: Document, scope: string): Set<string> {
  const hrefs = [...doc.querySelectorAll(`${scope} a[href]`)].map((a) => a.getAttribute('href') ?? '')
  return new Set(hrefs.filter((href) => href.startsWith('/')).map((href) => href.split(/[?#]/)[0]))
}

describe('ESCSUITE-605: the home page links to /docs in its pre-rendered HTML', () => {
  it('has a plain <a href="/docs"> in the header navigation', () => {
    const doc = builtPage('/')
    expect(doc.querySelector('nav[aria-label="Main navigation"] a[href="/docs"]')).not.toBeNull()
  })

  it.each(ROUTE_PATHS)('%s has a plain <a href="/docs"> in its pre-rendered HTML', (path) => {
    expect(builtPage(path).querySelector('a[href="/docs"]')).not.toBeNull()
  })
})

describe('ESCSUITE-605: /docs links to every docs page', () => {
  it('has an <a href> in the pre-rendered /docs main content to each other docs page', () => {
    const linked = hubLinks(builtPage('/docs'), 'main#main')
    const missing = DOCS_PATHS.filter((path) => path !== '/docs' && !linked.has(path))
    expect(missing).toEqual([])
  })

  it('links to every docs page the sitemap lists', () => {
    const linked = hubLinks(builtPage('/docs'), 'main#main')
    const sitemapDocs = sitemapEntries()
      .map(({ loc }) => loc.slice(SITE_URL.length))
      .filter((path) => path.startsWith('/docs/'))
    expect(sitemapDocs.length).toBeGreaterThan(0)
    expect(sitemapDocs.filter((path) => !linked.has(path))).toEqual([])
  })
})

describe('ESCSUITE-605: each docs page has its own head in its pre-rendered HTML', () => {
  it.each(DOCS_PATHS)('%s has its own title, description and absolute canonical', (path) => {
    const doc = builtPage(path)
    const { title, description } = ROUTE_META[path as keyof typeof ROUTE_META]
    expect(doc.title).toBe(title)
    expect(doc.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(description)
    expect(doc.querySelectorAll('link[rel="canonical"]')).toHaveLength(1)
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(`${SITE_URL}${path}`)
  })

  it('gives no two docs pages the same title, description or canonical', () => {
    const heads = DOCS_PATHS.map((path) => {
      const doc = builtPage(path)
      return [
        doc.title,
        doc.querySelector('meta[name="description"]')?.getAttribute('content'),
        doc.querySelector('link[rel="canonical"]')?.getAttribute('href'),
      ]
    })
    for (const column of [0, 1, 2]) expect(new Set(heads.map((head) => head[column])).size).toBe(DOCS_PATHS.length)
  })
})

describe('ESCSUITE-606: /docs/export is linked and in the sitemap', () => {
  it('is linked from /docs and from the editing and getting-started docs', () => {
    expect(hubLinks(builtPage('/docs'), 'main#main').has('/docs/export')).toBe(true)
    expect(hubLinks(builtPage('/docs/editing'), 'main#main').has('/docs/export')).toBe(true)
    expect(hubLinks(builtPage('/docs/getting-started'), 'main#main').has('/docs/export')).toBe(true)
  })

  it('is in the sitemap with a real <lastmod>', () => {
    const entry = sitemapEntries().find(({ loc }) => loc === `${SITE_URL}/docs/export`)
    expect(entry?.lastmod).toMatch(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
    expect(Number.isNaN(Date.parse(entry?.lastmod ?? ''))).toBe(false)
  })

  it('gives every docs page in the sitemap a real <lastmod>', () => {
    const docs = sitemapEntries().filter(({ loc }) => loc.startsWith(`${SITE_URL}/docs`))
    expect(docs).toHaveLength(DOCS_PATHS.length)
    for (const { lastmod } of docs) expect(lastmod).toMatch(/^20\d\d-\d\d-\d\d$/)
  })
})
