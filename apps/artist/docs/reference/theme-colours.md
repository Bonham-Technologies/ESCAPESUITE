# Theme colour tokens and their contrast

`src/styles/index.css` holds both palettes: `:root` is the dark one, and `:root[data-theme="light"]`
overrides it. A colour token left out of the light block is inherited from the dark one, so a token
added to `:root` alone ships a value tuned for navy surfaces onto near-white ones. Give every new
colour token a light value, or say in a comment why it needs none.

## The accent and the corners are the suite's (ESCSUITE-544)

`index.css` imports `@escapesuite/shared/theme/tokens.css`, which the hub and ESCAPECRAFT read too:
the design system's teal, its hover shade, the ink on both, and square corners. The `--accent-*`
tokens and `--radius-*` below are `var()`s on it. The shared file has the light values, so the light
block here does not restate them. The accent tokens keep their separate names because each has its
own role and promise. Every rectangle's corner is a `--radius-*` token (0) and every real circle is
`50%`; the test fails on any other `border-radius`. A radius drawn into the user's picture (a
rounded mask, a webcam overlay) is project data, not one of these.

Two places take the deep teal `--suite-accent-deep` (`#0f6b70`) in both themes (ESCSUITE-662),
because what is next to them does not follow the theme:

- **The frame over the picture** (`--accent-on-picture`): the selection box and its handles, crop
  mode's edge and handles, the zoom region's outline and the inline text box. A screen recording is
  mostly white and a video can be mostly black, and the deep teal is 6.25:1 on white (so on the
  white handles too) and 3.36:1 on black, where the dark theme's teal is 1.97:1 on white. The
  canvas can't read a custom property, so `selectionOverlay.ts` and `cropOverlay.ts` take
  `CHROME_COLOR` from `components/Preview/chromeColor.ts`; `chromeColor.test.ts` ties it to the
  token and checks that only the preview imports the modules that draw it, so it can't reach an
  export.
- **A selected video clip's fill** (`--timeline-clip-selected`), under the white clip name:
  6.25:1, where `#4a9eff` was 2.75:1. The other kinds of clip keep their own colours.

Native checkboxes, radios and sliders take the accent from one `accent-color: var(--accent-ring)`
on `:root`; it inherits, so no component sets it. The browser picks the tick's colour from the
accent: in Chromium a dark grey tick on the dark theme's teal and a white one on the light theme's,
5.7:1 and 6.25:1 (`apps/e2e/tests/regressions/ESCSUITE-662.spec.ts` measures it).

Not the accent, though they look near the blue it was: the waveform on a video clip, the generated
audio thumbnail (stored with the import and written into saved project files), and the marquee's
`rgba(59, 130, 246)`.

## What each token promises

Every pair below is pinned numerically in `src/styles/themeTokens.test.ts`, in both palettes.

| Token | Use it for | Dark | Light | Promise |
|---|---|---|---|---|
| `--text-muted` | The quietest text: labels, metadata, hints | `#8f8fa2` | `#576375` | 4.5:1 on all four surfaces |
| `--accent-text` | Accent-coloured text (headings, the active tab) | `#6cc7c9` | `#0f6b70` | 4.5:1 on all four surfaces |
| `--accent-ring` | An edge that carries meaning: focus, a pressed button, the selected clip, a drop target; and a graphical object that shows state: a progress fill, a slider thumb | `#6cc7c9` | `#0f6b70` | 3:1 on all four surfaces, both timeline surfaces and `--border-color` (WCAG 1.4.11) |
| `--accent-on-fill` | Text or icons on an `--accent-primary` fill | `#0f1113` | `#ffffff` | 4.5:1 on the fill and on the hover fill |
| `--accent-fill-hover` | An `--accent-primary` fill under the pointer | `#8fd6d8` | `#0b5357` | `--accent-on-fill` at 4.5:1 on it |
| `--accent-on-dark` | The accent on a part that is dark in both themes | `#6cc7c9` | `#6cc7c9` | 3:1 on the keyframe panel's greys |
| `--accent-on-picture` | The frame over the user's picture | `#0f6b70` | `#0f6b70` | 3:1 on white and on black |
| `--accent-primary` | Fills, and borders that only decorate | `#6cc7c9` | `#0f6b70` | None as text or as a focus indicator |
| `--warning-ink` | The warning colour as text or a state graphic: the storage-nearly-full text and fill, the Clear Unused hover | `#ff9800` | `#924600` | 4.5:1 as text on the orange-tinted warning panel, 3:1 on `--border-color` |
| `--danger-ink` | The danger colour as text: the storage bar's Clear All / Remove hover, Remove silences' refused alert; and the edge of a field that does not read | `#ff8a80` | `#a81b1b` | 4.5:1 on the hover's red tint, over the plain bar and the warning tint; 4.5:1 on all four surfaces |

The four surfaces are `--bg-primary`, `--bg-secondary`, `--bg-tertiary` and `--bg-hover`.

Measured ratios:

| Pair | primary | secondary | tertiary | hover |
|---|---|---|---|---|
| light `--text-muted` `#576375` (was `#718096`) | 6.09 (4.02) | 5.68 (3.74) | 5.13 (3.38) | 4.72 (3.11) |
| light accent `#0f6b70` | 6.25 | 5.83 | 5.27 | 4.84 |
| dark accent `#6cc7c9` | 8.65 | 8.06 | 9.65 | 7.49 |

`--accent-on-fill` is 9.60:1 on the dark theme's fill and 11.51:1 on its hover fill, 6.25:1 and
8.79:1 in the light one. The accent is 6.97:1 (dark) and 4.24:1 (light) on `--border-color`.

The light `--text-muted` is `#718096`'s hue and saturation at a lower lightness, and stays lighter
than `--text-secondary` (`#4a5568`, 7.53:1 on white) so the two still read as two levels.

## Rules

- **Text or an icon on an accent fill takes `--accent-on-fill`, never white, in both themes.**
  It is white in the light theme, but white is 1.97:1 on the dark theme's teal. The play button, the
  pressed inspector buttons (B / I, lock, no-fill, keyframe editor, reset), their badges, the media
  library's Add and audio badge, the mobile inspector toggle and the hover fills of Add overlay
  and Set all take it. `themeTokens.test.ts` reads every rule and fails on a white label beside an
  accent fill. Where a more specific `:hover` rule would repaint the label (`.headerButton:hover`,
  `.controlButton:hover`), the accent button restates its ink under `:hover`. The one hover fill
  is `--accent-fill-hover`; there is no `--accent-hover` here.
- **An edge that carries meaning takes `--accent-ring`.** That is every `:focus`/`:focus-visible`
  border or outline, the timeline's inline track-name field, the selected and multi-selected
  clip's 2px ring, the timeline's drop preview, the media library's drop zone while a file is
  dragged over it, and the edge of a pressed button: a 1px border on the inspector's pressed
  buttons, an inset 1px ring on the borderless toolbar tools and track controls. `--accent-ring` and
  `--accent-primary` are the same teal today; only the ring promises 3:1.
- **Focus is one ring, on fields and buttons alike** (ESCSUITE-676): `index.css`'s global
  `:focus-visible`, 2px of `--accent-ring` with a 2px gap. The gap is what makes it show around a
  teal-filled button. Don't write `outline: none` unless something as clear shows the focus, as the
  clip list's active clip does: a 1px change of border colour is not enough. Where a container cuts
  the ring off (the ruler, the media library, the shortcuts sheet), set `outline-offset: -2px`; give
  a panel that scrolls `scroll-padding`, so Tab leaves room for the ring. In the keyframe panel, dark
  in both themes, the ring takes `--accent-on-dark`.
  `apps/e2e/tests/accessibility/focus-indicator.spec.ts` measures it in pixels at the Tab stops it
  reaches.
- **Left on `--accent-primary`, judged decorative or out of scope.** Hover borders that are never
  the only sign of anything (the resolution select, the keyframe editor button, the media
  library's storage buttons, Add overlay and Set, whose label and fill change too) and the export
  dialog's advanced Download button outline (its `--accent-text` label names it). The drop zone's
  plain hover shares the drag-over rule, so it takes the ring too.
- **A progress fill or a slider thumb takes `--accent-ring`** (ESCSUITE-423). They show state (how
  far an export has got, how full storage is, where a slider is), so WCAG 1.4.11 asks 3:1 against
  the track and the surface: the media library's storage track (`--border-color`), the export
  dialog's track and the inspector sliders' (`--bg-tertiary`), and the light end of the track volume
  slider's gradient (`--bg-hover`). That covers the storage and
  export fills, the global `.progress-bar-fill`, the track volume slider's thumb and the thumb of every inspector slider inside a `.transformRow`. The upload
  bar takes the ring too, for consistency, but it is not a measure: its fill is always 100% wide
  and pulses down to 50% opacity beside a "Processing..." status,
  which carries the state, as with the spinners below. The storage bar's warning state
  has its own token, `--warning-ink` (below).
- **The spinners are decorative.** The preview's spinner sits beside "Loading videos..." and the
  project-load overlay's beside "Loading project..." (that one is `aria-hidden`), so the words carry
  the state. The preview box and the overlay's 80% black scrim are dark in both themes, so both take
  `--accent-on-dark`. `index.css`'s global `.spinner` is not used by any component.
- **Warning text or a warning fill takes `--warning-ink`** (ESCSUITE-425). When storage is nearly
  full (under 100 MB left) the media library's storage bar tints its panel
  `rgba(255, 152, 0, 0.15)` and drew its text and fill in a hard-coded `#ff9800`: 1.8:1 as text on
  the light panel (`#f7e9d5` over `--bg-secondary`) and 1.46:1 as a fill on the light
  `--border-color` track. The light `#924600` is the same hue, darker: 5.17:1 on the tint over
  `--bg-tertiary`, 4.60:1 on the track. The tints and the panel's border stay on the raw orange:
  they decorate, and the words carry the state. `--accent-warning` keeps its own uses (the
  timeline's warning rings and the import notice's edge).
- **Danger as text takes `--danger-ink`; `--accent-danger` stays for fills** (ESCSUITE-426). The
  storage bar's Clear All / Remove hover painted its label `--accent-danger` on a
  `rgba(244, 67, 54, 0.1)` tint: 3.05:1 in the dark theme on the warning tint, 3.58:1 in the light
  one. `--danger-ink` is lighter in the dark theme and darker in the light one. On the dark
  theme's orange warning tint `--text-muted` is 3.9:1, so in the warning state the bar's button
  labels and the earlier-sessions note take `--text-secondary` (4.7:1 or more).
  Remove silences (ESCSUITE-436) painted its refused alert and the border of a field that does
  not read in a hard-coded `#f87171`: 2.57:1 as text on the light dialog (`--bg-secondary`) and
  2.33:1 as a border on the light field (`--bg-tertiary`), under WCAG 1.4.11's 3:1. Both take
  `--danger-ink`: 6.90:1 and 6.24:1 there in the light theme, 6.96:1 and 8.34:1 in the dark one.
- **A surface that is dark in both themes does not read theme text tokens.** The preview's empty
  and loading placeholder sits on `.videoWrapper`'s `#111`, so it hard-codes the dark `--text-muted`
  (`#8f8fa2`, 5.95:1); the light value would be 3.10:1 there. The keyframe panel is painted dark
  whatever the theme is and uses its own greys for the same reason, with `--accent-on-dark` for its
  focus rings, curve and scrubber (the light accent is 2.78:1 there).

## Tests

- `src/styles/themeTokens.test.ts`: the ratios above, from the stylesheet.
- `apps/e2e/tests/accessibility/core.spec.ts`, "ESCAPEARTIST has adequate color contrast in the
  light theme with a clip selected (ESCSUITE-421)": axe `color-contrast` over the empty editor, the
  editor with a real clip selected in the inspector, the hovered media library row, and the export
  dialog with its advanced options open, in the light theme. Only the canvas timeline is excluded.
- The same file's "the header Export button's label meets AA, hovered too": both themes, both
  states.
- The same file's "accent-filled controls keep their labels and edges readable (ESCSUITE-422)":
  both themes, from computed styles (axe judges text only): the play icon on its fill and hover
  fill (3:1), the pressed B button's label (4.5:1, hovered too) and its edge or fill on its
  surface (3:1), the active tool's icon and edge, and the selected clip's ring on its track.
- The same file's "the export progress fill and the inspector's slider thumbs stand out from
  their tracks (ESCSUITE-423)": both themes, from computed styles. The thumb is a pseudo-element
  `getComputedStyle` cannot read, so the test resolves the stylesheet rule that paints it in the
  live theme. `themeTokens.test.ts` pins each fill and thumb to `--accent-ring` and the ring on
  every track they run on.
- The same file's "the storage-nearly-full warning stays readable (ESCSUITE-425)": both themes,
  with `navigator.storage.estimate` reporting 950 MB used of 1000 MB. axe `color-contrast` over
  the storage bar, and the warning fill on its track from computed styles.
- The same file's "the storage bar's buttons stay readable, hovered too (ESCSUITE-426)": both
  themes, plain and nearly full, with one imported file not on the timeline so Clear All is
  enabled and Clear Unused shows; axe `color-contrast` at rest and with each button hovered.
- The same file's "the Remove silences dialog stays readable, refused and with a field invalid
  (ESCSUITE-436)": both themes, a seeded separate-tracks take with its microphone track locked so
  Remove all is disabled and the dialog says why (ESCSUITE-449), and Minimum gap set out of range;
  axe `color-contrast` over the dialog at rest, the invalid border (3:1) against the field and the
  dialog from computed styles, then, with the track unlocked and the dialog opened again, with
  Remove all hovered.
- The same file's "the transcribe language-pack notice stays readable, hovered too
  (ESCSUITE-436)": both themes, with the Web Speech API and a Chrome brand stubbed
  (`utils/speechStub.ts`) answering `downloadable`; axe `color-contrast` over the notice at rest
  and with Download language pack hovered.
