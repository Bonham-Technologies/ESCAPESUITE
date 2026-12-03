/**
 * Tests for the pre-deploy gate `scripts/verify-vercel-output.mjs`
 * (ESCSUITE-543). The fixture's config.json has the shape `vercel build` 68.4.0
 * writes back after merging: the build's `continue` CSP routes first, then
 * `vercel.json`'s header routes and redirects, then `{ handle: 'filesystem' }`
 * and the rewrites.
 *
 *   node --test scripts/verify-vercel-output.test.mjs
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { writeBuildOutput } from './hosted-csp.mjs'
import { vercelOutputProblems } from './verify-vercel-output.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const gate = join(here, 'verify-vercel-output.mjs')

/** A built site plus the config.json `vercel build` would leave for it. */
function mergedOutput() {
  const dist = mkdtempSync(join(tmpdir(), 'escsuite-543-gate-dist-'))
  const out = mkdtempSync(join(tmpdir(), 'escsuite-543-gate-out-'))
  const page = (path, body) => {
    mkdirSync(dirname(join(dist, path)), { recursive: true })
    writeFileSync(join(dist, path), `<!doctype html><html><head><meta charset="UTF-8" />${body}</head></html>`)
  }
  const ldJson = '<script type="application/ld+json">{"@type":"WebApplication"}</script>'
  page('index.html', `<script>register("plan")</script>${ldJson}<script type="module" src="/assets/i.js"></script>`)
  page('404.html', `<script>register("plan")</script><script type="module" src="/assets/i.js"></script>`)
  page('craft/index.html', `<script>register("craft")</script><script type="module">craft()</script>`)
  page('artist/index.html', `<script>register("artist")</script><script type="module">artist()</script>`)
  writeBuildOutput(dist, out)
  rmSync(dist, { recursive: true, force: true })

  const configPath = join(out, 'config.json')
  const built = JSON.parse(readFileSync(configPath, 'utf8'))
  built.routes = [
    ...built.routes,
    { src: '^/assets(?:/(.*))$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^(?:/(.*))$', headers: { 'X-Frame-Options': 'SAMEORIGIN' }, continue: true },
    { src: '^/craft$', headers: { Location: '/craft/' }, status: 308 },
    { handle: 'filesystem' },
    { src: '^/craft(?:/(.*))$', dest: '/craft/index.html', check: true },
    { src: '^/artist(?:/(.*))$', dest: '/artist/index.html', check: true },
  ]
  writeFileSync(configPath, JSON.stringify(built, null, 2))
  const edit = (change) => {
    const config = JSON.parse(readFileSync(configPath, 'utf8'))
    change(config)
    writeFileSync(configPath, JSON.stringify(config, null, 2))
  }
  return { out, edit, cleanup: () => rmSync(out, { recursive: true, force: true }) }
}

const cspRoutes = (config) => config.routes.filter((r) => r.headers?.['Content-Security-Policy'])

test('a merged output with the three CSP routes first passes the gate', () => {
  const { out, cleanup } = mergedOutput()
  try {
    assert.deepEqual(vercelOutputProblems(out), [])
    assert.match(execFileSync(process.execPath, [gate, out], { encoding: 'utf8' }), /✅/)
  } finally {
    cleanup()
  }
})

const failures = [
  ['the CLI dropped the build routes', (c) => { c.routes = c.routes.filter((r) => !r.headers?.['Content-Security-Policy']) }, /craft Content-Security-Policy route .* is missing/],
  ['the CSP routes moved past the filesystem handle', (c) => { const csp = cspRoutes(c); c.routes = [...c.routes.filter((r) => !csp.includes(r)), ...csp] }, /after the first handle entry/],
  ['a redirect ends routing before the CSP routes', (c) => { const at = c.routes.findIndex((r) => r.status === 308); c.routes.unshift(...c.routes.splice(at, 1)) }, /after \^\/craft\$, which ends routing/],
  ['vercel.json grew a CSP of its own', (c) => { c.routes.splice(3, 0, { src: '^(?:/(.*))$', headers: { 'Content-Security-Policy': "script-src 'self'" }, continue: true }) }, /not one of the build's scope routes/],
  ['a CSP route stopped continuing', (c) => { delete cspRoutes(c)[1].continue }, /not a continue route/],
  ["a script-src allows 'unsafe-inline'", (c) => { const r = cspRoutes(c)[2]; r.headers['Content-Security-Policy'] = r.headers['Content-Security-Policy'].replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") }, /allows 'unsafe-inline'/],
]

for (const [name, change, expected] of failures) {
  test(`the gate refuses to deploy when ${name}`, () => {
    const { out, edit, cleanup } = mergedOutput()
    try {
      edit(change)
      const problems = vercelOutputProblems(out)
      assert.ok(problems.some((p) => expected.test(p)), problems.join('\n'))
      assert.throws(() => execFileSync(process.execPath, [gate, out], { stdio: 'pipe' }), (error) => error.status === 1)
    } finally {
      cleanup()
    }
  })
}

test('the gate refuses to deploy a page whose hash is missing, a missing app page, or no config', () => {
  const { out, cleanup } = mergedOutput()
  try {
    const artist = join(out, 'static', 'artist', 'index.html')
    writeFileSync(artist, readFileSync(artist, 'utf8').replace('artist()', 'artist(2)'))
    assert.ok(vercelOutputProblems(out).some((p) => /artist\/index\.html: inline script/.test(p)))
    rmSync(join(out, 'static', 'craft'), { recursive: true })
    assert.ok(vercelOutputProblems(out).includes('static/craft/index.html is missing'))
    rmSync(join(out, 'config.json'))
    assert.match(vercelOutputProblems(out)[0], /config\.json does not exist/)
  } finally {
    cleanup()
  }
})

test('CI runs the gate between vercel build and vercel deploy, with the CLI version it was checked against', () => {
  const ciYml = readFileSync(join(here, '..', '.github', 'workflows', 'ci.yml'), 'utf8')
  const deploy = ciYml.slice(ciYml.indexOf('\n  deploy:\n'), ciYml.indexOf('\n  ci-status:\n'))
  const build = deploy.indexOf('run: vercel build')
  const verify = deploy.indexOf('run: node scripts/verify-vercel-output.mjs')
  const ship = deploy.indexOf('vercel deploy --prebuilt')
  assert.ok(build > 0 && verify > build && ship > verify, 'the gate must run after vercel build and before vercel deploy')
  assert.match(deploy, /npm install -g vercel@68\.4\.0\n/)
})

const builtOutput = join(here, '..', '.vercel', 'output')
test(
  'the local pnpm build:deploy output passes the gate',
  { skip: existsSync(join(builtOutput, 'config.json')) ? false : 'no .vercel/output: run pnpm build:deploy first' },
  () => {
    assert.deepEqual(vercelOutputProblems(builtOutput), [])
  }
)
