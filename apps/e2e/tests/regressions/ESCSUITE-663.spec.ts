import { expect, test } from '@playwright/test'
import { runAxeCheck } from '../../utils/accessibility'
import { ARTIST_URL } from '../../utils/artist'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-663: ESCAPECRAFT and ESCAPEARTIST ran commands from single letters,
 * with no way to turn them off (WCAG 2.1.4). Someone dictating, or leaning on a
 * key, could stop a take or split a clip. Each tool now has a switch where its
 * shortcuts are listed.
 */

const SWITCH = { name: 'Single-key shortcuts' }

test('ESCAPECRAFT: R starts nothing while the switch is off, after a reload too, and Escape still works', async ({
  page,
}) => {
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')
  const control = page.getByRole('switch', SWITCH)
  const cancel = page.getByRole('button', { name: 'Cancel recording' })

  await control.focus()
  await page.keyboard.press('Space')
  await expect(control).not.toBeChecked()
  await expect(page.getByTitle('Record', { exact: true })).toBeVisible()
  const audit = await runAxeCheck(page)
  expect(audit.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([])

  await page.reload()
  await waitForAppReady(page, 'craft')
  await expect(control).not.toBeChecked()
  await page.keyboard.press('r')
  // A take that R did start would be counting down by the time the button's own is.
  await expect(cancel).toHaveCount(0)
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(cancel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(cancel).toHaveCount(0)

  // Back on from the switch, with focus still on it.
  await control.focus()
  await page.keyboard.press('Space')
  await expect(control).toBeChecked()
  await page.keyboard.press('r')
  await expect(cancel).toBeVisible()
  await page.keyboard.press('Escape')
})

test('ESCAPEARTIST: C picks no tool while the switch is off, after a reload too, and Ctrl+Z is untouched', async ({
  page,
}) => {
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  const razor = page.getByRole('button', { name: /^Razor Tool/ })
  const isActive = () => razor.evaluate((el) => /active/.test(el.className))
  const control = page.getByRole('switch', SWITCH)

  await page.keyboard.press('?')
  await control.focus()
  await page.keyboard.press('Space')
  await expect(control).not.toBeChecked()
  const audit = await runAxeCheck(page, { includeSelector: '[role="dialog"]' })
  expect(audit.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([])
  // `?` is one of them, so it no longer closes the sheet. Escape does.
  await page.keyboard.press('?')
  await expect(control).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(control).toHaveCount(0)

  await page.reload()
  await waitForAppReady(page, 'artist')
  await expect(razor).toHaveAttribute('title', 'Razor Tool - Click on clip to split')
  await page.keyboard.press('c')
  await page.keyboard.press('?')
  await expect(control).toHaveCount(0)
  expect(await isActive()).toBe(false)

  // A combination still answers.
  const tracks = page.getByRole('button', { name: /^(Lock|Unlock) track/ })
  const before = await tracks.count()
  await page.getByRole('button', { name: 'Add Track' }).click()
  await expect(tracks).toHaveCount(before + 1)
  await page.keyboard.press('Control+z')
  await expect(tracks).toHaveCount(before)

  await page.getByRole('button', { name: 'Shortcuts' }).click()
  await control.click()
  await expect(control).toBeChecked()
  await page.keyboard.press('Escape')
  await page.keyboard.press('c')
  await expect.poll(isActive).toBe(true)
})
