---
"@escapesuite/artist": patch
---

Deleting a clip and quickly undoing it while the preview is still loading another file no longer leaves that clip blank in the preview: the preview used to let go of the clip's file just as the undo brought the clip back. Leaving the editor while a file is still loading also no longer keeps that file held in the browser's memory.
