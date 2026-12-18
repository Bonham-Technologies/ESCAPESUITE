import { test, expect } from '@playwright/test'
import { mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-648: in Firefox a take sometimes never started. The countdown
 * stopped at "Recording starts in 1" and the whole tab froze, roughly 1 take in
 * 10 to 20 with the nightly's PulseAudio sink, with or without a microphone test
 * before it.
 *
 * The cause: at `start()` the WebCodecs recorder read
 * `AudioContext.getOutputTimestamp()` to stamp the video in audio-context time
 * (ESCSUITE-296). Firefox answers that by asking the audio backend for its
 * output latency synchronously on the main thread, and with a PulseAudio
 * output that call sometimes never returns: a heartbeat interval on the page
 * logged its last beat just before the call and none after it, for the 25 s
 * left of the test. Firefox now reads `currentTime` beside `performance.now()`
 * instead, the same line `getOutputTimestamp()` describes there.
 *
 * The hang itself is a race this test cannot call up at will, so it pins the
 * call that hangs: a Firefox take starts and stamps its video in audio-context
 * time without ever calling `getOutputTimestamp()`. Firefox needs a sound
 * server for any take to start (ESCSUITE-390): run it with the PulseAudio sink
 * in `docs/reference/testing.md`, as the nightly does.
 */

const CRAFT_URL = 'http://localhost:5174'

test.describe('ESCSUITE-648: a Firefox take does not call getOutputTimestamp()', () => {
  test.skip(({ browserName }) => browserName !== 'firefox', 'the hang is in Firefox\'s getOutputTimestamp()')

  test('starts, stamped in audio-context time, without asking getOutputTimestamp()', async ({ page }) => {
    const logs: string[] = []
    page.on('console', (message) => logs.push(message.text()))
    await mockSyntheticMedia(page)
    await page.addInitScript(() => {
      const w = window as unknown as { __outputTimestampCalls: number }
      w.__outputTimestampCalls = 0
      const native = AudioContext.prototype.getOutputTimestamp
      AudioContext.prototype.getOutputTimestamp = function (this: AudioContext) {
        w.__outputTimestampCalls++
        return native.call(this)
      }
    })

    await page.goto(`${CRAFT_URL}/`)
    await waitForAppReady(page, 'craft')
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })

    expect(logs).toContain('Video stamped in audio-context time')
    expect(await page.evaluate(() => (window as unknown as { __outputTimestampCalls: number }).__outputTimestampCalls)).toBe(0)

    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })
  })
})
