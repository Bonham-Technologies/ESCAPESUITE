# Roadmap

What ESCAPE Suite is working on. It is written from the project's own tracker each week, so it
changes often. Nothing here is a promise of a date.

## Now

- ESCAPEARTIST: make captions with a speech model you bring as a file, so they work offline and in Firefox and Safari.
- ESCAPEARTIST: silence what was said in a marked range and take it out of the captions and transcript too.
- ESCAPEARTIST: a webcam handed over from ESCAPECRAFT keeps the rounded corners it was recorded with.
- The intranet build: stricter checks on the nginx, Caddy and Apache configs it ships, and notes on where they behave differently from the hosted site.
- The user guide: how to export to fit a file size, and where to find the sample project.
- Privacy wording across the docs that says exactly what the code proves.
- The build moves to Node.js 24 LTS ahead of Node.js 22's end of life.

## Next

- ESCAPEARTIST: a Stop button while the speech model re-checks its folder.
- A comparison of on-device speech models on accuracy, speed and size, to choose a good default for captions.

## Recently shipped

- ESCAPEARTIST: export to fit a file size, with the expected size shown before you export.
- ESCAPEARTIST: try a sample project from the empty library, without recording anything first.
- An intranet build with no analytics code, plus ready-made security headers for nginx, Caddy and Apache.
- ESCAPEARTIST: record a voice-over at the playhead while the preview plays.
- ESCAPEARTIST: portrait 9:16, square 1:1 and portrait 4:5 project presets.
- ESCAPEARTIST: a check that flags captions that may be too fast, too long or too brief to read.
- ESCAPEARTIST: export an offline player page that carries the video with its captions, chapters and transcript.
- ESCAPEARTIST: a Redact box that covers what it hides for good, with a plain note that blur is not redaction.
- ESCAPECRAFT: test the microphone before you press Start.
- ESCAPECRAFT: record only a region of the screen, and be told while recording if a region take goes black.
- The hub: user guides at /docs, linked from each app's help, a privacy explainer and FAQ, and pages search engines can read without running scripts.
- ESCAPE Suite has its own mark on every app icon and in the hub header.
- A "How this is built" page in the repository, with figures generated from its history.
- Every package bump now cuts a suite release with a build-provenance bundle, and the user guide comes as one offline HTML file.
- Version 2.22.0 of the offline downloads (2026-12-09).
- Fixes: L toggles Loop Playback; a pause or seek during a voice-over stops the recording; a take from ESCAPECRAFT fits the canvas; captions refit after a resolution change; an unfinished take is kept instead of deleted when its journal can't be read; the Recordings list stays reachable on short laptop screens.
