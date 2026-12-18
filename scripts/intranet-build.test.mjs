/**
 * The intranet build's analytics check (ESCSUITE-608): `pnpm build:intranet`
 * fails unless the built site carries no `@vercel/analytics` runtime.
 *
 * The markers came from diffing a hosted build against a `VITE_ANALYTICS=off`
 * one. These fixtures use the runtime's own text from a hosted build, and the
 * strings every build carries that must not count (the network readout's
 * labels, the service worker's `/_vercel/` skip, the docs' prose). A real
 * hosted `dist/` is flagged too: the production e2e suite reads this check to
 * pick its expectations (`apps/e2e/utils/distFlavour.ts`), and its hosted
 * network-silence test fails unless the analytics runtime really ran.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { ANALYTICS_RUNTIME_MARKERS, analyticsRuntimeProblems, hostedDocLinkProblems } from './intranet-build.mjs'

const tmpDirs = []
after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true })
})

function site(files) {
  const dist = mkdtempSync(join(tmpdir(), 'intranet-build-test-'))
  tmpDirs.push(dist)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, file)), { recursive: true })
    writeFileSync(join(dist, file), text)
  }
  return dist
}

// What every build carries, the intranet one included.
const EVERY_BUILD = {
  'index.html': '<p>Both kinds of record go to /_vercel/insights/ on escapesuite.tech itself.</p>',
  'sw.js': "if (url.pathname === '/_vercel' || url.pathname.startsWith('/_vercel/')) return;",
  'craft/index.html': '<script>const ug=`/_vercel/insights/`,dg=[`va.vercel-scripts.com`];</script>',
}

test('a site with only the strings every build carries has no analytics runtime', () => {
  assert.deepEqual(analyticsRuntimeProblems(site(EVERY_BUILD)), [])
})

test("the hosted bundles' analytics runtime is found, per file and marker", () => {
  const dist = site({
    ...EVERY_BUILD,
    // Minified out of a hosted build's ESCAPEARTIST and hub bundles.
    'artist/index.html': '<script>tSrc?MA(e.scriptSrc):kA()?`https://va.vercel-scripts.com/v1/script.debug.js`:e.basePath</script>',
    'assets/index-abc.js': 'e}}catch{}e_(n.mode);let r={sdkn:Xg+(n.framework?`/${n.framework}`:``),s',
  })
  assert.deepEqual(analyticsRuntimeProblems(dist), [
    'artist/index.html carries the analytics runtime ("va.vercel-scripts.com/v1/script.debug.js")',
    'assets/index-abc.js carries the analytics runtime ("sdkn:")',
  ])
})

test('the markers are specific to the runtime', () => {
  assert.deepEqual([...ANALYTICS_RUNTIME_MARKERS], ['va.vercel-scripts.com/v1/script.debug.js', 'sdkn:'])
  // Stylesheets and images are not scanned.
  assert.deepEqual(analyticsRuntimeProblems(site({ 'assets/x.css': '/* sdkn: */', 'icon.svg': 'sdkn:' })), [])
})

test('a docs page that links the hosted site is found, per file and link (ESCSUITE-636)', () => {
  const dist = site({
    'docs/index.html': '<a href="/craft/">Craft</a> <a href="https://example.com/">x</a> <a href="/docs/faq">FAQ</a>',
    'docs/getting-started/index.html': '<a class="c" href="https://escapesuite.tech/craft/">Craft</a>',
    'docs/offline/index.html': "<a href='https://escapesuite.tech/limitations#x'>Limits</a>",
    // Not a docs page, and not an anchor: both may name the hosted site.
    'index.html': '<a href="https://escapesuite.tech/">Home</a>',
    'docs/other/index.html': '<link rel="canonical" href="https://escapesuite.tech/docs/other"><meta property="og:url" content="https://escapesuite.tech/docs/other">',
  })
  assert.deepEqual(hostedDocLinkProblems(dist), [
    'docs/getting-started/index.html links "https://escapesuite.tech/craft/"',
    'docs/offline/index.html links "https://escapesuite.tech/limitations#x"',
  ])
})
