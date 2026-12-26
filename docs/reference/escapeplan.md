<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# ESCAPEPLAN (apps/plan)
- React Router for client-side routing
- Landing page & legal pages only — no accounts, no backend
- In production: serves CRAFT at `/craft/` and ARTIST at `/artist/`
- `/limitations` (ESCSUITE-402): "Known limitations, and how to check your recordings stay on your device". The list is
  data in `src/pages/Limitations/limitationsData.ts`, each entry with its source doc, file, ticket or
  ruling (a unit test fails on an entry with none); the page reuses `Legal.module.css` and links
  to `apps/e2e/tests/production/network-silence.spec.ts`. Linked from the footer and the README.
  Served in the combined deploy by its own `vercel.json` rewrite, like `/privacy`. Change an
  entry when its source changes; the analytics wording is the owner's to approve.
- Footer (`src/components/Layout/Layout.tsx`): the legal pages, known limitations, GitHub and
  sponsorship links; a "More from Bonham Technologies:" row (ESCSUITE-557) linking the other
  product sites (unvarnish.tech, corelata.tech, coglossa.tech) and bonham.tech, listed in
  `SIBLING_SITES`; and the copyright line. Never list Utah Neat: it is kept apart from the Bonham
  Technologies brand. The row is in every page's pre-rendered HTML
  (`apps/e2e/tests/production/prerender.spec.ts`). If a shared design-system footer lands (UNVAR-73,
  CRL-122, CGL-104), move the row to it.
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
  and `/artist/`, beside the words that say the tools need JavaScript. The home page's calls to
  action (the hero's two and the tool cards') are links to the same two paths (`toolUrl()`), so the
  served HTML carries their addresses and they work before the script runs (ESCSUITE-678);
  `trackToolLaunch()` reports the click from their `onClick`.
  Tests: `src/lib/prerender.test.ts`, `src/entry-server.test.tsx` (every page renders its H1 and
  text, and hydrating each one logs nothing and keeps the same nodes),
  `src/components/Layout/CopyrightYear.test.tsx`, `src/main.test.tsx` (both paths), and
  `apps/e2e/tests/production/prerender.spec.ts` (the raw HTML of `/`, `/limitations`,
  `/privacy`, `/terms` and the `/docs` pages has its H1 and a body sentence in a `#root` that names that page; in the browser, with the app's script held
  back and then released, each hydrates with no console error or warning, keeps the served `<h1>`
  node and does not move it).
- One script per page (ESCSUITE-673): the landing bundle holds Home, the not-found page, the layout
  and the docs page's frame (`DocPage`); Privacy, Terms, Limitations and every user doc are each a
  chunk of their own, so a visit to `/` downloads none of their text. `src/routes.ts` gives each page
  a `load`, and `src/lib/pages.ts` keeps what has loaded.
  - *First page of a visit.* The page's HTML carries a `<link rel="modulepreload">` for its script
    (`/` and `404.html` have none). `main.tsx` waits for it before it hydrates, so nothing is blanked.
    It waits with `.then`, never a top-level `await`: the chunks import the entry script, so that
    would deadlock.
  - *A page opened from a link.* `HubPage` waits on the chunk under the layout's `<Suspense>`, which
    the server render has too. The router's navigations are transitions, so the old page stays until
    the new one is ready, and the head changes with the page.
  - *A chunk that cannot be fetched* (a tab left open over a deploy). From a link: the browser loads
    that page in full. On the first load: the page stays as the build rendered it, and the header,
    theme button and links work. `HubPage` then waits on a promise that never settles, because a
    rejected one would replace the page with the error panel. React cannot move on from markup it
    never hydrated, so when the visitor leaves such a page the layout changes the key of its
    `<Suspense>`, and waits above it (`leavingStalled`) so that no empty page shows meanwhile. A
    later visit to that page asks for the chunk again. At an address served another page's HTML
    (`/Privacy` gets the not-found page) there is nothing to hydrate, so what was served stays.
  - *The build's checks.* `build.manifest` is on for `tools/prerender.mjs`, which reads and then
    deletes it; `pageChunks` (`src/lib/pageChunks.ts`) follows its static imports and fails the build
    when a page has no script of its own, shares it with another page or has it loaded by the landing
    page. `node scripts/bundle-size.mjs --check` then holds the landing page's JavaScript under its
    ceiling (`performance-benchmarks.md`, "Bundle sizes"). `cssCodeSplit` is off: one stylesheet,
    linked in every page's head, so no page shows before its styles.
  - Tests: `src/lib/pages.test.tsx`, `src/lib/pageChunks.test.ts`, `src/main.test.tsx`, and in a
    browser `apps/e2e/tests/production/page-chunks.spec.ts` (preloads, what the landing page
    requests, slow and refused chunks, offline).
- Structured data (ESCSUITE-465): `index.html`'s JSON-LD block ships on every route. Its
  `operatingSystem` comes from `SUPPORTED_BROWSERS` in `src/lib/routeMeta.ts`, which
  `applyRouteHead` writes into each route's HTML (the build fails if the block or the field is
  missing). `src/lib/routeMeta.test.tsx` reads the browser list from the README's "Browser
  support" sentence ("…requires the WebCodecs API, which … all provide") and fails when the two
  disagree, so change the README and the constant together. Its `softwareVersion` (ESCSUITE-556)
  is the umbrella release's version, the higher of `apps/craft` and `apps/artist`'s package
  versions (`suiteVersion`, the rule `standalone-release.yml` names the release by), which
  `vite.config.ts` reads at build time and `applyRouteHead` writes in place of `index.html`'s
  `0.0.0` placeholder. `downloadUrl` (the latest release) and `sameAs` (the GitHub repository)
  are fixed in `index.html` and must equal `DOWNLOAD_URL` and `REPOSITORY_URL`.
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
- User docs (ESCSUITE-558): every Markdown file in the repo's `docs/user/` is a hub page,
  `README.md` at `/docs` and `<name>.md` at `/docs/<name>` (lower case, digits and hyphens), and
  the same files are what GitHub shows. The Vite plugin in `src/lib/userDocs.ts` (wired up for both
  `vite.config.ts` and `vitest.config.ts` by `vite.user-docs.ts`, which reads the files from disk)
  renders each one at build time with `renderUserDoc` (`src/lib/markdown.ts`, on `marked`) and
  serves the list as the module `virtual:user-docs` (`{ path, load }`) and each doc as a module of
  its own, `virtual:user-docs/docs/<name>` (`{ title, html }`), which only that `load` imports.
  It runs in the client build and in the pre-render build, so the pre-rendered page and the
  hydrated one are the same HTML. `markdown.ts` is imported only by the plugin and by tests, so
  `marked` never ships to the browser (`apps/e2e/tests/production/docs.spec.ts` checks every chunk
  the page loads). The renderer: the file's one `#` heading is the page's H1 and is left out of the
  body (none, or two, fails the build); raw HTML, block or inline, is shown escaped; a link whose
  URL is not `http(s):`, `mailto:`, `#…` or a path on the hub renders as its text alone (a path is
  checked as the browser reads it, so `/\host` and `\\host`, which a browser takes for `//host`,
  are left inert too); images fail the build (none are served yet); a heading whose anchor would be
  one of the layout's own ids (`main`, `root`) fails the build; headings get GitHub's anchors (the heading "The shared `file://` origin" is
  `#the-shared-file-origin`, repeats numbered `-1`, `-2`); tables go in a `div.doc-table` that
  scrolls sideways on a narrow screen. A link to the hosted hub itself (exactly the origin
  `https://escapesuite.tech`, so not `http:`, `www.` or another port) is written origin-relative
  (`/craft/`, `/limitations#…`), so a self-hosted, intranet or preview copy keeps the reader on
  itself (ESCSUITE-636); the offline file keeps it absolute, and canonical and `og:url` tags are
  untouched. Relative links are resolved from the file as GitHub does:
  one to another user doc goes to its `/docs` page, one to any other repo file to that file on
  GitHub (`REPO_BLOB_URL`, `main`), and the plugin fails the build, naming the file, when a
  relative link points at no file. `pages/Docs/DocPage.tsx` shows a doc in the Legal pages' layout
  (`Legal.module.css`, plus `DocPage.module.css`) with `dangerouslySetInnerHTML`. Adding a page
  takes a file in `docs/user/`, its `PAGES` entry in `src/routes.ts` (`load: doc('/docs/<name>')`),
  its `ROUTE_META` entry, its `PAGE_MODULES` entry in `src/lib/pageChunks.ts` (a missing one does
  not compile), its `sitemap-lastmod.json` entry (sources: the `.md` file, `markdown.ts` and
  `DocPage.tsx`) and its `vercel.json` rewrite and trailing-slash redirect; `src/routes.test.ts` fails while a doc and
  the routes disagree. `turbo.json` lists `../../docs/user/**` as an input of the hub's `build`,
  `test:run` and `test:coverage`, which would otherwise hit the cache after a docs-only edit. The
  header links to `/docs` before GitHub. `docs/AIR-GAPPED.md` is now a pointer to
  `docs/user/offline.md`. Tests: `src/lib/markdown.test.ts`, `src/lib/userDocs.test.ts`,
  `src/pages/Docs/DocPage.test.tsx`, `src/entry-server.test.tsx`, and
  `apps/e2e/tests/production/docs.spec.ts` (each page with no JavaScript, the trailing-slash
  redirects, the sitemap) and `apps/e2e/tests/regressions/ESCSUITE-636.spec.ts` (no page links
  the hosted site).
- Offline docs file (ESCSUITE-588): the same user docs in one HTML file, which the umbrella
  release carries as `ESCAPESUITE-docs-<version>.html` (and a `-latest` alias) beside the offline
  ESCAPECRAFT and ESCAPEARTIST files. `offline-docs.ts` (run by Node directly, so it and what it
  imports are erasable TypeScript; in `tsconfig.node.json`) writes `dist-docs/docs.html`; the root
  `pnpm build:standalone` runs it as `pnpm --filter=@escapesuite/plan run build:offline-docs`.
  The page is `renderOfflineDocs` (`src/lib/offlineDocs.ts`): `loadUserDocs(source,
  { singleFile: true })`, so `renderUserDoc` gives each heading the id `<slug>--<GitHub anchor>`
  (`index` for `README.md`), points a link to another user doc at `#page-<slug>` or
  `#<slug>--<anchor>`, and a root-relative link at `https://escapesuite.tech`; the hub's render is
  unchanged without the option. Pages run index first, then in the order the index links them,
  then the rest by file name in code-point order; each is a `<section>` whose `<h1 id="page-<slug>">`
  is its title, after a contents `<nav>`. One inline `<style>`, no script, nothing loaded; the CLI
  adds the offline policy from `scripts/offline-csp.mjs` with no hashes (`script-src 'none'`).
  The build fails on an id used twice or a `#` link that lands nowhere. No date or version inside,
  so it rebuilds byte for byte and `scripts/compare-builds.mjs` checks it with the apps. Tests:
  `src/lib/offlineDocs.test.ts`, `scripts/offline-docs.test.mjs` (the real file, the release
  wiring) and `apps/e2e/tests/standalone/offline-docs.spec.ts` (opened from disk, offline).
- The app guides (ESCSUITE-586): `recording.md` (ESCAPECRAFT), and `editing.md`, `captions.md`,
  `remove-silences.md` and `export.md` (ESCAPEARTIST), listed in `docs/user/README.md`. CRAFT's
  Recording Tips link to `/docs/recording` and ARTIST's shortcut sheet to `/docs/editing`, which
  links to the other three ARTIST pages; the apps keep their short help text. Besides the steps
  above, a new page goes into the exact path lists of `routes.test.ts`, `lib/sitemap.test.ts`,
  `lib/routeMeta.test.tsx`, `lib/userDocs.test.ts`, `entry-server.test.tsx`,
  `scripts/build-all.test.mjs`, and the production e2e specs (`docs`, `prerender`, `not-found`,
  `route-heads`, `sitemap-lastmod`, `offline`) and `accessibility/core.spec.ts`.
- The privacy page and FAQ (ESCSUITE-587): `privacy.md` (`/docs/privacy`, "What stays on your
  device") says in plain words what "nothing leaves your machine" covers and where it stops, and
  links `docs/THREAT-MODEL.md` and `/privacy` rather than restating them; `faq.md` (`/docs/faq`)
  answers the common questions, each from the README, Known limitations or the privacy notice.
  Both are privacy wording: a change to either is owner-merge, and keeps to what the code, the
  threat model and the privacy notice say.
- How-to videos on docs pages (ESCSUITE-641): `docs/user/videos.json` may give a page one video,
  played from a `docs-videos-v<N>` GitHub release only when the reader presses play, with its
  poster and captions in `public/docs-media/<id>/` (never precached) and its transcript as page
  text. `src/lib/docVideos.ts` checks the manifest and renders the player; `loadUserDocs` puts it
  inside that page's `html` only (no new key on any doc), and takes `videos: 'player' |
  'transcript'`: `singleFile` and the intranet build (`analyticsSwitch()` off) get the transcript
  alone. Four pages have one: `/docs/getting-started` (`plan-open-the-tools`, ESCSUITE-642),
  `/docs/recording` (`craft-record-your-screen`, ESCSUITE-643), `/docs/editing`
  (`artist-edit-a-video`) and `/docs/export` (`artist-export-a-video`, both ESCSUITE-644).
  Manifest format, checks, hosted policy and the owner's release steps: `docs/reference/howto-videos.md` § On a docs page.

## Design (ESCSUITE-493)

The hub is built on the Bonham Technologies design system (the parent brand at bonham.tech): warm
paper and ink, Archivo for text, IBM Plex Mono for technical content only (code), square corners,
hairlines, open columns under a rule instead of boxed cards, no shadows or gradients. Safety
orange (`--signal-fill`, text on it `--signal-on`) is the action colour: one primary button per
view (the hero's "Start recording", `.btnLinkPrimary` in `Home.module.css`); every other button is outlined. Focus rings are blue
(`--focus-ring`).

ESCAPE Suite's own identity inside that system (owner, 2026-11-17):

- **Accent: teal** (`--accent`, `#0f6b70` Daylight, `#6cc7c9` Night): icons, link underlines, list markers and the frame's corners. It never fills a button.
- **Motif: the frame.** A recording frame with its picture-in-picture panel and the timeline's
  panels under it: the drawing in the hero (`.frame` in `Home.module.css`, coloured from tokens),
  and the mark.
- **Mark** (ESCSUITE-613): "Frame", four white corner brackets around a square on teal `#0f6b70`,
  the favicon and install icon of the hub, CRAFT and ARTIST alike. One source,
  `packages/shared/brand/escapesuite-mark.svg`; the icons are generated from it
  (`vercel-deployment.md`, "App icons").
- **Lockup:** the mark (24 px, `aria-hidden`, its own colours in both themes), `ESCAPE SUITE`,
  "by Bonham Technologies". The parent's name sits beside the home link, not in it, so the link's
  visible text stays "ESCAPE Suite" (ESCSUITE-334).
- The parent's terrain imagery and forest green stay on bonham.tech and are not used here.

Tokens live in `apps/plan/src/index.css` and keep the names the shared components read
(`--bg-primary` ground, `--bg-secondary` surface, `--bg-tertiary` raised or sunken, `--text-*`,
`--border`, `--accent`), so `ThemeToggle` and `ErrorBoundary` follow the palette without a change
to `packages/shared`. Night is `:root` and Daylight is `:root[data-theme="light"]`, as the shared
theme module switches them. The accent, its hover shade and the square corners come from
`packages/shared/src/theme/tokens.css` (`--suite-*`), which `index.css` imports and ESCAPECRAFT and
ESCAPEARTIST read too (ESCSUITE-544), so change them there; `src/themeTokens.test.ts` fails if the
hub spells its own. The tools keep their own backgrounds, type and other colours.

Fonts are self-hosted from `apps/plan/src/assets/fonts/` (latin subsets, SIL Open Font License;
the licences are served from `/licenses/` and named in `NOTICE`). `public/og.png` is
`apps/plan/tools/og.html` rendered in Chromium at 1200 × 630.
