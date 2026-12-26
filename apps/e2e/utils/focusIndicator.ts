import { inflateSync } from 'node:zlib'
import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Whether keyboard focus can be seen, measured from pixels (ESCSUITE-676).
 *
 * Each Tab stop is photographed focused and then not, and only the pixels that
 * differ by 3:1 or more between the two count, whatever draws them: an outline,
 * a border, a shadow, the browser's own ring. A stylesheet that says `outline:
 * 2px` proves less, because the ring can be cut off by its container or be the
 * colour of what is behind it.
 */

/** The contrast a focus indicator needs between focused and not (WCAG 2.4.13, 1.4.11). */
const MIN_CONTRAST = 3
/** How thick it must be, in CSS pixels. */
const MIN_THICKNESS = 2
/** Its least area, over that of a line this thick all the way round the control. */
const MIN_COVERAGE = 0.5
/** How far outside a control its ring is looked for, in CSS pixels. */
const MARGIN = 8

interface Picture {
  width: number
  height: number
  /** Relative luminance of each pixel, row by row. */
  luminance: Float32Array
}

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => {
  const c = value / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

/** Reads a Playwright screenshot: an 8-bit RGB or RGBA PNG that is not interlaced. */
function readPng(png: Buffer): Picture {
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const colourType = png[25]
  if (png[24] !== 8 || (colourType !== 2 && colourType !== 6) || png[28] !== 0) {
    throw new Error(`a PNG this cannot read: depth ${png[24]}, colour type ${colourType}, interlace ${png[28]}`)
  }
  const channels = colourType === 6 ? 4 : 3
  const parts: Buffer[] = []
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at)
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + length))
    at += length + 12
  }
  const data = inflateSync(Buffer.concat(parts))
  const stride = width * channels
  const luminance = new Float32Array(width * height)
  let above = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1)
    const filter = data[start]
    const row = Uint8Array.from(data.subarray(start + 1, start + 1 + stride))
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? row[i - channels] : 0
      const up = above[i]
      const upLeft = i >= channels ? above[i - channels] : 0
      if (filter === 1) row[i] += left
      else if (filter === 2) row[i] += up
      else if (filter === 3) row[i] += (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - upLeft
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)]
        row[i] += a <= b && a <= c ? left : b <= c ? up : upLeft
      }
    }
    for (let x = 0; x < width; x++) {
      const i = x * channels
      luminance[y * width + x] = 0.2126 * LINEAR[row[i]] + 0.7152 * LINEAR[row[i + 1]] + 0.0722 * LINEAR[row[i + 2]]
    }
    above = row
  }
  return { width, height, luminance }
}

/**
 * How many pixels belong to an indicator `MIN_THICKNESS` thick: those in a
 * square of that size whose every pixel changed by `MIN_CONTRAST` or more.
 */
function indicatorArea(focused: Buffer, unfocused: Buffer): number {
  const a = readPng(focused)
  const b = readPng(unfocused)
  expect([b.width, b.height], 'both pictures are of the same area').toEqual([a.width, a.height])
  const { width, height } = a
  const changed = a.luminance.map((value, i) => {
    const [light, dark] = value > b.luminance[i] ? [value, b.luminance[i]] : [b.luminance[i], value]
    return (light + 0.05) / (dark + 0.05) >= MIN_CONTRAST ? 1 : 0
  })
  const counted = new Uint8Array(width * height)
  for (let y = 0; y + MIN_THICKNESS <= height; y++) {
    for (let x = 0; x + MIN_THICKNESS <= width; x++) {
      let whole = true
      for (let dy = 0; whole && dy < MIN_THICKNESS; dy++) {
        for (let dx = 0; whole && dx < MIN_THICKNESS; dx++) whole = changed[(y + dy) * width + x + dx] === 1
      }
      if (!whole) continue
      for (let dy = 0; dy < MIN_THICKNESS; dy++) counted.fill(1, (y + dy) * width + x, (y + dy) * width + x + MIN_THICKNESS)
    }
  }
  return counted.reduce((sum, value) => sum + value, 0)
}

export interface FocusStop {
  /** What the control is, for a failure message: `button "Undo"`. */
  name: string
  /** The indicator's area over that of a `MIN_THICKNESS` line around the control. 1 is a whole ring. */
  coverage: number
}

/**
 * Text a field selects when Tab reaches it is not an indicator. Motion is off for
 * the whole walk, not for each picture: turning it back on restarts a dialog's
 * opening slide, and the next control would be measured while it moves.
 */
const WALK_STYLE = `
  ::selection { background: transparent !important; color: inherit !important; }
  *, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
`

/** The focused control's box and the length of the way round it; its active option's, where it has one. */
const focusedBox = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const shown = document.getElementById(el.getAttribute('aria-activedescendant') ?? '') ?? el
    const { x, y, width, height } = shown.getBoundingClientRect()
    // The way round the control, less what its rounded corners save (a circle's is pi times its width).
    const style = getComputedStyle(shown).borderTopLeftRadius
    const radius = Math.min(style.endsWith('%') ? Infinity : parseFloat(style) || 0, width / 2, height / 2)
    return { x, y, width, height, edge: 2 * (width + height) - (8 - 2 * Math.PI) * radius }
  })

/**
 * The coverage of the focused control's indicator. A control that moved while its
 * two pictures were taken is measured again: they would show the wrong place, or
 * two places, and find no ring where there is one, or one where there is none.
 */
async function measureFocused(page: Page, name: string): Promise<number> {
  const view = page.viewportSize()!
  for (let attempt = 0; attempt < 5; attempt++) {
    const box = await focusedBox(page)
    const x = Math.max(0, Math.floor(box.x) - MARGIN)
    const y = Math.max(0, Math.floor(box.y) - MARGIN)
    const width = Math.min(view.width, Math.ceil(box.x + box.width) + MARGIN) - x
    const height = Math.min(view.height, Math.ceil(box.y + box.height) + MARGIN) - y
    if (width <= 0 || height <= 0) return 0
    const shot = () => page.screenshot({ clip: { x, y, width, height }, scale: 'css', caret: 'hide' })
    const focused = await shot()
    const control = await page.evaluateHandle(() => document.activeElement as HTMLElement)
    await control.evaluate((el) => el.blur())
    const unfocused = await shot()
    // Back, so a dialog that keeps Tab inside it still has the focus.
    await control.evaluate((el) => el.focus({ preventScroll: true }))
    if (JSON.stringify(await focusedBox(page)) === JSON.stringify(box)) {
      return indicatorArea(focused, unfocused) / (MIN_THICKNESS * box.edge)
    }
  }
  throw new Error(`${name} never kept still long enough to measure`)
}

/**
 * Presses Tab from the top of the page, or of `within`, until the focus leaves
 * it or comes back to a stop already seen, and measures the focus indicator of
 * every stop on the way. In a list with an active option (`aria-activedescendant`)
 * the option carries the indicator, so that is what is measured.
 */
export async function measureTabStops(page: Page, within: Locator = page.locator('body')): Promise<FocusStop[]> {
  const root = await within.elementHandle()
  if (!root) throw new Error('nothing to tab through')
  // An adopted sheet, which a page's content security policy does not block.
  const walkStyle = await page.evaluateHandle((css) => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    document.adoptedStyleSheets.push(sheet)
    return sheet
  }, WALK_STYLE)
  // Tab goes on from where the focus last was, even once that element is gone.
  await root.evaluate((el) => {
    const top = document.createElement('span')
    top.tabIndex = -1
    el.prepend(top)
    top.focus({ preventScroll: true })
    top.remove()
  })
  const stops: FocusStop[] = []
  for (;;) {
    await page.keyboard.press('Tab')
    const stop = await root.evaluate((container) => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body || !container.contains(el) || el.dataset.focusStop !== undefined) return null
      el.dataset.focusStop = ''
      const text = (id: string) => document.getElementById(id)?.textContent ?? ''
      const name = [
        el.getAttribute('aria-label'),
        (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(text).join(' '),
        (el as HTMLInputElement).labels?.[0]?.textContent,
        el.textContent,
        el.title,
      ]
        .map((candidate) => candidate?.replace(/\s+/g, ' ').trim())
        .find(Boolean)
      const kind = el.getAttribute('role') ?? (el instanceof HTMLInputElement ? `${el.type} input` : el.tagName.toLowerCase())
      return `${kind} "${(name ?? '').slice(0, 60)}"`
    })
    if (!stop) break
    stops.push({ name: stop, coverage: await measureFocused(page, stop) })
  }
  await walkStyle.evaluate((sheet) => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet)
    for (const el of document.querySelectorAll('[data-focus-stop]')) el.removeAttribute('data-focus-stop')
  })
  return stops
}

/**
 * Fails, naming the control, when a stop shows no indicator. Half a ring is
 * enough: the smoothed edge of a round button's ring is not counted, and a
 * control at the edge of its panel can have one side of its ring cut off.
 */
export function expectFocusVisible(stops: FocusStop[], where: string): void {
  const hidden = stops
    .filter(({ coverage }) => coverage < MIN_COVERAGE)
    .map(({ name, coverage }) => `${name}: ${Math.round(coverage * 100)}% of a ring`)
  expect(hidden, `${where}: controls with no focus indicator ${MIN_THICKNESS} px thick at ${MIN_CONTRAST}:1`).toEqual([])
}
