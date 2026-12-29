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

interface HideableWindow extends Window {
  __hidden: boolean
  __mediaHeldBack: Array<() => void>
}

/**
 * Let `hideTab` and `showTab` stand in for switching tabs, which headless
 * browsers cannot do (ESCSUITE-725). A hidden page also loads no media element,
 * as Chromium's does not: a `src` set then waits until the page is shown.
 * Call it before the page is opened.
 */
export async function hideableTab(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as HideableWindow
    w.__hidden = false
    w.__mediaHeldBack = []
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (w.__hidden ? 'hidden' : 'visible') })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => w.__hidden })
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      ...src,
      set(this: HTMLMediaElement, url: string) {
        const load = () => src.set!.call(this, url)
        if (w.__hidden) w.__mediaHeldBack.push(load)
        else load()
      },
    })
  })
}

export async function hideTab(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as HideableWindow
    w.__hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

export async function showTab(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as HideableWindow
    w.__hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    w.__mediaHeldBack.splice(0).forEach((load) => load())
  })
}

/** How many media elements are waiting for the page to be shown. */
export async function mediaHeldBack(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as HideableWindow).__mediaHeldBack.length)
}
