import { test, expect } from '@playwright/test'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { recordAndOpenPlayback } from '../../utils/craft'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-722: a press on the player's progress bar whose release went to
 * another window never ended, so the bar followed a pointer with no button down,
 * Escape could not close the player and the next click was lost. And in Firefox,
 * End on a paused take jumped back to the start instead of resting at the end.
 */
test.describe('ESCSUITE-722: the player progress bar', () => {
  test.beforeEach(async ({ page, browserName }) => {
    // ESCSUITE-177: the test needs a saved take, and WebKit cannot store a Blob
    // in IndexedDB in Playwright.
    test.skip(browserName === 'webkit', 'WebKit cannot store a Blob in IndexedDB in Playwright')
    test.setTimeout(120_000)

    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await page.goto('http://localhost:5174')
    await waitForAppReady(page, 'craft')
    await recordAndOpenPlayback(page)

    // Paused at the start, so only the test moves the playhead.
    const video = page.locator('video')
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThan(0)
    await video.evaluate((el: HTMLVideoElement) => {
      el.pause()
      el.currentTime = 0
    })
    await expect(page.getByTitle('Play (Space)')).toBeVisible()
  })

  test('a drag released in another window ends when the pointer comes back', async ({ page }) => {
    const video = page.locator('video')
    const dialog = page.getByRole('dialog')
    const currentTime = () => video.evaluate((el: HTMLVideoElement) => el.currentTime)
    const box = (await page.getByRole('slider', { name: 'Playback position' }).boundingBox())!
    const y = box.y + box.height / 2
    const at = (fraction: number) => box.x + box.width * fraction

    await page.mouse.move(at(0.1), y)
    await page.mouse.down()
    await page.mouse.move(at(0.6), y, { steps: 4 })
    await expect.poll(currentTime).toBeGreaterThan(0)

    // Let go where the page can't hear it: neither the release nor its click
    // gets past the window.
    await page.evaluate(() => {
      const events = ['pointerup', 'mouseup', 'click']
      const lose = (e: Event) => e.stopImmediatePropagation()
      events.forEach((type) => window.addEventListener(type, lose, true))
      Object.assign(window, {
        hearAgain: () => events.forEach((type) => window.removeEventListener(type, lose, true)),
      })
    })
    await page.mouse.up()
    await page.evaluate(() => (window as unknown as { hearAgain: () => void }).hearAgain())
    const dropped = await currentTime()

    // The bar no longer follows the pointer.
    await page.mouse.move(at(0.2), y, { steps: 4 })
    await page.mouse.move(at(0.9), y, { steps: 4 })
    expect(await currentTime()).toBe(dropped)

    // The next click is an ordinary one.
    await page.getByTitle('Mute (M)').click()
    await expect(page.getByTitle('Unmute (M)')).toBeVisible()
    expect(await currentTime()).toBe(dropped)

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('End leaves a paused take at its end, and playing to the end still rewinds', async ({ page }) => {
    const video = page.locator('video')
    const fromEnd = () => video.evaluate((el: HTMLVideoElement) => el.duration - el.currentTime)

    // Counted from the page, so the wait below starts once the seek is over and
    // Firefox has had its chance to send `ended`.
    await video.evaluate((el: HTMLVideoElement) => {
      el.addEventListener('seeked', () => { el.dataset.seeked = String(Number(el.dataset.seeked ?? 0) + 1) })
    })
    await page.keyboard.press('End')
    await expect(video).toHaveAttribute('data-seeked', /\d/)
    await page.waitForTimeout(1000)
    expect(await fromEnd()).toBeLessThan(0.1)
    await expect(video).toHaveAttribute('data-seeked', '1')
    await expect(page.getByTitle('Play (Space)')).toBeVisible()

    // Played from there, the take starts over; at its end it goes back to the start.
    await page.keyboard.press('k')
    await expect(page.getByTitle('Pause (Space)')).toBeVisible()
    await expect(page.getByTitle('Play (Space)')).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBe(0)
  })
})
