import { closeSync, mkdirSync, openSync, readFileSync, ftruncateSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { timelineClips } from '../../utils/timeline'
import { chooseSpeechModelFolder } from '../../utils/speechModel'

/**
 * ESCSUITE-621: a run that restarts the speech model's worker keeps its Stop
 * button while the new worker checks the folder again.
 *
 * Repro from the ticket: with a speech model in use, a Stop that outlasts the
 * 2 s grace terminates the worker; the next "Transcribe to captions" starts a
 * new one, which checks about 92 MB of files again. Before the fix the
 * control went back to its loading line then, with no button at all, so the
 * run could not be stopped until the first progress came. Now "Stop
 * transcribing" stays, and it ends the run at once with nothing added.
 *
 * The model is not run here: the folder holds the six documented files at
 * their documented sizes (sparse, so nothing is written), which is all the
 * page checks, and the speech worker is a stand-in that loads at once the
 * first time, never answers a Stop (one long encoder pass), and takes as long
 * as the test likes to check the folder the second time. The real worker's
 * own Stop is covered by the `@speech-model` suite and its unit tests.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MANIFEST = path.resolve(HERE, '../../../artist/src/core/speechModel/manifest.json')
const STOPPED = 'Transcription stopped. No captions were added.'

/** The six documented files, each its documented size and all zeros, in a folder of their own. */
function sizedModelFolder(dir: string): string {
  const { files } = JSON.parse(readFileSync(MANIFEST, 'utf8')) as { files: { name: string; bytes: number }[] }
  const folder = path.join(dir, 'whisper-base')
  mkdirSync(folder, { recursive: true })
  for (const file of files) {
    const fd = openSync(path.join(folder, file.name), 'w')
    ftruncateSync(fd, file.bytes)
    closeSync(fd)
  }
  return folder
}

declare global {
  interface Window {
    __speechWorkers: { started: number; terminated: number; sent: string[] }
    /** Lets the second worker finish checking the folder. */
    __finishCheck?: () => void
  }
}

/** Replace the speech worker with the stand-in described above. Other workers are untouched. */
async function installSpeechWorkerStandIn(page: Page) {
  await page.addInitScript(() => {
    window.__speechWorkers = { started: 0, terminated: 0, sent: [] }
    const files = [
      'config.json',
      'generation_config.json',
      'vocab.json',
      'encoder_model_quantized.onnx',
      'decoder_model_merged_quantized.onnx',
      'ort-wasm-simd-threaded.wasm',
    ]
    class SpeechWorkerStandIn {
      onmessage: ((event: { data: unknown }) => void) | null = null
      onerror: ((event: unknown) => void) | null = null
      readonly n = ++window.__speechWorkers.started
      private alive = true
      private emit(data: unknown) {
        setTimeout(() => {
          if (this.alive) this.onmessage?.({ data })
        }, 0)
      }
      private finishLoading() {
        this.emit({ type: 'load-progress', step: 'starting' })
        this.emit({ type: 'loaded', name: 'Whisper base' })
      }
      postMessage(message: { type: string }) {
        window.__speechWorkers.sent.push(`${this.n}:${message.type}`)
        if (message.type !== 'load') return // a transcription never finishes, and a cancel is never answered
        if (this.n === 1) {
          files.forEach((file, index) => this.emit({ type: 'load-progress', step: 'checking', file, index, count: files.length }))
          this.finishLoading()
        } else {
          // The restart: checking the first file, until the test lets it finish.
          this.emit({ type: 'load-progress', step: 'checking', file: files[0], index: 0, count: files.length })
          window.__finishCheck = () => this.finishLoading()
        }
      }
      terminate() {
        this.alive = false
        window.__speechWorkers.terminated++
      }
    }
    const RealWorker = window.Worker
    const Worker = function (this: unknown, url: string | URL, options?: WorkerOptions) {
      if (String(url).includes('speechWorker')) return new SpeechWorkerStandIn()
      return new RealWorker(url, options)
    } as unknown as typeof window.Worker
    Worker.prototype = RealWorker.prototype
    window.Worker = Worker
  })
}

test.describe('ESCSUITE-621: Stop while a restarted speech worker checks the folder again', () => {
  test.describe.configure({ timeout: 60_000 })

  test('the run keeps "Stop transcribing" during the check, and Stop ends it adding nothing', async ({ page }, testInfo) => {
    const folder = sizedModelFolder(testInfo.outputPath('model'))
    await installSpeechWorkerStandIn(page)
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, { name: 'speech.wav', mimeType: 'audio/wav', buffer: makeToneWav(4) })
    await expect(timelineClips(page)).toHaveCount(1)

    await chooseSpeechModelFolder(page, folder)
    await expect(page.getByText('Whisper base is ready: Transcribe to captions now uses it, on this device.')).toBeVisible()
    const transcribe = page.getByRole('button', { name: 'Transcribe to captions' })
    const stop = page.getByRole('button', { name: 'Stop transcribing' })

    // A first run whose Stop outlasts the grace: the worker is terminated.
    await transcribe.click()
    await expect(page.getByText('Transcribing with Whisper base on this device…')).toBeVisible({ timeout: 15_000 })
    await stop.click()
    await expect(page.getByText(STOPPED)).toBeVisible({ timeout: 10_000 })
    await expect.poll(() => page.evaluate(() => window.__speechWorkers.terminated)).toBe(1)
    await expect(transcribe).toBeEnabled()

    // The next run starts a new worker, which checks the folder again.
    await transcribe.click()
    await expect(page.getByText('Checking config.json (1 of 6)…')).toBeVisible({ timeout: 15_000 })
    expect(await page.evaluate(() => window.__speechWorkers.started)).toBe(2)
    await expect(stop).toBeVisible()
    await stop.click()

    // Ended at once, while the folder is still being checked.
    await expect(transcribe).toBeEnabled({ timeout: 2_000 })
    await expect(page.getByText('Checking config.json (1 of 6)…')).toHaveCount(0)

    // The check finishing after the run has ended leaves the control as it is.
    await page.evaluate(() => window.__finishCheck?.())
    await page.waitForTimeout(500)
    await expect(page.getByText(/Starting the speech model|Checking /)).toHaveCount(0)
    await expect(transcribe).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Forget speech model' })).toBeEnabled()
    await expect(timelineClips(page)).toHaveCount(1)
    await expect(page.getByText(/Transcribed \d+ captions? onto the Captions track/)).toHaveCount(0)
  })
})
