import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { SILENCE_PPS, seekByRuler } from '../../utils/silenceTake'
import { clipFromLeft, clipSpans, timelineClips } from '../../utils/timeline'

/**
 * ESCSUITE-593: Ctrl+B split with the clip the keyboard hook had last bound,
 * not the clip as it is. The shortcut effect listed `clips.length` as its
 * dependency while the Ctrl+B branch read `clips.find`, so an edit that kept
 * the count (a trim, a move, a retime) left the split working from the clip's
 * old position and length. Ctrl+B now reads the store at keypress time.
 *
 * The walk: a 6 s clip, its start trimmed in by about 2 s, the playhead put
 * inside what is left, Ctrl+B. The two pieces must meet at the playhead and
 * together cover exactly the trimmed span. Computed from the old clip (0 to
 * 6 s) the offset would be wrong by the trim.
 *
 * Note for readers: in the full app `handleSaveProject` depends on `project`,
 * so the listener also re-binds on every edit and this walk may pass on the
 * unfixed code; the unit test in `useAppKeyboardShortcuts.test.ts` is the one
 * that fails first. This spec pins the user-visible outcome.
 *
 * The clip is a synthesised WAV, which every browser here decodes.
 */

const CLIP_SECONDS = 6
const PLAYHEAD_SECONDS = 4
/** Half a timeline pixel at zoom 1 and some: screen boxes round. */
const TOLERANCE = 0.1

/** Drag the clip's start trim handle right by `dxSec`, in small steps. */
async function trimStartBy(page: Page, dxSec: number): Promise<void> {
  const box = (await (await clipFromLeft(page, 0)).boundingBox())!
  // The start handle is the clip's first 8 px.
  const x = box.x + 3
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  const steps = 10
  for (let i = 1; i <= steps; i++) await page.mouse.move(Math.round(x + (dxSec * SILENCE_PPS * i) / steps), y)
  await page.mouse.up()
}

test.describe('ESCSUITE-593: Ctrl+B splits the clip as it is after a trim', () => {
  test('trim the start, put the playhead inside what is left, Ctrl+B', async ({ page }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, {
      name: 'tone.wav',
      mimeType: 'audio/wav',
      buffer: makeToneWav(CLIP_SECONDS),
    })
    await expect(timelineClips(page)).toHaveCount(1)

    // Park the playhead past the clip, off the trim handle it would cover.
    await seekByRuler(page, CLIP_SECONDS + 2)
    await trimStartBy(page, 2)
    const [trimmed] = await clipSpans(page, SILENCE_PPS)
    expect(trimmed.start, 'the start was trimmed in').toBeGreaterThan(1.5)
    expect(trimmed.end, 'the end stayed put').toBeCloseTo(CLIP_SECONDS, 1)

    // Select it, put the playhead inside it, and split.
    await (await clipFromLeft(page, 0)).click({ position: { x: 100, y: 10 } })
    await seekByRuler(page, PLAYHEAD_SECONDS)
    await page.keyboard.press('Control+b')

    await expect(page.getByText('Clip split')).toBeVisible()
    await expect(timelineClips(page)).toHaveCount(2)
    const [first, second] = await clipSpans(page, SILENCE_PPS)
    expect(Math.abs(first.start - trimmed.start), 'the first piece starts where the trimmed clip did').toBeLessThan(TOLERANCE)
    expect(Math.abs(first.end - PLAYHEAD_SECONDS), 'the pieces meet at the playhead').toBeLessThan(TOLERANCE)
    expect(Math.abs(second.start - PLAYHEAD_SECONDS), 'the second piece starts at the playhead').toBeLessThan(TOLERANCE)
    expect(Math.abs(second.end - trimmed.end), 'the second piece ends where the trimmed clip did').toBeLessThan(TOLERANCE)
  })
})
