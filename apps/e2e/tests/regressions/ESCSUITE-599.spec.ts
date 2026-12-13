import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-599: captions made before a resolution change kept their pixel font
 * size and their line breaks, so on a narrower frame a full caption line ran
 * past both edges: from 4K a 42-character line at 97 px is about 1900 px wide,
 * from 1440p (65 px) about 1275 px, against a 1080-wide portrait or square
 * frame. A confirmed change now sizes every caption to the new frame (as an
 * import there would) and rewraps it to that frame's width, in the same undo
 * step as the resolution.
 *
 * Each case imports one long cue on a landscape project, switches to a
 * 1080-wide preset through the picker's confirm, and measures every caption
 * line in the page with the stored font, background padding included, against
 * the frame's width. The SRT goes through the library's file input and the
 * project is read with `GET_STATE`: every browser.
 */

/** Wraps to two full 42-character lines on a landscape frame: the widest two-line caption. */
const WIDEST = 'Every caption made before the change must, still fit inside the narrower frame after.'
const SRT = ['1', '00:00:00,000 --> 00:00:03,000', WIDEST, ''].join('\n')

const PRESETS = {
  '4K': { width: 3840, height: 2160 },
  '1440p': { width: 2560, height: 1440 },
  'portrait-9x16': { width: 1080, height: 1920 },
  'square-1x1': { width: 1080, height: 1080 },
} as const
type PresetKey = keyof typeof PRESETS

interface CaptionText {
  text: string
  fontSize: number
  fontFamily: string
  fontWeight: string
  fontStyle: string
}

async function openArtist(page: Page): Promise<void> {
  // Vercel Analytics' dev script is a third-party host: never reached from a test.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await expect(page.locator('#resolution-select')).toHaveValue('1080p')
}

/** Pick a preset and answer the confirm, as a user does. */
async function choosePreset(page: Page, key: PresetKey): Promise<void> {
  await page.locator('#resolution-select').selectOption(key)
  const confirm = page.getByRole('dialog', { name: 'Change Resolution' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Change Resolution' }).click()
  await expect(confirm).toBeHidden()
  await expect(page.locator('#resolution-select')).toHaveValue(key)
}

/** The one caption's text data and the project's resolution, through `GET_STATE`. */
function readCaption(page: Page): Promise<{ caption: CaptionText; resolution: { width: number; height: number } }> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('GET_STATE never answered')), 15_000)
        const onMessage = (event: Event) => {
          const detail = (event as CustomEvent).detail
          if (detail?.type !== 'STATE') return
          clearTimeout(timer)
          window.removeEventListener('videoeditor:message', onMessage)
          const { project } = detail.payload
          const clip = project.timeline.clips.find((c: { textData?: unknown }) => c.textData)
          resolve({ caption: clip.textData, resolution: project.resolution })
        }
        window.addEventListener('videoeditor:message', onMessage)
        window.postMessage({ type: 'GET_STATE' }, '*')
      })
  )
}

/**
 * The caption's drawn box width in frame pixels: its widest line measured with
 * the stored font, plus the background's 0.3 em padding each side, as
 * `drawTextOverlayToCanvasAnimated` draws it.
 */
function boxWidth(page: Page, caption: CaptionText): Promise<number> {
  return page.evaluate((caption) => {
    const ctx = document.createElement('canvas').getContext('2d')!
    const style = caption.fontStyle === 'italic' ? 'italic ' : ''
    const weight = caption.fontWeight === 'bold' ? 'bold ' : ''
    ctx.font = `${style}${weight}${caption.fontSize}px ${caption.fontFamily}, sans-serif`
    const widest = Math.max(...caption.text.split('\n').map((line) => ctx.measureText(line).width))
    return widest + 2 * caption.fontSize * 0.3
  }, caption)
}

test.describe('ESCSUITE-599: captions keep inside a narrower frame after a resolution change', () => {
  for (const [from, to] of [
    ['4K', 'portrait-9x16'],
    ['1440p', 'square-1x1'],
  ] as const) {
    test(`a full caption line made at ${from} fits the ${to} frame, and one Undo puts it back`, async ({ page }) => {
      test.setTimeout(90_000)
      await openArtist(page)
      await choosePreset(page, from)

      await page.locator('input[type="file"]').setInputFiles({
        name: 'talk.srt',
        mimeType: 'application/x-subrip',
        buffer: Buffer.from(SRT),
      })
      await expect(page.getByText('Imported 1 caption onto the Captions track.')).toBeVisible({ timeout: 15_000 })

      // The precondition: two full lines, wider than the frame it is about to get.
      const before = await readCaption(page)
      expect(before.resolution).toEqual(PRESETS[from])
      expect(before.caption.text.split('\n').map((line) => line.length)).toEqual([42, 42])
      expect(await boxWidth(page, before.caption)).toBeGreaterThan(PRESETS[to].width)

      await choosePreset(page, to)

      const after = await readCaption(page)
      expect(after.resolution).toEqual(PRESETS[to])
      expect(after.caption.text.split(/\s+/), 'every word is kept, in order').toEqual(WIDEST.split(' '))
      expect(await boxWidth(page, after.caption), 'the caption box fits the frame').toBeLessThanOrEqual(PRESETS[to].width)

      // One Ctrl+Z puts the resolution and the caption back together.
      await page.locator('body').click({ position: { x: 1, y: 1 } })
      await page.keyboard.press('Control+z')
      await expect(page.locator('#resolution-select')).toHaveValue(from)
      expect((await readCaption(page)).caption).toEqual(before.caption)
    })
  }
})
