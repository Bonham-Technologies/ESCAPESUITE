import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { ARTIST_URL, exportButtonName, openExportAdvancedOptions, openExportDialog } from '../../utils/artist'
import { exportWebmAtProjectResolution, readBarcodes } from '../../utils/frameBarcode'
import { waitForAppReady } from '../../utils/ready'

// Two playheads on the same 50 fps source. The lower one starts at source
// second 1 and plays at 2x. Seeking it back to its trim would show frame 50.
const source = readFileSync(new URL('../../fixtures/presented-frame/frame-barcode.webm', import.meta.url))
const tracks = ['lower', 'upper'].map((id, index) => ({
  id, name: id, index, visible: true, locked: false, muted: false, volume: 1, height: 60,
}))
const clips = tracks.map(({ id, index }) => ({
  id, name: id, sourceVideoId: 'barcode', trackId: id, timelinePosition: 0,
  startTime: index ? 0 : 1, endTime: index ? 1 : 3.4, speed: index ? 1 : 2, duration: index ? 1 : 1.2,
  blendMode: 'normal', effects: { blur: 0 },
  transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
  transition: { type: index ? 'fade' : 'none', duration: 0.75 },
}))

test('a cross-track fade keeps the lower clip moving at its own speed', async ({ page, browserName }) => {
  test.setTimeout(150_000)
  await page.goto(ARTIST_URL + '/?suppressRestore=1')
  await waitForAppReady(page, 'artist')
  const project = {
    id: 'fade', name: 'fade', created: 1700000000000, modified: 1700000000000,
    resolution: { width: 640, height: 360 },
    timeline: { tracks, clips, textOverlays: [], shapeOverlays: [], duration: 1.2 },
  }
  const videos = [{ id: 'barcode', name: 'barcode.webm', mimeType: 'video/webm', data: source.toString('base64') }]
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'fade.veditor', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 1, project, videos })),
  })
  await expect(page.getByText('Project loaded successfully')).toBeVisible({ timeout: 30_000 })
  await openExportDialog(page)
  await openExportAdvancedOptions(page)
  if (browserName === 'webkit') {
    // Linux WebKit lacks a WebM encoder and can paint a detached video
    // black. Check the actual playhead drawn by the GIF exporter there.
    await page.getByRole('radio', { name: /GIF/ }).check()
    await page.evaluate(() => {
      const times: number[] = []
      Object.assign(window, { __fadeTimes: times })
      const draw = CanvasRenderingContext2D.prototype.drawImage as (...args: unknown[]) => void
      CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
        if (args[0] instanceof HTMLVideoElement) times.push(args[0].currentTime)
        draw.apply(this, args)
      }
    })
    const download = page.waitForEvent('download', { timeout: 120_000 })
    await page.getByRole('button', { name: exportButtonName('gif') }).last().click()
    expect((await download).suggestedFilename()).toMatch(/\.gif$/)
    const times = await page.evaluate(() => (window as unknown as { __fadeTimes: number[] }).__fadeTimes)
    // Only the moving lower clip during the fade can draw these source times.
    expect(times.filter(t => t > 2.2 && t < 2.9).length).toBeGreaterThan(1)
    return
  }
  const bytes = await exportWebmAtProjectResolution(page)
  // During the last half of the fade the incoming stripes dominate the
  // binary reader. Sample the middle of each output frame, including 0.75 s,
  // and a control after the transition. The seek time is the frame start.
  const frames = [20, 22, 27, 33]
  const samples = await readBarcodes(page, bytes, frames.map(n => (n + 0.5) / 30))
  expect(samples).toEqual(frames.map(n => Math.floor((1 + 2 * n / 30) * 50)))
})
