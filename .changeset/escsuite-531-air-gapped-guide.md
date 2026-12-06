---
"@escapesuite/plan": patch
---

The Known limitations page has a new section for computers with no network: the offline files record, edit and export with the network off, Transcribe to captions and Translate captions work there only if the browser's model was installed before disconnecting, and in Chrome, Edge and other Chromium-based browsers every file opened from disk shares one origin (tested in Chromium; Firefox and Safari are not tested and may keep each file's storage separate, so assume it applies unless you have checked your browser). It links to the new Air-gapped deployment guide.
