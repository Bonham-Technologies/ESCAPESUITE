import { readFileSync } from 'node:fs'
import { test, type Page } from '@playwright/test'

/**
 * The brightest channel value (0-255) of the picture `seconds` into a media
 * file: near 0 for a black frame. The element is outside the document, as the
 * in-page export's is. Each wait ends after 5 s and then reads as black, so an
 * engine that never presents such an element's frames does not hang.
 */
export async function brightestAt(page: Page, bytes: Buffer, seconds: number, mimeType: string): Promise<number> {
  return page.evaluate(async ({ data, seconds, mimeType }) => {
    const video = document.createElement('video')
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: mimeType }))
    const reached = (event: string, start: () => void) => new Promise<boolean>((resolve, reject) => {
      setTimeout(() => resolve(false), 5_000)
      video.addEventListener(event, () => resolve(true), { once: true })
      video.onerror = () => reject(new Error(`The ${mimeType} file does not play`))
      start()
    })
    try {
      video.muted = true
      video.preload = 'auto'
      if (!(await reached('loadeddata', () => { video.src = url }))) return 0
      if (!(await reached('seeked', () => { video.currentTime = seconds }))) return 0
      const canvas = document.createElement('canvas')
      canvas.width = 64
      canvas.height = 36
      const context = canvas.getContext('2d')!
      context.drawImage(video, 0, 0, 64, 36)
      const { data: pixels } = context.getImageData(0, 0, 64, 36)
      return pixels.reduce((most, value, i) => (i % 4 === 3 ? most : Math.max(most, value)), 0)
    } finally {
      video.onerror = null
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
  }, { data: bytes.toString('base64'), seconds, mimeType })
}

/** Skip a WebKit whose in-page export has no picture to check, judged on the WebM the test will export. */
export async function skipIfDetachedVideoIsBlack(page: Page, browserName: string, webm: string): Promise<void> {
  test.skip(
    browserName === 'webkit' && (await brightestAt(page, readFileSync(webm), 0.5, 'video/webm')) < 60,
    'This engine paints a <video> outside the document black (WebKit’s Linux port does), so the in-page export draws no picture to check'
  )
}
