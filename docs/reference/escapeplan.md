<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# ESCAPEPLAN (apps/plan)
- React Router for client-side routing
- Landing page & legal pages only — no accounts, no backend
- In production: serves CRAFT at `/craft/` and ARTIST at `/artist/`
- `/limitations` (ESCSUITE-402): "Known limitations, and how to check nothing leaves". The list is
  data in `src/pages/Limitations/limitations.ts`, each entry with its source doc, file, ticket or
  ruling (a unit test fails on an entry with none); the page reuses `Legal.module.css` and links
  to `apps/e2e/tests/production/network-silence.spec.ts`. Linked from the footer and the README.
  Served in the combined deploy by its own `vercel.json` rewrite, like `/privacy`. Change an
  entry when its source changes; the analytics wording is the owner's to approve.
- Not-found page (ESCSUITE-455): any path that isn't a hub route renders `pages/NotFound` inside
  the Layout ("Page not found", with links home, to CRAFT and to ARTIST) instead of redirecting to
  `/`. The hosted site serves those paths `dist/404.html` with status 404, which the build writes
  with the not-found head from `NOT_FOUND_META` in `src/lib/routeMeta.ts` (noindex, no canonical or
  `og:url`; ESCSUITE-489); the page sets the same head with `useNotFoundSeo()`. The route list is
  `src/routes.ts`; `vercel.json`'s hub rewrites must match it (`src/routes.test.ts`).
- Per-route head (ESCSUITE-458): each route's title, description and canonical path are in
  `src/lib/routeMeta.ts`. Pages call `useRouteSeo(path)` (`src/lib/seo.ts`), and the build writes
  the same head into each route's own HTML (`dist/privacy/index.html`, ...), so the served HTML
  and the running page agree. See `docs/reference/vercel-deployment.md`.
- Pre-rendering (ESCSUITE-555): each hub page's raw HTML carries the page itself, not an empty
  `<div id="root">`, so crawlers and link previews that run no JavaScript read its headings and
  text. The `build` script runs a second, server build (`vite build --ssr src/entry-server.tsx`,
  into `dist-ssr/`, gitignored) and then `tools/prerender.mjs`, which calls the bundle's
  `prerender` to write `render(url)` (`renderToString` of the same tree `main.tsx` mounts, with a
  `StaticRouter`) into `#root` of each route's file (`dist/index.html`, `dist/privacy/index.html`,
  ...) and the not-found page into `dist/404.html`, then deletes `dist-ssr/`. The routeHeads and
  sitemap plugins skip the server build. `#root` names the page it holds
  (`data-prerendered="/privacy"`, `"not-found"` in `404.html`); `main.tsx` hydrates it
  (`hydrateRoot`) only when that is the page the router renders at the current address
  (`shouldHydrate` in `src/lib/prerender.ts`), and otherwise renders afresh with `createRoot`: the
  dev server's empty root, a page's own file such as `/privacy/index.html` (the router redirects
  it), or the offline worker's fallback page for an unknown path. No inline script is added, so
  the hosted CSP hashes are unchanged.
  Hydration needs the client's first render to match the HTML exactly. `GatedAnalytics` renders
  no element, so leaving it out of the server tree changes nothing. The theme toggle's first
  render reads the theme module's defaults on both sides (the stored or system theme is applied
  by `initTheme` in the layout's effect, after hydration, as before). The footer's year is
  `CopyrightYear`: `useSyncExternalStore` with the build year (`__BUILD_YEAR__`, a `define` in
  `vite.config.ts`) as the server snapshot, so the pre-rendered year matches the hydration render
  and React moves it on to the current year at once when they differ. `index.html`'s `<noscript>`
  is a one-line note with no heading, so no page ships two H1s; it keeps its links to `/craft/`
  and `/artist/`, because the pre-rendered hero opens the tools with buttons, which need JavaScript.
  Tests: `src/lib/prerender.test.ts`, `src/entry-server.test.tsx` (every page renders its H1 and
  text, and hydrating each one logs nothing and keeps the same nodes),
  `src/components/Layout/CopyrightYear.test.tsx`, `src/main.test.tsx` (both paths), and
  `apps/e2e/tests/production/prerender.spec.ts` (the raw HTML of `/`, `/limitations`,
  `/privacy` and `/terms` has its H1 and a body sentence in a `#root` that names that page; in the browser, with the app's script held
  back and then released, each hydrates with no console error or warning, keeps the served `<h1>`
  node and does not move it).
- Structured data (ESCSUITE-465): `index.html`'s JSON-LD block ships on every route. Its
  `operatingSystem` comes from `SUPPORTED_BROWSERS` in `src/lib/routeMeta.ts`, which
  `applyRouteHead` writes into each route's HTML (the build fails if the block or the field is
  missing). `src/lib/routeMeta.test.tsx` reads the browser list from the README's "Browser
  support" sentence ("…requires the WebCodecs API, which … all provide") and fails when the two
  disagree, so change the README and the constant together.
- Sitemap (ESCSUITE-457): the build writes `dist/sitemap.xml` (the `escapeplan-sitemap` plugin in
  `vite.config.ts`) from `SITEMAP_PATHS` in `src/lib/sitemap.ts`: the hub routes from
  `routeMeta.ts` plus `TOOL_PATHS` (`/craft/`, `/artist/`, which `launch.ts` links to). There is
  no hand-written `public/sitemap.xml`. `src/lib/sitemap.test.ts` reads `App.tsx`'s route tree
  (leaving out the `*` catch-all and the `index.html` redirects) and fails when it and the list
  disagree. A hub page's `<lastmod>` is a day (`YYYY-MM-DD`) from the committed manifest
  `src/lib/sitemap-lastmod.json` (ESCSUITE-490), which lists per page the date it last changed,
  its source files (relative to `apps/plan`) and a SHA-256 of them. `scripts/sitemap-lastmod.test.mjs`
  (`pnpm test:scripts`, run in CI) fails when a page's files no longer match its hash, so a page
  cannot change without its date moving: run `pnpm sitemap:stamp`, which gives each changed page
  today's UTC date and its new hash, and commit the manifest. The date is the day the change was
  stamped, so it can be a few days before the change reaches the site. `PAGE_LASTMOD` in
  `sitemap.ts` is typed as a record of every hub route, so a new route without an entry does not
  compile, and `sitemap.test.ts` checks each entry's shape. The build no longer reads git: the
  dates used to be the last commit's, but Vercel builds from a shallow clone, where that history
  is cut off, and production listed every page with no `<lastmod>`. The manifest gives the same
  dates in any clone, at any depth, and keeps the Turbo cache honest (it is one of the hub's own
  sources). `apps/e2e/tests/production/sitemap-lastmod.spec.ts` checks every hub page in the
  built `sitemap.xml` carries one. The tools never get one: their sources are other packages',
  which the hub's Turbo-cached build would not notice change. `robots.txt`
  (still in `public/`) names `https://escapesuite.tech/sitemap.xml`.

## Design (ESCSUITE-493)

The hub is built on the Bonham Technologies design system (the parent brand at bonham.tech): warm
paper and ink, Archivo for text, IBM Plex Mono for technical content only (code), square corners,
hairlines, open columns under a rule instead of boxed cards, no shadows or gradients. Safety
orange (`--signal-fill`, text on it `--signal-on`) is the action colour: one primary button per
view (the hero's "Start recording"); every other button is outlined. Focus rings are blue
(`--focus-ring`).

ESCAPE Suite's own identity inside that system (owner, 2026-11-17):

- **Accent: teal** (`--accent`, `#0f6b70` Daylight, `#6cc7c9` Night): the square in the lockup,
  icons, link underlines, list markers and the frame's corners. It never fills a button.
- **Motif: the frame.** A recording frame with its picture-in-picture panel and the timeline's
  panels under it: the drawing in the hero (`.frame` in `Home.module.css`, coloured from tokens),
  and the favicon.
- **Lockup:** accent square, `ESCAPE SUITE`, "by Bonham Technologies". The parent's name sits
  beside the home link, not in it, so the link's visible text stays "ESCAPE Suite" (ESCSUITE-334).
  There is no logo mark.
- The parent's terrain imagery and forest green stay on bonham.tech and are not used here.

Tokens live in `apps/plan/src/index.css` and keep the names the shared components read
(`--bg-primary` ground, `--bg-secondary` surface, `--bg-tertiary` raised or sunken, `--text-*`,
`--border`, `--accent`), so `ThemeToggle` and `ErrorBoundary` follow the palette without a change
to `packages/shared`. Night is `:root` and Daylight is `:root[data-theme="light"]`, as the shared
theme module switches them. ESCAPECRAFT and ESCAPEARTIST keep their own look.

Fonts are self-hosted from `apps/plan/src/assets/fonts/` (latin subsets, SIL Open Font License;
the licences are served from `/licenses/` and named in `NOTICE`). `public/og.png` is
`apps/plan/tools/og.html` rendered in Chromium at 1200 × 630.
