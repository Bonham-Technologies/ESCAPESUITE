# The offline player page (`src/core/playerPage.ts`, ESCSUITE-564)

Someone on a computer with no network who records a training or bug-report video has no "share
a link". The export dialog's **Player page** option writes `<name>.html` beside the exported
video: opened from that folder, with no server, it plays the video with switchable captions,
chapters and a clickable transcript.

## The option

- A **Player page** checkbox in the export dialog's main body, under the export buttons, off by
  default and not remembered between exports. Its hint names the file (`Talk.html`). It applies to
  every WebM or MP4 export the dialog runs (the primary button, Export Section / Export Full
  Video, and the Advanced button); a GIF export ignores it.
- **Where the browser has a folder picker** (`mayPickFolder` in `core/saveFile.ts`:
  `showDirectoryPicker`, the top-level page or a same-origin frame; Chromium on a computer), the
  click opens it (`chooseSaveFolder`, asking for `readwrite`) and the buttons say "Export WebM…" /
  "Export MP4…". Both files go into the folder picked. A folder picker never asks before it
  replaces a file, so `freeBaseName` picks the first of `Talk`, `Talk-2`, `Talk-3`… for which
  neither `.webm` (or `.mp4`) nor `.html` is there, and files already there are left alone. The
  video streams into its file through the same `openFileSink` a picked file uses
  (`saving-to-a-picked-file.md`: cancel and failure remove it); the page is written once the video
  is committed (`writeBlobToFile`). The completion line says `Export complete! Saved Talk.webm and
  Talk.html.` A cancelled picker starts nothing; one the page may not open (`SecurityError`)
  falls back to downloads; a folder that cannot be read is `Export failed: Could not choose where
  to save: …`; a page that cannot be written is `Export failed: Could not write "Talk.html": …`
  (the video is already in the folder).
- **Elsewhere** (Firefox, Safari, a cross-origin frame) the save picker is not used either: the
  video downloads as `Talk.webm`, then the page as `Talk.html`, two downloads. A browser may ask
  once whether the site may download several files, and one that finds a file of the same name in
  the downloads folder renames the new one (`Talk (1).webm`): the page still names `Talk.webm`, so
  it plays the older file of that name, or shows its "did not load" line when that one is not
  beside it. Nothing in the page can tell; `/limitations` says how to put it right.
- **File names**: with the option on, the video and the page are named by `fileSafeName(projectName)`
  (`core/saveFile.ts`): `\ / : * ? " < > |` and control characters become `_`, white space runs
  one space, leading and trailing dots and spaces go (`export` when nothing is left). A browser
  rewrites such characters in a download or refuses them in a folder, which would leave the page
  pointing at a name that is not there. The page's title is the project name as it is.

## The page

`buildPlayerPage({ videoFileName, title, tracks, chapters })` returns one HTML string. It is pure;
the dialog's `playerPageHtml` feeds it.

- **Captions**: one track per caption track that holds a caption in the exported range, the same
  tracks, labels ("English", "Spanish", or the track's name) and order as the Captions row's
  sidecars (`captions.md`), each with its language when known. `cuesInRange` keeps the cues in the
  exported range, timed from its start and cut at its edges (a cue that only touches an edge is
  dropped), so a section's page matches its video; the sidecar downloads still cover the whole
  timeline.
- **Chapters**: `buildYoutubeChapters(markers, range).chapters`, the Chapters row's list for the
  same range (an "Intro" at 0:00 when the first marker is later, whole seconds, same-second markers
  merged).
- **No captions and no markers**: the page holds the video alone; the captions controls, the
  Chapters list and the Transcript are left out.
- **Markup**: `<h1>` title, `<video controls preload="metadata" src="Talk.webm">` (the file name
  URL-encoded), a hidden `role="alert"` line, then, with captions, a `Captions` group holding a
  `Captions` toggle button (`aria-pressed`, on at first) and, with two or more tracks, a "Caption
  language" `<select>`; a `Chapters` `<nav>` of buttons; a `Transcript` region with one `<ol
  class="transcript">` per track (its `lang`, the first shown, the rest `hidden`), one button per
  cue carrying `data-start` / `data-end`. Every control is a native button or select, so it is
  keyboard-operable; focus is outlined. Times are `M:SS`, `H:MM:SS` once anything is an hour in.
- **Escaping**: every piece of user text (title, track labels, chapter titles, cue text, the file
  name) is HTML-escaped (`& < > " '`), so a cue reading `</script><img onerror=…>` is text. The
  script WebVTT-escapes each cue's text (`& < >`) before it makes the `VTTCue`, as a WebVTT sidecar
  does, so the browser's caption renderer shows `<line>` as written rather than as a tag.
- **Script**: one inline script, read from `PLAYER_SCRIPT`. It reads the cues back out of the
  transcript's own buttons and adds them with `video.addTextTrack('captions', label, lang)` and
  `new VTTCue(...)`. Nothing is fetched: a `<track src>` is a fetch, which Chromium refuses from
  file://. The toggle shows the chosen track (`mode = 'showing'`) or none; every track not shown
  is `'disabled'`, set by the page, because Firefox and WebKit turn a `'hidden'` caption track
  into a disabled one themselves and only `'disabled'` reads the same in every engine. The menu
  picks the track and the transcript shown; the browser's own captions menu, where it has one,
  stays in step (`textTracks` `change`). A chapter or transcript button sets `currentTime` to its
  `data-start`; the transcript line under the playhead carries `aria-current="true"`. A video that
  fails to load (`error`) shows `The video "Talk.webm" did not load. Keep it in the same folder as
  this page, under that name.`
- **Content-Security-Policy** (`playerPageCsp`), a `<meta>` right after the charset, in the
  offline builds' manner (`scripts/offline-csp.mjs`): `default-src 'none'; script-src
  '<sha256 of PLAYER_SCRIPT>'; style-src '<sha256 of PLAYER_STYLE>'; media-src 'self' file:;
  base-uri 'none'; form-action 'none'`. Script and style are allowed by hash, never
  `'unsafe-inline'`; every other directive (connect-src, img-src, font-src…) is `'none'`. The one
  load allowed is the video beside the page: a `file:` URL opened from disk, or the same server
  (`'self'`) when the folder is put on an internal web server. `PLAYER_SCRIPT_HASH` and
  `PLAYER_STYLE_HASH` are constants; the unit test fails with the right value when either text
  changes.

## Per-browser differences

Also stated on the hub's Limitations page (`/limitations`, `player-page`).

- The folder picker is Chromium's (Chrome, Edge and others built on it, on a computer); Firefox
  and Safari get two downloads, and their downloads folder may rename a file that clashes.
- The page plays the video with the browser's own player, so it needs a browser that plays the
  exported format. The captions are drawn by the browser's own caption renderer, so their look
  and position differ between browsers.
- Opening it from disk is tested in Chromium (`apps/e2e/tests/export/player-page.spec.ts`);
  Firefox and Safari are not tested.
- A caption track that is visible on the timeline is also drawn into the exported picture, as in
  any export. Hide the caption tracks before exporting to have the page's switchable captions
  alone.

## Tests

- `src/core/playerPage.test.ts`: the hashes, the policy, escaping, panels left out, the language
  menu only for two tracks, `H:MM:SS`, `cuesInRange`.
- `src/core/saveFile.test.ts`: `mayPickFolder`, `chooseSaveFolder`, `freeBaseName`.
- `src/components/Export/ExportDialog.playerPage.test.tsx`: off by default; two downloads with a
  section's captions and chapters; none beside a GIF; the folder path, free names, cancel,
  refusal and write failures.
- `apps/e2e/tests/export/player-page.spec.ts`: export with the option, open the page from file://
  in a context of its own, it plays; captions toggle; the menu lists both languages and switches;
  chapter and transcript buttons seek (Enter on a focused chapter too); axe passes; every request
  is a `file:` one (WebKit's own `<video controls>` icons, `blob:` images, aside) and nothing
  violates the policy; the empty project's page plays with no panels;
  the folder path with a stand-in picker over the origin-private file system.
- **Out of scope**: the video embedded in the page (it is a sibling file, so there is no size
  limit), and a page for a GIF.
