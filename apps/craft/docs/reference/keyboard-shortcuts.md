<!-- Moved verbatim from apps/craft/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Keyboard Shortcuts

Bound by `src/hooks/useKeyboardShortcuts.ts` — the only window listener `App` itself binds; `VideoPlayer` binds its own while the playback dialog is open — and listed
for the user by `src/components/RecorderControls/RecorderControls.tsx`. None of them fire while
a dialog is open; see "Dialogs". While the "Float controls" window is open the same listener is
bound on that window too (see below).

Every one of them is gated on the state the app is in, so a key that has nothing to do is
inert rather than wrong — there is no "else" branch anywhere in the switch. Two gates are
worth naming: **R also checks `canRecord`**, the same `recordBlockedReason()` answer that
disables the Record button, so the keyboard can never start a take the button refuses; and
**Escape does nothing at all in `idle` or in `'saving'`** — in `idle` there is no take to cancel,
and in `'saving'` the take has already stopped with only the write to storage left, so there is
nothing a cancel could call off. Like every other gate in the switch it is written as an **allow-list**
(`'preparing' || 'recording' || 'paused'`) rather than an exclusion, so a state added later is inert
rather than cancellable by default. Escape there used to run `handleCancelRecording()` anyway
(ESCSUITE-174): the store went back to `'idle'`, the duration was reset, the streams were stopped
and the sidebar unlocked **mid-write** — the window `sidebarLocked` exists to keep (ESCSUITE-104) —
while the save, which deliberately does not read `cancelledRef`, carried on behind an idle-looking
app. Record was live again too, and that is how a finished save's own `setState('idle')` came to
land on the take started after it: see "The save's completion carries the same identity" under
"Recorder lifecycle" for the other half of that fix, which holds whatever cancels the first take.
Refusing to claim an action it cannot perform is the same posture the Record button takes in
`'preparing'`/`'saving'` (ESCSUITE-106). `'preparing'` stays cancellable: the capture request is
still outstanding there, and the attempt token is what makes the cancel stick (ESCSUITE-93/109).
A take waiting for its region to be drawn (ESCSUITE-566) is also in `'preparing'`, so Escape cancels it
too; from inside the region fields, where this listener ignores keys, the region form handles
Escape itself and stops it there, so the cancel runs once.
The trade-off, named rather than hidden: `'saving'` has no user-reachable exit at all, so the save
promise settling is the only way out — which is why the one thing on that path that could never
settle, the thumbnail probe, now has a deadline of its own (`THUMBNAIL_TIMEOUT_MS`,
ESCSUITE-180). See the end of "The save's completion carries the same identity" under "Recorder
lifecycle".

| Key | Action | Fires in |
|-----|--------|----------|
| R | Start recording | `idle`, and only when `canRecord` |
| P | Pause / Resume | `recording` / `paused` |
| S | Stop recording | `recording`, `paused` |
| M | Mark this moment (ESCSUITE-567) | `recording` only — never `idle`, `preparing`, `countdown`, `paused` or `saving` |
| Esc | Cancel the countdown, else cancel the take | `countdown`; `preparing`, `recording`, `paused` — never `idle` or `saving` |

## The single-key switch (ESCSUITE-663)

The shared switch (`SingleKeySwitch`, see `docs/reference/shared-infrastructure.md`) stands in the
legend after Esc and, with its explanation, in the Help dialog. While it is off,
`singleKeyIsOff('escapecraft', e)` makes this listener ignore R, P, S and M, and the player ignore K,
M and 0; Escape, Space and the arrows are not touched. The legend hides the letters it no longer
answers, and the transport bar's and the player's titles drop the key
(`useSingleKeyShortcuts().hint`). The "Float controls" window shares the listener, so it follows
the switch too. A focused checkbox no longer swallows this listener's keys: the switch is one, and
R has to work from it once it is back on.

## Marks (ESCSUITE-567)

M, or the flag button the transport bar draws beside Pause while a take is live, marks the
moment so the presenter can find it again in the editor: a mistake to cut, the start of a
section. `useRecordingController.handleMark` reads the time from the recorder's own
`getDuration()`, the recorded clock the timer shows, which already leaves out every pause, so a
mark made after a resume lands on the frame that was on screen (`core/takeMarks.ts`,
`takeMarkTime`, rounded to the millisecond). It does nothing unless the store's state is
`recording`: while paused there is no frame on screen to mark, so the flag button stays in place
but disabled ("Resume to mark a moment"), and every other state has no take.

Each mark goes three places at once:

- the store's `takeMarks` (emptied when the next take starts), which `useRecordingSave` writes
  onto the primary's stored record as `SourceVideo.marks` when the take is saved, cut to its
  length;
- the take's crash-safe copy, as a line of `marks.txt` (`crash-safe-takes.md`), so a recovered
  take keeps the marks made before the crash;
- the screen: the flag button carries the count so far (`MarkCount`, hidden from assistive
  tech), and the newest mark is said as "Mark 2 at 00:14" (`AppHeader/MarkAnnouncement`) after
  the state phrase in the header's status live region and in the Float controls window's. It has
  no `role` of its own, like a notice, so each region keeps its one `role="status"` span and the
  window keeps its one polite region (ESCSUITE-440).

"Open in Editor" hands the take over as before, and ESCAPEARTIST places one timeline marker per
mark (`Mark 1`, `Mark 2`, …) at the take's start plus the mark. See ARTIST's
`integration-api.md`, "A handed-over take is several files".

**No collision.** M was free in both of CRAFT's listeners: R, P, S and Escape are the others.
The playback dialog's `VideoPlayer` uses M for mute, but only while the dialog is open, and then
`modalOpen` is true and this listener returns before the switch. ESCAPEARTIST's own M adds a
marker at the playhead, so the key means the same thing in both apps.

Tests: `core/takeMarks.test.ts` (the pause arithmetic, over the real MediaRecorder `Recorder`),
`useRecordingController.test.ts` and `useKeyboardShortcuts.test.ts` (the gates),
`RecorderControls.test.tsx`, `FloatingControls.test.tsx`, `AppHeader.test.tsx` and
`App.recording.test.tsx` (the button and the announcement), and the journey
`apps/e2e/tests/journeys/record-mark-edit.spec.ts` (record with marks across a pause, mark from
the Float controls window, open in ESCAPEARTIST, one marker per mark at its time).

A keydown with Cmd, Ctrl or Alt held, or with `e.repeat` set, returns before the switch
(ESCSUITE-222; M included): Cmd/Ctrl+S used to stop a live take, +P pause it and +R start one as the page
reloaded, and a held key repeated its action. Shift is left alone.

Typing is never interrupted either: a keydown whose target is an `<input>`, a `<textarea>` or
a `<select>` returns before the switch. A letter typed in one of the Sources panel's device
pickers jumps to an option, and must not start a take as well (ESCSUITE-511). The check is by tag name, not
`instanceof`: the speaker notes box in the Float controls window belongs to that window's realm,
where the page's `HTMLTextAreaElement` does not match, and "s" typed there stopped the take
(ESCSUITE-533).

The record button agrees with this table, not just with R: during `countdown` the big button is
itself wired to cancel (see "The record button only offers what it can deliver" — ESCSUITE-106),
so a click there and an Esc press do the same thing, and S stays inert through the countdown as
this table already says.

## Float controls (ESCSUITE-400)

"Float controls", at the end of the shortcut legend, opens a Document Picture-in-Picture window
(`documentPictureInPicture.requestWindow({ width: 360, height: 160 })`) that stays on top of
whatever is being recorded. It holds the page's own `TransportBar` (timer, Pause/Resume, the
mark button, the record/stop button, Cancel), wired to the same `useRecordingController` handlers, and the Mic /
System meters (`AudioLevelMeters`) while a take is live. `App` portals `FloatingControls` into the
window's document, so it is the same React tree and the same store; `useFloatingControlsWindow`
owns the window.

- **Only where it can work.** The button is drawn only when `window.documentPictureInPicture`
  exists and CRAFT is the top-level document (`canFloatControls()`; `requestWindow()` throws in
  an iframe, and CRAFT can be embedded). Chromium has it; Safari does not. It is a toggle:
  `aria-pressed` while the window is open, and a second press closes it.
- **The window's document** gets clones of every `<style>` and stylesheet `<link>` in the page,
  in order, the page's `lang`, the title "ESCAPECRAFT controls", and the page's `data-theme`,
  kept in step by a `MutationObserver` while the window is open. Nothing is fetched: the
  single-file build's styles are inline, which is why the offline file floats its controls from
  `file://` too. Its content is one `<main>` named by a visually hidden `<h1>`.
- **It speaks for itself (ESCSUITE-440).** The page is usually behind whatever is being
  recorded, so during the countdown the window's timer shows the 3-2-1 digit
  (`TransportBar`'s `showCountdown`, drawn by `CountdownReadout`); the window has its own
  visually hidden polite, atomic live region saying "Recording starts in N", "Recording",
  "Paused", "Saving..." and, once a save puts a new take at the top of the library, "Saved"; and
  a blocked Record button's reason is printed under the bar as its `aria-describedby` target,
  as on the page. It all still fits 360x160.
- **Speaker notes (ESCSUITE-533).** When there are notes as the window opens, it asks for
  360x360 instead and shows them under the controls, scrollable and resizable, while the page's
  box steps aside; with none it is the 360x160 window above. See `speaker-notes.md`.
- **Keys.** R / P / S / M / Esc pressed in the window reach the same handler with the same gates
  (`useKeyboardShortcuts`' `floatingWindow`). M typed in the speaker notes box is typing, not a
  mark, like every other key there.
- **Marks (ESCSUITE-567).** The bar's flag button is in the window too, and the window's live
  region says each mark after its state phrase. With five controls the window's bar packs them
  closer (`gap: 0.5rem`, an 80px timer) so they still fit 360px.
- **Closing it** (its own close button, the page's toggle) ends only the window: the take keeps
  recording, the page takes focus back (`window.focus()` on the window's `pagehide`) and its own
  controls already show the live state. The window also closes when `App` unmounts, and a window
  that finishes opening after that is closed on arrival. A refused request (no user activation)
  is a `console.warn` and nothing else.
- **Out of scope:** a webcam preview in the window.

Tests: `App.floatingControls.test.tsx` and `useFloatingControlsWindow.test.ts` (unit, through
`src/test/doubles/documentPictureInPicture.ts`), and `apps/e2e/tests/escapecraft/float-controls.spec.ts`
plus two cases in `tests/standalone/craft.spec.ts` (served and `file://`) in real Chromium; the
countdown, live region and blocked reason in `FloatingControls.test.tsx` and
`apps/e2e/tests/regressions/ESCSUITE-440.spec.ts`.
