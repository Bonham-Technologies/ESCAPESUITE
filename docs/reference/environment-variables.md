<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Environment Variables

No environment variables are required to build or run any app in this repo. Three optional variables are available:

- `VITE_BUILD_MODE` selects the build target for ESCAPECRAFT and ESCAPEARTIST.
- `VITE_EDITOR_URL` overrides where ESCAPECRAFT sends recordings for editing (default `/artist/`).
- `VITE_ANALYTICS` turns Vercel Web Analytics off in a hosted build (ESCSUITE-608).

```env
# Optional — defaults to a normal web build if unset
VITE_BUILD_MODE=standalone   # produces the offline single-file build

# Optional — defaults to /artist/ if unset
VITE_EDITOR_URL=/artist/     # where CRAFT sends recordings for editing

# Optional — defaults to on if unset or empty
VITE_ANALYTICS=off           # a hosted build with no analytics code (what pnpm build:intranet sets)
```

`VITE_ANALYTICS` is `on` or `off`; unset or empty means `on`, and anything else fails the build
(`scripts/analytics-switch.mjs`). Each app's `vite.config.ts` folds it to a literal, so `off`
drops `@vercel/analytics` from all three apps rather than shipping it inert. It changes nothing in
a standalone build, which never has analytics. Turbo hashes it with `VITE_BUILD_MODE`
(`turbo.json`), so a cached hosted build is never reused for an intranet one or the other way
round. `pnpm build:intranet` sets it to `off` itself (`docs/user/offline.md`).

`pnpm build:standalone` sets `VITE_BUILD_MODE=standalone` and `NODE_ENV=production` itself, so the
offline files rebuild byte for byte (ESCSUITE-509). `VITE_EDITOR_URL`, or a `.env` file in
`apps/craft/` or `apps/artist/`, still changes them. The release builds set neither, so leave both
unset to reproduce a release (`docs/VERIFY.md`, step 6).
