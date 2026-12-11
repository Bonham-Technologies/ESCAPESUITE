# Remove silences

**Remove silences** in ESCAPEARTIST finds the pauses in a clip's sound and cuts them all in one
step, which you can undo. It works from the sound's level alone, so it needs no download and works
offline, in the offline single-file build too.

For the rest of the editor, see [Editing with ESCAPEARTIST](editing.md).

## Find the pauses

1. Select a video or audio clip on the timeline.
2. In the inspector's **Actions** section, press **Find silences**. The button is there when the
   clip, or a clip linked to it, has sound, and it is turned off on a locked track.
3. The **Remove silences** dialog lists every pause it found, and the timeline shows each one as a
   hatched band.

Three settings decide what counts as a pause. Changing one finds the pauses again.

| Setting | Starts at | What it does |
|---|---|---|
| Threshold (dBFS) | −40 | Sound quieter than this is silence |
| Minimum gap (s) | 0.7 | Shorter pauses are never cut |
| Padding (s) | 0.1 | Kept on each side of every cut, so a word is not clipped |

## Check, then cut

Each pause in the list has three buttons:

- **Go to** moves the playhead to the pause.
- **Play** plays from a second before the pause to a second after it.
- **Keep** takes the pause off the list, so it is not cut.

Each cut closes up the clip and the clips linked to it. **Move everything after each cut** (on at
first) also moves the other tracks (text, shapes, captions) and the markers by the same time, so
they stay in step with the clip. Turn it off to leave them where they are.

Press **Remove all** to cut every pause on the list, or **Cancel** to cut nothing. To put the
pauses back, undo.
