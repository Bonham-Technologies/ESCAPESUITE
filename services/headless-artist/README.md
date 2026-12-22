# ESCAPEARTIST headless render kit

A one-shot command-line renderer for ESCAPEARTIST projects. You hand it a job spec, it renders
the project in a headless Chromium it launches itself, delivers the finished video to the sink
you named, prints one line of JSON, and exits. Nothing is carried between runs — scheduling,
retries and concurrency stay in whatever broker you already have. (If a process per job is the
awkward part, `headless-artist serve` puts the same renderer behind a two-route HTTP API — see
[HTTP service mode](#http-service-mode).) The kit is the same code the browser editor exports with: `dist/headless.html`
is the ARTIST render engine built as a single inlined page, driven from Node through
Playwright. A file that renders in the editor renders identically here.

Nothing leaves the machine. The driver aborts every `http:` and `https:` request the page makes
(the bundle is fully inline and needs none), so a render touches only the files you pointed it
at and the ones it writes. Install it on a box with more cores or a GPU than a laptop has, on a
network segment with no egress at all, and it behaves the same. Free and Apache-2.0-licensed, like the
rest of ESCAPE Suite — see <https://github.com/Bonham-Technologies/ESCAPESUITE>.

## Quick start

On a bare host with Node 24+ and network access to fetch Chromium once:

```bash
npm install ./escapesuite-headless-artist-<version>.tgz
npx playwright install --with-deps chromium
cp -r node_modules/@escapesuite/headless-artist/examples .
node_modules/.bin/headless-artist render --job examples/job-manifest-volume.json
ls out/            # example-manifest-volume.mp4  example-manifest-volume.manifest.json
```

The fourth command prints one JSON line to stdout describing what it produced; progress and
diagnostics go to stderr. That is the whole interface.

## Install

The kit ships as an npm tarball. It has exactly one runtime dependency — `playwright`, pinned
to an exact version rather than a range, so the browser revision you download always matches
the one the kit was built and tested against — plus an optional one (`@aws-sdk/client-s3`) that
only the S3 sink needs.

```bash
npm install ./escapesuite-headless-artist-<version>.tgz     # adds node_modules/.bin/headless-artist
npm install ./escapesuite-headless-artist-<version>.tgz --omit=optional   # skip the AWS SDK
```

**Node 24 or newer** is required.

### Chromium

The kit does not bundle a browser. Give it one of these two:

1. **Playwright-managed** (recommended). `npx playwright install chromium` downloads the exact
   build this kit is pinned against into `~/.cache/ms-playwright`, and
   `npx playwright install-deps chromium` installs the OS libraries it links against (Debian
   and Ubuntu; needs root). `npx playwright install --with-deps chromium` does both.
2. **A system Chromium.** Point `HEADLESS_CHROMIUM_PATH` at the binary and Playwright will
   launch that instead. Anything recent enough for WebCodecs works; an older build will fail at
   encode time rather than at launch.

The pinned version is **Playwright 1.66.1**. `headless-artist --version` prints it, along with
the kit and engine versions and the commit the kit was built from:

```console
$ headless-artist --version
{"kitVersion":"<kit version>","engineVersion":"2.0.0","commit":"5496954","playwrightVersion":"<pinned Playwright version>","builtAt":"2026-09-07T22:26:33.296Z"}
```

The values above are placeholders so this page does not go stale on every bump: the real ones are
the pinned `playwright` dependency and the `version` in the kit's `package.json`.

### Air-gapped hosts

No network is used **at render time** — the driver aborts every http(s) request the page makes.
The only thing that ever wants a network is the one-time Chromium download, and there are two
ways around it:

- **Pre-seed the browser cache.** Run `npx playwright install chromium` on a machine with
  egress and copy `~/.cache/ms-playwright` (`~/Library/Caches/ms-playwright` on macOS) to the
  air-gapped host. Same Playwright version, same OS/arch. Set `PLAYWRIGHT_BROWSERS_PATH` if you
  want it somewhere else.
- **Use a system Chromium** from your distribution's packages and set
  `HEADLESS_CHROMIUM_PATH`. Nothing is downloaded at all.

The container image in [`Dockerfile`](Dockerfile) needs neither: its base image already carries
the matching browser. Building that image still needs a registry (for the base image and the
one `npm install`), so build it where you have egress and ship the image, not the Dockerfile.

**Installing the kit still needs a registry.** The tarball vendors no dependencies: `npm install`
on it resolves `playwright@1.66.1` (plus `@aws-sdk/client-s3`, unless you pass `--omit=optional`)
the usual way. On a host with no egress, point npm at an internal mirror or copy in a
`node_modules` populated on a machine that had one — same Node major, same OS/arch.

## Job spec

One JSON object, one render. Pass it as a file (`--job path.json`) or on stdin (`render -`).

```json
{
  "jobId": "acme-2026-09-07-0001",
  "input": { "manifest": { "path": "/in/manifest.json" } },
  "options": {
    "format": "mp4",
    "quality": "high",
    "resolution": "1080p",
    "timeRange": { "start": 3.5, "end": 42 }
  },
  "output": {
    "sink": "volume",
    "config": { "dir": "/out" }
  }
}
```

| Field | Required | Value |
| --- | --- | --- |
| `jobId` | yes | Matches `/^[A-Za-z0-9._-]{1,128}$/`, and may not be `.` or `..`. It names the output files and a scratch directory, so it must be a safe single path segment. |
| `input` | yes | Exactly one of `bundle` or `manifest`. Both take a single `path`. |
| `input.bundle.path` | — | A `.veditor` file saved from the editor (version 1 or 2). |
| `input.manifest.path` | — | A manifest JSON file (see [Inputs](#inputs)). |
| `options.format` | yes | `mp4` (H.264 + AAC), `webm` (VP9 + Opus) or `gif` (animated GIF, 256 colours per frame, no audio). **Linux Chromium — the reference image's — has no AAC encoder** (Chromium's AAC is a platform codec on macOS and Windows), so there an `mp4` job for a project whose sources carry an audio track is refused with `"code": "AUDIO_CODEC_UNAVAILABLE"` (exit 2, or 400 under `serve`) rather than delivered silent, unless it sets `options.allowSilentMp4`. **Render `webm` for any job with sound on Linux.** The sources looked at are those of clips on a present, visible, unmuted track, images excluded; each one's container **headers** are read for an audio track (never decoded — milliseconds per source), and only on that no-AAC `mp4` path. An audio source counts without being read, and a source whose container cannot be read counts as sounded, with a warning naming it. So a project of video-only files, images and overlays — or one whose every track is muted or hidden — renders `mp4` as before, with `"audio": false`. |
| `options.quality` | no | `low`, `medium` or `high`. Default `high`. Video/audio bitrate: low 2 Mbps / 128 kbps, medium 5 Mbps / 192 kbps, high 10 Mbps / 256 kbps. **Video formats only — a `gif` render ignores it** (a GIF's size comes from its palette, its resolution and `fps`). It is accepted rather than rejected on a `gif` job, unlike `fps` on a video one, because `parseOptions` always fills a default in: rejecting it would refuse specs doing nothing wrong. |
| `options.fps` | no | **`gif` only** — `10`, `15` (default) or `20`. Rejected for the other two formats, which always encode at 30. A GIF stores each frame's delay in centiseconds, so 10 and 20 fps are exact while 15 fps really plays at about 14.3. |
| `options.loudnessTarget` | no | **`mp4` and `webm` only** — `-14` (streaming), `-16` (podcast/mobile) or `-23` (EBU R128 broadcast), in LUFS. The render measures the mix's ITU-R BS.1770-4 integrated loudness and true peak, applies the gain that moves it onto the target (a boost is capped at +20 dB), and holds the result under a **−1 dBTP** true-peak limiter (stereo-linked, instant attack, 5 ms hold, 50 ms release). Omit it for off: the mix is still measured and the manifest still reports it, but the sound is left exactly as mixed. Any other value, or the field on a `gif` job (which has no sound), is refused while the spec is parsed. On an `mp4` job in a Chromium with no AAC encoder (Linux, the reference image) there is nothing to normalise: a project whose sources carry an audio track is refused with `AUDIO_CODEC_UNAVAILABLE` before the mix is measured, and one whose sources carry none, or one rendered under `allowSilentMp4`, delivers no audio track and no `loudness` block — use `webm` for loudness on Linux. |
| `options.allowSilentMp4` | no | A boolean; anything else is refused while the spec is parsed. `true` renders an `mp4` job whose sources carry an audio track as the picture alone where this Chromium has no AAC encoder, instead of refusing it with `AUDIO_CODEC_UNAVAILABLE`; the manifest then says `"audio": false`. It changes nothing where Chromium has an AAC encoder. **`mp4` only in effect — a `webm` or `gif` job ignores it**, and it is accepted rather than rejected there, the way `quality` is on a `gif` job: a spec that sets it once for every format is doing nothing wrong. |
| `options.fitUnderBytes` | no | **`mp4` and `webm` only** (ESCSUITE-609) — a size the file must land at or under, in bytes: a whole number from `100000` to `4000000000` (ESCAPEARTIST's export dialog offers the same choice in MB, where 1 MB is 1,000,000 bytes). The video and audio bitrates are then derived from it and the encoded length, in place of `quality`'s, using constant-bitrate rate control where the encoder offers it. A target the output size cannot meet even at the lowest bitrate the encoder keeps a picture at is refused before any work, with `"code": "TARGET_SIZE_UNREACHABLE"`; a render that passes the target anyway is stopped and **nothing is delivered**, with `"code": "TARGET_SIZE_EXCEEDED"`. Both exit `2` (400 under `serve`). Omit it for no target: the job renders exactly as before. Any other value, or the field on a `gif` job, is refused while the spec is parsed. |
| `options.resolution` | no | `project` (default) uses the project's own resolution; `1080p`, `720p`, `480p` and `360p` fix the short side, keeping the *project's* aspect ratio (falling back to the bottom-most media clip's native aspect only when the project has no resolution of its own): on a landscape or square project the number is the height (`720p` of 1920x1080 is 1280x720), on a project taller than wide it is the width (`720p` of 1080x1920 is 720x1280; before ESCSUITE-637 it was the height there too, 406x720). The same rule applies to `gif`, so a 9:16 `gif` job at `480p` is 480x854. Odd dimensions are rounded up to even. All five are accepted for every format; ESCAPEARTIST's own export dialog offers `720p`, `480p` (its default) and `360p` for `gif`, because a GIF at 1080p is enormous and one at the project's own resolution is unpredictable. The kit applies no such narrowing and issues no size warning — ask for `{ "format": "gif", "resolution": "1080p" }` and you get exactly that, however large (see [Sizing and throughput](#sizing-and-throughput) on GIF memory, which grows with duration). |
| `options.timeRange` | no | `{ "start": <seconds>, "end": <seconds> }`, both finite numbers, `start >= 0` and `start` strictly less than `end` — a non-finite bound (`NaN`, `Infinity`), a negative `start`, or `start >= end` is refused while the spec is parsed. Omit to render the whole timeline. The engine then clamps this to the project's own timeline before rendering: an `end` past the timeline's duration is pulled in to it and a `start` is floored at 0, so `{start: 0, end: 600}` against a 1-second project renders 1 second, not 600. If the clamped range is empty — both bounds fall after the end of the timeline, or both before its start — the render fails naming `options.timeRange` rather than encoding nothing or the un-clamped request. The verification manifest's `durationSec` always describes the CLAMPED range that was actually encoded, never the raw request — in whole encoded frames (see the manifest's `durationSec`). |
| `output.sink` | yes | `volume`, `command`, `webhook` or `s3`. |
| `output.config` | yes | An object; its shape depends on the sink (see [Sinks](#sinks)), and is validated against that sink's own requirements as part of parsing. |

Anything the spec gets wrong — an unknown format, a missing field, a `jobId` with a slash in
it, a sink config that could never work (no `config.dir`, an s3 prefix naming no bucket, ...)
— is caught before Chromium launches, so `POST /render` answers **400** and `render` exits
**2** without spending a render on a job that was never going to deliver. The one check that
cannot run synchronously — whether the optional s3 SDK can even be loaded — runs as a second,
still-pre-render step right after parsing.

A field this table does not list is ignored rather than rejected, but the CLI says so on
stderr — `warning: unknown field "options.resoluton"` — so a typo in an optional field does not
quietly render something other than what you asked for. Keys under `output.config` that the
chosen sink's own validator does not recognise are not flagged this way — only the fields each
sink actually requires or type-checks are enforced.

## Inputs

### Manifest (recommended)

A manifest is a small JSON file that names the project and points at source media already on
disk. Nothing is copied and nothing is base64-encoded, so a 40 GB job costs the same as a
40 MB one. `examples/manifest.json` is a complete, runnable one.

```json
{
  "project": { "$ref": "./project.json" },
  "sources": [
    { "id": "src-0", "file": "media/interview.mp4", "width": 3840, "height": 2160, "duration": 612.4 },
    { "id": "src-1", "file": "media/logo.png" },
    { "id": "src-2", "file": "media/vo.wav", "mimeType": "audio/wav", "name": "voiceover.wav" }
  ]
}
```

- **`project`** — either the project object inline, or `{ "$ref": "./relative/path.json" }`.
  A `$ref` is resolved relative to the manifest's own directory. If the referenced file is
  itself wrapped as `{ "project": { … } }` — which is exactly what the editor's project export
  looks like — the wrapper is unwrapped for you, so you can point `$ref` straight at a file
  saved from ARTIST without editing it. (The unwrap applies only to a `$ref`'d file; an inline
  `project` is used as given.)
- **`sources[].id`** — matches `clip.sourceVideoId` in the project. Any string; the files stay
  where they are, so it is never used as a file name.
- **`sources[].file`** — path to the media, resolved relative to the manifest's directory
  (absolute paths work too). The file must exist; a missing one fails the job immediately.
- **`sources[].mimeType`** — optional. Inferred from the extension when omitted:
  `mp4`, `webm`, `mov`, `png`, `jpg`, `jpeg`, `gif`, `webp`, `mp3`, `wav`, `ogg`, `m4a`, `aac`.
  Any other extension needs an explicit `mimeType`. `null` counts as omitted; any other value
  must be a non-empty string. An empty `""`, which was inferred like an omitted one before
  ESCSUITE-294, is now refused.
- **`sources[].name`** — optional display name; defaults to the file's basename. One that is
  given must be a non-empty string (`null` counts as omitted). An empty `""`, which was kept as
  the name before ESCSUITE-294, is now refused.
- **`sources[].width`, `height`, `duration`** — optional. Probed from the bytes when omitted;
  supplying them saves a probe.
- **`sources[].meta`** — optional, mirrors a `.veditor` bundle video's own `meta` below
  (`mediaType`, and `width`/`height`/`duration` as an alternative to the top-level fields
  above — the top-level ones win when both are given). The one field the top-level fields have
  no equivalent for is `mediaType`: a manifest source otherwise has no way to say it is
  audio-only, so a file ESCAPECRAFT typed `video/webm;codecs=vp9,opus` despite having no
  picture (microphone alone) is re-derived as video from the MIME type and both exporters build
  a frame source over nothing to show. `{ "id": "src-3", "file": "media/mic.webm", "meta": { "mediaType": "audio" } }`
  fixes that the same way a bundle's `meta` does.

Two rules are enforced up front, before Chromium starts, because both produce baffling failures
later otherwise:

- **Source file basenames must be unique** across the manifest. The page matches its file list
  by name, so `a/clip.mp4` and `b/clip.mp4` in one job is rejected.
- **Every media clip's `sourceVideoId` must exist in `sources`.** A mismatch fails with
  `clip "<id>" references unknown source "<id>"` — it means the project and the manifest have
  drifted apart, not that a file is missing. A clip that is not an object at all fails with
  `project.timeline.clips[<i>] must be an object`.
- **The project itself is validated in the page before any frame is drawn** (ESCSUITE-173): the
  same shape check the editor runs on a dropped `.veditor` or a host's `LOAD_PROJECT` — every
  clip id unique, every clip's track existing, every clip's `startTime` / `endTime` present
  with `endTime` after `startTime` (ESCSUITE-302, overlay clips included), a `crop` or
  `transform` that is present shaped correctly, `resolution` (if the project carries one) within
  range, and a clip `speed` that is present (ESCSUITE-471) from 0.25 to 4, on a media clip, with
  `duration` equal to `(endTime - startTime) / speed`. A sped clip renders exactly as the editor
  exports it: the headless page runs the editor's own exporters. A failure is reported as
  `Invalid project: <reason>`, naming the problem rather than rendering a frame silently missing
  the offending clip.

### `.veditor` bundle

The editor's own save format. A bundle is either of the two versions ESCAPEARTIST has written, and
the loader tells them apart by the first bytes.

**Version 2** (ESCAPEARTIST since ESCSUITE-260) is a binary container:

```
offset 0   8 bytes  magic  89 56 45 44 0D 0A 1A 0A
offset 8   u32 LE   container version = 2
offset 12  u32 LE   N = index length in bytes (at most 64 MiB)
offset 16  N bytes  UTF-8 JSON index
offset 16+N         every source's (and thumbnail's) raw bytes, back to back in index order
```

```json
{ "version": 2, "project": { … }, "editor": { … }, "videos": [ { "id": "src-0", "name": "clip.mp4", "mimeType": "video/mp4", "meta": { … }, "data": { "offset": 0, "length": 1048576 }, "thumbnail": { "offset": 1048576, "length": 4096, "mimeType": "image/jpeg" } } ] }
```

Offsets count from the payload's first byte. The loader reads the 16-byte header and the index and
nothing else into memory. It checks that the ranges tile the payload exactly: no gap, no overlap,
nothing missing (a truncated download is refused before any temp file is created) and nothing after
the last source. It then copies each source to a temp file with a ranged read, and measures the
copy: a bundle cut short after it was checked is refused rather than rendered from a short source.
A version 2 bundle needs heap only for its index (at most 64 MiB of JSON), never for its media, whatever
its size. Thumbnails are checked as part of the tiling but never copied, and `editor` (the in/out points and markers) is ignored; the
engine uses neither.

**Version 1** is one JSON document holding the project and every source base64-encoded inline:

```json
{ "version": 1, "project": { … }, "videos": [ { "id": "src-0", "name": "clip.mp4", "mimeType": "video/mp4", "data": "<base64>" } ] }
```

The loader decodes each video to a temp file in chunks, but **the JSON document itself is read and
parsed whole in memory**. A version 1 bundle past Node's maximum string length (about 512 Mi
characters) cannot be read at all, and a smaller one needs heap of at least its own size. Open it in a
current ESCAPEARTIST and save it again to get a version 2 bundle, or use a manifest.

Either way, each `videos[].id` must be a safe file-name token (`/^[A-Za-z0-9._-]{1,128}$/`, not `.`
or `..`) because it becomes one, and the temp files are deleted when the job ends. A malformed
bundle is refused before Chromium launches, naming the problem, for example:
`bundle "<path>" has version 3, but this build supports versions 1 and 2`,
`bundle "<path>" is truncated: it declares 2147483648 bytes of media but holds 10`, or
`bundle video #0 field "data" must be {"offset", "length"}, each a whole number of bytes >= 0`.
A file that opens with the version 2 magic but is shorter than its 16-byte header is refused as
`bundle "<path>" ends before its header does`, rather than being read as a version 1 file that
happens not to parse. A source whose ranged copy comes back short, because the file shrank after
it was checked, fails the job as `bundle "<path>" source "<id>" ended early: expected N bytes,
copied M`.

A `videos[]` entry may also carry `"meta"`, the same object ESCAPEARTIST's own `.veditor` export
writes beside each video's bytes (`id`/`name`/`mimeType` excluded — those are already the
entry's own top-level fields). When present it is forwarded into that source's metadata ahead
of anything the engine would otherwise probe from the bytes, most importantly `mediaType`: an
ESCAPECRAFT take recorded with no picture (microphone alone) is still typed
`video/webm;codecs=vp9,opus`, and `meta.mediaType: "audio"` is the only thing that says
otherwise. A bundle without `meta` on a source still works exactly as before — the engine probes
it from the bytes, the same as a manifest source with no `width`/`height`/`duration`. `meta`,
wherever it appears, is validated the same way: an unrecognised `mediaType`, or a `width` or
`height` that isn't a finite number `>= 0`, or a `duration` that isn't a finite positive number,
is rejected before Chromium launches, naming the field. A `null` for any of the three counts as
absent, the way it does for a source's `name` and `mimeType`, and the engine probes the value (JSON
writes an unusable number as `null`; ESCSUITE-326). A bad value that is not `null` is still refused (e.g. `bundle video #0 field
"meta.duration" must be a finite positive number`).

`examples/job-veditor-volume.json` shows the job shape but points at
`examples/project.veditor`, which the kit does **not** ship — a `.veditor` carries its own media
and would bloat the tarball. Produce one from ESCAPEARTIST itself — **File → Save Project**
(Ctrl+S) downloads `<project name>.veditor` — and point `input.bundle.path` at that.

## Sinks

Every sink produces two artifacts: the video and a JSON [verification
manifest](#output-and-verification).

### `volume` — write to a directory

```json
{ "sink": "volume", "config": { "dir": "/out" } }
```

Writes `<dir>/<jobId>.<mp4|webm|gif>` and `<dir>/<jobId>.manifest.json`. The directory is created
if missing. Publication is atomic **per file**: each is staged at a private, unique temp name
inside `dir` and published with one same-directory rename, so a reader watching the directory
only ever sees the old copy of that one file or the complete new one, never a half-written
one. The **sidecar publishes first** — if it fails for any reason, the video is never published
either, so a failed delivery can never leave a finished-looking video with no manifest beside
it to verify it against (ESCSUITE-190). If the video then fails to publish, the sidecar that
already landed is left in place rather than rolled back — a manifest with no video beside it
is harmless to a consumer watching for the finished render, and an unconditional rollback could
delete a *previous*, still-valid delivery's manifest (on a re-run that fails this late) or a
concurrent delivery's just-published one. Both files **overwrite** anything already at those
names on a clean re-run — which is what makes re-running a job id idempotent rather than
duplicative. `outputLocation` and `manifestLocation` in the outcome are absolute paths.

**Atomicity is per file, not per delivery.** Two deliveries of the *same* `jobId` running at
the same time can still publish one job's manifest beside the other's video — the window is
the gap between the two files' own renames — even though a single file is never a byte-level
blend of two renders (that failure mode is closed outright; see ESCSUITE-190). A broker must
therefore not start a retry while a previous attempt for that `jobId` may still be delivering;
see [Broker integration](#broker-integration). A hard kill (`SIGKILL`) mid-delivery can also
leave an orphaned `.<jobId>.<ext>.tmp-<hex>` (or `.<jobId>.manifest.json.tmp-<hex>`) dotfile in
`dir` — safe to delete; nothing reads it, and the leading dot plus the `.tmp-…` suffix keep it
out of a `*.mp4` glob.

### `command` — hand off to your own program

```json
{
  "sink": "command",
  "config": {
    "command": "/usr/local/bin/deliver.sh",
    "args": ["--tenant", "acme"],
    "env": { "DELIVERY_TARGET": "archive" }
  }
}
```

Runs `command` **without a shell** (no globbing, no word splitting, no injection surface) with
the output path and the manifest path appended as the last two arguments:

```
/usr/local/bin/deliver.sh --tenant acme /work/headless-artist-<jobId>-a1b2c3/render.mp4 /work/headless-artist-<jobId>-a1b2c3/<jobId>.manifest.json
```

The same two paths are also exported as `HEADLESS_OUTPUT_PATH` and `HEADLESS_MANIFEST_PATH`,
alongside `config.env` merged over the runner's own environment. A non-zero exit fails the job;
the last ~20 lines of the command's stderr come back in the outcome's `error`. Its **stdout is
discarded** — log as much as you like, there is no output buffer to overflow.

`timeoutMs` (a positive integer, default **5 minutes**, same `2147483647` — 2^31-1 ms — bound as
the webhook sink's) is this delivery's own budget, separate from `HEADLESS_TIMEOUT_MS` (which
only covers the render). A command that outruns it is sent `SIGTERM`, then `SIGKILL` two
seconds later if it is still alive, and the job fails with `command sink timed out after <n> ms`
— the same message shape the webhook sink's timeout uses, and the rejection fires on that
schedule regardless of whether the child has actually exited by then. Without this a delivery
command that never exits held the worker slot forever, since `HEADLESS_TIMEOUT_MS` does not
reach delivery.

**Only the direct child is signalled.** A command that backgrounds work of its own — forking a
grandchild and exiting itself — leaves that grandchild running; killing a whole process tree
needs a wrapper that kills its own process group, or `detached` plus a group kill, which is a
follow-up, not what this does today. The scratch directory is removed as soon as the job fails
(the same cleanup every failure gets), so a surviving grandchild loses the file it was reading
or writing out from under it.

**In `serve` this sink is off by default.** A `POST /render` body chooses its own sink, so
over HTTP this one is "run the program I name, as you" — see
[the sink allow-list](#the-sink-allow-list). The one-shot `render` command always honours it:
there the operator wrote the job spec.

**The command sink deliberately reports no `manifestLocation`.** Both files live in the
runner's scratch directory, which is deleted as soon as your command returns — they are
transport, not storage. If you want the manifest, copy it somewhere durable while you have it.

### `webhook` — POST to an endpoint

```json
{
  "sink": "webhook",
  "config": {
    "url": "https://intake.internal.example/renders",
    "headers": { "Authorization": "Bearer …" },
    "timeoutMs": 600000
  }
}
```

A single `multipart/form-data` POST with two fields: `manifest` (the verification manifest as a
JSON string) and `file` (the render, filename `<jobId>.<ext>`, content type `video/mp4`,
`video/webm` or `image/gif`). Any non-2xx response fails the job. `outputLocation` is the URL.

**The configured URL is never redirected.** A redirect is never followed — **the intake
endpoint you configure must answer the POST itself, not send a 3xx**. A 307/308 fails the job
naming the status and the `Location` header it pointed at, rather than silently re-sending the
whole render (and every caller header but `Content-Type`) to a host the job spec never named.
The connection is also always drained, success or failure, so a long-lived `serve` process
reuses one pooled connection per delivery instead of leaking a fresh one each time.

`timeoutMs` (a positive integer, default **10 minutes**, at most **2147483647** — 2^31-1 ms,
~24.8 days, the largest delay a timer can represent; anything above that is refused by name
rather than silently clamped to ~1 ms) bounds the whole POST — connect, upload, and the
server's response. `HEADLESS_TIMEOUT_MS` does not cover delivery, so without this an endpoint
that accepts the body and never answers would hold the worker forever; the job then fails with
`webhook sink timed out after <n> ms`. Raise it, short of the bound, if you push large files
over a slow link.

`headers` are sent as given, and each value must be a string (a number or `null` is refused
while the spec is parsed, as a `command` sink's `env` values are), with one exception: a
`Content-Type` you set is **ignored**. The
boundary is generated per request and lives in that header — overriding it would leave the
server unable to parse the body.

This sink and `s3` are the only two that touch the network, and they do so *after* the render —
the render itself is still fully offline.

### `s3` — upload to S3 or an S3-compatible store

```json
{
  "sink": "s3",
  "config": {
    "prefix": "s3://my-renders/outgoing",
    "region": "us-east-1",
    "endpoint": "https://s3.us-east-1.amazonaws.com",
    "timeoutMs": 300000
  }
}
```

Requires the optional dependency `@aws-sdk/client-s3`; without it the job fails with
`s3 sink requires the optional dependency @aws-sdk/client-s3` before Chromium ever launches,
not after a full render. **The reference [`Dockerfile`](Dockerfile) does not have it** — it
installs with `--omit=optional` and sets `HEADLESS_SINKS=volume,webhook` for exactly this
reason (see [Running in a container](#running-in-a-container)); drop `--omit=optional` and
widen `HEADLESS_SINKS` back to build an image that can use this sink.

`prefix` accepts `s3://bucket/key-prefix` or a bare `bucket/key-prefix` (a trailing slash is
harmless), and a bucket with no prefix at all. Objects are written as
`<key-prefix>/<jobId>.<ext>` and `<key-prefix>/<jobId>.manifest.json`; the video is streamed
from disk rather than buffered, and tagged `video/mp4` / `video/webm` / `image/gif` (the manifest
`application/json`) so a signed URL plays instead of downloading. `endpoint` and `region` are
both optional — set `endpoint` for MinIO, Ceph, R2 and friends.

`timeoutMs` (a positive integer, default **5 minutes**, same `2147483647` — 2^31-1 ms — bound
as the webhook and command sinks') is this delivery's own budget, applied as an `AbortSignal`
on each `send()` call (the video put and the manifest put separately). Unlike those two sinks,
s3 previously had no budget of its own at all: a stalled upload was bounded only by the AWS
SDK's own defaults (no timeout, with retries), so a drain waiting on one had no bound this kit
controlled. A put that outruns it fails with `s3 sink timed out after <n> ms`.

**Credentials come from the environment**, via the AWS SDK's standard chain:
`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (/ `AWS_SESSION_TOKEN`), `AWS_PROFILE`,
`AWS_REGION`, an instance/pod role, and so on. The job spec never carries secrets.

**Fetching inputs from S3.** The CLI itself only ever reads local paths, so if your job inputs
live in a bucket, download them before you spawn it. The kit exports a helper for exactly that,
for brokers written in Node:

```js
import { fetchS3ToLocal } from '@escapesuite/headless-artist/dist/cli.js'

// s3://bucket/key → <destDir>/<basename of key>, streamed to disk, returns the local path.
const manifestPath = await fetchS3ToLocal('s3://my-inputs/job-1/manifest.json', '/work/job-1', {
  region: 'us-east-1',
  endpoint: 'https://s3.us-east-1.amazonaws.com',
})
```

Same optional `@aws-sdk/client-s3` dependency and the same credential chain as the sink. It is
a library helper, not a job-spec feature — nothing in the job spec resolves `s3://` input
paths.

## Environment reference

| Variable | Default | Meaning |
| --- | --- | --- |
| `HEADLESS_BUNDLE_PATH` | `headless.html` next to the CLI | The render bundle to load. Only override it if you moved the file. |
| `HEADLESS_WORK_DIR` | the system temp dir | Root for scratch space. Each job gets a freshly created `<work dir>/headless-artist-<jobId>-<random>` directory, removed when it finishes either way. Point this at fast local disk. |
| `HEADLESS_GPU` | unset | `true` launches Chromium with GPU acceleration instead of `--disable-gpu`. See [GPU](#gpu). |
| `HEADLESS_CHROMIUM_PATH` | Playwright's browser | Path to a Chromium binary to launch instead. |
| `HEADLESS_NO_SANDBOX` | unset | `true` adds `--no-sandbox`. Needed when running as root — e.g. in a container with no `USER`. Prefer running as a non-root user and leaving this off. |
| `HEADLESS_TIMEOUT_MS` | `1800000` (30 min) | Whole-**render** budget, launch included — it does not cover delivery (the `webhook` and `command` sinks each have their own `timeoutMs`). Must be a positive integer of at most `2147483647` (2^31-1 ms, ~24.8 days — the largest delay `setTimeout` can represent); anything else, including a larger value, exits 2. |
| `HEADLESS_LOG` | `text` | `json` emits one JSON object per stderr line (`{ts, level, msg}`, level `error` or `info`). |
| `HEADLESS_PORT` | `8787` | `serve` only: port to bind. `0` picks a free one and prints it. |
| `HEADLESS_HOST` | `127.0.0.1` | `serve` only: interface to bind. There is no auth — see [HTTP service mode](#http-service-mode) before changing it. |
| `HEADLESS_CONCURRENCY` | `1` | `serve` only: renders allowed to run at once. Everything past it queues. |
| `HEADLESS_MAX_QUEUE` | `64` | `serve` only: jobs allowed to wait for a slot before `/render` answers 429. Must be a positive integer. |
| `HEADLESS_SINKS` | `volume,webhook,s3` | `serve` only: which `output.sink` values `POST /render` will accept, comma-separated from `volume`, `command`, `webhook`, `s3`. **`command` is off by default** — see [the sink allow-list](#the-sink-allow-list). An unknown name exits 2. `--sinks` overrides it. |

`PLAYWRIGHT_BROWSERS_PATH` and the AWS credential variables are read by their own libraries and
behave as documented there.

## GPU

By default Chromium launches with `--disable-gpu`: encoding runs in software, which is
predictable and works on any host. Setting `HEADLESS_GPU=true` launches with
`--use-gl=angle --ignore-gpu-blocklist --enable-features=Vulkan` instead and lets Chromium pick
a hardware encoder when it finds a usable one.

- **In a container** you also need the device: `docker run --gpus all …` with the NVIDIA
  container toolkit installed, or the equivalent device plugin on Kubernetes (see the commented
  variant in `examples/k8s-job.yaml`). The env var alone does nothing without a GPU attached,
  and an attached GPU does nothing without the env var.
- **`"gpu": true` in the verification manifest means "this render was launched with GPU
  acceleration enabled"** — the driver records how it launched Chromium. It is not a promise
  that a hardware encoder was actually selected for every frame; Chromium falls back to
  software silently when the codec, resolution or driver isn't supported. Check the stderr line
  `[headless] chromium <version> gpu=true` for the launch, and your GPU's own utilisation
  counters for the truth.
- **Hardware and software encoders produce different bytes.** Same picture, different rate
  control, different sizes, different `sha256`. Do not compare hashes across a hardware/software
  boundary — that comparison is only meaningful between two renders on the same encoder. See
  [Output and verification](#output-and-verification).

Whether a GPU is worth it depends on the job: it helps most at high resolutions and long
durations, and barely at all on short 480p clips where launch and decode dominate.

## Output and verification

Every successful render is accompanied by `<jobId>.manifest.json`:

```json
{
  "jobId": "acme-2026-09-07-0001",
  "format": "mp4",
  "byteLength": 41235904,
  "durationSec": 38.5,
  "width": 1920,
  "height": 1080,
  "gpu": false,
  "sha256": "9f2c1d7a4be0355ec8f1a6d3b71e0c95d4a2f8e60b3c7d19a5e4f0c26b8d3a71",
  "chromiumVersion": "151.0.7922.34",
  "engineVersion": "2.0.0",
  "kitVersion": "<kit version>",
  "createdAt": "2026-09-07T22:26:33.296Z"
}
```

| Field | Meaning |
| --- | --- |
| `jobId` | The job that produced it. |
| `format` | `mp4`, `webm` or `gif`, as requested. |
| `byteLength` | Size of the delivered file, re-read from disk after encoding. |
| `durationSec` | The encoded **video** length, for every format: the frames the exporter encoded times one frame period. It describes the bytes delivered, not what the job spec asked for, and a consumer may compare it to the file's **video stream** within one millisecond — its counted frames x the frame period, or its own duration (`ffprobe -select_streams v -count_frames -show_entries stream=nb_read_frames,duration`). Compare against the video stream, not the container's `format.duration`: an `mp4` or `webm` carrying sound runs a few milliseconds longer, because the audio encoder writes whole frames (AAC 1024 samples, 21.3 ms at 48 kHz; Opus 20 ms) and pads the last one past the last video frame — a 1 s MP4 with sound is 30 video frames, `durationSec` 1, and about 1.0027 s of container. The frames cover the CLAMPED `timeRange` when one was given (never the raw request: an `end` past the timeline or a negative `start` is pulled back to it first, ESCSUITE-191), else the whole timeline, and are whole frames — `ceil(seconds x fps)` of them — so the duration is that range rounded **up** to a whole frame, not the range itself. For `mp4` and `webm` the rate is 30 fps and the period 1/30 s: a 0.75 s range is `ceil(22.5) = 23` frames and reports **0.766667**, which is what `ffprobe -count_frames` measures; before ESCSUITE-238 it reported the range, 0.75, and a sub-frame check rejected a valid render. For a `gif` the period is the delay the **file stores**, which is `round(1000 / fps)` ms quantised to whole centiseconds. At 15 fps that is 70 ms, not 67, so a 15 fps GIF of a 1 s range reports **1.05** — the figure `ffprobe` will agree with. 10 and 20 fps survive both roundings exactly, so `durationSec` is the range rounded up to a whole frame rather than up to a whole frame *and* a coarser delay (a 1.03 s range at 20 fps is `ceil(20.6) = 21` frames x 50 ms = 1.05). |
| `width`, `height` | Encoded frame size after `options.resolution` is applied (not necessarily the project's own resolution). |
| `gpu` | Whether Chromium was launched with GPU acceleration. |
| `audio` | Always present (ESCSUITE-312). `true` means the format's audio encoder was available, so the file carries an audio track when the mix had sound — and none when it did not: a silent project's `mp4` or `webm` is still `true`. `false` means the file has no audio track: every `gif`, and every `mp4` rendered by a Chromium with no AAC encoder (a project whose sources carry no audio track, or one rendered under `allowSilentMp4`). Read `false` as "this file has no audio track", not "sound was lost". |
| `loudness` | Present when the render had sound to measure — absent for a `gif`, for a project with no audio, for a mix too quiet (nothing above −70 LUFS) or too short (under 400 ms) to gate, and when the browser could not encode the sound (an `mp4` with `"audio": false`). `{ "measuredLufs", "truePeakDbtp", "gainDb", "targetLufs" }`: the mix's ITU-R BS.1770-4 integrated loudness (LUFS) and 4×-oversampled true peak (dBTP) **as mixed, before any gain**; the gain applied in dB (`0` when no target); and `options.loudnessTarget`, or `null` when none was set. `gainDb` is the gain applied **before** the limiter, not the change in loudness, and a boost is capped at +20 dB. With a target the delivered file's own integrated loudness lands on it unless the boost was capped (a very quiet mix) or the −1 dBTP limiter had to hold the peaks back — in which case it lands below the target, well below when short peaks carry the loudness. The integrated loudness agrees with ffmpeg's `ebur128` filter on the same audio within 0.3 LU, pinned by the kit's Chromium suite; the true peak is not compared with ffmpeg there. |
| `sha256` | SHA-256 of the delivered file, streamed while hashing. |
| `chromiumVersion` | The browser that rendered it. |
| `engineVersion` | ARTIST version the bundle was built from. |
| `kitVersion` | This kit's version. |
| `createdAt` | ISO 8601, when the manifest was built. |

To verify a file you received matches the manifest that came with it:

```bash
sha256sum out/acme-2026-09-07-0001.mp4
# compare against .sha256 in out/acme-2026-09-07-0001.manifest.json
```

or, scripted:

```bash
jq -r '.sha256 + "  " + .jobId + "." + .format' out/acme-2026-09-07-0001.manifest.json \
  | (cd out && sha256sum -c -)
```

`sha256` verifies **transport**: that the bytes you hold are the bytes that were produced. It is
not a reproducibility claim — re-rendering the same project will not generally produce the same
bytes, and a hardware encoder certainly won't match a software one. For cross-encoder checks
compare `width`, `height`, `durationSec` and the picture itself.

To verify the *content* rather than the transport, probe the file you received and compare it
against the manifest — `ffprobe -v error -show_streams -show_format out/acme-2026-09-07-0001.mp4`
reports the codec (`h264` for MP4, `vp9` for WebM), the frame size, and the duration, which
should match `width`, `height` and `durationSec` — the **video stream's** duration, not the
container's, which a file with sound pads by up to one audio frame (see `durationSec` above). This kit's own suite runs exactly those checks
on every CI run: it renders a known fixture to MP4 and to WebM, asserts the codec, the frame
size, the frame count and the duration against golden expectations, decodes a middle frame and
asserts its mean colour still matches the source, and re-hashes the delivered file to confirm the
manifest's `sha256` and `byteLength` describe the bytes that were actually written. Those tests
need `ffmpeg` and `ffprobe` on `PATH` and skip themselves (loudly) when the binaries are absent.

## Fuzz tests

`src/jobSpec.fuzz.test.ts` and `src/loaders.fuzz.test.ts` feed the job spec parser, `loadManifest`
and `loadBundle` (both `.veditor` versions) a few hundred seeded mutations each of a real input:
truncations, bit flips and resized declared lengths for the v2 container, duplicated and swapped
ranges, and deleted keys, swapped types, non-finite and huge numbers, deep nesting and long arrays
for the JSON. The contract they assert is the one this README promises: every input loads, or is
refused with a plain `Error` naming the field or the bundle/manifest path (exit 2 for a spec);
never a bare `TypeError`, `RangeError` or `SyntaxError`, and a refused bundle leaves no temp
directory. They run in `test:run` like any other unit test and print nothing when they pass.
Each loop also holds its count of loaded and refused inputs to the numbers measured on its seed,
so a validator that quietly stops refusing something fails the loop even though every input
still meets the contract.
The first run found a null clip escaping as a `TypeError` and a manifest source's `name` /
`mimeType` going unchecked; both are fixed, and each input that found them is kept as a
regression test beside its fuzz case.

Each file fixes its seed, so a run is deterministic. A failure prints the seed, the iteration and
the mutation in words, for example `seed 0x5eed0150, iteration 366 … mutation: swapType
project.timeline.clips[0] -> null`: rerun the file to replay it, or rebuild that one input from
the description with the operators in `test/fuzz.ts` (the same harness ESCAPEARTIST uses,
`apps/artist/src/test/fuzz.ts`, written out again so neither package imports the other).

## Exit codes and the stdout/stderr contract

| Exit | Meaning | stdout |
| --- | --- | --- |
| `0` | Rendered and delivered. | One JSON `RenderOutcome` line with `"ok": true`. |
| `1` | The job ran and failed (bad input file, encoder error, sink refused it, timeout). | One JSON `RenderOutcome` line with `"ok": false` and an `error` string. |
| `2` | Usage or job-spec error — the job never started. Retrying identically will fail identically. | Empty. |
| `2` | The job ran and was refused for its input: the output size is one the H.264 encoder refuses — `options.format: "mp4"` at a size with a side under 16 px, such as 64x8 or 3840x2, or one too large for the encoder, in a Chromium that encodes H.264 at 1280x720 (ESCSUITE-237). Retrying identically will fail identically; change the size, or render `webm` or `gif`, which are unaffected. | One JSON `RenderOutcome` line with `"ok": false`, the reason in `error` (`The output size 64×8 is too small for H.264 — MP4 needs at least 16×16; WebM and GIF are unaffected.`, or for a size too large for it `The output size 7680×4320 is too large for H.264 in this browser; WebM and GIF are unaffected.`) and `"code": "OUTPUT_SIZE_UNSUPPORTED"`. |
| `2` | The job ran and was refused for its input: `options.format: "mp4"` for a project whose sources carry an audio track, in a Chromium with no AAC encoder — Linux Chromium, the reference image's (ESCSUITE-312). Retrying on the same image will fail identically; render `webm`, or set `options.allowSilentMp4` to render the picture alone. | One JSON `RenderOutcome` line with `"ok": false`, the reason in `error` (`This Chromium has no AAC encoder, so an mp4 render would have no sound. Render webm, or set options.allowSilentMp4 to render the picture alone.`) and `"code": "AUDIO_CODEC_UNAVAILABLE"`. |
| `2` | The job ran and was refused for its input: a video source whose seeks never complete in this browser (ESCSUITE-305) — a WebM with no Cues index, in an engine that cannot seek one. Every frame would have been black, so the render fails by name instead; retrying on the same engine fails identically. Chromium, the reference image's engine, seeks such a file, so a job rendered there should not meet this refusal. ESCAPEARTIST now repairs such a file when it is imported, so a bundle saved from a project whose sources were imported after this release carries a seekable copy. Chromium does wedge on an ESCAPECRAFT take whose key frame shares its timecode with the frame before it (ESCSUITE-412); the render reloads such a source once, from a copy whose timestamps advance, before it refuses it. | One JSON `RenderOutcome` line with `"ok": false`, the reason in `error` (in Chromium `This browser cannot read "<source name>" frame by frame (its seeks never completed, even after reloading it). Convert it to MP4 (ESCAPECRAFT's MP4 download does) and import that instead.`; in another engine `… (its seeks never completed). Re-save the recording in ESCAPECRAFT, or export in Chrome or Edge.`) and `"code": "SOURCE_NOT_SEEKABLE"`. |
| `2` | The job ran and was refused for its input: a clip whose source has no bytes in the page's storage (ESCSUITE-330). The loaders refuse a clip naming a source the job does not carry before Chromium launches, and every source the job carries is stored, so a job should not meet this — bar an overlay clip carrying a stale `sourceVideoId` whose source has no bytes, which the loaders skip and the render reads; it is mapped as permanent so that one that does is not retried. | One JSON `RenderOutcome` line with `"ok": false`, the reason in `error` (`The media for "<source name>" is no longer in storage (it was removed in another window or by Clear All); remove the clip or re-import the file`) and `"code": "SOURCE_MISSING"`. |
| `2` | The job ran and was refused for its input: an `options.fitUnderBytes` target the output size cannot meet (ESCSUITE-609), refused before any work, or a render that passed its target anyway, stopped with nothing delivered. Retrying identically fails identically: the reference image encodes in software, so the same job writes the same bytes. Ask for a lower `resolution`, a larger target or a shorter `timeRange`. Under `HEADLESS_GPU=true` a hardware encoder's rate control may land differently on a retry, so there a `TARGET_SIZE_EXCEEDED` is still exit 2 but one retry may succeed. | One JSON `RenderOutcome` line with `"ok": false`, the reason in `error` and `"code": "TARGET_SIZE_UNREACHABLE"` or `"code": "TARGET_SIZE_EXCEEDED"`. |

An exit `2` also covers a `volume` job whose output directory cannot be created or written by
the user the process runs as (checked by writing and removing a private temp file before Chromium
launches; the message names the directory and the uid). Fix the mount's ownership; do not retry.

`serve` uses the same three, one step removed: `0` when it shut down cleanly on a signal, `2`
for a bad flag or environment variable (checked before anything binds), and `1` when it could
not listen at all — `EADDRINUSE`, `EACCES` on a privileged port — which, unlike a `2`, may well
succeed on a retry or another host. A render that fails inside `serve` is not an exit code at
all: it is an `ok: false` in that request's response, and the server carries on — a 200, except
for a render refused for its output size, which is a 400 (see [the status table](#post-render)'s
`400` row). A second signal
during the drain exits `130`; see [Shutdown](#shutdown).

**stdout carries exactly one line and nothing else, ever.** Logs, progress and warnings all go
to stderr, so `outcome=$(headless-artist render --job job.json)` is always safe.

```json
{"jobId":"acme-…","ok":true,"meta":{"format":"mp4","byteLength":41235904,"durationSec":38.5,"width":1920,"height":1080,"gpu":false},"outputLocation":"/out/acme-….mp4","manifestLocation":"/out/acme-….manifest.json","durationMs":128411}
```

`manifestLocation` is present for the sinks that store one durably (`volume`, `s3`) and absent
for `command` and `webhook`. `--version` also prints a single JSON line to stdout; `--help`
prints usage to stderr and exits 0.

On stderr you get the launch line, one line per whole percent of progress, any page-level
console errors, and, on failure, the error:

```
[headless] chromium 151.0.7922.34 gpu=false
[headless] progress 0%
[headless] progress 1%
…
[headless] render complete: 41235904 bytes in 128203 ms
```

## Running in a container

[`Dockerfile`](Dockerfile) is a working reference build on the official Playwright image, which
already carries the matching Chromium, its OS dependencies, and the fonts text overlays need.

The build context must contain `dist/`. From an unpacked kit tarball it already does, and `.` is
the kit directory. In a repo checkout `dist/` is git-ignored, so assemble it first with
`pnpm --filter @escapesuite/headless-artist run build` and use `services/headless-artist` as the
context.

```bash
docker build -t headless-artist .        # from an unpacked kit
docker run --rm \
  -v "$PWD/in:/in:ro" \
  -v "$PWD/out:/out" \
  headless-artist render --job /in/job.json
docker run --rm headless-artist --version
```

The image's entrypoint is `tini -- node dist/cli.js`, so the arguments you pass are the CLI's own —
`render --job …` or `--version`, same as running the CLI outside a container. With no arguments
at all it falls back to the default command, which reads the job spec from stdin:

```bash
cat job.json | docker run --rm -i -v "$PWD/in:/in:ro" -v "$PWD/out:/out" headless-artist
```

This image is built from `services/headless-artist` and smoke-tested (`render`, `serve` with a zombie check, and `--version`)
in CI on every non-Dependabot pull request (the `kit-docker` job).

Five things worth knowing:

- It runs as `pwuser`, not root, which keeps Chromium's own sandbox usable — so
  `HEADLESS_NO_SANDBOX` is *not* set. If you change the image to run as root you must set
  `HEADLESS_NO_SANDBOX=true`, or Chromium refuses to start. `pwuser` is **uid 1001, gid 1001**
  (uid 1000 is `ubuntu` in the Playwright base image), so make the mounted output directory
  writable by 1001: `chown 1001:1001 out`, or `fsGroup: 1001` on Kubernetes. A `volume` job
  whose directory the process cannot write is refused up front — exit 2, or HTTP 400 under
  `serve`, with a sentence naming the directory and the uid — instead of after a full render.
- [`tini`](https://github.com/krallin/tini) is PID 1. Under `serve`, each render leaves
  Chromium's helper processes orphaned when the browser closes; without an init they stay
  zombies until the container's pid limit. `docker run --init` is now redundant, but harmless.
- The image carries `fonts-liberation`, `fonts-dejavu-core` and `fonts-croscore` (Arimo, Tinos,
  Cousine), so a project's text overlays render through metric-compatible substitutes: Arial and
  Helvetica as Liberation Sans or Arimo, Times New Roman as Liberation Serif or Tinos, Courier
  New as Liberation Mono or Cousine, Verdana as DejaVu Sans. Georgia and Impact have no
  metric-compatible clone, so they render through the generic family their stack names
  (`serif` and `sans-serif`) and will not match a machine that has the real fonts. No web fonts
  are bundled; a project that needs an exact face should be rendered where it is installed.
  The font parity case in `src/run.chromium.test.ts` is Linux-only: it relies on an image
  that lacks Impact, Georgia and Verdana, which macOS and Windows install natively, so it skips
  there and runs in CI's `e2e` job.
- Scratch space defaults to the container's `/tmp`. For long renders, mount real storage and
  set `HEADLESS_WORK_DIR` to it.
- **This image cannot use the `s3` sink.** It installs with `--omit=optional`, so
  `@aws-sdk/client-s3` is never there, and the `Dockerfile` sets `HEADLESS_SINKS=volume,webhook`
  so `serve` refuses an s3 job with 403 (and `/healthz`'s `allowedSinks` never advertises it)
  instead of accepting one it can only fail. Build your own image with `--omit=optional`
  dropped and `HEADLESS_SINKS` widened to use it — see [`s3`](#s3--upload-to-s3-or-an-s3-compatible-store).

`examples/k8s-job.yaml` is the same thing as a one-shot Kubernetes `Job` — `restartPolicy:
Never`, `backoffLimit: 0`, input and output volumes, an `emptyDir` for scratch, and a commented
GPU variant using `nvidia.com/gpu`.

## Broker integration

The CLI is designed to be spawned per job by something you already run. `examples/broker-example.sh`
is a working loop; the contract it relies on is small:

- **One process per job.** No warm-up to amortise, no shared state to corrupt, so you can run
  as many in parallel as the box has cores and memory for.
- **Idempotent by `jobId` — for sequential retries.** The `volume` and `s3` sinks write
  `<jobId>.<ext>` and `<jobId>.manifest.json`, overwriting. Re-running a job that died halfway,
  *after* the first attempt has finished (or definitely failed), leaves one correct output
  rather than a duplicate. **Do not start a retry while a previous attempt for the same `jobId`
  may still be delivering**: the `volume` sink's two files publish atomically *individually*,
  not as a pair, so two overlapping deliveries can leave one attempt's manifest beside the
  other's video — see [`volume`](#volume--write-to-a-directory) for the window and why an
  in-process lock does not close it for the documented one-process-per-job deployment.
- **Retry on exit 1, never on exit 2.** Exit 1 is a failure that may be transient (a busy disk,
  a webhook that was down, a timeout). Exit 2 means the spec is wrong and always will be; route
  those to a dead-letter queue instead of a retry loop. That includes a job that ran and was
  refused for its input — an MP4 at an output size H.264 refuses, whose outcome carries
  `"code": "OUTPUT_SIZE_UNSUPPORTED"` (ESCSUITE-237), and an MP4 whose sources carry an audio track on
  a Chromium with no AAC encoder, whose outcome carries `"code": "AUDIO_CODEC_UNAVAILABLE"` (ESCSUITE-312), and
  a source whose seeks never complete in the render's browser, whose outcome carries
  `"code": "SOURCE_NOT_SEEKABLE"` (ESCSUITE-305), and a clip whose source has no stored bytes,
  whose outcome carries `"code": "SOURCE_MISSING"` (ESCSUITE-330), and a file-size target the
  render could not meet, whose outcome carries `"code": "TARGET_SIZE_UNREACHABLE"` or
  `"code": "TARGET_SIZE_EXCEEDED"` (ESCSUITE-609). Before
  ESCSUITE-237 the first exited 1, inviting a retry that could only fail the same way; before
  ESCSUITE-312 the second exited 0 with a silent file.
- **Read `outputLocation` from the outcome**, don't reconstruct it — it differs per sink.
- **Cap the render** with `HEADLESS_TIMEOUT_MS` so one wedged page — or a Chromium binary that
  never finishes launching — can't hold a worker slot indefinitely; the job then fails with
  `render timed out after <n> ms` and exit 1. The budget covers the Chromium launch too, not
  just the page once it is up — on a launch that hangs it was previously bounded only by
  Playwright's own default (measured 180 s on Playwright 1.63.0), sixty times most operators'
  intended budget.

If spawning a process per job is the part that doesn't fit, [HTTP service mode](#http-service-mode)
keeps every one of those properties except the first, and swaps exit codes for status codes.

Scratch is cleaned up on every path, success or failure, so a crashed broker doesn't leave the
work directory filling up. The exception is a hard kill of the CLI process itself (`SIGKILL`,
or an unhandled `SIGTERM`), which leaves one `<work dir>/headless-artist-<jobId>-<random>`
directory behind — worth a periodic sweep if you kill jobs routinely. The random suffix means a
job only ever deletes the directory it created itself, so nothing else in a shared work dir (the
system temp dir, by default) is ever at risk.

## HTTP service mode

`headless-artist serve` is the same renderer behind a small HTTP API instead of a process per
job. It exists for the case where spawning a process per job is the awkward part — a broker in
a language with no good subprocess story, a sidecar next to an app that just wants to POST some
JSON, a laptop trying things out with `curl`.

Everything else is identical: the same job spec, the same sinks, the same `RenderOutcome`, the
same `runJob` underneath. Every job still launches and tears down its own Chromium — there is no
browser pool, so a wedged render cannot poison the next one, at the cost of the same second or
two of launch overhead the one-shot CLI pays. **Prefer the one-shot CLI when you have the
choice** — one process per job means a crashed render cannot take another job with it, and your
existing scheduler already knows how to retry a process.

```bash
headless-artist serve                          # 127.0.0.1:8787, one render at a time
headless-artist serve --port 9000 --host 0.0.0.0 --max-queue 16
headless-artist serve --sinks volume           # refuse every sink but the volume one
```

It prints one line to stderr when it is listening and then runs until `SIGTERM` or `SIGINT`.
stdout stays empty — the outcome of a job goes back in its HTTP response, not to a stream.

```
listening on http://127.0.0.1:8787 (concurrency 1)
GET /healthz 200 1ms
POST /render 200 128411ms
```

### `GET /healthz`

```bash
curl -s http://127.0.0.1:8787/healthz
```

```json
{"ok":true,"versions":{"kitVersion":"<kit version>","engineVersion":"2.0.0","commit":"0cb140b","playwrightVersion":"<pinned Playwright version>"},"inFlight":1,"queued":3,"maxQueue":64,"allowedSinks":["volume","webhook","s3"]}
```

`inFlight` is the number of renders running, `queued` the number waiting for a slot, `maxQueue`
the point at which waiting jobs start being refused. Together they are the depth of the one
queue this server has — useful as a readiness signal and as the
input to whatever decides to start another instance. It answers while renders are running (the
render happens off the event loop, in Chromium), so it is a real liveness probe. `allowedSinks`
is [the sink allow-list](#the-sink-allow-list) this process was started with — check it here
rather than guessing at the deployment's environment.

`GET` and `HEAD` both work; anything else is a `405` with `Allow: GET, HEAD`.

**Once shutdown has begun, `/healthz` stops answering.** The first thing the drain does is stop
accepting connections, so a probe that arrives after `SIGTERM` gets a refused connection, not an
`ok` — which is the readiness signal you want, since the process is on its way out and must not
be sent more work. (A request that lands on a connection that was already open gets
`503 {"error":"server shutting down"}`.) A liveness probe should treat this as "not ready"
rather than "restart me": the drain is deliberate and bounded by the render still finishing.

### `POST /render`

One job spec per request, `content-type: application/json`, at most 1 MiB. The response is the
same `RenderOutcome` the CLI prints, and the connection stays open for the whole render.

```bash
curl -sS -X POST http://127.0.0.1:8787/render \
  -H 'content-type: application/json' \
  --data @job.json
```

```json
{"jobId":"acme-…","ok":true,"meta":{"format":"mp4","byteLength":41235904,"durationSec":38.5,"width":1920,"height":1080,"gpu":false},"outputLocation":"/out/acme-….mp4","manifestLocation":"/out/acme-….manifest.json","durationMs":128411}
```

Paths in the spec are resolved **by the server**, on the server's filesystem — `input.manifest.path`
and a `volume` sink's `dir` have to exist where the process runs, not where the client does. The
API moves job specs, never media.

The listener sets Node's own `requestTimeout` (**30 s**) and `headersTimeout` (**10 s**), well
short of Node's defaults (300 s and 60 s) — a job spec is a few hundred bytes and has no
business taking that long to arrive. **`requestTimeout` bounds the whole request, body
included** (per Node's own docs, "receiving the entire request from the client"), not just the
request line and headers; `headersTimeout` is the tighter window for the headers alone. Both are
checked on a periodic sweep rather than watched continuously —
`connectionsCheckingInterval` (**5 s** here; Node's own default is 30 s) — so the effective bound
on a stalled request is the configured timeout plus up to one sweep period. A shutdown in
progress tears such a request down immediately instead of waiting for the next sweep — see
[Shutdown](#shutdown).

| Status | When | Body |
| --- | --- | --- |
| `200` | The job ran. **Including when it failed** — `ok: false` with an `error` is still a 200, except for a job refused for its input (every `400` row after the first). | `RenderOutcome` |
| `400` | The body is not JSON, or the job spec is invalid. The job never started. | `{"error": "options.format must be one of \"mp4\", \"webm\", or \"gif\""}` |
| `400` | The job ran and was refused for its input: an MP4 at an output size the H.264 encoder refuses (ESCSUITE-237) — the CLI's second exit `2`. Resending it can never succeed. | The `RenderOutcome`, with `"ok": false`, the reason in `error` and `"code": "OUTPUT_SIZE_UNSUPPORTED"`. |
| `400` | The job ran and was refused for its input: an MP4 of a project whose sources carry an audio track, in a Chromium with no AAC encoder (ESCSUITE-312) — the CLI's third exit `2`. Resending it to the same image can never succeed. | The `RenderOutcome`, with `"ok": false`, the reason in `error` and `"code": "AUDIO_CODEC_UNAVAILABLE"`. |
| `400` | The job ran and was refused for its input: a video source whose seeks never complete in this browser (ESCSUITE-305) — the CLI's fourth exit `2`. Resending it to the same engine can never succeed. | The `RenderOutcome`, with `"ok": false`, the reason in `error` and `"code": "SOURCE_NOT_SEEKABLE"`. |
| `400` | The job ran and was refused for its input: a clip whose source has no stored bytes (ESCSUITE-330) — the CLI's fifth exit `2`. Resending it can never succeed. | The `RenderOutcome`, with `"ok": false`, the reason in `error` and `"code": "SOURCE_MISSING"`. |
| `400` | The job ran and was refused for its input: an `options.fitUnderBytes` target it could not meet (ESCSUITE-609) — the CLI's sixth exit `2`. Resending it to the same software encoder can never succeed. | The `RenderOutcome`, with `"ok": false`, the reason in `error` and `"code": "TARGET_SIZE_UNREACHABLE"` or `"code": "TARGET_SIZE_EXCEEDED"`. |
| `403` | The job asked for a sink this server does not enable. Decided before it was queued — see [the sink allow-list](#the-sink-allow-list). | `{"error": "sink \"command\" is not enabled on this server (HEADLESS_SINKS)"}` |
| `404` | No such route. Only `/healthz` and `/render` exist. | `{"error": "not found: /renderr"}` |
| `405` | Right path, wrong method — `GET /render`, `POST /healthz`. Carries an `Allow` header. | `{"error": "…"}` |
| `408` | The request's body had not finished arriving when a shutdown began. Nothing was queued. | `{"error": "request body did not finish arriving before shutdown"}` |
| `408` | Independently of shutdown: the request line, the headers, **or the body** took longer than `requestTimeout`/`headersTimeout` to arrive, caught on the next `connectionsCheckingInterval` sweep. This is **Node's own** answer, written raw to the socket rather than through this server's JSON responses. | None at all — exactly `HTTP/1.1 408 Request Timeout` plus `Connection: close`, no body. |
| `413` | The body is over 1 MiB. A job spec names paths, never payloads; it has no business being that big. | `{"error": "…"}` |
| `415` | `content-type` was not `application/json`. | `{"error": "…"}` |
| `429` | The queue is full. Carries `Retry-After: 5`. Nothing was queued — resend it, or send it somewhere less busy. | `{"error": "render queue is full (64 queued)"}` |
| `503` | The server is shutting down and the job was still queued. Retry it elsewhere. | `{"error": "server shutting down"}` |
| `500` | A bug in the server. Worth reporting. | `{"error": "…"}` |

**A failed render is a 200 on purpose.** The HTTP request succeeded — it was received, parsed,
queued, run, and answered; the *job* is what failed, and the outcome says so. A 5xx would tell
every well-behaved client to retry the HTTP call, which is exactly wrong for a job that will
fail identically the second time. Branch on `ok`, not on the status code — the same rule as the
CLI's exit 1. The one failed render that is not a 200 is the one that can never succeed: a job
refused for its output size answers 400 with its outcome as the body, the same status as an
invalid spec, because that is what it is.

Unknown job-spec fields (`qualitiy`, `options.resoluton`) come back as a `warnings` array — the
same warnings the CLI writes to stderr. They never refuse a job on their own, so they ride along
with the 200; a spec that was *also* invalid gets them beside the 400's `error`, since a typo is
usually the reason the spec is wrong in the first place.

Every response is `application/json`, including the errors and the 404 for an unknown path.

### Concurrency

`HEADLESS_CONCURRENCY` (default `1`) is how many renders run at once. Requests past it queue in
arrival order and wait, holding their connection open until their job runs. Encoding is CPU-bound
and a single render will happily use every core, so raise this only when you have measured that
it helps; running two instances on two boxes beats over-subscribing one. `HEADLESS_TIMEOUT_MS`
still caps each individual render.

`HEADLESS_MAX_QUEUE` / `--max-queue` (default `64`) bounds that queue. Once it is full,
`POST /render` answers straight away rather than accepting work it has no prospect of getting to:

```
HTTP/1.1 429 Too Many Requests
Retry-After: 5

{"error":"render queue is full (64 queued)"}
```

Nothing is enqueued for a 429, so the job is entirely safe to resend — after `Retry-After`
seconds, or immediately to a less busy instance. A job that can *start* is never refused,
however full the queue was a moment before.

The queue cannot be turned off: `maxQueue` must be at least `1`. The two numbers bound different
things and you want both — `HEADLESS_CONCURRENCY` bounds the work in flight, `HEADLESS_MAX_QUEUE`
bounds the work waiting. For "run one job and refuse everything else", set
`HEADLESS_CONCURRENCY=1 HEADLESS_MAX_QUEUE=1`, which leaves room for exactly one job to be
waiting as the current one finishes — the difference between a busy server and an idle one
between jobs.

The bound exists because every waiting job is a client connection parked for an unknown length
of time: unbounded, a burst becomes thousands of open sockets and renders that complete long
after anyone still cares. Watch `queued` against `maxQueue` on `/healthz` — a queue that sits
near its bound is the signal to add an instance, not to raise the number.

**A client that hangs up while its job is still queued takes the job with it.** The render could
only ever have finished into a socket nobody was reading, so the job is dropped from the queue,
`queued` goes back down, and the slot goes to a caller still listening:

```
POST /render aborted by client
POST /render 499 34ms
```

Once a render has **started** it is left to finish even if its client is gone — a half-written
output is worse than a wasted one, and re-POSTing the same `jobId` overwrites it cleanly. So a
client timeout shorter than the render is a way to waste a slot, not a way to cancel a job:
size it against `HEADLESS_TIMEOUT_MS`.

### There is no authentication

None. No API key, no TLS, no rate limit, no caller identity of any kind.

Be clear about what that means, because it is worse than "an open API". **The caller chooses the
output sink**, and the sinks are how a render leaves the process. So anyone who can reach the
port can:

- **Run arbitrary commands as the service user** — the `command` sink takes a program and its
  arguments and executes them. This is remote code execution, plainly. It is why `command` is
  **off by default** in `serve`; see [the sink allow-list](#the-sink-allow-list) below.
- **Make the process issue outbound HTTP requests from inside your network** — the `webhook`
  sink POSTs to any URL it is given, from wherever this container sits. That is an SSRF probe
  against everything the pod can reach, including cloud metadata endpoints.
- **Push to any S3 endpoint using the process's own credentials** — the `s3` sink takes the
  bucket, the key and the endpoint from the request, and signs with whatever the process has.
- **Read any file the process can read and write anywhere it can write** — job specs name
  server-side paths, and a `volume` sink writes where it is told.

That is a deliberate omission, not an oversight: authentication that is worth having belongs to
whatever you already use for it. Treat reaching this port as equivalent to a shell on the host,
and gate it accordingly:

- The default bind address is `127.0.0.1`, and it takes an explicit `--host 0.0.0.0` (or
  `HEADLESS_HOST`) to change that. Leave it on loopback unless you meant it.
- To expose it, put your own reverse proxy in front — the one that already terminates TLS and
  checks credentials for everything else you run. Raise its read timeout while you are there:
  a `POST /render` holds the connection open for the whole render (128 s in the sample log
  above, and `HEADLESS_TIMEOUT_MS` permits 30 minutes), so nginx's 60-second default
  `proxy_read_timeout` — and your client's own timeout — must be at least `HEADLESS_TIMEOUT_MS`
  or the render will finish into a connection that was cut long ago.
- On Kubernetes, a `ClusterIP` Service and a NetworkPolicy that admits only your broker.
- Never put it on the public internet directly.

### The sink allow-list

`HEADLESS_SINKS` (or `--sinks`) is the list of `output.sink` values `POST /render` will accept.
Anything else is refused before it is queued:

```
HTTP/1.1 403 Forbidden

{"error":"sink \"command\" is not enabled on this server (HEADLESS_SINKS)"}
```

The default is `volume,webhook,s3` — **`command` is off unless you turn it on**, because on a
server "run this program with these arguments" is a request anyone who can reach the port may
make. Turning it on is a decision about who can reach the port, and it should be made once,
deliberately, by whoever runs the process:

```bash
headless-artist serve --sinks volume,command      # you meant it
HEADLESS_SINKS=volume headless-artist serve       # volume only: nothing leaves the box
```

An unknown name (`--sinks volume,ftp`) exits `2` before anything binds, so a typo is a failed
start rather than a server quietly refusing every job. `/healthz` reports the live list as
`allowedSinks`.

`--sinks` beats `HEADLESS_SINKS`, the same way every other `serve` flag does. This applies to
`serve` only: the one-shot `render` command runs whatever sink its job spec names, because there
the operator wrote the job spec.

### In a container

```bash
docker run --rm -p 127.0.0.1:8787:8787 -v /out:/out headless-artist serve --host 0.0.0.0
```

`--host 0.0.0.0` is required here and only here: bound to loopback *inside the container* the
server would be reachable from nowhere, so the published port would answer nothing. That flag is
about the container's own interfaces; `-p 127.0.0.1:8787:8787` is what decides who on the host
can reach it, and it is the form to use unless you have a reason not to.

The container boundary is not a security boundary. The wide form —

```bash
docker run --rm -p 8787:8787 -v /out:/out headless-artist serve --host 0.0.0.0   # opt in
```

— publishes on **every** interface of the host, which given
[there is no authentication](#there-is-no-authentication) means every machine that can route to
it. Use it only behind a private Docker network or a proxy you control.

The image's entrypoint is `node dist/cli.js`, so `serve` and its flags are passed exactly as
they are outside a container. Everything the [container section](#running-in-a-container) says
about `pwuser`, volume permissions and `HEADLESS_WORK_DIR` applies unchanged.

### Shutdown

`SIGTERM`, `SIGINT` and `SIGHUP` all shut down gracefully — a closed terminal is not a reason to
drop a render that is half encoded:

1. The listener stops accepting new connections.
2. Jobs still queued are answered `503 {"error":"server shutting down"}` immediately — they
   never started, so they are safe to retry elsewhere. A request whose body had not finished
   arriving yet — nothing was queued, so there was nothing for that 503 to reject — is torn
   down the same moment: `408` while the response can still carry one, otherwise the connection
   simply goes away. Retrying it is just as safe.
3. Renders already running are allowed to finish and their clients get the real outcome.
4. The process exits 0 — or `1`, with `error: shutdown failed: …` on stderr, if the drain
   itself failed and the state of the in-flight renders is therefore unknown.

Step 3 is bounded by `HEADLESS_TIMEOUT_MS` (Chromium launch included, not only the page once it
is up) **plus** the job's own delivery budget — not by the signal, and not by the render alone.
The `webhook`, `command` and `s3` sinks each have their own `timeoutMs` (10 minutes, 5 minutes
and 5 minutes by default), so a 30-minute render that then delivers over `webhook` means up to
a 40-minute drain. **`s3` budgets each of its two puts separately** (the video, then the
manifest), so its own contribution to that sum is up to **twice** `timeoutMs` — 10 minutes at
the default, not 5. **`volume` needs no budget of its own** — it is a local filesystem write.
Size `terminationGracePeriodSeconds` (or your orchestrator's equivalent) against the sum you
can actually bound, or a `SIGKILL` will land in the middle of an encode or a delivery and leave
the scratch directory behind.

Step 2's new half is there so a client that never finishes sending cannot hold **this** drain
open indefinitely — nothing used to bound that wait at all. The server's own `requestTimeout`
(**30 s**) and `headersTimeout` (**10 s**) bound the request line, the headers *and* the body,
well under Node's defaults of 300 s and 60 s, but only on a periodic sweep
(`connectionsCheckingInterval`, **5 s** here) — see [`POST /render`](#post-render). So outside a
shutdown a stalled request is still disconnected, just not as promptly as during one: `close()`'s
teardown is the *immediate* bound once a shutdown begins, not the only bound there is.

A **second** stop signal during the drain exits immediately with `130`, matching what
Node does with an unhandled `SIGINT` — so pressing Ctrl-C twice does what you expect. It
abandons the renders that were running and leaves their scratch directories behind, which is
the trade you are making by asking twice.

`serve` launches Chromium with Playwright's own signal handling switched off
(`handleSIGINT`/`handleSIGTERM`/`handleSIGHUP`), so nothing but the drain reacts to a signal —
otherwise Playwright would tear the browser down on the first one and kill the very render the
drain promised to finish. The one-shot `render` command keeps Playwright's defaults, where
Ctrl-C closing the browser is exactly what you want. Either way no Chromium is left behind: the
browser is also killed from a `process.on('exit')` hook, which runs on the force-quit path too.

## Sizing and throughput

Measured on a laptop with software encoding, as a floor rather than a target:

| Job | Throughput |
| --- | --- |
| 1080p, software | ~0.3× realtime — roughly 3 minutes of wall clock per minute of video |
| 4K, software | 2 seconds of output in ~6 seconds |

Rules of thumb:

- **Encoding is CPU-bound** and scales with cores. A server with 8–16 cores does far better
  than the numbers above; a GPU does better still at high resolutions.
- **Memory scales with resolution**, not with duration — frames are streamed, not accumulated.
  4 GiB is comfortable for 1080p; budget 8 GiB or more for 4K. A version 1 `.veditor` input is
  the exception: it also needs headroom for the whole JSON document. A version 2 one does not,
  because its sources are copied by ranged reads.
- **`gif` is the other exception, and it does scale with duration.** The GIF format has no
  streaming muxer, so the encoder accumulates the entire output in one growing buffer and then
  copies it once, into the `Blob` handed back — peak page memory is roughly **twice the finished
  GIF** through the file path the kit uses (`renderDriver.ts` always calls `__renderProjectToFile`,
  which streams the `Blob` out as a browser download) and grows with duration x frame size. (It
  was three times until the encoder stopped `slice`ing its buffer on the way out; `finish()`
  returns a view over it instead.) The editor's own base64 entry point, `__renderProject`, costs
  more again — it additionally builds a `binary` string and a `btoa` result on top of that buffer —
  but no path in this kit reaches it; the figure above describes only what `serve`/`render`
  actually drive. A 1080p GIF of a two-minute
  timeline is a multi-gigabyte file and needs several times that in RAM; keep GIF jobs short and
  small, which is what the resolution and `fps` limits are for.
- **Disk**: the scratch directory holds one complete output for the duration of the job, plus
  the temp files a `.veditor` input's sources are copied (version 2) or decoded (version 1) into.
- **Fixed overhead** per job is a Chromium launch — a second or two. It is not worth batching
  around, but it does mean very short clips are dominated by it.

## Troubleshooting

**`No H.264 encoder available` / MP4 export fails, WebM works.** The Chromium you're launching
was built without H.264 (some Linux distribution packages strip it). Use Playwright's own
Chromium rather than a system one, or export `webm` — or `gif`, which needs no video codec at
all. If you're on a GPU host, try toggling
`HEADLESS_GPU` — a broken hardware encoder path can fail where software succeeds, and vice
versa.

**`Failed to launch` / sandbox errors, usually in a container.** Chromium's sandbox can't
initialise as root. Either run as a non-root user (what the reference `Dockerfile` does) or set
`HEADLESS_NO_SANDBOX=true`. Under Docker's default seccomp profile a non-root user is enough.

**Text overlays render in the wrong font, or as boxes.** Overlays use system fonts; a minimal
container or a stripped host has none. Install `fonts-liberation` and `fonts-noto-core`
(Debian/Ubuntu) — the Playwright base image already has both.

**`render timed out after <n> ms`.** The whole render, launch included, outran
`HEADLESS_TIMEOUT_MS` (30 minutes by default). Long or high-resolution jobs legitimately need
more; raise it. If a job that used to finish suddenly doesn't, check stderr for the last
`[headless] progress` line — progress that stopped early points at a bad source file, one that
never started points at the launch.

**`clip "<id>" references unknown source "<id>"`.** The project and the manifest disagree: the
timeline references a source the manifest doesn't list. This is caught before Chromium starts,
so it costs nothing but it will never resolve itself — regenerate the manifest from the same
project you're rendering.

**`Invalid project: <reason>`.** The project document itself failed the editor's own shape
check (ESCSUITE-173) — a malformed `crop` or `transform` on a clip, a duplicate clip id, a clip
on a track that doesn't exist, or a `resolution` out of range. `<reason>` names the clip and the
field; this is caught in the page before any frame is drawn, so re-exporting the project from
the editor (which applies the same check on load) is the usual fix.

**`could not infer a MIME type for "<file>"`.** The extension isn't in the inference table. Add
`"mimeType"` to that source's entry.

**`manifest has duplicate source file name "<name>"`.** Two sources in one job resolve to the
same basename. Rename one, or copy them to distinct names — the page matches its file list by
name and cannot tell them apart.

**`headless bundle not found at <path>`.** `dist/headless.html` isn't where the CLI expects it.
It ships next to `dist/cli.js`; set `HEADLESS_BUNDLE_PATH` if you relocated it.

**`s3 sink requires the optional dependency @aws-sdk/client-s3`.** Installed with
`--omit=optional` (or with the reference `Dockerfile`, which does). Reinstall including
optional dependencies.
