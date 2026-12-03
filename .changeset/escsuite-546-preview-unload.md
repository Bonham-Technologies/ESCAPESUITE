---
'@escapesuite/artist': patch
---

Removing the last clip of a video or audio file from the timeline, or leaving the editor, no longer leaves the preview's player briefly pointing at a file the editor has already let go of. That gap could show up in the browser's developer tools as a failed `blob:` request; nothing ever left your machine, and the preview looks and plays the same.
