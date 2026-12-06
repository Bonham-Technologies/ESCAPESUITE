/**
 * The counting behind the in-app network readout (ESCSUITE-529): which
 * addresses are network requests, which host each went to, and the words the
 * readout shows. Pure, so it is tested without a browser; `networkWatch.ts`
 * feeds it from the page's Resource Timing entries and its
 * Content-Security-Policy violation events.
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
  /** Attempts the Content-Security-Policy refused before they became a request. */
  blocked: number
  /** By host: the most attempts, then by name. */
  blockedSites: SiteBlocked[]
}

export interface NetworkLog {
  /** Count one Resource Timing entry's address; true if it counted. */
  recordRequest(address: string): boolean
  /** Count one enforced CSP violation's `blockedURI`; true if it counted. */
  recordBlocked(blockedURI: string): boolean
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

/**
 * A log for a page served from `pageHost` (`location.host`), or null for a
 * page with no network origin of its own, such as the offline file opened
 * from disk.
 */
export function createNetworkLog(pageHost: string | null): NetworkLog {
  const sites = new Map<string, SiteRequests>()
  const blockedSites = new Map<string, SiteBlocked>()
  let supported = true
  let snapshot: NetworkReport | null = null

  const report = (): NetworkReport => {
    if (snapshot) return snapshot
    const siteList = [...sites.values()]
      .map((site) => ({ ...site }))
      .sort((a, b) => Number(b.thisSite) - Number(a.thisSite) || byCountThenHost(a.requests, a.host, b.requests, b.host))
    const blockedList = [...blockedSites.values()]
      .map((site) => ({ ...site }))
      .sort((a, b) => byCountThenHost(a.attempts, a.host, b.attempts, b.host))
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
      const thisSite = url.host === pageHost
      const site = sites.get(url.host) ?? { host: url.host, thisSite, requests: 0, analytics: 0 }
      site.requests++
      if (ANALYTICS_HOSTS.includes(url.hostname) || (thisSite && url.pathname.startsWith(ANALYTICS_PATH))) {
        site.analytics++
      }
      sites.set(url.host, site)
      snapshot = null
      return true
    },
    recordBlocked(blockedURI) {
      const url = networkUrl(blockedURI)
      if (!url) return false
      const site = blockedSites.get(url.host) ?? { host: url.host, attempts: 0 }
      site.attempts++
      blockedSites.set(url.host, site)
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
