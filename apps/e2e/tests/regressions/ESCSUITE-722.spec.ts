import { test, expect, type Locator } from '@playwright/test'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { recordAndOpenPlayback } from '../../utils/craft'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-722: a press on the player's progress bar whose release went to
 * another window never ended, so the bar followed a pointer with no button down,
 * Escape could not close the player and the next click was lost. And in Firefox,
 * End on a paused take did not reach its end: it stopped at a keyframe short of
 * it, in a short take as far back as the start.
 */

/** A seek is over: Firefox reports where it will rest only then. */
const seekSettled = (video: Locator) =>
  expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.seeking), { message: 'the seek is over' }).toBe(false)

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
    await seekSettled(video)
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
    await seekSettled(video)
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
    const currentTime = () => video.evaluate((el: HTMLVideoElement) => el.currentTime)
    // What the video said since the last move, for the failure message.
    await video.evaluate((el: HTMLVideoElement) => {
      for (const type of ['play', 'pause', 'seeking', 'seeked', 'ended']) {
        el.addEventListener(type, () => { el.dataset.events = `${el.dataset.events ?? ''} ${type}@${el.currentTime.toFixed(2)}` })
      }
    })
    const restsAtTheEnd = async (move: string) => {
      await expect(video).toHaveAttribute('data-events', /seeked/)
      // Time for an `ended` that follows the seek, and the rewind it once caused.
      await page.waitForTimeout(700)
      const { left, events } = await video.evaluate((el: HTMLVideoElement) => {
        return { left: el.duration - el.currentTime, events: el.dataset.events }
      })
      // A keyframe just short of the end, where Firefox once stopped, is not the end.
      expect.soft(left, `${move}: seconds left, after${events}`).toBeLessThan(0.005)
      await expect(page.getByTitle('Play (Space)')).toBeVisible()
    }

    const forgetEvents = () => video.evaluate((el: HTMLVideoElement) => { delete el.dataset.events })

    await page.keyboard.press('End')
    await restsAtTheEnd('End')

    // Right goes five seconds, which is past the end of this take.
    await page.keyboard.press('Home')
    await expect.poll(currentTime).toBe(0)
    await seekSettled(video)
    await forgetEvents()
    await page.keyboard.press('ArrowRight')
    await restsAtTheEnd('Right')

    // Played from there, the take starts over; at its end it goes back to the start.
    await page.keyboard.press('k')
    await expect(page.getByTitle('Pause (Space)')).toBeVisible()
    await expect(page.getByTitle('Play (Space)')).toBeVisible({ timeout: 30_000 })
    await expect.poll(currentTime).toBe(0)

    await seekSettled(video)
    await forgetEvents()
    await page.keyboard.press('End')
    await restsAtTheEnd('End, once the take has played')
  })
})
