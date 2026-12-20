# On-device transcription (`src/core/transcribe.ts`, ESCSUITE-404)

"Transcribe to captions" turns the timeline's sound into caption clips with the **browser's own
on-device speech recognition**, or, since ESCSUITE-607, with a **Whisper model the user brings as
a folder** ("Speech model folder", below). ESCAPESUITE ships no speech model and fetches none.
The recognition runs inside the browser on this device. ESCAPEARTIST sends no audio, text or
anything else anywhere.

## What the browser downloads, from whom, and when

- **ESCAPEARTIST downloads nothing.** It has no speech model in its bundle and requests none.
  While it transcribes it makes no fetch, XHR, WebSocket or EventSource request. The only
  request the feature could ever cause is the editor loading its own transcription code from
  its own origin, and today that code is already in the page (see "Bundle" below).
  `ESCSUITE-404.spec.ts` pins this.
- **The browser may download a speech language pack**: its on-device recognition model for one
  language. It does this only when
  1. `SpeechRecognition.available({ langs: [lang], processLocally: true })` answers
     `downloadable`, and
  2. the user has read the notice "Your browser will download a speech language pack for
     *language* once. Your audio never leaves this device." (*language* is the chosen one's
     English name, such as "Japanese (Japan)", ESCSUITE-444) and pressed **Download language
     pack**.

  ESCAPEARTIST then calls `SpeechRecognition.install({ langs: [lang], processLocally: true })`
  and the **browser** downloads the pack from **its own vendor**. Chrome downloads it from
  Google. ESCAPEARTIST does not choose, see or proxy that download. Where the pack is stored,
  and whether other sites can use it, is up to the browser. Cancel downloads nothing.
- When `available()` answers `downloading`, the browser is already downloading the pack
  because something else started it. The editor shows "Downloading the speech language pack…"
  and waits on `install()` for that download to finish. It starts no new download of its own.
- When `available()` answers `available`, the pack is already installed and nothing is
  downloaded.
- **Air-gapped or offline:** transcription works only if the language pack is **already
  installed** in that browser profile. Without a network the browser cannot fetch the pack,
  so `install()` fails and the editor says "The speech language pack could not be installed."
  Nothing else in the feature needs a network.

## Which browsers offer it

**Opening the editor asks the browser nothing.** Whether the control is rendered is decided
by static detection alone (`getLocalRecognitionCtor`): a `SpeechRecognition` (or
`webkitSpeechRecognition`) constructor with static `available()` and `install()` and a
`processLocally` property, in a browser that is not a bare Chromium embedder (below). Without
these **no control is rendered**. `available()` is first asked when the user presses
**Transcribe to captions**, and again on every press, for the language chosen in the select
beside it. If it answers `unavailable` for the **browser's own** language and that language
is one of the listed ones (`TRANSCRIPTION_LANGUAGES`, for which Chrome offers packs), the
control **hides itself on that first press** and says "On-device speech recognition is not
available in this browser." (AC1, refined: where the API exists but no language pack can be
had, the control is visible until the first press.) If it answers `unavailable` for **any
other** language (one the user picked, or a browser language the list lacks, such as
`sv-SE`), the control stays and says "On-device speech recognition is not available for
*language* in this browser.", so another can be picked (ESCSUITE-444). Hiding stays for the
session; a reload shows the control again.

**Why nothing is asked on load, and the brand gate.** Blink's `OnDeviceWebSpeechAvailable`
feature puts `available()`, `install()` and `processLocally` on the page, but the browser-side
binder that answers them is part of Chrome's own browser process. A Chromium content embedder
that ships the Blink half without it (Electron, CEF, content_shell, Playwright's Chromium
headless shell) **kills the page's renderer** ("Target crashed") the moment the page calls
`available()`, and the whole editor goes with it. ARTIST can be framed by such hosts
(`docs/reference/integration-api.md`), so:

- `available()` and `install()` are only ever called from a press, never on mount; and
- `getLocalRecognitionCtor` answers `null` (no control) when `navigator.userAgentData.brands`
  has a `Chromium` brand and none of `Google Chrome`, `Microsoft Edge`, `Opera` or `Brave`.
  Electron and full Chromium report only `Chromium`; the headless shell reports `Chromium` and
  `HeadlessChrome`. GREASE brands (`Not_A Brand`, `Not;A=Brand`, …) count neither way. Where
  there is no `userAgentData` (Firefox, Safari, and any non-secure context, where browsers do
  not expose it) nothing is gated, and the press-only rule is what keeps the editor safe.
  Chromium browsers that hide their brand (Vivaldi, for one, reports only `Chromium`) lose the
  control; that is the price of not crashing embedders.

MDN's compatibility data, read on 2026-11-05, lists:

| Browser | On-device recognition |
|---|---|
| Chrome desktop (Windows, macOS, Linux) | From 139. Audio-track input (`start(track)`) from 135. |
| Edge, Opera, Brave desktop | Listed as following Chrome. Not verified here. |
| Electron, CEF, other bare Chromium embedders (a `Chromium` brand only) | No: hidden by the brand gate, because `available()` would kill the renderer. |
| Firefox desktop | Listed from 160 (in beta on the date above). Not verified here. |
| Safari (macOS, iOS), Chrome on Android, Android WebView, Firefox for Android | No. The control is hidden. |
| ChromeOS | The ticket reports `available()` answers `unavailable`, so the control hides on the first press. Not verified here. |

`available()` and `install()` are governed by the `on-device-speech-recognition`
Permissions-Policy feature, whose default allowlist is `self`. The hosted `vercel.json`
`Permissions-Policy` header does not name it, so the suite's own origin may use it. A host
that embeds ARTIST in a **cross-origin** iframe has to delegate it with
`allow="on-device-speech-recognition"`. Otherwise `available()` fails, which reads as
`unavailable`, and the control hides on the first press. No microphone is used, so the header's
`microphone=(self)` does not matter here.

## What it does

- **Where:** the timeline's controls, after the zoom buttons: **Transcribe to captions**. The
  control is not in the Captions track's header, because that track exists only after a
  caption import and the action has to work before there is one.
- **On device only.** `createLocalRecognition` (`core/transcribe.ts`) is the only code in the
  app that constructs a `SpeechRecognition`. It sets `processLocally = true` before anything
  else, and if the browser does not read that back as `true` it aborts the recogniser and
  refuses ("This browser cannot transcribe on this device."), before any sound plays. There
  is **no cloud fallback**: the server-based mode (the API's default, which sends audio to the
  browser vendor) is never used.
- **Punctuation where the browser offers it (ESCSUITE-510).** The Web Speech API's output is
  unpunctuated by default (MDN, `SpeechRecognition.unspokenPunctuation`), so a run used to
  give one lower-case run of words. Where the recogniser has `unspokenPunctuation` (Chrome
  151 and later, which are meant to infer punctuation from pauses and grammar; whether real
  on-device output is punctuated is not yet measured, see below), `createLocalRecognition` sets it
  to `true`; where the property is absent nothing is set and the run is as before. It is set
  **after** `processLocally = true` and **before** `processLocally` is read back, so a browser
  that turned on-device mode off to punctuate would still be refused. Nothing else changes:
  the words are kept as the recogniser gives them, and `splitCueText` and `wrapCaptionText`
  only break lines, so punctuation and capitals reach the caption clips and the sidecars.
  **`quality` is not set.** Chrome 150 added `quality` (`command`, `dictation`,
  `conversation`) for `processLocally: true`; the measurement below, in Playwright's
  Chromium 159 (not Google Chrome), found that asking for `dictation` or `conversation` turns
  `available()` from `downloadable` into `unavailable`, so using it could hide the feature. The recogniser keeps the browser's default.
- **What it hears:** the export's own mix, the whole timeline, downmixed to **one channel at
  16 kHz** (`extractSpeechMix`, ESCSUITE-433): the export mix with both channels summed and
  every three 48 kHz frames averaged, written by the mixer straight into the `AudioBuffer`
  that plays it, so it is never copied and the stereo 48 kHz mix is never built. An hour of
  timeline holds 230 MB, where it used to hold 1.38 GB twice. The playback context and the
  track the recogniser hears stay at 48 kHz; the source node resamples the buffer. Muted and
  hidden tracks are left out, as in an export. An In/Out range does not limit it.
- **How long:** at most `TRANSCRIBE_MAX_SECONDS`, the export's own 3 hours
  (`EXPORT_MAX_SECONDS`). A longer timeline is refused before anything is mixed: "Cannot
  transcribe more than 3 hours at once. Save a copy of the project, cut it down to a section
  of up to 3 hours, and transcribe that." (It used to be mixed anyway, and the allocation
  failing read only "Could not transcribe the timeline.") The mix plays in real time into a `MediaStreamAudioDestinationNode`, never the
  speakers, and that node's audio track goes to `recognition.start(track)`. **The microphone
  is never opened.** A 10-minute timeline takes about 10 minutes. The status line reads
  "Transcribing on this device… m:ss / m:ss". **Stop transcribing** ends it at once (see
  **Cut short** below for what it keeps).
  When the sound has finished playing, the recogniser is asked to `stop()` and its `onend`
  ends the run. If `onend` has not come `END_WAIT_MS` (5 s) later, the run finishes anyway
  with what was heard and the recogniser is aborted (ESCSUITE-438): a recogniser that never
  ended used to leave the control reading "0:06 / 0:06" for good.
  Edits made during the run do not change what is heard: the mix was taken at the start,
  and the cues are timed against the timeline as it was then. Editing is not blocked while it
  runs; instead the finishing notice warns when the timing moved (ESCSUITE-486, below).
  One run at a time: presses while the browser is still being asked are ignored.
- **One project (ESCSUITE-432).** A run belongs to the project it was started in: it records
  that project's `id` and watches the store. When another project takes its place (New
  Project, Open, a host's `LOAD_PROJECT`, a session restore: anything that changes
  `project.id`) the run stops at once, says "Transcription stopped. No captions were added.",
  and the button reads **Transcribe to captions** again. Open always passes through New
  Project's fresh id, so reopening a file of the same project stops it too; a host
  `LOAD_PROJECT` carrying the open project's own `id` counts as the same project. The id is
  checked again just before the cues are added, so `addCaptionCues` never runs on another
  project. Ordinary edits, a rename and undo keep the id, and the run finishes as before.
  A run stopped this way, or with **Stop transcribing**, while its sound is being mixed frees
  the button at once. The mixer sees the same signal and stops after the chunk it is mixing
  (ESCSUITE-433); a new run still shows "Preparing the sound…" and waits for the stopped mix
  to end before mixing, so two mixes never hold memory at once.
- **Edited while it ran (ESCSUITE-486).** The run keeps the clips it started on, and before
  the cues are added `soundTimingChanged` (`core/transcribeTiming.ts`) compares them with the
  clips now on the timeline. When any media clip (a video, an audio or an image clip) was
  added, removed, split, moved, trimmed, slipped, sped up or put on another track (a drag, a
  ripple delete, Remove silences), the captions are still added where they were heard, which
  is out of step with the edited timeline, and the notice ends "The timeline changed while
  transcribing; the captions follow it as it was when you started." and shows as info instead of success. A run cut short
  (**Cut short** below) carries the same sentence; a recogniser error stays an error. Edits that
  move no sound do not warn: a rename, a style or effect change, a title or caption added,
  moved or restyled (text and shape overlays make no sound), or an edit undone before the run
  ends (the two timelines are compared, not the edits between them). An image clip moved
  does warn, though it makes no sound: the check reads only the clips, not their sources.
  The cues are not re-timed: Ctrl+Z takes them off, and transcribing again hears the edited
  timeline.
- **Cut short keeps what was heard (ESCSUITE-484).** Stop while it listens, or a recogniser
  error then (anything but the benign `no-speech` and `aborted`), no longer throws away the
  captions heard so far. The core's `fail()` turns everything heard up to then into cues, as a
  finished run does (interim words included, cues capped at the timeline's end), and, when there
  is at least one, rejects with `TranscriptionCutShort`: the cues, `stoppedAt` (the playback
  clock when it stopped) and `reason` (the `AbortError`, or the `TranscriptionError`), with
  the reason's message. The recogniser is still aborted at once, not asked to `stop()`. The
  control adds the cues through `addCaptionCues` as usual, one history entry (one undo takes
  them off). **Replace** on a run cut short replaces only the old captions that start before
  `stoppedAt` (`addCaptionCues(…, { replace: { before: stoppedAt } })`): the ones after it were
  never heard again, so they stay, and the notice ends "The caption(s) already there from m:ss
  on was/were kept." (A caption just before `stoppedAt` whose words the recogniser had not yet
  reported is still replaced.) A Captions track locked meanwhile adds nothing, as before; for a
  recogniser error the notice gives the error before the lock. The control says "Transcription stopped at m:ss. Added N
  caption(s) heard before then to the Captions track." or, for an error, the error in words
  followed by "It stopped at m:ss. Added N caption(s) heard before then to the Captions track."
  (m:ss as the status clock shows it). They are kept without asking: Ctrl+Z is the way back.
  Stop before anything was heard, or while the sound is being prepared, adds nothing and says
  "Transcription stopped. No captions were added." as before. **Stop** aborts with the reason
  `'user-stop'`: once the run is listening, the control waits for the core (which settles on
  the abort synchronously) instead of its own immediate stop. A project replaced (ESCSUITE-432)
  aborts with no reason, is never waited for, and the id check before `addCaptionCues` keeps
  its cues out, so it still adds nothing.
- **Preparing shows progress (ESCSUITE-438).** While the sound is mixed, the control shows
  "Preparing the sound…" and a percentage. `extractSpeechMix` reports after every decoded
  chunk of a streamed source (the export mix still reports once per source, unchanged), and
  `transcribeTimeline` passes each whole percent on once. A source that needs the whole-file
  `decodeAudioData` fallback (MP3, or a rate other than 48 kHz) is decoded in one step, so its
  share moves only when it is done.
- **Keyboard and screen readers:** the button is one element that reads **Transcribe to
  captions** or **Stop transcribing**, so focus stays on it. When the notice closes, or a pack
  finishes installing and listening starts, focus returns to it, unless the user has moved
  focus elsewhere. The phase ("Preparing the sound…", "Transcribing on this device…",
  "Downloading the speech language pack…") is in a polite live region that is always in the
  page; the running `m:ss / m:ss` clock and the preparing percentage sit outside it, so they
  are not read out at every step.
- **Language (ESCSUITE-444):** a **Transcription language** select (its accessible name; the
  row has no room for a visible label) sits just before the button. It starts on the
  browser's own language (`navigator.language`, `en-US` if it has none) and offers, after it,
  a short fixed list (`TRANSCRIPTION_LANGUAGES` in `core/transcriptionLanguage.ts`): Chinese
  (China), Dutch, English (UK and US), French, German, Hindi, Italian, Japanese, Korean,
  Polish, Portuguese (Brazil) and Spanish (Spain), widely spoken languages for which Chrome
  offers on-device language packs. The browser's own language is listed first when the list
  does not have it. Options are named in English with `Intl.DisplayNames` ("German
  (Germany)"), or by their tag where the browser cannot name them. Offering a language
  promises nothing: whether it can be recognised is `available()`'s answer on the press.
  The choice is **remembered** in `localStorage` under `escapeartist-transcription-language`,
  like the timeline height and keyframe panel layout; a stored value that is not a BCP 47 tag
  is ignored, a remembered tag the list does not have is still offered, and where storage is
  blocked (a sandboxed frame, some private windows) the choice lasts until the editor closes.
  Reading it touches storage only, never the speech API. The select is disabled from the
  press until the control is idle again (asking `available()`, the replace question, the
  notice, downloading, mixing, listening), so the notice names,
  and the run hears, the language chosen when the button was pressed. The button's tooltip
  names it too. There are no speaker labels. Translating the captions is a control of its own
  (`on-device-translation.md`, ESCSUITE-473).
- **Times are estimates.** The recogniser reports words, not times. A cue starts
  `HEARD_LEAD_SECONDS` (0.3 s) before the first interim result for its words and ends when
  the recogniser settled on them (their final result), both read from the playback clock.
  Cues are at least 1 s long, never overlap and never run past the timeline. A result longer
  than 84 characters (two 42-column lines) is cut at word boundaries, with its time shared out
  by length. If the recogniser ends its session early, after a long silence for example, it
  is started again on the same track while the sound still plays.
- **Where the cues land:** exactly where an imported caption file's cues land. They are
  wrapped with `wrapCaptionText` at `captionWrapColumns`, styled with `captionStyleFor`, and
  added through `addCaptionCues`: ordinary text clips on the one Captions track (created at
  the top if needed), in **one** history entry, so one undo takes the whole transcription
  off. The Captions track is marked with the chosen language (`Track.language`,
  ESCSUITE-473) when it is created, on **Replace**, or when it had none, so "Translate
  captions" knows what it is translating from and, beside a translation, the sidecar is named `name.en-US.vtt`. They export through the existing `.srt` / `.vtt` sidecar and burn in like any caption
  (see `captions.md`).
- **Captions already there** (ESCSUITE-442). A second run used to stack a second copy of every
  caption on the first, and both were drawn and burned in. Now, when the Captions track holds
  any text clip, a press first asks **"Replace the existing captions, or add to them?"** ("The
  Captions track already has N caption(s).") in a modal dialog built like the editor's others
  (`useDialogBehaviour`, focus on Cancel, Escape cancels, focus back to the button), before
  `available()` is asked anything. **Replace** passes `{ replace: true }` to `addCaptionCues`,
  which takes the track's text clips off (a video or audio clip moved there stays) in the same write, so one undo still restores them;
  **Add** appends as before; **Cancel** asks the browser nothing. The answer carries through
  the language-pack notice. A missing or empty Captions track asks nothing. The control
  reports the dialog through `onDialogOpenChange` → `TimelinePane` → `App`, which counts it in
  `modalOpen` (see `dialogs.md`).
- **Notices:** `Transcribed N caption(s) onto the Captions track.` (plus
  `The Captions track is hidden.` when it is); `There is no sound on the timeline to
  transcribe.`; `No speech was heard, so no captions were added.`; `The Captions track is
  locked, so no captions were added.` (checked before listening and again at the end);
  `Transcription stopped. No captions were added.`; the recogniser's errors in words
  (`describeRecognitionError`); the two cut-short notices above (ESCSUITE-484). If `available()` answers `unavailable` on a press for the
  browser's own, listed language, the control hides itself and says "On-device speech
  recognition is not available in this browser."; for any other language it stays and says
  "On-device speech recognition is not available for *language* in this browser."

## Punctuation: what was and was not measured (ESCSUITE-510)

Measured on 2026-12-06 in this repository's container, with Playwright's bundled Chromium
159.0.8154.6 on Linux, on a secure `http://localhost` page (`isSecureContext` true). Two
builds: the **headless shell** (brands `HeadlessChrome`, `Chromium`) and **full Chromium**
in new headless mode (brands `Chromium` only). Neither is Google Chrome.

| Question | Headless shell | Full Chromium |
|---|---|---|
| `SpeechRecognition` and `webkitSpeechRecognition` with static `available()` and `install()` and `processLocally` | Yes | Yes |
| `unspokenPunctuation` on the prototype; its default | Yes; `false` | Yes; `false` |
| `processLocally` and `unspokenPunctuation` both read back `true` after setting both | Yes | Yes |
| `quality` on the prototype; its default | Yes; `"command"` | Yes; `"command"` |
| `available({ langs: ['en-US'], processLocally: true })` | Renderer crashed ("Target crashed"), as described above | `downloadable` |
| …the same with `quality: 'command'` | Not asked again (crashes) | `downloadable` |
| …with `quality: 'dictation'` | Renderer crashed | **`unavailable`** |
| …with `quality: 'conversation'` | Not asked (crashes) | **`unavailable`** |
| `install({ langs: ['en-US'], processLocally: true })` (component updates allowed) | Not asked | No answer within 120 s; `available()` then read `downloading` |

What this settles: the property exists alongside `processLocally` and both stick together,
so the flag is set without losing on-device mode; and in this build, asking for `dictation`
or `conversation` quality **narrows availability** (`downloadable` becomes `unavailable`), so
`quality` stays unused. Whether `quality: 'dictation'` would start a language-pack download of
its own could not be told: it was never offered one.

**Not measured: whether on-device output is actually punctuated.** No language pack could be
installed here, so no speech was recognised and no fixture clip was transcribed by a real
recogniser. The e2e stand-in punctuates when the flag is on (`speechStub.ts`, `punctuation`
mode), which proves only that ARTIST sets the flag and keeps whatever text comes back. **A
measurement in real Google Chrome 151 or later is still pending:** transcribe a fixture clip
with the en-US pack installed and record here whether the captions come back punctuated and
capitalised, and repeat `available()` with `quality: 'dictation'` there, noting whether it
answers differently or starts a download.

## Speech model folder (ESCSUITE-607)

A second engine beside the browser's: Whisper base, run by onnxruntime-web's WebAssembly backend
in a worker, from files the user picks. It works in any browser with WebAssembly SIMD (Chromium,
Firefox and WebKit are tested), with no network, and is the only way to transcribe in Firefox and
Safari today. The owner's approved scope (option A): the user's own folder only, with the files
and their SHA-256 documented and nothing redistributed, and the WebAssembly runtime in that
folder, not inside the offline HTML file. ESCAPEARTIST never fetches a model or a runtime.

**The files.** `src/core/speechModel/manifest.json` lists the six files (Whisper base, quantized,
from `onnx-community/whisper-base` at a pinned revision, plus `ort-wasm-simd-threaded.wasm` from
`onnxruntime-web` 1.31.1) with their sizes, SHA-256 and addresses. `docs/user/offline.md` and the
hub's Known limitations page show the same list (`scripts/speech-model-docs.test.mjs` keeps them
equal), with how to fetch, check and carry the files.

**Choosing the folder** (`src/core/speechModel/folder.ts`). **Speech model…** sits beside
**Transcribe to captions** whenever the button bar is idle. Where the page may open the File System
Access picker (`mayPickFolder`, as Save As does), `showDirectoryPicker({ mode: 'read' })`; elsewhere
(Firefox, Safari, a frame, or Chromium launched without the local pickers, as every e2e config does)
a hidden `<input type=file webkitdirectory multiple>`, added to the page only while the chooser is
open and removed when it answers, so the editor never holds a second file input beside its media
import. Files are matched by name, one folder down at most; a name found twice is resolved by the
documented size. A missing file or one of the wrong size is refused before anything is read,
naming each file ("The folder does not have …").

**Loading** (`speechModelEngine.ts` on the page, `speechWorkerCore.ts` in
`src/workers/speechWorker.ts`). The worker reads each file into one `ArrayBuffer`, checks its size
and SHA-256 (`crypto.subtle.digest`) and hands **that same buffer** to the runtime: the runtime
binary as `env.wasm.wasmBinary` (so onnxruntime-web never builds a URL for it, let alone fetches
one; `numThreads = 1`, `proxy = false`), the two `.onnx` files to `InferenceSession.create`. A
file whose digest differs is refused by name ("… is not the documented file (its SHA-256 does not
match)"). The status line says each step ("Checking vocab.json (3 of 6)…", "Starting the speech
model…"). The model stays loaded until **Forget speech model**, the page closes, or the
component unmounts.

**No runtime URL in the build.** `onnxruntime-web/wasm` resolves to `ort.wasm.bundle.min.mjs`,
whose Emscripten glue names its `.wasm` with `new URL('ort-wasm-simd-threaded.wasm',
import.meta.url)`. Left alone, Vite would copy the 15 MB binary into the build (and inline it as
base64 into the offline file). `ortWasmUrlGuard.js` rewrites exactly those two expressions to
`new URL(/* @vite-ignore */ …)`, which Vite leaves as a plain string, and fails the build unless it
rewrote exactly two (a new onnxruntime-web that names the file differently must be looked at).
`dist-single-file.spec.ts` checks the offline file holds no WebAssembly; `security-headers.test.mjs`
checks no `.wasm` is deployed. The `protobufjs` dependency's install script is never run
(`pnpm.neverBuiltDependencies`).

**Decoding** (`whisperFeatures.ts`, `whisperDecode.ts`, `whisperLongForm.ts`,
`whisperSession.ts`, `whisperTokens.ts`). The timeline's speech mix (as for the browser engine, at
16 kHz mono) goes to the worker. Log-mel features follow Whisper's own (the unit test's golden
comes from the published filter bank and reference values). OpenAI's long-form loop: 30-second
windows, timestamps on, the next window starting at the last closed timestamp (the whole window
when nothing closed). Greedy, no temperature fallback, **no conditioning on the previous window's
text** (a hallucination cannot carry forward), at most 224 tokens a window, a repeat guard, and a
window skipped as silence only when `<|nospeech|>` is over 0.6 **and** its text's mean
log-probability is at or below −1. The encoder's cross-attention keys and values are computed once
per window and reused for every token. The language is the one picked in the menu, mapped from its
BCP-47 tag to Whisper's token (`lang_to_id`); one Whisper does not know is refused by name before
anything runs. Each closed segment is posted as it comes; `cuesFromTimedSegments` in
`core/transcribe.ts` makes cues with the browser engine's own rules (`cuesFromSegments`), so the
captions, the Captions track and the "Transcribed N captions" notice are the same.

**Stop.** **Stop transcribing** posts `cancel`; the worker yields a macrotask before each decoder
step (`yieldToEvents`, a `MessageChannel` round trip), so the cancel is read within one step, and
answers `done { stopped: true }`. If it has not answered within 2 s (`STOP_GRACE_MS`), the page
terminates the worker and starts a new one on the next use. Either way the segments already
received become cues, as a stopped browser transcription does (`TranscriptionCutShort`).

**Stop while a run restarts the worker (ESCSUITE-621).** The new worker checks every file again
(about 92 MB, a few seconds). Only the first load, when the folder is chosen, is the control's
`loading` phase, which has no button. After that the engine's loading steps go to the run that
restarted the worker (`runStatusRef`): it stays in its `transcribing` phase with the step in the
status line ("Checking config.json (1 of 6)…", "Starting the speech model…") in place of the clock,
and **Stop transcribing** stays. Nothing has been heard in that run yet, so Stop then does not wait
for the engine (which answers it only once the new worker is up): the run ends at once with
"Transcription stopped. No captions were added.", the new worker finishes its check in the
background and stays up for the next run, and a next run waits for that check to settle, as it
waits for a stopped mix. Steps arriving with no run in progress change nothing on screen. Once
the new worker is up (the engine's `onReady`), the run's line and clock come back and Stop waits
for what the first window heard, as in any run. **Forget speech model** is offered again as soon as
that run ends, so `dispose()` while a worker is still starting rejects the start
(`runtime-failed`): the stopped run settles, and a later run does not wait for it forever.

**Policies.** Compiling WebAssembly needs `'wasm-unsafe-eval'` in `script-src`, and nothing more:
the binary arrives as bytes, not by URL. The offline file's policy adds it for ARTIST
(`OFFLINE_CSP_EXTRA`, `scripts/offline-csp.mjs`); the hosted `/artist/` route adds it too
(`HOSTED_CSP_EXTRA`, `scripts/hosted-csp.mjs`, `docs/reference/vercel-deployment.md`). The hub's
and CRAFT's policies are unchanged.

**Size.** `onnxruntime-web` is a large npm package (about 145 MB unpacked, almost all of it `.wasm`
builds that are never bundled). What ships is the speech worker: 89 KB (30 KB gzipped) as its own
chunk in the hosted build, loaded only when a folder is chosen; in the offline file it is inlined
as a blob worker, and the file grew by about 97 KB (1,579,678 to 1,679,297 bytes).

**Speed.** Ten minutes of speech (the JFK clip repeated) transcribed in 183.9 s in Chromium on a
shared 4-core development container, 3.3 times faster than real time; the CI number is in
`docs/reference/performance-benchmarks.md`. The browser engine stays real time.

**Which model to recommend (ESCSUITE-615).** The captions bake-off scores Whisper sizes
through this engine, and other open-weight recognisers through sherpa-onnx, on word error rate,
caption timing, speed, size and memory: [`docs/model-bakeoff.md`](../../../../docs/model-bakeoff.md)
(suite in `scripts/bakeoff/captions/`). It has not been run yet.

**Tests.** Unit: `src/core/speechModel/*.test.ts` (features against the golden, tokens, decoding
rules, the long-form loop, the session's cache handling, the worker core with a fake runtime,
including stop through a real `MessageChannel`, the engine's stop grace, folder matching and the
folder input), `TranscribeControl.speechModel.test.tsx` (with Stop during a restart's check),
`transcribe.test.ts`
(`cuesFromTimedSegments`, `transcribeWithModel`), `src/build/ortWasmUrlGuard.test.ts`. End to end,
with the real model (`apps/e2e/playwright.speech-model.config.ts`, CI's `speech-model` job): the
offline file from disk with the network off from the start (`standalone/air-gapped.spec.ts`), the
hosted build in Chromium, Firefox and WebKit offline after loading (`speech-model/cross-browser.spec.ts`),
network silence (`production/network-silence.spec.ts`) and the ten-minute timing
(`speech-model/ten-minutes.spec.ts`). Stop during a restarted worker's check runs in the ordinary
Chromium suite with a stand-in speech worker and a sparse folder of the documented sizes
(`regressions/ESCSUITE-621.spec.ts`).

## Bundle

`core/speechRecognitionLocal.ts` (the feature probe, `available()` / `install()`),
`core/transcriptionLanguage.ts` (the language list and the remembered choice, ESCSUITE-444)
and `components/Timeline/TranscribeControl.tsx` are imported statically. `core/transcribe.ts` is a
dynamic `import()` on the first click. **Every build here sets `inlineDynamicImports: true`**
(`vite.config.ts`, see `build-configuration.md`), so today that module is inlined into the
one bundle: a few KB of code that does nothing until the click. It runs no top-level side
effects. The dynamic import keeps it separable: if the hosted build ever splits chunks, the
module becomes its own chunk with no code change. The "only same-origin scripts" allowance in
the e2e request check covers that case, and the Vite dev server already serves the module
on demand.

## Tests

- `core/speechRecognitionLocal.test.ts`: which constructors count, the brand gate (Chrome,
  Edge, Opera, Brave and no `userAgentData` allowed; Chromium-only and `HeadlessChrome` refused
  without touching the API), and that `available()` and `install()` are always asked with
  `processLocally: true`.
- `core/transcribe.test.ts`: the recogniser is refused without `processLocally === true`, is
  started on the mix's track (never with no argument), and every start, restarts included, is
  on device. Also results into cues, stop, errors and the timing rules; an hour mixed into one
  16 kHz buffer (230.4 MB through the `createBuffer` seam, under 300 MB) that is the buffer
  played, cue times within 50 ms of the 48 kHz fixture, and a timeline over 3 hours refused
  before mixing (ESCSUITE-433).
- `core/audioMixer.test.ts` ("the speech mix"): `extractSpeechMix` is the export mix summed
  and averaged to 16 kHz sample for sample, and an hour allocates only the caller's one plane
  (every other `Float32Array` the mixer makes is counted: under 1 MB).
  `core/audioMixer.streamed.test.ts`: an aborted speech mix stops after the chunk being
  mixed, opens no further source and no fallback decode, and allocates nothing when aborted
  before it starts.
- `apps/e2e/tests/regressions/ESCSUITE-433.spec.ts`: a 4-hour timeline is refused with the
  notice above, and the recogniser is never constructed.
- ESCSUITE-438: `core/transcribe.test.ts` (fake timers) finishes a run whose recogniser never
  ends `END_WAIT_MS` after the sound, with what was heard, and leaves no timer behind; passes
  the mix's progress on as whole percentages; rejects promptly when stopped mid-mix.
  `core/audioMixer.streamed.test.ts`: the speech mix reports chunk by chunk, the export mix
  once a source. `apps/e2e/tests/regressions/ESCSUITE-438.spec.ts`: the percentage moves
  while preparing (a stored file's bytes are handed out 32 KiB at a time, 150 ms apart, so the
  mix is slow enough to watch; `Blob.stream()` in Chromium and Firefox, and `arrayBuffer()` in
  WebKit, where mediabunny's `BlobSource` reads 64 KiB slices instead of streaming),
  Stop then frees the control within 1 s and nothing is heard or added; and with the stub's
  `stopNeverEnds` mode the 2 captions land within 8 s of the clock reading the clip's end.
- ESCSUITE-444: `core/transcriptionLanguage.test.ts` (tags canonicalised and refused, names
  and their fallback, the options' order and dedupe, remembered, ignored when not a tag,
  forgotten quietly where storage throws); `TranscribeControl.test.tsx` ("the spoken
  language"): the select beside the button on the browser's language with nothing asked on
  mount, the browser's own language first when unlisted, `available()` and `transcribeTimeline`
  given the chosen tag, remembered across a remount, blocked storage, the notice naming the
  language and `install()` given it, disabled while busy and while `available()` is being
  asked, and an unavailable picked (or unlisted browser) language keeping the control. `apps/e2e/tests/regressions/ESCSUITE-444.spec.ts`: the stub's
  `available()` receives `de-DE` after German is picked, the choice survives a reload, the
  notice names "Japanese (Japan)" and `install()` gets `ja-JP`, axe finds nothing on the select,
  and with a `sv-SE` browser locale Swedish is listed first and asked for, and its
  `unavailable` keeps the control so English can be asked for next.
  `ESCSUITE-404.spec.ts` now asserts `available()` and `install()` receive the browser's own tag.
- `components/Timeline/TranscribeControl.test.tsx`: hidden with no API, no on-device mode or a
  Chromium-only brand; no `available()` or `install()` call on mount; hidden after a press
  that finds `unavailable`; the notice before `install()`; cues as caption clips in one undo step; the
  sidecar text; a run stopped, adding nothing, when New Project or another project replaces the
  open one, even when the swap and the words arrive together, and finishing after a rename, a
  track change and an undo; a new run mixing nothing until a stopped run's mix is done (ESCSUITE-432).
- `apps/e2e/tests/regressions/ESCSUITE-432.spec.ts`: File > New Project mid-run stops the
  transcription at once and the new project stays empty past the old clip's end.
- ESCSUITE-484: `core/transcribe.test.ts` ("a run cut short keeps what was heard"): an abort,
  and a recogniser error, after speech rejects with `TranscriptionCutShort` holding the cues
  heard (interim words included) and `stoppedAt`, still aborts the recogniser and closes the
  context, and reports no progress after; an abort before any speech still rejects with a plain
  `AbortError`. `TranscribeControl.test.tsx` ("a run cut short"): Stop while listening adds the
  heard captions in one undo step with the m:ss notice; Stop before speech adds nothing; an
  error keeps them and gives the error and where it stopped; Replace on a stopped run keeps the
  old captions from where it stopped; a locked track after an error gives both; a project
  replaced while listening adds nothing; no progress after Stop. `store/overlaySlice.captions.test.ts`:
  `replace: { before }` takes off only the captions before it. `apps/e2e/tests/regressions/ESCSUITE-484.spec.ts`
  (chromium-strict, firefox, webkit; the stub; skipped where the browser has no running
  `AudioContext`, as headless Firefox without a sound device): Stop once the stub's own record
  shows its first final words leaves them on the Captions track with "Transcription stopped at m:ss", and one Ctrl+Z
  takes them off.
- `apps/e2e/tests/regressions/ESCSUITE-404.spec.ts` (Chromium, API stubbed with
  `page.addInitScript` by `apps/e2e/utils/speechStub.ts`, with a Google Chrome brand in `navigator.userAgentData`): no control
  with no API, no on-device mode or a Chromium-only brand, and no `available()` call; nothing
  asked on load, and the control hides when a press finds `unavailable`; the real headless
  shell, unstubbed, opens the editor without "Target crashed" and shows no control; every `start()` on device with a live
  audio track carrying the timeline's sound; the stub's words become caption clips and appear
  in the downloaded `.srt` and `.vtt`; one Ctrl+Z removes them; no fetch or XHR while
  transcribing, and no network load but the transcription module's own same-origin scripts (`blob:` and
  `data:` loads are memory, not network: WebKit reports the preview's `<audio>` reading the clip just
  added as a request, sometimes after the spec starts listening, ESCSUITE-481); a `downloadable` pack is
  installed only after the notice.
- ESCSUITE-510: `core/transcribe.test.ts` ("createLocalRecognition: punctuation"):
  `unspokenPunctuation` turned on where the recogniser has it, still on device; refused where
  `processLocally` does not stick, or where turning punctuation on turns it off; nothing added
  to a recogniser without the property; no `quality` set; punctuation and capitals kept in the
  cues. `ESCSUITE-404.spec.ts`: with the stub's `punctuation` mode every `start()` has
  `processLocally: true` and `unspokenPunctuation: true`, and the stub's punctuated words
  ("Hello from the stub.") become the caption clips; without it no start carries the flag.
- **No launch flag is needed.** Playwright's Chromium headless shell (what `chromium.launch()`
  runs headless, in CI too) is a bare embedder: `available()` kills its renderer. The editor
  never calls it on load, and the brand gate hides the control there, so every e2e project
  runs the browser's real API untouched. A test that wants the feature in Chromium must stub
  `SpeechRecognition` *and* present a vendor brand, as `ESCSUITE-404.spec.ts` does; stubbing
  the brand alone would hand the real `available()` to the first press.
