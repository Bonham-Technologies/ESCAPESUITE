# How-to videos (ESCSUITE-596)

Short how-to videos for ESCAPEPLAN, ESCAPECRAFT and ESCAPEARTIST are made with the suite itself, by a
script, so they can be remade whenever the UI changes:

1. Playwright opens the app being shown in a window of its own and drives it.
2. **ESCAPECRAFT records that tab** in a real Screen take: CRAFT's own `getDisplayMedia` call, with
   CRAFT's **Mark this moment** pressed at the start and as each step begins.
3. An **ESCAPEARTIST project committed in the repo** adds the call-outs naming each control, a
   highlight box, a Zoom to region and captions. The run moves each of them by the time its step
   actually took (read from CRAFT's marks) and starts the take at the first mark.
4. The **headless ARTIST kit** (`services/headless-artist`) renders the result to WebM.

No video is committed. Output goes to `apps/e2e/howto-out/` (git-ignored). The finished videos
are hosted as GitHub release assets and shown on the hub's `/docs` pages (**On a docs page**, below).

## Files

| Path | What it is |
|---|---|
| `apps/e2e/playwright.howto.config.ts` | The config: headed Chromium, a 1920x1080 page at device scale 1, the combined `dist/` served by `apps/e2e/scripts/serve-dist.mjs` on port 5196 |
| `apps/e2e/howto/<id>.howto.ts` | One video: the actions its steps run on the demo page |
| `apps/e2e/howto/<id>/callouts.json` | The plan: the steps and their times, the controls (anchors) they point at, which step each clip belongs to, the highlight and the zoom |
| `apps/e2e/howto/<id>/project.json` | The ESCAPEARTIST project (`{ "project": … }`), authored at the planned times |
| `apps/e2e/howto/recordHowto.ts` | Records, checks and renders one video |
| `apps/e2e/scripts/howto.mjs` | The deterministic part: offsets from the marks, the shift, the checks, the kit's job (`howto.test.mjs`) |
| `apps/artist/src/utils/howtoProjects.test.ts` | Checks every committed project opens in ESCAPEARTIST, its captions pass Check captions, and its zoom is exactly what Zoom to region writes |

The first video is the proof, `artist-add-text` (ESCAPEARTIST's Add Text, 11 s). One video per app
follows in later tickets (ESCSUITE-642 to 644); the `/docs` player is ESCSUITE-641.

## Run it

Linux needs a display for the headed browser. Xvfb provides one:

```bash
pnpm install
PLAYWRIGHT_BROWSERS_PATH=… xvfb-run -a pnpm howto   # builds dist/ and the kit, then records and renders
```

`pnpm howto` runs `pnpm build:deploy`, `pnpm --filter=@escapesuite/headless-artist build` and
`pnpm --filter=@escapesuite/e2e run howto`. With both already built, run only the last of these, still under
`xvfb-run -a`. On a desktop with a display, `xvfb-run` is not needed.

Each video writes these files to `apps/e2e/howto-out/<id>/`:

- `<id>.webm`: the video (VP9 and Opus, 1920x1080). WebM, because Linux Chromium has no AAC
  encoder and the take carries an audio track.
- `<id>.manifest.json`: the kit's verification manifest (hash, size, length).
- `<id>.veditor`: the finished project with the take inside. ESCAPEARTIST's **File > Open
  Project** opens it.
- `take.webm`: CRAFT's take, as downloaded from its library.
- `project.json`, `manifest.json`, `job.json`: what the kit rendered.
- `run.json`: the marks, each step's offset, the measured controls and the take's size.

## Never a mocked recording

Headless Chromium refuses tab capture, so the browser is headed. Its one launch argument,
`--auto-select-tab-capture-source-by-title=ESCAPESUITE-HOWTO-TARGET`, picks the tab whose title
holds that word when CRAFT asks to share one. It stands in for the person who would click the tab
in Chromium's share dialog. The run gives the demo tab that title just before recording starts.

The take is a real capture of that tab. Chromium's fake-device flags would replace the screen with
a test pattern, and they are never used. `scripts/howto.test.mjs` imports the config and checks its
launch arguments are exactly that one flag. It also checks that no how-to source mentions a fake
media flag, or swaps the page's capture for a stand-in from inside the page (`addInitScript`, a
replaced `getDisplayMedia`, a canvas `captureStream`).

A run that cannot record fails. It never falls back to anything else, and it fails when:

- the take is missing or empty;
- the take is not the size in `callouts.json`;
- a mark is missing or out of order;
- a step lands more than 1 s off its plan;
- a shift would make clips overlap, change order or leave the take;
- a control has moved, or is gone, renamed or no longer unique (this stops the run at its step);
- the kit does not deliver a video of the expected size and length.

**Why the page is 1920x1080.** CRAFT asks Chromium for a 1920x1080 capture. A smaller tab was
recorded sometimes at its own size and sometimes scaled up to 1920x1080. A 1280x720 page gave both
sizes across seven runs, and with device scale 1.5 it did the same. A page laid out at 1920x1080
was recorded at 1920x1080 every time. So the demo page, the take and the project are all
1920x1080. The code still keeps the two kinds of measure apart:

- anchors (controls) are measured in page pixels;
- highlight boxes are fractions of the frame, the same on page and take;
- a zoom region is in take pixels.

`callouts.json` holds both sizes (`viewport`, `take`).

## Timing

A step's `at` is seconds after the first mark, which becomes time 0 of the video. At each step
the run waits until its time, marks it in CRAFT, measures that step's anchors and runs the action.
A mark is a click event dispatched on CRAFT's **Mark this moment** button, so CRAFT's own handler
records it, exactly as a person's click would. It is dispatched rather than clicked through
Playwright's actionability wait, which can hold a click for hundreds of milliseconds.
Each clip listed in `items` moves by its step's offset (measured mark minus plan). So does each
zoom's four keyframes on the take clip. A clip on step `start` does not move. The shifted copy is
written only to `howto-out/`.

## When the UI changes

A run that finds a control moved fails with a message like this:

```
the UI changed since this video was authored:
- "add-text-button" moved: committed {"x":1645,…}, measured {"x":1652,…}
```

To bring the video up to date:

1. **Anchors.** In `callouts.json`, replace that anchor's `box` with the measured one. `run.json`
   lists every measured box, including those that passed.
2. **Highlights.** For each `highlights` entry on that anchor, set the shape clip's `shapeData` `x`,
   `y`, `width` and `height` in `project.json`. Use `highlightGeometry(box, padding, viewport)` from
   `apps/e2e/scripts/howto.mjs`: centre and size, each as a fraction of the viewport. For
   example:

   ```bash
   node -e "import('./apps/e2e/scripts/howto.mjs').then(h => console.log(h.highlightGeometry({x:1652,y:225,width:121.5,height:34}, 8, {width:1920,height:1080})))"
   ```

   `pnpm --filter=@escapesuite/e2e run test:scripts` fails until they match.
3. **Zooms.** If the control left its zoom's `region` (take pixels, the same as page pixels here), move
   the region in `callouts.json`. Then redo the zoom in `project.json`:
   1. Open the project in ESCAPEARTIST. Run once and open `howto-out/<id>/<id>.veditor` with **File
      > Open Project**.
   2. Delete the take clip's x, y, Scale X and Scale Y keyframes in the Keyframes panel.
   3. Put the playhead at the zoom's `start` and use **Zoom to region** with the region, hold and
      transition from `callouts.json`.
   4. Copy those four keyframe lists into the take clip in `project.json`. Keep the take clip's
      `startTime` at 0: the run sets it.

   `pnpm --filter=@escapesuite/artist exec vitest run src/utils/howtoProjects.test.ts` compares the
   committed keyframes with ARTIST's own `planZoomToRegion`, so it tells you when they are right.
4. **Labels.** Move a call-out label (`textData.x` and `y`, fractions of the frame) if the control
   it names moved.
5. **Steps.** If a step's action itself changed (a button renamed, a new dialog), change the action
   in `<id>.howto.ts` and, if the step moved, its `at` and the clips on it.

Then run again. Captions are text clips on the Captions track (`kind: "captions"`). The artist test
runs Check captions on them, so keep each one readable: at most 20 characters a second and 42 a
line, two lines, and on screen for at least 5/6 s.

## Adding a video

1. Copy `apps/e2e/howto/artist-add-text/` and `artist-add-text.howto.ts` under the new id.
2. In `callouts.json`, set `id`, `demoPath`, the `steps`, and the `anchors` (role and accessible
   name, as `getByRole` finds them).
3. Write the project at the planned times, with every clip other than the take in `items`.
4. Run the tests above, then the video.

Showing ESCAPECRAFT itself needs a second CRAFT tab as the demo, given the target title. CRAFT
leaves its own tab out of the tabs it offers to share.

## On a docs page (ESCSUITE-641)

A `/docs` page can show one how-to video above its written steps. `docs/user/videos.json` declares
them; it declares none until the owner has published the release that holds the files, and while
it declares none every built page is byte for byte what it was without the feature.

```json
{
  "videos": [
    {
      "page": "docs/user/editing.md",
      "id": "artist-add-text",
      "title": "Add text to a video",
      "src": "https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/docs-videos-v1/artist-add-text.webm",
      "bytes": 1234567,
      "width": 1920,
      "height": 1080,
      "poster": "/docs-media/artist-add-text/poster.webp",
      "captions": "/docs-media/artist-add-text/captions.vtt",
      "transcript": ["One paragraph per entry."]
    }
  ]
}
```

- **Where the files live.** The video is never committed: `src` must be a WebM asset on a
  `docs-videos-v<N>` release of this repo (N from 1; `RELEASE_VIDEO_URL` in
  `scripts/release-videos.mjs`). The first release tag is `docs-videos-v1`. The poster
  (`.webp`, `.jpg` or `.png`) and the WebVTT captions are small and are committed under
  `apps/plan/public/docs-media/<id>/`; the hub's offline service worker never precaches that
  folder (`NEVER_PRECACHED_DIRS`, `scripts/offline.mjs`).
- **Size budget.** `bytes` is the asset's size and may be at most 8 MiB
  (`MAX_RELEASE_VIDEO_BYTES`); the download link shows it in MB.
- **What the build checks** (`apps/plan/src/lib/docVideos.ts`, failing the build with the entry
  and field): no unknown or missing key, an id of lower-case letters, digits and hyphens used
  once, a published page with at most one video, a title, a release `src`, whole positive `bytes`, `width` and `height`, a poster and a
  captions file that exist under that id's folder, captions that start `WEBVTT`, and a non-empty
  transcript.
- **What the page shows.** A `<figure>` with `<video controls preload="none">` (no autoplay),
  the poster, its width and height, an inline `max-width:100%;height:auto` (no shared CSS), an
  `aria-label`, `<track kind="captions" default srclang="en">`, and a caption with the title and
  a download link; then the transcript in a `<details>`, so the page works with the video off.
  Nothing is fetched from GitHub until the reader presses play.
- **Transcript only.** The intranet build (`analyticsSwitch()` off, `apps/plan/vite.user-docs.ts`)
  and the single-file offline docs (`singleFile`) render the transcript alone: no `<video>`,
  poster or download link. `scripts/build-all.mjs` also fails the intranet build if a built page
  carries a release video (`releaseVideoProblems`, `scripts/intranet-build.mjs`).
- **The hosted policy.** `scripts/hosted-csp.mjs` reads each built page's media `src`
  (`releaseVideoSources`). Only where a hub page carries a release video does the hub's
  `media-src` gain exactly two sources, `https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/`
  and `https://release-assets.githubusercontent.com` (`RELEASE_VIDEO_SOURCES`): GitHub answers the
  download with a redirect to its asset host, and CSP checks both. That is one source more than
  "one asset host" and is the fewest a GitHub release asset can play with. Any other off-site
  media `src` fails the build, and so does a release video on a CRAFT or ARTIST page. The
  read-backs (`buildOutputProblems`, run by `scripts/verify-vercel-output.mjs`) fail when a
  route's `media-src` lacks the sources where its pages carry a video, or has them where none does
  or in any other directive. `scripts/readme-privacy.mjs` pins the two sources and refuses any
  network source in a scope's fixed extra.
- **Tests.** `apps/plan/src/lib/docVideos.test.ts` (each check, both outputs),
  `apps/plan/src/lib/userDocs.test.ts` (the real docs render as without a manifest),
  `apps/plan/src/lib/offlineDocs.test.ts`, `scripts/hosted-csp-video.test.mjs`, and
  `apps/e2e/tests/production/docs-video.spec.ts`, which builds one page from the fixture manifest
  in `apps/e2e/fixtures/docs-video/` (never the real one), stands in for GitHub through a local
  proxy, and checks the policy, that nothing loads before play, that the redirect plays, that a
  redirect anywhere else is refused, and axe in both themes.

**Publishing the videos (the owner's step).** Upload each WebM with the content type
`video/webm` (an asset uploaded as `application/octet-stream` is served as that, and a browser
may refuse to play it). First publish a
throwaway pre-release, `docs-videos-v0`, with `--latest=false`, and check one asset plays from its
download address in a browser; then publish `docs-videos-v1` the same way (`--latest=false`, so
`/releases/latest` stays the umbrella release with the offline builds). Only then add the entries
to `docs/user/videos.json`, with the posters and captions, in a PR. A new set of videos goes on a
new tag (`docs-videos-v2`, and so on), so a page never points at a file that changed under it.
