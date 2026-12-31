<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Testing

- **Unit tests**: Vitest with Testing Library, fake-indexeddb for storage mocking
- **Which build a report came from** (ESCSUITE-369): CRAFT shows its version at the foot of Recording Tips (the Help button); ARTIST shows it at the foot of the keyboard shortcuts sheet (press `?`). The offline single-file builds add "· offline file". `tests/integration/app-version.spec.ts` and the standalone specs check the line.
- **The network readout** (ESCSUITE-529) sits just above that version line in both sheets. `apps/e2e/utils/networkReadout.ts` opens it (ARTIST through the toolbar's Shortcuts button: `?` is ignored while a text field has focus) and reads its count. Adding it put a `<summary>` and two links at the end of both sheets' Tab order. See `shared-infrastructure.md`.
- **The full-guide link** (ESCSUITE-586) is each sheet's one other link: CRAFT's Recording Tips end their tips with "Full guide: Recording with ESCAPECRAFT" (`/docs/recording`), ARTIST's sheet has "Full guide: Editing with ESCAPEARTIST" (`/docs/editing`) just above the readout. Both come before the readout, so "Check for yourself" stays the last stop in the Tab order. `docsUrl()` (`packages/shared/src/config`) names `https://escapesuite.tech` in the offline file, as `limitationsUrl()` does, so each offline file links to another site in exactly three places: the readout’s two links and this one. `tests/regressions/ESCSUITE-586.spec.ts` pins both links.
- **E2E tests**: Playwright with Chromium; CI runs the whole suite on every PR and push
- **On-device speech in Chromium** (ESCSUITE-404): Playwright's Chromium headless shell kills the page's renderer ("Target crashed") when a page calls `SpeechRecognition.available()`. ESCAPEARTIST never calls it on load and hides "Transcribe to captions" in a bare Chromium embedder (a `Chromium` brand and no vendor brand, which the headless shell is), so no launch flag is needed. A test that wants the feature in Chromium stubs `SpeechRecognition` and presents a Google Chrome brand in `navigator.userAgentData`, as `tests/regressions/ESCSUITE-404.spec.ts` does; never stub the brand alone. See `apps/artist/docs/reference/on-device-transcription.md`.
- **Document Picture-in-Picture** (ESCSUITE-400, CRAFT's "Float controls"): headless Chromium implements `documentPictureInPicture.requestWindow()` on a secure origin (`http://localhost`, `file://`), and the window it opens is a Playwright page of its own (the context's `page` event), so `tests/escapecraft/float-controls.spec.ts` and the standalone cases drive the real window with no shim (`apps/e2e/utils/floatControls.ts`). Headless does not size the window, so the 360x160 ceiling is checked as the options the app passed plus a `setViewportSize(360, 160)` fit check. Playwright's Firefox exposes the API too and runs the same tests, but its driver cannot tear down a context still holding the window and its `page.close()` on it never settles, so the spec closes the window from inside it (`closeFloatingControls`) in the test and in `afterEach`; WebKit has no API and pins the button's absence in the nightly.
- **Speech model folder** (ESCSUITE-607): the specs that transcribe with a real Whisper model are tagged `@speech-model` (or live in `apps/e2e/tests/speech-model/`) and run only under `apps/e2e/playwright.speech-model.config.ts`, in CI's `speech-model` job, against a model folder assembled and SHA-256-checked by `apps/e2e/scripts/speech-model-fixture.mjs`. Unit tests never load a real model: `apps/artist/src/test/toyWhisper.ts` stands in for the runtime, and the mel features are checked against a golden computed from the published filters. How to run them: `apps/e2e/README.md`, **Speech Model Tests**.
- **Captions model bake-off** (ESCSUITE-615): `scripts/bakeoff/captions/` scores on-device speech models on a committed 30-clip set; results and how to run it are on [`docs/model-bakeoff.md`](../model-bakeoff.md). CI runs only `scripts/bakeoff-captions.test.mjs` (scorer, clips, manifest, ledger rows, and the runner end to end with a stub adapter): no model is downloaded or run there.
- **Journey tests** (`apps/e2e/tests/journeys/`, also in the normal `e2e` job): `01-record-edit-export` covers record → edit → export across ESCAPECRAFT and ESCAPEARTIST; `02-cut-pauses` (ESCSUITE-351) cuts the pause out of the A/V fixture through the UI (razor, Delete, drag to close the gap), saves, reopens in a fresh context, exports WebM and decodes the export's audio: its length must be the original minus the cut (±1 frame), with no silence over 100 ms and tone on both sides of the join. It runs on the WebM fixture and on its MP4 twin. The timeline, save/reopen, export and audio-analysis helpers it uses live in `apps/e2e/utils/timeline.ts`.
- **No local file pickers in e2e Chromium** (ESCSUITE-470): headless Chromium answers
  `showSaveFilePicker` with an immediate `AbortError`, which ESCAPEARTIST reads as a cancelled
  export or save. Every e2e config launches Chromium with
  `--disable-blink-features=FileSystemAccessLocal` (`apps/e2e/utils/filePickers.ts`), so specs that
  wait for a download keep getting one; `tests/regressions/ESCSUITE-470.spec.ts` stubs the pickers
  with origin-private file system handles to test the picked-file path. With a picker, ARTIST's
  export buttons read "Export WebM…" rather than "Download WebM" (ESCSUITE-498), so specs select
  them with `exportButtonName('webm' | 'mp4' | 'gif')` from `apps/e2e/utils/artist.ts`, which
  matches either wording.
- **E2E retries** (ESCSUITE-352): CI retries a failing test twice, except in the `chromium-strict`
  project, which runs `tests/journeys/**/*.spec.ts`, the ARTIST soaks
  (`tests/escapeartist/*soak.spec.ts`: `soak` and `import-soak`) and
  `tests/regressions/**/*.spec.ts` once with `retries: 0`, keeping the trace and video of a
  failure (the `chromium` project ignores those paths, so each spec runs exactly once). Those specs exist to catch intermittent failures, so a
  pass-on-retry there must fail CI rather than hide. Anything that passes only on retry elsewhere
  is listed in the job summary, as a `::warning` annotation and in the `e2e-flaky` artifact
  (`apps/e2e/scripts/report-flaky.mjs`; details in `ci-cd-pipeline.md`). CI splits the suite over
  four `--shard` jobs, one worker each (ESCSUITE-541), so a spec must not rely on another spec file
  having run first: `CI=true pnpm --filter=@escapesuite/e2e exec playwright test --shard=2/4` runs
  one shard locally. Running one of those
  specs locally with `--project=chromium` finds nothing: use `--project=chromium-strict`, or no
  `--project`. A new regression spec goes under `tests/regressions/` and is strict automatically.
- **Nightly-only specs** (`@nightly`): a spec too long for the per-PR `e2e` job carries
  Playwright's `{ tag: '@nightly' }` and skips itself unless `E2E_NIGHTLY=1`, so the plain
  `playwright test` CI runs never starts it. The nightly workflow (ESCSUITE-353, not built yet)
  runs them with `E2E_NIGHTLY=1 pnpm --filter=@escapesuite/e2e exec playwright test --grep @nightly
  --project=chromium-strict`. Today: `tests/regressions/ESCSUITE-368.spec.ts`, two 120 s CRAFT
  takes (WebCodecs under CPU ×4, composited PiP through MediaRecorder) and an ESCAPEARTIST export
  of the PiP take, each file's A/V offset read in the browser by `apps/e2e/utils/avSync.ts`
  (`decodeAudioData` beeps against the Mediabunny-decoded frame timecodes of
  `mockSyntheticMedia(..., { markers: true })`); first-to-last beep must move under 50 ms.
- **Production-layout tests**: `apps/e2e/tests/production/` runs against the combined
  `dist/` from `pnpm build:deploy`, served on ONE port by `apps/e2e/scripts/serve-dist.mjs`
  (which mirrors `vercel.json`'s rewrites, and — since ESCSUITE-121 part 2 — reads and sends
  `vercel.json`'s `headers` block too, so the suite runs under the real hosted
  `X-Frame-Options` and the rest rather than none at all; since ESCSUITE-543 it also sends the
  Content-Security-Policy the deploy build computes, from the pages it serves, with
  `scripts/hosted-csp.mjs`; `tests/production/csp-media.spec.ts`
  is the regression test, proving a `blob:` video source survives that CSP in both apps, and
  `tests/production/hosted-csp.spec.ts` that every page loads with no CSP violation and no
  `'unsafe-inline'`; `tests/production/connection-allowlist.spec.ts` that CRAFT and ARTIST are
  served `Connection-Allowlist: (response-origin)` and, in Chromium, can reach no other origin by
  `fetch`, WebSocket, `sendBeacon`, a `blob:` worker, WebRTC or a link, while every in-app link
  still opens, ESCSUITE-512).
  ESCSUITE-641: `tests/production/docs-video.spec.ts` serves a copy of `dist/` with one docs page
  given a video from `apps/e2e/fixtures/docs-video/` (through `serve-dist.mjs`'s `createServer`,
  so the policy follows that page) and stands in for GitHub with a local proxy and HTTPS server,
  because `page.route` cannot answer the request a fulfilled redirect leads to.
  ESCSUITE-240: `vercel.json` gives the hub's content-hashed `/assets/*` chunks
  `Cache-Control: public, max-age=31536000, immutable` (the server keeps a Cache-Control the
  `headers` block sets instead of forcing `no-store`; the craft/artist single files and the
  artist worker chunk live outside `/assets/` and keep Vercel's default), the catch-all excludes
  `favicon\.ico` so that path is never the hub page (a real 404 until ESCSUITE-613; since then the
  hub ships the mark's `favicon.ico`, answered as `image/x-icon`), and the sitemap lists `/craft/` and `/artist/`. Since
  ESCSUITE-196, `serve-dist.mjs`'s rewrite table is *derived* from `vercel.json`'s `rewrites`
  array (walked in order through the same `source`-pattern matcher the `headers` block already
  used), not a hand-coded copy of it — `tests/production/spa-fallback.spec.ts` and
  `serve-dist.test.mjs`'s drift-guard test are the regression coverage, proving a genuine miss
  reaches `dist/404.html` with a real 404 instead of the hub SPA or a plain-text fallback. That
  is the only setup where CRAFT (`/craft/`) and ARTIST (`/artist/`) share `video-editor-db`,
  so the cross-app IndexedDB tests live there: `pnpm build:deploy && pnpm test:e2e:production`.
  ESCSUITE-234: `vercel.json`'s `redirects` precede its `rewrites` (and the filesystem), and
  `serve-dist.mjs` derives them the same way (308 for the bare paths, query string kept). `/craft` and `/artist` redirect
  to the slashed document instead of being rewritten to it, because the single-file bundle resolves
  its worker chunk against the document URL; a deep extensionless path (`/artist/foo/`) redirects to
  the one document too (temporary, 307, so no browser caches it and a future real sub-route stays reachable), since neither app has client-side routes. Paths ending in a file extension
  are excluded so `/artist/decodeWorker-<hash>.js` is still served as itself
  (`tests/production/slashless-redirect.spec.ts`).
  ESCSUITE-402: `tests/production/network-silence.spec.ts` drives the hosted record → edit →
  export path (hub CTA, a synthetic CRAFT take, the same-origin hand-off, a text overlay, WebM
  and, where H.264 encodes, MP4 export) and fails on any request — or any attempt the CSP blocks —
  to a host other than the origin and `ANALYTICS_ALLOWED_HOSTS` (`apps/e2e/utils/networkSilence.ts`,
  which also aborts every off-origin request so the run sends nothing out). Its negative cases
  inject a `fetch` to another host and prove the check throws. The standalone suites use the same
  helper with an empty allow-list. The hub's `/limitations` page links to this spec.
  ESCSUITE-467: the offline builds carry a Content-Security-Policy `<meta>` that admits no network
  source (`scripts/offline-csp.mjs`, unit-tested by `scripts/offline-csp.test.mjs`). Every
  standalone spec imports `test` from `tests/standalone/cspGuard.ts`, whose auto fixture fails a
  test the policy refused anything in (`apps/e2e/utils/cspViolations.ts`: the
  `securitypolicyviolation` event plus Chromium's console line). A refused AudioWorklet module
  raises neither, so CRAFT's worklet cases check the app's own "Recording audio through" line.
  `offline-csp.spec.ts` injects a `fetch`, a WebSocket and a remote `<img>` (served and from
  `file://`) and expects each refused; `dist-single-file.spec.ts` checks the built tag;
  `artist-export.spec.ts` and `artist-transcribe.spec.ts` run edit, WebM/MP4/GIF export, the
  decode worker and transcription (stubbed recogniser) under the policy. A source the app newly
  needs goes in `OFFLINE_CSP_EXTRA`, never as a network scheme or host (ESCSUITE-607 added
  ARTIST's `'wasm-unsafe-eval'`, for the speech model runtime; `offline-csp.spec.ts` checks
  WebAssembly compiles in ARTIST only and neither file allows `'unsafe-eval'`).
  ESCSUITE-406: `tests/production/analytics-strip-query.spec.ts` is the one spec that needs the
  network: it fetches Vercel's live Web Analytics script from `va.vercel-scripts.com` (Vercel
  publishes it under no licence, so it is not committed). A network error or HTTP 403, 408, 429
  or 5xx skips its cases with the reason and a CI warning, so a Vercel outage or a 403 to a CI
  runner cannot turn an unrelated PR red; any other non-2xx answer (a 404, say) and a fetched
  script without `beforeSend` still fail (ESCSUITE-626).
  ESCSUITE-469: `tests/production/offline.spec.ts` covers the hosted apps' service workers
  (offline reload of each app, a CRAFT take and an ARTIST WebM import and export while offline,
  analytics never answered or cached by a worker, installability, a second build id replacing the
  first cache, the kill switch). It serves its own copy of `dist/` on a free port for the update
  and kill-switch cases; details in `vercel-deployment.md`, "Offline after the first visit".
- **STIG tests** (ESCSUITE-654): `apps/e2e/tests/stig/` runs record, hand-off, edit, export and
  reopen in a browser set up to the DISA Chrome STIG, on the offline files (`file://`) and the
  combined build over HTTPS (`scripts/serve-dist.mjs --https`, a throwaway certificate). It runs
  twice with the same tests: `STIG_RUN=control`, then `STIG_RUN=policy` after
  `sudo node scripts/stig-policy.mjs install` (`playwright.stig.config.ts` has the commands). Only
  the Nightly's `stig` and `stig-windows` jobs run it. `fixtures/stig/chrome-stig-policy.json` lists all 46 findings, each
  `measured` (names its test), `applied`, `automation-overrides` or `not-applied` with the reason;
  `scripts/stig-policy.test.mjs` holds the list to that.
  - Chrome for Testing on Linux reads managed policy from
    `/etc/opt/chrome_for_testing/policies/managed`, machine-wide: every run on that machine obeys
    it until `remove`. The headless shell reads none, so the specs launch the full browser.
  - Each test uses a profile folder on disk (`launchPersistentContext`): Playwright's usual
    contexts are private windows, which keep nothing with or without the STIG.
  - `DeveloperToolsAvailability: 2` (V-221599) stops Playwright from starting the browser, so it
    is `not-applied`. Playwright takes over downloads, so V-221587 and V-221588 have no effect.
  - **Windows** (ESCSUITE-729): `STIG_BROWSER=chrome` or `msedge` runs the installed browser instead
    of Playwright's, and only `persistence.spec.ts` and `storage.spec.ts`. There `stig-policy.mjs`
    writes the registry (`HKLM\SOFTWARE\Policies`), for both browsers.
  - **The allowlist run**: `STIG_RUN=allowlist` after `install --allowlist` adds the setting that
    keeps the data of the sites it lists, for the suite's two addresses (`https://localhost:5191`
    and `file:///*`). It is `CookiesAllowedForUrls` in Chrome and `SaveCookiesOnExit` in
    Edge, the one Microsoft's documentation names for this. In one run with Edge 159,
    `CookiesAllowedForUrls` alone did not keep the data; the job does not repeat that check.
  - Measured on 2026-12-25 with Chrome 159.0.8154.59 and Edge 159.0.4402.55 on Windows: the policy
    deletes takes, projects and settings on close, and the allowlist keeps them, on `file://` too.
    `navigator.storage` gives a page the same answers in all three runs (`persisted()` and
    `persist()` false, a quota of 10 GiB), so a page cannot tell from it that its data will go.
    Not tested: a computer joined to a domain, desktop Windows 11, or a browser that no test tool
    drives.
  - **The wiped-storage warning** (ESCSUITE-730): the last test in `storage.spec.ts` opens the apps
    from a second server, `serve-dist.mjs --revalidate` on plain HTTP, because Chromium caches no
    page whose certificate it does not trust. Under the policy the second visit must warn, in the
    control it must not. Installed Chrome and Edge are only reported under the policy.
  - A new STIG release: update the JSON and the ID list in `stig-policy.test.mjs`, run both runs,
    then update `docs/user/offline.md`, "On a STIG-configured browser".
- **CIS tests** (ESCSUITE-737): `apps/e2e/tests/cis/` records in ESCAPECRAFT, and imports, edits and
  exports in ESCAPEARTIST, in a browser with screen, camera and microphone capture turned off, as
  the CIS Chrome benchmark's Level 2 does. Three runs, `CIS_RUN=control`, `policy` and `allowlist`,
  with `scripts/cis-policy.mjs` between them (`playwright.cis.config.ts` has the commands), on the
  STIG tests' two places and with their `openBrowser`. Only the Nightly's `stig` job runs them.
  - They need a display (`xvfb-run`): with no window, `getDisplayMedia` never answers.
  - **Flags that skip the policy.** `--use-fake-ui-for-media-stream` skips all three settings, and
    `--auto-accept-camera-and-microphone-capture` and Playwright's `grantPermissions` skip the camera's
    and the microphone's. A run under the policy that uses one passes and proves nothing, so only the
    control gets the second. `--auto-select-desktop-capture-source` obeys the policy.
  - Measured on 2026-12-31 in Chrome for Testing 159.0.8154.112 on Linux, on `https://` and on `file://`
    alike: under the policy `getDisplayMedia` is refused in under 10 ms with no picker, and the camera
    and the microphone read `denied`. With the address in the three lists all three record, and the two
    devices read `granted` with no question. `file:///*` works in the lists.
- **Firefox ESR** (ESCSUITE-736): `apps/e2e/scripts/firefox-esr.mjs` runs one journey in Mozilla's own
  Extended Support Release, on the combined build and again on the offline files from disk: record
  the screen, webcam and microphone in ESCAPECRAFT, take the recording to ESCAPEARTIST, export WebM,
  GIF and MP4, and play each back. The recording, the hand-over and a WebM with picture and sound are
  required; a build that fails gets a second try, and both are reported. GIF and MP4 are only
  reported: Firefox on Linux takes H.264 from the system, so an MP4 there says as much about the
  computer as about the ESR (with `media.ffmpeg.enabled` off, ESCAPEARTIST says that the browser
  cannot encode H.264). Only the Nightly runs it (`ci-cd-pipeline.md`).
  Locally, on Linux x86_64, with `pnpm build:intranet`, then
  `VITE_BUILD_MODE=standalone pnpm build:standalone`, a display and PulseAudio running:

  ```bash
  cd apps/e2e
  node scripts/firefox-esr.mjs install /tmp/firefox-esr
  xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/firefox-esr.mjs run /tmp/firefox-esr
  ```

  Not covered: the browser's own permission and screen-picker prompts (the check turns them off and
  uses Firefox's stand-in devices), a real screen, camera or microphone, Red Hat's own package of
  the ESR and its codecs, and the ESR on Windows or macOS.
- **Property-based tests**: ESCAPEARTIST's timeline edit logic has a model-based fast-check suite
  (ESCSUITE-349): random edit sequences with invariants checked after every step. What it checks
  and how to add an operation: `apps/artist/docs/reference/testing.md`. PR CI runs 200 sequences on
  a fixed seed; the nightly runs 5,000 on a seed from the run id (`ARTIST_FUZZ_RUNS`,
  `ARTIST_FUZZ_SEED`; ESCSUITE-353).
- **Cross-browser and `@nightly` e2e**: CI's `e2e` job runs Chromium only. `E2E_CROSS_BROWSER=1` adds the
  Firefox and WebKit projects under `CI`, and specs tagged `@nightly` run only when `E2E_NIGHTLY=1`.
  The nightly workflow sets both (ESCSUITE-353, `ci-cd-pipeline.md`). On a pull request, the
  `e2e-cross-browser` job (ESCSUITE-478) also runs every spec the PR adds or changes under
  `apps/e2e/tests/` in `firefox` and `webkit`, and the accessibility suite when the PR bumps
  Playwright; a failure there fails `ci-status`. So a new regression spec must pass in all three
  browsers, or `test.skip(browserName …, reason)` where a browser cannot run it, before it merges.
  `apps/e2e/scripts/changed-specs.mjs` picks the list (`ci-cd-pipeline.md` has the details).
- **axe audits**: run every axe audit through `analyzeWithAxe` (or `runAxeCheck`) in
  `apps/e2e/utils/accessibility.ts`, never `AxeBuilder.analyze()` directly, so a browser
  workaround has one place to live. It held a Firefox 159 workaround (ESCSUITE-453: Playwright
  1.65's Firefox killed the tab when axe and a named locator read the same `aria-labelledby`
  from two JavaScript worlds), removed once Playwright 1.66's Firefox 162 passed the Firefox
  axe suite without it (ESCSUITE-628).
- **Standalone tests**: See [Standalone Test Battery](docs/STANDALONE-TEST-BATTERY.md) for manual testing checklists

Test counts change frequently as coverage grows; run `pnpm test` for the current numbers rather than relying on a count documented here.

## Media-health assertions (ESCSUITE-348)

A visible waveform `<canvas>` with nothing on it, or a preview canvas that stopped repainting,
passes every "is it visible" check. Tests of user-visible media behaviour (waveforms, preview
playback, audio editing, save/load) assert that the media is *alive* instead.

**A/V fixture.** `apps/e2e/fixtures/av/tone-gap.webm` (VP9/Opus) and its H.264/AAC twin
`tone-gap.mp4`: 5 s of 640×360 `testsrc2` at 30 fps (every frame differs) over a 440 Hz tone at
0–2 s, digital silence at 2–3 s and the tone again at 3–5 s. `fixtures/av/make-fixture.sh`
regenerates both. Import them through `AV_FIXTURE_WEBM` / `AV_FIXTURE_MP4`; `AV_FIXTURE_TIMING`
and `AV_FIXTURE_SILENCE` describe the layout; `AV_FIXTURE_SILENCE` is for an untrimmed clip, so a
trimmed clip's window has to be recomputed from its source range. The Chromium Playwright pins
decodes both; the older headless shell (build 1194) preinstalled in some cloud containers has no
H.264/AAC decoder, so there only the WebM can be verified (`tests/media-health/av-fixture.spec.ts`
runs both).

**Frame-barcode fixtures.** `apps/e2e/fixtures/presented-frame/` holds VP8 sources whose every
frame shows its own index as an 8-bit barcode, at 50 fps (`frame-barcode.webm`, every frame start
on a whole millisecond) and 30 fps (`frame-barcode-30fps.webm`, every third start rounded a third
of a millisecond late by the WebM timecode); its README has the ffmpeg command for each.
`apps/e2e/utils/frameBarcode.ts` cuts the imported source into pieces through `LOAD_PROJECT`
(`cutIntoPieces`), exports a WebM at project resolution and reads each exported frame's barcode
back (`readBarcodes`, `wrongFrames`), so a spec can check every exported frame is the source frame
the timeline puts there (`tests/regressions/ESCSUITE-454.spec.ts`, `ESCSUITE-495.spec.ts`).

**Helpers** (`apps/e2e/utils/mediaHealth.ts`):

| Helper | Fails unless |
|---|---|
| `expectWaveformDrawn(canvas, { silence? })` | the waveform canvas has pixels drawn and, given a silent window as fractions of the clip's width, draws under a third as much there as in the tone |
| `expectPreviewAlive(page, { forMs })` | while playing, a media element's `currentTime` and presented-frame count (`requestVideoFrameCallback`) advance, the preview canvas repaints, and an unmuted element decodes audio. The caller starts playback |
| `expectPreviewFrameChangesOnSeek(page, seek)` | the seek puts a different picture on the preview canvas within the timeout |

`expectPreviewAlive` needs `installMediaHealthProbe(pageOrContext)` before the page loads: the
preview's `<video>`s are never attached to the document, so the probe records every media element
`createElement` makes. ARTIST plays preview sound by unmuting the element itself, with no Web Audio
graph, so "the audio is running" is checked on the element: playing, unmuted, volume above zero,
decoded audio bytes growing. Chromium decodes a muted element's audio too, so this proves sound is
playing, not that it is the right clip's. `previewCanvas(page)` and
`waveformCanvas(page, clip?)` locate the canvases.

Each helper is pinned by `tests/media-health/self-test.spec.ts` to fail on the case it guards (a
blank canvas, a paused video, a stalled frame callback, a frozen canvas, muted playback, a seek
that paints nothing) beside a healthy control. Change a helper, keep those passing. "Project Save
and Reload" in `tests/integration/workflows.spec.ts` uses the fixture and the helpers on the
reopened project.

## Resource probe and the ARTIST soak (ESCSUITE-350)

A preview that freezes after a while, and recovers on a reload a few times before it stops
recovering, is an exhausted resource. `apps/e2e/utils/resourceProbe.ts` counts the page's scarce
media resources so a test can assert they stay flat.

**Probe.** `installResourceProbe(pageOrContext)` (before the page loads) wraps `AudioContext`,
`OfflineAudioContext`, `VideoDecoder`, `AudioDecoder`, `Worker`, `URL.createObjectURL` /
`revokeObjectURL`, and media elements made by `document.createElement` or `new Audio()`. It
composes with `installMediaHealthProbe`: each wraps whatever `createElement` is when it runs.
`readLiveCounts(page)` forces a full GC through the DevTools protocol (Chromium only) and returns
`{ live, created, liveSites }`, each live resource with the first app stack frame that made it
(line numbers are of the module Vite served, so read the function name). Live means:

| Kind | Live while |
|---|---|
| audio contexts, decoders | reachable and `state !== 'closed'` |
| `worker` | reachable and not `terminate()`d |
| `objectUrl` | not yet revoked |
| `mediaElement` | reachable, with a non-empty `src` attribute or a `srcObject`, and `networkState` not `NETWORK_EMPTY`. Attachment does not matter: ARTIST's preview `<video>`s are never in the DOM. `src = ''` or `removeAttribute('src')` + `load()` releases one |

`installMediaHealthProbe` holds every media element strongly, so with both installed a dropped but
unreleased element keeps counting; that errs towards reporting a leak. `describeGrowth(baseline,
snapshot, allowed)` names each kind past its allowance with its creation sites.
`tests/media-health/resource-probe.spec.ts` pins the probe: every kind counted live, then gone once
released, and a dropped decoder gone once collected.

**Workers** (ESCSUITE-366). The probe also runs inside every dedicated worker the page starts from
an http(s) URL, so the decode worker's `VideoDecoder` (`workers/decodeWorker.ts`, the app's only
one) and any blob URL a worker makes are counted. The probe's `Worker` wrapper marks the script URL
(`?__resourceProbe=<id>`), and a route of the probe's own fetches the unmarked script and prepends the
probe, so it runs before the worker's first line. (Evaluating it over the DevTools protocol on
attach raced the worker and lost about one run in three: Playwright's own session resumes it.)
`readLiveCounts` collects garbage in each worker too and adds the workers' counts to the page's,
their sites prefixed `worker:`. A terminated worker takes its live resources with it, but each
worker also reports what it makes to the page over a `BroadcastChannel` named by the page's
own id (the marker's value, so another page of the context never counts it), so `created` still
counts a worker that is gone: the decode worker is terminated when an export ends. `resource-probe.spec.ts` pins it with a module worker that makes and closes a decoder and
a blob URL, an unclosed one reported by `describeGrowth`, and a terminated one gone;
`export/decode-worker.spec.ts` checks an MP4 export made decoders in the worker (`created` grew)
and left none open.

**VP9 colour labels** (ESCSUITE-485). `export/vp9-colour-space.spec.ts` reads every VP9 key
frame header of an ARTIST WebM export and a CRAFT WebCodecs take (`utils/webmLayout.ts` for the
frames and the Colour element, `utils/vp9Header.ts`, a parser written from the VP9 spec rather
than imported from `packages/shared`) and checks `color_space` against what the file should
carry and against the Colour element's matrix. Chromium 153's encoder writes `color_space`
itself, so each case also runs with a `VideoEncoder` wrapper clearing it to "unknown", as
Firefox's encoder leaves it: that variant is what fails in Chromium when the app's rewrite
(`vp9ColourSpace.ts`) breaks. Firefox runs it in the Nightly and in `e2e-cross-browser` when the
spec changes.

**Colour through the import's seek-index repair** (ESCSUITE-504).
`regressions/ESCSUITE-504.spec.ts` imports MediaRecorder WebMs of eight drawn colour patches into
ARTIST. Two are committed recordings, Firefox 159's VP8 and Chromium 159's VP9 with its Cues
emptied (`fixtures/mediarecorder-colour`); the third is recorded afresh by the running browser. It
reads the patches with a plain `<video>` and with the preview canvas, before the repair (the
stored row put back to the original bytes, then the session restored) and after it. It fails when
the repair changes a video packet or moves a colour by more than 2/255. The colours against the
drawn RGB are annotations; ARTIST's `seek-index-repair-at-import.md` records them. It skips in
WebKit, which cannot import media under Playwright.

**Blind spots.** Workers started from `blob:` or `data:` URLs (the single-file builds inline theirs
that way), workers started by a worker (Playwright does not route their script requests), shared
and service workers are not probed. In a module worker, a decoder made while its
static imports load is missed (imports evaluate before the prepended probe). Media elements made by
`cloneNode`, `innerHTML` or parsed markup are not tracked. A worker that ends itself with
`self.close()` stays counted live.

**Soak.** `tests/escapeartist/soak.spec.ts` (Chromium) puts the A/V WebM on the timeline twice, on
two tracks at 0 s, so the preview needs the source's own `<video>` and a second-slot one
(ESCSUITE-313). It then runs 25 cycles of {scrub the playhead across the clip, click the ruler at a
seeded random point (`SEED`), play 1 s, pause, Go to start, Undo ×2 and Redo ×2}. The scrub, click
and seek each assert the playhead landed where aimed and no clip moved. The undo/redo takes every
clip off the source, so `usePreviewMedia.ts` revokes its blob URL and empties both elements, and the
redo makes them again: each cycle makes one blob URL and two `<video>`s and releases as many.
After cycle 1 and every 5th cycle it checks `expectPreviewAlive`, then that each live count is at
most its cycle-1 value plus `ALLOWED_GROWTH` (1 per kind; measured growth was 0). Dropping
`video.src = ''` from `releaseExtraVideos` fails it at cycle 5 naming `createPreviewVideoElement`.
A second test reloads 10 times, restores the session from the "Resume Previous Session?" prompt
each time, checks the waveform is drawn and the preview plays, and asserts live counts and every
IndexedDB store's record count stay flat across the reloads. The two run in the normal e2e job,
under 2 minutes together. `SOAK_CYCLES` and `SOAK_RELOADS` raise the counts (the time budgets scale
with them); unset, they are 25 and 10. The nightly (`.github/workflows/nightly.yml`, ESCSUITE-353)
runs 200 and 30; see `ci-cd-pipeline.md`. A failure message lists every count since cycle 1 and where the leaked
resources were made; rerunning replays the same clicks.

**Import soak (ESCSUITE-365).** `tests/escapeartist/import-soak.spec.ts` (Chromium, ~35 s) covers
the way in: 10 cycles of {import the A/V WebM and `fixtures/av/undecodable-opus.webm` as
`audio/webm`, put both on the timeline, Delete both clips, Remove media both files}. The undecodable
file is a sound 2 s WebM whose every Opus packet is invalid (`make-undecodable.mjs` regenerates it),
so its import reads a duration, then the streamed waveform decode errors and the
`decodeAudioData` fallback in `utils/waveform.ts` opens an `AudioContext` that must be closed on the
failure (the ESCSUITE-339 class of leak); each cycle asserts that one was opened. Cycles 5 and 10
also wait for this cycle's autosave (newer than the import), reload with both clips on the timeline
and restore the session before deleting. After cycle 1 and every 2nd cycle every live count must be
at most its cycle-1 value plus 1 (measured: 0 at every check); after a restore cycle it must equal
its cycle-1 value exactly, polled for up to 5 s, since a reload restarts the counts and a
once-per-restore leak would otherwise sit inside the +1. Dropping that `close()` fails it at cycle 4 naming `decodeWholeFileWaveform`.
