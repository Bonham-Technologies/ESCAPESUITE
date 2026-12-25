import { describe, it, expect } from 'vitest'
import { PAGES } from '../routes'
import { PAGE_MODULES, injectPreloads, pageChunks, type Manifest } from './pageChunks'
import { ROUTE_PATHS } from './routeMeta'
import indexHtml from '../../index.html?raw'

/**
 * ESCSUITE-673: every hub page but Home is a chunk of its own, preloaded by its
 * own HTML. This is the pure part: which scripts each page needs, read from the
 * client build's Vite manifest, and the build failing when that stops being so.
 */
const MODULES = { '/a': 'src/A.tsx', '/b': 'virtual:b' }
const manifest: Manifest = {
  'index.html': { file: 'assets/index.js', imports: ['_vendor.js'] },
  '_vendor.js': { file: 'assets/vendor.js', imports: ['index.html'] },
  'src/A.tsx': { file: 'assets/A.js', imports: ['index.html', '_shared.js'] },
  'virtual:b': { file: 'assets/b.js' },
  '_shared.js': { file: 'assets/shared.js', imports: ['_vendor.js', '_deep.js'] },
  '_deep.js': { file: 'assets/deep.js' },
}

const withoutChunk = (key: string): Manifest => Object.fromEntries(Object.entries(manifest).filter(([k]) => k !== key))

describe('pageChunks', () => {
  it('gives each page its own script, then any it imports that the landing page does not load', () => {
    expect([...pageChunks(manifest, MODULES)]).toEqual([
      ['/a', ['assets/A.js', 'assets/shared.js', 'assets/deep.js']],
      ['/b', ['assets/b.js']],
    ])
  })

  it('fails when a page is not in the manifest: it was bundled into another chunk', () => {
    expect(() => pageChunks(withoutChunk('virtual:b'), MODULES)).toThrow("the build's manifest has no chunk virtual:b")
  })

  it('fails when the manifest names an import it does not have, or no landing page', () => {
    expect(() => pageChunks(withoutChunk('_deep.js'), MODULES)).toThrow("the build's manifest has no chunk _deep.js")
    expect(() => pageChunks({}, MODULES)).toThrow("the build's manifest has no chunk index.html")
  })

  it('fails when the landing page loads a page’s script, however many imports away', () => {
    const direct = { ...manifest, 'src/A.tsx': { file: 'assets/index.js' } }
    expect(() => pageChunks(direct, MODULES)).toThrow("the landing page loads /a's own script, assets/index.js")
    const deep = { ...manifest, '_vendor.js': { file: 'assets/vendor.js', imports: ['_more.js'] }, '_more.js': { file: 'assets/more.js', imports: ['virtual:b'] } }
    expect(() => pageChunks(deep, MODULES)).toThrow("the landing page loads /b's own script, assets/b.js")
  })

  it('fails when two pages share one script', () => {
    const shared = { ...manifest, 'virtual:b': { file: 'assets/A.js' } }
    expect(() => pageChunks(shared, MODULES)).toThrow('/a and /b share one script, assets/A.js')
  })
})

describe('PAGE_MODULES', () => {
  it('has every hub page but the landing page, as the routes do', () => {
    const paths = Object.keys(PAGE_MODULES)
    expect([...paths].sort()).toEqual(ROUTE_PATHS.filter((path) => path !== '/').sort())
    expect(paths).toEqual(PAGES.map(({ path }) => `/${path}`))
  })

  it('names page files that exist', () => {
    const files = Object.keys(import.meta.glob('/src/pages/**/*.tsx'))
    for (const module of Object.values(PAGE_MODULES)) {
      if (!module.startsWith('virtual:')) expect(files).toContain(`/${module}`)
    }
  })
})

describe('injectPreloads', () => {
  it('puts a modulepreload for each script at the end of the head, in order', () => {
    const doc = new DOMParser().parseFromString(injectPreloads(indexHtml, ['assets/A.js', 'assets/b.js']), 'text/html')
    const links = [...doc.head.querySelectorAll('link[rel="modulepreload"]')]
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/assets/A.js', '/assets/b.js'])
    // As Vite writes its own, so the browser uses the preloaded response for the import.
    for (const link of links) expect(link.hasAttribute('crossorigin')).toBe(true)
    expect(doc.head.lastElementChild).toBe(links[1])
  })

  it('changes nothing for a page with no script of its own', () => {
    expect(injectPreloads(indexHtml, [])).toBe(indexHtml)
  })

  it('fails the build on a page with no head to put them in', () => {
    expect(() => injectPreloads('<body></body>', ['assets/A.js'])).toThrow('the page has no </head>')
  })
})
