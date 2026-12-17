---
"@escapesuite/artist": patch
---

With a speech model folder in use, "Stop transcribing" no longer disappears while a transcription checks the model's files again. That check happens after a Stop that took more than two seconds, on the next "Transcribe to captions", and can take a few seconds. The status line now says which file it is checking, the Stop button stays, and pressing it ends the transcription at once without adding captions.
