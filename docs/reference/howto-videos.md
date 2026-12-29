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
5. The run writes the caption file and the poster a `/docs` page shows with the video.

No video is committed. Output goes to `apps/e2e/howto-out/` (git-ignored). The finished videos
are hosted as GitHub release assets and shown on the hub's `/docs` pages (**On a docs page**, below).

## Files

| Path | What it is |
|---|---|
| `apps/e2e/playwright.howto.config.ts` | The config: headed Chromium, a 1920x1080 page at device scale 1, the combined `dist/` served by `apps/e2e/scripts/serve-dist.mjs` on port 5196 |
| `apps/e2e/howto/<id>.howto.ts` | One video: the actions its steps run on the demo page |
| `apps/e2e/howto/<id>/callouts.json` | The plan: the steps and their times, the controls (anchors) they point at, which step each clip belongs to, the highlights and the zooms, the steps that open another page (`leaves`) and the poster's moment (`poster`) |
| `apps/e2e/howto/<id>/project.json` | The ESCAPEARTIST project (`{ "project": … }`), authored at the planned times |
| `apps/e2e/howto/recordHowto.ts` | Records, checks and renders one video, and makes the clip it edits (`recordClip`) |
| `apps/e2e/howto/homePage.ts` | When the home page is ready to be recorded, for every video that shows it |
| `apps/e2e/howto/clipToEdit.ts` | The clip ESCAPEARTIST's videos edit, and the steps they share |
| `apps/e2e/scripts/howto.mjs` | The deterministic part: offsets from the marks, the shift, the checks, the kit's job, the caption file (`howto.test.mjs`) |
| `apps/artist/src/utils/howtoProjects.test.ts` | Checks every committed project opens in ESCAPEARTIST, its captions pass Check captions, its zooms are exactly what Zoom to region writes, and the caption file the hub serves is the project's captions |

The videos:

| Id | Shows | On |
|---|---|---|
| `artist-add-text` | ESCAPEARTIST's Add Text, 11 s: the proof (ESCSUITE-596) | no page |
| `plan-open-the-tools` | ESCAPEPLAN: opening ESCAPECRAFT and ESCAPEARTIST from the home page, 20 s (ESCSUITE-642) | `/docs/getting-started` |
| `craft-record-your-screen` | ESCAPECRAFT: choosing the screen, starting, marking a moment, stopping, and the saved recording, 27 s (ESCSUITE-643) | `/docs/recording` |
| `artist-edit-a-video` | ESCAPEARTIST: bringing in a video, trimming it and adding text, 27 s (ESCSUITE-644) | `/docs/editing` |
| `artist-export-a-video` | ESCAPEARTIST: the Export Video dialog and its File size setting, 15 s (ESCSUITE-644) | `/docs/export` |

The `/docs` player is ESCSUITE-641.

The export video ends pointing at **Export WebM…** and never presses it: Chromium would open the
system's save dialog, which is not in a recording of a tab and would wait for a person. **File size** is
a native list, and its open list is not in a recording of a tab either, so the video points at the
closed control and the caption names the choices.

## Run it

Linux needs a display for the headed browser. Xvfb provides one:

```bash
pnpm install
PLAYWRIGHT_BROWSERS_PATH=… xvfb-run -a pnpm howto   # builds dist/ and the kit, then records and renders
```

`pnpm howto` runs `pnpm build:deploy`, `pnpm --filter=@escapesuite/headless-artist build` and
`pnpm --filter=@escapesuite/e2e run howto`. With both already built, run only the last of these, still under
`xvfb-run -a`. On a desktop with a display, `xvfb-run` is not needed.

That one command also remakes every video after a UI change. To remake one with the builds in place,
name its test:

```bash
xvfb-run -a pnpm --filter=@escapesuite/e2e exec playwright test --config=playwright.howto.config.ts -g "open the tools"
```

Each video writes these files to `apps/e2e/howto-out/<id>/`:

- `<id>.webm`: the video (VP9 and Opus, 1920x1080). WebM, because Linux Chromium has no AAC
  encoder and the take carries an audio track. The job's `fitUnderBytes` keeps it within the docs
  page's size budget (`MAX_RELEASE_VIDEO_BYTES`).
- `captions.vtt`: the project's captions at the video's own times, as ESCAPEARTIST's caption
  export writes them.
- `poster.jpg`: a 1280x720 frame of the video at `poster.at` (moved by its step's offset). Chromium
  opens the finished file, seeks to it and is screenshotted.
- `<id>.manifest.json`: the kit's verification manifest (hash, size, length).
- `<id>.veditor`: the finished project with the take inside. ESCAPEARTIST's **File > Open
  Project** opens it.
- `take.webm`: CRAFT's take, as downloaded from its library.
- `project.json`, `manifest.json`, `job.json`: the finished project, and what the kit rendered.
- `run.json`: the marks, each step's offset, the measured controls and the take's size.
- `clip/`: only for a video with a `before` that makes a clip: that clip, its own take and what the
  kit rendered it from.

**The captions are not drawn into the picture.** The kit renders the project with its Captions track
hidden (`withoutCaptions`), because the docs page shows the same captions from `captions.vtt`, where a
reader can turn them off or restyle them. Drawn in as well, each line showed twice, one over the
other. The `.veditor` keeps the track visible. The call-out labels are part of the picture.

## Never a mocked recording

Headless Chromium refuses tab capture, so the browser is headed. Its one launch argument,
`--auto-select-tab-capture-source-by-title=ESCAPESUITE-HOWTO-TARGET`, picks the tab whose title
holds that word when CRAFT asks to share one. It stands in for the person who would click the tab
in Chromium's share dialog. The run gives the demo tab that title as the last thing before it presses
**Start recording** in CRAFT, and a video's `ready` waits until the page's own script has run. A hub
page is pre-rendered: its controls show before they all work, and it sets its own title as it starts,
which would leave the share dialog waiting for a person.

Chromium matches the word against every open tab, so the run also checks, right before **Start recording**,
that exactly one tab holds it (`checkOneTarget`). None would leave the dialog waiting for a person; of two,
either could be recorded.

The take is a real capture of that tab. Chromium's fake-device flags would replace the screen with
a test pattern, and they are never used. `scripts/howto.test.mjs` imports the config and checks its
launch arguments are exactly that one flag. It also checks that no how-to source mentions a fake
media flag, or swaps the page's capture for a stand-in from inside the page (`addInitScript`, a
replaced `getDisplayMedia`, a canvas `captureStream`).

**The clip a video edits is a real take too.** ESCAPEARTIST's videos need a video to edit. `recordClip`
makes it earlier in the same run: ESCAPECRAFT records the ESCAPE Suite home page as it records every
how-to, and the headless kit renders that take to `my-recording.webm`, exactly 8 s at 1920x1080. So the
file the videos show is a kit render of a real CRAFT take, not the take itself. A take's own length
varies from run to run, which would move the clip's end, a control the video points at. It reaches
ESCAPEARTIST through the page's own file input, as a file picked in the browser's dialog does.
`howto.test.mjs` refuses a how-to source that names a media fixture or file, or gives the page a file
`recordClip` did not make.

**A video of ESCAPECRAFT is two real captures.** In `craft-record-your-screen` the demo is a second
ESCAPECRAFT, and it really records the ESCAPE Suite home page in a third tab while the first one
records it. Both answer to the one launch argument, so the title moves:

1. The demo holds the title when the first ESCAPECRAFT starts.
2. A step then calls `capture.handTitleTo(tab, ready)`. It waits until the first ESCAPECRAFT is recording
   and the third tab is ready, gives the demo its own title back and titles the third tab.
3. The step that presses the demo's **Start recording** calls `capture.checkOneTarget()` as the last thing
   before the press. `howto.test.mjs` fails if anything comes between them.

The launch argument answers the share dialog, so it never opens and is not in the video. A caption says what
it asks. Never draw or imitate the dialog.

Both takes land in the one library every tab shares. The video's take is the one the library did not hold as
the first ESCAPECRAFT's **Stop recording** was pressed, with as many marks as the run made (`newTake`). So
the demo's own take must be in its **Recordings** list before the video ends: its stop step waits for that.
A demo's take saved late stops the run.

A run that cannot record fails. It never falls back to anything else, and it fails when:

- no open tab, or more than one, holds the title as a capture starts;
- the library holds no new take, two, or one with other marks than the run made;
- the take is missing or empty;
- the take is not the size in `callouts.json`;
- a mark is missing or out of order;
- a step lands more than 1 s off its plan;
- a shift would make clips overlap, change order or leave the take;
- a call-out, caption or zoom would still be up when a step opens another page, or up before it;
- a step opens another page and `leaves` does not list it, or the other way round;
- a control has moved, or is gone, renamed or no longer unique (this stops the run at its step);
- a zoomed highlight would outlast the zoom it sits in, or that zoom does not hold its control;
- the clip a video edits is not exactly the length and size it asks for;
- the kit does not deliver a video of the expected size and length.

**Why the page is 1920x1080.** CRAFT asks Chromium for a 1920x1080 capture. A smaller tab was
recorded sometimes at its own size and sometimes scaled up to 1920x1080. A 1280x720 page gave both
sizes across seven runs, and with device scale 1.5 it did the same. A page laid out at 1920x1080
was recorded at 1920x1080 every time. So the demo page, the take and the project are all
1920x1080. The code still keeps the two kinds of measure apart:

- anchors (controls) are measured in page pixels;
- highlight boxes are fractions of the frame, the same on page and take, or, with `"zoomed": true`,
  fractions of the frame while the step's zoom holds, where the control is magnified (`zoomedBox`).
  `"zoomed": "<step id>"` names an earlier step's zoom that is still up, for a second control in it;
- a highlight's `padding` is in frame pixels;
- a zoom region is in take pixels.

`callouts.json` holds both sizes (`viewport`, `take`).

## Timing

A step's `at` is seconds after the first mark, which becomes time 0 of the video. At each step
the run waits until its time, marks it in CRAFT, measures that step's anchors and runs the action.
A mark is a click event dispatched on CRAFT's **Mark this moment** button, so CRAFT's own handler
records it, exactly as a person's click would. It is dispatched rather than clicked through
Playwright's actionability wait, which can hold a click for hundreds of milliseconds.
Each clip listed in `items` moves by its step's offset (measured mark minus plan). So does each
zoom's four keyframes on the take clip. A clip on step `start` does not move:
it is the beginning of the video, so no step of your own may have that name. The shifted copy is written
only to `howto-out/`.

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

   For a `zoomed` highlight, pass the magnified box and the take's size instead:
   `highlightGeometry(zoomedBox(box, callouts, zoom), padding, callouts.take)`.

   `pnpm --filter=@escapesuite/e2e run test:scripts` fails until they match, and its message gives
   the expected values.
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

Then run again.

**If a docs page shows the video**, every remake makes a new file, so these change together, all from
the same run:

- `bytes` in `docs/user/videos.json`: `byteLength` in `<id>.manifest.json`;
- `poster.jpg` and `captions.vtt`: copy both from `howto-out/<id>/` to
  `apps/plan/public/docs-media/<id>/`;
- `transcript`, if the captions or the steps changed (`howto.test.mjs` fails while it misses a word of a
  caption or a label);
- `src`: a published file never changes, so the new one goes on a new release tag (`docs-videos-v2`,
  and so on), published before the change is merged (**Publishing the videos**, below);
- the accessibility report: watch the new video, read the hub's media rows in
  `docs/accessibility/hub.openacr.yaml` again (1.2.x, 1.4.2, 2.2.2, 2.3.1, 503.4.1, 503.4.2), set each one's `Read:` date,
  name the video and its release in that file's `notes`, then `node scripts/accessibility-conformance.mjs --write`. `pnpm test:scripts`
  fails until the names match `videos.json`;
- the page's date: `pnpm sitemap:stamp`.

Captions are text clips on the Captions track (`kind: "captions"`). The artist test
runs Check captions on them, so keep each one readable: at most 20 characters a second and 42 a
line, two lines, and on screen for at least 5/6 s.

## Adding a video

1. Copy `apps/e2e/howto/artist-add-text/` and `artist-add-text.howto.ts` under the new id.
2. In `callouts.json`, set `id`, `demoPath`, the `steps`, the `anchors` (role and accessible name, as
   `getByRole` finds them, or a CSS `selector`; see below), the `poster` and, if a step opens another page, `leaves`. A page change
   uses the app's own link or button: the browser's Back button is not in a recording of a tab. Bring
   the next page's caption up a little after the step, once the page shows.
3. Write the project at the planned times, with every clip other than the take in `items`.
4. Run the tests above, then the video.

**A control with no role** (a drop zone, a clip, a trim handle) is given by a CSS `selector` in place of
`role` and `name`. Either way it must match exactly one element, or the run stops. Class names from CSS
modules are hashed, so match a part of one, and check what else holds that part: `[class*="dropZone"]`
also matches the zone's icon and text, and a clip has two trim handles. Prefer an attribute the app
means to keep, such as an `aria-label`.

**Something made first.** A video's optional `before` runs once its output folder is empty and before
the demo opens. It must close every tab it opens, so that one tab holds the capture title.
`recordClip(context, outDir, clip)` does all this for a clip: a page of the suite, a file name and a
length. The main take is the one the library did not hold as its **Stop recording** was pressed, so an earlier
take is never picked up. What must be in place before the recording, such as
a clip already on the timeline, belongs in `ready`: same tab, no reload, so ESCAPEARTIST does not ask
about resuming a session.

**Length.** The 8 MiB limit bounds a video's length: at 1920x1080 the kit takes about 27 s and refused
29.5 s, naming the size it would need.

**No flicker.** Look at the frames while something is dragged. A clip changes colour under the pointer,
and a pointer level with the clip's moving end crosses it again and again; `artist-edit-a-video` drags
from just below the clip instead.

**Timeout.** `playwright.howto.config.ts` gives each video 5 minutes. Measured on a 4-core Linux
container: 0.5 min for `artist-add-text`, 1.7 min for `artist-edit-a-video`, 1.1 min for
`artist-export-a-video`, 1.4 min for `craft-record-your-screen` and 1 to 1.2 min for
`plan-open-the-tools`. Raise it only from a measured run.

**Showing ESCAPECRAFT itself** needs a second ESCAPECRAFT tab as the demo, because ESCAPECRAFT leaves its own
tab out of the tabs it offers to share, and a third tab for the demo to record (**Never a mocked recording**,
above). The names of a recording's buttons hold its date and time, so find them by their `title`. What
the demo says about the recording machine, such as a missing camera, is real: say so in the transcript, in the
app's own words.

## On a docs page (ESCSUITE-641)

A `/docs` page can show one how-to video above its written steps. `docs/user/videos.json` declares
them, and a page it does not name is byte for byte what it was without the feature. An entry goes
live only after the owner has published the release that holds its file. A page with a video also
lists `../../docs/user/videos.json` in its `sources` in `apps/plan/src/lib/sitemap-lastmod.json`.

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
  `apps/plan/src/lib/userDocs.test.ts` (each declared video is on its own page, and every other page renders as without a manifest),
  `apps/plan/src/lib/offlineDocs.test.ts`, `scripts/hosted-csp-video.test.mjs`, and
  `apps/e2e/tests/production/docs-video.spec.ts`, which builds one page from the fixture manifest
  in `apps/e2e/fixtures/docs-video/` (never the real one), stands in for GitHub through a local
  proxy, and checks the policy, that nothing loads before play, that the redirect plays, that a
  redirect anywhere else is refused, and axe in both themes. It then checks each video the site
  declares on its own page: the poster and captions are served, the transcript opens from the
  keyboard, nothing is asked of another host before play, and axe in both themes. On the intranet
  build, which the Nightly tests, those pages show the transcript alone, and it checks that instead
  (ESCSUITE-728).

**Publishing the videos (the owner's step).** Upload each WebM with the content type
`video/webm` (an asset uploaded as `application/octet-stream` is served as that, and a browser
may refuse to play it). First publish a
throwaway pre-release, `docs-videos-v0`, with `--latest=false`, and check one asset plays from its
download address in a browser; then publish `docs-videos-v1` the same way (`--latest=false`, so
`/releases/latest` stays the umbrella release with the offline builds). Only then add the entries
to `docs/user/videos.json`, with the posters and captions, in a PR. A new set of videos goes on a
new tag (`docs-videos-v2`, and so on), so a page never points at a file that changed under it.
