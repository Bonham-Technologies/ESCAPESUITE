import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getNetworkReport,
  resetNetworkWatch,
  startNetworkWatch,
  subscribeNetworkReport,
  type NetworkWatchHost,
} from './networkWatch'

// ESCSUITE-529: the browser glue behind the readout, with a fake window.

type ObserverCallback = (list: { getEntries(): Array<{ name: string }> }) => void

function fakeHost(options: { protocol?: string; host?: string; observer?: 'yes' | 'no-resource' | 'missing' } = {}) {
  const { protocol = 'https:', host = 'escapesuite.tech', observer = 'yes' } = options
  const observers: Array<{ callback: ObserverCallback; options: unknown }> = []
  let violationListener: ((event: Partial<SecurityPolicyViolationEvent>) => void) | null = null
  let capture: unknown

  class FakeObserver {
    static supportedEntryTypes = observer === 'no-resource' ? ['navigation'] : ['navigation', 'resource']
    private callback: ObserverCallback
    constructor(callback: ObserverCallback) {
      this.callback = callback
    }
    observe(observeOptions: unknown) {
      observers.push({ callback: this.callback, options: observeOptions })
    }
  }

  const win = {
    location: { protocol, host },
    document: {
      addEventListener: (type: string, listener: (event: Partial<SecurityPolicyViolationEvent>) => void, useCapture?: unknown) => {
        expect(type).toBe('securitypolicyviolation')
        violationListener = listener
        capture = useCapture
      },
    },
    PerformanceObserver: observer === 'missing' ? undefined : FakeObserver,
  } as unknown as NetworkWatchHost

  return {
    win,
    observers,
    capture: () => capture,
    deliver: (...names: string[]) => observers[0].callback({ getEntries: () => names.map((name) => ({ name })) }),
    violate: (event: Partial<SecurityPolicyViolationEvent>) => violationListener!(event),
  }
}

afterEach(() => {
  resetNetworkWatch()
})

describe('startNetworkWatch', () => {
  it('reads resource entries from page load on, buffered, and violations in the capture phase', () => {
    const fake = fakeHost()
    startNetworkWatch(fake.win)
    expect(fake.observers).toEqual([{ callback: expect.any(Function), options: { type: 'resource', buffered: true } }])
    expect(fake.capture()).toBe(true)
  })

  it('counts requests and publishes each change to subscribers', () => {
    const fake = fakeHost()
    startNetworkWatch(fake.win)
    const listener = vi.fn()
    const unsubscribe = subscribeNetworkReport(listener)

    fake.deliver('https://escapesuite.tech/_vercel/insights/script.js', 'data:image/png;base64,AA==')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(getNetworkReport().requests).toBe(1)
    expect(getNetworkReport().sites[0]).toEqual({ host: 'escapesuite.tech', thisSite: true, requests: 1, analytics: 1 })

    // Nothing that counts: no publish.
    fake.deliver('blob:https://escapesuite.tech/1')
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    fake.deliver('https://escapesuite.tech/a')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(getNetworkReport().requests).toBe(2)
  })

  it('counts enforced violations of network addresses, not report-only ones or inline scripts', () => {
    const fake = fakeHost()
    startNetworkWatch(fake.win)
    const listener = vi.fn()
    subscribeNetworkReport(listener)

    fake.violate({ blockedURI: 'https://example.com/collect', disposition: 'enforce' })
    fake.violate({ blockedURI: 'https://example.com/collect', disposition: 'report' })
    fake.violate({ blockedURI: 'inline', disposition: 'enforce' })

    expect(listener).toHaveBeenCalledTimes(1)
    expect(getNetworkReport().blocked).toBe(1)
    expect(getNetworkReport().blockedSites).toEqual([{ host: 'example.com', attempts: 1 }])
  })

  it('starts once, however many times it is called', () => {
    const fake = fakeHost()
    startNetworkWatch(fake.win)
    startNetworkWatch(fake.win)
    expect(fake.observers).toHaveLength(1)
  })

  it('has no site of its own when opened from disk', () => {
    const fake = fakeHost({ protocol: 'file:', host: '' })
    startNetworkWatch(fake.win)
    fake.deliver('https://escapesuite.tech/a')
    expect(getNetworkReport().sites[0].thisSite).toBe(false)
  })

  it.each(['no-resource', 'missing'] as const)(
    'says the browser cannot list requests when the observer is %s, and still counts blocked attempts',
    (observer) => {
      const fake = fakeHost({ observer })
      startNetworkWatch(fake.win)
      expect(getNetworkReport().supported).toBe(false)
      fake.violate({ blockedURI: 'https://example.com/', disposition: 'enforce' })
      expect(getNetworkReport().blocked).toBe(1)
    }
  )

  it('defaults to the real window', () => {
    startNetworkWatch()
    // jsdom has no Resource Timing; the report still answers.
    expect(getNetworkReport().requests).toBe(0)
  })
})

describe('getNetworkReport before the watch starts', () => {
  it('answers an empty report', () => {
    expect(getNetworkReport()).toEqual({ supported: true, requests: 0, sites: [], blocked: 0, blockedSites: [] })
  })
})
