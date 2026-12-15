---
"@escapesuite/craft": patch
---

Converting a recording to MP4 no longer waits forever when its separate webcam file is empty or damaged in a way the browser cannot report. After about 15 seconds ESCAPECRAFT gives up on the webcam, finishes the MP4 with the screen alone and tells you the camera was left out.
