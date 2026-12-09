/**
 * The hub's server entry (ESCSUITE-555): renders each page to HTML at build
 * time, so the raw HTML carries the page's headings and text before any
 * JavaScript runs. `vite build --ssr` bundles this file into `dist-ssr/` and
 * `tools/prerender.mjs` calls `prerender` with the file I/O.
 *
 * `render` builds the same tree `main.tsx` mounts (StrictMode, router, the
 * shared ErrorBoundary, App), with a `StaticRouter` at the page's address in
 * place of the `BrowserRouter`, so the client's first render matches this
 * markup and hydrates it. `GatedAnalytics`, which `main.tsx` renders beside
 * the router, renders no element, so it is left out here.
 */
import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { ErrorBoundary } from '@escapesuite/shared/components'
import App from './App'
import { PRERENDER_TARGETS, injectPrerendered } from './lib/prerender'

/** The HTML of the page at `url`, as the client's first render produces it. */
export function render(url: string): string {
  return renderToString(
    <StrictMode>
      <StaticRouter location={url}>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StaticRouter>
    </StrictMode>
  )
}

export interface PrerenderFiles {
  /** Reads a built HTML file, by its path relative to `dist/`. */
  read: (file: string) => string
  /** Writes it back. */
  write: (file: string, html: string) => void
}

/** Renders every page into its built HTML file; returns the files written. */
export function prerender({ read, write }: PrerenderFiles): string[] {
  return PRERENDER_TARGETS.map(({ file, url, route }) => {
    write(file, injectPrerendered(read(file), render(url), route))
    return file
  })
}
