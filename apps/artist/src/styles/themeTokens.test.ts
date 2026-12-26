// ESCSUITE-421: the contrast the theme tokens promise, pinned numerically in
// both palettes so an edit to a token cannot reopen a failure silently.
//
// The light --text-muted was #718096, under 4.5:1 on every light surface but
// white, and --accent-primary as a focus border was 2.57:1 on the light
// --bg-secondary, under WCAG 1.4.11's 3:1. The e2e axe audit
// (apps/e2e/tests/accessibility/core.spec.ts) sees the text but not the focus
// borders: axe does not judge non-text contrast.
//
// This reads the stylesheet off disk rather than importing it: Vite hands a
// `.css` import to its CSS pipeline, and jsdom applies no stylesheets anyway.
// Vitest's cwd is the package root. Same approach as CRAFT's
// src/themeTokens.test.ts.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

// Comments are stripped first: the token comments name other tokens, and one
// written as `--name: ...` must not read as a declaration.
const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

// The accent and the corners come from the tokens the three apps share
// (ESCSUITE-544), so a token here can be a var() on one there.
const sharedCss = readFileSync(join(process.cwd(), '../../packages/shared/src/theme/tokens.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

const DARK = ':root'
const LIGHT = ':root[data-theme="light"]'

/** The `--name: value` declarations directly inside one selector's block. */
function tokensIn(selector: string, sheet = css): Map<string, string> {
  const start = sheet.indexOf(`${selector} {`)
  expect(start, `no \`${selector}\` block in the stylesheet`).toBeGreaterThan(-1)
  const block = sheet.slice(start, sheet.indexOf('\n}', start))
  const tokens = new Map<string, string>()
  for (const [, name, value] of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(name, value.trim())
  }
  return tokens
}

/** A token's value in a palette, var()s followed; the light one inherits what it leaves out. */
function resolved(selector: string, name: string): string {
  const value = [css, sharedCss]
    .flatMap((sheet) => [tokensIn(selector, sheet).get(name), tokensIn(DARK, sheet).get(name)])
    .find(Boolean)
  expect(value, `${selector} ${name}`).toBeTruthy()
  const reference = (value as string).match(/^var\((--[a-z-]+)\)$/)
  return reference ? resolved(selector, reference[1]) : (value as string)
}

/** A colour token's `#rrggbb` in a palette. */
function token(selector: string, name: string): string {
  const value = resolved(selector, name)
  expect(value, `${selector} ${name}`).toMatch(/^#[0-9a-f]{6}$/i)
  return value
}

/** WCAG 2 relative luminance of a `#rrggbb` colour. */
function relativeLuminance(hex: string): number {
  const channel = (i: number) => {
    const s = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2)
}

/** WCAG 2 contrast ratio between two `#rrggbb` colours. */
function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (lighter + 0.05) / (darker + 0.05)
}

const SURFACES = ['--bg-primary', '--bg-secondary', '--bg-tertiary', '--bg-hover']

describe('ESCAPEARTIST theme tokens', () => {
  it('checks its own arithmetic against a known pair', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5)
    expect(contrastRatio('#718096', '#f5f7fa')).toBeCloseTo(3.74, 2)
  })

  for (const palette of [DARK, LIGHT]) {
    it(`keeps --text-muted at 4.5:1 on every surface (${palette})`, () => {
      const muted = token(palette, '--text-muted')
      for (const surface of SURFACES) {
        expect(
          contrastRatio(muted, token(palette, surface)),
          `${palette} --text-muted on ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    })

    it(`keeps --accent-text at 4.5:1 on every surface (${palette})`, () => {
      const accentText = token(palette, '--accent-text')
      for (const surface of SURFACES) {
        expect(
          contrastRatio(accentText, token(palette, surface)),
          `${palette} --accent-text on ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    })

    it(`keeps --accent-ring at 3:1 on every surface (${palette})`, () => {
      const ring = token(palette, '--accent-ring')
      for (const surface of SURFACES) {
        expect(
          contrastRatio(ring, token(palette, surface)),
          `${palette} --accent-ring on ${surface}`
        ).toBeGreaterThanOrEqual(3)
      }
    })

    // ESCSUITE-422: the selected clip's ring sits on the timeline's own
    // surfaces, which are not among the four above.
    it(`keeps --accent-ring at 3:1 on the timeline (${palette})`, () => {
      const ring = token(palette, '--accent-ring')
      for (const surface of ['--timeline-bg', '--timeline-track-bg']) {
        expect(
          contrastRatio(ring, token(palette, surface)),
          `${palette} --accent-ring on ${surface}`
        ).toBeGreaterThanOrEqual(3)
      }
    })

    it(`keeps --accent-on-fill at 4.5:1 on the --accent-primary fill (${palette})`, () => {
      expect(
        contrastRatio(token(palette, '--accent-on-fill'), token(palette, '--accent-primary'))
      ).toBeGreaterThanOrEqual(4.5)
    })
  }

  it('keeps the light --text-muted lighter than --text-secondary, so the two still read as two', () => {
    const white = token(LIGHT, '--bg-primary')
    expect(contrastRatio(token(LIGHT, '--text-muted'), white)).toBeLessThan(
      contrastRatio(token(LIGHT, '--text-secondary'), white)
    )
  })

  // ESCSUITE-421 moved the preview placeholder off --text-muted: it sits on
  // .videoWrapper's hard-coded #111 in both themes. ESCSUITE-422 pins the pair.
  it('keeps the preview placeholder at 4.5:1 on its own dark box, in both themes', () => {
    const preview = moduleCss('src/components/Preview/PreviewPlayer.module.css')
    const ink = declaration(preview, '.placeholder', 'color')
    const box = declaration(preview, '.videoWrapper', 'background')
    expect(ink).toMatch(/^#[0-9a-f]{6}$/i)
    expect(box).toMatch(/^#[0-9a-f]{3}([0-9a-f]{3})?$/i)
    expect(contrastRatio(ink, expandHex(box))).toBeGreaterThanOrEqual(4.5)
  })
})

/**
 * ESCSUITE-544: the accent and the square corners are the hub's, read from the
 * tokens the three apps share. The contrast tests above and below judge the
 * resolved colours.
 */
describe('the shared accent and corners', () => {
  const ALIASES: [string, string][] = [
    ['--accent-primary', '--suite-accent'],
    ['--accent-text', '--suite-accent'],
    ['--accent-ring', '--suite-accent'],
    ['--accent-fill-hover', '--suite-accent-hover'],
    ['--accent-on-fill', '--suite-accent-on-fill'],
    ['--accent-on-dark', '--suite-accent-on-dark'],
    ['--accent-on-picture', '--suite-accent-deep'],
    ['--timeline-clip-selected', '--suite-accent-deep'],
    ['--radius-sm', '--suite-radius'],
    ['--radius-md', '--suite-radius'],
    ['--radius-lg', '--suite-radius'],
  ]

  it('reads each one from the shared tokens, once for both themes', () => {
    for (const [name, shared] of ALIASES) {
      expect(tokensIn(DARK).get(name), name).toBe(`var(${shared})`)
      expect(tokensIn(LIGHT).has(name), `${name} in the light block`).toBe(false)
    }
  })

  it('resolves them to the design system teal and square corners', () => {
    expect(token(DARK, '--accent-primary')).toBe('#6cc7c9')
    expect(token(LIGHT, '--accent-primary')).toBe('#0f6b70')
    for (const palette of [DARK, LIGHT]) {
      for (const name of ['--radius-sm', '--radius-md', '--radius-lg']) expect(resolved(palette, name), name).toBe('0')
    }
  })

  // An accent tint behind accent text: the storage buttons' hover, on the plain
  // storage bar.
  for (const palette of [DARK, LIGHT]) {
    it(`keeps --accent-text at 4.5:1 on the accent's own 10% tint (${palette})`, () => {
      const tint = over(token(palette, '--accent-primary'), 0.1, token(palette, '--bg-tertiary'))
      expect(contrastRatio(token(palette, '--accent-text'), tint)).toBeGreaterThanOrEqual(4.5)
    })

    // The badge lies over a thumbnail, so what is under its last 10% can be anything.
    it(`keeps the audio badge's label at 4.5:1 over any thumbnail (${palette})`, () => {
      const badge = declaration(moduleCss('src/components/VideoUploader.module.css'), '.audioBadge', 'background')
      expect(badge).toBe('color-mix(in srgb, var(--accent-primary) 90%, transparent)')
      for (const under of ['#000000', '#ffffff']) {
        const fill = over(token(palette, '--accent-primary'), 0.9, under)
        expect(contrastRatio(token(palette, '--accent-on-fill'), fill), under).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  // The keyframe panel, the preview box and the loading scrim are dark in both
  // themes, where the light theme's accent would be 2.8:1.
  it('paints the parts that are dark in both themes with --accent-on-dark', () => {
    const PARTS: [string, string, string][] = [
      ['src/components/KeyframePanel/KeyframePanel.module.css', '.panel :focus-visible', 'outline-color'],
      ['src/components/KeyframePanel/KeyframeGraph.module.css', '.graph:focus-visible', 'outline'],
      ['src/components/KeyframePanel/KeyframeGraph.module.css', '.curve', 'stroke'],
      ['src/components/KeyframePanel/KeyframeGraph.module.css', '.keyframePoint.active', 'stroke'],
      ['src/components/KeyframePanel/KeyframeGraph.module.css', '.easingSelect:focus-visible', 'outline'],
      ['src/components/KeyframePanel/KeyframeTrack.module.css', '.label:focus-visible', 'outline'],
      ['src/components/KeyframePanel/ClipPreview.module.css', '.scrubberFill', 'background'],
      ['src/components/Preview/PreviewPlayer.module.css', '.spinner', 'border-top-color'],
      ['src/App.module.css', '.spinner', 'border-top-color'],
    ]
    for (const [file, selector, property] of PARTS) {
      expect(declaration(moduleCss(file), selector, property), `${file} ${selector}`).toContain('var(--accent-on-dark)')
    }
    for (const palette of [DARK, LIGHT]) {
      // The panel's greys, from its body to a selected row, and the scrubber's groove.
      for (const ground of ['#1a1a1a', '#1e1e1e', '#2a2a2a', '#2a3a2e', '#333333']) {
        expect(contrastRatio(token(palette, '--accent-on-dark'), ground), ground).toBeGreaterThanOrEqual(3)
      }
    }
  })

  // ESCSUITE-662: the browser paints a ticked checkbox, a radio and a slider in
  // its own blue unless told. The property inherits, so the root says it once.
  it('gives the native controls the accent, at the root and nowhere else', () => {
    const said = cssFiles(join(process.cwd(), 'src')).flatMap((file) =>
      [...moduleCss(file).matchAll(/([^{};]+)\{[^{}]*accent-color:\s*([^;]+);/g)].map(
        ([, selector, value]) => `${relative(process.cwd(), file)} ${selector.trim()}: ${value}`
      )
    )
    expect(said).toEqual(['src/styles/index.css :root: var(--accent-ring)'])
  })

  // ESCSUITE-662: the selection and crop frames lie over the user's picture,
  // which has no theme and can be any colour.
  it('keeps the frame over the picture at 3:1 on white, on black and on its own white handles', () => {
    for (const palette of [DARK, LIGHT]) {
      for (const under of ['#ffffff', '#000000', '#111111']) {
        expect(contrastRatio(token(palette, '--accent-on-picture'), under), `${palette} on ${under}`).toBeGreaterThanOrEqual(3)
      }
    }
    // Why it is not --accent-on-dark.
    expect(contrastRatio(token(DARK, '--accent-on-dark'), '#ffffff')).toBeLessThan(2)
  })

  // Whole values: mixed with transparent, the token no longer holds its 3:1.
  it('draws the parts of that frame the page draws in solid --accent-on-picture', () => {
    const PREVIEW = 'src/components/Preview'
    expect(declaration(moduleCss(`${PREVIEW}/CropHandles.module.css`), '.handle', 'border')).toBe('2px solid var(--accent-on-picture)')
    expect(declaration(moduleCss(`${PREVIEW}/ZoomRegion.module.css`), '.region', 'outline')).toBe('1px solid var(--accent-on-picture)')
    expect(declaration(moduleCss(`${PREVIEW}/InlineTextEditor.module.css`), '.inlineTextEditor', 'border')).toBe('1px solid var(--accent-on-picture)')
  })

  it("keeps a selected video clip's white name at 4.5:1 on its fill, in both themes", () => {
    for (const palette of [DARK, LIGHT]) {
      expect(contrastRatio('#ffffff', token(palette, '--timeline-clip-selected')), palette).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('spells the old blues in no stylesheet', () => {
    const OLD = /#(?:4a9eff|3a8eef|3a7bc8|155fb8|2378d8|2196f3)|rgba\(\s*(?:74\s*,\s*158\s*,\s*255|33\s*,\s*150\s*,\s*243)/gi
    const found = cssFiles(join(process.cwd(), 'src')).flatMap((file) =>
      moduleCss(file)
        .split('\n')
        .filter((line) => line.match(OLD))
        .map((line) => line.trim())
    )
    expect(found).toEqual([])
  })

  it('draws every corner from a radius token, or as a circle', () => {
    const corners = cssFiles(join(process.cwd(), 'src')).flatMap((file) =>
      [...moduleCss(file).matchAll(/border(?:-[a-z]+)*-radius\s*:\s*([^;]+);/g)].map(([, value]) => ({
        file: relative(process.cwd(), file),
        value: value.trim(),
      }))
    )
    expect(corners.length).toBeGreaterThan(100)
    expect(corners.filter(({ value }) => value !== '50%' && !/^var\(--radius-(sm|md|lg)\)$/.test(value))).toEqual([])
  })
})

/**
 * ESCSUITE-422: every accent fill in ARTIST's stylesheets, read rule by rule.
 * White on the dark theme's --accent-primary (#6cc7c9) is 1.97:1 (2.75:1 on the
 * blue it was until ESCSUITE-544), under both 4.5:1 for text and 3:1 for an
 * icon, and a label that sat on the fill white had been missed rule
 * by rule (#275, ESCSUITE-421, the play button and the pressed inspector
 * buttons here). The ink on an accent fill is --accent-on-fill, in both
 * themes (dark ink on the light teal, white on the dark one), and so is the ink
 * on the one hover fill the stylesheets use.
 */
describe('accent fills across the stylesheets', () => {
  const ACCENT_FILL = /background(?:-color)?\s*:\s*(?:var\(--accent-primary\)|var\(--accent-fill-hover\)|color-mix\(in srgb, var\(--accent-primary\) 90%)/i
  const WHITE_INK = /(?:^|[;{\s])color\s*:\s*(?:white|#fff(?:fff)?)\s*(?:!important)?\s*(?:;|$)/i

  const rules = cssFiles(join(process.cwd(), 'src')).flatMap((file) =>
    [...moduleCss(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
      where: `${relative(process.cwd(), file)} ${selector.trim()}`,
      body,
    }))
  )

  it('reads the stylesheets it means to', () => {
    expect(rules.filter((r) => ACCENT_FILL.test(r.body)).length).toBeGreaterThan(20)
  })

  it('draws no white label on an accent fill', () => {
    const whiteOnAccent = rules
      .filter((r) => ACCENT_FILL.test(r.body) && WHITE_INK.test(r.body))
      .map((r) => r.where)
    expect(whiteOnAccent).toEqual([])
  })

  it('uses one hover fill, which keeps --accent-on-fill at 4.5:1', () => {
    // var(--accent-hover, ...) names a token that does not exist here.
    expect(rules.filter((r) => /--accent-hover/.test(r.body)).map((r) => r.where)).toEqual([])
    for (const palette of [DARK, LIGHT]) {
      expect(contrastRatio(token(palette, '--accent-on-fill'), token(palette, '--accent-fill-hover'))).toBeGreaterThanOrEqual(4.5)
    }
  })
})

/**
 * ESCSUITE-436: "Remove silences" painted its refused alert and an invalid
 * field's border in a hard-coded #f87171, 2.57:1 as text on the light dialog
 * (--bg-secondary) and 2.3:1 as a border on the light field (--bg-tertiary).
 * Both take --danger-ink. Its Remove all hover and the transcribe notice's
 * Download hover were a hard-coded blue; they take --accent-fill-hover.
 */
describe('Remove silences and the transcribe notice', () => {
  const DIALOG = 'src/components/SilenceDialog.module.css'
  const TRANSCRIBE = 'src/components/Timeline/TranscribeControl.module.css'

  it('paints the refused alert and the invalid border with --danger-ink', () => {
    expect(declaration(moduleCss(DIALOG), '.error', 'color')).toBe('var(--danger-ink)')
    expect(declaration(moduleCss(DIALOG), ".input[aria-invalid='true']", 'border-color')).toBe('var(--danger-ink)')
  })

  it('paints the accent buttons\' hover fills with --accent-fill-hover', () => {
    expect(declaration(moduleCss(DIALOG), '.removeButton:hover:not(:disabled)', 'background')).toBe('var(--accent-fill-hover)')
    expect(declaration(moduleCss(TRANSCRIBE), '.primary:hover', 'background')).toBe('var(--accent-fill-hover)')
  })

  for (const palette of [DARK, LIGHT]) {
    it(`keeps --danger-ink at 4.5:1 as text on every surface, so 3:1 as the field's edge too (${palette})`, () => {
      const danger = token(palette, '--danger-ink')
      for (const surface of SURFACES) {
        expect(contrastRatio(danger, token(palette, surface)), `${palette} --danger-ink on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  it('measured #f87171 under AA on the light dialog and field, which is why it is swapped', () => {
    expect(contrastRatio('#f87171', token(LIGHT, '--bg-secondary'))).toBeCloseTo(2.58, 2)
    expect(contrastRatio('#f87171', token(LIGHT, '--bg-tertiary'))).toBeLessThan(3)
  })
})

/**
 * ESCSUITE-423: the progress fills and slider thumbs are graphical objects
 * that show state (how far an export or upload has got, where a slider is),
 * so WCAG 1.4.11 asks 3:1 of them against what they sit on. The blue accent
 * was 1.87-2.32:1 on the light tracks, so they take --accent-ring.
 */
describe('progress fills and slider thumbs', () => {
  // [stylesheet, selector, the track token it runs on]
  const PARTS: [string, string, string][] = [
    ['src/components/VideoUploader.module.css', '.progressFill', '--border-color'],
    ['src/components/VideoUploader.module.css', '.storageProgressFill', '--border-color'],
    ['src/components/Export/ExportDialog.module.css', '.progressFill', '--bg-tertiary'],
    ['src/styles/index.css', '.progress-bar-fill', '--bg-tertiary'],
    ['src/components/Timeline/Timeline.module.css', '.trackVolumeSlider::-webkit-slider-thumb', '--bg-hover'],
    ['src/components/Timeline/Timeline.module.css', '.trackVolumeSlider::-moz-range-thumb', '--bg-hover'],
    ['src/components/ClipEditor/ClipEditor.module.css', '.transformRow input[type="range"]::-webkit-slider-thumb', '--bg-tertiary'],
    ['src/components/ClipEditor/ClipEditor.module.css', '.transformRow input[type="range"]::-moz-range-thumb', '--bg-tertiary'],
  ]

  for (const [file, selector] of PARTS) {
    it(`paints ${selector} in ${file.split('/').pop()} with --accent-ring`, () => {
      expect(declaration(moduleCss(file), selector, 'background')).toBe('var(--accent-ring)')
    })
  }

  for (const palette of [DARK, LIGHT]) {
    it(`keeps --accent-ring at 3:1 on every track they run on (${palette})`, () => {
      const ring = token(palette, '--accent-ring')
      for (const track of new Set(PARTS.map(([, , t]) => t))) {
        expect(contrastRatio(ring, token(palette, track)), `${palette} --accent-ring on ${track}`).toBeGreaterThanOrEqual(3)
      }
    })
  }

  it('pins the light pairs it was measured at', () => {
    const ring = token(LIGHT, '--accent-ring')
    expect(contrastRatio(ring, token(LIGHT, '--border-color'))).toBeCloseTo(4.24, 2)
    expect(contrastRatio(ring, token(LIGHT, '--bg-tertiary'))).toBeCloseTo(5.27, 2)
    expect(contrastRatio(ring, token(LIGHT, '--bg-hover'))).toBeCloseTo(4.84, 2)
    // What they were on the blue accent.
    expect(contrastRatio('#4a9eff', token(LIGHT, '--border-color'))).toBeLessThan(3)
  })
})

/**
 * ESCSUITE-425: when storage is nearly full the media library's storage bar
 * tints its panel orange (rgba(255, 152, 0, 0.15) over the surface behind it)
 * and drew its text and fill in a hard-coded #ff9800: 1.8:1 as text on the
 * light panel, 1.46:1 as a fill on the light --border-color track. Both take
 * --warning-ink now.
 */
describe('the storage-nearly-full warning', () => {
  const UPLOADER = 'src/components/VideoUploader.module.css'

  it('paints the warning text, fill and Clear Unused hover with --warning-ink', () => {
    const sheet = moduleCss(UPLOADER)
    expect(declaration(sheet, '.storageWarning .storageInfo', 'color')).toBe('var(--warning-ink)')
    expect(declaration(sheet, '.storageWarning .storageProgressFill', 'background')).toBe('var(--warning-ink)')
    expect(declaration(sheet, '.storageClearButton.clearUnused:hover', 'color')).toBe('var(--warning-ink)')
    expect(declaration(sheet, '.storageWarning', 'background')).toBe('rgba(255, 152, 0, 0.15)')
  })

  for (const palette of [DARK, LIGHT]) {
    it(`keeps --warning-ink at 4.5:1 as text on the tinted panel and 3:1 on its track (${palette})`, () => {
      const ink = token(palette, '--warning-ink')
      // The bar sits in the media library panel (--bg-secondary); the other
      // two are the surfaces a panel can be. Not --bg-hover: nothing hovers
      // under it.
      for (const surface of ['--bg-primary', '--bg-secondary', '--bg-tertiary']) {
        const panel = over('#ff9800', 0.15, token(palette, surface))
        expect(contrastRatio(ink, panel), `${palette} --warning-ink on the tint over ${surface}`).toBeGreaterThanOrEqual(4.5)
        // The Clear Unused hover adds a 0.1 tint on top of the panel.
        expect(
          contrastRatio(ink, over('#ff9800', 0.1, panel)),
          `${palette} --warning-ink on the Clear Unused hover over ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrastRatio(ink, token(palette, '--border-color')), `${palette} --warning-ink on its track`).toBeGreaterThanOrEqual(3)
    })
  }

  // ESCSUITE-426: the bar's buttons. Clear All / Remove hover paints its
  // label --danger-ink on a rgba(244, 67, 54, 0.1) tint, over the plain bar
  // (--bg-tertiary) or over the warning tint; on the warning tint the labels
  // at rest take --text-secondary.
  it('paints the Clear All hover with --danger-ink and the warning-state labels with --text-secondary', () => {
    const sheet = moduleCss(UPLOADER)
    expect(declaration(sheet, '.storageClearButton.clearAll:hover', 'color')).toBe('var(--danger-ink)')
    expect(declaration(sheet, '.storageClearButton.clearAll:hover', 'background')).toBe('rgba(244, 67, 54, 0.1)')
    expect(
      declaration(sheet, '.storageWarning .storageClearButton,\n.storageWarning .orphanedImports', 'color')
    ).toBe('var(--text-secondary)')
  })

  for (const palette of [DARK, LIGHT]) {
    it(`keeps the storage bar's button labels at 4.5:1, hovered too (${palette})`, () => {
      const danger = token(palette, '--danger-ink')
      const plainBar = token(palette, '--bg-tertiary')
      expect(contrastRatio(danger, over('#f44336', 0.1, plainBar)), `${palette} Clear All hover, plain bar`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token(palette, '--text-muted'), plainBar), `${palette} labels at rest, plain bar`).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(token(palette, '--warning-ink'), over('#ff9800', 0.1, plainBar)),
        `${palette} Clear Unused hover, plain bar`
      ).toBeGreaterThanOrEqual(4.5)
      for (const surface of ['--bg-primary', '--bg-secondary', '--bg-tertiary']) {
        const panel = over('#ff9800', 0.15, token(palette, surface))
        expect(
          contrastRatio(token(palette, '--text-secondary'), panel),
          `${palette} labels at rest on the warning tint over ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          contrastRatio(danger, over('#f44336', 0.1, panel)),
          `${palette} Clear All hover on the warning tint over ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  // ESCSUITE-468: the line saying whether the browser will keep the library.
  // --text-muted on the plain bar, --text-secondary on the warning tint.
  it('paints the persistence line with --text-muted, and --text-secondary on the warning tint', () => {
    const sheet = moduleCss(UPLOADER)
    expect(declaration(sheet, '.storagePersistence', 'color')).toBe('var(--text-muted)')
    expect(declaration(sheet, '.storageWarning .storagePersistence', 'color')).toBe('var(--text-secondary)')
  })

  for (const palette of [DARK, LIGHT]) {
    it(`keeps the persistence line at 4.5:1 on the plain bar and the warning tint (${palette})`, () => {
      expect(
        contrastRatio(token(palette, '--text-muted'), token(palette, '--bg-tertiary')),
        `${palette} persistence line, plain bar`
      ).toBeGreaterThanOrEqual(4.5)
      for (const surface of ['--bg-primary', '--bg-secondary', '--bg-tertiary']) {
        expect(
          contrastRatio(token(palette, '--text-secondary'), over('#ff9800', 0.15, token(palette, surface))),
          `${palette} persistence line on the warning tint over ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  it('measured --text-muted under 4.5:1 on the dark warning tint, which is why it is swapped', () => {
    expect(contrastRatio(token(DARK, '--text-muted'), over('#ff9800', 0.15, token(DARK, '--bg-secondary')))).toBeLessThan(4.5)
  })

  it('keeps the dark theme as it was', () => {
    expect(token(DARK, '--warning-ink')).toBe('#ff9800')
  })
})

/** `top` at `alpha` composited over the opaque `bottom`. */
function over(top: string, alpha: number, bottom: string): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  return `#${[0, 1, 2]
    .map((i) => Math.round(channel(top, i) * alpha + channel(bottom, i) * (1 - alpha)))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`
}

/** A stylesheet's text with its comments removed. */
function moduleCss(file: string): string {
  return readFileSync(file.startsWith('/') ? file : join(process.cwd(), file), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
  )
}

/** Every `.css` file under `dir`. */
function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return cssFiles(path)
    return entry.name.endsWith('.css') ? [path] : []
  })
}

/** One declaration's value in the block whose selector is exactly `selector`. */
function declaration(cssText: string, selector: string, property: string): string {
  const block = [...cssText.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) => sel.trim() === selector)
  expect(block, `no \`${selector}\` block`).toBeTruthy()
  const match = (block as RegExpMatchArray)[2].match(new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+);`))
  expect(match, `no \`${property}\` in \`${selector}\``).toBeTruthy()
  return (match as RegExpMatchArray)[1].trim()
}

/** `#abc` to `#aabbcc`; a six-digit colour is returned as it is. */
function expandHex(hex: string): string {
  return hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex
}
