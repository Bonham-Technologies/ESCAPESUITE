import { statSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  ARTIST_URL,
  exportButtonName,
  openExportAdvancedOptions,
  openExportDialog,
  seedTextClip,
} from '../../utils/artist'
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

const FRAME_MS = 20

interface HiddenTabWindow extends Window {
  __shortTimersRunOut: number
  __deepestQueue: number
}

async function slowEncoderInAHiddenTab(page: Page): Promise<void> {
  await page.addInitScript((frameMs) => {
    if (typeof VideoEncoder === 'undefined') return
    const w = window as unknown as HiddenTabWindow
    w.__shortTimersRunOut = 0
    w.__deepestQueue = 0
    let encoding = false

    const realSetTimeout = window.setTimeout.bind(window)
    window.setTimeout = ((handler: TimerHandler, ms = 0, ...args: unknown[]) => {
      if (!encoding || ms >= 1000 || typeof handler !== 'function') return realSetTimeout(handler, ms, ...args)
      return realSetTimeout(() => {
        w.__shortTimersRunOut += 1
        handler(...args)
      }, 1000)
    }) as typeof window.setTimeout

    window.VideoEncoder = class SlowVideoEncoder extends VideoEncoder {
      #waiting: Array<{ frame: VideoFrame; options?: VideoEncoderEncodeOptions }> = []
      #busy = false
      #idle: Array<() => void> = []

      get encodeQueueSize() {
        return this.#waiting.length
      }

      encode(frame: VideoFrame, options?: VideoEncoderEncodeOptions) {
        encoding = true
        this.#waiting.push({ frame: frame.clone(), options })
        w.__deepestQueue = Math.max(w.__deepestQueue, this.#waiting.length)
        if (!this.#busy) this.#next()
      }

      #next() {
        const job = this.#waiting[0]
        this.#busy = job !== undefined
        if (!job) {
          encoding = false
          this.#idle.splice(0).forEach((resolve) => resolve())
          return
        }
        realSetTimeout(() => {
          this.#waiting.shift()
          if (this.state === 'configured') super.encode(job.frame, job.options)
          job.frame.close()
          this.dispatchEvent(new Event('dequeue'))
          this.#next()
        }, frameMs)
      }

      async flush() {
        if (this.#busy) await new Promise<void>((resolve) => this.#idle.push(resolve))
        return super.flush()
      }
    }
  }, FRAME_MS)
}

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
      const { ranOut, deepest } = await page.evaluate(() => {
        const w = window as unknown as HiddenTabWindow
        return { ranOut: w.__shortTimersRunOut, deepest: w.__deepestQueue }
      })
      test.info().annotations.push({ type: 'note', description: `${Date.now() - started} ms, ${ranOut} timers ran out` })

      expect(deepest, 'the encoder fell behind, so the export had to wait').toBeGreaterThan(threshold)
      expect(ranOut, 'waits that slept a whole throttled timer').toBe(0)
    })
  }
})
