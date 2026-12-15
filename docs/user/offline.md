# Air-gapped deployment

How to run ESCAPECRAFT and ESCAPEARTIST on a machine or network with no internet connection,
and what stops working there. Each claim names the spec or source file it comes from, as the
[Known limitations](https://escapesuite.tech/limitations) page does.

**Short version.** Use the offline single-file builds, check them before you carry them across
([Verify your download](../VERIFY.md)), and open them from disk. Recording, handing a take to the
editor, editing and exporting all work with the network off. Transcribe to captions works with
the network off in any browser once you bring a speech model folder
([below](#transcribe-with-your-own-speech-model-folder)). Without one, Transcribe to captions and
Translate captions use a model that the browser downloads, so they work only if that model was
installed in the same browser profile before the machine went offline. No documented way to
install those browser models without a network was found.

## Choose a build

### The offline single-file builds (recommended)

`ESCAPECRAFT-<version>.html` and `ESCAPEARTIST-<version>.html` from
[GitHub Releases](https://github.com/Bonham-Technologies/ESCAPESUITE/releases), or
`pnpm build:standalone` from a clone (it writes `apps/craft/dist/index.html` and
`apps/artist/dist/index.html`). Each is one HTML file with everything inside it, and you open it
from disk (`file://`) with no server at all.

- **One file, nothing beside it.** Each `dist/` holds exactly `index.html`; the video decode
  worker is inlined (`apps/e2e/tests/standalone/dist-single-file.spec.ts`).
- **It cannot reach the network.** Each file carries a Content-Security-Policy that admits no
  network scheme or host, so an injected `fetch`, WebSocket or remote image is refused before
  any request is made (`scripts/offline-csp.mjs`, `apps/e2e/tests/standalone/offline-csp.spec.ts`).
  What that policy does not cover (the browser's own traffic, extensions, links you click) is in
  [VERIFY.md, "What the policy does not block"](../VERIFY.md#5-how-the-offline-file-is-locked-down).
- **No analytics code.** The standalone bundle ships no analytics runtime at all
  (`docs/reference/vercel-analytics.md`; held by `apps/e2e/tests/standalone/craft.spec.ts`,
  "makes no requests off the local origin").
- **No service worker, no manifest.** Neither file registers one or links one, so it never asks
  for a file that is not there (`apps/e2e/tests/standalone/dist-single-file.spec.ts`).
- **Opened from disk is a secure context.** Recording needs a secure context (HTTPS, `localhost`
  or `file:`); ESCAPECRAFT refuses to record outside one and says "Recording requires a secure
  connection (HTTPS)" (`apps/craft/src/core/permissions.ts`). The file-based specs record from
  `file://` (`apps/e2e/tests/standalone/craft.spec.ts`, `air-gapped.spec.ts`). If you put the
  files on an intranet web server instead, serve them over HTTPS.

### The combined build on an internal static host

`pnpm build:deploy` writes `dist/`: ESCAPEPLAN at `/`, ESCAPECRAFT at `/craft/` and ESCAPEARTIST
at `/artist/`, for any static host ([README, Self-hosting](../../README.md#self-hosting)). Use it when
you want one internal address for everyone and CRAFT's "Open in Editor" button to work. Know
what differs from the offline files:

- **It is the hosted build, analytics included.** In production mode `@vercel/analytics` loads
  `/_vercel/insights/script.js` from the page's own host and posts to `/_vercel/insights/` there
  (`apps/e2e/utils/networkSilence.ts`, `docs/reference/vercel-analytics.md`). On a host that is
  not Vercel those requests get no useful answer, but they stay on your host:
  `apps/e2e/tests/production/network-silence.spec.ts` records, edits and exports on this build
  and fails on any request off its own origin and the one analytics host in
  `ANALYTICS_ALLOWED_HOSTS` (the debug script, which a production build does not load).
- **Its security headers are Vercel's.** The hosted Content-Security-Policy and the other
  headers come from `vercel.json` and `.vercel/output/config.json`
  (`docs/reference/vercel-deployment.md`), including the `Connection-Allowlist: (response-origin)`
  that `vercel.json` sends on `/craft/` and `/artist/` (Chromium only; Firefox and Safari ignore it). A plain static host sends none of them unless you
  configure it to; the offline files carry their policy inside the file instead.
- **Serve it over HTTPS.** Recording needs a secure context (`apps/craft/src/core/permissions.ts`),
  and the service worker that keeps each app working offline after the first visit registers
  only in one (`scripts/offline.mjs`, `docs/reference/vercel-deployment.md`, "Offline after the
  first visit").
- **The hand-off works.** On one origin, "Open in Editor" opens `/artist/?loadVideo=<id>` and
  ESCAPEARTIST reads the take from the shared browser storage
  (`apps/craft/src/utils/sendToEditor.ts`, `apps/e2e/tests/production/network-silence.spec.ts`).

## The offline docs file

This guide, and every other page of the user docs, also comes as one HTML file you can carry
across with the builds. Releases that carry it list `ESCAPESUITE-docs-<version>.html` among their
files on [GitHub Releases](https://github.com/Bonham-Technologies/ESCAPESUITE/releases) (older
releases don't have one). It holds the docs as they were at that release, and it opens from disk
with no network.

- **It loads nothing.** No script, no stylesheet, image or font file: one HTML file with its
  styles inside it, and a Content-Security-Policy that admits no network (`script-src 'none'`).
  Links to other pages of the guide go to that page inside the file; links to the hosted site or
  to GitHub are ordinary links, which need a network only if you click them
  (`scripts/offline-docs.test.mjs`, `apps/e2e/tests/standalone/offline-docs.spec.ts`).
- **Check it like the builds.** It is in the release's `SHA256SUMS.txt` and has its own
  build-provenance attestation ([Verify your download](../VERIFY.md)).
- **Or build it.** `pnpm build:standalone` writes it as `apps/plan/dist-docs/docs.html`.

The help sheets of the offline ESCAPECRAFT and ESCAPEARTIST files name it under their "Full guide"
link, which opens the hosted site.

## Verify the download before you carry it across

[Verify your download](../VERIFY.md) checks each file against the release's `SHA256SUMS.txt` and its
GitHub build-provenance attestation. `gh attestation verify` fetches the attestation online by
default; to verify on the air-gapped side, download the attestation bundle and the trusted root
on a connected machine first and carry them across with the build
([VERIFY.md, "On a machine with no internet"](../VERIFY.md#on-a-machine-with-no-internet)).

## What works with no network

Proven by `apps/e2e/tests/standalone/air-gapped.spec.ts`, which takes the browser offline
(`context.setOffline(true)`) before it opens either file from `file://`, and fails on any request
that is not to disk or in memory:

| Step | How |
|---|---|
| Record | ESCAPECRAFT records a take from synthetic camera and screen input. |
| Hand off | From disk, "Open in Editor" is disabled and says "Download this recording's WebM and import it into the offline ESCAPEARTIST file." (`apps/craft/src/utils/sendToEditor.ts`). The spec downloads the take's WebM and imports it into ESCAPEARTIST. |
| Edit | The take goes on the timeline and a text overlay is added. |
| Export | ESCAPEARTIST exports a WebM and downloads it. |

Also from disk, under the file's own policy (these specs block the network with the policy
rather than with `setOffline`): WebM, MP4 and GIF export, with the MP4's frames decoded by the
inlined worker (`apps/e2e/tests/standalone/artist-export.spec.ts`); CRAFT's audio capture
through its AudioWorklet and its Float controls window (`apps/e2e/tests/standalone/craft.spec.ts`,
"opened from file://"). CRAFT's own MP4 download is tested on the same file served over `http`
from `localhost` rather than from disk, under the same policy
(`apps/e2e/tests/standalone/craft.spec.ts`, "converts a recording to MP4 without leaving the
page").

CI runs the standalone specs in Chromium only, on every pull request; the nightly runs
`air-gapped.spec.ts` again (`apps/e2e/playwright.standalone.config.ts`,
`docs/reference/ci-cd-pipeline.md`). Firefox and Safari are not tested offline, apart from
transcribing with a speech model folder ([below](#transcribe-with-your-own-speech-model-folder)).

## Transcribe with your own speech model folder

ESCAPEARTIST can transcribe with a Whisper speech model that you bring as files, instead of the
browser's own recogniser (ESCSUITE-607). It works with the network off, in Chrome, Edge, Firefox
and Safari, and it is not limited to the languages a browser has packs for. ESCAPEARTIST does not
include the model and never downloads it: you fetch the files once on a connected machine, check
them, and carry them across with the offline files. Recognition runs on your device, in a
background worker, from those files alone.

### The files

One folder holding exactly these six files (any folder name; they can also sit one folder further
down). ESCAPEARTIST checks each file's size and SHA-256 against this list before it uses it, and
names any file that is missing or different.

| File | Bytes | SHA-256 | Where to get it |
|---|---|---|---|
| `config.json` | 2,243 | `f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b` | https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c/config.json |
| `generation_config.json` | 3,832 | `61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0` | https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c/generation_config.json |
| `vocab.json` | 1,036,584 | `50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a` | https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c/vocab.json |
| `encoder_model_quantized.onnx` | 23,201,314 | `5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46` | https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c/onnx/encoder_model_quantized.onnx |
| `decoder_model_merged_quantized.onnx` | 53,693,315 | `fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b` | https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c/onnx/decoder_model_merged_quantized.onnx |
| `ort-wasm-simd-threaded.wasm` | 14,848,852 | `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d` | https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm |

About 93 MB in all. The first five are the quantized Whisper base model from
[onnx-community/whisper-base](https://huggingface.co/onnx-community/whisper-base) at the revision
in the links; the last is the WebAssembly runtime from the `onnxruntime-web` 1.31.1 npm package
(the same file is in that package's `dist/` folder, if you prefer `npm pack onnxruntime-web@1.31.1`).
Each is under the licence stated on its own model card or package page; read it before you use
or copy the files. The list is also in `apps/artist/src/core/speechModel/manifest.json`.

### Carry them across

On a connected machine:

```bash
mkdir whisper-base && cd whisper-base
rev=https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c
curl -fLO "$rev/config.json" -fLO "$rev/generation_config.json" -fLO "$rev/vocab.json" \
  -fLO "$rev/onnx/encoder_model_quantized.onnx" -fLO "$rev/onnx/decoder_model_merged_quantized.onnx"
curl -fLO https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm
sha256sum *    # macOS: shasum -a 256 *; Windows: Get-FileHash * -Algorithm SHA256
```

Compare each digest with the table, then copy the `whisper-base` folder to the air-gapped machine
with the offline files. You can check the digests again there; ESCAPEARTIST checks them anyway.

### Use them

1. Open ESCAPEARTIST, put something with speech on the timeline, and press **Speech model…**
   beside **Transcribe to captions**.
2. Choose the `whisper-base` folder. Chrome and Edge ask whether the page may view the folder
   (read only); Firefox may ask whether to "upload" it, which here means only that the page reads
   it, on your device. ESCAPEARTIST says each file it checks, then "Whisper base is ready: Transcribe to
   captions now uses it, on this device."
3. Pick the language in the menu and press **Transcribe to captions**. The captions go on the
   Captions track as they do with the browser's recogniser; **Stop transcribing** keeps what is
   done so far.

The folder is used until you press **Forget speech model** or close the page; after reopening the
file, choose it again. Without a folder chosen, nothing changes: the browser's recogniser is used
where there is one. Whisper base is faster than real time on a recent laptop (ten minutes of speech
on CI and on a developer machine: `docs/reference/performance-benchmarks.md`), but it is a small
model: names and noisy audio come out less accurately than with a larger one.

**What proves it.** `apps/e2e/tests/standalone/air-gapped.spec.ts` (its `@speech-model` test)
opens the offline ESCAPEARTIST file from disk with the browser offline from the start, chooses the
folder, transcribes real speech and fails on any request; `apps/e2e/tests/speech-model/` does the
same in Chromium, Firefox and WebKit against the hosted build, offline once the page has loaded,
and `apps/e2e/tests/production/network-silence.spec.ts` checks that no model or runtime file is
ever requested from anywhere. They run in CI's `speech-model` job
(`docs/reference/ci-cd-pipeline.md`). Firefox and WebKit are tested with the hosted build, not
with the offline file from disk.

The offline file's policy allows one thing for this, `'wasm-unsafe-eval'`: compiling the
WebAssembly runtime you bring. It allows no JavaScript `eval` and no network address
([Verify your download](../VERIFY.md)).

## What needs a download first

Without a speech model folder, two features use models that the **browser** downloads, not
ESCAPESUITE. ESCAPEARTIST ships no model and requests none for either.

| Feature | What the browser needs | Offline |
|---|---|---|
| **Transcribe to captions** | A speech language pack for each language you transcribe (`SpeechRecognition.install()`). Chrome downloads it from Google. (`apps/artist/docs/reference/on-device-transcription.md`) | Works only if the pack is already installed in that browser profile. Otherwise ESCAPEARTIST asks first, then says "The speech language pack could not be installed." and adds nothing. |
| **Translate captions** | A translation model for each language pair (`Translator.create()`). (`apps/artist/docs/reference/on-device-translation.md`) | Works only if the model for that pair is already installed in that browser profile. Otherwise ESCAPEARTIST asks first, then says "The translation model could not be downloaded." and adds nothing. |
| Captions language suggestion (part of Translate) | The browser's Language Detector model. ESCAPEARTIST never downloads it; it uses the detector only when its model is already installed (`apps/artist/docs/reference/on-device-translation.md`, `apps/artist/src/core/translatorLocal.ts`). | Without it you pick the captions' language yourself. Nothing else changes. |

Where the browser answers that no model can be had at all, Transcribe hides itself ("On-device
speech recognition is not available in this browser.") and Translate says the pair is not
available. In a browser without either API, neither button is shown
(`apps/artist/docs/reference/on-device-transcription.md`, `on-device-translation.md`). All of these
are pinned offline by `apps/e2e/tests/standalone/air-gapped.spec.ts`, with stand-ins for the
browser APIs (`apps/e2e/utils/speechStub.ts`, `apps/e2e/utils/translatorStub.ts`), because the
test browser has neither.

Nothing else in either offline file can download anything: its policy refuses every network
address the page tries (`apps/e2e/tests/standalone/offline-csp.spec.ts`).

### Installing the models without a network: not documented

To use Transcribe or Translate on an air-gapped machine, the model has to be installed in that
browser profile while it still has a network: press **Transcribe to captions** or **Translate
captions** once per language (or pair), confirm the download, and only then disconnect. Where the
browser keeps the model, and whether another profile or another site can use it, is up to the
browser (`apps/artist/docs/reference/on-device-transcription.md`).

We found no primary source that documents a way to install Chrome's speech language packs or
translation models without a network, or to copy them from one machine to another. What the
sources we read do say:

- Chrome's [Translator API documentation](https://developer.chrome.com/docs/ai/translator-api):
  "the model is downloaded the first time a website uses this API", and translation is "managed
  with language packs, downloaded on demand". It says nothing about offline installation.
- MDN's [`SpeechRecognition.install()`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/install_static):
  it "installs the language packs needed for on-device speech recognition", and resolves `false`
  when a pack "failed to install" or the browser "declined to download" it. It does not say where
  packs come from or how else to install them.
- Chrome's [Summarizer API documentation](https://developer.chrome.com/docs/ai/summarizer-api),
  for a different built-in model that ESCAPESUITE does not use: "The network requirement is only
  for the initial download of the model. Subsequent use of the model does not require a network
  connection." That is the same pattern: download first, then go offline.
- Chromium's [`GenAILocalFoundationalModelSettings` policy](https://github.com/chromium/chromium/blob/main/components/policy/resources/templates/policy_definitions/GenerativeAI/GenAILocalFoundationalModelSettings.yaml)
  lets an administrator allow or block the download of Chrome's foundational GenAI model (also not
  used by ESCAPESUITE). It provisions nothing and does not mention speech or translation packs.

If your browser vendor documents an offline installer for these models, follow it; ESCAPEARTIST
only asks the browser whether the model is `available`.

## Per browser, with no network

From the offline files opened from disk. The specs run in Playwright's Chromium; "not tested
offline" means CI does not run it there, and the feature itself is described in the cited
document.

| Feature | Chrome, Edge (desktop) | Firefox (desktop) | Safari (macOS) |
|---|---|---|---|
| Record screen, camera, microphone | Yes, in Chromium (`air-gapped.spec.ts`) | Not tested offline | Not tested offline |
| System audio | Chrome and Edge only (`docs/reference/key-constraints.md`) | No | No |
| Export WebM, MP4, GIF | Yes, in Chromium (`air-gapped.spec.ts`, `artist-export.spec.ts`) | Not tested offline; an MP4 has no sound, no AAC encoder (`apps/artist/docs/reference/export-dialog-browser-support.md`) | Not tested offline (`export-dialog-browser-support.md` lists its codecs) |
| Transcribe to captions, with a speech model folder | Yes, in Chromium (`air-gapped.spec.ts`) | Tested with the hosted build, offline after loading (`tests/speech-model/`) | Tested in WebKit with the hosted build, offline after loading (`tests/speech-model/`) |
| Transcribe to captions, with the browser's recogniser | Chrome 139+, only with the language pack already installed; Edge is listed as following Chrome, not verified (`on-device-transcription.md`) | Listed from Firefox 160, not verified (`on-device-transcription.md`) | No: the button is hidden |
| Translate captions | Chrome 138+, only with the model already installed; other browsers show it once they have the API (`on-device-translation.md`) | No: the button is hidden | No: the button is hidden |
| Float controls | Yes, in Chromium (`apps/e2e/tests/standalone/craft.spec.ts`) | Shown only if the browser has Document Picture-in-Picture (`apps/craft/src/hooks/useFloatingControlsWindow.ts`) | No |
| Recovering an unfinished recording | Not on some `file://` pages; ESCAPECRAFT then records in memory and says the take is not protected (`apps/craft/docs/reference/crash-safe-takes.md`) | As Chrome | As Chrome |

## The shared `file://` origin

Opened from disk in Chromium, every local HTML file has the same origin for storage: any other
HTML file opened from disk in the same browser profile can read the recordings and projects the
offline ESCAPECRAFT and ESCAPEARTIST keep in the browser's storage (IndexedDB).
`apps/e2e/tests/standalone/air-gapped.spec.ts` shows it in Chromium: the ESCAPEARTIST file sees
the take the ESCAPECRAFT file stored. Expect the same in Chrome, Edge and other Chromium-based
browsers; only Playwright's Chromium is tested.

Firefox and Safari are not tested, and may keep each local file's storage separate. The URL
standard leaves the origin of a local file to each browser, and modern browsers usually treat it
as opaque ([MDN, "Same-origin policy", File origins](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy#file_origins));
since Firefox 68, Firefox treats files in the same directory as different origins
([MDN, Firefox 68 release notes, Security](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/68#security)).
Neither page says how either browser keys stored data for a local file, so treat the caveat as
applying in every browser unless you have checked yours.

On a shared or locked-down machine:

- open only HTML files you trust in the profile that holds your recordings, or give the offline
  tools a browser profile of their own;
- clearing the browser's data for local files deletes the recordings and projects too, so
  download or export what you want to keep (`docs/reference/shared-infrastructure.md`).

The combined build on an internal host does not have this property: its origin is its own host.
