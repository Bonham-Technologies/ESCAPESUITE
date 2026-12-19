/**
 * The pre-deploy gate for the hosted Content-Security-Policy (ESCSUITE-543).
 *
 * `vercel.json` sets no CSP: `scripts/build-all.mjs` writes one per scope to
 * `.vercel/output/config.json` (`scripts/hosted-csp.mjs`), and `vercel build`
 * then merges `vercel.json`'s headers, redirects and rewrites with those routes
 * and writes the merged list back to the same `config.json` (vercel 68.4.0,
 * `doBuild` in `@vercel/cli-support`'s `commands/build`). `vercel deploy
 * --prebuilt` uploads that directory as it is. So if a CLI release stopped
 * adopting the build's routes, or put them where they no longer apply, the
 * deployment would ship with no CSP at all. CI runs this script between
 * "Build with Vercel" and "Deploy to Vercel" and does not deploy unless the
 * merged output still:
 *
 * - has exactly the three scope routes `scripts/hosted-csp.mjs` writes, each a
 *   `continue` header route, ahead of the first `handle` entry and of every
 *   route that ends routing (a redirect, a rewrite, a status);
 * - has no other route that sets a Content-Security-Policy;
 * - allows `'unsafe-inline'` in no `script-src`, and serves every inline
 *   script of every page in `static/` under a policy that lists its hash
 *   (`buildOutputProblems`);
 * - names the release video sources (`scripts/release-videos.mjs`) in a
 *   route's `media-src` exactly when a page that route serves carries a docs
 *   how-to video, and in no other directive (`buildOutputProblems`,
 *   ESCSUITE-641);
 * - ships `static/craft/index.html` and `static/artist/index.html`.
 *
 * Usage: node scripts/verify-vercel-output.mjs [<output dir>]
 * (default `.vercel/output` under the repository root). Node built-ins only.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOSTED_CSP_SCOPES, buildOutputProblems } from './hosted-csp.mjs'

const CSP = 'content-security-policy'

function cspOf(route) {
  const entry = Object.entries(route?.headers ?? {}).find(([key]) => key.toLowerCase() === CSP)
  return entry?.[1]
}

/** Why the Build Output API directory at `outputDir` must not be deployed, or `[]`. */
export function vercelOutputProblems(outputDir) {
  const configPath = join(outputDir, 'config.json')
  if (!existsSync(configPath)) return [`${configPath} does not exist: vercel build left no Build Output API config`]
  let config
  try {
    config = JSON.parse(readFileSync(configPath, 'utf8'))
  } catch (error) {
    return [`${configPath} is not JSON: ${error.message}`]
  }
  const routes = Array.isArray(config.routes) ? config.routes : []
  const problems = []

  const firstHandle = routes.findIndex((route) => route && 'handle' in route)
  const firstTerminal = routes.findIndex(
    (route) => route && !('handle' in route) && !route.continue && (route.dest !== undefined || route.status !== undefined)
  )
  for (const scope of HOSTED_CSP_SCOPES) {
    const at = routes.findIndex((route) => route?.src === scope.src && cspOf(route) !== undefined)
    if (at === -1) {
      problems.push(`the ${scope.name} Content-Security-Policy route (${scope.src}) is missing from config.json`)
      continue
    }
    const route = routes[at]
    if (route.continue !== true) problems.push(`${scope.src}: the CSP route is not a continue route`)
    if (route.dest !== undefined || route.status !== undefined) problems.push(`${scope.src}: the CSP route also rewrites or sets a status`)
    if (firstHandle !== -1 && at > firstHandle) {
      problems.push(`${scope.src}: the CSP route comes after the first handle entry (${routes[firstHandle].handle})`)
    }
    if (firstTerminal !== -1 && at > firstTerminal) {
      problems.push(`${scope.src}: the CSP route comes after ${routes[firstTerminal].src}, which ends routing`)
    }
  }

  const expected = new Set(HOSTED_CSP_SCOPES.map((scope) => scope.src))
  const seen = new Set()
  for (const route of routes) {
    if (cspOf(route) === undefined) continue
    if (!expected.has(route.src)) problems.push(`${route.src}: sets a Content-Security-Policy that is not one of the build's scope routes`)
    else if (seen.has(route.src)) problems.push(`${route.src}: sets a Content-Security-Policy more than once`)
    seen.add(route.src)
  }

  for (const page of ['craft/index.html', 'artist/index.html']) {
    if (!existsSync(join(outputDir, 'static', page))) problems.push(`static/${page} is missing`)
  }

  problems.push(...buildOutputProblems(outputDir))
  return problems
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
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const outputDir = resolve(process.argv[2] ?? join(root, '.vercel', 'output'))
  let problems
  try {
    problems = vercelOutputProblems(outputDir)
  } catch (error) {
    problems = [error.message]
  }
  if (problems.length > 0) {
    console.error(`❌ ${outputDir} must not be deployed: the hosted Content-Security-Policy would not hold.\n   - ${problems.join('\n   - ')}`)
    process.exit(1)
  }
  console.log(`✅ ${outputDir}: every page is served under its scope's hashed Content-Security-Policy.`)
}
