---
"@escapesuite/plan": minor
"@escapesuite/craft": minor
"@escapesuite/artist": minor
"@escapesuite/shared": minor
---

Teams that host ESCAPE Suite on their own internal web server can now build it with no analytics code at all: `pnpm build:intranet` gives the hub, ESCAPECRAFT and ESCAPEARTIST on one address, with recording, "Open in Editor", editing, export and offline use after the first visit working as on the hosted site, and nothing sent anywhere but that server. It also writes ready-made nginx, Caddy and Apache settings that send the hosted site's security headers, and `pnpm verify-headers` checks that your server really sends them.
