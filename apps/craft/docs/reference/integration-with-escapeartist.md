<!-- Moved verbatim from apps/craft/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Integration with ESCAPEARTIST
- Both apps share `video-editor-db` IndexedDB database
- Recordings stored with `source: 'recording'` and `recordedAt` timestamp
- "Send to Editor" opens ESCAPEARTIST with `?loadVideo=<id>` parameter — the id of a take's
  **primary** part, whichever row was clicked, *unless* that row's own primary is no longer in
  CRAFT's library (its own id then, ESCSUITE-145): an orphaned companion — its primary deleted
  from ARTIST's media library elsewhere — hands over its own id rather than one that resolves to
  nothing, and ARTIST imports it alone rather than answering "Recording not found". Given a
  primary, ARTIST resolves the siblings and places every part of the take on the timeline in one
  undo step; see `apps/artist/CLAUDE.md`'s "A handed-over take is several files" for the detail
- An editor CRAFT opened is never navigated again (ESCSUITE-700, `src/utils/editorWindow.ts`).
  Both buttons ask for the window named `escapeartist` with no address, which answers with the
  existing window untouched or a blank one to point at the editor. "Open Editor" brings an open
  editor to the front. "Open in Editor" dispatches `TAKE_HANDOFF_EVENT` (`@escapesuite/shared/config`)
  on it, a cancelable event the editor accepts on the spot with `preventDefault()`, then imports the
  take beside the work that is there. An editor that does not accept (still loading, its "Resume
  Previous Session?" question open, or on another origin) is left alone and the take opens in a
  second editor, as it does when the named window has become something else. The one exception is the
  take that editor was itself opened with (a double click): it is already on its way in, so the
  editor is only brought to the front
- The marks made while recording (ESCSUITE-567, `keyboard-shortcuts.md`) travel on the
  primary's stored record as `SourceVideo.marks` (seconds from the take's start, pauses left
  out), written by `useRecordingSave` from the store's `takeMarks` (or, for a recovered take,
  from its marks file) and only when there is at least one. ESCAPEARTIST places one timeline
  marker per mark when it places the take, and again each time the primary is added from its
  library with Add to timeline (ESCSUITE-577); see the root `docs/reference/data-flow.md`.
  A take saved to a folder also gets `recording_<stamp>_marks.txt` there
  (`saving-to-a-folder.md`)
- Same-origin deployment (Vercel) enables seamless data sharing
