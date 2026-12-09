import { test, expect, type Locator, type Page } from '@playwright/test'
import { recordATake } from '../../utils/craft'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-574: on a laptop-height window (1366x768, 1280x720) the CRAFT
 * sidebar was `overflow: hidden` and the Recordings section was `flex: 1;
 * overflow: hidden`, while the Sources block (with its device pickers) and the
 * Speaker notes never shrink. The library was squeezed to a 29 px strip at the
 * bottom of the window, so every finished take's buttons sat below the
 * viewport, and nothing scrolled to them. At 1440x900 the list got 138 px and
 * the "Save recordings to a folder" setting was cut off at the bottom.
 *
 * Why the existing specs missed it: Playwright's `click()` scrolls an element
 * into view programmatically, and that works on an `overflow: hidden` box too,
 * so a button no mouse can reach still clicks. Everything here is asserted by
 * geometry instead, never by clicking: after scrolling with the mouse wheel
 * over the sidebar (the only way a user scrolls it), the button's box must lie
 * inside the viewport and inside every clipping ancestor's visible area, and
 * a hit test at its centre must land on the button itself.
 *
 * Every case puts a stand-in `showDirectoryPicker` on the page, because the
 * e2e browsers are launched without the local file pickers
 * (`utils/filePickers.ts`) and the folder setting draws nothing without one.
 * Real Chromium has the picker, so this is the sidebar a Chrome user sees.
 */

const CRAFT_URL = 'http://localhost:5174'

const LAPTOPS = [
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
]

async function openCraft(page: Page): Promise<void> {
  await page.addInitScript(() => {
    ;(window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker =
      async () => (await navigator.storage.getDirectory()).getDirectoryHandle('picked-folder', { create: true })
  })
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  // Vercel Analytics' dev debug script: served empty, so a CDN hiccup is not a failure here.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }),
  )
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')
  // The folder setting is the sidebar's last section; wait for it so the
  // sidebar is measured at its full height.
  await expect(page.getByRole('region', { name: 'Save recordings to a folder' })).toBeAttached()
}

interface Reach {
  /** The element's box lies inside the viewport and every clipping ancestor's visible area. */
  inside: boolean
  /** A hit test at the box's centre lands on the element (or inside it). */
  hit: boolean
  /** Where the box is relative to the visible area: -1 above, 1 below, 0 overlapping. */
  direction: -1 | 0 | 1
  /** Element top, for detecting that a wheel step moved nothing. */
  top: number
  box: { top: number; bottom: number; left: number; right: number }
  clip: { top: number; bottom: number; left: number; right: number }
}

/**
 * Whether `target` can be seen and pointed at as it stands: its border box
 * inside the viewport, inside the client area of every ancestor that clips
 * (any `overflow` other than `visible`), and the topmost element at its centre.
 */
async function reach(target: Locator): Promise<Reach> {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const clip = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight }
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
      const ar = a.getBoundingClientRect()
      const left = ar.left + a.clientLeft
      const top = ar.top + a.clientTop
      clip.left = Math.max(clip.left, left)
      clip.top = Math.max(clip.top, top)
      clip.right = Math.min(clip.right, left + a.clientWidth)
      clip.bottom = Math.min(clip.bottom, top + a.clientHeight)
    }
    const slack = 0.5
    const inside =
      r.width > 0 &&
      r.height > 0 &&
      r.top >= clip.top - slack &&
      r.bottom <= clip.bottom + slack &&
      r.left >= clip.left - slack &&
      r.right <= clip.right + slack
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    const topmost = cx >= 0 && cy >= 0 && cx < window.innerWidth && cy < window.innerHeight
      ? document.elementFromPoint(cx, cy)
      : null
    const hit = topmost !== null && (topmost === el || el.contains(topmost))
    const direction = r.bottom > clip.bottom + slack ? 1 : r.top < clip.top - slack ? -1 : 0
    return {
      inside,
      hit,
      direction,
      top: r.top,
      box: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
      clip,
    } as Reach
  })
}

/** Put the pointer over the middle of the sidebar's visible part. */
async function pointAtSidebar(page: Page): Promise<void> {
  const sidebar = page.locator('aside').first()
  const box = (await sidebar.boundingBox())!
  const viewport = page.viewportSize()!
  const top = Math.max(box.y, 0)
  const bottom = Math.min(box.y + box.height, viewport.height)
  await page.mouse.move(box.x + box.width / 2, (top + bottom) / 2)
}

/** Let a wheel-driven scroll land: wait until the target stops moving. */
async function settle(target: Locator): Promise<Reach> {
  let last = await reach(target)
  for (let i = 0; i < 20; i++) {
    await target.page().waitForTimeout(50)
    const now = await reach(target)
    if (Math.abs(now.top - last.top) < 0.5) return now
    last = now
  }
  return last
}

/**
 * Scroll with the mouse wheel over the sidebar, towards `target`, until it is
 * fully visible and under the pointer's reach, or until a wheel step stops
 * moving it. Answers the final reach.
 */
async function wheelTo(page: Page, target: Locator): Promise<Reach> {
  await pointAtSidebar(page)
  let state = await reach(target)
  let stuck = 0
  for (let step = 0; step < 60 && !(state.inside && state.hit); step++) {
    const dy = state.direction === -1 ? -120 : 120
    await page.mouse.wheel(0, dy)
    const next = await settle(target)
    stuck = Math.abs(next.top - state.top) < 0.5 ? stuck + 1 : 0
    state = next
    if (stuck >= 3) break
  }
  return state
}

/** Wheel the sidebar back to its top. */
async function wheelToTop(page: Page): Promise<void> {
  const heading = page.getByRole('heading', { name: 'Sources' })
  await pointAtSidebar(page)
  for (let i = 0; i < 60; i++) {
    const before = await reach(heading)
    await page.mouse.wheel(0, -400)
    const after = await settle(heading)
    if (Math.abs(after.top - before.top) < 0.5) break
  }
}

async function expectReachable(page: Page, target: Locator, what: string): Promise<void> {
  const state = await wheelTo(page, target)
  expect(
    state.inside && state.hit,
    `${what} should be reachable by mouse wheel over the sidebar: box ${JSON.stringify(state.box)}, ` +
      `visible area ${JSON.stringify(state.clip)}, hit test ${state.hit}`,
  ).toBe(true)
}

test.describe('ESCSUITE-574: the library is reachable on laptop-height windows', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'The ticket was measured in Chromium; CI runs it there')

  for (const viewport of LAPTOPS) {
    test(`at ${viewport.width}x${viewport.height}, one take's heading and buttons can be scrolled to`, async ({
      page,
    }) => {
      test.setTimeout(90_000)
      await page.setViewportSize(viewport)
      await openCraft(page)
      await recordATake(page)

      await expectReachable(page, page.getByRole('heading', { name: 'Recordings' }), 'The Recordings heading')
      const row = page.locator('[class*="recordingItem"]').first()
      const buttons = row.locator('[class*="recordingActions"] button')
      const count = await buttons.count()
      expect(count).toBeGreaterThanOrEqual(6)
      for (let i = 0; i < count; i++) {
        const label = (await buttons.nth(i).getAttribute('aria-label')) ?? `button ${i}`
        await expectReachable(page, buttons.nth(i), label)
      }

      // The folder setting, the sidebar's last section, is not cut off either:
      // nothing in it overflows its own box, and once scrolled to, all of it
      // is on screen.
      const folder = page.getByRole('region', { name: 'Save recordings to a folder' })
      expect(await folder.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0)
      await expectReachable(page, folder, 'The "Save recordings to a folder" setting')
      await expectReachable(page, folder.getByText('Save recordings to a folder'), 'The folder setting\'s label')
    })
  }

  test('with five takes at 1366x768, every row can be scrolled to with the mouse wheel', async ({ page }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 1366, height: 768 })
    await openCraft(page)
    await recordATake(page)
    for (let i = 1; i < 5; i++) {
      // The transport bar is ready for the next take once the last one is saved.
      const start = page.getByRole('button', { name: 'Start recording' })
      await expect(start).toBeEnabled({ timeout: 30_000 })
      await start.click()
      await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
      // The take's length, not a settle: a second of real frames to save.
      await page.waitForTimeout(1000)
      await page.getByRole('button', { name: 'Stop recording' }).click()
      await expect(page.getByRole('button', { name: /^Play / })).toHaveCount(i + 1, { timeout: 30_000 })
    }

    const rows = page.locator('[class*="recordingItem"]')
    await expect(rows).toHaveCount(5)
    for (let i = 0; i < 5; i++) {
      await wheelToTop(page)
      const buttons = rows.nth(i).locator('[class*="recordingActions"] button')
      await expectReachable(page, buttons.first(), `Row ${i + 1}'s first button`)
      await expectReachable(page, buttons.last(), `Row ${i + 1}'s last button`)
    }

    await wheelToTop(page)
    await expectReachable(
      page,
      page.getByRole('region', { name: 'Save recordings to a folder' }),
      'The "Save recordings to a folder" setting, under five takes',
    )
  })

  test('at 1440x900, the take and the whole folder setting are on screen', async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openCraft(page)
    await recordATake(page)

    const row = page.locator('[class*="recordingItem"]').first()
    const buttons = row.locator('[class*="recordingActions"] button')
    await expectReachable(page, buttons.first(), 'The first row\'s first button')
    await expectReachable(page, buttons.last(), 'The first row\'s last button')
    const folder = page.getByRole('region', { name: 'Save recordings to a folder' })
    expect(await folder.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0)
    await expectReachable(page, folder, 'The "Save recordings to a folder" setting')
  })

  test('in the stacked layout (600 px wide), the take and the folder setting can be scrolled to', async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 600, height: 800 })
    await openCraft(page)
    await recordATake(page)

    const row = page.locator('[class*="recordingItem"]').first()
    const buttons = row.locator('[class*="recordingActions"] button')
    await expectReachable(page, buttons.first(), 'The first row\'s first button')
    await expectReachable(page, buttons.last(), 'The first row\'s last button')
    await expectReachable(
      page,
      page.getByRole('region', { name: 'Save recordings to a folder' }),
      'The "Save recordings to a folder" setting',
    )
  })
})
