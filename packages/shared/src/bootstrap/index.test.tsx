import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from '@testing-library/react'
import type { BeforeSend } from '@vercel/analytics/react'

// Collaborators are mocked (never the module under test). react-dom/client
// keeps its real implementation so bootstrapApp's render actually lands in
// the DOM and can be asserted on; createRoot is wrapped in a spy so calls
// can be inspected too. @vercel/analytics/react is replaced with a marker
// component so its presence/absence can be asserted without a network call.
vi.mock('react-dom/client', async () => {
  const actual = await vi.importActual<typeof import('react-dom/client')>('react-dom/client')
  return {
    ...actual,
    createRoot: vi.fn(actual.createRoot),
  }
})

// The props each render handed it, so the beforeSend it was given can be
// exercised (ESCSUITE-406).
const analyticsProps = vi.hoisted(() => [] as Array<{ beforeSend?: unknown }>)

vi.mock('@vercel/analytics/react', () => ({
  Analytics: (props: { beforeSend?: unknown }) => {
    analyticsProps.push(props)
    return <div data-testid="vercel-analytics-marker" />
  },
}))

describe('bootstrapApp', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.unstubAllEnvs()
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  // ESCSUITE-529: CSP violation events are not buffered, so the network
  // readout's watch starts at boot, before the app renders anything (the
  // Reporting API's buffered reports cover the time before, where it has them).
  it('starts the network watch before rendering', async () => {
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)
    const network = await import('../network/networkWatch')
    const start = vi.spyOn(network, 'startNetworkWatch')
    const { createRoot } = await import('react-dom/client')
    const { bootstrapApp } = await import('./index')

    act(() => bootstrapApp({ App: () => <div>App</div> }))

    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(createRoot).mock.invocationCallOrder[0])
  })

  it('throws when the default #root element is missing', async () => {
    const { bootstrapApp } = await import('./index')
    const App = () => <div>App</div>

    expect(() => bootstrapApp({ App })).toThrow('Root element #root not found')
  })

  it('throws with the custom rootId named in the message', async () => {
    const { bootstrapApp } = await import('./index')
    const App = () => <div>App</div>

    expect(() => bootstrapApp({ rootId: 'app-root', App })).toThrow('Root element #app-root not found')
  })

  it('renders the App into the default #root element', async () => {
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)

    const { bootstrapApp } = await import('./index')
    const { createRoot } = await import('react-dom/client')
    const App = () => <div data-testid="my-app">Hello</div>

    act(() => {
      bootstrapApp({ App })
    })

    expect(createRoot).toHaveBeenCalledWith(root)
    expect(root.querySelector('[data-testid="my-app"]')).not.toBeNull()
  })

  it('renders into a custom rootId element', async () => {
    const customRoot = document.createElement('div')
    customRoot.id = 'app-root'
    document.body.appendChild(customRoot)

    const { bootstrapApp } = await import('./index')
    const App = () => <div data-testid="my-app">Hello</div>

    act(() => {
      bootstrapApp({ rootId: 'app-root', App })
    })

    expect(customRoot.querySelector('[data-testid="my-app"]')).not.toBeNull()
  })

  it('mounts Analytics in SaaS mode (default build mode)', async () => {
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)

    const { bootstrapApp } = await import('./index')
    const App = () => <div data-testid="my-app">Hello</div>

    act(() => {
      bootstrapApp({ App })
    })

    expect(root.querySelector('[data-testid="vercel-analytics-marker"]')).not.toBeNull()
  })

  // ESCSUITE-406: an integration host's query must not reach Vercel.
  it('mounts Analytics with the shared beforeSend, which keeps only the path', async () => {
    analyticsProps.length = 0
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)

    const { bootstrapApp } = await import('./index')
    const { analyticsBeforeSend } = await import('../analytics/beforeSend')
    const App = () => <div data-testid="my-app">Hello</div>

    act(() => {
      bootstrapApp({ App })
    })

    const { beforeSend } = analyticsProps[analyticsProps.length - 1]
    expect(beforeSend).toBe(analyticsBeforeSend)
    expect(
      (beforeSend as BeforeSend)({
        type: 'pageview',
        url: 'https://escapesuite.tech/artist/?video=https%3A%2F%2Fh.example%2Fv.mp4&title=secret&project=eyJ9',
      })
    ).toEqual({ type: 'pageview', url: 'https://escapesuite.tech/artist/' })
  })

  it('does not mount Analytics in standalone build mode', async () => {
    vi.stubEnv('VITE_BUILD_MODE', 'standalone')
    vi.resetModules()

    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)

    const { bootstrapApp } = await import('./index')
    const App = () => <div data-testid="my-app">Hello</div>

    act(() => {
      bootstrapApp({ App })
    })

    expect(root.querySelector('[data-testid="my-app"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="vercel-analytics-marker"]')).toBeNull()
  })

  it('does not mount Analytics when VITE_ANALYTICS=off (ESCSUITE-608)', async () => {
    vi.stubEnv('VITE_ANALYTICS', 'off')
    vi.resetModules()

    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)

    const { bootstrapApp } = await import('./index')
    const App = () => <div data-testid="my-app">Hello</div>

    act(() => {
      bootstrapApp({ App })
    })

    expect(root.querySelector('[data-testid="my-app"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="vercel-analytics-marker"]')).toBeNull()
  })

  // ESCSUITE-212: App is wrapped in the shared ErrorBoundary, not rendered bare.
  describe('the ErrorBoundary wrapped around App', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it('shows the shared fallback panel and calls onError when App throws', async () => {
      const root = document.createElement('div')
      root.id = 'root'
      document.body.appendChild(root)

      const { bootstrapApp } = await import('./index')
      const onError = vi.fn()
      const Boom = () => {
        throw new Error('boom')
      }

      act(() => {
        bootstrapApp({ App: Boom, onError })
      })

      expect(root.querySelector('[role="alert"]')).not.toBeNull()
      expect(onError).toHaveBeenCalledTimes(1)
    })

    it('still shows the fallback panel when no onError is given', async () => {
      const root = document.createElement('div')
      root.id = 'root'
      document.body.appendChild(root)

      const { bootstrapApp } = await import('./index')
      const Boom = () => {
        throw new Error('boom')
      }

      expect(() => {
        act(() => {
          bootstrapApp({ App: Boom })
        })
      }).not.toThrow()

      expect(root.querySelector('[role="alert"]')).not.toBeNull()
    })
  })
})
