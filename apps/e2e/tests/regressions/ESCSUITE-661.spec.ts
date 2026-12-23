import { expect, test, type Page } from '@playwright/test'
import { runAxeCheck } from '../../utils/accessibility'
import { ARTIST_URL } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { clipFromLeft, pixelsPerSecond, timelineClips } from '../../utils/timeline'

/**
 * ESCSUITE-661: clips on ESCAPEARTIST's timeline could be selected, moved and
 * trimmed only with a mouse. Nothing on the timeline took keyboard focus.
 *
 * The clips are now one Tab stop, a list: the arrows choose one, Alt with an
 * arrow moves it, and Shift+Enter switches Alt to trimming its start or end.
 */

/** Two text clips: A at 0 s and B at 5 s, 2 s each, over an empty track. */
function project(locked = false) {
  const clip = (id: string, timelinePosition: number) => ({
    id, sourceVideoId: '', name: `Title ${id}`, startTime: 0, endTime: 2, duration: 2, trackId: 't1',
    timelinePosition, blendMode: 'normal', effects: { blur: 0 }, overlayType: 'text',
    textData: {
      text: id, x: 0.5, y: 0.5, fontFamily: 'Arial', fontSize: 48, fontWeight: 'normal', fontStyle: 'normal',
      color: '#ffffff', backgroundColor: '#00000000', textAlign: 'center',
    },
    transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
    transition: { type: 'none', duration: 0.5 },
  })
  const track = (id: string, name: string, index: number) => ({
    id, name, index, visible: true, locked: locked && index === 0, muted: false, volume: 1, height: 60,
  })
  return JSON.stringify({
    version: 1,
    project: {
      id: 'p', name: 'Keys', created: 1700000000000, modified: 1700000000000, resolution: { width: 640, height: 360 },
      timeline: {
        tracks: [track('t1', 'Track 1', 0), track('t2', 'Track 2', 1)],
        clips: [clip('A', 0), clip('B', 5)],
        textOverlays: [], shapeOverlays: [], duration: 7,
      },
    },
    videos: [],
  })
}

async function open(page: Page, text: string) {
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  await page.evaluate((body) => {
    Object.assign(window, {
      showOpenFilePicker: async () => [{ name: 'Keys.veditor', getFile: async () => new File([body], 'Keys.veditor') }],
    })
  }, text)
  await page.keyboard.press('Control+o')
  await expect(timelineClips(page)).toHaveCount(2)
}

const list = (page: Page) => page.getByRole('listbox', { name: 'Clips on the timeline' })
/** What a screen reader is told after a key. */
const said = (page: Page) => page.getByTestId('clip-keys-message')
const option = (page: Page, id: string) => page.getByRole('option', { name: new RegExp(`^Title ${id} [^,]*, text,`) })
/** The clip the list says the keys act on. */
const active = async (page: Page) => page.locator(`#${await list(page).getAttribute('aria-activedescendant')}`)

/** Reach the list with Tab alone, from the control before it. */
async function tabToClips(page: Page) {
  await page.getByRole('button', { name: /^(Lock|Unlock) track/ }).last().focus()
  for (let i = 0; i < 12; i++) {
    if (await list(page).evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  await expect(list(page), 'Tab never reached the clips').toBeFocused()
}

test('a clip is reached, selected, moved, trimmed and undone from the keyboard', async ({ page }) => {
  await open(page, project())
  const scale = await pixelsPerSecond(await clipFromLeft(page, 0), 2)
  const box = async (id: string) => (await option(page, id).boundingBox())!
  const origin = (await box('A')).x

  await tabToClips(page)
  await expect(option(page, 'A')).toHaveAccessibleName('Title A 0:02, text, starts at 0 seconds, 2 seconds long')
  await expect(await active(page)).toHaveAttribute('data-clip-id', 'A')
  // Visible focus: the clip carries the ring the list itself does not.
  expect(await option(page, 'A').evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid')

  const audit = await runAxeCheck(page, {
    includeTags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    includeSelector: '[role="listbox"][aria-label="Clips on the timeline"]',
  })
  expect(audit.violations).toEqual([])

  await page.keyboard.press('ArrowRight')
  await expect(option(page, 'B')).toHaveAttribute('aria-selected', 'true')
  await expect(option(page, 'A')).toHaveAttribute('aria-selected', 'false')

  // Move: a frame, then a second, then back to a cut with A by snapping.
  await page.keyboard.press('Alt+ArrowRight')
  await expect(option(page, 'B')).toHaveAccessibleName(/starts at 5\.03 seconds/)
  await page.keyboard.press('Alt+Shift+ArrowLeft')
  await expect(option(page, 'B')).toHaveAccessibleName(/starts at 4\.03 seconds/)
  expect(((await box('B')).x - origin) / scale).toBeCloseTo(4.03, 1)
  for (let i = 0; i < 3; i++) await page.keyboard.press('Alt+Shift+ArrowLeft')
  await expect(option(page, 'B')).toHaveAccessibleName(/starts at 2 seconds/)

  // There is no track below; there is one above.
  await page.keyboard.press('Alt+ArrowDown')
  await expect(said(page)).toHaveText(/^No track/)
  await page.keyboard.press('Alt+ArrowUp')
  await expect(said(page)).toHaveText(/^Moved to Track/)

  // Trim the start, then the end.
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await expect(option(page, 'B')).toHaveAccessibleName(/starts at 3 seconds, 1 second long/)
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await expect(option(page, 'B')).toHaveAccessibleName(/starts at 3 seconds, 2 seconds long/)

  // Undo takes them back one at a time, and the list keeps focus.
  await page.keyboard.press('Control+z')
  await expect(option(page, 'B')).toHaveAccessibleName(/starts at 3 seconds, 1 second long/)
  await page.keyboard.press('Control+z')
  await expect(option(page, 'B')).toHaveAccessibleName(/starts at 2 seconds, 2 seconds long/)
  await expect(list(page)).toBeFocused()
})

test('a clip on a locked track is selected and not moved, and the keyboard is told why', async ({ page }) => {
  await open(page, project(true))
  await tabToClips(page)
  await expect(option(page, 'A')).toHaveAccessibleName(/, track locked$/)
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await expect(option(page, 'A')).toHaveAttribute('aria-selected', 'true')
  await expect(option(page, 'A')).toHaveAccessibleName(/starts at 0 seconds, 2 seconds long/)
  await expect(said(page)).toHaveText('The track is locked')
})

test('after a click on a clip the plain arrows still move the playhead', async ({ page }) => {
  await open(page, project())
  await option(page, 'A').click()
  const timecode = page.locator('[class*="timecode"]').first()
  const before = await timecode.textContent()
  await page.keyboard.press('ArrowRight')
  await expect(timecode).not.toHaveText(before!)

  // A dialog that closes hands focus back as it was, not as if by Tab.
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list(page)).toBeFocused()
  const stepped = await timecode.textContent()
  await page.keyboard.press('ArrowRight')
  await expect(timecode).not.toHaveText(stepped!)
  await expect(option(page, 'A')).toHaveAttribute('aria-selected', 'true')
  await expect(option(page, 'B')).toHaveAttribute('aria-selected', 'false')
})

test('deleting the last clip and undoing leaves the keyboard on the timeline', async ({ page }) => {
  await open(page, project())
  await tabToClips(page)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Delete')
  await expect(timelineClips(page)).toHaveCount(1)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Delete')
  await expect(timelineClips(page)).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(option(page, 'B')).toBeVisible()
  // The ring says who has the arrows, so it may be drawn only on a focused list.
  await expect(list(page)).toBeFocused()
  await expect(await active(page)).toHaveAttribute('data-clip-id', 'B')
})
