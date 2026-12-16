---
"@escapesuite/plan": patch
---

The offline guide's "What differs from Vercel" list now says how nginx, Caddy and Apache answer unusual spellings of a path (an encoded slash, a path ending in `.` or `..`, a path above the root, control characters), and that none of them serves a page under another page's headers.
