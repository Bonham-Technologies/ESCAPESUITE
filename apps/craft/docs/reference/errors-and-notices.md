<!-- Moved verbatim from apps/craft/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Errors and notices

**One store field, one live region, cleared by the next take.** `notice: string | null`
in `recorderStore` is the whole notification surface: `AppHeader` renders it inside the
header's existing `aria-live="polite" aria-atomic="true"` region, and
`handleStartRecording` clears it when the next take begins. Every string lives in
`src/utils/notices.ts` — `SAVE_FAILED`, `NOT_SEEKABLE`, `CAPTURE_REFUSED`,
`CAPTURE_UNANSWERED`, `START_FAILED`, `LIBRARY_UNREADABLE`, `DETECTION_FAILED`,
`NO_SYSTEM_AUDIO`, `MIC_UNAVAILABLE`, `CAMERA_AND_MIC_UNAVAILABLE`, `chosenDeviceMissing()`, `MP4_SAVED_WITHOUT_AUDIO`, `UPLOAD_UNAVAILABLE`,
`UPLOAD_NO_HOST_ORIGIN`,
`SEPARATE_TRACK_NOT_SAVED`, `partialSaveNotice()`, `MP4_SAVED_WITHOUT_WEBCAM`, `DELETE_FAILED`,
`RECORDING_UNAVAILABLE`, `TAKE_NOT_CRASH_PROTECTED`, `TAKE_PROTECTION_LOST`,
`TAKE_STORAGE_FAILED`, `RECOVERY_FAILED`, `NOTHING_TO_RECOVER` (the crash-safe-takes set, see
[`crash-safe-takes.md`](crash-safe-takes.md)), `REGION_LOST`,
`captureFailed()`, `webcamUnavailable()`, `mp4ConversionFailed()`, and `folderCopyFailed()`,
`folderNotChosen()` and `folderNotForgotten()` (the save-to-a-folder set, see [`saving-to-a-folder.md`](saving-to-a-folder.md)) —
so the vocabulary is readable in one place. `mp4ConversionFailed` is the one that takes an
argument, because the browser's own words for why an encode failed are the useful half; it
is still one string through the same `setNotice`, and it says "Conversion failed: …" rather
than naming a format, because both conversions — MP4 and M4A — raise it through one code path. **Do not add a second channel**: no toasts, no per-component error
state, no notification framework. A new thing to say is a new string in that file and one
call to `setNotice`.

The notice span deliberately carries **no `role` of its own**. The region's `aria-live` is
what announces it; a second `role="status"` would break the "at most one `role='status'`"
promise `AppHeader` makes, and would have an `aria-atomic` region read two independent
things as one phrase. A notice and a running take are on screen together in the ordinary
case — "System audio was not shared" during a recording is exactly that.

The price of sharing one region is that a notice raised *while* the state is changing can
be announced twice: `NOT_SEEKABLE` is set during `'saving'`, so the region reads
"Saving… + notice", and reads the notice alone again when the state clears to `'idle'`.
That is accepted — a second live region to avoid it would cost more than the repetition
does. (`SAVE_FAILED` is unaffected: the notice and the state land in one batch.)

Two related rules follow from it:

- **Failures travel up, not into a `console.error`.** `useRecordingSave` rejects rather
  than swallowing, so the controller can tell an unsaved take from a saved one — but only
  when the take itself failed to store: `storeVideo` rejecting is what the controller's
  `SAVE_FAILED` answers. A thumbnail write failing (or `generateThumbnail` throwing) is
  cosmetic and is caught inside the hook rather than rejecting the save, the same posture
  a lost companion already had (ESCSUITE-107) — the alternative was a take that *was*
  stored being reported as "not in your library", invisible until reload, and, for a
  separate-tracks take, its companions never written at all;
  `loadRecordings()` is caught in the bootstrap; a start whose capture request
  fails raises `captureFailed(source, reason)` — a sentence that **names the
  source** (screen, camera, or microphone) and the kind of failure (ESCSUITE-341).
  The requests run screen, then camera, then microphone, so a camera refused at
  Start fails after the user has already answered the share picker; the single
  sentence it used to get, `CAPTURE_REFUSED` ("The browser refused the
  capture"), read as if that share had failed, and a camera missing or in use
  by another app got the vaguer `START_FAILED`. `core/permissions.ts`'s
  `requestScreenCapture`/`requestWebcam`/`requestMicrophone` now rethrow every
  rejection as a `CaptureRequestError` carrying `source`, with the browser's own
  `DOMException` as `cause`. `startFailureNotice` (`hooks/useRecordingController.ts`)
  reads the source off the error and the browser's name through one helper,
  `failureName(error)` — `(error.cause ?? error).name` — and sorts that name
  into `refused` (`NotAllowedError`: a dismissed prompt, a blocking site
  setting, a cancelled picker, an expired user activation), `unavailable`
  (`NotFoundError`, `NotReadableError`, `OverconstrainedError`) or `failed`
  (anything else, which names only the source). Reading `.name` straight off
  the wrapper instead (as it did before ESCSUITE-210) made every refusal fall
  through to the generic sentence. The microphone sentences are reached only by
  a microphone-only take — anywhere else a closed microphone does not cost the
  take (`MIC_UNAVAILABLE`, below) — and the camera sentences only by a take
  with no screen in it (`webcamUnavailable`, below). A start that fails *without* a tagged
  request — a recorder that would not initialise — keeps the two unnamed
  sentences: `CAPTURE_REFUSED` for a `NotAllowedError`, `START_FAILED` for the
  rest, except two set-up failures that name what is missing: `AUDIO_UNAVAILABLE` for an
  AudioContext that never started (ESCSUITE-390) and `VIDEO_CAPTURE_UNAVAILABLE` for a
  picture no `<video>` would play (ESCSUITE-398, `core/frameCaptureVideo.ts`). A camera failure no longer costs a take that has a screen in it
  (ESCSUITE-342, `webcamUnavailable` below). A start whose capture
  request is never answered at all raises `CAPTURE_UNANSWERED` when its
  deadline expires (ESCSUITE-109) —
  a silence has to be reported too, because the alternative is a UI parked in
  `'preparing'` for good; `fixWebMMetadata()` failing still keeps the
  raw blob, but it now warns *and* raises `NOT_SEEKABLE` — an unrepaired MediaRecorder
  WebM plays and refuses to scrub, and saving it with no trace is how ESCSUITE-2 comes
  back.
- **`SCREEN_BLOCKED`** is said when the browser refused the share by itself, with no picker
  (ESCSUITE-737): what Chrome and Edge do when an organisation turned `ScreenCaptureAllowed` off. A
  page can't read that policy, so `requestScreenCapture` times the request: a `NotAllowedError` in under
  300 ms is too fast for a person to have cancelled a picker (`CaptureRequestError.withoutAsking`;
  measured at under 10 ms under the policy). A refusal after a picker stays `CAPTURE_REFUSED`. It is not
  claimed in Firefox, which also refuses at once for a while after a person cancels, in an embedded page,
  whose host may be what refused, or when the browser says the operating system refused. It is
  the one notice that points to the guide beside it (`LockedDownGuide`): a link to "On a CIS-hardened
  browser" in `docs/user/offline.md`, and in the offline file the name of the offline docs file as text,
  because the Privacy Policy, `VERIFY.md` and `THREAT-MODEL.md` say its only links to another site are in
  the help sheet.
- **The blocked-devices line** (`blockedDevicesLine`, ESCSUITE-737) is not a notice: it stands under
  Sources while the camera or the microphone reads `permission_denied`, because the row's own reason is
  a tooltip. For these two a policy and a person's earlier "Block" look the same to a page, so the one
  line names both causes. Not shown in an embedded page.
- **`systemAudioShared`** is the one other honesty flag: enabling "System Audio" only
  *asks* for it (the browser's share dialog carries the tick box), so the controller
  checks `hasSystemAudio(screen)` after acquisition, raises `NO_SYSTEM_AUDIO` when a
  display capture came back without an audio track, and `AudioLevelMeters` (in the Sources
  panel, and in the "Float controls" window) greys the System meter for the take. The notice is withheld when there was no display capture at all
  (system audio on, screen off) — there was no dialog to miss a tick box in — so the
  greyed meter carries its own, weaker wording (`NO_SYSTEM_AUDIO_HINT`, "No system audio
  arrived for this take") rather than the notice's. `handleStartRecording` resetting it to
  `true` is its whole lifecycle — which is also what makes it readable at save time: it
  still describes the take just finished until the *next* one starts. `useRecordingSave`
  reads it there (ESCSUITE-62) so a take whose tick box was cleared is stored as having no
  audio, rather than as a silent recording with an M4A button.
- **`MIC_UNAVAILABLE`** is the third: the microphone the take asked for could not be opened and the
  take went ahead anyway (ESCSUITE-184 — see "A microphone that cannot be opened does not cost
  the take" under "Recorder lifecycle"). One sentence for every way the request failed, because there is one
  channel and the fact the user can act on is the same — the recording now being made has no
  microphone in it; the console carries which error it was. It is raised **after**
  `NO_SYSTEM_AUDIO` in `handleStartRecording`, so it wins the single channel when both are true:
  the system-audio line is a nudge about a tick box the user can tick next time and the greyed
  System meter carries its own weaker wording for the rest of the take, while this names a source
  that is simply gone.
- **`webcamUnavailable(reason)`** is the fourth: the camera a screen take asked for could not be
  opened and the take went ahead as a screen take without it (ESCSUITE-342, owner decision A1 —
  see "A camera that cannot be opened does not cost a screen take either" under "Recorder
  lifecycle"). It carries the same refused/unavailable/failed parenthetical as `captureFailed`,
  and ends "the camera is not in this recording", so the user learns it now rather than at
  playback. It is raised last, so it wins the channel over `MIC_UNAVAILABLE` and
  `NO_SYSTEM_AUDIO`; when the microphone was lost too, `CAMERA_AND_MIC_UNAVAILABLE` names both in
  one sentence. A webcam-only take still fails with `captureFailed('webcam', …)`. There is no
  toggle-time probe for the camera or the microphone (owner decision B2): both are found out, and
  reported, at Start. The one exception is opt-in and needs a click: **Test microphone**
  (ESCSUITE-554, owner option A) opens the chosen microphone for at most ten seconds to show its
  level, then closes it (see "Testing the microphone" in [`recording-modes.md`](recording-modes.md)).
  It raises no notice: a test that cannot open the microphone says why in its own line under the
  button, and the take still finds out, and reports, at Start.

- **`chosenDeviceMissing(kinds)`** is the fifth (ESCSUITE-511): a camera or microphone chosen in
  the Sources panel is not connected, so the browser's default is used instead (see "Choosing the
  microphone and camera" in [`recording-modes.md`](recording-modes.md)). One sentence for the
  camera, the microphone or both. A take raises it **first**, before `NO_SYSTEM_AUDIO`, so every
  notice that names something missing from the recording wins the channel over it — this take
  still has both sources, just not the ones chosen. While idle, `useCaptureDevices` raises it once
  per disappearance, and only when the channel is free.

**`RECORDING_UNAVAILABLE`** covers three more paths through the same channel, on any row —
companion or primary. `useRecordingLibrary`'s `handlePlayRecording` and `handleDownload` each
raise it, and re-run `refreshStorageSpace()`, when `getVideoBlob` answers `undefined` for a row
the library still shows: the row is drawn from metadata the store still holds, but its bytes are
gone — typically a recording deleted from ARTIST's media library in another tab, which removes
the shared IndexedDB row without telling this one (ESCSUITE-146). Before this, both handlers did
nothing at all: no dialog, no file, no explanation, while the row kept showing its name, duration,
size and thumbnail. Nothing is disabled either way — the ruling is that a row whose blob is
missing is still deletable — only Play and Download now say so instead of the silent no-op.
`useMp4Download`'s `startMp4Download` raises the same notice for the same fact (ESCSUITE-176): a
row whose `getVideo()` read comes back with no `blob` returns from the conversion instead of
handing the converter nothing, which used to flash "Starting conversion… 0%" and silently return
to idle with no file and nothing said — one MP4/M4A guard covers both formats, same as everything
else in that hook.

**`TAKE_NOT_CRASH_PROTECTED` only takes a free channel** (ESCSUITE-466). It says a take is being
kept in memory only, because this browser will not keep it on the device (or, on the
MediaRecorder path, records MP4, which recovery cannot read). Every other start
notice names something the take is actually missing, such as the microphone or the system
audio. This one names only what a crash would cost, so it is set only if nothing else is
showing when the take store answers.

**`TAKE_STORAGE_FAILED` and `RECOVERY_FAILED` say what to do first** (ESCSUITE-466). A take
that ran out of storage can't be recovered into the library until about its size is free again,
so the first says to free space before recovering. A failed recovery sets the take aside for the
visit, so the second says to reload the page to try again or to discard it.

**`REGION_LOST` is said mid-take, once** (ESCSUITE-571). A region take whose shared picture
changes size or surface records black for the rest of the take (see "Recording a region of the screen" in
[`recording-modes.md`](recording-modes.md)). The moment that happens, the controller sets this
notice, whatever else is showing: the rest of the recording has no picture, and the user can only
fix that by stopping. Every guard of the take (the WebCodecs recorder's, and the compositor's for
the preview or the canvas MediaRecorder records) reports to one handler made per take, so the
notice is raised once per take on every path, and never by a take that is over.
