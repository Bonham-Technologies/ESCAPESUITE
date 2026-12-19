/**
 * The Content-Security-Policy the hosted site sends (ESCSUITE-543).
 *
 * Before ESCSUITE-543 the hosted policy was one static header in `vercel.json`
 * with `script-src 'self' 'unsafe-inline' blob:`, because every hosted page
 * runs inline scripts: ESCAPECRAFT and ESCAPEARTIST are single files with
 * their whole bundle inlined, and every page carries the offline registration
 * script (`scripts/offline.mjs`), whose text includes the build id. Those
 * scripts change with every build, so their hashes cannot be written into a
 * committed `vercel.json` without a re-stamp on every app change and every
 * dependency bump; and Vercel reads `vercel.json` before the build command
 * runs, so the build cannot rewrite it either.
 *
 * Instead `scripts/build-all.mjs` computes the policy from the built bytes and
 * hands it to Vercel through the Build Output API: `.vercel/output/static/` is
 * the assembled `dist/`, and `.vercel/output/config.json` holds one header
 * route per scope (the hub, `/craft/…`, `/artist/…`) whose `script-src` lists
 * the SHA-256 hash of each executable inline script in that scope's pages,
 * never `'unsafe-inline'`. Vercel merges those routes with `vercel.json`'s own
 * headers, redirects and rewrites, which no longer set a CSP, so every path
 * gets exactly one policy. `apps/e2e/scripts/serve-dist.mjs` computes the same
 * policy, with the same functions, from the directory it serves.
 *
 * Hashing reuses `scripts/offline-csp.mjs` (the offline single-file builds'
 * policy, ESCSUITE-467), including its check that every `<script>` ends where
 * the browser's parser will end it.
 *
 * Plain ESM with no dependencies, so `node --test` can test it and both the
 * build and the e2e server can import it.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { assertScriptBoundaries, findScripts, scriptHash } from './offline-csp.mjs'
import { RELEASE_VIDEO_SOURCES, isReleaseVideoUrl } from './release-videos.mjs'

/**
 * Every hosted directive except the inline-script hashes, in the order the
 * header sends them. Unchanged from the `vercel.json` policy before
 * ESCSUITE-543 apart from `script-src`, which loses `'unsafe-inline'` and gains
 * each scope's hashes after `'self'`. `docs/reference/vercel-deployment.md`
 * explains each source; `scripts/security-headers.test.mjs` pins them.
 */
export const HOSTED_CSP_DIRECTIVES = Object.freeze({
  'default-src': ["'self'"],
  'script-src': ["'self'", 'blob:'],
  'style-src': ["'self'", "'unsafe-inline'"],
  'frame-src': ["'none'"],
  'connect-src': ["'self'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'worker-src': ["'self'", 'blob:'],
  'manifest-src': ["'self'"],
  'media-src': ["'self'", 'blob:'],
  'frame-ancestors': ["'self'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
})

/**
 * What a scope adds to `HOSTED_CSP_DIRECTIVES`, beyond its own script hashes.
 * A scope not listed gets exactly the shared directives.
 *
 * - ESCAPEARTIST's speech model engine (ESCSUITE-607) compiles the
 *   onnxruntime-web WebAssembly binary the user brings in their own model
 *   folder. It runs in a worker served from `/artist/`, which this scope's
 *   header governs, and compiling WebAssembly needs `'wasm-unsafe-eval'` in
 *   `script-src`. That keyword allows no JavaScript `eval` and admits no
 *   source; the binary arrives as bytes read from the picked files. The hub
 *   and ESCAPECRAFT policies are unchanged.
 */
export const HOSTED_CSP_EXTRA = Object.freeze({
  artist: Object.freeze({ 'script-src': Object.freeze(["'wasm-unsafe-eval'"]) }),
})

/**
 * What a scope adds when one of its pages carries a docs how-to video
 * (ESCSUITE-641): the project's release download path and the host GitHub
 * redirects it to (`scripts/release-videos.mjs`), in `media-src` alone. Only
 * the hub's docs pages may carry one; `hostedCspPolicies` appends it through
 * the scope's extra, so a build with no video sends the policy unchanged.
 */
export const RELEASE_VIDEO_EXTRA = Object.freeze({ 'media-src': RELEASE_VIDEO_SOURCES })

/** The scopes whose pages may carry a release video. */
export const RELEASE_VIDEO_SCOPES = Object.freeze(['hub'])

/**
 * The three policy scopes. `src` is a Build Output API route source (matched
 * against the path without its query string, case-insensitively, as Vercel
 * does); `owns` says which built HTML files (paths relative to `dist/`, with
 * `/` separators) are served under it. The hub scope is everything outside
 * `/craft/` and `/artist/`: its pages, its `404.html` (served for any path
 * nothing else claims) and its assets. `/craft` and `/artist` without the
 * slash only redirect.
 */
export const HOSTED_CSP_SCOPES = Object.freeze([
  Object.freeze({ name: 'craft', src: '^/craft/.*$', owns: (file) => file.startsWith('craft/') }),
  Object.freeze({ name: 'artist', src: '^/artist/.*$', owns: (file) => file.startsWith('artist/') }),
  Object.freeze({
    name: 'hub',
    src: '^/(?!craft/|artist/).*$',
    owns: (file) => !file.startsWith('craft/') && !file.startsWith('artist/'),
  }),
])

/**
 * The `'sha256-…'` source of each executable inline script in `html`, in
 * document order (duplicates kept). A data block such as JSON-LD never runs,
 * and a `<script src>` is covered by `'self'`. Throws when a script's end
 * cannot be placed exactly, since its hash would then not match the browser's.
 */
export function inlineScriptHashes(html) {
  assertScriptBoundaries(html)
  return findScripts(html)
    .filter((script) => script.executable && !script.hasSrc)
    .map((script) => scriptHash(script.text))
}

/** The media elements whose `src` `media-src` governs. */
const MEDIA_TAG = /<(video|audio|source|track)\b([^>]*)>/gi
/** A `src` attribute, double-quoted, single-quoted or bare. */
const SRC_ATTR = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i

/** A stand-in for the page's own origin, which a relative `src` resolves to. */
const PAGE_ORIGIN = 'https://page.invalid'

/** An attribute value with its character references decoded, as the browser reads it. */
function decodeAttribute(value) {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#([0-9]+);?/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&(?:colon|sol);/gi, (entity) => (entity.toLowerCase() === '&colon;' ? ':' : '/'))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** `html` with every `<script>` element's text taken out, so code that mentions a tag is not read as one. */
function withoutScripts(html) {
  let rest = ''
  let last = 0
  for (const { index, attrs, text } of findScripts(html)) {
    const textStart = index + '<script'.length + attrs.length + 1
    rest += html.slice(last, textStart)
    last = textStart + text.length
  }
  return rest + html.slice(last)
}

/**
 * The release video addresses (`scripts/release-videos.mjs`) the `<video>`,
 * `<audio>`, `<source>` and `<track>` elements of `html` load, in document
 * order (ESCSUITE-641). Script text is skipped. Throws, naming `file`, on any
 * other network address in such a `src` (`http:`, `https:` or `//host`):
 * the only media a hosted page may load from elsewhere is a how-to video on
 * the project's own releases, and only the hub's policy admits that.
 */
export function releaseVideoSources(html, file = 'a page') {
  assertScriptBoundaries(html)
  const found = []
  for (const [, tag, attrs] of withoutScripts(html).matchAll(MEDIA_TAG)) {
    const match = SRC_ATTR.exec(attrs)
    if (match === null) continue
    const src = decodeAttribute(match[1] ?? match[2] ?? match[3]).trim()
    if (isReleaseVideoUrl(src)) {
      found.push(src)
      continue
    }
    // Resolved as the browser will, so `//host`, `/\host` and `HTTPS:` are all caught.
    const url = new URL(src, PAGE_ORIGIN)
    if (/^https?:$/.test(url.protocol) && url.origin !== PAGE_ORIGIN) {
      throw new Error(`[hosted-csp] ${file}: a <${tag.toLowerCase()}> loads ${src}, which is not a how-to video on the project's docs-videos releases`)
    }
  }
  return found
}

/** `extra`'s sources, with `more`'s appended per directive. */
function mergeExtra(extra = {}, more = {}) {
  const merged = { ...extra }
  for (const [name, sources] of Object.entries(more)) merged[name] = [...(merged[name] ?? []), ...sources]
  return merged
}

/**
 * The hosted policy for pages whose inline scripts hash to `scriptHashes`,
 * with `extra` sources appended per directive (a scope's `HOSTED_CSP_EXTRA`
 * entry). Only directives `HOSTED_CSP_DIRECTIVES` already sends may gain a
 * source, so an extra cannot add a directive by accident.
 */
export function hostedCsp(scriptHashes, extra = {}) {
  for (const name of Object.keys(extra)) {
    if (!Object.hasOwn(HOSTED_CSP_DIRECTIVES, name)) throw new Error(`[hosted-csp] unknown directive in extra: ${name}`)
  }
  const hashes = [...new Set(scriptHashes)].sort()
  return Object.entries(HOSTED_CSP_DIRECTIVES)
    .map(([name, sources]) => {
      const base = name === 'script-src' ? [sources[0], ...hashes, ...sources.slice(1)] : [...sources]
      const list = [...base, ...(extra[name] ?? []).filter((source) => !base.includes(source))]
      return `${name} ${list.join(' ')};`
    })
    .join(' ')
}

/** Every `.html` file under `distDir`, relative to it with `/` separators, sorted. */
export function htmlFiles(distDir) {
  const found = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile() && entry.name.endsWith('.html')) found.push(relative(distDir, path).split(sep).join('/'))
    }
  }
  walk(distDir)
  return found.sort()
}

/**
 * The scope that serves `requestPath` (no query string), or undefined. Matched
 * case-insensitively, as Vercel matches routes by default.
 */
export function scopeForPath(requestPath, scopes = HOSTED_CSP_SCOPES) {
  return scopes.find((scope) => new RegExp(scope.src, 'i').test(requestPath))
}

/**
 * `{ name, src, files, hashes, releaseVideos, policy }` per scope for the
 * built site in `distDir`. `read` is how a page's text is read (the e2e server
 * passes a cached reader). Unless `requireEveryScope` is false (the e2e
 * server, for a test fixture with only some pages), throws if a scope has no
 * page at all: an empty scope would mean the layout changed under this file.
 *
 * `releaseVideos` lists the how-to video addresses the scope's pages carry
 * (`releaseVideoSources`). When there is one, the scope's policy gains
 * `RELEASE_VIDEO_EXTRA`; when there is none the policy is exactly what it was
 * before ESCSUITE-641. A release video in a page outside `RELEASE_VIDEO_SCOPES`
 * throws.
 */
export function hostedCspPolicies(distDir, { read = (path) => readFileSync(path, 'utf8'), requireEveryScope = true } = {}) {
  const files = htmlFiles(distDir)
  return HOSTED_CSP_SCOPES.map((scope) => {
    const owned = files.filter((file) => scope.owns(file))
    if (owned.length === 0 && requireEveryScope) {
      throw new Error(`[hosted-csp] no built page in ${distDir} belongs to the ${scope.name} scope (${scope.src}).`)
    }
    const pages = owned.map((file) => ({ file, html: read(join(distDir, file)) }))
    const hashes = [...new Set(pages.flatMap(({ html }) => inlineScriptHashes(html)))].sort()
    const releaseVideos = [...new Set(pages.flatMap(({ file, html }) => releaseVideoSources(html, file)))].sort()
    if (releaseVideos.length > 0 && !RELEASE_VIDEO_SCOPES.includes(scope.name)) {
      throw new Error(`[hosted-csp] a ${scope.name} page carries a how-to video (${releaseVideos[0]}); only the docs pages may`)
    }
    const extra = releaseVideos.length > 0 ? mergeExtra(HOSTED_CSP_EXTRA[scope.name], RELEASE_VIDEO_EXTRA) : HOSTED_CSP_EXTRA[scope.name]
    return { name: scope.name, src: scope.src, files: owned, hashes, releaseVideos, policy: hostedCsp(hashes, extra) }
  })
}

/**
 * The Build Output API routes that send each scope's policy: header-only
 * routes with `continue: true`, so `vercel.json`'s redirects, rewrites and
 * other headers still apply after them.
 */
export function hostedCspRoutes(policies) {
  return policies.map(({ src, policy }) => ({
    src,
    headers: { 'Content-Security-Policy': policy },
    continue: true,
  }))
}

/**
 * Remove what `writeBuildOutput` writes (`static/` and `config.json`) from
 * `outputDir`, and nothing else. Under `vercel build` the CLI has already
 * emptied `.vercel/output` and written its own `builds.json` there before it
 * runs the build command; `vercel deploy --prebuilt` reads that file to refuse
 * a failed build or a preview build sent to production, so it must survive.
 */
export function removeBuildOutput(outputDir) {
  rmSync(join(outputDir, 'static'), { recursive: true, force: true })
  rmSync(join(outputDir, 'config.json'), { force: true })
}

/**
 * Write the Build Output API directory Vercel deploys: `outputDir/static/` is
 * a copy of `distDir`, and `outputDir/config.json` carries the per-scope CSP
 * routes. Any other file already in `outputDir` (the CLI's `builds.json`) is
 * kept. Returns the policies written.
 */
export function writeBuildOutput(distDir, outputDir) {
  const policies = hostedCspPolicies(distDir)
  removeBuildOutput(outputDir)
  mkdirSync(outputDir, { recursive: true })
  cpSync(distDir, join(outputDir, 'static'), { recursive: true })
  const config = { version: 3, routes: hostedCspRoutes(policies) }
  writeFileSync(join(outputDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return policies
}

/** The sources of `directive` in `policy`, or `[]`. */
function directiveSources(policy, directive) {
  const match = new RegExp(`(?:^|;)\\s*${directive}\\s([^;]*)`).exec(policy)
  return match ? match[1].trim().split(/\s+/) : []
}

/**
 * Why the Build Output API directory at `outputDir` would not serve its pages
 * under a policy that lets their own inline scripts run, or `[]` when it would.
 * Reads back what `writeBuildOutput` wrote: every executable inline script of
 * every page in `static/` must have its hash in the `config.json` route that
 * serves the page's URL, and no route's `script-src` may allow
 * `'unsafe-inline'`. A route's `media-src` carries the release video sources
 * (`RELEASE_VIDEO_SOURCES`) exactly when a page it serves carries a how-to
 * video (ESCSUITE-641): both of them then, neither otherwise.
 */
export function buildOutputProblems(outputDir) {
  const configPath = join(outputDir, 'config.json')
  const staticDir = join(outputDir, 'static')
  if (!existsSync(configPath) || !existsSync(staticDir)) return [`${outputDir} has no config.json or static/`]
  const { routes = [] } = JSON.parse(readFileSync(configPath, 'utf8'))
  const cspRoutes = routes
    .filter((route) => route.headers?.['Content-Security-Policy'])
    .map((route) => ({ src: route.src, policy: route.headers['Content-Security-Policy'] }))
  const problems = []
  for (const { src, policy } of cspRoutes) {
    if (/script-src[^;]*'unsafe-inline'/.test(policy)) problems.push(`${src}: script-src allows 'unsafe-inline'`)
  }
  const withVideo = new Set()
  for (const file of htmlFiles(staticDir)) {
    const urlPath = `/${file}`
    const matching = cspRoutes.filter(({ src }) => new RegExp(src, 'i').test(urlPath))
    if (matching.length !== 1) {
      problems.push(`${urlPath} is served under ${matching.length} Content-Security-Policy routes, not 1`)
      continue
    }
    const html = readFileSync(join(staticDir, file), 'utf8')
    const scriptSrc = /script-src([^;]*)/.exec(matching[0].policy)?.[1].trim().split(/\s+/) ?? []
    for (const hash of inlineScriptHashes(html)) {
      if (!scriptSrc.includes(hash)) problems.push(`${urlPath}: inline script ${hash} is not in ${matching[0].src}'s script-src`)
    }
    let videos
    try {
      videos = releaseVideoSources(html, urlPath)
    } catch (error) {
      problems.push(error.message)
      continue
    }
    if (videos.length === 0) continue
    withVideo.add(matching[0].src)
    const mediaSrc = directiveSources(matching[0].policy, 'media-src')
    for (const source of RELEASE_VIDEO_SOURCES) {
      if (!mediaSrc.includes(source)) problems.push(`${urlPath} carries a how-to video, but ${matching[0].src}'s media-src lacks ${source}`)
    }
  }
  for (const { src, policy } of cspRoutes) {
    for (const directive of policy.split(';').map((part) => part.trim().split(/\s+/)[0]).filter(Boolean)) {
      if (directive === 'media-src' && withVideo.has(src)) continue
      for (const source of RELEASE_VIDEO_SOURCES) {
        if (!directiveSources(policy, directive).includes(source)) continue
        problems.push(
          directive === 'media-src'
            ? `${src}: media-src allows ${source}, but no page it serves carries a how-to video`
            : `${src}: ${directive} allows ${source}; a how-to video needs it in media-src alone`
        )
      }
    }
  }
  return problems
}
