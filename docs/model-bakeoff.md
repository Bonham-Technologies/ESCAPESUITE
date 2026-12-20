# Model bake-off: captions

Which speech model should ESCAPEARTIST's **Speech model folder** recommend for "Transcribe to
captions"? This page answers it with numbers: every candidate run on the same clips, scored
on word error rate, caption timing, speed, size and memory (ESCSUITE-615). The suite lives in
[`scripts/bakeoff/captions/`](../scripts/bakeoff/captions/).

**Status: not run yet.** The suite, its dataset and its scorer are in place; no model has
been run on it. The tables below fill in when the first run lands.

## Why on-device only

ARTIST sends no audio, text or anything else anywhere
([on-device transcription](../apps/artist/docs/reference/on-device-transcription.md)), so
"free choice" here means any recogniser that runs on the user's own device: an open-weight
model on a laptop CPU or in the browser, or the browser's own on-device recognition. Hosted
speech APIs are out of scope, however good or cheap.

**Cost per audio hour is $0 for every candidate.** A local model spends no tokens and no
money per use; **compute is the cost**: the time it takes on the user's CPU (the real-time
factor), the download (model file size) and the memory it holds. Those three are reported
beside quality for every model, and the run states the hardware it ran on.

## What it measures (suite version 1)

| Measure | How |
|---|---|
| English word accuracy (the headline) | 100 minus the word error rate (WER) in %, pooled over every English clip (clean, noisy, accented and the timing item), floored at 0. Insertions count, so a model that invents words loses for them. |
| WER per set | Word-level edit distance (substitutions, deletions, insertions) over the reference words of the set's clips. |
| Character error rate (CER) | The same over characters, per language. Reported for every language; it would be the primary measure for a language written without spaces (none in v1). |
| Caption timing error | On the timing item (four sentences separated by known silences): the model's segments are matched in order to the four reference segments by overlap, and the mean absolute error of starts and ends is given in ms, with unmatched segments counted. "Not measured" for a model that returns no segment times. |
| Real-time factor | Transcription time over audio length, on one CPU thread, model loading excluded (0.1 is ten times faster than real time). Whisper pads every input to a 30-second window, so on clips of a few seconds its factor is higher than on long audio; the 20-second timing item is the fairest single figure for it. |
| Model file size | Total bytes of the model's pinned files. |
| Peak memory | Peak resident memory of the process that loaded the model and transcribed every clip. A Node figure: it includes Node itself (about 50 MB at start), the runtime the model needs (onnxruntime-web for the Whisper rows, sherpa-onnx's native module for the others) and the model's bytes as Node holds them, which can be more than a browser tab holds. ARTIST's engine is bundled for Node in a separate process first, so the bundler is not counted. |

**Normalisation** before any comparison: Unicode NFKC, case folded, apostrophes unified and
kept only inside words, all other punctuation removed, whitespace collapsed. **Numerals are
left as written.** The references spell numbers out, so a model that writes "1837" for
"eighteen thirty seven" is charged for it, as a caption reader would notice the difference.

**Settings, the same for every model:** one deterministic pass (greedy decoding,
temperature 0, so `runs` is 1), one CPU thread, no reasoning, an output limit of 448 tokens
(Whisper's decoder context; ARTIST's engine stops a 30-second window at 224 tokens, and no
clip here is longer than one window). Models are run locally; no host, no fallback.

**Quality floor:** WER at most 15 % on clean English. Above it about one word in seven is
wrong and most captions need fixing by hand; a model above the floor is never best value,
however small or fast.

### The clips

30 clips, 172 s, all under CC BY 4.0 ([sources and attribution](../scripts/bakeoff/captions/dataset/SOURCES.md)):

| Set | Clips | Reference words | From |
|---|---|---|---|
| `en-clean` | 8 | 67 | LibriSpeech test-clean |
| `en-noisy` | 8 | 69 | LibriSpeech test-other (4), test-clean with pink noise at 5 dB SNR (4) |
| `en-accented` | 4 | 38 | CSTR VCTK: Scottish, Irish, Indian and Welsh English |
| `en-timing` | 1 | 39 | Four LibriSpeech test-clean sentences with known silences between them |
| `de` | 3 | 70 | Multilingual LibriSpeech (German) |
| `fr` | 3 | 52 | Multilingual LibriSpeech (French) |
| `es` | 3 | 63 | Multilingual LibriSpeech (Spanish) |

The sets are small, so read differences with care: one word is 1.4 to 2.6 points of WER in a
single set. **Do not rank two models apart on a non-English set when they are within about 2
points**; the English headline pools 213 words, where one word is about half a point.

## Results

### Best value, free choice

Not run yet. Ranked by English word accuracy against compute (real-time factor, file size,
peak memory), for models that meet the quality floor; every candidate costs $0 per audio hour.

### Best open-weight / self-host

Not run yet. Every candidate is open-weight; ranked by English word accuracy, each with its
licence, parameter count and quantisation from its model card, and the memory measured in
the run (no card states a serving-memory figure, so the ledger's `serve_memory_gb` stays blank).

### Full table

Not run yet. One row per model: English word accuracy; WER for `en-clean`, `en-noisy`,
`en-accented`, `de`, `fr` and `es` ("not measured: model has no <language>" where the model
lacks one); CER per language; caption timing error; real-time factor; model file size; peak
memory; runtime and CPU.

## Candidates

Licences and parameter counts are from each model's card (checked 2026-12-20); the weights
are the ONNX exports in [`candidates.json`](../scripts/bakeoff/captions/candidates.json),
pinned by revision, size and SHA-256.

| Id | Model | Licence | Parameters | Weights | Runtime |
|---|---|---|---|---|---|
| `whisper-tiny` | [Whisper tiny](https://huggingface.co/openai/whisper-tiny) | Apache-2.0 | 39M | int8 | ARTIST's engine |
| `whisper-base` | [Whisper base](https://huggingface.co/openai/whisper-base) | Apache-2.0 | 74M | int8 | ARTIST's engine (the files ARTIST documents today) |
| `whisper-small` | [Whisper small](https://huggingface.co/openai/whisper-small) | Apache-2.0 | 244M | int8 | ARTIST's engine |
| `whisper-large-v3-turbo` | [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) | MIT | 809M | int8 | ARTIST's engine |
| `moonshine-tiny` | [Moonshine tiny](https://huggingface.co/moonshine-ai/moonshine-tiny) | MIT | 27M | int8 | sherpa-onnx (English only) |
| `moonshine-base` | [Moonshine base](https://huggingface.co/moonshine-ai/moonshine-base) | MIT | 61M | int8 | sherpa-onnx (English only) |
| `parakeet-tdt-0.6b-v3` | [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | CC-BY-4.0 | 600M | int8 | sherpa-onnx |
| `canary-180m-flash` | [Canary 180M Flash](https://huggingface.co/nvidia/canary-180m-flash) | CC-BY-4.0 | 182M | int8 | sherpa-onnx |

**Runtimes.** Whisper runs through **ARTIST's own speech engine**
(`apps/artist/src/core/speechModel/`, bundled for Node by ARTIST's Vite at run time, on the
onnxruntime-web WebAssembly build ARTIST ships), so its numbers are what a user gets.
ARTIST can load only Whisper today, so the others run through **sherpa-onnx**
(`sherpa-onnx-node`, installed into a scratch folder at run time and never added to the
repo's lockfile); their rows say "not ARTIST's runtime", and their speed is not ARTIST's.

### Considered and not tested

| Model | Why not |
|---|---|
| `whisper-medium` ([card](https://huggingface.co/openai/whisper-medium)) | Not tested in v1: kept out to bound the first run's time on a laptop CPU; it can be added with the add-model command. |
| `whisper-large-v3` ([card](https://huggingface.co/openai/whisper-large-v3)) | Not tested in v1: large-v3-turbo stands in for it (the same model with 4 decoder layers instead of 32). |
| `canary-1b-flash` ([card](https://huggingface.co/nvidia/canary-1b-flash)) | Not tested: neither runtime here can run it (no sherpa-onnx export on the date checked; ARTIST loads only Whisper). Canary 180M Flash stands in. |
| `browser-chrome`, `browser-edge` | Not tested: the run cannot drive the browser's on-device speech recognition headless (Chromium's headless shell kills the page on `SpeechRecognition.available()`, and the language pack comes from the browser vendor). |
| `browser-safari` | Not tested: Safari has no on-device mode ARTIST can use, and the run cannot drive it. |
| `browser-firefox` | Not tested: the run cannot drive it headless. |

A model that fails to load in a run is listed here with the reason and gets no ledger row.

## Run it

Models are never downloaded by the runner or by CI. Fetch a candidate's pinned files into a
models folder first (the command prints `curl` lines and a SHA-256 check):

```bash
node scripts/bakeoff/captions/run.mjs --print-fetch whisper-base --models-dir ~/bakeoff-models | sh
```

Then, from the repo root, on a committed checkout (the runner refuses a harness with
uncommitted changes, so every row names the commit it ran on):

```bash
# every candidate
node scripts/bakeoff/captions/run.mjs --all --models-dir ~/bakeoff-models
# add one model to the same suite version, without rerunning the rest
node scripts/bakeoff/captions/run.mjs --model whisper-small --append --models-dir ~/bakeoff-models
# a dry run with no model: the stub echoes the references and scores 100 by construction
node scripts/bakeoff/captions/run.mjs --model stub --out /tmp/stub.csv
```

Rows go to `scripts/bakeoff/captions/results/results-v1.csv` in the shared model-results
ledger's columns (test `bakeoff-escapesuite`, role `captions`, unit `audio hour`, cost 0), with
the per-clip table beside it in `results-v1.details.json`. `--append` refuses a file that holds
rows of another suite version, and a model with no English score gets no row.

**Adding a model:** add it to `candidates.json` (its card, licence, parameters, quantisation and
pinned files) and run it with `--append`. If it needs a runtime the suite lacks, add an
adapter under `scripts/bakeoff/captions/adapters/`.

**A new suite version** is needed for any change to the clips, a metric, the scorer's
normalisation, the floor or a setting: raise `suite_version` in `manifest.json`, say here which
earlier rows stop being comparable, and keep the old rows in their own table. The clips are
rebuilt by `scripts/bakeoff/captions/make-dataset.mjs` (`--check` compares a rebuild with the
committed files).

## Tests

`scripts/bakeoff-captions.test.mjs` (in `pnpm test:scripts`, so in CI) checks the scorer on
hand-worked cases, the clips against their SHA-256 and the size caps (at most 6 MB and 190 s),
every licence, the manifest against the bake-off manifest schema (vendored in
`scripts/bakeoff/suite-manifest.schema.json`), and the runner end to end on a generated
one-second clip with the stub, every row checked against the ledger's rules. No model is
downloaded or run in CI.
