import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, type Page } from '@playwright/test'
import { timelineClips } from './timeline'

/**
 * ESCSUITE-607: the speech model folder and the speech the `@speech-model`
 * suite transcribes (`playwright.speech-model.config.ts`).
 *
 * `scripts/speech-model-fixture.mjs` assembles both under `.speech-model/`
 * (never committed) before the suite runs, each file checked against its
 * documented SHA-256; the config's global setup refuses to start without them.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url))
export const SPEECH_MODEL_FIXTURE_DIR = path.resolve(HERE, '../.speech-model')
/** The folder a user would pick: the six documented files, flat. */
export const SPEECH_MODEL_DIR = path.join(SPEECH_MODEL_FIXTURE_DIR, 'whisper-base')
const JFK_WAV = path.join(SPEECH_MODEL_FIXTURE_DIR, 'audio', 'jfk.wav')

/** What the JFK clip says; the suite looks for this much of it in the captions. */
export const JFK_PHRASE = /ask not what your country can do for you/i

const SAMPLE_RATE = 16_000

/** The JFK clip as mono samples at 16 kHz (it ships as 44.1 kHz 16-bit stereo). */
function jfkSamples(): Int16Array {
  const wav = readFileSync(JFK_WAV)
  const channels = wav.readUInt16LE(22)
  const rate = wav.readUInt32LE(24)
  let offset = 12
  while (wav.toString('ascii', offset, offset + 4) !== 'data') offset += 8 + wav.readUInt32LE(offset + 4)
  const frames = wav.readUInt32LE(offset + 4) / (2 * channels)
  const data = offset + 8
  const out = new Int16Array(Math.floor((frames * SAMPLE_RATE) / rate))
  for (let i = 0; i < out.length; i++) {
    // Linear interpolation between the two nearest source frames, channels averaged.
    const at = (i * rate) / SAMPLE_RATE
    const a = Math.floor(at)
    const b = Math.min(a + 1, frames - 1)
    const frame = (f: number) => {
      let sum = 0
      for (let c = 0; c < channels; c++) sum += wav.readInt16LE(data + (f * channels + c) * 2)
      return sum / channels
    }
    out[i] = Math.round(frame(a) + (frame(b) - frame(a)) * (at - a))
  }
  return out
}

/**
 * A mono 16 kHz WAV of the JFK clip, repeated with a second of silence after
 * each copy until it lasts `seconds` (once, at the clip's own length, by default).
 */
export function speechWav(seconds?: number): Buffer {
  const clip = jfkSamples()
  const gap = SAMPLE_RATE
  const total = seconds === undefined ? clip.length : Math.round(seconds * SAMPLE_RATE)
  const dataSize = total * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(SAMPLE_RATE, 24)
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  const period = clip.length + gap
  for (let i = 0; i < total; i++) {
    const at = i % period
    buffer.writeInt16LE(at < clip.length ? clip[at] : 0, 44 + i * 2)
  }
  return buffer
}

/**
 * Click "Speech model…" and give the folder chooser the fixture folder, the
 * way a user picks it in Firefox and Safari (and in Chromium without the File
 * System Access picker, as every config here launches it). Waits until the
 * model is checked and started.
 */
export async function chooseSpeechModelFolder(page: Page, folder = SPEECH_MODEL_DIR): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Speech model…' }).click()
  await (await chooser).setFiles(folder)
}

/** `chooseSpeechModelFolder`, then wait for the model to be ready. */
export async function useSpeechModel(page: Page, folder = SPEECH_MODEL_DIR): Promise<void> {
  await chooseSpeechModelFolder(page, folder)
  await expect(page.getByText('Whisper base is ready: Transcribe to captions now uses it, on this device.')).toBeVisible({
    timeout: 180_000,
  })
  await expect(page.getByRole('button', { name: 'Forget speech model' })).toBeVisible()
}

/** Every caption clip's text on the timeline, joined, with whitespace collapsed. */
export async function captionText(page: Page): Promise<string> {
  const texts = await timelineClips(page).evaluateAll((els) => els.map((el) => el.textContent ?? ''))
  return texts.join(' ').replace(/\s+/g, ' ')
}

/**
 * Press "Transcribe to captions" with the model in use, wait for the cues, and
 * return the seconds it took.
 */
export async function transcribeWithModel(page: Page, { timeout = 180_000 } = {}): Promise<number> {
  const started = Date.now()
  await page.getByRole('button', { name: 'Transcribe to captions' }).click()
  await expect(page.getByText(/^Transcribed \d+ captions? onto the Captions track\./)).toBeVisible({ timeout })
  return (Date.now() - started) / 1000
}
