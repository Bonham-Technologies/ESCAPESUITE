import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { rootElement, textOf } from '../../utils/prerendered'
import { waitForWorker } from '../../utils/serviceWorker'

/**
 * ESCSUITE-673: the hub's one script carried the text of every page, so a visit
 * to the landing page downloaded the privacy policy, the terms, the known
 * limitations and all the user docs with it. Each of those pages now has a
 * script of its own (`apps/plan/src/lib/pages.ts`), loaded when its page is
 * opened and preloaded by that page's own HTML.
 *
 * This checks what a browser asks for on the hosted build, that opening a page
 * from a link still works (with the network off too), and what happens when a
 * page's script cannot be fetched. `prerender.spec.ts` checks that each page
 * still hydrates in place with nothing moved.
 *
 * Runs against `pnpm build:deploy` + `scripts/serve-dist.mjs` (port 5190).
 */
const BASE = 'http://localhost:5190'

const PAGES = [
  '/privacy',
  '/terms',
  '/limitations',
  '/docs',
  '/docs/captions',
  '/docs/editing',
  '/docs/export',
  '/docs/faq',
  '/docs/getting-started',
  '/docs/offline',
  '/docs/privacy',
  '/docs/recording',
  '/docs/remove-silences',
] as const

const TERMS = { h1: 'Terms of Service', title: 'Terms of Service — ESCAPE Suite' }

const srcs = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map((match) => match[1])
const scriptsIn = (html: string) => srcs(html, /<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/g)
const preloadsIn = (html: string) => srcs(html, /<link\b[^>]*\brel="modulepreload"[^>]*\bhref="(\/assets\/[^"]+\.js)"/g)

async function served(request: APIRequestContext, path: string): Promise<string> {
  return (await request.get(`${BASE}${path}`)).text()
}

/** The one script that is `path`'s own: what its HTML preloads and the landing page does not load. */
async function chunkOf(request: APIRequestContext, path: string): Promise<string> {
  const landing = await served(request, '/')
  const shared = new Set([...scriptsIn(landing), ...preloadsIn(landing)])
  const own = preloadsIn(await served(request, path)).filter((src) => !shared.has(src))
  expect(own, `${path} preloads one script of its own`).toHaveLength(1)
  return own[0]
}

/** Marks this document, so a full page load can be told from in-app navigation. */
const mark = (page: Page) => page.evaluate(() => void ((window as { __escsuite673?: true }).__escsuite673 = true))
const marked = (page: Page) => page.evaluate(() => '__escsuite673' in window)

/** The layout's mount effect has run, so React has hydrated the header and footer. */
const hydrated = (page: Page) => page.waitForFunction(() => 'ESCAPE_THEME' in window)

const footerLink = (page: Page, name: string) => page.locator('footer').getByRole('link', { name })
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })

test.describe('production: each hub page has its own script (ESCSUITE-673)', () => {
  // The offline worker fetches every file once the page has loaded; these tests
  // are about what the page itself asks for.
  test.use({ serviceWorkers: 'block' })

  test.beforeEach(async ({ page }) => {
    // Vercel's platform route, which the local server answers 404.
    await page.route('**/_vercel/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }))
  })

  test('every page preloads a script of its own; the landing and not-found pages preload none', async ({ request }) => {
    const chunks = new Map<string, string>()
    for (const path of PAGES) chunks.set(path, await chunkOf(request, path))
    expect(new Set(chunks.values()).size, 'no two pages share one').toBe(PAGES.length)
    for (const chunk of chunks.values()) expect((await request.get(`${BASE}${chunk}`)).status()).toBe(200)

    const landing = await served(request, '/')
    const notFound = await served(request, '/no-such-page-escsuite-673')
    for (const chunk of chunks.values()) {
      expect(landing).not.toContain(chunk)
      expect(notFound).not.toContain(chunk)
    }
    expect(preloadsIn(notFound)).toEqual(preloadsIn(landing))
  })

  test('no page needs an inline script to load its own', async ({ request }) => {
    for (const path of ['/', ...PAGES]) {
      expect(rootElement(await served(request, path))!.inner, path).not.toMatch(/<script|<template/i)
    }
  })

  test('the landing page asks for no page script, and what it loads holds no other page’s text', async ({ page, request }) => {
    const asked = new Set<string>()
    page.on('request', (r) => {
      const { pathname } = new URL(r.url())
      if (pathname.endsWith('.js') && pathname.startsWith('/assets/')) asked.add(pathname)
    })
    await page.goto(`${BASE}/`)
    await hydrated(page)
    await page.waitForLoadState('networkidle')

    const landing = await served(request, '/')
    expect([...asked].sort()).toEqual([...scriptsIn(landing), ...preloadsIn(landing)].sort())
    let code = ''
    for (const src of asked) code += await (await request.get(`${BASE}${src}`)).text()
    for (const text of [
      'Your video recordings and editing projects are always processed entirely on',
      'Agreement to Terms',
      'Here is what it cannot do yet, and what the hosted site does send.',
      'Press Export and choose WebM, MP4 or GIF.',
      'Clips sit on tracks, played from left to right;',
    ]) {
      expect(code.includes(text), text).toBe(false)
    }
  })

  test('a page loads its styles in the head, whichever page it is', async ({ request }) => {
    const styles = (html: string) => srcs(html, /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)
    const landing = styles(await served(request, '/'))
    expect(landing).toHaveLength(1)
    for (const path of PAGES) expect(styles(await served(request, path)), path).toEqual(landing)
  })

  test('a footer link keeps the page on screen until the next one is ready, then shows it with its own head', async ({
    page,
    request,
  }) => {
    const chunk = await chunkOf(request, '/terms')
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    await page.route(`**${chunk}`, async (route) => {
      await released
      await route.continue()
    })
    await page.goto(`${BASE}/`)
    await hydrated(page)
    await mark(page)

    const asked = page.waitForRequest(`**${chunk}`)
    await footerLink(page, 'Terms of Service').click()
    await asked
    await expect(page).toHaveURL(`${BASE}/terms`)
    // Held back: the landing page is still what the visitor sees.
    await page.waitForTimeout(300)
    await expect(page.getByRole('button', { name: /start recording/i }).first()).toBeVisible()
    await expect(heading(page, TERMS.h1)).toHaveCount(0)

    release()
    await expect(heading(page, TERMS.h1)).toBeVisible()
    await expect(page).toHaveTitle(TERMS.title)
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://escapesuite.tech/terms')
    expect(await marked(page), 'no full page load').toBe(true)

    // Back, and forward again: the page is already here.
    await page.goBack()
    await expect(page.getByRole('button', { name: /start recording/i }).first()).toBeVisible()
    await page.goForward()
    await expect(heading(page, TERMS.h1)).toBeVisible()
    expect(await marked(page)).toBe(true)
  })

  test('a page opened from a link whose script is gone (a new deploy) is loaded in full', async ({ page, request }) => {
    const chunk = await chunkOf(request, '/terms')
    await page.goto(`${BASE}/`)
    await hydrated(page)
    await mark(page)

    // Gone for this open page, there again for the document the full load gets.
    let refused = 0
    await page.route(`**${chunk}`, (route) => {
      if (refused++ > 0) return route.continue()
      return route.fulfill({ status: 404, contentType: 'text/plain', body: 'gone' })
    })
    await footerLink(page, 'Terms of Service').click()
    await expect(heading(page, TERMS.h1)).toBeVisible()
    await expect.poll(() => marked(page), 'a full page load').toBe(false)
    await expect(page).toHaveURL(`${BASE}/terms`)
    await hydrated(page)
    expect(refused).toBeGreaterThan(1)
  })

  test('a first load whose script is refused keeps the page’s text and a working header, and never reloads', async ({
    page,
    request,
  }) => {
    const chunk = await chunkOf(request, '/docs/offline')
    await page.route(`**${chunk}`, (route) => route.abort())
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    let loads = 0
    page.on('request', (r) => {
      if (r.isNavigationRequest()) loads++
    })

    await page.goto(`${BASE}/docs/offline`)
    await hydrated(page)
    const text = textOf(rootElement(await served(request, '/docs/offline'))!.inner)
    const kept = 'How to run ESCAPECRAFT and ESCAPEARTIST on a machine or network with no internet connection'
    expect(text).toContain(kept)
    const check = async () => {
      await expect(heading(page, 'Air-gapped deployment')).toBeVisible()
      await expect(page.locator('main')).toContainText(kept)
    }
    await check()

    // The header works, and using it does not wipe the page.
    // Light is `data-theme="light"`; dark is the default, with no attribute.
    const theme = () => page.evaluate(() => document.documentElement.getAttribute('data-theme'))
    await page.locator('header').getByRole('button', { name: 'Dark mode' }).click()
    await expect.poll(theme).toBeNull()
    await page.locator('header').getByRole('button', { name: 'Light mode' }).click()
    await expect.poll(theme).toBe('light')
    await page.waitForTimeout(1000)
    await check()
    expect(loads, 'one document, no reload').toBe(1)
    expect(errors).toEqual([])

    // Nor does a link within the page.
    await page.evaluate(() => void (window.location.hash = 'the-shared-file-origin'))
    await expect(page.getByRole('heading', { level: 2, name: 'The shared file:// origin' })).toBeInViewport()
    await check()

    // A link still opens another page, and this one stays until that is ready.
    const next = await chunkOf(request, '/terms')
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    await page.route(`**${next}`, async (route) => {
      await released
      await route.continue()
    })
    const asked = page.waitForRequest(`**${next}`)
    await footerLink(page, 'Terms of Service').click()
    await asked
    await page.waitForTimeout(300)
    await check()
    release()
    await expect(heading(page, TERMS.h1)).toBeVisible()
    await expect(heading(page, 'Air-gapped deployment')).toHaveCount(0)
    await expect(page).toHaveTitle(TERMS.title)

    // Going back to the page is a new visit: its script is asked for again.
    await page.unroute(`**${chunk}`)
    await page.goBack()
    await expect(heading(page, 'Air-gapped deployment')).toBeVisible()
    await expect(page.locator('main')).toContainText(kept)
    await expect(heading(page, TERMS.h1)).toHaveCount(0)
  })

  test('an address in another case, served the not-found page, shows the page, or that one while its script is refused', async ({
    page,
    request,
  }) => {
    await page.goto(`${BASE}/Terms`)
    await expect(heading(page, TERMS.h1)).toBeVisible()

    const chunk = await chunkOf(request, '/terms')
    await page.route(`**${chunk}`, (route) => route.abort())
    const refused = page.waitForEvent('requestfailed', (r) => r.url().endsWith(chunk))
    await page.goto(`${BASE}/Terms`)
    await refused
    await page.waitForTimeout(500)
    // As served, never a header and footer with nothing between them.
    await expect(heading(page, 'Page not found')).toBeVisible()
    await footerLink(page, 'Privacy Policy').click()
    await expect(heading(page, 'Privacy Policy')).toBeVisible()
  })

  test('a page’s own file redirects to the page', async ({ page }) => {
    await page.goto(`${BASE}/terms/index.html`)
    await expect(page).toHaveURL(`${BASE}/terms`)
    await expect(heading(page, TERMS.h1)).toBeVisible()
  })
})

test('production: links between hub pages work with the network off, after the first visit (ESCSUITE-673)', async ({ browser }) => {
  const context = await browser.newContext()
  await context.route('**/_vercel/**', (route) => route.abort())
  const page = await context.newPage()
  await page.goto(`${BASE}/`)
  await hydrated(page)
  await waitForWorker(page, BASE, '/')
  await context.setOffline(true)
  // Loaded from the worker's cache, and from here on answered by it.
  await page.reload()
  await hydrated(page)
  await mark(page)

  await footerLink(page, 'Terms of Service').click()
  await expect(heading(page, TERMS.h1)).toBeVisible()
  await footerLink(page, 'Privacy Policy').click()
  await expect(heading(page, 'Privacy Policy')).toBeVisible()
  await footerLink(page, 'Known limitations').click()
  await expect(page.getByRole('heading', { level: 1, name: /known limitations/i })).toBeVisible()
  await page.locator('header').getByRole('link', { name: 'Docs', exact: true }).click()
  await expect(heading(page, 'ESCAPE Suite documentation')).toBeVisible()
  expect(await marked(page), 'all of it in the app, with no page load').toBe(true)
  await context.close()
})
