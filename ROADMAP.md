# Roadmap

What ESCAPE Suite is working on. It is written from the project's own tracker each week, so it
changes often. Nothing here is a promise of a date.

## Now

- ESCAPECRAFT: the Recordings list stays visible on short laptop screens.
- ESCAPECRAFT: record only a region of the screen, and be told if a region take would come out black.
- ESCAPEARTIST: a Redact box that covers what it hides for good, with a plain note that blur is not redaction.
- ESCAPEARTIST: export an offline player page that carries the video with its captions, chapters and transcript.

## Next

- ESCAPECRAFT: test the microphone before you press Start.
- ESCAPECRAFT: marks made while recording travel with a take saved to a folder.
- ESCAPEARTIST: record a voice-over straight onto the timeline.
- ESCAPEARTIST: portrait and square canvas presets.
- A take opened from ESCAPECRAFT fits the canvas in ESCAPEARTIST, as an imported clip already does.
- ESCAPEARTIST: a check that flags captions too fast, too long or too brief to read.
- The hub: pages that search engines can read without running scripts, documentation pages, and fuller product details.

## Recently shipped

- Version 2.21.2 of the offline downloads (2026-12-04), with checksums, a build attestation and an SBOM for each file; the offline files can now be rebuilt byte for byte.
- ESCAPEARTIST: File > Export Frame and Copy Frame save or copy the current frame as a full-resolution PNG.
- ESCAPECRAFT: press M while recording to mark a moment; each mark becomes a marker on the ESCAPEARTIST timeline.
- ESCAPECRAFT: choose the microphone and camera, and switch voice processing off for music.
- ESCAPECRAFT: save every finished take into a folder you choose.
- ESCAPECRAFT: speaker notes that stay on your device and show in the Float controls window.
- ESCAPECRAFT and ESCAPEARTIST: a live readout of the network requests the page has made, so you can see nothing leaves.
- The hosted apps refuse every outside connection (Connection-Allowlist), and their Content-Security-Policy lists each inline script by hash instead of allowing 'unsafe-inline'.
- ESCAPEARTIST: a clip is fitted to the canvas when it is added to the timeline.
- ESCAPEARTIST: captions from the on-device recogniser come with punctuation.
- ESCAPEARTIST on a phone or a narrow window: File, Save and Export stay on screen.
- ESCAPEARTIST: no more failed requests for released files after an import, and a clip deleted and restored mid-load keeps playing.
- An air-gapped deployment guide, a published threat model, and weekly OpenSSF Scorecard results.
- The root CHANGELOG has a heading per release; the browser tests run as four parallel jobs.
