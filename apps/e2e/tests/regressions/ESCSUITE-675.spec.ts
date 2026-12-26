import { test, expect, type Page } from '@playwright/test'
import {
  ARTIST_URL,
  QUICK_EXPORT_NAME_SETTINGS,
  exportButtonName,
  importMediaAndAddToTimeline,
  makeToneWav,
  openExportDialog,
  seedTextClip,
} from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-675: silencing a section left its in and out points set, so the
 * export dialog's main button was "Export Section" for the second just
 * silenced, and the Silence message was drawn over the dialog.
 */

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export Video' })
/** The quick export buttons, in order: the first is the main one. */
const quickExports = (page: Page) => dialog(page).getByRole('button', { name: QUICK_EXPORT_NAME_SETTINGS })
const seekTo = async (page: Page, second: number) => {
  await page.keyboard.press('Home')
  for (let i = 0; i < second; i++) await page.keyboard.press('Shift+ArrowRight')
}

/** What is painted where the toast and the dialog overlap: `null` when they do not. */
const topmostWhereTheyOverlap = (page: Page) =>
  page.evaluate(() => {
    const toast = [...document.querySelectorAll('[role="status"]')].find((el) => el.textContent?.startsWith('Silenced'))
    const box = document.querySelector('[role="dialog"]')
    if (!toast || !box) return null
    const a = toast.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    const [left, right] = [Math.max(a.left, b.left), Math.min(a.right, b.right)]
    const [top, bottom] = [Math.max(a.top, b.top), Math.min(a.bottom, b.bottom)]
    if (right <= left || bottom <= top) return null
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    return hit && toast.contains(hit) ? 'toast' : hit && box.contains(hit) ? 'dialog' : 'other'
  })

test('after a Silence, Export offers the full video first, and undo brings the section back', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, { name: 'talk.wav', mimeType: 'audio/wav', buffer: makeToneWav(4) })

  await seekTo(page, 1)
  await page.keyboard.press('i')
  await seekTo(page, 2)
  await page.keyboard.press('o')
  // One word for it, in the timeline's info bar too.
  await expect(page.getByText(/^Section: 0:01 - 0:02/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export Section' })).toBeVisible()

  await page.getByRole('button', { name: 'Silence section' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Silenced 00:01.000' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Set in point/ })).toBeFocused()
  await openExportDialog(page)
  // The message lasts three seconds: it is still up, and under the dialog.
  expect(await topmostWhereTheyOverlap(page)).toBe('dialog')
  await expect(quickExports(page)).toHaveCount(1)
  // With no section, it is the full video's button.
  await expect(quickExports(page)).toHaveAccessibleName(exportButtonName('webm'))

  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()
  await page.getByRole('button', { name: /^Undo/ }).click()
  await expect(page.getByText(/^Section: 0:01 - 0:02/)).toBeVisible()
  await openExportDialog(page)
  await expect(quickExports(page)).toHaveCount(2)
  await expect(quickExports(page).first()).toHaveAccessibleName(/^Export Section \(0:01 - 0:02\)/)
})

test('a failed Save & Load says why in the dialog that stays open, not only in the toast under it', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await seedTextClip(page)
  // Every browser saves to this stand-in file, whose disk is full.
  await page.evaluate(() => {
    Object.assign(window, {
      showSaveFilePicker: async () => ({
        name: 'full.veditor',
        createWritable: async () => {
          throw new DOMException('No space left.', 'QuotaExceededError')
        },
      }),
    })
  })
  await page.locator('input[type="file"]').setInputFiles({
    name: 'incoming.veditor',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('{}'),
  })
  await page.getByTestId('project-load-save').click()
  const question = page.getByRole('dialog', { name: 'Load Project' })
  await expect(question.getByRole('alert')).toContainText('the disk is full')
  await expect(page.getByTestId('project-load-save')).toBeEnabled()
})
