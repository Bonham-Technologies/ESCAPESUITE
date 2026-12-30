import { test, expect } from '@playwright/test'
import { rootElement, textOf } from '../../utils/prerendered'

/**
 * ESCSUITE-558: the hub publishes the user docs (`docs/user/*.md`) at `/docs`
 * and `/docs/<name>`, rendered from Markdown at build time and pre-rendered
 * into each page's own HTML file. This reads the served HTML with no
 * JavaScript, as a crawler or a reader with scripts off gets it, and checks
 * the bundle the browser loads carries no Markdown renderer.
 *
 * Runs against `pnpm build:deploy` + `scripts/serve-dist.mjs` (port 5190),
 * which resolves requests from `vercel.json` itself.
 */
const BASE = 'http://localhost:5190'
const ORIGIN = 'https://escapesuite.tech'

const DOCS = [
  {
    path: '/docs',
    title: 'Docs — ESCAPE Suite',
    h1: 'ESCAPE Suite documentation',
    text: 'How to use ESCAPECRAFT, the recorder, and ESCAPEARTIST, the editor.',
  },
  {
    path: '/docs/getting-started',
    title: 'Getting started — ESCAPE Suite',
    h1: 'Getting started',
    text: "Exporting WebM or MP4 needs your browser's video encoder (WebCodecs), which Chrome, Edge, Firefox ESR 153.9+ and Safari 26.6+ all provide;",
  },
  {
    path: '/docs/offline',
    title: 'Air-gapped deployment — ESCAPE Suite',
    h1: 'Air-gapped deployment',
    text: 'Opened from disk in Chromium, every local HTML file has the same origin for storage',
  },
  // ESCSUITE-586: the CRAFT and ARTIST guides, which the apps' help links to.
  {
    path: '/docs/recording',
    title: 'Recording with ESCAPECRAFT — ESCAPE Suite',
    h1: 'Recording with ESCAPECRAFT',
    text: 'The button appears only where your browser can open such a window (Document Picture-in-Picture)',
  },
  {
    path: '/docs/export',
    title: 'Exporting your video — ESCAPE Suite',
    h1: 'Exporting your video',
    text: 'Firefox has no AAC encoder, so an MP4 made there has no sound; WebM keeps it.',
  },
  // ESCSUITE-587: what "nothing leaves your machine" covers, and the FAQ.
  {
    path: '/docs/privacy',
    title: 'What stays on your device — ESCAPE Suite',
    h1: 'What stays on your device',
    text: 'Embedded ESCAPEARTIST sends that page each export when it finishes',
  },
  {
    path: '/docs/faq',
    title: 'Frequently asked questions — ESCAPE Suite',
    h1: 'Frequently asked questions',
    text: 'Firefox has no AAC audio encoder, so an MP4 made in Firefox is silent',
  },
] as const

/** A string `marked` carries in its lexer, which no other code in the hub has. */
const MARKED_SIGNATURE = 'Infinite loop on byte'

test.describe('production: the docs pages (ESCSUITE-558)', () => {
  for (const { path, title, h1, text } of DOCS) {
    test(`${path}/ redirects permanently to ${path}`, async ({ request }) => {
      const response = await request.get(`${BASE}${path}/`, { maxRedirects: 0 })
      expect(response.status()).toBe(308)
      expect(response.headers()['location']).toBe(path)
    })

    test(`${path}: served with its H1, text, title and canonical, with no JavaScript`, async ({ request }) => {
      const response = await request.get(`${BASE}${path}`, { maxRedirects: 0 })
      expect(response.status()).toBe(200)
      const html = await response.text()

      const root = rootElement(html)
      expect(root, 'the page has a #root').not.toBeNull()
      expect(root!.open).toBe(`<div id="root" data-prerendered="${path}">`)
      expect(root!.inner, 'the docs markup holds no script').not.toMatch(/<script/i)

      const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)]
      expect(headings, 'exactly one <h1> in the whole document').toHaveLength(1)
      expect(headings[0].index).toBeGreaterThan(root!.start)
      expect(headings[0].index).toBeLessThan(root!.end)
      expect(textOf(headings[0][1])).toBe(h1)
      expect(textOf(root!.inner)).toContain(text)

      expect([...html.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1])).toEqual([title])
      expect([...html.matchAll(/<link\s+rel="canonical"\s+href="([^"]*)"/g)].map((m) => m[1])).toEqual([
        `${ORIGIN}${path}`,
      ])
    })
  }

  test('the docs link to each other on the hub and to repo files on GitHub', async ({ request }) => {
    const html = await (await request.get(`${BASE}/docs`)).text()
    expect(html).toContain('<a href="/docs/getting-started">Getting started</a>')
    expect(html).toContain('<a href="/docs/offline">Air-gapped deployment</a>')
    expect(html).toContain(
      '<a href="https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/docs/VERIFY.md">Verify your download</a>'
    )
    // ESCSUITE-586: the index lists the CRAFT and ARTIST guides, and the
    // editing guide (where ARTIST's help sheet links) reaches every ARTIST page.
    expect(html).toContain('<a href="/docs/recording">Recording with ESCAPECRAFT</a>')
    expect(html).toContain('<a href="/docs/editing">Editing with ESCAPEARTIST</a>')
    const editing = await (await request.get(`${BASE}/docs/editing`)).text()
    for (const [path, name] of [
      ['/docs/captions', 'Captions'],
      ['/docs/remove-silences', 'Remove silences'],
      ['/docs/export', 'Exporting your video'],
    ]) {
      expect(editing).toContain(`<a href="${path}">${name}</a>`)
    }
    // The header links to the docs on every page.
    const home = await (await request.get(`${BASE}/`)).text()
    expect(home).toMatch(/<nav[^>]*aria-label="Main navigation"[^>]*>[\s\S]*?<a href="\/docs"[^>]*>Docs<\/a>/)
  })

  // ESCSUITE-587: the privacy page points at the threat model and the
  // privacy notice rather than restating them.
  test('the privacy page links the threat model and the privacy notice', async ({ request }) => {
    const html = await (await request.get(`${BASE}/docs/privacy`)).text()
    expect(html).toContain(
      '<a href="https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/docs/THREAT-MODEL.md">threat model</a>'
    )
    // Origin-relative, so a self-hosted copy keeps the reader on its own Privacy Policy (ESCSUITE-636).
    expect(html).toContain('<a href="/privacy">Privacy Policy</a>')
    const index = await (await request.get(`${BASE}/docs`)).text()
    expect(index).toContain('<a href="/docs/privacy">What stays on your device</a>')
    expect(index).toContain('<a href="/docs/faq">Frequently asked questions</a>')
  })

  test('sitemap.xml lists every docs page', async ({ request }) => {
    const xml = await (await request.get(`${BASE}/sitemap.xml`)).text()
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim())
    for (const { path } of DOCS) expect(locs).toContain(`${ORIGIN}${path}`)
  })

  // The Markdown is rendered at build time; the renderer must not ship.
  test('the scripts the docs page loads carry no Markdown renderer', async ({ request }) => {
    const html = await (await request.get(`${BASE}/docs/offline`)).text()
    const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1])
    const preloads = [...html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*href="(\/assets\/[^"]+\.js)"/g)].map(
      (m) => m[1]
    )
    expect(scripts.length).toBeGreaterThan(0)
    // Every chunk those load as well, however deep.
    const seen = new Set<string>()
    const queue = [...scripts, ...preloads]
    while (queue.length > 0) {
      const src = queue.shift()!
      if (seen.has(src)) continue
      seen.add(src)
      const body = await (await request.get(`${BASE}${src}`)).text()
      expect(body, src).not.toContain(MARKED_SIGNATURE)
      for (const [, name] of body.matchAll(/["'`/]([\w.-]+\.js)["'`]/g)) queue.push(`/assets/${name}`)
    }
  })
})
