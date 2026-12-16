# Export file size: the estimate and "File size" targets (`src/core/fitSize.ts`, ESCSUITE-609)

The export dialog shows what a WebM or MP4 export will weigh before it runs, and its **File
size** choice (No limit, Under 10, 25 or 100 MB, or Custom…) makes the export land at or under a
size. The headless kit takes the same target as `options.fitUnderBytes`.

## Units

A target is a whole number of bytes from `MIN_FIT_UNDER_BYTES` (100,000) to
`MAX_FIT_UNDER_BYTES` (4,000,000,000). The dialog speaks MB, where **1 MB is 1,000,000 bytes**
(`BYTES_PER_MB`), so a file "under 10 MB" also fits a 10 MiB limit. `fitUnderBytesOrOff` is the
one gate: anything else (a setting saved before ESCSUITE-609, an out-of-range number, a
non-integer) is no target. The GIF estimate (`estimateGifBytes`) still formats with
`formatFileSize`, in binary units.

## The size model

`estimateExportBytes(input, { videoBitrate, audioBitrate })` is the bitrates over the encoded
length plus `containerOverheadBytes`:

- the length is `encodedFrames(seconds) / 30`, the frames the exporter encodes;
- audio counts only when `input.hasAudio`: the project may carry sound
  (`projectHasAudio`, which errs towards true) **and** this browser encodes the format's audio
  (Firefox and Linux Chromium have no AAC encoder, so their MP4 estimate has no audio);
- MP4 overhead is about 5 KB plus 35 bytes per reserved video packet and 45 per reserved AAC
  packet (`reservedPacketCount`, the same count `exportToMP4` reserves for `fastStart:
  'reserve'`); WebM's is about 2 KB plus 10 bytes a frame and 8 per 20 ms Opus packet.
  Measured against a real Mediabunny mux in `fitSize.test.ts`, which holds the model at or above
  the measured overhead and within 25% (+3 KB) of it.

With a Quality preset the estimate is the preset's nominal bitrates, which an encoder spends only
on footage busy enough to need them; simple footage comes in under it, and the dialog says so
("Simple footage often comes out smaller"). On the e2e fixture (below) it lands within 15%.

## Fitting a target

`fitUnder(target, input)` plans the bitrates:

1. The budget is `FIT_BUDGET_SHARE` (92%) of the target, less the container overhead, in bits
   over the length. The other 8% absorbs what rate control does not predict: a constant-bitrate
   encoder landed 0–7% over its rate on a 5 s clip (Chromium and Firefox, 2026-12-15).
2. Audio takes the highest of `FIT_AUDIO_BITRATES` (MP4 128/96 kb/s, WebM 128/96/64 kb/s) that
   leaves video at least 1.5× its floor, else the lowest.
3. Video takes the rest, capped at `FIT_MAX_VIDEO_BITRATE` (the High preset's 10 Mb/s), and must
   be at least `videoBitrateFloor`: `MIN_BITS_PER_PIXEL` (MP4 0.06, WebM 0.035) × width ×
   height × 30. Below that the encoders do not keep their rate: Chromium's H.264 has a
   quantiser floor and landed 1.5–1.65× over at 0.03–0.04 bits per pixel; VP9 at 0.02 landed
   1.24× over. A target that leaves less is refused as `{ fits: false, minimumBytes }`.

`exportBitrates(options, input)` is what both exporters and the dialog call: the preset's
bitrates without a target, the plan with one, or the refusal.

## Rate control and the cap

Under a target both exporters configure `bitrateMode: 'constant'` first
(`webMVideoCodecConfigs` / `mp4VideoCodecConfigs` with `constantBitrate`), each rung of the ladder
tried constant then the plain ladder, so a browser that refuses constant mode still exports. The
default variable mode overshot 30–60% on short busy clips; constant landed 1.00–1.07×.

Nothing oversized is ever saved. The sink is wrapped in `capSink`, which tracks the furthest
byte the muxer has written. The exporter checks it in its own frame loop and again after
`finalize()`, before `sink.finish()`, and throws `ExportError` with code
`TARGET_SIZE_EXCEEDED` ("The export passed 10 MB at frame N of M, so it was stopped and nothing
was saved…"). The check is the exporter's own, so the code survives a muxer that fails on the
same write. A file sink's swap copy is discarded, as for any failed export.

A target that cannot fit is refused before any mix, media load or encoder with
`TARGET_SIZE_UNREACHABLE` ("10 MB is too small for this export at 1920×1080: it needs at least
14.2 MB. Choose a lower resolution, a larger size or a shorter section."). The size it names is
rounded up to 0.1 MB, so it fits.

Without a target nothing changes: the exporters configure the preset bitrates with no
`bitrateMode`, reserve the same packet counts and write straight to the sink
(`export.fitSize.test.ts` pins this).

## The dialog

- **File size** (`id="export-fit-under"`) sits under Resolution, for WebM and MP4; GIF hides it,
  and a GIF export never carries the target. Custom… shows an MB field; a value outside 0.1–4000
  disables the export button with "Enter a size from 0.1 to 4000 MB."
- Under a target **Quality** is disabled ("Set by the file size limit.").
- **The estimate** (`data-testid="export-size-estimate"`, its bytes in `data-bytes`) reads
  "Estimated size: about 8.6 MB, under 10 MB" under a target.
- **A refusal** (`data-testid="export-fit-refusal"`, `role="alert"`) replaces the estimate and
  disables the export button, with a "Use 720p (1280×720)" button for the largest preset with
  fewer pixels than the current output that does fit (`largestResolutionThatFits`), or "Choose a
  larger size or a shorter section." when none does. It never offers a larger preset or the
  current one.
- The codec probes are asked at the derived bitrate under a target (see
  [`export-dialog-browser-support.md`](export-dialog-browser-support.md)).
- The target is saved in `lastExportSettings.fitUnderBytes` and restored through
  `fitUnderBytesOrOff`; a size not on the list comes back as Custom….
- The "Try WebM Instead" and "Try MP4 Instead" buttons re-export with the same advanced
  settings, the target included, so the other format is held to it too; after
  `TARGET_SIZE_EXCEEDED` the message on screen says nothing was saved.
- **The quick export** (ESCSUITE-632): the buttons above Advanced options (Download WebM, or
  Export Section and Export Full Video) always export WebM at Medium quality and the project's
  size with no target (`QUICK_EXPORT_OPTIONS`). Their accessible names say so after their words
  ("Download WebM, Medium, no size limit"), so none shares a name with the Advanced button, and a
  line under them says it on screen. While a size is chosen for WebM or MP4 (a listed size, or
  Custom… even before a valid size is typed) they are disabled, pointing with `aria-describedby`
  at a line that sends the user to the Advanced button or to No limit. With In and Out points
  set the Advanced button exports the section, so there the line says it keeps to the limit for
  the section and that the full video needs No limit. GIF has no target, so a size left over
  from WebM or MP4 does not turn them off.

## Headless

`options.fitUnderBytes` in a job spec (`services/headless-artist/src/jobSpec.ts`): an integer in
the same range, refused on a `gif` job. Both codes are permanent failures (exit 2, 400 under
`serve`); `TARGET_SIZE_EXCEEDED` is only because the reference image encodes in software, so a
retry writes the same bytes. See [`headless-render-bundle.md`](headless-render-bundle.md).

## Tests

- `src/core/fitSize.test.ts`: the model, the plan, the refusal, the offer, the errors, `capSink`.
- `src/core/export.fitSize.test.ts`: both exporters under a target, the legacy path, the cap in
  the frame loop and after `finalize()`, the code surviving a muxer failure.
- `src/components/Export/ExportDialog.fitSize.test.tsx`: the dialog, and the quick export beside a
  target (ESCSUITE-632).
- `apps/e2e/tests/export/fit-size.spec.ts`: the real export, against
  `apps/e2e/fixtures/fit-size/busy-zoom.webm`, footage generated (`make-fixture.sh`) to spend the
  bitrate it is given, with dense stereo sound. "Low" at 720p lands within 15% of its estimate,
  and a 1.5 MB target refused at 1080p, then taken at the offered preset, lands under 1.5 MB and
  within 15% of its plan. Measured in Chromium and Firefox; WebKit runs in CI's cross-browser job.
- `apps/e2e/tests/regressions/ESCSUITE-632.spec.ts`: on the same fixture, exports with every
  enabled button under "Under 10 MB" (each lands under it or its name says it has no limit) and
  checks that a refused target leaves no enabled button with the refused one's name.
