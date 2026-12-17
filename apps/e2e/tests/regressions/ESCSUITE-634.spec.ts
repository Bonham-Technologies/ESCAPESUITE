import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { NO_LOCAL_FILE_PICKERS } from '../../utils/filePickers'

/**
 * ESCSUITE-634: while a voice-over records, closing or reloading the tab asks
 * first (the browser's own leave prompt); it does not ask during the countdown
 * or once the take is saved. Before the fix a reload mid-recording lost the
 * take without a word.
 *
 * Chromium's fake microphone records a real stream, as in
 * escapeartist/voice-over.spec.ts (ESCSUITE-515), whose launch options this
 * file repeats. The `saving` phase is too short to catch here; the unit tests
 * in VoiceOverControl.test.tsx pin it.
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

const voiceOver = (page: Page) => page.getByRole('group', { name: 'Voice-over' })

test.describe('ESCSUITE-634: the browser asks before leaving mid voice-over', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium has a fake microphone for a test')

  test('asks before the tab is reloaded while recording, and not while counting down or once saved', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, {
      name: 'tone.wav',
      mimeType: 'audio/wav',
      buffer: makeToneWav(8),
    })
    await expect(page.getByText(/^1 clip · 1 track$/)).toBeVisible()

    // Each prompt is recorded and dismissed (the reload is called off).
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type())
      void dialog.dismiss()
    })
    /**
     * Try to reload. A dismissed prompt calls the reload off, and then
     * `page.reload()` never settles, so its wait is bounded.
     */
    const tryReload = () => page.reload({ timeout: 5_000 }).catch(() => {})
    const status = voiceOver(page).getByRole('status')

    // Chromium shows a beforeunload prompt only after a user gesture on the
    // page, so everything here is driven by real clicks.
    await test.step('no prompt during the countdown', async () => {
      await voiceOver(page).getByRole('button', { name: 'Record voice-over' }).click()
      await expect(status).toHaveText('Recording starts in 3')
      const asked = await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      })
      expect(asked).toBe(false)
      expect(dialogs).toEqual([])
    })

    await test.step('a prompt while recording', async () => {
      await expect(status).toHaveText(/^Recording voice-over /, { timeout: 5_000 })
      await tryReload()
      expect(dialogs).toEqual(['beforeunload'])
      // Still recording: the reload was called off.
      await expect(status).toHaveText(/^Recording voice-over /)
    })

    await test.step('no prompt once the take is saved', async () => {
      await voiceOver(page).getByRole('button', { name: 'Stop voice-over' }).click()
      await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible({ timeout: 30_000 })
      await expect(voiceOver(page).getByRole('button', { name: 'Record voice-over' })).toBeEnabled()
      const before = dialogs.length
      await tryReload()
      await waitForAppReady(page, 'artist')
      expect(dialogs).toHaveLength(before)
    })
  })
})
