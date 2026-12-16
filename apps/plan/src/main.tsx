import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ErrorBoundary } from '@escapesuite/shared/components'
import App from './App'
import { GatedAnalytics } from './components/GatedAnalytics'
import { shouldHydrate } from './lib/prerender'
import './index.css'

const container = document.getElementById('root')!

const app = (
  <StrictMode>
    <BrowserRouter>
      {/*
        ESCSUITE-219: the shared ErrorBoundary, mounted here for the same reason
        `GatedAnalytics` is (`bootstrapApp()` has no hook for `<BrowserRouter>`). Inside the
        router so the fallback's Reload keeps the current route; `GatedAnalytics` stays
        outside it. No `onError`: the hub holds nothing live (no capture, no worker) that a
        crash could leave running, so there is nothing to release.
      */}
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </BrowserRouter>
    {/*
      `GatedAnalytics` carries the same `ANALYTICS_ENABLED` gate `bootstrapApp()` applies for
      ESCAPECRAFT and ESCAPEARTIST — mounted directly here (rather than via `bootstrapApp()`
      itself) only because that helper has no hook for the `<BrowserRouter>` wrapper above.
      See `apps/plan/src/components/GatedAnalytics.tsx`. It renders no element, so the
      pre-rendered markup (`entry-server.tsx`, which leaves it out) still matches this tree.
    */}
    <GatedAnalytics />
  </StrictMode>
)

// ESCSUITE-555: the build pre-renders each page into #root. Hydrate it where it is the page
// the router renders here; otherwise (the dev server's empty #root, a page's own
// `/privacy/index.html` file) render afresh.
if (shouldHydrate(container, window.location.pathname)) {
  hydrateRoot(container, app)
} else {
  createRoot(container).render(app)
}
