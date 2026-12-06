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
 * - `securitypolicyviolation` events: an attempt the Content-Security-Policy
 *   refused never becomes a request, so it is counted apart, by host. Only
 *   enforced violations of a network address count; report-only ones and
 *   refused inline scripts do not. These events are not buffered, so the
 *   watch starts as the app boots (`bootstrapApp()`).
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
      if (current.recordBlocked(event.blockedURI)) publish()
    },
    true
  )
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
