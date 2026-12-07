/**
 * The post-deploy check for the hosted Content-Security-Policy (ESCSUITE-550).
 *
 * `vercel.json` sets no CSP: each page's policy comes only from the routes the
 * build writes to `.vercel/output/config.json` (`scripts/hosted-csp.mjs`), and
 * `scripts/verify-vercel-output.mjs` proves, before the upload, that the merged
 * config still carries them. Nothing there proves what Vercel then serves: if
 * the platform ever ignored or reordered those routes, pages would go out with
 * no CSP at all. So CI's deploy job runs this script after "Deploy to Vercel"
 * and fails unless each of `/`, `/craft/` and `/artist/` on the deployment
 * answers 200 with exactly one Content-Security-Policy whose `script-src` lists
 * `'sha256-…'` hashes and does not allow `'unsafe-inline'`.
 *
 * It also checks the `Connection-Allowlist` header (ESCSUITE-512), which
 * `vercel.json` sends on `/craft/` and `/artist/`: each of those pages must
 * carry exactly one header line whose value parses as a Structured Field and
 * is the value `scripts/connection-allowlist.mjs` pins. A value Chromium
 * cannot parse makes it block every connection, the page's own included, so
 * a deploy that served one would break the apps for Chromium users.
 *
 * Responses are read with `node:https`, whose `rawHeaders` keeps every header
 * line: `fetch` (and Node's own `headers` object) joins repeated headers with
 * ", ", which would hide a second policy. A policy list joined with commas in
 * one header line counts as several policies too, as browsers enforce each.
 * Redirects are not followed: each page must answer 200 itself, so production
 * is checked on its canonical host, the apex (`www.` answers 308 to it).
 *
 * Usage: node scripts/verify-live-csp.mjs <base-url> [--preview]
 *
 * - `VERCEL_AUTOMATION_BYPASS_SECRET` (optional): sent as
 *   `x-vercel-protection-bypass`, so a preview behind Vercel Deployment
 *   Protection can be checked. With `--preview` and no secret, the check is
 *   skipped with a `::notice::` line instead of failing on Vercel's login.
 * - `LIVE_CSP_ATTEMPTS` (default 6) and `LIVE_CSP_DELAY_MS` (default 5000):
 *   a fresh deployment or alias can take a few seconds to serve, so failing
 *   pages are retried before the check fails.
 *
 * Node built-ins only. Unit tests in `scripts/verify-live-csp.test.mjs`.
 */
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONNECTION_ALLOWLIST, connectionAllowlistProblems, parseStructuredList } from './connection-allowlist.mjs'

/** The pages checked: one per hosted CSP scope (`HOSTED_CSP_SCOPES`). */
export const LIVE_CSP_PATHS = Object.freeze(['/', '/craft/', '/artist/'])

/** The pages that must carry the `Connection-Allowlist` (ESCSUITE-512): CRAFT and ARTIST, not the hub. */
export const LIVE_CONNECTION_ALLOWLIST_PATHS = Object.freeze(['/craft/', '/artist/'])

const CSP = 'content-security-policy'
const CONNECTION_ALLOWLIST_HEADER = 'connection-allowlist'

/** Every value of header `name` in Node's flat `rawHeaders` list, in order. */
function headerValues(rawHeaders, name) {
  const values = []
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    if (String(rawHeaders[i]).toLowerCase() === name) values.push(String(rawHeaders[i + 1]))
  }
  return values
}

/** The sources of the first `script-src` directive of `policy`, or undefined. */
function scriptSources(policy) {
  for (const directive of policy.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/)
    if (name.toLowerCase() === 'script-src') return sources
  }
  return undefined
}

/**
 * Why the response for `path` does not carry the hosted CSP, or `[]`.
 * `response` is `{ statusCode, rawHeaders }`, `rawHeaders` being Node's flat
 * `[name, value, name, value, …]` list as received.
 */
export function liveCspProblems(path, { statusCode, rawHeaders }) {
  if (statusCode !== 200) {
    const location = headerValues(rawHeaders, 'location')[0]
    const where = location === undefined ? '' : ` (Location: ${location})`
    const hint =
      statusCode === 401 || statusCode === 403
        ? ' (Vercel Deployment Protection refused it: check the x-vercel-protection-bypass secret, VERCEL_AUTOMATION_BYPASS_SECRET)'
        : ''
    return [`${path}: answered ${statusCode}${where}, not 200${hint}`]
  }
  const policies = headerValues(rawHeaders, CSP)
    .flatMap((value) => value.split(','))
    .map((policy) => policy.trim())
    .filter(Boolean)
  if (policies.length === 0) return [`${path}: no Content-Security-Policy header`]
  if (policies.length !== 1) return [`${path}: ${policies.length} Content-Security-Policy policies, not 1`]
  const sources = scriptSources(policies[0])
  if (sources === undefined) return [`${path}: the policy has no script-src`]
  const problems = []
  if (sources.some((source) => source.toLowerCase() === "'unsafe-inline'")) problems.push(`${path}: script-src allows 'unsafe-inline'`)
  if (!sources.some((source) => source.startsWith("'sha256-"))) problems.push(`${path}: script-src lists no 'sha256-…' hash`)
  return problems
}

/**
 * Why the 200 response for `path` does not carry the pinned
 * `Connection-Allowlist`, or `[]`. Compared parsed rather than as text, so
 * insignificant spacing a proxy might add is not a failure.
 */
export function liveConnectionAllowlistProblems(path, { rawHeaders }) {
  const values = headerValues(rawHeaders, CONNECTION_ALLOWLIST_HEADER)
  if (values.length === 0) return [`${path}: no Connection-Allowlist header`]
  if (values.length !== 1) return [`${path}: ${values.length} Connection-Allowlist header lines, not 1`]
  const problems = connectionAllowlistProblems(values[0]).map((problem) => `${path}: Connection-Allowlist ${problem}`)
  if (problems.length > 0) return problems
  const served = JSON.stringify(parseStructuredList(values[0]), (key, value) => (value instanceof Map ? [...value] : value))
  const pinned = JSON.stringify(parseStructuredList(CONNECTION_ALLOWLIST), (key, value) => (value instanceof Map ? [...value] : value))
  return served === pinned ? [] : [`${path}: Connection-Allowlist is ${JSON.stringify(values[0])}, not ${JSON.stringify(CONNECTION_ALLOWLIST)}`]
}

/** Every problem with `path`'s response: its CSP and, for CRAFT and ARTIST, its Connection-Allowlist. */
export function livePageProblems(path, response) {
  const problems = liveCspProblems(path, response)
  if (response.statusCode !== 200 || !LIVE_CONNECTION_ALLOWLIST_PATHS.includes(path)) return problems
  return [...problems, ...liveConnectionAllowlistProblems(path, response)]
}

/** GET `url` and resolve `{ statusCode, rawHeaders }`, without following redirects. */
export function getRawHeaders(url, { headers = {}, timeoutMs = 15_000 } = {}) {
  const request = url.protocol === 'http:' ? httpRequest : httpsRequest
  return new Promise((resolvePromise, reject) => {
    const req = request(url, { method: 'GET', headers: { 'user-agent': 'escapesuite-ci-live-csp', ...headers } }, (res) => {
      res.resume()
      res.on('end', () => resolvePromise({ statusCode: res.statusCode, rawHeaders: res.rawHeaders }))
      res.on('error', reject)
    })
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`no response within ${timeoutMs} ms`)))
    req.on('error', reject)
    req.end()
  })
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * Check each of `paths` on the deployment at `baseUrl`, retrying the pages
 * that fail up to `attempts` times in all, `delayMs` apart. Resolves
 * `[{ path, problems }]` in `paths` order, with each page's last problems.
 */
export async function checkLiveCsp(baseUrl, { paths = LIVE_CSP_PATHS, bypassSecret, attempts = 6, delayMs = 5000, get = getRawHeaders } = {}) {
  const origin = new URL(baseUrl).origin
  const headers = bypassSecret ? { 'x-vercel-protection-bypass': bypassSecret } : {}
  const results = new Map(paths.map((path) => [path, ['not checked']]))
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const pending = paths.filter((path) => results.get(path).length > 0)
    if (pending.length === 0) break
    if (attempt > 1) await sleep(delayMs)
    await Promise.all(
      pending.map(async (path) => {
        try {
          results.set(path, livePageProblems(path, await get(new URL(path, origin), { headers })))
        } catch (error) {
          results.set(path, [`${path}: request failed: ${error.message}`])
        }
      })
    )
  }
  return paths.map((path) => ({ path, problems: results.get(path) }))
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

/** A positive integer from the environment, or `fallback`. */
function envInt(name, fallback, min) {
  const value = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isInteger(value) && value >= min ? value : fallback
}

async function main(argv) {
  const preview = argv.includes('--preview')
  const base = argv.find((arg) => !arg.startsWith('--'))
  let url
  try {
    url = new URL(base ?? '')
  } catch {
    url = undefined
  }
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    console.error(`❌ Usage: node scripts/verify-live-csp.mjs <base-url> [--preview]: give the deployment's http(s) base URL (got ${base === undefined ? 'none' : JSON.stringify(base)}).`)
    return 1
  }
  const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET || undefined
  if (preview && !bypassSecret) {
    console.log(
      `::notice::Live CSP check skipped for the preview ${url.origin}: previews sit behind Vercel Deployment Protection and VERCEL_AUTOMATION_BYPASS_SECRET is not set. Add it to the preview Environment's secrets to check previews too; production is always checked.`
    )
    return 0
  }
  const results = await checkLiveCsp(url.origin, {
    bypassSecret,
    attempts: envInt('LIVE_CSP_ATTEMPTS', 6, 1),
    delayMs: envInt('LIVE_CSP_DELAY_MS', 5000, 0),
  })
  const problems = results.flatMap((result) => result.problems)
  if (problems.length > 0) {
    console.error(`❌ ${url.origin} is not serving the hosted Content-Security-Policy and Connection-Allowlist.\n   - ${problems.join('\n   - ')}`)
    return 1
  }
  console.log(
    `✅ ${url.origin}: ${results.map((r) => r.path).join(', ')} each carry one hashed Content-Security-Policy with no 'unsafe-inline'; ` +
      `${LIVE_CONNECTION_ALLOWLIST_PATHS.join(' and ')} carry Connection-Allowlist: ${CONNECTION_ALLOWLIST}.`
  )
  return 0
}

if (isDirectRun()) {
  process.exitCode = await main(process.argv.slice(2))
}
