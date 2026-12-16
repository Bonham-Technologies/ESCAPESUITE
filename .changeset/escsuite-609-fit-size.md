---
"@escapesuite/artist": minor
"@escapesuite/headless-artist": minor
---

ESCAPEARTIST's export now shows how big a WebM or MP4 file will be before you export, and can make it fit a size. Under Advanced options, choose File size: under 10, 25 or 100 MB, or a size of your own. The editor then picks the quality for you so the file comes in at or under that size, which helps with email attachments and upload limits. If the size is too small for the chosen resolution, the dialog says so and offers a lower resolution that fits; it never saves a file that is too big. The headless render kit accepts the same choice as `options.fitUnderBytes` in a job file; job files without it render exactly as before.
