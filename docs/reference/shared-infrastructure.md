<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Shared Infrastructure
- **pnpm workspaces**: Efficient dependency management with shared packages
- **Turborepo**: Cached builds, parallel execution, smart rebuilds
- **IndexedDB Database**: CRAFT and ARTIST share `video-editor-db` for seamless data transfer.
  The connection is shared through one cached open in `getDB()` (`packages/shared/src/storage`) and
  reopens itself after the browser closes it (Clear site data, an eviction), closing itself for a
  version change or a delete from another tab rather than blocking it (ESCSUITE-226).
  A `videos` or `thumbnails` row holds its bytes as a `Blob`, or, where the browser refuses to
  store one (WebKit's ephemeral sessions: Safari Private Browsing and every Playwright WebKit
  context), as `bytes: ArrayBuffer` plus `type` (ESCSUITE-397). Read a row through `getVideo`,
  `getThumbnail` or `storedBlob()`/`storedBlobSize()`, never `row.blob`, and write one through
  `storeVideo`, `storeThumbnail` or `writeStoredBlob()`.
  Where the browser will not open the database at all (site data blocked, Firefox's "Never
  remember history", storage denied by policy or to an embed), `indexedDB.open` throws or its
  request fails; `getDB()` remembers that error, so `isStorageUnavailable(error)` (read through
  `error.cause ?? error`) tells a refused open from a read or write that failed once open. A
  `VersionError` or `QuotaExceededError` is not counted. Nothing is cached, so the next call asks again (ESCSUITE-414).
- **Persistent storage** (`packages/shared/src/storage/persistence.ts`, ESCSUITE-468): the
  database is best-effort storage the browser may delete without asking (storage pressure; in
  Safari, script-written data after seven days of browser use with no interaction with the site).
  `requestStoragePersistence()` calls `navigator.storage.persist()` at most once per page load and
  then re-reads `navigator.storage.persisted()`; `readStoragePersisted()` only reads. Both answer
  `false`, never throw, where the API is missing, rejects or throws. Call the request only after a
  save has been written, never on load (Firefox prompts, and wants a user action first): CRAFT
  after a take is stored (`useRecordingSave`), ARTIST after an import (`VideoUploader`) and after
  Save Project (`useProjectActions`). `useStoragePersisted()` (`@escapesuite/shared/hooks`) reads
  on mount and re-renders on every re-read (only the newest read publishes, so a late mount read
  cannot overwrite a save's); both apps show `storagePersistenceMessage()`: CRAFT under the
  Recordings list once it holds a take (CRAFT shows no storage figure), ARTIST beside the storage
  figure in the media library's storage bar. A granted request exempts the origin from storage-pressure eviction; MDN
  does not say it exempts it from Safari's seven-day rule, and the Limitations page says so.
- **Wiped-storage warning** (`packages/shared/src/storage/wipedStorage.ts`, ESCSUITE-730): a strip
  under both apps' headers (`StorageWipedNotice`) when the browser deleted the site's storage since
  the last visit, as the DISA Chrome STIG's `DefaultCookiesSetting: 4` does on every close. No API
  says so: `persist()`, `persisted()`, the quota, the `persistent-storage` permission, storage
  buckets and `cookieStore` answer the same with and without that setting (measured in Chromium
  159). But the HTTP cache survives it. A script at the top of each app's `index.html` leaves a
  note in localStorage (`escapesuite-storage-note`: `kept`, `fresh` or `wiped`), before a second tab or a
  reload can find the page in the cache, and `bootstrapApp()` calls `checkForWipedStorage()`. A page the browser
  already had (its navigation entry's `transferSize` is under its `encodedBodySize`: a cached copy
  or a 304) with no note and without the app's own offline worker in charge means the note was
  deleted. The hub's worker covers the apps too and comes back with a visit to the hub, so it proves
  nothing. The note then stays `wiped`, and both apps warn, until **Dismiss**.
  - **The two-second wait**: when a first visit opens several tabs at once, a later one can find the
    page in the cache before the first one's note has reached it (about 1 in 100 in Chromium under
    load). The tab that had the page from the network leaves `fresh`, and a tab that found no note
    waits two seconds and stays quiet if it hears that. Open tabs follow the note: one that warns
    makes the others warn, and dismissing it in one dismisses it in all (it leaves `fresh`
    too, so a tab still waiting does not warn again). A test that expects no warning has to wait
    longer than that before it looks.
  - **What it cannot see**: the first visit; the first one after a deployment (a new page is not in
    the cache); a file opened from disk (`file://` has no HTTP cache); a server that sends
    `no-store` or no validator; a browser that clears its cache too; a wipe where the page is
    left or reloaded before the two seconds are up, or where another tab opens a page the browser
    had no copy of in that time (one app visited before, the other not). All of these stay quiet.
  - **What else sets it off**: anyone who clears the site's data but not the cached files, and
    Safari's seven-day clean-up. The data did go, so the wording allows for both.
    Someone who came with the site's storage blocked, then allowed it, is warned once for nothing.
  - Inside a frame it leaves the note and never warns: that is the host page's business.
  - `tests/production/storage-wiped-warning.spec.ts` checks it on every PR, and
    `tests/stig/storage.spec.ts` under the real policy in the Nightly.
- **Single-file Builds**: `vite-plugin-singlefile` inlines all assets into one HTML file,
  but not a Web Worker — ESCAPEARTIST's `decodeWorker` needs a second mechanism
  (`isSingleFileBuild`, `apps/artist/singleFileBuild.js`, read by `apps/artist/vite.config.ts`)
  that inlines it as a blob URL for the headless and standalone targets specifically (both run
  from `file://`, where Chromium blocks a separate worker script) and fails the build if any
  `.js` file survives inlining; the hosted build keeps the worker as an ordinary fetchable
  chunk. ESCSUITE-153: before this predicate existed, the standalone build checked only
  `VITE_HEADLESS` here and shipped an un-inlined `decodeWorker-*.js` the release never attached.
  The standalone HTML also carries the hosted deployment's `rel="canonical"` and `og:url`/
  `og:image` tags, pointing at `https://escapesuite.tech` — nothing in the single-file bundle
  requests either URL, so this is harmless to the offline guarantee (ESCSUITE-177 n2), just an
  odd-looking artefact of reusing the same `index.html` template for both targets.
- **Shared dialog behaviour**: `useDialogBehaviour` (`packages/shared/src/hooks`, imported
  as `@escapesuite/shared/hooks`) is the single modal keyboard implementation — initial
  focus, the Tab/Shift+Tab trap, Escape-to-close and focus restored to the opener — used by
  CRAFT's two modals and all five of ARTIST's (export, shortcut sheet, project-load, session
  restore, the resolution-change confirm). Escape's *meaning* is per dialog, not inherited: the
  hook calls whatever it is handed, and ARTIST's session-restore prompt hands it a no-op because
  declining discards this tab's own (or the legacy) saved session — another tab's is left where it is
  since ESCSUITE-306, because the tab may only be discarded, not gone. See each app's CLAUDE.md
  "Dialogs" note
- **Single-key shortcuts switch** (ESCSUITE-663, WCAG 2.1.4): `utils/singleKeyShortcuts.ts` keeps
  one switch per tool in `localStorage` (`escapecraft-single-key-shortcuts`,
  `escapeartist-single-key-shortcuts`: `off`, or absent for on), and in memory where storage is
  blocked. `singleKeyIsOff(tool, event)` is the one question a key listener asks;
  `useSingleKeyShortcuts(tool)` gives a component the state and `hint(label, key)`, and
  `SingleKeySwitch` is the control
- **Shared accent and corners** (`packages/shared/src/theme/tokens.css`, ESCSUITE-544): the design
  system's teal (`--suite-accent`, `--suite-accent-hover`), the ink on it
  (`--suite-accent-on-fill`), the accent for parts that are dark in both themes
  (`--suite-accent-on-dark`), the deep teal for what lies on neither theme's surface, such as a
  frame over somebody's picture (`--suite-accent-deep`), and `--suite-radius` (0), with the light
  values under `:root[data-theme="light"]`. Each app's stylesheet starts with
  `@import '@escapesuite/shared/theme/tokens.css'` and maps its own names onto them; every other
  colour is the app's own. Each app's `themeTokens.test.ts` pins the mapping, and the tools' pin
  the contrast on their surfaces too. `scripts/css-custom-properties.test.mjs` (`pnpm test:scripts`)
  fails when a stylesheet reads a custom property that neither the app nor this package defines,
  a `var()` with a fallback included (ESCSUITE-662)
- **Shared error boundary**: `ErrorBoundary` (`packages/shared/src/components`), available as
  `@escapesuite/shared/components` for a host app, is the one React error boundary for all three
  apps. `bootstrapApp()` mounts it around `<App />` for CRAFT and ARTIST; ESCAPEPLAN, which
  builds its own root, mounts it itself in `main.tsx` inside `<BrowserRouter>` (so Reload keeps
  the route) and around `<App />`, with no `onError` (ESCSUITE-219). A
  render-time throw anywhere below it shows one minimal,
  accessible fallback panel instead of unmounting the whole app to a blank page, and calls an
  optional `onError(error, info)` — the one hook a host app has for releasing anything a crash
  would otherwise leave dangling. CRAFT's disposes a live recorder; ARTIST's is a documented
  no-op; PLAN passes none. See each app's CLAUDE.md

  would otherwise leave dangling. CRAFT's disposes a live recorder; ARTIST's stops an export in
  flight through `disposeLiveExport()` (ESCSUITE-220). See each app's CLAUDE.md
- **Screen wake lock** (`packages/shared/src/utils/screenWakeLock.ts`, ESCSUITE-474):
  `holdScreenAwake({ signal?, onChange? })` (`@escapesuite/shared/utils`) asks `navigator.wakeLock`
  for a `screen` lock and returns `{ release() }`. Best effort: a missing API, a refused or
  throwing request, or a hidden page at call time does nothing and never throws. The browser drops
  the lock whenever the page is hidden, so the hold requests again on `visibilitychange` to
  visible while it is not released; a request still in flight when the page comes back is
  asked again once it settles without a live lock. `release()` is idempotent, removes the listeners, and a lock
  whose request resolves after `release()` is released at once, so none outlives its job. `signal`
  releases on abort (a cancelled job); `onChange(held)` reports only a lock actually held, which is
  what the export dialog's status line reads. Users: ARTIST export and transcription, CRAFT while
  recording. Out of scope: OS sleep on lid close. The Known limitations page says the lock only
  holds while the ESCAPECRAFT tab is visible. e2e stubs it on `WakeLock.prototype.request` where
  that exists (WebKit rejects an instance stub), else defines `navigator.wakeLock`.
- **Choosing a microphone** (`packages/shared/src/media/`, `@escapesuite/shared/media`,
  ESCSUITE-515): `namedCaptureDevices(devices, kind)` (the browser's named devices of one kind as
  picker options, without Chromium's `default`/`communications` stand-ins), `microphoneConstraints(
  deviceId, voiceProcessing)` (the exact device, or none, with echo cancellation, noise suppression
  and automatic gain together) and `isMissingDeviceError` (a gone device, read through `cause`).
  ESCAPECRAFT's Sources panel (`apps/craft/src/core/captureDevices.ts`, ESCSUITE-511) and
  ESCAPEARTIST's voice-over (`apps/artist/src/core/voiceOver.ts`) both use them, so the two apps
  choose microphones the same way; each remembers its own choice under its own key
- **Network readout** (`packages/shared/src/network/`, `NetworkReadout` in
  `@escapesuite/shared/components`, ESCSUITE-529): CRAFT's Recording Tips and ARTIST's keyboard
  shortcuts sheet show, live, "This session: N requests, all to this site" (or "to K sites"; "0
  requests" from the offline file), a native `<details>` listing each host with its count, the
  Vercel Web Analytics share named (`/_vercel/insights/` on this site, or `va.vercel-scripts.com`),
  and "Blocked attempts: N (hosts)". `startNetworkWatch()` runs in `bootstrapApp()` before the
  first render: a `PerformanceObserver` for `resource` entries with `buffered: true` (so it counts
  from page load; the document's own `navigation` entry is not counted), a capture-phase
  `securitypolicyviolation` listener, which is not buffered, and a `ReportingObserver` for
  `csp-violation` reports with `buffered: true`, so an attempt refused while the page was still
  loading counts where the browser keeps those reports (Chromium does); per address the source
  that heard more attempts gives the count, so one attempt heard both ways counts once. Chromium
  lists a refused `<img>`, `<script src>` or `<link rel=stylesheet>` as a resource entry though
  nothing left the machine, usually of zero duration but not always (0.1 to 0.5 ms are seen), so
  duration decides nothing. No directive of the shipped policies admits another site's host (revisit
  this if one ever does), so `networkLog.ts` counts no entry for
  another site's address that a violation named (fragment and userinfo aside; an origin-only report
  matches nothing) as a request, whichever arrives first. This site's own addresses always stay
  requests: Chromium reports a refused redirect under the first, same-origin address, which the
  request did reach, so that blocked attempt is named after this site's host. Blocked attempts come
  from violations only (a `<head>` stylesheet can leave two entries for one violation); events
  count repeats of one address, the Reporting API sends one report for them, so repeats refused
  before the watch started count once. Only http(s) and ws(s) addresses count;
  `data:`, `blob:`, `about:`, `file:` and CSP keywords (`inline`, `eval`) never leave the machine and
  are skipped, as are report-only violations. A connection the hosted `Connection-Allowlist`
  refuses (ESCSUITE-512, Chromium only; `docs/reference/vercel-deployment.md`) raises no
  `securitypolicyviolation` and, with no `report-to`, no report either, so it is not a blocked
  attempt here. For `fetch`, WebSockets and subresources the CSP is asked first and reports as
  usual; what the readout misses is a link to another site and any redirect, which the allowlist
  refuses before the CSP sees where it points, even one to another site the CSP would have
  refused: the first request counts as one to this site, and no blocked attempt is counted (the
  hub's `/limitations#network-readout` says so).
  `apps/e2e/tests/production/network-readout.spec.ts` pins that Chromium case, and strips the
  header for its CSP redirect case, which is what Firefox and Safari show. Its links go to the hub's `/limitations#network-readout`
  and `#check-it-yourself` in a new tab; the offline file links to `https://escapesuite.tech`
  (`limitationsUrl()` in `@escapesuite/shared/config`) since a root path there is a file path. It
  makes no request itself. What it cannot see (WebSockets, workers' and other windows' own
  requests, the service worker's precache, the browser and extensions) is the Limitations page's
  `network-readout` entry. Pinned by the unit tests beside it,
  `apps/e2e/tests/production/network-readout.spec.ts` (hosted: count, live update, analytics
  named, a blocked cross-origin fetch, a blocked image, a stylesheet refused in `<head>`, a refused
  redirect),
  `network-silence.spec.ts`, and `apps/e2e/tests/standalone/network-readout.spec.ts` plus
  `artist-export.spec.ts` (offline: 0 after recording, editing and exporting; blocked fetch, image
  and `<head>` stylesheet).
