import { render } from '@testing-library/react'
import {
  NOT_FOUND_HTML_FILE,
  NOT_FOUND_META,
  ROUTE_META,
  ROUTE_PATHS,
  SITE_URL,
  DOWNLOAD_URL,
  REPOSITORY_URL,
  STRUCTURED_DATA_OPERATING_SYSTEM,
  SUPPORTED_BROWSERS,
  applyNotFoundHead,
  applyRouteHead,
  hubPathFor,
  routeHtmlFile,
  suiteVersion,
} from './routeMeta'
import { useRouteSeo } from './seo'
import indexHtml from '../../index.html?raw'
import readme from '../../../../README.md?raw'
import craftPackageJson from '../../../craft/package.json?raw'
import artistPackageJson from '../../../artist/package.json?raw'

/**
 * ESCSUITE-458: the hosting served every hub route the one `index.html`, whose
 * head named the home page, so `/privacy`, `/terms` and `/limitations` were
 * duplicates of `/` until JavaScript ran. `routeMeta.ts` is now the one list of
 * route heads: the build writes each into that route's HTML, and `seo.ts` sets
 * the same values in the page.
 */

function headOf(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const content = (selector: string) => doc.head.querySelector(selector)?.getAttribute('content')
  return {
    title: doc.title,
    description: content('meta[name="description"]'),
    canonicals: [...doc.head.querySelectorAll('link[rel="canonical"]')].map((el) => el.getAttribute('href')),
    ogTitle: content('meta[property="og:title"]'),
    ogDescription: content('meta[property="og:description"]'),
    ogUrl: content('meta[property="og:url"]'),
    twitterTitle: content('meta[name="twitter:title"]'),
    twitterDescription: content('meta[name="twitter:description"]'),
    robots: content('meta[name="robots"]'),
  }
}

describe('ROUTE_META (ESCSUITE-458)', () => {
  it.each(ROUTE_PATHS)('%s has a title of 60 characters or fewer and a description of 50 to 160', (path) => {
    const { title, description } = ROUTE_META[path]
    expect(title.length).toBeLessThanOrEqual(60)
    expect(description.length).toBeGreaterThanOrEqual(50)
    expect(description.length).toBeLessThanOrEqual(160)
  })

  it('gives every route its own title and description', () => {
    const metas = Object.values(ROUTE_META)
    expect(new Set(metas.map((m) => m.title)).size).toBe(metas.length)
    expect(new Set(metas.map((m) => m.description)).size).toBe(metas.length)
  })

  it('keeps index.html in step with the home page head', () => {
    expect(applyRouteHead(indexHtml, '/')).toBe(indexHtml)
  })
})

describe('applyRouteHead', () => {
  it.each(ROUTE_PATHS)('writes %s’s head into index.html', (path) => {
    const { title, description } = ROUTE_META[path]
    const url = `${SITE_URL}${path}`
    expect(headOf(applyRouteHead(indexHtml, path))).toEqual({
      title,
      description,
      canonicals: [url],
      ogTitle: title,
      ogDescription: description,
      ogUrl: url,
      twitterTitle: title,
      twitterDescription: description,
      robots: undefined,
    })
  })

  it('changes nothing outside the head tags it sets', () => {
    const out = applyRouteHead(indexHtml, '/privacy')
    const body = (html: string) => html.slice(html.indexOf('<body>'))
    expect(body(out)).toBe(body(indexHtml))
    expect(out).toContain('<meta property="og:image" content="https://escapesuite.tech/og.png" />')
  })

  it('escapes HTML in the values it writes', () => {
    const out = applyRouteHead(indexHtml, '/')
    expect(out).toContain('<title>ESCAPE Suite — Free browser screen recorder &amp; video editor</title>')
    expect(out).not.toMatch(/content="[^"]* & /)
  })

  it('leaves out social tags the page does not have', () => {
    const jsonLd = (os: string) => `<script type="application/ld+json">{"operatingSystem":"${os}"}</script>`
    const minimal =
      '<head><title>x</title><meta name="description" content="x" /><link rel="canonical" href="x" />' +
      `${jsonLd('x')}</head>`
    expect(applyRouteHead(minimal, '/terms')).toBe(
      '<head><title>Terms of Service — ESCAPE Suite</title>' +
        `<meta name="description" content="${ROUTE_META['/terms'].description}" />` +
        '<link rel="canonical" href="https://escapesuite.tech/terms" />' +
        `${jsonLd(STRUCTURED_DATA_OPERATING_SYSTEM)}</head>`
    )
  })

  it.each([
    ['<title>', /<title>[\s\S]*?<\/title>/],
    ['meta description', /<meta name="description"[^>]*>/],
    ['canonical link', /<link rel="canonical"[^>]*>/],
    ['JSON-LD operatingSystem', /"operatingSystem"[^\n]*\n/],
  ])('fails, naming it, when index.html has no %s', (name, pattern) => {
    expect(() => applyRouteHead(indexHtml.replace(pattern, ''), '/privacy')).toThrow(
      `applyRouteHead: index.html has no ${name}`
    )
  })
})

/**
 * ESCSUITE-465: the JSON-LD on every hub page said `"operatingSystem": "Web
 * (Chrome, Edge)"`, though the README's "Browser support" section lists Firefox
 * 155+ and Safari 26.6+ as well. The expected value is read from that README
 * sentence, so the structured data and the README cannot drift apart.
 */
function readmeBrowsers(): string[] {
  const sentence = /requires the WebCodecs API, which (.+?) all provide/.exec(readme)
  if (!sentence) throw new Error('README.md "Browser support" no longer names the browsers that export video')
  return sentence[1].split(/, | and /)
}

function jsonLdOf(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    (m) => JSON.parse(m[1]) as Record<string, unknown>
  )
}

describe('structured data (ESCSUITE-465)', () => {
  const operatingSystem = `Web (${readmeBrowsers().join(', ')})`

  it('reads the browsers from the README', () => {
    expect(readmeBrowsers()).toEqual(['Chrome', 'Edge', 'Firefox 155+', 'Safari 26.6+'])
  })

  it('names the README’s browsers in one constant', () => {
    expect(SUPPORTED_BROWSERS).toEqual(readmeBrowsers())
    expect(STRUCTURED_DATA_OPERATING_SYSTEM).toBe(operatingSystem)
  })

  it.each(ROUTE_PATHS)('%s serves one valid JSON-LD block naming those browsers', (path) => {
    const blocks = jsonLdOf(applyRouteHead(indexHtml, path))
    expect(blocks).toHaveLength(1)
    const [data] = blocks
    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'ESCAPE Suite',
      applicationCategory: 'MultimediaApplication',
      url: 'https://escapesuite.tech/',
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    })
    expect(data.operatingSystem).toBe(operatingSystem)
  })

  it('links the GitHub repository and its latest release (ESCSUITE-556)', () => {
    const [data] = jsonLdOf(indexHtml)
    expect(REPOSITORY_URL).toBe('https://github.com/Bonham-Technologies/ESCAPESUITE')
    expect(DOWNLOAD_URL).toBe(`${REPOSITORY_URL}/releases/latest`)
    expect(data.downloadUrl).toBe(DOWNLOAD_URL)
    expect(data.sameAs).toEqual([REPOSITORY_URL])
  })

  it.each(ROUTE_PATHS)('%s names the suite version it was built from (ESCSUITE-556)', (path) => {
    const [data] = jsonLdOf(applyRouteHead(indexHtml, path, '9.8.7'))
    expect(data.softwareVersion).toBe('9.8.7')
    expect(data.downloadUrl).toBe(DOWNLOAD_URL)
    expect(data.sameAs).toEqual([REPOSITORY_URL])
  })

  it('refuses a softwareVersion that is not a plain version (ESCSUITE-556)', () => {
    expect(() => applyRouteHead(indexHtml, '/', '1.2.3"</script>')).toThrow(/not a plain version/)
  })

  it('needs a softwareVersion in index.html to set one (ESCSUITE-556)', () => {
    const html = '<title>x</title><meta name="description" content="x" /><link rel="canonical" href="x" />'
    const jsonLd = '<script type="application/ld+json">{ "operatingSystem": "old" }</script>'
    expect(() => applyRouteHead(html + jsonLd, '/', '1.2.3')).toThrow(/softwareVersion/)
  })

  it('takes the umbrella release version: the higher of CRAFT and ARTIST, as standalone-release.yml names it', () => {
    expect(suiteVersion('2.22.0', '2.21.4')).toBe('2.22.0')
    expect(suiteVersion('2.9.0', '2.10.0')).toBe('2.10.0')
    expect(suiteVersion('3.0.0', '2.99.99')).toBe('3.0.0')
    expect(suiteVersion('1.4.2', '1.4.10')).toBe('1.4.10')
    const craft = (JSON.parse(craftPackageJson) as { version: string }).version
    const artist = (JSON.parse(artistPackageJson) as { version: string }).version
    expect([craft, artist]).toContain(suiteVersion(craft, artist))
  })

  it('sets the value in a JSON-LD block written on one line', () => {
    const html = '<title>x</title><meta name="description" content="x" /><link rel="canonical" href="x" />'
    const jsonLd = '<script type="application/ld+json">{ "operatingSystem": "old" }</script>'
    const [data] = jsonLdOf(applyRouteHead(html + jsonLd, '/'))
    expect(data.operatingSystem).toBe(STRUCTURED_DATA_OPERATING_SYSTEM)
  })
})

/**
 * ESCSUITE-489: the hosted site's `404.html` was a byte-for-byte copy of the
 * home page, so a dead URL was served the home page's title, description,
 * canonical and og:url, and nothing told search engines not to index it.
 */
describe('applyNotFoundHead (ESCSUITE-489)', () => {
  it('is written to 404.html, the file the hosting serves with status 404', () => {
    expect(NOT_FOUND_HTML_FILE).toBe('404.html')
  })

  it('has a not-found title and a description of its own, in the lengths search results show', () => {
    expect(NOT_FOUND_META.title).toBe('Page not found — ESCAPE Suite')
    expect(NOT_FOUND_META.title.length).toBeLessThanOrEqual(60)
    expect(NOT_FOUND_META.description.length).toBeGreaterThanOrEqual(50)
    expect(NOT_FOUND_META.description.length).toBeLessThanOrEqual(160)
    expect(Object.values(ROUTE_META).map((m) => m.description)).not.toContain(NOT_FOUND_META.description)
  })

  it('writes the not-found head: noindex, and no canonical or og:url', () => {
    const { title, description } = NOT_FOUND_META
    expect(headOf(applyNotFoundHead(indexHtml))).toEqual({
      title,
      description,
      canonicals: [],
      ogTitle: title,
      ogDescription: description,
      ogUrl: undefined,
      twitterTitle: title,
      twitterDescription: description,
      robots: 'noindex',
    })
  })

  it('changes nothing outside the head tags it sets', () => {
    const out = applyNotFoundHead(indexHtml)
    const body = (html: string) => html.slice(html.indexOf('<body>'))
    expect(body(out)).toBe(body(indexHtml))
    expect(out).toContain('<meta property="og:image" content="https://escapesuite.tech/og.png" />')
    expect(out).not.toMatch(/\n\s*\n\s*<meta name="theme-color"/)
  })

  it('writes one robots tag when the page already has one', () => {
    const once = applyNotFoundHead(indexHtml)
    expect(applyNotFoundHead(once)).toBe(once)
  })

  it.each([
    ['<title>', /<title>[\s\S]*?<\/title>/],
    ['meta description', /<meta name="description"[^>]*>/],
  ])('fails, naming it, when index.html has no %s', (name, pattern) => {
    expect(() => applyNotFoundHead(indexHtml.replace(pattern, ''))).toThrow(`applyNotFoundHead: index.html has no ${name}`)
  })
})

describe('hubPathFor', () => {
  it.each([
    ['/privacy', '/privacy'],
    ['/terms?theme=dark', '/terms'],
    ['/limitations#network', '/limitations'],
    ['/', '/'],
    ['/no-such-page', '/'],
    ['/privacy/', '/'],
    [undefined, '/'],
  ])('%s → %s', (url, path) => {
    expect(hubPathFor(url)).toBe(path)
  })
})

describe('routeHtmlFile', () => {
  it('puts the home page at index.html and each other route in its own folder', () => {
    expect(ROUTE_PATHS.map(routeHtmlFile)).toEqual([
      'index.html',
      'privacy/index.html',
      'terms/index.html',
      'limitations/index.html',
      'docs/index.html',
      'docs/captions/index.html',
      'docs/editing/index.html',
      'docs/export/index.html',
      'docs/faq/index.html',
      'docs/getting-started/index.html',
      'docs/offline/index.html',
      'docs/privacy/index.html',
      'docs/recording/index.html',
      'docs/remove-silences/index.html',
    ])
  })
})

describe('useRouteSeo', () => {
  function Probe({ path }: { path: (typeof ROUTE_PATHS)[number] }) {
    useRouteSeo(path)
    return null
  }

  it.each(ROUTE_PATHS)('sets in the page the head %s is served with', (path) => {
    document.head.innerHTML = new DOMParser().parseFromString(indexHtml, 'text/html').head.innerHTML
    render(<Probe path={path} />)
    expect(headOf(document.documentElement.outerHTML)).toEqual(headOf(applyRouteHead(indexHtml, path)))
  })
})
