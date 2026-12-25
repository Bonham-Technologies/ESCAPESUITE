/**
 * Keeps the README's privacy line true (ESCSUITE-560). The line, in the
 * "Use it now" section, says what leaves the machine and what does not:
 *
 *   Your recordings and edits never leave your machine. The hosted site talks
 *   only to its own address, apart from a how-to video in its docs, which
 *   loads from the project's GitHub releases only when you press play. Its
 *   own address serves its pages and receives its page-view and event
 *   records; the offline file makes no network requests. What each record
 *   holds: hosted analytics. How to check all of this yourself: Check it
 *   yourself.
 *
 * `readmePrivacyProblems(readme, sources)` checks that the README still says
 * exactly that, makes no broader claim, links the proof, and that the sources
 * the claims rest on still say the same:
 *
 * - "talks only to its own address, apart from a how-to video": the hosted
 *   Content-Security-Policy (`scripts/hosted-csp.mjs`) names no source but its
 *   own origin and local `data:`/`blob:` contents, and `docs/THREAT-MODEL.md`
 *   keeps the same row, with the same exception (ESCSUITE-641);
 * - "receives its page-view and event records": the Limitations page's
 *   `hosted-analytics` entry (`apps/plan/src/pages/Limitations/limitationsData.ts`);
 * - "the offline file makes no network requests": each offline build's policy
 *   (`scripts/offline-csp.mjs`) admits no network scheme or host, and the
 *   same entry says so;
 * - "apart from a how-to video": the one exception the hosted policy makes,
 *   `RELEASE_VIDEO_EXTRA` (`scripts/hosted-csp.mjs`), adds exactly the
 *   project's release download path and GitHub's asset host, to `media-src`
 *   alone, and no scope's own extra (`HOSTED_CSP_EXTRA`) names a network
 *   source (ESCSUITE-641);
 * - the links' targets: that entry's own section and the "Check it yourself"
 *   heading on the Limitations page.
 *
 * A failure names the claim to recheck, so a change to the policy or the
 * analytics entry brings the README's wording back into review.
 *
 * `docsIndexPrivacyProblems(text)` gives the Docs index (`docs/user/README.md`,
 * the hosted /docs page and the offline guide's first page) the same guard
 * (ESCSUITE-614): it may say that your recordings never leave your device, and
 * name the privacy page's own claim, but never that nothing at all leaves it.
 * `broadLeavesProblems(text, where)` is that check for any other text, named
 * by `where`: the offline guide, the hub's route descriptions (the /docs/privacy
 * meta description among them) and the Known limitations heading (ESCSUITE-622).
 *
 * The threat model's hosted-site row must say what `network-silence.spec.ts`
 * proves of its one allowed off-origin host: that the hosted CSP refuses it,
 * not that it is an analytics host the page talks to (ESCSUITE-622).
 *
 * Plain ESM with no dependencies; `scripts/readme-privacy.test.mjs` runs it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOSTED_CSP_DIRECTIVES, HOSTED_CSP_EXTRA, RELEASE_VIDEO_EXTRA } from './hosted-csp.mjs'
import { OFFLINE_CSP_EXTRA, networkSources, offlineCsp, scriptHash } from './offline-csp.mjs'

/** The links the privacy line ends with: what a record holds, and how to check. */
export const RECORDS_LINK = 'https://escapesuite.tech/limitations#hosted-analytics'
export const CHECK_LINK = 'https://escapesuite.tech/limitations#check-it-yourself'

/** The claims the privacy line makes, each worded exactly as in the README. */
export const PRIVACY_CLAIMS = Object.freeze([
  'Your recordings and edits never leave your machine.',
  "The hosted site talks only to its own address, apart from a how-to video in its docs, which loads from the project's GitHub releases only when you press play.",
  'Its own address serves its pages and receives its page-view and event records',
  'the offline file makes no network requests',
  'What each record holds:',
  'How to check all of this yourself:',
])

/**
 * `docs/THREAT-MODEL.md`'s row for the hosted site's network claim, with the
 * one exception the docs' how-to videos make (ESCSUITE-641).
 */
export const THREAT_MODEL_ROW =
  "| The hosted site talks only to its own address, apart from a docs page's how-to video, which loads from the project's GitHub releases only when you press play. |"

/** The row's wording before ESCSUITE-641, which named no exception for the how-to videos. */
export const THREAT_MODEL_OLD_ROW = '| The hosted site talks only to its own address. |'

/**
 * What the threat model's hosted-site row says of the one off-origin host
 * `network-silence.spec.ts` allows, worded exactly as there: the hosted CSP
 * refuses it (`scripts/hosted-csp.mjs`), so nothing loads from it.
 */
export const THREAT_MODEL_ANALYTICS_HOST = 'which the hosted CSP refuses'

/** The row's old wording, which read as if the page talked to an analytics host. */
export const THREAT_MODEL_OLD_HOST = 'but one Vercel analytics host'

/** README line 10's media claim: the only place "leaves your machine" may stand unqualified. */
export const MEDIA_CLAIM = 'Nothing you record or edit ever leaves your machine.'

/**
 * The only network sources the hosted policy may name (ESCSUITE-641), in
 * `media-src` alone, for a docs page's how-to video: the project's release
 * downloads and the host GitHub redirects them to. Pinned here as text, so a
 * wider source in `scripts/release-videos.mjs` brings this line into review.
 */
export const RELEASE_VIDEO_EXCEPTION = Object.freeze({
  'media-src': Object.freeze([
    'https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/',
    'https://release-assets.githubusercontent.com',
  ]),
})

/** CSP sources that keep every request on the page's own origin or in the tab. */
export const OWN_SOURCES = Object.freeze(["'self'", "'none'", 'data:', 'blob:'])

/** Sources allowed in one directive only: inline styles load nothing. */
export const DIRECTIVE_EXTRAS = Object.freeze({ 'style-src': Object.freeze(["'unsafe-inline'"]) })

/** Phrases the hosted-analytics entry must keep for the README's line to stay true. */
export const ANALYTICS_PHRASES = Object.freeze([
  'a page view',
  'a named event',
  'on escapesuite.tech itself',
  'makes no network requests',
])

/**
 * The files the claims rest on, read from `root`, plus the hosted policy.
 * Tests pass their own copies to show each check bites.
 */
export function readSources(root) {
  return {
    limitations: readFileSync(join(root, 'apps/plan/src/pages/Limitations/limitationsData.ts'), 'utf8'),
    limitationsPage: readFileSync(join(root, 'apps/plan/src/pages/Limitations/Limitations.tsx'), 'utf8'),
    threatModel: readFileSync(join(root, 'docs/THREAT-MODEL.md'), 'utf8'),
    csp: HOSTED_CSP_DIRECTIVES,
    cspExtra: HOSTED_CSP_EXTRA,
    releaseVideoExtra: RELEASE_VIDEO_EXTRA,
    offlinePolicies: offlinePolicies(OFFLINE_CSP_EXTRA),
  }
}

/** Each offline build's policy, by app, with a stand-in for its script hashes. */
export function offlinePolicies(extras) {
  const hash = scriptHash('0')
  return Object.fromEntries(
    Object.entries(extras).map(([app, extra]) => [app, offlineCsp({ scriptHashes: [hash], extra })]),
  )
}

/** The body text of the `hosted-analytics` entry in `limitationsData.ts`, or ''. */
export function analyticsEntry(limitations) {
  const start = limitations.indexOf("id: 'hosted-analytics'")
  if (start === -1) return ''
  // Up to its own `sources:`, and never past the next entry's `id:`.
  const ends = [limitations.indexOf('sources:', start), limitations.indexOf('id: ', start + 1)].filter((i) => i !== -1)
  return limitations.slice(start, ends.length > 0 ? Math.min(...ends) : undefined)
}

/** How the privacy line is found, even when a claim in it was reworded. */
export const PRIVACY_LINE_MARKER = 'The hosted site talks only to its own address'

/** The README line that holds the privacy claims, or undefined. */
export function privacyLine(readme) {
  return readme.split('\n').find((line) => line.includes(PRIVACY_LINE_MARKER))
}

/** The Docs index, relative to the repository root. */
export const DOCS_INDEX = 'docs/user/README.md'

/**
 * The scoped claims the Docs index may make, each worded exactly as there: the
 * Known limitations link's, and the privacy page's own first-line claim
 * (`docs/user/privacy.md`), which its link quotes.
 */
export const DOCS_INDEX_SCOPED_CLAIMS = Object.freeze([
  'your recordings never leave your device',
  'nothing you record or edit leaves your machine',
])

/** "leaves your device" (or server, or network) and its kin, or "nothing leaves" on its own. */
const BROAD_LEAVES = [
  /\b(?:leaves?|leaving) (?:your|the|this) (?:machine|computer|device|browser|server|network)\b/gi,
  /\bnothing (?:at all |else )?(?:ever )?leaves\b/gi,
]

/**
 * Every broad "nothing leaves your device" claim in `text`, each problem naming
 * `where` the text is; [] when there is none. Whitespace is collapsed first, so
 * a claim the Markdown wraps across lines is still read whole, and only the
 * scoped claims themselves are exempt, not the sentences around them.
 */
export function broadLeavesProblems(text, where) {
  let rest = text.replace(/\s+/g, ' ')
  for (const claim of DOCS_INDEX_SCOPED_CLAIMS) rest = rest.split(claim).join(' ')
  const problems = []
  for (const pattern of BROAD_LEAVES) {
    for (const match of rest.matchAll(pattern)) {
      const context = rest.slice(Math.max(0, match.index - 40), match.index + match[0].length).trim()
      problems.push(
        `${where} says "…${context}": say what stays on the device (your recordings and edits), not that nothing at all leaves it`,
      )
    }
  }
  return problems
}

/** Every broad "nothing leaves your device" claim in the Docs index; [] when there is none. */
export function docsIndexPrivacyProblems(text) {
  return broadLeavesProblems(text, 'the Docs index')
}

/** Every problem with the README's privacy line and its sources; [] when all hold. */
export function readmePrivacyProblems(readme, sources) {
  const problems = []
  const line = privacyLine(readme)
  if (line === undefined) {
    problems.push(`the README has no privacy line (looked for "${PRIVACY_LINE_MARKER}")`)
  } else {
    for (const claim of PRIVACY_CLAIMS) {
      if (!line.includes(claim)) problems.push(`the privacy line no longer says "${claim}"`)
    }
    for (const link of [RECORDS_LINK, CHECK_LINK]) {
      if (!line.includes(`](${link})`)) problems.push(`the privacy line does not link ${link}`)
    }
  }

  readme.split('\n').forEach((text, i) => {
    // Only the two scoped claims themselves are exempt, not the rest of their lines.
    const rest = text.replace(MEDIA_CLAIM, '').replace(PRIVACY_CLAIMS[0], '')
    if (/\b(?:leaves?|leaving) your (?:machine|computer|device|browser)\b/i.test(rest)) {
      problems.push(`README line ${i + 1} says something leaves or does not leave your machine outside the two scoped claims`)
    }
    if (/\banonymous/i.test(text)) {
      problems.push(`README line ${i + 1} calls something anonymous, which no source backs`)
    }
  })

  if (!/\bid="check-it-yourself"/.test(sources.limitationsPage)) {
    problems.push('Limitations.tsx has no id="check-it-yourself" for the privacy line\'s link')
  }
  if (!/<section key=\{limitation\.id\} id=\{limitation\.id\}/.test(sources.limitationsPage)) {
    problems.push('Limitations.tsx no longer gives each entry its id, so #hosted-analytics would not land')
  }
  if (sources.threatModel.includes(THREAT_MODEL_OLD_ROW)) {
    problems.push(`docs/THREAT-MODEL.md has the row "${THREAT_MODEL_OLD_ROW}": name the how-to videos' exception`)
  }
  if (!sources.threatModel.includes(THREAT_MODEL_ROW)) {
    problems.push(`docs/THREAT-MODEL.md no longer has the row "${THREAT_MODEL_ROW}": recheck "talks only to its own address"`)
  }
  if (!sources.threatModel.includes(THREAT_MODEL_ANALYTICS_HOST)) {
    problems.push(`docs/THREAT-MODEL.md no longer says the one allowed off-origin host is one "${THREAT_MODEL_ANALYTICS_HOST}": recheck network-silence.spec.ts`)
  }
  if (sources.threatModel.includes(THREAT_MODEL_OLD_HOST)) {
    problems.push(`docs/THREAT-MODEL.md says "${THREAT_MODEL_OLD_HOST}": say the hosted CSP refuses that host and records go to the site's own address`)
  }

  for (const [directive, list] of Object.entries(sources.csp)) {
    for (const source of list) {
      if (!OWN_SOURCES.includes(source) && !(DIRECTIVE_EXTRAS[directive] ?? []).includes(source)) {
        problems.push(`the hosted CSP's ${directive} allows ${source}: recheck "talks only to its own address"`)
      }
    }
  }
  for (const directive of ['default-src', 'connect-src']) {
    if (!sources.csp[directive]) problems.push(`the hosted CSP has no ${directive}: recheck "talks only to its own address"`)
  }

  // A quoted keyword ('self', 'wasm-unsafe-eval') admits no host; anything else that is not local is a network source.
  const isNetwork = (source) => !/^'[^']*'$/.test(source) && !OWN_SOURCES.includes(source)
  for (const [scope, extra] of Object.entries(sources.cspExtra)) {
    for (const [directive, list] of Object.entries(extra)) {
      for (const source of list.filter(isNetwork)) {
        problems.push(`the hosted CSP's ${scope} scope adds ${directive} ${source}: recheck "talks only to its own address"`)
      }
    }
  }
  const video = Object.fromEntries(Object.entries(sources.releaseVideoExtra).map(([name, list]) => [name, [...list]]))
  const pinned = Object.fromEntries(Object.entries(RELEASE_VIDEO_EXCEPTION).map(([name, list]) => [name, [...list]]))
  if (JSON.stringify(video) !== JSON.stringify(pinned)) {
    problems.push(
      `the hosted CSP's how-to video exception is ${JSON.stringify(video)}, not ${JSON.stringify(pinned)}: recheck "apart from a how-to video"`
    )
  }

  for (const [app, policy] of Object.entries(sources.offlinePolicies)) {
    const network = networkSources(policy)
    if (network.length > 0) {
      problems.push(`the offline ${app} policy admits ${network.map((n) => `${n.directive} ${n.source}`).join(', ')}: recheck "the offline file makes no network requests"`)
    }
  }

  const entry = analyticsEntry(sources.limitations)
  if (entry === '') {
    problems.push('limitationsData.ts has no hosted-analytics entry: recheck the records claim')
  } else {
    for (const phrase of ANALYTICS_PHRASES) {
      if (!entry.includes(phrase)) {
        problems.push(`limitationsData.ts hosted-analytics no longer says "${phrase}": recheck the README's privacy line`)
      }
    }
  }
  return problems
}
