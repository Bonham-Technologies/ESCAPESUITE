# Roadmap

What ESCAPE Suite is working on. It is written from the project's own tracker each week, so it
changes often. Nothing here is a promise of a date.

## Now

- The last places that still name escapesuite.io (the hub's domain file and the deployment notes) move to escapesuite.tech.
- ESCAPEARTIST on a phone or a narrow window: File, Save and Export stay on screen and reachable, and the "← ESCAPE Suite" link fits on one line.
- ESCAPEARTIST: importing a video no longer leaves a hidden player retrying a released file, so DevTools shows no stream of failed requests.

## Next

- A browser test that the Speed section's "Not changed" message reaches screen readers.
- Faster checks on every change: the browser tests split across parallel jobs, aiming at about 15 minutes instead of about 30.
- The root CHANGELOG gets a heading per release, so you can see what is in the version you downloaded.
- The hosted apps' Content-Security-Policy drops 'unsafe-inline' for scripts and lists each inline script by hash, as the offline downloads already do.

## Recently shipped

- Version 2.21.0 of the offline downloads (2026-11-25), with checksums and an SBOM for each file.
- The offline single-file downloads carry a Content-Security-Policy that blocks every network request, which you can check with view-source.
- ESCAPEARTIST: "Export Section" stops at the end of the timeline instead of exporting black after a speed-up, and won't offer a section shorter than one frame.
- ESCAPEARTIST: changing a clip's speed says which captions, overlays and markers it left where they were, and screen readers hear when a speed is refused.
- ESCAPEARTIST in Firefox: picture-in-picture recordings made in Chrome show their true colours; MP4 exports of slowed clips imported in Firefox or Safari no longer repeat frames.
- ESCAPEARTIST: the inspector's headings are in order for screen readers.
- The Privacy Policy says exactly when the offline build fetches anything (only a video address you give it) and how long analytics data is kept.
- The release notes name one address, escapesuite.tech.
- New browser tests edit a sped-up clip the way a user does: split, trim, undo, save and reopen.
