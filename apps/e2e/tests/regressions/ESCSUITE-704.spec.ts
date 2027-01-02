import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { recordATake } from '../../utils/craft'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-704: a browser whose MediaRecorder writes only MP4 (Safari before
 * 18.4) recorded a take ESCAPECRAFT then treated as WebM: it went through the
 * WebM repair, its download was suggested as `.webm`, and its button said
 * "Download WebM".
 *
 * Chromium's own MediaRecorder writes real, playable MP4, so these cases record
 * one: WebCodecs is taken away, as it is in those browsers, and `video/webm` is
 * answered as unsupported. The second case leaves WebM supported and holds what
 * every other browser does.
 */

const CRAFT_URL = 'http://localhost:5174'
const REPAIR_FAILED = 'WebM metadata repair failed'

const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3])

async function openCraft(page: Page, { mp4Only }: { mp4Only: boolean }): Promise<string[]> {
  const warnings: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text())
  })
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  // Vercel Analytics' dev debug script: served empty, so a CDN hiccup is not a failure here.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }),
  )
  await page.addInitScript((noWebM: boolean) => {
    delete (window as { VideoEncoder?: unknown }).VideoEncoder
    if (!noWebM) return
    const supported = MediaRecorder.isTypeSupported.bind(MediaRecorder)
    MediaRecorder.isTypeSupported = (type) => !type.includes('webm') && supported(type)
  }, mp4Only)
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')
  return warnings
}

const downloadButton = (page: Page) => page.getByRole('button', { name: /^Download (?!.* as (MP4|M4A audio)$)/ })

async function download(page: Page): Promise<{ name: string; bytes: Buffer }> {
  const started = page.waitForEvent('download')
  await downloadButton(page).click()
  const file = await started
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }
}

/** What a player makes of the downloaded file under the type its extension gives: its length, and a seek into it. */
async function playback(page: Page, bytes: Buffer, type: string) {
  return page.evaluate(
    async ({ base64, type }) => {
      const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      const video = document.createElement('video')
      video.muted = true
      const event = (name: string) =>
        new Promise<void>((resolve, reject) => {
          video.addEventListener(name, () => resolve(), { once: true })
          video.addEventListener('error', () => reject(new Error(video.error?.message)), { once: true })
        })
      const loaded = event('loadeddata')
      video.src = URL.createObjectURL(new Blob([data], { type }))
      await loaded
      const seeked = event('seeked')
      video.currentTime = 1
      await seeked
      return { duration: video.duration, width: video.videoWidth, at: video.currentTime }
    },
    { base64: bytes.toString('base64'), type },
  )
}

/** The take plays in the library's own dialog. */
async function playsInTheLibrary(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Play / }).click()
  const video = page.getByRole('dialog').locator('video')
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2)
  expect(await video.evaluate((v: HTMLVideoElement) => v.error)).toBeNull()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
}

test.describe('ESCSUITE-704: a take is named and repaired as the container it was recorded in', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium records both containers, so it can play both browsers')

  test('an MP4-only browser saves, downloads and reopens an MP4', async ({ page }) => {
    test.setTimeout(90_000)
    const warnings = await openCraft(page, { mp4Only: true })
    await recordATake(page)

    await expect(downloadButton(page)).toHaveAttribute('title', 'Download MP4 as recorded')
    const file = await download(page)
    expect(file.name).toMatch(/^recording_[\d_-]+\.mp4$/)
    expect(file.bytes.subarray(4, 8).toString('latin1')).toBe('ftyp')
    const played = await playback(page, file.bytes, 'video/mp4')
    expect(played.duration).toBeGreaterThan(1)
    expect(played.width).toBeGreaterThan(0)
    expect(played.at).toBeCloseTo(1, 1)

    // Never sent through the WebM repair, so never told it may not be seekable.
    expect(warnings.filter((text) => text.includes(REPAIR_FAILED))).toEqual([])
    await expect(page.getByText(/may not be seekable/)).toHaveCount(0)

    await page.reload()
    await waitForAppReady(page, 'craft')
    await expect(downloadButton(page)).toHaveAttribute('title', 'Download MP4 as recorded')
    await playsInTheLibrary(page)
    const reopened = await download(page)
    expect(reopened.name).toBe(file.name)
    expect(reopened.bytes.equals(file.bytes)).toBe(true)
  })

  test('a browser that records WebM keeps its repaired WebM', async ({ page }) => {
    test.setTimeout(90_000)
    const warnings = await openCraft(page, { mp4Only: false })
    await recordATake(page)

    await expect(downloadButton(page)).toHaveAttribute('title', 'Download WebM')
    const file = await download(page)
    expect(file.name).toMatch(/^recording_[\d_-]+\.webm$/)
    expect(file.bytes.subarray(0, 4).equals(EBML)).toBe(true)
    // A finite length is the repair's: MediaRecorder's own WebM has none.
    const played = await playback(page, file.bytes, 'video/webm')
    expect(played.duration).toBeGreaterThan(1)
    expect(Number.isFinite(played.duration)).toBe(true)
    expect(warnings.filter((text) => text.includes(REPAIR_FAILED))).toEqual([])

    await page.reload()
    await waitForAppReady(page, 'craft')
    await playsInTheLibrary(page)
  })
})
