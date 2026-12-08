# Speaker notes (`src/core/speakerNotes.ts`, `src/components/SpeakerNotes/`, ESCSUITE-533)

People recording a walkthrough read from a script. Kept in another window, the script is either
captured or hidden behind the thing being recorded. CRAFT now holds it: a "Speaker notes" box in
the sidebar, shown in the "Float controls" window (see `keyboard-shortcuts.md`) on top of what is
being recorded, and never part of a take. There is no auto-scroll (that was a separate option the
owner did not choose).

## Kept on the device, never in a take

- **Storage.** `localStorage`, key `escapecraft-speaker-notes`, exactly as typed (line breaks and
  spacing kept); empty notes remove the key. The same pattern as the device choices
  (`captureDevices.ts`): read once when the store is created (`speakerNotes`), written on every
  change by `setSpeakerNotes`. Where storage is blocked (a sandboxed frame, some private windows)
  or full, reads give `''` and writes are dropped silently, so the notes last until the page closes.
- **Not part of a take.** The notes are not in `RecordingConfig`, `CapturedTake` or a take's
  metadata, and nothing on the capture, compositing or save path reads them. The regression spec
  `apps/e2e/tests/regressions/ESCSUITE-533.spec.ts` records a take with notes on screen (typed into
  mid-take) and scans every IndexedDB record (blobs as bytes) and every OPFS file for a marker in
  the notes: it must be absent, and the one `localStorage` key above must be the only place it is.
- **Re-renders.** `SpeakerNotes` subscribes to `speakerNotes` itself; App does not, so a
  keystroke redraws the box and not the app (`App.rerender.test.tsx`).

## On the page

A sidebar section between the webcam overlay settings and the library: an `<h2>` "Speaker
notes", a six-row `<textarea>` named by that heading (`aria-labelledby`) and resizable
vertically, and a muted hint that is the box's `aria-describedby`: "Stays on this device and
isn't recorded." Where Float controls can open, the hint adds that Float controls show the notes
on top of what is recorded, and to record a window or a tab, not the whole screen, to keep them
out of view. The box is not locked during a take (`sidebarLocked` guards take settings, and the
notes are not one).

## In the Float controls window

- **Decided as the window opens.** `useFloatingControlsWindow({ withNotes })` asks `withNotes()`
  (App passes `hasSpeakerNotes(store.speakerNotes)`: any non-whitespace text) when the window is
  requested. With notes it asks for `FLOATING_WINDOW_WITH_NOTES_SIZE` (360x360) and reports
  `notesShown: true` for that window's lifetime; with none it keeps the 360x160 window exactly as
  before, with no notes in it. Deciding once means clearing the notes mid-take never pulls the box
  out from under the cursor; notes typed after the window opened show there once it is reopened,
  and the page's hint says so ("Close and reopen Float controls to read them there.").
- **In the window.** `FloatingControls` with `showNotes` draws a `<section>` named "Speaker notes"
  (visible `<h2>`, the same store-bound `<textarea>`, the "Stays on this device and isn't
  recorded." hint) under the transport bar and meters. The `<main>` is then exactly the viewport
  tall (`.floatingControlsWithNotes`), so the box takes the rest of the window, scrolls inside
  itself, keeps `resize: vertical`, and grows when the user resizes the window.
- **The page's box steps aside** while the window shows the notes: the sidebar keeps its heading
  and hint and says "Your notes are in the Float controls window." instead of drawing the box. One
  place to type, and the CRAFT tab's own document then holds no notes at all, so even a capture of
  CRAFT's own tab cannot show them. Closing the window brings the box back, edits included.
- **Typing is not a shortcut.** R / P / S / M / Esc are bound on the window too, and the typing guard
  in `useKeyboardShortcuts` used to be `instanceof HTMLTextAreaElement`, which is false for an
  element of the Picture-in-Picture window's own realm: typing "s" in the notes stopped the take.
  The guard now matches the target's tag name (`INPUT`, `TEXTAREA`, `SELECT`), whichever window
  it belongs to.

## What it does not cover

A tab or window capture records only that surface, and the Picture-in-Picture window is a
separate top-level window, so the notes stay out of it. A whole-screen capture records every
window on screen, the floating one included, and where Float controls are unavailable the notes
stay on the CRAFT page, which a capture of that page shows. `/limitations` ("Speaker notes") says
so. Headless Chromium composites no windows, so the e2e spec asserts this on the documents (the
CRAFT tab's text and field values must not contain the notes while the window shows them) rather
than on decoded frames.
