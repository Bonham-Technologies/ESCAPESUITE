import { readFileSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect } from '@playwright/test'
import {
  seedTextClip,
  openExportDialog,
  openExportAdvancedOptions,
  inspector,
  mobileInspectorToggle,
  mediaLibraryToggle,
  openMobileInspector,
  exportButtonName,
} from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

test.describe('ESCAPEARTIST Mobile Layout', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')
  })

  // toBeInViewport, not toBeVisible: a button pushed past the right edge is
  // still "visible" (ESCSUITE-537).
  test('editor renders on mobile', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Export video' })).toBeInViewport()
  })

  test('toolbar fits within mobile width', async ({ page }) => {
    const toolbar = page.locator('[class*="toolbar"]').first()
    await expect(toolbar).toBeVisible()
    const box = (await toolbar.boundingBox())!
    expect(box.width).toBeLessThanOrEqual(375)
  })
})

// ESCSUITE-202: there is no hamburger/mobile-menu control anywhere in
// apps/artist/src — a deleted "mobile menu toggle exists" test used to stand
// in for one here. The two real collapse controls (`MediaLibrarySidebar`'s
// and `InspectorSidebar`'s own collapse buttons, plus the floating
// `MobileInspectorToggle` shown only below the 900px breakpoint) are covered
// below, the same shape ESCSUITE-201 gave CRAFT's deleted "Settings Panel
// Responsive" describe.

test.describe('ESCAPEARTIST Tablet Layout', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')
  })

  test('timeline visible on tablet', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Add Track' })).toBeVisible()
  })

  test('panels fit within tablet width', async ({ page }) => {
    // 768px is below the 900px breakpoint, so the inspector and the media
    // library start shut (ESCSUITE-345, ESCSUITE-630): open both to measure them.
    await openMobileInspector(page)
    await mediaLibraryToggle(page).click()
    const mediaSidebar = page.locator('aside').filter({ has: page.locator('#media-library-title') })

    for (const panel of [mediaSidebar, inspector(page)]) {
      await expect(panel).toBeVisible()
      const box = (await panel.boundingBox())!
      expect(box.width).toBeLessThanOrEqual(768)
    }
  })
})

test.describe('ESCAPEARTIST Panel Auto-Collapse', () => {
  test('media sidebar collapses at 900px breakpoint', async ({ page }) => {
    await page.setViewportSize({ width: 899, height: 768 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    // Prove the page actually rendered the editor before trusting the
    // absence below (ESCSUITE-201 hunt K-U1): a gutted page would also hide
    // this text.
    await expect(page.getByRole('button', { name: 'Export video' })).toBeInViewport()

    // Below the breakpoint the library starts collapsed to its 40px strip
    // (ESCSUITE-630), so its header text is not drawn, and the toggle says so.
    await expect(page.getByText('Media Library')).toBeHidden()
    await expect(mediaLibraryToggle(page)).toHaveAttribute('aria-expanded', 'false')
  })

  test('media sidebar expanded above breakpoint', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    await expect(page.getByText('Media Library')).toBeVisible()
  })
})

// ESCSUITE-630: at 900px or less the media library used to be shrunk to a 40px
// strip by the stylesheet whatever its state, so its toggle said "Collapse"
// with aria-expanded="true" over a library nobody could see, and the uploader
// and "Try a sample project" had a 0x0 box: no click path to any media at a
// half-screen desktop window or a phone. Below the breakpoint it now starts
// collapsed and its toggle opens it as an overlay, like the inspector's.
test.describe('ESCAPEARTIST Media library at narrow widths (ESCSUITE-630)', () => {
  for (const viewport of [
    { width: 800, height: 800 },
    { width: 375, height: 667 },
  ]) {
    test(`the toggle opens the library and its sample project at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.goto('http://localhost:5175')
      await waitForAppReady(page, 'artist')
      await expect(page.getByRole('button', { name: 'Export video' })).toBeInViewport()

      const toggle = mediaLibraryToggle(page)
      const offer = page.getByRole('button', { name: 'Try a sample project' })
      const dropZone = page.getByText('Drop media or click to browse')

      // Shut, and says so.
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(toggle).toHaveAccessibleName('Expand media library sidebar')
      await expect(offer).not.toBeVisible()
      await expect(dropZone).not.toBeVisible()

      // Open: the uploader and the offer are on screen, and the toggle says so.
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(toggle).toHaveAccessibleName('Collapse media library sidebar')
      await expect(dropZone).toBeInViewport()
      await expect(offer).toBeInViewport()
      const box = (await offer.boundingBox())!
      expect(box.width).toBeGreaterThan(0)
      expect(box.height).toBeGreaterThan(0)
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)

      // The click path works end to end.
      await offer.click()
      await expect(page.getByText(/^3 clips · 3 tracks$/)).toBeVisible({ timeout: 60_000 })

      // And it closes again.
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(toggle).toHaveAccessibleName('Expand media library sidebar')
      await expect(dropZone).not.toBeVisible()
    })
  }

  // The library's resolution picker raises its confirm from inside the panel.
  // With the panel fixed at the inspector's layer, an overlay left in it was
  // stacked under the inspector's slide-out (and the floating toggle), so at a
  // phone width its buttons could not be clicked.
  test('the resolution confirm sits above both open panels at 375x667', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    await mediaLibraryToggle(page).click()
    await openMobileInspector(page)
    // Wait for its slide-in to end, so it is over the dialog when that opens.
    await expect
      .poll(async () => {
        const box = await inspector(page).boundingBox()
        return box && Math.round(box.x + box.width)
      })
      .toBe(375)
    await page.getByLabel('Resolution').selectOption('4K')

    const dialog = page.getByRole('dialog', { name: 'Change Resolution' })
    await expect(dialog).toBeVisible()
    // A plain click: Playwright refuses it while another element would take it.
    await dialog.getByRole('button', { name: 'Cancel' }).click({ timeout: 5_000 })
    await expect(dialog).toBeHidden()
  })

  test('the library stays open and expanded above the breakpoint', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    const toggle = mediaLibraryToggle(page)
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle).toHaveAccessibleName('Collapse media library sidebar')
    await expect(page.getByRole('button', { name: 'Try a sample project' })).toBeInViewport()
  })
})

test.describe('ESCAPEARTIST Inspector Panel Responsive', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')
  })

  test('inspector starts collapsed on mobile', async ({ page }) => {
    // ESCSUITE-345: below 900px the slide-out inspector would cover the
    // preview, media library and most of the timeline, so it starts shut and
    // the floating toggle offers to show it.
    await expect(page.getByRole('button', { name: 'Export video' })).toBeInViewport()
    await expect(inspector(page)).toHaveClass(/inspectorCollapsed/)
    await expect(mobileInspectorToggle(page)).toBeVisible()
    await expect(mobileInspectorToggle(page)).toHaveAttribute('aria-label', 'Show inspector')
    await expect(page.getByRole('button', { name: 'Add Text' })).toHaveCount(0)
  })

  test('inspector slides out on mobile', async ({ page }) => {
    // `MobileInspectorToggle` — the floating round button shown only below
    // the 900px breakpoint — toggles the slide-out panel open and back shut.
    const toggle = mobileInspectorToggle(page)
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-label', 'Show inspector')

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-label', 'Hide inspector')
    await expect(inspector(page)).not.toHaveClass(/inspectorCollapsed/)

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-label', 'Show inspector')
    await expect(inspector(page)).toHaveClass(/inspectorCollapsed/)
  })

  test('inspector full width on mobile', async ({ page }) => {
    await openMobileInspector(page)
    await expect(inspector(page)).toBeVisible()
    // The slide-out panel is a fixed ~300px width (plus border), not the
    // 375px viewport's — it overlays the editor rather than reflowing to
    // fill it.
    const box = (await inspector(page).boundingBox())!
    expect(box.width).toBeLessThan(350)
    expect(box.width).toBeGreaterThan(280)
  })
})

test.describe('ESCAPEARTIST Export Dialog Responsive', () => {
  test('export dialog fits mobile screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    // Export is disabled until the timeline holds a clip
    await seedTextClip(page)
    await openExportDialog(page)

    // Nothing in the dialog is pushed off the side of a 375px viewport
    for (const target of [
      page.getByRole('heading', { name: 'Export Video' }),
      page.getByRole('button', { name: exportButtonName('webm') }).first(),
      page.getByRole('button', { name: 'Cancel', exact: true }),
    ]) {
      const box = await target.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(375)
    }

    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    )
    expect(overflows).toBe(false)
  })

  test('export options stack on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    await seedTextClip(page)
    await openExportDialog(page)
    await openExportAdvancedOptions(page)

    // The format choices stack rather than sitting side by side
    const webm = await page.getByRole('radio', { name: /WebM/ }).boundingBox()
    const mp4 = await page.getByRole('radio', { name: /MP4/ }).boundingBox()
    expect(webm).not.toBeNull()
    expect(mp4).not.toBeNull()
    expect(mp4!.y).toBeGreaterThanOrEqual(webm!.y + webm!.height)

    // ...and the quality/resolution pickers still fit the viewport
    const resolution = page
      .locator('select')
      .filter({ has: page.locator('option[value="480p"]') })
    const box = await resolution.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x + box!.width).toBeLessThanOrEqual(375)
  })
})

test.describe('ESCAPEARTIST Overlay Tools Responsive', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')
    // The slide-out inspector starts shut at a phone width (ESCSUITE-345).
    await openMobileInspector(page)
  })

  test('overlay tools accessible on mobile', async ({ page }) => {
    // The inspector's empty-state overlay buttons, visible on screen once
    // the slide-out panel is opened at a phone width.
    await expect(page.getByRole('button', { name: 'Add Text' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Rectangle' })).toBeVisible()
  })

  test('overlay tool buttons are touch-friendly', async ({ page }) => {
    for (const name of ['Add Text', 'Rectangle', 'Ellipse', 'Arrow', 'Blur', 'Redact']) {
      const button = page.getByRole('button', { name })
      await expect(button).toBeVisible()
      const box = (await button.boundingBox())!
      // WCAG 2.2 AA 2.5.8 Target Size (Minimum) is 24x24 — the level this
      // repo actually audits (see `accessibility/core.spec.ts`).
      expect(box.height).toBeGreaterThanOrEqual(24)
    }
  })
})

test.describe('ESCAPEARTIST Timeline Responsive', () => {
  test('timeline scrollable on narrow viewports', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    // `.trackContainer` is the real scrollable element — `.tracksArea`
    // itself clips (`overflow-x: hidden`), with the horizontal scroll one
    // level in.
    const trackContainer = page.locator('[class*="trackContainer"]').first()
    await expect(trackContainer).toBeVisible()
    const overflow = await trackContainer.evaluate((el) => window.getComputedStyle(el).overflowX)
    expect(['auto', 'scroll']).toContain(overflow)
  })

  test('timeline controls visible on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    await expect(page.getByTitle('Play (Space)')).toBeVisible()
  })
})

test.describe('ESCAPEARTIST Landscape Mode', () => {
  test('editor works in landscape', async ({ page }) => {
    await page.setViewportSize({ width: 812, height: 375 }) // iPhone X landscape
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    await expect(page.getByRole('button', { name: 'Export video' })).toBeInViewport()
  })

  test('preview visible in landscape', async ({ page }) => {
    await page.setViewportSize({ width: 812, height: 375 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    // The preview's own wrapper, present whether it is showing the "Add
    // clips to the timeline to preview" placeholder or the canvas.
    await expect(page.locator('[class*="videoWrapper"]').first()).toBeVisible()
  })
})

// ESCSUITE-581: at 1366x768 a media library card showed "Record…" over a
// metadata line broken into "6.0s ·" / "1920x1080" / "· 693.6 KB". Every
// ESCAPECRAFT take is named "Recording <date>", so the cut name made the takes
// impossible to tell apart. The name now uses the card's width and wraps to
// two lines; this checks the date part is drawn inside the name's box, not
// cut off by an ellipsis or a line clamp.
test.describe('ESCAPEARTIST Media library card on a laptop', () => {
  const TAKE_NAME = 'Recording 12/11/2026, 2:03:22 PM'
  const WEBM = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../fixtures/frame-rate/testsrc-30fps.webm')

  test('a take\'s name shows its date at 1366x768', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('http://localhost:5175')
    await waitForAppReady(page, 'artist')

    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: TAKE_NAME, mimeType: 'video/webm', buffer: readFileSync(WEBM) })
    const name = page.getByTitle(TAKE_NAME, { exact: true })
    await expect(name).toBeVisible({ timeout: 30_000 })
    await expect(name).toHaveText(TAKE_NAME)

    // Where the date's characters are drawn, against the box that shows them.
    const drawn = await name.evaluate((el, date) => {
      const text = el.firstChild as Text
      const start = text.data.indexOf(date)
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, start + date.length)
      const box = el.getBoundingClientRect()
      const rects = [...range.getClientRects()].filter((r) => r.width > 0)
      return {
        rects: rects.length,
        inside: rects.every(
          (r) => r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5
        ),
        clipped: el.scrollWidth > el.clientWidth + 1,
      }
    }, '12/11/2026')
    expect(drawn.rects).toBeGreaterThan(0)
    expect(drawn.inside).toBe(true)
    expect(drawn.clipped).toBe(false)
  })
})

// ESCSUITE-580: at a phone width the preview bar under the canvas read
// "00:01.0001 clip • corners…": `.info` spreads the timecode and the clip label
// with `space-between` and no gap, so a long clip name ran the label right up
// against the timecode. A text clip is named after its text, so a long text
// gives the long name. The label may be hidden or cut short with an ellipsis,
// but it never touches the timecode: at least 8px between them.
test.describe('ESCAPEARTIST Preview bar at phone widths', () => {
  for (const width of [360, 375, 480]) {
    test(`timecode and clip label keep apart at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 667 })
      await page.goto('http://localhost:5175')
      await waitForAppReady(page, 'artist')

      await seedTextClip(page)
      await inspector(page).getByRole('textbox', { name: 'Text', exact: true }).fill('corners and edges of the frame')

      const label = page.getByText(/^1 clip • corners and edges/)
      await expect(label).toBeAttached()
      const layout = await label.evaluate((el) => {
        const timecode = el.previousElementSibling!.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return {
          hidden: style.display === 'none' || style.visibility === 'hidden' || box.width === 0,
          gap: box.left - timecode.right,
          withinBar: box.right <= el.parentElement!.getBoundingClientRect().right + 0.5,
        }
      })
      if (layout.hidden) return
      expect(layout.gap).toBeGreaterThanOrEqual(8)
      expect(layout.withinBar).toBe(true)
    })
  }
})
