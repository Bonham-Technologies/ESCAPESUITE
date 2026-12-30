import { readFileSync } from 'node:fs'
import { expect, test, type Download, type Page } from '@playwright/test'
import {
  ARTIST_URL,
  exportButtonName,
  importMediaAndAddToTimeline,
  openExportAdvancedOptions,
  openExportDialog,
} from '../../utils/artist'
import { AV_FIXTURE_WEBM } from '../../utils/mediaHealth'
import { analyseAudio, levelBetween } from '../../utils/timeline'
import { waitForAppReady } from '../../utils/ready'
import { replaceWithSound } from '../../utils/replaceMedia'
import { canConvertToMp4 } from '../../utils/webcodecs'

// A movie whose picture codec the browser cannot decode still loads for its
// sound. The MP4 export used to draw that element, write black for every
// frame of it and say "Export complete!".

async function startExport(page: Page) {
  const downloads: Download[] = []
  page.on('download', file => downloads.push(file))
  await openExportDialog(page)
  await openExportAdvancedOptions(page)
  const dialog = page.getByRole('dialog', { name: 'Export Video' })
  await dialog.getByRole('radio', { name: /^MP4/ }).check()
  await dialog.getByRole('button', { name: exportButtonName('mp4') }).last().click()
  return { dialog, downloads }
}

/** The brightest channel value in the exported picture `seconds` in: near 0 for a black frame. */
async function brightestAt(page: Page, bytes: Buffer, seconds: number): Promise<number> {
  return page.evaluate(async ({ data, seconds }) => {
    const video = document.createElement('video')
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'video/mp4' }))
    try {
      video.muted = true
      await new Promise<void>((resolve, reject) => {
        video.onseeked = () => resolve()
        video.onerror = () => reject(new Error('The exported MP4 does not play'))
        video.onloadeddata = () => { video.currentTime = seconds }
        video.preload = 'auto'
        video.src = url
      })
      const canvas = document.createElement('canvas')
      canvas.width = 64
      canvas.height = 36
      const context = canvas.getContext('2d')!
      context.drawImage(video, 0, 0, 64, 36)
      const { data: pixels } = context.getImageData(0, 0, 64, 36)
      return pixels.reduce((most, value, i) => (i % 4 === 3 ? most : Math.max(most, value)), 0)
    } finally {
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
  }, { data: bytes.toString('base64'), seconds })
}

test.beforeEach(async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  test.skip(!(await canConvertToMp4(page)), 'This browser cannot encode MP4')
})

test('ESCSUITE-719: mp4 refuses a video with an unsupported picture by name and saves nothing', async ({ page, browserName }) => {
  const name = await replaceWithSound(page, false, browserName)
  const { dialog, downloads } = await startExport(page)

  await expect(dialog.getByText('Could not read ' + name).first()).toBeVisible({ timeout: 15_000 })
  await expect(dialog.getByText('Export complete!')).toHaveCount(0)
  expect(downloads).toEqual([])
})

test('ESCSUITE-719: mp4 still exports a microphone take labelled as video', async ({ page, browserName }) => {
  await replaceWithSound(page, true, browserName)
  const { downloads } = await startExport(page)

  await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(1)
  const bytes = readFileSync(await downloads[0].path())
  expect(bytes.subarray(0, 12).toString('latin1')).toContain('ftyp')
  // Linux Chromium has no AAC encoder, and says the file is silent instead.
  const aac = await page.evaluate(async () => (await AudioEncoder.isConfigSupported({
    codec: 'mp4a.40.2', sampleRate: 48_000, numberOfChannels: 2, bitrate: 192_000,
  })).supported)
  if (aac) expect(levelBetween(await analyseAudio(page, bytes), 0.1, 0.8)).toBeGreaterThan(0.01)
})

test('ESCSUITE-719: mp4 exports the picture of a video the browser can decode', async ({ page }) => {
  await importMediaAndAddToTimeline(page, { name: 'interview.webm', mimeType: 'video/webm', buffer: readFileSync(AV_FIXTURE_WEBM) })
  const { downloads } = await startExport(page)

  await expect.poll(() => downloads.length, { timeout: 60_000 }).toBe(1)
  expect(await brightestAt(page, readFileSync(await downloads[0].path()), 0.5)).toBeGreaterThan(60)
})
