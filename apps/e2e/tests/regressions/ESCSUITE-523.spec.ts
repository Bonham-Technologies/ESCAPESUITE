import { test, expect, type Locator, type Page } from '@playwright/test'
import { inspector } from '../../utils/artist'
import { clipsLabelled, openSilenceTake } from '../../utils/silenceTake'

/**
 * ESCSUITE-523: when the store refused a speed change, the inspector's Speed
 * section rendered its "Not changed: …" line as a new `role="status"` element
 * that arrived already holding its text. Screen readers announce a change to
 * a live region that is already in the page, not a region inserted with its
 * text, so the refusal was never heard. The fix keeps one empty status region
 * in the section and sets its text on a refusal.
 *
 * A jsdom unit test cannot show what a browser's accessibility tree does with
 * that region, so this pins it in a real browser: the region is there and
 * empty before the refusal, and the very same element holds the sentence
 * after it.
 *
 * The refusal: a take recorded as linked screen and microphone parts, its
 * microphone row locked. A speed change moves every linked part, so setting
 * 0.5× on the screen part is refused. Not WebKit: the take is seeded as
 * Blobs in IndexedDB, as in `clip-speed-editing.spec.ts`.
 */

const REFUSAL = 'Not changed: a clip on its row is in the way, or a track it would move is locked.'

/** The track header button titled `title` on the row `clip` sits on. */
async function rowButton(page: Page, clip: Locator, title: string): Promise<Locator> {
  const row = (await clip.boundingBox())!
  const middle = row.y + row.height / 2
  for (const button of await page.getByTitle(title, { exact: true }).all()) {
    const header = (await button.locator('xpath=ancestor::*[contains(@class, "trackHeader")][1]').boundingBox())!
    if (middle >= header.y && middle <= header.y + header.height) return button
  }
  throw new Error(`no ${title} button level with the clip`)
}

test.describe('ESCSUITE-523: the Speed section announces a refusal', () => {
  test.skip(
    ({ browserName }) => browserName === 'webkit',
    'WebKit cannot store Blobs in IndexedDB under Playwright, so the take cannot be seeded'
  )

  test('from a status region already in the page', async ({ page }) => {
    test.setTimeout(90_000)
    await openSilenceTake(page, 'e2e-523-take')
    const mic = clipsLabelled(page, /microphone/).first()
    await (await rowButton(page, mic, 'Lock track')).click()

    // The screen part, on its own unlocked row, so the section is enabled.
    await clipsLabelled(page, /^Talk(?! —)/).first().click()
    const panel = inspector(page)
    const presets = panel.getByRole('group', { name: 'Speed presets' })
    if (!(await presets.isVisible())) await panel.getByRole('button', { name: /^Speed/ }).click()
    await expect(presets).toBeVisible()

    // Before any refusal: one status region in the section, empty.
    const section = presets.locator('xpath=..')
    const status = section.getByRole('status')
    await expect(status).toHaveCount(1)
    await expect(status).toBeEmpty()
    await status.evaluate((el) => {
      el.setAttribute('data-esc523-before', '')
    })

    // The refused change: the clip stays at 1×.
    await presets.getByRole('button', { name: '0.5×', exact: true }).click()
    await expect(presets.getByRole('button', { name: '1×', exact: true })).toHaveAttribute('aria-pressed', 'true')

    // The same element, not a new one, now holds the sentence.
    await expect(status).toHaveText(REFUSAL)
    await expect(status).toHaveAttribute('data-esc523-before', '')
    await expect(section.getByRole('status')).toHaveCount(1)
  })
})
