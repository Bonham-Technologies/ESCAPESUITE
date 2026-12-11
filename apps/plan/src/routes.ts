import { createElement, type ComponentType } from 'react'
import { Privacy, Terms } from './pages/Legal'
import Limitations from './pages/Limitations/Limitations'
import DocPage, { type DocPath } from './pages/Docs/DocPage'

/** The page of one user doc (`docs/user/*.md`, ESCSUITE-558). */
const doc = (path: DocPath): ComponentType => {
  const UserDoc = () => createElement(DocPage, { path })
  UserDoc.displayName = `DocPage(${path})`
  return UserDoc
}

/**
 * The hub's pages besides Home (which is the index route), in the order
 * `App.tsx` registers them. The single list of hub routes: `routes.test.ts`
 * checks that `vercel.json` rewrites exactly `HUB_PATHS` to the hub, so a page
 * added here without its rewrite (or the reverse) fails a test. Any other path
 * is a 404 on the hosted site and shows the not-found page (ESCSUITE-455).
 */
export const PAGES: ReadonlyArray<{ path: string; Page: ComponentType }> = [
  { path: 'privacy', Page: Privacy },
  { path: 'terms', Page: Terms },
  { path: 'limitations', Page: Limitations },
  { path: 'docs', Page: doc('/docs') },
  { path: 'docs/captions', Page: doc('/docs/captions') },
  { path: 'docs/editing', Page: doc('/docs/editing') },
  { path: 'docs/export', Page: doc('/docs/export') },
  { path: 'docs/faq', Page: doc('/docs/faq') },
  { path: 'docs/getting-started', Page: doc('/docs/getting-started') },
  { path: 'docs/offline', Page: doc('/docs/offline') },
  { path: 'docs/privacy', Page: doc('/docs/privacy') },
  { path: 'docs/recording', Page: doc('/docs/recording') },
  { path: 'docs/remove-silences', Page: doc('/docs/remove-silences') },
]

/** Every path the hub serves, as `vercel.json` lists them. */
export const HUB_PATHS: readonly string[] = ['/', ...PAGES.map(({ path }) => `/${path}`)]
