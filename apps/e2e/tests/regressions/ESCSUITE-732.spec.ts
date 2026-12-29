import { test, expect, type Page } from '@playwright/test'
import { openSilenceTake } from '../../utils/silenceTake'

/**
 * ESCSUITE-732: a double-click on a marker, or Delete on it, deleted it with its
 * label at once, and nothing brought it back: deleting a marker was not an undo
 * step. It is one now, and a status message says so.
 *
 * The labelled markers are a take's marks (ESCSUITE-567), "Mark 1" and "Mark 2".
 * Chromium only, as ESCSUITE-578: the take is seeded as Blobs in IndexedDB.
 */

const flag = (page: Page, name: string, at: string) =>
  page.getByRole('button', { name: `Marker ${name} at ${at} — Delete to remove` })
const status = (page: Page, message: string) => page.getByRole('status').filter({ hasText: message })

test.describe('ESCSUITE-732: a deleted marker can be brought back', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'The take is seeded as Blobs in IndexedDB: Chromium only')

  test.beforeEach(async ({ page }) => {
    test.setTimeout(90_000)
    await openSilenceTake(page, 'e2e-732-screen', [1, 3])
    await expect(flag(page, 'Mark 1', '0:01')).toBeVisible()
    await expect(flag(page, 'Mark 2', '0:03')).toBeVisible()
  })

  test('after a double-click, with Ctrl+Z', async ({ page }) => {
    const place = await flag(page, 'Mark 2', '0:03').boundingBox()
    await flag(page, 'Mark 2', '0:03').dblclick()
    await expect(flag(page, 'Mark 2', '0:03')).toHaveCount(0)
    await expect(status(page, 'Marker “Mark 2” deleted. Ctrl+Z brings it back.')).toBeVisible()

    await page.keyboard.press('Control+z')
    await expect(flag(page, 'Mark 2', '0:03')).toBeVisible()
    await expect(status(page, 'Marker “Mark 2” is back.')).toBeVisible()
    expect(await flag(page, 'Mark 2', '0:03').boundingBox()).toEqual(place)
    // The take and its other marker were there all along.
    await expect(flag(page, 'Mark 1', '0:01')).toBeVisible()
    await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible()
  })

  test('after Delete, with the keyboard or the toolbar’s Undo', async ({ page }) => {
    await flag(page, 'Mark 1', '0:01').focus()
    await page.keyboard.press('Delete')
    await expect(flag(page, 'Mark 1', '0:01')).toHaveCount(0)
    await expect(status(page, 'Marker “Mark 1” deleted. Ctrl+Z brings it back.')).toBeVisible()
    await page.keyboard.press('Control+z')
    await expect(flag(page, 'Mark 1', '0:01')).toBeVisible()

    await page.keyboard.press('Control+Shift+z')
    await expect(flag(page, 'Mark 1', '0:01')).toHaveCount(0)
    await page.getByRole('button', { name: /^Undo/ }).click()
    await expect(flag(page, 'Mark 1', '0:01')).toBeVisible()
    await expect(status(page, 'Marker “Mark 1” is back.')).toBeVisible()
  })
})
