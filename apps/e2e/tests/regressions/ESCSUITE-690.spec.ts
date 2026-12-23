import { expect, test } from '@playwright/test'
import { mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

interface Capture {
  __layerMediaDevices: (overrides: Partial<MediaDevices>) => void
  display: MediaStreamTrack
  devices: MediaStreamTrack[]
  pendingMic: boolean
}

test('Stop sharing ends a picture-in-picture take and releases the devices', async ({ page, browserName }) => {
  // Linux WebKit has no MediaRecorder for composited takes. Exercise Stop
  // sharing while the microphone prompt is still open there.
  const duringSetup = browserName === 'webkit'
  await mockSyntheticMedia(page)
  await page.addInitScript(({ holdMic, firefox }) => {
    const capture = window as unknown as Capture
    const media = navigator.mediaDevices
    capture.devices = []
    capture.__layerMediaDevices({
      async getDisplayMedia(options) {
        const stream = await media.getDisplayMedia(options)
        capture.display = stream.getVideoTracks()[0]
        if (firefox) {
          // Firefox ignores script-dispatched events on capture tracks unless
          // addEventListener's fourth argument (wantsUntrusted) is true.
          // Opt in only on this synthetic display, keeping native dispatch.
          const display: EventTarget = capture.display
          const add = display.addEventListener
          display.addEventListener = (type, listener, options) =>
            Reflect.apply(add, display, [type, listener, options ?? false, true])
        }
        return stream
      },
      async getUserMedia(options) {
        if (holdMic && options?.audio) {
          capture.pendingMic = true
          return new Promise<MediaStream>(() => {})
        }
        const stream = await media.getUserMedia(options)
        capture.devices.push(...stream.getTracks())
        return stream
      },
    })
  }, { holdMic: duringSetup, firefox: browserName === 'firefox' })
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Webcam').click()
  await expect(button('Webcam')).toHaveAttribute('aria-pressed', 'true')
  await button('Start recording').click()
  if (duringSetup) {
    await page.waitForFunction(() => (window as unknown as Capture).pendingMic)
  } else {
    await expect(button('Pause recording')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1500) // Record real frames for the library.
    await button('Pause recording').click()
    await expect(button('Resume recording')).toBeVisible()
  }
  await page.evaluate(() => {
    // stop() alone never fires ended. Only end the source, leaving the canvas live.
    const { display } = window as unknown as Capture
    display.stop()
    display.dispatchEvent(new Event('ended'))
  })
  await expect(button('Start recording')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: /^Play / })).toHaveCount(duringSetup ? 0 : 1)
  expect(await page.evaluate(() => (window as unknown as Capture).devices.map(
    track => [track.kind, track.readyState],
  ))).toEqual(duringSetup ? [['video', 'ended']] : [['video', 'ended'], ['audio', 'ended']])
})
