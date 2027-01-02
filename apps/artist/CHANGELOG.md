# Changelog

## 2.26.0

### Patch Changes

- 989f030: An edit made while a project plays is now saved for recovery within ten seconds. Before, it was saved only once playback stopped, so a crash or a closed tab during a long playback could lose it.
- 6e745a9: When you take a clip out of a multiple selection with Ctrl+click (Cmd+click on a Mac), the properties panel, Duplicate and Delete now all act on the clip that is still selected. Before, the panel and Duplicate could use one clip while Delete removed another. Duplicating a clip or adding a text or shape now also leaves only the new item selected, and splitting a clip outside the selection leaves only its first half selected.
- 07d4aad: Opening the editor from ESCAPECRAFT no longer reloads an editor you already have open, which could lose your work. "Open Editor" now takes you back to it as you left it, and "Open in Editor" adds the recording to the project you have open. If that editor can't take the recording in, the recording opens in a second editor window.
- 186c6e1: You can now add your own media using only the keyboard: Tab to "Drop media or click to browse" and press Enter or Space to choose files. Before, this needed a mouse or touch.
- Updated dependencies [07d4aad]
  - @escapesuite/shared@1.8.1

## 2.25.1

### Patch Changes

- 0b01bde: When a clip's media is no longer stored in the browser, saving a project as a download now tells you which media was left out, instead of saying "Project saved successfully". Save & Load no longer opens the other project straight after saving an incomplete copy: it tells you what is missing and lets you keep your current project or load the other one anyway.
- da7a418: While a project is loading, the editor behind the "Loading project..." screen no longer takes keyboard shortcuts. An edit made then, such as Ctrl+D to duplicate a clip, used to disappear when the load finished. The editor takes keys again as soon as the project has opened, or has failed to open.
- 3aadb8a: MP4 export no longer finishes with black frames when the browser can play a video's sound but not its picture. The export now stops and names the file it could not read, as WebM and GIF export already do, and saves nothing. It also stops when a video becomes unreadable part-way through, instead of leaving the clip out of the rest of the file. A microphone recording with no picture still exports.
- dd70e97: Importing a video whose picture your browser cannot decode now says so and names the file. Before, only its sound was imported, without a word, and exporting it gave a black video. Convert such a file to an H.264 MP4 or a WebM and import it again. Microphone recordings and other files with no picture still import as audio.
- 3d509e7: "Try a sample project" no longer slows down when you switch to another tab while the sample is being made. And neither it nor an import fails any more because its tab was in the background for too long: it finishes when you come back.
- 04e0b77: A marker deleted from the timeline, by a double-click or with Delete, can now be brought back with Undo, with its label and colour. A message says that it was deleted and which keys bring it back.
- fc1d37d: When you restore a session that another window saved again, or a project could not be saved before opening another, the dialog says so once. The same message no longer appears again after you answer. Two GIF export errors now say "section or timeline", like the rest of the export dialog.
- 57fda33: An export no longer fails with "Could not read …" because its tab was in the background while it was loading your recording. It waits, and carries on when you come back to the tab.

## 2.25.0

### Minor Changes

- 757b9f4: You can now select, move and trim clips on the timeline from the keyboard. Press Tab until a clip has a ring around it, choose a clip with the arrow keys, and move it with Alt and an arrow: a frame at a time, or a second with Shift too. Shift+Enter switches to trimming the clip's start or end. Screen readers announce each clip's name, kind, start and length, and whether it is selected. The shortcuts list and the Editing guide in the Docs section have all the keys.
- 3fa8fbb: You can now turn off shortcuts made of a single letter, number or punctuation key, which dictation or a stray key press can set off by accident. ESCAPEARTIST has the "Single-key shortcuts" switch at the top of its shortcuts list, and ESCAPECRAFT has it beside the keys under the Record button and in Help. Combinations such as Ctrl+Z, and Escape, Space and the arrows, keep working, and your browser remembers the choice. The Recording and Editing guides in the Docs section explain it.
- c9fcbd9: The left and right arrow keys now move the playhead one frame instead of a whole second, so you can find an exact frame from the keyboard. Hold the key to keep stepping, or add Shift to move a second. The two step buttons under the preview do the same, and the preview shows the exact frame you land on. The shortcuts list and the Editing guide in the Docs section have the new keys.
- d4cb7f7: Some locked-down browsers delete what a site stored when they close, your recordings and projects included. When the browser has done that since your last visit, ESCAPECRAFT and ESCAPEARTIST now say so at the top of the page, and remind you to download each recording and save each project to a file before you close the browser. The first visit, and the first after an update, can't show it.

### Patch Changes

- 325a908: ESCAPECRAFT and ESCAPEARTIST now match the ESCAPE Suite home page: buttons, switches, focus outlines and other highlights are teal instead of pink or blue, and panels, buttons and dialogs have square corners. The record button, delete buttons and clip colours keep the colours they had. Layouts are the same, and nothing in your recordings, projects or exports changes.
- 195847b: In the export dialog's Advanced options, each Format choice (WebM, MP4, GIF) now shows its radio button beside its name instead of above it, and screen readers announce the three as one group called "Format".
- 4b32211: On portrait projects (taller than wide), export sizes such as 720p now mean 720 pixels wide, so 720p of a 1080×1920 project is 720×1280, the usual smaller size for Shorts and Reels. They used to mean the height, which made 720p a narrow 406×720. The Resolution list no longer shows 1080p beside Project when they are the same size, and the File size suggestion offers the new sizes too. A portrait GIF at the default 480p is now 480×854 instead of 270×480, so it is a bigger file. Headless render jobs follow the same rule for `options.resolution`. Landscape and square projects export exactly as before.
- 31cadcb: When "Try a sample project" fails because the browser's storage for the site is full, ESCAPEARTIST now says "Storage quota exceeded. Remove some media to free up space." instead of only "Couldn't make the sample project.", so you know freeing space will fix it.
- aaad67a: In the export dialog, choosing No limit for File size and exporting with the quick button (Export WebM…, Export Section or Export Full Video) now remembers that choice. Before, the dialog kept bringing back the File size limit from your last Advanced export every time it opened, which turned the quick buttons off again. Closing the dialog without exporting changes nothing that was saved.
- 2c32a54: The last blue highlights in ESCAPECRAFT and ESCAPEARTIST are now teal: ticked checkboxes and chosen options, the frame and handles around a selected or cropped clip in the preview, the zoom region, the text box you type in, and a selected video clip on the timeline, whose name is easier to read. The preview frame is one teal in both themes, so it shows on light and dark footage. Your recordings, projects and exports don't change.
- 35b7749: In the Media Library, a file's Add to timeline (+) and remove (×) buttons now show when you reach them with the Tab key, with a clear outline around the one in focus. On a touch screen they always show. Before, they appeared only under the mouse pointer. With a mouse nothing changes.
- 6f34b19: A clip on the timeline now keeps one colour while you trim or move it, instead of flickering as the pointer crosses its edge. Letting go of a trim or a move over empty timeline no longer jumps the playhead there or clears your selection. A plain click there still does both. The playhead also stays put when you let go over the clip itself.
- 764ea9b: A finished export now stays on screen until you press Done, and shows the file's name and size, with your File size limit when you set one.
- 79510bf: After you press Silence, the in and out points are cleared, so Export offers the full video again instead of the short part you silenced. Undo brings the points back with the sound. The part between the points is now called a "section" everywhere, including the line under the timeline and the user guide, and a status message no longer covers an open dialog: one that comes up behind a dialog stays until you close it. If Save & Load cannot save your project, the dialog itself now says why.
- ab4b467: When you move around ESCAPEARTIST with the keyboard, every control you reach now has a clear ring around it. Before, the project name, the drop-down lists and the text and number fields showed only a thin change of border, and the ring around teal buttons, such as Export video, was hard to see. In ESCAPECRAFT, the webcam size slider now shows when the keyboard is on it.
- 911065d: The small buttons beside each track in ESCAPEARTIST are easier to press: the arrows that move a track up and down, Mute, the volume slider, the track's name, the markers on the ruler and Clear All in the Media Library are all at least 24 pixels each way. The arrows now sit in the same row as Hide, Lock and Delete, so a longer track name fits above them.
- 340f035: Setting In and Out at the same time keeps the last point. Projects saved with an empty range open again with their markers and media intact.
- 2593ab4: If you switch projects while ESCAPEARTIST is saving, the new project keeps its own save destination. Saving a new project asks you to pick a file even if the previous save just finished.
- 683f435: In ESCAPEARTIST, Cancel or Escape during Save & Load keeps your project open. A save already in progress can finish without replacing your later edits.
- bb6b30b: ESCAPEARTIST ignores late file selections and cancelled loads. Once a project starts loading, wait for it to finish before opening another file.
- 0bc420c: ESCAPEARTIST now offers to restore your text, shapes and captions even if you haven't imported any media.
- e1b998b: Ripple Delete in ESCAPEARTIST now keeps picture and sound in sync when a linked microphone starts late or stops early. The clips move together until one reaches the start of the timeline or another clip. A locked track still blocks the whole edit.
- 364afc6: When one clip fades into a clip already playing on another track, ESCAPEARTIST now keeps the second clip moving from the right moment. Video exports, GIFs and still frames follow its trim and speed, including in headless renders.
- 59441ea: WebM, GIF and still-frame exports now stop and name the file when the browser cannot read a required picture. An incomplete export no longer looks successful.
- e98a062: An MP4 export of MP4 clips no longer slows to a crawl when you switch to another tab in Chrome, Edge or Firefox while your computer's video encoder is busy.
- Updated dependencies [325a908]
- Updated dependencies [2c32a54]
- Updated dependencies [3fa8fbb]
- Updated dependencies [d4cb7f7]
  - @escapesuite/shared@1.8.0

## 2.24.0

### Minor Changes

- 65e0806: ESCAPEARTIST can now turn speech into captions with a speech model you bring yourself. Click "Speech model…" beside "Transcribe to captions" and choose a folder holding the Whisper base model files and the speech runtime, as listed in the offline guide. ESCAPEARTIST checks every file against its published fingerprint, never downloads anything, and then transcribes in Chrome, Edge, Firefox and Safari, with no network at all and faster than real time. Your browser's own recognition stays the default where it exists; without a folder, nothing changes. The Limitations page now names the files and says how to carry them to an offline computer.

### Patch Changes

- 010ecfb: With a speech model folder in use, "Stop transcribing" no longer disappears while a transcription checks the model's files again. That check happens after a Stop that took more than two seconds, on the next "Transcribe to captions", and can take a few seconds. The status line now says which file it is checking, the Stop button stays, and pressing it ends the transcription at once without adding captions.
- 2591f06: In a narrow ESCAPEARTIST window (900 pixels wide or less, such as half of a laptop screen or a phone), the media library could not be opened: its button did nothing, so you could only add media by dragging files in, and "Try a sample project" never showed. The media library now starts closed at those widths, and its button opens it over the preview, like the inspector on the other side, with the upload area, your media and "Try a sample project" ready to use. The same button closes it again, and screen readers are told whether it is open. Wider windows are unchanged.
- b968494: The export dialog's quick WebM button ("Export WebM…" or "Download WebM") no longer ignores a File size limit. It always exports WebM at Medium quality and the project's size with no size limit, and now says so: in a line under it and in its name for screen readers, so it no longer shares a name with the Advanced options button. While a File size limit is chosen it is turned off, with a line pointing to the Advanced options button, which keeps to the limit. The same goes for the Export Section and Export Full Video buttons.
- e87bc1b: The microphone picker next to "Record voice-over" in ESCAPEARTIST now shows its whole text instead of cutting off the bottom of the letters, and it is the same height as the Record button beside it.
- 4ab0b2a: ESCAPEARTIST now asks before you close or reload the tab while a voice-over is recording or still being saved, so a take is no longer lost by accident.

## 2.23.0

### Minor Changes

- 742c31a: ESCAPEARTIST can record a voice-over. Press "Record voice-over" under the preview: after a 3-2-1 countdown, with a level meter so you can check your microphone, it records while the video plays from the playhead, and Stop places your recording on its own track exactly where you started. One undo takes it off again, and the recording stays in your media library and on this device like any imported audio. The timeline is muted while you record unless you choose to hear it (wear headphones if you do), and you can pick which microphone to use, the same way as in ESCAPECRAFT. If the microphone is refused, missing, or not allowed by a page the editor is embedded in, the editor says why.
- 10239dd: Projects can now be portrait or square. The Resolution list in the media library has three new sizes beside 720p, 1080p, 1440p and 4K: Portrait 9:16 for Shorts and Reels (1080x1920), Square 1:1 (1080x1080) and Portrait 4:5 (1080x1350). Changing size still asks first. When you confirm, clips that fit the old canvas are fitted to the new one, so a widescreen clip stays whole (with bars above and below) instead of being cut off at the sides; clips you scaled or placed yourself keep their size and position, so on a narrower canvas part of one may sit outside the frame. This applies to every size change, so going from 1080p to 4K now keeps a fitted clip filling the frame too. Undo puts everything back. Saved projects open at their own size, with the right entry selected.
- 38a34cc: ESCAPEARTIST can check whether your captions are easy to read. Press "Check captions" in the timeline's controls to see every caption that goes by too fast (more than 20 characters a second), has more than two lines, has a line longer than 42 characters, is on screen for less than 5/6 of a second, or overlaps another caption on its track. Choose "Go to" on one to select it and move the playhead there. The export dialog also says how many captions may be hard to read, with a link to the check. It is only advice: nothing stops you exporting.
- 9fd3a84: Teams that host ESCAPE Suite on their own internal web server can now build it with no analytics code at all: `pnpm build:intranet` gives the hub, ESCAPECRAFT and ESCAPEARTIST on one address, with recording, "Open in Editor", editing, export and offline use after the first visit working as on the hosted site, and nothing sent anywhere but that server. It also writes ready-made nginx, Caddy and Apache settings that send the hosted site's security headers, and `pnpm verify-headers` checks that your server really sends them.
- e59e1fd: ESCAPEARTIST's export now shows how big a WebM or MP4 file will be before you export, and can make it fit a size. Under Advanced options, choose File size: under 10, 25 or 100 MB, or a size of your own. The editor then picks the quality for you so the file comes in at or under that size, which helps with email attachments and upload limits. If the size is too small for the chosen resolution, the dialog says so and offers a lower resolution that fits; it never saves a file that is too big. The headless render kit accepts the same choice as `options.fitUnderBytes` in a job file; job files without it render exactly as before.
- 6d48c95: ESCAPEARTIST can open a sample project, so you can try it without a recording of your own. When the Media Library is empty, press "Try a sample project": the editor makes a five-second clip in your browser and puts it on the timeline with a caption, a Redact box over a made-up account number and a marker, ready to play and export. Nothing is downloaded, so it works in the offline build too. Where your browser cannot make video, the sample is a still picture of the same scene instead. One Undo takes it all off the timeline; the clip stays in the Media Library like any file you import, and you can remove it there. The offer is not shown once you have any media or clips.
- 6fb84ee: ESCAPEARTIST can silence what was said in part of a video. Set the in and out points around it (I and O) and press "Silence" in the toolbar's Section group: every track goes silent between the two points, in the preview and in every export, and the captions said there are removed, so the offline player page's transcript leaves them out too. A caption that runs past either point is kept and selected, so you can edit or delete it. One undo puts everything back. Your saved project still holds the original sound, so share the export, not the project. The Editing guide in the Docs section explains how.

### Patch Changes

- a1be4a5: A recording sent from ESCAPECRAFT to the editor now fits the project's frame, just as a file added with "Add to timeline" does. A recording that was not the project's size used to arrive at its own pixel size, so a larger one showed only its middle and a smaller one sat small in the centre until you pressed "Fit to Canvas". Now the whole picture fills the frame straight away, and your webcam stays in the same corner of it, at the same size relative to the picture. A 1080p recording in a 1080p project looks exactly as before.
- 2a89348: In ESCAPEARTIST, holding Shift+E no longer exports the frame again and again; one press exports one frame. If the frame cannot be drawn or saved after you chose where to put it, the empty PNG file is no longer left behind.
- 8fd63ef: Marks made while recording now travel further than the first "Open in Editor". A recording saved to a folder also gets a text file beside it listing each mark's time, and adding a recording to the timeline again from ESCAPEARTIST's library brings its marks back as markers, which Undo takes off again with the recording. ESCAPECRAFT's Help and the hub's limitations page say where marks go.
- 4f7c9f9: Undoing a take opened from ESCAPECRAFT now takes its marks off the timeline along with its clips, and redo puts them back. Markers you added yourself are left where they are.
- 8db3097: On a phone-width screen, the bar under the preview no longer runs the clip name straight into the timecode: a long clip name now stays at least a small gap away and is cut short with "…" instead.
- 593038b: Media library cards now show more of each file's name: the name has the card's full width and wraps onto a second line, so ESCAPECRAFT takes, which are all named "Recording" plus the date and time, can be told apart. The full name still shows as a tooltip. The duration, size and dimensions under it no longer break into lines that start or end with a stray "·".
- dc0e675: The Docs section has full guides to recording in ESCAPECRAFT and to editing, captions, Remove silences and exporting in ESCAPEARTIST. ESCAPECRAFT's Recording Tips and ESCAPEARTIST's keyboard shortcuts sheet keep their short help and now link to the matching guide, which opens in a new tab.
- a9c7be7: The user guide now comes as one offline file too. Each release lists `ESCAPESUITE-docs-<version>.html` among its downloads: every page of the guide in a single HTML file that opens from disk with no network, with the links between pages working inside the file. The help sheets of the offline ESCAPECRAFT and ESCAPEARTIST files now say where to find it, since their "Full guide" link needs an internet connection.
- d3d230c: Pressing L now turns Loop Playback on and off, as the Loop button's tooltip said it would. The shortcut also appears in the keyboard shortcuts sheet (press ? to open it).
- 6c59079: Changing a project's resolution no longer leaves captions running off the edges of a narrower frame. Captions and text now resize with the frame, and captions are rewrapped to the new width, so a caption made on a 4K or 1440p project stays inside a portrait or square frame. The "Change Resolution" confirm says so, and one Undo puts the resolution and every caption back as they were. A title's own line breaks are kept, so a very long title line can still run past a narrower frame.
- 03b951e: In ESCAPEARTIST, pausing playback or moving the playhead while you record a voice-over now stops the recording and adds it to the timeline, just as Stop does, so what you said always lines up with the picture. A note under the controls says so while you record. Reaching the end of the timeline still keeps the recording going until you stop it.
- ecd2f71: The webcam in a recording sent from ESCAPECRAFT now keeps the rounded corners it had while you recorded. A recording narrower than 1280 pixels, such as a small window share, used to get corners about half as round once it reached the editor. A 1080p recording looks exactly as before.
- 049fa4a: A time just under a whole minute, such as 59.996 seconds, now reads 1:00.00 in the "Remove silences" list and the "Check captions" panel (rows, "Go to" labels and the overlap message), not 0:60.00. The same goes for the seconds before every later minute.
- 04481bc: ESCAPE Suite has its own mark: four white corner brackets around a square on teal. The hub, ESCAPECRAFT and ESCAPEARTIST now all use it as their browser-tab icon and as the icon when you install them or add them to a phone's home screen, and the hub's header shows it beside the name. The installed apps' icons also work offline.
- 1727521: "Try a sample project" now waits until you have answered "Resume Previous Session?", so restoring a session no longer leaves a stray sample clip in your media library. If your Captions track is locked, the sample goes on the timeline without its caption, and the editor says so, instead of adding a second Captions track. Making the sample can no longer get stuck on "Making the sample…": if the browser stops finishing the clip, the editor falls back to a still picture after ten seconds.
- Updated dependencies [742c31a]
- Updated dependencies [dc0e675]
- Updated dependencies [a9c7be7]
- Updated dependencies [9fd3a84]
- Updated dependencies [04481bc]
  - @escapesuite/shared@1.7.0

## 2.22.0

### Minor Changes

- e4b7384: ESCAPECRAFT's Recording Tips and ESCAPEARTIST's keyboard shortcuts sheet now show, as it happens, how many network requests the page has made since it opened and to which sites, with the analytics page views and events named, plus how many attempts the site's security policy blocked and where they were headed. On escapesuite.tech it reads "This session: N requests, all to this site"; the offline file reads "0 requests". It is the page's own report, and links to the Known limitations page, which gains a section on what the count can't see (such as WebSockets, background workers and browser extensions) and how to check for yourself.
- 9f673a9: ESCAPEARTIST's export dialog has a new "Player page" option: alongside a WebM or MP4 export it writes an HTML page that plays the video with switchable captions (with a language menu when there are translations), the timeline's markers as chapters and a clickable transcript. Keep the two files in one folder and open the page from it: it needs no server and makes no network request. In Chrome and Edge you pick the folder; in other browsers the video and the page are two downloads. The Known limitations page says what differs between browsers.
- 07db64f: ESCAPEARTIST has a new Redact tool beside Blur: a solid box in one colour that hides what is under it completely, in the preview and in every WebM, MP4 and GIF export. A redaction always stays fully opaque, so it cannot be faded, blurred or made see-through, and the Animate In and Out effects that would slide or shrink it off what it hides are switched off for it. Blur regions now say that blur is not safe for secrets, because blurred text can be read back, and offer to convert the blur into a redaction. A saved project still holds the original video. The site's feature list and known limitations page now say what each tool does.
- dfd7bc1: Mark the moments you will want to find again while you record. In ESCAPECRAFT, press M (or the new flag button next to Pause, also in the Float controls window) while a take is recording to mark a mistake or the start of a section; the button counts your marks, and the status line says "Mark 2 at 00:14" for screen readers and at a glance. Paused time is not counted, so a mark lands on the moment you saw. Open the recording in ESCAPEARTIST and each mark is a marker on the timeline ("Mark 1", "Mark 2", …) at that moment, ready to jump to, rename or turn into YouTube chapters. A take recovered after a crash keeps the marks made before it. Recordings made before this have no marks and open as they always did.
- 562bd7e: You can now save the frame under the playhead as a PNG: File > Export Frame..., or Shift+E. The image is the full project resolution, not the size of the preview, and holds exactly what an export would show at that moment, titles and captions included and hidden tracks left out. Where your browser allows it, File > Copy Frame puts the same image on the clipboard, ready to paste into a bug report or a document.

### Patch Changes

- 586ce9b: Transcribe to captions now asks the browser's on-device speech recognition for punctuation and capital letters, where the browser offers it (Chrome 151 and later), so captions can come out as sentences rather than one unpunctuated run of words. Transcription still happens only on this device, and browsers without the option transcribe as before.
- d273450: A clip you add to the timeline now fits the project canvas. A video or image larger than the canvas (say a 2560x1440 screen recording in a 1080p project) used to show only its middle, with the edges cut off in the preview and the export; one smaller than the canvas sat as a small box in a black frame. Both are now scaled to fit, centred and fully visible, with black bars only where the shapes differ. A clip the same size as the canvas is unchanged, as are takes handed over from ESCAPECRAFT and projects you have already saved. Change the size afterwards in the clip's Transform section as before.
- 2d27ee9: Deleting a clip and quickly undoing it while the preview is still loading another file no longer leaves that clip blank in the preview: the preview used to let go of the clip's file just as the undo brought the clip back. Leaving the editor while a file is still loading also no longer keeps that file held in the browser's memory.
- Updated dependencies [e4b7384]
- Updated dependencies [dfd7bc1]
  - @escapesuite/shared@1.6.0

## 2.21.2

### Patch Changes

- 20b3cf0: The hosted site at escapesuite.tech now runs only the scripts it was built with. Its Content-Security-Policy used to let any inline script run on its pages; each page now names its own scripts by fingerprint, so a script that found its way into a page some other way is refused by the browser. Nothing changes in how the hub, ESCAPECRAFT or ESCAPEARTIST look or work.
- 9344917: Removing the last clip of a video or audio file from the timeline, or leaving the editor, no longer leaves the preview's player briefly pointing at a file the editor has already let go of. That gap could show up in the browser's developer tools as a failed `blob:` request; nothing ever left your machine, and the preview looks and plays the same.

## 2.21.1

### Patch Changes

- 44b03cd: The offline ESCAPECRAFT and ESCAPEARTIST files now lock themselves down: each carries a Content-Security-Policy that the browser enforces, so the page can load only what is inside the file and cannot fetch from or send to any server. In the offline ESCAPEARTIST file, a `?video=` address on a server is now refused with a message saying why; an address that carries the video itself still loads. The Known limitations page and "Verify your download" explain how to read the policy and what it does not cover, such as links you click, the browser's own downloads and extensions.
- b725a67: Screen readers now hear the inspector's headings in order: the selected clip's name is announced as the level of heading that comes right after the page title, instead of skipping a level. It looks the same as before.
- 279383f: "Export Section" no longer offers a section shorter than one frame. When the in point sits less than a frame before the end of the timeline, which can happen after speeding a clip up (at 1.5× a 5 second clip ends between two frames), the section can't be exported and the export dialog says why, just as it does for a section that starts after the end. It used to offer "Export Section (0:03 - 0:03)" for a file with almost nothing in it.
- 3b12d40: In a narrow window or on a phone, ESCAPEARTIST's File, Save and Export buttons stay on screen. They used to be pushed past the right edge below about 580 px wide, leaving no way to open, save or export a project. The project name field now shrinks to fit and ends a long name with "…", the File and Export buttons show only their icons, the File menu opens inside the window, and the link back to ESCAPE Suite shows only its arrow.
- ced6a20: Importing a video, opening a saved project or finishing an export no longer leaves a hidden player behind that keeps asking for a file the editor has already let go of. Those attempts showed up in the browser's developer tools as a run of failed `blob:` requests, which looked like the editor was trying to fetch something; nothing ever left your machine, and now the requests stop too.

## 2.21.0

### Minor Changes

- 93aa54a: After your first saved recording, import or project save in a visit, ESCAPECRAFT and ESCAPEARTIST ask your browser to keep their stored recordings and media instead of clearing them automatically, and say what it answered: "Protected from automatic clean-up", or "Your browser may delete these if it runs low on space; download what you want to keep." ESCAPECRAFT shows this under your recordings, ESCAPEARTIST beside the storage figure in the media library. The Known limitations page now explains that Safari can delete stored recordings and projects after seven days of using Safari without interacting with the site.
- 8046e2e: The hosted site now works offline after the first visit. Once you have opened the hub, ESCAPECRAFT or ESCAPEARTIST on escapesuite.tech while connected, that app opens and works with no connection, recording, editing and exporting included; open each app you want once while online. Chrome and Edge also offer to install each app. When a new version is published, the app saves it the next time you open it online and shows a short "Updated" note. Your recordings and projects are stored as before; this saves only the apps themselves.
- 379c927: In Chrome and Edge, ESCAPEARTIST now asks where to save an export and writes the video straight to that file while it encodes, so a long export no longer has to fit in the browser's own storage before you get it. Cancelling, or a full disk, leaves no half-written file, and a disk that fills up stops the export and says so. Save now writes over the project file you opened or first saved instead of putting another copy in Downloads, and File > Save Project As... saves to a new file. Firefox and Safari download exports and projects as before.
- 5a92fef: ESCAPEARTIST can speed a clip up or slow it down, from 0.25× to 4×, so the waiting parts of a screen recording play faster. Select a video or audio clip and open Speed in the inspector: choose 0.25×, 0.5×, 1×, 1.5×, 2× or 4×, or type any speed in between. The clip gets shorter or longer on the timeline, the clips after it on its row move up or along to match, and a recording's linked parts (its microphone, say) change speed with it so they stay in step. The sound plays faster or slower with the picture, so its pitch goes up or down, up to 2×; faster than 2× the clip is silent, and the inspector says which. To speed up just one part, split the clip around it first. Speed shows in the preview and in MP4, WebM and GIF exports, is kept when you save the project, and is rendered the same way by the headless render kit. Projects saved before open unchanged.
- 5389f63: The export dialog has a new Chapters row. It copies your timeline markers as a YouTube chapter list ("0:00 Intro", "0:15 Setup" and so on), or saves them as a .txt file. Times count from the start of the video you export: with in and out points set, you choose the section (markers outside it are left out) or the full video, and a marker with no label is named by its place, such as "Chapter 2". If YouTube would not accept the list (fewer than three chapters, or one shorter than ten seconds), it tells you which rule, and still lets you copy it.
- 770759b: ESCAPEARTIST can translate your captions on this device. In Chrome on a computer, a Translate captions button beside Transcribe to captions turns the captions into a second caption track in the language you pick, with exactly the same timing, in one undo step. If the browser needs to download a translation model first, it asks before anything is downloaded. Both languages can be shown, hidden and burned in on their own; when both show they are stacked, the original above the translation. The export dialog offers a caption file for each language, named with it (for example Talk.en.vtt and Talk.es.vtt). Transcribed captions now remember their language. The Known limitations page explains where translation is offered, what the browser downloads, and that it works offline only when the model is already installed.
- 8ef5ae0: Your screen now stays on while ESCAPECRAFT records and while ESCAPEARTIST exports or transcribes, so a long job is not cut short by the display going to sleep. The export window says "Keeping the screen on until the export finishes." while it holds the lock. Browsers release the lock when the tab is hidden, and the apps take it again when you come back to the tab. Browsers without this feature work as before. The Known limitations page now explains that recording another window with ESCAPECRAFT hidden lets the screen sleep as your system settings say.
- c1f886c: New: Zoom to region. Select a video clip, put the playhead where the zoom should start and choose "Zoom to region" in the clip's Actions. Drag a box over the part of the preview you want to fill the frame, or type its position and size, then pick how long to hold it (3 seconds to start with), how long the zoom in and out take (half a second) and the easing. Apply eases in to the box, holds it and eases back out. The zoom is made of ordinary keyframes you can see and change in the keyframe panel, and one undo removes it. The box keeps the video's shape and stays on the picture, so no black edges show, and if the clip already animates its position or scale during that time you are told which keyframe is in the way instead.

### Patch Changes

- 44cf3e8: Remove silences and Split no longer repeat a clip's Transition Out at every cut. Before, each piece kept the clip's fade or wipe, so a take with 20 cuts played it 20 times; now only the piece at the clip's real end keeps it, and the cuts play straight through. Undo gives the clip back with its transition.
- 2d6c5a3: Stopping "Transcribe to captions" while it listens, or the speech recogniser failing part-way, no longer throws away what it heard: the captions heard so far are added to the Captions track, and the notice says how many and where it stopped (for example "Transcription stopped at 1:23. Added 12 captions heard before then to the Captions track."). If you chose Replace, only the captions before that point are replaced; the ones after it stay. Press Ctrl+Z to take them off again. Stopping while the sound is still being prepared, or before anything was heard, adds nothing, as before.
- 1a67d5e: ESCAPEARTIST: when you move, trim, split or remove a clip while "Transcribe to captions" is running, the notice at the end now says "The timeline changed while transcribing; the captions follow it as it was when you started." instead of reading as a plain success, so you know to check the captions' timing. It says the same when a run you stopped keeps the captions heard so far. Renaming a clip, changing its look, or adding or moving titles and captions does not trigger it.
- a75ded8: Remove silences: Minimum gap now starts at 0.1 s, so a gap of 0 can no longer list and cut thousands of 10 ms pauses; the field says "Enter a number from 0.1 to 60." and Remove all waits until every field holds a valid number. When more than 500 pauses are found, the list shows them 500 at a time with a "Show more" button, and the summary says how many were found; Remove all still cuts every one. Typing in the fields stays quick on an hour-long recording.
- c005f81: On a Mac (or an iPad with a keyboard), ESCAPEARTIST's shortcut hints now show the Command key, ⌘, instead of "Ctrl": the keyboard shortcuts sheet, the File menu, the Undo, Redo, Save, Export and Duplicate tooltips, and the "⌘Z puts them back" notes. Go to Previous Marker shows Control, ⌃M, on a Mac, since ⌘M minimises the window there. Other systems still show Ctrl. Screen readers hear the key spelled out, "Command" or "Control". The shortcuts themselves work as before, with either key.
- 62d52eb: Exports of 30 fps WebM videos, such as ESCAPECRAFT recordings, no longer repeat the previous frame in place of some frames (every third one, in a video recorded at a steady 30 fps). WebM stores frame times rounded to the millisecond, and the export now looks far enough past each frame's start to find it. This applies to WebM, GIF and in-page MP4 exports, and to the headless render kit.
- 4716365: The YouTube chapter list in the export dialog now makes one line for markers that fall in the same second, keeping the first marker's label, so the times always go up and YouTube accepts the list. A marker label that starts with a time, such as "2:30 recap", is now written after a dash ("0:15 - 2:30 recap") so YouTube does not mistake it for the chapter's time.
- 67340c6: In Chrome and Edge, a project with a clip whose media is no longer stored in this browser can be saved again. The first Save, and Save Project As, now save the project to the new file without that media and tell you which media was left out, as saving did before files could be chosen. Saving over the project's existing file still refuses, so the file that may hold the only copy of that media is never overwritten, and it now refuses before asking for anything, so it no longer leaves an empty file behind. Its message tells you to save a copy under a different name, and Save Project As from a project that already has a file now suggests the project's name plus " copy" so you don't pick the original by mistake.
- 348d61d: In Chrome and Edge, where exporting asks where to save the file, the export dialog's buttons now read "Export WebM…", "Export MP4…" and "Export GIF…" instead of "Download …", and screen readers announce the same words. Browsers that download the export, such as Firefox and Safari, still show "Download WebM", "Download MP4" and "Download GIF".
- 3b7f081: Cancelling a WebM export that is saving to a slow file no longer leaves a "Cannot write to a closing writable stream" error behind in the browser console. And if an MP4 or WebM export ever produces a frame or a stretch of sound that the video file refuses to take, the export now stops and shows the reason, instead of finishing as if all was well with that part missing from the file. The same goes for the headless render kit.
- c6a327b: Zoom to region and Crop on canvas now close when you select another clip or click away from the clip. Before, selecting the first clip again reopened the zoom box and its form, or the crop handles, without you asking.
- 6e71875: Exports of slowed-down clips no longer repeat the previous frame in place of some frames. A clip slowed to 0.25× or about 0.4×, especially one from a 50, 60 or 120 fps video, could show a frame of the video twice and skip the next one. Every frame of the video now appears in its turn. This applies to WebM and GIF exports, to in-page MP4 exports of videos imported in Chrome or Edge, and to the headless render kit.
- 61221ec: ESCAPE Suite's address is now escapesuite.tech. Links to escapesuite.io and www.escapesuite.io still work and forward to the same page, and the Privacy, Terms and Limitations pages now name escapesuite.tech.
- 131d892: MP4 exports of slowed-down clips no longer repeat the previous frame in place of some frames when the video was imported in Firefox or Safari. A clip slowed to 0.25× or about 0.4× of a 50, 60 or 120 fps video could show a frame twice and skip the next one in an MP4 export that decodes in the page (every MP4 export in Safari, and MP4 exports of WebM videos in Firefox). Every frame of the video now appears in its turn. The same applies to MP4 renders of the headless render kit, which never measures a video's frame rate. Such a clip can now take a little longer to export, about as long as a clip at normal speed.
- 8b8bfc1: "Export Section" now stops at the end of the timeline. After an edit that shortens the timeline, such as speeding a clip up, in and out points can be left past its new end: a section that runs past the end now exports only up to the end (the button shows that range), and one that starts after the end can no longer be exported, with a line saying why and suggesting you move the in point or export the full video. Before, these exported seconds of black with no sound and still said "Export complete!". The chapter list for YouTube also leaves out markers past the end.
- d499709: Changing a clip's speed moves the clips after it on its own track, but captions, overlays and markers on other tracks stay where they were. ESCAPEARTIST now says so in a notice, in the same words Remove silences uses (for example "1 clip on other tracks did not move: 1 caption. 1 marker did not move."), so you know what may now be out of step. Nothing is shown when nothing was left behind, and screen readers announce the notice.
- 42c17ec: When a clip's speed can't be changed in the inspector's Speed section (a clip on its row is in the way, or a track it would move is locked), screen readers now read out why.
- Updated dependencies [93aa54a]
- Updated dependencies [8ef5ae0]
- Updated dependencies [b7fb2e2]
  - @escapesuite/shared@1.5.0

## 2.20.0

### Minor Changes

- b97dc65: Remove silences can now move everything after each cut, so blurs, text, shapes, captions, markers and in/out points stay on the moment they were placed on instead of drifting out of step. The new "Move everything after each cut" box in the Remove silences dialog is on by default. Something that spans a removed pause gets shorter rather than being cut in two, a locked track stays where it is, and one undo puts it all back. Clear the box to cut only the take's own tracks, as before.
- 794361d: Each pause in the Remove silences list now has Go to and Play buttons, so you can check a pause before you cut it. Go to moves the playhead to the start of the pause. Play plays from one second before the pause to one second after it, then stops. Both work from the keyboard, and screen readers announce the pause's time with them. The row you last went to or played is highlighted and scrolled into view. On a narrow screen the buttons wrap below the times.
- 077c1c5: Transcribe to captions now has a language list beside its button, so you can transcribe a recording in a different language from your browser's. It starts on your browser's language and remembers what you pick. The language-pack notice names the language that will be downloaded, and if the chosen language can't be transcribed in your browser, you're told which one and can pick another.

### Patch Changes

- 67a7525: Links to Bonham Technologies now go straight to https://bonham.tech/ instead of through the www redirect, and the hub footer has a "Support & sponsorship" link to the support retainer and sponsor tiers on bonham.tech.
- b97dc65: The Remove silences dialog now warns you when the cut will leave something where it is while the rest closes up: it says how many clips on other tracks will not move (blurs, captions, text or shapes, media clips) and how many markers, so you know what may fall out of step. With "Move everything after each cut" on, only what sits on a locked track, or is linked to something that does, is counted. The message after the cut repeats the count, and nothing is shown when everything moves.
- 30ca0dc: Starting a new project, opening one, or having the host page load one while "Transcribe to captions" is running now stops the transcription straight away and says "Transcription stopped. No captions were added." Before, the captions from the old project were added to the new one when the sound finished, and the button kept reading "Stop transcribing" until then.
- c48a84f: "Transcribe to captions" needs much less memory: an hour of timeline now takes about 230 MB instead of nearly 3 GB, so long timelines no longer fail part-way through preparing the sound. A timeline longer than 3 hours is turned down straight away with a message saying so and suggesting you transcribe a section of up to 3 hours, instead of the unexplained "Could not transcribe the timeline."
- 2be9932: "Remove silences" now listens only to the tracks you will hear in the export. Muted and hidden tracks no longer hide a pause, so a take whose music or system audio track is muted has its pauses found. Those tracks are still cut along with the rest of the take, so nothing falls out of step. If every track with sound is muted or hidden, the dialog says there is no audible sound to judge.
- 7715351: In the light theme, the Remove silences dialog's "Nothing was cut" message and the red border around a setting that is out of range are now a darker red, so they are easy to read and to spot.
- f190a49: "Transcribe to captions" now shows how much of the sound it has prepared, as a percentage next to "Preparing the sound…". A transcription no longer gets stuck after the sound has finished playing: if the browser's speech recognition does not finish on its own, the captions it heard are added about 5 seconds later.
- 2ab8e4b: In the Remove silences dialog, pressing Keep on a pause no longer drops keyboard focus to the page. Focus moves to the next pause's Keep button, or the previous one when you kept the last pause, or to Cancel when none are left, and the status line says how many pauses remain.
- 2f49073: Transcribing again when the Captions track already has captions now asks whether to replace the existing captions or add to them, instead of stacking a second copy of every caption on top. Replace swaps them in one step that a single undo takes back.
- 2b64ba0: Delete track, Delete clip, New Project and the media library's Remove, Clear Unused and Clear All now ask in the editor's own dialog instead of the browser's pop-up, with the same question as before. Cancel or Escape keeps everything. In a page that embeds the editor in a sandboxed frame without pop-ups allowed, those buttons used to do nothing at all; they now work there too.
- 0004880: Remove silences now says "Ctrl+Z puts it back" when it removes a single pause. When the cuts would remove 90 % or more of a clip, the summary says so. If a track the take sits on is locked, the dialog says so as soon as it opens and Remove all is disabled, instead of refusing after you press it.
- 68a3963: Exports no longer sometimes repeat a frame after a cut or trim. WebM and GIF exports, and MP4 exports in Safari, now wait for each frame of a video to be shown before they draw it, so the picture from just before a cut or a trim point no longer slips into the file.
- f5f72b0: The Privacy Policy, Terms of Service and Known limitations pages now load with their own title, description and address for search engines, instead of the home page's, so they show up as separate pages in search results. The home page, ESCAPECRAFT and ESCAPEARTIST have shorter titles and descriptions that fit in a search result without being cut off.
- 8e711fd: Play on a pause in Remove silences now always plays that pause with a second either side, even with loop playback on: a pause near the end of the timeline no longer wraps round to the start, a pause past the out point no longer jumps back to the in point, and playback stops at the end of the timeline instead of past it. Your loop setting and in/out points are left as they were.

## 2.19.0

### Minor Changes

- cca45ae: New in ESCAPEARTIST: **Remove silences**. Select a clip with sound and choose **Find silences** in the inspector's Actions to list every pause in the recording, shown on the timeline too. Adjust the threshold, the shortest pause to cut and the padding kept around each cut, keep any pause you want, then **Remove all** cuts them in one step that a single Ctrl+Z undoes. A separate-tracks recording from ESCAPECRAFT stays in sync: the screen, camera and microphone are cut together. It all runs in your browser, offline too.
- de5081e: ESCAPEARTIST can now make captions from your timeline's sound with "Transcribe to captions", in browsers that can recognise speech on your device (Chrome on desktop from version 139). The speech recognition runs in your browser on this device, and your audio never leaves it. If your browser needs a speech language pack first, ESCAPEARTIST tells you before your browser downloads it from its maker (Google, for Chrome). The captions land on the Captions track as ordinary caption clips you can edit, and one undo removes them all. Browsers that can't recognise speech on your device don't show the button, or hide it the first time you press it.

### Patch Changes

- 49a1f2d: When ESCAPEARTIST can't measure an imported video's frame rate and falls back to the default, the browser console now says why (for example, frames the browser skipped without showing), so a report about the wrong export frame rate can be traced.
- 49a1f2d: Waveforms are now built by reading the audio a piece at a time instead of decoding the whole file at once, so importing a long recording no longer needs memory for its entire decoded audio and large files stop failing or slowing the tab while their waveform draws.
- 0cb6848: On a phone or a narrow window (below 900 pixels wide), ESCAPEARTIST now opens with the inspector panel tucked away instead of covering the preview, the media library and most of the timeline. Tap the round inspector button to slide it out. Selecting a clip doesn't open it for you. Once you open or close the inspector yourself, resizing the window leaves it the way you set it until you reload. Wider windows open with the inspector showing, as before.
- 49a1f2d: Reopening a saved project now draws the waveform of every clip with sound. A clip whose project file or stored media had no waveform saved used to show an empty strip until you imported the file again; ESCAPEARTIST now rebuilds it from the media.
- 49a1f2d: The parts of an ESCAPECRAFT separate-tracks recording (screen, camera and microphone) are now linked on the timeline. Splitting, deleting, closing a gap or dragging one part does the same to the others, so the sound stays in step with the picture instead of being lost or drifting after an edit.
- 49a1f2d: Clicking the timeline while paused now always shows the frame you clicked. When the browser took longer than 300 ms to seek, the preview could stay on the old frame until you pressed play.
- 49a1f2d: The preview no longer freezes after you jump far into a long WebM. Seeking a re-indexed recording could leave the picture stuck while the playhead moved; the seek index ESCAPEARTIST writes on import now points only at frames the browser can start from.
- 49a1f2d: A ripple trim of one part of a separate-tracks recording now trims every linked part by the same amount and moves the later clips on each of their tracks, in one undo step, so the microphone stays in step with the picture. Hold Alt to trim just the one clip.
- 070ccd4: Reopening a project is faster when it holds silent sources or sources stored before waveforms were saved. ESCAPEARTIST used to decode such a source's whole audio track again on every reopen. It now decodes each one once in this browser and remembers the result, whether it found a waveform or found no audio.
- 49a1f2d: Dragging a clip's start edge left past the start of the timeline (0 s) no longer moves the clip's end and puts its picture and sound out of step. The trim now stops where the clip reaches 0 s.
- 49a1f2d: Ripple trim and ripple delete now move a clip that sits right against the edited one, even when a split left the two a tiny fraction of a second apart. Such a clip used to be left behind, and the clips slid over each other.
- 49a1f2d: Exporting a long timeline (a two-hour recording, say) no longer fails part way. The export used to build the whole file and its whole audio mix in memory and hit the browser's 2 GB limit; it now writes the file in pieces and mixes only the range you export. An export longer than 3 hours is refused up front, with a pointer to setting in and out points.
- 49a1f2d: Long recordings now export with sound in step with the picture. When the browser's recorder dropped bits of audio, ESCAPEARTIST closed the holes, so sound ran further ahead of the picture the longer the take went (about 0.17 s after two minutes). Audio is now placed by its timestamps: a hole stays silent and the rest stays in sync. Waveforms line up the same way.
- a5e2271: ESCAPECRAFT and ESCAPEARTIST now show which version you are running. In ESCAPECRAFT it is at the foot of Recording Tips (the Help button); in ESCAPEARTIST it is at the foot of the keyboard shortcuts sheet (press `?`). The offline download also says "offline file", so you can tell an old downloaded copy from the hosted app. Include that line when you report a problem.
- 49a1f2d: An export no longer fails with "cannot read this file frame by frame" just because the computer is busy. A seek that was slow but still working was counted as a broken file; it now gets two more seconds to land before the export gives up.
- bc9dacf: When a timeline is too long to export in one go (over 3 hours), or empty, the Export dialog now says why on screen instead of only in a hover tooltip, and for a long timeline it tells you how to export it in sections: close the dialog and press I and O on the timeline to set the in and out points. Screen readers hear the same reason on the disabled download buttons.
- e6f354b: The Ripple Edit tool now closes the gap when you trim a clip's start, as it already did for its end. Dragging a clip's start edge right with Ripple used to trim the head and leave a hole in front of the clip, which came out as black and silence in the export. Now the clip keeps its place and every later clip on its track moves up by the amount trimmed. Dragging the start edge left reveals more of the head and pushes the later clips back. Linked clips from a separate-tracks recording ripple together, as they do for end trims.
- e435a66: Importing media into ESCAPEARTIST, reopening a project and saving a take in ESCAPECRAFT now work
  in Safari Private Browsing. Safari refuses to store files there the usual way, so the suite
  stores their bytes instead and reads them back as the same file.
- 9890a7a: ESCAPEARTIST's preview now shows video in Safari. Safari only draws a video that is on the page,
  and the preview's videos were kept off it, so the preview stayed black.
- b899787: In the light theme, blue text is now a darker blue so it is easier to read: the group headings in the keyboard shortcuts sheet (press `?`), the clip type at the top of the inspector, the selection count in the toolbar, the export dialog's progress line and its advanced "Download" button, and the storage buttons in the media library when you point at them. The dark theme looks the same as before.
- 6051aba: The hosted site's analytics no longer send the page's query string. When a website embedded ESCAPECRAFT or ESCAPEARTIST, anything it put in the app's address (a video's address, a project title, a whole project, its own address or a window name) used to be sent to Vercel Web Analytics with every page view and event. Each record now carries only the page's path, such as `/artist/`. The offline build is unchanged: it sends nothing at all.
- 2b03e09: Exporting a recording that Chrome or Edge could not seek through no longer fails partway with "its seeks never completed". Some ESCAPECRAFT recordings have two frames on the same timestamp, and Chrome and Edge could not seek past that point. ESCAPEARTIST now reloads such a recording from a repaired copy and finishes the export. If a file still cannot be read, the message no longer tells you to switch to Chrome or Edge when you are already using one: it tells you to convert the file to MP4 instead.
- d3889ef: When the browser won't let ESCAPEARTIST store anything (site data blocked, Firefox's "Never remember history", or storage turned off for an embedded editor), the media library now says so as soon as the editor opens: "Your media library could not be opened — storage may be blocked in this browser. Allow this site to store data, then reload." The notice stays up. A file you then try to import says "Storage is blocked in this browser, so this file could not be imported" instead of a technical error message, and the editor no longer shows the misleading "storage may be full" warning when it can't save your session.
- fea1356: Screen-reader users can now jump straight to the editing tools (select, razor, undo, snapping, markers and the rest) by landmark: the toolbar above the preview is announced as "Editing tools". Before, moving by landmark skipped it entirely. Nothing changes on screen, and Tab still visits the buttons in the same order.
- fb97d17: The timeline's waveform now lines up with the sound on long clips. It used to drift away from the audio by about 0.2 % of the clip (more than half a second five minutes in at 48 kHz, more for lower sample rates), so a quiet spot you trimmed at could land in speech. Its quiet stretches now also line up with the pauses Remove silences finds.
- 05deacd: Licence changed from MIT to the Apache License 2.0 from this release; earlier releases remain MIT. The site footer, home page, Terms of Service and the apps' "about" text now say Apache License 2.0, and contributions need a DCO sign-off (see CONTRIBUTING.md).
- adbd81f: In the light theme, the quieter grey text is now a darker grey so it is easier to read: the toolbar's group names, the "Media Library" and "Inspector" headings, the clip details in the inspector, the file details in the media library, the zoom level and the export dialog's options and notes. The message in the empty preview is a lighter grey, so it stands out on its dark box. The outline around a text box or menu item you are typing in or moving through with the keyboard is a darker blue, so it is easier to see. The Export button in the header now has dark lettering on its blue background in both themes, which is much easier to read, also when you point at it. The dark theme otherwise looks the same as before.
- 375e721: Labels and icons on blue buttons are now dark instead of white, so they are easier to read in both themes: the play button, the pressed B and I buttons and the other pressed buttons in the inspector, their small badges, the media library's Add button and audio badge, and the button that opens the inspector on small screens. The Add Track and transcription buttons keep their lettering readable when you point at them. In the light theme, the outline around the selected clip on the timeline, around a pressed button and around the drop area while you drag a file over it is a darker blue, so it is easier to see.
- ef2e00d: In the light theme, the export, upload and storage progress bars and the handles on the volume and inspector sliders are a darker blue, so you can see how far an export has got and where a slider is set more easily. The dark theme looks the same as before.
- bf49f2e: In the light theme, the media library's warning that browser storage is nearly full is easier to read: its text and its bar are a darker orange, and so is the Clear Unused button when you point at it. The dark theme looks the same as before.
- 6817f42: The media library's Clear All, Clear Unused and Remove buttons are easier to read. When you point at Clear All or Remove, its red label is lighter in the dark theme and darker in the light theme, and when storage is nearly full the button labels stand out more against the orange warning (brighter in the dark theme, darker in the light one).
- Updated dependencies [e435a66]
- Updated dependencies [6051aba]
- Updated dependencies [d3889ef]
- Updated dependencies [05deacd]
  - @escapesuite/shared@1.4.10

## 2.18.27

### Patch Changes

- 8fa2110: Three controls now carry their visible text in their accessible name (WCAG 2.5.3 Label in Name, ESCSUITE-334), which axe-core 4.14 checks by default. In ESCAPEPLAN, the header's logo link reads "ESCAPE Suite" with a real space between the two words, so its name "ESCAPE Suite Home" contains it. In ESCAPECRAFT, each recording row's M4A button is named "Download <name> as M4A audio" instead of "... as audio (M4A)", because a parenthesised "(M4A)" is not the word "M4A" the button shows. In ESCAPEARTIST, the timeline's Add Track button is named by its visible "Add Track" instead of a different "Add new track"; the title stays as a description. A speech-input user can now activate each control by saying what it shows.

## 2.18.26

### Patch Changes

- 609a627: An export whose clip's media was removed in another tab now fails by naming the file instead of finishing "complete" with black frames, and Clear All and Remove warn that another open editor tab could still be using the files.

## 2.18.25

### Patch Changes

- 3097e54: An MP4 export now stops and names a video or image it could not read, instead of quietly leaving the clip out or stalling on an image that never loaded; WebM and GIF exports still skip such a clip with a warning.

## 2.18.24

### Patch Changes

- c45a7df: Cancelling an MP4 export now stops it at once, even while it is loading your videos
  
  Cancelling an MP4 export while it was loading your videos, or waiting on a slow frame, used to close the dialog but keep loading every remaining video and keep the background decoder (up to 512 MB of memory) busy until it finished on its own; the export now stops and frees the decoder's memory at once; a video already loading in the page finishes or gives up within 15 s, and then the cancel settles.
- c45a7df: An MP4 export that fails while it is setting up no longer leaves its decoder holding memory
  
  If an MP4 export failed after your videos had loaded but before the first frame was encoded — the encoder refusing its settings, say — the background decoder it had started kept up to 512 MB of memory until you closed the tab; it is now released with the rest of the export, as WebM and GIF exports already were.

## 2.18.23

### Patch Changes

- 7a87717: A WebM with no length or seek index imports on Firefox instead of failing
  
  A WebM recorded by another app, with neither a duration nor a seek index, could make Firefox fail the import with "Could not determine the duration of" the file, because the seek that measures its length never finished. ESCAPEARTIST now repairs the file first, so the import measures, thumbnails and stores the fixed copy.

## 2.18.22

### Patch Changes

- 128fd71: A restored session keeps its in/out range and markers when an overlay was repaired on the way in
  
  A saved session holding a text overlay with the old wrong trim numbers (the ones ESCSUITE-304 repairs when a project opens) restored the overlay at its dragged length, but the saved in/out points were still clamped against the shorter, unrepaired timeline, so a range near the end of the overlay was cut short or dropped. The range is now clamped against the timeline you actually see after the restore.

## 2.18.21

### Patch Changes

- 735d4b6: Importing a video in Firefox or Safari stores 30 fps as an assumption instead of a wrong "measured" rate
  
  The import-time frame-rate probe now measures only in Chromium, the one engine its frame-callback readings were characterised on, and answers nothing elsewhere (Safari has the same frame callbacks and could also have stored a measured rate before) so the source is stored at 30 fps labelled assumed. Run against nine test videos in Firefox 157, it had stored two wrong measured rates: a 120 fps MP4 as 124.62 and a 30 fps WebM as 34.33. The picture was never affected, since an over-read only narrows the export's seek window, but the stored rate and its "measured" label were wrong. Measuring Firefox properly, rate by rate and container by container, is the follow-up before it is admitted; the decode worker's own Firefox allow-list is unchanged, because its parity with Firefox's video element was measured.

## 2.18.20

### Patch Changes

- 046c1ce: Two ESCAPEARTIST editors framed in one host page keep a saved session each.
  
  Every same-origin frame of a page shares the page's tab storage, so a second editor frame used to take over the first one's session id, and after the host page reloaded the two frames were offered each other's work. An embedded editor no longer keeps its id there. Every host that frames the editor — one frame or several — should name each frame with the new `?tabKey=<name>` URL parameter (trimmed, up to 120 characters, used only as part of a storage key): each named frame then keeps its own autosaved session across a host reload and is offered it back. Without a `tabKey`, an embedded editor's session id lasts for that page load, so nothing is overwritten or lost, but after a reload each frame's last session is offered like any closed tab's, to whichever frame asks first — a single framed editor included, which also means Start Fresh leaves that previous session in storage (another tab's, by the ESCSUITE-306 rule) rather than deleting it, until the 30-day prune. Giving two frames the same `tabKey` logs one console warning, and the second frame keeps its session for that page load only. An editor that is not framed is unchanged.

## 2.18.19

### Patch Changes

- 7216aca: A long caption with a shorter one inside it can be trimmed and dragged again
  
  A caption file can hold two cues whose times overlap, and the importer keeps them where the file put them on the Captions track. The timeline used to treat the shorter cue as a wall: grabbing the long cue's end handle cut it short to where the inner cue began, its start handle stopped where the inner one ended, and neither cue could be dragged at all. Now an overlap a cue already had is left alone — the long cue trims out past the one inside it, either cue can be dragged, and the two move together as a selection — while a clip a cue did not already overlap still stops a trim and refuses a drop, as before.

## 2.18.18

### Patch Changes

- 512be16: An export no longer hangs on a video the browser can neither read nor reject
  
  If a video in your project was one the browser would neither decode nor report an error for, the export sat on "Loading media files…" for ever, and Cancel was the only way out. The export now gives each video 15 seconds to show its first frame. An MP4 export that hits this stops and tells you which file could not be read, rather than quietly leaving the clip out; a WebM or GIF export skips that clip with a warning and finishes the rest.

## 2.18.17

### Patch Changes

- 9390587: A recording Firefox cannot seek no longer exports as a black video, and no longer hangs its import
  
  On Firefox, exporting an ESCAPECRAFT picture-in-picture recording to WebM or GIF used to run for minutes and then report "Export complete!" with a black picture, and importing such a recording could sit on "Processing…" for ever. Those recordings were saved with an empty seek index, and Firefox never finishes seeking into one. ESCAPEARTIST now repairs the file when it comes in — from the media library or from ESCAPECRAFT's Send to Editor, where it rewrites ESCAPECRAFT's own stored copy in place, with the same audio and video and a working seek index — so Firefox can seek it. If a recording still cannot be seeked, the export stops after three frames and says so by name ("This browser cannot read … frame by frame") instead of producing a black file — and does not suggest trying the other video format, which would fail the same way — and the thumbnail gives up after five seconds instead of holding the import. The headless kit treats that refusal (`SOURCE_NOT_SEEKABLE`) as a permanent failure of the job: exit 2, or 400 under `serve`.

## 2.18.15

### Patch Changes

- abdd79f: The preview no longer stalls a clip that has not changed when another clip of the same recording starts.
  
  In a picture-in-picture of one recording whose lower clip starts after the upper one, the upper clip now keeps playing smoothly instead of hitching for a moment when the lower clip appears, and a clip split and crossfaded into itself now plays straight through the cut from the frame it was held on, with no stall. Each clip in the preview keeps the video it is playing on for as long as it is on screen; exports are unchanged.

## 2.18.14

### Patch Changes

- 0d895f6: A saved project file no longer carries a source length the headless kit would refuse
  
  Saving a project now leaves a source's duration, width or height out of the file when it is not a usable number, instead of writing `null`. A file with the length left out opens as before, with the length read from the video itself.

## 2.18.13

### Patch Changes

- 9e2e3f4: Trimming the second half of a split text, shape or image clip keeps the length you dragged to
  
  Splitting a text overlay, a shape or an image and then trimming the second half used to leave it shorter than the drag asked for — a 10-second title split at 4 seconds and trimmed in by one second came out one second long instead of five, and trimming further could give it a negative length that stopped the project reopening. Both halves of such a clip now start clean, a trim always writes the length you dragged to, and a project saved with the old wrong numbers on an overlay — including one whose trim had left it with no length at all, which could not be reopened — now opens with each overlay at the length you last dragged it to, with one note in the console.

## 2.18.12

### Patch Changes

- 87ac0c0: Imported captions now fit the frame on a portrait project
  
  A caption file imported into a portrait project, such as 1080×1920, ran off both edges of the picture because the text size followed the frame's height and the line length ignored its width. Captions are now sized from the shorter side and wrapped to the columns the width allows, so landscape projects look exactly as before; a square project's captions wrap a little earlier (36 columns instead of 42) at the same size.

## 2.18.10

### Patch Changes

- 28f045f: A cleared media library is no longer offered back after a reload
  
  Emptying a project through Clear All, Clear Unused or removing its last file left the session saved from before the clear in place, so the next reload offered "Resume Previous Session?" and brought back tiles whose files had just been deleted — they could not be played, placed on the timeline or exported. A clear that leaves the project with no files and no clips now removes that saved session too. And a restore that finds one of its files no longer in storage — deleted from another tab, or by ESCAPECRAFT — now leaves that file and its clips out and says how many were left out, instead of restoring a tile that does nothing.

## 2.18.8

### Patch Changes

- 7b5de10: Two clips of one recording on screen at once now each show their own moment
  
  A clip split and crossfaded into itself, or the same recording used twice at once — a zoomed copy on a track above, a picture-in-picture of itself — now shows each clip's own frame in the preview and in every export. Before, both clips showed whichever moment was asked for last: the crossfade faded between two copies of the incoming frame, and the zoomed copy and the full picture showed the same instant. An export makes a recording's second player the first time two of its clips overlap and keeps it until the export finishes; the preview makes one the same way and keeps it for as long as the recording is on the timeline. A recording used once costs what it did.

## 2.18.6

### Patch Changes

- 212d067: Start Fresh no longer deletes another tab's saved session
  
  When a new ESCAPEARTIST tab — one opened by ESCAPECRAFT's "Send to Editor", say — offered you a session another tab had saved and you chose Start Fresh, that session was deleted. But the other tab may not have been closed at all: Chrome's Memory Saver (on by default) unloads background tabs to save memory, and when you clicked back into that tab it came back to an empty editor. Start Fresh now leaves another tab's saved session where it is, so that tab finds its work when it reloads, and the tab you answered in does not ask you about that save again (it will if the other tab saves newer work). Start Fresh on your own tab's session after a reload still clears it, as before.

## 2.18.5

### Patch Changes

- 584cf58: The headless kit's mp4 render says whether it carries sound, and refuses a sounded project when it cannot
  
  The reference image's Linux Chromium has no AAC encoder, so every kit mp4 job there used to come back `ok: true` with a picture-only file and any `loudnessTarget` silently ignored. The verification manifest now carries `audio`: `true` when the format's audio encoder was available (the file carries a track when the mix had sound), `false` when the file has none, which is always the case for a GIF. An mp4 job whose sources carry an audio track is refused on such a Chromium with `"code": "AUDIO_CODEC_UNAVAILABLE"` — exit 2 from `render`, 400 from `serve` — naming the two ways out: render webm, or set the new `options.allowSilentMp4: true` to render the picture alone. Whether a source carries an audio track is read from its container's headers, not decoded, and only on that path; a project of video-only files, images and overlays renders mp4 as before, with `audio: false`. `allowSilentMp4` is accepted on any format and ignored on webm and gif.

## 2.18.4

### Patch Changes

- 6e5d512: Export no longer freezes while loudness is measured
  
  Measuring the loudness of a long mix used to lock the editor for seconds before any frame was encoded — a ten-minute project could hang the tab for three seconds or more, Cancel did nothing and the dialog said nothing. The measurement now runs in short steps: the dialog shows "Measuring loudness…" and its progress, Cancel stops the export within a moment, and the measured loudness, the gain and every sample of the normalised sound are exactly what they were before.

## 2.18.3

### Patch Changes

- f4b40de: Opening a project that fails partway now says why, and a project with broken trim points is refused by name.
  
  When a `.veditor` file could be read but one of its videos could not be decoded, could not be stored (including when the browser's storage is full), or the file itself could not be read at all, the message used to be just "Failed to load project". It now names the video and the reason — for example `Failed to load project: videos[0] ("clip.mp4") could not be decoded`, or the media library's own "Storage quota exceeded" sentence — and, as before, anything the load had already stored is removed again. A project whose clip has a missing, negative or non-numeric `startTime`, or an `endTime` that is missing or not after its `startTime`, is now refused with a sentence naming the clip instead of opening a clip that plays from a nonsensical point; this applies to project files, a host's `LOAD_PROJECT` message and headless render jobs alike.

## 2.18.1

### Patch Changes

- 4d33a7e: A damaged older project file is now refused with a reason instead of a bare "Failed to load project"
  
  Opening a `.veditor` saved by an older ESCAPEARTIST (the JSON kind, with its videos written into it as text) that had been cut short, hand-edited or otherwise damaged used to fail with the browser's own JSON or type error, and the notice said only "Failed to load project". It now says what is wrong, the way a damaged current-format file already did: "Failed to load project: the file is not valid JSON", "… videos must be a list", "… videos[1].data must be a string", "… videos[0].data is not base64" and so on. Nothing is stored from a refused file, and a video that was stored before the damaged one is removed again. A few hand-edited shapes that used to load are now refused, as a current-format file already refuses them: a video whose `meta` is not an object (a list, `false`, `0` or `""`), a thumbnail that is neither text nor `null`, an `id` or `name` that is not text, a missing `mimeType`, and the same video listed twice. ESCAPEARTIST never wrote any of them.
- 4d33a7e: A very old project whose text or shape overlay has no usable start and end time now opens with that overlay repaired, instead of failing at export
  
  Projects from early ESCAPEARTIST versions kept text and shape overlays in a list of their own, each with a start and end time on the timeline. If one of those times was missing or not a number (or the two were so far apart that the length overflowed), the project still opened, but the overlay became a clip with no length and the export refused the whole project. The overlay is now repaired when the project opens: it starts at its start time if that one is usable, otherwise at the beginning, and lasts 5 seconds, the length a new overlay gets. A note in the browser console says how many were repaired. Overlays whose times were fine open exactly as before.

## 2.18.0

### Minor Changes

- 9a53df6: Import captions from an .srt or .vtt file, burn them into the video, and export them as a sidecar file
  
  Drop or pick an `.srt` or `.vtt` file in the media library and its captions land on a "Captions" track at the top of the timeline, one ordinary text clip per caption — white on a translucent black box, centred near the bottom, sized to the project, long lines wrapped at word boundaries — and the whole import is one undo step. Because they are ordinary text clips they show in the preview and are burned into every MP4, WebM and GIF export and every headless render exactly as drawn, and they can be edited, moved, restyled or deleted like any other text. A later import adds to the same track. What a caption file can say that a text clip cannot hold — positioning, styling, regions, notes and speaker names — is left out, and one notice says which; a file that cannot be read is refused with a sentence naming the line. When the Captions track holds captions, the export dialog offers them as their own `.srt` or `.vtt` file beside the video (hide the track to keep captions off the picture and have only the file). There is no automatic captioning, and captions are not carried inside the video file.

## 2.17.0

### Minor Changes

- 4e65a6c: Exports now measure their loudness, and can normalise it to −14, −16 or −23 LUFS
  
  Every MP4 and WebM export measures its mix the way broadcasters and streaming services do (ITU-R BS.1770-4 / EBU R128 integrated loudness and true peak) and, when it is done, says so: "Export complete! Measured −18.3 LUFS". A new **Audio loudness** choice under Advanced options — Off by default, −14 LUFS (streaming), −16 LUFS (podcast/mobile) or −23 LUFS (broadcast) — turns the mix up or down to that target before it is encoded, holding its peaks under −1 dBTP with a limiter, and the completion line adds the gain it applied ("gain +4.3 dB") and, when the limiter had to step in, says that it held the peaks so the mix lands below the target. A very quiet mix is turned up by at most 20 dB, so its background noise is not raised with it. The choice is remembered with your other export settings. In the headless kit, a job spec can ask for the same thing with `options.loudnessTarget` (`-14`, `-16` or `-23`, MP4 and WebM only), and the verification manifest gains a `loudness` record — the measured loudness and true peak, the gain applied and the target — whenever the render had sound to measure.

## 2.16.4

### Patch Changes

- 0dfb94b: A damaged project file, host message or render job is now refused with a reason instead of failing with an error
  
  Opening a `.veditor` file, or a host sending `LOAD_PROJECT`, with a broken track list or broken legacy text and shape overlays used to fail with a bare TypeError, and a host got no reply at all; the editor now refuses it and names the field (`timeline.tracks[0] must be an object`, `timeline.textOverlays[0].text must be a string`), and the host gets its `INVALID_PROJECT` error. In the headless kit, a project with a null clip is refused naming the clip's index instead of crashing, a manifest source's `name` and `mimeType` must be non-empty strings when given (`null` still counts as not given; what changes is that an empty `""` is refused, where an empty `mimeType` used to be guessed from the file's extension and an empty `name` used to be kept as the source's name), and a webhook sink's `headers` values must be strings, all refused before a render starts.

## 2.16.3

### Patch Changes

- c735949: Pressing Home or clicking a marker in the first fraction of a second of playback now lands exactly there.
  
  Pausing playback lands on the frame the preview was showing, unless the pause came with a jump — a ruler click, Home or End, a step, a marker. A jump to the time the editor was already holding used to be mistaken for a plain pause: pressing Home within the first fifth of a second of playing from the start, or clicking a marker on the in point just after a loop came round, left the playhead a few frames past where you sent it. Every jump of the playhead is now recognised as one, whatever time it lands on.

## 2.16.2

### Patch Changes

- 7be606b: Answering an old "Resume Previous Session?" prompt no longer deletes or replaces newer work saved in the same session by another window.
  
  The prompt shows a saved session as it was when the prompt opened, and it can stay up for as long as you leave it. If the window that saved that session came back meanwhile, saved more work into it and closed again, Start Fresh used to delete that newer work and Restore used to bring back the older version over it. Both answers now look at the saved session again first. If it has changed, Restore shows you the newer version in the prompt instead ("That session changed in another window — here is the newer one."), and Start Fresh leaves it in storage instead of deleting it ("That session was changed in another window, so it was not deleted."), where it is offered like any other session left by a closed window. If it has been removed, neither answer has anything to act on and the prompt closes with "That session was removed in another window." A session that has not changed is answered exactly as before.

## 2.16.1

### Patch Changes

- 60da75a: The first custom keyframe on a clip with an Animate In preset no longer erases the fade-in
  
  Adding a property's first keyframe away from time 0 used to store a starting keyframe at 0 that replaced the Animate In preset's own start, so a fade-in clip began at full opacity. That starting keyframe is now skipped when the preset already defines the start, and the fade-in stays.

## 2.16.0

### Minor Changes

- 94968bf: Saved projects are no longer capped by the file format; the only limits are your browser's download size and the storage it has free.
  
  A saved project (`.veditor`) used to hold every video as text inside one huge string, which capped a whole project at about 192 MiB of media and read every video into memory on save. Projects are now saved in a new format that copies the videos into the file as they are, without reading them, and reopening one copies each video straight into the browser's storage. Measured 2026-10-12 on macOS: a project of about 2 GiB saved and reopened in Chromium 153 and Firefox 155 with the heap flat. A project too big for the storage you have free is refused before anything is written, with a sentence saying how much it needs and how much is free. A project file that is damaged or cut off, or whose project cannot be read (one edited by hand, or saved by a newer ESCAPEARTIST), is refused with the reason before any of its videos is copied, and a load that fails partway removes what it had already copied. Projects saved by earlier versions still open, but a project saved by this version cannot be opened by an older ESCAPEARTIST, which reports "Failed to load project". The headless render kit reads both the old and the new format, and reads the new one without loading the whole file into memory.

## 2.15.80

### Patch Changes

- 0cc8803: A WebM exported from Firefox now plays back in the colours you exported, in Chrome, Firefox and ffmpeg.
  
  Firefox's VP9 and VP8 encoders convert each frame with one colour formula (BT.601) but label the video as using another (BT.709). Players believe the label, so a WebM exported from Firefox came back with its colours off by up to about a tenth of a channel's range, enough that some frames no longer matched what was on the timeline. The editor now corrects the label on Firefox before writing the file, so Chrome, Firefox and tools such as ffmpeg all show the colours that were drawn. Exports made in Chrome, MP4 exports and GIFs were already right and are unchanged.

## 2.15.79

### Patch Changes

- f0f07e6: A departed tab's saved session is claimed by the first new tab it is offered to, so two tabs opened together after a crash no longer both adopt it; the decode worker's engine notes record why WebKit stays on the in-page decoder.
  
  When ESCAPEARTIST is opened in a new tab, it offers to resume work from a tab that closed or crashed. Before this change, two new tabs opened at the same moment were both offered the same session, and restoring it in both left two copies. Now the first tab it is offered to holds on to that offer until you answer, and the other tab is offered the next saved session or nothing. If the tab that saved the session comes back while another tab is offering it — a reload after the tab crashed, or the browser reopening it — it is still offered its own work, and while it stays open the other tab's prompt leaves that work alone whichever button you press — in the rare moment where both act at once, you end up with two copies of the work, never none. The notes on the background-tab export decoder now also record why Safari's engine keeps decoding in the page: its decoder gets colours slightly wrong, and correcting that would cost an extra copy of every frame.

## 2.15.78

### Patch Changes

- a4d9f61: Starting playback with the playhead in a gap between clips plays on from the next clip instead of freezing in a playing state.
  
  Pressing Space or Play with the playhead between clips, or letting go of a dragged playhead in a gap while the timeline was playing, used to move the playhead to the start of the next clip and leave it there: the button showed Pause but nothing moved. Playback now carries on from that clip. With no clip after the gap, playback still stops at the end of the timeline.
- a4d9f61: Pausing — Space, the Pause button or grabbing the playhead — resumes from the exact frame shown, not up to 200 ms earlier.
  
  The timeline's playhead only caught up with playback a few times a second, so pausing left it, and the next Play, up to a fifth of a second behind the picture you stopped on. Pausing now leaves the playhead on that picture. Clicking the ruler while playing still lands exactly where you clicked.

## 2.15.77

### Patch Changes

- 32c19c8: Adding a keyframe at the time of an Animate In/Out handle is refused with a notice instead of silently replacing the preset's handle with a custom keyframe.
  
  The keyframe panel's "Add Keyframe at Playhead", the graph's Enter and a row's or the graph's double-click all check the playhead against the clip's Animate In/Out handle times first. Landing on one — within the same tolerance that already selects an existing keyframe — writes nothing, spends no undo step, and the panel's live region says "That time belongs to the Animate In/Out preset". Before this a custom ease-in-out keyframe replaced the handle, changing the preset's easing, and because it was no longer a generated keyframe it survived the transition suppression ESCSUITE-139 added, so an incoming clip under a transition could hold at opacity 0 again. To key a value at a handle's time, change the preset or set it to None.

## 2.15.76

### Patch Changes

- b0bacb6: The media library can remove files imported in earlier sessions that no longer belong to any project, without touching ESCAPECRAFT recordings.
  
  Before imports stopped being an undo step, undoing an import and then making another edit could leave that file's bytes in the browser's storage with nothing able to list or free them, short of clearing site data — which deletes every ESCAPECRAFT recording too. Beside Clear Unused and Clear All the media library now shows "N files from earlier sessions (X MB)" with a Remove button whenever such files exist. Nothing is removed until you click it and confirm; recordings, their companion tracks and anything this editor can still undo back to are never offered, and because another open editor tab could still be using these files, the confirmation says so.

## 2.15.75

### Patch Changes

- 3208a3f: An output size too small for H.264 is reported as such — "MP4 needs at least 16×16; WebM and GIF are unaffected" — instead of claiming the browser cannot encode H.264.
  
  A project can be any size from 2 to 7680 pixels a side, and the browser's H.264 encoder refuses some of those — 64×8, 2×2, 3840×2 — while encoding H.264 perfectly well at every normal size. The export dialog and the MP4 export used to blame the browser for that ("This browser cannot encode H.264"). When MP4 is refused, the editor now checks whether H.264 works at an ordinary 1280×720; if it does, it says the output size is the problem — too small when a side is under 16 pixels, too large otherwise — and that WebM and GIF still work. Nothing extra is checked for an export that succeeds.
- 3208a3f: The headless render's reported duration is the encoded length — whole frames at the export's frame rate — for MP4 and WebM, as it already was for GIF.
  
  A video export encodes whole frames at 30 fps, so a 0.75-second range becomes 23 frames and plays for 0.766667 seconds. The headless render used to report the 0.75 it was asked for, and anything that checked that figure against the file to within a millisecond turned down a perfectly good render. Every export now reports how many frames it encoded, and the headless render's duration is that count times one frame's length.

## 2.15.74

### Patch Changes

- f060803: An imported video whose first frames the browser decodes too late is no longer stored at a frame rate well below its own.
  
  When the browser could not decode a high-bitrate VP9 video fast enough at the start of the import's frame-rate measurement, it threw some frames away without showing them, and the measurement counted only the frames it showed — so a 120 fps file could be stored as 83.33 or 76.09 fps and a 60 fps one as 41.92, and labelled as measured. The measurement now notices when frames were skipped this way, by comparing the gaps between the frames' own timestamps with the browser's count of frames shown, and by watching for decoded frames piling up unshown; when either says frames went missing it stores the default 30 fps, labelled as assumed, instead of a wrong number labelled as measured.

## 2.15.73

### Patch Changes

- Updated dependencies [be3e45e]
  - @escapesuite/shared@1.4.9

## 2.15.71

### Patch Changes

- a2bfdd1: Each editor tab keeps its own recovery session, so a tab that crashes can be resumed later even after another tab has kept editing.
  
  Every ESCAPEARTIST tab now autosaves to a session of its own instead of one shared by every tab, so when a tab closes or crashes, the next tab you work in no longer saves over what it left behind. A reload, or a tab your browser brings back after a crash, is offered its own session back first; a new tab is offered the most recent session whose tab is gone — never one that is still open in another tab — and restoring it makes it that tab's own. Start Fresh discards only the session it was offered, New Project clears only its own tab's session, and a session nobody comes back to is cleared after 30 days. The "Another ESCAPEARTIST tab is open" notice is gone, because a second tab can now save its own work.
- Updated dependencies [a2bfdd1]
  - @escapesuite/shared@1.4.8

## 2.15.70

### Patch Changes

- 681aed0: Text overlays name a fallback font family, so a machine without the chosen font renders the nearest equivalent instead of an unrelated one.
  
  Georgia, Verdana, Impact and the rest of the font list are now written with a serif, sans-serif or monospace family behind them, in the preview, the exports and the headless render alike. Your saved projects are unchanged.

## 2.15.69

### Patch Changes

- 664319a: Track names can be renamed from the keyboard, markers can be removed with Delete, and the ruler's time labels follow the zoom — quarter seconds when zoomed in, every ten seconds when zoomed out.
  
  A track's name is now a button that Tab reaches and Enter or Space opens for editing (a click or a double-click still does), and each marker flag on the ruler is a focusable button with a spoken name that Delete or Backspace removes. The ruler used to label every five seconds at every zoom; it now picks its tick spacing and label spacing from the zoom, so a zoomed-in view reads in fractions of a second and a long project does not crowd its ticks. Clicking a marker flag, or pressing Enter on it, now moves the playhead to exactly that marker.

## 2.15.68

### Patch Changes

- e1ce356: Adding a keyframe where one already is selects it instead of overwriting its easing and spending an undo step, and an audio clip's keyframe panel lists only Volume.
  
  Pressing Enter in the keyframe graph, or double-clicking the graph or a property row, at a time that already held a keyframe used to rewrite that keyframe with the default "Ease In-Out" easing — losing a "Linear" or any other easing you had chosen — and put a do-nothing step on the undo history, while announcing that a keyframe had been added. It now selects the keyframe that is already there (opening that property's graph when the double-click was on its row), leaves it exactly as it was, adds nothing to the undo history, and screen readers hear "Keyframe at 1.20 s selected". An audio-only clip no longer offers Position, Scale, Rotation, Opacity or Blur, which did nothing to a sound; its panel lists Volume alone, and a graph left open on a picture property closes when you select an audio clip.

## 2.15.67

### Patch Changes

- ce2232a: Dragging the playhead while the video plays now pauses it for the drag and resumes where you let go, instead of snapping back; a loop region shorter than one frame stops playback at its end instead of spinning in place.
  
  Before this, grabbing the timeline's playhead during playback moved it only until the next frame of playback wrote the old position back, so the playhead jumped to where the video had got to the moment you let go. The drag now pauses playback when you grab the playhead and starts it again from the point you dropped it — and if the video was paused when you grabbed it, it stays paused. Separately, with loop playback on and the in and out points set to the same time, pressing play used to jump back to the in point every frame while appearing to play, keeping the editor busy for nothing; playback now stops at the out point, the same way it stops at the end of the timeline when looping is off.

## 2.15.66

### Patch Changes

- 5337c09: If the editor crashes while an export is running, the export is stopped and its decoder and encoders released, instead of running on behind the error panel until Reload.
  
  An MP4, WebM or GIF export owns a decode worker, its encoders and a muxer, and until now only finishing, failing or Cancel let them go. A crash anywhere else in the editor replaces it with the error panel but never reached the export, so it kept encoding — and keeping the CPU busy — until the page was reloaded. The error panel now stops the export in flight the same way Cancel does, once, and does nothing when no export is running.

## 2.15.65

### Patch Changes

- 6fdae67: Two imports with the same filename get their own progress rows, a .VEDITOR in upper case opens as a project, an unsupported file is refused through the editor's own notice instead of a browser alert, and a file the browser never finishes reading fails after 15 seconds instead of staying on "Processing…" forever.
  
  Import rows were matched by file name, so dropping two files called `clip.mp4` made them share one row's progress, one error and one Dismiss; each accepted file now has its own row. The project-file check ignored case, so `PROJECT.VEDITOR` was refused as "not media" with a blocking alert; it now opens like any project, and a genuinely unsupported file says so in the editor's notice. A video or audio file whose header the browser neither decoded nor rejected used to sit on "Processing…" with no way out; it now fails after 15 seconds and can be dismissed.

## 2.15.63

### Patch Changes

- 001273b: Finishing an inline text edit without changing the text no longer adds an undo step, and clearing the text restores what was there instead of leaving an empty, nameless clip.
  
  Committing the inline text editor used to write to the project every time, even with the same text, which left an undo entry that changed nothing, and an emptied editor renamed the clip to an empty string. An unchanged text is now ignored by the store, and a blank commit keeps the previous text and name.

## 2.15.62

### Patch Changes

- 9dde4de: A video loaded from a URL is named properly and imported once
  
  A video loaded from a URL is named after the URL's own filename with the right extension, a data: URL is named "Loaded media", and a ?video= import no longer happens twice in development.
- 9dde4de: A malformed message from a host now gets an error reply instead of silence
  
  A host that sends a malformed message — LOAD_VIDEO with no URL, SET_THEME with an unknown theme — now gets an ERROR reply with code INVALID_MESSAGE naming the field, instead of silence. A LOAD_PROJECT with no payload at all now gets the same INVALID_MESSAGE reply, where it used to be ignored.

## 2.15.57

### Patch Changes

- 9719e7f: Some exports no longer repeat one frame in three in place of the frame that should be there
  
  When an export drew a source through the page's own video element — every WebM and GIF export, and an MP4 export of an ESCAPECRAFT recording, of any source in Safari, or of one the background decoder could not take — it asked for each frame at the exact moment that frame starts. Chrome and Firefox both round that moment to the microsecond, and on one frame start in three the rounding fell just before the frame, so the previous frame was drawn again in its place: at 30 fps a third of the exported frames were a repeat and the frame that should have been there was missing. Each frame is now asked for a tenth of a millisecond after its start, inside the frame in both browsers, so every exported frame is its own.

## 2.15.56

### Patch Changes

- 9cf0fdc: An imported video's real frame rate is measured at import and stored
  
  An imported video's real frame rate is measured at import and stored, so the in-page decoder's seek window and anything else that reads it no longer assume 30 fps. The measurement plays the file at half speed, so a file of up to twice the screen's refresh rate (120 fps on a 60 Hz screen) can still be sampled; it counts the frames from the browser's own count of the frames it has shown, so a computer that is busy while a file is imported — with the import's own work or anything else — no longer changes the reading in a browser that keeps that count; it runs for at most eight frames or half a second and is labelled as measured; a file it cannot measure is still stored at 30 and labelled as assumed, and reopening a saved project keeps whatever rate the project carries without measuring again.
- Updated dependencies [9cf0fdc]
  - @escapesuite/shared@1.4.7

## 2.15.55

### Patch Changes

- 0bca88b: A long MP4 export no longer gives up on the background decoder while it is still working.
  
  When one frame took the decoder more than 15 seconds to reach — a long stretch between keyframes on a slow machine, or a transition that keeps sending one decoder back and forth — ESCAPEARTIST used to decide the decoder had died, and finished the rest of the export in the page, slower and only while the tab stayed in the foreground. The decoder now reports each frame it decodes on the way, and the 15-second limit counts from the last sign of life rather than from when the frame was asked for, so only a decoder that has really stopped answering is replaced.

## 2.15.54

### Patch Changes

- 26b8113: A paused preview now shows the right frame when a video appears under the playhead or two videos move at once.
  
  When the editor is paused and a video's element is created with the playhead part-way into its clip — a source brought back by undo, a project or session opened with the playhead away from the start, a frame step pressed before the video had loaded — the preview now seeks that video to the playhead instead of showing the clip's first frame until you move it. And when a step or scrub moves two videos at once (picture-in-picture, or both sides of a transition), the preview repaints after the last of them has landed rather than the first, so neither is left showing its old frame.

## 2.15.53

### Patch Changes

- 3e5ed50: Inspector sliders: a slider that disappears mid-drag no longer leaves its undo gesture open
  
  An inspector slider that disappears mid-drag no longer leaves its undo gesture open for the next edit to fall into.

## 2.15.52

### Patch Changes

- daedd79: The shortcut sheet and the File menu no longer show Ctrl+N for New Project
  
  The browser keeps that key for a new window, and nothing in the editor ever answered it.

## 2.15.51

### Patch Changes

- 1f91914: An MP4 export decoded in the page no longer repeats every other frame
  
  When an MP4 export decoded a source in the page (a recording from ESCAPECRAFT, any source in Safari, or one the background decoder could not take), it skipped the seek for a frame that came one frame after the last one and drew the previous frame again, so about every other frame of the video was a repeat, at 30 fps as well as 60. It now seeks unless the request is within half a frame of the frame already showing, so each frame is its own; a 60 fps source or a clip offset by less than one frame is covered by the same rule.

## 2.15.50

### Patch Changes

- 62d7c5b: One ESCAPEARTIST tab at a time owns the saved session
  
  A second ESCAPEARTIST tab is no longer offered the first tab's live session and no longer overwrites or deletes its saved session; only one tab at a time owns the session slot, and an empty project never overwrites a saved one.

## 2.15.49

### Patch Changes

- 4243bc8: The keyframe panel works from the keyboard
  
  The keyframe panel works from the keyboard: Tab reaches the animated-property rows, arrows move between them, Enter opens a row's graph with focus on it, and the panel's close and play buttons have names.

## 2.15.48

### Patch Changes

- 0da91d9: Inspector inputs: the font size can be typed, the scale slider reaches Fit to Canvas, the Resets are named, and a text background can go
  
  The font-size field can be typed into and commits when you leave it; the scale slider covers what Fit to Canvas sets; the three Reset buttons say what they reset; a text background can be switched off again.

## 2.15.47

### Patch Changes

- f65ef20: An MP4 export no longer hangs when the browser kills its decode worker mid-load
  
  An MP4 export no longer waits forever on a decode worker the browser killed while a source was still loading: a load that has not finished within a budget scaled to the file's size falls every source back to the in-page decoder and the export continues.

## 2.15.46

### Patch Changes

- 7e850a8: An MP4 export that includes a WebM source now says it is decoding in the page
  
  An MP4 export that includes a WebM source — every ESCAPECRAFT recording — now says it is decoding in the page and asks you to keep the tab in the foreground, instead of promising background-tab encoding it cannot deliver.

## 2.15.45

### Patch Changes

- 6f441e6: The paused preview no longer stays black after a clip is added or stepped
  
  The paused preview no longer stays black after a clip is added or stepped: the canvas repaints once when the clip's first frame is decoded, and a frame step paints the frame it lands on.

## 2.15.44

### Patch Changes

- a5b8128: Space plays or pauses again after a mouse click on a toolbar button
  
  After clicking a toolbar button with the mouse, Space plays or pauses again instead of pressing that button a second time; a button reached with the keyboard still takes Space.

## 2.15.43

### Patch Changes

- 2280099: An MP4 export no longer hangs when the browser kills its decode worker
  
  An MP4 export no longer waits forever on a decode worker the browser killed: a frame the worker has not answered in 15 s falls that source back to the in-page decoder and the export continues.

## 2.15.42

### Patch Changes

- 42c1b55: Dragging one inspector slider while another still has focus is one undo step again instead of one per move.
  
  Pressing a slider in the clip inspector while a different slider still held keyboard focus made the first slider's loss of focus end the drag that had just started, so every value the new drag passed through became its own undo step — enough, on a long drag, to push everything you had done before it off the undo history. Each drag now belongs to the slider you pressed: another slider losing focus, or releasing a key, no longer ends it, so the drag is one undo step however focus was sitting when it began.

## 2.15.41

### Patch Changes

- af0b4af: Importing a file no longer sits on the undo stack
  
  Importing a file is no longer an undo step — undo could remove the file from the library while its bytes stayed in storage with nothing able to reclaim them; use Remove in the media library to take an import out. Undo after a recording handoff removes the placed clips and leaves the sources in the library.

## 2.15.40

### Patch Changes

- ad95a0f: Keyboard shortcuts now work where they should and the sheet tells the truth
  
  Undo and redo work right after a slider, select or checkbox edit; Ctrl+Shift+Z redo works on Windows and Linux and with Caps Lock on; Space on a focused playback button presses the button instead of toggling playback; the shortcut sheet no longer lists J/K/L keys that did not exist.

## 2.15.39

### Patch Changes

- 7a822f7: A host's LOAD_PROJECT no longer gets replaced by a restored session
  
  A host's `LOAD_PROJECT` that arrives while the editor is still asking whether to resume the previous session is applied once that question is answered, instead of being replaced by the restored session.

## 2.15.38

### Patch Changes

- 75be78f: Markers and the in/out points are saved in the project file and in the session autosave and come back on reopen or restore
  
  Markers and the in/out points are saved in the project file and in the session autosave and come back on reopen or restore; a file whose markers or range are malformed is refused with the field named.

## 2.15.37

### Patch Changes

- Updated dependencies [f2bd30b]
  - @escapesuite/shared@1.4.6

## 2.15.36

### Patch Changes

- 80e049f: Dragging a track's volume, typing a caption or sweeping a colour picker is one undo step per gesture
  
  Dragging a track's volume, typing a caption or sweeping a colour picker now costs one undo step per gesture instead of one per event, so a long drag no longer pushes earlier edits out of the undo history. Typing that stops for more than about half a second, or moves to another field, starts a new undo step, and Undo takes the text back to where that stretch of typing began.

## 2.15.34

### Patch Changes

- 42ef4bd: MP4 exports decode in the Web Worker, and say so when a source cannot.
  
  MP4 exports now actually decode in the Web Worker: the worker armed mp4box's sample extraction after the file had already been parsed, so every source fell back to in-page decoding and background-tab encoding never held. A source the worker cannot handle now says so in the export progress. The worker is used in Chromium and Firefox, for H.264 MP4 sources up to 512 MB per export; anything else keeps decoding in the page, and the export progress says so.

## 2.15.33

### Patch Changes

- 38b3eda: An export of a timeline with no length is refused with a sentence instead of failing with a raw browser error.
  
  A timeline whose clips add up to no length, or a selected section with none, used to fail an MP4 or WebM export with a message from the browser about audio contexts or typed arrays. Now the export dialog greys out the download buttons and says why, the exporters refuse with the same sentence before doing any work, and a project file or host payload whose clip has no positive duration is refused when it is opened.

## 2.15.32

### Patch Changes

- 5419d12: Audio-only files imported with a video extension are now treated as audio
  
  An audio-only file imported with a video extension is now treated as audio, so it cannot become a 0×0 video whose Fit to Canvas writes an infinite scale and makes the saved project unopenable.

## 2.15.31

### Patch Changes

- d492f80: Saving a project whose sources are too big for the .veditor format is refused with the size and the limit, instead of writing a file with no video in it.
  
  A project whose videos add up to more than the .veditor format can hold used to say "Project saved successfully" and download a tiny file with no video in it, which then failed to open. Now the save is refused up front with a message giving the project's size, the format's limit and the largest source, nothing is downloaded, and "save and load" stays on the dialog instead of loading over the work you chose to save.

## 2.15.30

### Patch Changes

- Updated dependencies [e48f6c6]
  - @escapesuite/shared@1.4.5

## 2.15.28

### Patch Changes

- d17859c: The File menu works from the keyboard. It always looked like a menu to a
  screen reader — the markup said so — but it was four plain buttons behind that
  label, so arrow keys did nothing and an accessibility audit of the open menu
  failed outright. Now opening it drops you on the first item, the arrows move
  between them (wrapping, and skipping anything greyed out), Home and End jump to
  the ends, Enter and Space pick, and Escape shuts it and puts you back on the
  File button without disturbing whatever you had selected on the timeline.

## 2.15.27

### Patch Changes

- f1d8abd: An export can run for minutes, and until now a screen-reader user heard nothing for the whole of it: the progress bar was a styled `<div>` with a width on it, and the "Encoding frame N/M" line and the percentage were text on screen and nothing more.
  
  The bar is now a real `role="progressbar"` — labelled "Export progress", `aria-valuemin="0"`, `aria-valuemax="100"`, and an `aria-valuenow` rounded the way the percentage printed beside it already is, so a screen reader reads "42 percent" rather than spelling out a fraction.
  
  Beside it there is one polite live region for the whole progress view. It speaks the first report of a run, then at most once every ten percentage points or every five seconds — whichever comes first, so a long encode that sits inside one band still says it is alive without a reader interrupting itself on every encoded frame — and always the completion sentence, which is the one report a throttle must never swallow. The words are the progress message with the percentage appended, so one announcement is a whole sentence on its own; the visible line keeps updating per frame and leaves the accessibility tree, so the same words are not met twice.

## 2.15.25

### Patch Changes

- dbd7c82: The session autosave now tells you when it can't save
  
  If your storage filled up, the editor kept trying to autosave your session in the background and quietly failing every time — the only record of it was a line in the browser console nobody but a developer would ever see. Now a failed autosave shows the same notice you'd see if you tried to import more media: "Storage quota exceeded. Remove some media to free up space." (or a generic "Your session could not be saved — storage may be full." for any other kind of failure). It shows up once per run of failures rather than on every debounced write, and it shows up again if saving starts failing a second time after a successful one in between.

## 2.15.24

### Patch Changes

- cc1c8f6: Neither app had a React error boundary, so a render-time bug anywhere in the tree used to unmount the whole thing to a blank page — and in ESCAPECRAFT, whatever recorder was live kept capturing into a UI nobody could see or stop.
  
  `@escapesuite/shared` gets one `ErrorBoundary` component, mounted by `bootstrapApp()` around every app's root. It shows one minimal, accessible panel — a heading, one sentence, a Reload button, `role="alert"` — with no app-specific copy, logs the error to the console in dev only, and calls an optional `onError(error, info)` so a host app can release anything a crash would otherwise leave dangling.
  
  ESCAPECRAFT passes an `onError` that disposes the live take: the same `disposeRecorder()` and `stopAllStreamsRef.current()` the unmount teardown already calls, now reachable from outside React because `onError` is bound once at bootstrap, before any component (and so any ref) exists. ESCAPEARTIST holds no live capture a crash could leave running, so its `onError` is a documented no-op.
- Updated dependencies [cc1c8f6]
  - @escapesuite/shared@1.4.4

## 2.15.23

### Patch Changes

- e0e6efb: The headless render path's `options.timeRange` is now clamped to the project's own timeline before it ever reaches the exporter or the verification manifest. An `end` past the end of the timeline, or a `start` before 0, used to reach the encoder and the manifest untouched — a one-second project asked to render `{start: 0, end: 600}` encoded roughly 599 seconds of black and the signed manifest reported `durationSec: 600` for it, describing the request rather than the bytes. A requested range is now pulled back into `[0, timelineDuration]` first, `durationSec` is derived from that clamped range, and a request whose clamped intersection with the timeline is empty fails the render naming `options.timeRange`, rather than encoding nothing or the un-clamped request.

## 2.15.21

### Patch Changes

- Updated dependencies [a91f1e3]
  - @escapesuite/shared@1.4.3

## 2.15.19

### Patch Changes

- Updated dependencies [247f24c]
  - @escapesuite/shared@1.4.2

## 2.15.18

### Patch Changes

- 57399b7: Keyframes stop at a neighbour instead of bouncing back, and the Advanced export button says what it will actually download
  
  **Dragging a keyframe into another one on the same property no longer lets it follow the pointer there and snap back on release.** Both the diamond row drag and the graph's point drag now stop the keyframe at the edge of the neighbour's space, on the side you dragged in from — aim at a neighbour from the left and the keyframe stops just short of it, from the right and it stops just past it — the same way a clip trim already stops dead at its own neighbour. A neighbour sitting right at the clip's end (every clip with a fade-out has one) pushes the keyframe just inside the clip rather than onto it. **The Advanced "Download" button in the export dialog now names the file it will actually produce.** A saved preference for MP4 in a browser that cannot encode it used to show an enabled "Download MP4" button that silently wrote a WebM file; the button now reads "Download WebM" in that case, matching what the click really does.

## 2.15.15

### Patch Changes

- 655a065: A handful of crop and export-dialog edge cases from a code sweep are fixed: a headless render now validates a job's project (crop, transform, clip ids, track references) before rendering, instead of silently dropping a clip with a malformed crop — and, for a project that carries no resolution of its own, still falls back to the source's own size rather than quietly rendering at 1920x1080; a Shift-locked crop drag that would exceed the 90% inset limit now slides to that limit with the locked ratio held, the same way an unlocked drag already stops at its own limit, instead of landing a clamp that silently broke the ratio; a corrupt zero, negative, or NaN clip scale no longer divides the crop drag's own arithmetic by it; and the export dialog says "WebM needs this tab visible" in every browser that will actually export WebM — including one with no MP4 support, and including a restored MP4 preference that falls back to WebM — while saying nothing when WebM cannot run either.
  
  Two findings turned out not to be bugs and are now pinned with regression tests instead: the crop handles' drag listeners already survive the layer rendering nothing mid-drag (only an actual unmount tears them down), and nothing in this build's render paths reaches the editor's base64 GIF entry point, so the README's memory estimate stands with a clarifying note about which path it describes. The arrow-key crop nudge's documentation is also corrected: it moves a handle's fixed insets in the clip's own (unrotated) frame, not "the way the arrow points" on a rotated clip.

## 2.15.14

### Patch Changes

- 5542e20: Fixed four small timeline/keyframe follow-ups: the delete-track confirm, a marquee's leftover click flag, a negative keyframe time from a preview drag, and a clip jumping mid-drag when you zoom
  
  The dialog that asks before deleting a track with clips on it used to say "This cannot be undone", even though Ctrl+Z always brought the track and its clips straight back — it now says "Ctrl+Z will bring it back." Rubber-band selecting over the timeline and releasing the mouse outside the track area (over the header column, say) could leave your very next, unrelated click on bare track silently swallowed — it now always takes effect, wherever the marquee was released. Setting a keyframe by dragging a clip in the preview, with the playhead sitting outside the clip when the drag started, could write that keyframe at a negative time; such a write is now refused instead. And dragging a clip along the timeline while zooming in or out with +/- used to make the clip jump out from under the pointer, because the grab point was cached in pixels at the old zoom level; it is now tracked in seconds and re-measured at the zoom you're currently at.

## 2.15.13

### Patch Changes

- f70eb55: Editing a clip that has already left the timeline no longer spends an undo entry on nothing
  
  `updateClip` and twelve of its siblings — the move, transform, effects, transition, animation, blend mode and keyframe writes, and the two overlay-data writes — used to run anyway when handed an id no clip on the timeline holds any more (or, for the two overlay-data writes, a real clip of the wrong overlay type), stamping the project as modified and pushing an undo entry that undid nothing. The clearest way to hit it: drag a crop handle, delete the clip mid-drag, and the gesture's own cleanup would still "write" against the gone clip. A thirteenth, `clearClipKeyframes`, had no such guard at all. Each of these now refuses the write and reports it, the same way deleting a clip with an unknown id has refused since ESCSUITE-115.

## 2.15.12

### Patch Changes

- Updated dependencies [0a364ea]
  - @escapesuite/shared@1.4.1

## 2.15.11

### Patch Changes

- 54c9b09: The preview's selection box and handles now follow a hidden track, and dragging a keyframe onto a neighbour in the graph no longer destroys it
  
  Selecting a clip and then hiding its track used to leave the selection box, the resize handles and a marquee's reach over it exactly as if the clip were still showing — a picture that was no longer drawn stayed draggable and selectable all the same. Hiding the track now takes the chrome, the live handles and the marquee with it, the same way the clip's own picture already disappeared, and showing the track again brings all of it straight back; the selection itself never changes, so a clip picked before its track is hidden is still the one picked after it is shown again. Separately, dragging a point on the keyframe graph onto a time within a hair's breadth of another keyframe used to silently delete that other keyframe — now the drop is refused outright, the dragged keyframe stays put, and the graph says why, the same refusal the keyboard's arrow-key nudge already makes.

## 2.15.10

### Patch Changes

- d44dcdb: An export says when it will have no sound — before and after — and the codecs are checked before the work is done
  
  Exporting MP4 in a browser with no AAC encoder used to run all the way to "Export complete!" and hand back a silent file, with nothing on screen to say so; WebM did the same where Opus was missing. Firefox is that browser for MP4 today: it has WebCodecs and encodes H.264, VP9 and VP8, but has no AAC encoder at all. The export dialog now says so before you choose the format — "MP4 export in this browser will have no sound (no AAC encoder). WebM keeps the audio.", and the mirror sentence for WebM and Opus — reports it again while the export runs, and tells you afterwards that the file came out silent, naming the codec your browser turned out not to have. It only says that last part when there was sound to lose: an image-only or fully muted timeline is not told it lost anything. Both formats are still offered: a silent MP4 is a reasonable thing to want, and now you know that is what you are getting. A browser that cannot encode a format's picture at all has that format refused up front with its own reason rather than being offered a button that fails, and for MP4 the check happens before the whole timeline's audio is mixed and every video loaded, so a refusal is instant instead of arriving at the end of a long wait.

## 2.15.8

### Patch Changes

- f3cbf6c: A diagonal keyframe drag is one undo step, and a diamond drop never deletes the keyframe it lands on
  
  A diagonal drag in the keyframe graph (changing a keyframe's time and value together) is one undo step again, instead of two with a setTimeout race between them — one Ctrl+Z now restores both halves. Dragging a diamond on a property's row onto another keyframe, or onto the playhead where one sits, no longer silently deletes it: the drag refuses the drop and says why, the same way the keyboard nudge already did. A double-click on a property's row now adds the keyframe at the value the curve already holds there, instead of jumping to the clip's static default.

## 2.15.7

### Patch Changes

- 38a1527: Opening a project from disk is one gesture, not four: loading its sources used to leave four separate undo entries, so a single Ctrl+Z right after an open landed on the freshly loaded project with part of its media library missing instead of restoring whatever was open before. Opening a file is a new document, not an edit, so it is no longer undoable at all. Dragging the timeline's in-point marker past the out point (or the out point past the in point) no longer collapses the selected range to a sliver that chases the pointer — crossing now hands the drag to the other handle and keeps the far point where it was.

## 2.15.6

### Patch Changes

- 8d4c20e: Crop keeps the edges you are not changing where they are, and crop mode follows the picture
  
  The Crop section's sliders, presets and Reset now keep the edges you are not changing where they are, exactly as the on-canvas handles do, so Reset puts the picture back where it started; crop mode no longer shows handles over a clip on a hidden track.

## 2.15.5

### Patch Changes

- 51b2acd: Tapping or releasing Shift during a crop-handle or slider drag no longer splits the drag's undo step; Escape clears the in/out points even if crop mode was left open on a clip you have since deselected.

## 2.15.4

### Patch Changes

- 599d505: Trimming a clip into its neighbour now stops at the neighbour's edge, and pasting onto an occupied spot moves the pasted clip to the next free one
  
  Two clips on one track never play over each other. Dragging a clip's end handle out over the clip in front of it used to stack the two, and so did copying a clip, moving the playhead into it and pressing Ctrl+V — and once a track held two overlapping clips, the preview and both exports drew and mixed both of them at once, and the clip could no longer be dragged anywhere. A trim now stops dead at the clip next to it (dragging the end handle with the ripple tool out still pushes the neighbours along instead, as it always has — that is what the ripple tool is for), and a paste lands at the playhead or at the first free spot after it, carrying a multi-clip paste along as one group so the clips keep their spacing.

## 2.15.3

### Patch Changes

- 09f2b4e: Deleting or moving a property's first keyframe no longer brings a keyframe at time 0 back the next time you edit the animation.

## 2.15.2

### Patch Changes

- 6526528: The crop handles no longer disappear for a moment when the preview's canvas is rebuilt while crop mode is open.

## 2.15.1

### Patch Changes

- 1be406e: A WebM export that fails mid-way now cancels its muxer; a failed completion callback no longer releases the export's media twice; the seek wait leaves no timer behind
  
  An export that fell over after its muxer had started used to walk away from it, leaving the
  half-written output file's writer and its target held until the tab was closed; the muxer is
  now cancelled on the way out — after the export's own encoders are closed, so nothing they
  had queued arrives at a muxer that has stopped accepting it — and left alone when the file
  was already written. A callback that threw as the export reported itself complete used to free
  every loaded video and image a second time on the error path. And each frame that seeked a
  video left a half-second timer behind to resolve a wait that had already finished, or, when
  a slow seek gave up, a listener on an element the export was about to discard.

## 2.15.0

### Minor Changes

- a0fe268: Crop a clip on the canvas, not just in the inspector
  
  Press "Crop on canvas" in the clip inspector's Crop section and the preview
  shows the whole of the clip's source dimmed, with the part you are keeping
  bright and eight handles on its corners and edges. Drag one and the picture
  crops from that side while the other edges stay exactly where they are (on a
  clip whose position or scale is animated, the picture shrinks about its centre
  instead, so the keyframes stay in charge); hold
  Shift to keep the shape you already had. The handles are real buttons, so Tab
  reaches them, the arrow keys move one pixel of the source at a time (ten with
  Shift), and every nudge is read out. Escape leaves crop mode, and so does
  selecting another clip. On a locked track you can still look, and the handles
  say so by greying out. The frame sits on the picture even mid-transition,
  where a clip with a slide or pop Animate Out preset is drawn somewhere other
  than its preset says.

## 2.14.5

### Patch Changes

- 0144dae: The selection box, the click target and a keyframe drag now follow the picture through a transition
  
  During a transition the clip arriving and the clip leaving ignore their own Animate In / Animate Out preset, because the transition is already doing that job. The selection box, the clip you can click on, the marquee and the point a keyframe drag starts from did not know that, so a clip with a slide or scale preset on that side was outlined — and picked up — where it used to be rather than where it is, and a drag made there moved the clip by the difference. All four now read the clip exactly as the preview draws it.

## 2.14.4

### Patch Changes

- 3fc5bb5: A failed WebM or GIF export releases the media it had loaded, a corrupt image no longer aborts an export, and a video that never becomes ready no longer leaves a frame poll running
  
  A WebM or GIF export that fails while setting up its encoder now releases the media it had
  loaded instead of leaking it; a corrupt image in the project no longer aborts the export; and a
  video that never becomes ready no longer leaves a frame poll running.
  
  Nothing about a successful export changes. These are three things that only showed up when
  something went wrong: an export that fell over between loading your media and encoding the first
  frame left every video and image it had opened behind, and your browser only got that memory
  back when you reloaded the page — so a few failed exports in a row could leave a long editing
  session noticeably heavier. One image file the browser cannot decode used to stop a whole export
  rather than being skipped the way an unreadable video already was. And a clip whose picture
  never arrives left a check running on every animation frame, for as long as the tab stayed open.

## 2.14.3

### Patch Changes

- 2265909: Removing a file from the media library can no longer be undone into a file with no bytes
  
  The media library's per-item Remove button deleted a file's bytes from storage and then made an undoable edit, so pressing undo afterwards could put a tile back in your library that had nothing behind it — it couldn't be played, placed on the timeline, or exported. Remove now deletes that way for good, the same as Clear Unused and Clear All already do, and undo no longer restores it. The confirm prompt also says how many clips go with it, instead of always warning about "any clips" whether or not there are any.

## 2.14.2

### Patch Changes

- 0779e60: The media library no longer asks storage to rebuild a thumbnail for an audio source — a
  microphone-only take, or one of a take's microphone/system-audio companions — which never had a
  picture to begin with. Every audio clip's "image" tile was quietly costing an IndexedDB read on
  every editor load for a lookup that could only ever come back empty; nothing else about how
  audio clips look or behave changes.

## 2.14.1

### Patch Changes

- 2cae295: Clicking the preview no longer selects a fully transparent clip that is covering the one you can see; a selected keyframed clip now shows its selection box where it actually is.

## 2.14.0

### Minor Changes

- c89cf40: Export a GIF: 10/15/20 fps, 720p/480p/360p, a live size estimate, and the section you have in/out points on
  
  GIF is now a third choice under Export → Advanced options, beside WebM and MP4. Pick a frame rate
  (10, 15 or 20 — a GIF's size goes up roughly in step with its frame count) and a size (720p, 480p
  or 360p, all following your project's own shape), and if you have in and out points set, "Export
  Section" makes a GIF of just that part, exactly as it does for a video.
  
  You get a size estimate before you start and a real one, counted from the bytes actually written,
  while it runs — which is the number you want when you are deciding whether a clip is short enough
  to paste into a chat. Past thirty seconds there is a note suggesting WebM instead; it is only a
  note, and nothing stops you.
  
  The Quality setting disappears while GIF is selected, because it is a video and audio bitrate
  setting and a GIF has neither — it would have offered you a "faster export" / "slower export"
  choice that changed nothing. Whatever you had it on comes back when you switch to WebM or MP4.
  
  A GIF has no sound, and it needs the tab to stay visible while it encodes. But it needs nothing
  else: GIF export does not use WebCodecs at all, so it is the one format that works in a browser
  where WebM and MP4 cannot be exported — and in that browser the dialog now says so instead of
  telling you there is nothing you can do.

## 2.13.0

### Minor Changes

- 4f085e5: Crop a clip from the inspector: four insets and aspect presets
  
  A video or image clip can now show just part of its source. The new Crop section in the clip inspector gives you a percentage off each edge — drag the slider or type the number — plus one-click 1:1, 16:9, 9:16 and 4:3 presets and a Reset. Cropping shrinks the picture in place rather than stretching what is left over the old frame, so the clip stays where you put it and keeps its proportions. The preview, both export formats and server-side renders all honour the crop, and so do the selection box and the handles round the clip, so what you grab is what you see. A crop travels with the clip through a split, a duplicate, a copy and paste, an undo and a saved project file. On-canvas crop handles are still to come.

## 2.12.54

### Patch Changes

- 42ae27f: Waveforms keep their detail when you zoom in. Before this, a clip's waveform was always
  resampled to the same capped array regardless of zoom — so a 60-second clip showed the exact
  same 2,000 distinct peaks whether you were zoomed all the way out or all the way in, with the
  zoomed-in view just stretching those same peaks across a wider box (and, past a point, visibly
  smearing a fixed-size bitmap over a much larger canvas). Now the waveform resamples whatever
  slice of the clip is actually scrolled into view, so zooming in and scrolling reveal real
  additional detail instead of a wider version of the same blur. Scrolling a zoomed-in clip is
  also lighter on low-spec machines than the first version of this fix: the visible window is
  quantised to a 64px grid so a one-pixel scroll costs nothing, the amount of detail requested
  never exceeds what the clip's own audio data actually contains, the scroll handler itself
  updates at most once per animation frame, and resampled buffers are reused rather than
  reallocated as you scroll.

## 2.12.53

### Patch Changes

- 11f2f5f: Exporting to WebM probes the codec first, fails with a message instead of silently, and a browser without WebCodecs is told so up front.
  
  The WebM exporter used to hard-code a VP9 configuration with no
  `isConfigSupported()` check at all and never read its own encoder's `error:`
  callback, so a browser that could not actually encode VP9 — or hit a
  mid-export encoder failure — passed every up-front check and then failed
  opaquely partway through, or produced nothing. It now probes VP9, falls back
  to VP8 (every Matroska-capable browser still has it), probes Opus
  independently (dropping audio rather than refusing the export when it is
  missing), and surfaces any failure as the same kind of diagnosed error MP4
  exports already show, with a one-click alternative when the other format is
  available. The export dialog's own WebM support check is a real probe now
  too, not a stand-in for "does this browser have WebCodecs at all" — so a
  browser that cannot export anything is told so up front, in the dialog's main
  body, instead of offering a "Download WebM" button that was never going to
  work; a browser that can manage only one format keeps that one enabled and
  says why the other is not offered, including from the Advanced panel's own
  download button.

## 2.12.52

### Patch Changes

- d338d6c: The offline ESCAPEARTIST is one file again, and an MP4 export whose decode worker cannot start falls back to the in-page decoder instead of hanging.
  
  The standalone build used to ship an `index.html` plus a second worker file that the GitHub Release never attached, so a downloaded build had no decode worker at all and its MP4 exports parked at "Loading media files…" forever with no error and no way to cancel. The standalone build now inlines its worker the same way the headless render bundle already did. Separately, the exporter now notices a decode worker that fails to start — for any reason, not just a missing file — and falls back to decoding with a plain `<video>` element instead of hanging; the export dialog lets you know when that happens, since a `<video>`-decoded export can no longer keep encoding in a background tab the way a WebCodecs one does.

## 2.12.51

### Patch Changes

- 5964576: The media library respects reduced-motion and its smallest text grows from 8px to 11px.
  The upload progress bar's pulsing animation now turns off entirely for anyone who has
  asked their OS for reduced motion, a finished upload's row fades out of the list instead
  of popping away without warning, and the upload status text is now announced to screen
  readers. The library's six ad-hoc font sizes (as small as 8px) are replaced by a small,
  consistent scale: the media-type badge and the per-file metadata read at 11px, the
  storage row at 11px, the small buttons at 12px, and the filename stays the scale's
  largest size at 13px.

## 2.12.50

### Patch Changes

- 78c862e: Clicking an animated clip in the preview selects it instead of the clip beneath it.
  A clip carrying custom keyframes used to be invisible to the pointer while the
  keyframe panel was closed: a click on it fell through to whatever clip was on the
  track below, or, with nothing behind it, started a marquee whose release cleared
  the selection. It is now picked the same way a clip on a locked track is — selected
  and inspectable, with the cursor reading "not-allowed" — so it can no longer be
  dragged, resized or rotated from the canvas outside the keyframe panel, but it is
  never skipped over either.

## 2.12.49

### Patch Changes

- 89483ac: Undo can no longer bring back a source after Clear Unused or Clear All removes it from the
  media library. Both buttons delete the file's bytes from storage, and until now an undo
  right afterwards would still hand the tile back — it showed up again in the library, but
  its video was gone, so it could not be played, placed on the timeline or exported. Clearing
  storage is now treated as permanent rather than as an editable step: it records no undo
  entry, and any undo/redo step already on the stack that would have restored one of those
  sources (or a clip built from it) is cleaned up too, so there is no way to wind back into a
  broken tile. Removing a single file from the media library's own "Remove" button is
  unaffected and stays undoable, as before. Clear All's confirmation now also mentions that it
  can remove a clip still using the file, since clearing storage can take more than the file
  itself with it.

## 2.12.48

### Patch Changes

- c71e7a6: Opening a saved project no longer resurrects a take you deleted in ESCAPECRAFT (ESCSUITE-151)
  
  Loading a `.veditor` project file wrote every source it carried back into the shared database exactly as saved, including the fields that mark a file as an ESCAPECRAFT recording. If you had deleted a take in ESCAPECRAFT after saving a project that used it, reopening that project in ESCAPEARTIST put the take straight back into ESCAPECRAFT's recordings list — bytes the project still needed, resurrected under an identity ESCAPECRAFT no longer recognised as live. A load now only ever takes that identity from what is already in the shared database — clearing it outright for a source that genuinely isn't there — while everything else about a source, present or not, is still restored from the file being reopened exactly as before.

## 2.12.47

### Patch Changes

- 443d90c: Importing media now reports a "Video Imported" analytics event (hosted build
  only) with its type — video, image or audio. The event was already declared
  and unit tested, but nothing in the uploader ever called it, so every import
  was invisible in the dashboard. The unrelated "Overlay Added" event, also
  declared and tested but never called from anywhere that adds an overlay, was
  deleted along with its test rather than wired — a covered-but-uncalled event
  is worse than no event, and adding an overlay wasn't judged a critical enough
  path to instrument.

## 2.12.46

### Patch Changes

- 99b3f64: A project with a broken resolution — 0x0, a string, negative numbers, or anything past
  8K — is now refused when it loads instead of reaching the video encoder and failing deep
  inside an export. This closes a gap where a misbehaving host embedding ARTIST could hand it
  `LOAD_PROJECT` with a `resolution: { width: 0, height: 0 }` payload and have it silently
  accepted; it now comes back with a clear "resolution" error instead. Normal odd dimensions
  (1921x1081, say) and a project with no resolution field at all still work exactly as before.
  Both the MP4 and WebM exporters also gained a defensive check of their own, so a bad
  resolution can never reach the encoder even from a caller that builds its export options by
  hand.

## 2.12.45

### Patch Changes

- c9fe54e: A transition no longer fights the clip's own fade-in or fade-out. A clip with
  its own Animate In preset, arriving under a transition, used to be faded (or
  scaled, or blurred) twice — so it stayed invisible until the transition was over
  and then snapped in; the clip leaving vanished early for the mirror reason. The
  transition now owns the entrance of the clip arriving and the exit of the clip
  leaving, in the preview and in both export formats. Keyframes you placed
  yourself still play, and a preset outside a transition is untouched.

## 2.12.43

### Patch Changes

- 73c2b0a: Clear All in the media library removes only the library's own files; it no longer deletes ESCAPECRAFT's recordings.

## 2.12.41

### Patch Changes

- 56dc61a: A video URL the deployment cannot fetch now says why

## 2.12.40

### Patch Changes

- 9cd1651: A transition's incoming clip now animates against the same clip time as the frame it is drawn onto, instead of a negative one.
  
  ESCSUITE-133: when a transition's incoming clip starts at or after the outgoing clip's end — the ordinary case for two clips placed back to back on one track — its animated opacity, transform and blur were evaluated at a negative clip time for the whole transition, while the frame drawn underneath them was already clamped to the clip's own first frame. The two renderers (and the preview, which shares them) now clamp the animated state to the same clip time as the frame, so both halves of the draw agree on which instant of the incoming clip they are showing.

## 2.12.39

### Patch Changes

- cb8ad35: A hidden track no longer sneaks its audio into an export, and looping playback no longer parks a clip at the wrong source position.
  
  ESCSUITE-127: hiding a track with the eye icon already made the preview silent for it, but the export's audio mixer only checked whether a track was muted or deleted — a hidden track's audio was still mixed into the exported file. The mixer now skips a hidden track's clips the same way it already skips a deleted or muted one, so what you hear in the editor is what ends up in the export.
  
  ESCSUITE-129: when looping playback reached the loop point, every video and audio element was seeked straight to that timeline time — correct only by coincidence for a clip that starts untrimmed at timeline position 0. For a trimmed clip, or one that starts later on the timeline, this parked the element at the wrong spot in its source (or past the end of a shorter source, which the browser clamps to its last frame) for one frame before the playback loop's own repair logic corrected it. The loop-back now only pauses each element and lets that repair logic do the seeking on the next frame, so a loop never touches the wrong position at all.

## 2.12.38

### Patch Changes

- a5ca222: An overlay (text or shape) placed on a track below a video clip is now hidden behind that clip in an MP4 or WebM export, exactly as it already was in the preview — and a blur shape now only blurs the media on tracks below it in an export too, instead of blurring everything.
  
  Both exporters drew every media clip first, then drew every overlay clip afterwards, unconditionally on top — regardless of which track the overlay was actually on. The preview has always drawn media and overlays interleaved, in track order, so a lower-track overlay is covered by a higher-track video on screen. That mismatch meant an overlay could look invisible while editing and then show up, on top of everything, in the exported file — reachable with no deliberate effort, since a new text or shape overlay is placed on the first empty track, which is often one below existing video. It also meant a blur shape drawn one track below a video blurred that video in an export, when the preview never would have. Both exporters now composite media and overlays in one pass, in the same track order the preview uses, so what you see while editing is what you get in the file. The headless render service shares these same exporters, so it is fixed too.

## 2.12.37

### Patch Changes

- 2a027a9: A rotated left- or right-aligned text overlay's selection box, resize handles and click target now stay on the text (ESCSUITE-128)
  
  The renderer rotates a text overlay about its anchor — the point the text is actually drawn from — but left- and right-aligned text is anchored at its edge, not its centre, so the preview's selection box, handles, hit test and marquee (which all shift that box by half the text's width to account for the alignment) were rotating around the box's own centre instead of the same anchor the picture rotates around. The two drifted further apart as the overlay rotated, a full half-width off at 90 degrees, so the blue selection box and its handles floated beside the glyphs and clicking the text no longer selected it. The alignment offset is now rotated along with the box, so the chrome sits on the text at every rotation. Centre-aligned text, whose anchor and centre already coincide, is unaffected.

## 2.12.35

### Patch Changes

- 3f4c5e0: An Animate In/Out preset on a short clip now stores a duration the clip can hold (ESCSUITE-125), and the keyframe panel's playhead follows the timeline again after a scrub (ESCSUITE-126)
  
  Choosing an Animate In or Out preset on a clip shorter than 1s used to store the preset's carried-over or default 0.5s duration with no bound, even though the panel's own slider caps a preset's duration at half the clip's length. An Animate Out preset longer than the clip then made the clip open already mid-animation — a fade-out on a 0.4s clip opened at 96% opacity instead of 100%, and a slide-left-out on a 0.2s clip opened 30% off-centre — exactly the picture ESCSUITE-110 had already fixed for a trim, but still reachable by picking a preset directly. The four handlers that write a preset's type or easing now clamp the duration the same way a trim does, and the keyframe generator clamps it too as a second line of defence for an older project file.
  
  The keyframe panel's playhead used to freeze at whatever offset its own scrubber was last dragged to: after one scrub, moving the main timeline (playback, a seek, undo) no longer moved the panel's playhead line, its scrubber, or its readout, and pressing Enter to add a keyframe added it at the stale offset instead of where the timeline actually was. The panel's local "preview time" is gone — the timeline's own current time was always available and is now the only thing the playhead reads.

## 2.12.33

### Patch Changes

- 08957ab: An MP4 export with a transition no longer leaks a decoded video frame per frame, and a WebM export that hits an encoder error no longer leaks the frame it was encoding.
  
  The MP4 exporter tracked decoded frames pending cleanup in a map keyed by the source and the timestamp it was fetched at. That key was not always unique: the outgoing clip of a transition is fetched once as an ordinary clip on the timeline and again as the transition's own outgoing side, at the exact same source time, and each of those fetches is a genuinely separate decoded frame. The second fetch silently pushed the first out of the map, so it was never closed — every frame of a transition left one full decoded frame for the browser to eventually garbage-collect, which is exactly the "VideoFrame was garbage collected without being closed" warning some exports were producing. Frames pending cleanup are now kept in a set instead, so every one of them gets closed.
  
  Separately, the WebM exporter's own encode step had no error handling around it: if the encoder threw partway through an export (a codec error, or running out of memory), the frame it had just been asked to encode was left unclosed on the way out, because the failure path never reached the line that closes it. That call is now wrapped so the frame is always closed, matching how the MP4 exporter already handles the same situation.

## 2.12.32

### Patch Changes

- cf2cbf3: The uploader's "remove from the list" timers are called off when it goes away
  
  A finished upload stays in the uploader's progress list for two seconds and is then dropped by a timer. That timer was never cancelled, so closing the media panel — or, in the test suite, finishing a test — inside those two seconds left it armed against a component that no longer existed. In the app that was a state update on a gone component; in CI it surfaced as an unhandled error that failed a run with every test green. The timers are now tracked and cleared on unmount.

## 2.12.30

### Patch Changes

- 0e6de0f: A source restored by undo gets its thumbnail back, and the handoff's tiles no longer go blank in development builds.
  
  Freeing a source's thumbnail when it leaves the media library left two loose ends. A source that came *back* — undo across the reset a project load does, or a restore that found nothing stored — showed an empty tile until it was next genuinely reloaded, even though its picture was still in storage all along: the library now reads it again and puts it back, without adding anything to undo. And the ESCAPECRAFT handoff kept its own list of the thumbnails it had made and freed them when the editor's startup work finished, which in a development build — where React deliberately mounts everything twice — freed the very handles the second pass was relying on, so every tile of a handed-over take went blank. The media library owns those pictures now, from the moment the take arrives in it, and nothing else frees them behind its back.

## 2.12.28

### Patch Changes

- c1d4e73: Deleting a clip that is already gone no longer records a phantom undo step, and loading a project no longer leaves a ghost clip "selected".
  
  `removeClipFromTimeline` used to filter the clip list, bump the project's modified time and push an undo entry even for a clip id that named nothing — a stray Delete keypress after the clip was already gone some other way could quietly pile up undo entries that did nothing, and one more Ctrl+Z was needed to undo the edit that actually happened. It now recognises "nothing to remove" the same way ripple-delete already did and does nothing at all in that case; the Delete key stays silent rather than toasting "Clip deleted" for an edit that never happened. Separately, loading a project, receiving one from a host, or restoring an autosaved session could leave the previous project's selection pointing at a clip id the new project doesn't have — the selection is now reconciled against the incoming project the same way every other way a clip can disappear already is.

## 2.12.26

### Patch Changes

- 4241656: A source video's thumbnail no longer leaks its object URL when it leaves the media library.
  
  Removing a source, starting a new project, loading a `.veditor`, restoring an autosaved session, and the media library's Clear All / Clear Unused all used to drop a `SourceVideo`'s `thumbnailUrl` on the floor without ever calling `URL.revokeObjectURL` on it — every import, project load and restore minted one more handle that lived for the rest of the tab's life. Each of those paths now frees the handle the moment the source it belongs to leaves the library, through one function, `revokeSourceThumbnails`, that lives beside the mint side (`resolveThumbnailUrl`) in storage: removing a source or starting a new project frees it directly; loading a `.veditor` frees the outgoing library through the same reset that empties it for the new project, and frees a refused file's own incoming thumbnails since nothing will ever show them; and restoring a session frees only the handle of a source it actually replaces — a source ESCAPECRAFT already handed the editor before the restore question was even answered keeps its live thumbnail throughout. Undo and redo still never revoke on their own — a source coming back via redo still needs a working URL — but undoing back past a removal, a reset or a replace no longer hands a source a thumbnail URL that was already revoked out from under it: it comes back with no thumbnail instead, the same as a source that never had one, and picks up a live thumbnail again the next time it is genuinely reloaded.

## 2.12.25

### Patch Changes

- d058ed3: Trimming a clip on the timeline no longer leaves keyframes past its new end, and no longer lets a fade-out preset start before the clip does
  
  Shortening a clip from either handle used to touch nothing about its animation: a keyframe past the new end sat there as dead weight (still listed in the keyframe panel, never played), and a preset longer than the trimmed clip could make the out-preset compute a negative start time — the clip opened already part-faded, and the keyframe panel plotted that keyframe off the left edge. A trim now rebases the clip's animation onto its new, shorter duration with the same arithmetic the Split tool already uses to divide a clip in two: a keyframe past the new end is dropped and replaced with one synthesised at the cut holding the value the animation already had there, a keyframe removed from the front is shifted back so the clip's own timeline still starts at 0, and each of the in/out presets' own duration is capped to whatever the inspector's sliders would allow for the clip's new length (a preset that isn't active is left alone). Lengthening a clip back out is unaffected — nothing about its animation changes.
  
  A same-day fix: dragging a trim handle in past a keyframe and then back out to where it started now restores that keyframe exactly, however many times the pointer changed direction along the way. The rebase always measures from what the clip's animation looked like when the drag began, not from whatever the previous frame of the same drag had already cropped it to — so an overshoot-and-return can no longer lose a keyframe or a preset's authored duration for good.

## 2.12.23

### Patch Changes

- f8e9846: The export dialog's Resolution presets now show their actual output size, and the unreachable 'original' resolution is gone
  
  Every option in the export dialog's Resolution dropdown — "Project", "1080p", "720p" and "480p" — now prints its real output dimensions right in the label, e.g. "1080p — 1920×1080". Since a preset's width already followed the project's own aspect ratio, a bare "1080p" on a portrait project was misleading: it actually exported 608×1080, narrower than a full 1080p frame, with nothing in the dropdown to say so. Separately, the 'original' resolution option — never offered anywhere in the app, reachable only by hand-writing a headless render job spec — has been removed. It was the one setting that ignored the project's shape entirely and sized the export to the bottom clip's own source dimensions instead, which is exactly the surprising, inconsistent behaviour the rest of this change is about avoiding. A headless job spec that asks for `resolution: "original"` now fails with a clear validation error instead of silently doing something different from every other resolution — a breaking change for any kit consumer who was passing that value, hence the minor bump on `@escapesuite/headless-artist`.

## 2.12.22

### Patch Changes

- 2c5cfdc: Exports no longer spin up a Web Worker that never actually did anything, and a clip's volume keyframes are now guaranteed to reach the exported audio.
  
  Every export mixed its audio on the main thread already — the Worker fast path (`extractAndMixAudioWithWorker`) probed for `OfflineAudioContext` support *inside* the worker before using it, and real browsers never expose that API to a worker, so the probe always failed and every export fell back to the main-thread mixer. That worker path is now deleted, along with the probe. It also mixed differently from the mixer that actually ran: it multiplied by the track's volume alone, so a keyframed volume fade would have been dropped had it ever run for real. Separately, a clip whose track had been deleted was previously mixed into the export at full volume instead of being left out — it is now skipped, the same as a muted track.

## 2.12.21

### Patch Changes

- 3466147: Saving and reopening a `.veditor` project no longer drops audio waveforms or a recorded take's identity, and no longer risks an infinitely long clip
  
  A saved project used to carry only a video's bytes and its bare `id`/`name`/`mimeType` — everything else (`waveformData`, `hasAudio`, `takeId`, `role`, `startOffset`, `overlayPlacement`, `hasWebcam`, the real frame rate) was rebuilt from the blob on reopen, which cannot recover any of it: reopening a saved project always drew every audio clip as a bare rectangle, forever, because nothing recomputes a waveform, and always hard-coded `frameRate: 30`. Worse, that rebuild read a video or audio element's raw `duration` with no fallback, so a saved ESCAPECRAFT take whose WebM has no Duration element (the same headerless recording the earlier duration-probe work fixed for import and for the CRAFT-to-ARTIST handoff) came back `Infinity` seconds long after every save/reopen round trip. A saved project file now also writes each video's own metadata alongside its bytes, and reopening it trusts that metadata in preference to re-deriving it from the blob, recovering only a `duration`/`width`/`height` that turns out not to be a usable number from the blob instead (review round 1: a hand-edited file's numbers aren't guaranteed by the type checker); a project file saved before this change, or by an older build, still loads exactly as it always has, now routed through the same duration probe every other importer uses so it can no longer come back infinite either. Waveform peaks are already plain `{min, max}` numbers rather than a typed array, so they need no conversion to serialize — they do add real weight to the file, though: a 60-second clip's peaks measure roughly 300KB of JSON at the extractor's default sampling rate. One more consequence worth knowing: ESCAPEARTIST's headless render kit (`services/headless-artist`) also calls the same blob-probe fallback for a source it wasn't given full metadata for, so a headerless recording that used to render instantly with a silently wrong `Infinity` duration can now take up to 5 seconds and fail outright instead — which is the correct outcome, but a behaviour change for that one caller.

## 2.12.20

### Patch Changes

- ea0ca99: Undo/redo, Delete, Mute and Unmute no longer push undo entries for edits that never happened
  
  Paste, then Ctrl+Z, then Delete used to leave the redo stack broken: undoing the paste removed the new clip from the timeline but left it "selected," so pressing Delete found nothing to remove, deleted nothing — and still recorded an undo step, which wiped out the redo you'd just earned and made the next Ctrl+Z look like it did nothing. Any action that could remove a clip from the timeline (a track or a source video being deleted, a split, an undo or a redo) now clears that clip out of the selection at the same time, so a later action can't be fooled into "editing" a clip that's already gone. Delete, keyframe removal, and Mute/Unmute on a selection that would change nothing now simply do nothing — no undo entry, no notification — instead of cluttering your undo history with edits that never actually happened.

## 2.12.19

### Patch Changes

- d948308: Opening a malformed project file no longer empties the editor before reporting the failure
  
  Opening (or dropping) a `.veditor` file whose timeline was missing its tracks or clips used to
  clear the current project first and only then discover the file could not be read — the
  "Failed to load project" notice appeared over a blank, if undo-able, editor. A bad file is now
  checked before anything is reset, so a failure leaves the project exactly as it was and names
  what was wrong with the file. The same check now guards a host's `LOAD_PROJECT` message: a
  present but malformed payload gets an `ERROR` reply instead of throwing partway through and
  leaving the project in whatever state the migration got to.

## 2.12.18

### Patch Changes

- 5b7b6de: Removed the preview's frame cache and its Clear Cache button, and the export scheduler — both were dead code that nothing in the app ever exercised
  
  The frame cache was built to make scrubbing instant by replaying previously-rendered frames, but nothing in ESCAPEARTIST ever populated it, so it always missed and the media library's "Clear Cache" button never actually appeared (it only showed once frames were cached). The export scheduler was built to chunk export work in the background, but no exporter ever called it. Deleting both is invisible except for that Clear Cache button, which is now gone because it never had anything to clear.

## 2.12.16

### Patch Changes

- cfdf2da: Restoring a saved session no longer leaves every media thumbnail broken
  
  `buildSessionSnapshot` used to write each source video's `thumbnailUrl` verbatim into the autosaved session — but that field is only ever an `URL.createObjectURL` handle, and those handles die the moment the page unloads. Reload the editor and pick "Restore", and every media-library card and every timeline clip thumbnail showed a broken image, permanently, because the very next autosave wrote the same dead handle straight back. The autosave no longer persists `thumbnailUrl` at all, and restoring now rebuilds each source's thumbnail from its actual stored picture — the same picture a freshly opened `.veditor` project file gets its thumbnails from — with a source that has no stored thumbnail simply restoring with none, instead of a broken one. An older saved session that still has the stale `blob:` string in it restores fine; the field is just ignored.

## 2.12.14

### Patch Changes

- 1fac2f7: Paste now lands where the playhead actually is, even at 0 — and it can no longer put a clip on a track that isn't there anymore
  
  Pasting used to skip the playhead whenever it sat at exactly 0 s, so pressing Home and then Ctrl+V pasted a clip copied from 3 s back at 3.5 s instead of 0 s. Paste now always lands at the playhead. Separately, if the track a copied clip came from had since been deleted, paste could add a clip that belonged to no row on the timeline — invisible, unselectable, but still counted in the project's length and its export. Deleting a track or removing a source video now clears any copied clips that pointed at it, and as a last resort paste itself refuses the whole operation (with a "Nothing to paste here" notice) rather than create an orphaned clip.

## 2.12.12

### Patch Changes

- fd6fa13: Cancelling an export and starting another right away no longer leaves the new export uncancellable
  
  Cancel, ×, and Escape all stop working on a second export started right after cancelling a
  first one: the cancelled export's promise usually rejects a little later, at its next internal
  wait, and that late rejection's cleanup was unconditionally clearing the shared abort-controller
  reference — discarding the new export's controller along with it. From then on Cancel closed the
  dialog without actually aborting anything, and the export the user thought they'd stopped kept
  encoding to completion, still triggering the browser download and notifying an embedding host.
  The dialog now checks, at every point it writes progress or error state, downloads the finished
  file, notifies an embedding host, or clears its own abort controller, whether a newer export has
  started since — so a cancelled or otherwise stale export can no longer touch the one the user is
  actually looking at, and can no longer trigger its own download or host notification after the
  fact either.

## 2.12.9

### Patch Changes

- 80df24e: Export → Advanced → Resolution now rescales the project instead of letterboxing or cropping it
  
  Every setting but the default was wrong. A 1080p export of a 720p project drew the picture at its original size in the middle of a 1920x1080 frame, pillarboxed and letterboxed in black; a 480p one drew it at full size into an 854x480 frame, cropping everything outside the middle. Only "Project" came out right, which is why it went unnoticed. The frame is now scaled onto the output the same way the editor's preview scales it onto the canvas — one shared mechanism rather than one pipeline remembering what another does — so a preset export is the whole picture at the size you asked for. A preset's shape follows the project too: 720p of a 16:9 project is 1280x720, where before it took its aspect ratio from whichever clip happened to be on the bottom track and could come out 960x720. The one case that still puts black bars on a frame is an "Original" export whose source really is a different shape from the project, where the picture is centred inside the output rather than stretched. Blur radii scale with the output as well, so a blur looks the same in the file as it does in the preview. The headless render kit shares the exporters and gets all of it, manifest included.

## 2.12.8

### Patch Changes

- a63d1da: Splitting a clip now rebases its keyframes and animation presets instead of copying the whole animation onto both halves
  
  Split (the razor tool, Ctrl+B, or the inspector's Split) used to hand both halves the parent clip's whole `animation` object: a fade-in near the start of the original clip replayed from the second half's own start too, and a fade-out was regenerated against each half's own (shorter) duration, so one fade became two. Each property's custom keyframes are now clipped and shifted at the cut, with a synthesised keyframe at the new boundary holding the interpolated value so neither half's picture jumps; the in-preset stays with the first half and the out-preset with the second, with the half that loses a preset cleared to "none" rather than carrying a dangling one. Each half of a split clip is now also a full deep copy of the original (`animation`, `transform`, `effects`, `transition`, mask and stroke included), so editing one half can no longer silently change the other.

## 2.12.6

### Patch Changes

- d29d875: The toolbar's Delete button greys out for a selection that touches a locked track
  
  It used to look live and do nothing, because the store refuses to delete a clip on a locked track. It is now disabled and says "Track is locked" until the track is unlocked; Mute and Unmute still work on such a selection, since a track's mute is not what the lock freezes.

## 2.12.5

### Patch Changes

- d7ec60e: The preview's selection handles are the same size on screen whatever the project's resolution. The bounding box, its eight resize handles, the rotation grip and the zones that hit-test them were all sized in project pixels, so they shrank as the project grew relative to the box the preview is shown in — a 4K project in a 700px preview drew handles about a pixel and a half wide, which is a grab target of roughly one pixel. Each of them now scales with the project pixels per CSS pixel of that box, so it is the same 8px under the pointer at 4K as it is at 720p, and the preview measures no layout it was not already measuring to do it.

## 2.12.4

### Patch Changes

- cc84eb6: Every control in the clip inspector now has a name a screen reader can read. The panel's sliders, dropdowns, colour swatches, the font-size field and the text area were laid out beside a label that was never wired to them, so a screen reader announced most of the inspector as "slider, 50%"; each one is now named by the word next to it — or, where there is no visible word, by what a sighted user would call it — and the delete button, the aspect-ratio padlock and the no-fill toggle are named by something better than an icon's tooltip.

## 2.12.3

### Patch Changes

- 0a41da5: The keyframe panel and the preview honour a locked track. The keyframe panel now says "Track locked — unlock it in the timeline to edit keyframes", refuses a keyframe drag, a double-click add, a right-click delete and the easing menu, and tells a keyboard user "Track is locked" instead of silently doing nothing — while still letting them read the curve, walk it and select a keyframe. On the preview canvas a clip on a locked track can still be clicked to select it, but it can no longer be dragged, resized or rotated, and the cursor shows `not-allowed` before the press rather than leaving the clip sitting still for no visible reason.

## 2.12.2

### Patch Changes

- 4ab81db: Undo stays one step per gesture even when a write inside the gesture is refused. Every edit the store refuses now says so, so the inspector's sliders, the preview's handles, a trim and a clip drag never treat a refused write as the one that opened their undo entry, and a keyframe nudge on a locked track no longer announces a move that did not happen.

## 2.12.0

### Minor Changes

- 2601ccd: A locked track is locked for everything
  
  Locking a track used to stop clips being dragged, trimmed or cut on it and nothing else: Delete removed them, paste put clones back on the track, the inspector edited them, split and duplicate worked, the keyframe panel wrote keyframes, a new clip could land on an empty locked track, and the track itself could be deleted. Every one of those now refuses — all of it or none of it for a selection — so a locked track holds exactly what it had when it was locked. Removing media a locked track's clip uses is refused too — both the per-item Remove and "Clear All" in the media library, which say why they are disabled. The inspector greys out for a clip on a locked track and says why, while still letting you open its sections, jump to the clip and open the keyframe editor to read it; the track's own delete button is disabled; and double-clicking a locked track's text no longer opens an editor that would throw the typing away. The track's name, mute, volume, visibility and order are still yours to change. A keyboard shortcut that would have edited a locked track says "Track is locked" instead of pretending it did.

## 2.11.11

### Patch Changes

- dce5dc4: A clip cannot be dropped onto a locked track
  
  Locking a track stopped clips on it from being dragged, but not clips from
  being dragged *onto* it: a single clip could be dropped on a locked row, and a
  multi-selection that included a clip on a locked row could carry it off. Both
  drops are now refused — the clips spring back, like any other refused drop —
  so a locked track takes no clip it did not already have.

## 2.11.10

### Patch Changes

- 7e1840c: Dragging several selected clips to another track moves all of them, or none
  
  A multi-selection dragged onto a different track left most of itself behind.
  Dropped on a new row at the same time, only the clip the pointer was holding
  moved and the rest of the selection stayed where it was — the group silently
  split. Dragged diagonally, to a new row *and* a new time, every clip moved in
  time and none of them changed row at all. The whole selection now travels
  together, in time, across rows, or both, and it is still a single undo step.
  
  A drop the selection cannot take is now refused whole rather than half-made: if
  any clip in the group would land past the top or the bottom of the track stack,
  or on top of a clip that is not moving with it, nothing moves and the group
  springs back to where it was picked up. That is the veto a single dragged clip
  already had, and like that one it is silent. A selection sliding along ground
  one of its own members is vacating is not a collision and is allowed, as before.

## 2.11.7

### Patch Changes

- affcb7d: Moving a clip to another track is one undo step
  
  Dragging a clip onto a different track *and* to a different time recorded two
  undo steps instead of one, so the first Ctrl+Z left the clip on its new row at
  its old time — a position it had never been in — and a second was needed to get
  back to where the drag started. One Ctrl+Z now undoes the whole drag, row and
  time together.
  
  The clip drag's commit still writes the track and the position separately; the
  second write passes the store's trailing `skipHistory` flag, which
  `setClipTimelinePosition` grew for it in the same shape `updateClip`,
  `updateClipEffects` and `shiftClipsAfter` already carry. A drop that only moved
  the clip in time, one that only changed its row, and a bulk move of a
  multi-selection are each one undo step exactly as before.

## 2.11.6

### Patch Changes

- 57500e7: **An audio waveform on a timeline clip is no longer cut off at the bottom.** The waveform was
  being drawn a few pixels taller than the clip it sits in, and a clip hides anything that
  overflows it — so the bottom of the waveform was cropped away and what was left sat slightly
  low in the clip, its quiet middle line a touch below centre. On a standard track it was five
  pixels too tall. The waveform is now drawn at exactly the height of the clip, so the whole
  shape is visible and it is centred where it should be.
  
  Nothing about the waveform's colours, position or data changed, and a track dragged shorter
  than a clip's minimum height keeps a waveform that still fills the clip.

## 2.11.4

### Patch Changes

- c955081: Undo now steps back a whole gesture everywhere it should. Trimming a clip's edge on
  the timeline is one undo step instead of one per frame of the drag, so a single
  Ctrl+Z puts the clip's in and out points back where they were before you grabbed
  the handle — with the ripple tool included, where that same Ctrl+Z also puts the
  clips it pushed out of the way back, instead of needing a second one. The Animation and Transition Out duration sliders coalesce the same
  way, joining the position, scale, opacity, blur, mask and stroke sliders. And
  resetting an overlay's transform from the Transform section header is one step
  rather than two, so one Ctrl+Z restores both the transform and the overlay's own
  position instead of leaving it half-reset.
  
  Undo history is 50 entries deep, and a drag that filled it with intermediate
  values used to evict everything you had done before it — that no longer happens
  from any slider or from a trim.

## 2.11.2

### Patch Changes

- d2b1115: Dragging a slider in the clip inspector is now one undo step.
  
  Position, scale, opacity, blur, corner radius, stroke width and a shape overlay's size,
  rotation, blur, stroke and fill opacity each wrote to the undo stack on every step of the drag — a blur drag alone was around a hundred entries, which is twice the
  whole history stack — so one drag threw away everything you had done before it and Ctrl+Z
  stepped back half a pixel at a time. A drag now records a single entry, taken before the drag
  starts, so one undo puts the slider back where it was.

## 2.11.1

### Patch Changes

- 1a09367: **A masked clip now looks masked on the timeline.** A video or image clip shows a small picture
  of itself at its left edge, clipped to whatever shape you gave the clip — so a clip you made
  circular is a circle on the timeline, not a rectangle you have to remember is a circle. It
  follows the mask: change the shape or take it off and the clip on the timeline changes with it.
  A webcam clip handed over from ESCAPECRAFT arrives showing the circle it was recorded in.
  
  Two things it deliberately does not do. The clip's **border** is not drawn on the timeline
  picture — the picture is there to show the shape, and the border is in the frame. And the
  **selection box in the preview stays a rectangle**: a circular clip is still selected, moved and
  resized by the box around it, which is the handle you already know. The thumbnail in your media
  library is unchanged too, because that one belongs to the file rather than to one clip of it, and
  two clips of the same file can have different shapes.
  
  One other visible change came with it, on audio clips. Making room for the picture meant giving
  the clip's content box a position of its own, and that reversed a paint order that had been the
  wrong way round: a clip's name and duration now draw **over** its waveform instead of under it.
  Small, and arguably how it should always have looked, but it is a difference you can see.

## 2.11.0

### Minor Changes

- 9a4b7ca: **Any video or image clip can now be masked to a circle or a rounded rectangle, and given a
  border.** Select a clip and open the new **Mask & Stroke** section of the inspector: pick a
  shape, set how round the corners are, and set the border's width and colour. Both show up
  everywhere the clip does — in the preview, in an exported MP4 or WebM, and through a
  transition — because they are drawn by the one renderer all of those share.
  
  **A webcam clip handed over from ESCAPECRAFT now arrives with its circle and its white
  border.** Before this release, "Record webcam as a separate track" gave you the camera in the
  right corner at the right size but as a bare rectangle, so the clip on the timeline did not
  look like the recording you had just watched. It does now — and because the shape and the
  border are ordinary clip properties, you can change either one, or take them off.
  
  Two details worth knowing. The corner radius is a proportion of the clip rather than a number
  of pixels, so the corners stay as round as you set them whatever the project's resolution;
  the border's width is a proportion of the frame, so it scales with the frame rather than
  staying a fixed pixel count. And neither can be animated: a mask that changed shape halfway
  through a clip is not a thing this release does.
  
  The mask and the border are drawn on the clip's picture only. The selection box and the click
  target in the preview stay rectangular; the timeline shows no picture of a clip yet, masked or
  otherwise; and the thumbnail in your media library — which belongs to the source file rather
  than to any one clip of it — is unmasked.

## 2.10.5

### Patch Changes

- 2ffd080: Two fixes to the audio parts of an ESCAPECRAFT take (ESCSUITE-71).
  
  **An audio part handed over from ESCAPECRAFT now shows its waveform on the timeline.** The
  media library draws one for every file you import, audio and video alike, but a take arriving
  from ESCAPECRAFT's "Send to Editor" skipped that step — so its microphone and system-audio
  tracks sat on the timeline as bare rectangles, and the screen recording's own mixed audio had
  no waveform either. Nothing else ever filled them in: the waveform is computed once, when the
  media arrives, so a handed-over part simply never had one. Every part of a handed-over take now
  arrives with the same waveform the library's own import computes. A part ESCAPECRAFT
  recorded with no audio in it is left alone rather than decoded, a take recorded in a quiet
  room keeps the "has audio" flag ESCAPECRAFT saved for it, and a waveform that cannot be read
  costs that part its waveform and nothing else — the take is still imported and still placed.
  
  **Audio clips explicitly carry no picture transform.** An audio part has no picture, so the
  position, scale and rotation an imported clip gets are meaningless for one — it is never
  drawn. That was already what happened, but only as a side effect of an audio part being
  stored with no width or height: the same accident meant that, had the parts of a take ever
  been handed over in a different order, the webcam's corner would have been measured against a
  part with no picture and the camera would have landed in the wrong place on any recording
  smaller than the project. Both are now stated: an audio clip takes the documented default
  transform, and the rectangle the camera's corner is measured in is the take's picture.

## 2.10.2

### Patch Changes

- c6f3f52: Two fixes to the ESCAPECRAFT take handoff (ESCSUITE-69).
  
  **The webcam's corner inset on a recording narrower than 1280 px.**
  `overlayPlacementToTransform` read the compositor's 20 px inset as 20/1280 of the frame at
  every width, on the assumption that the preview canvas is always capped at 1280. It is
  capped only *above* 1280 and a narrower share is never scaled up, so a 640-wide screen
  share was previewed — and composited into a downloaded MP4 — with a flat 20 px, while
  ESCAPEARTIST imported the camera 10 px from the edge: half as far. `overlayMarginFor` now
  mirrors ESCAPECRAFT's `overlayPaddingFor` term for term. Takes recorded at 1280 or wider
  are unaffected, because at or above the cap the two readings agree.
  
  **A take is skipped if any of its parts is already in the media library.** The guard asked
  about the take's primary part alone, so deleting the primary from the library and re-sending
  the take from ESCAPECRAFT placed the webcam part on the timeline a second time (re-adding it
  to the library was already idempotent by id). The question is now asked about every part of
  the take, and asked before the first part is written — and asked a second time when the take
  is actually placed, against the timeline, because a take handed over while the "Resume
  Previous Session?" prompt is up reads the library before restoring has filled it.

## 2.8.0

### Minor Changes

- 6c1f64b: A recording sent from ESCAPECRAFT now lands **on the timeline**, not just in the media
  library — and a recording made with "Record webcam as a separate track" arrives as the two
  clips it really is, the screen and the camera, on two tracks.
  
  **This changes what a single-file handoff does too.** "Send to Editor" used to add the
  recording to the media library and leave the timeline empty for you to drag it onto; it now
  places it for you. The whole take is one undo step, so a single Ctrl+Z takes it back off the
  timeline and leaves the media in your library. A handoff into an editor that already holds
  work **appends at the end** of the timeline rather than landing on top of it.
  
  For a take recorded as separate tracks, the webcam clip arrives in the corner and at the size
  it was recorded in — and, unlike the composited recording, you can now move it, resize it,
  animate it or delete it. Its rounded/circular *shape* is not carried over yet; that is
  coming with the clip mask that will apply to every clip, not only this one.
  
  If the editor offers to resume a previous session while a recording is arriving, the
  recording waits: it joins your media library straight away, and goes on the timeline once you
  have answered — after the restored clips if you resume, at the start if you do not. Either
  way it is still the one undo step.
  
  If a part of a take is missing from storage — cleared, deleted by hand, or unreadable — the
  rest still arrives and the editor says how many parts were skipped instead of reporting a
  clean success. A part recorded by a newer ESCAPECRAFT than this editor knows about is added to
  your media library, where you can see and delete it, rather than placed somewhere arbitrary.
  
  Loading media from a URL (`?video=` and the host's `LOAD_VIDEO` message) is unchanged: those
  still add to the library and place nothing.

## 2.7.0

### Patch Changes

- Updated dependencies [7ce6894]
  - @escapesuite/shared@1.4.0

## 2.6.4

### Patch Changes

- fd97804: Fixed the resolution picker, the export dialog's dropdowns and the keyframe panel's easing
  select losing arrow-key presses to the playhead. With one of those dropdowns focused,
  ArrowLeft/ArrowRight now change the selected option as expected instead of stepping the
  transport backward or forward a frame.

## 2.6.3

### Patch Changes

- 609489f: Two dialog fixes in the editor.
  
  **The resolution-change confirm is a real modal (ESCSUITE-64).** `ResolutionPicker`'s
  "Change Resolution" overlay had no `role`, no accessible name, no focus trap, no Escape and
  no place in `App`'s `modalOpen` — Tab walked out behind it and Delete, Space and Ctrl+Z all
  still reached the editor. It now uses the same shared `useDialogBehaviour` the editor's other
  four modals use, titles itself with an `<h2>`, takes the `--accent-on-fill` contrast fix its
  primary button needed, cancels on Escape, and reports its open state up to `App` so the editor
  behind it takes no key while it is up.
  
  **One project-load dialog (ESCSUITE-63).** Dropping a `.veditor` on the media library opened a
  second, duplicate "Load Project" dialog that `modalOpen` knew nothing about, so Ctrl+O stacked
  `App`'s copy on top of it — two dialogs, two focus traps, duplicate ids. The uploader now hands
  the file to `useProjectActions`, which owns the one dialog: the drop path gains the loading
  overlay and the "Project loaded successfully" / "Failed to load project" notices the File-menu
  path always had, its save-and-load answer now reports the save — and a failed save — instead of
  swallowing it to the console, and it loses the blocking `alert()` it used to report an unreadable
  file with. That last one is the only change of the four that costs a user anything: the notice is
  one slot on a three-second timer, where an `alert` demanded acknowledgement.

## 2.6.2

### Patch Changes

- 98d1776: The editor's three untrapped overlays adopt the shared dialog hook.
  
  The shortcut sheet, the project-load safety dialog and the "Resume Previous Session?"
  prompt looked modal but trapped no focus: Tab walked straight out of each of them into
  the editor behind, and only the sheet answered Escape at all. All three now use
  `useDialogBehaviour` from `@escapesuite/shared/hooks`, the same way `ExportDialog` does —
  `role="dialog"`, `aria-modal`, `aria-labelledby` its own heading, initial focus inside,
  a Tab/Shift+Tab cycle that cannot leave, and focus restored to the opener on close.
  
  Escape's meaning is decided per overlay, not inherited: the sheet closes (as it always
  did, now through the hook rather than a second `window` listener, so there is one Escape
  path); the project-load dialog cancels, the only one of its three answers that leaves the
  timeline alone; and the session prompt **swallows** Escape — declining calls
  `clearSessionState()`, so a dismissal key must not reach it. The prompt stays up with
  focus trapped, and the two buttons remain the only ways out.
  
  The keyframe graph could previously be nudged, extended and deleted from behind any dialog,
  because it is focusable, its handler is element-level rather than gated on the editor's modal
  flag, and the keyframe panel painted *over* every modal's backdrop — so a click went through
  the dialog and into the graph. The traps close the Tab route; the panel moving to a new
  `--z-panel` layer, below the modals, closes the pointer route.
  
  Three smaller things the overlays' new accessibility audits found. The shortcut sheet's
  scrolling body was unreachable by keyboard and now carries `tabIndex={0}`, so a keyboard user
  can scroll it. The "Save & Load" and "Restore Session" buttons take the palette's dark ink on
  their blue fill, where white only reached 2.75:1 — those two labels change colour. And both
  dialogs' titles move from `<h3>` to `<h2>`, which skipped a heading level under the page's
  `<h1>`; nothing about them renders differently.

## 2.6.1

### Patch Changes

- 29e4fbd: Global keyboard shortcuts stop while a modal is open. With the export dialog, the shortcut
  sheet, the "Resume Previous Session?" prompt or the project-load safety dialog in front of the
  editor, Space no longer starts playback, Delete no longer removes the selected clip and Ctrl+Z
  no longer undoes. Both of the app's window listeners — the shortcut cascade and the transport's
  — now take a `modalOpen` gate, and the shortcut sheet binds its own Escape, `?` and Shift+`/`
  so it still closes on a key.

## 2.5.2

### Patch Changes

- 65438d0: Detach a video frame source's `onloadeddata` and `onerror` before disposing it. `create()` left
  both attached for the element's whole life, and `dispose()` empties `src` — which the browser
  answers with an `error` event, handing it to a handler that revoked an already-revoked object
  URL and rejected a long-settled promise. Both were no-ops, so nothing misbehaved; but it is the
  same shape as the ESCAPECRAFT cleanup that spun error → cleanup → error for the life of the
  page, one edit away from doing the same thing here.

## 2.5.1

### Patch Changes

- b622314: Recover the duration of a headerless audio file on import. An ESCAPECRAFT take
  recorded with no camera is raw MediaRecorder Opus in a WebM with no Duration
  element, and the audio importer trusted the `Infinity` (or `0`) the browser
  reported, building an infinitely long audio clip. It now runs the same
  seek-to-end probe the video importer has used since the last release — one
  shared implementation, so the two cannot drift apart.

## 2.5.0

### Patch Changes

- 9f4241d: WebM files with no duration header — raw MediaRecorder output, or an ESCAPECRAFT take whose metadata fix failed — used to hang forever on import, stuck on "Processing…": the editor believed the `Infinity` the browser reported and then asked for a thumbnail at `Infinity × 0.1`, a seek a browser refuses. They now import with their real length, recovered by seeking to the end of the file, and say so plainly if it cannot be found. The same recovery covers recordings opened from ESCAPECRAFT by link.

## 2.4.2

### Patch Changes

- Updated dependencies [3b0fe5f]
  - @escapesuite/shared@1.3.3

## 2.3.11

### Patch Changes

- 236a7dc: Export dialog: Shift+Tab can no longer move focus out of the dialog.
- Updated dependencies [236a7dc]
  - @escapesuite/shared@1.3.2

## 2.3.10

### Patch Changes

- Updated dependencies [50491ce]
  - @escapesuite/shared@1.3.1

## 2.3.7

### Patch Changes

- e567d5b: Dragging a clip or overlay in the preview is one undo step, with or without the keyframe panel open; with the panel open, a drag no longer fills the undo history. Undoing a drag now also puts the clip back where it started — it previously landed on the position the drag had just produced, because the entry was recorded on release rather than before the first move.

## 2.3.6

### Patch Changes

- b014350: Headless render bundle: worker scripts are inlined again under Vite 8.3 (the kit could not start its decode/export workers from file://)
- 77c4a08: Holding an arrow key to nudge a keyframe now undoes as a single step, instead of filling the undo history with one entry per key repeat.

## 2.3.5

### Patch Changes

- b86b523: Keyframe graph: Delete and Escape now behave consistently after an undo, a right-click delete or a property switch, clicking a preset no longer leaves another keyframe selected, and switching clip or property starts the graph fresh; screen readers announce repeated identical edits instead of falling silent on the second one; Enter takes the curve's value at the exact time the new keyframe lands on.

## 2.3.4

### Patch Changes

- 6ad5ca0: Internal: the editor store is composed from focused slices — project, tracks, clips, keyframes, overlays, selection, playback, markers, UI and history — with no behaviour change.

## 2.3.3

### Patch Changes

- cb61bb2: The keyframe graph is now fully keyboard-operable: Tab into it, move between keyframes with the arrow keys, nudge a keyframe's time and value, add one at the playhead with Enter, and delete with Delete. Screen readers announce each keyframe's time, value and easing. Fixes a bug (ESCSUITE-49) where pressing Delete with a keyframe selected deleted the whole clip.

## 2.3.2

### Patch Changes

- 16a84e4: Editing the timeline does less work per pointer move: a clip drag spends about a fifth less JavaScript per pointer frame and a rubber-band selection about half, measured, because the track headers and the ruler no longer redraw on every frame of a gesture and a drag now measures the track area, binds its listeners and builds its snap points once when you press the mouse instead of on every move. The clip inspector and the toolbar no longer re-render on every playback tick, so playback leaves more of the main thread free — only the Split button now follows the playhead, and only when its enabled state actually changes.

## 2.3.1

### Patch Changes

- f46d27a: Moving a track down no longer loses it when the track cannot be found; a second status message now gets its own three seconds instead of being blanked early by the previous one's timer, and a pending message no longer fires after the editor closes; the clip inspector no longer shows a transition-duration slider for a clip that has no transition, and choosing a transition type for such a clip now keeps the default half-second duration instead of leaving it unset; clicking the timeline's track area on an empty project now moves the playhead where you clicked, as the ruler already did; and a recording opened from ESCAPECRAFT no longer leaks its thumbnail's object URL.

## 2.3.0

### Minor Changes

- 5301287: Each keyframe's easing can now be chosen in the keyframe panel: select a keyframe in the curve view and pick its easing from the same seven curves the animate-in/out presets offer. Previously every keyframe you created was locked to Ease In-Out.

### Patch Changes

- e30d359: A project carrying overlays from an older ARTIST version now brings them onto the timeline as ordinary overlay clips when it loads, so they can be selected, restyled, moved, trimmed and deleted — and, for the first time, they are included in exports and headless renders instead of being silently dropped. One visible change comes with that: a blur region from an older version, which used to draw nothing at all, now blurs the video underneath it.
- 87230b7: Internal: the unreachable overlay editor and the old inline keyframe editor are removed, along with the legacy overlay store actions, selection state and preview draw loops they were the last readers of. Legacy overlays in old project files still load — they become ordinary overlay clips.

## 2.2.10

### Patch Changes

- 5cd981b: Internal: the editor shell is split into focused modules — the chrome as components, the theme, session, autosave, shortcut, resize and host-integration concerns as hooks — with no behaviour change.

## 2.2.8

### Patch Changes

- b5a4f5f: Split the clip inspector into focused modules — one component per section, the value maths as pure functions, and the store wiring in a hook — with no behaviour change.

## 2.2.7

### Patch Changes

- 0dc5a1f: Internal: the timeline editor is split into focused modules; no behaviour change.

## 2.2.6

### Patch Changes

- 988986e: Rotating an overlay in the preview now follows the pointer exactly on non-square projects; previously the angle was measured in stretched canvas space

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

## 2.2.3

### Patch Changes

- 357163b: Bugs found and fixed while breaking the preview up into testable pieces:
  
  - A shape overlay filled with a six-digit colour ending in `00` — pure red, green, yellow or black — was drawn with no fill at all, in the preview and in exports alike.
  - The preview now releases the object URLs for its loaded media when it unmounts instead of holding them for the life of the document (a hygiene fix; the editor's preview never unmounts while the tab is open).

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

- ESCAPEARTIST is now free and open source under the MIT license.

  **Breaking changes:**

  - Removed all licensing, subscription, and account gating. There is no sign-in,
    no trial, no plan check — the full timeline editor, overlays, keyframes, and
    both export formats are available to everyone.
  - Removed export watermarks. MP4 and WebM exports are unbranded regardless of
    how the app is run.
  - Removed the license-key entry flow from the offline build. The standalone
    single-file build now runs with no key and no activation step.

  **Distribution:**

  - Offline single-file builds are attached directly to each GitHub Release,
    replacing the gated download portal. Grab `ESCAPEARTIST-2.0.0.html` from the
    latest release and open it on any machine — including air-gapped networks.

## 1.3.0

### Minor Changes

- 36edd68: Add export cancellation support with AbortController

  - Cancel button now properly stops in-progress exports instead of just hiding the dialog
  - Export functions accept optional AbortSignal parameter
  - Resources (video elements, blob URLs, encoders) are properly cleaned up on cancellation
  - No error message shown for user-initiated cancellation

## 1.2.0

### Minor Changes

- Add resizable timeline, export performance improvements, and responsive inspector

  - **Resizable Timeline Panel**: Drag handle to adjust timeline height (120-600px), double-click to reset, persisted to localStorage
  - **Export Performance**: Real-time playback instead of frame-by-frame seeking, encoder backpressure to prevent memory exhaustion
  - **Responsive Inspector**: Collapsible panel with slide-out on mobile, floating toggle button
  - **Animation Caching**: Memoized keyframe interpolation (10,000 entry cache)
  - **Seek Optimization**: Skip redundant video seeks within frame tolerance
  - **Waveform Visibility**: White color when clip selected for better contrast
  - **Black Flash Prevention**: Event-based frame readiness waiting before encoding

- Add audio volume keyframe animation support

  - Volume property now animatable with keyframes like other properties
  - Keyframes applied continuously during playback and export
  - Supports all easing functions (linear, ease-in, ease-out, etc.)
  - Volume range 0-200% (0 = mute, 100% = original, 200% = 2x gain)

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

All notable changes to ESCAPEARTIST are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [1.4.0](https://github.com/bonham-technologies/ESCAPESUITE/compare/v1.3.0...v1.4.0) (2026-01-05)

### Features

- add Clerk auth integration and trial watermarks ([101edea](https://github.com/bonham-technologies/ESCAPESUITE/commit/101edea5dee3b9e4c116a7ebd9e9598ed8921a4a))
- add Clerk auth integration and trial watermarks ([7882e85](https://github.com/bonham-technologies/ESCAPESUITE/commit/7882e85d9b6986b28fd3f064cf2b2bccd72d2e68))
- add ESCAPECRAFT recorder integration ([dc321ad](https://github.com/bonham-technologies/ESCAPESUITE/commit/dc321ad4c397ecf7cab5a1a47a73ad9de2264103))
- add ESCAPECRAFT recorder integration ([6b08bbd](https://github.com/bonham-technologies/ESCAPESUITE/commit/6b08bbdc7e64442f7f27b8fa3a3338f24a0e7f26))
- add storage management - clear unused media and frame cache ([0f46b30](https://github.com/bonham-technologies/ESCAPESUITE/commit/0f46b303907bbf467cecb65f46c87e01a78c6ebc))
- integrate frame cache for instant scrubbing ([a38cba9](https://github.com/bonham-technologies/ESCAPESUITE/commit/a38cba99e156b5868b414e0cc3309abb8f37d017))
- integrate frame cache for instant scrubbing ([81754b6](https://github.com/bonham-technologies/ESCAPESUITE/commit/81754b6f1d5cad2611738f49dee183cc27c4d1a1))
- replace hand tool with ripple edit tool ([66e64f8](https://github.com/bonham-technologies/ESCAPESUITE/commit/66e64f8d649ad79ef3968e50bc50893c95d0f30b))
- replace hand tool with ripple edit tool ([2071f11](https://github.com/bonham-technologies/ESCAPESUITE/commit/2071f11dd105fa5a9a790ad579b70974fac5027d))

### Bug Fixes

- add dashboard navigation link in header ([b0b9d02](https://github.com/bonham-technologies/ESCAPESUITE/commit/b0b9d02c8496da50aa5bf1e7ec2bfcc9b20064d2))
- razor tool cuts at correct position after first split ([06b34b8](https://github.com/bonham-technologies/ESCAPESUITE/commit/06b34b82ec06794d4d00d9977c3d8ca3df0aeb11))
- resolve lint errors in AuthGate.tsx ([f5a4fbb](https://github.com/bonham-technologies/ESCAPESUITE/commit/f5a4fbbd15b8d77de6d2a90ead8fbe490e89af40))
- show Clear All button based on actual storage usage ([99beeaf](https://github.com/bonham-technologies/ESCAPESUITE/commit/99beeafe741f2b912cd28288057403b6f10bddc5))

## [1.3.0](https://github.com/bonham-technologies/ESCAPESUITE/compare/v1.2.0...v1.3.0) (2026-01-03)

### Features

- add toolbar, keyboard shortcuts, markers, and preview manipulation improvements ([7ce49cf](https://github.com/bonham-technologies/ESCAPESUITE/commit/7ce49cfc2cc9267fb0b5af90984ca2fdb5ba61ee))
- improve track UI with vertical volume slider and editable names ([c2b3e6a](https://github.com/bonham-technologies/ESCAPESUITE/commit/c2b3e6a24f0518c718cf56e08aea5ddff15642bc))
- improve track UI with vertical volume slider and editable names ([81ff143](https://github.com/bonham-technologies/ESCAPESUITE/commit/81ff143e41833e7bad685e39f7fe6770f4d94c0e))
- UX improvements - toolbar, keyboard shortcuts, markers, and preview manipulation ([d942f83](https://github.com/bonham-technologies/ESCAPESUITE/commit/d942f83e6cc68b4356ffc52ad3508caf88ea708a))

### Bug Fixes

- auto-create start keyframe for proper animation interpolation ([0c53561](https://github.com/bonham-technologies/ESCAPESUITE/commit/0c535611815918700f5bd0b521757b7ac9fb21c0))
- blur overlays now respect z-order and only affect lower layers ([52250e7](https://github.com/bonham-technologies/ESCAPESUITE/commit/52250e73e40d81241f44012736e2b70524a4c583))
- resolve nested button accessibility error in CollapsibleSection ([8ae87c6](https://github.com/bonham-technologies/ESCAPESUITE/commit/8ae87c63134201d87e67993c5832110db7e3e01f))

### Performance Improvements

- add advanced performance optimizations with full test coverage ([24f7438](https://github.com/bonham-technologies/ESCAPESUITE/commit/24f74382c0525727566ecbd011f44793938cfc4d))
- implement performance quick wins ([9a5415c](https://github.com/bonham-technologies/ESCAPESUITE/commit/9a5415cabaad5c654f38b386937f4e4ac2152cac))

## [1.2.0](https://github.com/bonham-technologies/ESCAPESUITE/compare/v1.1.0...v1.2.0) (2026-01-02)

### Features

- add Adobe Premiere-style keyframe editor ([a99b8de](https://github.com/bonham-technologies/ESCAPESUITE/commit/a99b8de14d989018c652f12308aa63ccb664fb53))
- add collapsible media library sidebar ([81e8bfb](https://github.com/bonham-technologies/ESCAPESUITE/commit/81e8bfbdfb99ce8484d6eec5fd0b36f05f710ac8))
- add collapsible media library sidebar ([a5d72cd](https://github.com/bonham-technologies/ESCAPESUITE/commit/a5d72cd8017c605be7494639e89020a27da11213))
- add interactive overlay transform controls on preview ([28fcd0b](https://github.com/bonham-technologies/ESCAPESUITE/commit/28fcd0bb5b477a1363259587d92a89a1b0fb52f6))
- add interactive overlay transform controls on preview ([e4bb211](https://github.com/bonham-technologies/ESCAPESUITE/commit/e4bb21179b437d77ea0771786e0ee1ef30ad8222))
- add keyframe preview manipulation with composite frame rendering ([5a3143b](https://github.com/bonham-technologies/ESCAPESUITE/commit/5a3143b18bd23df229144fb7c157893e4d0387a6))
- Adobe Premiere-style keyframe editor ([389f0ac](https://github.com/bonham-technologies/ESCAPESUITE/commit/389f0acfc14106cddfa6592d4c6b04ac9831c3d8))
- keyframe preview manipulation ([583cd43](https://github.com/bonham-technologies/ESCAPESUITE/commit/583cd4372342f6231ca78b88f98d8bfc5eb415ec))
- reuse empty tracks and UI improvements ([f23b9b6](https://github.com/bonham-technologies/ESCAPESUITE/commit/f23b9b6dc60829ea4f7eca5fc96a5bbfeb6be2b8))
- reuse empty tracks and UI improvements ([03fda3e](https://github.com/bonham-technologies/ESCAPESUITE/commit/03fda3e7024c4c9c6fad6bae60caad6e98699c71))

### Bug Fixes

- add rotation support to preview playback and export ([fa037e8](https://github.com/bonham-technologies/ESCAPESUITE/commit/fa037e80b130c6752e48ab0f33a3e029a8467c20))
- correct keyframe positioning and enable value dragging ([cba2711](https://github.com/bonham-technologies/ESCAPESUITE/commit/cba2711c1e874b6b652a181445ee8c12d42108bb))
- correct SVG coordinate calculation for preserveAspectRatio ([6c1e291](https://github.com/bonham-technologies/ESCAPESUITE/commit/6c1e291e716e022efbe0c7e6675d1a3e0469eecf))
- improve graph keyframe dragging and add delete functionality ([f3f71a0](https://github.com/bonham-technologies/ESCAPESUITE/commit/f3f71a076c1a880f91721d1042863f2f3c5fce33))
- improve keyframe editor UX with better drag handling and sizing ([4ed0452](https://github.com/bonham-technologies/ESCAPESUITE/commit/4ed04522ad51d316fce5b0b246f7a7222407bd35))
- selection handles follow animated keyframe values ([cd2fd37](https://github.com/bonham-technologies/ESCAPESUITE/commit/cd2fd37db51cf6d451f4b01bb00c8ce78a780148))
- wait for video seeks before drawing in keyframe preview ([b49b04a](https://github.com/bonham-technologies/ESCAPESUITE/commit/b49b04a6b083d59c35dba9d4ef289c896389fa39))

## [1.1.0](https://github.com/bonham-technologies/ESCAPESUITE/compare/v1.0.0...v1.1.0) (2026-01-01)

### Features

- add track audio control, auto-track creation, no-fill option, and blur overlay ([295e85a](https://github.com/bonham-technologies/ESCAPESUITE/commit/295e85a2c31c5df21fb400dea3e2cd0532c88c5c))

### Bug Fixes

- audio mixing and blur overlay behavior ([50cbe59](https://github.com/bonham-technologies/ESCAPESUITE/commit/50cbe593928e19a2825e0a991c4b587585ff201a))
- blur rotation no longer rotates underlying content ([dc28675](https://github.com/bonham-technologies/ESCAPESUITE/commit/dc286752b8af9a0dbf975423be245d5c6ef374c2))

## 1.0.0 (2026-01-01)

### Features

- add README badges, LICENSE, release-please, and CodeQL ([1635a48](https://github.com/bonham-technologies/ESCAPESUITE/commit/1635a48abb3141dc3a13eb0bd9f66ccdbac5b71f))
- add README badges, LICENSE, release-please, and CodeQL ([0e4d3f4](https://github.com/bonham-technologies/ESCAPESUITE/commit/0e4d3f4d5e888b47754b27acba2d86a1c5857ede))

### Bug Fixes

- replace CodeQL with npm audit for security scanning ([8222f1d](https://github.com/bonham-technologies/ESCAPESUITE/commit/8222f1d54f1ecf4f8630ce5ab80ba6ac247fc795))
- replace CodeQL with npm audit for security scanning ([c551f60](https://github.com/bonham-technologies/ESCAPESUITE/commit/c551f60be023853619b13fac7d5f8423e0829746))

---

## Pre-Monorepo History

The following versions were released before ESCAPEARTIST joined the ESCAPESUITE monorepo.

## [0.4.2] - 2024-12-11

### Added

- **Animation Section in Clip Inspector**
  - Animate In/Out dropdown selectors
  - Duration and easing controls per animation
  - Active animation badge indicator

### Changed

- Removed trim section from clip inspector (trimming done directly on timeline clips)

### Fixed

- Undo causing black preview window
- Stable dependency tracking for media URL changes

---

## [0.4.1] - 2024-12-10

### Added

- **Shape Overlay Blur Tool**

  - Region blur effect for shapes (rectangle, ellipse)
  - Blur amount slider (0-50px)
  - Useful for privacy blur and focus effects

- **Track Management**
  - Delete tracks with confirmation
  - Reorder tracks via drag handles
  - Clips automatically move to remaining track when track deleted

### Changed

- Improved transform controls with aspect ratio lock toggle
- Better reset transform behavior for overlays

### Fixed

- Export resolution matching preview resolution
- Track syncing issues during multi-track editing
- Transition rendering at clip boundaries

---

## [0.4.0] - 2024-12-09

### Added

- **Multi-Track Timeline**

  - Unlimited video/audio tracks
  - Per-track visibility, lock, and mute controls
  - Track height adjustment
  - Automatic clip compositing by track order

- **Blend Modes**

  - 8 blend modes: Normal, Multiply, Screen, Overlay, Darken, Lighten, Difference, Add
  - Per-clip blend mode selection

- **Transitions**

  - 11 transition types between clips
  - Fade, Dissolve, Wipe (4 directions), Slide (4 directions)
  - Configurable duration per transition

- **Transform Controls**

  - Position (X, Y) as percentage of canvas
  - Scale (X, Y) with lock toggle
  - Opacity control
  - Reset to defaults button

- **Effects**
  - Blur effect (0-50px range)
  - Applied during preview and export

### Changed

- Unified clip system (media and overlays as same entity)
- Improved timeline rendering performance

---

## [0.3.0] - 2024-12-08

### Added

- **MP4 Export**

  - H.264 video encoding via WebCodecs
  - AAC audio encoding
  - Full audio mixing from all tracks

- **Text Overlays**

  - Custom text with font selection
  - Font size, weight, style controls
  - Text color and background color
  - Text alignment (left, center, right)
  - Position anywhere on canvas

- **Shape Overlays**
  - Rectangle, Ellipse, Line, Arrow shapes
  - Fill color with opacity
  - Stroke color and width
  - Rotation support

### Changed

- Overlay clips now integrated into track system
- Improved export progress reporting

---

## [0.2.0] - 2024-12-07

### Added

- **WebM Export**

  - VP9 video encoding
  - Opus audio encoding
  - Quality presets (Low, Medium, High)
  - Resolution presets (Original, 1080p, 720p, 480p)

- **Image Support**

  - Import PNG, JPG, GIF, WebP
  - Default 5-second duration
  - Thumbnail generation

- **Audio Support**
  - Import MP3, WAV, OGG
  - Waveform thumbnail visualization
  - Audio mixing in export

### Changed

- Improved video metadata extraction
- Better storage quota handling

---

## [0.1.0] - 2024-12-06

### Added

- **Core Video Editing**

  - Video import and storage in IndexedDB
  - Single-track timeline with clips
  - Clip trimming (start/end points)
  - Clip splitting at playhead
  - Drag-and-drop clip repositioning

- **Preview Player**

  - Real-time video preview
  - Play/pause controls
  - Timeline scrubbing
  - Frame-accurate seeking

- **Project Management**

  - Save projects with embedded media
  - Load projects from file
  - Auto-save session state
  - Session restore on reload

- **Undo/Redo System**

  - 50-level history
  - Works with all editing operations

- **Media Library**
  - Thumbnail previews
  - Drag to timeline
  - Delete unused media

### Technical

- React 19 with TypeScript
- Zustand state management
- Vite build system
- Single-file output build

---

## Version History Summary

| Version | Date   | Highlights                                                              |
| ------- | ------ | ----------------------------------------------------------------------- |
| 1.2.0   | Jan 16 | Resizable timeline, volume keyframes, standalone licensing, export perf |
| 1.1.1   | Jan 10 | Shared package extraction, code deduplication                           |
| 1.1.0   | Jan 8  | Changesets, dependency sync                                             |
| 1.0.0   | Jan 1  | First monorepo stable release                                           |
| 0.4.2   | Dec 11 | Animation UI, bug fixes (pre-monorepo)                                  |
| 0.4.1   | Dec 10 | Shape blur, track management                                            |
| 0.4.0   | Dec 9  | Multi-track, transitions, blend modes                                   |
| 0.3.0   | Dec 8  | MP4 export, overlays                                                    |
| 0.2.0   | Dec 7  | WebM export, image/audio support                                        |
| 0.1.0   | Dec 6  | Initial release                                                         |

---

## Roadmap

### Planned Features

- [ ] Color correction and adjustment layers
- [ ] Audio waveform editor
- [ ] Advanced masking system
- [ ] Motion tracking
- [ ] Subtitle support (SRT/VTT)
- [ ] Template system
- [ ] Mobile/touch support
- [ ] WebGPU acceleration

### Under Consideration

- Collaborative editing
- Cloud storage integration
- Plugin architecture
- Advanced keyframe curves (bezier)
- Nested compositions
