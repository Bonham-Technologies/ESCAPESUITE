/**
 * The counting behind the in-app network readout (ESCSUITE-529): which
 * addresses are network requests, which host each went to, and the words the
 * readout shows. Pure, so it is tested without a browser; `networkWatch.ts`
 * feeds it from the page's Resource Timing entries and its
 * Content-Security-Policy violation reports.
 *
 * The two sources overlap. Chromium lists a load the policy refused (an
 * `<img>`, `<script src>` or `<link rel=stylesheet>`, not a `fetch()`) as a
 * resource entry, though nothing left the machine, and the entry and the
 * violation reach the page in either order. The entry's duration is usually 0
 * but not always (0.1 to 0.5 ms are seen), so it decides nothing. Instead: no
 * directive of the shipped policies (`scripts/hosted-csp.mjs`,
 * `scripts/offline-csp.mjs`) admits another site's host, so every load from
 * another site is refused, and an entry for an address on another site that a
 * violation named is never a request. If a policy ever admits another site's
 * host, revisit this rule. The log keeps what each source
 * said and settles it when the report is read. The match is on the whole
 * address (fragment, user name and password aside), so a violation that names
 * less, such as only an origin, takes back no request.
 *
 * An address on this site stays a request even when a violation names it.
 * Chromium reports a redirect the policy refused under the address first asked
 * for, and that first request did reach this site; the blocked attempt is then
 * named after this site's host, since the browser does not tell the page where
 * the redirect pointed. (The hosted policy allows this site for everything but
 * frames, so this site's own addresses are otherwise not refused.)
 *
 * Blocked attempts are counted from the violations alone, never from entries:
 * Chromium can list one refused load twice (a stylesheet in `<head>`) but
 * reports it once. It sends a
 * `securitypolicyviolation` event for every refused load, repeats included,
 * yet only one Reporting API report for repeats of the same address; so where
 * only the buffered reports saw them (before the watch started), repeated
 * refusals of one address count once.
 */

/** The URL schemes that reach the network. */
const NETWORK_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:', 'ws:', 'wss:'])

/**
 * Where `@vercel/analytics` sends page views and events on a deployment, and
 * loads its script from: the site's own `/_vercel/insights/`
 * (docs/reference/vercel-analytics.md).
 */
const ANALYTICS_PATH = '/_vercel/insights/'

/** The host of the debug script `@vercel/analytics` loads in development mode. */
const ANALYTICS_HOSTS: readonly string[] = ['va.vercel-scripts.com']

/**
 * `address` as a URL when it reaches the network, else null.
 *
 * `data:` and `blob:` addresses carry their bytes in the address or point at
 * memory in this tab, so they never leave the machine and are not counted.
 * Neither are `about:` and `file:`, nor a CSP report's keywords (`inline`,
 * `eval`), which are not addresses at all. No base URL: a keyword must not be
 * read as a path on this site.
 */
export function networkUrl(address: string): URL | null {
  try {
    const url = new URL(address)
    return NETWORK_PROTOCOLS.has(url.protocol) ? url : null
  } catch {
    return null
  }
}

/** One host the page has sent requests to. */
export interface SiteRequests {
  /** Host name, with the port when it is not the scheme's default. */
  host: string
  /** The host the page itself was served from. */
  thisSite: boolean
  requests: number
  /** How many of `requests` were Vercel Web Analytics. */
  analytics: number
}

/** One host the Content-Security-Policy refused the page. */
export interface SiteBlocked {
  host: string
  attempts: number
}

export interface NetworkReport {
  /** False where the browser does not let the page list its requests (no Resource Timing observer). */
  supported: boolean
  /** Network requests since the page loaded, the page's own document not included. */
  requests: number
  /** By host: this site first, then the most requests, then by name. */
  sites: SiteRequests[]
  /** Attempts the Content-Security-Policy refused, a refused load Chromium lists as a resource entry among them. */
  blocked: number
  /** By host: the most attempts, then by name. */
  blockedSites: SiteBlocked[]
}

/**
 * How the page heard of a refused attempt: a `securitypolicyviolation` event
 * (heard only from the watch's start) or a Reporting API report (buffered back
 * to page load). Where it has both, the page hears each attempt twice.
 */
export type BlockedSource = 'event' | 'report'

export interface NetworkLog {
  /**
   * Count one Resource Timing entry by its address; true if the report may
   * have changed. An entry for an address on another site that the policy
   * refused, before or after, is not counted as a request.
   */
  recordRequest(address: string): boolean
  /**
   * Count one enforced CSP violation by its blocked address, as heard from
   * `source` (default `'event'`); true if it counted. Per address, the source
   * that heard more attempts gives the count, so one attempt heard both ways
   * counts once.
   */
  recordBlocked(blockedURI: string, source?: BlockedSource): boolean
  /** The browser cannot list the page's requests. */
  markUnsupported(): void
  /** The current report; the same object until something changes. */
  report(): NetworkReport
}

export const EMPTY_NETWORK_REPORT: NetworkReport = Object.freeze({
  supported: true,
  requests: 0,
  sites: [],
  blocked: 0,
  blockedSites: [],
}) as NetworkReport

const byCountThenHost = (countA: number, hostA: string, countB: number, hostB: string): number =>
  countB - countA || hostA.localeCompare(hostB)

/** The address a CSP report would name: no fragment, no user name or password. */
const reportedAddress = (url: URL): string => {
  const copy = new URL(url.href)
  copy.hash = ''
  copy.username = ''
  copy.password = ''
  return copy.href
}

/** The Resource Timing entries for one address. */
interface AddressRequests {
  host: string
  thisSite: boolean
  analytics: boolean
  entries: number
}

/** The refused attempts at one address, as heard from each source. */
interface AddressBlocked {
  host: string
  event: number
  report: number
}

/**
 * A log for a page served from `pageHost` (`location.host`), or null for a
 * page with no network origin of its own, such as the offline file opened
 * from disk.
 */
export function createNetworkLog(pageHost: string | null): NetworkLog {
  const requested = new Map<string, AddressRequests>()
  const refused = new Map<string, AddressBlocked>()
  let supported = true
  let snapshot: NetworkReport | null = null

  const report = (): NetworkReport => {
    if (snapshot) return snapshot
    const sites = new Map<string, SiteRequests>()
    for (const [address, entry] of requested) {
      // Another site's address the policy refused: every entry for it was a refused load.
      if (!entry.thisSite && refused.has(address)) continue
      const site = sites.get(entry.host) ?? { host: entry.host, thisSite: entry.thisSite, requests: 0, analytics: 0 }
      site.requests += entry.entries
      if (entry.analytics) site.analytics += entry.entries
      sites.set(entry.host, site)
    }
    const blockedSites = new Map<string, SiteBlocked>()
    for (const attempt of refused.values()) {
      const site = blockedSites.get(attempt.host) ?? { host: attempt.host, attempts: 0 }
      site.attempts += Math.max(attempt.event, attempt.report)
      blockedSites.set(attempt.host, site)
    }
    const siteList = [...sites.values()].sort(
      (a, b) => Number(b.thisSite) - Number(a.thisSite) || byCountThenHost(a.requests, a.host, b.requests, b.host)
    )
    const blockedList = [...blockedSites.values()].sort((a, b) => byCountThenHost(a.attempts, a.host, b.attempts, b.host))
    snapshot = {
      supported,
      requests: siteList.reduce((sum, site) => sum + site.requests, 0),
      sites: siteList,
      blocked: blockedList.reduce((sum, site) => sum + site.attempts, 0),
      blockedSites: blockedList,
    }
    return snapshot
  }

  return {
    recordRequest(address) {
      const url = networkUrl(address)
      if (!url) return false
      const key = reportedAddress(url)
      const thisSite = url.host === pageHost
      const entry = requested.get(key) ?? {
        host: url.host,
        thisSite,
        analytics: ANALYTICS_HOSTS.includes(url.hostname) || (thisSite && url.pathname.startsWith(ANALYTICS_PATH)),
        entries: 0,
      }
      entry.entries++
      requested.set(key, entry)
      snapshot = null
      return true
    },
    recordBlocked(blockedURI, source = 'event') {
      const url = networkUrl(blockedURI)
      if (!url) return false
      const key = reportedAddress(url)
      const attempt = refused.get(key) ?? { host: url.host, event: 0, report: 0 }
      attempt[source]++
      refused.set(key, attempt)
      snapshot = null
      return true
    },
    markUnsupported() {
      supported = false
      snapshot = null
    },
    report,
  }
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

/** The readout's headline: "This session: 3 requests, all to this site". */
export function requestSummary(report: NetworkReport): string {
  if (!report.supported) return 'This session: your browser does not let the page count its requests'
  const requests = plural(report.requests, 'request', 'requests')
  if (report.requests === 0) return `This session: ${requests}`
  if (report.sites.every((site) => site.thisSite)) return `This session: ${requests}, all to this site`
  return `This session: ${requests} to ${plural(report.sites.length, 'site', 'sites')}`
}

/** One row of the by-host list, analytics named rather than folded in. */
export function siteLine(site: SiteRequests): string {
  const name = site.thisSite ? `${site.host} (this site)` : site.host
  const analytics = site.analytics > 0 ? `, ${site.analytics} of them Vercel Web Analytics` : ''
  return `${name}: ${plural(site.requests, 'request', 'requests')}${analytics}`
}

/** "Blocked attempts: 2 (example.com)". */
export function blockedSummary(report: NetworkReport): string {
  const hosts = report.blockedSites.map((site) => site.host).join(', ')
  return `Blocked attempts: ${report.blocked}${hosts ? ` (${hosts})` : ''}`
}
