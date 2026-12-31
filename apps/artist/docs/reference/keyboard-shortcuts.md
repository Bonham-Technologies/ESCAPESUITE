<!-- Moved verbatim from apps/artist/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Keyboard shortcuts (ESCSUITE-247)

Two `window` listeners own the editor's keys: the cascade in `app/useAppKeyboardShortcuts.ts` and the
transport in `components/Preview/PlaybackControls.tsx` (Space, the arrows, Home, End). Three rules:

- **The typing guard exempts text entry only.** `isTextEntryTarget(target)` (exported from the hook's
  module and reused by `PlaybackControls`) is true for a `textarea`, a contenteditable element and an
  `input` whose `type` is text-like (`text`, `search`, `url`, `email`, `password`, `number`, `tel`).
  A range, checkbox, radio, colour, file or button input and a `select` no longer swallow the cascade,
  so Ctrl+Z works right after a slider, select or checkbox edit (a focused select
  therefore loses letter type-ahead to the tool keys). The transport additionally keeps
  ignoring every `input` and `select` for the arrows and Space: an arrow on a slider moves the slider.
- **Chords compare the letter case-insensitively** (`e.key.toLowerCase()`), because Caps Lock, and Shift
  on Windows/Linux, report `'Z'`. Shift stays a separate discriminator, so every chord except redo also refuses it
  (`!e.shiftKey`): Ctrl+Shift+C/V/D/S/O/E/B/M stay the browser's on every platform (on macOS Cmd+Shift+letter already
  arrived lower-case, so this also makes them inert there, consistently). redo is `z` + Shift, and
  `'M'` + Shift is its own shortcut (next marker) beside `m`, tested by `shiftKey` and not by the
  letter's case. The single-key shortcuts keep exactly the
  cases they accepted (`v`/`V`, `b`/`B`; `k`, `s`, `c`, `m`, `i`, `o` lowercase only) — widening them is a
  product change.
- **Space belongs to the focused control.** `PlaybackControls` leaves Space alone when the target
  matches `button, [role="button"], a[href]` (a select or contenteditable never gets that far: the typing guard returns first), so the browser's own click
  fires instead of a play/pause; it stays the transport's key on the canvas, the timeline and body. The
  twin of ESCAPECRAFT's `spaceBelongsToTarget` (ESCSUITE-185).
  A control the mouse focused does not keep Space (ESCSUITE-270): a button clicked with the mouse holds focus,
  and Space would press it a second time. `Preview/focusModality.ts` records the modality with
  capture-phase listeners on `window` (`pointerdown` arms, `keydown` disarms, `focusin` consumes; a window `blur`
  keeps the answer for when the window comes back, as after the file chooser, ESCSUITE-745), installed by
  `PlaybackControls`; `:focus-visible` cannot be read because Chromium turns it on for the Space keystroke itself
  before any handler runs. ESCAPECRAFT's player is left as it is: three buttons, no toolbar, and its Space rule is
  ESCSUITE-185's own.

**← and → step one frame, Shift+← and Shift+→ one second** (ESCSUITE-670; before it, the plain arrows
moved a second and no key reached a frame). The previous and next frame buttons do the same, Shift+click
included. A project has no frame rate of its own, so a frame is the video exports'
(`VIDEO_EXPORT_FRAME_RATE`, 30 a second), as it is for Alt+← → on a clip. `Preview/frameStep.ts` works each
step out from the frame's number (n / rate), so a step from between two frames lands on one, any count of
steps drifts by nothing, and a time within half a millisecond of a frame counts as on it. The transport
clamps to 0 and the timeline's end; from an end that is on no frame, ← goes to the last frame before it. A
step reads the playhead from the store at the keydown, so a held key loses no repeat to a render that has
not happened yet, and one pressed while playing pauses first (`flushSync`) and steps from the frame on
screen. The picture follows each step: see "An exact seek" in [`preview.md`](preview.md). The keyframe
graph, the crop handles and the entered clip list still claim their own arrows before `window` sees them;
the clip list leaves Shift+← → to the transport.

**The shortcut sheet may list only keys something binds.** `BOUND_SINGLE_KEYS` (the hook) and
`TRANSPORT_KEYS` (`Preview/transportKeys.ts`) are the key tables; `KeyboardShortcuts.test.tsx` fails
if a single-key row is in neither, unless its group is the Keyframe Graph's or the Timeline Clips' (whose keys the
focused widget binds: see [`timeline.md`](timeline.md), and `Timeline.keyboard.test.tsx` presses every row), and the hook's test proves every
`BOUND_SINGLE_KEYS` entry is claimed. `TRANSPORT_SHIFT_KEYS` is the transport's table
of keys it also binds with Shift, ← and → (ESCSUITE-670). The sheet once listed J/K/L playback keys and a loop toggle that
never existed. The same rule covers chords (ESCSUITE-269): `BOUND_CHORDS` (the hook) lists every
Ctrl/Cmd chord the cascade binds, redo's Shift spelling as its own entry; the sheet test fails on a
Ctrl/⌘ row outside it and `FileMenu.test.tsx` fails on a menu hint outside it, and the hook's test proves
each entry is claimed. The sheet and the menu once showed `Ctrl+N` for New Project, which nothing bound and
which Chromium/Edge keep for a new window (a page cannot claim it), so both lost it; the menu item keeps its
label and shows no hint. Add a chord to the table when you bind one, and never one the browser reserves.

**Shift+letter keys (ESCSUITE-568).** `BOUND_SHIFT_KEYS` (the hook) lists the Shift+letter keys the
cascade binds with no Ctrl/Cmd: `m` (Go to Next Marker) and `e` (Export Frame, the File menu's Export
Frame...). The sheet test fails on a `Shift` row outside it and
`TRANSPORT_SHIFT_KEYS` (those two groups aside),
`FileMenu.test.tsx` fails on a Shift hint outside it, and the hook's test proves each is claimed.
Shift+E was picked because nothing bound `e` or `E`, it reaches the page in every browser, and it is
Export Frame in other editors; Ctrl+Shift+E would have broken the rule that every Ctrl+Shift chord
stays the browser's (Firefox opens its network monitor on it). Shift+E runs only with something on the
timeline, refuses Alt, Ctrl and Cmd, ignores a held key's repeated keydowns (`e.repeat`, ESCSUITE-572:
one press, one export), and is text typed in a field like every other key. The menu
writes it `⇧E` on Apple platforms and `Shift+E` elsewhere (`shiftKeyLabel`), spoken `Shift+E`
(`shiftKeySpoken`); the sheet's File group lists it as Shift + E, "Export Frame as PNG".

**Single-key shortcuts have a switch (ESCSUITE-663).** The shared switch (`SingleKeySwitch`, see
`docs/reference/shared-infrastructure.md`) sits above the sheet's list. While it is off,
`singleKeyIsOff('escapeartist', e)` makes the cascade and the sheet's own `?` listener ignore every
press of one letter, digit or punctuation key, Shift+M and Shift+E included; chords, Space, the
arrows, Delete, Escape, Home and End are not touched. The sheet strikes the keys it covers and adds "(off)" to their rows, the
toolbar's titles and the File menu's Shift+E hint drop the key (`useSingleKeyShortcuts().hint`), and
the export dialog's length notice names the in and out point buttons instead of I and O. A new
single-key shortcut is covered by being in the cascade; a new hint that names one goes through `hint`.

**Hints name the platform's modifier (ESCSUITE-491).** Every chord answers Ctrl *or* Cmd
(`e.ctrlKey || e.metaKey`), so no hint says "Ctrl" on its own: `utils/shortcutKeys.ts` reads the platform
(`navigator.userAgentData.platform`, then `navigator.platform`, then the user agent; an iPad reports itself as a
Mac, which is the answer wanted) and spells a chord `⌘Z` on Apple platforms and `Ctrl+Z` elsewhere
(`chordLabel`). What a screen reader reads spells the key out, `Command+Z` / `Control+Z` (`chordSpoken`): the
sheet hides its drawn keys (`aria-hidden`) beside a `.visually-hidden` spelled-out chord, the File menu does the
same inside each item's name, and the toolbar's Undo / Redo take it as their `aria-label`. The header's Save /
Export, the inspector's Duplicate, Remove silences' "⌘Z puts them back" and the delete-track question use
`chordLabel`. The sheet's rows write the modifier as `MOD`; the sheet and the File menu take an optional
`platform` prop for tests, and everything else reads `currentShortcutPlatform()` at render. Use these helpers
for any new hint, never a literal "Ctrl". A chord whose ⌘ form macOS or the browser keeps (⌘H, ⌘M, ⌘Q, ⌘W, ⌘N,
⌘T never reach the page) is shown with Control on a Mac instead, `⌃M` / `Control+M`, since Control does reach
it: Go to Previous Marker is the one bound today, as ⌘M minimises the window.

**The sheet's colours meet AA in both themes.** The group headings use `--accent-text`, the accent
as text: teal, `#6cc7c9` in the dark theme (8.06:1 on `--bg-secondary`) and `#0f6b70` in the light
one (5.83:1; ESCSUITE-405, ESCSUITE-544). Use `--accent-text`, never
`--accent-primary`, for accent-coloured text anywhere in ARTIST: the inspector's clip type, the
toolbar's multi-select label, the export dialog's phase line and advanced Download button, and
the storage buttons' hover take it too (so does `App.module.css`' `.tabButton.activeTab`, a rule
no component uses today). The footer (the `?` tip and the version line) is `--text-muted`; it
carried a local `#606d80` override for the light theme (ESCSUITE-369) until ESCSUITE-421 darkened the
token itself, so it takes the shared value now (see [`theme-colours.md`](theme-colours.md)).
`tests/accessibility/core.spec.ts` audits the sheet in the light theme, headings included.

## The sheet's network readout (ESCSUITE-529)

Between the shortcut groups and the footer, the sheet shows the shared `NetworkReadout`: the
page's own count of its network requests and blocked attempts (root
`docs/reference/shared-infrastructure.md`). Its `<summary>` and two links are the last stops in
the sheet's Tab order, after the scrolling body.

## The full-guide link (ESCSUITE-586)

Between the scrolling body and the readout, "Full guide: Editing with ESCAPEARTIST" links to the
hub's `/docs/editing` in a new tab (`docsUrl('editing')`, which names `https://escapesuite.tech`
in the offline file, as the readout's links do). That page links on to captions, Remove silences
and export. With the readout's two, it is one of the offline file's three links to another site.
In a framed ARTIST the root-relative link resolves on the app's own origin, as the readout's do;
only a self-hosted build that is not the offline file and serves no hub would send it nowhere.
