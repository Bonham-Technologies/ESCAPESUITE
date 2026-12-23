<!-- Moved verbatim from apps/craft/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Recording Modes
- **Screen Only**: Display capture without audio
- **Screen + Mic**: Display with microphone audio
- **Screen + System**: Display with system audio (where supported)
- **Screen + Both**: Display with mic and system audio
- **Webcam Only**: Camera with microphone
- **Picture-in-Picture**: Screen with webcam overlay (adjustable position, size, shape)
- **Picture-in-Picture, separate tracks** (opt-in): the same sources recorded as up to **four**
  files — the screen (still carrying the mixed audio), the webcam, the microphone and the system
  audio — instead of one composited overlay

**The two PiP modes are two pipelines, and only one of them is the default.** Composited
PiP is unchanged: the `Compositor` draws the overlay, `canvas.captureStream(30)` feeds
MediaRecorder, and `fixWebMMetadata()` repairs the container at save time — which is what
the `pip-seekable` specs guard. **Separate tracks** (ESCSUITE-14, off by default, toggled in
the Webcam Overlay panel) routes the take through `WebCodecsRecorder` instead: one recorder
holding **two `VideoEncoder`s and two Mediabunny outputs**, both stamped by the one
`nextFrameTiming()` clock, so the two blobs are frame-aligned by construction rather than by
measurement — which is exactly what two MediaRecorders started back to back could not give.
Since slice 3 it holds **one `AudioEncoder` and one Opus-only output per audio source the take
really has** as well, counting their samples from the same `start()`, so the sound is split on
the same terms the picture is. The primary output keeps the mixed audio either way, so a
screen-only download is a complete, audible recording.
The compositor still runs in that mode but **only for the preview**
(`Compositor.startPreviewOnly()`, no `captureStream`); the preview *stream* the store holds is
then the raw screen, because the canvas itself is what `RecordingPreview` puts on screen.

**Which mode a take is, is decided once and handed to everything.**
`useRecordingController` computes `config.separateTracks && isPiP &&
canUseWebCodecsRecorder(true, true, true)` before the countdown, and that one answer drives the
compositor's mode, `createRecorder`, `getRecorderType()` (which is what the save path keys the
container repair off) and the config the recorder is initialized with. So a take cannot change
pipeline half-way, and a browser that cannot serve the mode cannot be left with a recorder
building a pipeline it cannot read.

The mode is **Chromium/Edge only** and says so: `canRecordSeparateTracks()`
(`core/webcodecsSupport.ts`) wants WebCodecs *and* `MediaStreamTrackProcessor`, and
`utils/separateTracksReadiness.ts` turns a "no" into the sentence on the disabled toggle —
the browser's answer first, then the storage headroom, which is measured for roughly double
the bitrate (`hasSeparateTracksSpace`, computed beside the record button's own
`hasStorageSpace` by one `refreshStorageSpace()`). **The same headroom check also reaches the
Record button** (ESCSUITE-176): the toggle's gate can refuse switching the mode *on*, but not a
take already configured for it, so before this the button stayed live and a take with no room for
two tracks started anyway. A failed save reports `SAVE_FAILED`. A partial write names
the missing tracks and keeps the temporary copy for recovery. `recordBlockedReason()` asks the same `hasSeparateTracksSpace`
question whenever the config would actually run the mode (both sources on, the toggle on), and
reuses `SEPARATE_TRACKS_NO_SPACE_REASON` rather than a reason of its own — the two gates say the
exact same sentence for the exact same fact. The webcam pipeline is deliberately
track-processor only: the primary keeps its `<video>`+canvas fallback because a take must
record *something*, and where the processor is missing the recorder warns and records the
screen alone — as it does for **every** way the webcam half can refuse to be built, including a
muxer or an encoder that will not start (see "Recorder lifecycle"). The toggle exists only while screen **and** webcam are both on, because a
webcam-only take already *is* the webcam — the recorder ignores the flag for one.

Which sources are captured is `src/hooks/useMediaStreams.ts`; what is done with them — countdown,
start, pause, resume, stop, cancel and teardown — is `src/hooks/useRecordingController.ts`.

## Choosing the microphone and camera (ESCSUITE-511)

The Webcam and Microphone rows in the Sources panel each carry a device picker
(`components/SourceToggles/DevicePicker.tsx`), and a **Voice processing** switch sits under the
four rows. Before the site has camera or microphone permission the browser hides device names
and ids, so each picker offers only "Default camera" / "Default microphone"; once a take's
request — or a **Test microphone** (below) — has granted permission the pickers list every device by
name. A remembered device the
browser does not name yet shows as "Last chosen …". The pickers and the switch are frozen while
a take is live, like the source toggles, and disabled for a source the browser cannot capture.

- **What a take asks for.** `useMediaStreams` reads `devicePreferences` from the store when the
  take starts and passes the choice to `requestWebcam(deviceId)` /
  `requestMicrophone({ deviceId, voiceProcessing })` (`core/permissions.ts`). A chosen device is
  asked for **exactly** (`deviceId: { exact: id }`), so the browser cannot quietly substitute
  another; "Default" asks for no device id at all. The constraints are built in
  `core/captureDevices.ts` (`webcamConstraints`, `microphoneConstraints`).
- **Voice processing** (on by default, which is how every take was recorded before) sets
  `echoCancellation`, `noiseSuppression` and `autoGainControl` together; off turns all three off,
  for music or a microphone that already processes its sound.
- **Remembered on the device.** The choices live in `localStorage` under
  `escapecraft-microphone-device`, `escapecraft-camera-device` and
  `escapecraft-voice-processing` (`readDevicePreferences` / `storeDevicePreferences`), read when
  the store is created and written by `setDevicePreferences`. Nothing goes over the network.
  Where storage is blocked (a sandboxed embed, some private windows) the choice lasts until the
  page closes. Choosing "Default" forgets the device; an unplugged device stays remembered, so it
  is chosen again when it comes back.
- **A remembered device that is gone falls back to the default, and says so.** A request for an
  exact id that matches nothing rejects with `OverconstrainedError` (or `NotFoundError`);
  `useMediaStreams` then asks for the default instead and reports the source in
  `defaultedDevices`, and the controller raises `chosenDeviceMissing` (see "Errors and
  notices"). Any other failure — a refusal, a device in use — is handled exactly as before (a
  lost microphone does not cost the take, ESCSUITE-184; a lost camera does not cost a screen take,
  ESCSUITE-342). While idle, `hooks/useCaptureDevices.ts` also notices a remembered device missing
  from the browser's list and says so once, on a free notice channel, before any take is started.
- **The list follows the hardware.** `useCaptureDevices` reads `enumerateDevices()` on mount, on
  every `devicechange` and after every recorder state change (the first request of a take is
  what grants permission and so reveals names). It never touches a running take: the take keeps
  the streams it opened at Start, nothing is requested again, and the missing-device notice
  waits until the take is over.
- **The level meter follows the chosen microphone.** The meter reads the recorder's analyser of
  the stream the take opened, so from the countdown on it shows the chosen microphone. Before a
  take, only **Test microphone** (below) shows it.
- **Layout and locators.** The pickers and the switch carry no `sourceToggle` class, and the switch
  sits outside the rows' container: e2e specs address a source row as `[class*="sourceToggle"]`
  filtered by text and count its four `button[aria-pressed]` switches. The Float controls window
  and embedded mode are unchanged.

`apps/e2e/tests/regressions/ESCSUITE-511.spec.ts` drives all of this with stubbed devices.

## Testing the microphone (ESCSUITE-554)

CRAFT opens no camera or microphone before Start (owner decision B2, "Errors and notices"). The
opt-in exception, owner option A, is a **Test microphone** button under the microphone picker
(`hooks/useMicrophoneTest.ts`, drawn by `SourceToggles`):

- **Only where a take would open a microphone.** It is shown while the Microphone source is on
  and the browser can capture one (the same `microphoneOn` the take and the meter use), hidden
  when the source is off or unavailable, and disabled with the pickers while a take is live.
- **Only the chosen microphone, only on a click.** A click asks `requestMicrophone` for exactly
  what a take would: the picker's device as `deviceId: { exact }` (no device id for "Default")
  and the "Voice processing" constraints. No camera is asked for.
- **A level meter while it listens.** The panel's own `AudioLevelMeters` (Mic only) reads an
  analyser on the test's stream every 80 ms, like the recorders. The level stays in the hook,
  never in the store, so the take's meters are untouched.
- **Closed again, all tracks stopped** (so the browser's recording indicator goes off): after
  `MICROPHONE_TEST_MS` (10 s), on a second click ("Stop test"), when the microphone picker or the
  "Voice processing" switch changes, when the Microphone source is switched off, when a take
  starts, when the device ends the track, and when the panel unmounts. These are a store
  subscription, so the test closes synchronously with the state change, before the take asks for
  its own microphone. A request still waiting on the browser when the test is called off is
  closed the moment it lands.
- **The pickers fill in.** A granted test is permission arriving before any take, so
  `useCaptureDevices(grants)` reads `enumerateDevices()` again on each one and both pickers, the
  camera's too, list the devices by name.
- **Accessibility.** The button's words say what a click does ("Test microphone" / "Stop test"),
  and the state ("Testing the microphone…", "Microphone test over…", or why it could not open:
  refused, the chosen microphone not connected, or in use) is in a polite live region the button
  is described by. It is deliberately not an `aria-pressed` toggle and not `role="status"`: e2e
  specs count the four source switches as the pressed buttons in the rows' container, and the
  header's status region is the app's one `role`-less polite region that specs look for in the
  header.

`apps/e2e/tests/escapecraft/microphone-test.spec.ts` drives it with Chromium's fake devices (real
tracks, `readyState === 'ended'` after each close) and with the ESCSUITE-511 stubbed devices
(names hidden until granted; only one microphone audible, so the meter shows which one it hears).


## Recording a region of the screen (ESCSUITE-566)

**Record only a region of the screen** (`components/CaptureRegion/RegionSetting.tsx`, under the
Sources panel) is off by default and lasts for the session (`config.recordRegion`, never stored).
With it on, a take with a screen stops after the share picker, still in `'preparing'` and before
anything is built, and the preview shows what was shared with the region editor over it
(`RegionSelector.tsx`): drag on the picture, or type **Left / Top / Width / Height** in the
source's pixels. The form sits under the preview so it covers none of the picture. "Record this
region" (or Enter) confirms; "Reset to whole screen" puts the fields back to the whole source;
Cancel, Escape, or the share ending calls the take off and releases the capture exactly as a
cancel in `'preparing'` always has. With the setting off, nothing about a take changes: there is
no framing step and the recorder is initialized with the same config as before.

- **The geometry is one pure module**, `core/captureRegion.ts`: the letterboxed picture inside the
  preview (`contentRect`), a drag as fractions of the source (`regionFromDrag`), fractions to
  source pixels (`toSourcePixels`) and back, and `clampCrop`, which every rectangle reaching a
  canvas or an encoder passes through: even origin and size (4:2:0 frames, VP9), inside the
  source, at least `MIN_REGION_SIZE` (32) on each side. A region covering the whole source is no
  region (`cropForTake` answers null) and the take records as one with the setting off.
- **The rectangle recorded is the one drawn.** The region is kept as fractions and turned into
  pixels when it is confirmed, against the frame the preview `<video>` really shows
  (`videoWidth`/`videoHeight`, once it shows the share), not the track's settings, which can have
  no size (1920×1080 is only the last-resort guess). The preview's first frame and any resize of the
  shared window during the framing step update the framing request, and the selector starts again
  for the measured size. The recorder takes the crop as given and does not refit it.
- **The region fails closed once the take starts.** The crop is in the pixels of the frame it was
  fitted against, and pixels mean the same part of a window only at the same scale. The capture is
  asked for at most 1920×1080 (`requestScreenCapture`), which Chromium treats as a downscale limit,
  so a shared window larger than that, before or after a resize, is scaled by a factor that changes
  with its size; a window moved to a display with another pixel ratio changes its pixel size at the
  same layout; and `surfaceSwitching: 'include'` lets the user switch what is shared mid-take
  (a same-size tab keeps the frame size and `displaySurface`, and Chromium may not change the
  track's `deviceId`). So a region take asks with `surfaceSwitching: 'exclude'`
  (`requestScreenCapture(audio, { lockSurface: true })`, from `useMediaStreams`; every other take
  asks exactly as before), and the surface check below is defence in depth. In each case the same pixel crop would show something the user did not draw, and no frame says
  which happened. So the crop is a `TakeCrop` carrying its `basis` (the frame size and the shared
  surface, `displaySurface|deviceId` from the track's settings, at confirm), and every path reads
  each frame through one `RegionGuard` (`captureRegion.ts`): from the first frame whose size differs
  from the basis (compared even-floored, as whole 4:2:0 samples), or whose stream no longer carries
  the same track showing the same surface, the guard is lost and **the rest of the take is black**,
  even if the size comes back (a window moved between displays can return to the same pixel size
  at another scale). There is no partial read: a frame is either the crop as drawn or black. A
  frame with no size yet (a `<video>` with nothing decoded) is black without ending the region. The
  crop itself never moves (`clampCrop`, which shifts an origin to save a size, is only for choosing
  the region). This also covers a resize between confirming the region and the countdown's end:
  such a take is black from its first frame. A resize that leaves the frame size unchanged (a
  window above the capture limit resized at the same aspect ratio) does not go black: the frame
  still shows the same fraction of the source. The take says so the moment the region is lost
  (ESCSUITE-571): the guard's `onLost` fires once, on the frame that ends it, through the
  WebCodecs recorder's `onRegionLost` and the compositor's `setRegionLostHandler` (preview or
  recorded canvas), and the controller raises `REGION_LOST` in the one notice channel, once per
  take whichever guard finds out first (see [`errors-and-notices.md`](errors-and-notices.md)).
  `drawRegion` draws the whole picture scaled and
  offset so the crop fills the canvas, with no source rectangle, so a `<video>` that takes a
  new-size frame between the size check and the draw still shows only the same fraction of it.
  A region take's thumbnail comes only from the cropped compositor canvas; without one the save
  decodes it from the (cropped) file, never from the whole-screen preview.
- **Remembered as fractions** (`captureRegion` in the store, session only), so the next take's
  framing step starts from it even when a window of another size is shared. Confirming the whole
  source forgets it.
- **How each path crops.** `useRecordingController` resolves the crop once, after the framing
  step, and hands it to everything below:
  - *Screen only, WebCodecs:* the recorder gets the raw screen and `screenCrop`; the encoder is
    configured at the region's size and each frame the guard reads is copied with `visibleRect`
    set to the region (`new VideoFrame(frame, { visibleRect })`, no pixel copy). Every other frame
    is encoded as a region-sized black frame, with nothing read out of it, not skipped, so it keeps
    its slot on the recording clock and any key frame due in it. The `<video>`+canvas fallback
    draws only the region, through `drawRegion`, which fills black where the guard will not read.
  - *Screen only, MediaRecorder* (no WebCodecs): a `Compositor` with the region and no webcam is
    started and its canvas is recorded, so the cropping canvas is the only thing MediaRecorder sees.
    Should that canvas have no output stream, the controller calls the take off with the start
    failure notice rather than hand MediaRecorder the raw screen.
    That canvas is the region's own size, with no 1280-pixel cap (the fifth constructor argument):
    the cap is for the overlay's draw cost, and a screen take with no region records at full size.
  - *Composited picture-in-picture:* the compositor's canvas is the region's size and draws only
    the region, through the same guard (a lost region is black under the overlay, which is still
    drawn); the overlay is placed and sized against the region, not the whole screen. The
    compositor's 1280-pixel width cap still applies, so a region wider than 1280 is recorded scaled
    to 1280 wide (height kept even), exactly as a whole-screen composited take is.
  - *A hidden CRAFT tab:* where the compositor's canvas is what is recorded (the two cases above),
    its loop would stop with `requestAnimationFrame` whenever the CRAFT tab is hidden, freezing the
    take, where a screen-only take on the raw track keeps recording. So a compositor started with
    `start()` draws on `core/hiddenTabTicker.ts` while `document.hidden`: a dedicated worker's
    timer, started from a `blob:` URL, which browsers do not throttle like a hidden page's timers,
    falling back to a page timer (about once a second in a hidden Chromium tab) where no worker can
    be started. It returns to animation frames when the tab is shown. A `startPreviewOnly()`
    compositor, which nothing records, is left to animation frames. The unit tests cover the switch;
    no automated test hides a real browser tab, so how fast a browser keeps capturing a hidden
    page's canvas is not proven here, and /limitations says to keep the tab visible for the
    smoothest take.
  - *Separate tracks:* the screen file is cropped like a WebCodecs screen take; the webcam file is
    the camera's whole picture, as before.
  - *Webcam only:* there is no screen to crop, so the setting is disabled and says so
    (`REGION_NEEDS_SCREEN_REASON`).
- **The preview and the thumbnail** of every region take come from a compositor drawing the region
  alone (preview-only on the WebCodecs path), so the library thumbnail never shows what was left out.
  `useMediaStreams`' preview effect also re-runs on `isPiPActive`, because the framing step shows
  the raw screen and the take then switches to the canvas with the same `previewStream`.
- **Crash-safe takes and saving to a folder** are unchanged: the region take's file is simply
  smaller, and both keep and write it as they do any take.

`apps/e2e/tests/escapecraft/record-region.spec.ts` shares a screen painted red on its left half and
blue on its right, records the right half on each path (WebCodecs and MediaRecorder screen takes,
a composited PiP take drawn with the mouse, a recovered crash-safe take, a take saved to a folder)
and checks the stored file is the region's size with no red pixel in it. Two more takes (WebCodecs
and MediaRecorder) double the shared canvas's size just after recording starts, where the same crop
would land on the red half, and check the stored take is the region's size and black.
