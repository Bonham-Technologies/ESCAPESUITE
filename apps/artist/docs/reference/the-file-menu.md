<!-- Moved verbatim from apps/artist/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# The File menu (`src/app/FileMenu.tsx`, `src/app/menuNavigation.ts`)

The header's File dropdown is **not** a dialog and does not use `useDialogBehaviour` — it is the
APG *menu* pattern, which has no focus trap and one tab stop rather than a cycle. Its markup had
promised that pattern since it was written (`aria-haspopup="menu"` on the trigger, `role="menu"`
on the dropdown) over four plain `<button>`s with no `menuitem` role and no key handling at all,
which is an `aria-required-children` violation of critical impact that no audit had ever opened
the menu to see; ESCSUITE-202 surfaced it and left it, and ESCSUITE-216 implemented it. Each item
is a `role="menuitem"` button and the hairline rule is a `role="separator"` (both roles the `menu`
role owns, so the audit passes); opening the menu puts focus on the first item; a roving `tabIndex`
leaves exactly one tab stop; ArrowDown/ArrowUp move and wrap, Home and End jump to the ends, and
all four **step over a disabled item** — a `disabled` `<button>` is out of `.focus()`'s reach as
well as out of the tab order, which is why the arrows walk a list of focusable indexes rather than
all four rows. The arithmetic is the pure `nextMenuIndex(current, key, count)`, which answers
`null` for every key the menu does not claim, so **Enter and Space stay the browser's own
activation** for a `<button>` rather than being re-implemented. Escape closes the menu, hands focus
back to the trigger and is `stopPropagation`'d — the editor's Escape cascade is a `window` listener
(`app/useAppKeyboardShortcuts.ts`), and closing a menu must not also leave crop mode, clear the
in/out points or drop the selection behind it, the same bargain `useDialogBehaviour` strikes for
every modal — while Tab closes the menu *without* claiming the key, so focus moves on the way it
always would. The trigger's `aria-expanded` reflects the state and its `aria-controls` names the
dropdown while it is open (and only while it is open: axe excuses a dangling `aria-controls` only
under `aria-expanded="false"`). Held in jsdom by `app/FileMenu.test.tsx` and
`app/menuNavigation.test.ts`, and in Chromium by two cases in
`apps/e2e/tests/accessibility/keyboard-navigation.spec.ts` plus an axe audit of the open menu in
`core.spec.ts` — the one that is red against the old markup.

**Open Project (ESCSUITE-688).** A new picker or a file from the uploader supersedes
any unanswered picker, even in a browser that never reports its dismissal. Cancelling
the native picker ends that request. A failed picker falls back to a file input only
if the browser hasn't reported that user activation expired.

When a file arrives, the editor checks the current timeline for unsaved work. Cancelling
the question or offering another file revokes the pending load, even if the save finishes
later. Once a read starts, Open stays busy through media restoration and any rollback,
so a second import cannot reuse source IDs that the first import is about to remove.
Try again after the load finishes.

**Save Project As... (ESCSUITE-470).** Where the browser has `showSaveFilePicker`, the menu has a
fifth item after Save Project, Save Project As..., disabled while a save runs like Save, with no
shortcut hint (no chord binds it). `App` passes `onSaveProjectAs` only when `canPickSaveFile()`
answers yes, and the item is absent otherwise, so Firefox and Safari see the four items they
always had. Save Project itself (the item, the header button and Ctrl+S) writes over the file the
project was opened from or first saved to there; elsewhere it downloads. See
[`saving-to-a-picked-file.md`](saving-to-a-picked-file.md).

**Export Frame... and Copy Frame (ESCSUITE-568).** After Export Video..., the menu has Export
Frame... (hint `⇧E` on Apple platforms, `Shift+E` elsewhere; its name reads "Shift+E" to a screen
reader) and, where the browser can put a PNG on the clipboard, Copy Frame. Both save the frame
under the playhead as a PNG of the **project's resolution** (odd sizes kept: a PNG has no even-size
rule), drawn by the export renderer rather than read off the preview: `core/exportFrame.ts`'s
`renderFramePng` loads the clips' media and draws the one frame with `core/elementFrames.ts`'s
`createFrameComposer`, the pass the WebM and GIF exporters draw every frame with, onto an opaque
(`alpha: false`) canvas of the project's size. So the still holds every visible track's clips,
overlays and captions at that time, and nothing from a hidden track; `exportFrame.test.ts` pins
that its draw calls equal the GIF exporter's for its frame at the same time. The time drawn is
the export's own (`exportFrameTime`): the start of the 30 fps export frame the playhead falls in,
and no later than the export's last frame, so a playhead parked at the very end of the timeline
gives that last frame rather than black. A clip whose source has no stored bytes refuses by name,
as an export does.

- **Export Frame...** (`app/useFrameExport.ts`) names the file `<project>-frame-<m>m<ss.mmm>s.png`
  (no colons). Where the save picker may open (`mayPickSaveFile`) it asks first, before any
  `await`, with the one type `PNG image`; a cancelled picker does nothing, a `SecurityError` falls
  back to the download, and anything else says `Frame not saved: could not choose where to save:
  …`. The PNG is written whole to the picked file (`writeBlobToFile`), or downloaded. The toast
  says `Frame saved to <name>.` or `Frame exported as <file>.`; a failure says `Frame not saved:
  <reason>`. A frame that cannot be drawn or written after the picker made the file leaves no
  empty PNG behind (ESCSUITE-572): `discardEmptyFile` removes the picked file while it is still
  0 bytes, where the browser has `remove()` (Chromium's picker empties a file chosen for replacing
  too, so that one goes as well), and the write itself commits nothing on a failure.
- **Copy Frame** is present only when `canCopyPng()` answers yes: `ClipboardItem` and
  `navigator.clipboard.write` exist and, where the browser has it, `ClipboardItem.supports('image/png')`
  agrees; elsewhere the item is absent, the way Save Project As... is without a picker. It hands
  `ClipboardItem` the PNG's promise so `write` starts inside the click (Safari refuses a write that
  starts after an `await`). The toast says `Frame copied to the clipboard.` or `Frame not copied:
  <reason>`.
- Both are disabled with nothing on the timeline (like Export Video...) and while a frame is
  being made; a second press in the same tick is ignored. The playhead and the project are read
  from the store at the click (`getState()`), not subscribed to.
- Tested by `core/exportFrame.test.ts`, `app/useFrameExport.test.ts`, the frame cases in
  `app/FileMenu.test.tsx`, and in Chromium by `apps/e2e/tests/export/export-frame.spec.ts`
  (the PNG's IHDR size and decoded pixels: title, caption, a hidden track left out; Shift+E;
  Copy Frame read back from the clipboard; axe with the menu open) and
  `apps/e2e/tests/standalone/artist-export-frame.spec.ts` (the offline file, over http and from
  `file://`).
