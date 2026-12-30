# Getting started

ESCAPE Suite is two tools that run entirely in your browser: ESCAPECRAFT records your screen,
webcam and microphone, and ESCAPEARTIST edits the recording and exports it. Both are free at
[escapesuite.tech](https://escapesuite.tech), with no account and no sign-up. What you record and
edit stays on your device; nothing is uploaded.

## Record

1. Open ESCAPECRAFT: press **Start recording** on the home page, or go to
   [escapesuite.tech/craft](https://escapesuite.tech/craft/).
2. Choose your sources with the **Screen**, **Webcam**, **Microphone** and **System Audio**
   switches. System audio can be captured in Chrome and Edge only.
3. Press **Start recording**. Your browser asks which screen, window or tab to share, then a three-second
   countdown runs before the recording starts.
4. Press **Stop recording** when you are done. The take appears in your list of recordings,
   where you can download it as WebM, or open it in the editor. Where your browser can convert
   it, you can also download it as MP4, or as M4A (sound only).

## Edit and export

1. Press **Open in Editor** on a recording to open it in ESCAPEARTIST, or open
   [escapesuite.tech/artist](https://escapesuite.tech/artist/) and drop a video file on it.
   No recording to hand? Open ESCAPEARTIST and press **Try a sample project** in the empty Media
   Library: it makes a five-second clip in your browser, with a caption, a Redact box and a marker
   already on the timeline, so you can try editing and exporting straight away. Nothing is
   downloaded, and one Undo takes it off the timeline again.
2. Arrange clips on the timeline, and add text, shapes, transitions and captions.
3. Press **Export** and choose WebM, MP4 or GIF. The file is made in your browser and downloads
   to your computer.

To come back to an edit later, use **File > Save Project**, which saves the project as a file on
your computer.

More on each step: [Recording with ESCAPECRAFT](recording.md), [Editing with ESCAPEARTIST](editing.md),
[Captions](captions.md), [Remove silences](remove-silences.md) and
[Exporting your video](export.md).

## Browsers

ESCAPE Suite is made for desktop browsers; phones and tablets are not supported. Recording works in
Chrome, Edge, Firefox and Safari. Exporting WebM or MP4 needs your browser's video encoder
(WebCodecs), which Chrome, Edge, Firefox ESR 153.9+ and Safari 26.6+ all provide; GIF export works
without it. (ESR is Firefox's Extended Support Release; the ordinary Firefox was measured from 155.)
Firefox has no AAC encoder, so an MP4 made there has no sound; WebM has sound everywhere. The
[Known limitations](https://escapesuite.tech/limitations) page lists what else differs from browser
to browser.

## Without a connection

On escapesuite.tech, each app keeps working offline once you have opened it while online; open
each app you want to use. For a computer that never connects, use the offline single-file builds
instead: [Air-gapped deployment](offline.md) says which build to use, how to check it and what
works with no network.
