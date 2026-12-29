# The built-in sample project (ESCSUITE-611)

The empty media library offers **Try a sample project**, so someone with no recording to hand
(or on a machine where they cannot import one) can try the timeline, captions, Redact and export
in a minute. The offer is shown only while the editor holds no work at all: no media in the
library and no clip on the timeline (`VideoLibrary` in `src/components/VideoUploader.tsx` renders
`SampleProjectOffer` inside its "No media uploaded yet" state, and only when `clips.length === 0`).

It also waits for the startup session question to be settled (ESCSUITE-618): while the session
read is in flight or the "Resume Previous Session?" prompt is up, the library is empty but the
offer is hidden. `App` passes `!sessionRestored` through `MediaLibrarySidebar` to `VideoLibrary`
as `sessionDecisionPending`, the same flag the ESCAPECRAFT hand-off holds its take back on
(`useHostIntegration`). A sample made in that window would be left in the library by the Restore,
its placement refused or written over. Start Fresh, or a read that finds nothing, shows the offer;
a Restore brings work back, so it stays hidden. Pinned by `App.sampleOffer.test.tsx` and
`apps/e2e/tests/regressions/ESCSUITE-618.spec.ts`.

## The media: made in the page

`src/core/sampleProject.ts` draws every frame on a 960x540 canvas (`drawSampleFrame`): a title, a
running clock, a dot that crosses the frame once, and a yellow card with a made-up account number,
the thing the Redact box hides. The bottom fifth stays plain for the caption. Nothing is
downloaded and nothing is embedded in the bundle, so it works in the offline single-file build
under its Content-Security-Policy (`apps/e2e/tests/standalone/artist-sample-project.spec.ts`
asserts that the press makes no request of any kind).

- **Where the browser can encode WebM** (`hasWebMEncodeGlobals` and `findSupportedVideoConfig`
  over `webMVideoCodecConfigs`, the same probe and ladder the WebM export uses, VP9 then VP8),
  `encodeSampleVideo` encodes five seconds at 30 fps, a key frame each second, into a WebM with
  mediabunny (`Sample clip.webm`). When the encoder falls behind, the loop waits on its `dequeue`
  event through the exporters' `waitForEncoderBackpressure` (ESCSUITE-725): the timer it used
  before runs about once a second in a hidden tab, where the encode took 14 to 15 s instead of
  0.7 s (Chromium, measured). Packets reach the muxer in order; a write that fails becomes
  the encode's failure. An encoder that takes no frame for 10 s, or whose `flush()` has not
  finished 10 s after it was called, counts as a failure too (`ENCODER_STALL_MS`), and so do the
  muxer's last writes and its `finalize()` (ESCSUITE-618), so the offer never stays busy for good.
  On any failure the encoder is closed before the muxer is cancelled; only a muxer still `started`
  is cancelled (mediabunny's cancel of one still finalizing waits for that finalize), and the cancel
  has the same 10 s limit.
- **Where it cannot** (no `VideoEncoder`, as in Linux WebKit, or neither codec configures), or
  where encoding fails part way, `createSampleMedia` falls back to `renderSampleStill`: the first
  frame as a PNG (`Sample picture.png`), which the timeline takes as an image clip. So the button
  works in every browser; it never needs MediaRecorder.

The file is then imported exactly like a dropped one (`processMediaFile`, then `addSourceVideo`),
so it is stored in IndexedDB, gets a thumbnail and can be removed with the library's Remove.

## The timeline half: one undo step

`placeSampleProject(source)` (`src/store/projectSlice.ts`, built by `sampleProjectFields` in
`src/store/sampleProject.ts`) writes, in one `set` with one history entry:

- the clip, from 0, for the sample's length, on the lowest empty track that is showing and not
  locked (a new one otherwise), fitted to the canvas as "Add to timeline" fits a clip;
- a Redact box (`redactionShapeData`) on a new track at the top, for the clip's length. Its
  position is the sample frame's `SAMPLE_REDACT` mapped through the clip's drawn rectangle, so it
  stays on the card on a portrait or square canvas too;
- one caption on the Captions track (the one already there, or a new one), in the look an
  imported caption gets (`captionStyleFor`, wrapped to `captionWrapColumns`). Where that track is
  locked, the sample goes on without its caption and no second Captions track is made, as
  `addCaptionCues` adds none there (ESCSUITE-84); `placeSampleProject` then answers
  `'placed-without-caption'` and the offer says the Captions track is locked (ESCSUITE-618);
- one marker, "Sample marker", passed to `pushToHistory` as an added marker (ESCSUITE-578), so the
  same undo removes it.

It also names an unnamed project "Sample project" and puts the playhead at 0. One undo takes all
of it off; redo puts it back. The file stays in the library, as every import does (`addSourceVideo`
records no step, ESCSUITE-244), so the offer does not come back after the undo.

`placeSampleProject` refuses, writing nothing, when the timeline already holds a clip or the
library holds anything but the sample (something was imported while the sample was being made).
The offer then says the sample is in the library but was not placed.

## Size

The feature adds only its own code to the bundle: mediabunny, the WebM probe and the colour
labeller were already there for export. The offline `dist/index.html` grew by 6,279 bytes (1,579,678
to 1,585,957; 2,160 bytes gzipped) when it landed, against a budget of 300 KB.
