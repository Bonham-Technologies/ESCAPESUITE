import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { runAxeCheck } from '../../utils/accessibility'
import { assertNetworkSilence, trackNetworkSilence } from '../../utils/networkSilence'
import { clipSpans, pixelsPerSecond, playheadSeconds, timelineClips } from '../../utils/timeline'
import { NO_LOCAL_FILE_PICKERS } from '../../utils/filePickers'

/**
 * ESCSUITE-515: "Record voice-over" — a microphone recording made while the
 * preview plays, placed on the timeline where the playhead stood.
 *
 * Chromium's fake microphone (`--use-fake-device-for-media-stream`, its
 * permission prompt answered by `--use-fake-ui-for-media-stream`) records a
 * real stream through a real `MediaRecorder`, and the recording is imported
 * as any audio file is. What it pins: the 3-2-1 countdown and the level
 * meter, recording from the playhead while the preview plays, the clip's
 * position and length on the timeline, one undo step, the recording
 * surviving a reload, no request off this origin, an axe audit of the
 * control idle and recording, and an embedded editor's visible reason.
 */

// Chromium only (the describe's skip says why). The fake microphone's flags
// and the `microphone` permission are given to Chromium alone: Firefox refuses
// that permission name when the context is made, before any skip could help.
// Chromium keeps the launch options its project already sets (the file-picker
// flag, and the nightly's audio environment), with the fake devices added.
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

/**
 * The most clips any session the autosave wrote after `since` holds
 * (`app/useSessionAutosave.ts` writes 2 s after the last edit), as
 * import-soak.spec.ts reads it.
 */
async function savedSessionClips(page: Page, since: number): Promise<number> {
  return page.evaluate(
    (since) =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open('video-editor-db')
        request.onerror = () => reject(new Error('open failed'))
        request.onsuccess = () => {
          const all = request.result.transaction('settings', 'readonly').objectStore('settings').getAll()
          all.onerror = () => reject(new Error('read failed'))
          all.onsuccess = () => {
            const sessions = all.result as Array<{ timestamp?: number; project?: { timeline?: { clips?: unknown[] } } }>
            const fresh = sessions.filter((session) => (session?.timestamp ?? 0) > since)
            resolve(Math.max(0, ...fresh.map((session) => session?.project?.timeline?.clips?.length ?? 0)))
            request.result.close()
          }
        }
      }),
    since
  )
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const { violations } = await runAxeCheck(page, { includeSelector: '[role="group"][aria-label="Voice-over"]' })
  expect(violations, JSON.stringify(violations, null, 2)).toEqual([])
}

test.describe('Record voice-over (ESCSUITE-515)', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    "Only Chromium has a fake microphone for a test, and only Chromium reads a frame's microphone policy before asking (document.featurePolicy)"
  )

  test('records at the playhead while the preview plays, places the clip there for its length, undoes in one step and survives a reload', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const tracker = await trackNetworkSilence(context, { origin: new URL(ARTIST_URL).origin })
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, {
      name: 'tone.wav',
      mimeType: 'audio/wav',
      buffer: makeToneWav(TONE_SECONDS),
    })
    await expect(page.getByText(/^1 clip · 1 track$/)).toBeVisible()

    await test.step('the control is accessible before recording', async () => {
      await expect(voiceOver(page).getByRole('button', { name: 'Record voice-over' })).toBeEnabled()
      await expect(voiceOver(page).getByRole('checkbox', { name: 'Mute timeline while recording' })).toBeChecked()
      await expect(voiceOver(page).getByText(/wear headphones/i)).toBeVisible()
      await expectNoAxeViolations(page)
    })

    // Two steps of one second each put the playhead at 2 s.
    await page.locator('body').press('ArrowRight')
    await page.locator('body').press('ArrowRight')
    await expect.poll(() => playheadSeconds(page)).toBeCloseTo(START, 2)

    let recordedFor = 0
    await test.step('a 3-2-1 countdown with a live meter, then recording while the preview plays', async () => {
      await voiceOver(page).getByRole('button', { name: 'Record voice-over' }).click()
      await expect(voiceOver(page).getByRole('status')).toHaveText('Recording starts in 3')
      const meter = voiceOver(page).getByRole('meter', { name: 'Microphone level' })
      await expect(meter).toBeVisible()
      await expect(voiceOver(page).getByRole('status')).toHaveText('Recording starts in 2', { timeout: 2_000 })
      // Nothing plays during the countdown.
      expect(await playheadSeconds(page)).toBeCloseTo(START, 2)

      await expect(voiceOver(page).getByRole('status')).toHaveText(/^Recording voice-over /, { timeout: 5_000 })
      const startedAt = Date.now()
      // The fake microphone beeps: the meter moves.
      await expect
        .poll(() => meter.evaluate((el) => (el as HTMLMeterElement).value), { timeout: 5_000 })
        .toBeGreaterThan(0)
      await expectNoAxeViolations(page)
      await page.waitForTimeout(Math.max(0, 2_500 - (Date.now() - startedAt)))
      // The preview has been playing from the playhead.
      expect(await playheadSeconds(page)).toBeGreaterThan(START + 1)
      await voiceOver(page).getByRole('button', { name: 'Stop voice-over' }).click()
      recordedFor = (Date.now() - startedAt) / 1000
    })

    await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible({ timeout: 30_000 })
    await expect(voiceOver(page).getByRole('button', { name: 'Record voice-over' })).toBeEnabled()

    await test.step('the clip starts where the playhead stood and lasts as long as the recording', async () => {
      const [stored] = await storedVoiceOvers(page)
      expect(stored.name).toBe('Voice-over 1.webm')
      expect(stored.mediaType).toBe('audio')
      expect(stored.duration).toBeGreaterThan(recordedFor - 0.6)
      expect(stored.duration).toBeLessThan(recordedFor + 0.6)

      const tone = timelineClips(page).filter({ hasText: 'tone.wav' })
      const pxPerSec = await pixelsPerSecond(tone, TONE_SECONDS)
      const spans = await clipSpans(page, pxPerSec)
      expect(spans).toHaveLength(2)
      const recorded = spans.find((span) => span.start > 1)!
      expect(recorded.start).toBeCloseTo(START, 1)
      expect(recorded.end - recorded.start).toBeCloseTo(stored.duration, 1)
      await expect(page.getByTitle('Voice-over 1.webm', { exact: true })).toBeVisible()
    })

    let redoneAt = 0
    await test.step('one undo takes the clip off; redo puts it back', async () => {
      await page.locator('body').press('ControlOrMeta+z')
      await expect(page.getByText(/^1 clip · 1 track$/)).toBeVisible()
      redoneAt = await page.evaluate(() => Date.now())
      await page.locator('body').press('ControlOrMeta+Shift+z')
      await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible()
    })

    await test.step('the recording survives a reload', async () => {
      await expect
        .poll(() => savedSessionClips(page, redoneAt), { message: 'the autosave never wrote the voice-over', timeout: 15_000 })
        .toBe(2)
      await page.reload()
      await waitForAppReady(page, 'artist')
      const prompt = page.getByRole('dialog', { name: 'Resume Previous Session?' })
      await expect(prompt).toBeVisible({ timeout: 15_000 })
      await prompt.getByRole('button', { name: 'Restore Session' }).click()
      await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTitle('Voice-over 1.webm', { exact: true })).toBeVisible()
    })

    assertNetworkSilence(tracker)
  })

  test('asks before the tab is reloaded while recording and saving, and not while counting down (ESCSUITE-634)', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, {
      name: 'tone.wav',
      mimeType: 'audio/wav',
      buffer: makeToneWav(TONE_SECONDS),
    })
    await expect(page.getByText(/^1 clip · 1 track$/)).toBeVisible()

    // Each prompt is recorded and dismissed (the reload is called off).
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type())
      void dialog.dismiss()
    })
    /** Try to reload; a dismissed prompt calls the reload off. */
    const tryReload = () => page.reload().catch(() => {})
    const status = voiceOver(page).getByRole('status')

    // Chromium shows a beforeunload prompt only after a user gesture on the
    // page, so everything here is driven by real clicks.
    await test.step('no prompt during the countdown', async () => {
      await voiceOver(page).getByRole('button', { name: 'Record voice-over' }).click()
      await expect(status).toHaveText('Recording starts in 3')
      await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        ;(window as unknown as { __askedInCountdown: boolean }).__askedInCountdown = event.defaultPrevented
      })
      expect(await page.evaluate(() => (window as unknown as { __askedInCountdown: boolean }).__askedInCountdown)).toBe(false)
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

  test('an editor embedded by a page that does not allow the microphone says so and does not ask', async ({ page }) => {
    // A host page that frames the editor and withholds the microphone from it
    // (served from the editor's own origin, as host-embedding.spec.ts does).
    const host = `${ARTIST_URL}/__voice-over-host`
    await page.route(host, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><title>host</title><style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style><iframe allow="microphone 'none'" src="/?suppressRestore=1"></iframe>`,
      })
    )
    await page.setViewportSize({ width: 1400, height: 900 })
    await page.goto(host)
    const frame = page.frameLocator('iframe')
    const group = frame.getByRole('group', { name: 'Voice-over' })
    await expect(group.getByRole('button', { name: 'Record voice-over' })).toBeDisabled({ timeout: 30_000 })
    await expect(group.getByRole('alert')).toHaveText(
      'The page this editor is embedded in does not let it use the microphone. Open ESCAPEARTIST in its own tab to record a voice-over.'
    )
  })
})
