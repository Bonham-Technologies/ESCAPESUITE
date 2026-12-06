import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getNetworkReport,
  resetNetworkWatch,
  startNetworkWatch,
  subscribeNetworkReport,
  type NetworkWatchHost,
} from './networkWatch'

// ESCSUITE-529: the browser glue behind the readout, with a fake window.

type ObserverCallback = (list: { getEntries(): Array<{ name: string; duration: number }> }) => void
type FakeReport = { type: string; body: Partial<CSPViolationReportBody> }
type ReportingCallback = (reports: FakeReport[]) => void

function fakeHost(
  options: { protocol?: string; host?: string; observer?: 'yes' | 'no-resource' | 'missing'; reporting?: boolean } = {}
) {
  const { protocol = 'https:', host = 'escapesuite.tech', observer = 'yes', reporting = true } = options
  const observers: Array<{ callback: ObserverCallback; options: unknown }> = []
  const reportingObservers: Array<{ callback: ReportingCallback; options: unknown; observing: boolean }> = []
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

  class FakeReportingObserver {
    private record: { callback: ReportingCallback; options: unknown; observing: boolean }
    constructor(callback: ReportingCallback, reportingOptions: unknown) {
      this.record = { callback, options: reportingOptions, observing: false }
      reportingObservers.push(this.record)
    }
    observe() {
      this.record.observing = true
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
    ReportingObserver: reporting ? FakeReportingObserver : undefined,
  } as unknown as NetworkWatchHost

  return {
    win,
    observers,
    reportingObservers,
    capture: () => capture,
    /** Resource entries, by address; each took 25 ms unless given as `[address, duration]`. */
    deliver: (...entries: Array<string | [string, number]>) =>
      observers[0].callback({
        getEntries: () =>
          entries.map((entry) => (typeof entry === 'string' ? { name: entry, duration: 25 } : { name: entry[0], duration: entry[1] })),
      }),
    violate: (event: Partial<SecurityPolicyViolationEvent>) => violationListener!(event),
    report: (...bodies: Array<Partial<CSPViolationReportBody>>) =>
      reportingObservers[0].callback(bodies.map((body) => ({ type: 'csp-violation', body }))),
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

  // Chromium lists a refused <img>, <script src> or <link rel=stylesheet> as a
  // resource entry, usually of zero duration but not always (0.1 to 0.5 ms are
  // seen), so the entry's duration must decide nothing.
  it.each([0, 0.1, 0.5, 30])(
    'counts an entry of %s ms for a refused address on another site as a blocked attempt, in either order',
    (duration) => {
      const fake = fakeHost()
      startNetworkWatch(fake.win)
      const listener = vi.fn()
      subscribeNetworkReport(listener)

      fake.deliver('https://escapesuite.tech/craft/app.js', ['https://tracker.example/a.png#x', duration])
      fake.violate({ blockedURI: 'https://tracker.example/a.png', disposition: 'enforce' })
      fake.violate({ blockedURI: 'https://tracker.example/b.js', disposition: 'enforce' })
      fake.deliver(['https://tracker.example/b.js', duration])

      expect(listener).toHaveBeenCalledTimes(4)
      expect(getNetworkReport()).toMatchObject({
        requests: 1,
        sites: [{ host: 'escapesuite.tech', thisSite: true, requests: 1, analytics: 0 }],
        blocked: 2,
        blockedSites: [{ host: 'tracker.example', attempts: 2 }],
      })
    }
  )

  it.each([0, 0.3, 4.7])(
    'keeps an entry of %s ms on this site a request: a redirect refused partway is reported under it',
    (duration) => {
      const fake = fakeHost()
      startNetworkWatch(fake.win)
      fake.deliver(['https://escapesuite.tech/go', duration])
      fake.violate({ blockedURI: 'https://escapesuite.tech/go', disposition: 'enforce' })
      expect(getNetworkReport()).toMatchObject({
        requests: 1,
        sites: [{ host: 'escapesuite.tech', thisSite: true, requests: 1, analytics: 0 }],
        blocked: 1,
        blockedSites: [{ host: 'escapesuite.tech', attempts: 1 }],
      })
    }
  )

  it('also reads the Reporting API, buffered, so attempts refused before it started count', () => {
    const fake = fakeHost()
    startNetworkWatch(fake.win)
    expect(fake.reportingObservers).toEqual([
      { callback: expect.any(Function), options: { types: ['csp-violation'], buffered: true }, observing: true },
    ])
    const listener = vi.fn()
    subscribeNetworkReport(listener)

    // A stylesheet in <head>, refused while the page was still loading: two entries, one report, no event.
    fake.deliver(['https://fonts.example/a.css', 0], ['https://fonts.example/a.css', 0.2])
    fake.report(
      { blockedURL: 'https://fonts.example/a.css', disposition: 'enforce' },
      { blockedURL: 'https://fonts.example/b.css', disposition: 'report' },
      { blockedURL: 'inline', disposition: 'enforce' }
    )
    expect(listener).toHaveBeenCalledTimes(2)
    expect(getNetworkReport()).toMatchObject({ requests: 0, blocked: 1, blockedSites: [{ host: 'fonts.example', attempts: 1 }] })

    // A report with nothing to count publishes nothing.
    fake.reportingObservers[0].callback([
      { type: 'csp-violation', body: null as unknown as Partial<CSPViolationReportBody> },
      { type: 'csp-violation', body: { blockedURL: null, disposition: 'enforce' } },
      { type: 'csp-violation', body: { blockedURL: 'https://fonts.example/c.css', disposition: 'report' } },
    ])
    expect(listener).toHaveBeenCalledTimes(2)

    // A later attempt reaches the page both ways and counts once.
    fake.violate({ blockedURI: 'https://example.com/collect', disposition: 'enforce' })
    fake.report({ blockedURL: 'https://example.com/collect', disposition: 'enforce' })
    expect(getNetworkReport().blocked).toBe(2)
  })

  it('counts violation events alone where the browser has no Reporting API', () => {
    const fake = fakeHost({ reporting: false })
    startNetworkWatch(fake.win)
    expect(fake.reportingObservers).toHaveLength(0)
    fake.violate({ blockedURI: 'https://example.com/collect', disposition: 'enforce' })
    expect(getNetworkReport().blocked).toBe(1)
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
