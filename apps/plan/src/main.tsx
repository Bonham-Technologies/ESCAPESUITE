import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ErrorBoundary } from '@escapesuite/shared/components'
import App from './App'
import { GatedAnalytics } from './components/GatedAnalytics'
import { isStalled, loadFirstPage } from './lib/pages'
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
// `/privacy/index.html` file) render afresh. That needs the page: when its chunk could not be
// fetched (ESCSUITE-673), what was served stays (the not-found page, at `/Privacy`), as it did
// when the one script failed, rather than a layout with nothing in it.
function mount() {
  const { pathname } = window.location
  if (shouldHydrate(container, pathname)) {
    hydrateRoot(container, app)
  } else if (!isStalled(pathname)) {
    createRoot(container).render(app)
  }
}

// ESCSUITE-673: every page but Home and the not-found page is a chunk of its own (its HTML
// preloads it). Wait for this page's, so it hydrates in one go. Not a top-level `await`: the
// chunk imports this module, which would never finish.
const firstPage = loadFirstPage(window.location.pathname)
if (firstPage === null) {
  mount()
} else {
  void firstPage.then(mount)
}
