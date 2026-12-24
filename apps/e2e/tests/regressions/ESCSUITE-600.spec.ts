import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { clipSpans, pixelsPerSecond, playheadSeconds, timelineClips } from '../../utils/timeline'
import { NO_LOCAL_FILE_PICKERS } from '../../utils/filePickers'

/**
 * ESCSUITE-600: pausing or seeking during a voice-over recording stops it and places the clip
 * exactly as Stop does; the preview stopping by itself at the end of the timeline does not.
 * Before the fix the recording ran on, out of step with the timeline.
 *
 * Chromium's fake microphone records a real stream, as in escapeartist/voice-over.spec.ts
 * (ESCSUITE-515), whose launch options and helpers this file repeats.
 */

test.use({
  launchOptions: [
    async ({ launchOptions, browserName }, use) => {
      await use(
        browserName === 'chromium'
          ? {
              ...launchOptions,
              args: [
                ...new Set([
                  ...(launchOptions.args ?? []),
                  NO_LOCAL_FILE_PICKERS,
                  '--use-fake-device-for-media-stream',
                  '--use-fake-ui-for-media-stream',
                ]),
              ],
            }
          : launchOptions
      )
    },
    { scope: 'worker' },
  ],
  permissions: async ({ permissions, browserName }, use) => {
    await use(browserName === 'chromium' ? [...(permissions ?? []), 'microphone'] : permissions)
  },
})

const TONE_SECONDS = 8
const START = 2

const voiceOver = (page: Page) => page.getByRole('group', { name: 'Voice-over' })

/** The stored metadata of every voice-over in this browser's library. */
async function storedVoiceOvers(page: Page): Promise<Array<{ name: string; duration: number; mediaType: string }>> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('video-editor-db')
        request.onerror = () => reject(new Error('open failed'))
        request.onsuccess = () => {
          const all = request.result.transaction('videos', 'readonly').objectStore('videos').getAll()
          all.onerror = () => reject(new Error('read failed'))
          all.onsuccess = () =>
            resolve(
              (all.result as Array<{ metadata: { name: string; duration: number; mediaType: string } }>)
                .map((record) => record.metadata)
                .filter((metadata) => metadata.name.startsWith('Voice-over'))
            )
        }
      })
  )
}

test.describe('ESCSUITE-600: a pause or seek mid voice-over stops the recording', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium has a fake microphone for a test')

  test('a pause or a seek mid-recording stops it and places the clip as Stop does; the end of the timeline does not', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, {
      name: 'tone.wav',
      mimeType: 'audio/wav',
      buffer: makeToneWav(TONE_SECONDS),
    })
    await expect(page.getByText(/^1 clip · 1 track$/)).toBeVisible()
    const tone = timelineClips(page).filter({ hasText: 'tone.wav' })
    const note = 'Pausing playback or moving the playhead stops the recording and keeps it.'

    /** Press Record and wait out the countdown; returns when recording started. */
    async function record(): Promise<number> {
      await voiceOver(page).getByRole('button', { name: 'Record voice-over' }).click()
      await expect(voiceOver(page).getByRole('status')).toHaveText(/^Recording voice-over /, { timeout: 6_000 })
      return Date.now()
    }

    await test.step('Space pauses the preview and stops the recording, which lands at the start position', async () => {
      await page.locator('body').press('Shift+ArrowRight')
      await page.locator('body').press('Shift+ArrowRight')
      await expect.poll(() => playheadSeconds(page)).toBeCloseTo(START, 2)
      const startedAt = await record()
      const stop = voiceOver(page).getByRole('button', { name: 'Stop voice-over' })
      await expect(voiceOver(page).getByText(note)).toBeVisible()
      await expect(stop).toHaveAccessibleDescription(note)
      await page.waitForTimeout(Math.max(0, 1_500 - (Date.now() - startedAt)))
      await page.locator('body').press('Space')
      const recordedFor = (Date.now() - startedAt) / 1000

      await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible({ timeout: 30_000 })
      await expect(voiceOver(page).getByRole('button', { name: 'Record voice-over' })).toBeEnabled()
      await expect(voiceOver(page).getByText(note)).toBeHidden()
      const stored = (await storedVoiceOvers(page)).find((v) => v.name === 'Voice-over 1.webm')!
      expect(stored.duration).toBeGreaterThan(recordedFor - 0.6)
      expect(stored.duration).toBeLessThan(recordedFor + 0.6)
      const recorded = (await clipSpans(page, await pixelsPerSecond(tone, TONE_SECONDS))).find((span) => span.start > 1)!
      expect(recorded.start).toBeCloseTo(START, 1)
      // The preview stayed paused.
      const pausedAt = await playheadSeconds(page)
      await page.waitForTimeout(500)
      expect(await playheadSeconds(page)).toBe(pausedAt)
    })

    await test.step('the end of the timeline does not stop the recording; a click on the ruler does', async () => {
      // Six seconds in: the 8 s timeline ends two seconds into the recording.
      const from = TONE_SECONDS - 2
      await page.locator('body').press('End')
      await page.locator('body').press('Shift+ArrowLeft')
      await page.locator('body').press('Shift+ArrowLeft')
      await expect.poll(() => playheadSeconds(page)).toBeCloseTo(from, 2)
      const startedAt = await record()
      await expect.poll(() => playheadSeconds(page), { timeout: 5_000 }).toBeCloseTo(TONE_SECONDS, 1)
      await page.waitForTimeout(1_000)
      await expect(voiceOver(page).getByRole('status')).toHaveText(/^Recording voice-over /)
      await expect(voiceOver(page).getByRole('button', { name: 'Stop voice-over' })).toBeVisible()

      const ruler = (await page.getByRole('group', { name: 'Timeline ruler' }).boundingBox())!
      await page.mouse.click(ruler.x + 4, ruler.y + ruler.height / 2)
      const recordedFor = (Date.now() - startedAt) / 1000
      expect(recordedFor).toBeGreaterThan(2.5)

      await expect(page.getByText(/^3 clips · \d tracks$/)).toBeVisible({ timeout: 30_000 })
      await expect(voiceOver(page).getByRole('button', { name: 'Record voice-over' })).toBeEnabled()
      const stored = (await storedVoiceOvers(page)).find((v) => v.name === 'Voice-over 2.webm')!
      expect(stored.duration).toBeGreaterThan(recordedFor - 0.6)
      expect(stored.duration).toBeLessThan(recordedFor + 0.6)
      const spans = await clipSpans(page, await pixelsPerSecond(tone, TONE_SECONDS))
      const recorded = spans.find((span) => span.start > from - 0.5)!
      expect(recorded.start).toBeCloseTo(from, 1)
      expect(await playheadSeconds(page)).toBeLessThan(1)
    })
  })
})
