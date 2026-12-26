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
  browse. They appear in the Media Library. Point at one and press its **+** (**Add to timeline**)
  to put it on the timeline. Caption files (`.srt`, `.vtt`) go onto the Captions track instead
  ([Captions](captions.md)).
- Or, with nothing to import yet, press **Try a sample project** in the empty Media Library. It
  makes a five-second clip in your browser (a still picture where the browser cannot make video)
  and puts it on the timeline with a caption, a Redact box over a made-up account number and a
  marker. Nothing is downloaded, so it works offline too. One Undo takes it off the timeline; the
  clip stays in the Media Library until you remove it.

## Portrait and square projects

A new project is 16:9 (1920x1080). To make a vertical or square video, open the **Resolution**
list in the Media Library, under the drop zone, and pick one of the three added sizes:

| Preset | Project size |
|---|---|
| **Portrait 9:16 — Shorts, Reels** | 1080x1920 |
| **Square 1:1** | 1080x1080 |
| **Portrait 4:5** | 1080x1350 |

The editor asks you to confirm **Change Resolution**, showing the old and new size. Clips that
fit the old frame are refitted to the new one, text is resized with the frame, and captions are
rewrapped to its width. A clip you scaled or placed yourself keeps its size and position, so part
of it may fall outside a narrower frame. Undo puts it all back.

## The timeline

Clips sit on tracks, played from left to right; a clip on a higher track is drawn over the ones
below it. Drag a clip to move it, and drag its ends to trim it, or do both
[from the keyboard](#clips-from-the-keyboard).

The toolbar has three tools:

- **Selection** (**V**): select, move and trim clips.
- **Razor** (**C**): click a clip to split it there.
- **Ripple Edit** (**B**): trim a clip and move the clips after it to close or open the gap.

It also has Undo and Redo, **Snapping** (**S**), **Loop Playback**, **Add Marker at
Playhead** (**M**) and in and out points (**I** and **O**), which mark a section to play or export.

### Clips from the keyboard

Press **Tab** until a clip on the timeline has a ring around it. These keys then work on that clip:

| Key | Action |
|---|---|
| **←** / **→** | Select the previous or next clip on the track |
| **↑** / **↓** | Select the closest clip on the track above or below |
| **Alt**+**←** / **→** | Move the clip a frame; with **Shift** too, a second |
| **Alt**+**↑** / **↓** | Move the clip to the track above or below |
| **Shift**+**Enter** | Make **Alt**+**←** / **→** trim the clip's start, then its end, then move it again |
| **Ctrl** (**⌘** on a Mac) + an arrow | Go to another clip and keep the selection |
| **Ctrl**+**Enter** (**⌘**+**Enter** on a Mac) | Add the clip to the selection, or take it out |

On a Mac, **Alt** is **Option**. Snapping, locked tracks, linked clips and the Ripple Edit tool work as they do
when you drag, and one Undo takes back one press, or one hold, of a key. After you click a clip with the
mouse, **←** and **→** move the playhead as before; press **Enter** to give them to the clips.

## Text, shapes and redaction

With no clip selected, the inspector offers **Add Text**, **Rectangle**, **Ellipse**,
**Arrow**, **Blur** and **Redact**. Each adds a clip to the timeline that you can place, time and
style.

Blur softens a region, but blurred text can often be read back. For passwords, keys and personal
details, use **Redact**, which draws a solid box; see
[Known limitations](https://escapesuite.tech/limitations#blur-is-not-redaction).

## Silence what was said

If someone read a password, a key or a customer's name aloud, set the in and out points around
it (**I** and **O**) and press **Silence** in the toolbar's Section group (**Silence section**).
Every track goes silent between the two points, in the preview and in every export, and the
captions inside the section are removed, so the [offline player page](export.md)'s transcript and
the caption files leave them out too. A caption that runs past either point still holds the words
said inside the section: it is kept and selected, so you can edit or delete it. The silenced part
of each clip is named "(silenced)" on the timeline. The in and out points are cleared, so
**Export** offers the full video, and one undo puts everything back, the points included.

This takes the words out of what you export. Your saved project (`.veditor`) still holds the
original, unsilenced sound, as it still holds the picture under a Redact box; share the export,
not the project.

## Record a voice-over

Under the preview's playback controls, **Record voice-over** records your microphone while the
timeline plays, and puts the take on the timeline where the playhead stood.

1. Move the playhead to where the voice-over should start.
2. Pick a microphone in the list beside the button, or leave it on **Default microphone**.
3. Press **Record voice-over**. Your browser may ask to use the microphone. A three-second
   countdown runs, then recording starts and the preview plays from the playhead.
   **Cancel voice-over** during the countdown records nothing.
4. Press **Stop voice-over** when you are done.

**Mute timeline while recording** is on at first, so the preview is silent while you speak. Wear
headphones, untick it and you hear the timeline as you record; without headphones, the microphone
picks the timeline up too.

Pausing playback or moving the playhead while you record stops the recording and keeps it, as
**Stop voice-over** does, so what you say never drifts away from the picture. A level meter shows
what the microphone hears, and a note under the controls repeats the rule while you record.

The take is saved in this browser as an audio file named "Voice-over 1", "Voice-over 2" and so on.
It shows in the Media Library and lands on the timeline at the playhead, on an empty track, or on a
new track at the top if none is empty. One undo takes the clip off the timeline; the recording
stays in the Media Library. Closing or reloading the tab while you record, or while the take is
being saved, asks first, because leaving would lose it.

## Change a clip

Select a clip to edit it in the inspector: its position, size and crop, speed, effects and
transitions, and for text its words and style. To animate a setting over time, add keyframes in
the keyframe panel (**K**).

## Save your project

**File > Save Project** saves the edit as a `.veditor` file on your computer, and
**File > Open Project** opens one again. The editor also keeps your work in this browser as you go,
and offers to resume the previous session the next time you open it.

## Keyboard shortcuts

Press **?** in the editor, or the **Shortcuts** button, for the full list. If a single letter
sometimes sets off a command by accident, as it can with dictation, turn off **Single-key shortcuts**
at the top of that list. Combinations such as **Ctrl**+**Z**, and keys such as **Space** and the
arrows, keep working, and this browser remembers your choice. A few to start with:

| Key | Action |
|---|---|
| **Space** | Play or pause |
| **←** / **→** | Previous or next frame; hold to keep stepping |
| **Shift**+**←** / **→** | Back or forward a second |
| **Ctrl**+**Z** (**⌘**+**Z** on a Mac) | Undo |
| **Ctrl**+**B** (**⌘**+**B** on a Mac) | Split the clip at the playhead |
| **Delete** | Delete the selected clip |
| **Tab**, then the arrows | Choose a clip on the timeline ([more](#clips-from-the-keyboard)) |
| **Ctrl**+**S** (**⌘**+**S** on a Mac) | Save the project |
| **Ctrl**+**E** (**⌘**+**E** on a Mac) | Export the video |
