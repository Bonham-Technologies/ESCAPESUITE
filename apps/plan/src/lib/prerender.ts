/**
 * Pre-rendering the hub (ESCSUITE-555).
 *
 * The hub used to ship every route with an empty `<div id="root">`, so a
 * crawler or link preview that runs no JavaScript saw no headings or text. The
 * build now renders each page to HTML (`src/entry-server.tsx`, run by
 * `tools/prerender.mjs` after `vite build`) and writes it into `#root` of that
 * page's own file, the files `routeMeta.ts` names (`index.html`,
 * `privacy/index.html`, ..., and `404.html` for the not-found page).
 *
 * `#root` also names the page it holds (`data-prerendered`), so `main.tsx`
 * hydrates the markup only where it is the page the router will render at this
 * address. Anywhere else (a page's own `/privacy/index.html` file, which the
 * router redirects; the offline worker's fallback page for an unknown path) it
 * renders afresh, as it always did, rather than hydrate a page it will not show.
 *
 * Pure strings and one DOM read, with no React, so it is tested on its own.
 */
import { NOT_FOUND_HTML_FILE, ROUTE_PATHS, routeHtmlFile, type HubPath } from './routeMeta'

/** The attribute on `#root` that names the page the build rendered there. */
export const PRERENDERED_ATTRIBUTE = 'data-prerendered'

/** The `data-prerendered` value of the not-found page, in `404.html`. */
export const NOT_FOUND_ROUTE = 'not-found'

export type PrerenderedRoute = HubPath | typeof NOT_FOUND_ROUTE

export interface PrerenderTarget {
  /** The HTML file, relative to `dist/`. */
  file: string
  /** The address the page is rendered at. */
  url: string
  /** What `#root`'s `data-prerendered` says. */
  route: PrerenderedRoute
}

/** Every page the build pre-renders, and the file it goes into. */
export const PRERENDER_TARGETS: readonly PrerenderTarget[] = [
  ...ROUTE_PATHS.map((path) => ({ file: routeHtmlFile(path), url: path, route: path })),
  // Any address that is no hub route shows the not-found page.
  { file: NOT_FOUND_HTML_FILE, url: '/404', route: NOT_FOUND_ROUTE },
]

const EMPTY_ROOT = '<div id="root"></div>'

/**
 * `html` with `markup` inside its one empty `<div id="root"></div>`, which
 * names `route`. The build fails, rather than ship a page without its content,
 * when there is not exactly one empty root or the page rendered nothing.
 */
export function injectPrerendered(html: string, markup: string, route: PrerenderedRoute): string {
  const at = html.indexOf(EMPTY_ROOT)
  if (at === -1 || html.includes(EMPTY_ROOT, at + 1)) {
    throw new Error(`prerender: the page must have exactly one empty ${EMPTY_ROOT}`)
  }
  if (markup === '') throw new Error(`prerender: ${route} rendered nothing`)
  return `${html.slice(0, at)}<div id="root" ${PRERENDERED_ATTRIBUTE}="${route}">${markup}</div>${html.slice(at + EMPTY_ROOT.length)}`
}

/** `pathname` as the router matches it: any case, trailing slashes ignored. */
const matchedPath = (pathname: string) => pathname.toLowerCase().replace(/\/+$/, '') || '/'

const isHubPath = (path: string): path is HubPath => (ROUTE_PATHS as string[]).includes(path)

/**
 * The pre-rendered page the router shows at `pathname`, matched as the router
 * matches (any case, trailing slashes ignored): the hub route itself, the
 * not-found page for any other address, or null for a page's own file
 * (`/index.html`, `/privacy/index.html`), which the router redirects.
 */
export function prerenderedRouteFor(pathname: string): PrerenderedRoute | null {
  const path = matchedPath(pathname)
  if (isHubPath(path)) return path
  return hubPageAt(path) === null ? NOT_FOUND_ROUTE : null
}

/**
 * The hub page a visitor to `pathname` ends up on, matched as the router
 * matches, or null for any other address: the route itself, or the page whose
 * own file it is (`/privacy/index.html`), which the router redirects there.
 */
export function hubPageAt(pathname: string): HubPath | null {
  const path = matchedPath(pathname).replace(/\/index\.html$/, '') || '/'
  return isHubPath(path) ? path : null
}

/** True when `root` holds the page the router renders at `pathname`, so the client may hydrate it. */
export function shouldHydrate(root: Element, pathname: string): boolean {
  const route = prerenderedRouteFor(pathname)
  return route !== null && root.getAttribute(PRERENDERED_ATTRIBUTE) === route
}
