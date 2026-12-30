<!-- Moved verbatim from apps/artist/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Media type is decided by a probe, once (ESCSUITE-255)

A browser guesses `file.type` from the extension, and an ESCAPECRAFT microphone-only take
downloads as `.webm` (`video/webm`) with no picture in it. Typed by that guess it became a 0x0
"video" whose Fit to Canvas divided by the zero dimensions and wrote `scaleX: Infinity`; the
autosave kept it, the saved `.veditor` serialised it as `null`, and reopening was refused with
"has an invalid transform".

- **One decision, every entry path.** `core/videoProcessor.ts`'s `processMediaFile(file)` is the
  only place a file's type is chosen. `image/*` goes to `processImageFile`; `audio/*` goes
  straight to `processAudioFile` with no `<video>` probe, except an `audio/ogg` whose container
  holds a picture (Chromium types every `.ogg` so, a Theora movie included; in other containers the
  extra picture can be cover or chapter art, so the label stands); anything else loads in a `<video>`
  through `extractVideoMetadata` (so `loadMediaDuration`'s duration probe, and for a picture the
  ESCSUITE-276 frame-rate probe), and a picture (`videoWidth > 0 &&
  videoHeight > 0`) finishes as video while no picture falls back to `processAudioFile`
  (`mediaType: 'audio'`, 0x0, the waveform strip), whatever the MIME type says, unless the file
  declares a picture (below). The media
  library's uploader and both host paths (`LOAD_VIDEO` and `?video=` in
  `app/useHostIntegration.ts`) call it; the uploader reports `metadata.mediaType` to analytics.
  `?loadVideo=` is untouched — it carries CRAFT's own `mediaType`.
- **No picture is not proof of a recording (ESCSUITE-720).** A browser loads a movie whose picture
  codec it cannot decode (HEVC or MPEG-4 Part 2 in Chromium on Linux) for its sound, with the same
  0x0 a microphone take has. Before falling back to audio, `processMediaFile` asks
  `containerTracks` (`core/containerTracks.ts`, which the exports' own refusal uses, ESCSUITE-695)
  what the file declares, reading the bytes as given: the seek-index remux leaves out a picture
  track the demuxer cannot list. `'requires-picture'` is refused before anything is stored: "Could not read
  <name> — this browser cannot decode its picture. Convert it to an H.264 MP4 or a WebM, then import
  it again.", in the upload row, and for `LOAD_VIDEO` / `?video=` in the notice and the host's
  `LOAD_ERROR`. `'audio'` and `'unknown'` still import as audio. An MP4's chapter titles, subtitles,
  timed metadata, timecode and hint tracks are not pictures, so a podcast with chapters stays audio.
  Nor are a WebM or Matroska subtitle track and an Ogg Skeleton stream, and Ogg FLAC and Speex count
  as sound though the demuxer does not list them.
  Regression: `apps/e2e/tests/regressions/ESCSUITE-720.spec.ts`
- **Fit to Canvas guard.** `fitToCanvasScale` returns `1` ("nothing to fit") for a drawn size
  with a non-positive dimension. The Transform section (and with it Fit) is already gated on
  `isAudio` in `ClipEditor.tsx`; `ClipEditor.test.tsx` pins that.
- **The store refuses a non-finite transform.** `store/transformGuard.ts`'s
  `isSaneTransformWrite` is checked by `updateClipTransform` (and by `updateClip` when the update
  carries a `transform`, the crop gesture's writer) in front of the `set`: `false`, no write, no
  undo entry (the ESCSUITE-87 contract) for any non-finite `x`/`y`/`rotation`/`opacity` or a
  `scaleX`/`scaleY` that is not finite and above zero — the rule `isValidTransform` applies to a
  file.
- **Repair versus refuse.** The app's own state is repaired, untrusted input is refused.
  `ensureTimelineHasTracks` (every `setProject`, the session restore included) replaces a bad
  scale with `1` and a non-finite `x`/`y`/`rotation`/`opacity` with the `DEFAULT_TRANSFORM` value,
  with one `console.warn` naming the clip, so a session saved before this fix restores usable.
  `parseProject` runs **before** the migration and still refuses a `.veditor` or host payload
  with a bad transform exactly as ESCSUITE-173 ruled (`scaleX: null` is still refused), so the
  repair adds no new acceptance there.
