import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { analyzeWithAxe, waitForAnimationsToFinish } from '../../utils/accessibility'
import { ARTIST_URL, openExportAdvancedOptions, openExportDialog, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-635: in the export dialog's Advanced options, each Format radio sat
 * on a row above its label text (`.radio` was a column flexbox), and the three
 * radios had no group name (the "Format" label named nothing, so a screen
 * reader heard three unnamed radios).
 *
 * The group is a `<fieldset role="radiogroup">` named by its `<legend>`.
 * This is the only e2e file for it: the export dialog has no single dialog
 * spec to extend (tests/export holds the encoder specs).
 */
test.describe('ESCSUITE-635: the export dialog Format radios', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
    await waitForAppReady(page, 'artist')
    await seedTextClip(page)
    await openExportDialog(page)
    await openExportAdvancedOptions(page)
    await waitForAnimationsToFinish(page.locator('[role="dialog"]').first())
  })

  test('the radios form a radio group named Format', async ({ page }) => {
    const group = page.getByRole('radiogroup', { name: 'Format' })
    await expect(group).toBeVisible()
    await expect(group.getByRole('radio')).toHaveCount(3)
  })

  test('each radio sits left of its label text on the same line, with the hint beneath', async ({ page }) => {
    const group = page.getByRole('radiogroup', { name: 'Format' })
    const rows = group.locator('label')
    await expect(rows).toHaveCount(3)
    for (let i = 0; i < 3; i++) {
      const row = rows.nth(i)
      const radio = await row.locator('input[type="radio"]').boundingBox()
      const text = await row.locator('span').first().boundingBox()
      const hint = await row.locator('span').nth(1).boundingBox()
      expect(radio, `radio ${i} box`).not.toBeNull()
      expect(text, `label text ${i} box`).not.toBeNull()
      expect(hint, `hint ${i} box`).not.toBeNull()
      // Left of the text...
      expect(radio!.x + radio!.width, `radio ${i} right edge vs text left edge`).toBeLessThanOrEqual(text!.x)
      // ...and on its line: the vertical extents overlap.
      expect(radio!.y, `radio ${i} top vs text bottom`).toBeLessThan(text!.y + text!.height)
      expect(text!.y, `text ${i} top vs radio bottom`).toBeLessThan(radio!.y + radio!.height)
      // The hint is beneath the text.
      expect(hint!.y, `hint ${i} below text`).toBeGreaterThanOrEqual(text!.y + text!.height - 1)
    }
  })

  test('axe finds nothing in the dialog', async ({ page }) => {
    const results = await analyzeWithAxe(
      page,
      new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa'])
    )
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
  })
})
