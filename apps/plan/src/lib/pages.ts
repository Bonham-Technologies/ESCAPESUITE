/**
 * Loading the hub's pages (ESCSUITE-673). The landing bundle holds Home, the
 * not-found page and the layout; every other page is a chunk of its own, which
 * its `load` in `routes.ts` fetches. This keeps what has been loaded, so a page
 * renders at once from then on, and says what to do when a chunk cannot be had.
 *
 * - The build loads every page before it renders any (`loadAllPages`).
 * - The first page of a visit is loaded before React starts (`loadFirstPage`),
 *   so the pre-rendered page hydrates in one go, with nothing blanked.
 * - A page opened from a link is loaded as React renders it (`HubPage` waits on
 *   `visitPage`). The router's navigations are transitions, so the page the
 *   visitor is on stays until the next one is ready.
 *
 * When a chunk cannot be fetched (a page left open over a deploy, whose files
 * are gone), a page opened from a link is loaded in full instead. On the first
 * load there is nothing to gain from that and a loop to lose, so the page stays
 * as the build rendered it: `HubPage` waits for ever, React leaves that part of
 * the HTML alone, and the header, theme button and links work.
 */
import type { ComponentType } from 'react'
import { hubPageAt, prerenderedRouteFor } from './prerender'
import { PAGES } from '../routes'

const loaders = new Map(PAGES.map(({ path, load }) => [`/${path}`, load]))
const loaded = new Map<string, ComponentType>()
const visits = new Map<string, Promise<void>>()

/** Never settles: a rejected promise would replace the page with the error panel. */
const NEVER = new Promise<never>(() => {})

/** The page this document was opened at, while its chunk could not be fetched and no other page has been shown. */
let stalled: string | null = null

async function load(path: string, loader: () => Promise<ComponentType>): Promise<void> {
  loaded.set(path, await loader())
}

/** The page at `path`, once it has been loaded. */
export function loadedPage(path: string): ComponentType | undefined {
  return loaded.get(path)
}

/** Loads every page, for the build and for tests that render pages directly. */
export async function loadAllPages(): Promise<void> {
  await Promise.all([...loaders].map(([path, loader]) => load(path, loader)))
}

/**
 * Loads the page a document opened at `pathname` shows first, or null when that
 * needs no chunk (Home, the not-found page). The promise always fulfils: when
 * the chunk cannot be fetched, the page is left as the build rendered it. A
 * page's own file (`/privacy/index.html`) redirects to the page as if by a
 * link, so there a failure ends in a full load of the page itself.
 */
export function loadFirstPage(pathname: string): Promise<void> | null {
  const path = hubPageAt(pathname)
  const loader = path === null ? undefined : loaders.get(path)
  if (path === null || loader === undefined) return null
  return load(path, loader).catch(() => {
    if (prerenderedRouteFor(pathname) === path) stalled = path
  })
}

/**
 * What a page opened from a link waits on, or null for one that was loaded
 * before React started. It is the same promise before and after it settles:
 * React renders again what waited, and wants to see it wait on the same thing.
 *
 * A failed load is forgotten, so the next visit asks again, and if the visitor
 * is still at that address the browser loads it in full; until then this keeps
 * waiting, so the page they came from stays on screen.
 */
export function visitPage(path: string): Promise<void> | null {
  if (stalled === path) return NEVER
  let visit = visits.get(path)
  if (visit === undefined) {
    if (loaded.has(path)) return null
    visit = load(path, loaders.get(path)!).catch(() => {
      visits.delete(path)
      if (hubPageAt(window.location.pathname) === path) window.location.reload()
      return NEVER
    })
    visits.set(path, visit)
  }
  return visit
}

/** Whether the page at `pathname` is the stalled one, which the layout still has as the build rendered it. */
export function isStalled(pathname: string): boolean {
  return stalled !== null && hubPageAt(pathname) === stalled
}

/**
 * What the layout itself waits on when a visitor leaves a stalled page for one
 * whose chunk is fetched, or null. React cannot move on from a part of the page
 * it never hydrated, so the layout replaces its `<Suspense>` there, and a new
 * `<Suspense>` would show its empty fallback: waiting above it keeps the
 * stalled page on screen until the next one is ready, as for any other page.
 */
export function leavingStalled(pathname: string): Promise<void> | null {
  const path = hubPageAt(pathname)
  if (stalled === null || path === null || path === stalled) return null
  return loaders.has(path) ? visitPage(path) : null
}

/** The layout calls this with the address of each page it has shown: going back to a stalled page is a new visit. */
export function pageShown(pathname: string): void {
  if (hubPageAt(pathname) !== stalled) stalled = null
}
