import { test, expect } from '@playwright/test'
import { rootElement, textOf } from '../../utils/prerendered'

/**
 * ESCSUITE-555: every hub route was served an empty `<div id="root">`, so a
 * crawler or link preview that runs no JavaScript saw no headings or text,
 * only the head and a `<noscript>` note naming the home page on every route.
 *
 * The hub's build now pre-renders each page into its own HTML file
 * (`apps/plan/src/entry-server.tsx`, `apps/plan/tools/prerender.mjs`), and the
 * client hydrates that markup instead of rendering afresh.
 *
 * This reads the served HTML with no JavaScript and checks each page's H1 and
 * a sentence of its body are inside `#root`, which names that page. Then it loads each page in the
 * browser with the app's script held back, measures the H1, lets the script
 * run, and checks that hydration logged nothing, kept the very same DOM nodes
 * (a mismatch makes React throw the markup away and render afresh) and moved
 * nothing.
 *
 * Runs against `pnpm build:deploy` + `scripts/serve-dist.mjs` (port 5190).
 */
const BASE = 'http://localhost:5190'

const PAGES = [
  {
    path: '/',
    h1: "How-to videos for networks the cloud can't reach.",
    text: 'ESCAPE Suite records and edits screencasts entirely in the browser',
  },
  {
    path: '/limitations',
    h1: 'Known limitations, and how to check your recordings stay on your device',
    text: 'Here is what it cannot do yet, and what the hosted site does send.',
  },
  {
    path: '/privacy',
    h1: 'Privacy Policy',
    text: 'Your video recordings and editing projects are always processed entirely on your device',
  },
  {
    path: '/terms',
    h1: 'Terms of Service',
    text: 'Agreement to Terms',
  },
  // ESCSUITE-558: the user docs, rendered from docs/user/*.md.
  {
    path: '/docs',
    h1: 'ESCAPE Suite documentation',
    text: 'How to use ESCAPECRAFT, the recorder, and ESCAPEARTIST, the editor.',
  },
  {
    path: '/docs/getting-started',
    h1: 'Getting started',
    text: 'Press Export and choose WebM, MP4 or GIF.',
  },
  {
    path: '/docs/offline',
    h1: 'Air-gapped deployment',
    text: 'How to run ESCAPECRAFT and ESCAPEARTIST on a machine or network with no internet connection',
  },
  // ESCSUITE-586: the CRAFT and ARTIST guides.
  {
    path: '/docs/recording',
    h1: 'Recording with ESCAPECRAFT',
    text: 'A three-second countdown runs, then recording starts.',
  },
  {
    path: '/docs/editing',
    h1: 'Editing with ESCAPEARTIST',
    text: 'Clips sit on tracks, played from left to right;',
  },
] as const

test.describe('production: the hub is pre-rendered (ESCSUITE-555)', () => {
  for (const { path, h1, text } of PAGES) {
    test(`${path}: the served HTML carries its H1 and text in #root, with no JavaScript`, async ({ request }) => {
      const response = await request.get(`${BASE}${path}`)
      expect(response.status()).toBe(200)
      const html = await response.text()

      const root = rootElement(html)
      expect(root, 'the page has a #root').not.toBeNull()
      // The spa-fallback and not-found specs compare routes with #root blanked,
      // so this is where each route is pinned to its own page.
      expect(root!.open).toBe(`<div id="root" data-prerendered="${path}">`)
      const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)]
      expect(headings, `${path}: exactly one <h1> in the whole document`).toHaveLength(1)
      expect(headings[0].index, `${path}: the <h1> is inside #root`).toBeGreaterThan(root!.start)
      expect(headings[0].index).toBeLessThan(root!.end)
      expect(textOf(headings[0][1])).toBe(h1)
      expect(textOf(root!.inner)).toContain(text)
    })
  }

  // ESCSUITE-678: these were buttons, which do nothing until the page's script has
  // run, and gave a crawler no address to follow.
  const CALLS_TO_ACTION = [
    { name: 'Start recording', path: '/craft/' },
    { name: 'Open the editor', path: '/artist/' },
    { name: 'Use ESCAPECRAFT', path: '/craft/' },
    { name: 'Use ESCAPEARTIST', path: '/artist/' },
  ]

  test("/: the served HTML carries each call to action's address", async ({ request }) => {
    const root = rootElement(await (await request.get(`${BASE}/`)).text())
    const links = [...(root?.inner ?? '').matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
    for (const { name, path } of CALLS_TO_ACTION) {
      const found = links.filter((link) => textOf(link[2]).trim() === name)
      expect(found.map((link) => link[1]), name).toEqual([path])
    }
  })

  test.describe('with JavaScript off', () => {
    test.use({ javaScriptEnabled: false })

    for (const { name, path } of CALLS_TO_ACTION) {
      test(`"${name}" opens ${path}`, async ({ page }) => {
        await page.goto(`${BASE}/`)
        await page.getByRole('link', { name, exact: true }).click()
        await expect(page).toHaveURL(`${BASE}${path}`)
      })
    }
  })

  // The tools themselves need JavaScript, which the <noscript> note says beside
  // its own links to them.
  test('without JavaScript, the note says the tools need it and links to both', async ({ request }) => {
    const html = await (await request.get(`${BASE}/`)).text()
    const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(html)?.[1] ?? ''
    expect(noscript).toContain('<a href="/craft/">ESCAPECRAFT</a>')
    expect(noscript).toContain('<a href="/artist/">ESCAPEARTIST</a>')
  })

  // ESCSUITE-557: the footer's links to the other Bonham Technologies products are
  // in the served HTML of every page, where a crawler that runs no JavaScript sees them.
  for (const { path } of PAGES) {
    test(`${path}: the served footer links the other Bonham Technologies products`, async ({ request }) => {
      const root = rootElement(await (await request.get(`${BASE}${path}`)).text())
      const footer = /<footer\b[^>]*>([\s\S]*?)<\/footer>/.exec(root?.inner ?? '')?.[1] ?? ''
      expect(textOf(footer)).toContain('More from Bonham Technologies:')
      for (const href of [
        'https://unvarnish.tech/',
        'https://corelata.tech/',
        'https://coglossa.tech/',
        'https://bonham.tech/',
      ]) {
        expect(footer, `${path}: footer links ${href}`).toContain(`href="${href}"`)
      }
      expect(footer.toLowerCase()).not.toMatch(/utah ?neat/)
    })
  }

  test('the not-found page is pre-rendered into 404.html', async ({ request }) => {
    const response = await request.get(`${BASE}/no-such-page-escsuite-555`)
    expect(response.status()).toBe(404)
    const root = rootElement(await response.text())
    expect(root?.open).toBe('<div id="root" data-prerendered="not-found">')
    expect(textOf(root?.inner ?? '')).toContain('Page not found')
  })

  for (const { path, h1 } of PAGES) {
    test(`${path}: hydrates with no console error, the same nodes and no layout shift`, async ({ page }) => {
      const problems: string[] = []
      page.on('console', (message) => {
        // Chromium warns about Permissions-Policy features it doesn't know
        // (vercel.json lists `browsing-topics`): a header warning, not this page's.
        if (/^Error with Permissions-Policy header: Unrecognized feature/.test(message.text())) return
        if (message.type() === 'error' || message.type() === 'warning') {
          problems.push(`${message.type()}: ${message.text()}`)
        }
      })
      page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))

      // The analytics script is Vercel's platform route, which the local
      // server answers 404 (a console error that is not this page's).
      await page.route('**/_vercel/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
      )

      // Hold back the app's own script, so the page shows only the served markup.
      let release!: () => void
      const released = new Promise<void>((resolve) => (release = resolve))
      await page.route(/\/assets\/[^/]+\.js$/, async (route) => {
        await released
        await route.continue()
      })

      await page.goto(`${BASE}${path}`, { waitUntil: 'commit' })
      const heading = page.getByRole('heading', { level: 1 })
      await expect(heading).toBeVisible()
      // Home's H1 breaks its line with a <br>, which textContent leaves out.
      await expect(heading).toHaveText(h1.replace('networks the', 'networksthe'))
      // The markup can be there before its stylesheet is, and the box is measured below.
      await page.waitForFunction(() => {
        const styles = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
        return styles.length > 0 && styles.every((link) => link.sheet !== null)
      })
      await page.evaluate(async () => {
        await document.fonts.ready
        ;(window as unknown as { __servedH1: Element | null }).__servedH1 = document.querySelector('h1')
      })
      const before = await heading.boundingBox()
      expect(
        await page.evaluate(() => Object.keys(document.querySelector('h1')!).some((key) => key.startsWith('__react'))),
        'nothing has run on the served markup yet'
      ).toBe(false)

      release()
      // React tags each node it hydrates with its own properties.
      await page.waitForFunction(() =>
        Object.keys(document.querySelector('h1') ?? {}).some((key) => key.startsWith('__reactFiber$'))
      )
      // The layout's mount effect (theme set-up) has run too.
      await page.waitForFunction(() => 'ESCAPE_THEME' in window)
      await page.evaluate(() => document.fonts.ready)

      expect(
        await page.evaluate(
          () => (window as unknown as { __servedH1: Element | null }).__servedH1 === document.querySelector('h1')
        ),
        'React hydrated the served <h1> rather than replacing it'
      ).toBe(true)
      expect(await heading.boundingBox()).toEqual(before)
      expect(problems.filter((line) => /hydrat/i.test(line))).toEqual([])
      expect(problems).toEqual([])
    })
  }
})
