import { test, expect } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline } from '../../utils/artist'
import { timelineClips } from '../../utils/timeline'
import { waitForAppReady } from '../../utils/ready'

/** The least a pointer target may measure each way, in CSS pixels (WCAG 2.5.8). */
const MINIMUM = 24

/** What takes a press on the timeline without being a control, by its CSS module class. */
const HANDLES = ['trimHandle', 'inOutMarker', 'playhead', 'ruler', 'resizeHandle']

/**
 * The handles that are too small, and why each still is. The in and out points
 * and the playhead lie on the ruler; the toolbar sets the points, and a press
 * anywhere on the ruler moves the playhead. Nothing else but the keyboard trims
 * a clip, so the trim handles are what 2.5.8 fails on
 * (docs/accessibility/artist.openacr.yaml).
 */
const TOO_SMALL = ['inOutMarker', 'playhead', 'trimHandle']

/** Were smaller before ESCSUITE-677. These must measure the minimum themselves, spacing or not. */
const FULL_SIZE = [
  'Rename track Track 1',
  'Track 1 volume',
  'Mute',
  'Move track up',
  'Move track down',
  'Clear All',
  'Marker  at 0:00 — Delete to remove',
  'Marker  at 0:01 — Delete to remove',
]

test.skip(({ browserName }) => browserName !== 'chromium', 'measured in Chromium only, as the conformance report says')
// Tall enough that no panel scrolls: a control scrolled out of view would be
// compared with whatever is drawn over it.
test.use({ viewport: { width: 1280, height: 2600 } })

/**
 * ESCSUITE-677: every target of the editor, not a chosen few, so one that shrinks
 * and a new one that is too small both fail here by name.
 *
 * A smaller target passes on 2.5.8's spacing exception: a circle of 24 px centred
 * on it touches no other target, and no other small target's circle.
 *
 * The preview's own handles are drawn on its canvas, so nothing here sees them.
 */
test("ESCAPEARTIST's editor with a clip selected: only the timeline's handles are too small", async ({ page }) => {
  // "Clear All" is offered once more than 1 MB is stored.
  await page.addInitScript(() => {
    navigator.storage.estimate = async () => ({ usage: 5_000_000, quota: 1_000_000_000 })
  })
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page)
  await page.getByRole('button', { name: 'Add Track' }).click()
  await timelineClips(page).first().click()
  await page.getByRole('button', { name: 'Set in point' }).click()
  await page.getByRole('button', { name: 'Go to end' }).click()
  await page.getByRole('button', { name: 'Set out point' }).click()
  await page.getByRole('button', { name: 'Add Marker at Playhead' }).click()
  // At the very start, where the ruler cuts off whatever reaches left of it.
  await page.getByRole('button', { name: 'Go to start' }).click()
  await page.getByRole('button', { name: 'Add Marker at Playhead' }).click()

  const targets = await page.evaluate((handles) => {
    const handleName = (el: Element) =>
      handles.find((name) => [...el.classList].some((full) => full.startsWith(`_${name}_`)))
    /** The part of an element that shows, cut by each box around it that clips. */
    const shown = (el: Element) => {
      let { left, top, right, bottom } = el.getBoundingClientRect()
      for (let box = el.parentElement; box; box = box.parentElement) {
        if (getComputedStyle(box).overflowX === 'visible') continue
        const edge = box.getBoundingClientRect()
        left = Math.max(left, edge.left)
        top = Math.max(top, edge.top)
        right = Math.min(right, edge.right)
        bottom = Math.min(bottom, edge.bottom)
      }
      return { x: left, y: top, width: right - left, height: bottom - top }
    }
    return [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => el.matches('button, a[href], input, select, textarea, [role="option"]') || handleName(el))
      .map((el) => {
        // A press on a checkbox's label is a press on the checkbox. A slider's or a list's only focuses it.
        const label = el.matches('[type="checkbox"], [type="radio"]') ? el.closest('label') : null
        const name = handleName(el) ?? el.getAttribute('aria-label') ?? (el.textContent!.trim() || el.title)
        return { name, ...shown(label ?? el) }
      })
      .filter(({ width, height }) => width > 0 && height > 0)
  }, HANDLES)

  type Target = (typeof targets)[number]
  const isSmall = ({ width, height }: Target) => width < MINIMUM || height < MINIMUM
  const centre = ({ x, y, width, height }: Target) => ({ x: x + width / 2, y: y + height / 2 })
  /** How far a point is from the nearest edge of a target; 0 inside it. */
  const distance = (point: { x: number; y: number }, { x, y, width, height }: Target) =>
    Math.hypot(Math.max(x - point.x, 0, point.x - x - width), Math.max(y - point.y, 0, point.y - y - height))
  const crowds = (other: Target, target: Target) => {
    const [from, to] = [centre(target), centre(other)]
    if (distance(from, other) < MINIMUM / 2) return true
    return isSmall(other) && Math.hypot(from.x - to.x, from.y - to.y) < MINIMUM
  }

  const seen = targets.map(({ name }) => name)
  expect(seen, 'the walk saw every part of the editor').toEqual(expect.arrayContaining([...FULL_SIZE, ...HANDLES]))
  expect(
    targets.filter((target) => FULL_SIZE.includes(target.name) && isSmall(target)),
    `smaller than ${MINIMUM} by ${MINIMUM}`
  ).toEqual([])
  const tooSmall = targets.filter((target) => isSmall(target) && targets.some((other) => other !== target && crowds(other, target)))
  expect([...new Set(tooSmall.map(({ name }) => name))].sort(), 'too small, and too close to another target').toEqual(TOO_SMALL)

  // The headers' buttons grew inside the row they were in.
  const header = page.getByRole('button', { name: 'Rename track Track 1' }).locator('xpath=ancestor::div[contains(@class,"_trackHeader_")]')
  expect((await header.boundingBox())!.height).toBe(60)
})
