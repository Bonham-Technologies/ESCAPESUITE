import type { BrowserContext, Request } from '@playwright/test'

/**
 * Network-silence checks: which addresses a page may reach, and a tracker
 * that records everything else (ESCSUITE-402).
 *
 * The standalone suites (`tests/standalone/craft.spec.ts`, `artist.spec.ts`)
 * each wire their own `page.on('request')` filter for the offline build, which
 * may reach nothing at all. The hosted build may reach its own origin and the
 * hosts in {@link ANALYTICS_ALLOWED_HOSTS}, and its record, edit and export
 * path crosses three pages (hub, CRAFT, and the ARTIST window CRAFT opens), so
 * this tracker listens on the whole browser context and also counts the
 * attempts the hosted Content-Security-Policy blocks before they become a
 * request at all.
 */

/**
 * Hosts other than the page's own origin that a hosted build may contact.
 *
 * In a production build `@vercel/analytics` loads its script from the site's
 * own `/_vercel/insights/script.js` and sends page views and events to
 * `/_vercel/insights/`, so its traffic is same-origin. Its one off-origin
 * address is `va.vercel-scripts.com`, the debug script it loads when it runs
 * in development mode (`getScriptSrc` in `@vercel/analytics`); that string is
 * in the hosted bundle (docs/reference/vercel-analytics.md), so it is the one
 * analytics host allowed here. Anything else fails the check.
 */
export const ANALYTICS_ALLOWED_HOSTS: readonly string[] = ['va.vercel-scripts.com']

export type UrlVerdict = 'not-network' | 'same-origin' | 'allow-listed' | 'off-origin'

const NETWORK_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:'])

/**
 * Where `url` points, relative to `origin` and `allowHosts`.
 *
 * `data:`, `blob:` and `about:` URLs never leave the page, and a CSP report's
 * `blockedURI` can be a keyword (`inline`, `eval`) rather than an address, so
 * anything that is not an http(s) or ws(s) URL is `not-network`.
 */
export function classifyUrl(
  url: string,
  origin: string,
  allowHosts: readonly string[] = ANALYTICS_ALLOWED_HOSTS
): UrlVerdict {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'not-network'
  }
  if (!NETWORK_PROTOCOLS.has(parsed.protocol)) return 'not-network'
  if (parsed.host === new URL(origin).host) return 'same-origin'
  if (allowHosts.includes(parsed.hostname)) return 'allow-listed'
  return 'off-origin'
}

export interface OffOriginAttempt {
  url: string
  /**
   * `request`: the browser sent it (and the tracker aborted it before it left
   * the machine). `csp-blocked`: the page tried and the Content-Security-Policy
   * refused it, so it never became a request — still a page reaching out.
   */
  via: 'request' | 'csp-blocked'
}

/** One request the context sent, with how it was answered (ESCSUITE-608). */
export interface TrackedRequest {
  url: string
  method: string
  /** The response status, or `null` while unanswered or when the request failed. */
  status: number | null
  /**
   * `true` until the request finished or failed (ESCSUITE-631). A request can
   * have its status and still be pending while its body loads.
   */
  pending: boolean
  /** Why the request failed (`net::ERR_ABORTED`, …), or `null` if it has not. */
  failure: string | null
}

/** How long {@link NetworkSilenceTracker.settled} waits (ESCSUITE-631). */
export interface SettleOptions {
  /** How long no request may be pending before the traffic counts as settled. Default 300 ms. */
  quietMs?: number
  /** When to stop waiting and let the verdict name what is still in flight. Default 15 s. */
  timeoutMs?: number
}

export interface NetworkSilenceTracker {
  /** The hosts besides the origin this tracker accepts. */
  readonly allowHosts: readonly string[]
  /** Every network request the context sent, from any page or worker, in order. */
  requests(): string[]
  /** The same requests with their method and response status. */
  details(): TrackedRequest[]
  /** Every request or blocked attempt to a host outside the origin and the allow-list. */
  violations(): OffOriginAttempt[]
  /**
   * Resolve once no request has been pending for `quietMs`, counted from the
   * call or the last request that started or ended, whichever is later; so it
   * always waits at least `quietMs` for late requests to show up. A service
   * worker's precache, for one, is still fetching for a moment after the page
   * loads (ESCSUITE-631). Never throws: on `timeoutMs` it resolves `false`,
   * and the verdict that follows names the requests still in flight.
   */
  settled(options?: SettleOptions): Promise<boolean>
}

/**
 * Start recording every request `context` makes, in every page and popup it
 * opens. Call it before the first navigation.
 *
 * Off-origin requests (allow-listed ones included) are aborted after they are
 * recorded, so a test run never actually sends anything to a third party.
 */
export async function trackNetworkSilence(
  context: BrowserContext,
  { origin, allowHosts = ANALYTICS_ALLOWED_HOSTS }: { origin: string; allowHosts?: readonly string[] }
): Promise<NetworkSilenceTracker> {
  const requests: string[] = []
  const details = new Map<Request, TrackedRequest>()
  const violations: OffOriginAttempt[] = []
  let lastActivity = Date.now()

  context.on('request', (request) => {
    const url = request.url()
    lastActivity = Date.now()
    requests.push(url)
    details.set(request, { url, method: request.method(), status: null, pending: true, failure: null })
    if (classifyUrl(url, origin, allowHosts) === 'off-origin') violations.push({ url, via: 'request' })
  })

  context.on('response', (response) => {
    const entry = details.get(response.request())
    if (entry) entry.status = response.status()
  })

  // Service-worker requests (a precache) reach these context events too.
  context.on('requestfinished', (request) => {
    lastActivity = Date.now()
    const entry = details.get(request)
    if (entry) entry.pending = false
  })

  context.on('requestfailed', (request) => {
    lastActivity = Date.now()
    const entry = details.get(request)
    if (!entry) return
    entry.pending = false
    entry.failure = request.failure()?.errorText ?? 'failed'
  })

  const anyPending = () => [...details.values()].some((entry) => entry.pending)

  await context.route(
    (url) => {
      const verdict = classifyUrl(url.href, origin, allowHosts)
      return verdict === 'off-origin' || verdict === 'allow-listed'
    },
    (route) => route.abort('blockedbyclient')
  )

  await context.exposeBinding('__escsuiteCspBlocked', (_source, blockedURI: string) => {
    if (classifyUrl(blockedURI, origin, allowHosts) === 'off-origin') {
      violations.push({ url: blockedURI, via: 'csp-blocked' })
    }
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { __escsuiteCspBlocked?: (uri: string) => void })
        .__escsuiteCspBlocked
      report?.(event.blockedURI)
    })
  })

  return {
    allowHosts,
    requests: () => [...requests],
    details: () => [...details.values()].map((entry) => ({ ...entry })),
    violations: () => [...violations],
    settled: async ({ quietMs = 300, timeoutMs = 15_000 }: SettleOptions = {}) => {
      const start = Date.now()
      for (;;) {
        const now = Date.now()
        if (!anyPending() && now - Math.max(start, lastActivity) >= quietMs) return true
        if (now - start >= timeoutMs) return false
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    },
  }
}

/**
 * The intranet build's stricter verdict (ESCSUITE-608): every network request
 * (`data:` and `blob:` never leave the page, so they are skipped) is a GET to
 * `origin`, outside `/_vercel/`, that finished with a 200 or 304 from the
 * server. A request that failed (aborted ones included) or is still pending
 * is an offender too (ESCSUITE-631), so call
 * {@link NetworkSilenceTracker.settled} first. Throws a plain `Error` naming
 * every offender, so a test can also prove that it throws.
 */
export function assertOnlySameOriginStaticFiles(requests: readonly TrackedRequest[], origin: string): void {
  const offenders = requests
    .filter(({ url }) => classifyUrl(url, origin, []) !== 'not-network')
    .filter(
      ({ url, method, status, pending, failure }) =>
        classifyUrl(url, origin, []) !== 'same-origin' ||
        new URL(url).pathname.startsWith('/_vercel/') ||
        method !== 'GET' ||
        pending ||
        failure !== null ||
        (status !== 200 && status !== 304)
    )
    .map(({ url, method, status, pending, failure }) => {
      const outcome = pending
        ? `still pending${status === null ? '' : ` after ${status}`}`
        : failure !== null
          ? `failed (${failure})`
          : String(status ?? 'no response')
      return `${method} ${url} -> ${outcome}`
    })
  if (offenders.length === 0) return
  throw new Error(
    `Expected only same-origin static files (GET, 200 or 304), got ${offenders.length} other request(s):\n` +
      offenders.map((line) => `  ${line}`).join('\n')
  )
}

/**
 * Throw, naming every offender, if the tracked context reached any host
 * outside its own origin and the allow-list. A plain `Error` rather than a
 * failed `expect`, so a test can also prove that it throws.
 */
export function assertNetworkSilence(tracker: NetworkSilenceTracker): void {
  const violations = tracker.violations()
  if (violations.length === 0) return
  throw new Error(
    `Expected no requests outside this origin and the analytics allow-list ` +
      `(${tracker.allowHosts.join(', ') || 'none'}), got ${violations.length}:\n` +
      violations.map((v) => `  ${v.via}: ${v.url}`).join('\n')
  )
}
