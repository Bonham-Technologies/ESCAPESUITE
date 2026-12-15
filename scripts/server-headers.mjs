/**
 * Ready-made nginx, Caddy and Apache configurations for the intranet build
 * (ESCSUITE-608), generated from the same source as the hosted site's headers.
 *
 * The hosted site's headers have two sources, and so do these files:
 * `vercel.json` (its `headers`, `redirects` and `rewrites`) and the
 * Content-Security-Policy per scope that `scripts/hosted-csp.mjs` computes
 * from the built pages, with the SHA-256 hash of each page's inline scripts.
 * `vercel.json` stays the source: Vercel reads it before the build runs, and
 * nothing here changes what escapesuite.tech serves. `pnpm build:intranet`
 * (`scripts/build-all.mjs --intranet`) writes the three files to
 * `dist-server/`, beside `dist/` so they are never served, and then reads them
 * back (`scripts/server-config-readback.mjs`): every path's status, redirect
 * target and headers must be the ones this model says Vercel would send.
 *
 * The model, in Vercel's order, for the request path normalized
 * (`normalizePath`: percent-decoded, slashes merged, dot segments resolved):
 *
 * 1. a `redirects` entry whose source matches answers with its status and
 *    destination, the request's query string kept;
 * 2. a file on disk is served;
 * 3. the first `rewrites` entry whose source matches serves its destination,
 *    if that file exists;
 * 4. anything else is `404.html` with status 404.
 *
 * Every response, redirects and 404s included, carries the headers of that
 * same normalized path (Vercel itself sends `vercel.json`'s headers on no
 * redirect; on one, they cost nothing): each `vercel.json` `headers` entry whose source matches,
 * the CSP of the scope that owns the path, and Vercel's platform default
 * `Cache-Control: public, max-age=0, must-revalidate` where no entry sets one
 * (what escapesuite.tech sends on its pages, though `vercel.json` never says
 * so).
 *
 * What the configs guarantee: on each server one path picks both the file and
 * the headers, so a page is sent with the headers of the scope its path is in,
 * however the path is spelled: in another case, percent-encoded, with doubled
 * slashes or with dot segments (`/%63raft/`, `//craft/` and `/x/../craft/` are
 * ESCAPECRAFT under CRAFT's headers on all three; `/craft%2F` is too on nginx
 * and Caddy, and Apache's 404 page under that page's headers; `/craft/%2e%2e/`
 * is the hub under the hub's). `server-config-readback.mjs` models each
 * server's normalization and regex engine (ESCSUITE-619, ESCSUITE-624), and
 * `conformancePaths` checks these classes of path on all three: other case,
 * percent-encoded characters and slashes, doubled slashes, dot segments
 * (encoded or not, across scopes), an encoded line feed, carriage return,
 * other control character or NUL, a `..` above the root, a `%` that is not an
 * encoding, and non-ASCII letters that Caddy's Unicode case folding reads as
 * an app's. Those last ones are answered differently per server (a refusal
 * with 400, a route or `Cache-Control` the regex engine picks), never with a
 * page outside its scope's headers.
 *
 * Deliberate differences from Vercel: paths match case-insensitively
 * everywhere (escapesuite.tech answers `/CRAFT/` with its 404 page; these
 * configs serve CRAFT there, under CRAFT's own headers, so a host on a
 * case-insensitive filesystem cannot serve an app outside its headers);
 * every rule applies to the normalized path; and the sources are read as
 * Vercel reads them, `.` included as a literal dot.
 *
 * The emitters refuse what they cannot express exactly, so a new `vercel.json`
 * entry either reaches all three configs or stops the build:
 *
 * - a source that is not a literal path, a literal path followed by `(.*)`, or
 *   (redirects only) the extension-less deep-path form the apps use;
 * - `has`/`missing` conditions, `cleanUrls` and `trailingSlash`;
 * - two entries that set one header on overlapping paths (nginx's first match
 *   and Apache's last match would disagree about which wins);
 * - a value with a character one of the three config languages would read as
 *   syntax: `"`, `\`, `$` (nginx variables), `%` (Apache), `{`/`}` (Caddy
 *   placeholders), or anything outside printable ASCII.
 *
 * Per server (each file's own comments say how to install it):
 *
 * - nginx: every header is one `map` from the request path and one
 *   server-level `add_header … always`. The path is `$uri`, the normalized one
 *   location matching uses (never `$request_uri`, the path as sent, which let
 *   `/%63raft/` take the hub's headers), read once by a server-level `set`
 *   before `try_files` or `error_page` change it; nginx caches a map's value
 *   for the request, so a 404 or a rewrite keeps the original path's
 *   headers. No location sets a header: an `add_header` inside a location
 *   makes nginx drop every inherited one there.
 * - Caddy: one `header` directive per rule, with a named `path_regexp`
 *   matcher; the default value's matcher is the negation of the others (Go's
 *   regexp has no lookahead). Caddy decodes and cleans the path before
 *   `path_regexp` matches it, and `file_server` cleans it too; its cleaning
 *   drops the trailing slash of a last `.` or `..` segment (`/craft/.` is
 *   `/craft`, so its redirect). The headers
 *   are repeated in `handle_errors`, so error responses carry them whatever
 *   Caddy does with headers set earlier.
 * - Apache: `Header always set` in `<LocationMatch>` sections, not wrapped in
 *   `<IfModule>` (without mod_headers the config must fail to load, not run
 *   without headers). Apache normalizes the path before `<LocationMatch>` and
 *   mod_rewrite see it, and `AllowEncodedSlashes Off` (its default, stated)
 *   answers a path that still holds `%2F` once its dot segments are resolved
 *   with the 404 page, under that page's headers, where the model would
 *   decode it. The other known difference:
 *   Apache answers a 404 through an internal redirect to `/404.html`, and
 *   sends that path's headers. Every path's security headers are the same
 *   as `/404.html`'s wherever a 404 can happen (the app rewrites leave none
 *   under `/craft/` or `/artist/`), so only `Cache-Control` differs: a
 *   missing `/assets/…` file is not cached for a year
 *   (`APACHE_NOT_FOUND_HEADERS`).
 *
 * Plain ESM with no dependencies, so `node --test` can test it and the build
 * can import it.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOSTED_CSP_SCOPES, hostedCspPolicies } from './hosted-csp.mjs'

/** Headers Vercel adds itself where no `vercel.json` entry sets them. */
export const PLATFORM_DEFAULT_HEADERS = Object.freeze({ 'Cache-Control': 'public, max-age=0, must-revalidate' })

/** The page served, with status 404, for a path nothing else claims. */
export const NOT_FOUND_PAGE = '/404.html'

/**
 * The headers an Apache 404 takes from `/404.html` rather than from the
 * request's own path (see the module comment). Any other header differing
 * there fails the build's read-back.
 */
export const APACHE_NOT_FOUND_HEADERS = Object.freeze(['Cache-Control'])

/** Where the configs expect the copy of `dist/` until the administrator changes it. */
export const DEFAULT_ROOT = '/srv/escapesuite'

/** The file names `writeServerConfigs` writes. */
export const SERVER_CONFIG_FILES = Object.freeze({ nginx: 'nginx.conf', caddy: 'Caddyfile', apache: 'apache.conf' })

const CSP = 'Content-Security-Policy'
const LITERAL_PATH = /^\/[A-Za-z0-9\-._~/]*$/
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const EXTENSIONLESS = /^(\/(?:[A-Za-z0-9\-_~]+\/)+)\(\(\?!\.\*\\\.\[A-Za-z0-9\]\+\$\)\.\+\)$/
const SCOPE_PREFIX = /^\^(\/(?:[A-Za-z0-9\-_~]+\/)+)\.\*\$$/
const SCOPE_REST = /^\^\/\(\?!((?:[A-Za-z0-9\-_~]+\/)(?:\|[A-Za-z0-9\-_~]+\/)*)\)\.\*\$$/
const EXTENSION = /\.[A-Za-z0-9]+$/
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * A `vercel.json` source the configs can express: `{ kind: 'exact' }` for a
 * literal path, `{ kind: 'prefix' }` for a literal path followed by `(.*)`.
 * Throws on anything else.
 */
export function parseSource(source, where) {
  if (typeof source !== 'string') throw new Error(`${where}: the source ${JSON.stringify(source)} is not a string`)
  const wildcard = source.endsWith('(.*)')
  const literal = wildcard ? source.slice(0, -'(.*)'.length) : source
  if (!LITERAL_PATH.test(literal)) {
    throw new Error(
      `${where}: the source ${JSON.stringify(source)} is neither a literal path nor a literal path followed by (.*), ` +
        'which is all the nginx, Caddy and Apache configs express (scripts/server-headers.mjs)'
    )
  }
  return { kind: wildcard ? 'prefix' : 'exact', literal }
}

/** True when `match` (from this module's parsers) covers `path`, case-insensitively. */
export function matchesPath(match, path) {
  const p = path.toLowerCase()
  const l = match.literal?.toLowerCase()
  switch (match.kind) {
    case 'exact':
      return p === l
    case 'prefix':
      return p.startsWith(l)
    case 'extensionless':
      return p.startsWith(l) && p.length > l.length && !EXTENSION.test(path.slice(l.length))
    case 'rest':
      return !match.except.some((prefix) => p.startsWith(prefix.toLowerCase()))
    default:
      throw new Error(`unknown match kind ${match.kind}`)
  }
}

/**
 * The path a request names once spelling is taken out of it, as nginx computes
 * `$uri` for location matching (ESCSUITE-619): every `%XX` decoded (an encoded
 * `/` or `.` included), repeated slashes merged and `.` and `..` segments
 * resolved, a trailing slash kept. `/%63raft/`, `//craft/`, `/x/../craft/`
 * and `/craft%2F` are all `/craft/`; `/craft/%2e%2e/` is `/`. Returns null for
 * what nginx refuses with 400 instead: a `%` without two hex digits after it,
 * an encoded NUL, or a `..` above the root.
 */
export function normalizePath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || /%(?![0-9A-Fa-f]{2})/.test(raw)) return null
  const decoded = raw.replace(/%([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
  if (decoded.includes('\0')) return null
  const segments = decoded.split('/').slice(1)
  const kept = []
  for (const segment of segments) {
    if (segment === '..') {
      if (kept.length === 0) return null
      kept.pop()
    } else if (segment !== '.' && segment !== '') kept.push(segment)
  }
  const last = segments[segments.length - 1]
  const trailing = kept.length > 0 && (last === '' || last === '.' || last === '..')
  return `/${kept.join('/')}${trailing ? '/' : ''}`
}

/** Whether two exact/prefix matches can cover the same path. */
function overlaps(a, b) {
  const A = a.literal.toLowerCase()
  const B = b.literal.toLowerCase()
  if (a.kind === 'exact' && b.kind === 'exact') return A === B
  if (a.kind === 'prefix' && b.kind === 'exact') return B.startsWith(A)
  if (a.kind === 'exact' && b.kind === 'prefix') return A.startsWith(B)
  return A.startsWith(B) || B.startsWith(A)
}

function describeMatch(match) {
  if (match.kind === 'rest') return `every path outside ${match.except.join(', ')}`
  if (match.kind === 'prefix') return `${match.literal}(.*)`
  if (match.kind === 'extensionless') return `${match.literal}<path without an extension>`
  return match.literal
}

function checkValue(name, value, where) {
  if (typeof value !== 'string' || !/^[\x20-\x7e]*$/.test(value) || value !== value.trim()) {
    throw new Error(`${where}: the value of ${name} must be printable ASCII with no leading or trailing space`)
  }
}

/** The three CSP scopes of `scripts/hosted-csp.mjs` as matches: prefixes, then the rest. */
export function parseScopes(scopes = HOSTED_CSP_SCOPES) {
  const parsed = []
  scopes.forEach((scope, index) => {
    const prefix = SCOPE_PREFIX.exec(scope.src)
    const rest = SCOPE_REST.exec(scope.src)
    if (prefix && index < scopes.length - 1) {
      parsed.push({ name: scope.name, match: { kind: 'prefix', literal: prefix[1] } })
    } else if (rest && index === scopes.length - 1) {
      const except = rest[1].split('|').map((segment) => `/${segment}`)
      const before = parsed.map(({ match }) => match.literal)
      if (except.length !== before.length || except.some((p, i) => p !== before[i])) {
        throw new Error(`the ${scope.name} CSP scope (${scope.src}) does not exclude exactly the scopes before it (${before.join(', ')})`)
      }
      parsed.push({ name: scope.name, match: { kind: 'rest', except } })
    } else {
      throw new Error(
        `the ${scope.name} CSP scope (${scope.src}) is not "^/<dir>/.*$" or, last, "^/(?!<dir>/|…).*$", which is all the server configs express`
      )
    }
  })
  return parsed
}

/**
 * The headers model: `{ headers: [{ name, rules: [{ match, value, from }], fallback }] }`,
 * one entry per header name in the order `vercel.json` first sets it, then
 * the CSP, then any platform default not already listed. A header's rules
 * never overlap; `fallback` (or nothing, when undefined) applies to every
 * path no rule covers.
 */
export function headerPlan(vercelConfig, policies, scopes = HOSTED_CSP_SCOPES) {
  assertSupportedConfig(vercelConfig)
  const byName = new Map()
  const entryFor = (name) => {
    const key = name.toLowerCase()
    if (!byName.has(key)) byName.set(key, { name, rules: [], fallback: undefined })
    return byName.get(key)
  }
  for (const entry of vercelConfig.headers ?? []) {
    const where = `vercel.json headers ${JSON.stringify(entry.source)}`
    if (entry.has !== undefined || entry.missing !== undefined) throw new Error(`${where}: has/missing conditions are not expressed in the server configs`)
    const match = parseSource(entry.source, where)
    for (const { key, value } of entry.headers ?? []) {
      if (!HEADER_NAME.test(key ?? '')) throw new Error(`${where}: ${JSON.stringify(key)} is not a header name`)
      checkValue(key, value, where)
      if (key.toLowerCase() === CSP.toLowerCase()) throw new Error(`${where}: sets a ${CSP}; it belongs to scripts/hosted-csp.mjs`)
      const header = entryFor(key)
      for (const other of header.rules) {
        if (overlaps(other.match, match)) {
          throw new Error(
            `${key} is set by both ${JSON.stringify(other.from)} and ${JSON.stringify(entry.source)}, which match some of the same paths: ` +
              'nginx would send the first and Apache the last, so the server configs cannot express it'
          )
        }
      }
      header.rules.push({ match, value, from: entry.source })
    }
  }
  const policyByScope = new Map(policies.map(({ name, policy }) => [name, policy]))
  const csp = entryFor(CSP)
  for (const { name, match } of parseScopes(scopes)) {
    const policy = policyByScope.get(name)
    if (policy === undefined) throw new Error(`no Content-Security-Policy for the ${name} scope`)
    checkValue(CSP, policy, `the ${name} scope`)
    if (match.kind === 'rest') csp.fallback = policy
    else csp.rules.push({ match, value: policy, from: `the ${name} scope` })
  }
  for (const [name, value] of Object.entries(PLATFORM_DEFAULT_HEADERS)) {
    const header = entryFor(name)
    if (header.fallback === undefined) header.fallback = value
  }
  return { headers: [...byName.values()] }
}

/**
 * `[[name, value], …]` for `path`, in the model's order. `matches(match,
 * path)` decides whether a rule covers the path: `matchesPath` here; the
 * read-back passes one server's regex engine (ESCSUITE-624).
 */
export function expectedHeaders(plan, path, matches = matchesPath) {
  const result = []
  for (const header of plan.headers) {
    const rule = header.rules.find(({ match }) => matches(match, path))
    const value = rule ? rule.value : header.fallback
    if (value !== undefined) result.push([header.name, value])
  }
  return result
}

function assertSupportedConfig(vercelConfig) {
  if (vercelConfig.cleanUrls) throw new Error('vercel.json sets cleanUrls, which the server configs do not express')
  if (vercelConfig.trailingSlash !== undefined) throw new Error('vercel.json sets trailingSlash, which the server configs do not express')
}

function literalDestination(destination, where) {
  if (typeof destination !== 'string' || !LITERAL_PATH.test(destination)) {
    throw new Error(`${where}: the destination ${JSON.stringify(destination)} is not a literal path, which is all the server configs express`)
  }
  return destination
}

/** The routing model: `{ redirects: [{ match, destination, status }], rewrites: [{ match, destination }] }`. */
export function routingPlan(vercelConfig) {
  assertSupportedConfig(vercelConfig)
  const redirects = (vercelConfig.redirects ?? []).map((entry) => {
    const where = `vercel.json redirects ${JSON.stringify(entry.source)}`
    if (entry.has !== undefined || entry.missing !== undefined) throw new Error(`${where}: has/missing conditions are not expressed in the server configs`)
    const deep = typeof entry.source === 'string' ? EXTENSIONLESS.exec(entry.source) : null
    const match = deep ? { kind: 'extensionless', literal: deep[1] } : parseSource(entry.source, where)
    if (match.kind === 'prefix') throw new Error(`${where}: a (.*) redirect needs its capture in the destination, which the server configs do not express`)
    const status = entry.statusCode ?? (entry.permanent ? 308 : 307)
    if (!REDIRECT_STATUSES.has(status)) throw new Error(`${where}: status ${status} is not a redirect`)
    return { match, destination: literalDestination(entry.destination, where), status }
  })
  const rewrites = (vercelConfig.rewrites ?? []).map((entry) => {
    const where = `vercel.json rewrites ${JSON.stringify(entry.source)}`
    if (entry.has !== undefined || entry.missing !== undefined) throw new Error(`${where}: has/missing conditions are not expressed in the server configs`)
    return { match: parseSource(entry.source, where), destination: literalDestination(entry.destination, where) }
  })
  return { redirects, rewrites }
}

/**
 * What the model answers for `requestPath` (no query string) with `query`
 * (without its `?`, possibly empty): `{ status, location, file, headers }`.
 * `isFile` says whether a path names a file in the served directory. The
 * request path is normalized first (`normalizePath`), and that one path picks
 * both the headers and the response; a path that does not normalize (nginx's
 * 400) throws.
 */
export function modelResponse(plans, requestPath, query, isFile) {
  const path = normalizePath(requestPath)
  if (path === null) throw new Error(`${JSON.stringify(requestPath)} is not a path the model answers: it leaves the root or is not valid percent-encoding`)
  return modelAnswer(plans, path, query, isFile)
}

/**
 * `modelResponse` for a path already normalized (nothing is decoded), with
 * `matches` deciding whether a rule covers it (`expectedHeaders`).
 */
export function modelAnswer({ headers: plan, routing }, path, query, isFile, matches = matchesPath) {
  const headers = expectedHeaders(plan, path, matches)
  for (const redirect of routing.redirects) {
    if (matches(redirect.match, path)) {
      return { status: redirect.status, location: redirect.destination + (query ? `?${query}` : ''), file: null, headers }
    }
  }
  if (isFile(path)) return { status: 200, location: null, file: path, headers }
  const rewrite = routing.rewrites.find(({ match }) => matches(match, path))
  if (rewrite && isFile(rewrite.destination)) return { status: 200, location: null, file: rewrite.destination, headers }
  return { status: 404, location: null, file: isFile(NOT_FOUND_PAGE) ? NOT_FOUND_PAGE : null, headers }
}

/** Both models for the built site in `distDir`, its CSP computed from its pages. */
export function serverPlans(vercelConfig, distDir, options = {}) {
  const policies = hostedCspPolicies(distDir, options)
  return { headers: headerPlan(vercelConfig, policies), routing: routingPlan(vercelConfig) }
}

/* ------------------------------------------------------------------ regexes */

/** `text` as a regex matching it literally, every metacharacter escaped. */
export const escapeRegex = (text) => text.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&')

/** A PCRE (nginx, Apache) for `match`, without its case-insensitivity flag. */
export function pcre(match) {
  const literal = match.literal === undefined ? '' : escapeRegex(match.literal)
  switch (match.kind) {
    case 'exact':
      return `^${literal}$`
    case 'prefix':
      return `^${literal}`
    case 'extensionless':
      return `^${literal}(?!.*\\.[A-Za-z0-9]+$).+$`
    case 'rest':
      return `^(?!${match.except.map(escapeRegex).join('|')})`
    default:
      throw new Error(`unknown match kind ${match.kind}`)
  }
}

/* ------------------------------------------------------------------- nginx */

function nginxValue(value, where) {
  if (/["\\$]/.test(value)) throw new Error(`${where}: ${JSON.stringify(value)} holds a character nginx would read as syntax (", \\ or $)`)
  return `"${value}"`
}

const nginxVariable = (name) => `$escapesuite_${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`

const GENERATED = (server) =>
  `ESCAPESUITE intranet build: ${server} configuration (ESCSUITE-608).\n` +
  'Generated by `pnpm build:intranet` from vercel.json and the pages in dist/, with the\n' +
  "SHA-256 hash of each page's inline scripts in its Content-Security-Policy: rebuild and\n" +
  'copy dist/ and this file together, never edit one without the other. Afterwards, check\n' +
  'the running server with `node scripts/verify-headers.mjs https://<your host>/ --dist dist`.'

const comment = (text, indent = '') =>
  text
    .split('\n')
    .map((line) => `${indent}#${line ? ` ${line}` : ''}`)
    .join('\n')

/** The nginx configuration: http-level `map`s and one `server` block. */
export function nginxConfig({ headers: plan, routing }, { root = DEFAULT_ROOT } = {}) {
  const lines = [
    comment(GENERATED('nginx')),
    comment(
      'Install: put this whole file in nginx\'s http {} context, for example as\n' +
        '/etc/nginx/conf.d/escapesuite.conf (the stock nginx.conf includes that directory\n' +
        'there, with mime.types). Set `root` to your copy of dist/ and add your TLS setup to\n' +
        'the server block (recording and the service workers need HTTPS), then `nginx -t`.\n' +
        'Every header is set at server level: an add_header inside a location would make\n' +
        'nginx drop all of these there. Do not add `expires`: it sends a second Cache-Control.'
    ),
    '',
    comment(
      'The path nginx matches locations against ($uri: percent-decoded, slashes merged, dot\n' +
        'segments resolved), so a page is sent with the headers of the path that chose it however\n' +
        'that path is spelled. The server block reads it first, before try_files or error_page\n' +
        'change $uri; nginx keeps a map\'s value for the whole request, so a rewrite or a 404 keeps\n' +
        'the headers of the path asked for. Do not key these maps on $request_uri: it is the path\n' +
        'as sent, and /%63raft/ or /x/../craft/ would get the hub\'s headers on ESCAPECRAFT.'
    ),
    'map $uri $escapesuite_path {',
    '    default $uri;',
    '}',
  ]
  const variables = new Set()
  for (const header of plan.headers) {
    if (variables.has(nginxVariable(header.name))) throw new Error(`${header.name}: two headers would share the nginx variable ${nginxVariable(header.name)}`)
    variables.add(nginxVariable(header.name))
  }
  for (const header of plan.headers) {
    lines.push('', `map $escapesuite_path ${nginxVariable(header.name)} {`)
    for (const rule of header.rules) {
      lines.push(`    "~*${pcre(rule.match)}" ${nginxValue(rule.value, header.name)};`)
    }
    lines.push(`    default ${header.fallback === undefined ? '""' : nginxValue(header.fallback, header.name)};`, '}')
  }
  lines.push(
    '',
    'server {',
    '    listen 8080;',
    '    # listen 443 ssl;',
    '    # ssl_certificate     /etc/ssl/certs/escapesuite.pem;',
    '    # ssl_certificate_key /etc/ssl/private/escapesuite.key;',
    '    server_name _;',
    `    root ${root};`,
    '    absolute_redirect off;',
    `    error_page 404 ${NOT_FOUND_PAGE};`,
    '    set $escapesuite_path_read $escapesuite_path;',
    ''
  )
  for (const header of plan.headers) lines.push(`    add_header ${header.name} ${nginxVariable(header.name)} always;`)
  lines.push('')
  for (const redirect of routing.redirects) {
    lines.push(`    location ~* "${pcre(redirect.match)}" { return ${redirect.status} ${redirect.destination}$is_args$args; }`)
  }
  for (const rewrite of routing.rewrites) {
    lines.push(`    location ~* "${pcre(rewrite.match)}" { try_files $uri ${rewrite.destination} =404; }`)
  }
  lines.push('    location / { try_files $uri =404; }', '}', '')
  return lines.join('\n')
}

/* ------------------------------------------------------------------- Caddy */

function caddyValue(value, where) {
  if (/["\\{}]/.test(value)) throw new Error(`${where}: ${JSON.stringify(value)} holds a character Caddy would read as syntax (", \\, { or })`)
  return `"${value}"`
}

/** Go-regexp matcher lines (`path_regexp …` or `not path_regexp …`) for `match`. */
function caddyMatcherLines(match) {
  switch (match.kind) {
    case 'exact':
    case 'prefix':
      return [`path_regexp (?i)${pcre(match)}`]
    case 'extensionless':
      if (match.literal.includes('.')) throw new Error(`${match.literal}: an extension-less redirect under a path with a dot is not expressed for Caddy`)
      return [`path_regexp (?i)^${escapeRegex(match.literal)}.+$`, 'not path_regexp \\.[A-Za-z0-9]+$']
    case 'rest':
      return [`not path_regexp (?i)^(?:${match.except.map(escapeRegex).join('|')})`]
    default:
      throw new Error(`unknown match kind ${match.kind}`)
  }
}

function caddyMatcher(name, lines, indent) {
  if (lines.length === 1) return [`${indent}@${name} ${lines[0]}`]
  return [`${indent}@${name} {`, ...lines.map((line) => `${indent}\t${line}`), `${indent}}`]
}

function caddyHeaderLines(plan, prefix, indent) {
  const lines = []
  plan.headers.forEach((header, h) => {
    header.rules.forEach((rule, r) => {
      const name = `${prefix}h${h}_${r}`
      lines.push(...caddyMatcher(name, caddyMatcherLines(rule.match), indent))
      lines.push(`${indent}header @${name} ${header.name} ${caddyValue(rule.value, header.name)}`)
    })
    if (header.fallback !== undefined) {
      const value = caddyValue(header.fallback, header.name)
      if (header.rules.length === 0) {
        lines.push(`${indent}header ${header.name} ${value}`)
      } else {
        const name = `${prefix}h${h}_default`
        const covered = header.rules.map(({ match }) => pcre(match).slice(1))
        lines.push(...caddyMatcher(name, [`not path_regexp (?i)^(?:${covered.join('|')})`], indent))
        lines.push(`${indent}header @${name} ${header.name} ${value}`)
      }
    }
  })
  return lines
}

/** The Caddyfile: one site block. */
export function caddyConfig({ headers: plan, routing }) {
  for (const header of plan.headers) {
    for (const rule of header.rules) {
      if (rule.match.kind !== 'exact' && rule.match.kind !== 'prefix') throw new Error(`${header.name}: a ${rule.match.kind} header rule is not expressed for Caddy`)
    }
  }
  const lines = [
    comment(GENERATED('Caddy')),
    comment(
      'Install: `ESCAPESUITE_ADDRESS=intranet.example ESCAPESUITE_ROOT=/srv/escapesuite caddy run\n' +
        '--config Caddyfile` (or copy the site block into your own Caddyfile). Caddy serves a\n' +
        'host name over HTTPS by itself; for an internal name use your own certificate or\n' +
        '`tls internal`. Check it with `caddy validate --config Caddyfile`.'
    ),
    '',
    `{$ESCAPESUITE_ADDRESS::8080} {`,
    `\troot * {$ESCAPESUITE_ROOT:${DEFAULT_ROOT}}`,
    '',
    ...caddyHeaderLines(plan, 'escapesuite_', '\t'),
    '',
    '\troute {',
  ]
  routing.redirects.forEach((redirect, i) => {
    // Twice, so the query string is kept without a bare "?" when there is none.
    const name = `escapesuite_redirect_${i}`
    const match = caddyMatcherLines(redirect.match)
    lines.push(...caddyMatcher(`${name}_query`, [...match, 'expression {query} != ""'], '\t\t'))
    lines.push(`\t\tredir @${name}_query ${redirect.destination}?{query} ${redirect.status}`)
    lines.push(...caddyMatcher(name, match, '\t\t'))
    lines.push(`\t\tredir @${name} ${redirect.destination} ${redirect.status}`)
  })
  routing.rewrites.forEach((rewrite, i) => {
    // A file on disk wins, and a rewrite to a file that is not there is a 404.
    const name = `escapesuite_rewrite_${i}`
    lines.push(...caddyMatcher(name, [...caddyMatcherLines(rewrite.match), 'not file {path}', `file ${rewrite.destination}`], '\t\t'))
    lines.push(`\t\trewrite @${name} ${rewrite.destination}`)
  })
  lines.push(
    '\t\tfile_server {',
    '\t\t\tdisable_canonical_uris',
    '\t\t}',
    '\t}',
    '',
    '\thandle_errors {',
    ...caddyHeaderLines(plan, 'escapesuite_error_', '\t\t'),
    '\t\t@escapesuite_not_found expression {err.status_code} == 404',
    '\t\thandle @escapesuite_not_found {',
    `\t\t\trewrite * ${NOT_FOUND_PAGE}`,
    '\t\t\tfile_server',
    '\t\t}',
    '\t}',
    '}',
    ''
  )
  return lines.join('\n')
}

/* ------------------------------------------------------------------ Apache */

function apacheValue(value, where) {
  if (/["\\%]/.test(value)) throw new Error(`${where}: ${JSON.stringify(value)} holds a character Apache would read as syntax (", \\ or %)`)
  return `"${value}"`
}

/** The Apache configuration, for inside a `<VirtualHost>`. */
export function apacheConfig({ headers: plan, routing }, { root = DEFAULT_ROOT } = {}) {
  const lines = [
    comment(GENERATED('Apache httpd')),
    comment(
      'Install: needs mod_headers and mod_rewrite (`a2enmod headers rewrite`). Include this\n' +
        'file inside your <VirtualHost *:443> with your TLS setup (recording and the service\n' +
        'workers need HTTPS), change both paths to your copy of dist/, then `apachectl -t`.\n' +
        'The Header lines are deliberately not inside <IfModule>: without mod_headers this\n' +
        'must fail to load rather than serve the apps with no headers.'
    ),
    '',
    `DocumentRoot "${root}"`,
    `<Directory "${root}">`,
    '    Options -Indexes -MultiViews',
    '    AllowOverride None',
    '    Require all granted',
    '    DirectorySlash Off',
    '    DirectoryIndex disabled',
    '</Directory>',
    `ErrorDocument 404 ${NOT_FOUND_PAGE}`,
    '# Apache\'s default, stated: a path with an encoded slash (%2F) is a 404, never routed.',
    'AllowEncodedSlashes Off',
    '',
    'RewriteEngine On',
  ]
  for (const redirect of routing.redirects) {
    lines.push(`RewriteRule "${pcre(redirect.match)}" "${redirect.destination}" [NC,R=${redirect.status},L]`)
  }
  lines.push('RewriteCond "%{DOCUMENT_ROOT}%{REQUEST_URI}" -f', 'RewriteRule "^" "-" [L]')
  for (const rewrite of routing.rewrites) {
    lines.push(`RewriteCond "%{DOCUMENT_ROOT}${rewrite.destination}" -f`)
    lines.push(`RewriteRule "${pcre(rewrite.match)}" "${rewrite.destination}" [NC,L]`)
  }
  for (const header of plan.headers) {
    for (const rule of header.rules) {
      lines.push('', `<LocationMatch "(?i)${pcre(rule.match)}">`, `    Header always set ${header.name} ${apacheValue(rule.value, header.name)}`, '</LocationMatch>')
    }
    if (header.fallback !== undefined) {
      const covered = header.rules.map(({ match }) => pcre(match).slice(1))
      const where = covered.length === 0 ? '^/' : `^(?!${covered.join('|')})`
      lines.push('', `<LocationMatch "(?i)${where}">`, `    Header always set ${header.name} ${apacheValue(header.fallback, header.name)}`, '</LocationMatch>')
    }
  }
  lines.push('')
  return lines.join('\n')
}

/** All three configurations, keyed by server. */
export function serverConfigs(plans, options = {}) {
  return { nginx: nginxConfig(plans, options), caddy: caddyConfig(plans), apache: apacheConfig(plans, options) }
}

/**
 * Write the three configurations for the built site in `distDir` to
 * `outDir` (`SERVER_CONFIG_FILES`). Returns `{ plans, configs }`.
 */
export function writeServerConfigs(distDir, outDir, vercelConfig = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))) {
  const plans = serverPlans(vercelConfig, distDir)
  const configs = serverConfigs(plans)
  mkdirSync(outDir, { recursive: true })
  for (const [server, file] of Object.entries(SERVER_CONFIG_FILES)) writeFileSync(join(outDir, file), configs[server], 'utf8')
  return { plans, configs }
}
