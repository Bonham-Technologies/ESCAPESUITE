// The two palettes in `src/index.css` have to stay in step.
//
// `:root` is the dark palette and `:root[data-theme="light"]` overrides it —
// so a colour token added to `:root` alone is silently inherited by the light
// theme, where it was never designed to be read. That is exactly how
// `--error-text` shipped a red tuned for a navy background onto a near-white
// one, at 2.58:1, and no axe run that only ever opens the dark default can see
// it.
//
// This reads the stylesheet rather than the DOM: the tokens are plain CSS, so
// there is no module to import and nothing to mock, and jsdom does not apply
// stylesheets anyway. It is read off disk rather than imported, because Vite
// hands a `.css` import to its CSS pipeline (and `?raw` to the jsdom
// transformer) rather than back as text. Vitest's cwd is the package root.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8')

/** The declarations inside one selector's block, as `--name: value` pairs. */
function tokensIn(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`)
  expect(start, `no \`${selector}\` block in index.css`).toBeGreaterThan(-1)
  const end = css.indexOf('\n}', start)
  const block = css.slice(start, end)

  const tokens = new Map<string, string>()
  for (const [, name, value] of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(name, value.trim())
  }
  return tokens
}

/** Spacing, radii and z-indexes are palette-independent; colours are not. */
function colourTokens(tokens: Map<string, string>): string[] {
  return [...tokens]
    .filter(([, value]) => /#[0-9a-f]{3,8}\b/i.test(value))
    .map(([name]) => name)
    .sort()
}

/** WCAG 2 relative luminance of an `[r, g, b]` triple (0-255 each). */
function relativeLuminanceRgb([r, g, b]: [number, number, number]): number {
  const channel = (c: number) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** WCAG 2 relative luminance of a `#rrggbb` colour. */
function relativeLuminance(hex: string): number {
  const n = hex.replace('#', '')
  return relativeLuminanceRgb([
    parseInt(n.slice(0, 2), 16),
    parseInt(n.slice(2, 4), 16),
    parseInt(n.slice(4, 6), 16),
  ])
}

/** WCAG 2 contrast ratio between two `#rrggbb` colours. */
function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const [lighter, darker] = la > lb ? [la, lb] : [lb, la]
  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * Parse a `#rrggbb` or `rgba(r, g, b, a)` CSS colour, composited over pure
 * black — which is what VideoPlayer's error overlay (`rgba(0,0,0,0.8)` over
 * a hard-coded `#000`) actually is, in both themes.
 */
function parseColorOnBlack(value: string): [number, number, number] {
  const rgbaMatch = value.match(
    /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)/
  )
  if (rgbaMatch) {
    const [, r, g, b, a] = rgbaMatch
    const alpha = a !== undefined ? Number(a) : 1
    return [Number(r) * alpha, Number(g) * alpha, Number(b) * alpha]
  }
  const hex = value.replace('#', '').trim()
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ]
}

/** Contrast ratio of a `#rrggbb`/`rgba(...)` colour against pure black. */
function contrastOnBlack(value: string): number {
  const lighter = relativeLuminanceRgb(parseColorOnBlack(value))
  const darker = 0 // pure black's relative luminance
  return (lighter + 0.05) / (darker + 0.05)
}

describe('ESCAPECRAFT theme tokens', () => {
  it('gives the light theme its own value for every colour the dark one defines', () => {
    const dark = colourTokens(tokensIn(':root'))
    const light = new Set(colourTokens(tokensIn(':root[data-theme="light"]')))

    expect(dark.length).toBeGreaterThan(10)
    expect(dark.filter((name) => !light.has(name))).toEqual([])
  })

  it('draws red text in a colour that is not the red it fills shapes with', () => {
    // --error is a fill colour (the recording dot, the record button) and is
    // allowed to sit below the 4.5:1 text minimum; --error-text is the one the
    // recording label, the timer and the notice line use. They are different
    // values in both palettes precisely because that is the whole point of the
    // second token — see the comments beside them in index.css.
    for (const selector of [':root', ':root[data-theme="light"]']) {
      const tokens = tokensIn(selector)
      expect(tokens.get('--error'), `${selector} --error`).toBeTruthy()
      expect(tokens.get('--error-text'), `${selector} --error-text`).toBeTruthy()
      expect(tokens.get('--error-text')).not.toBe(tokens.get('--error'))
    }
  })

  // ESCSUITE-177 (m8): the light palette's --text-muted was 3.74:1 on
  // --bg-secondary — under WCAG AA — which only showed up as an axe failure
  // in Firefox (the suite's Chromium run never happened to mark the row that
  // colour applies to as unavailable). Pinned numerically, in both palettes,
  // so a future edit to either token cannot reopen it silently.
  it('keeps --text-muted at AA contrast against --bg-secondary in both palettes', () => {
    for (const selector of [':root', ':root[data-theme="light"]']) {
      const tokens = tokensIn(selector)
      const textMuted = tokens.get('--text-muted')
      const bgSecondary = tokens.get('--bg-secondary')
      expect(textMuted, `${selector} --text-muted`).toBeTruthy()
      expect(bgSecondary, `${selector} --bg-secondary`).toBeTruthy()
      expect(
        contrastRatio(textMuted as string, bgSecondary as string),
        `${selector} --text-muted vs --bg-secondary`
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  // ESCSUITE-177 review MEDIUM 2: VideoPlayer's error overlay sits on
  // rgba(0,0,0,0.8) over a hard-coded #000 — black regardless of theme — so
  // darkening --text-muted for the sidebar (above) silently traded a light-
  // theme sidebar failure for a light-theme *overlay* failure the sidebar
  // pin cannot see (--text-muted went from 5.23:1 to 4.00:1 on black).
  // .errorHint and .errorOverlay now carry their own on-dark colours instead
  // of reading --text-muted/--text-secondary, pinned here against pure
  // black directly from the stylesheet so neither can regress to a theme
  // token silently.
  it('keeps the VideoPlayer error overlay at AA contrast on its own black background', () => {
    const playerCss = readFileSync(
      join(process.cwd(), 'src/components/VideoPlayer/VideoPlayer.module.css'),
      'utf8'
    )

    const colorIn = (selector: string): string => {
      const start = playerCss.indexOf(`${selector} {`)
      expect(start, `no \`${selector}\` block in VideoPlayer.module.css`).toBeGreaterThan(-1)
      const end = playerCss.indexOf('\n}', start)
      const block = playerCss.slice(start, end)
      const match = block.match(/(?<!-)color:\s*([^;]+);/)
      expect(match, `no \`color\` declaration in \`${selector}\``).toBeTruthy()
      return (match as RegExpMatchArray)[1].trim()
    }

    expect(contrastOnBlack(colorIn('.errorOverlay'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastOnBlack(colorIn('.errorHint'))).toBeGreaterThanOrEqual(4.5)
  })

  // ESCSUITE-664: the empty preview is black in both themes too, and its prompt
  // read --text-secondary, which the light theme makes a dark grey: 2.79:1.
  it('keeps the empty preview prompt at 4.5:1 and its icon at 3:1 on black', () => {
    const app = rulesOf('src/App.module.css')
    expect(app.get('.preview')).toMatch(/background-color: #000;/)

    const colour = app.get('.previewPlaceholder')?.match(/(?<!-)color:\s*([^;]+);/)?.[1] ?? ''
    // A literal: a theme token would change with the theme, and black doesn't.
    expect(colour).toMatch(/^#[0-9a-f]{6}$/)
    expect(contrastOnBlack(colour)).toBeGreaterThanOrEqual(4.5)

    const opacity = Number(app.get('.previewIcon')?.match(/opacity:\s*([\d.]+);/)?.[1])
    const [r, g, b] = parseColorOnBlack(colour)
    expect(contrastOnBlack(`rgba(${r}, ${g}, ${b}, ${opacity})`)).toBeGreaterThanOrEqual(3)
  })

  // ESCSUITE-468: the line under the library saying whether the browser will
  // keep it sits on the sidebar's --bg-secondary in --text-muted, which the
  // pin above holds at 4.5:1 in both palettes.
  it('draws the storage persistence line in --text-muted', () => {
    const appCss = readFileSync(join(process.cwd(), 'src/App.module.css'), 'utf8')
    const start = appCss.indexOf('.storagePersistence {')
    expect(start, 'no `.storagePersistence` block in App.module.css').toBeGreaterThan(-1)
    const block = appCss.slice(start, appCss.indexOf('\n}', start))
    expect(block).toMatch(/(?<!-)color:\s*var\(--text-muted\);/)
  })

  // ESCSUITE-544: the accent and the square corners are the hub's, read from
  // the tokens the three apps share.
  for (const [theme, accent] of [
    ['dark', '#6cc7c9'],
    ['light', '#0f6b70'],
  ] as const) {
    it(`takes its accent from the shared tokens (${theme})`, () => {
      expect(tokensIn(':root').get('--accent')).toBe('var(--suite-accent)')
      expect(resolved(theme, '--accent')).toBe(accent)
    })

    it(`has square corners (${theme})`, () => {
      for (const name of ['--radius-sm', '--radius-md', '--radius-lg']) {
        expect(tokensIn(':root').get(name), name).toBe('var(--suite-radius)')
        expect(resolved(theme, name), name).toBe('0')
      }
    })

    // The accent is a focus ring, a button's hover edge, a switch, a progress
    // fill and a list marker: text at 4.5:1 covers the 3:1 the rest need.
    it(`keeps the accent at 4.5:1 on every surface (${theme})`, () => {
      for (const surface of ['--bg-primary', '--bg-secondary', '--bg-tertiary', '--bg-hover']) {
        expect(
          contrastRatio(resolved(theme, '--accent'), resolved(theme, surface)),
          `${theme} --accent on ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    })

    it(`keeps the conversion progress fill at 3:1 on its --border track (${theme})`, () => {
      expect(contrastRatio(resolved(theme, '--accent'), resolved(theme, '--border'))).toBeGreaterThanOrEqual(3)
    })

    it(`keeps --accent-on-fill at 4.5:1 on the accent fill and its hover (${theme})`, () => {
      for (const fill of ['--accent', '--accent-hover']) {
        expect(
          contrastRatio(resolved(theme, '--accent-on-fill'), resolved(theme, fill)),
          `${theme} --accent-on-fill on ${fill}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    })

    it(`keeps white at 4.5:1 on the destructive button, hovered too (${theme})`, () => {
      for (const fill of ['--danger-fill', '--danger-fill-hover']) {
        expect(contrastRatio('#ffffff', resolved(theme, fill)), `${theme} white on ${fill}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  // ESCSUITE-662: the browser paints a ticked checkbox and a slider in its own
  // blue unless told. The property inherits, so the root says it once.
  it('gives the native controls the accent, at the root and nowhere else', () => {
    const said = cssFiles().flatMap((file) =>
      [...rulesOf(file)].flatMap(([selector, body]) =>
        [...body.matchAll(/accent-color:\s*([^;]+);/g)].map(([, value]) => `${file} ${selector}: ${value}`)
      )
    )
    expect(said).toEqual([expect.stringMatching(/^src\/index\.css [^{}]*:root: var\(--accent\)$/)])
  })

  it('keeps recording and deleting red, not the accent', () => {
    const app = rulesOf('src/App.module.css')
    expect(app.get('.recordButton')).toMatch(/background-color: var\(--record\)/)
    expect(app.get('.confirmDanger')).toMatch(/background: var\(--danger-fill\)/)
    // index.css's button:hover edges a button in the accent, so each says its own.
    expect(app.get('.recordButton:hover:not(:disabled)')).toMatch(/border-color: var\(--record\)/)
    expect(app.get('.confirmDanger:hover:not(:disabled)')).toMatch(/border-color: var\(--danger-fill-hover\)/)
    expect(resolved('dark', '--record')).toBe('#e94560')
    expect(resolved('light', '--record')).toBe('#e94560')
  })

  it('draws every label on an accent fill in --accent-on-fill', () => {
    const labelled = cssFiles().flatMap((file) =>
      [...rulesOf(file)]
        .filter(([, body]) => /background(?:-color)?:\s*var\(--accent(?:-hover)?\)/.test(body))
        .map(([selector, body]) => ({ where: `${file} ${selector}`, inked: /(?<!-)color:\s*var\(--accent-on-fill\)/.test(body) }))
    )
    // Fills with nothing written on them: progress fills, slider thumbs, and
    // the switch, whose knob is its own rule (below).
    const bare = /\.(conversionProgressFill|progressFilled|slider::-webkit-slider-thumb|toggle\.active[^ ]*)$/
    expect(labelled.length).toBeGreaterThan(8)
    expect(labelled.filter((r) => !r.inked && !bare.test(r.where)).map((r) => r.where)).toEqual([])
    expect(rulesOf('src/App.module.css').get('.toggle.active .toggleKnob')).toMatch(
      /background-color: var\(--accent-on-fill\)/
    )
  })

  // index.css's `button:hover:not(:disabled)` out-ranks a plain class, so an
  // accent-filled button that says nothing of its own hover would keep its ink
  // and lose the fill under it.
  it('gives every accent-filled button its own hover fill', () => {
    const app = rulesOf('src/App.module.css')
    for (const button of ['.editorButton', '.positionButton.active', '.shapeButton.active', '.toggle.active']) {
      expect(app.get(`${button}:hover:not(:disabled)`), button).toMatch(/background(?:-color)?: var\(--accent-hover\)/)
    }
    expect(
      rulesOf('src/components/CaptureRegion/CaptureRegion.module.css').get('.primary:hover:not(:disabled)')
    ).toMatch(/background-color: var\(--accent-hover\)/)
  })

  it('draws every corner from a radius token, or as a circle', () => {
    const corners = cssFiles().flatMap((file) =>
      [...rulesOf(file)].flatMap(([selector, body]) =>
        [...body.matchAll(/border(?:-[a-z]+)*-radius:\s*([^;]+);/g)].map(([, value]) => ({
          where: `${file} ${selector}`,
          value: value.trim(),
        }))
      )
    )
    expect(corners.length).toBeGreaterThan(30)
    expect(corners.filter(({ value }) => value !== '50%' && !/^var\(--radius-(sm|md|lg)\)$/.test(value))).toEqual([])
  })
})

/** A colour or radius token's value in a theme, `var()`s followed into the shared tokens. */
function resolved(theme: 'dark' | 'light', name: string): string {
  const shared = readFileSync(join(process.cwd(), '../../packages/shared/src/theme/tokens.css'), 'utf8')
  const find = (sheet: string, selector: string) => {
    const start = sheet.indexOf(`${selector} {`)
    return sheet.slice(start, sheet.indexOf('\n}', start)).match(new RegExp(`${name}\\s*:\\s*([^;]+);`))?.[1].trim()
  }
  const selectors = theme === 'light' ? [':root[data-theme="light"]', ':root'] : [':root']
  const value = [css, shared].flatMap((sheet) => selectors.map((s) => find(sheet, s))).find(Boolean)
  expect(value, `${theme} ${name}`).toBeTruthy()
  const reference = (value as string).match(/^var\((--[a-z-]+)\)$/)
  return reference ? resolved(theme, reference[1]) : (value as string)
}

/** Every stylesheet under `src`, from the package root. */
function cssFiles(dir = join(process.cwd(), 'src')): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return cssFiles(path)
    return entry.name.endsWith('.css') ? [relative(process.cwd(), path)] : []
  })
}

/** A stylesheet's rules, comments dropped: selector to declarations (the last wins). */
function rulesOf(file: string): Map<string, string> {
  const text = readFileSync(join(process.cwd(), file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  return new Map([...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]))
}
