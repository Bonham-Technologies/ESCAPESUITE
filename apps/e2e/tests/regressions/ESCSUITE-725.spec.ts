import { test, expect } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { hiddenTabReadings, slowEncoderInAHiddenTab } from '../../utils/hiddenTab'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-725: making the sample project took about 14 seconds, not one, when
 * its tab was hidden. The encode waited for the encoder on a page timer, and a
 * browser runs a hidden tab's timers about once a second. It now waits for the
 * encoder's own `dequeue` event, so no wait sleeps out a timer.
 */
test('ESCSUITE-725: the sample project does not wait for the encoder on a throttled timer', async ({ page }) => {
  test.setTimeout(120_000)
  await slowEncoderInAHiddenTab(page)
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  test.skip(!(await page.evaluate(() => typeof VideoEncoder !== 'undefined')), 'This browser has no WebCodecs')

  await page.getByRole('button', { name: 'Try a sample project' }).click()
  await expect(page.getByText('Sample clip.webm').first()).toBeVisible({ timeout: 90_000 })

  const { ranOut, deepest } = await hiddenTabReadings(page)
  expect(deepest, 'the encoder fell behind, so the sample had to wait').toBeGreaterThan(1)
  expect(ranOut, 'waits that slept a whole throttled timer').toBe(0)
})
