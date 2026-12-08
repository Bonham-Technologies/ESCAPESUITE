import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { runAxeCheck } from '../../utils/accessibility'

/**
 * ESCSUITE-568: File > Export Frame... saves the frame under the playhead as a
 * PNG at the project's resolution, drawn by the export renderer, and Copy
 * Frame puts the same PNG on the clipboard.
 *
 * The scene is a 720p project with a title in the middle and a caption near
 * the bottom, both up at 0 s. Each PNG is checked byte for byte in Node (the
 * signature and the IHDR size) and decoded in the page to look at its pixels:
 * the title's white glyphs in the middle, the caption's near the bottom, and
 * the middle left black once the title's track is hidden.
 *
 * Every e2e config launches Chromium without the local file pickers
 * (`utils/filePickers.ts`, ESCSUITE-470), so the export downloads.
 */

const SIZE = { width: 1280, height: 720 }

// One cue from the start, so it is up at the playhead's 0 s.
const SRT = ['1', '00:00:00,000 --> 00:00:04,000', 'Caption in the frame', ''].join('\n')

/** The two boxes the scene draws into, in 720p pixels. */
const TITLE_BOX = { x: 540, y: 330, width: 200, height: 60 } // the title, centred at (640, 360)
const CAPTION_BOX = { x: 340, y: 600, width: 600, height: 70 } // the caption, centred at y = 0.88 x 720

interface DecodedFrame {
  width: number
  height: number
  /** Near-white pixels in each box. */
  titleInk: number
  captionInk: number
}

async function openScene(page: Page): Promise<void> {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')

  await page.locator('#resolution-select').selectOption('720p')
  const confirm = page.getByRole('dialog', { name: 'Change Resolution' })
  if (await confirm.isVisible()) await confirm.getByRole('button', { name: 'Change Resolution' }).click()
  await expect(page.locator('#resolution-select')).toHaveValue('720p')

  await seedTextClip(page)
  await page.locator('input[type="file"]').setInputFiles({ name: 'frame.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(SRT) })
  await expect(page.getByText('Imported 1 caption onto the Captions track.')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible()
}

/** The width and height a PNG's IHDR chunk records. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

/** Decode a PNG in the page and count the near-white pixels in each box. */
async function decode(page: Page, bytes: Buffer): Promise<DecodedFrame> {
  return page.evaluate(
    async ({ base64, title, caption }) => {
      const raw = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([raw], { type: 'image/png' }))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const ink = (box: { x: number; y: number; width: number; height: number }) => {
        const { data } = ctx.getImageData(box.x, box.y, box.width, box.height)
        let count = 0
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) count++
        }
        return count
      }
      return { width: bitmap.width, height: bitmap.height, titleInk: ink(title), captionInk: ink(caption) }
    },
    { base64: bytes.toString('base64'), title: TITLE_BOX, caption: CAPTION_BOX }
  )
}

/** Run Export Frame... from the File menu and read the PNG it downloads. */
async function exportFrameFromMenu(page: Page): Promise<{ name: string; bytes: Buffer }> {
  await page.getByRole('button', { name: 'File menu' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /^Export Frame\.\.\./ }).click(),
  ])
  return { name: download.suggestedFilename(), bytes: await readFile((await download.path())!) }
}

test.describe('ESCSUITE-568: Export Frame', () => {
  test.describe.configure({ timeout: 90_000 })

  test('downloads the playhead’s frame as a PNG of the project resolution, title and caption included', async ({ page }) => {
    await openScene(page)

    const { name, bytes } = await exportFrameFromMenu(page)
    // The notice names the file ARTIST asked for. WebKit's download reports it
    // with the space turned into "_", so the notice is matched on ARTIST's
    // name, before the PNG is decoded (the notice clears after 3 s).
    await expect(page.getByText('Frame exported as Untitled Project-frame-0m00.000s.png.')).toBeVisible()

    expect(name).toMatch(/^Untitled[ _]Project-frame-0m00\.000s\.png$/)
    expect(pngSize(bytes)).toEqual(SIZE)
    const frame = await decode(page, bytes)
    expect({ width: frame.width, height: frame.height }).toEqual(SIZE)
    expect(frame.titleInk).toBeGreaterThan(50)
    expect(frame.captionInk).toBeGreaterThan(50)
  })

  test('leaves out a hidden track', async ({ page }) => {
    await openScene(page)

    // The title's track is the one that is not Captions.
    const sliders = await page.getByRole('slider', { name: / volume$/ }).evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
    const titleTrack = sliders.find((label) => label !== 'Captions volume')!.replace(/ volume$/, '')
    const header = page
      .locator('div')
      .filter({ has: page.getByLabel(`${titleTrack} volume`, { exact: true }) })
      .filter({ has: page.getByTitle('Hide track') })
      .last()
    await header.getByTitle('Hide track').click()
    await expect(header.getByTitle('Show track')).toBeVisible()

    const frame = await decode(page, (await exportFrameFromMenu(page)).bytes)
    expect(frame.titleInk).toBe(0)
    expect(frame.captionInk).toBeGreaterThan(50)
  })

  test('Shift+E exports the frame too', async ({ page }) => {
    await openScene(page)
    // Nothing focused, so the key is the editor's.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())

    const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Shift+E')])

    expect(pngSize(await readFile((await download.path())!))).toEqual(SIZE)
  })

  test('Copy Frame puts the same PNG on the clipboard', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Reading the clipboard back needs Chromium’s clipboard permissions')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ARTIST_URL })
    await openScene(page)

    await page.getByRole('button', { name: 'File menu' }).click()
    await page.getByRole('menuitem', { name: 'Copy Frame' }).click()
    await expect(page.getByText('Frame copied to the clipboard.')).toBeVisible()

    const base64 = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read()
      const blob = await item.getType('image/png')
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let text = ''
      for (const b of bytes) text += String.fromCharCode(b)
      return btoa(text)
    })
    const bytes = Buffer.from(base64, 'base64')
    expect(pngSize(bytes)).toEqual(SIZE)
    const frame = await decode(page, bytes)
    expect(frame.titleInk).toBeGreaterThan(50)
    expect(frame.captionInk).toBeGreaterThan(50)
  })

  test('the open File menu with its frame items passes axe', async ({ page }) => {
    await openScene(page)
    await page.getByRole('button', { name: 'File menu' }).click()
    await expect(page.getByRole('menu', { name: 'File options' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /^Export Frame\.\.\./ })).toBeEnabled()

    const results = await runAxeCheck(page, { disableRules: ['color-contrast'] })
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([])
  })
})
