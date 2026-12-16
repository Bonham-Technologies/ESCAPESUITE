import { test, expect } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-603: a time just under a whole minute read `0:60.00` in the Check
 * captions panel (row times, "Go to" labels, the overlap message) because the
 * seconds were rounded apart from the minutes. A caption at 59.996 s must read
 * 1:00.00. The captions come from an SRT through the library's file input.
 */

const SRT = [
  '1',
  '00:00:59,996 --> 00:01:00,500',
  'Hi',
  '',
  '2',
  '00:01:00,200 --> 00:01:04,000',
  'Comfortably long enough to read',
  '',
].join('\n')

test.describe('ESCSUITE-603: a time just under a minute', () => {
  test('Check captions writes 59.996 s as 1:00.00, not 0:60.00', async ({ page }) => {
    await page.route('https://va.vercel-scripts.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
    )
    await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
    await waitForAppReady(page, 'artist')
    await page.locator('input[type="file"]').setInputFiles({
      name: 'minute.srt',
      mimeType: 'application/x-subrip',
      buffer: Buffer.from(SRT),
    })
    await expect(page.getByText('Imported 2 captions onto the Captions track.')).toBeVisible({ timeout: 15_000 })

    await page.getByRole('button', { name: 'Check captions' }).click()
    const panel = page.getByRole('dialog', { name: 'Check captions' })
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Go to the caption at 1:00.00' })).toBeVisible()
    await expect(panel.getByText('Overlaps the caption at 1:00.00 on the same track.')).toBeVisible()
    await expect(panel.getByText(/0:60\.00/)).toHaveCount(0)
  })
})
