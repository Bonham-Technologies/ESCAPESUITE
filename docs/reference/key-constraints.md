<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Key Constraints

- WebCodecs (ESCAPEARTIST exports) is no longer Chrome/Edge only, and which *codecs* a browser
  that has it can actually encode varies — measured 2026-10-02 on the Playwright 1.63 browsers,
  on a secure origin (`about:blank` is not one and reports no WebCodecs at all): Chromium 153 and
  WebKit 26.6 have `VideoEncoder` with H.264, VP9, VP8 **and** AAC; **Firefox 155 has all three
  video codecs and no AAC encoder**. Firefox 153.9 ESR, as Mozilla ships it for Linux, exports WebM
  with sound (VP9, Opus) and, where the system has an H.264 encoder (Ubuntu's ffmpeg), an MP4 with no
  sound; with the system's codecs off it has no H.264 and ESCAPEARTIST says so (measured 2026-12-30,
  ESCSUITE-736; the `firefox-esr` job in `ci-cd-pipeline.md` repeats the exports with the codecs on
  every night, not the codecs-off case). So both `isMP4ExportSupported(width, height)` and
  `isWebMExportSupported(width, height)` are real asynchronous probes of what this browser can
  configure at the output size, and both answer two questions, `{ video, audio }`, because the two
  failures differ in kind: no picture codec means no export in that format at all, while no audio
  codec (AAC for MP4, Opus for WebM) means a file with no sound in it.
  A browser can therefore offer one format and not the other, or offer MP4 knowing it will be
  silent, and the export dialog says which before the click and what happened after it, rather
  than offering a button that fails the instant it is clicked (ESCSUITE-22/29 gave WebM its video
  probe; ESCSUITE-175 gave MP4 the same and gave both the audio half — it also moved the H.264
  ladder and the AAC probe ahead of mixing the audio and loading the media, so a refusal costs
  nothing). See `apps/artist/CLAUDE.md`'s

  configure at the output size — MP4's answers two questions, `{ video, audio }`, because the two
  failures differ in kind: no H.264 means no MP4 at all, no AAC means an MP4 with no sound in it.

  A browser can therefore offer one format and not the other, or offer MP4 knowing it will be
  silent, and the export dialog says which before the click and what happened after it, rather
  than offering a button that fails the instant it is clicked (ESCSUITE-22/29 gave WebM its video
  probe; ESCSUITE-175 gave MP4 the same and gave both the audio half — it also moved the H.264
  ladder and the AAC probe ahead of mixing the audio and loading the media, so a refusal costs
  nothing). See `apps/artist/CLAUDE.md`'s
  "Export Dialog Browser Support"
- MediaRecorder produces WebM without proper seek metadata (requires post-processing: `webm-duration-fix`
  for the Duration, then — since ESCSUITE-322 — `apps/craft/src/core/webmCues.ts` for a Cues index of every
  video keyframe, because the library cues SimpleBlocks only and Chrome writes a composited-PiP take's
  alpha-VP9 frames as BlockGroups, leaving a 0-byte Cues that Firefox's seek wedges on; guarded
  end to end by `apps/e2e`'s `pip-seekable` specs, one per build pipeline, which read the stored take's
  Cues back; composited PiP takes,
  audio-only takes and any browser without WebCodecs all reach that path, but a composited PiP
  take is the only one the specs can drive in headless Chromium. A separate-tracks PiP take is
  recorded by `WebCodecsRecorder` and needs no repair)
- AudioContext needs `resume()` call due to Chrome autoplay policy
- A browser with no working audio output device (Firefox with no sound server) never starts an AudioContext: `resume()` never settles. CRAFT's recorders wait at most 5 s (`apps/craft/src/core/audioContextStart.ts`, ESCSUITE-390) and then fail the take with a notice naming the audio. For this reason ESCSUITE-389 gives the nightly's runner a PulseAudio sink (a pipe sink timed by the system clock since ESCSUITE-396: on `module-null-sink`, an unmuted `<video>` in Firefox stalls at `currentTime` 0 or crawls, as ESCSUITE-389 saw in Chromium)
- WebKit renders a MediaStream into a `<video>` only while the element is laid out on screen: one that is `visibility:hidden`, `display:none`, off-screen or detached never gets a frame, and its `play()` never settles. Even an on-screen `opacity:0` element starts unreliably while another element already renders the same track. Without `MediaStreamTrackProcessor` (Safari, Firefox) CRAFT's WebCodecs recorder draws frames from a `<video>`, so it uses a transparent on-screen element, borrows the playing preview after 2 s, and otherwise fails the take with a notice (`apps/craft/src/core/frameCaptureVideo.ts`, ESCSUITE-398). Playwright's Linux WebKit also has no `MediaRecorder` (Safari does), so audio-only takes can't be recorded there
- System audio capture only works with getDisplayMedia (Chrome/Edge)
- WebKit draws a `<video>`'s frames (onto a canvas, too) only while the element is laid out on screen: a detached, hidden or off-screen element draws black. ARTIST's preview keeps its `<video>` elements in a 1 px transparent host on screen for this reason (`components/Preview/usePreviewMedia.ts`, ESCSUITE-399)
- The only OPFS write that survives a crash is a `FileSystemSyncAccessHandle` with `flush()`, and it exists only in a dedicated worker. `createWritable()` commits nothing until `close()`. Chromium's IndexedDB also stores a Blob read from OPFS by reference, so deleting the OPFS file breaks the stored copy unless the Blob was copied first. CRAFT's crash-safe takes are built around both (`apps/craft/docs/reference/crash-safe-takes.md`, ESCSUITE-466)
