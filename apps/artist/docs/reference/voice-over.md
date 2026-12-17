# Record voice-over (ESCSUITE-515)

A microphone recording made while the preview plays, placed on the timeline where the playhead
stood. A plain recording onto its own track: it changes and replaces nothing already on the
timeline. Code: `src/core/voiceOver.ts` (no React), `src/components/Preview/useVoiceOver.ts` (the
recording) and `src/components/Preview/VoiceOverControl.tsx` (the row under the transport, mounted
by `App.tsx` beside `PlaybackControls`).

## What the user sees

The row holds **Record voice-over**, a **Voice-over microphone** picker, a **Mute timeline while
recording** checkbox (on by default) and a headphones note under it: while muted, "To hear the
timeline while you record, wear headphones and untick this."; unmuted, "Wear headphones, or the
microphone will record the timeline too."

1. **Record voice-over** opens the microphone. The level meter (`<meter>`, "Microphone level")
   runs from here, so the user can check their level during the countdown.
2. A 3-2-1 countdown (`VOICE_OVER_COUNTDOWN_SECONDS`, ESCAPECRAFT's default) in a `role="status"`
   span: "Recording starts in 3". The button reads **Cancel voice-over**; cancelling closes the
   microphone and records nothing. Nothing plays during the countdown: the press pauses a
   playing preview, and a play (Space) while the microphone opens or during the countdown is
   undone at once, so the recording's run starts fresh and is silenced from its first frame (the
   render loop reads `previewMuted` as a run starts), and the start position is the playhead the
   countdown ends on.
3. At 0 the start position is the playhead (`currentTime`), a `MediaRecorder` starts, and the
   preview plays from the playhead, silent unless the user unticked the mute. The status reads
   "Recording voice-over 0:02"; the button **Stop voice-over**, described by a note shown only
   while recording: "Pausing playback or moving the playhead stops the recording and keeps it."
   The loop is suspended while recording (`loopSuspended`, as Remove silences' Play does) so
   playback never jumps back under the recording, and the preview's own stop at the end of the
   timeline does not stop the recording: the microphone keeps recording over the still picture
   until Stop, a seek or another project. An empty timeline records without playing.
4. **Stop** stops the recorder and playback, gives the preview its sound and its loop back, closes
   the microphone, and imports the recording. A recorder that stops on its own (the microphone
   unplugged mid-recording) ends the same way, keeping what it recorded. Opening or starting
   another project mid-recording stops it too: the recording goes into the media library but not
   onto the timeline (its position meant the other project), and the row says so.
   A pause or a seek mid-recording ends it the same way (ESCSUITE-600): see below.

The microphone picker and the checkbox are frozen from the press until the recording is saved.
The status span exists only while it has something to say: the app's notice is the page's one
standing status region.

## A pause or a seek ends the recording (ESCSUITE-600)

The clip lands at the start position and plays on from there, so it only lines up with the
picture if the preview played straight on while it was recorded. A pause or a seek mid-recording
therefore stops the recording exactly as **Stop** does: the clip is placed at the start position
for the length recorded so far, the preview stays paused, and the playhead stays where the seek
put it. Nothing is lost and nothing is blocked; the note under the row says so while recording.

Chosen over disabling the transport and seeking while recording: the playhead is moved from many
places (below), and a block would have to be added to each, present and future, while one watch on
the store catches them all. It also matches the convention of recording software, where Space
stops a recording.

The watch is one `useEditorStore.subscribe` in `useVoiceOver.ts`, from the start of recording to
its end:

- **A seek** is any change of the store's `seekSequence` (ESCSUITE-287). `seekTo`, the marker
  jumps and a project reset each count one; the render loop's own position writes
  (`setCurrentTime`) do not, so playback never looks like a seek, and a seek to the time the store
  already holds still counts. A project change stops it too, as before.
- **A pause** is `isPlaying` going from true to false. The preview's own stop at the end of the
  timeline also does that, writing `isPlaying: false` and *then* the end time in the same task, so
  the watch decides in a microtask, once that task's writes have landed: a playhead at or past the
  timeline's end is the preview's own stop and the recording goes on; anywhere else it is the
  user's pause and the recording stops. The loop's other stop (no clip left to play) writes the
  end time the same way.

What that covers: Space and the transport's play/pause button; the transport's step, start and
end buttons and their keys (←, →, Home, End); a click or drag on the ruler, the timeline or its
playhead; the marker jumps (Shift+M, Ctrl+M or Cmd+M); the inspector's "Go to clip";
the keyframe panel's clip preview scrub; Check captions' and Remove silences' "Go to" and "Play";
and opening or starting another project. After the timeline's end, Play is disabled (the playhead
is at the end), so only a seek or Stop ends the recording.

During the countdown nothing changes: a play is undone at once and a seek is allowed, and the
start position is the playhead the countdown ends on.

## Where the recording goes

The recording (`audio/webm;codecs=opus` where the browser records it, else Ogg, MP4 or the
browser's own choice; `recorderMimeType`) is named `Voice-over N.webm` (`.ogg`, `.m4a`), numbered
after the voice-overs already in the library, and imported through `processMediaFile`, the media
library's own path: the WebM seek-index repair, the audio probe, the waveform and its thumbnail,
and `storeVideo` into this browser's `video-editor-db`. So it is stored like any imported audio
and the session autosave brings it back after a reload.

It is then placed with **one** `addClipToTimeline` at the start position, on the track that call
picks (an empty one, or a new one at the top: never under an existing clip). That is one undo
step: undo takes the clip off (and the track the add created), redo puts it back. The recording
itself stays in the media library, as every import does: adding media records no undo step
(ESCSUITE-244, `state-management.md`).

The preview's silence is the store's `previewMuted` (ui slice, view state only): the render loop
ORs it into every element's `muted` where it gives one its sound (`usePreviewRenderLoop.ts`),
so it holds from the first frame. It is set before playback starts and cleared once whichever way the recording ends (Stop, the
recorder stopping on its own, another project, leaving the page mid-recording), and never saved.

Leaving the page mid-recording discards the take, so while the phase is `recording` or `saving`
(the finished take is still being written to the library) `useVoiceOver` holds a `beforeunload`
listener (`preventDefault()` plus `returnValue = ''`): closing or reloading the tab makes the
browser ask before leaving (ESCSUITE-634). It is not held when idle or during the countdown
(nothing is lost yet), and it is removed as soon as the phase leaves those two, whether the
recording ended by Stop, an error or unmounting. The browser words the prompt itself.

## Choosing the microphone

Chosen as ESCAPECRAFT chooses one (ESCSUITE-511), from the same code in
`@escapesuite/shared/media`: `namedCaptureDevices` lists the named `audioinput`s (none before
permission, so the picker offers "Default microphone" and, for a remembered device the browser
does not name yet, "Last chosen microphone"), `microphoneConstraints` asks for the chosen device
exactly with voice processing on, and `isMissingDeviceError` makes a gone device fall back to the
default. The list is read on mount, on `devicechange` and once the microphone is open. ARTIST
remembers its choice under its own `localStorage` key, `escapeartist-microphone-device`.

## Why it cannot record: visible reasons

Each shows in a `role="alert"` paragraph under the row (`core/voiceOver.ts`):

| Case | Shown |
|---|---|
| The page's Permissions Policy refuses the microphone, embedded (a host frame without `allow="microphone"`) | "The page this editor is embedded in does not let it use the microphone. Open ESCAPEARTIST in its own tab to record a voice-over." From load, with the button and picker disabled; nothing is asked |
| The same, top level | "This page does not allow the microphone, so a voice-over cannot be recorded here." |
| Permission refused (`NotAllowedError`) | "Microphone access was refused. Allow the microphone for this site in your browser, then try again." Embedded, it adds that the host page must allow the microphone too (`allow="microphone"`), or to open the editor in its own tab |
| No microphone (`NotFoundError`, `OverconstrainedError`) | "No microphone was found. Connect one, then try again." |
| Anything else opening it (`NotReadableError`) | "The microphone could not be opened. Another app may be using it." |
| No `getUserMedia` or `MediaRecorder` (an insecure context, an old browser) | "This browser cannot record from a microphone here. …" |
| An empty recording | "Nothing was recorded, so no clip was added." |
| Another project opened or started mid-recording | "The project changed while recording, so the voice-over was added to the media library but not to the timeline." |
| The import failed | Storage blocked, quota, or "The voice-over could not be saved." |

The policy is read with `document.permissionsPolicy` / `document.featurePolicy` (Chromium);
Firefox and Safari cannot say beforehand, so there the request itself answers. The hosted
deployment allows `microphone=(self)` (`vercel.json`), so a same-origin host frame can record
and a cross-origin one cannot. The offline single-file build is opened from `file:`, where
browsers decide for themselves whether a page may use the microphone; where one refuses, the
refusal reason above shows.

## Nothing leaves the device

The microphone is read by a local `MediaRecorder` and an `AnalyserNode`; the bytes go to IndexedDB.
No request is made: `apps/e2e/tests/escapeartist/voice-over.spec.ts` records under the
network-silence tracker, and the hosted path is `tests/production/network-silence.spec.ts`.

## Tests

- `src/core/voiceOver.test.ts`: the reasons, the policy read, the type, the name, the level, the
  remembered device and the default fall-back.
- `src/components/Preview/VoiceOverControl.test.tsx`: the countdown, the start position, the
  muted, loop-suspended playing preview, the import, one undo, cancel, leaving mid-way, each
  reason and the picker; and (ESCSUITE-600) Space, the pause button, ←, →, Home, End, a plain
  seek, a seek to the same time, a marker jump each stopping and placing the recording, the
  loop's own position writes and its stop at the end of the timeline not stopping it, a seek
  after that end stopping it, leaving mid-recording not stopping the recorder twice, and the note
  while recording.
- `PreviewPlayer.playback.test.tsx`: `previewMuted` silences clips at start and as they begin.
- `apps/e2e/tests/escapeartist/voice-over.spec.ts`: Chromium's fake microphone; the clip's
  position and length, undo and redo, reload, the network, an axe audit of the row idle and
  recording, and an embedded editor's reason.
- `apps/e2e/tests/regressions/ESCSUITE-600.spec.ts`: Space mid-recording stopping it with the
  clip at the start position for the length recorded, the end of the timeline not stopping it,
  and a ruler click then stopping it.
