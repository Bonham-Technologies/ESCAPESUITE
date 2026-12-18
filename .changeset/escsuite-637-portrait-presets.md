---
"@escapesuite/artist": patch
"@escapesuite/headless-artist": minor
---

On portrait projects (taller than wide), export sizes such as 720p now mean 720 pixels wide, so 720p of a 1080×1920 project is 720×1280, the usual smaller size for Shorts and Reels. They used to mean the height, which made 720p a narrow 406×720. The Resolution list no longer shows 1080p beside Project when they are the same size, and the File size suggestion offers the new sizes too. A portrait GIF at the default 480p is now 480×854 instead of 270×480, so it is a bigger file. Headless render jobs follow the same rule for `options.resolution`. Landscape and square projects export exactly as before.
