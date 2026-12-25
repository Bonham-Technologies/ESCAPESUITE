// ESCSUITE-219: main.tsx mounts the shared ErrorBoundary inside <BrowserRouter>
// and around <App />. App is mocked to a component that always throws; the
// element tree main.tsx hands `createRoot().render` is rendered for real, so
// the boundary under test is the real one, not a mock.
//
// ESCSUITE-555: the build pre-renders each page into #root, so main.tsx
// hydrates that markup instead of rendering afresh, but only when it was
// rendered for the path the page is at (`shouldHydrate`); the dev server's
// empty #root still gets `createRoot`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

const renderSpy = vi.fn<(tree: ReactNode) => void>()
const createRootSpy = vi.fn((_container: Element) => ({ render: renderSpy }))
const hydrateRootSpy = vi.fn<(container: Element, tree: ReactNode) => void>()
vi.mock('react-dom/client', () => ({
  createRoot: (container: Element) => createRootSpy(container),
  hydrateRoot: (container: Element, tree: ReactNode) => hydrateRootSpy(container, tree),
}))

function Boom(): never {
  throw new Error('kaboom')
}
vi.mock('./App', () => ({ default: Boom }))
vi.mock('./index.css', () => ({}))

// ESCSUITE-673: the page's own chunk, which main.tsx waits for. The rest of
// `lib/pages` is real.
const firstPage = vi.hoisted(() => ({ load: null as Promise<void> | null, asked: [] as string[], stalled: false }))
vi.mock('./lib/pages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/pages')>()),
  loadFirstPage: (pathname: string) => {
    firstPage.asked.push(pathname)
    return firstPage.load
  },
  isStalled: () => firstPage.stalled,
}))

beforeEach(() => {
  vi.resetModules()
  renderSpy.mockClear()
  createRootSpy.mockClear()
  hydrateRootSpy.mockClear()
  firstPage.load = null
  firstPage.asked = []
  firstPage.stalled = false
  document.body.innerHTML = '<div id="root"></div>'
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('main', () => {
  it('shows the shared error panel with a Reload button when a page throws, instead of a blank page', async () => {
    await import('./main')
    expect(renderSpy).toHaveBeenCalledTimes(1)

    render(<>{renderSpy.mock.calls[0][0]}</>)

    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.getByRole('button', { name: /reload/i })).toBeTruthy()
  })

  it('renders an empty #root afresh, as the dev server serves it', async () => {
    await import('./main')
    expect(createRootSpy).toHaveBeenCalledWith(document.getElementById('root'))
    expect(hydrateRootSpy).not.toHaveBeenCalled()
  })

  it('hydrates the page the build pre-rendered for this path, with the same tree', async () => {
    // The test setup puts the page at `/`.
    document.body.innerHTML = '<div id="root" data-prerendered="/"><main id="main"></main></div>'
    await import('./main')

    expect(createRootSpy).not.toHaveBeenCalled()
    expect(hydrateRootSpy).toHaveBeenCalledTimes(1)
    const [container, tree] = hydrateRootSpy.mock.calls[0]
    expect(container).toBe(document.getElementById('root'))

    document.body.innerHTML = ''
    render(<>{tree}</>)
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('renders afresh when the build pre-rendered another page there', async () => {
    document.body.innerHTML = '<div id="root" data-prerendered="not-found"><main id="main"></main></div>'
    await import('./main')
    expect(createRootSpy).toHaveBeenCalledTimes(1)
    expect(hydrateRootSpy).not.toHaveBeenCalled()
  })

  // ESCSUITE-673: the page at this address may be a chunk of its own. Until it
  // is here, the served markup is left alone.
  it('waits for the page’s own chunk before it hydrates', async () => {
    let arrive!: () => void
    firstPage.load = new Promise((resolve) => (arrive = resolve))
    document.body.innerHTML = '<div id="root" data-prerendered="/"><main id="main"></main></div>'
    await import('./main')
    expect(firstPage.asked).toEqual(['/'])
    expect(hydrateRootSpy).not.toHaveBeenCalled()
    expect(createRootSpy).not.toHaveBeenCalled()

    arrive()
    await vi.waitFor(() => expect(hydrateRootSpy).toHaveBeenCalledTimes(1))
    expect(createRootSpy).not.toHaveBeenCalled()
  })

  it('leaves what was served when the page’s chunk is gone and another page was served there', async () => {
    firstPage.load = Promise.resolve()
    firstPage.stalled = true
    document.body.innerHTML = '<div id="root" data-prerendered="not-found"><main id="main"></main></div>'
    await import('./main')
    await firstPage.load
    expect(createRootSpy).not.toHaveBeenCalled()
    expect(hydrateRootSpy).not.toHaveBeenCalled()
  })

  it('still hydrates the page’s own markup when its chunk is gone', async () => {
    firstPage.load = Promise.resolve()
    firstPage.stalled = true
    document.body.innerHTML = '<div id="root" data-prerendered="/"><main id="main"></main></div>'
    await import('./main')
    await vi.waitFor(() => expect(hydrateRootSpy).toHaveBeenCalledTimes(1))
    expect(createRootSpy).not.toHaveBeenCalled()
  })
})
