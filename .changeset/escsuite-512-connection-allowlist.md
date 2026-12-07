---
"@escapesuite/plan": patch
---

The Known limitations page's "Check it yourself" section now shows how to see the `Connection-Allowlist` header that escapesuite.tech sends with ESCAPECRAFT and ESCAPEARTIST, with a `curl -I` line to read it. In Chrome, Edge and other Chromium browsers (version 152 and later) that header makes the browser refuse any connection the hosted apps try to open to another site, including links, WebRTC and DNS prefetching, which the Content-Security-Policy does not cover. Firefox and Safari ignore it.
