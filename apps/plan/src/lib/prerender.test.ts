import { describe, it, expect } from 'vitest'
import {
  NOT_FOUND_ROUTE,
  PRERENDERED_ATTRIBUTE,
  PRERENDER_TARGETS,
  hubPageAt,
  injectPrerendered,
  prerenderedRouteFor,
  shouldHydrate,
} from './prerender'
import { NOT_FOUND_HTML_FILE, ROUTE_PATHS, routeHtmlFile } from './routeMeta'
import indexHtml from '../../index.html?raw'

/**
 * ESCSUITE-555: the build pre-renders every hub page into its own HTML file,
 * so the raw HTML carries the page's headings and text before any JavaScript
 * runs. This is the pure part: which files get which page, how the markup goes
 * into `#root`, and when the client may hydrate what it finds there.
 */
describe('PRERENDER_TARGETS', () => {
  it('pre-renders every hub route into its own HTML file, and the not-found page into 404.html', () => {
    expect(PRERENDER_TARGETS).toEqual([
      ...ROUTE_PATHS.map((path) => ({ file: routeHtmlFile(path), url: path, route: path })),
      { file: NOT_FOUND_HTML_FILE, url: '/404', route: NOT_FOUND_ROUTE },
    ])
  })

  it('renders the not-found page at a path that is no hub route', () => {
    const notFound = PRERENDER_TARGETS.find((target) => target.route === NOT_FOUND_ROUTE)
    expect(prerenderedRouteFor(notFound!.url)).toBe(NOT_FOUND_ROUTE)
  })
})

describe('injectPrerendered', () => {
  const page = '<body>\n  <div id="root"></div>\n  <noscript>no</noscript>\n</body>'

  it('puts the markup into the empty #root and names the route it was rendered for', () => {
    expect(injectPrerendered(page, '<main><h1>Hi</h1></main>', '/privacy')).toBe(
      `<body>\n  <div id="root" ${PRERENDERED_ATTRIBUTE}="/privacy"><main><h1>Hi</h1></main></div>\n  <noscript>no</noscript>\n</body>`
    )
  })

  it('inserts the markup as is, even where it looks like a replacement pattern', () => {
    expect(injectPrerendered(page, "<p>$& $1 $' costs $5</p>", NOT_FOUND_ROUTE)).toContain(
      `${PRERENDERED_ATTRIBUTE}="not-found"><p>$& $1 $' costs $5</p></div>`
    )
  })

  it('works on the hub’s own index.html', () => {
    const out = injectPrerendered(indexHtml, '<p>x</p>', '/')
    expect(out).toContain(`<div id="root" ${PRERENDERED_ATTRIBUTE}="/"><p>x</p></div>`)
    expect(out).not.toContain('<div id="root"></div>')
  })

  it('fails the build rather than guess when there is no empty #root', () => {
    expect(() => injectPrerendered('<body></body>', '<p>x</p>', '/')).toThrow(/exactly one empty <div id="root"><\/div>/)
  })

  it('fails the build when a page was already pre-rendered', () => {
    const once = injectPrerendered(page, '<p>x</p>', '/')
    expect(() => injectPrerendered(once, '<p>x</p>', '/')).toThrow(/exactly one empty/)
  })

  it('fails the build when there are two empty roots', () => {
    expect(() => injectPrerendered(`${page}${page}`, '<p>x</p>', '/')).toThrow(/exactly one empty/)
  })

  it('fails the build when the page rendered nothing', () => {
    expect(() => injectPrerendered(page, '', '/')).toThrow(/rendered nothing/)
  })
})

describe('prerenderedRouteFor', () => {
  it('names each hub route as its own page', () => {
    for (const path of ROUTE_PATHS) expect(prerenderedRouteFor(path)).toBe(path)
  })

  it('matches the way the router does: any case, trailing slashes ignored', () => {
    expect(prerenderedRouteFor('/Privacy')).toBe('/privacy')
    expect(prerenderedRouteFor('/limitations/')).toBe('/limitations')
    expect(prerenderedRouteFor('//')).toBe('/')
  })

  it('gives the not-found page for any other path', () => {
    expect(prerenderedRouteFor('/no-such-page')).toBe(NOT_FOUND_ROUTE)
    expect(prerenderedRouteFor('/privacy/extra')).toBe(NOT_FOUND_ROUTE)
    expect(prerenderedRouteFor('/nope/index.html')).toBe(NOT_FOUND_ROUTE)
  })

  it('gives nothing for a page’s own file, which the router redirects to the page', () => {
    expect(prerenderedRouteFor('/index.html')).toBeNull()
    expect(prerenderedRouteFor('/privacy/index.html')).toBeNull()
    expect(prerenderedRouteFor('/Terms/index.html')).toBeNull()
  })
})

// ESCSUITE-673: the page whose chunk a document opened there needs.
describe('hubPageAt', () => {
  it('names each hub route, and the page a page’s own file redirects to', () => {
    for (const path of ROUTE_PATHS) {
      expect(hubPageAt(path)).toBe(path)
      expect(hubPageAt(`/${routeHtmlFile(path)}`)).toBe(path)
    }
  })

  it('matches the way the router does: any case, trailing slashes ignored', () => {
    expect(hubPageAt('/Docs/Offline/')).toBe('/docs/offline')
    expect(hubPageAt('/Terms/index.html')).toBe('/terms')
    expect(hubPageAt('//')).toBe('/')
  })

  it('gives nothing for any other address', () => {
    expect(hubPageAt('/no-such-page')).toBeNull()
    expect(hubPageAt('/nope/index.html')).toBeNull()
    expect(hubPageAt('/404')).toBeNull()
  })
})

describe('shouldHydrate', () => {
  function root(html: string): HTMLElement {
    const host = document.createElement('div')
    host.innerHTML = html
    return host.firstElementChild as HTMLElement
  }

  it('hydrates the page the build rendered for this path', () => {
    expect(shouldHydrate(root(`<div id="root" ${PRERENDERED_ATTRIBUTE}="/privacy"><main></main></div>`), '/privacy')).toBe(true)
    expect(shouldHydrate(root(`<div id="root" ${PRERENDERED_ATTRIBUTE}="not-found"><main></main></div>`), '/gone')).toBe(true)
  })

  it('renders afresh when the build rendered another page there (an offline fallback, say)', () => {
    expect(shouldHydrate(root(`<div id="root" ${PRERENDERED_ATTRIBUTE}="/"><main></main></div>`), '/gone')).toBe(false)
  })

  it('renders afresh an empty root, as the dev server serves it', () => {
    expect(shouldHydrate(root('<div id="root"></div>'), '/')).toBe(false)
  })

  it('renders afresh where the router redirects, whatever the root holds', () => {
    expect(shouldHydrate(root('<div id="root"></div>'), '/index.html')).toBe(false)
    expect(shouldHydrate(root(`<div id="root" ${PRERENDERED_ATTRIBUTE}="/"><main></main></div>`), '/index.html')).toBe(false)
  })
})
