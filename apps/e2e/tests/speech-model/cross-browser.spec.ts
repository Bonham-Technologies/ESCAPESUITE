import { test, expect } from '@playwright/test'
import { importMediaAndAddToTimeline } from '../../utils/artist'
import { describeCspViolations, trackCspViolations } from '../../utils/cspViolations'
import { waitForAppReady } from '../../utils/ready'
import { JFK_PHRASE, captionText, speechWav, transcribeWithModel, useSpeechModel } from '../../utils/speechModel'

/**
 * ESCSUITE-607: "Transcribe to captions" with a speech model folder works in
 * Chromium, Firefox and WebKit, with the network off.
 *
 * Runs in each browser project of `playwright.speech-model.config.ts`, against
 * the hosted layout (`pnpm build:deploy` + `scripts/serve-dist.mjs`, port
 * 5190) with the hosted Content-Security-Policy. The page loads and its
 * offline cache is ready, then the context goes offline before the folder is
 * chosen: from there on the model, its WebAssembly runtime and the speech come
 * only from local files. The one request allowed is the app's own speech
 * worker script, which the offline cache answers (`scripts/offline.mjs`
 * precaches it). A Firefox or Safari user has no on-device recogniser, so this
 * is the only way they transcribe.
 *
 * Chromium's air-gapped run of the offline file (`file://`, offline from the
 * first request) is `tests/standalone/air-gapped.spec.ts`.
 */
test('with a speech model folder, Transcribe to captions makes captions with the network off', { tag: '@speech-model' }, async ({ page, context }) => {
  test.setTimeout(300_000)
  const csp = await trackCspViolations(context)
  await page.goto('http://localhost:5190/artist/?suppressRestore=1')
  await waitForAppReady(page, 'artist')
  // The offline cache holds the app, its workers included, once the service worker is active.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await importMediaAndAddToTimeline(page, { name: 'jfk.wav', mimeType: 'audio/wav', buffer: speechWav() })

  await context.setOffline(true)
  const requested: string[] = []
  context.on('request', (request) => requested.push(request.url()))

  await useSpeechModel(page)
  await transcribeWithModel(page)
  expect(await captionText(page)).toMatch(JFK_PHRASE)

  const appWorker = /^http:\/\/localhost:5190\/artist\/speechWorker-[\w-]+\.js$/
  expect(requested.filter((url) => !/^(data|blob):/.test(url) && !appWorker.test(url)), 'a request was made while offline').toEqual([])
  expect(csp.violations(), describeCspViolations(csp.violations())).toEqual([])
})
