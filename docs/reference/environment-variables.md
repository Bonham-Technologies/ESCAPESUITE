<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Environment Variables

No environment variables are required to build or run any app in this repo. Two optional variables are available:

- `VITE_BUILD_MODE` selects the build target for ESCAPECRAFT and ESCAPEARTIST.
- `VITE_EDITOR_URL` overrides where ESCAPECRAFT sends recordings for editing (default `/artist/`).

```env
# Optional — defaults to a normal web build if unset
VITE_BUILD_MODE=standalone   # produces the offline single-file build

# Optional — defaults to /artist/ if unset
VITE_EDITOR_URL=/artist/     # where CRAFT sends recordings for editing
```

`pnpm build:standalone` sets `VITE_BUILD_MODE=standalone` and `NODE_ENV=production` itself, so the
offline files rebuild byte for byte (ESCSUITE-509). `VITE_EDITOR_URL`, or a `.env` file in
`apps/craft/` or `apps/artist/`, still changes them. The release builds set neither, so leave both
unset to reproduce a release (`docs/VERIFY.md`, step 6).
