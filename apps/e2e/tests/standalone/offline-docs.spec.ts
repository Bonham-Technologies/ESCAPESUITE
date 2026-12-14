import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test, expect } from './cspGuard'

/**
 * ESCSUITE-588: the release's offline docs file (`ESCAPESUITE-docs-<version>.html`,
 * built by `pnpm build:standalone` as `apps/plan/dist-docs/docs.html`), opened
 * from disk with the network off, as docs/user/offline.md tells an air-gapped
 * reader to.
 *
 * It must make no request at all (not even one that would fail offline), break
 * nothing under its own Content-Security-Policy (`cspGuard`), and its links
 * between pages must work inside the one file. scripts/offline-docs.test.mjs
 * checks the file's markup; this checks it in a browser.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DOCS_FILE = pathToFileURL(path.resolve(HERE, '../../../plan/dist-docs/docs.html')).href

test.describe('Offline docs file', () => {
  test.beforeEach(async ({ context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Runs in Chromium: CI runs the standalone suite there')
    // Before any navigation: nothing here ever sees a network.
    await context.setOffline(true)
  })

  test('opens from disk with the network off, makes no request, and its links work inside the file', async ({ page, context }) => {
    const requests: string[] = []
    context.on('request', (request) => requests.push(request.url()))

    await page.goto(DOCS_FILE)
    expect(page.url().startsWith('file://')).toBe(true)
    await expect(page).toHaveTitle('ESCAPE Suite documentation')
    await expect(page.getByRole('heading', { level: 1, name: 'ESCAPE Suite documentation' })).toBeVisible()

    // The contents list reaches every page; the air-gapped guide is one of them.
    const nav = page.getByRole('navigation', { name: 'Pages' })
    await nav.getByRole('link', { name: 'Air-gapped deployment' }).click()
    await expect(page).toHaveURL(/#page-offline$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Air-gapped deployment' })).toBeInViewport()

    // A link from one page to a heading on another lands on that heading.
    const privacy = page.locator('section[aria-labelledby="page-privacy"]')
    await privacy.locator('a[href="#offline--the-shared-file-origin"]').first().click()
    await expect(page).toHaveURL(/#offline--the-shared-file-origin$/)
    await expect(page.locator('[id="offline--the-shared-file-origin"]')).toBeInViewport()

    // Only the file itself was ever asked for.
    expect(requests).toEqual([DOCS_FILE])
  })
})
