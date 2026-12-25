import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { pixelsPerSecond, playheadSeconds, timelineClips } from '../../utils/timeline'

/**
 * ESCSUITE-667: trimming or moving a clip made it flicker between two colours,
 * because the hover fill outranked the selected one and the pointer keeps
 * crossing the clip's edge. And letting go over empty timeline moved the
 * playhead there and cleared the selection, because the browser's click that
 * ends the gesture was read as a click on empty track.
 */

const VIDEO = resolve(import.meta.dirname, '../../fixtures/fit-on-add/grey-640x360.webm')

/** The clip's own fill, plain or gradient. */
const fill = (clip: Locator) =>
  clip.evaluate((el) => {
    const style = getComputedStyle(el)
    return `${style.backgroundColor} ${style.backgroundImage}`
  })

/**
 * From a press at (x, y), sweep the pointer to each offset from it and back,
 * in small steps, and return every fill the clip had along the way.
 */
async function fillsDuringGesture(page: Page, clip: Locator, x: number, y: number, offsets: [number, number][]) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  const seen = new Set<string>([await fill(clip)])
  let from: [number, number] = [0, 0]
  for (const to of offsets) {
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(x + from[0] + ((to[0] - from[0]) * i) / 8, y + from[1] + ((to[1] - from[1]) * i) / 8)
      seen.add(await fill(clip))
    }
    from = to
  }
  await page.mouse.up()
  return [...seen]
}

const box = async (clip: Locator) => (await clip.boundingBox())!

/** Off the clip to the right and below, and back over it: the pointer crosses the edges both ways. */
const ACROSS: [number, number][] = [[30, 0], [-30, 0], [30, 0], [30, 60], [-30, 0], [20, 60]]

/**
 * A move of the clip at 0 s: it cannot go further left, so the pointer leaves
 * it that way and comes back.
 */
const BACK_AND_FORTH: [number, number][] = [[-120, 0], [20, 0], [-120, 0], [20, 0]]

async function openVideo(page: Page): Promise<Locator> {
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, VIDEO)
  return timelineClips(page).first()
}

test('a video clip keeps one colour while it is trimmed and while it is moved', async ({ page }) => {
  const clip = await openVideo(page)
  await expect(clip).toBeVisible()

  let b = await box(clip)
  expect(await fillsDuringGesture(page, clip, b.x + b.width - 3, b.y + b.height / 2, ACROSS)).toHaveLength(1)

  b = await box(clip)
  expect(await fillsDuringGesture(page, clip, b.x + b.width / 2, b.y + b.height / 2, BACK_AND_FORTH)).toHaveLength(1)
})

/** Two multi-selected overlay clips of each kind, on one track each. */
function overlays() {
  const clip = (id: string, overlayType: 'text' | 'shape', trackId: string, timelinePosition: number) => ({
    id, sourceVideoId: '', name: `Clip ${id}`, startTime: 0, endTime: 2, duration: 2, trackId,
    timelinePosition, blendMode: 'normal', effects: { blur: 0 }, overlayType,
    ...(overlayType === 'text'
      ? {
          textData: {
            text: id, x: 0.5, y: 0.5, fontFamily: 'Arial', fontSize: 48, fontWeight: 'normal', fontStyle: 'normal',
            color: '#ffffff', backgroundColor: '#00000000', textAlign: 'center',
          },
        }
      : {
          shapeData: {
            type: 'rectangle', x: 0.5, y: 0.5, width: 0.2, height: 0.2, fillColor: '#ff0000',
            strokeColor: '#000000', strokeWidth: 0,
          },
        }),
    transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
    transition: { type: 'none', duration: 0.5 },
  })
  const track = (id: string, index: number) => ({
    id, name: `Track ${index + 1}`, index, visible: true, locked: false, muted: false, volume: 1, height: 60,
  })
  return JSON.stringify({
    version: 1,
    project: {
      id: 'p', name: 'Fills', created: 1700000000000, modified: 1700000000000, resolution: { width: 640, height: 360 },
      timeline: {
        tracks: [track('t1', 0), track('t2', 1)],
        clips: [clip('T1', 'text', 't1', 0), clip('T2', 'text', 't1', 6), clip('S1', 'shape', 't2', 0), clip('S2', 'shape', 't2', 6)],
        textOverlays: [], shapeOverlays: [], duration: 8,
      },
    },
    videos: [],
  })
}

async function openOverlays(page: Page) {
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  await page.evaluate((body) => {
    Object.assign(window, {
      showOpenFilePicker: async () => [{ name: 'Fills.veditor', getFile: async () => new File([body], 'Fills.veditor') }],
    })
  }, overlays())
  await page.keyboard.press('Control+o')
  await expect(timelineClips(page)).toHaveCount(4)
}

const byId = (page: Page, id: string) => page.locator(`[data-clip-id="${id}"]`)

for (const [kind, first, second] of [['text', 'T1', 'T2'], ['shape', 'S1', 'S2']]) {
  test(`a selected ${kind} clip keeps one colour while trimmed, and two selected while moved`, async ({ page }) => {
    await openOverlays(page)
    const clip = byId(page, first)

    let b = await box(clip)
    expect(await fillsDuringGesture(page, clip, b.x + b.width - 3, b.y + b.height / 2, ACROSS)).toHaveLength(1)

    // Ctrl+click both: the second is the primary selection, the first one only multi-selected.
    await clip.click({ modifiers: ['Control'] })
    await byId(page, second).click({ modifiers: ['Control'] })
    await expect(clip).toHaveClass(/clipMultiSelected/)
    b = await box(clip)
    expect(await fillsDuringGesture(page, clip, b.x + b.width / 2, b.y + b.height / 2, BACK_AND_FORTH)).toHaveLength(1)
  })
}

test('letting go of a trim or a move over empty timeline leaves the playhead and selection alone', async ({ page }) => {
  await openOverlays(page)
  const clip = byId(page, 'T1')
  const scale = await pixelsPerSecond(clip, 2)
  const b = await box(clip)
  const y = b.y + b.height / 2
  // Empty timeline: below both rows, 4 s in.
  const emptyX = b.x + 4 * scale
  const emptyY = y + 110
  const onEmptyTimeline = await page.evaluate(([px, py]) => {
    const hit = document.elementFromPoint(px, py)
    return !!hit?.closest('[class*="trackContainer"]') && !hit.closest('[data-clip-id]')
  }, [emptyX, emptyY])
  expect(onEmptyTimeline, 'the release point is empty timeline').toBe(true)

  for (const [fromX, what] of [[b.x + b.width - 3, 'trim'], [b.x + b.width / 2, 'move']] as const) {
    const before = await playheadSeconds(page)
    await page.mouse.move(fromX, y)
    await page.mouse.down()
    // Past the clip's end, then below it: the release lands on empty track.
    await page.mouse.move(fromX - 20, y, { steps: 5 })
    await page.mouse.move(emptyX, emptyY, { steps: 5 })
    await page.mouse.up()
    expect(await playheadSeconds(page), `${what}: playhead`).toBe(before)
    await expect(clip, `${what}: selection`).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Control+z')
  }

  // A plain click there still seeks and deselects.
  const before = await playheadSeconds(page)
  await page.mouse.click(emptyX, emptyY)
  expect(await playheadSeconds(page)).not.toBe(before)
  await expect(clip).toHaveAttribute('aria-selected', 'false')
})

test('a trim of a few pixels let go just off the clip leaves the playhead and selection alone', async ({ page }) => {
  await openOverlays(page)
  const clip = byId(page, 'T1')
  const b = await box(clip)
  const before = await playheadSeconds(page)

  // Too short to count as a drag by its length, but the release is on empty track.
  await page.mouse.move(b.x + b.width - 3, b.y + b.height - 1)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width - 5, b.y + b.height + 2, { steps: 3 })
  await page.mouse.up()

  expect((await box(clip)).width).toBeLessThan(b.width)
  expect(await playheadSeconds(page)).toBe(before)
  await expect(clip).toHaveAttribute('aria-selected', 'true')
})
