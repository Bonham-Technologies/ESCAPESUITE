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
import { replaceBytes, replaceWithSound } from '../../utils/replaceMedia'

// WebKit on macOS can actually play this movie. In browsers where it
// cannot load, the MP2 soundtrack must not excuse an unreadable picture.
async function replaceWithProgramStream(page: Page) {
  const name = 'interview.webm'
  await importMediaAndAddToTimeline(page, { name, mimeType: 'video/webm', buffer: readFileSync(AV_FIXTURE_WEBM) })
  const bytes = readFileSync(new URL('../../fixtures/av/program.mpg', import.meta.url))
  await replaceBytes(page, 'video/mpeg', bytes)
  const playable = await page.evaluate(async data => {
    const video = document.createElement('video')
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'video/mpeg' }))
    try {
      return await new Promise<boolean>(resolve => {
        video.onloadeddata = () => resolve(video.videoWidth > 0 && video.videoHeight > 0)
        video.onerror = () => resolve(false)
        video.muted = true
        video.preload = 'auto'
        video.src = url
      })
    } finally {
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
  }, bytes.toString('base64'))
  return { name, playable }
}

async function replaceWithDamagedImage(page: Page) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.getContext('2d')!.fillRect(0, 0, 100, 100)
    return canvas.toDataURL().split(',')[1]
  })
  const name = 'insert.png'
  await importMediaAndAddToTimeline(page, { name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await replaceBytes(page, 'image/png', Buffer.from([137, 80, 78, 71]))
  return name
}

for (const format of ['webm', 'gif', 'png'] as const) {
  for (const kind of ['a damaged picture', 'a video with an unsupported picture', 'a microphone labelled as video', 'an MPEG program stream'] as const) {
    const microphone = kind === 'a microphone labelled as video'
    const mpeg = kind === 'an MPEG program stream'
    test(`ESCSUITE-695: ${format} ${mpeg ? 'checks the picture of' : microphone ? 'accepts' : 'refuses'} ${kind}`, async ({ page, browserName }) => {
      await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
      await waitForAppReady(page, 'artist')
      if (format === 'webm') {
        const supportsWebM = await page.evaluate(async () => {
          if (typeof VideoEncoder === 'undefined') return false
          for (const codec of ['vp09.00.10.08', 'vp8']) {
            const config = { codec, width: 1920, height: 1080, bitrate: 5_000_000, framerate: 30 }
            if ((await VideoEncoder.isConfigSupported(config)).supported) return true
          }
          return false
        })
        test.skip(!supportsWebM, 'This browser cannot encode WebM')
      }

      const { name, playable } = mpeg
        ? await replaceWithProgramStream(page)
        : {
            name: kind === 'a damaged picture'
              ? await replaceWithDamagedImage(page)
              : await replaceWithSound(page, microphone, browserName),
            playable: microphone,
          }
      const downloads: Download[] = []
      page.on('download', file => downloads.push(file))
      if (format === 'png') {
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
        await page.keyboard.press('Shift+E')
        if (!playable) await expect(page.getByText('Frame not saved: Could not read ' + name)).toBeVisible()
      } else {
        await openExportDialog(page)
        await openExportAdvancedOptions(page)
        const dialog = page.getByRole('dialog', { name: 'Export Video' })
        await dialog.getByRole('radio', { name: format === 'gif' ? /^GIF/ : /^WebM/ }).check()
        await dialog.getByRole('button', { name: exportButtonName(format) }).last().click()
        if (!playable) {
          await expect(dialog.getByText('Could not read ' + name).first()).toBeVisible({ timeout: 15_000 })
          await expect(dialog.getByText('Export complete!')).toHaveCount(0)
        }
      }
      if (playable) {
        await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(1)
        expect(downloads[0].suggestedFilename().endsWith('.' + format)).toBe(true)
        if (microphone && format === 'webm' && browserName === 'chromium') {
          const bytes = readFileSync(await downloads[0].path())
          expect(levelBetween(await analyseAudio(page, bytes), 0.1, 0.8)).toBeGreaterThan(0.01)
        }
      } else {
        expect(downloads).toEqual([])
      }
    })
  }
}
