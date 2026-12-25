import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode, act, useEffect } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom'
import { ErrorBoundary } from '@escapesuite/shared/components'
import type { PageLoader } from '../routes'
import { ROUTE_META, SITE_URL } from './routeMeta'

/**
 * ESCSUITE-673: every hub page but Home is a chunk of its own. This drives the
 * registry that loads them (`pages.ts`), with the layout and routes around it,
 * through chunks that arrive late or never.
 */

/** Stands in the way of each page's `load` in `routes.ts`; `undefined` lets it through. */
const gates = vi.hoisted(() => new Map<string, () => Promise<void>>())
vi.mock('../routes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../routes')>()
  return {
    ...actual,
    PAGES: actual.PAGES.map(({ path, load }) => {
      const gated: PageLoader = async () => {
        await gates.get(`/${path}`)?.()
        return load()
      }
      return { path, load: vi.fn(gated) }
    }),
  }
})

vi.mock('@escapesuite/shared/theme', () => ({
  ThemeToggle: () => <button>Theme</button>,
  initTheme: vi.fn(),
  cleanupTheme: vi.fn(),
}))

const refuse = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))

/** Holds a page's chunk back until the function it returns is called. */
function holdBack(path: string): () => void {
  let release!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  gates.set(path, () => released)
  return release
}

type Pages = typeof import('./pages')
let pages: Pages
let App: typeof import('../App').default
let loads: (path: string) => number
const reload = vi.fn()

const at = (pathname: string) => {
  Object.assign(window.location, { pathname, reload })
}

/** Loads the modules under test anew, as a browser does for each document: nothing is loaded or stalled. */
async function newDocument() {
  vi.resetModules()
  pages = await import('./pages')
  App = (await import('../App')).default
  const { PAGES } = await import('../routes')
  // The mock above outlives the reset, and so do its counts.
  for (const { load } of PAGES) vi.mocked(load).mockClear()
  loads = (path) => vi.mocked(PAGES.find((page) => `/${page.path}` === path)!.load).mock.calls.length
}

beforeEach(async () => {
  gates.clear()
  reload.mockClear()
  at('/')
  await newDocument()
})

/** Whether `promise` has fulfilled or been rejected once everything that can happen has. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false
  promise.then(
    () => (done = true),
    () => (done = true)
  )
  await new Promise((resolve) => setTimeout(resolve, 20))
  return done
}

describe('loadFirstPage', () => {
  it('needs nothing for Home, the not-found page and Home’s own file', () => {
    for (const path of ['/', '//', '/index.html', '/nope', '/privacy/extra']) expect(pages.loadFirstPage(path)).toBeNull()
  })

  it.each(['/privacy', '/Privacy/', '/privacy/index.html'])('loads the page %s shows', async (path) => {
    expect(pages.loadedPage('/privacy')).toBeUndefined()
    await pages.loadFirstPage(path)
    expect(pages.loadedPage('/privacy')).toBeDefined()
    expect(pages.isStalled(path)).toBe(false)
  })

  it('fulfils when the chunk cannot be fetched, and leaves the page waiting for ever, with no second try', async () => {
    gates.set('/privacy', refuse)
    await expect(pages.loadFirstPage('/privacy')).resolves.toBeUndefined()
    expect(pages.isStalled('/privacy')).toBe(true)
    expect(pages.isStalled('/Privacy/')).toBe(true)
    expect(pages.isStalled('/terms')).toBe(false)
    expect(pages.isStalled('/nope')).toBe(false)
    expect(await settled(pages.visitPage('/privacy')!)).toBe(false)
    expect(loads('/privacy')).toBe(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('does not leave a page’s own file waiting: the redirect asks again', async () => {
    gates.set('/privacy', refuse)
    await pages.loadFirstPage('/privacy/index.html')
    expect(pages.isStalled('/privacy')).toBe(false)
  })
})

describe('visitPage', () => {
  it('loads a page once, however often React asks', async () => {
    const first = pages.visitPage('/terms')
    expect(pages.visitPage('/terms')).toBe(first)
    await first
    expect(pages.loadedPage('/terms')).toBeDefined()
    expect(pages.visitPage('/terms')).toBe(first)
    expect(loads('/terms')).toBe(1)
  })

  it('waits on nothing for the page the document opened at', async () => {
    await pages.loadFirstPage('/terms')
    expect(pages.visitPage('/terms')).toBeNull()
    expect(loads('/terms')).toBe(1)
  })

  it('loads the address in full when the chunk cannot be fetched, and keeps waiting meanwhile', async () => {
    at('/terms')
    gates.set('/terms', refuse)
    expect(await settled(pages.visitPage('/terms')!)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads nothing when the visitor has moved on, and asks again on the next visit', async () => {
    at('/privacy')
    gates.set('/terms', refuse)
    expect(await settled(pages.visitPage('/terms')!)).toBe(false)
    expect(reload).not.toHaveBeenCalled()

    gates.delete('/terms')
    await pages.visitPage('/terms')
    expect(pages.loadedPage('/terms')).toBeDefined()
    expect(loads('/terms')).toBe(2)
  })
})

describe('leavingStalled and pageShown', () => {
  it('waits on nothing when no page is stalled', () => {
    expect(pages.leavingStalled('/terms')).toBeNull()
    expect(loads('/terms')).toBe(0)
  })

  it('waits on the next page’s chunk alone, until another page has been shown', async () => {
    gates.set('/privacy', refuse)
    await pages.loadFirstPage('/privacy')
    for (const path of ['/privacy', '/', '/nope']) expect(pages.leavingStalled(path), path).toBeNull()

    const leaving = pages.leavingStalled('/terms')
    await leaving
    expect(pages.loadedPage('/terms')).toBeDefined()
    expect(pages.leavingStalled('/terms')).toBe(leaving)

    pages.pageShown('/privacy')
    expect(pages.isStalled('/privacy')).toBe(true)
    pages.pageShown('/terms')
    expect(pages.isStalled('/privacy')).toBe(false)
    expect(pages.leavingStalled('/docs')).toBeNull()

    // Back to it: a new visit, which asks for its chunk again.
    gates.delete('/privacy')
    await pages.visitPage('/privacy')
    expect(pages.loadedPage('/privacy')).toBeDefined()
  })
})

describe('the hub around them', () => {
  let root: Root | undefined
  let navigate: NavigateFunction
  let logged: ReturnType<typeof vi.spyOn>

  // React warns here when a render that waited does not wait on the same promise again once it has it.
  beforeEach(() => {
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    expect(logged.mock.calls).toEqual([])
    logged.mockRestore()
    act(() => root?.unmount())
    root = undefined
    document.body.innerHTML = ''
    document.head.innerHTML = ''
  })

  function Navigator() {
    const go = useNavigate()
    useEffect(() => {
      navigate = go
    }, [go])
    return null
  }

  /** Opens the page at `url` as the build wrote it, and hydrates it as `main.tsx` does; `refused`: its chunk is gone. */
  async function open(url: string, { refused = false } = {}) {
    const { render, loadAllPages } = await import('../entry-server')
    await loadAllPages()
    const container = document.createElement('div')
    container.innerHTML = render(url)
    document.body.appendChild(container)
    const served = container.querySelector('h1')

    await newDocument()
    at(url)
    if (refused) gates.set(url, refuse)
    await pages.loadFirstPage(url)
    const recoverable = vi.fn()
    await act(async () => {
      root = hydrateRoot(
        container,
        <StrictMode>
          <MemoryRouter initialEntries={[url]}>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
            <Navigator />
          </MemoryRouter>
        </StrictMode>,
        { onRecoverableError: recoverable }
      )
    })
    const h1 = () => container.querySelector('h1')
    return { container, served, recoverable, h1, title: () => h1()?.textContent }
  }

  /** Follows a link to `path`, or lets a held-back chunk arrive, and waits until React has nothing left to do. */
  const goTo = (path: string) =>
    act(async () => {
      at(path.split('#')[0])
      await navigate(path)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  const letIn = (release: () => void, path: string) =>
    act(async () => {
      release()
      await vi.waitFor(() => expect(pages.loadedPage(path)).toBeDefined())
    })

  it('keeps the page a link was on until the next is ready, then shows it with its own head', async () => {
    const { container, h1, served, title } = await open('/')
    const release = holdBack('/terms')
    await goTo('/terms')
    expect(loads('/terms')).toBe(1)
    expect(h1()).toBe(served)

    await letIn(release, '/terms')
    expect(title()).toBe('Terms of Service')
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(document.title).toBe(ROUTE_META['/terms'].title)
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(`${SITE_URL}/terms`)

    await goTo('/docs/captions')
    expect(document.title).toBe(ROUTE_META['/docs/captions'].title)
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(`${SITE_URL}/docs/captions`)
  })

  it('loads the next page in full when its chunk is gone, and keeps this one until then', async () => {
    const { h1, served } = await open('/')
    gates.set('/terms', refuse)
    await goTo('/terms')
    expect(reload).toHaveBeenCalledTimes(1)
    expect(h1()).toBe(served)
  })

  it('keeps the served page when its own chunk is gone, and still leaves it for another once that is ready', async () => {
    const { container, h1, recoverable, served, title } = await open('/docs/offline', { refused: true })
    const text = container.querySelector('main')!.textContent
    expect(text).toContain('How to run ESCAPECRAFT and ESCAPEARTIST on a machine or network')
    const kept = () => {
      expect(h1()).toBe(served)
      expect(container.querySelector('main')!.textContent).toBe(text)
    }
    kept()
    // A link within the page renders the layout again.
    await goTo('/docs/offline#the-shared-file-origin')
    kept()

    const release = holdBack('/terms')
    await goTo('/terms')
    expect(loads('/terms')).toBe(1)
    kept()
    await letIn(release, '/terms')
    expect(title()).toBe('Terms of Service')
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(recoverable).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()

    // Back to it: a new visit, whose chunk is still gone.
    await goTo('/docs/offline')
    expect(loads('/docs/offline')).toBe(2)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('leaves such a page for Home, which needs no chunk', async () => {
    const { container, title } = await open('/privacy', { refused: true })
    await goTo('/')
    expect(title()).toContain('How-to videos for networks')
    expect(container.querySelectorAll('h1')).toHaveLength(1)
  })
})
