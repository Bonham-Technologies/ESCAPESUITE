import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { timelineClips } from '../../utils/timeline'

/**
 * ESCSUITE-698: Ctrl+click A, B, then B again. The selection held A alone, but
 * the inspector still showed B, so Duplicate copied B while Delete removed A.
 *
 * The clip the inspector shows is now always one the selection holds.
 */

/** Text clips A, B and C, 2 s each with room after them and clear of the playhead; C has its own row. */
function project(lockedRow = false) {
  const clip = (id: string, trackId: string, timelinePosition: number) => ({
    id, sourceVideoId: '', name: `Title ${id}`, startTime: 0, endTime: 2, duration: 2, trackId,
    timelinePosition, blendMode: 'normal', effects: { blur: 0 }, overlayType: 'text',
    textData: {
      text: id, x: 0.5, y: 0.5, fontFamily: 'Arial', fontSize: 48, fontWeight: 'normal', fontStyle: 'normal',
      color: '#ffffff', backgroundColor: '#00000000', textAlign: 'center',
    },
    transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
    transition: { type: 'none', duration: 0.5 },
  })
  const track = (id: string, name: string, index: number, locked: boolean) => ({
    id, name, index, visible: true, locked, muted: false, volume: 1, height: 60,
  })
  return JSON.stringify({
    version: 1,
    project: {
      id: 'p', name: 'Selection', created: 1700000000000, modified: 1700000000000,
      resolution: { width: 640, height: 360 },
      timeline: {
        tracks: [track('t1', 'Track 1', 0, false), track('t2', 'Track 2', 1, lockedRow)],
        clips: [clip('A', 't1', 3), clip('B', 't1', 8), clip('C', 't2', 3)],
        textOverlays: [], shapeOverlays: [], duration: 10,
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
      showOpenFilePicker: async () => [
        { name: 'Selection.veditor', getFile: async () => new File([body], 'Selection.veditor') },
      ],
    })
  }, text)
  await page.keyboard.press('Control+o')
  await expect(timelineClips(page)).toHaveCount(3)
}

const option = (page: Page, name: string) => page.getByRole('option', { name: new RegExp(`^${name} 0:02, text`) })
const A = (page: Page) => option(page, 'Title A')
const B = (page: Page) => option(page, 'Title B')
const C = (page: Page) => option(page, 'Title C')
const selected = (page: Page) => page.locator('[role="option"][aria-selected="true"]')
/** The words of the clip the inspector is showing. */
const inspected = (page: Page) => page.getByRole('textbox', { name: 'Text', exact: true })

// A click on a clip also brings the playhead there, where it covers the spot, so
// each click lands a little further along than the last.
const ctrlClick = async (page: Page, clips: ReturnType<typeof option>[]) => {
  for (const [i, clip] of clips.entries()) {
    await clip.click({ modifiers: ['ControlOrMeta'], position: { x: 20 + 15 * i, y: 12 } })
  }
}

test('after Ctrl+click on A, B and B, everything acts on A', async ({ page }) => {
  await open(page, project())
  await ctrlClick(page, [A(page), B(page), B(page)])

  await expect(selected(page)).toHaveCount(1)
  await expect(A(page)).toHaveAttribute('aria-selected', 'true')
  await expect(inspected(page)).toHaveValue('A')

  await page.keyboard.press('Control+d')
  await expect(option(page, 'Title A \\(copy\\)')).toBeVisible()
  await expect(timelineClips(page)).toHaveCount(4)

  // The copy is now the whole selection, so Delete takes it and leaves A.
  await expect(selected(page)).toHaveCount(1)
  await expect(option(page, 'Title A \\(copy\\)')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Delete')
  await expect(option(page, 'Title A \\(copy\\)')).toHaveCount(0)
  await expect(timelineClips(page)).toHaveCount(3)
  await expect(A(page)).toBeVisible()
  await expect(selected(page)).toHaveCount(0)
})

test('Delete after Ctrl+click on A, B and B removes the clip the inspector shows, and undo brings it back', async ({
  page,
}) => {
  await open(page, project())
  await ctrlClick(page, [A(page), B(page), B(page)])
  await expect(inspected(page)).toHaveValue('A')
  await page.keyboard.press('Delete')
  await expect(A(page)).toHaveCount(0)
  await expect(B(page)).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(A(page)).toBeVisible()
  await expect(selected(page)).toHaveCount(0)
})

test('taking the last clip out leaves nothing selected, and Delete does nothing', async ({ page }) => {
  await open(page, project())
  await ctrlClick(page, [A(page), A(page)])
  await expect(selected(page)).toHaveCount(0)
  await expect(inspected(page)).toHaveCount(0)
  await page.keyboard.press('Delete')
  await expect(timelineClips(page)).toHaveCount(3)
})

test('a clip left selected on a locked row refuses both Duplicate and Delete', async ({ page }) => {
  await open(page, project(true))
  await ctrlClick(page, [C(page), B(page), B(page)])
  await expect(selected(page)).toHaveCount(1)
  await expect(C(page)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Control+d')
  await expect(page.getByText('Track is locked')).toBeVisible()
  await expect(timelineClips(page)).toHaveCount(3)
  await page.keyboard.press('Delete')
  await expect(timelineClips(page)).toHaveCount(3)
})

test('a plain click still selects one clip for the inspector, Duplicate and Delete', async ({ page }) => {
  await open(page, project())
  await ctrlClick(page, [A(page), C(page)])
  await B(page).click()
  await expect(selected(page)).toHaveCount(1)
  await expect(inspected(page)).toHaveValue('B')
  await page.keyboard.press('Control+d')
  await expect(option(page, 'Title B \\(copy\\)')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Delete')
  await expect(option(page, 'Title B \\(copy\\)')).toHaveCount(0)
  await expect(timelineClips(page)).toHaveCount(3)
})
