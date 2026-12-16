import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, expect, type Download, type Page } from '@playwright/test'
import { ARTIST_URL, exportButtonName, makeToneWav, openExportDialog } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * Silence In–Out range (ESCSUITE-612): someone read a password aloud. With
 * the in and out points around it, one click silences every track there and
 * takes the captions said there out, as one undo step.
 *
 * The project is a 4 s, 48 kHz tone on one track and four captions, with the
 * in and out points at 1 s and 2 s: one caption before the range, one inside
 * it (the secret), one across the out point, one after. After the click, the
 * caption inside is gone and the one across the edge is kept and selected;
 * undo puts everything back, redo silences again. The WebM export, with the
 * Player page, is then decoded in the page: across the range its sound is
 * digital silence (every sample 0, bar the codec's own few milliseconds at
 * each edge), the tone is there either side, and the page's transcript has
 * no secret in it.
 */

const SECONDS = 4
const RANGE = { start: 1, end: 2 }
/**
 * How far into the range from each edge the silence is checked from: room
 * for the codec at the step from tone to silence (Opus overlaps its 20 ms
 * frames by a few milliseconds) and for a 10 ms window of the reading.
 */
const EDGE = 0.03
/**
 * The Opus decoder does not stop dead where its input does: after the step
 * from tone to silence its output dies away over a few hundred milliseconds
 * (measured in headless Chromium, 2026-12-15: -46 dBFS 30 ms in, -100 dBFS by
 * 400 ms, then 1e-34). That tail is the decoder's own ringing of the sound
 * before the in point, not sound from inside the range, whose mix is exactly
 * zero (`audioMixer.silenceRange.test.ts`). So the file is held to -40 dBFS
 * from `EDGE` in, and to eight steps of 16-bit audio (2^-12, about -72 dBFS),
 * digital silence for any listener, from `SETTLE` in to the out point.
 * WebKit's decoder hands back 16-bit samples, so its settled tail reads a few
 * steps (3/32768 on CI, 2026-12-15) where Chromium's reads under -100 dBFS;
 * the unsilenced tone is about 0.35, so a missing silence still fails.
 */
const SETTLE = 0.4
const NEAR_EDGE_PEAK = 0.01
const SILENT_PEAK = 2 ** -12
const SECRET = 'my password is hunter2'

const textClip = (id: string, start: number, end: number, text: string) => ({
  id,
  sourceVideoId: '',
  name: text,
  startTime: 0,
  endTime: end - start,
  duration: end - start,
  trackId: 'captions',
  timelinePosition: start,
  blendMode: 'normal',
  transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
  effects: { blur: 0 },
  transition: { type: 'none', duration: 0.5 },
  overlayType: 'text',
  textData: {
    text,
    x: 0.5,
    y: 0.88,
    fontFamily: 'Arial',
    fontSize: 16,
    fontWeight: 'normal',
    fontStyle: 'normal',
    color: '#ffffff',
    backgroundColor: '#000000b3',
    textAlign: 'center',
    rotation: 0,
    scale: 1,
  },
})

const track = (id: string, name: string, index: number, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  index,
  visible: true,
  locked: false,
  muted: false,
  volume: 1,
  height: 60,
  ...extra,
})

function projectFile(): Buffer {
  return Buffer.from(
    JSON.stringify({
      version: 1,
      project: {
        id: 'silence-range',
        name: 'Talk',
        created: 1700000000000,
        modified: 1700000000000,
        resolution: { width: 320, height: 180 },
        timeline: {
          tracks: [track('audio', 'Track 1', 0), track('captions', 'Captions', 1, { kind: 'captions', language: 'en' })],
          clips: [
            {
              ...textClip('tone', 0, SECONDS, 'tone.wav'),
              sourceVideoId: 'tone',
              trackId: 'audio',
              overlayType: undefined,
              textData: undefined,
            },
            textClip('c1', 0.2, 0.9, 'Welcome'),
            textClip('c2', 1.1, 1.8, SECRET),
            textClip('c3', 1.8, 2.4, 'and the rest'),
            textClip('c4', 3, 3.8, 'Goodbye'),
          ],
          textOverlays: [],
          shapeOverlays: [],
          duration: SECONDS,
        },
      },
      editor: { inPoint: RANGE.start, outPoint: RANGE.end, markers: [] },
      videos: [{ id: 'tone', name: 'tone.wav', mimeType: 'audio/wav', data: makeToneWav(SECONDS, 48_000).toString('base64') }],
    })
  )
}

const clipCount = (page: Page, clips: number) => page.getByText(`${clips} clips · 2 tracks`)

/** Export WebM with "Player page" on and return the two downloads' bytes. */
async function exportWithPlayerPage(page: Page): Promise<{ webm: Buffer; html: string }> {
  await openExportDialog(page)
  await page.getByRole('checkbox', { name: 'Player page' }).check()
  const downloads: Download[] = []
  page.on('download', (download) => downloads.push(download))
  await page.getByRole('button', { name: exportButtonName('webm') }).first().click()
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(2)
  const folder = await mkdtemp(path.join(tmpdir(), 'silence-range-'))
  for (const download of downloads) await download.saveAs(path.join(folder, download.suggestedFilename()))
  return {
    webm: await readFile(path.join(folder, 'Talk.webm')),
    html: await readFile(path.join(folder, 'Talk.html'), 'utf8'),
  }
}

/** The loudest sample of each channel between two times, and the RMS level either side of the range. */
async function readSound(page: Page, bytes: Buffer) {
  return page.evaluate(
    async ({ base64, range, edge, settle }) => {
      const binary = atob(base64)
      const data = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i)
      const buffer = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(data.buffer)
      const rate = buffer.sampleRate
      const peak = (channel: Float32Array, from: number, to: number) => {
        let max = 0
        for (let i = Math.floor(from * rate); i < Math.floor(to * rate); i++) max = Math.max(max, Math.abs(channel[i]))
        return max
      }
      const rms = (channel: Float32Array, from: number, to: number) => {
        let sum = 0
        const a = Math.floor(from * rate)
        const b = Math.floor(to * rate)
        for (let i = a; i < b; i++) sum += channel[i] * channel[i]
        return Math.sqrt(sum / (b - a))
      }
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
      return {
        duration: buffer.duration,
        insidePeak: Math.max(...channels.map((ch) => peak(ch, range.start + edge, range.end - edge))),
        settledPeak: Math.max(...channels.map((ch) => peak(ch, range.start + settle, range.end - edge))),
        before: Math.min(...channels.map((ch) => rms(ch, 0.2, range.start - edge))),
        after: Math.min(...channels.map((ch) => rms(ch, range.end + edge, range.end + 1))),
      }
    },
    { base64: bytes.toString('base64'), range: RANGE, edge: EDGE, settle: SETTLE }
  )
}

test.describe('ESCSUITE-612: Silence In–Out range', () => {
  test.beforeEach(async ({ page }) => {
    // Vercel Analytics' dev script is a third-party host: never reached from a test.
    await page.route('https://va.vercel-scripts.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
    )
  })

  test('silences every track in the range in one undo step, and the export and its transcript agree', async ({ page }) => {
    test.setTimeout(180_000)
    await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
    await waitForAppReady(page, 'artist')
    await page.locator('input[type="file"]').setInputFiles({ name: 'talk.veditor', mimeType: 'application/json', buffer: projectFile() })
    await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Talk', { timeout: 30_000 })
    await expect(clipCount(page, 5)).toBeVisible({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Silence In–Out range' }).click()
    await expect(page.getByRole('status')).toContainText(
      "Silenced 00:01.000–00:02.000. Removed 1 caption. 1 caption crosses the range's edge and still holds its words"
    )
    // The tone is now three clips, the middle one silent; one caption less.
    await expect(clipCount(page, 6)).toBeVisible()
    await expect(page.getByText('tone.wav (silenced)')).toBeVisible()
    await expect(page.getByText(SECRET)).toHaveCount(0)

    // One undo step, and redo silences again.
    await page.getByRole('button', { name: /^Undo/ }).click()
    await expect(clipCount(page, 5)).toBeVisible()
    await page.getByRole('button', { name: /^Redo/ }).click()
    await expect(clipCount(page, 6)).toBeVisible()

    // Export the whole timeline, not the section.
    await page.getByTitle('Clear in/out points').click()
    const { webm, html } = await exportWithPlayerPage(page)

    const sound = await readSound(page, webm)
    test.info().annotations.push({ type: 'sound', description: JSON.stringify(sound) })
    expect(sound.duration).toBeGreaterThan(SECONDS - 0.1)
    // The 440 Hz tone at about half scale reads about 0.35 RMS either side.
    expect(sound.before, 'the tone before the range').toBeGreaterThan(0.1)
    expect(sound.after, 'the tone after the range').toBeGreaterThan(0.1)
    expect(sound.insidePeak, 'every sample across the range, the codec\'s edges aside').toBeLessThan(NEAR_EDGE_PEAK)
    expect(sound.settledPeak, 'every sample once the decoder has settled').toBeLessThan(SILENT_PEAK)

    expect(html).not.toContain('hunter2')
    expect(html).toContain('Welcome')
    expect(html).toContain('and the rest')
    expect(html).toContain('Goodbye')
  })
})
