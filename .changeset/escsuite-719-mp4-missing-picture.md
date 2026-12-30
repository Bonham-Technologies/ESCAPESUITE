---
"@escapesuite/artist": patch
"@escapesuite/headless-artist": patch
---

MP4 export no longer finishes with black frames when the browser can play a video's sound but not its picture. The export now stops and names the file it could not read, as WebM and GIF export already do, and saves nothing. It also stops when a video becomes unreadable part-way through, instead of leaving the clip out of the rest of the file. A microphone recording with no picture still exports.
