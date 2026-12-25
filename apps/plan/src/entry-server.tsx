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
 *
 * Each page but Home and the not-found page is a chunk that has to be loaded
 * before it renders (ESCSUITE-673), so `prerender` loads them all first, and
 * writes into each page's head a preload of that page's own script.
 */
import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { ErrorBoundary } from '@escapesuite/shared/components'
import App from './App'
import { injectPreloads, pageChunks, type Manifest } from './lib/pageChunks'
import { loadAllPages } from './lib/pages'
import { PRERENDER_TARGETS, injectPrerendered } from './lib/prerender'

export { loadAllPages }

/** How React marks a `<Suspense>` it gave up on, and rendered the empty fallback of. */
const UNFINISHED = /<!--\$[?!]-->/

/**
 * The HTML of the page at `url`, as the client's first render produces it.
 * Throws for a page that is not loaded (`loadAllPages`), rather than give the
 * layout with nothing in it.
 */
export function render(url: string): string {
  const markup = renderToString(
    <StrictMode>
      <StaticRouter location={url}>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StaticRouter>
    </StrictMode>
  )
  if (UNFINISHED.test(markup)) throw new Error(`render: ${url} was not loaded before it was rendered`)
  return markup
}

export interface PrerenderFiles {
  /** Reads a built HTML file, by its path relative to `dist/`. */
  read: (file: string) => string
  /** Writes it back. */
  write: (file: string, html: string) => void
  /** The client build's Vite manifest, which names each page's own script. */
  manifest: Manifest
}

/** Renders every page into its built HTML file, with a preload of its script; returns the files written. */
export async function prerender({ read, write, manifest }: PrerenderFiles): Promise<string[]> {
  const chunks = pageChunks(manifest)
  await loadAllPages()
  return PRERENDER_TARGETS.map(({ file, url, route }) => {
    write(file, injectPreloads(injectPrerendered(read(file), render(url), route), chunks.get(route) ?? []))
    return file
  })
}
