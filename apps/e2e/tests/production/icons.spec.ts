import { test, expect } from '@playwright/test'

/**
 * ESCSUITE-613: the hub, ESCAPECRAFT and ESCAPEARTIST all carry the ESCAPE
 * Suite mark as their favicon and install icon.
 *
 * Every hosted page has the mark as its SVG favicon (a `data:` URL) and links
 * its app's `favicon.ico` and `apple-touch-icon.png`; each app's web manifest
 * lists its SVG, 192 px, 512 px and maskable icons. Each of those, and the root
 * `/favicon.ico` and `/apple-touch-icon.png` browsers and iOS ask for unprompted,
 * must answer 200 with an image, under the same security headers as the pages.
 * `scripts/brand-icons.test.mjs` checks the files themselves against the source.
 *
 * Runs against `pnpm build:deploy` + `scripts/serve-dist.mjs` (port 5190).
 */
const BASE = 'http://localhost:5190'

const PAGES = [
  { path: '/', scope: '/' },
  { path: '/privacy', scope: '/' },
  { path: '/craft/', scope: '/craft/' },
  { path: '/artist/', scope: '/artist/' },
] as const

const IMAGE_TYPES = ['image/svg+xml', 'image/x-icon', 'image/png']

test.describe('the ESCAPE Suite mark on every app (ESCSUITE-613)', () => {
  for (const { path, scope } of PAGES) {
    test(`${path}: links the svg, ico and apple-touch icons, and each answers`, async ({ page, request }) => {
      await page.goto(`${BASE}${path}`)
      const links = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((nodes) =>
        nodes.map((node) => ({
          rel: node.getAttribute('rel'),
          type: node.getAttribute('type'),
          href: node.getAttribute('href') ?? '',
        }))
      )
      const svg = links.filter((link) => link.rel === 'icon' && link.type === 'image/svg+xml')
      expect(svg).toHaveLength(1)
      expect(svg[0].href).toMatch(/^data:image\/svg\+xml,%3Csvg /)
      expect(decodeURIComponent(svg[0].href)).toContain("fill='#0f6b70'")
      expect(links.filter((link) => link.rel === 'icon' && link.href === `${scope}favicon.ico`)).toHaveLength(1)
      expect(links.filter((link) => link.rel === 'apple-touch-icon')).toEqual([
        { rel: 'apple-touch-icon', type: null, href: `${scope}apple-touch-icon.png` },
      ])

      for (const href of [`${scope}favicon.ico`, `${scope}apple-touch-icon.png`]) {
        const response = await request.get(`${BASE}${href}`)
        expect(response.status(), href).toBe(200)
        expect(IMAGE_TYPES, href).toContain(response.headers()['content-type'])
        expect(response.headers()['x-content-type-options'], href).toBe('nosniff')
        expect(response.headers()['content-security-policy'], href).toBeTruthy()
      }
    })
  }

  for (const scope of ['/', '/craft/', '/artist/']) {
    test(`${scope}manifest.webmanifest: every icon it lists answers 200 with its type`, async ({ request }) => {
      const manifest = await (await request.get(`${BASE}${scope}manifest.webmanifest`)).json()
      expect(manifest.icons.map((icon: { purpose: string }) => icon.purpose)).toEqual(['any', 'any', 'any', 'maskable'])
      for (const { src, type } of manifest.icons as { src: string; type: string }[]) {
        expect(src.startsWith(scope), src).toBe(true)
        const response = await request.get(`${BASE}${src}`)
        expect(response.status(), src).toBe(200)
        expect(response.headers()['content-type'], src).toBe(type)
      }
    })
  }

  test('the root /favicon.ico and /apple-touch-icon.png answer with images', async ({ request }) => {
    for (const [path, type] of [
      ['/favicon.ico', 'image/x-icon'],
      ['/apple-touch-icon.png', 'image/png'],
    ]) {
      const response = await request.get(`${BASE}${path}`)
      expect(response.status(), path).toBe(200)
      expect(response.headers()['content-type'], path).toBe(type)
    }
  })
})
