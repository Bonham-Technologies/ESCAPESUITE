import { statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { BrowserContext, Page } from '@playwright/test'
import { test, expect } from './cspGuard'
import { exportButtonName, importMediaAndAddToTimeline, makeToneWav, openExportDialog } from '../../utils/artist'
import { getRecordCount } from '../../utils/indexeddb'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { installSpeechStub, stubRecord, transcribeButton } from '../../utils/speechStub'
import { installTranslatorStub, translateButton, translatorRecord } from '../../utils/translatorStub'
import { JFK_PHRASE, captionText, speechWav, transcribeWithModel, useSpeechModel } from '../../utils/speechModel'

/**
 * ESCSUITE-531: the offline files on a machine with no network at all
 * (docs/user/offline.md).
 *
 * Every test takes the browser context offline (`context.setOffline(true)`)
 * before it opens anything, then opens the two standalone files from disk
 * (`file://`), the way a copy carried onto an isolated network is opened.
 *
 * 1. The whole product: record in ESCAPECRAFT, hand the take across the way
 *    the offline files do (download its WebM, import it into ESCAPEARTIST),
 *    edit, export. Nothing leaves disk, and neither file offers Transcribe or
 *    Translate in a browser that has no on-device speech or translation.
 * 2. Transcribe and Translate in a browser that has the APIs but whose model is
 *    not installed, so it would have to download one: each asks first, then
 *    says the download failed, and adds nothing.
 * 3. Where the browser answers "unavailable", Transcribe hides itself and
 *    Translate says the pair is not available.
 *
 * Cases 2 and 3 use the stubs in `utils/speechStub.ts` and
 * `utils/translatorStub.ts` with `offline: true`: Playwright's Chromium has
 * neither API (see those files), so what is pinned is the app's half. Whether
 * a real Chrome can be given its models without a network is the browser's
 * business; docs/user/offline.md says what is and is not documented.
 *
 * 4. ESCSUITE-607 (`@speech-model`): with a speech model folder chosen,
 *    "Transcribe to captions" makes real captions from real speech, from disk,
 *    with the network off. This test needs the model folder
 *    (`scripts/speech-model-fixture.mjs`), so only
 *    `playwright.speech-model.config.ts` runs it; the standalone config skips
 *    it. The same check in Firefox and WebKit is
 *    `tests/speech-model/cross-browser.spec.ts`.
 *
 * Chromium only: the standalone config runs Chromium alone in CI, and
 * Playwright's WebKit cannot store a recorded Blob in IndexedDB (ESCSUITE-258).
 */

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CRAFT_FILE = pathToFileURL(path.resolve(HERE, '../../../craft/dist/index.html')).href
const ARTIST_FILE = pathToFileURL(path.resolve(HERE, '../../../artist/dist/index.html')).href
const EDITOR_UNREACHABLE = "Download this recording's WebM and import it into the offline ESCAPEARTIST file."

/** Every request the context makes that is not to disk or in memory. Offline, any such request fails; there should be none to fail. */
function trackOffDisk(context: BrowserContext): string[] {
  const offDisk: string[] = []
  context.on('request', (request) => {
    const url = request.url()
    if (!/^(file|data|blob):/.test(url)) offDisk.push(url)
  })
  return offDisk
}

/** A caption file in English, so Translate has something to translate. */
const SRT = ['1', '00:00:01,000 --> 00:00:03,000', 'Hello from the captions.', '', '2', '00:00:04,000 --> 00:00:06,000', 'Made on this device.', ''].join('\n')

/** ESCAPEARTIST from disk, with a sound on the timeline for Transcribe to hear. */
async function openArtistWithSound(page: Page): Promise<void> {
  await page.goto(`${ARTIST_FILE}?suppressRestore=1`)
  expect(page.url().startsWith('file://')).toBe(true)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, { name: 'speech.wav', mimeType: 'audio/wav', buffer: makeToneWav(8) })
}

/** Captions for Translate to translate. After Transcribe: with captions there, Transcribe first asks whether to replace them. */
async function importCaptions(page: Page): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles({ name: 'talk.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(SRT) })
  await expect(page.getByText('Imported 2 captions onto the Captions track.')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/^3 clips · 2 tracks$/)).toBeVisible()
}

test.describe('Air-gapped: the offline files with the network off', () => {
  test.beforeEach(async ({ context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Runs in Chromium: CI runs the standalone suite there, and WebKit cannot store a recorded Blob (ESCSUITE-258)')
    // Before any navigation: nothing in these tests ever sees a network.
    await context.setOffline(true)
  })

  test('records in ESCAPECRAFT, hands the take to ESCAPEARTIST, edits and exports, all from disk', async ({ page, context }, testInfo) => {
    test.setTimeout(240_000)
    const offDisk = trackOffDisk(context)

    // 1. Record.
    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await page.goto(CRAFT_FILE)
    expect(page.url().startsWith('file://')).toBe(true)
    await waitForAppReady(page, 'craft')
    expect(await page.evaluate(() => navigator.onLine), 'the browser reports itself offline').toBe(false)

    const screenSource = page.locator('[class*="sourceToggle"]').filter({ hasText: 'Screen' }).last()
    await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(2500)
    await page.getByRole('button', { name: 'Stop recording' }).click()

    // 2. Hand off. From disk the editor has no address, so "Open in Editor"
    // says how to get across instead: download the WebM, import it.
    const open = page.getByRole('button', { name: /^Open .+ in Editor$/ })
    await expect(open).toBeVisible({ timeout: 30_000 })
    await expect(open).toBeDisabled()
    await expect(open).toHaveAttribute('title', EDITOR_UNREACHABLE)
    const takeName = (await open.getAttribute('aria-label'))!.replace(/^Open (.+) in Editor$/, '$1')

    const [webm] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: `Download ${takeName}`, exact: true }).click(),
    ])
    expect(webm.suggestedFilename()).toMatch(/\.webm$/)
    const webmPath = testInfo.outputPath(webm.suggestedFilename())
    await webm.saveAs(webmPath)
    expect(statSync(webmPath).size).toBeGreaterThan(1000)

    // 3. Edit.
    const artist = await context.newPage()
    await artist.goto(`${ARTIST_FILE}?suppressRestore=1`)
    expect(artist.url().startsWith('file://')).toBe(true)
    await waitForAppReady(artist, 'artist')
    await expect(artist.getByRole('button', { name: 'Export video' })).toBeVisible()

    // The shared file:// origin: the editor file sees the recorder file's
    // storage, the take included (docs/STANDALONE-TEST-BATTERY.md's privacy note).
    expect(await getRecordCount(artist, 'video-editor-db', 'videos')).toBeGreaterThan(0)

    // A browser with no on-device speech or translation shows neither control
    // (Playwright's Chromium is one: no Translator, and the speech gate hides it).
    await expect(transcribeButton(artist)).toHaveCount(0)
    await expect(translateButton(artist)).toHaveCount(0)

    await importMediaAndAddToTimeline(artist, webmPath)
    await artist.getByRole('button', { name: 'Add Text' }).click()
    await expect(artist.getByText(/^2 clips ·/)).toBeVisible({ timeout: 15_000 })

    // 4. Export.
    await openExportDialog(artist)
    const exportFailed = artist.getByRole('alert').filter({ hasText: 'Export failed' })
    const downloadPromise = artist.waitForEvent('download', { timeout: 120_000 })
    const failurePromise = exportFailed.waitFor({ state: 'visible', timeout: 120_000 }).then(() => exportFailed.innerText())
    downloadPromise.catch(() => {})
    failurePromise.catch(() => {})
    await artist.getByRole('button', { name: exportButtonName('webm') }).click()
    const outcome = await Promise.race([
      downloadPromise.then((download) => ({ download, failure: null })),
      failurePromise.then((failure) => ({ download: null, failure })),
    ])
    expect(outcome.failure, 'the export failed instead of downloading').toBeNull()
    expect(outcome.download!.suggestedFilename()).toMatch(/\.webm$/)
    expect(statSync((await outcome.download!.path())!).size).toBeGreaterThan(1000)

    expect(offDisk, 'a request left disk while offline').toEqual([])
  })

  // From disk there is no HTTP cache, which is what the warning goes by (ESCSUITE-730).
  test('never warns that the browser deleted saved work', async ({ page }) => {
    for (const [app, file] of [['craft', CRAFT_FILE], ['artist', ARTIST_FILE]] as const) {
      await page.goto(file)
      await waitForAppReady(page, app)
      await page.evaluate(() => localStorage.clear())
      await page.reload()
      await waitForAppReady(page, app)
      // The app takes two seconds to be sure of a wipe.
      await page.waitForTimeout(2500)
      await expect(page.getByRole('region', { name: 'Saved work warning' })).toHaveCount(0)
    }
  })

  test('Transcribe and Translate ask first, then say the model could not be downloaded, and add nothing', async ({ page, context }) => {
    test.setTimeout(120_000)
    const offDisk = trackOffDisk(context)
    await installSpeechStub(page, { api: 'local', answer: 'downloadable', offline: true })
    await installTranslatorStub(page, { api: 'translator', answer: 'downloadable', detected: 'en', offline: true })
    await openArtistWithSound(page)

    // Transcribe: the notice names the pack; confirming it fails without a network.
    await transcribeButton(page).click()
    await expect(page.getByText(/Your browser will download a speech language pack for .+ once\. Your audio never leaves this device\./)).toBeVisible()
    await page.getByRole('button', { name: 'Download language pack' }).click()
    await expect(page.getByText('The speech language pack could not be installed.')).toBeVisible({ timeout: 15_000 })
    expect((await stubRecord(page)).install, 'the pack was asked for once, after the confirm').toHaveLength(1)
    expect((await stubRecord(page)).starts, 'nothing was recognised').toEqual([])
    await expect(page.getByText(/^1 clip · 1 track$/)).toBeVisible()
    // Still offered: once a pack is installed, it works.
    await expect(transcribeButton(page)).toBeVisible()

    await importCaptions(page)

    // Translate: the notice names the pair; confirming it fails without a network.
    await translateButton(page).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(
      page.getByText('Your browser will download a translation model for English to Spanish once. Your captions never leave this device.', { exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: 'Download translation model' }).click()
    await expect(page.getByText('The translation model could not be downloaded.')).toBeVisible({ timeout: 15_000 })
    const translator = await translatorRecord(page)
    expect(translator.created).toHaveLength(1)
    expect(translator.translated, 'nothing was translated').toEqual([])
    await expect(page.getByText(/^3 clips · 2 tracks$/)).toBeVisible()
    await expect(translateButton(page)).toBeVisible()

    expect(offDisk, 'a request left disk while offline').toEqual([])
  })

  test('where the browser has no model to offer, Transcribe hides itself and Translate says so', async ({ page, context }) => {
    test.setTimeout(90_000)
    const offDisk = trackOffDisk(context)
    await installSpeechStub(page, { api: 'local', answer: 'unavailable', offline: true })
    await installTranslatorStub(page, { api: 'translator', answer: 'unavailable', detected: 'en', offline: true })
    await openArtistWithSound(page)

    await transcribeButton(page).click()
    await expect(page.getByText('On-device speech recognition is not available in this browser.')).toBeVisible({ timeout: 15_000 })
    await expect(transcribeButton(page)).toHaveCount(0)
    expect((await stubRecord(page)).install, 'no download was asked for').toEqual([])

    await importCaptions(page)
    await translateButton(page).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByText('Translating English to Spanish is not available in this browser.')).toBeVisible({ timeout: 15_000 })
    expect((await translatorRecord(page)).created, 'no model was asked for').toEqual([])
    await expect(page.getByText(/^3 clips · 2 tracks$/)).toBeVisible()

    expect(offDisk, 'a request left disk while offline').toEqual([])
  })

  test('with a speech model folder, Transcribe to captions makes captions from disk with the network off (ESCSUITE-607)', { tag: '@speech-model' }, async ({ page, context }) => {
    test.setTimeout(300_000)
    const offDisk = trackOffDisk(context)
    await page.goto(`${ARTIST_FILE}?suppressRestore=1`)
    expect(page.url().startsWith('file://')).toBe(true)
    await waitForAppReady(page, 'artist')
    expect(await page.evaluate(() => navigator.onLine), 'the browser reports itself offline').toBe(false)
    await importMediaAndAddToTimeline(page, { name: 'jfk.wav', mimeType: 'audio/wav', buffer: speechWav() })

    await useSpeechModel(page)
    await transcribeWithModel(page)
    expect(await captionText(page)).toMatch(JFK_PHRASE)

    expect(offDisk, 'a request left disk while offline').toEqual([])
  })
})
