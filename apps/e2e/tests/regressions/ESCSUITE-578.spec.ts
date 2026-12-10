import { test, expect, type Page } from '@playwright/test'
import { markerTimes, openSilenceTake, seekByRuler } from '../../utils/silenceTake'

/**
 * ESCSUITE-578: a take handed over from ESCAPECRAFT with marks lands on the
 * timeline with a marker per mark (ESCSUITE-567), in the same undo step as its
 * clips. Ctrl+Z took the clips off but left "Mark 1" and "Mark 2" on an empty
 * timeline, because undo only moves markers back; it never took off the ones
 * the step had added. Now undoing the take takes its markers with it, redo
 * puts them back, and a marker the user added after the take stays through
 * both, and through the undo of a later step.
 *
 * The take is the A/V fixture (`utils/silenceTake.ts`) with two marks on its
 * screen part. Chromium only, as ESCSUITE-403: the take is seeded as Blobs in
 * IndexedDB.
 */

const MARKS = [1, 3]
/** Half a timeline pixel at the default zoom, and some: screen boxes round. */
const TOLERANCE = 0.05

const takeFlags = (page: Page) => page.getByRole('button', { name: /^Marker Mark \d+ at / })
/** The user's marker: M names it nothing. */
const userFlag = (page: Page) => page.getByRole('button', { name: /^Marker\s+at \d+:\d\d / })

async function pressOnPage(page: Page, keys: string) {
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  await page.keyboard.press(keys)
}

test.describe('ESCSUITE-578: undoing a take hand-off takes its markers with it', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'The take is seeded as Blobs in IndexedDB: Chromium only')

  test('Ctrl+Z takes the take and its markers off, redo puts both back, a marker of the user’s stays', async ({ page }) => {
    test.setTimeout(90_000)
    await openSilenceTake(page, 'e2e-578-screen', MARKS)

    await test.step('the take lands with a marker per mark', async () => {
      await expect(takeFlags(page)).toHaveCount(2)
      await expect(page.getByRole('button', { name: 'Marker Mark 1 at 0:01 — Delete to remove' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Marker Mark 2 at 0:03 — Delete to remove' })).toBeVisible()
    })

    await test.step('a marker of the user’s, then a later step: a Blur', async () => {
      await seekByRuler(page, 4)
      await page.keyboard.press('Escape')
      await page.keyboard.press('m')
      await expect(userFlag(page)).toBeVisible()
      await page.getByRole('button', { name: 'Blur', exact: true }).click()
      await expect(page.getByText(/^3 clips · 3 tracks$/)).toBeVisible()
    })

    await test.step('undoing the Blur leaves every marker', async () => {
      await pressOnPage(page, 'Control+z')
      await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible()
      await expect(takeFlags(page)).toHaveCount(2)
      await expect(userFlag(page)).toBeVisible()
    })

    await test.step('undoing the take takes its markers off, and only those', async () => {
      await pressOnPage(page, 'Control+z')
      await expect(page.getByText(/^0 clips · /)).toBeVisible()
      await expect(takeFlags(page)).toHaveCount(0)
      await expect(userFlag(page)).toBeVisible()
    })

    await test.step('redo puts the take and its markers back, where they were', async () => {
      await pressOnPage(page, 'Control+Shift+z')
      await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible()
      await expect(takeFlags(page)).toHaveCount(2)
      await expect(userFlag(page)).toBeVisible()
      const times = await markerTimes(page)
      expect(times).toHaveLength(3)
      for (const [i, expected] of [...MARKS, 4].entries()) {
        expect(Math.abs(times[i] - expected), `marker ${i + 1} at ${times[i]}`).toBeLessThan(TOLERANCE)
      }
    })
  })
})
