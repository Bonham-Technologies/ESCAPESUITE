<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Vercel Deployment

The monorepo deploys to Vercel with automatic preview deployments:

| Branch | Domain | Purpose |
|--------|--------|---------|
| `main` | escapesuite.tech | Production |
| `dev` | escapesuite.dev | Development/staging |
| PRs | `*.vercel.app` | Preview deployments |

**Output Structure:**
```
dist/
├── index.html        # ESCAPEPLAN (home page head)
├── privacy/index.html # ESCAPEPLAN with /privacy's head (also terms/, limitations/)
├── 404.html          # Not-found page (status 404)
├── craft/index.html  # ESCAPECRAFT (single file)
└── artist/index.html # ESCAPEARTIST (single file)
# plus sw.js, manifest.webmanifest and the mark's icons (icon.svg, favicon.ico,
# apple-touch-icon.png, icon-192/512.png, icon-maskable-512.png) at /, /craft/ and
# /artist/ (offline support and app icons, see "Offline after the first visit" below)
```

`pnpm build:deploy` then copies `dist/` to `.vercel/output/static/` and writes
`.vercel/output/config.json` (Vercel's Build Output API), which carries the per-route
Content-Security-Policy ("Content-Security-Policy per route" below). Vercel deploys that directory
(`outputDirectory: "dist"` no longer decides what ships) and still applies `vercel.json`'s headers,
redirects and rewrites to it. Both directories are gitignored. CI deploys with `vercel build` then
`vercel deploy --prebuilt` (`docs/reference/ci-cd-pipeline.md`): when the build command leaves
`.vercel/output/config.json`, the CLI's static builder takes that directory as Build Output API v3
and the CLI merges `vercel.json`'s routes after the build's own `continue` header routes. The build
replaces only `static/` and `config.json` there, so the `builds.json` the CLI wrote before running
it survives for `vercel deploy --prebuilt`'s failed-build and target checks. `vercel build` writes
the merged route list back to `.vercel/output/config.json`, the file `vercel deploy --prebuilt`
uploads, and CI's deploy job runs `scripts/verify-vercel-output.mjs` on it between the two: it fails
the deploy unless the three CSP routes are there, `continue`, ahead of the first `handle` entry and
of every route that ends routing, no other route sets a CSP, no `script-src` allows
`'unsafe-inline'`, every page's inline scripts are hashed in the policy that serves it, and the CRAFT
and ARTIST pages are present. The CLI is pinned (`vercel@68.4.0`, the version whose merge this was
checked against); bump it on purpose and watch that step.

That gate proves what is uploaded, not what Vercel serves. After the deploy (and the preview-URL
comment), the job's "Verify the live CSP on the deployment" step runs
`scripts/verify-live-csp.mjs` (ESCSUITE-550): it requests `/`, `/craft/` and `/artist/` and fails the
job unless each answers 200 with exactly one `Content-Security-Policy` (header lines are counted from
the raw response, and a comma-joined policy list counts as several) whose `script-src` lists
`'sha256-…'` hashes and no `'unsafe-inline'`, and unless `/craft/` and `/artist/` each carry exactly one
`Connection-Allowlist` header that parses as a Structured Field and equals the pinned
`(response-origin)` (ESCSUITE-512, below). A fresh deployment gets a few retries (6 tries, 5 s
apart). Redirects are not followed, so production is checked on its canonical host,
`https://escapesuite.tech` (`www.escapesuite.tech` answers 308 to the apex). A preview is checked on its deployment URL, which sits behind Vercel
Deployment Protection: with the optional `VERCEL_AUTOMATION_BYPASS_SECRET` secret (the project's
"Protection Bypass for Automation" value, in the `preview` Environment's secrets) the script sends it
as `x-vercel-protection-bypass`; without it the preview check is skipped with a `::notice::` line and
the job stays green. No new secret is required. `ci-status` only warns on a failed `deploy`, so a
failure here marks the deploy job red without blocking the merge. It does fail the CI run, though,
and Standalone Release runs only after a successful CI run, so on `main` that commit gets
no standalone release until the failed job is re-run and passes. Tests:
`scripts/verify-live-csp.test.mjs`.

`scripts/build-all.mjs` (`pnpm build:deploy`) refuses to publish: if `turbo build` left any of
ESCAPEPLAN, ESCAPECRAFT or ESCAPEARTIST with an empty or missing `dist`, it exits non-zero
naming the app instead of assembling and reporting success on a half-shaped `dist/`.

## Rewrites and the 404 page

`vercel.json` rewrites the hub's own routes (`/`, `/privacy`, `/terms`, `/limitations`) to the
hub's page, each to its own copy (`/index.html`, `/privacy/index.html`, ...), and everything under
`/craft/` and `/artist/` to that app's `index.html`. A path
that is neither a file nor one of those routes gets `dist/404.html` with status 404 (ESCSUITE-455;
before it, a catch-all sent every unknown path to the hub with status 200, a "soft 404"). `404.html`
is the hub's page, written by the hub's build with the not-found head (ESCSUITE-489: title "Page
not found — ESCAPE Suite", its own description, `<meta name="robots" content="noindex">`, and no
canonical or `og:url`), and the hub's router shows its not-found page, with links home and to both
tools, for any path it doesn't know. Before ESCSUITE-489 it was a byte-for-byte copy of
`index.html`, so dead URLs unfurled as the home page; `scripts/build-all.mjs` now refuses to publish
a `404.html` with the home page's title, description, canonical or `og:url`, or without the noindex.

**Per-route head (ESCSUITE-458).** Each hub route's HTML carries that route's own title,
description, `rel="canonical"` and `og:`/`twitter:` title, description and url before any
JavaScript runs; before, every route was served the home page's head and only `seo.ts` corrected
it after load, so search engines saw `/privacy`, `/terms` and `/limitations` as duplicates of
`/`. The heads are in `apps/plan/src/lib/routeMeta.ts`, read both by `seo.ts` (in-app navigation)
and by the `escapeplan-route-heads` plugin in `apps/plan/vite.config.ts`, which writes the copies
at build time (and serves the right head from the dev server). Titles stay at 60 characters or
fewer and descriptions at 50 to 160; CRAFT's and ARTIST's are in their own `index.html`.
Each of those files, and `404.html`, also carries its page pre-rendered in `#root`
(ESCSUITE-555; see `docs/reference/escapeplan.md`), so the served HTML holds the page's headings
and text before any JavaScript runs.
`scripts/build-all.mjs` refuses to publish when any rewrite destination is missing from `dist/`,
and `apps/e2e/tests/production/route-heads.spec.ts` reads every `sitemap.xml` route's served HTML.
`sitemap.xml` itself is written by the hub's build from its route list (ESCSUITE-457; see
`docs/reference/escapeplan.md`) and reaches `dist/` with the rest of `apps/plan/dist`. Its
`<lastmod>` dates come from a committed manifest, not git history, because Vercel's build clone is
shallow (ESCSUITE-490).

Each hub page with a trailing slash (`/privacy/`) redirects permanently (308) to its canonical
path, since the old catch-all served those too. `/index.html` is the hub's own file (200), so the
hub's router sends it to `/` instead of showing the not-found page there; likewise each page's own
copy (`/privacy/index.html` goes to `/privacy`).

The hub's route list is `PAGES` in `apps/plan/src/routes.ts`; `apps/plan/src/routes.test.ts` fails
when `vercel.json`'s hub rewrites (or its trailing-slash redirects), `routeMeta.ts` and that list
disagree, so **add a hub page's rewrite, redirect and head with the page**. `apps/e2e/scripts/serve-dist.mjs` resolves requests from `vercel.json` itself, and
`apps/e2e/tests/production/not-found.spec.ts` checks the statuses against the combined build.

## Security headers

`vercel.json` sends these on every path (`/(.*)`), except the Content-Security-Policy, which the
build writes per route (below), and the `Connection-Allowlist`, which it sends only under `/craft/`
and `/artist/` (below). `scripts/security-headers.test.mjs` pins them, and
`apps/e2e/scripts/serve-dist.mjs` serves the same headers to `pnpm test:e2e:production`.

| Header | Value | Why |
|--------|-------|-----|
| `Content-Security-Policy` | see `scripts/hosted-csp.mjs` | Only the suite's own origin may load code, media or workers; `frame-ancestors 'self'` refuses framing by other origins. `base-uri 'self'` and `form-action 'self'` (ESCSUITE-416) stop an injected `<base href>` from re-pointing relative loads and a form from posting off-site; neither falls back to `default-src`, so both are set explicitly. `script-src` is `'self'`, the SHA-256 hash of each inline script the route's pages run, and `blob:` (CRAFT's AudioWorklet module, ESCSUITE-299); never `'unsafe-inline'` (ESCSUITE-543, below). No Vercel host is allowed (ESCSUITE-459): `vercel.live` and `api.vercel.com` served only Vercel's preview toolbar, so the toolbar cannot load on preview deployments either (turn it off in the Vercel project settings to avoid CSP errors in the console) (Vercel Analytics is same-origin, `/_vercel/insights/`). `frame-src 'none'`: no page frames anything. |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` | Browsers use HTTPS only, for two years, on the host that serves the site and every name under it (ESCSUITE-459; before it, only Vercel's platform default without `includeSubDomains`). No `preload`: that is hard to undo. Vercel adds no `vercel.json` header to a redirect, so `www.`, which only redirects to the apex, still sends the platform default; the apex serves the site and sends `includeSubDomains`, which covers `www.` and every sibling subdomain once a browser has visited it. |
| `X-Frame-Options` | `SAMEORIGIN` | The same framing rule for browsers that ignore `frame-ancestors`. |
| `X-Content-Type-Options` | `nosniff` | Browsers use the declared MIME type and never sniff a file into a script or stylesheet. |
| `Referrer-Policy` | `same-origin` | Requests within the suite keep their full referrer; a request or link to any other origin, such as GitHub, sends none (the in-app outbound links already carry `rel="noreferrer"`). Stricter than the browser default `strict-origin-when-cross-origin`. |
| `Connection-Allowlist` | `(response-origin)`, on `/craft/(.*)` and `/artist/(.*)` only | CRAFT and ARTIST may connect to the site that served them and nowhere else, by any route, including those the CSP does not cover (ESCSUITE-512, below). Chromium only. |
| `Permissions-Policy` | `camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=(), browsing-topics=()` | CRAFT's capture devices are allowed for the suite's own origin only, never for a frame from another origin. Features the suite never uses are turned off. |

### Content-Security-Policy per route (ESCSUITE-543)

Every hosted page runs inline scripts: CRAFT and ARTIST are single files with their whole bundle
inlined, and every page carries the offline registration script, whose text includes the build id.
Until ESCSUITE-543 the policy therefore allowed `script-src 'unsafe-inline'`, so any script injected
into a page would have run. Now `script-src` lists the SHA-256 hash of each executable inline script
instead (a JSON-LD `<script type="application/ld+json">` never runs and needs none; a `<script src>`
is covered by `'self'`).

Those scripts change with every build, so the hashes cannot live in a committed `vercel.json`
(every app change and dependency bump would need a re-stamp), and Vercel reads `vercel.json` before
the build command runs, so the build cannot rewrite it either. Instead `scripts/build-all.mjs`, as
its last step, calls `writeBuildOutput` in `scripts/hosted-csp.mjs`:

- It hashes the built pages with `scripts/offline-csp.mjs`'s functions (the offline single-file
  builds' policy, ESCSUITE-467), including its check that each `<script>` ends where the browser's
  parser will end it; a page that fails it stops the build.
- It writes one policy per scope to `.vercel/output/config.json` as a header route with
  `continue: true`: `^/craft/.*$` (CRAFT's page), `^/artist/.*$` (ARTIST's page) and
  `^/(?!craft/|artist/).*$` (the hub: its pages, `404.html` and assets). Every path is in exactly one
  scope (Vercel matches routes case-insensitively, so `scopeForPath` does too), and `vercel.json`
  sets no CSP of its own, so every response gets exactly one policy. Every directive but the hashes
  is the one `vercel.json` sent before.
- It reads the output back (`buildOutputProblems`): every executable inline script of every page in
  `.vercel/output/static/` must have its hash in the policy of the route that serves it, and no route
  may allow `'unsafe-inline'`. Otherwise the build fails and nothing is published, so a page whose
  inline code changes (a hashed asset name, a new build id) can never ship under a policy that
  blocks it.

`apps/e2e/scripts/serve-dist.mjs` computes the same policy with the same functions from the
directory it serves, re-reading a page when it changes on disk, so the offline suite's second-build
and kill-switch copies get the policy a deploy of those bytes would. Tests:
`scripts/security-headers.test.mjs` (the directives, the scopes, a fixture build and, after
`pnpm build:deploy`, the real `.vercel/output`), `apps/e2e/scripts/serve-dist.test.mjs` (the policy
the server sends) and `apps/e2e/tests/production/hosted-csp.spec.ts` (each of `/`, `/privacy`,
`/craft/` and `/artist/` loads with zero CSP violations, its registration script runs, its header
lists every inline script's hash with no `'unsafe-inline'`, and an injected inline script is
refused).

**ARTIST adds `'wasm-unsafe-eval'` (ESCSUITE-607).** ARTIST's speech model engine compiles the
onnxruntime-web WebAssembly binary the user brings in their own model folder
(`apps/artist/docs/reference/on-device-transcription.md`). The worker that compiles it is served
from `/artist/`, so the artist route's policy governs it, and compiling WebAssembly needs
`'wasm-unsafe-eval'` in `script-src`. `HOSTED_CSP_EXTRA` in `scripts/hosted-csp.mjs` adds that one
keyword to the artist scope only: it allows WebAssembly compilation and nothing else (no JavaScript
`eval`, no new source, no network), and the binary arrives as bytes read from the picked files, not
by URL. The hub and CRAFT policies are byte for byte what they were (`scripts/security-headers.test.mjs`
pins all three; `hosted-csp.spec.ts` proves WebAssembly compiles on `/artist/` only and that no
policy allows `'unsafe-eval'`). No `.wasm` file is deployed. The offline ARTIST file adds the same keyword
(`OFFLINE_CSP_EXTRA`, `scripts/offline-csp.mjs`).

**A docs how-to video adds two `media-src` sources to the hub, only when a page carries one
(ESCSUITE-641).** `hostedCspPolicies` reads each built page's `<video>`, `<audio>`, `<source>` and `<track>`
`src` (`releaseVideoSources`). Where a hub page plays a video from the project's
`docs-videos-v<N>` GitHub releases, the hub scope's `media-src` gains
`https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/` and
`https://release-assets.githubusercontent.com`, appended through the per-scope extra (GitHub
redirects the download to its asset host, and CSP checks both). No other directive changes, CRAFT
and ARTIST never get them (a release video on their pages fails the build, as does any other
off-site media `src`), and with no such page every policy is byte for byte what it was. The
read-back (`buildOutputProblems`, `scripts/verify-vercel-output.mjs`) fails on the sources missing
where a route serves a page with a video, present where none does, or in any other directive.
The intranet build renders transcripts only and fails if a built page carries a release video, so
its server configs never gain them. Details: `docs/reference/howto-videos.md`.

To check a deployment by hand: `curl -sI https://escapesuite.tech/craft/ | grep -i content-security`
(`www.` only redirects to the apex, so query the apex or add `-L`)
shows `script-src 'self' 'sha256-…' 'sha256-…' blob:` (on `/artist/`, followed by `'wasm-unsafe-eval'`).

### Connection-Allowlist on CRAFT and ARTIST (ESCSUITE-512)

`Connection-Allowlist` ([W3C Connection Allowlists](https://w3c.github.io/connection-allowlists/),
shipped in Chrome 152) names every endpoint a document or worker may connect to at all, and the
browser blocks any other connection before it is made. The CSP's `connect-src 'self'` already
covers `fetch`, XHR, WebSockets and `sendBeacon`, but CSP does not cover every way a page reaches
the network: navigations (a link, `window.open`, `location`), DNS prefetch and preconnect, and
WebRTC fall outside it. The allowlist covers all of them.

- **Value.** `(response-origin)`: the origin that served the response, nothing else. Redirects and
  WebRTC are blocked by default, and the value leaves both blocked (no `redirects=allow`, no
  `webrtc=allow`). No `report-to`: a report endpoint would itself be a network call.
  `data:`, `blob:` and `about:` URLs are never blocked.
- **Where.** `vercel.json` sends it on `/craft/(.*)` and `/artist/(.*)`: each app's page, its
  `sw.js` (a service worker's allowlist must cover every page it controls, and this one is the
  same) and ARTIST's `decodeWorker-*.js`. A `blob:` worker, such as CRAFT's recorder workers,
  inherits its page's. The hub sends none: it links out (GitHub, sponsors, releases), and the
  allowlist blocks a link to another origin. The offline single-file builds cannot send headers
  (`file://`); their CSP `<meta>` is what limits them.
- **What it blocks, checked in Chromium.** A link or `window.open` to another origin, from CRAFT or
  ARTIST, opens an error page (`net::ERR_NETWORK_ACCESS_REVOKED`) and never reaches that origin.
  So **CRAFT and ARTIST must not link off the site**: their links today are the hub (`/`), the
  Known limitations page (`/limitations#…`) and ARTIST (`/artist/`), all same-origin and none
  redirected. A link to another site, or to a path `vercel.json` redirects (`/craft` without the
  slash, say), needs its URL pattern added to the value (or `redirects=allow`) on purpose.
  ARTIST's `?video=` and `LOAD_VIDEO` already admit only same-origin URLs (`connect-src 'self'`);
  in Chromium, one that answers with a redirect now fails too. A deployment that points CRAFT's
  `VITE_EDITOR_URL` at another origin must add that origin here.
- **Fails closed.** Chromium blocks every connection, the page's own origin included, when the
  value is not a valid Structured Field (RFC 9651), for example with single quotes or a missing
  parenthesis. So `scripts/connection-allowlist.mjs` pins the value and parses it:
  `scripts/security-headers.test.mjs` tests the parser on valid and malformed fields and checks
  `vercel.json`'s value, and `scripts/verify-live-csp.mjs` parses the value the deployment serves.
- **Browsers.** Chrome, Edge and other Chromium browsers from 152 enforce it. Firefox and Safari
  ignore the header; there the CSP is the limit, as before.

Tests: `scripts/security-headers.test.mjs`, `apps/e2e/scripts/serve-dist.test.mjs` (the server sends
it) and `apps/e2e/tests/production/connection-allowlist.spec.ts`: from each app, with the CSP
bypassed so the allowlist alone is tested, `fetch`, a WebSocket, `sendBeacon`, a `blob:` worker's
`fetch` and an `RTCPeerConnection` reach nothing on another origin; a link to another origin does
not open; and every link in the app, and CRAFT's "Open Editor", still opens.

To check a deployment by hand: `curl -sI https://escapesuite.tech/craft/ | grep -i connection-allowlist`.

**Embedding.** The integration API's hosts frame CRAFT and ARTIST from the same origin (cross-origin
framing of the hosted site is already refused by `frame-ancestors 'self'`). A same-origin iframe
counts as `self`, so its camera, microphone and screen capture keep working with no `allow`
attribute needed (`apps/e2e/tests/integration/host-embedding.spec.ts` sets none). A self-hosted
build served without these headers is unaffected.

## Self-hosted server configs (ESCSUITE-608)

`pnpm build:intranet` (`scripts/build-all.mjs --intranet`) builds this layout with
`VITE_ANALYTICS=off`, skips `.vercel/output`, and writes `dist-server/nginx.conf`,
`dist-server/Caddyfile` and `dist-server/apache.conf` (git-ignored). The user steps are in
`docs/user/offline.md`, "The combined build on an internal static host". Before writing the
configs it fails if a page or script still carries the analytics runtime (ESCSUITE-608) or if a
built user guide page (`dist/docs/**.html`) has an `<a href>` on `https://escapesuite.tech`
(ESCSUITE-636; canonical and `og:url` tags may name it). Both checks are in
`scripts/intranet-build.mjs`.

- **One source.** `scripts/server-headers.mjs` reads `vercel.json` (headers, redirects, rewrites)
  and the built pages' CSP (`hostedCspPolicies`, the same values the Vercel build output carries)
  into one plan, adds Vercel's platform default `Cache-Control: public, max-age=0,
  must-revalidate` where `vercel.json` sets none (the live site sends it on pages and 404s), and
  emits the three configs from that plan. `modelResponse()` says what the hosted site answers for
  any path: redirects first, query kept; then the file; then the first rewrite whose destination
  exists; else `404.html` with 404.
- **Drift is pinned by reading the configs back.** `scripts/server-config-readback.mjs` interprets
  each emitted file (strictly: an unknown line, an `add_header` inside an nginx `location`,
  `expires` or `<IfModule>` throws) and answers every path the way that server would. A path on
  which two Caddy matchers or Apache `<LocationMatch>` sections in one list set the same header is
  reported too (ESCSUITE-625): the generator keeps them disjoint, so the value never depends on
  their order.
  `scripts/server-headers.test.mjs` compares its answers with `modelResponse()` over every built
  file and a fixed list of routes, redirects and misses, compares the model with
  `apps/e2e/scripts/serve-dist.mjs`'s headers, and proves a header added to `vercel.json` reaches
  all three configs. `pnpm build:intranet` runs the same comparison on the real build and fails
  on any difference.
- **Server semantics the emitters handle.** nginx: an `add_header` in a `location` drops every
  inherited one, so each header is a `map` on the request path and every `add_header ... always`
  sits at server level; `absolute_redirect off` keeps `Location` relative, as Vercel's is. Caddy
  2.6 has no query placeholder that is empty without a query, so each redirect is emitted twice;
  `handle_errors` repeats the headers so a 404 carries them too. Apache:
  `Header always set` in `<LocationMatch>` blocks and mod_rewrite `[NC,R=308,L]` redirects.
- **One path picks the page and its headers (ESCSUITE-619).** Each server routes on the
  normalized path (percent-decoded, slashes merged, dot segments resolved; `normalizePath()`), and
  the headers follow that same path, so a page gets its own scope's headers however its path is
  spelled: `/%63raft/`, `//craft/` and `/x/../craft/` are ESCAPECRAFT under CRAFT's CSP and
  `Connection-Allowlist` on all three servers, `/craft%2F` is too on nginx and Caddy (Apache answers
  it with its 404 page, below), and `/craft/%2e%2e/` is the hub under the hub's. nginx's maps
  key on `$uri`, read once by a server-level `set` before `try_files` or `error_page` change it
  (nginx keeps a map's value for the request); ESCSUITE-608 keyed them on `$request_uri`, the
  path as sent, so those spellings got another scope's headers. Caddy cleans the path before
  `path_regexp` matches it, keeping a trailing slash only where the decoded path has one
  (`/craft/.` is `/craft`, so it redirects to `/craft/`). Apache normalizes before `<LocationMatch>` and mod_rewrite, and the
  config states `AllowEncodedSlashes Off`. The read-back models each server's normalization and
  `conformancePaths()` adds percent-encoded, doubled-slash and dot-segment spellings, some
  climbing from one scope into another; a map on `$request_uri` fails it.
- **Control characters, NUL and paths above the root (ESCSUITE-624).** Decoded paths reach each
  server's regex engine, and the three read `.` and `$` differently: nginx's PCRE lets `$` match
  before a final line feed and `.` match no line feed; Caddy's Go regexp lets `.` match no line feed
  and folds case by Unicode (`/arti%C5%BFt/`, with U+017F, the long s, is ESCAPEARTIST); Apache
  runs PCRE with DOTALL and DOLLAR_ENDONLY (httpd's default `RegexDefaultOptions`), as the model
  reads paths. So `/craft%0A` is nginx's redirect to `/craft/`, `/artist/sw.js%0A` is ARTIST's page
  with nginx's `no-cache`, and `/craft/%0Afoo` is CRAFT's page on nginx and Caddy where Apache
  redirects it; each is under its own scope's headers, because the scope prefixes hold no `.` or
  `$`. Refusals differ too: a `..` above the root is a 400 on nginx and Apache, and Caddy drops it
  (`/../craft/` is `/craft/`); an encoded NUL is a 400 on nginx, Apache's 404 page, and an ordinary
  character on Caddy, which fails with a 500 where it reaches `file_server`; a `%` that is not an
  encoding is a 400 on all three. nginx's 400 carries only the headers its maps give an empty
  `$uri` (the hub's CSP and the default `Cache-Control`), Caddy's and Apache's none. The
  read-back matches each regex as its server's engine does (`engineRegex()`), answers each refusal
  as its server does, and `conformancePaths()` checks every one of these classes; the configs
  themselves are unchanged. The expected answers stay independent of the generator's regexes: on
  a printable-ASCII path the model's own `matchesPath()` decides, and only the other paths use the
  engine model (`engineMatches()`, built from those regexes), which `serverConfigProblems()` holds
  to `matchesPath()` on every printable-ASCII conformance path, rule by rule.
- **The emitters refuse what they cannot express exactly**: overlapping rules for one header,
  `has`/`missing` conditions, path parameters, and characters a server would read as syntax
  (`%` or `"` for Apache, `$` or `"` for nginx, `{` for Caddy). A `vercel.json` change that needs
  one fails `pnpm test:scripts` until the emitter learns it.
- **Known differences.** Every rule matches without regard to case; on the live site `/CRAFT/`
  answers 404 with the hub's policy, so Vercel does not. The model and the configs answer the
  normalized path; how Vercel answers `/%63raft/`, `/x/../craft/` or a control character is not
  modelled, and the servers' own answers to control characters, NUL, Unicode case and paths above
  the root are the ones above. Apache
  serves a 404 through `ErrorDocument` as an internal request for `/404.html`, so a miss gets that
  page's `Cache-Control` (`APACHE_NOT_FOUND_HEADERS`), and it answers a path that still holds `%2F`
  once its dot segments are resolved (`/craft%2F`, not `/x%2Fy/../craft/`) with that 404 page
  under that page's headers, where nginx and Caddy decode it (the read-back's `serverPath()` and
  the tests model both, and Caddy's trailing slash above).
- **Checked with real servers.** nginx 1.24.0, Caddy 2.6.2 and Apache 2.4.58 served a real
  `pnpm build:intranet` output with its emitted configs, and every built file, route, redirect
  and miss answered with the status, `Location`, file and headers `modelResponse()` gives
  (Apache's mod_rewrite makes `Location` absolute on the server's own origin: the same target).
  For ESCSUITE-619 the same three served a real `pnpm build:intranet` output and a fixture tree,
  every `conformancePaths()` entry was requested with `curl --path-as-is`, and each answer matched
  both the model (with Apache's two differences above) and the read-back; the ESCSUITE-608 nginx
  config failed it on 16 of the new spellings. For ESCSUITE-624 the same three were sent the
  control-character, NUL, above-root, stray-`%` and Unicode-case paths, on a fixture tree and on a
  real build: no answer differed from the read-back or from each server's expected answer. On the
  fixture, the ESCSUITE-619 read-back had no expected answer for 59 server/path pairs and a
  different one for 23 more. CI has none of these
  binaries, so it runs only the read-back.
- **`scripts/verify-headers.mjs`** checks a running copy: each app, each service worker, both
  slashless redirects and a 404, with `scripts/verify-live-csp.mjs`'s CSP and
  `Connection-Allowlist` checks, or the exact CSP with `--dist`. Vercel sends no `vercel.json`
  header on a redirect, so the redirect probes check only status and `Location`; run against
  escapesuite.tech it passes.

## Offline after the first visit (ESCSUITE-469)

After one full visit, each hosted app loads with no connection: the hub at `/`, ESCAPECRAFT at
`/craft/` and ESCAPEARTIST at `/artist/`, each on its own, in a browser with service workers.
`scripts/offline.mjs`, run by `scripts/build-all.mjs` on the assembled `dist/` (and nowhere
else: not the dev servers, the standalone single files or the headless kit), writes per app:

- **`sw.js`**, a small hand-written service worker (no dependency) whose scope is the app's own
  directory, so no `Service-Worker-Allowed` header is needed. On install it precaches that app's
  own build output (the hub: its pages and `/assets/*`; CRAFT: `index.html`; ARTIST: `index.html`
  and its `decodeWorker-*.js`, plus each app's manifest and icon). The list comes from the files
  on disk, and the cache is named `escapesuite-offline-<app>-<build id>`, the build id being a hash
  of those files' paths and bytes. A precached file is answered from the cache; a page load goes
  to the network and falls back to the cached page only when the network fails (the hub maps each
  route to its own page from `vercel.json`'s rewrites; anything else gets `index.html`). It
  answers nothing else: no other origin, nothing under `/_vercel/` (analytics are never cached or
  replayed), no file request with a query string, no media, so imported or recorded files never
  enter its cache. A page load keeps its query string (an integration URL such as
  `/artist/?video=…` included): online it goes to the network as is, offline it gets the app's
  cached page with the URL unchanged, so the app still reads its parameters; a `?video=` URL then
  fails to load with no connection, as any network fetch does. The hub's worker also passes everything under `/craft/` and `/artist/` straight
  through.
- **`manifest.webmanifest`** and the **ESCAPE Suite mark's icons** (ESCSUITE-613), so Chromium
  offers install: `icon.svg`, `favicon.ico` (16, 32 and 48 px), `apple-touch-icon.png` (180 px),
  `icon-192.png`, `icon-512.png` and `icon-maskable-512.png`, copied from
  `packages/shared/brand/icons/` (see "App icons" below). The manifest lists the SVG, 192, 512 and
  maskable icons. They are written under the kill switch too, since the pages still link them.
- A `<link rel="manifest">`, `<link>`s to the app's `favicon.ico` (`sizes="32x32"`, so browsers
  that read SVG favicons keep the page's own SVG one) and `apple-touch-icon.png`, and an inline
  registration script, right after the `<title>` of each of the app's HTML files (the hub's route
  copies and `404.html` included). The script registers
  the worker after the page's `load` event, only in a secure context, and **never inside a frame**:
  a host page that embeds CRAFT or ARTIST (`integration-api.md`) registers nothing and shows no
  note. A frame of a page whose worker a top-level visit already registered is still answered by
  it, which changes nothing online (page loads go to the network first).

**Updates.** `vercel.json` serves each `sw.js` with `Cache-Control: no-cache`. A deploy that
changes any precached file changes the build id, so the next load's update check installs the
new worker, which precaches the new files, takes over at once (`skipWaiting`) and deletes the
older caches of its own app. The page that triggered it was itself loaded from the network, so
it already is the new version; when the new worker takes over a page an older one controlled,
the page asks the worker for its build id (a `postMessage` with a reply port) and, only if it is
the page's own build id (baked into the registration script), shows a small note, "Updated to the
latest version of <app>.", with a Dismiss button, for 15 seconds. So a tab left open on the older
build, which the new worker also takes over, shows no note, and neither does any page the kill
switch takes over. A first install shows nothing. The build id is hashed with each page's offline
block left out (the block carries the id) and with `offline.mjs`'s own worker and registration
source in, so a change to either still makes a new cache. A tab left open from before a deploy loses its
old lazily loaded files exactly as it did without a worker.

**CSP.** The registration script is inline, so its hash is in each route's `script-src`
(ESCSUITE-543). `worker-src 'self' blob:` already allowed the workers; `manifest-src 'self'` is now
explicit. `scripts/security-headers.test.mjs` pins both and the `no-cache` entries.

**Kill switch.** If a worker misbehaves, deploy with the environment variable
`ESCAPESUITE_SERVICE_WORKER=off` (Vercel project settings, then redeploy; locally
`ESCAPESUITE_SERVICE_WORKER=off pnpm build:deploy`, or `node scripts/offline.mjs dist --kill-switch`
on a built `dist/`). Each `sw.js` is then a worker with no fetch handler that deletes its app's
caches and unregisters itself, and the pages no longer register one. A visitor's browser picks it
up on their next page load (the update check); pages already open keep running and are not
reloaded, so a recording in progress is never interrupted, and the load after that goes straight
to the network. Remove the variable and redeploy to turn offline support back on.

**Never delete `sw.js`.** A later change or rollback must keep shipping `/sw.js`, `/craft/sw.js`
and `/artist/sw.js` (the kill switch is how to turn offline support off). Without them the update
check fails (`/craft/*` and `/artist/*` rewrite a missing file to HTML, and `/sw.js` would 404), so
workers already installed stay registered with their old build until a kill-switch build reaches the
visitor.

**Tests.** `scripts/offline.test.mjs` (precache list, build id, cache naming, what the worker
answers and leaves alone, the kill switch, the page block). `apps/e2e/tests/production/offline.spec.ts`
loads each app, goes offline and reloads; records in CRAFT and imports and exports a WebM in
ARTIST while offline; checks analytics responses never come from the worker and the cache holds
only the app's own files; checks Chromium's installability report; serves a copy of `dist/` with
a second build id and shows the next load serves (and caches) the new files and says "Updated"
while a second tab left on the old build does not;
and runs the kill switch. `apps/e2e/tests/standalone/dist-single-file.spec.ts` fails if a
standalone HTML file ever mentions `serviceWorker` or links a manifest.

## App icons

The hub, ESCAPECRAFT and ESCAPEARTIST share one mark, the ESCAPE Suite "Frame" (ESCSUITE-613).
Its one source is `packages/shared/brand/escapesuite-mark.svg`; nothing else draws it.

- **Generated, committed.** `node scripts/generate-icons.mjs` (dev only; it needs `sharp`, a root
  devDependency no build loads) renders the icon set into `packages/shared/brand/icons/`, writes
  `icons.json` (the SHA-256 of the source and of each icon), and puts the mark as the `data:` URL
  favicon into each app's `index.html`. Run it after editing the source and commit the result.
- **Where each is used.** Every page's own favicon is that SVG `data:` URL, so the dev servers and
  the standalone single-file builds need no icon file. The hosted build (`scripts/offline.mjs`)
  copies the set into each app's directory, links `favicon.ico` and `apple-touch-icon.png` from
  every page and lists the install icons in each manifest; the service worker precaches them. The
  hub header's lockup shows the same `data:` URL (`packages/shared/brand/mark.js`, the one encoder).
- **Drift.** `scripts/brand-icons.test.mjs` fails when the source no longer matches the stamp,
  when an icon is not what the generator wrote or no longer shows the mark (its pixels are
  decoded), when a page's favicon is stale, or when a hosted page or manifest misses an icon.
- **`sharp` and its licence.** `sharp` (Apache-2.0) pulls prebuilt `@img/sharp-libvips-*`
  binaries (LGPL-3.0-or-later). They are dev-only: nothing they produce is linked into a shipped
  file, and only the PNG/ICO bytes they render are committed.
