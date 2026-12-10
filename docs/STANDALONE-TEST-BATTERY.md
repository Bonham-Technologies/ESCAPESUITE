# Offline (Standalone) Build Test Battery

This document is a manual test battery for the ESCAPESUITE **offline single-file build** —
ESCAPECRAFT and ESCAPEARTIST built with `VITE_BUILD_MODE=standalone` so each app compiles to one
self-contained HTML file that runs fully air-gapped, with no server, no accounts, and no network
requests.

## Step 1: Build Standalone Versions

From the monorepo root:

```bash
pnpm build:standalone
```

Or build one app at a time:

```bash
cd apps/craft && pnpm build:standalone
cd apps/artist && pnpm build:standalone
```

## Step 2: Verify Build Output

```bash
# Single HTML file with all assets inlined
ls -la apps/craft/dist/index.html
ls -la apps/artist/dist/index.html
```

## Step 3: Serve Locally for Testing

Using Vite preview:
```bash
cd apps/craft && pnpm exec vite preview --port 5184
cd apps/artist && pnpm exec vite preview --port 5185
```

Or exactly what `playwright.standalone.config.ts` runs, from `apps/e2e` (it has no Vite
config, so neither app's `base`, plugins or preview settings apply; both share it as their
project root, so `--bypass-lock` lets the second start under Vite 8.4):
```bash
cd apps/e2e && pnpm exec vite preview --outDir ../craft/dist --port 5184 --strictPort --bypass-lock
cd apps/e2e && pnpm exec vite preview --outDir ../artist/dist --port 5185 --strictPort --bypass-lock
```

Or open directly in browser (fully offline, `file://` origin):
- `file:///.../apps/craft/dist/index.html`
- `file:///.../apps/artist/dist/index.html`

## Step 4: Run Automated E2E Tests

```bash
cd apps/e2e && pnpm exec playwright test --config=playwright.standalone.config.ts
```

## Step 5: Manual Verification Checklist

#### ESCAPECRAFT (http://localhost:5184/ or file://)
- [ ] App loads with no network requests (check DevTools Network tab)
- [ ] Recording UI shows correctly
- [ ] Source selection (screen/webcam) works
- [ ] Start/stop a recording and confirm it plays back
- [ ] Follows the OS colour scheme (light and dark) — there is no in-app theme toggle
- [ ] "Download WebM" produces a valid WebM file, instantly (no progress, no conversion)
- [ ] "MP4" converts in the page: the row shows a phase and a percentage while it runs, and the file that lands is a playable `.mp4` (H.264 + AAC)
- [ ] Cancelling a conversion returns the row to idle, writes no file, and says nothing in the header
- [ ] While one conversion runs, every other row's MP4 button is disabled and says why
- [ ] Switching to another tab mid-conversion does not stall or cancel it
- [ ] In a browser without WebCodecs the MP4 button is visible, disabled, and gives its reason; the WebM download still works
- [ ] Opened from `file://`, the header's "Open Editor" and every row's "Open in Editor" are visible but disabled, with the visible reason "Download this recording's WebM and import it into the offline ESCAPEARTIST file." (no error page opens); served over http (`vite preview`, any static server, an intranet share) the offline build shows the same disabled buttons and the same reason, because it has no absolute editor address (ESCSUITE-221, 259)

#### ESCAPEARTIST (http://localhost:5185/ or file://)
- [ ] App loads with no network requests (check DevTools Network tab)
- [ ] Editor UI shows correctly
- [ ] Import/upload button visible and works
- [ ] Timeline component renders
- [ ] Preview area displays
- [ ] Add a clip, trim it, and confirm the change reflects in preview
- [ ] Export button works and produces a valid WebM/MP4 file
- [ ] Follows the OS colour scheme (light and dark) — there is no in-app theme toggle

## Offline Operation Test

1. Build standalone version
2. Disconnect from the internet
3. Open the HTML file (double-click, or `file://` in the browser)
4. App should work completely offline — record, edit, and export all function
5. No network requests should fail (DevTools Network tab should be empty aside from the initial
   file load)

`apps/e2e/tests/standalone/air-gapped.spec.ts` runs this in Chromium with the browser context
offline (ESCSUITE-531). What works on a disconnected network, per browser, and what needs a
download first: [Air-gapped deployment](user/offline.md).

## Single-File Sanity Check

1. Build standalone version
2. Verify `dist/index.html` is the only file needed
3. File should contain all JS/CSS/assets inlined (no external `<script src>` or `<link href>`
   pointing outside the file)
4. File should work when opened directly (`file://`) and when copied to another machine

## Privacy note for the offline build

Under `file://`, Chromium gives every local HTML file the same origin, so another HTML file opened from disk in the same browser profile can read the recordings and projects the offline ESCAPECRAFT and ESCAPEARTIST keep in IndexedDB. The same shared origin is what lets a recording flow from a downloaded ESCAPECRAFT file to a downloaded ESCAPEARTIST file. The hosted deployment does not have this property, because its origin is its own. The mitigation is the ordinary one: open only HTML files you trust, or keep the offline tools in a separate browser profile. Firefox and Safari are not tested and may keep each local file's storage separate; until you have checked yours, assume the same applies (`docs/user/offline.md`, "The shared `file://` origin").

## Cleanup

Kill background preview servers:
```bash
pkill -f "vite preview"
```

## CI/CD Integration

The standalone E2E tests run automatically via:
```bash
pnpm test:e2e:standalone
```

This uses the pre-configured `playwright.standalone.config.ts`, which expects pre-built dist
files and serves ESCAPECRAFT on port 5184 and ESCAPEARTIST on port 5185.
