import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, openExportDialog } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-569: "Check captions" lists the captions a viewer may not manage to
 * read — over 20 characters per second, more than two lines, a line over 42
 * characters, up for under 5/6 s, or over another on its track — and Go to
 * selects one and moves the playhead to it. The export dialog counts them and
 * links to the panel; it never blocks the export.
 *
 * The captions come from an SRT through the library's file input, as a user
 * imports one, so no transcription is needed: every browser.
 */

const SRT = [
  '1',
  '00:00:01,000 --> 00:00:03,000',
  'This one is easy to read.',
  '',
  '2',
  '00:00:05,000 --> 00:00:05,500',
  'Far too quick to read',
  '',
  '3',
  '00:00:08,000 --> 00:00:11,000',
  'One line',
  'two lines',
  'three lines',
  '',
].join('\n')

async function openWithCaptions(page: Page): Promise<void> {
  // Vercel Analytics' dev script is a third-party host: never reached from a test.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'talk.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from(SRT),
  })
  await expect(page.getByText('Imported 3 captions onto the Captions track.')).toBeVisible({ timeout: 15_000 })
}

/** The caption clip that starts at `start`, by its id, through `GET_STATE`. */
function captionIdAt(page: Page, start: number): Promise<string> {
  return page.evaluate(
    (at) =>
      new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('GET_STATE never answered')), 15_000)
        const onMessage = (event: Event) => {
          const detail = (event as CustomEvent).detail
          if (detail?.type !== 'STATE') return
          clearTimeout(timer)
          window.removeEventListener('videoeditor:message', onMessage)
          const clips = detail.payload.project.timeline.clips as { id: string; timelinePosition: number }[]
          resolve(clips.find((clip) => clip.timelinePosition === at)!.id)
        }
        window.addEventListener('videoeditor:message', onMessage)
        window.postMessage({ type: 'GET_STATE' }, '*')
      }),
    start
  )
}

test.describe('Check captions (ESCSUITE-569)', () => {
  test('the panel lists the hard captions, and Go to selects one and moves the playhead', async ({ page, browserName }) => {
    await openWithCaptions(page)

    await page.getByRole('button', { name: 'Check captions' }).click()
    const panel = page.getByRole('dialog', { name: 'Check captions' })
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('status')).toHaveText('2 captions may be hard to read. Exports are not affected.')
    await expect(panel.getByText('Reads at 42 characters per second; at most 20 is comfortable.')).toBeVisible()
    await expect(panel.getByText('Shows for 0.50 s; at least 5/6 of a second is needed to read it.')).toBeVisible()
    await expect(panel.getByText('Has 3 lines; at most 2 fit on screen.')).toBeVisible()

    // Keyboard only: Tab reaches the row's Go to, Enter chooses it. WebKit's
    // plain Tab skips buttons, as Safari's does; Option+Tab reaches them.
    const advance = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
    const goTo = panel.getByRole('button', { name: 'Go to the caption at 0:08.00' })
    for (let i = 0; i < 10 && !(await goTo.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press(advance)
    }
    await expect(goTo).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(goTo.locator('xpath=ancestor::li[1]')).toHaveAttribute('aria-current', 'true')

    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    const third = await captionIdAt(page, 8)
    await expect(page.locator(`[data-clip-id="${third}"]`)).toHaveClass(/clipSelected/)
    await expect(page.getByText(/^0:08 \/ /)).toBeVisible()
  })

  test('the export dialog counts them and its link opens the panel', async ({ page }) => {
    await openWithCaptions(page)

    await openExportDialog(page)
    const exportDialog = page.getByRole('dialog', { name: 'Export Video' })
    const captionsRow = exportDialog.getByRole('group', { name: 'Captions' })
    await expect(captionsRow.getByText('2 captions may be hard to read.')).toBeVisible()
    await captionsRow.getByRole('button', { name: 'Check captions' }).click()

    await expect(exportDialog).toBeHidden()
    const panel = page.getByRole('dialog', { name: 'Check captions' })
    await expect(panel).toBeVisible()
    // Focus moves into the panel, not back behind it to the export button.
    await expect.poll(() => panel.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    await panel.getByRole('button', { name: 'Go to the caption at 0:05.00' }).click()
    await panel.getByRole('button', { name: 'Close' }).click()

    const second = await captionIdAt(page, 5)
    await expect(page.locator(`[data-clip-id="${second}"]`)).toHaveClass(/clipSelected/)
    await expect(page.getByText(/^0:05 \/ /)).toBeVisible()
  })
})
