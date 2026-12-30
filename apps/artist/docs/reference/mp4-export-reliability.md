<!-- Moved verbatim from apps/artist/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# MP4 Export Reliability (`src/core/exportMP4.ts`)
MP4 export includes robust error handling and codec compatibility:
- **H.264 codec validation**: Uses `VideoEncoder.isConfigSupported()` to verify codec support
  before encoding — and since ESCSUITE-175 **before mixing the audio, loading any media or
  starting the muxer**, so a browser that cannot encode H.264 pays for none of it. A refusal is
  `ExportError(MP4_NO_CODEC_REASON)`, the dialog's own sentence
- **AAC validation, in the same breath**: `isAudioCodecSupported(aacEncoderConfig(…))` right after the
  video ladder. No AAC encoder means the sound cannot be carried however long it is mixed, so
  `extractAndMixAudio` is skipped outright, `noAudioNote('mp4')` goes out through `onProgress`, and
  the result carries `audio: false`. It used to be probed deep inside the export, where a refusal
  set `audioData = null` behind a `console.warn` and the export reported "Export complete!" over a
  silent file (ESCSUITE-175; Firefox 155 is the browser, measured 2026-10-02)
- **Codec fallback chain**: `mp4VideoCodecConfigs(width, height, bitrate, frameRate)`
  (`exportTypes.ts`, so the dialog's probe and this `configure()` read one list — ESCSUITE-175)
  tries five H.264 profiles across two hardware-acceleration passes — `prefer-hardware` first,
  then `no-preference` so the headless/CI path works without a GPU. Each
  pass walks High Profile (`avc1.640028`) → Main Profile (`avc1.4d0028`) → Baseline Profile
  (`avc1.42001f`) → High Profile Level 5.1 (`avc1.640033`) → Main Profile Level 5.1
  (`avc1.4d0033`); the first three are Level 4.0/3.1, which `isConfigSupported` rejects above
  1920x1080, so the two Level 5.1 entries are listed last and exist to cover 1440p and 4K
- **Encoder error tracking**: Captures errors from encoder callbacks and propagates them instead of silent failures
- **Backpressure timeout**: 30-second timeout on encoder queue wait to detect stuck encoders, via
  the same `waitForEncoderBackpressure()` (`exportTypes.ts`) `exportWebM.ts` calls — see "WebM
  Export Reliability" below for why it is one function rather than two copies of the same loop
- **The backpressure wait ends on the encoder's `dequeue` event, not on a timer (ESCSUITE-723).**
  The wait used to sleep 5 ms between looks at `encodeQueueSize`. A browser runs a hidden tab's
  timers about once a second, so every wait cost a second and an export whose decoder kept full
  speed in the worker still crawled as soon as the encoder fell behind. `dequeueOrTimer()`
  (`exportTypes.ts`) now resolves on the encoder's next `dequeue`, which a hidden tab still gets at
  once; the 5 ms timer stays only as the backstop for an encoder that dies or stops without firing
  one. WebM export shares the function. `apps/e2e/tests/regressions/ESCSUITE-723.spec.ts` slows the
  encoder and the timers and checks that no wait runs out its timer
- **Quality-based audio bitrate**: Audio bitrate scales with quality setting (128k/192k/256k) instead of hardcoded value
- **Error checkpoints**: Validates encoder state at loop start, during backpressure, and before finalization
- **A picture nothing can decode fails the export by name (ESCSUITE-719).** A browser fires
  `loadeddata` for the sound of a movie whose picture codec it cannot decode, with a 0×0 picture, and
  the export used to draw that element: black frames under "Export complete!", or an `ok: true` job
  from the render kit. `loadSourceVideo` (`frameSource.ts`) now rejects such an element with
  `NoPictureError`, and the load loop decides, by the same two questions the WebM and GIF exports ask
  (`elementFrames.ts`, ESCSUITE-695): a file whose container declares only sound (`containerTracks`)
  is kept as sound, as a microphone take labelled video needs; a source no exported frame shows
  (`needsPicture`) is skipped with a log line; anything else is `ExportError` "Could not read <name> —
  the browser could not decode it", before the muxer starts. An MP4 the decode worker reads never
  reaches this. **Part-way through**, a source the worker gives up on whose `<video>` will not load or
  has no picture, and a further slot's element that will not, reject with `SourceUnreadableError`,
  which `getFrameAtTime` lets through as it does `SourceNotSeekableError`. A Cancel during either
  load is reported as a Cancel, not as an unreadable file. Covered by
  `apps/e2e/tests/regressions/ESCSUITE-719.spec.ts`, the headless bundle spec and the kit's
  `run.chromium.test.ts`
- **The decode worker starting up can no longer hang the export (`core/videoDecodeManager.ts`,
  `core/frameSource.ts`, `core/frameManager.ts`, ESCSUITE-153 / ESCSUITE-29 Mechanism 2).**
  `VideoDecodeManager.initialize()` used to resolve only on the worker's `WORKER_READY` message;
  a worker that never started — missing from a standalone download (its own fix is below), blocked
  by a CSP, or that fired `error`/`messageerror` instead — left the promise unsettled forever, and
  `FrameSourceFactory.initialize()` awaited it directly, so the export parked at "Loading media
  files…" with nothing thrown, nothing logged, and no way for Cancel to free it (`checkAborted()` is
  only consulted at points the export had not yet reached). `initialize()` now always settles:
  reject immediately on the worker's own `error` or `messageerror` event (the message names the
  worker), reject after a bounded 10s timeout if it posts nothing at all, and reject immediately if
  an optional `AbortSignal` is already aborted or aborts while the wait is pending — threaded down
  from `exportToMP4`'s own `signal` through `createFrameManager` so Cancel does not have to wait out
  the full timeout. `FrameSourceFactory.initialize()` catches that rejection, logs it, and sets
  `useWebCodecs` false instead of letting it escape — so `createSource()` takes the HTMLVideoElement
  path for every source, the same degradation it already takes per-source for an unsupported codec,
  rather than failing or hanging the whole export.

`exportWebM.ts`'s `encode()` call (ESCSUITE-131) is wrapped in
`try { videoEncoder.encode(frame, { keyFrame }) } finally { frame.close() }`, mirroring the
frame-closing shape of MP4's own encode block (which closes the canvas-drawn frame on both its
success and its fatal-retry paths): an encoder that throws mid-export no longer leaves the frame
it was encoding for the GC to finalise on top of the error that is already failing the export.

## Long exports (ESCSUITE-367)

Chromium refuses any single `ArrayBuffer` of 2 GiB or more (Chromium 141: 1.99 GiB allocates,
1.999 GiB throws `RangeError: Array buffer allocation failed`). A user's two-hour CRAFT recording
failed every MP4 export because three things grew past it:

- **The output file.** `BufferTarget` with `fastStart: 'in-memory'` built the whole MP4 in one
  buffer at `finalize()`, after the whole encode: about 55 minutes at Medium (5 Mbps). Both
  exporters now write through a `StreamTarget` into `createChunkCollector`
  (`core/chunkCollector.ts`), which keeps parts and moves every 64 MiB (`SPILL_BYTES`) into a
  Blob, so no single buffer approaches the limit and the browser's blob store may move large
  blobs out of the renderer (Chromium keeps them in the browser process and can spill them to
  disk; that is the browser's choice, not something the app controls). A multi-gigabyte export
  therefore needs about that much free disk; a refused blob fails at download, not during encode. A write-back into a Blob
  part splices it. MP4 uses `fastStart: 'reserve'`, so the moov stays at the front as before,
  with each track's `maximumPacketCount` a third over the expected count plus 64 (one video
  packet per frame; one AAC packet per 1024 audio frames). Reserve mode holds packets back until
  every track has produced its first one, so both exporters encode and flush the audio
  **before** the frames: otherwise the whole video would wait in memory for the first audio
  packet.
- **The audio mix** covered the whole timeline interleaved (2.76 GB for two hours, refused before
  a frame was encoded, even for a range export). It now covers only the exported range, one
  array per channel.
- **Each source's audio** was read whole, twice, then decoded whole; see `audioMixer.ts` in
  `core-modules.md`.

One channel's array at 48 kHz holds a little over three hours, so an exported stretch longer
than `EXPORT_MAX_SECONDS` (3 h) is refused up front by `exportedLengthReason` in the dialog and
in both exporters, with a sentence pointing at in and out points (`EXPORT_TOO_LONG_REASON`; the
dialog shows it as visible text naming the I and O keys, ESCSUITE-385). Only the stretch encoded
counts: a section of a longer timeline exports. Regression spec:
`apps/e2e/tests/regressions/ESCSUITE-367.spec.ts` (a two-hour timeline, a two-second section).

