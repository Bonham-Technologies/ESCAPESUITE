# Threat model: what "nothing leaves your machine" covers

ESCAPE Suite says that nothing you record or edit leaves your machine. This page says what that
covers, what enforces each part, which test fails if it stops being true, and what it does not
defend against. It describes the code on `main`. It is not a privacy policy; that is the
[Privacy page](https://escapesuite.tech/privacy).

A few terms, once:

- **Origin**: a site's scheme, host and port. The browser keeps each origin's storage apart.
- **CSP** (Content-Security-Policy): a rule, enforced by the browser, on what a page may load and
  where it may send data.
- **Service worker**: a script the browser keeps for a site; here it makes the hosted apps work
  offline after the first visit.
- **Attestation**: a signed statement from GitHub that this repository's workflow built a file.
- **Reproducible build**: building the same source again gives byte-for-byte the same file.

## What we protect

1. **Your media and work**: recordings, imported files, projects, captions and exports. They live
   in the browser's storage (IndexedDB) on your device (`packages/shared/src/storage/`), or in
   files you download.
2. **Your camera, microphone and screen** while they are being captured.
3. **The code you run**: that the app in your browser is the code in this repository.

## Trust boundaries

You have to trust each of these; the controls below narrow what each one can do.

- **Your browser** enforces every control here and holds your storage. It also makes requests of
  its own (updates, safe-browsing checks, sync, speech and translation models) that no page can stop.
- **Browser extensions** that can read pages run alongside the app, outside its CSP.
- **The hosting provider** (Vercel, for escapesuite.tech) serves every hosted file and header,
  sees each request's address and browser details, and receives the analytics records. It also
  serves its analytics script, `/_vercel/insights/script.js`, which is not built from this
  repository; the hosted CSP admits it because it comes from the site's own address.
- **The release pipeline**: GitHub Actions builds and publishes the offline files from this
  repository and the dependency versions `pnpm-lock.yaml` pins.
- **The shared `file://` origin.** Opened from disk in a Chromium-based browser (Chrome, Edge),
  every local HTML file in a browser profile has the same origin, so any other HTML file you open
  from disk in that profile can read what the offline apps store
  (`apps/e2e/tests/standalone/air-gapped.spec.ts` shows it). Firefox and Safari are not tested and
  may keep each file's storage separate; assume it applies unless you have checked
  ([offline.md](user/offline.md#the-shared-file-origin)). The hosted site has its own origin.
- **A page that embeds an app** (the [integration API](reference/integration-api.md)) is sent each
  finished export. escapesuite.tech refuses to be framed by other sites.

## Claims, controls and the checks that hold them

Unless a row says otherwise, the check runs on every pull request and is part of `ci-status`, the
one required check in `.github/workflows/ci.yml`. The end-to-end checks run in Chromium only,
unless a row says otherwise.

| Claim | Enforced by | Held by |
|---|---|---|
| The offline file makes no network request. | A CSP inside the file: `default-src 'none'`, no network scheme or host in any directive, inline scripts allowed by hash (`scripts/offline-csp.mjs`). No analytics code is compiled in (`packages/shared/src/analytics/index.ts`, `packages/shared/src/bootstrap/index.tsx`). | `apps/e2e/tests/standalone/offline-csp.spec.ts` (an injected `fetch`, WebSocket and remote image are each refused); `apps/e2e/tests/standalone/dist-single-file.spec.ts` (the policy text); `apps/e2e/tests/standalone/craft.spec.ts` and `apps/e2e/tests/standalone/artist.spec.ts` (record and export with no request); `apps/e2e/tests/standalone/air-gapped.spec.ts` (the whole product with the network off); `scripts/offline-csp.test.mjs`. |
| The hosted site talks only to its own address, apart from a docs page's how-to video, which loads from the project's GitHub releases only when you press play. | A CSP per page with `connect-src 'self'` and inline scripts by hash, never `'unsafe-inline'` (`scripts/hosted-csp.mjs`, written by `scripts/build-all.mjs`); other headers in `vercel.json`. A how-to video adds the project's GitHub release addresses to `media-src` alone, in the hub's policy only, and only in a build whose docs pages carry one; the video element has `preload="none"`, so nothing is fetched before you press play. | `scripts/security-headers.test.mjs`; `apps/e2e/tests/production/hosted-csp.spec.ts`; `scripts/hosted-csp-video.test.mjs` and `apps/plan/src/lib/docVideos.test.ts` (the video's two sources, only where a page carries one, and the player's attributes); `apps/e2e/tests/production/docs-video.spec.ts` (nothing fetched before play, and a redirect to any other host refused); `apps/e2e/tests/production/network-silence.spec.ts` (record, edit and export, failing on any request to another host but one, the host of Vercel's analytics debug script, which the hosted CSP refuses, so nothing loads from it; page-view and event records go to the site's own `/_vercel/insights/`); after each deploy, `scripts/verify-live-csp.mjs` checks the headers escapesuite.tech actually sends. |
| Analytics records never carry the page address's query or fragment, where an embedding page may put a project or a video address. | `packages/shared/src/analytics/beforeSend.ts`. | `packages/shared/src/analytics/beforeSend.test.ts`; `apps/e2e/tests/production/analytics-strip-query.spec.ts`. |
| Transcription and translation run on the device. | `apps/artist/src/core/transcribe.ts` refuses a speech recogniser that does not keep `processLocally`; there is no cloud fallback. With a speech model folder, the model runs in the app's own worker (`apps/artist/src/workers/speechWorker.ts`), which refuses a file whose SHA-256 is not the documented one (`apps/artist/src/core/speechModel/speechWorkerCore.ts`), and `apps/artist/src/core/speechModel/whisperSession.ts` hands the runtime the runtime file and the model files you picked, so neither is fetched. Translation uses the browser's built-in Translator API (`apps/artist/src/core/translatorLocal.ts`), which has no such setting for the app to check. | `apps/artist/src/core/transcribe.test.ts`; `apps/artist/src/core/translatorLocal.test.ts`; `apps/e2e/tests/standalone/artist-transcribe.spec.ts`. With a speech model folder: `apps/artist/src/core/speechModel/speechWorkerCore.test.ts` (a wrong file is refused) and `apps/artist/src/core/speechModel/whisperSession.test.ts` (the runtime gets the picked files); `apps/e2e/tests/standalone/air-gapped.spec.ts` (captions from the offline file, network off from the start); `apps/e2e/tests/speech-model/cross-browser.spec.ts` (captions in the hosted build in Chromium, Firefox and WebKit, network off once the page has loaded); `apps/e2e/tests/production/network-silence.spec.ts` (no model or runtime file requested). |
| The hosted offline copy holds only the app's own files, never your media. | The service worker precaches the build output and caches nothing else (`scripts/offline.mjs`). | `scripts/offline.test.mjs`; `apps/e2e/tests/production/offline.spec.ts`. |
| The hosted site cannot be framed by another site, and only its own pages may use the camera, microphone or screen capture. | `frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN` and `Permissions-Policy`. | `scripts/security-headers.test.mjs`. |
| The offline file you downloaded is the one this repository built. | `SHA256SUMS.txt` and an attestation for every other release file, the attestation also attached to the release as its `.intoto.jsonl` bundle, and an SBOM (a list of the dependencies inside) for every build (`.github/workflows/standalone-release.yml`); reproducible offline builds. Steps: [VERIFY.md](VERIFY.md). | After each release, `scripts/verify-release-assets.sh` checks every asset, through GitHub's attestation API and against that bundle; after each `v<version>` release the two offline files are also rebuilt from the tag and compared (`scripts/compare-builds.mjs`). `.github/workflows/reproducible-build.yml` builds twice on every change (a separate workflow, not part of `ci-status`). `scripts/release-verification.test.mjs` and `scripts/reproducible-build.test.mjs` pin those workflow steps. |
| Workflows cannot be steered by pull-request text or a moved action tag. | Every outside action pinned to a commit SHA or locked to one in `.github/workflows/actions.lock`; in `.github/workflows/ci.yml` and `.github/workflows/standalone-release.yml`, read-only default permissions and event text passed only through `env`; offline builds published only for a push to `main`. | `scripts/oss-workflow-hardening.test.mjs`. |
| The in-app request count lists the page's own requests. | `packages/shared/src/network/networkWatch.ts`. It is the page's own report; your browser's developer tools are the independent check. | `packages/shared/src/network/networkWatch.test.ts`; `apps/e2e/tests/production/network-readout.spec.ts`; `apps/e2e/tests/standalone/network-readout.spec.ts`. |

**Not on this list, so not claimed:** a copy you host anywhere but Vercel gets none of these
headers or the hosted CSP unless your server sends them: they exist in Vercel's configuration
(`vercel.json`, and the deployment config the build writes for Vercel), and `pnpm build:intranet`
writes the same headers for nginx, Caddy and Apache (`scripts/server-headers.mjs`, pinned to
`vercel.json` by `scripts/server-headers.test.mjs`), which you install yourself and check with
`scripts/verify-headers.mjs` ([offline.md](user/offline.md#the-combined-build-on-an-internal-static-host)). The headless render kit
(`services/headless-artist/`) delivers its output to the destination its operator configures.

## Accepted risks

Outside what the app can defend, with what answers each, if anything does.

- **A malicious browser extension.** One that can read pages can read the app, its storage and
  your media, and make its own requests; no CSP binds it. Use a profile with no extensions.
- **A compromised device.** Malware, or anyone using your operating-system account, can read the
  browser profile; the app does not encrypt what it stores. Use disk encryption and your own account.
- **The hosted site serving different code later.** Each online visit loads the app from the
  network first (`scripts/offline.mjs`), and the CSP arrives from the same server, so whoever
  controls the deployment (us, Vercel, or someone who breaks into either) could ship code that
  sends your data elsewhere, and the policy with it. The offline build answers this: it is a file
  you keep, whose CSP is inside it. Check it once against the release's `SHA256SUMS.txt` and its
  attestation, or rebuild it from source ([VERIFY.md](VERIFY.md)); it then changes only if you
  replace it.
- **The browser's own language-pack downloads.** The first time you transcribe in a language
  with the browser's own recognition, the browser may download its on-device speech model from its
  maker (Chrome from Google), and the same for each translation pair. ESCAPEARTIST asks first and
  sends no audio or captions, but the download is the browser's own request, outside any page
  policy. With no network, those features work only if the model is already installed. With a
  speech model folder, Transcribe to captions needs no browser download: you fetch the files once
  yourself, and ESCAPEARTIST never downloads them.
- **Leaving the page.** A CSP does not stop the tab going to another address. The offline apps'
  only links to another site are in their help sheets: the network readout's two links to the
  hosted Known limitations page, and one link per app to its guide in the hosted docs
  (`/docs/recording` in ESCAPECRAFT, `/docs/editing` in ESCAPEARTIST). That is how they are built,
  not something the policy enforces.
  Code running inside the page could use a navigation to carry data out.
- **A compromised dependency or build.** A reproducible build proves a file matches the public
  source and lockfile, not that the source is harmless. Pinned versions, the SBOMs, review and the
  CSPs above narrow this; they do not remove it.
- **WebRTC.** No CSP directive covers peer-to-peer connections. No app source uses WebRTC, but no
  test checks that.
- **Other browsers.** CI checks both CSPs only in Chromium. Firefox and Safari enforce them too,
  but CI does not prove it there.

Found a way around any control on this page? Report it privately: [SECURITY.md](../SECURITY.md).
