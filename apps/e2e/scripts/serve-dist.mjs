#!/usr/bin/env node

/**
 * Static server for the combined production build (`pnpm build:deploy` → root
 * `dist/`), mirroring the rewrites in `vercel.json` so the e2e suite sees the
 * production origin model: ESCAPEPLAN at `/`, ESCAPECRAFT at `/craft/` and
 * ESCAPEARTIST at `/artist/`, all on ONE origin (so they share IndexedDB).
 *
 * `npx serve` can't reproduce this layout:
 *   - `serve -s` rewrites every unknown path to the ROOT index.html, so
 *     `/craft/` and `/artist/` serve the hub instead of their own apps.
 *   - `serve -c` with rewrites gets `/craft/` and `/artist/` right, but then
 *     `/` 404s, and a catch-all rewrite for `/` is re-applied recursively to
 *     the craft/artist destinations, which sends those back to the hub.
 *
 * Resolution order (first match wins), mirroring Vercel's own semantics:
 *   0. the first `vercel.json` `redirects` entry whose `source` matches →
 *      308 (or 307 when `permanent` is false) with `Location` set to the
 *      destination plus the request's ORIGINAL query string (Vercel keeps
 *      the query on a redirect by default). Redirects run before the
 *      filesystem and before rewrites (ESCSUITE-234: `/artist` and `/craft`
 *      used to be rewritten, so the document URL stayed slashless and the
 *      hosted worker chunk resolved against the site root; a deep path such
 *      as `/artist/foo/` redirects to the one document too, because neither
 *      app has client-side routes, only query parameters)
 *   1. an actual file on disk        → served as-is
 *   2. the first `vercel.json` `rewrites` entry whose `source` matches,
 *      PROVIDED its `destination` exists on disk → served as that file
 *   3. otherwise                     → `dist/404.html`, status 404 (plain
 *                                       text if even that is missing)
 *
 * `resolveFile` (and the pure `resolveRequestPath` it is built on) reads
 * `vercel.json`'s `rewrites` array directly through `matchesSource` rather
 * than hand-coding a copy of it (ESCSUITE-196) — exactly the way `headersFor`
 * already reads the `headers` block, and for the same reason: a hand-coded
 * copy can drift from the real config. Before ESCSUITE-196, this file's own
 * `startsWith('/craft/')`-style checks were SEGMENT tests while the old
 * `vercel.json` catch-all was a PREFIX test, so the two disagreed on paths
 * like `/craftsmanship` or `/artist-guide`, and a genuine miss was always
 * answered with plain text — `dist/404.html` was never exercised at all.
 *
 * It also sends `vercel.json`'s `headers` block (Content-Security-Policy,
 * X-Frame-Options, ...) on every response whose path matches a `source`
 * pattern, read straight out of `vercel.json` itself (see `headersFor` below)
 * so the policy this server enforces and the policy Vercel enforces cannot
 * drift apart — a CSP directive missing from `vercel.json` is missing here
 * too, the way ESCSUITE-121 was.
 *
 * The Content-Security-Policy itself is not in `vercel.json` (ESCSUITE-543):
 * the build computes it from the built pages, one policy per scope (the hub,
 * `/craft/…`, `/artist/…`) whose `script-src` hashes their inline scripts,
 * and hands it to Vercel in `.vercel/output/config.json`. This server computes
 * the same policy with the same functions (`scripts/hosted-csp.mjs`) from the
 * directory it serves, re-reading a page only when it changes on disk, so a
 * test that rewrites a copy of `dist/` (a second build id, the kill switch)
 * is served the policy a deploy of those bytes would get.
 *
 * `--https` serves the same over HTTPS with a certificate for `localhost` made
 * for this run with `openssl` and kept only in memory (ESCSUITE-654). No
 * browser trusts it, so a test opens it with `ignoreHTTPSErrors`.
 *
 * `--revalidate` lets the browser keep a copy of a page and ask whether it is
 * still current, as Vercel and the intranet configurations do, instead of
 * `no-store` (ESCSUITE-730). Not over `--https`: Chromium caches nothing from
 * a certificate it does not trust.
 *
 * Usage: node scripts/serve-dist.mjs [--dir <path>] [--port <port>] [--https | --revalidate]
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { createReadStream, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import vercelConfig from '../../../vercel.json' with { type: 'json' }
import { hostedCspPolicies, scopeForPath } from '../../../scripts/hosted-csp.mjs'

const scriptDir = fileURLToPath(new URL('.', import.meta.url))

const args = process.argv.slice(2)
const readArg = (name, fallback) => {
  const index = args.indexOf(name)
  return index !== -1 && args[index + 1] ? args[index + 1] : fallback
}

const root = resolve(readArg('--dir', join(scriptDir, '..', '..', '..', 'dist')))
const port = Number(readArg('--port', '5190'))

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
}

/** Resolve a request path to a file inside `base`, or null if it escapes//misses. */
function fileFor(requestPath, base) {
  const safe = normalize(requestPath).replace(/^(\.\.[/\\])+/, '')
  const candidate = resolve(join(base, safe))
  if (candidate !== base && !candidate.startsWith(base + sep)) return null
  try {
    return statSync(candidate).isFile() ? candidate : null
  } catch {
    return null
  }
}

/**
 * Does a `vercel.json` `headers` (or `rewrites`) entry's `source` pattern match
 * this request path?
 *
 * Vercel's `source` is path-to-regexp-flavoured, but every pattern actually in
 * this repo's `vercel.json` (`/(.*)`, `/craft/(.*)`, `/artist/(.*)`, and the
 * hub's literal routes such as `/privacy`) is already a plain regex fragment, so anchoring it at both ends and handing it to `RegExp` matches
 * Vercel's own behaviour exactly, with no new dependency.
 */
export function matchesSource(source, requestPath) {
  return new RegExp(`^${source}$`).test(requestPath)
}

/**
 * Every `{ key, value }` header `vercel.json`'s `headers` array declares for
 * this request path, in declaration order (later matching entries appended
 * after earlier ones — this repo's `vercel.json` only ever has one entry, but
 * nothing here assumes that).
 *
 * `config` defaults to the real `vercel.json`; a test passes its own small
 * fixture instead so it can exercise the matching/merging logic without
 * depending on the file's current contents.
 */
export function headersFor(requestPath, config = vercelConfig) {
  const result = []
  for (const entry of config.headers ?? []) {
    if (matchesSource(entry.source, requestPath)) {
      result.push(...entry.headers)
    }
  }
  return result
}

/** Page text by path, kept while the file's size and mtime are unchanged. */
const pageCache = new Map()

function readPage(path) {
  const { size, mtimeMs } = statSync(path)
  const cached = pageCache.get(path)
  if (cached && cached.size === size && cached.mtimeMs === mtimeMs) return cached.text
  const text = readFileSync(path, 'utf8')
  pageCache.set(path, { size, mtimeMs, text })
  return text
}

/**
 * The Content-Security-Policy a deploy of the build in `base` sends for this
 * request path (ESCSUITE-543): the policy of the scope that serves it, built
 * from that scope's pages as they are on disk now (a scope with no page, in a
 * test fixture, gets the policy with no hashes).
 */
export function hostedCspFor(requestPath, base = root) {
  const scope = scopeForPath(requestPath)
  if (!scope) return null
  const policies = hostedCspPolicies(base, { read: readPage, requireEveryScope: false })
  return policies.find(({ name }) => name === scope.name)?.policy ?? null
}

/**
 * Vercel's `cleanUrls` and `trailingSlash` project settings change how a
 * request is matched to a file BEFORE `rewrites` is even consulted (serving
 * `/about.html` for a request to `/about`, or redirecting to add/drop a
 * trailing slash). Neither is set in this repo's `vercel.json` today, and
 * `resolveRequestPath` below implements neither. Rather than silently
 * assuming they stay unset, this reads the real values and refuses to run —
 * loudly, here — if either is ever turned on without this server learning
 * how to honour it, instead of quietly serving the plain (wrong) layout.
 */
export function assertVercelSettingsSupported(config) {
  if (config.cleanUrls) {
    throw new Error(
      "vercel.json sets cleanUrls, which serve-dist.mjs's rewrite resolver does not implement"
    )
  }
  if (config.trailingSlash !== undefined) {
    throw new Error(
      "vercel.json sets trailingSlash, which serve-dist.mjs's rewrite resolver does not implement"
    )
  }
}

assertVercelSettingsSupported(vercelConfig)

/**
 * The first `vercel.json` `redirects` entry whose `source` matches this path
 * (path only, no query), as `{ destination, statusCode }`, or null. `$1`-style
 * captures in the destination are substituted. Status follows Vercel:
 * explicit `statusCode`, else 308 for `permanent: true`, else 307.
 */
export function redirectFor(requestPath, redirects = vercelConfig.redirects ?? []) {
  for (const entry of redirects) {
    if (matchesSource(entry.source, requestPath)) {
      const match = new RegExp(`^${entry.source}$`).exec(requestPath)
      const destination = entry.destination.replace(/\$(\d+)/g, (_, n) => match[Number(n)] ?? '')
      const statusCode = entry.statusCode ?? (entry.permanent ? 308 : 307)
      return { destination, statusCode }
    }
  }
  return null
}

/**
 * Pure file-or-rewrite decision for one request path, given `vercel.json`'s
 * `rewrites` array (in priority order, first match wins — Vercel's own
 * semantics) and a `fileExists` predicate. No filesystem access of its own,
 * so it is unit-testable without a server or a real `dist/` directory:
 *
 *   1. the request path itself, if `fileExists` says it is a real file
 *      (Vercel's filesystem-first rule — a rewrite never shadows a file
 *      that is actually there);
 *   2. otherwise, the first rewrite whose `source` matches, PROVIDED its
 *      `destination` also exists — a rewrite to a file this build didn't
 *      produce is not a match Vercel could actually serve either;
 *   3. otherwise `null` — a miss, exactly the state in which Vercel falls
 *      back to a custom `404.html`.
 */
export function resolveRequestPath(requestPath, rewrites, fileExists) {
  if (fileExists(requestPath)) return requestPath
  for (const { source, destination } of rewrites) {
    if (matchesSource(source, requestPath)) {
      return fileExists(destination) ? destination : null
    }
  }
  return null
}

/**
 * The fs-backed wrapper around `resolveRequestPath`: resolves a request path
 * to an actual file under `base` (defaulting to this process's `--dir`), or
 * null on a miss.
 */
export function resolveFile(requestPath, base = root) {
  // `/_vercel/*` (e.g. `/_vercel/insights/script.js`, injected by
  // @vercel/analytics) is a Vercel PLATFORM endpoint intercepted before any
  // user rewrite ever runs — it has no entry in `vercel.json`'s `rewrites`
  // at all, and no local build output either. Falling through to the SPA
  // catch-all served index.html for it, which the browser then failed to
  // parse as JS ("Unexpected token '<'") on every ESCAPEARTIST page load
  // under this local server (ESCSUITE-140). This is the one case handled
  // outside vercel.json's own rewrite table, because vercel.json has no way
  // to express it: 404 it explicitly instead.
  if (/^\/_vercel(\/|$)/.test(requestPath)) {
    return null
  }

  const resolvedPath = resolveRequestPath(
    requestPath,
    vercelConfig.rewrites ?? [],
    (candidate) => fileFor(candidate, base) !== null
  )
  return resolvedPath ? fileFor(resolvedPath, base) : null
}

/** What Vercel sends for a file no `headers` entry gives a Cache-Control. */
const REVALIDATE = 'public, max-age=0, must-revalidate'

const etagOf = (file) => `"${createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 32)}"`

function createRequestHandler(base, revalidate) {
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' })
      res.end()
      return
    }

    let requestPath
    try {
      requestPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    } catch {
      res.writeHead(400)
      res.end('Bad request')
      return
    }

    const redirect = redirectFor(requestPath)
    if (redirect) {
      const search = new URL(req.url, 'http://localhost').search
      res.writeHead(redirect.statusCode, {
        Location: redirect.destination + search,
        'Cache-Control': 'no-store',
      })
      res.end()
      return
    }

    // Applied to every response (200, 404, ...) via setHeader rather than only
    // the success path below, so a request that 404s under the real layout still
    // 404s under the real CSP.
    for (const { key, value } of headersFor(requestPath)) {
      res.setHeader(key, value)
    }
    const csp = hostedCspFor(requestPath, base)
    if (csp) res.setHeader('Content-Security-Policy', csp)

    const file = resolveFile(requestPath, base)
    if (!file) {
      // Vercel serves a custom `404.html` (status 404) for a path no file
      // and no rewrite claims, rather than a bare platform error page —
      // `scripts/build-all.mjs` always produces one (a copy of the hub's
      // `index.html`, so the SPA shell can still render its own not-found
      // UI client-side). Fall back to plain text only if even that is gone.
      const notFoundFile = fileFor('/404.html', base)
      if (notFoundFile) {
        res.writeHead(404, {
          'Content-Type': CONTENT_TYPES['.html'],
          'Content-Length': statSync(notFoundFile).size,
          'Cache-Control': 'no-store',
        })
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        createReadStream(notFoundFile).pipe(res)
        return
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }

    if (revalidate) {
      const etag = etagOf(file)
      res.setHeader('ETag', etag)
      if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', REVALIDATE)
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304)
        res.end()
        return
      }
    }

    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': statSync(file).size,
      // Tests rebuild dist between runs; never let the browser reuse stale bytes —
      // unless vercel.json's `headers` block set a Cache-Control of its own for
      // this path (ESCSUITE-240: the immutable `/assets/*` entry), which the
      // suite must see exactly as Vercel sends it. (A missing hashed /assets name
      // carries the header on its 404 on Vercel too; that is harmless, since only
      // a stale page requests it and the next deploy's HTML names a new hash.)
      // A `writeHead` header would
      // otherwise override the `setHeader` one above.
      'Cache-Control': res.getHeader('Cache-Control') ?? 'no-store',
    })

    if (req.method === 'HEAD') {
      res.end()
      return
    }

    createReadStream(file).pipe(res)
  }
}

/**
 * Builds a fresh server bound to `base` (defaulting to this process's
 * `--dir`). Exported so `serve-dist.test.mjs` can stand one up against a
 * temporary `dist/` for a real HTTP-level assertion, without binding the
 * default port or touching the real build output.
 */
export function createServer(base = root, tls = null, { revalidate = false } = {}) {
  const handler = createRequestHandler(base, revalidate)
  return tls ? createHttpsServer(tls, handler) : createHttpServer(handler)
}

/** A new self-signed certificate for `localhost`, as `{ key, cert }`. Nothing is left on disk. */
export function throwawayCertificate() {
  const dir = mkdtempSync(join(tmpdir(), 'serve-dist-'))
  try {
    const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')]
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
        '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    )
    return { key: readFileSync(key), cert: readFileSync(cert) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Loopback only — this serves a local build directory to a local browser.
// Guarded so `apps/e2e/scripts/serve-dist.test.mjs` can import this module's
// pure helpers (and build its own server via `createServer`) without binding
// the default port — the same entry-point pattern `profile-top.mjs` uses.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const https = args.includes('--https')
  const server = createServer(root, https ? throwawayCertificate() : null, { revalidate: args.includes('--revalidate') })
  server.listen(port, '127.0.0.1', () => {
    console.log(`Serving ${root} at ${https ? 'https' : 'http'}://localhost:${port} (vercel.json redirects + rewrites)`)
  })
}
