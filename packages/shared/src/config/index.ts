// Build-time configuration.
// 'saas' (default) = hosted at escapesuite.tech (Vercel Analytics enabled).
// 'standalone' = offline single-file build (no analytics, no network).
//
// Vite inlines `import.meta.env.VITE_BUILD_MODE`, so `BUILD_MODE` is a string
// literal by the time the bundler sees it. Code that must *disappear* from a
// build rather than merely not run — the analytics runtime, see `../analytics`
// and `../bootstrap` — therefore compares `BUILD_MODE` directly, which the
// bundler can fold; the two predicates below are function calls and are opaque
// to that analysis, so they are for ordinary runtime branching only.
export const BUILD_MODE = import.meta.env.VITE_BUILD_MODE || 'saas'

// The analytics switch (ESCSUITE-608): `VITE_ANALYTICS=off` builds the hosted
// layout with no analytics runtime at all, for a team's own internal server
// (`pnpm build:intranet`). Unset or empty means on, because Vercel's build
// never sets it; each app's vite config refuses any other value
// (`scripts/analytics-switch.mjs`). Like `BUILD_MODE`, this folds to a literal
// at build time, so the analytics gates compare it directly and the bundler
// drops `@vercel/analytics` from a build where it is false. The standalone
// build has no analytics whatever the switch says.
export const ANALYTICS_ENABLED = BUILD_MODE === 'saas' && import.meta.env.VITE_ANALYTICS !== 'off'

export const isSaaSMode = (): boolean => BUILD_MODE === 'saas'
export const isStandaloneMode = (): boolean => BUILD_MODE === 'standalone'

// The version line CRAFT and ARTIST show in their help sheets (ESCSUITE-369),
// so a bug report can name the build it came from. The offline single-file
// build says so, so a stale downloaded copy is visible as one.
export const appVersionLabel = (app: string, version: string): string =>
  `${app} v${version}${isStandaloneMode() ? ' · offline file' : ''}`

// The hosted site, for a link out of the offline file. Only ever a link the
// user clicks: nothing fetches it. The offline file links to it three times:
// the network readout's two links to Known limitations (ESCSUITE-529) and the
// help sheet's one link to that app's docs page (ESCSUITE-586).
export const HOSTED_SITE_URL = 'https://escapesuite.tech'

// The hub's Known limitations page, at a section's anchor. Hosted, CRAFT and
// ARTIST share the hub's origin, so the root-relative path is right (as the
// header's "← ESCAPE Suite" link's `/` is); from the offline file it would be a
// file path, so it names the hosted site.
export const limitationsUrl = (anchor: string): string =>
  `${isStandaloneMode() ? HOSTED_SITE_URL : ''}/limitations#${anchor}`

// A page of the hub's user docs (`docs/user/<slug>.md`, ESCSUITE-586), for the
// help sheets' "full guide" link: root-relative when hosted, the hosted site
// from the offline file, exactly as `limitationsUrl`.
export const docsUrl = (slug: string): string =>
  `${isStandaloneMode() ? HOSTED_SITE_URL : ''}/docs/${slug}`

// The umbrella release also carries every user doc in one offline HTML file
// (ESCSUITE-588), named as standalone-release.yml publishes it. The offline
// builds' help sheets name it under their "Full guide" link, which needs a
// network. Text only, no link: from a file on disk, a link to a sibling file
// works only if the reader saved it beside this one under that exact name.
export const OFFLINE_DOCS_FILE = 'ESCAPESUITE-docs-<version>.html'
export const OFFLINE_DOCS_NOTE = `No internet? The full guide is also one offline file on the same GitHub release: ${OFFLINE_DOCS_FILE}.`

// True when the current document is running inside a frame (e.g. ESCAPEARTIST
// embedded in a host page). Safe to call during SSR / in workers where
// `window` does not exist.
export const isEmbedded = (): boolean =>
  typeof window !== 'undefined' && window.parent !== window

// True when the document was opened from disk (`file:`) — the released
// single-file builds, run by double-click. A relative or root-absolute URL
// such as the default `EDITOR_URL` (`/artist/`) resolves to `file:///artist/`
// there, a browser error page, so anything that navigates to a sibling app
// has to know. Safe to call where `window` does not exist.
export const isFileOrigin = (): boolean =>
  typeof window !== 'undefined' && window.location.protocol === 'file:'

// Where CRAFT sends recordings for editing. Defaults to the co-hosted
// ESCAPEARTIST build; can be overridden to point at a different host.
// Always normalised to end with a single trailing slash.
const rawEditorUrl = import.meta.env.VITE_EDITOR_URL || '/artist/'
export const EDITOR_URL = rawEditorUrl.replace(/\/+$/, '') + '/'

// True unless `VITE_EDITOR_URL` names an absolute http(s) URL — unset, `/artist/`,
// `artist/` and anything that is not a URL all resolve against whatever
// document CRAFT was opened from, which for the offline single-file build is
// not a place ESCAPEARTIST lives (ESCSUITE-259).
// (`//host/` and a hostless `https://` are not values anyone sets; the regex does not chase them.)
export const editorUrlIsRelative = (): boolean => !/^https?:\/\//i.test(rawEditorUrl)

export const editorUrl = (params?: Record<string, string>): string => {
  if (!params || Object.keys(params).length === 0) return EDITOR_URL
  const query = new URLSearchParams(params).toString()
  return `${EDITOR_URL}?${query}`
}

// How ESCAPECRAFT hands a take to an ESCAPEARTIST window that is already open
// (ESCSUITE-700): a cancelable CustomEvent with this name and `{ id }` as its
// detail, dispatched straight on that window. Only a same-origin page can do
// that, and only a same-origin editor can read the take out of the shared
// database. The editor answers on the spot by calling `preventDefault()`, so
// the sender knows at once, still inside the click, whether it has to open
// another editor instead.
export const TAKE_HANDOFF_EVENT = 'escapesuite:take-handoff'

export interface TakeHandoff {
  /** The id of the take's primary part in the shared database. */
  id: string
}

// An embedding host may name itself with `?hostOrigin=<origin>` so the app can
// address its postMessage traffic at that origin instead of '*' and ignore
// inbound messages from anywhere else.
//
// This protects the *host's* deployment — a page that frames the app also
// controls the app's URL, so a hostile framer would simply supply its own
// origin. Refusing to be framed at all is `Content-Security-Policy:
// frame-ancestors` on the deployment serving the app, not a URL parameter.
// The hosted deployment (escapesuite.tech) sends `frame-ancestors 'self'` from vercel.json;
// self-hosted builds must set their own.
//
// The value need not be a bare origin: any http:/https: value `new URL(v)`
// can parse is accepted and normalised down to its `.origin` (ESCSUITE-176) —
// a trailing slash or a path included, since a host is as likely to build
// this from `location.href` or a routed URL as to type a bare origin by
// hand. Only a value `new URL()` cannot parse at all, one with an opaque
// origin, or one on any scheme other than `http:`/`https:`, is ignored, with
// one warning per page load so a misconfigured host is noticed but a
// repeated call cannot flood the console. The parameter being absent
// entirely is the one case that stays silent — "no host named itself" is not
// a misconfiguration — so `?hostOrigin=` and bare `?hostOrigin` (a host that
// interpolated an `undefined` variable into its iframe URL, most likely)
// warn just like any other unusable value rather than being treated as
// absent (ESCSUITE-199).
let hostOriginWarned = false

export const parseHostOrigin = (
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): string | null => {
  const params = new URLSearchParams(search)
  if (!params.has('hostOrigin')) return null
  // `has()` was just true, so `get()` cannot return null here; the assertion
  // says so to the type checker without a fallback no caller can reach.
  const value = params.get('hostOrigin')!

  try {
    const url = new URL(value)
    // An opaque origin (data:, or any scheme with no authority) serialises as
    // the literal string "null" rather than throwing — accepting it would
    // hand postMessage a targetOrigin that matches a sandboxed iframe's own
    // origin, not a real host. `http:`/`https:` is also enforced explicitly
    // rather than relying on that check alone: Chromium serialises a
    // `file:` URL's origin as the non-opaque string `'file://'`, which would
    // otherwise pass — harmlessly, since no real document has that origin to
    // receive the post, but a real host is always served over HTTP(S), so
    // restricting to the schemes one can actually run from closes the gap
    // outright rather than leaning on the postMessage recipient failing to
    // exist.
    if (url.origin !== 'null' && (url.protocol === 'http:' || url.protocol === 'https:')) {
      return url.origin
    }
  } catch {
    // Falls through to the warning below.
  }

  if (!hostOriginWarned) {
    hostOriginWarned = true
    console.warn(
      `[config] ignoring invalid hostOrigin "${value}" — expected a URL such as https://host.example`
    )
  }
  return null
}

// Test seam: clears the warn-once latch so each test starts from a clean slate.
export const resetHostOriginWarning = (): void => {
  hostOriginWarned = false
}
