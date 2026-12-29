import { statSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  ARTIST_URL,
  exportButtonName,
  openExportAdvancedOptions,
  openExportDialog,
  seedTextClip,
} from '../../utils/artist'
import { hiddenTabReadings, slowEncoderInAHiddenTab } from '../../utils/hiddenTab'
import { waitForAppReady } from '../../utils/ready'
import { canConvertToMp4 } from '../../utils/webcodecs'

/**
 * ESCSUITE-723: an MP4 export slowed to a crawl in a hidden tab. Whenever the
 * video encoder fell behind, the export waited for it on a 5 ms page timer, and
 * a browser runs a hidden tab's timers about once a second. The wait now ends
 * on the encoder's own `dequeue` event.
 *
 * Headless Chromium never hides a tab, and a CI machine's encoder never falls
 * behind, so the page is given both conditions: an encoder that takes 20 ms a
 * frame (the real one behind a queue, firing `dequeue` as it empties), and
 * short timers that wait a second. What is counted is the short timers that ran
 * out while the encoder worked: every one is a second the export slept.
 */

async function exportAs(page: Page, format: 'mp4' | 'webm'): Promise<void> {
  await openExportDialog(page)
  if (format === 'mp4') {
    await openExportAdvancedOptions(page)
    await page.getByRole('radio', { name: /MP4/ }).check()
  }
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 90_000 }),
    page.getByRole('button', { name: exportButtonName(format) }).first().click(),
  ])
  expect(statSync(await download.path()).size).toBeGreaterThan(1000)
}

test.describe('ESCSUITE-723: an export does not wait for the encoder on a throttled timer', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(120_000)
    await slowEncoderInAHiddenTab(page)
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    test.skip(!(await page.evaluate(() => typeof VideoEncoder !== 'undefined')), 'This browser has no WebCodecs')
  })

  // The queue depth each exporter lets build up before it waits.
  for (const { format, threshold } of [
    { format: 'mp4', threshold: 5 },
    { format: 'webm', threshold: 20 },
  ] as const) {
    test(`${format.toUpperCase()}: with a slow encoder in a hidden tab, no wait sleeps out a timer`, async ({ page }) => {
      test.skip(format === 'mp4' && !(await canConvertToMp4(page)), 'This browser has no H.264 encoder')
      await seedTextClip(page)

      const started = Date.now()
      await exportAs(page, format)
      const { ranOut, deepest } = await hiddenTabReadings(page)
      test.info().annotations.push({ type: 'note', description: `${Date.now() - started} ms, ${ranOut} timers ran out` })

      expect(deepest, 'the encoder fell behind, so the export had to wait').toBeGreaterThan(threshold)
      expect(ranOut, 'waits that slept a whole throttled timer').toBe(0)
    })
  }
})
