# Exporting your video

ESCAPEARTIST makes the exported file in your browser, on this device. Nothing is uploaded.

## Export

1. Press **Export**, choose **File > Export Video...**, or press **Ctrl**+**E** (**⌘**+**E** on a
   Mac).
2. The **Export Video** dialog's main button exports a WebM. Under **Advanced options** you can
   choose another format and its settings.
3. Where your browser lets a page save to a place you choose, the button reads **Export WebM…**
   (or MP4, or GIF) and asks where to save. Elsewhere it reads **Download WebM**, and the file goes
   to your downloads.

A progress bar shows how far the export has got, and you can cancel it. While it runs the editor
asks the browser to keep the screen on. Keep the editor's tab in front until it finishes: a WebM
or GIF export needs the tab visible, and an MP4 export can slow down while it is hidden
([Known limitations](https://escapesuite.tech/limitations#safari-export-decoding)).

When the export finishes, the dialog shows the file's name and size (with your size limit, if you
set one) and stays open until you press **Done**.

## Formats

| Format | What it is | Needs |
|---|---|---|
| **WebM** (VP9 + Opus) | A smaller file, with sound | Your browser's video encoder (WebCodecs) |
| **MP4** (H.264 + AAC) | Plays almost everywhere | Your browser's video encoder (WebCodecs) |
| **GIF** | 256 colours, no sound | Nothing: works in every browser |

A format your browser cannot make stays in the list, turned off, with the reason beside it.
Firefox has no AAC encoder, so an MP4 made there has no sound; WebM keeps it. See
[Known limitations](https://escapesuite.tech/limitations#firefox-mp4-sound) for this and other
differences between browsers.

**Advanced options** also has:

- **Quality**: Low (faster export), Medium or High (slower export).
- **Resolution** of the exported video.
- **Audio loudness**: Off, or a target for streaming, podcasts or broadcast. Every export's loudness
  is measured either way.
- **File size**: aim a WebM or MP4 at a size (see below).
- For a GIF, its frame rate.

The dialog shows the expected size of a WebM or MP4 before you export. With a **Quality** setting
it is an upper guide: simple footage often comes out smaller.

## Export to fit a size

For an email, a ticket system or any other upload limit, choose **File size** under
**Advanced options**, then **Under 10 MB**, **Under 25 MB**, **Under 100 MB**, or **Custom…** to
type your own size in MB (1 MB = 1,000,000 bytes). The editor then picks the quality itself, so
**Quality** is turned off, and the expected size reads "under" your target.

If the size is too small for the chosen resolution, the dialog says so before anything is
encoded and offers the largest lower resolution that fits; otherwise choose a larger size or a
shorter section. It never saves a file that is too big: an export that runs past the size is
stopped and nothing is saved. File size is not offered for GIF.

## Export a section

Set an in point (**I**) and an out point (**O**) on the timeline, and the dialog offers
**Export Section** for that part alone, beside **Export Full Video**. One export can be at most
3 hours long; for a longer timeline, export it in sections
([Known limitations](https://escapesuite.tech/limitations#three-hour-exports)).

## Captions, chapters and a player page

- **Captions**: when the timeline has captions, **Download .srt** and **Download .vtt** save them
  as files of their own. Captions on a visible track are also drawn into the video. See
  [Captions](captions.md).
- **Chapters**: when the timeline has markers, the dialog lists them as chapter times, to copy or
  download, for a video description.
- **Player page** also writes an HTML page beside a WebM or MP4: opened from the same folder, it
  plays the video with its captions, chapters and a transcript, with no server and no network. See
  [Known limitations](https://escapesuite.tech/limitations#player-page).

## A single frame

**File > Export Frame...** (**Shift**+**E**) saves the frame at the playhead as a PNG image.
