import { test, expect } from '@playwright/test'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { recordAndOpenPlayback } from '../../utils/craft'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-665: the recorder's player drew its progress bar as a plain element,
 * so assistive technology was not told it is a slider or where it stands, Tab
 * never reached it, and pressing the mouse button on it moved the playhead at
 * once with no way to take it back (WCAG 4.1.2 and 2.5.2).
 */
test.describe('ESCSUITE-665: the player progress bar is a slider', () => {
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

  test('the progress bar is reached by Tab, says its time and moves with the keyboard', async ({ page }) => {
    const video = page.locator('video')
    const slider = page.getByRole('slider', { name: 'Playback position' })
    const currentTime = () => video.evaluate((el: HTMLVideoElement) => el.currentTime)

    await page.getByRole('button', { name: 'Close playback' }).focus()
    await page.keyboard.press('Tab')
    // Firefox makes the <video> itself a Tab stop, before the controls.
    if (await video.evaluate((el) => el === document.activeElement)) await page.keyboard.press('Tab')
    await expect(slider).toBeFocused()
    await expect(slider).toHaveCSS('outline-style', 'solid')
    await expect(slider).toHaveAttribute('aria-valuemin', '0')
    await expect(slider).toHaveAttribute('aria-valuenow', '0')
    await expect(slider).toHaveAttribute('aria-valuetext', /^0 seconds of .*\d+ seconds?$/)
    const max = Number(await slider.getAttribute('aria-valuemax'))
    expect(max).toBeGreaterThan(0)

    // The arrows go five seconds or as far as the take does, End to its end and
    // Home to its start. A take that reaches its end may go back to the start
    // by itself, so a move to the end is read from the seek, not from where the
    // playhead is a moment later.
    await video.evaluate((el: HTMLVideoElement) => {
      el.addEventListener('seeking', () => {
        el.dataset.furthest = String(Math.max(Number(el.dataset.furthest ?? 0), el.currentTime))
      })
    })
    const resetFurthest = () => video.evaluate((el: HTMLVideoElement) => { el.dataset.furthest = '0' })
    const furthest = () => video.evaluate((el: HTMLVideoElement) => Number(el.dataset.furthest ?? 0))
    await page.keyboard.press('End')
    await expect.poll(furthest).toBeGreaterThanOrEqual(max)
    await page.keyboard.press('Home')
    await expect(slider).toHaveAttribute('aria-valuenow', '0')
    await expect.poll(currentTime).toBe(0)
    await resetFurthest()
    await page.keyboard.press('ArrowRight')
    await expect.poll(furthest).toBeGreaterThanOrEqual(Math.min(5, max))
    await page.keyboard.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuenow', '0')

    // The player's own shortcuts still answer with the bar focused.
    await expect(slider).toBeFocused()
    await page.keyboard.press('m')
    await expect(page.getByTitle('Unmute (M)')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.volume)).toBeCloseTo(0.9, 5)
    await page.keyboard.press('Space')
    await expect(page.getByTitle('Pause (Space)')).toBeVisible()
  })

  test('the progress bar seeks on release, and Escape before it cancels', async ({ page }) => {
    const video = page.locator('video')
    const dialog = page.getByRole('dialog')
    const currentTime = () => video.evaluate((el: HTMLVideoElement) => el.currentTime)
    const box = (await page.getByRole('slider', { name: 'Playback position' }).boundingBox())!
    const y = box.y + box.height / 2
    const at = (fraction: number) => box.x + box.width * fraction

    // Pressing alone moves nothing; Escape then drops the press and leaves the
    // player open.
    await page.mouse.move(at(0.5), y)
    await page.mouse.down()
    expect(await currentTime()).toBe(0)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(dialog).toBeVisible()
    expect(await currentTime()).toBe(0)

    // The release is what seeks.
    await page.mouse.down()
    await page.mouse.up()
    await expect.poll(currentTime).toBeGreaterThan(0)
    await video.evaluate((el: HTMLVideoElement) => {
      el.currentTime = 0
    })
    await expect.poll(currentTime).toBe(0)

    // A drag previews as it goes, and Escape puts the playhead back.
    await page.mouse.down()
    await page.mouse.move(at(0.8), y, { steps: 4 })
    await expect.poll(currentTime).toBeGreaterThan(0)
    // Held down, the key repeats; the player still stays open.
    await page.keyboard.down('Escape')
    await page.keyboard.down('Escape')
    await page.keyboard.up('Escape')
    await expect.poll(currentTime).toBe(0)
    await page.mouse.move(at(0.6), y)
    await page.mouse.up()
    await expect(dialog).toBeVisible()
    expect(await currentTime()).toBe(0)

    // A drag released off the bar, over the backdrop, keeps where it got to and
    // does not close the player.
    await page.mouse.move(at(0.2), y)
    await page.mouse.down()
    await page.mouse.move(at(0.7), y, { steps: 4 })
    await page.mouse.move(4, 4)
    await page.mouse.move(at(0.7), 4)
    await page.mouse.up()
    await expect.poll(currentTime).toBeGreaterThan(0)
    await expect(dialog).toBeVisible()

    // The drag is over, so Escape closes the player again.
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })
})
