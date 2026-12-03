---
'@escapesuite/plan': patch
'@escapesuite/craft': patch
'@escapesuite/artist': patch
---

The hosted site at escapesuite.tech now runs only the scripts it was built with. Its Content-Security-Policy used to let any inline script run on its pages; each page now names its own scripts by fingerprint, so a script that found its way into a page some other way is refused by the browser. Nothing changes in how the hub, ESCAPECRAFT or ESCAPEARTIST look or work.
