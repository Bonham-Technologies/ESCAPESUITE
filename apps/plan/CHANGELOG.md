# @escapesuite/plan

## 2.26.0

### Patch Changes

- 6cc329a: When your organisation's browser settings turn off recording, ESCAPECRAFT now says so. If the browser blocks screen sharing without asking you, or blocks the camera or the microphone, the message names the likely cause and points to the guide. The air-gapped guide has a new section, "On a CIS-hardened browser", with the exact settings an administrator can use to allow recording at the suite's address alone, and the Known limitations page lists it too.
- Updated dependencies [07d4aad]
  - @escapesuite/shared@1.8.1

## 2.25.1

### Patch Changes

- f9b72d1: The site, the user guide and the README now name Firefox ESR 153.9, the Extended Support Release that many managed computers have, as a browser that records and exports. We measured it on Linux, online and from the offline files. Known limitations now says when Firefox on Linux cannot make an MP4.

## 2.25.0

### Minor Changes

- 728033e: A help page can now show a short how-to video above its written steps, with captions and a written transcript you can open beneath it. The video comes from the project's GitHub releases and starts loading only when you press play, so the page is no heavier until then; the offline help file and intranet copies show the transcript alone.

### Patch Changes

- 3a36853: The user guide now explains four recent features: recording a voice-over in ESCAPEARTIST (and that pausing or moving the playhead stops it), the portrait 9:16, square 1:1 and portrait 4:5 project sizes, Test microphone in ESCAPECRAFT, and Check captions.
- dd86f29: The Getting started help page now opens with a 20-second video that shows how to open ESCAPECRAFT and ESCAPEARTIST from the home page, with captions and a written transcript. It loads only when you press play; the offline help file and intranet copies show the transcript alone.
- b61c511: The Recording help page now opens with a short video of ESCAPECRAFT recording a screen: choosing the screen, starting, marking a moment, stopping, and where to download the recording or open it in ESCAPEARTIST. It has captions and a written transcript, and loads only when you press play; the offline help file and intranet copies show the transcript alone.
- a05b67b: The Editing and Export help pages now open with short videos: one brings in a video, trims it and adds text, the other shows the export settings. Both have captions and a written transcript, and load only when you press play; the offline help file and intranet copies show the transcripts alone. The Editing page also says correctly how to put a file on the timeline: point at it in the Media Library and press its + (Add to timeline).
- cc5cc96: The Privacy Policy now says that pressing play on a how-to video in our documentation loads that video from GitHub, what GitHub receives when you do, and that nothing loads from GitHub before you press play.
- ab4b2ff: Known limitations and the Air-gapped deployment guide now say what happens in a browser set up to the DISA Chrome STIG: recording, editing and exporting work, but closing the browser deletes your recordings and projects, so download them and save each project to a file first.
- 5075e1b: On the Limitations page, the note about MP4 exports without sound in Firefox no longer calls its ticket "parked"; that ticket is closed.
- 757b9f4: You can now select, move and trim clips on the timeline from the keyboard. Press Tab until a clip has a ring around it, choose a clip with the arrow keys, and move it with Alt and an arrow: a frame at a time, or a second with Shift too. Shift+Enter switches to trimming the clip's start or end. Screen readers announce each clip's name, kind, start and length, and whether it is selected. The shortcuts list and the Editing guide in the Docs section have all the keys.
- 3fa8fbb: You can now turn off shortcuts made of a single letter, number or punctuation key, which dictation or a stray key press can set off by accident. ESCAPEARTIST has the "Single-key shortcuts" switch at the top of its shortcuts list, and ESCAPECRAFT has it beside the keys under the Record button and in Help. Combinations such as Ctrl+Z, and Escape, Space and the arrows, keep working, and your browser remembers the choice. The Recording and Editing guides in the Docs section explain it.
- c9fcbd9: The left and right arrow keys now move the playhead one frame instead of a whole second, so you can find an exact frame from the keyboard. Hold the key to keep stepping, or add Shift to move a second. The two step buttons under the preview do the same, and the preview shows the exact frame you land on. The shortcuts list and the Editing guide in the Docs section have the new keys.
- 6960eee: The Limitations page now fits a phone screen, so you no longer have to scroll sideways to read it.
- 83afbc0: The Captions and FAQ help pages now say that you can also transcribe with your own speech model folder, including in Firefox and Safari.
- 62a47ea: The landing page loads faster: it downloads nearly a third less code. The help, privacy, terms and known limitations pages now load when you open them.
- 79510bf: After you press Silence, the in and out points are cleared, so Export offers the full video again instead of the short part you silenced. Undo brings the points back with the sound. The part between the points is now called a "section" everywhere, including the line under the timeline and the user guide, and a status message no longer covers an open dialog: one that comes up behind a dialog stays until you close it. If Save & Load cannot save your project, the dialog itself now says why.
- ecf1565: "Start recording", "Open the editor" and the "Use" buttons on the home page are now real links. You can open them in a new tab, copy their address, and use them before the page has finished loading or with JavaScript off.
- a978d3e: The "What stays on your device" help page now also covers transcribing with your own speech model folder.
- Updated dependencies [325a908]
- Updated dependencies [2c32a54]
- Updated dependencies [3fa8fbb]
- Updated dependencies [d4cb7f7]
  - @escapesuite/shared@1.8.0

## 2.24.0

### Patch Changes

- 65e0806: ESCAPEARTIST can now turn speech into captions with a speech model you bring yourself. Click "Speech model…" beside "Transcribe to captions" and choose a folder holding the Whisper base model files and the speech runtime, as listed in the offline guide. ESCAPEARTIST checks every file against its published fingerprint, never downloads anything, and then transcribes in Chrome, Edge, Firefox and Safari, with no network at all and faster than real time. Your browser's own recognition stays the default where it exists; without a folder, nothing changes. The Limitations page now names the files and says how to carry them to an offline computer.
- 5914848: A few lines on the site said that "nothing leaves" without saying what. They now say only what the checks prove. The Known limitations page's heading reads "Known limitations, and how to check your recordings stay on your device", and its "Check it yourself" steps say that the one other host the hosted check allows, that of Vercel's analytics debug script, is refused by the site's own policy. The search description of "What stays on your device" quotes that page's own promise, that nothing you record or edit leaves your machine. The air-gapped deployment guide says the intranet build's pages talk only to your server.
- f166b5f: The offline guide now says that the check proving nothing leaves your server on the intranet build runs automatically every day, not only when someone runs it by hand.
- 6a1bb1d: The user guide's links to other ESCAPESUITE pages now stay on the copy you are using, so a self-hosted or intranet copy no longer sends readers to escapesuite.tech. The single-file offline guide keeps full web addresses.

## 2.23.0

### Minor Changes

- d001aa5: The hub has a Docs section at escapesuite.tech/docs, linked from the top of every page: a getting started guide, and the guide to running ESCAPECRAFT and ESCAPEARTIST on a computer or network with no internet connection.
- dc0e675: The Docs section has full guides to recording in ESCAPECRAFT and to editing, captions, Remove silences and exporting in ESCAPEARTIST. ESCAPECRAFT's Recording Tips and ESCAPEARTIST's keyboard shortcuts sheet keep their short help and now link to the matching guide, which opens in a new tab.
- a6dcfac: The Docs section has two new pages: "What stays on your device", which explains in plain words what "nothing leaves your machine" covers and where it stops, and a page of frequently asked questions.
- a9c7be7: The user guide now comes as one offline file too. Each release lists `ESCAPESUITE-docs-<version>.html` among its downloads: every page of the guide in a single HTML file that opens from disk with no network, with the links between pages working inside the file. The help sheets of the offline ESCAPECRAFT and ESCAPEARTIST files now say where to find it, since their "Full guide" link needs an internet connection.
- 9fd3a84: Teams that host ESCAPE Suite on their own internal web server can now build it with no analytics code at all: `pnpm build:intranet` gives the hub, ESCAPECRAFT and ESCAPEARTIST on one address, with recording, "Open in Editor", editing, export and offline use after the first visit working as on the hosted site, and nothing sent anywhere but that server. It also writes ready-made nginx, Caddy and Apache settings that send the hosted site's security headers, and `pnpm verify-headers` checks that your server really sends them.

### Patch Changes

- 6685b80: The hub's pages now carry their headings and text in the page itself, so search engines and link previews see them without running JavaScript, and the page shows its content before the app has loaded.
- eac3560: The footer of escapesuite.tech now has a "More from Bonham Technologies" row that links to the company's other tools, Unvarnish, Corelata and Coglossa, and to bonham.tech. Each opens in a new tab.
- ec83b3a: The Docs page's link to Known limitations now says exactly what you can check there: what the hosted site sends, and that your recordings never leave your device. It no longer claims that nothing at all leaves your device.
- 8fd63ef: Marks made while recording now travel further than the first "Open in Editor". A recording saved to a folder also gets a text file beside it listing each mark's time, and adding a recording to the timeline again from ESCAPEARTIST's library brings its marks back as markers, which Undo takes off again with the recording. ESCAPECRAFT's Help and the hub's limitations page say where marks go.
- 0fa6573: The Privacy Policy now describes the offline build as it works today: it makes no network requests of its own, and a security policy inside each file has the browser refuse any request to a server, including a video address. It also names what that policy does not cover (a link you click, the browser's own traffic such as speech and translation model downloads, and extensions) and links to the Known limitations page. "Last updated" is December 11, 2026.
- 6fb84ee: ESCAPEARTIST can silence what was said in part of a video. Set the in and out points around it (I and O) and press "Silence" in the toolbar's Section group: every track goes silent between the two points, in the preview and in every export, and the captions said there are removed, so the offline player page's transcript leaves them out too. A caption that runs past either point is kept and selected, so you can edit or delete it. One undo puts everything back. Your saved project still holds the original sound, so share the export, not the project. The Editing guide in the Docs section explains how.
- 04481bc: ESCAPE Suite has its own mark: four white corner brackets around a square on teal. The hub, ESCAPECRAFT and ESCAPEARTIST now all use it as their browser-tab icon and as the icon when you install them or add them to a phone's home screen, and the hub's header shows it beside the name. The installed apps' icons also work offline.
- 10fa682: The Known limitations page's "Check it yourself" steps no longer suggest that the offline build contacts a server when you give ESCAPEARTIST a video address: it makes no requests at all, and refuses a video address on a server. The Docs page's link to "What stays on your device" now quotes that page's own promise, that nothing you record or edit leaves your machine, rather than a broader "nothing leaves your machine".
- 23ab136: The Getting started and Editing guides now point to "Try a sample project", for trying the editor without a recording of your own.
- ecfcc70: The Exporting your video guide now explains how to export to fit a file size: choosing File size under Advanced options, what happens when the size is too small, and that GIF has no size target.
- 6938156: The offline guide's "What differs from Vercel" list now says how nginx, Caddy and Apache answer unusual spellings of a path (an encoded slash, a path ending in `.` or `..`, a path above the root, control characters), and that none of them serves a page under another page's headers.
- Updated dependencies [742c31a]
- Updated dependencies [dc0e675]
- Updated dependencies [a9c7be7]
- Updated dependencies [9fd3a84]
- Updated dependencies [04481bc]
  - @escapesuite/shared@1.7.0

## 2.22.0

### Patch Changes

- 9988b31: The Known limitations page's "Check it yourself" section now shows how to see the `Connection-Allowlist` header that escapesuite.tech sends with ESCAPECRAFT and ESCAPEARTIST, with a `curl -I` line to read it. In Chrome, Edge and other Chromium browsers (version 152 and later) that header makes the browser refuse any connection the hosted apps try to open to another site, including links, WebRTC and DNS prefetching, which the Content-Security-Policy does not cover. Firefox and Safari ignore it.
- 9988b31: The Known limitations page links to the new threat model, which says for each privacy claim what enforces it, the test that checks it, and the risks it does not protect you from, such as browser extensions, a compromised computer, the hosted site changing later and the browser's own speech model downloads.
- e4b7384: ESCAPECRAFT's Recording Tips and ESCAPEARTIST's keyboard shortcuts sheet now show, as it happens, how many network requests the page has made since it opened and to which sites, with the analytics page views and events named, plus how many attempts the site's security policy blocked and where they were headed. On escapesuite.tech it reads "This session: N requests, all to this site"; the offline file reads "0 requests". It is the page's own report, and links to the Known limitations page, which gains a section on what the count can't see (such as WebSockets, background workers and browser extensions) and how to check for yourself.
- 5c630dd: ESCAPECRAFT can now save every recording into a folder you choose, as ordinary files, so your recordings no longer live only in the browser's storage, which the browser may clear. Turn on "Save recordings to a folder" under your recordings and pick a folder: each recording saved after that is also written there, under the same name Download gives it, every track of a separate-tracks recording included. Your library works as before. If the browser needs your permission again after a reload, the setting says so and offers "Allow again"; until then, and if a copy fails (for example a full disk), the recording is still saved in your library and a message says it was not copied and why. This is offered in Chrome and Edge on a computer and in other Chromium-based browsers that have the folder picker; Chrome for Android 132 and later and Samsung Internet 29 and later have it too, but it has not been tested there. Firefox, Safari and every browser on an iPhone or iPad show no setting and work as before. The "Known limitations" page says which browsers have it.
- be1cda9: The Known limitations page has a new section for computers with no network: the offline files record, edit and export with the network off, Transcribe to captions and Translate captions work there only if the browser's model was installed before disconnecting, and in Chrome, Edge and other Chromium-based browsers every file opened from disk shares one origin (tested in Chromium; Firefox and Safari are not tested and may keep each file's storage separate, so assume it applies unless you have checked your browser). It links to the new Air-gapped deployment guide.
- 9988b31: ESCAPECRAFT now keeps your speaker notes. Type your script into the new "Speaker notes" box in the sidebar: it stays on this device, comes back after a reload, and is never saved into a recording. Open Float controls and your notes show in that small window on top of whatever you are recording, where you can scroll, resize and edit them; the window opens taller to fit them, and stays its usual size when you have no notes. When you record a window or a browser tab, the floating window is not in the video; a whole-screen recording shows every window on screen, your notes included, and the "Known limitations" page now says so.
- b757ec8: The footer's "Support & sponsorship" link now opens our GitHub Sponsors page.
- feeadc8: The "Free & open source" section on the home page reads as normal paragraphs on wide screens again. On a 1920-pixel-wide window or wider, its two paragraphs used to squeeze down to one word per line.
- 9f673a9: ESCAPEARTIST's export dialog has a new "Player page" option: alongside a WebM or MP4 export it writes an HTML page that plays the video with switchable captions (with a language menu when there are translations), the timeline's markers as chapters and a clickable transcript. Keep the two files in one folder and open the page from it: it needs no server and makes no network request. In Chrome and Edge you pick the folder; in other browsers the video and the page are two downloads. The Known limitations page says what differs between browsers.
- 07db64f: ESCAPEARTIST has a new Redact tool beside Blur: a solid box in one colour that hides what is under it completely, in the preview and in every WebM, MP4 and GIF export. A redaction always stays fully opaque, so it cannot be faded, blurred or made see-through, and the Animate In and Out effects that would slide or shrink it off what it hides are switched off for it. Blur regions now say that blur is not safe for secrets, because blurred text can be read back, and offer to convert the blur into a redaction. A saved project still holds the original video. The site's feature list and known limitations page now say what each tool does.
- 6fbdb46: ESCAPECRAFT can record only part of your screen. Turn on "Record only a region of the screen", start a recording, choose what to share, then draw the region on the preview (or type its position and size) before the countdown. Only that region is saved: nothing else you shared reaches the file, with or without the webcam overlay, which is placed inside the region. The region is remembered until you close the page. The Known limitations page explains what it covers.
- Updated dependencies [e4b7384]
- Updated dependencies [dfd7bc1]
  - @escapesuite/shared@1.6.0

## 2.21.2

### Patch Changes

- 20b3cf0: The hosted site at escapesuite.tech now runs only the scripts it was built with. Its Content-Security-Policy used to let any inline script run on its pages; each page now names its own scripts by fingerprint, so a script that found its way into a page some other way is refused by the browser. Nothing changes in how the hub, ESCAPECRAFT or ESCAPEARTIST look or work.

## 2.21.1

### Patch Changes

- 44b03cd: The offline ESCAPECRAFT and ESCAPEARTIST files now lock themselves down: each carries a Content-Security-Policy that the browser enforces, so the page can load only what is inside the file and cannot fetch from or send to any server. In the offline ESCAPEARTIST file, a `?video=` address on a server is now refused with a message saying why; an address that carries the video itself still loads. The Known limitations page and "Verify your download" explain how to read the policy and what it does not cover, such as links you click, the browser's own downloads and extensions.

## 2.21.0

### Minor Changes

- 8046e2e: The hosted site now works offline after the first visit. Once you have opened the hub, ESCAPECRAFT or ESCAPEARTIST on escapesuite.tech while connected, that app opens and works with no connection, recording, editing and exporting included; open each app you want once while online. Chrome and Edge also offer to install each app. When a new version is published, the app saves it the next time you open it online and shows a short "Updated" note. Your recordings and projects are stored as before; this saves only the apps themselves.
- 04231e7: The ESCAPE Suite home page and its legal pages have a new look, shared with the other Bonham Technologies products: warm paper and ink colours in light and dark, the Archivo typeface, square corners, and a teal accent. "Start recording" is now the one highlighted button; the other buttons are outlined. Nothing about what the pages say or where the buttons go has changed, and ESCAPECRAFT and ESCAPEARTIST look as they did.

### Patch Changes

- ba721cc: The Privacy Policy now matches the Known limitations page about the offline build: it makes no network requests of its own and fetches a video only when you give ESCAPEARTIST that video's address. It also no longer promises that analytics data is deleted after 90 days: that data is kept by Vercel for the reporting window of our plan. The policy's "Last updated" date is November 23, 2026.
- a785204: The ESCAPE Suite site now tells search engines it works in Firefox 155+ and Safari 26.6+ as well as Chrome and Edge, on every page, matching the browsers the README lists as supported.
- 650f950: ESCAPECRAFT now keeps each recording on your device while it records. If the tab closes or crashes, or the recording ends in an error before it is saved, ESCAPECRAFT offers it back the next time you open it: Recover saves what was recorded to your library, and Discard deletes it. A recovered recording can be missing its last few seconds. In a browser that cannot keep the recording on the device (including older versions of Safari for screen-with-webcam-overlay and sound-only recordings, which they record as MP4), ESCAPECRAFT records in memory as before and tells you the recording is not protected if the tab closes. The Known limitations page now explains what this needs and what it can lose.
- 93aa54a: After your first saved recording, import or project save in a visit, ESCAPECRAFT and ESCAPEARTIST ask your browser to keep their stored recordings and media instead of clearing them automatically, and say what it answered: "Protected from automatic clean-up", or "Your browser may delete these if it runs low on space; download what you want to keep." ESCAPECRAFT shows this under your recordings, ESCAPEARTIST beside the storage figure in the media library. The Known limitations page now explains that Safari can delete stored recordings and projects after seven days of using Safari without interacting with the site.
- 770759b: ESCAPEARTIST can translate your captions on this device. In Chrome on a computer, a Translate captions button beside Transcribe to captions turns the captions into a second caption track in the language you pick, with exactly the same timing, in one undo step. If the browser needs to download a translation model first, it asks before anything is downloaded. Both languages can be shown, hidden and burned in on their own; when both show they are stacked, the original above the translation. The export dialog offers a caption file for each language, named with it (for example Talk.en.vtt and Talk.es.vtt). Transcribed captions now remember their language. The Known limitations page explains where translation is offered, what the browser downloads, and that it works offline only when the model is already installed.
- 8ef5ae0: Your screen now stays on while ESCAPECRAFT records and while ESCAPEARTIST exports or transcribes, so a long job is not cut short by the display going to sleep. The export window says "Keeping the screen on until the export finishes." while it holds the lock. Browsers release the lock when the tab is hidden, and the apps take it again when you come back to the tab. Browsers without this feature work as before. The Known limitations page now explains that recording another window with ESCAPECRAFT hidden lets the screen sleep as your system settings say.
- 3d177d9: The hosted site's "Page not found" page now has its own title and description instead of the home page's, so a link to an address that does not exist no longer previews as the ESCAPE Suite home page. It also asks search engines not to index the address and no longer names the home page as its own address.
- ceb303d: The hub's sitemap gives every page the date it last changed on the live site too, so search engines can tell when the home, privacy, terms and limitations pages were updated. Before, the live sitemap listed them with no dates.
- 61221ec: ESCAPE Suite's address is now escapesuite.tech. Links to escapesuite.io and www.escapesuite.io still work and forward to the same page, and the Privacy, Terms and Limitations pages now name escapesuite.tech.
- Updated dependencies [93aa54a]
- Updated dependencies [8ef5ae0]
- Updated dependencies [b7fb2e2]
  - @escapesuite/shared@1.5.0

## 2.20.0

### Patch Changes

- 67a7525: Links to Bonham Technologies now go straight to https://bonham.tech/ instead of through the www redirect, and the hub footer has a "Support & sponsorship" link to the support retainer and sponsor tiers on bonham.tech.
- 6204cbb: The Privacy Policy now lists exactly what the hosted site's analytics records: the page path (never anything after a ? or #), the site that sent you, your browser, operating system and device type, and your approximate city. It explains that Vercel works out the location from your IP address and says it does not store it.
- abda84d: The Known limitations page now covers two more browser limits: Transcribe to captions in ESCAPEARTIST (it works in browsers with on-device speech recognition, today Chrome-family browsers on a computer, in real time, with a speech language pack your browser may download and no audio leaving your device) and Float controls in ESCAPECRAFT (only in browsers with Document Picture-in-Picture, such as Chrome and Edge, and not when embedded in another page).
- e7b0155: The ESCAPEARTIST card on the home page now mentions removing silences and adding captions. ESCAPECRAFT's Recording Tips explain Float controls, the always-on-top window with the timer and record, pause and stop buttons, in browsers that can open it.
- 95549cf: A mistyped or out-of-date link on escapesuite.io now shows a "Page not found" page, with links to the home page, the recorder and the editor, instead of quietly showing the home page. Search engines are told the page does not exist, so they stop listing made-up addresses as copies of the home page.
- f5f72b0: The Privacy Policy, Terms of Service and Known limitations pages now load with their own title, description and address for search engines, instead of the home page's, so they show up as separate pages in search results. The home page, ESCAPECRAFT and ESCAPEARTIST have shorter titles and descriptions that fit in a search result without being cut off.

## 2.19.0

### Patch Changes

- eef71d2: You can now check an offline download before it goes onto your network. Every release lists each file's SHA-256 checksum in `SHA256SUMS.txt` and carries a GitHub build-provenance attestation for each file. Under the download buttons on escapesuite.io, "verify your download" links to the steps for Linux, macOS and Windows.
- 76f8eda: The hub has a new Known limitations page, linked from the footer. It lists what ESCAPE Suite cannot do yet (MP4 without sound in Firefox, system audio in Chrome and Edge only, Safari exports that need the tab in front, the 3-hour export limit, browser storage limits, Safari Private Browsing, no phones or tablets), says exactly what the hosted site's analytics send, and shows how to check for yourself that nothing else leaves your device.
- 6051aba: The hosted site's analytics no longer send the page's query string. When a website embedded ESCAPECRAFT or ESCAPEARTIST, anything it put in the app's address (a video's address, a project title, a whole project, its own address or a window name) used to be sent to Vercel Web Analytics with every page view and event. Each record now carries only the page's path, such as `/artist/`. The offline build is unchanged: it sends nothing at all.
- 2eec2be: Links on the Privacy Policy and Terms of Service pages are now underlined and drawn in the lighter link colour, so they are easy to read and easy to tell apart from the text around them in both the dark and light themes.
- 05deacd: Licence changed from MIT to the Apache License 2.0 from this release; earlier releases remain MIT. The site footer, home page, Terms of Service and the apps' "about" text now say Apache License 2.0, and contributions need a DCO sign-off (see CONTRIBUTING.md).
- Updated dependencies [e435a66]
- Updated dependencies [6051aba]
- Updated dependencies [d3889ef]
- Updated dependencies [05deacd]
  - @escapesuite/shared@1.4.10

## 2.18.27

### Patch Changes

- 8fa2110: Three controls now carry their visible text in their accessible name (WCAG 2.5.3 Label in Name, ESCSUITE-334), which axe-core 4.14 checks by default. In ESCAPEPLAN, the header's logo link reads "ESCAPE Suite" with a real space between the two words, so its name "ESCAPE Suite Home" contains it. In ESCAPECRAFT, each recording row's M4A button is named "Download <name> as M4A audio" instead of "... as audio (M4A)", because a parenthesised "(M4A)" is not the word "M4A" the button shows. In ESCAPEARTIST, the timeline's Add Track button is named by its visible "Add Track" instead of a different "Add new track"; the title stays as a description. A speech-input user can now activate each control by saying what it shows.

## 2.15.73

### Patch Changes

- Updated dependencies [be3e45e]
  - @escapesuite/shared@1.4.9

## 2.15.71

### Patch Changes

- Updated dependencies [a2bfdd1]
  - @escapesuite/shared@1.4.8

## 2.15.64

### Patch Changes

- 5f024d1: The hub's sitemap lists ESCAPECRAFT and ESCAPEARTIST, its hashed assets are cached for a year, and /favicon.ico no longer answers with the hub page.
  
  The sitemap now includes /craft/ and /artist/. The content-hashed files under /assets/ are served with a one-year immutable cache header instead of revalidating on every visit. A request for /favicon.ico is now a real 404 rather than the hub page with a 200.

## 2.15.58

### Patch Changes

- 51e62ba: A rendering error on any page of the hub now shows a message with a Reload button instead of a blank page.
  
  The landing page and the legal pages now sit inside the same error panel ESCAPECRAFT and ESCAPEARTIST already had. If a page ever fails to draw, you see a short message and a Reload button, and Reload brings you back to the same page.

## 2.15.56

### Patch Changes

- Updated dependencies [9cf0fdc]
  - @escapesuite/shared@1.4.7

## 2.15.37

### Patch Changes

- Updated dependencies [f2bd30b]
  - @escapesuite/shared@1.4.6

## 2.15.30

### Patch Changes

- Updated dependencies [e48f6c6]
  - @escapesuite/shared@1.4.5

## 2.15.26

### Patch Changes

- 9021911: Added a "Skip to main content" link to the hub. It is the first thing Tab
  reaches on every page, so a keyboard user no longer has to cross the logo,
  the GitHub link and the theme toggle before getting to the page itself. It
  stays out of sight until it is focused, and activating it puts focus on the
  main content.

## 2.15.24

### Patch Changes

- Updated dependencies [cc1c8f6]
  - @escapesuite/shared@1.4.4

## 2.15.21

### Patch Changes

- Updated dependencies [a91f1e3]
  - @escapesuite/shared@1.4.3

## 2.15.20

### Patch Changes

- 44a3b84: The download buttons now fetch the latest offline build directly. "Download the
  offline build" used to point at GitHub's bare "latest release" listing, which
  can resolve to any per-package release a version bump creates — including one
  with no offline build attached at all, for as long as it takes the next real
  build to land. The open-source section's button is now two per-app buttons,
  "Download ESCAPECRAFT" and "Download ESCAPEARTIST", each pointed at a stable
  asset URL that always resolves to that app's latest build; the hero keeps a
  secondary "All downloads" link to the GitHub releases page for anyone who
  wants to browse everything instead.

## 2.15.19

### Patch Changes

- 247f24c: Deleted two stray files from `apps/plan/public/` that `pnpm build:deploy` was copying straight onto the live `escapesuite.io` origin: `CNAME` (`escapesuite.io`), a leftover from a GitHub Pages era whose content contradicted the app's own canonical-host comment, and `og-image.png` (143 KB), an unreferenced social-share image that every page replaced with `og.png` some time ago. Neither file has any reference left anywhere in the app. Both paths now fall through to the same SPA page any unknown URL on this site does, instead of serving the stray file's own bytes.
- Updated dependencies [247f24c]
  - @escapesuite/shared@1.4.2

## 2.15.12

### Patch Changes

- Updated dependencies [0a364ea]
  - @escapesuite/shared@1.4.1

## 2.12.47

### Patch Changes

- 443d90c: The two "Download the offline build" links on the landing page now fire an
  "Offline Build Downloaded" analytics event (hosted build only, same as every
  other event) before the browser follows them to the GitHub release. Previously
  the single most interesting conversion on the page — someone leaving for the
  offline build — was invisible in the dashboard.

## 2.7.0

### Patch Changes

- Updated dependencies [7ce6894]
  - @escapesuite/shared@1.4.0

## 2.4.2

### Patch Changes

- 3b0fe5f: analytics mounts through the shared build-mode gate
- Updated dependencies [3b0fe5f]
  - @escapesuite/shared@1.3.3

## 2.3.11

### Patch Changes

- Updated dependencies [236a7dc]
  - @escapesuite/shared@1.3.2

## 2.3.10

### Patch Changes

- Updated dependencies [50491ce]
  - @escapesuite/shared@1.3.1

## 2.2.0

### Minor Changes

- 90969e4: Host embedding protocol for apps running inside another page (#320):
  
  - ARTIST posts `EXPORT_COMPLETE { blob, format, name }` to the parent window after a successful export (the download still happens).
  - CRAFT's "Send to Editor" posts `SEND_TO_EDITOR { id }` to the parent when embedded instead of opening `/artist/`; the host navigates to its own editor URL with `?loadVideo=<id>`. Existing embedders must listen for this message.
  - ARTIST URL parameters: `?suppressRestore=1` (no "Resume Previous Session?" prompt, and no session autosave in that session), `?title=<name>` (initial project name), `?hostOrigin=<origin>` (postMessage target and inbound origin filter; recommended for production hosts).
  - ARTIST ignores inbound messages that do not come from its parent window; the `GET_STATE` reply now returns live state.
  - The hosted deployment (escapesuite.io) now sends `Content-Security-Policy: frame-ancestors 'self'` (#321).

### Patch Changes

- Updated dependencies [90969e4]
  - @escapesuite/shared@1.3.0

## 2.1.0

### Minor Changes

- b9f8928: - Moved CI to a Node 24 baseline and cleared the outstanding `fast-uri` security advisories via a pnpm override.
  - MP4 export now works correctly above 1080p, falling back to H.264 Level 5.1 for 4K/1440p sources; headless render metadata is now accurate, and missing source files fail loudly instead of silently producing a broken export.
  - Shipped headless render bundle v2: sources stream in via file input and results stream out via download, with metadata probing for accurate render info.
  - Accessibility fixes across ESCAPECRAFT and ESCAPEARTIST, plus new demo media in the README.

### Patch Changes

- Updated dependencies [b9f8928]
  - @escapesuite/shared@1.2.1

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

### Patch Changes

- Updated dependencies
  - @escapesuite/shared@1.2.0

## 1.1.1

### Patch Changes

- 0020d0e: Extract analytics trackEvent to @escapesuite/shared package

  - Add @escapesuite/shared/analytics module with shared trackEvent function
  - All apps now import trackEvent from shared package
  - App-specific analytics events remain in each app

- d5477d3: Extract Sentry configuration to @escapesuite/shared package

  - Add @escapesuite/shared/sentry module with shared initSentry function
  - Support product tagging via options parameter
  - All apps now import from shared package with app-specific product tags

- 27869d5: Extract theme system to @escapesuite/shared package

  - Add @escapesuite/shared/theme module with storage-agnostic theme utilities
  - Add ThemeToggle component to shared package
  - All apps now use the shared theme module with app-specific storage adapters
  - Reduces ~500 lines of duplicated theme code

- Updated dependencies [0020d0e]
- Updated dependencies [246a63c]
- Updated dependencies [8c64a95]
- Updated dependencies [dc3194d]
- Updated dependencies [d5477d3]
- Updated dependencies [08422a9]
- Updated dependencies [27869d5]
- Updated dependencies [4fb6bd3]
- Updated dependencies [33adadf]
  - @escapesuite/shared@1.1.0

## 1.1.0

### Minor Changes

- b633d3e: Add Changesets for version and release management

  - Automated version bumping and changelog generation
  - GitHub Action creates "Version Packages" PR when changesets accumulate
  - All main apps (plan, craft, artist) version together

### Patch Changes

- 0b2af1f: Dependency cleanup and version synchronization

  - Remove unused gh-pages dependency and deploy scripts from PLAN
  - Sync @clerk/clerk-react to ^5.59.2 across all apps
  - Sync React to ^19.2.3 across all apps
  - Standardize TypeScript constraint to ~5.9.3 (patch-only updates)
