/**
 * Checks that a self-hosted copy of ESCAPESUITE sends the hosted site's
 * headers (ESCSUITE-608). Run it against your own server after installing
 * the intranet build (`pnpm build:intranet`, `dist-server/`):
 *
 *   node scripts/verify-headers.mjs https://intranet.example/ [--dist dist]
 *
 * It exits non-zero, naming each problem, unless:
 *
 * - `/`, `/craft/`, `/artist/` and each app's `sw.js` answer 200;
 * - `/craft` and `/artist` (no slash) redirect to `/craft/` and `/artist/`,
 *   and a path that is not there answers 404;
 * - every one of the others carries exactly one line of each header
 *   `vercel.json` and Vercel's platform defaults give that path, with the
 *   same value (`scripts/server-headers.mjs`), and none they do not give it
 *   (the hub must not send `Connection-Allowlist`, which would block its
 *   links);
 * - its Content-Security-Policy is one policy whose `script-src` lists
 *   `'sha256-…'` hashes and not `'unsafe-inline'` (the same check as the
 *   post-deploy `scripts/verify-live-csp.mjs`); with `--dist <dir>`, it is
 *   exactly the policy those built pages need.
 *
 * Responses are read with `node:http(s)` raw headers, so a header sent twice
 * is seen twice; redirects are not followed. For a server whose certificate
 * comes from an internal CA, point Node at that CA with
 * `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`.
 *
 * Node built-ins only. Tests: `scripts/verify-headers.test.mjs`.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOSTED_CSP_SCOPES, hostedCspPolicies } from './hosted-csp.mjs'
import { getRawHeaders, liveConnectionAllowlistProblems, liveCspProblems } from './verify-live-csp.mjs'
import { expectedHeaders, headerPlan } from './server-headers.mjs'

const CSP = 'content-security-policy'
const CONNECTION_ALLOWLIST = 'connection-allowlist'

/** A path no build has: it must answer 404. */
export const NOT_FOUND_PROBE = '/escapesuite-verify-headers-404'

/** What each probe must answer: its status and, for a redirect, where to. */
export const PROBES = Object.freeze([
  { path: '/', status: 200 },
  { path: '/craft/', status: 200 },
  { path: '/artist/', status: 200 },
  { path: '/sw.js', status: 200 },
  { path: '/craft/sw.js', status: 200 },
  { path: '/artist/sw.js', status: 200 },
  { path: '/craft', status: 308, location: '/craft/' },
  { path: '/artist', status: 308, location: '/artist/' },
  { path: NOT_FOUND_PROBE, status: 404 },
])

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Every value of header `name` in Node's flat `rawHeaders` list, in order. */
function headerValues(rawHeaders, name) {
  const values = []
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    if (String(rawHeaders[i]).toLowerCase() === name) values.push(String(rawHeaders[i + 1]))
  }
  return values
}

/**
 * The headers model for the check: from `vercelConfig`, with the CSP of the
 * built pages in `distDir`, or, without one, a placeholder the check reads
 * only structurally.
 */
export function verifyPlan(vercelConfig, distDir) {
  const policies = distDir
    ? hostedCspPolicies(distDir)
    : HOSTED_CSP_SCOPES.map(({ name }) => ({ name, policy: `placeholder for the ${name} scope` }))
  return { plan: headerPlan(vercelConfig, policies), exactCsp: Boolean(distDir) }
}

/** Why the response `{ statusCode, rawHeaders }` to `probe` is wrong, or `[]`. */
export function probeProblems(probe, response, { plan, exactCsp }) {
  const { path } = probe
  const problems = []
  if (response.statusCode !== probe.status) problems.push(`${path}: answered ${response.statusCode}, not ${probe.status}`)
  if (probe.location !== undefined) {
    const location = headerValues(response.rawHeaders, 'location')
    const target = location.length === 1 ? new URL(location[0], 'http://placeholder.invalid').pathname : undefined
    if (target !== probe.location) problems.push(`${path}: redirects to ${location.length ? location.join(', ') : 'nowhere'}, not ${probe.location}`)
    // A redirect's own headers are not checked: Vercel sends vercel.json's
    // headers on no redirect (the generated configs send them anyway), and a
    // redirect has no page for them to protect.
    return problems
  }
  const expected = new Map(expectedHeaders(plan, path).map(([name, value]) => [name.toLowerCase(), { name, value }]))
  for (const header of plan.headers) {
    const key = header.name.toLowerCase()
    const values = headerValues(response.rawHeaders, key)
    const want = expected.get(key)
    if (!want) {
      if (values.length > 0) problems.push(`${path}: sends ${header.name}, which the hosted site does not send there`)
      continue
    }
    if (key === CSP && !exactCsp) {
      // The structure of the policy: one, hashed, no 'unsafe-inline'.
      problems.push(...liveCspProblems(path, { statusCode: 200, rawHeaders: response.rawHeaders }))
      continue
    }
    if (key === CONNECTION_ALLOWLIST) {
      problems.push(...liveConnectionAllowlistProblems(path, response))
      continue
    }
    if (values.length === 0) problems.push(`${path}: no ${header.name} header`)
    else if (values.length > 1) problems.push(`${path}: ${values.length} ${header.name} header lines, not 1`)
    else if (values[0] !== want.value) problems.push(`${path}: ${header.name} is ${JSON.stringify(values[0])}, not ${JSON.stringify(want.value)}`)
  }
  return problems
}

/** Check every probe on the server at `baseUrl`. Resolves `[{ path, problems }]`. */
export async function verifyHeaders(baseUrl, { vercelConfig, distDir, get = getRawHeaders } = {}) {
  const config = vercelConfig ?? JSON.parse(readFileSync(join(repoRoot, 'vercel.json'), 'utf8'))
  const model = verifyPlan(config, distDir)
  const origin = new URL(baseUrl).origin
  return Promise.all(
    PROBES.map(async (probe) => {
      try {
        return { path: probe.path, problems: probeProblems(probe, await get(new URL(probe.path, origin)), model) }
      } catch (error) {
        return { path: probe.path, problems: [`${probe.path}: request failed: ${error.message}`] }
      }
    })
  )
}

/** Parse the command line: `{ url, distDir }`, or `{ error }`. */
export function parseArgs(argv) {
  let url
  let distDir
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dist') {
      distDir = argv[++i]
      if (!distDir) return { error: '--dist needs a directory' }
    } else if (arg.startsWith('--')) return { error: `unknown option ${arg}` }
    else if (url === undefined) url = arg
    else return { error: `unexpected argument ${arg}` }
  }
  let parsed
  try {
    parsed = new URL(url ?? '')
  } catch {
    return { error: `give the server's http(s) base URL (got ${url === undefined ? 'none' : JSON.stringify(url)})` }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { error: `give an http(s) URL, not ${parsed.protocol}` }
  return { url: parsed, distDir: distDir && resolve(distDir) }
}

async function main(argv) {
  const { url, distDir, error } = parseArgs(argv)
  if (error) {
    console.error(`❌ Usage: node scripts/verify-headers.mjs <base-url> [--dist <dir>]: ${error}.`)
    return 1
  }
  let results
  try {
    results = await verifyHeaders(url.origin, { distDir })
  } catch (err) {
    console.error(`❌ ${err.message}`)
    return 1
  }
  const problems = results.flatMap((result) => result.problems)
  if (problems.length > 0) {
    console.error(`❌ ${url.origin} does not send the hosted site's headers.\n   - ${problems.join('\n   - ')}`)
    return 1
  }
  console.log(
    `✅ ${url.origin}: ${results.map((r) => r.path).join(', ')} answer as the hosted site does, each with its headers` +
      (distDir ? ` and the Content-Security-Policy of the pages in ${distDir}.` : ' and a hashed Content-Security-Policy.')
  )
  return 0
}

function isDirectRun(entry = process.argv[1]) {
  if (entry === undefined) return false
  const modulePath = fileURLToPath(import.meta.url)
  try {
    return realpathSync(resolve(entry)) === modulePath
  } catch {
    return resolve(entry) === modulePath
  }
}

if (isDirectRun()) {
  process.exitCode = await main(process.argv.slice(2))
}
