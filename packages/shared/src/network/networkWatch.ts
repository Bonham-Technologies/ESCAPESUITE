import { createNetworkLog, EMPTY_NETWORK_REPORT, type NetworkLog, type NetworkReport } from './networkLog'

/**
 * The page's own record of its network requests (ESCSUITE-529), read by the
 * readout in CRAFT's and ARTIST's help sheets.
 *
 * Two sources, both the browser's:
 * - Resource Timing: a `PerformanceObserver` for `resource` entries with
 *   `buffered: true`, so the requests made before it started (from page load
 *   on) are counted as well as every later one: scripts, images, fetch(),
 *   XMLHttpRequest and beacons alike. The page's own document is a
 *   `navigation` entry, not a `resource` one, so it is not counted.
 * - Content-Security-Policy violations: what the policy refused is counted
 *   apart, by host, as blocked attempts. Only enforced violations of a network
 *   address count; report-only ones and refused inline scripts do not. A
 *   refused `fetch()` never becomes a resource entry, but Chromium lists a
 *   refused `<img>`, `<script src>` or `<link rel=stylesheet>` as one, though
 *   nothing left the machine; `networkLog.ts` counts the entries for another
 *   site's address the policy refused as the blocked attempt they are, not as
 *   requests.
 *   Violations reach the page two ways. `securitypolicyviolation` events are
 *   heard only once the watch starts (`bootstrapApp()`, when the app's code
 *   runs), so the watch also reads the Reporting API's `csp-violation`
 *   reports with `buffered: true`, which reach back to page load, as Chromium
 *   does: an attempt refused while the page was still loading counts too. One
 *   attempt heard both ways counts once. A browser without the Reporting API
 *   (or without these reports in it) has the events only, and misses the
 *   attempts refused before the app started; the Known limitations page says so.
 *
 * What neither can see (WebSockets, other windows' and workers' own requests,
 * the browser's and extensions' traffic) is on the hub's Known limitations
 * page, `#network-readout`.
 */

/** The parts of `window` the watch reads; a test passes a fake. */
export interface NetworkWatchHost {
  location: Pick<Location, 'protocol' | 'host'>
  document: Pick<Document, 'addEventListener'>
  PerformanceObserver?: typeof PerformanceObserver
  ReportingObserver?: typeof ReportingObserver
}

let log: NetworkLog | null = null
const listeners = new Set<() => void>()

const publish = (): void => {
  for (const listener of listeners) listener()
}

/** Start counting. Call once, as early as possible; later calls do nothing. */
export function startNetworkWatch(host: NetworkWatchHost = window): void {
  if (log) return
  const pageHost = /^https?:$/.test(host.location.protocol) ? host.location.host : null
  const current = createNetworkLog(pageHost)
  log = current

  const Observer = host.PerformanceObserver
  if (Observer && (Observer.supportedEntryTypes ?? []).includes('resource')) {
    new Observer((list) => {
      let changed = false
      for (const entry of list.getEntries()) changed = current.recordRequest(entry.name) || changed
      if (changed) publish()
    }).observe({ type: 'resource', buffered: true })
  } else {
    current.markUnsupported()
  }

  host.document.addEventListener(
    'securitypolicyviolation',
    (event) => {
      if (event.disposition === 'report') return
      if (current.recordBlocked(event.blockedURI, 'event')) publish()
    },
    true
  )

  const Reporting = host.ReportingObserver
  if (Reporting) {
    new Reporting(
      (reports) => {
        let changed = false
        for (const { body } of reports) {
          const violation = body as CSPViolationReportBody | null
          if (!violation || violation.disposition === 'report') continue
          changed = current.recordBlocked(violation.blockedURL ?? '', 'report') || changed
        }
        if (changed) publish()
      },
      { types: ['csp-violation'], buffered: true }
    ).observe()
  }
  // A component that rendered before the start re-reads the report.
  publish()
}

/** The current report, the same object until it changes (for `useSyncExternalStore`). */
export function getNetworkReport(): NetworkReport {
  return log ? log.report() : EMPTY_NETWORK_REPORT
}

/** Call `listener` on every change; returns the unsubscribe. */
export function subscribeNetworkReport(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Test seam: forget the log so the next start begins again. The old observer
 * and listener stay attached to whatever they were given, but count into a log
 * nothing reads any more.
 */
export function resetNetworkWatch(): void {
  log = null
  listeners.clear()
}
