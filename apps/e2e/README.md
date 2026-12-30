# ESCAPE Suite E2E Tests

End-to-end tests for the ESCAPE Suite using Playwright.

**Part of the [ESCAPESUITE monorepo](../../README.md)**

## Overview

This package contains Playwright tests that verify the integration between ESCAPEPLAN, ESCAPECRAFT, and ESCAPEARTIST.

## Running Tests

```bash
# From monorepo root
pnpm test:e2e

# From this directory
pnpm test                # Run all tests
pnpm test:headed         # Run with visible browser
pnpm test:escapeplan     # Test only ESCAPEPLAN
pnpm test:escapecraft    # Test only ESCAPECRAFT
pnpm test:escapeartist   # Test only ESCAPEARTIST
pnpm test:journeys       # Run user journey tests
pnpm test:journeys:headed # Journey tests with visible browser
pnpm test:standalone     # Offline single-file builds (needs pnpm build:standalone)
pnpm test:production     # Production single-origin layout (needs pnpm build:deploy)
pnpm test:perf           # Performance benchmarks (prefer `pnpm perf` from the root)
```

The suite in the Firefox ESR that Mozilla ships is not a Playwright run: see "Firefox ESR" in
[`docs/reference/testing.md`](../../docs/reference/testing.md).

## Linting & Type Checking

```bash
pnpm lint                # from this directory
pnpm --filter=@escapesuite/e2e run lint        # from the monorepo root (or `pnpm lint` for every package)

pnpm typecheck           # from this directory
pnpm --filter=@escapesuite/e2e run typecheck   # from the monorepo root
```

`eslint.config.js` lints `tests/`, `utils/`, `scripts/*.mjs` and the
`playwright*.config.ts` files — Node and browser globals are both available,
since specs run `page.evaluate`/`addInitScript` callbacks against the DOM. It
is part of the root `pnpm lint` and CI's `lint-and-typecheck` job.

`tsconfig.json` type-checks `tests/`, `utils/`, `scripts/*.ts` and the
`playwright*.config.ts` files under `strict`, so a type error in a spec that no
one selected still fails the build. It is part of the root `pnpm -r run
typecheck` and CI's `lint-and-typecheck` job. The `.mjs` scripts are not in it —
they are plain JavaScript, and `pnpm test:scripts` covers the three with logic:
`profile-top.mjs` (the `.cpuprofile` fold), `serve-dist.mjs` (the production-layout
server's rewrite matching) and `perf-report.mjs` (the benchmark merge).

## Test Structure

```
tests/
├── escapeplan/              # ESCAPEPLAN tests
│   ├── landing.spec.ts      # Landing page, tool launches, GitHub links
│   └── components.spec.ts   # Header, theme toggle, footer, legal routes
├── escapecraft/             # ESCAPECRAFT tests
│   ├── recording-flow.spec.ts # Recording features
│   └── components.spec.ts   # Recorder UI
├── escapeartist/            # ESCAPEARTIST tests
│   ├── video-import.spec.ts # Video import functionality
│   ├── timeline-editing.spec.ts # Timeline operations
│   └── components.spec.ts   # Editor panels and dialogs
├── accessibility/           # axe-core audits of each app's states (idle, dialogs, a take, a clip)
├── errors/                  # Permission, export, network, input failures
├── responsive/              # Mobile / tablet / desktop layouts
├── integration/             # Cross-app integration tests
│   ├── host-embedding.spec.ts  # The real iframe host contract (READY, EXPORT_COMPLETE, UPLOAD_RECORDING, SEND_TO_EDITOR)
│   ├── indexeddb-sharing.spec.ts # Same-name-not-same-origin: both dev servers open `video-editor-db`; real cross-app sharing is production/indexeddb-sharing.spec.ts
│   └── workflows.spec.ts   # Each app's own controls on the dev-server layout: recording, export, project save, undo, URL params
├── standalone/              # Offline single-file build tests
│   ├── craft.spec.ts        # ESCAPECRAFT offline build
│   └── artist.spec.ts       # ESCAPEARTIST offline build
├── production/              # Combined single-origin build tests
│   └── indexeddb-sharing.spec.ts # Cross-app IndexedDB (CRAFT ⇄ ARTIST)
├── perf/                    # Performance benchmarks (measure, never assert)
│   ├── preview-playback.spec.ts
│   └── export.spec.ts
└── journeys/                # User journey tests
    └── 01-record-edit-export.spec.ts
```

## User Journey Tests

The `journeys/` directory contains the full-product path, start to finish:

| Journey | Description |
|---------|-------------|
| 01 | Record (CRAFT) → hand off → Edit (ARTIST) → Export a downloaded file |

The journey drives the real pipelines: synthetic camera/screen media feeds the
actual recorder, the recorded bytes are imported into the editor, and the export
is a real WebCodecs encode that ends in a browser download. It runs on Chromium
only, because export needs WebCodecs.

### Running Journey Tests

```bash
pnpm test:journeys           # Run all journey tests
pnpm test:journeys:headed    # Run with browser visible
pnpm test:journeys:ui        # Run with Playwright UI
pnpm report:journeys         # View HTML report
```

Journey tests use extended timeouts (60s per test) and run serially to maintain proper flow state.

## Production-Layout Tests

`tests/production/` runs against the combined build — `pnpm build:deploy` writes
every app into the root `dist/`, exactly as Vercel serves it: ESCAPEPLAN at `/`,
ESCAPECRAFT at `/craft/`, ESCAPEARTIST at `/artist/`. Served on one port, that is
the only setup where the two tools share the `video-editor-db` IndexedDB
database; the dev servers (5174 / 5175) are two origins and never do. The
cross-app IndexedDB tests therefore live here rather than in `integration/`.

```bash
pnpm build:deploy        # from the monorepo root
pnpm test:production     # from this directory (or pnpm test:e2e:production at the root)
pnpm report:production   # view the HTML report
```

`playwright.production.config.ts` starts `scripts/serve-dist.mjs` on port 5190.
That tiny zero-dependency server mirrors `vercel.json`'s rewrites; `npx serve`
cannot — `serve -s` sends `/craft/` and `/artist/` to the ROOT `index.html`, and
a `serve` config with rewrites fixes those two but then 404s on `/`.

## Speech Model Tests (ESCSUITE-607)

`tests/speech-model/` and the specs tagged `@speech-model` need the real Whisper base
model folder, which is never in the repository. Assemble it in the gitignored
`apps/e2e/.speech-model/` first; every file is checked against the SHA-256 in
`apps/artist/src/core/speechModel/manifest.json`:

```bash
node apps/e2e/scripts/speech-model-fixture.mjs              # download (about 80 MB) and verify
node apps/e2e/scripts/speech-model-fixture.mjs --from DIR   # copy a folder you carried instead
node apps/e2e/scripts/speech-model-fixture.mjs --check      # verify only
pnpm build:deploy && pnpm build:standalone                  # from the monorepo root
pnpm exec playwright test --config=playwright.speech-model.config.ts --project=production-chromium
```

`playwright.speech-model.config.ts` greps `@speech-model` and has five projects:
`standalone-chromium` (the offline file, `air-gapped.spec.ts`), `production-chromium`,
`production-firefox` and `production-webkit` (`serve-dist` on port 5190, transcribing with the
network off, plus the network-silence check in Chromium) and `timing-chromium` (ten minutes of
speech in under ten minutes, `retries: 0`). Its global setup fails at once when the folder is
incomplete. The normal, standalone and production configs skip these specs (`grepInvert` and
`tests/speech-model/` ignored), and `changed-specs` never hands them to the cross-browser job:
CI runs them in the `speech-model` job (`docs/reference/ci-cd-pipeline.md`).

## Performance Benchmarks

`tests/perf/` measures; it asserts nothing. A CPU-speed threshold would fail on a
slow runner and pass on a fast one regardless of the code, so a regression shows
up as a number in `perf-report.json`, not as a red test.

```bash
pnpm perf                # from the monorepo root — all seven browser benchmarks, the kit's, and the merged report
pnpm test:perf           # from this directory — the browser benchmarks alone
```

`playwright.perf.config.ts` is deliberately unlike the other configs: Chromium
only, one worker, no retries, and fixed launch args
(`--enable-precise-memory-info --disable-gpu --autoplay-policy=no-user-gesture-required`).
It starts both apps on strict ports — ESCAPEARTIST on 5175, ESCAPECRAFT on 5174 —
with `reuseExistingServer`, so a dev server you already have running is used as-is.

The ESCAPEARTIST specs (`preview-playback`, `timeline-interaction`, `export-*`) run
against one deterministic 12-clip, 13-second scene built by `utils/perf.ts`
from `fixtures/headless/source.mp4` and loaded through the documented integration
API — the fixture is imported once through the media library's real file input,
`GET_STATE` reports the id it was given, and `LOAD_PROJECT` installs a project
whose 14 clips reference it. Nothing was added to the apps to make this possible.

`craft-recording.spec.ts` is the ESCAPECRAFT half, with its plumbing in
`utils/craftPerf.ts` (separate from `utils/perf.ts`, which is the ESCAPEARTIST scene;
the instruments themselves are imported from it, so the two sets of numbers are
comparable). Three benchmarks — a screen take through `WebCodecsRecorder`, a PiP take
through the `Compositor` and MediaRecorder, and an in-page MP4 conversion — each driven
through the recorder's own UI exactly as `tests/escapecraft/mp4-download.spec.ts` drives
one, against `mockSyntheticMedia`'s canvas-and-oscillator capture devices at 1280x720.
Nothing was added to ESCAPECRAFT for them either.

`PERF_PAINTER=raf` swaps `mockSyntheticMedia`'s synthetic source canvas from its default
`setInterval(…, 33)` painter to a `requestAnimationFrame` one (ESCSUITE-86); left unset, the
benchmarks keep the historical painter every existing number was taken under.
`scripts/perf-paired.mjs [rounds=3]` runs the screen-take benchmark alone, alternating the two
painters round-robin, to settle a question about the *recorded frame rate* specifically — see
the ESCSUITE-86 note in the ESCAPECRAFT baseline doc linked below for what it found and why the
default stays `setInterval`.

Everything else is measured from outside the page: `addInitScript` wrappers count
`requestAnimationFrame` callbacks, `VideoEncoder.prototype.encode` calls and (for the
compositor, which never touches `VideoEncoder`) `drawImage` calls whose source is a
`<video>`; a `PerformanceObserver` collects long tasks; and a CDP session supplies
`Performance.getMetrics` and the `HeapProfiler.collectGarbage` that anchors every
heap reading.

`perf-results/` (gitignored) is emptied by the perf project's `globalSetup`
before each run, so a benchmark that fails cannot leave last run's JSON behind
for the report to present as current. `scripts/perf.mjs` — what root `pnpm perf`
actually invokes — then runs both benchmark suites in sequence and **always**
runs `scripts/perf-report.mjs`, which merges whatever exists with the headless
kit's own report into `perf-report.json` at the repo root.
Baseline numbers live in
[docs/performance/2026-09-12-baseline.md](../../docs/performance/2026-09-12-baseline.md)
for ESCAPEARTIST and
[docs/performance/2026-09-17-craft-baseline.md](../../docs/performance/2026-09-17-craft-baseline.md)
for ESCAPECRAFT.

## Test Utilities

The `utils/` directory provides reusable testing utilities:

| Utility | Purpose |
|---------|---------|
| `accessibility.ts` | axe-core runner, focus order and visibility checks |
| `error-mocks.ts` | Permission denial, offline/slow network, codec failures |
| `indexeddb.ts` | IndexedDB management |
| `media-mocks.ts` | Inert media stubs plus `mockSyntheticMedia` (real canvas/audio streams) |
| `perf.ts` | The ESCAPEARTIST benchmark scene, the measured windows, and the result JSON |
| `craftPerf.ts` | The ESCAPECRAFT benchmark takes: capture size, the recording windows, the MP4 conversion |
| `viewports.ts` | Shared viewport sizes |

There are no auth, billing or licensing utilities: the apps have no accounts,
no subscriptions and no gates, so tests just navigate and use them.

See also: [Standalone Test Battery](../../docs/STANDALONE-TEST-BATTERY.md) for manual testing checklists.

## CI Behavior

The CI workflow is optimized to balance thoroughness with speed:

### Default Behavior
- The **full suite runs on every PR and on every push to `main`/`dev`** — one
  `e2e` job, journey test included (it is chromium-only and adds ~2 min)
- The standalone suite runs in the `standalone` job, against the same offline
  bundles that job builds and publishes
- The production-layout suite runs at the END of that same job, against the
  combined `dist/` (`pnpm build:deploy` clobbers `apps/*/dist`, so it has to come
  after the standalone artifact upload and the standalone suite)
- Playwright browsers are cached to speed up runs
- Concurrent runs are cancelled when new commits are pushed
- E2E is skipped for Dependabot PRs
- The `perf` job runs `pnpm perf` separately. It is `continue-on-error: true` and
  is not one of `ci-status`'s dependencies — it publishes numbers, it never gates

### CI Optimizations
| Optimization | Benefit |
|--------------|---------|
| Concurrency control | Cancels duplicate runs on new pushes |
| Combined lint + type-check | Saves ~30s runner setup |
| Playwright browser caching | Saves ~1min per E2E job |
| E2E runs on `main` too | Warms the browser cache PR branches restore from |
| Standalone build + E2E in one job | One build serves the artifact and the tests |

### Playwright Install Resilience
The browser download and the apt system-dependency install are separate steps,
each with a plain-bash retry. The browser download is capped at
`timeout-minutes: 8` with one retry; `playwright install-deps` runs through
`scripts/playwright-install-deps.sh`, which makes up to 4 attempts (each
`apt-get update` first, each bounded on its own with `timeout`), 60, 120 and
240 s apart, inside `timeout-minutes: 29` (ESCSUITE-552, ESCSUITE-583). A
stalled apt run fails that attempt instead of burning the whole job timeout,
and if every attempt fails the job summary says it is a CI infrastructure
failure, not a test failure. See `docs/reference/ci-cd-pipeline.md`.

### Test Configuration
- Tests run against development servers started by Playwright
- No environment variables are required: the apps have no backend

## Configuration

The `playwright.config.ts` configures:
- **Browsers**: Chromium in CI; Chromium + Firefox + WebKit locally
- **Base URLs**: localhost:5173, 5174, 5175 for each app
- **Web Servers**: Auto-starts all three dev servers

The `playwright.standalone.config.ts` serves the pre-built single-file bundles
from `apps/craft/dist` and `apps/artist/dist` on ports 5184 / 5185, so run
`pnpm build:standalone` before `pnpm test:e2e:standalone`.

The `playwright.production.config.ts` serves the combined root `dist/` on port
5190 (chromium only), so run `pnpm build:deploy` before `pnpm test:e2e:production`.

## Writing Tests

```typescript
import { test, expect } from '@playwright/test';

test('should load ESCAPEPLAN', async ({ page }) => {
  await page.goto('http://localhost:5173');
  await expect(page).toHaveTitle(/ESCAPE Suite/);
});

// CI-only test
test('@smoke should show landing page', async ({ page }) => {
  await page.goto('http://localhost:5173');
  await expect(page.locator('h1')).toBeVisible();
});
```

## Viewing Reports

```bash
# Generate and open HTML report
pnpm report
```

Reports are also uploaded as artifacts in GitHub Actions.

## Prerequisites

- All three apps must be running (Playwright auto-starts them)
- Chromium browser (installed via `pnpm exec playwright install chromium`)

## ESCAPE Suite

| App | Port | Package |
|-----|------|---------|
| ESCAPEPLAN | 5173 | @escapesuite/plan |
| ESCAPECRAFT | 5174 | @escapesuite/craft |
| ESCAPEARTIST | 5175 | @escapesuite/artist |
