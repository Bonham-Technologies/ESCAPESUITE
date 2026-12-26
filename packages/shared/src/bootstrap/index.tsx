// App bootstrap utilities for consistent initialization

import { StrictMode, type ComponentType, type ErrorInfo } from 'react'
import { createRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import { ANALYTICS_ENABLED } from '../config'
import { analyticsBeforeSend } from '../analytics/beforeSend'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { startNetworkWatch } from '../network/networkWatch'
import { checkForWipedStorage } from '../storage/wipedStorage'

export interface BootstrapConfig {
  /** The root element ID (default: 'root') */
  rootId?: string
  /** The main App component */
  App: ComponentType
  /**
   * Passed straight through to the shared `ErrorBoundary` wrapped around
   * `App` (ESCSUITE-212) — the one place a host app reaches for anything a
   * render-time throw would otherwise leave dangling (ESCAPECRAFT disposes a
   * live recorder; ESCAPEARTIST's cancels a live export through
   * `disposeLiveExport()`, ESCSUITE-220). See
   * `../components/ErrorBoundary`.
   */
  onError?: (error: Error, info: ErrorInfo) => void
}

/**
 * Bootstrap an ESCAPE Suite app.
 *
 * Analytics are only mounted in hosted (saas) builds with analytics on —
 * standalone builds run fully offline and must make no network requests, and
 * the intranet build (`VITE_ANALYTICS=off`, ESCSUITE-608) ships none. As in
 * `../analytics`, the gate reads the `ANALYTICS_ENABLED` constant rather than
 * calling `isSaaSMode()` so the bundler can fold it: with the branch dead,
 * `<Analytics />` is unreferenced and the `@vercel/analytics` runtime — the
 * script injector that would fetch `va.vercel-scripts.com` — is dropped from
 * those bundles rather than shipped inert. `<Analytics />` sits outside the `ErrorBoundary` so a crash
 * in `App` cannot also take it down. That placement is deliberately
 * one-sided: Analytics is not itself guarded by anything, so a throw from
 * `<Analytics />` is uncaught and blanks the page — the one render path at
 * the root this ticket leaves unprotected, accepted because it is a small,
 * third-party, hosted-only script injector rather than a reason to change.
 * It passes `analyticsBeforeSend`, so no record carries the page's query
 * string or fragment (ESCSUITE-406: an integration host's `?project=` and
 * friends).
 */
export function bootstrapApp(config: BootstrapConfig): void {
  const { rootId = 'root', App, onError } = config

  const rootElement = document.getElementById(rootId)
  if (!rootElement) {
    throw new Error(`Root element #${rootId} not found`)
  }

  // The help sheets' network readout (ESCSUITE-529) counts from here, before
  // the first render. Its Resource Timing observer and its Reporting API
  // observer are buffered back to page load; a refused attempt's
  // `securitypolicyviolation` event is not, so the events are heard only from
  // now on. Where the browser keeps no reports, an attempt refused earlier,
  // while the page was still loading, is missed (the Known limitations page's
  // `network-readout` entry says so).
  startNetworkWatch()

  // Whether the browser deleted this site's storage since the last visit
  // (ESCSUITE-730). Before the first render: the app stores things of its own.
  checkForWipedStorage()

  createRoot(rootElement).render(
    <StrictMode>
      <ErrorBoundary onError={onError}>
        <App />
      </ErrorBoundary>
      {ANALYTICS_ENABLED && <Analytics beforeSend={analyticsBeforeSend} />}
    </StrictMode>
  )
}

export type { BootstrapConfig as AppBootstrapConfig }
