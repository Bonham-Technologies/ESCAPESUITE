import type { Page } from '@playwright/test'

const FRAME_MS = 20

interface HiddenTabWindow extends Window {
  __shortTimersRunOut: number
  __deepestQueue: number
}

/**
 * Give the page the two conditions of a hidden tab with a busy encoder, which
 * headless Chromium and a CI machine never have (ESCSUITE-723): an encoder that
 * takes 20 ms a frame, and, while it works, short timers that wait a second.
 * Call it before the page is opened.
 */
export async function slowEncoderInAHiddenTab(page: Page): Promise<void> {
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

/** The short timers that ran out while the encoder worked, and its deepest queue. */
export async function hiddenTabReadings(page: Page): Promise<{ ranOut: number; deepest: number }> {
  return page.evaluate(() => {
    const w = window as unknown as HiddenTabWindow
    return { ranOut: w.__shortTimersRunOut, deepest: w.__deepestQueue }
  })
}
