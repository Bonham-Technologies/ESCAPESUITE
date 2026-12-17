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
 * `{ name, src, files, hashes, policy }` per scope for the built site in
 * `distDir`. `read` is how a page's text is read (the e2e server passes a
 * cached reader). Unless `requireEveryScope` is false (the e2e server, for a
 * test fixture with only some pages), throws if a scope has no page at all:
 * an empty scope would mean the layout changed under this file.
 */
export function hostedCspPolicies(distDir, { read = (path) => readFileSync(path, 'utf8'), requireEveryScope = true } = {}) {
  const files = htmlFiles(distDir)
  return HOSTED_CSP_SCOPES.map((scope) => {
    const owned = files.filter((file) => scope.owns(file))
    if (owned.length === 0 && requireEveryScope) {
      throw new Error(`[hosted-csp] no built page in ${distDir} belongs to the ${scope.name} scope (${scope.src}).`)
    }
    const hashes = [...new Set(owned.flatMap((file) => inlineScriptHashes(read(join(distDir, file)))))].sort()
    return { name: scope.name, src: scope.src, files: owned, hashes, policy: hostedCsp(hashes, HOSTED_CSP_EXTRA[scope.name]) }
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

/**
 * Why the Build Output API directory at `outputDir` would not serve its pages
 * under a policy that lets their own inline scripts run, or `[]` when it would.
 * Reads back what `writeBuildOutput` wrote: every executable inline script of
 * every page in `static/` must have its hash in the `config.json` route that
 * serves the page's URL, and no route's `script-src` may allow
 * `'unsafe-inline'`.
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
  for (const file of htmlFiles(staticDir)) {
    const urlPath = `/${file}`
    const matching = cspRoutes.filter(({ src }) => new RegExp(src, 'i').test(urlPath))
    if (matching.length !== 1) {
      problems.push(`${urlPath} is served under ${matching.length} Content-Security-Policy routes, not 1`)
      continue
    }
    const scriptSrc = /script-src([^;]*)/.exec(matching[0].policy)?.[1].trim().split(/\s+/) ?? []
    for (const hash of inlineScriptHashes(readFileSync(join(staticDir, file), 'utf8'))) {
      if (!scriptSrc.includes(hash)) problems.push(`${urlPath}: inline script ${hash} is not in ${matching[0].src}'s script-src`)
    }
  }
  return problems
}
