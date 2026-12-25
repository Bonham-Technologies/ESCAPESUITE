import { createElement, use } from 'react'
import { loadedPage, visitPage } from '../lib/pages'

/**
 * The hub page at `path` (ESCSUITE-673): rendered at once when its chunk is
 * here, and otherwise suspended, under the layout's `<Suspense>`, until it is.
 * It does not skip the wait once the chunk has come (see `visitPage`).
 */
export default function HubPage({ path }: { path: string }) {
  const visit = visitPage(path)
  if (visit !== null) use(visit)
  return createElement(loadedPage(path)!)
}
