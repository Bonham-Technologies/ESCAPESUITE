import { test, expect } from '@playwright/test'
import { importMediaAndAddToTimeline } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { JFK_PHRASE, captionText, speechWav, transcribeWithModel, useSpeechModel } from '../../utils/speechModel'

/**
 * ESCSUITE-607: ten minutes of speech transcribe in less than ten minutes on
 * the CI runner (faster than real time), measured from pressing "Transcribe to
 * captions" to the cues on the timeline, with the model already started.
 *
 * The speech is the JFK clip repeated with a second of silence between copies
 * (`utils/speechModel.ts`). Its own project in `playwright.speech-model.config.ts`,
 * Chromium, hosted layout, one worker and no retries: a pass on a second try
 * would hide a slow first one. The measured time is attached to the result as
 * the `transcription-seconds` annotation and printed, for
 * `docs/reference/performance-benchmarks.md`.
 */
const FIXTURE_SECONDS = 600

test('ten minutes of speech transcribe in under ten minutes', { tag: '@speech-model' }, async ({ page }, testInfo) => {
  test.setTimeout(20 * 60_000)
  await page.goto('http://localhost:5190/artist/?suppressRestore=1')
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, { name: 'ten-minutes.wav', mimeType: 'audio/wav', buffer: speechWav(FIXTURE_SECONDS) })
  await useSpeechModel(page)

  const seconds = await transcribeWithModel(page, { timeout: 15 * 60_000 })
  testInfo.annotations.push({ type: 'transcription-seconds', description: seconds.toFixed(1) })
  console.log(`ESCSUITE-607: ${FIXTURE_SECONDS} s of speech transcribed in ${seconds.toFixed(1)} s (${(FIXTURE_SECONDS / seconds).toFixed(2)}x real time)`)

  expect(await captionText(page)).toMatch(JFK_PHRASE)
  expect(seconds, 'transcribing took longer than the speech lasts').toBeLessThan(FIXTURE_SECONDS)
})
