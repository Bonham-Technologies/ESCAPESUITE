import { test, expect } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { startAndWaitForRecording } from '../../utils/craft'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-701: the 3-2-1 countdown starts the recorder from a timer. When the
 * browser refused that start, nothing caught it: "1" stayed on screen for good,
 * the recorder was never disposed and the shared screen stayed live. Now the
 * take fails with a notice, everything it held is released, and the next one
 * records.
 *
 * The init script takes WebCodecs away, so the take uses MediaRecorder, and
 * makes the first MediaRecorder.start() throw as a browser does when it cannot
 * encode what it was given.
 */
test('a recorder that refuses to start after the countdown gives everything back', async ({ page, browserName }) => {
  test.skip(
    browserName === 'webkit',
    "Playwright's Linux WebKit has no MediaRecorder, and cannot store the second take's Blob in IndexedDB"
  )
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'VideoEncoder')
    const start = MediaRecorder.prototype.start
    MediaRecorder.prototype.start = function () {
      MediaRecorder.prototype.start = start
      document.body.dataset.refused = 'yes'
      throw new DOMException('Failed to start', 'NotSupportedError')
    }
  })
  await mockSyntheticMedia(page)
  // On top of the synthetic capture: remember each track and each AudioContext
  // the app holds, so the test can ask what is still live.
  await page.addInitScript(() => {
    const held = { tracks: [] as MediaStreamTrack[], contexts: [] as AudioContext[] }
    Object.assign(window, { __held: held })
    const media = navigator.mediaDevices
    const share = media.getDisplayMedia.bind(media)
    const open = media.getUserMedia.bind(media)
    // The fake microphone runs on an AudioContext of its own, which is not the app's.
    let faking = false
    window.AudioContext = class extends window.AudioContext {
      constructor(init?: AudioContextOptions) {
        super(init)
        if (!faking) held.contexts.push(this)
      }
    }
    const keep = async (request: () => Promise<MediaStream>) => {
      faking = true
      const pending = request()
      faking = false
      const stream = await pending
      held.tracks.push(...stream.getTracks())
      return stream
    }
    media.getDisplayMedia = (options) => keep(() => share(options))
    media.getUserMedia = (constraints) => keep(() => open(constraints))
  })
  await grantMediaPermissions(page)
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')

  const held = () =>
    page.evaluate(() => {
      const { tracks, contexts } = (
        window as unknown as { __held: { tracks: MediaStreamTrack[]; contexts: AudioContext[] } }
      ).__held
      return { tracks: tracks.map((t) => t.readyState), contexts: contexts.map((c) => c.state) }
    })

  const screenSource = page.locator('[class*="sourceToggle"]').filter({ hasText: 'Screen' }).last()
  await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Start recording' }).click()
  // Any number: each is up for one second, which a slow run's polling can miss.
  await expect(page.getByText(/Recording starts in/)).toBeAttached({ timeout: 15_000 })

  await expect(page.locator('body')).toHaveAttribute('data-refused', 'yes', { timeout: 15_000 })
  await expect(page.getByText('The recording could not be started.')).toBeVisible()
  await expect(page.getByText(/Recording starts in/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeEnabled()
  // The screen and the microphone, and the recorder's own audio graph. Closing
  // an AudioContext is asynchronous, so ask until it has happened.
  await expect.poll(held).toEqual({ tracks: ['ended', 'ended'], contexts: ['closed'] })

  // The next take records, and its notice has gone.
  await startAndWaitForRecording(page)
  await expect(page.getByText('The recording could not be started.')).toHaveCount(0)
  await page.waitForTimeout(1500) // the take's own length
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })
})
