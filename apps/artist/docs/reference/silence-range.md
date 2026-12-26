# Silence section (`src/store/silenceRange.ts`, ESCSUITE-612)

The Redact box (ESCSUITE-565, `overlay-system.md`) hides what is on screen. This is its
counterpart for what is said: one undoable step that silences every track between the in and
out points and takes the captions said there out of the captions, the sidecars and the offline
player page's transcript.

## Where it is

The stretch between the in and out points is a **section** everywhere in the app and the guide
(the toolbar group, the timeline's info bar, the export dialog; ESCSUITE-675). The code keeps
`range` for the pair of times.

The toolbar's **Section** group shows a **Silence** button (accessible name "Silence section")
while both points are set and the out point is after the in point. It calls the
store's `silenceRange(inPoint, outPoint)` and shows what it did in the toast
(`components/Toolbar/silenceRangeMessage.ts`):

| Outcome | Toast |
|---|---|
| Silenced | `Silenced 00:01.000–00:02.000.`, then `Removed N caption(s).` when any were, then, for cues across an edge, `1 caption crosses the section's edge and still holds its words: it is selected, so edit or delete it.` (plural for more; `info` then, `success` otherwise). With captions but no sound in the range, the first sentence is `Nothing between … and … has sound.` |
| Nothing in the range | `Nothing between the in and out points has sound or captions to silence.` (`info`) |
| A locked track | `Nothing was silenced: unlock <track names> first.` (`error`), and nothing is written |

## What it does (`silenceTimeRange`, pure)

- **The range** is the two points in either order, clamped at 0. One a millisecond long or less
  does nothing.
- **Sound.** Every media clip that is not a still image and that the range crosses, on every
  track, is cut at the range's edges. Muted and hidden tracks are included, so unmuting one later
  cannot bring the words back. The piece inside gets **one volume keyframe of 0** at its start,
  replacing any volume keyframes it had, so it is silent throughout, and its name gains
  ` (silenced)` (once). The pieces are made as "Remove silences" makes them (`clipPiece` in
  `rippleRanges.ts`): windows on the same source, keyframes trimmed to each, the first keeping the
  clip's id, only the last keeping its transition. A sped clip is cut in timeline time. A clip
  wholly inside the range is silenced without being cut. Nothing moves: the timeline's length is
  unchanged.
- **Linked clips** are cut at the same times, and, as a split does (`linked-clips.md`), each
  stretch between two cuts gets a link group of its own; a linked clip on a locked row keeps its
  group.
- **Captions.** A caption cue is a clip with text on any `kind: 'captions'` track (the original
  and every translation), as the sidecars and the player page read them. A cue wholly inside the
  range is removed. A cue that crosses an edge holds words from both sides, so it is kept, and
  the store selects every such cue (the first as the inspector's clip) for the user to edit or
  delete. A cue that only touches an edge is left alone. Titles and other overlays are never
  touched.
- **Locks.** Refused whole when a clip it would cut or a cue it would remove is on a locked
  track: silencing all but that part would leave the words audible.
- **The in and out points are cleared** (ESCSUITE-675). They were set to silence the section, not
  to export it, and with them left the export dialog's main button was "Export Section" for a
  second or two of video. With no section set it is the full video. A refusal or "nothing" leaves
  the points where they are. The Silence button goes with the points, so the focus moves to the
  group's **Set in point** button.
- **One undo step**: the store action writes the clips, the duration, the selection and the points
  in one `set` with one history entry, which carries the points (`withEditor`, as a cut's does), so
  one undo brings the sound, the captions and the points back and a redo clears them again. A
  refusal or "nothing" records none.

## Why a volume keyframe, and no new project field

A volume keyframe of 0 is ordinary project data that every consumer already applies:
`getAnimatedVolume` in the preview's render loop (`usePreviewRenderLoop.ts`, per frame on each
element's `volume`), in the export mix (`core/audioMixer.ts`, per sample, so every WebM and MP4
export and the headless kit, which renders through the same exporters) and in the speech mix
transcription listens to. So they agree by construction, the saved project format is unchanged,
and a project saved with a silenced range opens silenced in every older build.

## What the tests prove

- `store/silenceRange.test.ts`: the cuts on every track, muted and hidden ones included, sped
  clips, link groups, captions removed and flagged on every caption track, locks, the points
  cleared, and undo/redo.
- `core/audioMixer.silenceRange.test.ts`: the export's mix is **digital silence**, every sample
  exactly 0, across the range on every track, for a sped clip, for a section export, and in the
  speech mix; the sound either side is untouched.
- `components/Preview/PreviewPlayer.playback.test.tsx`: the preview plays the range at volume 0.
- `components/Export/ExportDialog.playerPage.test.tsx`: the player page's transcript leaves the
  removed cue out.
- `apps/e2e/tests/regressions/ESCSUITE-675.spec.ts`: after a Silence the export dialog's main button
  is the full video, undo brings the points and "Export Section" back, and the toast stays under
  the open dialog.
- `apps/e2e/tests/escapeartist/silence-range.spec.ts`: the button, the toast, undo and redo, and
  a real WebM export decoded in Chromium. Opus does not stop dead where its input does: its
  decoder's output dies away over a few hundred milliseconds after the step to silence (-46 dBFS
  30 ms in, under -100 dBFS by 400 ms). That tail is the decoder ringing the sound *before* the
  in point, not sound from inside the range, which the encoder is never given; the spec holds the
  file to -40 dBFS from 30 ms in and to eight steps of 16-bit audio (2^-12, about -72 dBFS) from
  400 ms in, because WebKit's decoder hands back 16-bit samples (Chromium reads under -100 dBFS there).

## What it does not do

- It silences what you export. The saved project (`.veditor`) still holds the original source
  media, unsilenced, as it holds the picture under a Redact box; share the export, not the
  project.
- The preview sets each element's volume once a frame, so it may let a few milliseconds through
  at the range's edges; exports are exact to the sample.
- Editing afterwards is ordinary editing: trimming a neighbouring piece into the range, or
  changing the silenced piece's volume keyframe, brings the sound back.
