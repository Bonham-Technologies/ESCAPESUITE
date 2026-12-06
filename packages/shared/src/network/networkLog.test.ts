import { describe, expect, it } from 'vitest'
import {
  blockedSummary,
  createNetworkLog,
  networkUrl,
  requestSummary,
  siteLine,
} from './networkLog'

// ESCSUITE-529: the counting behind the in-app network readout.

describe('networkUrl', () => {
  it.each([
    'https://escapesuite.tech/craft/',
    'http://localhost:5190/_vercel/insights/view',
    'wss://example.com/socket',
    'ws://localhost:1234/',
  ])('treats %s as a network address', (address) => {
    expect(networkUrl(address)).not.toBeNull()
  })

  it.each([
    // Never leave the machine: the bytes are in the address or in memory.
    'data:text/plain,hi',
    'blob:https://escapesuite.tech/0d6c1c1e-6c1f-4d0c-9a52-0b2e3c4d5e6f',
    'blob:null/0d6c1c1e',
    'about:blank',
    'file:///home/me/ESCAPECRAFT.html',
    // A CSP report's blockedURI can be a keyword rather than an address.
    'inline',
    'eval',
    'wasm-eval',
    '',
  ])('does not count %s', (address) => {
    expect(networkUrl(address)).toBeNull()
  })
})

describe('createNetworkLog', () => {
  it('starts at zero', () => {
    const report = createNetworkLog('escapesuite.tech').report()
    expect(report).toEqual({ supported: true, requests: 0, sites: [], blocked: 0, blockedSites: [] })
  })

  it('counts requests by host, this site first, and ignores data: and blob:', () => {
    const log = createNetworkLog('escapesuite.tech')
    expect(log.recordRequest('https://cdn.example/a.js')).toBe(true)
    expect(log.recordRequest('https://escapesuite.tech/craft/sw.js')).toBe(true)
    expect(log.recordRequest('https://cdn.example/b.js')).toBe(true)
    expect(log.recordRequest('https://escapesuite.tech/craft/manifest.webmanifest')).toBe(true)
    expect(log.recordRequest('https://escapesuite.tech/favicon.svg')).toBe(true)
    expect(log.recordRequest('data:image/svg+xml,<svg/>')).toBe(false)
    expect(log.recordRequest('blob:https://escapesuite.tech/1234')).toBe(false)

    const report = log.report()
    expect(report.requests).toBe(5)
    expect(report.sites).toEqual([
      { host: 'escapesuite.tech', thisSite: true, requests: 3, analytics: 0 },
      { host: 'cdn.example', thisSite: false, requests: 2, analytics: 0 },
    ])
  })

  it('orders other sites by count, then by name', () => {
    const log = createNetworkLog(null)
    log.recordRequest('https://b.example/')
    log.recordRequest('https://a.example/')
    log.recordRequest('https://c.example/1')
    log.recordRequest('https://c.example/2')
    expect(log.report().sites.map((site) => site.host)).toEqual(['c.example', 'a.example', 'b.example'])
  })

  it('keeps the port in the host, so another port is another site', () => {
    const log = createNetworkLog('localhost:5190')
    log.recordRequest('http://localhost:5190/craft/')
    log.recordRequest('http://localhost:5191/')
    expect(log.report().sites).toEqual([
      { host: 'localhost:5190', thisSite: true, requests: 1, analytics: 0 },
      { host: 'localhost:5191', thisSite: false, requests: 1, analytics: 0 },
    ])
  })

  it('names the hosted analytics requests instead of hiding them', () => {
    const log = createNetworkLog('escapesuite.tech')
    log.recordRequest('https://escapesuite.tech/_vercel/insights/script.js')
    log.recordRequest('https://escapesuite.tech/_vercel/insights/view')
    log.recordRequest('https://escapesuite.tech/craft/sw.js')
    // The development-mode debug script `@vercel/analytics` loads.
    log.recordRequest('https://va.vercel-scripts.com/v1/script.debug.js')
    // The same path on another host is not this site's analytics.
    log.recordRequest('https://other.example/_vercel/insights/view')

    const report = log.report()
    expect(report.requests).toBe(5)
    expect(report.sites).toEqual([
      { host: 'escapesuite.tech', thisSite: true, requests: 3, analytics: 2 },
      { host: 'other.example', thisSite: false, requests: 1, analytics: 0 },
      { host: 'va.vercel-scripts.com', thisSite: false, requests: 1, analytics: 1 },
    ])
  })

  it('counts blocked attempts by host, and only network addresses', () => {
    const log = createNetworkLog('escapesuite.tech')
    expect(log.recordBlocked('https://example.com/collect')).toBe(true)
    expect(log.recordBlocked('wss://example.com/socket')).toBe(true)
    expect(log.recordBlocked('https://tracker.example')).toBe(true)
    // An inline script or eval refused by the policy is not a network attempt.
    expect(log.recordBlocked('inline')).toBe(false)
    expect(log.recordBlocked('eval')).toBe(false)
    expect(log.recordBlocked('data:text/plain,hi')).toBe(false)

    const report = log.report()
    expect(report.blocked).toBe(3)
    expect(report.blockedSites).toEqual([
      { host: 'example.com', attempts: 2 },
      { host: 'tracker.example', attempts: 1 },
    ])
    // A blocked attempt never became a request.
    expect(report.requests).toBe(0)
  })

  describe('a load the policy refused (Chromium still lists it as a resource entry)', () => {
    // Chromium gives a CSP-refused <img>, <script src> or <link rel=stylesheet>
    // a Resource Timing entry, though nothing left the machine. The page's
    // policy is fixed, so every entry for an address on another site that the
    // policy refused is a refused load. (`networkWatch.test.ts` pins that the
    // entry's duration plays no part.)
    const REFUSED = 'https://tracker.example/pixel.png?id=1'

    it('counts an entry for a refused address on another site as a blocked attempt, whichever source arrives first', () => {
      const entryFirst = createNetworkLog('escapesuite.tech')
      entryFirst.recordRequest('https://escapesuite.tech/craft/app.js')
      entryFirst.recordRequest(`${REFUSED}#frag`)
      expect(entryFirst.report().requests).toBe(2)
      expect(entryFirst.recordBlocked(REFUSED)).toBe(true)

      const violationFirst = createNetworkLog('escapesuite.tech')
      violationFirst.recordRequest('https://escapesuite.tech/craft/app.js')
      violationFirst.recordBlocked(REFUSED)
      violationFirst.recordRequest(`${REFUSED}#frag`)

      for (const log of [entryFirst, violationFirst]) {
        const report = log.report()
        expect(report.requests).toBe(1)
        expect(report.sites).toEqual([{ host: 'escapesuite.tech', thisSite: true, requests: 1, analytics: 0 }])
        expect(report.blocked).toBe(1)
        expect(report.blockedSites).toEqual([{ host: 'tracker.example', attempts: 1 }])
      }
    })

    it('takes back every entry of a refused address, but counts attempts by violation (a stylesheet in <head> leaves two entries for one)', () => {
      const log = createNetworkLog('escapesuite.tech')
      log.recordRequest('https://fonts.example/a.css')
      log.recordRequest('https://fonts.example/a.css')
      log.recordBlocked('https://fonts.example/a.css', 'event')
      log.recordBlocked('https://fonts.example/a.css', 'report')
      expect(log.report()).toMatchObject({ requests: 0, sites: [], blocked: 1 })
    })

    it('counts a repeated refused load once per violation event, though the browser sends one report for them all', () => {
      const log = createNetworkLog('escapesuite.tech')
      for (let i = 0; i < 3; i++) {
        log.recordRequest(REFUSED)
        log.recordBlocked(REFUSED, 'event')
      }
      log.recordBlocked(REFUSED, 'report')
      expect(log.report()).toMatchObject({ requests: 0, sites: [], blocked: 3 })
    })

    it('from a page with no origin of its own (the offline file), every refused address is another site’s', () => {
      const log = createNetworkLog(null)
      log.recordRequest('https://example.invalid/pixel.png')
      log.recordBlocked('https://example.invalid/pixel.png')
      expect(log.report()).toMatchObject({ requests: 0, sites: [], blocked: 1 })
    })

    it('keeps an entry on this site as a request: a redirect the policy refused partway is reported under it', () => {
      // Chromium reports a refused redirect under the address first asked for,
      // on this site, and that first request did reach this site.
      const log = createNetworkLog('escapesuite.tech')
      log.recordRequest('https://escapesuite.tech/go')
      log.recordBlocked('https://escapesuite.tech/go')
      expect(log.report()).toMatchObject({
        requests: 1,
        sites: [{ host: 'escapesuite.tech', thisSite: true, requests: 1, analytics: 0 }],
        blocked: 1,
        blockedSites: [{ host: 'escapesuite.tech', attempts: 1 }],
      })
    })

    it('matches the whole address only: a report naming just the origin hides no request', () => {
      const log = createNetworkLog('escapesuite.tech')
      log.recordRequest('https://tracker.example/pixel.png')
      log.recordBlocked('https://tracker.example')
      expect(log.report()).toMatchObject({ requests: 1, blocked: 1 })
      expect(log.report().sites.map((site) => site.host)).toEqual(['tracker.example'])
    })

    it('matches the address without user name or password, as a report names it', () => {
      const log = createNetworkLog('escapesuite.tech')
      log.recordRequest('https://user:secret@tracker.example/pixel.png#x')
      log.recordBlocked('https://tracker.example/pixel.png')
      expect(log.report()).toMatchObject({ requests: 0, blocked: 1 })
    })

    it('publishes a new report when a late violation takes an entry back', () => {
      const log = createNetworkLog('escapesuite.tech')
      log.recordRequest(REFUSED)
      const before = log.report()
      log.recordBlocked(REFUSED)
      expect(log.report()).not.toBe(before)
      expect(log.report().requests).toBe(0)
    })
  })

  describe('one violation, two reports of it', () => {
    // The page hears a violation twice where it can: as a `securitypolicyviolation`
    // event (from the watch's start) and as a Reporting API report (buffered back
    // to page load). Per address, the larger count is the number of attempts.
    const URL_A = 'https://example.com/collect'

    it('counts an attempt reported both ways once', () => {
      const log = createNetworkLog('escapesuite.tech')
      log.recordBlocked(URL_A, 'report')
      log.recordBlocked(URL_A, 'event')
      expect(log.report().blocked).toBe(1)
    })

    it('counts the attempts only the buffered reports saw, from before the watch started', () => {
      const log = createNetworkLog('escapesuite.tech')
      log.recordBlocked(URL_A, 'report')
      log.recordBlocked(URL_A, 'report')
      log.recordBlocked(URL_A, 'event')
      log.recordBlocked('https://other.example/x', 'report')
      expect(log.report().blocked).toBe(3)
      expect(log.report().blockedSites).toEqual([
        { host: 'example.com', attempts: 2 },
        { host: 'other.example', attempts: 1 },
      ])
    })

    it('counts the events alone where the browser sends no reports', () => {
      const log = createNetworkLog('escapesuite.tech')
      log.recordBlocked(URL_A, 'event')
      log.recordBlocked(URL_A, 'event')
      expect(log.report().blocked).toBe(2)
    })

    it('counts an address once whether or not a fragment came with it', () => {
      const log = createNetworkLog('escapesuite.tech')
      log.recordBlocked(`${URL_A}#a`, 'report')
      log.recordBlocked(URL_A, 'event')
      expect(log.report().blocked).toBe(1)
    })
  })

  it('returns the same report object until something changes', () => {
    const log = createNetworkLog('escapesuite.tech')
    const first = log.report()
    expect(log.report()).toBe(first)
    log.recordRequest('data:,x')
    expect(log.report()).toBe(first)
    log.recordRequest('https://escapesuite.tech/a')
    expect(log.report()).not.toBe(first)
  })

  it('reports when the browser cannot list the page’s requests', () => {
    const log = createNetworkLog('escapesuite.tech')
    log.markUnsupported()
    expect(log.report().supported).toBe(false)
  })
})

describe('requestSummary', () => {
  const report = (sites: Array<[string, boolean, number]>, supported = true) => ({
    supported,
    requests: sites.reduce((sum, [, , n]) => sum + n, 0),
    sites: sites.map(([host, thisSite, requests]) => ({ host, thisSite, requests, analytics: 0 })),
    blocked: 0,
    blockedSites: [],
  })

  it('says 0 when nothing was requested', () => {
    expect(requestSummary(report([]))).toBe('This session: 0 requests')
  })

  it('says when every request went to this site', () => {
    expect(requestSummary(report([['escapesuite.tech', true, 1]]))).toBe('This session: 1 request, all to this site')
    expect(requestSummary(report([['escapesuite.tech', true, 4]]))).toBe('This session: 4 requests, all to this site')
  })

  it('counts the sites when any request went elsewhere', () => {
    expect(
      requestSummary(report([['escapesuite.tech', true, 4], ['cdn.example', false, 1]]))
    ).toBe('This session: 5 requests to 2 sites')
    expect(requestSummary(report([['cdn.example', false, 1]]))).toBe('This session: 1 request to 1 site')
  })

  it('says so when the browser cannot list the requests', () => {
    expect(requestSummary(report([], false))).toBe('This session: your browser does not let the page count its requests')
  })
})

describe('siteLine', () => {
  it('names this site and the analytics share', () => {
    expect(siteLine({ host: 'escapesuite.tech', thisSite: true, requests: 3, analytics: 2 })).toBe(
      'escapesuite.tech (this site): 3 requests, 2 of them Vercel Web Analytics'
    )
    expect(siteLine({ host: 'escapesuite.tech', thisSite: true, requests: 1, analytics: 1 })).toBe(
      'escapesuite.tech (this site): 1 request, 1 of them Vercel Web Analytics'
    )
    expect(siteLine({ host: 'cdn.example', thisSite: false, requests: 1, analytics: 0 })).toBe('cdn.example: 1 request')
  })
})

describe('blockedSummary', () => {
  it('counts blocked attempts and names their hosts', () => {
    const base = { supported: true, requests: 0, sites: [] }
    expect(blockedSummary({ ...base, blocked: 0, blockedSites: [] })).toBe('Blocked attempts: 0')
    expect(
      blockedSummary({
        ...base,
        blocked: 3,
        blockedSites: [
          { host: 'example.com', attempts: 2 },
          { host: 'tracker.example', attempts: 1 },
        ],
      })
    ).toBe('Blocked attempts: 3 (example.com, tracker.example)')
  })
})
