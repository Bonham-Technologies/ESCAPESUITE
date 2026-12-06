import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test, expect } from './cspGuard'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { openNetworkReadout, requestSummary } from '../../utils/networkReadout'

/**
 * ESCSUITE-529: the offline single-file builds report their own network use
 * as nothing at all, and name any attempt their built-in policy blocks.
 *
 * ESCAPECRAFT records a take here; ESCAPEARTIST's edit-and-export journey is
 * `artist-export.spec.ts`, which reads the same readout once its exports are
 * done. Both ways the file is opened: served over http (how the rest of this
 * suite runs it; loading the page itself is not counted) and from `file://`
 * (how a downloaded copy runs). The `cspGuard` fixture fails a test if the
 * policy refused anything the test did not ask for.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CRAFT_FILE = pathToFileURL(path.resolve(HERE, '../../../craft/dist/index.html')).href
const ARTIST_FILE = pathToFileURL(path.resolve(HERE, '../../../artist/dist/index.html')).href

const OPENED = [
  ['served over http', 'http://localhost:5184', 'http://localhost:5185/?suppressRestore=1'],
  ['opened from file://', CRAFT_FILE, `${ARTIST_FILE}?suppressRestore=1`],
] as const

/** `.invalid` never resolves (RFC 2606), so nothing could answer even if a request left. */
const REMOTE = 'example.invalid'

for (const [how, craftUrl, artistUrl] of OPENED) {
  test(`ESCAPECRAFT Standalone ${how} - reports 0 requests after recording a take`, async ({ page, browserName }) => {
    test.skip(
      browserName === 'webkit',
      'WebKit cannot store a Blob in IndexedDB in Playwright (UnknownError: Error preparing Blob/File data to be stored in object store)'
    )

    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await page.goto(craftUrl)
    await waitForAppReady(page, 'craft')

    const screenSource = page.locator('[class*="sourceToggle"]').filter({ hasText: 'Screen' }).last()
    await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1500)
    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /Open .+ in Editor/ })).toBeVisible({ timeout: 30_000 })

    const dialog = await openNetworkReadout(page, 'craft')
    await expect(requestSummary(dialog)).toHaveText('This session: 0 requests')
    await expect(dialog.getByText(/^Blocked attempts: /)).toHaveText('Blocked attempts: 0')
    // From the offline file, the limitations page is the hosted one.
    await expect(dialog.getByRole('link', { name: 'Check for yourself' })).toHaveAttribute(
      'href',
      'https://escapesuite.tech/limitations#check-it-yourself'
    )
  })

  test.describe(`offline files ${how}: a blocked attempt is counted and named`, () => {
    test.use({ allowCspViolations: true })

    for (const [app, url] of [
      ['craft', craftUrl],
      ['artist', artistUrl],
    ] as const) {
      test(`${app === 'craft' ? 'ESCAPECRAFT' : 'ESCAPEARTIST'}: an injected fetch() shows as one blocked attempt`, async ({ page }) => {
        await page.context().route(`**://${REMOTE}/**`, (route) => route.abort('blockedbyclient'))
        await page.goto(url)
        await waitForAppReady(page, app)

        await page.evaluate((target) => fetch(target).catch(() => {}), `https://${REMOTE}/beacon`)

        const dialog = await openNetworkReadout(page, app)
        await expect(dialog.getByText(/^Blocked attempts: /)).toHaveText(`Blocked attempts: 1 (${REMOTE})`)
        await expect(requestSummary(dialog)).toHaveText('This session: 0 requests')
      })
    }
  })
}
