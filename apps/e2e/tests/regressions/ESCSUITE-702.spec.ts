import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { startAndWaitForRecording } from '../../utils/craft'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-702: a recording that failed part way left its clock running. The
 * next take then started a second one and lost the only handle to the first,
 * which ran until the page was closed.
 *
 * The init script takes WebCodecs away, so the take uses MediaRecorder, keeps
 * the live MediaRecorder so the test can fail it the way a browser does (an
 * `error` event), and lists the running clocks: the recording clock is the
 * page's only 100 ms interval.
 */
const CLOCK_MS = 100

async function failTheTake(page: Page): Promise<void> {
  await page.evaluate(() => {
    const { __take } = window as unknown as { __take: MediaRecorder }
    __take.dispatchEvent(new Event('error'))
  })
  // What was recorded before the failure is offered back. This test is not
  // about that, so it says no.
  const recover = page.getByRole('alertdialog', { name: 'Recover unfinished recording?' })
  await recover.getByRole('button', { name: 'Discard' }).click()
  await expect(recover).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeEnabled()
}

test('a failed recording leaves no clock behind, and the next take has just one', async ({ page, browserName }) => {
  test.skip(
    browserName === 'webkit',
    "Playwright's Linux WebKit has no MediaRecorder, and cannot store the last take's Blob in IndexedDB"
  )
  test.setTimeout(120_000)
  await page.addInitScript((clockMs) => {
    Reflect.deleteProperty(window, 'VideoEncoder')
    const clocks = new Set<number>()
    Object.assign(window, { __clocks: clocks })

    const start = MediaRecorder.prototype.start
    MediaRecorder.prototype.start = function (timeslice) {
      Object.assign(window, { __take: this })
      start.call(this, timeslice)
    }

    const set = window.setInterval.bind(window)
    const clear = window.clearInterval.bind(window)
    window.setInterval = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      const id = set(handler, delay, ...args)
      if (delay === clockMs) clocks.add(id)
      return id
    }) as typeof window.setInterval
    window.clearInterval = (id) => {
      clocks.delete(id as number)
      clear(id)
    }
  }, CLOCK_MS)
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')

  const clocks = () =>
    page.evaluate(() => (window as unknown as { __clocks: Set<number> }).__clocks.size)
  expect(await clocks()).toBe(0)

  // Two failures in a row, each after the clock has moved.
  for (let take = 0; take < 2; take++) {
    await startAndWaitForRecording(page)
    await expect(page.getByText('00:01', { exact: true })).toBeVisible({ timeout: 15_000 })
    expect(await clocks()).toBe(1)
    await failTheTake(page)
    expect(await clocks()).toBe(0)
  }

  // A take that works has one clock, which starts again and moves.
  await startAndWaitForRecording(page)
  expect(await clocks()).toBe(1)
  await expect(page.getByText('00:01', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('00:02', { exact: true })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })
  expect(await clocks()).toBe(0)
})
