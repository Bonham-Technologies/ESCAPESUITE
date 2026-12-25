import { createElement, type ComponentType } from 'react'
import userDocs from 'virtual:user-docs'
import DocPage, { type DocPath } from './pages/Docs/DocPage'

/** Fetches a page's own chunk and gives its component (ESCSUITE-673). `lib/pages.ts` calls it. */
export type PageLoader = () => Promise<ComponentType>

/** The page of one user doc (`docs/user/*.md`, ESCSUITE-558). */
const doc = (path: DocPath): PageLoader => async () => {
  const entry = userDocs.find((d) => d.path === path)
  if (!entry) throw new Error(`No file in docs/user/ is published at ${path}`)
  const { default: content } = await entry.load()
  const UserDoc = () => createElement(DocPage, { path, doc: content })
  UserDoc.displayName = `DocPage(${path})`
  return UserDoc
}

/**
 * The hub's pages besides Home (which is the index route), in the order
 * `App.tsx` registers them. The single list of hub routes: `routes.test.ts`
 * checks that `vercel.json` rewrites exactly `HUB_PATHS` to the hub, so a page
 * added here without its rewrite (or the reverse) fails a test. Any other path
 * is a 404 on the hosted site and shows the not-found page (ESCSUITE-455).
 *
 * Each page is reached only through its `load`, an `import()` of its own file,
 * so its text is in a chunk of its own and not in the landing page's bundle
 * (ESCSUITE-673). A plain `import` of one anywhere in the landing bundle would
 * put it back: the build (`lib/pageChunks.ts`, where a new page is listed too)
 * and `scripts/bundle-size.mjs --check` fail on that.
 */
export const PAGES: ReadonlyArray<{ path: string; load: PageLoader }> = [
  { path: 'privacy', load: async () => (await import('./pages/Legal/Privacy')).default },
  { path: 'terms', load: async () => (await import('./pages/Legal/Terms')).default },
  { path: 'limitations', load: async () => (await import('./pages/Limitations/Limitations')).default },
  { path: 'docs', load: doc('/docs') },
  { path: 'docs/captions', load: doc('/docs/captions') },
  { path: 'docs/editing', load: doc('/docs/editing') },
  { path: 'docs/export', load: doc('/docs/export') },
  { path: 'docs/faq', load: doc('/docs/faq') },
  { path: 'docs/getting-started', load: doc('/docs/getting-started') },
  { path: 'docs/offline', load: doc('/docs/offline') },
  { path: 'docs/privacy', load: doc('/docs/privacy') },
  { path: 'docs/recording', load: doc('/docs/recording') },
  { path: 'docs/remove-silences', load: doc('/docs/remove-silences') },
]

/** Every path the hub serves, as `vercel.json` lists them. */
export const HUB_PATHS: readonly string[] = ['/', ...PAGES.map(({ path }) => `/${path}`)]
