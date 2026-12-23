import { test, expect } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { startAndWaitForRecording } from '../../utils/craft'
import { waitForAppReady } from '../../utils/ready'

test('ESCSUITE-692: a cancelled take’s late Stop leaves the next take recording', async ({ page }) => {
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')
  await startAndWaitForRecording(page)

  // Hold just the first live preview JPEG. The second take uses the real
  // encoder and the library must be able to play back what it saves.
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      if (type !== 'image/jpeg' || this.width !== 320 || this.height !== 180) {
        return encode.call(this, callback, type, quality)
      }
      HTMLCanvasElement.prototype.toBlob = encode
      encode.call(this, blob => {
        window.addEventListener('release-thumbnail', () => callback(blob), { once: true })
        document.body.dataset.held = 'yes'
      }, type, quality)
    }
  })
  const stop = page.getByRole('button', { name: 'Stop recording' })
  await stop.click()
  await expect(page.locator('body')).toHaveAttribute('data-held', 'yes')
  await page.getByRole('button', { name: 'Cancel recording' }).click()
  await startAndWaitForRecording(page)
  await page.evaluate(() => window.dispatchEvent(new Event('release-thumbnail')))
  // Record two seconds of real frames after the stale Stop returns.
  await page.waitForTimeout(2000)
  await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 3000 })
  const play = page.getByRole('button', { name: /^Play / })
  await expect(play).toHaveCount(0)
  await stop.click()
  await expect(play).toHaveCount(1, { timeout: 30_000 })
  await play.click()
  const video = page.getByRole('dialog').locator('video')
  await video.evaluate((v: HTMLVideoElement) => v.play())
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0)
})
