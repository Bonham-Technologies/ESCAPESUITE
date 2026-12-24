# Captions

Captions in ESCAPEARTIST are text clips on a **Captions** track at the top of the timeline. You can
move, trim, edit, restyle or delete each one like any other text clip. There are three ways to
get them: import a caption file, transcribe the timeline's sound, or translate captions you
already have.

## Import a caption file

Drop an `.srt` or `.vtt` file on the **Media Library**'s drop zone, or click the drop zone to pick
one. Its captions land on the Captions track. Positioning, styling and speaker names in the file are not imported, and
the editor says so when it leaves something out.

## Transcribe to captions

**Transcribe to captions** turns the timeline's sound into captions with your browser's own
on-device speech recognition, or with [your own speech model](#with-your-own-speech-model).
Without a speech model folder, the button appears only where your browser has on-device
recognition; see [Known limitations](https://escapesuite.tech/limitations#transcribe-captions).

1. Pick the language spoken in the recording, in the list beside the button. It starts with your
   browser's own language.
2. Press **Transcribe to captions**. If the timeline already has captions, choose whether to
   replace them or add to them.
3. With your browser's recognition, the first time for a language your browser may need to
   download a speech language pack. The editor asks first, and the browser downloads the pack from
   its maker. Your audio never leaves this device.
4. With your browser's recognition, the editor listens to the timeline in real time, so a
   10-minute timeline takes about 10 minutes. You can stop at any point and keep the captions made
   so far.

With your browser's recognition and no network, transcription works only if the language pack is
already installed in that browser.

### With your own speech model

ESCAPEARTIST can transcribe with a Whisper speech model that you bring as files, instead of the
browser's own recogniser. It works with the network off, in Chrome, Edge, Firefox and Safari.
ESCAPEARTIST does not include the model and never downloads it. Press **Speech model…** and choose
a folder holding six files that you fetch once and check yourself.
[Transcribe with your own speech model folder](offline.md#transcribe-with-your-own-speech-model-folder)
lists the files and says how to carry them across.

## Translate captions

**Translate captions** makes a second caption track in another language, with the same timing,
using your browser's own on-device translation. The button appears only where your browser has
that; see [Known limitations](https://escapesuite.tech/limitations#translate-captions).

The first time for a pair of languages, your browser may need to download a translation model.
The editor asks first, and **Cancel** downloads nothing. Your captions never leave this device.
With no network, translation works only if that model is already installed in that browser.

## Check captions

**Check captions**, in the controls above the timeline, lists the captions that may be hard to
read. The button appears only when a captions track holds a caption. Each row shows a caption's
start time and text, and why it was flagged:

- it reads faster than 20 characters per second;
- it has more than two lines;
- a line is longer than 42 characters;
- it is on screen for less than 5/6 of a second;
- it overlaps another caption on the same track.

Press **Go to** on a row to select that caption and move the playhead to its start; the list stays
open, so you can go on to the next. Then edit the caption, or its timing, in the editor. The check
is advice only: it changes nothing and does not stop an export.

When the **Export Video** dialog's **Captions** row finds such captions, it says how many may be
hard to read and has a **Check captions** button that closes the dialog and opens the same list.

## Captions in your export

- **In the picture.** Captions on a visible track are drawn into the exported video, like any
  text. Hide the Captions track to keep them out of the picture.
- **As a file.** When the timeline has captions, the **Export Video** dialog has a **Captions**
  row: **Download .srt** and **Download .vtt** save each caption track as a file of its own, hidden
  or not.
- **Player page.** The export's **Player page** option writes an HTML page beside the video that
  plays it with switchable captions. See [Exporting your video](export.md).
