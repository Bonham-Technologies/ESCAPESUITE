import { beforeAll, describe, it, expect, vi, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { act } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { ErrorBoundary } from '@escapesuite/shared/components'
import App from './App'
import { loadAllPages, prerender, render } from './entry-server'
import { PAGE_MODULES, type Manifest } from './lib/pageChunks'
import { NOT_FOUND_ROUTE, PRERENDERED_ATTRIBUTE, PRERENDER_TARGETS } from './lib/prerender'
import indexHtml from '../index.html?raw'

/**
 * ESCSUITE-555: the build renders every hub page to HTML with `render(url)`
 * and writes it into that page's file, so a crawler (or anyone without
 * JavaScript) reads the page's headings and text. The client then hydrates
 * that markup, so the first client render must produce exactly the same HTML.
 */

function parse(markup: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = markup
  return host
}

/** The H1's text, its `<br>` read as the line break (a space) it shows. */
const h1Text = (markup: string) => {
  const h1 = parse(markup).querySelector('h1')
  h1?.querySelectorAll('br').forEach((br) => br.replaceWith(' '))
  return h1?.textContent?.replace(/\s+/g, ' ').trim()
}

const PAGES = [
  {
    url: '/',
    h1: "How-to videos for networks the cloud can't reach.",
    text: 'ESCAPE Suite records and edits screencasts entirely in the browser',
  },
  {
    url: '/privacy',
    h1: 'Privacy Policy',
    text: 'Your video recordings and editing projects are always processed entirely on your device',
  },
  {
    url: '/terms',
    h1: 'Terms of Service',
    text: 'Agreement to Terms',
  },
  {
    url: '/limitations',
    h1: 'Known limitations, and how to check your recordings stay on your device',
    text: 'Here is what it cannot do yet, and what the hosted site does send.',
  },
  {
    url: '/docs',
    h1: 'ESCAPE Suite documentation',
    text: 'How to use ESCAPECRAFT, the recorder, and ESCAPEARTIST, the editor.',
  },
  {
    url: '/docs/getting-started',
    h1: 'Getting started',
    text: 'Press Export and choose WebM, MP4 or GIF.',
  },
  {
    url: '/docs/offline',
    h1: 'Air-gapped deployment',
    text: 'How to run ESCAPECRAFT and ESCAPEARTIST on a machine or network with no internet connection',
  },
  {
    url: '/docs/captions',
    h1: 'Captions',
    text: 'Captions in ESCAPEARTIST are text clips on a Captions track',
  },
  {
    url: '/docs/editing',
    h1: 'Editing with ESCAPEARTIST',
    text: 'ESCAPEARTIST edits video in your browser.',
  },
  {
    url: '/docs/export',
    h1: 'Exporting your video',
    text: 'ESCAPEARTIST makes the exported file in your browser, on this device.',
  },
  {
    url: '/docs/recording',
    h1: 'Recording with ESCAPECRAFT',
    text: 'ESCAPECRAFT records your screen, webcam and microphone in your browser.',
  },
  {
    url: '/docs/remove-silences',
    h1: 'Remove silences',
    text: 'finds the pauses in a clip',
  },
  {
    url: '/docs/faq',
    h1: 'Frequently asked questions',
    text: 'No. ESCAPE Suite is free at escapesuite.tech, with no account and no sign-up.',
  },
  {
    url: '/docs/privacy',
    h1: 'What stays on your device',
    text: 'Embedded ESCAPEARTIST sends that page each export when it finishes',
  },
  {
    url: '/404',
    h1: 'Page not found',
    text: 'There is no page at this address.',
  },
] as const

// ESCSUITE-673: a page is a chunk of its own, which the build loads before it renders any.
it('render refuses a page that is not loaded yet, rather than give the layout with nothing in it', () => {
  expect(() => render('/privacy')).toThrow('render: /privacy was not loaded before it was rendered')
  expect(h1Text(render('/'))).toBe(PAGES[0].h1)
})

describe('render (ESCSUITE-555)', () => {
  beforeAll(loadAllPages)

  for (const { url, h1, text } of PAGES) {
    it(`renders ${url} with its H1 and main text inside the layout`, () => {
      const markup = render(url)
      expect(h1Text(markup)).toBe(h1)
      const page = parse(markup)
      expect(page.querySelectorAll('h1')).toHaveLength(1)
      expect(page.querySelector('main#main')?.textContent?.replace(/\s+/g, ' ')).toContain(text)
      // The layout around it: header navigation and footer links.
      expect(page.querySelector('nav[aria-label="Main navigation"]')).not.toBeNull()
      expect(page.querySelector('footer a[href="/limitations"]')).not.toBeNull()
    })
  }

  // ESCSUITE-558: the docs are Markdown rendered at build time; the markup the
  // build writes into the page must hold no script of any kind.
  it.each(['/docs', '/docs/captions', '/docs/editing', '/docs/export', '/docs/faq', '/docs/getting-started', '/docs/offline', '/docs/privacy', '/docs/recording', '/docs/remove-silences'])('renders %s with no script in it', (url) => {
    const markup = render(url)
    expect(markup).not.toMatch(/<script/i)
    expect(markup).not.toMatch(/javascript:/i)
    expect(parse(markup).querySelector('main#main a[href^="/docs/"], main#main a[href^="https://"]')).not.toBeNull()
  })

  it('renders the copyright year the client renders first', () => {
    expect(parse(render('/')).querySelector('footer')?.textContent).toContain(`© ${__BUILD_YEAR__} `)
  })
})

/** A client build's manifest: a script for the landing page, and one for each page. */
const manifest: Manifest = {
  'index.html': { file: 'assets/index-1.js' },
  ...Object.fromEntries(
    Object.values(PAGE_MODULES).map((module, index) => [module, { file: `assets/page-${index}.js`, imports: ['index.html'] }])
  ),
}

describe('prerender', () => {
  it('writes each page’s markup into #root of its own file, and returns the files', async () => {
    const files = new Map(PRERENDER_TARGETS.map(({ file }) => [file, indexHtml]))
    const written = new Map<string, string>()

    const result = await prerender({
      manifest,
      read: (file) => {
        const html = files.get(file)
        if (html === undefined) throw new Error(`no ${file}`)
        return html
      },
      write: (file, html) => written.set(file, html),
    })

    expect(result).toEqual(PRERENDER_TARGETS.map(({ file }) => file))
    expect([...written.keys()]).toEqual(result)
    for (const { file, route } of PRERENDER_TARGETS) {
      const doc = new DOMParser().parseFromString(written.get(file)!, 'text/html')
      const root = doc.getElementById('root')!
      expect(root.getAttribute(PRERENDERED_ATTRIBUTE)).toBe(route)
      expect(root.querySelectorAll('h1')).toHaveLength(1)
      // ESCSUITE-673: a page's own script is preloaded by its own HTML; Home and the
      // not-found page are in the landing script and preload nothing.
      const module = (PAGE_MODULES as Record<string, string>)[route]
      expect([...doc.head.querySelectorAll('link[rel="modulepreload"]')].map((link) => link.getAttribute('href'))).toEqual(
        module === undefined ? [] : [`/${manifest[module].file}`]
      )
    }
    expect(h1Text(written.get('404.html')!)).toBe('Page not found')
    expect(PRERENDER_TARGETS.find(({ file }) => file === '404.html')?.route).toBe(NOT_FOUND_ROUTE)
  })

  it('fails the build, writing nothing, when a page has no script of its own', async () => {
    const write = vi.fn()
    const without = Object.fromEntries(Object.entries(manifest).filter(([key]) => key !== PAGE_MODULES['/terms']))
    await expect(prerender({ read: () => indexHtml, write, manifest: without })).rejects.toThrow(
      "the build's manifest has no chunk src/pages/Legal/Terms.tsx"
    )
    expect(write).not.toHaveBeenCalled()
  })
})

describe('hydrating the pre-rendered markup', () => {
  beforeAll(loadAllPages)

  let root: Root | undefined

  afterEach(() => {
    act(() => root?.unmount())
    root = undefined
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  /** Hydrates `render(url)` the way `main.tsx` does, with a memory router at `url`. */
  async function hydrate(url: string) {
    const container = document.createElement('div')
    container.id = 'root'
    container.innerHTML = render(url)
    document.body.appendChild(container)
    const h1 = container.querySelector('h1')
    const recoverable = vi.fn()
    const consoleError = vi.spyOn(console, 'error')

    await act(async () => {
      root = hydrateRoot(
        container,
        <StrictMode>
          <MemoryRouter initialEntries={[url]}>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
          </MemoryRouter>
        </StrictMode>,
        { onRecoverableError: recoverable }
      )
    })
    return { container, h1, recoverable, consoleError }
  }

  for (const { url } of PAGES) {
    it(`${url}: the client’s first render matches the server’s, so React keeps the nodes`, async () => {
      const { container, h1, recoverable, consoleError } = await hydrate(url)
      expect(recoverable).not.toHaveBeenCalled()
      expect(consoleError).not.toHaveBeenCalled()
      // Hydrated, not replaced: the very same <h1> node is still in the page.
      expect(container.querySelector('h1')).toBe(h1)
    })
  }

  it('updates a copyright year the build froze, once hydrated, without a mismatch', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(__BUILD_YEAR__ + 3, 5, 1))
    const { container, recoverable, consoleError } = await hydrate('/')
    expect(recoverable).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
    expect(container.querySelector('footer')?.textContent).toContain(`© ${__BUILD_YEAR__ + 3} `)
  })
})
