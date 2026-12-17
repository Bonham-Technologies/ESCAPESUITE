import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'
import { describeCspViolations, trackCspViolations } from '../../utils/cspViolations'
import { inlineScriptHashes } from '../../../../scripts/hosted-csp.mjs'
import { wasmCompiles } from '../../utils/wasmCsp'

/**
 * ESCSUITE-543: the hosted pages run their inline scripts by hash, not by
 * `'unsafe-inline'`.
 *
 * Before it, every hosted path was sent `script-src 'self' 'unsafe-inline'
 * blob:` from `vercel.json`, so any script injected into a page would have
 * run. The deploy build now computes one policy per scope (the hub, `/craft/`,
 * `/artist/`) from the built pages, listing the SHA-256 hash of each
 * executable inline script (`scripts/hosted-csp.mjs`), and
 * `scripts/serve-dist.mjs` sends the same policy here.
 *
 * Each page must load with zero CSP violations, its own inline scripts must
 * have run (the offline registration script registers the service worker,
 * the app's bundle renders), and the header it was served with must list the
 * hash of every executable inline script in the HTML it was served, with no
 * `'unsafe-inline'`. An inline script added later is refused.
 *
 * Runs against `pnpm build:deploy` + `scripts/serve-dist.mjs` (port 5190).
 */
const BASE = 'http://localhost:5190'

const PAGES = [
  { path: '/', app: 'plan', scope: '/' },
  { path: '/privacy', app: 'plan', scope: '/' },
  { path: '/craft/', app: 'craft', scope: '/craft/' },
  { path: '/artist/', app: 'artist', scope: '/artist/' },
] as const

function scriptSrc(policy: string | undefined): string[] {
  return /(?:^|;)\s*script-src([^;]*)/.exec(policy ?? '')?.[1].trim().split(/\s+/) ?? []
}

test.describe('the hosted CSP hashes each page\'s inline scripts (ESCSUITE-543)', () => {
  for (const { path, app, scope } of PAGES) {
    test(`${path}: no 'unsafe-inline', every inline script hashed, zero violations`, async ({ context }) => {
      const tracker = await trackCspViolations(context)
      const page = await context.newPage()
      const response = await page.goto(`${BASE}${path}`)
      expect(response?.status()).toBe(200)

      const sources = scriptSrc(response?.headers()['content-security-policy'])
      expect(sources, 'the page was served with no script-src').toContain("'self'")
      expect(sources).not.toContain("'unsafe-inline'")
      const hashes = inlineScriptHashes(await response!.text())
      expect(hashes.length, 'every hosted page carries at least its offline registration script').toBeGreaterThan(0)
      for (const hash of hashes) expect(sources, `${path}: inline script ${hash}`).toContain(hash)

      await waitForAppReady(page, app)
      // The registration script is inline: a worker for this scope means it ran.
      await expect
        .poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope ?? null), {
          timeout: 15_000,
        })
        .toBe(`${BASE}${scope}`)
      expect(tracker.violations(), describeCspViolations(tracker.violations())).toEqual([])
    })
  }

  test('an inline script that is not in the build is refused', async ({ context }) => {
    const tracker = await trackCspViolations(context)
    const page = await context.newPage()
    await page.goto(`${BASE}/craft/`)
    await waitForAppReady(page, 'craft')
    const ran = await page.evaluate(async () => {
      const script = document.createElement('script')
      script.textContent = 'window.__escsuite543Injected = true'
      document.head.append(script)
      await new Promise((done) => setTimeout(done, 100))
      return (window as unknown as { __escsuite543Injected?: boolean }).__escsuite543Injected === true
    })
    expect(ran).toBe(false)
    await expect
      .poll(() => tracker.violations().filter((v) => v.via === 'event' && v.directive.startsWith('script-src')).length)
      .toBeGreaterThan(0)
  })

  // ESCSUITE-607: ARTIST compiles the speech model runtime the user brings
  // (WebAssembly), so its scope adds 'wasm-unsafe-eval' and nothing else. The
  // hub and CRAFT policies are unchanged, so WebAssembly stays refused there,
  // and no policy allows 'unsafe-eval'.
  for (const { path, app, wasm } of [
    { path: '/', app: 'plan', wasm: false },
    { path: '/craft/', app: 'craft', wasm: false },
    { path: '/artist/', app: 'artist', wasm: true },
  ] as const) {
    test(`${path}: WebAssembly ${wasm ? 'compiles' : 'is refused'}, and eval is not allowed (ESCSUITE-607)`, async ({ context }) => {
      const page = await context.newPage()
      const response = await page.goto(`${BASE}${path}`)
      const sources = scriptSrc(response?.headers()['content-security-policy'])
      if (wasm) expect(sources).toContain("'wasm-unsafe-eval'")
      else expect(sources).not.toContain("'wasm-unsafe-eval'")
      expect(sources).not.toContain("'unsafe-eval'")
      await waitForAppReady(page, app)
      expect(await wasmCompiles(page)).toBe(wasm ? 'compiled' : 'refused: CompileError')
    })
  }
})
