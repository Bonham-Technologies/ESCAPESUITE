# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

ESCAPEPLAN is the landing page and hub for the ESCAPE Suite - a collection of client-side media
creation tools. It's a static site: a landing page plus legal pages. It has no accounts, no
authentication, and no backend — it just links out to ESCAPECRAFT and ESCAPEARTIST.

**Monorepo Location**: `apps/plan` in the ESCAPESUITE monorepo.

## Build Commands

Run from monorepo root using pnpm:

```bash
pnpm dev:plan            # Start development server (localhost:5173)
pnpm build:plan          # Production build
pnpm test --filter=@escapesuite/plan    # Run tests
pnpm lint                # Lint all apps including plan
```

Or from this directory:

```bash
pnpm dev                 # Start development server
pnpm build               # TypeScript check + Vite build
pnpm test:run            # Run tests
pnpm lint                # Run ESLint
```

## Architecture

### Tech Stack
- **React 19** with TypeScript
- **Vite** for bundling
- **React Router** for client-side routing
- **Vercel Analytics** for usage tracking

### Error boundary (ESCSUITE-219)
`main.tsx` builds its own root (no `bootstrapApp()`, which has no hook for `<BrowserRouter>`), so it mounts the shared `ErrorBoundary` (`@escapesuite/shared/components`) itself: inside `<BrowserRouter>` (the fallback's Reload keeps the route) and around `<App />`, with `GatedAnalytics` outside it. A render-time throw on any route shows the shared panel with a Reload button instead of a blank page. No `onError` is passed: the hub holds nothing live to release. Pinned by `src/main.test.tsx` (`main.tsx` itself is coverage-excluded).

### Project Structure
```
src/
├── main.tsx              # Entry point
├── entry-server.tsx      # Build-time pre-render of every page (ESCSUITE-555; docs/reference/escapeplan.md)
├── App.tsx                # Routes (/, /privacy, /terms, /limitations)
├── index.css              # Global styles and CSS variables
├── components/
│   ├── HubPage.tsx        # Shows a page whose script is a chunk of its own, once it is loaded
│   └── Layout/            # Header and Layout components
├── utils/
│   └── themeStorage.ts    # Theme persistence utilities
├── lib/
│   ├── launch.ts          # Tool URLs + "launch tool"/"offline build downloaded" analytics events
│   ├── pages.ts           # Loads each page's own script (ESCSUITE-673; docs/reference/escapeplan.md)
│   ├── pageChunks.ts      # Build check: every page has a script of its own; preloads
│   ├── sitemap.ts         # sitemap.xml the build writes from the route list (ESCSUITE-457)
│   ├── sitemap-lastmod.json # each hub page's <lastmod>; `pnpm sitemap:stamp` (ESCSUITE-490)
│   └── analytics.ts       # Vercel Analytics tracking
└── pages/
    ├── Home.tsx            # Landing page — links to ESCAPECRAFT and ESCAPEARTIST
    ├── Legal/              # Privacy and Terms pages
    └── Limitations/        # Known limitations page and its sourced list
```

`Layout.tsx` renders a visually hidden "Skip to main content" link as its first child on every
route — the first Tab stop, pointing at `<main id="main" tabindex="-1">`, whose focus it moves
itself rather than leaving the jump to the browser's fragment navigation (ESCSUITE-214).

## Routes

| Path | Component | Description |
|------|-----------|-------------|
| `/` | Home | Landing page linking to ESCAPECRAFT and ESCAPEARTIST |
| `/privacy` | Privacy | Privacy policy |
| `/terms` | Terms | Terms of use |
| `/limitations` | Limitations | Known limitations and how to check your recordings stay on your device (ESCSUITE-402; see `docs/reference/escapeplan.md`) |
| `/docs`, `/docs/<name>` | Docs/DocPage | The repo's `docs/user/*.md`, rendered at build time (ESCSUITE-558; see `docs/reference/escapeplan.md`) |

Any other path shows the not-found page (`pages/NotFound`), which links home, CRAFT and ARTIST;
the hosted site answers it with status 404. `src/routes.ts` is the route list, and `vercel.json`
must rewrite exactly those paths (ESCSUITE-455; see `docs/reference/vercel-deployment.md`).

## Tool Integration
In development, tools run on separate ports:
- ESCAPEPLAN: localhost:5173
- ESCAPECRAFT: localhost:5174
- ESCAPEARTIST: localhost:5175

In production (Vercel), all tools are on the same domain:
- `/` → ESCAPEPLAN
- `/craft/` → ESCAPECRAFT
- `/artist/` → ESCAPEARTIST

`src/lib/launch.ts` resolves the right URL per environment and fires a "tool launched" analytics
event before navigating.

### Analytics
- Vercel Analytics via `@vercel/analytics`, **in the hosted build only** — see the root
  `CLAUDE.md`'s "Vercel Analytics" for the `BUILD_MODE === 'saas'` gate and why the standalone
  build ships no analytics runtime at all.
- Custom events in `src/lib/analytics.ts`:
  - `Tool Launched` (with tool: craft/artist) — `trackToolLaunch()` in `lib/launch.ts`, the
    `onClick` of the hero and tools-section links to `/craft/` and `/artist/` on `Home.tsx`
    (plain links, so they work before the script runs or without it: ESCSUITE-678)
  - `Offline Build Downloaded` (with an optional `tool: craft/artist`) — `trackOfflineDownload()`
    in `lib/launch.ts`, wired to the `onClick` of three anchors on `Home.tsx`: the hero's
    secondary "All downloads" link (no `tool` — it names no single app, and points at GitHub's
    bare `/releases/latest` listing) and the open-source section's two primary per-app links,
    "Download ESCAPECRAFT" and "Download ESCAPEARTIST" (`tool: 'craft'` / `'artist'`
    respectively). Those two point at `CRAFT_OFFLINE_BUILD_URL` / `ARTIST_OFFLINE_BUILD_URL` — the
    umbrella GitHub Release's stable `ESCAPECRAFT-latest.html` / `ESCAPEARTIST-latest.html`
    assets — rather than the bare releases listing, because that listing can resolve to a
    per-package release (`@escapesuite/shared@…`, the headless-artist kit, …) with no offline
    build attached at all; see the root `CLAUDE.md`'s "Release" / "Standalone Release" for how
    `release.yml` and `standalone-release.yml` keep `/releases/latest` itself pointed at the
    umbrella release (ESCSUITE-195). All three anchors are `target="_blank"`, so there is no race
    between firing the event and the browser following the link

## Design and themes

The hub is built on the Bonham Technologies design system, with ESCAPE Suite's own accent (teal)
and motif (the frame). Tokens are CSS variables in `src/index.css`: Night in `:root` (the default)
and Daylight in `:root[data-theme="light"]`, switched by the shared theme module. Use the tokens,
never hardcoded colours; orange (`--signal-fill`) is for the one primary button per view. Rules
and token list: `docs/reference/escapeplan.md` § Design (ESCSUITE-493).

## Key Constraints

- Light/dark theme support with external theme API (`window.ESCAPE_THEME`)
- No environment variables are required — this app has no backend or auth dependencies
