---
'@escapesuite/artist': patch
---

Importing a video, opening a saved project or finishing an export no longer leaves a hidden player behind that keeps asking for a file the editor has already let go of. Those attempts showed up in the browser's developer tools as a run of failed `blob:` requests, which looked like the editor was trying to fetch something; nothing ever left your machine, and now the requests stop too.
