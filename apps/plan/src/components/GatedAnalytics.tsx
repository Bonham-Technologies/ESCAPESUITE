import { Analytics } from '@vercel/analytics/react'
import { ANALYTICS_ENABLED } from '@escapesuite/shared/config'
import { analyticsBeforeSend } from '@escapesuite/shared/analytics'

/**
 * Mounts Vercel Analytics only in hosted (saas) builds with analytics on — the
 * same gate `bootstrapApp` applies for ESCAPECRAFT and ESCAPEARTIST (see
 * `@escapesuite/shared`'s `src/bootstrap/index.tsx`). ESCAPEPLAN builds its
 * own root in `main.tsx` rather than calling `bootstrapApp` (it wraps
 * `<App />` in `<BrowserRouter>`, which `bootstrapApp` has no hook for), so
 * this component carries the gate on its own — and is unit tested here, since
 * `main.tsx` is excluded from coverage as a bootstrap entry point (see
 * `vitest.config.ts`).
 *
 * It reads the `ANALYTICS_ENABLED` constant, which folds to a literal at build
 * time, so the intranet build (`VITE_ANALYTICS=off`, ESCSUITE-608) drops
 * `@vercel/analytics` from the hub's bundle rather than shipping it inert.
 * Before ESCSUITE-608 this called `isSaaSMode()`, which the bundler cannot
 * fold, so the runtime stayed in every hub build.
 *
 * It passes the same `analyticsBeforeSend` as `bootstrapApp`, so no record
 * carries the page's query string or fragment (ESCSUITE-406).
 */
export function GatedAnalytics() {
  return ANALYTICS_ENABLED ? <Analytics beforeSend={analyticsBeforeSend} /> : null
}
