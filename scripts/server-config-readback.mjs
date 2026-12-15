/**
 * Reads the generated nginx, Caddy and Apache configurations back
 * (ESCSUITE-608): a small interpreter per server that answers, from the
 * config's text alone, what that server would send for a path. The build
 * (`scripts/build-all.mjs --intranet`) and `scripts/server-headers.test.mjs`
 * compare its answers with the model in `scripts/server-headers.mjs`, path by
 * path: status, redirect target, the file served and every header.
 *
 * Each interpreter accepts exactly the subset of its language the generator
 * writes and throws on any other line, so a hand edit or a generator change it
 * does not understand fails loudly instead of passing unread. The semantics it
 * applies are each server's documented ones, and on the paths
 * `conformancePaths` lists they agreed with real nginx 1.24, Caddy 2.6 and
 * Apache httpd 2.4.58 serving a real build (see docs/reference/vercel-deployment.md,
 * "Self-hosted server configs"):
 *
 * Each first normalizes the request path as its server does (`serverPath`:
 * percent-decoded, slashes merged, dot segments resolved, with Caddy's and
 * Apache's differences), so the paths that spell an app's path another way
 * (`/%63raft/`, `//craft/`, `/x/../craft/`) are checked as the server answers
 * them (ESCSUITE-619).
 *
 * - nginx: regex locations in order, else `location /`; `try_files` tries
 *   each file, then `=404`; `error_page 404` serves `/404.html`; all of it on
 *   `$uri`, the normalized path. Every `add_header … always` is at server
 *   level and its `map` is keyed on `$uri` as a server-level `set` first read
 *   it, so a 404 or rewrite keeps the request's own headers. A map keyed on
 *   `$request_uri` is read as nginx would (on the path as sent), so the
 *   read-back catches the headers it gets wrong; a `$uri` map with no early
 *   `set` is refused, as is an `add_header` inside a location (nginx would
 *   then drop every server-level one there).
 * - Caddy: every `header` directive whose matcher matches applies; the
 *   `route` runs its `redir`/`rewrite` in order, then `file_server`; a miss
 *   runs `handle_errors`, whose own headers apply and which serves
 *   `/404.html` with status 404.
 * - Apache: `RewriteRule`s in order with their `RewriteCond`s; the request's
 *   own path picks the `<LocationMatch>` headers, except on a 404, which
 *   `ErrorDocument` answers by internal redirect to `/404.html`, with that
 *   path's headers. `AllowEncodedSlashes Off` is required: a path that still
 *   holds `%2F` once its dot segments are resolved is such a 404.
 *
 * Plain ESM with no dependencies, so `node --test` can test it and the build
 * can import it.
 */
import { APACHE_NOT_FOUND_HEADERS, NOT_FOUND_PAGE, modelResponse, normalizePath } from './server-headers.mjs'

/** A JS RegExp for a PCRE or Go regexp source the generator wrote (`(?i)` prefix becomes the `i` flag). */
function regex(source, insensitive = false) {
  let text = source
  let flags = insensitive ? 'i' : ''
  if (text.startsWith('(?i)')) {
    text = text.slice(4)
    flags = 'i'
  }
  return new RegExp(text, flags)
}

/** What `serverPath` answers for a path Apache refuses because it still holds an encoded slash. */
export const ENCODED_SLASH = Symbol('encoded slash')

/**
 * The path `server` routes a request by and picks its headers by, from the
 * path as sent; null where the read-back does not model the answer (nginx's
 * 400s). Checked against nginx 1.24, Caddy 2.6.2 and Apache 2.4.58:
 *
 * - nginx: `normalizePath`. `/craft/.` is `/craft/`.
 * - Caddy: the same, except that Go's `path.Clean` keeps a trailing slash only
 *   where the decoded path ends in one, so `/craft/.` is `/craft` (its 308).
 * - Apache: decodes only unreserved characters (so `%2e` and `%63` but not
 *   `%2F`), merges slashes and resolves dot segments, then answers a path that
 *   still holds `%2F` with a 404 (`AllowEncodedSlashes Off`; ENCODED_SLASH)
 *   and decodes the rest: `/x%2Fy/../craft/` is `/craft/`, `/craft%2F` a 404.
 */
export function serverPath(server, raw) {
  if (server === 'apache') {
    if (typeof raw !== 'string' || /%(?![0-9A-Fa-f]{2})/.test(raw) || /%00/.test(raw)) return null
    const unreserved = raw.replace(/%([0-9A-Fa-f]{2})/g, (escape, hex) => {
      const char = String.fromCharCode(Number.parseInt(hex, 16))
      return /^[A-Za-z0-9._~-]$/.test(char) ? char : escape
    })
    // Escaping "%" keeps the remaining %XX encoded through normalizePath's segment handling.
    const segments = normalizePath(unreserved.replace(/%/g, '%25'))
    if (segments === null) return null
    return /%2f/i.test(segments) ? ENCODED_SLASH : normalizePath(segments)
  }
  const path = normalizePath(raw)
  if (server !== 'caddy' || path === null || path === '/' || !path.endsWith('/')) return path
  return /(\/|%2f)$/i.test(raw) ? path : path.slice(0, -1)
}

/** `serverPath`, throwing on a path the read-back does not model. */
function normalized(server, path) {
  const result = serverPath(server, path)
  if (result === null) throw new Error(`${server}: ${JSON.stringify(path)} leaves the root or is not valid percent-encoding, which the read-back does not model`)
  return result
}

/** The model's answer for a path `serverPath` already normalized (its "%" escaped so it is not decoded twice). */
function modelFor(plans, path, query, isFile) {
  return modelResponse(plans, path.replace(/%/g, '%25'), query, isFile)
}

/** The lines of `text` without blank lines and whole-line comments, each with its 1-based number. */
function meaningfulLines(text) {
  return text
    .split('\n')
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => line !== '' && !line.startsWith('#'))
}

function refuse(server, { line, number }, why = 'is not a line the generator writes') {
  throw new Error(`${server} config line ${number} ${why}: ${line}`)
}

/* ------------------------------------------------------------------- nginx */

/** An interpreter for the nginx configuration `nginxConfig` writes. */
export function readNginx(text) {
  const lines = meaningfulLines(text)
  const maps = new Map()
  const headers = []
  const locations = []
  let fallbackLocation = false
  let errorPage = null
  let relativeRedirects = false
  // Which path the header maps key on: 'request' ($request_uri as sent) or 'uri' ($uri, normalized).
  let pathMap = null
  let pathRead = false
  let i = 0
  const next = () => lines[i++]
  while (i < lines.length) {
    const entry = next()
    let m
    if (entry.line === 'map $uri $escapesuite_path {') {
      if (next()?.line !== 'default $uri;' || next()?.line !== '}') refuse('nginx', entry, 'does not map the normalized path')
      pathMap = 'uri'
    } else if (entry.line === 'map $request_uri $escapesuite_path {') {
      // The form ESCSUITE-608 wrote, read so a config keyed on the path as sent is caught by the paths it gets wrong.
      const body = next()
      if (body?.line !== '"~^(?<escapesuite_request_path>[^?]*)" $escapesuite_request_path;' || next()?.line !== '}') refuse('nginx', entry, 'does not map the request path')
      pathMap = 'request'
    } else if ((m = /^map \$escapesuite_path (\$escapesuite_[a-z0-9_]+) \{$/.exec(entry.line))) {
      const rules = []
      let fallback = null
      for (;;) {
        const row = next()
        if (!row) refuse('nginx', entry, 'is never closed')
        if (row.line === '}') break
        let r
        if ((r = /^"(~\*?)([^"]+)" "([^"]*)";$/.exec(row.line))) rules.push({ re: regex(r[2], r[1] === '~*'), value: r[3] })
        else if ((r = /^default "([^"]*)";$/.exec(row.line))) fallback = r[1]
        else refuse('nginx', row)
      }
      if (fallback === null) refuse('nginx', entry, 'has no default')
      maps.set(m[1], { rules, fallback })
    } else if (entry.line === 'server {') {
      for (;;) {
        const row = next()
        if (!row) refuse('nginx', entry, 'is never closed')
        if (row.line === '}') break
        let r
        if (/^(listen|server_name|root) [^;]+;$/.test(row.line)) continue
        if (row.line === 'absolute_redirect off;') relativeRedirects = true
        else if (row.line === 'set $escapesuite_path_read $escapesuite_path;') pathRead = true
        else if ((r = /^error_page 404 (\/\S+);$/.exec(row.line))) errorPage = r[1]
        else if ((r = /^add_header ([A-Za-z0-9-]+) (\$escapesuite_[a-z0-9_]+) always;$/.exec(row.line))) headers.push({ name: r[1], variable: r[2] })
        else if ((r = /^location (~\*?) "([^"]+)" \{ return (30[12378]) (\/\S*)\$is_args\$args; \}$/.exec(row.line))) {
          locations.push({ re: regex(r[2], r[1] === '~*'), redirect: { status: Number(r[3]), destination: r[4] } })
        } else if ((r = /^location (~\*?) "([^"]+)" \{ try_files \$uri((?: \/\S+)*) =404; \}$/.exec(row.line))) {
          locations.push({ re: regex(r[2], r[1] === '~*'), files: r[3].trim().split(' ').filter(Boolean) })
        } else if (row.line === 'location / { try_files $uri =404; }') fallbackLocation = true
        else if (/^location .*add_header/.test(row.line)) refuse('nginx', row, 'sets a header inside a location, where nginx then drops every server-level add_header')
        else refuse('nginx', row)
      }
    } else refuse('nginx', entry)
  }
  if (!pathMap) throw new Error('nginx config: the headers are not keyed on the request path')
  if (pathMap === 'uri' && !pathRead) {
    // A map is evaluated when first read and then cached for the request: read first by add_header, it
    // would key on $uri after try_files or error_page changed it, the file served rather than the path asked for.
    throw new Error('nginx config: $escapesuite_path is not read at server level (`set $escapesuite_path_read $escapesuite_path;`) before try_files or error_page change $uri')
  }
  if (!relativeRedirects) throw new Error('nginx config: absolute_redirect is not off')
  if (!fallbackLocation) throw new Error('nginx config: no `location /`')
  for (const { name, variable } of headers) {
    if (!maps.has(variable)) throw new Error(`nginx config: add_header ${name} reads ${variable}, which no map sets`)
  }
  return {
    respond(requestPath, query, { isFile }) {
      // nginx matches locations, and try_files looks for files, on $uri: the request path normalized.
      const path = normalized('nginx', requestPath)
      const key = pathMap === 'uri' ? path : requestPath
      const sent = []
      for (const { name, variable } of headers) {
        const map = maps.get(variable)
        const value = map.rules.find(({ re }) => re.test(key))?.value ?? map.fallback
        if (value !== '') sent.push([name, value])
      }
      const location = locations.find(({ re }) => re.test(path))
      if (location?.redirect) {
        const target = location.redirect.destination + (query ? `?${query}` : '')
        return { status: location.redirect.status, location: target, file: null, headers: sent }
      }
      for (const file of [path, ...(location?.files ?? [])]) {
        if (isFile(file)) return { status: 200, location: null, file, headers: sent }
      }
      return { status: 404, location: null, file: errorPage && isFile(errorPage) ? errorPage : null, headers: sent }
    },
  }
}

/* ------------------------------------------------------------------- Caddy */

/** An interpreter for the Caddyfile `caddyConfig` writes. */
export function readCaddy(text) {
  const lines = meaningfulLines(text)
  const matchers = new Map()
  const mainHeaders = []
  const errorHeaders = []
  const route = []
  let canonical = true
  let notFoundRewrite = null
  let i = 0
  const next = () => lines[i++]

  const matcherLine = (row) => {
    let r
    if ((r = /^(not )?path_regexp (\S+)$/.exec(row.line))) {
      const re = regex(r[2])
      return r[1] ? (ctx) => !re.test(ctx.path) : (ctx) => re.test(ctx.path)
    }
    if (row.line === 'expression {query} != ""') return (ctx) => ctx.query !== ''
    if (row.line === 'not file {path}') return (ctx) => !ctx.fileMatches(ctx.path)
    if ((r = /^file (\/\S+)$/.exec(row.line))) return (ctx) => ctx.fileMatches(r[1])
    if (row.line === 'expression {err.status_code} == 404') return (ctx) => ctx.status === 404
    return refuse('caddy', row)
  }
  /** A matcher definition at `row`, or false. */
  const matcherDefinition = (row) => {
    const r = /^@([a-z0-9_]+) (.+)$/.exec(row.line)
    if (!r) return false
    if (matchers.has(r[1])) refuse('caddy', row, 'defines a matcher twice')
    if (r[2] === '{') {
      const tests = []
      for (;;) {
        const inner = next()
        if (!inner) refuse('caddy', row, 'is never closed')
        if (inner.line === '}') break
        tests.push(matcherLine(inner))
      }
      matchers.set(r[1], (ctx) => tests.every((t) => t(ctx)))
    } else {
      const test = matcherLine({ ...row, line: r[2] })
      matchers.set(r[1], test)
    }
    return true
  }
  const useMatcher = (row, name) => {
    if (name === undefined) return () => true
    if (!matchers.has(name)) refuse('caddy', row, `uses @${name} before defining it`)
    return matchers.get(name)
  }
  const headerLine = (row, into) => {
    const r = /^header (?:@([a-z0-9_]+) )?([A-Za-z0-9-]+) "([^"{}\\]*)"$/.exec(row.line)
    if (!r) return false
    into.push({ when: useMatcher(row, r[1]), name: r[2], value: r[3] })
    return true
  }

  const site = next()
  if (!site || !/^\{\$ESCAPESUITE_ADDRESS:[^}]*\} \{$/.test(site.line)) throw new Error('caddy config: no ESCAPESUITE_ADDRESS site block')
  for (;;) {
    const row = next()
    if (!row) refuse('caddy', site, 'is never closed')
    if (row.line === '}') break
    if (/^root \* \{\$ESCAPESUITE_ROOT:\S+\}$/.test(row.line)) continue
    if (matcherDefinition(row) || headerLine(row, mainHeaders)) continue
    if (row.line === 'route {') {
      for (;;) {
        const inner = next()
        if (!inner) refuse('caddy', row, 'is never closed')
        if (inner.line === '}') break
        if (matcherDefinition(inner)) continue
        let r
        if ((r = /^redir @([a-z0-9_]+) (\/\S*?)(\?\{query\})? (30[12378])$/.exec(inner.line))) {
          route.push({ kind: 'redir', when: useMatcher(inner, r[1]), destination: r[2], keepQuery: Boolean(r[3]), status: Number(r[4]) })
        } else if ((r = /^rewrite @([a-z0-9_]+) (\/\S+)$/.exec(inner.line))) {
          route.push({ kind: 'rewrite', when: useMatcher(inner, r[1]), destination: r[2] })
        } else if (inner.line === 'file_server {') {
          if (next()?.line !== 'disable_canonical_uris' || next()?.line !== '}') refuse('caddy', inner)
          canonical = false
          route.push({ kind: 'file_server' })
        } else refuse('caddy', inner)
      }
    } else if (row.line === 'handle_errors {') {
      for (;;) {
        const inner = next()
        if (!inner) refuse('caddy', row, 'is never closed')
        if (inner.line === '}') break
        if (matcherDefinition(inner) || headerLine(inner, errorHeaders)) continue
        const r = /^handle @([a-z0-9_]+) \{$/.exec(inner.line)
        if (!r) refuse('caddy', inner)
        const when = useMatcher(inner, r[1])
        const rewrite = /^rewrite \* (\/\S+)$/.exec(next()?.line ?? '')
        if (!rewrite || next()?.line !== 'file_server' || next()?.line !== '}') refuse('caddy', inner, 'is not the 404 page handler')
        notFoundRewrite = { when, page: rewrite[1] }
      }
    } else refuse('caddy', row)
  }
  if (i !== lines.length) refuse('caddy', lines[i], 'is outside the site block')
  if (canonical) throw new Error('caddy config: file_server keeps canonical-URI redirects')

  const apply = (into, list, ctx) => {
    for (const { when, name, value } of list) {
      if (!when(ctx)) continue
      const at = into.findIndex(([n]) => n.toLowerCase() === name.toLowerCase())
      if (at === -1) into.push([name, value])
      else into[at] = [name, value]
    }
  }
  return {
    respond(requestPath, query, { isFile, isDirectory }) {
      // Go decodes the path (an encoded "/" included), and Caddy cleans it before path_regexp matches it
      // (slashes merged, dot segments resolved, a trailing slash kept only if the decoded path has one);
      // the file matcher and file_server join it to the root cleaned.
      const ctx = {
        path: normalized('caddy', requestPath),
        query,
        status: 0,
        // Caddy's file matcher: a path ending in "/" names a directory, any other a file.
        fileMatches: (p) => (p.endsWith('/') ? isDirectory(p) : isFile(p)),
      }
      const sent = []
      apply(sent, mainHeaders, ctx)
      for (const step of route) {
        if (step.kind === 'redir' && step.when(ctx)) {
          return { status: step.status, location: step.destination + (step.keepQuery ? `?${query}` : ''), file: null, headers: sent }
        }
        if (step.kind === 'rewrite' && step.when(ctx)) ctx.path = step.destination
        if (step.kind === 'file_server') {
          if (isFile(ctx.path)) return { status: 200, location: null, file: ctx.path, headers: sent }
          if (ctx.path.endsWith('/') && isFile(`${ctx.path}index.html`)) return { status: 200, location: null, file: `${ctx.path}index.html`, headers: sent }
          break
        }
      }
      ctx.status = 404
      apply(sent, errorHeaders, ctx)
      const page = notFoundRewrite?.when(ctx) && isFile(notFoundRewrite.page) ? notFoundRewrite.page : null
      return { status: 404, location: null, file: page, headers: sent }
    },
  }
}

/* ------------------------------------------------------------------ Apache */

const APACHE_DIRECTORY = ['Options -Indexes -MultiViews', 'AllowOverride None', 'Require all granted', 'DirectorySlash Off', 'DirectoryIndex disabled']

/** An interpreter for the Apache configuration `apacheConfig` writes. */
export function readApache(text) {
  const lines = meaningfulLines(text)
  const rules = []
  const sections = []
  let conds = []
  let errorDocument = null
  let engine = false
  let encodedSlashes = true
  let i = 0
  const next = () => lines[i++]
  while (i < lines.length) {
    const row = next()
    let r
    if (/^DocumentRoot "[^"]+"$/.test(row.line)) continue
    if (/^<Directory "[^"]+">$/.test(row.line)) {
      for (const expected of APACHE_DIRECTORY) if (next()?.line !== expected) refuse('apache', row, `does not say ${expected}`)
      if (next()?.line !== '</Directory>') refuse('apache', row, 'is not closed where expected')
    } else if ((r = /^ErrorDocument 404 (\/\S+)$/.exec(row.line))) errorDocument = r[1]
    else if (row.line === 'RewriteEngine On') engine = true
    else if (row.line === 'AllowEncodedSlashes Off') encodedSlashes = false
    else if (row.line === 'RewriteCond "%{DOCUMENT_ROOT}%{REQUEST_URI}" -f') conds.push((ctx) => ctx.isFile(ctx.path))
    else if ((r = /^RewriteCond "%\{DOCUMENT_ROOT\}(\/\S+)" -f$/.exec(row.line))) {
      const file = r[1]
      conds.push((ctx) => ctx.isFile(file))
    } else if ((r = /^RewriteRule "([^"]+)" "([^"]+)" \[([A-Z0-9=,]+)\]$/.exec(row.line))) {
      const flags = r[3].split(',')
      const status = flags.find((f) => f.startsWith('R='))
      if (!flags.includes('L') || flags.some((f) => !['L', 'NC'].includes(f) && !/^R=30[12378]$/.test(f))) refuse('apache', row, 'has flags the generator does not write')
      rules.push({ conds, re: regex(r[1], flags.includes('NC')), substitution: r[2], redirect: status ? Number(status.slice(2)) : null })
      conds = []
    } else if ((r = /^<LocationMatch "([^"]+)">$/.exec(row.line))) {
      const re = regex(r[1])
      const set = []
      for (;;) {
        const inner = next()
        if (!inner) refuse('apache', row, 'is never closed')
        if (inner.line === '</LocationMatch>') break
        const h = /^Header always set ([A-Za-z0-9-]+) "([^"%\\]*)"$/.exec(inner.line)
        if (!h) refuse('apache', inner)
        set.push([h[1], h[2]])
      }
      sections.push({ re, set })
    } else refuse('apache', row)
  }
  if (!engine) throw new Error('apache config: RewriteEngine is not on')
  if (encodedSlashes) throw new Error('apache config: no `AllowEncodedSlashes Off`, so an encoded slash could reach the rules undecoded')
  if (conds.length > 0) throw new Error('apache config: a RewriteCond has no RewriteRule after it')

  const headersFor = (path) => {
    const sent = []
    for (const { re, set } of sections) {
      if (!re.test(path)) continue
      for (const [name, value] of set) {
        const at = sent.findIndex(([n]) => n.toLowerCase() === name.toLowerCase())
        if (at === -1) sent.push([name, value])
        else sent[at] = [name, value]
      }
    }
    return sent
  }
  return {
    respond(requestPath, query, { isFile }) {
      // Apache resolves dot segments and merges slashes before it decodes %2F; AllowEncodedSlashes Off
      // answers a %2F still left with a 404, by ErrorDocument. Otherwise mod_rewrite, the -f test on
      // %{REQUEST_URI} and <LocationMatch> see the decoded, normalized path.
      const path = normalized('apache', requestPath)
      if (path === ENCODED_SLASH) {
        const page = errorDocument && isFile(errorDocument) ? errorDocument : null
        return { status: 404, location: null, file: page, headers: headersFor(errorDocument ?? requestPath) }
      }
      const ctx = { path, isFile }
      let served = path
      for (const rule of rules) {
        if (!rule.conds.every((c) => c(ctx)) || !rule.re.test(path)) continue
        if (rule.redirect) {
          return { status: rule.redirect, location: rule.substitution + (query ? `?${query}` : ''), file: null, headers: headersFor(path) }
        }
        if (rule.substitution !== '-') served = rule.substitution
        break
      }
      if (isFile(served)) return { status: 200, location: null, file: served, headers: headersFor(path) }
      const page = errorDocument && isFile(errorDocument) ? errorDocument : null
      return { status: 404, location: null, file: page, headers: headersFor(errorDocument ?? path) }
    },
  }
}

export const READERS = Object.freeze({ nginx: readNginx, caddy: readCaddy, apache: readApache })

/**
 * The paths the read-back checks: every built file, and the ones where the
 * servers' semantics differ most (redirects with and without a query, deep
 * app paths, misses, case, directories), and other spellings of the apps'
 * paths: percent-encoded, with doubled slashes and with dot segments,
 * including ones that climb out of one scope into another (ESCSUITE-619).
 */
export function conformancePaths(files = []) {
  const fixed = [
    '/', '/index.html', '/404.html', '/privacy', '/privacy/', '/docs', '/docs/', '/docs/offline', '/nope', '/assets/',
    '/assets/nope.js', '/sw.js', '/SW.JS', '/craft', '/craft?video=x', '/CRAFT', '/craft/', '/CRAFT/', '/craft/sw.js',
    '/craft/index.html', '/craft/foo', '/craft/foo/bar?x=1', '/craft/nope.js', '/craftsmanship', '/artist',
    '/artist?video=x&title=t', '/artist/', '/artist/nope', '/artist/nope.png', '/artist/sw.js',
    '/artist/decodeWorker-nope.js',
    // Percent-encoded.
    '/%63raft/', '/c%72aft', '/c%72aft?video=x', '/craft%2F', '/%2Fcraft/', '/%61rtist/%73w.js', '/%61ssets/nope.js',
    // Doubled slashes.
    '//craft/', '//artist', '/craft//sw.js', '//',
    // Dot segments, encoded or not, some leaving one scope for another.
    '/x/../craft/', '/craft/./', '/%2e/craft/', '/craft/%2e%2e/', '/craft/%2E%2E/artist/', '/artist/%2e%2e/craft/',
    '/craft/..%2fartist/', '/assets/%2e%2e/craft/', '/craft/foo/../sw.js', '/artist/../sw.js',
    // A last "." or ".." segment (Caddy drops the trailing slash nginx and Apache keep), and an
    // encoded slash a ".." removes before Apache sees it.
    '/craft/.', '/artist/%2e', '/craft/foo/..', '/sw.js/.', '/x%2Fy/../craft/',
  ]
  return [...new Set([...fixed, ...files])]
}

/**
 * What the model says `server` must answer: Vercel's response for the path
 * that server normalizes the request to (`serverPath`: Caddy drops the
 * trailing slash of a last `.` or `..` segment), except for Apache's two known
 * differences. Apache refuses a path that still holds an encoded slash after
 * its dot segments are resolved (`AllowEncodedSlashes Off`) with its 404
 * page, under that page's own headers; and it answers a 404 with
 * `/404.html`'s APACHE_NOT_FOUND_HEADERS.
 */
export function expectedResponse(server, plans, path, query, isFile) {
  const served = normalized(server, path)
  if (served === ENCODED_SLASH) {
    const page = modelResponse(plans, NOT_FOUND_PAGE, '', isFile)
    return { status: 404, location: null, file: isFile(NOT_FOUND_PAGE) ? NOT_FOUND_PAGE : null, headers: page.headers }
  }
  const want = modelFor(plans, served, query, isFile)
  if (server !== 'apache' || want.status !== 404) return want
  const page = new Map(modelResponse(plans, NOT_FOUND_PAGE, '', isFile).headers.map(([n, v]) => [n.toLowerCase(), v]))
  const keep = APACHE_NOT_FOUND_HEADERS.map((name) => name.toLowerCase())
  const headers = want.headers
    .filter(([name]) => !keep.includes(name.toLowerCase()) || page.has(name.toLowerCase()))
    .map(([name, value]) => (keep.includes(name.toLowerCase()) ? [name, page.get(name.toLowerCase())] : [name, value]))
  return { ...want, headers }
}

const sortHeaders = (headers) => headers.map(([n, v]) => `${n.toLowerCase()}: ${v}`).sort()

/**
 * Every way the configurations in `configs` (`{ nginx, caddy, apache }`
 * text) would answer `paths` differently from the model, or `[]`. `isFile`
 * and `isDirectory` describe the served directory; a path may carry a query.
 */
export function serverConfigProblems(plans, configs, { isFile, isDirectory, paths }) {
  const problems = []
  for (const [server, read] of Object.entries(READERS)) {
    if (configs[server] === undefined) {
      problems.push(`${server}: no config`)
      continue
    }
    let reader
    try {
      reader = read(configs[server])
    } catch (error) {
      problems.push(`${server}: ${error.message}`)
      continue
    }
    for (const url of paths) {
      const [path, query = ''] = url.split('?')
      const want = expectedResponse(server, plans, path, query, isFile)
      const got = reader.respond(path, query, { isFile, isDirectory })
      for (const field of ['status', 'location', 'file']) {
        if (got[field] !== want[field]) problems.push(`${server} ${url}: ${field} ${JSON.stringify(got[field])}, not ${JSON.stringify(want[field])}`)
      }
      const gotHeaders = sortHeaders(got.headers)
      const wantHeaders = sortHeaders(want.headers)
      for (const line of wantHeaders) if (!gotHeaders.includes(line)) problems.push(`${server} ${url}: does not send ${line.slice(0, 120)}`)
      for (const line of gotHeaders) if (!wantHeaders.includes(line)) problems.push(`${server} ${url}: also sends ${line.slice(0, 120)}`)
    }
  }
  return problems
}
