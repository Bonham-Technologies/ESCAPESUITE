# Changelog

## 2.26.0

### Minor Changes

- 6cc329a: When your organisation's browser settings turn off recording, ESCAPECRAFT now says so. If the browser blocks screen sharing without asking you, or blocks the camera or the microphone, the message names the likely cause and points to the guide. The air-gapped guide has a new section, "On a CIS-hardened browser", with the exact settings an administrator can use to allow recording at the suite's address alone, and the Known limitations page lists it too.

### Patch Changes

- 07d4aad: Opening the editor from ESCAPECRAFT no longer reloads an editor you already have open, which could lose your work. "Open Editor" now takes you back to it as you left it, and "Open in Editor" adds the recording to the project you have open. If that editor can't take the recording in, the recording opens in a second editor window.
- c4b75ed: If your browser can't start a recording when the countdown ends, CRAFT now says so, stops sharing your screen, camera and microphone, and lets you try again. Before, the countdown stayed on screen with your screen still shared.
- 19b9049: When a recording fails part way, CRAFT now stops its clock and clears the sound meters straight away. Before, the failed recording's clock kept running in the background until you closed the page, next to the clock of every recording you made after it.
- Updated dependencies [07d4aad]
  - @escapesuite/shared@1.8.1

## 2.25.1

### Patch Changes

- 5841cc0: In the recorder's player, letting go of the progress bar in another window no longer leaves the bar stuck to your mouse, and holding Escape to cancel a drag no longer closes the player. In Firefox, the End key now takes a paused recording to its very end and leaves it there.

## 2.25.0

### Minor Changes

- 3fa8fbb: You can now turn off shortcuts made of a single letter, number or punctuation key, which dictation or a stray key press can set off by accident. ESCAPEARTIST has the "Single-key shortcuts" switch at the top of its shortcuts list, and ESCAPECRAFT has it beside the keys under the Record button and in Help. Combinations such as Ctrl+Z, and Escape, Space and the arrows, keep working, and your browser remembers the choice. The Recording and Editing guides in the Docs section explain it.
- d4cb7f7: Some locked-down browsers delete what a site stored when they close, your recordings and projects included. When the browser has done that since your last visit, ESCAPECRAFT and ESCAPEARTIST now say so at the top of the page, and remind you to download each recording and save each project to a file before you close the browser. The first visit, and the first after an update, can't show it.

### Patch Changes

- 325a908: ESCAPECRAFT and ESCAPEARTIST now match the ESCAPE Suite home page: buttons, switches, focus outlines and other highlights are teal instead of pink or blue, and panels, buttons and dialogs have square corners. The record button, delete buttons and clip colours keep the colours they had. Layouts are the same, and nothing in your recordings, projects or exports changes.
- 9491886: In Firefox, starting a recording in ESCAPECRAFT could freeze the page at "Recording starts in 1" on some Linux audio setups (it was seen with PulseAudio on a heavily loaded machine). ESCAPECRAFT no longer makes the audio-clock request that could hang there, so the countdown ends and the take starts. Recordings in other browsers are unchanged.
- 28f185c: When System Audio is on, ESCAPECRAFT now tells the browser that you'd like sound with your screen. Browsers that support this may use it to point you to the audio option in the share window; others work as before.
- 2c32a54: The last blue highlights in ESCAPECRAFT and ESCAPEARTIST are now teal: ticked checkboxes and chosen options, the frame and handles around a selected or cropped clip in the preview, the zoom region, the text box you type in, and a selected video clip on the timeline, whose name is easier to read. The preview frame is one teal in both themes, so it shows on light and dark footage. Your recordings, projects and exports don't change.
- 7699a12: In the light theme, "Click record to start capturing" is now easy to read on the black preview. It was dark grey on black. The screen icon above it is a little brighter in both themes.
- 273af71: The progress bar in ESCAPECRAFT's player now works from the keyboard and with a screen reader: Tab reaches it, it says where you are in the recording, and the arrow keys, Home and End move it. With a mouse, the video now jumps when you let go of the button rather than when you press it, dragging still previews as you go, and Escape before you let go puts it back. Letting go outside the player no longer closes it.
- 2c77136: When you stop a recording, the list now scrolls to the new recording and marks it "New" for a few seconds, so you can see it was saved on a small window too. Screen readers announce that it was saved, with its name.
- ab4b467: When you move around ESCAPEARTIST with the keyboard, every control you reach now has a clear ring around it. Before, the project name, the drop-down lists and the text and number fields showed only a thin change of border, and the ring around teal buttons, such as Export video, was hard to see. In ESCAPECRAFT, the webcam size slider now shows when the keyboard is on it.
- a4fbd8d: If a separate webcam, microphone or system audio track fails to save, ESCAPECRAFT now keeps the temporary recording when crash protection is available. Free up space and choose Recover to save missing tracks without duplicating the ones already in your library. If recovery fails, reload the page to try again.
- 4155e76: ESCAPECRAFT now adds a number to a recording’s folder copy when its name is taken. The screen, webcam, audio and marks share that number, so even recordings saved in two tabs at once stay together and earlier files stay intact.
- dd4c1d1: In ESCAPECRAFT, the browser's Stop sharing button now ends and saves a picture-in-picture or cropped recording, even when paused. Stopping sharing before recording begins cancels the take.
- 9ec72f1: Cancelling a recording in ESCAPECRAFT now releases your screen, camera and microphone immediately, even while another device prompt is open. A late permission response no longer keeps a device active.
- 1cd2e35: Cancelling a recording while its thumbnail is being captured and starting another take no longer lets the old Stop button end the new take or replace its preview.
- Updated dependencies [325a908]
- Updated dependencies [2c32a54]
- Updated dependencies [3fa8fbb]
- Updated dependencies [d4cb7f7]
  - @escapesuite/shared@1.8.0

## 2.23.0

### Minor Changes

- a0f4880: A "Test microphone" button under the microphone picker lets you check your microphone before you record. It opens only the microphone you chose, shows its level on a meter, and closes it again after 10 seconds, when you click "Stop test", when you choose another microphone, or when you start recording. Nothing is opened until you click it. The first test also lets the browser show your microphones and cameras by name, so you can pick them before your first recording.
- 9fd3a84: Teams that host ESCAPE Suite on their own internal web server can now build it with no analytics code at all: `pnpm build:intranet` gives the hub, ESCAPECRAFT and ESCAPEARTIST on one address, with recording, "Open in Editor", editing, export and offline use after the first visit working as on the hosted site, and nothing sent anywhere but that server. It also writes ready-made nginx, Caddy and Apache settings that send the hosted site's security headers, and `pnpm verify-headers` checks that your server really sends them.

### Patch Changes

- c4b867c: When you record a region of the screen and the shared window changes size while you record, ESCAPECRAFT now tells you straight away that the region was lost and the rest of the recording is black, so you can stop and start again instead of recording minutes of black without knowing.
- 02d15cc: Finished recordings are now reachable on laptop-height windows such as 1366x768 and 1280x720: the sidebar scrolls instead of hiding the library below the bottom of the window, and the "Save recordings to a folder" setting is no longer cut off.
- 8fd63ef: Marks made while recording now travel further than the first "Open in Editor". A recording saved to a folder also gets a text file beside it listing each mark's time, and adding a recording to the timeline again from ESCAPEARTIST's library brings its marks back as markers, which Undo takes off again with the recording. ESCAPECRAFT's Help and the hub's limitations page say where marks go.
- 00637e8: With "Save recordings to a folder" on, ESCAPECRAFT now says "Saving to folder…" while a recording is being copied there and "Saved to" the folder once it has landed, and screen readers hear both. Closing or reloading the tab while a copy is still running asks first, so a long recording is not left half-copied.
- 0a89fc0: With "Save recordings to a folder" on, a recording that could not be copied there (a full disk, for example) no longer sometimes leaves an empty file with the recording's name in the folder. The recording stays in your library and the notice still says why the copy failed.
- dc0e675: The Docs section has full guides to recording in ESCAPECRAFT and to editing, captions, Remove silences and exporting in ESCAPEARTIST. ESCAPECRAFT's Recording Tips and ESCAPEARTIST's keyboard shortcuts sheet keep their short help and now link to the matching guide, which opens in a new tab.
- a9c7be7: The user guide now comes as one offline file too. Each release lists `ESCAPESUITE-docs-<version>.html` among its downloads: every page of the guide in a single HTML file that opens from disk with no network, with the links between pages working inside the file. The help sheets of the offline ESCAPECRAFT and ESCAPEARTIST files now say where to find it, since their "Full guide" link needs an internet connection.
- b550cc7: When ESCAPECRAFT opens and finds a recording that never finished, it no longer deletes that recording just because the small file describing it is damaged or could not be read. The recorded video and sound stay on your device instead of being thrown away, and other unfinished recordings are still offered for recovery as before.
- e54220d: Converting a recording to MP4 no longer gets stuck while it loads the separate webcam file. If the webcam file still has not loaded after 15 seconds, ESCAPECRAFT finishes the MP4 with the screen alone and tells you the camera was left out.
- 04481bc: ESCAPE Suite has its own mark: four white corner brackets around a square on teal. The hub, ESCAPECRAFT and ESCAPEARTIST now all use it as their browser-tab icon and as the icon when you install them or add them to a phone's home screen, and the hub's header shows it beside the name. The installed apps' icons also work offline.
- Updated dependencies [742c31a]
- Updated dependencies [dc0e675]
- Updated dependencies [a9c7be7]
- Updated dependencies [9fd3a84]
- Updated dependencies [04481bc]
  - @escapesuite/shared@1.7.0

## 2.22.0

### Minor Changes

- 9be4249: You can now choose which microphone and which camera ESCAPECRAFT records, from a list under the Microphone and Webcam switches, and the choice is remembered on this device for next time. The list shows device names once the browser has been allowed to use them, and updates when you plug a device in or unplug it. If the device you chose is no longer connected, ESCAPECRAFT records the default one and tells you so. A new "Voice processing" switch (on by default) turns the browser's echo cancellation, noise suppression and automatic volume off together, for recording music or a microphone that already processes its own sound.
- e4b7384: ESCAPECRAFT's Recording Tips and ESCAPEARTIST's keyboard shortcuts sheet now show, as it happens, how many network requests the page has made since it opened and to which sites, with the analytics page views and events named, plus how many attempts the site's security policy blocked and where they were headed. On escapesuite.tech it reads "This session: N requests, all to this site"; the offline file reads "0 requests". It is the page's own report, and links to the Known limitations page, which gains a section on what the count can't see (such as WebSockets, background workers and browser extensions) and how to check for yourself.
- 5c630dd: ESCAPECRAFT can now save every recording into a folder you choose, as ordinary files, so your recordings no longer live only in the browser's storage, which the browser may clear. Turn on "Save recordings to a folder" under your recordings and pick a folder: each recording saved after that is also written there, under the same name Download gives it, every track of a separate-tracks recording included. Your library works as before. If the browser needs your permission again after a reload, the setting says so and offers "Allow again"; until then, and if a copy fails (for example a full disk), the recording is still saved in your library and a message says it was not copied and why. This is offered in Chrome and Edge on a computer and in other Chromium-based browsers that have the folder picker; Chrome for Android 132 and later and Samsung Internet 29 and later have it too, but it has not been tested there. Firefox, Safari and every browser on an iPhone or iPad show no setting and work as before. The "Known limitations" page says which browsers have it.
- 9988b31: ESCAPECRAFT now keeps your speaker notes. Type your script into the new "Speaker notes" box in the sidebar: it stays on this device, comes back after a reload, and is never saved into a recording. Open Float controls and your notes show in that small window on top of whatever you are recording, where you can scroll, resize and edit them; the window opens taller to fit them, and stays its usual size when you have no notes. When you record a window or a browser tab, the floating window is not in the video; a whole-screen recording shows every window on screen, your notes included, and the "Known limitations" page now says so.
- 6fbdb46: ESCAPECRAFT can record only part of your screen. Turn on "Record only a region of the screen", start a recording, choose what to share, then draw the region on the preview (or type its position and size) before the countdown. Only that region is saved: nothing else you shared reaches the file, with or without the webcam overlay, which is placed inside the region. The region is remembered until you close the page. The Known limitations page explains what it covers.
- dfd7bc1: Mark the moments you will want to find again while you record. In ESCAPECRAFT, press M (or the new flag button next to Pause, also in the Float controls window) while a take is recording to mark a mistake or the start of a section; the button counts your marks, and the status line says "Mark 2 at 00:14" for screen readers and at a glance. Paused time is not counted, so a mark lands on the moment you saw. Open the recording in ESCAPEARTIST and each mark is a marker on the timeline ("Mark 1", "Mark 2", …) at that moment, ready to jump to, rename or turn into YouTube chapters. A take recovered after a crash keeps the marks made before it. Recordings made before this have no marks and open as they always did.

### Patch Changes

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

- 650f950: ESCAPECRAFT now keeps each recording on your device while it records. If the tab closes or crashes, or the recording ends in an error before it is saved, ESCAPECRAFT offers it back the next time you open it: Recover saves what was recorded to your library, and Discard deletes it. A recovered recording can be missing its last few seconds. In a browser that cannot keep the recording on the device (including older versions of Safari for screen-with-webcam-overlay and sound-only recordings, which they record as MP4), ESCAPECRAFT records in memory as before and tells you the recording is not protected if the tab closes. The Known limitations page now explains what this needs and what it can lose.
- 93aa54a: After your first saved recording, import or project save in a visit, ESCAPECRAFT and ESCAPEARTIST ask your browser to keep their stored recordings and media instead of clearing them automatically, and say what it answered: "Protected from automatic clean-up", or "Your browser may delete these if it runs low on space; download what you want to keep." ESCAPECRAFT shows this under your recordings, ESCAPEARTIST beside the storage figure in the media library. The Known limitations page now explains that Safari can delete stored recordings and projects after seven days of using Safari without interacting with the site.
- 8046e2e: The hosted site now works offline after the first visit. Once you have opened the hub, ESCAPECRAFT or ESCAPEARTIST on escapesuite.tech while connected, that app opens and works with no connection, recording, editing and exporting included; open each app you want once while online. Chrome and Edge also offer to install each app. When a new version is published, the app saves it the next time you open it online and shows a short "Updated" note. Your recordings and projects are stored as before; this saves only the apps themselves.
- 8ef5ae0: Your screen now stays on while ESCAPECRAFT records and while ESCAPEARTIST exports or transcribes, so a long job is not cut short by the display going to sleep. The export window says "Keeping the screen on until the export finishes." while it holds the lock. Browsers release the lock when the tab is hidden, and the apps take it again when you come back to the tab. Browsers without this feature work as before. The Known limitations page now explains that recording another window with ESCAPECRAFT hidden lets the screen sleep as your system settings say.

### Patch Changes

- cb5fab8: Deleting a recording in ESCAPECRAFT now asks first. The question names the recording and, when a take was recorded as several files (a separate webcam, microphone or system audio track), says how many files will be deleted. Cancel or Escape keeps it, and only the dialog's Delete button removes it. The question appears inside ESCAPECRAFT itself, so it also works when ESCAPECRAFT is embedded in another page.
- b7fb2e2: Recordings made in Firefox now play back in their true colours. Firefox stored their colours one way but labelled them another, so every player showed them slightly off (reds and greens up to about a tenth too bright or too dark). ESCAPECRAFT now labels them correctly, the way ESCAPEARTIST already does for its Firefox exports.
- 61221ec: ESCAPE Suite's address is now escapesuite.tech. Links to escapesuite.io and www.escapesuite.io still work and forward to the same page, and the Privacy, Terms and Limitations pages now name escapesuite.tech.
- 89fb884: Screen-and-webcam recordings made in Chrome or Edge now show their true colours when you open them in Firefox, in ESCAPEARTIST's preview and in what it exports there. They used to carry an invisible transparency layer, and Firefox draws any video with one in shifted colours (reds and greens off by up to about a seventh). Recordings made before this update keep the layer and still look shifted in Firefox; in Chrome and Edge they look right.
- Updated dependencies [93aa54a]
- Updated dependencies [8ef5ae0]
- Updated dependencies [b7fb2e2]
  - @escapesuite/shared@1.5.0

## 2.20.0

### Patch Changes

- 67a7525: Links to Bonham Technologies now go straight to https://bonham.tech/ instead of through the www redirect, and the hub footer has a "Support & sponsorship" link to the support retainer and sponsor tiers on bonham.tech.
- def4feb: The Float controls window now shows the 3-2-1 countdown where the timer is, tells screen readers when the countdown starts and when the take is recording, paused, saving and saved, and prints why Record is unavailable instead of hiding the reason in a tooltip.
- e7b0155: The ESCAPEARTIST card on the home page now mentions removing silences and adding captions. ESCAPECRAFT's Recording Tips explain Float controls, the always-on-top window with the timer and record, pause and stop buttons, in browsers that can open it.
- f5f72b0: The Privacy Policy, Terms of Service and Known limitations pages now load with their own title, description and address for search engines, instead of the home page's, so they show up as separate pages in search results. The home page, ESCAPECRAFT and ESCAPEARTIST have shorter titles and descriptions that fit in a search result without being cut off.

## 2.19.0

### Patch Changes

- a7f05cc: In a narrow window, the playback dialog's buttons (play, mute, fullscreen and the rest) are now 44 × 44 pixels instead of shrinking to 32, so they are easier to hit with a finger or on a touch screen. Nothing changes in a normal-sized window.
- 0f6ae30: A recording that cannot start now says which source failed. When the camera is refused after you have already chosen what to share, ESCAPECRAFT used to say "The browser refused the capture", which read as if the screen share had failed; a camera that was missing or in use by another app got only "The recording could not be started." The notice now names the camera, the screen or the microphone, and says whether permission was refused or the device was not found or in use — for example, "The camera could not be opened (not found, or in use by another app) — nothing was recorded."
- 49a1f2d: If the camera can't be opened when you press Start, ESCAPECRAFT now records your screen (and microphone) without it and tells you the camera isn't in the recording, instead of stopping and throwing away the screen share you just granted. A camera-only recording still stops, since it would have no picture.
- 49a1f2d: A source that can't be recorded (no microphone, a blocked camera, or no system-audio support in this browser) now shows as off, and screen readers announce why. It used to look switched on while the recording quietly left it out. Your choice is kept and comes back when the device is available.
- 92ce7f3: In a narrow ESCAPECRAFT window (a split screen, a small embed, about 390 px wide), the recording preview now keeps a proper 16:9 size instead of shrinking to a thin strip, and the "← ESCAPE Suite" link in the header shrinks to just the arrow so it no longer wraps onto three lines over the app's title. The page scrolls to reach the record button when it doesn't fit.
- a5e2271: ESCAPECRAFT and ESCAPEARTIST now show which version you are running. In ESCAPECRAFT it is at the foot of Recording Tips (the Help button); in ESCAPEARTIST it is at the foot of the keyboard shortcuts sheet (press `?`). The offline download also says "offline file", so you can tell an old downloaded copy from the hosted app. Include that line when you report a problem.
- 49a1f2d: Start no longer hangs at 00:00 when the computer has no working sound output. After 5 seconds the recording fails with a message about the audio, and ESCAPECRAFT is ready to try again instead of needing a reload.
- 49a1f2d: A microphone-only recording in Firefox now stops and saves. Pressing Stop used to freeze the timer and the take never reached your library.
- 732d97c: A WebM recording no longer shows a length about a second short, in the playback window or in other players after download. This happened when the last part of a recording held a single frame, most often on short Firefox microphone takes.
- e435a66: Importing media into ESCAPEARTIST, reopening a project and saving a take in ESCAPECRAFT now work
  in Safari Private Browsing. Safari refuses to store files there the usual way, so the suite
  stores their bytes instead and reads them back as the same file.
- d9984d9: Recording in Safari no longer hangs at Start. The recorder now reads the picture from a video
  element Safari will actually play (falling back to the on-screen preview), and if no picture
  arrives within a few seconds the take fails with a notice instead of waiting forever.
- b22a1bd: ESCAPECRAFT can float its recorder controls. In Chrome and Edge, "Float controls" (next to the keyboard shortcuts under the record button) opens a small always-on-top window with the timer, the microphone and system-audio level meters, and Pause/Resume, Stop and Cancel, so you can record another app full screen and still see and stop the take without switching back. R, P and S work in that window too, and closing it leaves the recording running. It needs no network, so it works in the offline file as well.
- 6051aba: The hosted site's analytics no longer send the page's query string. When a website embedded ESCAPECRAFT or ESCAPEARTIST, anything it put in the app's address (a video's address, a project title, a whole project, its own address or a window name) used to be sent to Vercel Web Analytics with every page view and event. Each record now carries only the page's path, such as `/artist/`. The offline build is unchanged: it sends nothing at all.
- 6d53701: New ESCAPECRAFT screen and webcam recordings now seek reliably frame by frame in Chrome and Edge, even when the capture stutters. A take could hold two frames at the same instant, which Chrome could never seek past; editing such a take in ESCAPEARTIST then needed a slow recovery during export, adding seconds per affected clip. Recordings made from now on never have this problem.
- 05deacd: Licence changed from MIT to the Apache License 2.0 from this release; earlier releases remain MIT. The site footer, home page, Terms of Service and the apps' "about" text now say Apache License 2.0, and contributions need a DCO sign-off (see CONTRIBUTING.md).
- Updated dependencies [e435a66]
- Updated dependencies [6051aba]
- Updated dependencies [d3889ef]
- Updated dependencies [05deacd]
  - @escapesuite/shared@1.4.10

## 2.18.27

### Patch Changes

- 8fa2110: Three controls now carry their visible text in their accessible name (WCAG 2.5.3 Label in Name, ESCSUITE-334), which axe-core 4.14 checks by default. In ESCAPEPLAN, the header's logo link reads "ESCAPE Suite" with a real space between the two words, so its name "ESCAPE Suite Home" contains it. In ESCAPECRAFT, each recording row's M4A button is named "Download <name> as M4A audio" instead of "... as audio (M4A)", because a parenthesised "(M4A)" is not the word "M4A" the button shows. In ESCAPEARTIST, the timeline's Add Track button is named by its visible "Add Track" instead of a different "Add new track"; the title stays as a description. A speech-input user can now activate each control by saying what it shows.

## 2.18.16

### Patch Changes

- 462a996: A microphone unplugged mid-recording no longer stretches its track to the whole take
  
  When a screen-plus-webcam recording keeps the microphone (or the system audio) as its own track and that source goes away part-way through — the microphone unplugged, the audio share stopped — its file always stopped there, but ESCAPECRAFT saved it as if it lasted the whole take. The library showed the take's length for it, and ESCAPEARTIST placed a microphone clip as long as the whole recording over the shorter sound. The track is now saved at its own length, so the library shows how long it really is and ESCAPEARTIST places it at that length. Recordings saved before this keep the length they were saved with.

## 2.18.11

### Patch Changes

- 8894387: An audio-only recording's playback dialog shows one glyph instead of two stacked
  
  The paused play button used to be drawn on top of the speaker picture, so the two blurred together. Now one centred icon does both jobs: a play triangle while paused and the speaker while playing. Video recordings are unchanged.

## 2.18.9

### Patch Changes

- e891dbd: A screen-plus-webcam recording now carries a real seek index
  
  A screen-plus-webcam recording saved by ESCAPECRAFT now carries a real seek index, so Firefox and other players can scrub it and ESCAPEARTIST on Firefox can export it. Before this, the repair ESCAPECRAFT runs over such a recording when it saves it wrote an empty index, because Chrome stores that kind of recording's frames in a form the repair did not look at; Chrome could still scrub it, Firefox could not. The same applies to any recording made through the browser's own recorder. Recordings saved before this need to be re-recorded or re-imported through ESCAPEARTIST's fix.

## 2.18.7

### Patch Changes

- bee8617: The offline ESCAPECRAFT now records audio through the AudioWorklet when opened from disk
  
  The downloaded offline ESCAPECRAFT now records audio through the AudioWorklet in Chrome, as the hosted one does. Opened from a file, Chrome refused the worklet's script and every take quietly used the older, drift-prone audio path; the script is now offered a second way when the first is refused, and the console says which one loaded.

## 2.18.2

### Patch Changes

- a2ba063: Recording sound no longer creates fresh memory on the audio thread for every piece of sound
  
  The AudioWorklet that collects a recording's sound used to make two new buffers for every ~85 ms piece of sound it handed to the page, leaving about 32 KB to be cleaned up on the audio thread itself several times a second for as long as the recording ran — and cleanup on that thread is one of the things that can cause an audible glitch. The page now hands each piece's buffers back once it has encoded them, and the audio thread reuses them, keeping at most four pairs in reserve, so once its first buffers have come back a recording in progress allocates nothing new there, unless the page falls more than four pieces behind; the short final piece at stop is still a copy. What is recorded is unchanged.

## 2.16.6

### Patch Changes

- 873a8cc: Recordings capture their sound through an AudioWorklet, so audio and video stay in sync however busy the page gets
  
  A recording's sound used to be collected by a ScriptProcessorNode, whose callbacks run on the page's main thread: when the page was busy some of them never arrived, and ESCAPECRAFT had to estimate how much sound was missing and fill it with silence. Wherever the browser offers an AudioWorklet — on escapesuite.io too, whose security policy now allows it — the sound is now collected on the audio thread itself, which never skips a beat and records exactly where each piece of sound belongs — so nothing is lost, nothing has to be made up, and a pause leaves no gap or overlap in the audio. Browsers without an AudioWorklet, or that refuse to load it, keep the previous behaviour unchanged, and the browser console says once per recording which of the two was used.

## 2.16.5

### Patch Changes

- c7669ac: Long recordings no longer drift further out of sync the longer they run
  
  A screen or webcam recording's sound could slide further from the picture the longer it ran — on a busy machine by seconds over ten minutes, and on any machine slowly over an hour — because the sound and the picture were timed by two different clocks. They are now timed by the same one: a moment of sound the browser drops is kept as a moment of silence instead of pulling everything after it early, a moment that only arrived late is not mistaken for one that was lost, the picture follows the audio device's own clock, and a computer whose audio runs at a rate other than 48 kHz is recorded at the rate it really uses — or, if that rate cannot be recorded, the recording says so instead of starting without sound.

## 2.15.73

### Patch Changes

- be3e45e: The offline ESCAPECRAFT disables its editor buttons wherever it is opened — from disk or from a plain web server — unless it was built with an address for ESCAPEARTIST.
  
  Opened from a web server instead of from disk, the offline recorder used to offer "Open Editor" at an address that does not exist there and send you to a 404. It now disables both editor buttons with the same reason it gives from disk, unless the build was given an absolute address for ESCAPEARTIST. Shared gains `editorUrlIsRelative()`, the check behind it.
- Updated dependencies [be3e45e]
  - @escapesuite/shared@1.4.9

## 2.15.72

### Patch Changes

- c20846f: A microphone-only recording plays with a speaker glyph instead of a black box, the player's error message says "recording", and the time and the name in its controls no longer run together.
  
  Playing back a take recorded with only the microphone used to open a black 300 by 150 box, and the player's failure message called every recording a "video". The player now shows a speaker icon on its dark surface for a take with no picture (clicking it still plays and pauses), the message reads "This recording could not be played.", and the time readout and the recording's name are spaced apart.

## 2.15.71

### Patch Changes

- Updated dependencies [a2bfdd1]
  - @escapesuite/shared@1.4.8

## 2.15.61

### Patch Changes

- 834c895: The 3-2-1 countdown is announced to screen readers — "Recording starts in 3", 2, 1 — so the cancel window is no longer silent.
  
  The countdown digit was drawn on screen only, so between pressing Record and the take starting a screen-reader user heard nothing, even though that is the window in which the take can still be cancelled. The header's status region now says "Recording starts in 3", "…in 2" and "…in 1" as the numbers change, and the on-screen digit is hidden from assistive technology so it is not read twice. When the take starts the region already says "Recording", so nothing more is added.

## 2.15.60

### Patch Changes

- 4225c31: Downloads are named `recording_YYYY-MM-DD_HH-mm-ss` from the take's own timestamp, so they sort by time and keep their date in every language's digits.
  
  In a browser whose language writes digits that are not 0-9 (Arabic, Persian, Hindi, Bengali and others), every WebM, MP4 and M4A download used to be called `recording_____…` and two takes could not sit in one folder. The filename now comes from when the take was recorded rather than from the name shown in the list, which still follows your language. A webcam or audio part of a separate-tracks take keeps its label on the end, for example `recording_2026-10-10_15-04-05_webcam.webm`.

## 2.15.59

### Patch Changes

- c6d6a0b: Clicking Play twice quickly no longer keeps a recording's bytes in memory for the rest of the session.
  
  Two clicks on Play before the screen refreshed each made their own playback link, and only the second was ever released, so the first recording's bytes stayed in memory until the tab closed. The playback link is now tracked in one place: the latest click wins, an earlier click that finishes late releases its link instead of showing it, and closing the player or leaving the app releases whichever link is live.

## 2.15.56

### Patch Changes

- 9cf0fdc: A saved take records the frame rate it was captured at
  
  A saved take records the frame rate its recorder was configured to capture at, read from the one setting every capture uses and labelled as configured, so ESCAPEARTIST can tell it from a rate it measured itself. A sound-only part still records no frame rate.
- Updated dependencies [9cf0fdc]
  - @escapesuite/shared@1.4.7

## 2.15.37

### Patch Changes

- Updated dependencies [f2bd30b]
  - @escapesuite/shared@1.4.6

## 2.15.35

### Patch Changes

- b251da3: A webcam track whose thumbnail could not be saved is no longer reported as lost
  
  A webcam track whose thumbnail could not be written is still listed in the library (with the placeholder tile) and still deleted with its take, instead of being reported as lost while its bytes stayed in storage.

## 2.15.30

### Patch Changes

- e48f6c6: The offline recorder no longer offers editor buttons that open an error page
  
  If you ran the downloaded ESCAPECRAFT file by double-clicking it, "Open Editor" and each recording's "Open in Editor" button opened a browser error page, because the editor they pointed at doesn't exist when a page is opened from disk. Now, opened that way, both buttons stay in place but are greyed out, with the reason beside them: "Open the offline ESCAPEARTIST file and import this recording's WebM." Your recordings are saved as before and Download WebM still works. Nothing changes on the website, or when the recorder is embedded in another page.
- Updated dependencies [e48f6c6]
  - @escapesuite/shared@1.4.5

## 2.15.29

### Patch Changes

- 3115fcd: Cmd+S, Cmd+P and Cmd+R no longer stop, pause or start a take, and holding a key no longer repeats its action. The playback dialog no longer eats the browser's own chords, so Cmd+0 still resets zoom and Cmd+Left still goes back.

## 2.15.24

### Patch Changes

- cc1c8f6: Neither app had a React error boundary, so a render-time bug anywhere in the tree used to unmount the whole thing to a blank page — and in ESCAPECRAFT, whatever recorder was live kept capturing into a UI nobody could see or stop.
  
  `@escapesuite/shared` gets one `ErrorBoundary` component, mounted by `bootstrapApp()` around every app's root. It shows one minimal, accessible panel — a heading, one sentence, a Reload button, `role="alert"` — with no app-specific copy, logs the error to the console in dev only, and calls an optional `onError(error, info)` so a host app can release anything a crash would otherwise leave dangling.
  
  ESCAPECRAFT passes an `onError` that disposes the live take: the same `disposeRecorder()` and `stopAllStreamsRef.current()` the unmount teardown already calls, now reachable from outside React because `onError` is bound once at bootstrap, before any component (and so any ref) exists. ESCAPEARTIST holds no live capture a crash could leave running, so its `onError` is a documented no-op.
- Updated dependencies [cc1c8f6]
  - @escapesuite/shared@1.4.4

## 2.15.22

### Patch Changes

- 559bb9e: Cancelling the share picker now says so
  
  If you clicked "Start recording" and then cancelled the screen-share picker, or refused a camera or microphone prompt, you used to get a generic "The recording could not be started." — the same sentence as any other failure, with no hint that nothing went wrong on the app's end. You now get "The browser refused the capture — nothing was recorded.", because that notice was already written and wired up, but a wrapping bug kept it from ever firing. Refusing a device that genuinely is not there (no camera, no microphone) still gets the generic sentence — that is a separate case this fix leaves alone.

## 2.15.21

### Patch Changes

- Updated dependencies [a91f1e3]
  - @escapesuite/shared@1.4.3

## 2.15.19

### Patch Changes

- Updated dependencies [247f24c]
  - @escapesuite/shared@1.4.2

## 2.15.17

### Patch Changes

- 6c38e0f: A stuck thumbnail no longer freezes a save, a refused microphone no longer costs you the window you just shared, and Space presses the button you have focused
  
  Three fixes to ESCAPECRAFT. **The save can no longer get stuck.** Saving a recording decodes one frame of it for the library tile, and a file the browser's decoder would neither open nor reject left the app sitting on "Saving…" with no way out but reloading the tab. That decode now gives up after a few seconds and the recording is saved with a plain placeholder tile instead — the same tile a recording whose frame cannot be read has always got. **A microphone that cannot be opened no longer throws away your screen share.** If you picked a window and then the microphone prompt was refused, the device was already in use, or it was unplugged, the whole take was cancelled and you had to start again. Now the take goes ahead without the microphone, and the header says "The microphone could not be opened — recording without it." so you know the recording has no microphone in it. A refused screen share still cancels the take, because there would be nothing to record, and so does refusing the camera when you asked for a picture-in-picture overlay. **Space works on the playback dialog's Close button.** Pressing Space on it played or paused the video instead of closing the dialog; Space now presses whatever control you have focused, and is still play/pause when focus is on the video or the dialog itself.

## 2.15.16

### Patch Changes

- 8ed81f8: Fixed a WCAG AA contrast failure in the light theme's muted text colour
  
  The light theme's `--text-muted` token, used for an unavailable source row's label and the "no system audio" meter label, measured 3.74:1 against the sidebar background — under the 4.5:1 minimum, and a real accessibility defect regardless of browser. It only showed up as a test failure in Firefox because Chromium's run of the same scenario happened not to mark that particular row as unavailable; a cross-browser accessibility sweep caught it. The token is darkened to clear AA with headroom, and a unit test pins the measured contrast ratio so neither theme can regress silently again.

## 2.15.12

### Patch Changes

- 0a364ea: Seven small fixes from the latest accessibility and correctness sweep: a cancelled take no longer leaves its preview frame for the next one, "Upload to host" never broadcasts a recording's bytes to the wrong page, the separate-tracks storage check now reaches the Record button itself, a failed MP4/M4A conversion of a deleted recording says so, the playback dialog's volume slider is reachable by keyboard and screen readers, a progress-bar drag can no longer leak listeners if the dialog closes mid-drag, and the webcam overlay's position and shape buttons announce which one is selected.
  
  A handful of small but real bugs: ending a take by closing the browser's "Stop sharing" bar right after cancelling a previous one could save the new recording with the old one's thumbnail; switching on "Record webcam as a separate track" and then recording with only enough storage for one track used to start the take anyway instead of refusing it up front; converting a recording to MP4 or M4A after it had been deleted from ESCAPEARTIST's media library in another tab silently did nothing instead of saying so; the volume slider only existed in the page while the mouse was hovering it, so it had no name for assistive tech and no way for a keyboard user to reach it; dragging the scrubber and then closing the player left two listeners attached to the whole document forever; and the webcam overlay's corner and shape buttons marked the current choice with styling alone, with nothing for a screen reader to read.
  
  Two more ways a take's leftover preview frame could survive are now closed too: a cancel that landed while the frame was still being captured, and a take that was thrown away by a recording failure rather than a cancel — both now clear it the moment the next take starts. "Upload to host" now also says, in plain language, when it couldn't send a recording because the page embedding ESCAPECRAFT hasn't identified itself. Converting a recording whose bytes are already gone now also refreshes the storage estimate, so the Record button doesn't keep reporting room that quietly isn't there any more. And the webcam overlay's position and shape buttons are each grouped and labelled ("Webcam position", "Webcam shape") for screen readers, not just individually marked.
- Updated dependencies [0a364ea]
  - @escapesuite/shared@1.4.1

## 2.15.9

### Patch Changes

- cc95055: Pressing Escape while a recording is being saved no longer throws the save away, and a save that finishes can no longer disturb the take you started after it
  
  Stop a take and ESCAPECRAFT writes it to storage — repairing the container, reading the metadata, decoding the thumbnail and making two database writes — which on a long recording is a few seconds with "Saving…" in the header. Pressing Escape in that window used to be read as "cancel": the app went straight back to idle, the sources unlocked mid-write, and Record came back to life, all while the save was still running behind it. Start a second recording there and the first save's own "finished, back to idle" landed on the new take, which then carried on recording with the app insisting nothing was happening — no Stop button and no Cancel button, and clicking Record again started a third take over the top of it. Escape now does nothing at all while a take is saving, the way it already does nothing when there is nothing to cancel, and a save's completion is tied to the take it saved, so a finished save can only ever settle its own take's state — whatever happened in the meantime. Pressing Escape never costs you the recording — the write was always finishing behind the scenes, and now the app knows it. A save that genuinely fails still says so.

## 2.12.47

### Patch Changes

- 443d90c: Deleting a recording from the library now reports a "Recording Deleted"
  analytics event (hosted build only) — the event was already declared and unit
  tested, but nothing in the app ever called it, so every delete was invisible
  in the dashboard. It fires once per row the user deleted, not per companion
  file the cascade removed with it, and not at all when the delete fails.

## 2.12.44

### Patch Changes

- c4c528a: The composite MP4's camera border matches the preview again (ESCSUITE-144), an orphaned recording opens in the editor instead of failing (ESCSUITE-145), and the library says when a recording's file is gone (ESCSUITE-146)
  
  A separate-tracks take's composite MP4 drew the camera's white border and rounded corners at a flat pixel count of the raw capture, rather than scaling them the way the inset around the camera already scales — so a 1920-wide take's downloaded MP4 showed the border and the corner at two thirds the fraction of the frame the live preview, and ESCAPEARTIST's own import, both agree on. Both are now scaled the same way, and the live preview is unchanged.
  
  "Open in Editor" on a recording's row always sent the take's primary id — correct for an ordinary companion, but wrong for an orphaned one whose primary had been deleted from ESCAPEARTIST's media library elsewhere: the editor was handed an id nothing answered to and reported "Recording not found" for a file that was still in storage and still listed in the library. That row now falls back to its own id, and opens alone in the editor instead of failing outright.
  
  Pressing Play or Download on a recording whose file has already been removed from storage — most commonly, deleted from ESCAPEARTIST's media library in another tab — used to do nothing at all: no dialog opened, no file downloaded, and nothing was said, while the row kept showing its name, duration, size and thumbnail as if it were still there. Both actions now say so through the library's notice. Nothing is disabled: a row like that is still deletable.

## 2.12.42

### Patch Changes

- fc3af4b: A take recorded with Screen and Webcam both off (Microphone alone) is now stored as an audio recording — no invented 1920x1080 frame, no generated thumbnail — the same way its mic and system-audio companions already are, so ESCAPEARTIST places it on an audio track instead of a picture-less video clip. Its library row also greys out the MP4 button with the same "no picture" reason M4A already gives for a silent take, instead of offering a conversion that could only fail after the click (ESCSUITE-143).

## 2.12.36

### Patch Changes

- 195acfb: A composited picture-in-picture recording no longer leaves a hidden capture running after you stop it
  
  Stopping a screen-plus-webcam (picture-in-picture) take released the camera and microphone, but the canvas that combined them into one picture kept quietly capturing in the background for the rest of the session — one for every such take. It is now released the moment the take stops, the same as everything else the recording used.

## 2.12.34

### Patch Changes

- 627af99: MP4 downloads no longer freeze the tab on an old recording, and no longer fail on the shape of a screen
  
  ESCSUITE-135: converting a recording that was saved before its file was repaired for seeking (every MediaRecorder take from a couple of ESCAPECRAFT versions back, and any take whose repair failed at save time) could lock the whole tab: the converter read the recording's length as unknown and, believing it had unlimited frames left to encode, kept drawing and encoding the same last frame forever once playback ended. Cancel did nothing, because the tab had stopped responding. Converting to MP4 now recovers the original recording length from what was saved alongside it, and if that isn't available either, it refuses the conversion with a plain message instead of running away.
  
  ESCSUITE-136: a screen recording made with the camera overlay on could fail to convert to MP4 with "H264 only supports even sized frames" — a real recording, with nothing wrong with it, just refused. This hit by default on every current MacBook Pro, because the camera-overlay compositor's own math produces a screen height that comes out odd at those screens' resolutions. MP4 conversion now trims at most one extra row or column of pixels (invisible in the output) so the video encoder always gets a size it accepts.

## 2.12.31

### Patch Changes

- 2289290: The "sharing your screen" bar no longer stays up after ESCAPECRAFT gives up waiting for the camera or microphone
  
  If you shared your screen and then left a camera or microphone prompt sitting unanswered — or a driver simply never answered it — ESCAPECRAFT already gave up after a minute and returned you to idle, but the screen share you'd already granted kept running in the background until that stalled prompt was eventually dealt with, which could be never. It now stops the screen share (and anything else already granted) the moment it gives up, not whenever the stalled prompt finally settles — including a prompt answered well after the minute is up, and including a take you cancelled yourself while it was still waiting.

## 2.12.29

### Patch Changes

- b6ac037: The microphone and system meters go quiet the moment a recording stops
  
  The level meters used to keep showing whatever they last read once a take
  ended — a mic bar frozen mid-swing, a system-audio bar stuck wherever it was
  — until the next take's own sound moved it again, including when a take was
  cancelled or Escape was pressed rather than stopped normally. They now go
  back to zero the instant a take ends, however it ended — stopped, cancelled,
  or the app going away mid-take — so nothing left over from one take can be
  mistaken for something happening in the next.

## 2.12.27

### Patch Changes

- 5c8133b: A late callback from a cancelled take can no longer tear down or save over the one that replaced it
  
  The recorder's five state-changing callbacks used to act on whatever the recorder, tickers and streams the refs held when they fired, not on the recorder they were built for. A recorder cancelled and disposed can still report a dead encoder or flush a last chunk afterwards (rare, not impossible), and if a new take had already started by then, that late `onError` disposed the live recorder and stopped its streams under it, and a late `onStop` — past `cancelledRef`, which a start resets — would have saved the old take's blob as the new one's. Each callback now closes over the exact recorder instance it was created for and returns early once it is no longer the current one, the same identity the start path already carries with its attempt token — which also means a recorder's own late `onStop`, arriving after its own `onError` already disposed it and reported the take as failed, is dropped rather than saved as a success.

## 2.12.24

### Patch Changes

- c6bcc66: Record always comes back, even when the browser never answers
  
  If you started a recording and then left the share picker or the camera prompt sitting — or a camera or microphone driver simply never answered — ESCAPECRAFT used to sit on "preparing" forever, with a Record button that did nothing and nothing said about why; only a reload got the app back. It now stops waiting after a minute, says "The browser did not answer the capture request — try again." and returns to idle, and if the browser hands the capture over later it is released rather than left running behind an idle screen. Pressing Escape while a take is preparing also frees Record straight away instead of only when that outstanding request finally settles, so you can start the next take immediately — and the take you abandoned cannot come back and take the new one's place.

## 2.12.17

### Patch Changes

- 43e52c6: Fixed a failed thumbnail write reporting a recording as "not saved" when it was in fact stored
  
  A recording's thumbnail is written to storage after its (much larger) video, so a storage quota running out was most likely to hit the thumbnail rather than the video — and when it did, the whole save used to fail: "The recording could not be saved — it is not in your library," even though the video and its metadata were already committed. The take was invisible in the library until the next reload, was already available to ESCAPEARTIST in the background, and — for a "Record webcam as a separate track" take — its webcam, microphone and system audio companions were never written at all. A thumbnail is cosmetic: a failed thumbnail write (or a thumbnail that can't be decoded from the file) is now logged to the console and the take is added to the library without one, exactly like a companion part that couldn't be saved; only the video and its metadata failing to write still reports the recording as not saved.

## 2.12.15

### Patch Changes

- 5a59bf9: The Sources and Webcam Overlay panels now stay locked until a finished take is done saving, and the save itself only ever uses the settings that take was actually recorded with
  
  Finishing a take used to leave the Sources panel and the Webcam Overlay panel unlocked while "Saving…" was still on screen. Toggling System Audio or moving the webcam overlay during that window looked like it could still change the take being written — a control that appears live when it is not. Both panels are now disabled for as long as a take is being saved, the same as while it records, and `System Audio`, the webcam toggle and the webcam overlay's position/size/shape are captured once when a take starts and carried through to the save, rather than read again from whatever the panels show by the time the save runs.

## 2.12.13

### Patch Changes

- 1116572: Fixed deleting a recording while it was converting to MP4 or M4A stranding the app's one conversion slot
  
  Deleting a recording while it is converting to MP4 or M4A now cancels that conversion, instead of leaving every other recording's MP4/M4A buttons stuck on "one conversion at a time" for however long the orphaned conversion still needed. A conversion that finishes anyway, just after its recording was deleted, no longer downloads a file named after a recording that's already gone. Also: deleting a recording now revokes its thumbnail's memory (and reloading the library revokes the old thumbnails first), and deleting a take with several files (camera, microphone, screen) now deletes its companion files first and the main recording last, so a failure partway through can no longer leave an orphaned file behind — you'll see a message if any part couldn't be deleted.

## 2.12.11

### Patch Changes

- 8debbbf: Fixed a recording's saved duration counting a final pause left open when Stop was pressed
  
  Pausing a recording and then pressing Stop without resuming first — rather than resuming and then stopping — used to add the whole paused span onto the take's duration: a 10 second recording paused for 60 seconds and then stopped was saved, listed and analytics-reported as 70 seconds long, and any player reading that duration scaled its seek bar to match. This only affected takes recorded through the MediaRecorder path (composited picture-in-picture, audio-only takes, and any browser without WebCodecs) — the WebCodecs recording path already got this right. The recorder now finishes latching the open pause before handing off to the browser's stop, so the reported duration matches what was shown on screen the moment before Stop was pressed.

## 2.12.10

### Patch Changes

- 48e5913: During the 3-2-1 countdown, the record button now cancels the countdown instead of pretending to stop a take that hasn't started
  
  The big record button used to read "Stop recording" for the whole countdown, but a recorder can't be stopped before it starts, so clicking it did nothing at all — the countdown kept ticking and the take began anyway. During the countdown the button now reads "Cancel countdown" and cancels it, exactly like pressing Escape or clicking the bar's own Cancel button already did, so all three now agree.

## 2.12.7

### Patch Changes

- 61cb025: Cancelling a take while the screen-share or camera prompt is still up now really stops it
  
  Pressing Escape — or closing the recorder — while ESCAPECRAFT was still waiting for the capture left the browser's sharing bar and the camera light on for the rest of the session, behind a UI that said idle: the cancel had nothing to release yet, and the request that arrived afterwards went on to build the whole take anyway. It now releases whatever the request handed back and builds nothing on top of it — no preview, no compositor, no recorder and no AudioContext — so repeated cancels no longer use up the browser's supply of them and leave later takes unable to start. Two fast clicks on Record (or two presses of R) also start one take rather than two.

## 2.12.1

### Patch Changes

- 356406a: Removed the unused compatible-WebM re-encode
  
  An internal VP9 + Opus re-encode path that no button ever reached has been deleted. Nothing changes for you: the WebM download is the stored take, already seekable, and MP4 and M4A are unchanged.

## 2.11.9

### Patch Changes

- e7aa7d7: A conversion whose video cannot start playing now tears itself down like every other failure: a refused `play()` goes out through the converter's one failure exit, cancelling the frame callback it had just requested on the `requestVideoFrameCallback` path (the animation-frame fallback never gets as far as scheduling one), pausing both the screen and (on a composite) the camera element, reporting the camera part that never drew a frame, and dropping the abort listener — then rejecting with the play error itself, as it always did.

## 2.11.8

### Patch Changes

- 28db367: A conversion that hits an error while reading frames now fails with that error instead of staying on "Converting…" forever.
  
  Every frame of an MP4 or composite conversion is drawn from a browser callback — a `requestVideoFrameCallback`, an animation frame, an `ended` listener — and the browser swallows a throw out of one of those: it is reported to the page, and nothing else happens. The next frame was never requested, the capture promise never settled, so the conversion's one `finally` never ran, every encoder it had built stayed open and the recording row never left "Converting…". A `drawImage` or an overlay draw from an element that has errored, and a `VideoFrame` built on a zero-sized canvas, all raise exactly that; ESCSUITE-74 removed the one cause that was reachable in practice (a dead encoder's `encode()`), and this covers the shape whatever the cause.
  
  Each of those callback bodies now takes the same exit the cancellation path takes — stop the loop, stop both elements, stop listening, reject with what was thrown — so the failure reaches the library as `Conversion failed: …` and the encoders are released. Pinned by one arm per callback and per path in `converter.test.ts`, each with a one-second timeout, because a regression here is a hang (ESCSUITE-78).

## 2.11.5

### Patch Changes

- 0357ffa: A cancelled or failed MP4/M4A conversion no longer leaves hardware encoders open, and an encoder failure now says what the encoder said.
  
  Every `VideoEncoder`/`AudioEncoder` a conversion builds is registered and released in that conversion's one `finally`, guarded on the codec having not already closed itself — the `close()` calls used to sit on the success path, after the flush, where a cancellation or a failure part-way never reached them.
  
  And an asynchronous codec failure now reaches the caller. The `error:` callbacks only wrote a console line, so the conversion carried on handing frames to a dead encoder — whose `encode()` throws from inside a `requestVideoFrameCallback`, where nothing catches it, so the conversion hung, holding every other encoder open, and the row never returned to idle. The callback now aborts the work in flight and the conversion rejects with the codec's own error, so the library says `Conversion failed: <what the encoder said>` instead of nothing at all. No file is muxed out of an encoder that has died, and cancelling still outranks a failure: a conversion the user cancelled raises no notice, exactly as before.
  
  Ceilings for it are exact in `converter.perf.test.ts` — encoders built against encoders released, on the success, cancellation and encoder-failure outcomes of all three conversions (plain MP4, composite MP4, M4A) — and the WebCodecs test double is now strict about a second `close()`, the way the real API is (ESCSUITE-74, closing the tripwire ESCSUITE-66 had to leave lenient).

## 2.11.3

### Patch Changes

- 98bd2f7: Leaving the recorder while it is still setting up no longer leaves codecs, outputs and an
  audio graph behind, and no longer reports a failure for a recording that never existed.
  
  `WebCodecsRecorder.initialize()` awaits half a dozen times — the capture `<video>` starting,
  the AudioContext resuming, the muxer's `Output.start()`, each codec's `configure()`, each
  companion pipeline — and a take can be thrown away inside any one of those awaits: closing or
  navigating away from the recorder calls `dispose()` synchronously while the start it is parked
  on carries on underneath, and so does the recorder itself when the capture ends mid-setup. The
  teardown had already run and cleared its registries by the time the parked step resolved, so
  everything setup went on to build afterwards was built into a recorder nothing would ever tear
  down again: a second AudioContext with its own node graph, up to four Mediabunny outputs
  holding their encoders and their targets open, up to five codecs each holding a hardware
  encoder session, and a capture-track listener that could no longer be removed. Setup then
  walked into one of the fields the teardown had nulled and failed — and the failure was reported
  to the user as "The recording could not be started" for a take they had already walked away
  from. The level meters got one stray zeroed reading pushed at the app on the way past, which is
  a whole re-render on behalf of a recording that no longer existed.
  
  Setting up now stops where it stands: the teardown raises a flag, every await in the setup path
  is followed by a check, and whatever the resolving step produced is released — the codec
  closed, the output cancelled — through the same registries a cancelled take uses, so the
  recorder's conservation laws (every codec closed, every started output cancelled or finalized,
  every source node disconnected) hold for this exit too. Level monitoring is now started from
  outside that path, so it cannot be reached at all once a take has been disposed. `initialize()`
  resolves quietly rather than failing, and the start path drops a countdown it can no longer run
  — a capture stopped during setup used to leave a 3-2-1 counting down over a recorder that was
  already gone — and withholds the notice, so nothing is said about a recording that never
  existed. Nothing changes for a take that is recorded, stopped and saved.

## 2.11.0

### Patch Changes

- 9a4b7ca: Internal only, with no change to what anything records or draws: the webcam overlay's border
  colour and width, and its corner radius, are now named constants in
  `core/overlayGeometry.ts` rather than literals repeated at four call sites.
  
  ESCAPEARTIST reproduces the same border on a handed-over webcam clip (ESCSUITE-65), so both
  apps now name the same numbers in one place each and a change to the border here cannot
  silently stop matching what the editor draws. The live preview, a composited
  picture-in-picture recording and a re-composited MP4 all paint exactly the pixels they did
  before — pinned by the compositor, converter and overlay-geometry suites, which are unchanged.

## 2.10.5

### Patch Changes

- e667c66: The "Record webcam as a separate track" setting is now fixed at the moment a take starts.
  
  Flipping it while a recording is running no longer changes how that take is saved: the
  recording is stored as the mode it was started in — camera placement and all — even when the
  browser loses the extra files on the way out, where before such a take was filed as though it
  had been recorded as one composited file.
  
  Internal tidy behind it: the toggle no longer borrows the capture sources' CSS class (same
  appearance, one fewer way for a test to address the wrong button), and a test that removed a
  browser API now puts it back the way it found it.

## 2.10.4

### Patch Changes

- 62597d0: A cancelled or failed separate-tracks take no longer leaves encoders, outputs or audio nodes open, and an unplugged microphone mid-take ends its own track instead of going silent.
  
  None of this is visible to a user who records, stops and saves — it is what a take that is *cancelled*, or one whose companion pipeline fails, used to leave behind. `WebCodecsRecorder` now keeps construction-order registries of the codecs, Mediabunny outputs and audio source nodes a take builds, and its teardown works through all three: every codec that is not already closed is closed (guarded, because `close()` on a closed codec throws), every output still mid-file is `cancel()`led so Mediabunny releases its encoders and its target, and every `MediaStreamAudioSourceNode` is disconnected rather than waiting for the `AudioContext` to close. A separate-tracks take was leaving five codecs, four outputs and five source nodes open per cancelled take.
  
  Alongside that: an output abandoned because its companion could not be set up, or because that companion encoded nothing, is cancelled rather than left started; each frame reader is cancelled once and dropped instead of twice; an encoder that finishes configuring after a `dispose()` is closed rather than assigned back over a torn-down recorder; and the `AudioData` of a buffer whose `encode()` throws is closed in a `finally` instead of leaking once per callback.
  
  Every companion now watches its own track's `ended`, not just the camera's: an unplugged microphone ends that pipeline where its source died — the part is finalized short, and the screen keeps recording — where before a dead source node went on feeding silence into a `ScriptProcessorNode` that went on firing, so the part came out as long as the take and inaudible for most of it. A part that was cut before its first buffer is left out of the take entirely, and the controller's existing `SEPARATE_TRACK_NOT_SAVED` notice is what tells the user.

## 2.10.3

### Patch Changes

- 5e863bf: A recording whose microphone could not be opened no longer claims to have audio.
  
  The stored `hasAudio` was the microphone *toggle*, and a toggle only asks: on a machine
  with no microphone the capability is missing, the capture comes back empty, and the take is
  recorded with no sound in it — while both of its records said it had some and the M4A
  button offered an audio download of that silence, which could only fail. The answer is now
  the track the take really acquired, resolved once when the take starts (the same fact the
  recorder builds its audio parts from and the controller counts them with), so the take, its
  parts and its buttons cannot disagree. Such a row's M4A button is now disabled and says
  why: "This recording has no audio". The system-audio half is unchanged — ticking it still
  only asks, and the browser's own share dialog still answers.

## 2.10.1

### Patch Changes

- 66e57aa: The separate-tracks toggle's storage warning now says "Not enough storage for separate
  tracks — delete a recording first," matching a mode that can write up to four files (screen,
  webcam, microphone, system audio), not two.

## 2.10.0

### Minor Changes

- ba9326e: **"Download as MP4" on a recording made with "Record webcam as a separate track" now gives you
  one file with the webcam in it** — the screen with the camera back in the corner, at the size
  and in the shape it was recorded in, circle or rounded rectangle. It is the same picture the
  preview showed you while you were recording, drawn by the same code, so the two cannot come
  out differently.
  
  The note that used to sit under such a take — "MP4 and M4A cover the screen track only — the
  webcam track is not included yet" — is gone, because it is no longer true. **M4A was never
  missing anything**: the mixed sound has always been on the screen recording, so the audio-only
  download has always been the whole take, byte for byte.
  
  Each part is still downloadable on its own as WebM from its own row, and MP4 and M4A are still
  the whole take's downloads, on the take's first row.
  
  If the webcam's own file cannot be read — cleared, deleted by hand, or unreadable — you still
  get an MP4 of the screen rather than nothing at all, and ESCAPECRAFT says the webcam is not in
  it instead of letting you find out by watching the file.
  
  **For pages that embed ESCAPECRAFT:** `UPLOAD_RECORDING` may now carry an extra
  `payload.parts` — every file of the take at once, the screen part included, each with its own
  id, role, name, bytes and start offset. `payload.id`, `payload.name` and `payload.blob` are
  unchanged and are still the screen part, so **a host that ignores `parts` needs no change and
  behaves exactly as it does today**. A host that wants the whole take reads `payload.parts`
  when it is there and falls back to `payload.blob` when it is not — it is absent for a
  recording that is a single file. The message does not get bigger in any way that matters: the
  files cross as references, not as copies. A single part's row still has its own "Upload to
  host" button, which posts that part alone, for hosts that would rather ask for one thing at a
  time.

## 2.9.0

### Minor Changes

- 8527a18: "Record webcam as a separate track" now splits the sound as well as the picture. A take
  recorded with it on produces a file per source: the screen, the webcam, the microphone and the
  system audio — whichever of them the take actually had — all from one recorder off one clock, so
  they line up by construction rather than by measurement. Each appears as its own row in the
  library under its take, labelled with the track it is ("Webcam track", "Microphone track",
  "System audio track"), playable, downloadable and deletable on its own; deleting the take
  deletes all of them.
  
  **The screen recording still carries the mixed audio**, exactly as before. Downloading the
  screen part alone gives you a complete, audible recording, and nothing about a take recorded
  without the mode changes at all. The audio files are extra — for anyone who wants to level the
  microphone against the system audio, or cut one out, in the editor.
  
  The toggle's help text says so before you choose it. It still costs about **twice the CPU and
  twice the storage**, it is still **Chromium/Edge only**, and where a browser cannot serve it the
  toggle stays on screen and disabled with the reason said out loud.
  
  A lost track never costs the take: if one source's encoder, muxer or save fails, everything else
  is still recorded, stored and listed, and the app says a separate track could not be saved. That
  one sentence replaces the webcam-specific wording, because it is now true of any of the three
  companion tracks rather than only the camera.
  
  Unchanged, and still named on the row it applies to: **MP4 and M4A of a separate-tracks take
  cover the screen track only for now** — they carry the mixed audio, so they are complete
  recordings, but the webcam track is not drawn into them yet. Download any part's own WebM from
  its row until the composite lands.
  
  **ESCAPEARTIST needs no change for this.** The handoff already resolves every part of a take by
  its `takeId` and places each one on its own track, and the microphone and system roles were
  already in the order it reads them in — so an audio part sent over arrives beside the screen and
  the camera the way the camera did.

## 2.7.0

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

### Patch Changes

- Updated dependencies [7ce6894]
  - @escapesuite/shared@1.4.0

## 2.6.2

### Patch Changes

- e9a7a90: Two honesty fixes in the recorder.
  
  A take recorded with "System Audio" ticked in CRAFT but the tick box cleared in the browser's
  own share dialog has no sound in it at all, and is now stored as having none — both records
  are built from `microphoneEnabled || (systemAudioEnabled && systemAudioShared)`, the flag the
  controller already read off the display stream when the take started (ESCSUITE-62). Before, the
  take was marked as having audio and its M4A button offered an audio-only download of silence.
  
  And the codec probe now answers for H.264 and AAC independently: `supported`/`reason` are the
  MP4 verdict, `audio`/`audioReason` the AAC one (ESCSUITE-61). A browser with an AAC encoder and
  no H.264 encoder gets a disabled MP4 button and a working M4A one, instead of both disabled with
  a sentence about video; the silent-MP4 note reads the AAC sentence too.

## 2.6.1

### Patch Changes

- 834e059: ESCAPECRAFT: the M4A button tells the truth after a reload, and the clock stops redrawing the app
  
  Two small fixes with nothing else in common.
  
  **A recording now remembers whether it had sound.** Whether a take captured
  audio was only ever held in memory, so after a reload every recording in the
  library claimed it had some — which put an enabled M4A button on screen-only
  takes, where the conversion could only fail and say so. The answer is now
  written into the recording's stored metadata when the take is saved, from the
  same expression the library entry uses, and read back on load. Recordings saved
  before this change keep the benefit of the doubt: their M4A button stays on
  offer, and the converter still refuses the ones with nothing to convert.
  
  **The elapsed timer and the countdown no longer re-render the whole screen.**
  The duration ticks once a second for the whole length of a take, and the
  countdown three times before one; each tick used to redraw the header, the
  sources panel, the library, the preview stage and the transport bar, for a value
  that moves five characters or one digit. The two numbers now subscribe to the
  store where they are drawn, so a tick costs exactly that and nothing else —
  which matters most on the low-spec machines this tool is meant to run on. No
  visible change.

## 2.6.0

### Minor Changes

- b4946d3: ESCAPECRAFT: download a recording's audio on its own, as M4A
  
  A third download per row, beside WebM and MP4: **M4A** — the take's audio alone,
  AAC in an MP4 container (`audio/mp4`, `.m4a`). A mic-only take is already an
  audio recording, but what ESCAPECRAFT stores for it is an audio-only WebM: it
  plays, and it is not an "audio file" to most tools — and the MP4 conversion is
  no help, since a take with no picture in it fails part-way through that one.
  Now the sound of any take comes out as a file audio editors, podcast tools and
  phones open.
  
  The conversion is local, like the others — `decodeAudioData`, a WebCodecs AAC
  encode, a Mediabunny mux — and it is the tail of the MP4 conversion and nothing
  else: no playback, no canvas, no video frames, so it costs a fraction of an MP4
  of the same take. The two conversions share one slot (one at a time, whichever
  it is), one progress row with a Cancel button, and one notice channel, whose
  wording is now the format-neutral "Conversion failed: …".
  
  It is gated in the same "say why, do not hide" shape as the MP4 button, with one
  difference that follows from the format: a browser with no AAC encoder still
  writes a *silent* MP4, and cannot write an M4A at all, so there the M4A button
  is disabled with the probe's own sentence while MP4 stays on offer. A take with
  no audio in it disables M4A alone, saying so.
  
  Out of scope, and named here so it is not mistaken for shipped: the other half
  of the original request — handing microphone and system audio to ESCAPEARTIST as
  *separate* tracks — needs the recorder to write two audio tracks, which is
  ESCSUITE-14's shape and not this change.

## 2.5.2

### Patch Changes

- 8222d37: `Compositor.start()` on a running compositor now replaces its render loop instead of orphaning the first one, so a later `stop()` ends the loop rather than only the newest chain (ESCSUITE-58; defensive — nothing in the app starts a compositor twice). The previous `captureStream()` stays with whoever was handed it.
- 65438d0: Stop the endless media-error loop every saved recording left behind. From the first recording
  you saved, the tab kept a CPU core busy until you reloaded the page — a fresh recording, the
  preview and the rest of the app all had to share what was left.
  
  `thumbnailGenerator`'s cleanup emptied the `<video>`'s `src` while its own `onerror` was still
  attached, and an empty `src` is a load failure rather than a release: the browser answers it
  with an `error` event. That went straight back into the cleanup that emptied `src`, which
  emptied it again — so each saved take left a detached element spinning error → cleanup → error
  at roughly 44,500 iterations a second for the rest of the session. The handlers now come off
  before the element is released, and the release uses `removeAttribute('src')` + `load()`, which
  raises no error and manufactures no `MediaError` at all — only `abort` and `emptied`, which
  nothing listens for.
- 914829c: Fix WebM container repair, which had been failing for every MediaRecorder take since the Vite 7 → 8 upgrade.
  
  `webm-duration-fix` is CommonJS (`exports.default` plus `__esModule`), and Vite 8 changed what a default import of such a module binds to: it moved dep optimization and the build to Rolldown and aligned CJS interop with Node's, so the import yielded the whole `module.exports` object instead of the function on it. Calling it threw `TypeError: fixWebmDuration is not a function`; `useRecordingSave` caught that, raised the `NOT_SEEKABLE` notice and stored the raw blob — so PiP takes, audio-only takes and takes in any browser without WebCodecs were saved with no Duration and no Cues and would not scrub. It affected the shipped build, not just the dev server.
  
  The dependency moved to Vite 8 on 2026-03-14, so **every ESCAPECRAFT release from 2.1.0 through 2.5.1 is affected**. There is no migration: takes those builds stored are still missing their Duration and Cues and are not repaired retroactively — in-app playback papers over it with the saved duration, but the WebM itself, and any copy already downloaded, stays unseekable. Re-record it, or use the row's MP4 download, which re-encodes the take into a fresh container.
  
  `converter.ts` now resolves the import to a function itself, accepting either interop shape, and a real PiP take is recorded and checked for a finite duration in both `apps/e2e` pipelines (dev server and the combined production build) so the regression cannot come back unseen.

## 2.5.1

### Patch Changes

- d6cf29c: Composite picture-in-picture frames at the target rate, and never store a non-finite duration.
  
  The PiP compositor's render loop gated on `now - lastFrameTime < 1000 / targetFrameRate`
  and snapped `lastFrameTime` to the drawing frame's own clock. `1000 / 30` is bit-for-bit
  `2 * (1000 / 60)`, so two 60 Hz animation frames cleared a 30 fps gate with **zero** margin:
  any dispatch jitter below the ideal refused the second frame and the draw waited for a
  third, 50 ms after the last one instead of 33 ms. Real takes composited 22.4–22.8 fps
  against a 30 fps target. The gate is now a deadline with a 4 ms tolerance, advanced on the
  schedule rather than from the drawing frame's clock, with a resync so a stalled tab catches
  up instead of bursting. A PiP recording gets the frames it was always supposed to.
  
  `useRecordingSave` also hardens its duration guard. `metadata.duration > 0` on its own would
  accept the `Infinity` an unrepaired MediaRecorder WebM reports for its duration; nothing
  delivers that today — the metadata helper already maps a non-finite duration to the timed
  one — but the hook should not depend on it, so the guard is now
  `Number.isFinite(metadata.duration) && metadata.duration > 0`, falling back to the recorded
  duration as before. No behaviour change on any recording you can currently make.

## 2.5.0

### Minor Changes

- 39cf86e: Recordings can be uploaded to an embedding host
  
  Every row in the recordings library gains an "Upload to host" button when
  ESCAPECRAFT is running inside an iframe: it posts `UPLOAD_RECORDING
  { id, name, blob }` to the parent window, handing over the stored blob itself
  by structured clone. A host that cannot reach the shared IndexedDB no longer
  has to. Standalone ESCAPECRAFT never draws the button — there would be no one
  to post to — and nothing goes over the network either way. A host that offers
  this action should name itself with `?hostOrigin=`: without it the post is
  addressed to `'*'`, which hands the recording's bytes to whatever page is
  framing ESCAPECRAFT.

### Patch Changes

- b724b65: WebCodecs recordings keep A/V sync at capture rates below 30 fps

## 2.4.2

### Patch Changes

- Updated dependencies [3b0fe5f]
  - @escapesuite/shared@1.3.3

## 2.4.1

### Patch Changes

- bd0a805: The MP4 button now checks the browser can encode H.264 before offering the download, instead of failing partway; if it cannot encode AAC the MP4 is offered without audio and says so, before the conversion and again after it. It reads "Checking..." for the moment that check takes, and where H.264 is missing it stays on screen, disabled, saying why.

## 2.4.0

### Minor Changes

- 4d62686: Download recordings as MP4 (H.264 + AAC) again — converted locally in the browser with progress and cancel; WebM stays the instant option.

## 2.3.11

### Patch Changes

- 7609a12: Lower CPU use while recording: only the audio meters redraw when levels change. The rest of the recorder — the header, the recordings list, the preview stage and the transport bar — is no longer redrawn a dozen times a second for the length of a take.
- Updated dependencies [236a7dc]
  - @escapesuite/shared@1.3.2

## 2.3.10

### Patch Changes

- Updated dependencies [50491ce]
  - @escapesuite/shared@1.3.1

## 2.3.9

### Patch Changes

- 47f2b92: Lower CPU use while recording: the audio meters now update about 12 times a second instead of on every frame, and a recording with no microphone or system audio no longer runs a meter at all — its meters are zeroed once at the start of the take instead.

## 2.3.8

### Patch Changes

- e66fb39: Dialogs behave like dialogs, for the keyboard and for a screen reader.
  
  - **Escape closes them.** The Recording Tips dialog had no way out but the mouse; it now
    closes on Escape, as the playback dialog already did.
  - **Focus goes in, stays in, and comes back.** Opening either dialog moves focus into it,
    Tab and Shift+Tab cycle within it instead of wandering onto the app behind, and closing it
    puts focus back on the button that opened it.
  - **The recorder's shortcuts no longer fire from inside a dialog.** Pressing R while the
    Recording Tips dialog was open started a screen recording behind it, complete with the
    browser's capture prompt; P, S and Escape reached the recorder the same way. Nothing
    behind a dialog takes keys now. Inside the playback dialog, the player keeps its own keys
    — Space, M and the arrows still work.
  - **The Recording Tips can be scrolled from the keyboard.** The tips scroll and hold no
    controls of their own, so there was nothing to Tab to and no way to reach the text below
    the fold without a mouse.
  - **The live recording label, the timer and the notice line are readable.** Their red was
    4.2:1 against the app's background, under the WCAG AA minimum; it has been lifted to
    5.7:1. The record button and the recording dot keep the original brand red.
- ee3d206: The record button tells the truth, and a failure is no longer silent.
  
  - **Record is disabled until it can actually record.** It used to be live from the first
    paint, while the browser was still being asked what it can capture — an early click did
    nothing at all, with no explanation. It now waits for that answer, and stays disabled
    with the reason on screen when nothing you have switched on can be captured in this
    browser, or when there is no storage space left for another take. The R shortcut follows
    the same rule.
  - **A recording that failed to save says so.** A failed save used to look exactly like a
    successful one: nothing in the library and nothing to explain it. Failures — a save that
    did not complete, a recordings list that could not be read, a capture the browser
    refused — are now announced in the header.
  - **You are told when system audio was not shared.** Switching on "System Audio" only asks
    for it; the browser's own share dialog has a separate tick box. If it was left clear, the
    app now says so and greys the System meter instead of leaving it sitting at zero.
  - **A recording that may not scrub says so.** When the container repair fails the take is
    still saved, as before, but you are told it may not be seekable rather than discovering
    it later.
  - **Downloads no longer get cancelled in some browsers**, and re-opening a recording no
    longer shows the previous one's duration.
- 5da3ddc: Three recorder fixes:
  
  - Pressing Escape during the countdown now releases the recorder along with the capture. It used to leave the audio graph and level monitor running, so a handful of cancelled takes in a row would exhaust the browser's audio contexts and stop recording from starting at all.
  - Microphone-only recordings work again. With both Screen and Webcam switched off, starting a take failed outright in Chrome; audio-only takes now record through the MediaRecorder path.
  - Stopping the screen share at an awkward moment is handled properly for screen-only and webcam-only takes. If the recording is paused, it now finishes and saves what was captured instead of sitting in Paused over a dead capture and producing a truncated file; if it happens during the countdown, the take is abandoned and the app returns to idle instead of starting a recording with no source; and if it happens just after you press Stop, the recording is still saved rather than being reported as a failure. Picture-in-Picture takes still cannot detect the share ending — the recorder there sees the composited canvas, not the screen itself.

## 2.3.1

### Patch Changes

- f46d27a: Internal: the thumbnail size and quality constants now have a single definition, shared between the preview-thumbnail helpers and the generator.

## 2.2.9

### Patch Changes

- 2b7f5db: Internal: the recorder screen is split into focused modules; no behaviour change.

## 2.2.5

### Patch Changes

- a71c87d: Preview playback does far less work per frame: the preview canvas is rasterised at its displayed size (a 4K project now plays at full frame rate instead of ~12 fps), the timecode and timeline playhead no longer re-render the editor each tick, and scrubbing with several clips on one source no longer composites twice.
  
  The picture-in-picture compositor no longer restores its canvas state twice per frame.

## 2.2.4

### Patch Changes

- 39a8f27: - A transition with media on only one side now runs as the transition it is: a wipe clips that side to the region it should occupy and a slide moves it, instead of every type fading.
  - A dissolve blurs in the preview the way it already did in an export, so what you see on the canvas is what the exported file contains.
  - The inspector no longer reads an opaque fill whose colour happens to end in `00` — pure red `#ff0000`, black `#000000` — as "no fill": the fill button, the colour picker and the fill-opacity slider all go by the colour's alpha channel now.
  - A clip whose media has not loaded no longer takes transform handles or counts as a video in the preview.
  - A recording that is cancelled stays cancelled: a recorder that flushes its last chunk after you cancel no longer saves that take to the library.

## 2.2.2

### Patch Changes

- 38d540f: Follow-up fixes from the coverage program:
  
  ESCAPECRAFT:
  
  - Closing or navigating away from the recorder mid-countdown or mid-take left the countdown and duration timers ticking and the screen, webcam and microphone still live; everything is now released as the recorder goes away.
  
  ESCAPEARTIST:
  
  - Ctrl/Cmd + "=" and Ctrl/Cmd + "-" zoomed the timeline and swallowed the browser's own page zoom; they now reach the browser, while plain "+", "=" and "-" still zoom the timeline.
  - Re-adding media the library already holds, unchanged — as a restored session does — recorded an undo step that undid nothing.

## 2.2.1

### Patch Changes

- f2b1be4: Bugs found and fixed while bringing both apps under a coverage floor:
  
  ESCAPECRAFT:
  
  - A recording whose thumbnail could not be extracted in time leaked the blob URL it had opened.
  - Converting a recording with an already-cancelled export hung instead of stopping straight away.
  - Cancelling a conversion between its two passes left the video and audio encoders open.
  - A compositor overlay with zero padding was given the default padding instead.
  - The screen and webcam capture stayed live after a take ended, so the browser kept showing "sharing" and the camera light stayed on.
  - The microphone stayed live after a take ended, for the same reason.
  - Disposing a recorder stopped nothing, leaving its combined stream running.
  
  ESCAPEARTIST:
  
  - Starting a new project left the previous project's markers on the timeline.
  - MP4 exports played a wipe-up transition as a wipe-down and vice versa; they now match the preview.
  - Cancelling an export while it was muxing was ignored, and the export finished anyway.
  - Ctrl+B never split the selected clip, and Ctrl+V changed the active tool instead of pasting.
  - Dragging a left, right, top or bottom resize handle in the preview resized both axes at once instead of the one being dragged.
  - Restoring a session could list the same media twice in the library.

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

## 2.0.0

### Major Changes

- ESCAPECRAFT is now free and open source under the MIT license.

  **Breaking changes:**

  - Removed all licensing, subscription, and account gating. There is no sign-in,
    no trial, no plan check — every feature is available to everyone.
  - Removed export watermarks. Recordings and exports are unbranded regardless of
    how the app is run.
  - Removed the license-key entry flow from the offline build. The standalone
    single-file build now runs with no key and no activation step.

  **Distribution:**

  - Offline single-file builds are attached directly to each GitHub Release,
    replacing the gated download portal. Grab `ESCAPECRAFT-2.0.0.html` from the
    latest release and open it on any machine — including air-gapped networks.

## 1.4.0

### Minor Changes

- 2f796b1: Add flexible download format options and recording improvements

  **New Features:**

  - Three download format options: WebM (Instant), WebM (Compatible), and MP4 (Universal)
  - Help modal with recording tips and best practices
  - MP4 export using WebCodecs + Mediabunny (H.264 + AAC)

  **Improvements:**

  - Improved screen capture source selection (excludes self-capture)
  - Fixed download dropdown positioning
  - Added track ended event handlers for graceful recording stops
  - Better WebM metadata using webm-duration-fix library

  **Download Options:**

  - WebM (Instant): Fast download, works in browsers and VLC
  - WebM (Compatible): Re-encoded for Windows Media Player compatibility
  - MP4 (Universal): H.264 + AAC for maximum compatibility everywhere

- f37d020: Add WebCodecs-based recorder for proper WebM container output

  - New `WebCodecsRecorder` class using WebCodecs API and Mediabunny for muxing
  - Produces properly structured WebM files that work in Windows Media Player
  - Falls back to MediaRecorder-based recorder when WebCodecs is not available
  - Added `recorder-factory.ts` for automatic recorder selection based on browser support
  - VP9 video encoding at 2.5 Mbps, Opus audio encoding at 128 kbps
  - Preserves all existing recorder functionality (pause/resume, duration tracking, audio levels)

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

## 1.0.0 (2026-01-05)

### Features

- add Clerk auth integration and trial watermarks ([68980e2](https://github.com/bonham-technologies/ESCAPESUITE/commit/68980e2aca94a4f5ebfe9804b290996ca016bd97))
- add playback review and download for recordings ([561d278](https://github.com/bonham-technologies/ESCAPESUITE/commit/561d278d82f39c4152c6afebbf3e892af796832a))
- add testing infrastructure and CI pipeline ([28a577b](https://github.com/bonham-technologies/ESCAPESUITE/commit/28a577b2705ca54cefc6eac0d1d34abeccea59ec))
- initial ESCAPECRAFT recorder implementation ([4939b9b](https://github.com/bonham-technologies/ESCAPESUITE/commit/4939b9be4600fba6e35d5a50ae59b2dabaf98d29))

### Bug Fixes

- handle WebM metadata extraction issues ([e35ce4a](https://github.com/bonham-technologies/ESCAPESUITE/commit/e35ce4a8822eb83cb3ac3a5b1800cef7b8a008cb))
- improve recording save reliability and audio levels ([2f5209f](https://github.com/bonham-technologies/ESCAPESUITE/commit/2f5209ff711647f1938fa3271f894e544fcbc50f))
- resolve lint errors for CI ([b96f913](https://github.com/bonham-technologies/ESCAPESUITE/commit/b96f9138b404456ac55c849ba5a8ba9f89fbb55f))
- resolve lint errors in AuthGate.tsx ([2fd6ba6](https://github.com/bonham-technologies/ESCAPESUITE/commit/2fd6ba67b80dac096b14d92362b9d7065140abe7))
- update navigation links for new URL schema ([76c0a4a](https://github.com/bonham-technologies/ESCAPESUITE/commit/76c0a4a7f138af8834841229605a77a83cdd3a98))
- WebM scrubbing support and UI overflow ([65217f3](https://github.com/bonham-technologies/ESCAPESUITE/commit/65217f3b877d60fcb84ecb7fd64d9cdc5b7a6343))
