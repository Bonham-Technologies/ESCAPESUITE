/**
 * The intranet build's own check (ESCSUITE-608): `pnpm build:intranet`
 * (`scripts/build-all.mjs --intranet`) builds the hosted layout with
 * `VITE_ANALYTICS=off`, and this proves the result carries no analytics
 * runtime before anything is written beside it.
 *
 * The markers are strings only the `@vercel/analytics` runtime puts in a
 * bundle, found by diffing a hosted build against one built with
 * `VITE_ANALYTICS=off`: the debug script's address, which its script injector
 * holds (`getScriptSrc`), and the `sdkn:` key of the attributes it sets on the
 * script it injects. Strings every build carries cannot be markers: the
 * network readout names `va.vercel-scripts.com` and `/_vercel/insights/` to
 * label analytics requests (`packages/shared/src/network/networkLog.ts`), the
 * service worker skips `/_vercel/` (`scripts/offline.mjs`), and the hub's
 * Known limitations page and docs describe the insights path in prose.
 *
 * `apps/e2e/utils/distFlavour.ts` reads the same check to tell which build the
 * production-layout suite is running on.
 *
 * Plain ESM with no dependencies, so `node --test` can test it and the build
 * and the e2e suite can import it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { releaseVideoSources } from './hosted-csp.mjs'

/** Strings only the `@vercel/analytics` runtime puts in a built file. */
export const ANALYTICS_RUNTIME_MARKERS = Object.freeze(['va.vercel-scripts.com/v1/script.debug.js', 'sdkn:'])

/** The built files a runtime could hide in: pages and scripts. */
const SCANNED = /\.(?:html|js|mjs)$/

/** Every `.html`, `.js` and `.mjs` file under `distDir`, relative to it with `/` separators, sorted. */
function scannedFiles(distDir) {
  const found = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile() && SCANNED.test(entry.name)) found.push(relative(distDir, path).split(sep).join('/'))
    }
  }
  walk(distDir)
  return found.sort()
}

/**
 * Why the built site in `distDir` still carries the analytics runtime, one
 * line per file and marker, or `[]` when no page or script does.
 */
export function analyticsRuntimeProblems(distDir) {
  const problems = []
  for (const file of scannedFiles(distDir)) {
    const text = readFileSync(join(distDir, file), 'utf8')
    for (const marker of ANALYTICS_RUNTIME_MARKERS) {
      if (text.includes(marker)) problems.push(`${file} carries the analytics runtime (${JSON.stringify(marker)})`)
    }
  }
  return problems
}

/** An anchor's `href` that names the hosted site's origin (single or double quoted). */
const HOSTED_ANCHOR = /<a\b[^>]*?\shref=(["'])(https:\/\/escapesuite\.tech(?:[/?#][^"']*)?)\1/gi

/**
 * The anchors in the built user guide (`docs/**.html`) that still point at
 * the hosted site (ESCSUITE-636), one line per file and link, or `[]`. Only
 * anchors count: the canonical and `og:url` tags name the hosted site on
 * purpose.
 */
export function hostedDocLinkProblems(distDir) {
  const problems = []
  for (const file of scannedFiles(distDir)) {
    if (!file.startsWith('docs/') || !file.endsWith('.html')) continue
    const text = readFileSync(join(distDir, file), 'utf8')
    for (const match of text.matchAll(HOSTED_ANCHOR)) problems.push(`${file} links ${JSON.stringify(match[2])}`)
  }
  return problems
}

/**
 * The built pages that still carry a docs how-to video (ESCSUITE-641), one
 * line per page and video, or `[]`. The intranet build renders such a page's
 * transcript alone (`vite.user-docs.ts`): its network may not reach GitHub,
 * and its server configs admit no other site in `media-src`.
 */
export function releaseVideoProblems(distDir) {
  const problems = []
  for (const file of scannedFiles(distDir)) {
    if (!file.endsWith('.html')) continue
    for (const src of releaseVideoSources(readFileSync(join(distDir, file), 'utf8'), file)) {
      problems.push(`${file} carries the how-to video ${src}`)
    }
  }
  return problems
}
