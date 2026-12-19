/**
 * Keeps the README's privacy line true (ESCSUITE-560). The checks live in
 * `scripts/readme-privacy.mjs`; here they run on the real README and sources,
 * and on copies broken on purpose, to show each one bites.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { OFFLINE_CSP_EXTRA } from './offline-csp.mjs'
import {
  CHECK_LINK,
  DOCS_INDEX,
  DOCS_INDEX_SCOPED_CLAIMS,
  MEDIA_CLAIM,
  PRIVACY_CLAIMS,
  RECORDS_LINK,
  RELEASE_VIDEO_EXCEPTION,
  THREAT_MODEL_ANALYTICS_HOST,
  THREAT_MODEL_OLD_HOST,
  THREAT_MODEL_OLD_ROW,
  THREAT_MODEL_ROW,
  analyticsEntry,
  broadLeavesProblems,
  docsIndexPrivacyProblems,
  privacyLine,
  readSources,
  readmePrivacyProblems,
} from './readme-privacy.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readme = readFileSync(join(root, 'README.md'), 'utf8')
const sources = readSources(root)

/** `readme` with `from` replaced once; fails the test if `from` is missing. */
function broken(from, to, text = readme) {
  assert.ok(text.includes(from), `fixture text is in the README: ${from}`)
  return text.replace(from, to)
}

/** The problems, asserting at least one matches `pattern`. */
function assertCaught(problems, pattern) {
  assert.ok(
    problems.some((p) => pattern.test(p)),
    `expected a problem matching ${pattern}, got: ${JSON.stringify(problems)}`,
  )
}

test('the README and its sources pass every privacy check', () => {
  assert.deepEqual(readmePrivacyProblems(readme, sources), [])
})

test('the privacy line keeps the media claim and adds the scoped network claims', () => {
  const line = privacyLine(readme)
  assert.ok(line, 'the README has a privacy line')
  for (const claim of PRIVACY_CLAIMS) assert.ok(line.includes(claim), claim)
  assert.ok(readme.includes(MEDIA_CLAIM), 'README line 10 keeps its media claim')
})

test('the old unscoped wording is caught', () => {
  const old =
    "What it can't do yet, what the hosted site sends, and how to check for yourself that nothing leaves your machine: [Known limitations](https://escapesuite.tech/limitations)."
  const problems = readmePrivacyProblems(broken(privacyLine(readme), old), sources)
  assertCaught(problems, /no privacy line/)
  assertCaught(problems, /leaves or does not leave your machine outside/)
})

test('each claim dropped from the line is caught', () => {
  for (const claim of PRIVACY_CLAIMS) {
    const problems = readmePrivacyProblems(broken(claim, 'X'), sources)
    assert.ok(problems.length > 0, `dropping "${claim}" is caught`)
  }
  // A broadened claim reads as a dropped one: "page views" alone, or "anywhere".
  assertCaught(
    readmePrivacyProblems(broken('page-view and event records', 'page views'), sources),
    /no longer says "Its own address serves its pages and receives its page-view and event records/,
  )
})

test('the how-to video exception dropped from the line is caught (ESCSUITE-641)', () => {
  const unscoped = broken(PRIVACY_CLAIMS[1], 'The hosted site talks only to its own address.')
  assertCaught(readmePrivacyProblems(unscoped, sources), /no longer says "The hosted site talks only to its own address, apart from a how-to video/)
  for (const [from, to] of [
    ['only when you press play', 'when the page opens'],
    ["the project's GitHub releases", 'a video host'],
    ['a how-to video in its docs', 'videos'],
  ]) {
    assertCaught(readmePrivacyProblems(broken(from, to), sources), /no longer says "The hosted site talks only to its own address, apart from/)
  }
})

test('a link without its anchor is caught', () => {
  for (const [link, anchor] of [
    [CHECK_LINK, /does not link .*#check-it-yourself/],
    [RECORDS_LINK, /does not link .*#hosted-analytics/],
  ]) {
    const problems = readmePrivacyProblems(broken(`](${link})`, '](https://escapesuite.tech/limitations#x)'), sources)
    assertCaught(problems, anchor)
  }
})

test('a broad "leaves your machine" claim elsewhere is caught', () => {
  for (const claim of ['Nothing leaves your machine, ever.', 'Nothing leaves your computer.', 'No data leaves your browser.']) {
    const extra = broken('## ', `${claim}\n\n## `)
    assertCaught(readmePrivacyProblems(extra, sources), /leaves or does not leave your machine outside/)
  }
})

test('a broad claim added beside either scoped claim is caught', () => {
  for (const scoped of [PRIVACY_CLAIMS[0], MEDIA_CLAIM]) {
    const extra = broken(scoped, `${scoped} Nothing else leaves your machine either.`)
    assertCaught(readmePrivacyProblems(extra, sources), /leaves or does not leave your machine outside/)
  }
})

test('the hosted-analytics entry stops at the next entry when it has no sources', () => {
  const noSources = sources.limitations.replace(/(id: 'hosted-analytics'[\s\S]*?)sources:/, '$1refs:')
  assert.notEqual(noSources, sources.limitations)
  const entry = analyticsEntry(noSources)
  assert.ok(entry.includes('a page view'), 'the entry is found')
  assert.ok(!entry.includes('network-readout'), 'the next entry is not part of it')
})

test('"anonymous" anywhere in the README is caught', () => {
  const extra = broken('page-view and event records', 'anonymous page-view and event records')
  assertCaught(readmePrivacyProblems(extra, sources), /anonymous/)
})

test('a renamed Check it yourself heading is caught', () => {
  const page = sources.limitationsPage.replace('id="check-it-yourself"', 'id="verify"')
  assert.notEqual(page, sources.limitationsPage)
  assertCaught(readmePrivacyProblems(readme, { ...sources, limitationsPage: page }), /check-it-yourself/)
})

test('a Limitations page that stops giving entries their ids is caught', () => {
  const page = sources.limitationsPage.replace('id={limitation.id}', '')
  assert.notEqual(page, sources.limitationsPage)
  assertCaught(readmePrivacyProblems(readme, { ...sources, limitationsPage: page }), /#hosted-analytics would not land/)
})

test('a threat model that drops its hosted-site row is caught', () => {
  const threatModel = sources.threatModel.replace(THREAT_MODEL_ROW, '| The hosted site talks to its CDN. |')
  assert.notEqual(threatModel, sources.threatModel)
  assertCaught(readmePrivacyProblems(readme, { ...sources, threatModel }), /THREAT-MODEL\.md no longer has the row/)
})

test("a threat model row that drops the how-to video exception is caught (ESCSUITE-641)", () => {
  assert.ok(sources.threatModel.includes(THREAT_MODEL_ROW), 'the row names the exception')
  assert.ok(!sources.threatModel.includes(THREAT_MODEL_OLD_ROW), 'the old row is gone')
  const threatModel = sources.threatModel.replace(THREAT_MODEL_ROW, THREAT_MODEL_OLD_ROW)
  assert.notEqual(threatModel, sources.threatModel)
  const problems = readmePrivacyProblems(readme, { ...sources, threatModel })
  assertCaught(problems, /THREAT-MODEL\.md has the row "\| The hosted site talks only to its own address\. \|": name the how-to videos' exception/)
  assertCaught(problems, /THREAT-MODEL\.md no longer has the row/)
  const playless = sources.threatModel.replace(THREAT_MODEL_ROW, THREAT_MODEL_ROW.replace(' only when you press play', ''))
  assertCaught(readmePrivacyProblems(readme, { ...sources, threatModel: playless }), /THREAT-MODEL\.md no longer has the row/)
})

test('each offline build has a policy, and one that admits a network source is caught', () => {
  assert.deepEqual(Object.keys(sources.offlinePolicies), Object.keys(OFFLINE_CSP_EXTRA))
  for (const app of Object.keys(OFFLINE_CSP_EXTRA)) {
    // offlineCsp() itself refuses a network source, so break the built policy text.
    const offline = { ...sources.offlinePolicies, [app]: `${sources.offlinePolicies[app]}; img-src https://cdn.example.com` }
    assertCaught(
      readmePrivacyProblems(readme, { ...sources, offlinePolicies: offline }),
      new RegExp(`offline ${app} policy admits img-src https://cdn`),
    )
  }
})

test("'unsafe-inline' outside style-src is caught", () => {
  const csp = { ...sources.csp, 'script-src': [...sources.csp['script-src'], "'unsafe-inline'"] }
  assertCaught(readmePrivacyProblems(readme, { ...sources, csp }), /script-src allows 'unsafe-inline'/)
})

test('a hosted CSP that allows another host is caught', () => {
  for (const directive of ['connect-src', 'img-src', 'script-src', 'default-src']) {
    const csp = { ...sources.csp, [directive]: [...sources.csp[directive], 'https://cdn.example.com'] }
    assertCaught(readmePrivacyProblems(readme, { ...sources, csp }), new RegExp(`${directive} allows https://cdn`))
  }
  const scheme = { ...sources.csp, 'media-src': [...sources.csp['media-src'], 'https:'] }
  assertCaught(readmePrivacyProblems(readme, { ...sources, csp: scheme }), /media-src allows https:/)
  const { 'connect-src': _, ...noConnect } = sources.csp
  assertCaught(readmePrivacyProblems(readme, { ...sources, csp: noConnect }), /no connect-src/)
})

test("the how-to video exception is exactly the project's release downloads, in media-src alone (ESCSUITE-641)", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(sources.releaseVideoExtra).map(([name, list]) => [name, [...list]])),
    Object.fromEntries(Object.entries(RELEASE_VIDEO_EXCEPTION).map(([name, list]) => [name, [...list]])),
  )
  for (const releaseVideoExtra of [
    { 'media-src': ['https://github.com', 'https://release-assets.githubusercontent.com'] },
    { 'media-src': [...RELEASE_VIDEO_EXCEPTION['media-src'], 'https://objects.githubusercontent.com'] },
    { 'media-src': [RELEASE_VIDEO_EXCEPTION['media-src'][0]] },
    { ...RELEASE_VIDEO_EXCEPTION, 'connect-src': RELEASE_VIDEO_EXCEPTION['media-src'] },
    { 'img-src': RELEASE_VIDEO_EXCEPTION['media-src'] },
  ]) {
    assertCaught(readmePrivacyProblems(readme, { ...sources, releaseVideoExtra }), /how-to video exception is .*recheck "apart from a how-to video"/)
  }
})

test("a scope's own extra that names a network source is caught (ESCSUITE-641)", () => {
  for (const extra of [{ 'media-src': ['https://cdn.example.com'] }, { 'script-src': ["'wasm-unsafe-eval'", 'https:'] }]) {
    const cspExtra = { ...sources.cspExtra, hub: extra }
    assertCaught(readmePrivacyProblems(readme, { ...sources, cspExtra }), /the hosted CSP's hub scope adds .* recheck "talks only to its own address"/)
  }
  // ARTIST's 'wasm-unsafe-eval' is a keyword, not a host.
  assert.deepEqual(readmePrivacyProblems(readme, { ...sources, cspExtra: { artist: { 'script-src': ["'wasm-unsafe-eval'", 'blob:'] } } }), [])
})

test('a hosted-analytics entry that stops backing the line is caught', () => {
  const entry = analyticsEntry(sources.limitations)
  assert.ok(entry.includes('a page view'), 'the entry is found')
  for (const [from, to] of [
    ['a named event', 'an event'],
    ['on escapesuite.tech itself', 'on our analytics provider'],
    ['makes no network requests', 'makes few network requests'],
    ['a page view', 'a visit'],
  ]) {
    const limitations = sources.limitations.replace(from, to)
    assert.notEqual(limitations, sources.limitations, from)
    assertCaught(readmePrivacyProblems(readme, { ...sources, limitations }), new RegExp(`no longer says "${from}"`))
  }
  const gone = sources.limitations.replace("id: 'hosted-analytics'", "id: 'hosted-stats'")
  assertCaught(readmePrivacyProblems(readme, { ...sources, limitations: gone }), /no hosted-analytics entry/)
})

// ESCSUITE-614: the Docs index (docs/user/README.md, the hosted /docs page and
// the offline guide's first page) gets the same guard as the root README.
const docsIndex = readFileSync(join(root, DOCS_INDEX), 'utf8')

test('the Docs index makes no broad "nothing leaves your device" claim', () => {
  assert.deepEqual(docsIndexPrivacyProblems(docsIndex), [])
  for (const claim of DOCS_INDEX_SCOPED_CLAIMS) {
    assert.ok(docsIndex.replace(/\s+/g, ' ').includes(claim), `the Docs index still says "${claim}"`)
  }
})

test('a broad claim in the Docs index is caught', () => {
  for (const claim of [
    'Nothing leaves your device.',
    'Nothing at all leaves your machine.',
    'No data ever leaves your computer.',
    'Nothing leaves the browser.',
    'nothing\n  leaves your\n  device',
  ]) {
    assertCaught(docsIndexPrivacyProblems(`${claim}\n\n${docsIndex}`), /Docs index says/)
  }
})

test("the Docs index's old wording is caught", () => {
  for (const [from, to] of [
    ['that your recordings never leave your device', 'that nothing leaves your device'],
    ['"nothing you record or edit leaves your machine"', '"nothing leaves your machine"'],
  ]) {
    assert.ok(docsIndex.includes(from), `fixture text is in the Docs index: ${from}`)
    assertCaught(docsIndexPrivacyProblems(docsIndex.replace(from, to)), /Docs index says/)
  }
})

test('a broad claim beside a scoped one in the Docs index is caught', () => {
  for (const scoped of DOCS_INDEX_SCOPED_CLAIMS) {
    const at = docsIndex.indexOf(scoped)
    assert.ok(at !== -1, `the scoped claim is on one line: ${scoped}`)
    const text = `${docsIndex.slice(0, at + scoped.length)}, and nothing else leaves your device either${docsIndex.slice(at + scoped.length)}`
    assertCaught(docsIndexPrivacyProblems(text), /Docs index says/)
  }
})

// ESCSUITE-622: the last broad "nothing leaves" phrases outside the README and
// the Docs index say only what the CSPs and network-silence.spec.ts prove.
const offlineGuide = readFileSync(join(root, 'docs/user/offline.md'), 'utf8')
const routeMeta = readFileSync(join(root, 'apps/plan/src/lib/routeMeta.ts'), 'utf8')
const PRIVACY_PAGE_CLAIM = DOCS_INDEX_SCOPED_CLAIMS[1]

/** The /docs/privacy entry of `routeMeta.ts`: its title and meta description. */
function privacyMeta(text) {
  const start = text.indexOf("'/docs/privacy'")
  assert.ok(start !== -1, 'routeMeta.ts has a /docs/privacy entry')
  return text.slice(start, text.indexOf('},', start))
}

/** The Known limitations page's h1 text. */
function limitationsHeading(page) {
  const h1 = page.match(/<h1[^>]*>([^<]*)<\/h1>/)
  assert.ok(h1, 'Limitations.tsx has an h1')
  return h1[1]
}

test('the offline guide makes no broad "nothing leaves" claim', () => {
  assert.deepEqual(broadLeavesProblems(offlineGuide, 'docs/user/offline.md'), [])
  assert.ok(offlineGuide.includes('**The pages talk only to your server, and the hand-off works.**'))
})

test('the hub route descriptions make no broad "nothing leaves" claim', () => {
  assert.deepEqual(broadLeavesProblems(routeMeta, 'routeMeta.ts'), [])
  assert.ok(privacyMeta(routeMeta).includes(PRIVACY_PAGE_CLAIM), `the /docs/privacy description quotes "${PRIVACY_PAGE_CLAIM}"`)
})

test('the Known limitations heading makes no broad "nothing leaves" claim', () => {
  assert.deepEqual(broadLeavesProblems(limitationsHeading(sources.limitationsPage), 'the Known limitations heading'), [])
})

test("the threat model says the hosted CSP refuses network-silence's one allowed host", () => {
  assert.ok(sources.threatModel.includes(THREAT_MODEL_ANALYTICS_HOST), THREAT_MODEL_ANALYTICS_HOST)
  assert.ok(!sources.threatModel.includes(THREAT_MODEL_OLD_HOST), THREAT_MODEL_OLD_HOST)
})

test('each old broad phrase put back is caught', () => {
  const offline = broken(
    '**The pages talk only to your server, and the hand-off works.**',
    '**Nothing leaves your server, and the hand-off works.**',
    offlineGuide,
  )
  assertCaught(broadLeavesProblems(offline, 'docs/user/offline.md'), /^docs\/user\/offline\.md says/)
  for (const phrase of ['No data leaves your server', 'Your data never leaves your server', 'Nothing you do leaves the network']) {
    const reworded = broken('The pages talk only to your server', phrase, offlineGuide)
    assertCaught(broadLeavesProblems(reworded, 'docs/user/offline.md'), /^docs\/user\/offline\.md says/)
  }

  const meta = broken(
    `What '${PRIVACY_PAGE_CLAIM}' covers,`,
    "What 'nothing leaves your machine' covers in ESCAPE Suite,",
    routeMeta,
  )
  assertCaught(broadLeavesProblems(privacyMeta(meta), 'the /docs/privacy description'), /^the \/docs\/privacy description says/)

  const page = broken(
    limitationsHeading(sources.limitationsPage),
    'Known limitations, and how to check nothing leaves',
    sources.limitationsPage,
  )
  assertCaught(broadLeavesProblems(limitationsHeading(page), 'the Known limitations heading'), /^the Known limitations heading says/)
})

test("the threat model's old analytics-host wording is caught", () => {
  const at = sources.threatModel.indexOf('but one, the host of')
  assert.ok(at !== -1, 'fixture text is in the threat model')
  const threatModel = sources.threatModel.replace(/but one, the host of[^)]*\)/, `${THREAT_MODEL_OLD_HOST})`)
  assert.notEqual(threatModel, sources.threatModel)
  const problems = readmePrivacyProblems(readme, { ...sources, threatModel })
  assertCaught(problems, /no longer says the one allowed off-origin host/)
  assertCaught(problems, /says "but one Vercel analytics host"/)
})
