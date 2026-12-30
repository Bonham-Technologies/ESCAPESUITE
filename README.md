# ESCAPE Suite

[![CI](https://github.com/Bonham-Technologies/ESCAPESUITE/actions/workflows/ci.yml/badge.svg)](https://github.com/Bonham-Technologies/ESCAPESUITE/actions/workflows/ci.yml)
[![Nightly](https://github.com/Bonham-Technologies/ESCAPESUITE/actions/workflows/nightly.yml/badge.svg)](https://github.com/Bonham-Technologies/ESCAPESUITE/actions/workflows/nightly.yml)
[![License](https://img.shields.io/github/license/Bonham-Technologies/ESCAPESUITE)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/Bonham-Technologies/ESCAPESUITE)](https://github.com/Bonham-Technologies/ESCAPESUITE/releases/latest)
[![Sponsor](https://img.shields.io/badge/sponsor-Bonham%20Technologies-f59e0b?logo=githubsponsors)](https://github.com/sponsors/Bonham-Technologies)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Bonham-Technologies/ESCAPESUITE/badge)](https://scorecard.dev/viewer/?uri=github.com/Bonham-Technologies/ESCAPESUITE)

Free, open-source (Apache-2.0), privacy-first media creation tools that run entirely in the browser. Nothing you record or edit ever leaves your machine.

![ESCAPE Suite demo](docs/media/demo.gif)

*Record in ESCAPECRAFT, hand it to ESCAPEARTIST in one click, add a text overlay, export — every frame processed locally.*

## Use it now

Hosted free at [escapesuite.tech](https://escapesuite.tech) — no account, no sign-up.

Each hosted app works offline after the first visit: open it once while online (in a browser with service workers), and it then opens, records, edits and exports with no connection, until the browser discards the saved copy (for example, Safari after about seven days without a visit). Your media is never part of that saved copy; it stays in your browser's storage as before.

| App | Description | Try it |
|-----|-------------|--------|
| **ESCAPEPLAN** | Landing page & hub | [escapesuite.tech](https://escapesuite.tech) |
| **ESCAPECRAFT** | Screen & webcam recorder | [escapesuite.tech/craft](https://escapesuite.tech/craft) |
| **ESCAPEARTIST** | Video editor with timeline & effects | [escapesuite.tech/artist](https://escapesuite.tech/artist) |

Or download the offline build from [Releases](https://github.com/Bonham-Technologies/ESCAPESUITE/releases/latest) — a single HTML file that runs air-gapped, no internet required. Putting it on a disconnected network? [Air-gapped deployment](docs/user/offline.md) covers which build to use, checking it, what works per browser, and which features need a download before you disconnect.

Your recordings and edits never leave your machine. The hosted site talks only to its own address, apart from a how-to video in its docs, which loads from the project's GitHub releases only when you press play. Its own address serves its pages and receives its page-view and event records; the offline file makes no network requests. What it can't do yet: [Known limitations](https://escapesuite.tech/limitations). What each record holds: [hosted analytics](https://escapesuite.tech/limitations#hosted-analytics). How to check all of this yourself: [Check it yourself](https://escapesuite.tech/limitations#check-it-yourself).

Check a download before you use it: every `v<version>` release lists each file's SHA-256 in `SHA256SUMS.txt` and carries a GitHub build-provenance attestation for it, also attached to newer releases as an `ESCAPESUITE-v<version>.intoto.jsonl` bundle (which the sums do not list), and each build ships with an SPDX SBOM (`.spdx.json`) listing the dependencies inside it. [Verify your download](docs/VERIFY.md) gives the steps for Linux, macOS and Windows. The `-latest.html` files are replaced with every release, so check one against the `SHA256SUMS.txt` from the same release.

## Features

### ESCAPECRAFT - Recorder

<img src="docs/media/escapecraft.png" alt="ESCAPECRAFT mid-recording: live preview, running timer, and microphone level meter" width="820">

- Screen, window, or tab capture
- Webcam recording with Picture-in-Picture overlay
- Microphone and system audio capture
- Adjustable PiP position, size, and shape (circle/square)
- Send recordings directly to ESCAPEARTIST
- Float controls: a small always-on-top window with the timer, level meters and record/pause/stop buttons (desktop Chrome, Edge and other Chromium browsers; see [keyboard shortcuts](apps/craft/docs/reference/keyboard-shortcuts.md))

### ESCAPEARTIST - Editor

<img src="docs/media/escapeartist.png" alt="ESCAPEARTIST with a recorded clip and a text overlay on the timeline" width="820">

- Multi-track timeline with drag-and-drop
- Text and shape overlays with animations
- Keyframe animation system with 10 easing curves
- 11 transition types between clips
- Redact: a solid, opaque box that hides what is under it in every export. Blur softens a region for focus, but blurred text can be recovered, so it is [not redaction](https://escapesuite.tech/limitations#blur-is-not-redaction); a saved project still holds the original video
- [Remove silences](apps/artist/docs/reference/remove-silences.md): find the pauses in a recording and cut them in one undoable step
- [Captions](apps/artist/docs/reference/captions.md): import SRT/VTT files, or [transcribe on-device](apps/artist/docs/reference/on-device-transcription.md) with the browser's own speech recognition (desktop Chrome 139 or later) or with a [speech model folder that you bring](docs/user/offline.md#transcribe-with-your-own-speech-model-folder) (Chrome, Edge, Firefox and Safari on a computer); no audio leaves the device
- Export to WebM (VP9) or MP4 (H.264)

### ESCAPEPLAN - Landing page & hub
- Landing page with links to ESCAPECRAFT and ESCAPEARTIST
- Privacy and terms pages, and a [known limitations](https://escapesuite.tech/limitations) page
- No accounts, no sign-in, no tracking of personal data

## Quick start (development)

```bash
# Clone the repository
git clone https://github.com/Bonham-Technologies/ESCAPESUITE.git
cd ESCAPESUITE

# Install dependencies
pnpm install

# Start all apps in development
pnpm dev
```

| App | Dev URL |
|-----|---------|
| ESCAPEPLAN | http://localhost:5173 |
| ESCAPECRAFT | http://localhost:5174 |
| ESCAPEARTIST | http://localhost:5175 |

Or start individual apps: `pnpm dev:plan`, `pnpm dev:craft`, `pnpm dev:artist`.

```bash
# Production builds
pnpm build               # Build all apps (Turbo cached)
pnpm build:standalone    # Offline single-file builds (ESCAPECRAFT + ESCAPEARTIST)
```

No environment variables are required to build or run anything in this repo.

## Self-hosting

```bash
pnpm build:deploy        # Combined build for deployment, outputs to /dist
pnpm build:intranet      # The same without analytics, plus nginx/Caddy/Apache configs in /dist-server
```

`pnpm build:deploy` produces a static `dist/` directory (ESCAPEPLAN at the root, ESCAPECRAFT at `/craft/`, ESCAPEARTIST at `/artist/`) that you can deploy to any static host — Vercel, Netlify, GitHub Pages, S3, or a plain web server.

The offline build (`pnpm build:standalone`) needs no host at all — it's a single self-contained HTML file per app that you can open directly from disk (`file://`) or hand to someone else. Opened from disk in Chrome, Edge or another Chromium-based browser, every local HTML file in a browser profile shares one origin (Firefox and Safari are not tested, so assume the same there), so open only files you trust in the profile that holds your offline recordings (see [the shared `file://` origin](docs/user/offline.md#the-shared-file-origin)).

For your own web server, `pnpm build:intranet` writes the same `dist/` with no analytics code, and in `dist-server/` a configuration for nginx, Caddy or Apache that sends the hosted site's security headers; `pnpm verify-headers https://<your host>/ --dist dist` checks the running server ([the combined build on an internal static host](docs/user/offline.md#the-combined-build-on-an-internal-static-host)).

What each privacy claim rests on, what checks it, and what it does not defend against (including that a host other than Vercel sends none of the hosted site's security headers unless you configure them) is in the [threat model](docs/THREAT-MODEL.md).

## Render on a server (headless kit)

Need to render ESCAPEARTIST projects outside a browser — on a server, in a batch job, on a GPU box? `@escapesuite/headless-artist` is a one-shot CLI that drives the same render engine in headless Chromium, no UI involved.

```bash
# Download the tarball from Releases: https://github.com/Bonham-Technologies/ESCAPESUITE/releases
npm install ./escapesuite-headless-artist-<version>.tgz
npx playwright install --with-deps chromium
cp -r node_modules/@escapesuite/headless-artist/examples .
node_modules/.bin/headless-artist render --job examples/job-manifest-volume.json
```

See [`services/headless-artist/README.md`](services/headless-artist/README.md) for the full job spec, input formats, and output sinks.

## Browser support

Recording works in all modern browsers (Chrome, Edge, Firefox, Safari). Exporting video (WebM/MP4) requires the WebCodecs API, which Chrome, Edge, Firefox ESR 153.9+ and Safari 26.6+ all provide (measured 2026-10-02 in Firefox 155, and 2026-12-30 in 153.9 ESR, the Extended Support Release, as Mozilla ships it for Linux). Which codecs a browser can *encode* still varies: Firefox has no AAC encoder, so an MP4 exported there has no sound and the export dialog says so before and after; Firefox on Linux also needs an H.264 encoder on the system to offer MP4 at all; WebM (VP9/VP8 + Opus) exports with sound everywhere. GIF export needs no WebCodecs at all. MP4 exports keep running at full speed in a background tab in Chrome, Edge and Firefox; Safari decodes in the page.

How far each app meets WCAG and Section 508, and where it falls short: the self-assessed [accessibility conformance report](docs/ACCESSIBILITY-CONFORMANCE.md).

## Testing

```bash
pnpm test                # Unit tests for all apps
pnpm test:e2e             # Playwright E2E tests (Chromium)
```

## How we know it works

Every change must pass CI before it merges. A [nightly run](.github/workflows/nightly.yml) adds what is too slow for every change: the end-to-end suite in Chromium, Firefox and WebKit (some specs are Chromium-only), and longer randomised runs.

- **It talks only to its own address, apart from how-to videos.** [`network-silence.spec.ts`](apps/e2e/tests/production/network-silence.spec.ts) records, edits and exports in the hosted build and fails on any request to another host but one, the host of Vercel's analytics debug script, which the site's own Content-Security-Policy refuses, so nothing loads from it. The site's own address serves its pages and receives its page-view and event records (under `/_vercel/insights/`). A how-to video on a docs page is the one other address: it loads from the project's GitHub releases only when you press play, and the hosted Content-Security-Policy allows those release addresses for video alone, only in a build whose docs carry one.
- **Whole tasks work end to end.** The [journey specs](apps/e2e/tests/journeys/) walk whole tasks in Chromium: record in ESCAPECRAFT, edit the take in ESCAPEARTIST and export it; or cut a pause out of a recording, save, reopen and export.
- **The code is tested.** Every app and library package must keep at least 99% line coverage and 93% branch coverage, or CI fails; the [coverage policy](docs/reference/coverage-policy.md) has each package's floors.
- **Edits and bad files don't break it.** [Property tests](apps/artist/src/store/__tests__/timelineInvariants.property.test.ts) check the timeline's rules hold after random sequences of edits, and seeded [fuzz tests](apps/artist/src/test/fuzz.ts) feed broken project files, captions and render jobs to the parsers that read them, which must accept each one or refuse it by name.

What it can't do yet, and how to check the network claims yourself: [Known limitations](https://escapesuite.tech/limitations).

Who decides what ships, what the AI agents that write most of the code do, and which gates every change passes: [How this is built](docs/HOW-IT-IS-BUILT.md).

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and PR guidelines.

## Sponsoring

ESCAPE Suite is free and will stay free. If it's doing real work for you or your team,
[sponsoring Bonham Technologies](https://github.com/sponsors/Bonham-Technologies) keeps it
maintained. Maintainer tier
and up get a logo here and on [escapesuite.tech](https://escapesuite.tech), and the upper tiers include
hours with the maintainer each month.

<!-- sponsors:start -->
<!-- Maintainer-tier sponsors and above are listed here. -->
<!-- sponsors:end -->

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Releases published before the change remain available under the MIT License they shipped with.

Contributions are accepted under the same licence with a DCO sign-off; see [CONTRIBUTING.md](CONTRIBUTING.md#developer-certificate-of-origin).

---

**ESCAPE Suite** - Professional media creation in your browser.
