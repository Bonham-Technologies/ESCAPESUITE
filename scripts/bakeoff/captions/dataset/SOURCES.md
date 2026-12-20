# Captions bake-off dataset, version 1: sources and licences

30 clips, 172.4 s of speech in 16 kHz, mono, 16-bit PCM WAV (5.5 MB), built by
`../make-dataset.mjs` (ESCSUITE-615). `items.json` lists every clip with its SHA-256,
reference transcript, source item and the changes made. Everything here is shared under
the **Creative Commons Attribution 4.0 International** licence
(<https://creativecommons.org/licenses/by/4.0/>), as its sources are; the pink noise was
generated for this suite. No clip holds customer data; the voices are the corpora's
volunteer readers, and nothing here names them. Do not attempt to identify them.

| Set | Clips | Source | Licence (checked 2026-12-20 on the card) |
|---|---|---|---|
| `en-clean` | 8 | LibriSpeech test-clean | CC BY 4.0, <https://huggingface.co/datasets/openslr/librispeech_asr> |
| `en-noisy` | 4 | LibriSpeech test-other | CC BY 4.0, as above |
| `en-noisy` | 4 | LibriSpeech test-clean with pink noise at 5 dB SNR | CC BY 4.0, as above |
| `en-accented` | 4 | CSTR VCTK Corpus 0.92 (Scottish, Irish, Indian and Welsh English) | CC BY 4.0, <https://huggingface.co/datasets/CSTR-Edinburgh/vctk> and <https://datashare.ed.ac.uk/handle/10283/3443> |
| `de`, `fr`, `es` | 3 each | Multilingual LibriSpeech test (German, French, Spanish) | CC BY 4.0, <https://huggingface.co/datasets/facebook/multilingual_librispeech> |
| `en-timing` | 1 | Four more LibriSpeech test-clean clips, used nowhere else, joined with known silences | CC BY 4.0, as LibriSpeech |

## Attribution

- **LibriSpeech.** V. Panayotov, G. Chen, D. Povey and S. Khudanpur, "LibriSpeech: an
  ASR corpus based on public domain audio books", ICASSP 2015
  (<https://www.openslr.org/12>). The recordings are LibriVox readings of public-domain
  books. Clips taken from the Hugging Face copy `openslr/librispeech_asr` at revision
  `71cacbfb7e2354c4226d01e70d77d5fca3d04ba1`.
- **Multilingual LibriSpeech.** V. Pratap, Q. Xu, A. Sriram, G. Synnaeve and
  R. Collobert, "MLS: A Large-Scale Multilingual Dataset for Speech Research",
  Interspeech 2020 (<https://www.openslr.org/94>). LibriVox readings. Clips taken from
  `facebook/multilingual_librispeech` at revision
  `2e83e61823b4c47dcbcb1980bb88601274127609`.
- **CSTR VCTK Corpus.** J. Yamagishi, C. Veaux and K. MacDonald, "CSTR VCTK Corpus:
  English Multi-speaker Corpus for CSTR Voice Cloning Toolkit (version 0.92)",
  University of Edinburgh, The Centre for Speech Technology Research (CSTR), 2019
  (<https://doi.org/10.7488/ds/2645>). The corpus's own Hugging Face repo is a loader
  script with no rows to fetch one at a time, and DataShare refuses scripted downloads,
  so the four clips (the `wav48_silence_trimmed` recordings, `mic1`) were taken from a
  Parquet conversion of the same release, `sanchit-gandhi/vctk` at revision
  `73ef4ee7d49a6fed4ea1efd65f82b4c95faeb9de`. That copy's card states no licence of its
  own; the licence above is the corpus's. The corpus's card says that users agree not
  to attempt to determine the identity of its speakers: only the speaker code, the
  prompt and the accent label are kept here, and no age, gender or region.

## Changes made

- Each clip was decoded (FLAC, Opus) and resampled to 16 kHz mono 16-bit PCM with
  ffmpeg, then the silence at each end was trimmed to 0.1 s (frames more than 40 dB below
  the clip's loudest 10 ms frame).
- `en-noisy-05` to `en-noisy-08`: pink noise (Paul Kellet's filter over a seeded
  generator, seeds 1 to 4) mixed in at 5 dB below the clip's RMS.
- `en-timing-01`: four clips joined with 1 s of silence before, 1.5 s between and 1 s
  after; its reference segment times are where each clip was placed.
- Reference transcripts are the sources' own, unchanged (LibriSpeech's are upper case
  and unpunctuated, MLS's lower case and unpunctuated, VCTK's punctuated); the scorer
  normalises both sides before comparing.

Rebuild and compare with the committed files: `node scripts/bakeoff/captions/make-dataset.mjs --check`
(needs ffmpeg and network access to the Hugging Face datasets server).
