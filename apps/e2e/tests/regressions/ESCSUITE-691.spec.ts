import { expect, test } from '@playwright/test'
import { mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

interface PendingCaptures {
  __layerMediaDevices: (overrides: Partial<MediaDevices>) => void
  inputs: MediaStreamTrack[]
  prompts: (() => void)[]
}

test('Escape releases the screen and camera while the microphone prompt is pending', async ({ page }) => {
  await mockSyntheticMedia(page)
  await page.addInitScript(() => {
    const capture = window as unknown as PendingCaptures
    const media = navigator.mediaDevices
    capture.inputs = []
    capture.prompts = []
    capture.__layerMediaDevices({
      async getDisplayMedia(options) {
        const stream = await media.getDisplayMedia(options)
        capture.inputs.push(...stream.getTracks())
        return stream
      },
      async getUserMedia(options) {
        if (options?.audio) await new Promise<void>(resolve => capture.prompts.push(resolve))
        const stream = await media.getUserMedia(options)
        capture.inputs.push(...stream.getTracks())
        return stream
      },
    })
  })
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')
  const start = page.getByRole('button', { name: 'Start recording' })
  await page.getByRole('button', { name: 'Webcam', exact: true }).click()
  const states = () => page.evaluate(() =>
    (window as unknown as PendingCaptures).inputs.map(track => track.readyState)
  )

  await start.click()
  await page.waitForFunction(() => (window as unknown as PendingCaptures).prompts.length === 1)
  expect(await states()).toEqual(['live', 'live'])
  await page.keyboard.press('Escape')
  await expect(start).toBeEnabled()
  expect(await states()).toEqual(['ended', 'ended'])

  // Keep the second capture open as the first microphone arrives late.
  await start.click()
  await page.waitForFunction(() => (window as unknown as PendingCaptures).prompts.length === 2)
  await page.evaluate(() => (window as unknown as PendingCaptures).prompts[0]())
  await expect.poll(states).toEqual(['ended', 'ended', 'live', 'live', 'ended'])
  await page.keyboard.press('Escape')
  await expect(start).toBeEnabled()
  expect(await states()).toEqual(['ended', 'ended', 'ended', 'ended', 'ended'])
})
