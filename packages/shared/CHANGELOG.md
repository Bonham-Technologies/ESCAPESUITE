# @escapesuite/shared

## 1.8.1

### Patch Changes

- 07d4aad: Opening the editor from ESCAPECRAFT no longer reloads an editor you already have open, which could lose your work. "Open Editor" now takes you back to it as you left it, and "Open in Editor" adds the recording to the project you have open. If that editor can't take the recording in, the recording opens in a second editor window.

## 1.8.0

### Minor Changes

- 3fa8fbb: You can now turn off shortcuts made of a single letter, number or punctuation key, which dictation or a stray key press can set off by accident. ESCAPEARTIST has the "Single-key shortcuts" switch at the top of its shortcuts list, and ESCAPECRAFT has it beside the keys under the Record button and in Help. Combinations such as Ctrl+Z, and Escape, Space and the arrows, keep working, and your browser remembers the choice. The Recording and Editing guides in the Docs section explain it.
- d4cb7f7: Some locked-down browsers delete what a site stored when they close, your recordings and projects included. When the browser has done that since your last visit, ESCAPECRAFT and ESCAPEARTIST now say so at the top of the page, and remind you to download each recording and save each project to a file before you close the browser. The first visit, and the first after an update, can't show it.

### Patch Changes

- 325a908: ESCAPECRAFT and ESCAPEARTIST now match the ESCAPE Suite home page: buttons, switches, focus outlines and other highlights are teal instead of pink or blue, and panels, buttons and dialogs have square corners. The record button, delete buttons and clip colours keep the colours they had. Layouts are the same, and nothing in your recordings, projects or exports changes.
- 2c32a54: The last blue highlights in ESCAPECRAFT and ESCAPEARTIST are now teal: ticked checkboxes and chosen options, the frame and handles around a selected or cropped clip in the preview, the zoom region, the text box you type in, and a selected video clip on the timeline, whose name is easier to read. The preview frame is one teal in both themes, so it shows on light and dark footage. Your recordings, projects and exports don't change.

## 1.7.0

### Minor Changes

- 742c31a: ESCAPEARTIST can record a voice-over. Press "Record voice-over" under the preview: after a 3-2-1 countdown, with a level meter so you can check your microphone, it records while the video plays from the playhead, and Stop places your recording on its own track exactly where you started. One undo takes it off again, and the recording stays in your media library and on this device like any imported audio. The timeline is muted while you record unless you choose to hear it (wear headphones if you do), and you can pick which microphone to use, the same way as in ESCAPECRAFT. If the microphone is refused, missing, or not allowed by a page the editor is embedded in, the editor says why.
- 9fd3a84: Teams that host ESCAPE Suite on their own internal web server can now build it with no analytics code at all: `pnpm build:intranet` gives the hub, ESCAPECRAFT and ESCAPEARTIST on one address, with recording, "Open in Editor", editing, export and offline use after the first visit working as on the hosted site, and nothing sent anywhere but that server. It also writes ready-made nginx, Caddy and Apache settings that send the hosted site's security headers, and `pnpm verify-headers` checks that your server really sends them.

### Patch Changes

- dc0e675: The Docs section has full guides to recording in ESCAPECRAFT and to editing, captions, Remove silences and exporting in ESCAPEARTIST. ESCAPECRAFT's Recording Tips and ESCAPEARTIST's keyboard shortcuts sheet keep their short help and now link to the matching guide, which opens in a new tab.
- a9c7be7: The user guide now comes as one offline file too. Each release lists `ESCAPESUITE-docs-<version>.html` among its downloads: every page of the guide in a single HTML file that opens from disk with no network, with the links between pages working inside the file. The help sheets of the offline ESCAPECRAFT and ESCAPEARTIST files now say where to find it, since their "Full guide" link needs an internet connection.
- 04481bc: ESCAPE Suite has its own mark: four white corner brackets around a square on teal. The hub, ESCAPECRAFT and ESCAPEARTIST now all use it as their browser-tab icon and as the icon when you install them or add them to a phone's home screen, and the hub's header shows it beside the name. The installed apps' icons also work offline.

## 1.6.0

### Minor Changes

- e4b7384: ESCAPECRAFT's Recording Tips and ESCAPEARTIST's keyboard shortcuts sheet now show, as it happens, how many network requests the page has made since it opened and to which sites, with the analytics page views and events named, plus how many attempts the site's security policy blocked and where they were headed. On escapesuite.tech it reads "This session: N requests, all to this site"; the offline file reads "0 requests". It is the page's own report, and links to the Known limitations page, which gains a section on what the count can't see (such as WebSockets, background workers and browser extensions) and how to check for yourself.

### Patch Changes

- dfd7bc1: Mark the moments you will want to find again while you record. In ESCAPECRAFT, press M (or the new flag button next to Pause, also in the Float controls window) while a take is recording to mark a mistake or the start of a section; the button counts your marks, and the status line says "Mark 2 at 00:14" for screen readers and at a glance. Paused time is not counted, so a mark lands on the moment you saw. Open the recording in ESCAPEARTIST and each mark is a marker on the timeline ("Mark 1", "Mark 2", …) at that moment, ready to jump to, rename or turn into YouTube chapters. A take recovered after a crash keeps the marks made before it. Recordings made before this have no marks and open as they always did.

## 1.5.0

### Minor Changes

- 8ef5ae0: Your screen now stays on while ESCAPECRAFT records and while ESCAPEARTIST exports or transcribes, so a long job is not cut short by the display going to sleep. The export window says "Keeping the screen on until the export finishes." while it holds the lock. Browsers release the lock when the tab is hidden, and the apps take it again when you come back to the tab. Browsers without this feature work as before. The Known limitations page now explains that recording another window with ESCAPECRAFT hidden lets the screen sleep as your system settings say.

### Patch Changes

- 93aa54a: After your first saved recording, import or project save in a visit, ESCAPECRAFT and ESCAPEARTIST ask your browser to keep their stored recordings and media instead of clearing them automatically, and say what it answered: "Protected from automatic clean-up", or "Your browser may delete these if it runs low on space; download what you want to keep." ESCAPECRAFT shows this under your recordings, ESCAPEARTIST beside the storage figure in the media library. The Known limitations page now explains that Safari can delete stored recordings and projects after seven days of using Safari without interacting with the site.
- b7fb2e2: Recordings made in Firefox now play back in their true colours. Firefox stored their colours one way but labelled them another, so every player showed them slightly off (reds and greens up to about a tenth too bright or too dark). ESCAPECRAFT now labels them correctly, the way ESCAPEARTIST already does for its Firefox exports.

## 1.4.10

### Patch Changes

- e435a66: Importing media into ESCAPEARTIST, reopening a project and saving a take in ESCAPECRAFT now work
  in Safari Private Browsing. Safari refuses to store files there the usual way, so the suite
  stores their bytes instead and reads them back as the same file.
- 6051aba: The hosted site's analytics no longer send the page's query string. When a website embedded ESCAPECRAFT or ESCAPEARTIST, anything it put in the app's address (a video's address, a project title, a whole project, its own address or a window name) used to be sent to Vercel Web Analytics with every page view and event. Each record now carries only the page's path, such as `/artist/`. The offline build is unchanged: it sends nothing at all.
- d3889ef: When the browser won't let ESCAPEARTIST store anything (site data blocked, Firefox's "Never remember history", or storage turned off for an embedded editor), the media library now says so as soon as the editor opens: "Your media library could not be opened — storage may be blocked in this browser. Allow this site to store data, then reload." The notice stays up. A file you then try to import says "Storage is blocked in this browser, so this file could not be imported" instead of a technical error message, and the editor no longer shows the misleading "storage may be full" warning when it can't save your session.
- 05deacd: Licence changed from MIT to the Apache License 2.0 from this release; earlier releases remain MIT. The site footer, home page, Terms of Service and the apps' "about" text now say Apache License 2.0, and contributions need a DCO sign-off (see CONTRIBUTING.md).

## 1.4.9

### Patch Changes

- be3e45e: The offline ESCAPECRAFT disables its editor buttons wherever it is opened — from disk or from a plain web server — unless it was built with an address for ESCAPEARTIST.
  
  Opened from a web server instead of from disk, the offline recorder used to offer "Open Editor" at an address that does not exist there and send you to a 404. It now disables both editor buttons with the same reason it gives from disk, unless the build was given an absolute address for ESCAPEARTIST. Shared gains `editorUrlIsRelative()`, the check behind it.

## 1.4.8

### Patch Changes

- a2bfdd1: The shared storage can list every setting under a key prefix
  
  `listSettings(prefix)` returns every row of the `settings` store whose key starts with the prefix, with its key — what ESCAPEARTIST uses to find each tab's saved session.

## 1.4.7

### Patch Changes

- 9cf0fdc: `SourceVideo` gains an optional `frameRateSource` saying where its frame rate came from
  
  `frameRateSource` is `'measured'` when ESCAPEARTIST measured the rate from the file's own frames at import, `'configured'` when ESCAPECRAFT wrote the rate its recorder was configured to capture at, and `'assumed'` for a fallback nothing measured. It is additive and optional: every record written before it has no field, which reads the same as `'assumed'`, and the database version does not change.

## 1.4.6

### Patch Changes

- f2bd30b: The shared recordings database reopens itself after the browser closes it (clearing site data, a storage eviction) instead of failing every save until the page is reloaded, opens one connection instead of two on startup, and steps aside for a database upgrade or deletion from another tab.
  
  Two parts of the app asking for the database at the same moment now share one connection; the first save after the browser clears site data reopens the database and recreates its stores; and a tab that has it open closes its connection when another tab deletes or upgrades it, where it used to hold that up for as long as the tab stayed open.

## 1.4.5

### Patch Changes

- e48f6c6: Add `isFileOrigin()` to the shared config, true when the page was opened from disk (`file:`).

## 1.4.4

### Patch Changes

- cc1c8f6: Neither app had a React error boundary, so a render-time bug anywhere in the tree used to unmount the whole thing to a blank page — and in ESCAPECRAFT, whatever recorder was live kept capturing into a UI nobody could see or stop.
  
  `@escapesuite/shared` gets one `ErrorBoundary` component, mounted by `bootstrapApp()` around every app's root. It shows one minimal, accessible panel — a heading, one sentence, a Reload button, `role="alert"` — with no app-specific copy, logs the error to the console in dev only, and calls an optional `onError(error, info)` so a host app can release anything a crash would otherwise leave dangling.
  
  ESCAPECRAFT passes an `onError` that disposes the live take: the same `disposeRecorder()` and `stopAllStreamsRef.current()` the unmount teardown already calls, now reachable from outside React because `onError` is bound once at bootstrap, before any component (and so any ref) exists. ESCAPEARTIST holds no live capture a crash could leave running, so its `onError` is a documented no-op.

## 1.4.3

### Patch Changes

- a91f1e3: Every dialog's keyboard trap now sees a pinned control, a rich-text field or a native media player the same way a real browser does, and two open dialogs can no longer both close on one Escape.
  
  The shared `useDialogBehaviour` hook (CRAFT's two modals, all five of ARTIST's) used `el.offsetParent !== null` to decide what a dialog could Tab to — which a real browser also reports `null` for a `position: fixed` control, dropping it from the trap entirely rather than merely skipping it as hidden. It now reads `el.getClientRects().length > 0`, which asks "is this actually rendered" without caring about positioning. The trap's selector was also missing several tabbable element types — `[contenteditable]`, `audio[controls]`, `video[controls]`, `iframe` and `summary` — so Tab from one of those walked straight out of an `aria-modal` dialog instead of wrapping back inside; all are now included. Finally, Escape used to call `stopPropagation()`, which does nothing when two dialogs are each listening on `document` — so a second, overlapping dialog's Escape used to close both. A tiny open-dialog stack now makes sure only the topmost dialog's close handler actually runs. No dialog in either app can reach a two-open state today (every overlay already blocks the page behind it), so this last one is hardening rather than a fix for something reachable yet — but the pinned-control and rich-text/media cases are real gaps a future dialog could hit.

## 1.4.2

### Patch Changes

- 247f24c: `parseHostOrigin()` now warns when an embedding host passes an empty `?hostOrigin=` value, instead of silently treating it the same as no value at all.
  
  A bare `?hostOrigin=` or a valueless `?hostOrigin` — the shape a host produces when it interpolates an `undefined` variable into the iframe URL — used to return `null` with no console warning, even though the function's own doc comment promises one for every value it can't use. It is now treated like any other invalid `hostOrigin` and logs the same one-per-page-load `console.warn` naming the problem, so a misconfigured host is noticed instead of silently losing the targeted `postMessage` traffic. A host that never passes the parameter at all is unaffected and still gets silence. Also deleted four long-unused exports from the package's root barrel (`ESCAPE_SUITE_VERSION`, `SHARED_DB_NAME`, `isBrowser`, `isProduction`) that had no importer anywhere in the monorepo.

## 1.4.1

### Patch Changes

- 0a364ea: `parseHostOrigin()` now accepts any `?hostOrigin=` value a URL parser can read on the `http:` or `https:` scheme, and normalises it down to its origin, instead of rejecting anything but a bare origin.
  
  A host that builds its embed URL from `location.href`, or from a routed path, naturally ends up with a trailing slash or a path on the `hostOrigin` it passes in — `https://host.example/` or `https://host.example/app` rather than the bare `https://host.example`. Before this, that value was silently thrown away with one console warning the host operator would likely never see, and ESCAPECRAFT's "Upload to host" fell back to posting the recording's bytes to whatever page happened to be framing it. Now the value is normalised rather than discarded; only a value that cannot be parsed as a URL at all, one with an opaque origin (like a `data:` URL), or one on any scheme other than `http:`/`https:` (such as `ws:` or `file:` — no real host is ever served from one of those), is still rejected, and in that case "Upload to host" refuses to send the recording rather than broadcasting it.

## 1.4.0

### Minor Changes

- 7ce6894: ESCAPECRAFT can record the webcam as its own track. "Record webcam as a separate track" is a
  new opt-in in the Webcam Overlay panel, shown only while the screen and the webcam are both on
  and **off by default**: a take recorded with it on produces two files — the screen and the
  webcam — from one recorder driving two encoders off one clock, so the two are frame-aligned by
  construction. The webcam half appears as its own row in the library directly under its take,
  playable, downloadable and deletable on its own; deleting the take deletes both, and deleting
  the webcam row alone leaves an ordinary single-file take behind.
  
  It costs about **twice the CPU and twice the storage**, which the toggle says before you
  choose it, and it is **Chromium/Edge only** — it needs WebCodecs and
  `MediaStreamTrackProcessor`. Where a browser cannot serve it, or where there is not enough
  room for two tracks, the toggle stays on screen and disabled with the reason said out loud;
  the composited overlay recording is unchanged and is still what every other browser and every
  default take gets. The webcam half never costs the take its screen recording: if the camera's
  encoder, muxer or save fails, the screen recording is still stored and listed, and the app says
  the webcam track could not be saved.
  
  One interim limit, named on the row it applies to: **MP4 and M4A of a separate-tracks take
  cover the screen track only for now** — the webcam track is not included yet. Download the
  webcam part's own WebM from its row until the composite lands.
  
  For embedders: `UPLOAD_RECORDING` is still one message per library row, and its payload may now
  carry optional `role` (`'screen' | 'webcam' | 'mic' | 'system'`) and `takeId` fields — added
  only for a row that has them, so a host that knows nothing of takes receives exactly the
  `{ id, name, blob }` it received before. A single message listing every part of a take
  (`payload.parts`) is planned and will come with its own adoption note.
  
  `@escapesuite/shared`: `SourceVideo` gains five optional fields — `takeId`, `role`,
  `startOffset`, `overlayPlacement` and `hasWebcam` — and the `RecordingRole` /
  `OverlayPlacement` types beside them. The database version is unchanged and every existing
  recording is read exactly as before.

## 1.3.3

### Patch Changes

- 3b0fe5f: packaging: React is a peer dependency; the package type-checks itself

## 1.3.2

### Patch Changes

- 236a7dc: Modal keyboard behaviour lives in one place: `useDialogBehaviour`, exported as
  `@escapesuite/shared/hooks`. It moved out of ESCAPECRAFT — where it had been lifted from
  ESCAPEARTIST's export dialog — so all three dialogs in the suite share it, and gained an
  optional `isOpen` argument for a dialog that stays mounted while closed.

## 1.3.1

### Patch Changes

- 50491ce: The offline single-file builds no longer include the analytics runtime at all, so no analytics call can leave an offline build. `trackEvent()` returns before it reaches Vercel Analytics in a standalone build, and the gate is written so the bundler drops the library from the bundle rather than shipping it inert.

## 1.3.0

### Minor Changes

- 90969e4: New config helpers: `isEmbedded()`, `EDITOR_URL` / `editorUrl(params)` driven by the optional `VITE_EDITOR_URL` build variable, and `parseHostOrigin()`.

## 1.2.1

### Patch Changes

- b9f8928: Updated test tooling for the Node 24 baseline: vitest 5, jsdom 30, jest-dom 7, vite 8.2.2, eslint 10.9, mediabunny 1.55.2, and changesets 3.

## 1.2.0

### Minor Changes

- Add standalone licensing system with pre-licensed downloads

  ### ESCAPEPLAN

  - **Pre-Licensed Downloads**: Server-side license injection - users download HTML with license already embedded
  - **Downloads Page**: "Download (Pre-Licensed)" button for instant-use downloads, "Generic" for manual key entry
  - **Edge Functions**: `get-licensed-download` for personalized builds, `get-user-licenses` for portal, `send-license-email` for purchase emails
  - **Database Migrations**: `license_activations` table, `downloads` storage bucket

  ### ESCAPECRAFT & ESCAPEARTIST

  - **License Input Modal**: Runtime license key entry UI for standalone builds
  - **Machine Hash**: Browser fingerprinting for activation tracking
  - **Dashboard Link**: Hidden in standalone mode (no dashboard exists)
  - **Analytics**: Removed from standalone builds (runs offline)

  ### Shared Package

  - **LicenseInputModal**: Reusable license entry component
  - **machineHash**: Cross-browser machine identification
  - **Bootstrap**: Analytics excluded from standalone mode

## 1.1.0

### Minor Changes

- 0020d0e: Extract analytics trackEvent to @escapesuite/shared package

  - Add @escapesuite/shared/analytics module with shared trackEvent function
  - All apps now import trackEvent from shared package
  - App-specific analytics events remain in each app

- 246a63c: Extract auth UI components (AuthGate, ErrorScreen, LoadingScreen) to shared package

  - Move AuthGate, ErrorScreen, LoadingScreen components to @escapesuite/shared/auth
  - AuthGate now accepts appName, logo, and product props for customization
  - LoadingScreen accepts appName and logo props for app-specific branding
  - Apps use thin wrapper components that provide app-specific defaults
  - Removes ~240 lines of duplicated code across craft and artist

- 8c64a95: Extract auth utilities to @escapesuite/shared package

  - Add @escapesuite/shared/auth module with:
    - Config utilities (BUILD_MODE, isSaaSMode, isStandaloneMode)
    - AuthContext and useAuth hook
    - License validation with product parameter
    - Subscription API client
  - craft/artist now import from shared package

- dc3194d: Add app bootstrap utility for consistent initialization

  - Add `@escapesuite/shared/bootstrap` with `bootstrapApp()` function
  - Handles SaaS vs Standalone mode detection and auth wrapping
  - Dynamic loading of Clerk and Sentry (excludes from standalone bundle)
  - Simplifies main.tsx in craft and artist from ~53 lines to ~14 lines

- d5477d3: Extract Sentry configuration to @escapesuite/shared package

  - Add @escapesuite/shared/sentry module with shared initSentry function
  - Support product tagging via options parameter
  - All apps now import from shared package with app-specific product tags

- 08422a9: Extract IndexedDB storage operations to @escapesuite/shared package

  - Add @escapesuite/shared/storage module with:
    - Shared database configuration (DB_NAME, DB_VERSION)
    - Common video/thumbnail operations
    - Settings operations
    - Storage utilities
  - craft/artist now import from shared package
  - App-specific operations remain in each app

- 27869d5: Extract theme system to @escapesuite/shared package

  - Add @escapesuite/shared/theme module with storage-agnostic theme utilities
  - Add ThemeToggle component to shared package
  - All apps now use the shared theme module with app-specific storage adapters
  - Reduces ~500 lines of duplicated theme code

- 4fb6bd3: Extract shared types to @escapesuite/shared package

  - Add @escapesuite/shared/types module with:
    - MediaType, MediaSource types
    - WaveformPeak interface
    - SourceVideo interface
  - craft/artist now import shared types from shared package

- 33adadf: Extract time utilities and watermark module to shared package

  - Add @escapesuite/shared/utils with time formatting functions (formatTimecode, formatTime, formatDuration, parseTimecode, etc.)
  - Add @escapesuite/shared/watermark with drawWatermark function and StreamWatermarker class
  - Apps now re-export from shared, reducing duplication
  - Removes ~200 lines of duplicated code
