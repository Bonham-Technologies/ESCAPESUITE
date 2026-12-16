import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, expect, type Browser, type Download, type Page } from '@playwright/test'
import { ARTIST_URL, exportButtonName, openExportDialog } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { assertNoA11yViolations } from '../../utils/accessibility'
import { describeCspViolations, trackCspViolations } from '../../utils/cspViolations'

/**
 * ESCSUITE-564: the export dialog's "Player page" option writes `<name>.html`
 * beside the exported video. Opened from a folder with no server, the page
 * plays the video with switchable captions (a language menu when there are two
 * tracks), the timeline's markers as chapters and a clickable transcript. It
 * carries its own no-network Content-Security-Policy, so opening it makes no
 * network request.
 *
 * The project is caption text clips on two caption tracks (English above its
 * Spanish translation) and two markers: nothing to decode, so the WebM export
 * is quick. The e2e Chromium has no file pickers (`utils/filePickers.ts`), so
 * the main cases take the download path, two downloads; the last case puts a
 * stand-in folder picker over the origin-private file system and covers the
 * Chromium path, both files written into one folder.
 */

const SECONDS = 5

const textClip = (id: string, trackId: string, start: number, end: number, text: string) => ({
  id,
  sourceVideoId: '',
  name: text,
  startTime: 0,
  endTime: end - start,
  duration: end - start,
  trackId,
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
    fontSize: 24,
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

/** "Talk": two caption tracks and two markers, or (`plain`) one title clip and nothing else. */
function projectFile(plain = false): Buffer {
  const timeline = plain
    ? { tracks: [track('t1', 'Track 1', 0)], clips: [textClip('title', 't1', 0, SECONDS, 'Title')] }
    : {
        tracks: [
          track('cap-en', 'Captions', 1, { kind: 'captions', language: 'en' }),
          track('cap-es', 'Captions (Spanish)', 0, { kind: 'captions', language: 'es' }),
        ],
        clips: [
          textClip('en1', 'cap-en', 0.5, 2.5, 'Hello there'),
          textClip('en2', 'cap-en', 3, 5, 'Second <line> & more'),
          textClip('es1', 'cap-es', 0.5, 2.5, 'Hola'),
          textClip('es2', 'cap-es', 3, 5, 'Segunda línea'),
        ],
      }
  return Buffer.from(
    JSON.stringify({
      version: 1,
      project: {
        id: 'player-page',
        name: 'Talk',
        created: 1700000000000,
        modified: 1700000000000,
        resolution: { width: 320, height: 180 },
        timeline: { ...timeline, textOverlays: [], shapeOverlays: [], duration: SECONDS },
      },
      editor: {
        inPoint: null,
        outPoint: null,
        markers: plain
          ? []
          : [
              { id: 'm1', time: 2, label: 'Setup', color: '#ffcc00' },
              { id: 'm2', time: 4, label: 'Wrap up', color: '#ffcc00' },
            ],
      },
      videos: [],
    })
  )
}

async function loadProject(page: Page, plain = false): Promise<void> {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'talk.veditor',
    mimeType: 'application/json',
    buffer: projectFile(plain),
  })
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Talk', { timeout: 30_000 })
}

/** Export WebM with "Player page" on, and save the two downloads into a new folder. */
async function exportWithPlayerPage(page: Page): Promise<string> {
  await openExportDialog(page)
  await page.getByRole('checkbox', { name: 'Player page' }).check()
  const downloads: Download[] = []
  page.on('download', (download) => downloads.push(download))
  await page.getByRole('button', { name: exportButtonName('webm') }).first().click()
  await expect.poll(() => downloads.length, { timeout: 90_000 }).toBe(2)
  expect(downloads.map((d) => d.suggestedFilename()).sort()).toEqual(['Talk.html', 'Talk.webm'])
  const folder = await mkdtemp(path.join(tmpdir(), 'player-page-'))
  for (const download of downloads) await download.saveAs(path.join(folder, download.suggestedFilename()))
  return folder
}

/**
 * Open `<folder>/Talk.html` from file:// in a context of its own, recording
 * every request and every CSP violation, and wait until its video plays.
 */
async function openPlayerPage(browser: Browser, folder: string) {
  const context = await browser.newContext()
  const csp = await trackCspViolations(context)
  const requests: Array<{ url: string; type: string }> = []
  context.on('request', (request) => requests.push({ url: request.url(), type: request.resourceType() }))
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(pathToFileURL(path.join(folder, 'Talk.html')).href)
  const video = page.locator('video')
  // It plays: metadata for the whole export, and the clock moves.
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
  expect(await video.evaluate((v: HTMLVideoElement) => v.duration)).toBeCloseTo(SECONDS, 0)
  await video.evaluate((v: HTMLVideoElement) => {
    v.muted = true
    return v.play()
  })
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.3)
  await video.evaluate((v: HTMLVideoElement) => v.pause())
  await expect(page.locator('#video-error')).toBeHidden()
  return {
    page,
    context,
    /**
     * Every request was the page or its video, from disk; nothing was refused.
     *
     * WebKit draws its own `<video controls>` icons from `blob:` images in the
     * controls' shadow tree and reports each load as a request. A `blob:` URL
     * reads the browser's memory, never the network (`classifyUrl`), and the
     * page's policy admits no `blob:` source, so a blob the page itself loaded
     * would also fail the CSP check below.
     */
    assertQuiet() {
      const offDisk = requests.filter(({ url, type }) => !url.startsWith('file:') && !(url.startsWith('blob:') && type === 'image'))
      expect(offDisk, 'network requests').toEqual([])
      expect(csp.violations(), describeCspViolations(csp.violations())).toEqual([])
      expect(errors).toEqual([])
    },
  }
}

const modes = (page: Page) =>
  page.locator('video').evaluate((v: HTMLVideoElement) => [...v.textTracks].map((t) => [t.label, t.language, t.mode]))
const currentTime = (page: Page) => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)

test.describe('ESCSUITE-564: an offline player page beside the exported video', () => {
  test.describe.configure({ timeout: 150_000 })

  test('plays from file:// with switchable captions, chapters and a transcript, and reaches no network', async ({ page, browser }) => {
    await loadProject(page)
    const folder = await exportWithPlayerPage(page)
    const player = await openPlayerPage(browser, folder)
    const p = player.page

    await expect(p).toHaveTitle('Talk')
    // Captions on, English first; the menu lists both languages. A track the
    // page is not showing is 'disabled', set by the page itself, so every
    // engine reports the same modes (Firefox and WebKit turn a 'hidden' one
    // into 'disabled' on their own).
    const toggle = p.getByRole('button', { name: 'Captions' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(await modes(p)).toEqual([
      ['English', 'en', 'showing'],
      ['Spanish', 'es', 'disabled'],
    ])
    // Cue text reaches the browser's caption renderer as text, not as WebVTT markup.
    expect(
      await p
        .locator('video')
        .evaluate((v: HTMLVideoElement) => [...v.textTracks[0].cues!].map((c) => (c as VTTCue).getCueAsHTML().textContent))
    ).toEqual(['Hello there', 'Second <line> & more'])
    const menu = p.getByRole('combobox', { name: 'Caption language' })
    await expect(menu.locator('option')).toHaveText(['English', 'Spanish'])

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect((await modes(p)).map(([, , mode]) => mode)).toEqual(['disabled', 'disabled'])
    await toggle.click()
    expect((await modes(p)).map(([, , mode]) => mode)).toEqual(['showing', 'disabled'])

    await menu.selectOption({ label: 'Spanish' })
    expect((await modes(p)).map(([, , mode]) => mode)).toEqual(['disabled', 'showing'])
    const transcript = p.getByRole('region', { name: 'Transcript' })
    await expect(transcript.getByRole('button')).toHaveText(['0:00 Hola', '0:03 Segunda línea'])

    // Chapters from the markers, an Intro first; each one seeks, from the keyboard too.
    const chapters = p.getByRole('navigation', { name: 'Chapters' })
    await expect(chapters.getByRole('button')).toHaveText(['0:00 Intro', '0:02 Setup', '0:04 Wrap up'])
    await chapters.getByRole('button', { name: '0:04 Wrap up' }).click()
    await expect.poll(() => currentTime(p)).toBeCloseTo(4, 1)
    await chapters.getByRole('button', { name: '0:02 Setup' }).focus()
    await p.keyboard.press('Enter')
    await expect.poll(() => currentTime(p)).toBeCloseTo(2, 1)

    // A transcript line seeks to its cue, which is then the current line.
    await transcript.getByRole('button', { name: /Segunda línea/ }).click()
    await expect.poll(() => currentTime(p)).toBeCloseTo(3, 1)
    await expect(transcript.getByRole('button', { name: /Segunda línea/ })).toHaveAttribute('aria-current', 'true')

    await assertNoA11yViolations(p)
    player.assertQuiet()
    await player.context.close()
  })

  test('with no captions and no markers, the page still plays and leaves those panels out', async ({ page, browser }) => {
    await loadProject(page, true)
    const folder = await exportWithPlayerPage(page)
    const player = await openPlayerPage(browser, folder)
    const p = player.page

    await expect(p.getByRole('button')).toHaveCount(0)
    await expect(p.getByRole('navigation', { name: 'Chapters' })).toHaveCount(0)
    await expect(p.getByRole('region', { name: 'Transcript' })).toHaveCount(0)
    expect(await modes(p)).toEqual([])

    await assertNoA11yViolations(p)
    player.assertQuiet()
    await player.context.close()
  })

  test('where the browser can pick a folder, both files are written into it', async ({ page, browser, browserName }) => {
    test.skip(browserName !== 'chromium', "showDirectoryPicker is Chromium's alone")
    // Stand-in pickers over the origin-private file system, as ESCSUITE-470's.
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>
      w.showSaveFilePicker = async () => {
        throw new DOMException('not used here', 'AbortError')
      }
      w.showDirectoryPicker = async () => navigator.storage.getDirectory()
    })
    await loadProject(page)
    await openExportDialog(page)
    await page.getByRole('checkbox', { name: 'Player page' }).check()
    let downloads = 0
    page.on('download', () => (downloads += 1))
    await page.getByRole('button', { name: 'Export WebM…, Medium, no size limit', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Export complete!' })).toContainText(
      'Export complete! Saved Talk.webm and Talk.html.',
      { timeout: 90_000 }
    )
    expect(downloads).toBe(0)

    const files = await page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory()
      const out: Record<string, string> = {}
      for (const name of ['Talk.webm', 'Talk.html']) {
        const bytes = new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer())
        let binary = ''
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        out[name] = btoa(binary)
      }
      return out
    })
    const folder = await mkdtemp(path.join(tmpdir(), 'player-page-folder-'))
    for (const [name, base64] of Object.entries(files)) await writeFile(path.join(folder, name), Buffer.from(base64, 'base64'))
    const player = await openPlayerPage(browser, folder)
    expect((await modes(player.page)).length).toBe(2)
    player.assertQuiet()
    await player.context.close()
  })
})
