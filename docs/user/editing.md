# Editing with ESCAPEARTIST

ESCAPEARTIST edits video in your browser. Your media stays on this device: nothing is uploaded.

More on the editor:

- [Captions](captions.md): import, transcribe or translate captions, and export them.
- [Remove silences](remove-silences.md): find the pauses in a recording and cut them in one step.
- [Exporting your video](export.md): WebM, MP4 or GIF, a section or the whole timeline.

## Bring in your media

- From ESCAPECRAFT, press **Open in Editor** on a recording
  ([Recording with ESCAPECRAFT](recording.md)). Its marks arrive as markers on the timeline.
- Or drop video, image and audio files on the **Media Library**'s drop zone, or click it to
  browse. They appear in the Media Library, and you can drag them onto the timeline. Caption files
  (`.srt`, `.vtt`) go onto the Captions track instead ([Captions](captions.md)).
- Or, with nothing to import yet, press **Try a sample project** in the empty Media Library. It
  makes a five-second clip in your browser (a still picture where the browser cannot make video)
  and puts it on the timeline with a caption, a Redact box over a made-up account number and a
  marker. Nothing is downloaded, so it works offline too. One Undo takes it off the timeline; the
  clip stays in the Media Library until you remove it.

## The timeline

Clips sit on tracks, played from left to right; a clip on a higher track is drawn over the ones
below it. Drag a clip to move it, and drag its ends to trim it.

The toolbar has three tools:

- **Selection** (**V**): select, move and trim clips.
- **Razor** (**C**): click a clip to split it there.
- **Ripple Edit** (**B**): trim a clip and move the clips after it to close or open the gap.

It also has Undo and Redo, **Snapping** (**S**), **Loop Playback**, **Add Marker at
Playhead** (**M**) and in and out points (**I** and **O**), which mark a section to play or export.

## Text, shapes and redaction

With no clip selected, the inspector offers **Add Text**, **Rectangle**, **Ellipse**,
**Arrow**, **Blur** and **Redact**. Each adds a clip to the timeline that you can place, time and
style.

Blur softens a region, but blurred text can often be read back. For passwords, keys and personal
details, use **Redact**, which draws a solid box; see
[Known limitations](https://escapesuite.tech/limitations#blur-is-not-redaction).

## Silence what was said

If someone read a password, a key or a customer's name aloud, set the in and out points around
it (**I** and **O**) and press **Silence** in the toolbar's Section group (**Silence In–Out
range**). Every track goes silent between the two points, in the preview and in every export, and
the captions inside that stretch are removed, so the [offline player page](export.md)'s transcript
and the caption files leave them out too. A caption that runs past either point still holds the
words said inside the range: it is kept and selected, so you can edit or delete it. The silenced
part of each clip is named "(silenced)" on the timeline, and one undo puts everything back.

This takes the words out of what you export. Your saved project (`.veditor`) still holds the
original, unsilenced sound, as it still holds the picture under a Redact box; share the export,
not the project.

## Change a clip

Select a clip to edit it in the inspector: its position, size and crop, speed, effects and
transitions, and for text its words and style. To animate a setting over time, add keyframes in
the keyframe panel (**K**).

## Save your project

**File > Save Project** saves the edit as a `.veditor` file on your computer, and
**File > Open Project** opens one again. The editor also keeps your work in this browser as you go,
and offers to resume the previous session the next time you open it.

## Keyboard shortcuts

Press **?** in the editor, or the **Shortcuts** button, for the full list. A few to start with:

| Key | Action |
|---|---|
| **Space** | Play or pause |
| **←** / **→** | Previous or next frame |
| **Ctrl**+**Z** (**⌘**+**Z** on a Mac) | Undo |
| **Ctrl**+**B** (**⌘**+**B** on a Mac) | Split the clip at the playhead |
| **Delete** | Delete the selected clip |
| **Ctrl**+**S** (**⌘**+**S** on a Mac) | Save the project |
| **Ctrl**+**E** (**⌘**+**E** on a Mac) | Export the video |
