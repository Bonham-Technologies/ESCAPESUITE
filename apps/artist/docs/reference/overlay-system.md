<!-- Moved verbatim from apps/artist/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Overlay System
- **ShapeType**: `'rectangle' | 'ellipse' | 'line' | 'arrow' | 'blur'`
- **Blur overlay**: Dedicated shape type that blurs underlying content without fill/stroke
- Blur uses offscreen canvas capture to avoid self-reference issues
- Blur rotation transforms the clip region without rotating the blurred content

#### Redact: an opaque box (ESCSUITE-565)
**Blur is not redaction.** A blurred or pixelated region keeps enough of the picture under it
for text in it to be recovered, so a blur region is for focus, never for secrets. A redaction is
the tool for those: a rectangle painted in one solid, opaque colour, so nothing under it is in
the preview or any export.

- **What it is**: a shape overlay with `shapeData.redact === true` (an optional, additive field:
  absent means not a redaction, and only `true` makes one; older files open unchanged). Added by
  the inspector's **Redact** button beside Blur (`addShapeOverlayClip({ redact: true })`), named
  "Redact", opaque black, no stroke, no blur. Helpers: `src/store/redaction.ts`. With no track
  named it goes on the lowest empty, visible track above every media clip
  (`findEmptyTrackAboveMedia`), or on a new top track: `findEmptyTrack`'s lowest empty track
  could sit below the video and hide nothing. Blur and the other shapes still use
  `findEmptyTrack`.
- **Convert to Redact**: the blur region's inspector says, in warning ink, that blur hides things
  at a glance but is not safe for secrets, and offers **Convert to Redact**
  (`convertToRedaction`, one undo step). The ellipse becomes the rectangle around it, so the
  redaction covers at least what the blur did; see-through presets go back to None and opacity
  and blur keyframes are dropped.
- **It stays opaque — the store**: `redactionHolds(clip)` must hold for the clip any write would
  produce, or the write is refused (`false`, no undo entry), in `updateClip`,
  `updateClipTransform`, `updateClipEffects`, `updateClipAnimation`, `updateShapeOverlayData`
  and `setClipKeyframe`. It holds when the shape is a rectangle, its fill is fully opaque
  (`#RRGGBB` or `#RRGGBBff`), its opacity is 1, it has no blur, its transition is None
  (`updateClipTransition` is guarded too), no opacity keyframe is below 1,
  no blur keyframe is above 0, and neither preset is one that fades, blurs, slides or shrinks it
  (`SEE_THROUGH_PRESETS`: every preset but Scale Down in, which starts at twice the box and only
  covers more; a Scale or Pop starts or ends at size 0 and a Slide half a frame away, so each
  would uncover what the box hides for part of the clip — checked against the preset generators
  by `redaction.test.ts`). A file that leaves a redaction see-through is repaired on load
  (`repairRedactions` in `projectMigration.ts`), so the store can still edit it.
- **It stays opaque — the UI**: its inspector section ("Redact") offers only the colour (written
  at full alpha), size and rotation; the Transform section's Opacity slider is disabled and says
  why; the presets above are disabled in the Animation section; the keyframe panel offers
  no Opacity or Blur row.
- **It stays opaque — the renderer**: `drawShapeOverlayToCanvasAnimated` draws a redaction as one
  `fillRect` at `globalAlpha` 1, filter `none`, `source-over`, with the fill raised to full alpha,
  whatever the clip's animation or the caller's context state say, and with no stroke and no
  background capture. So even a hand-edited project file cannot make one a tint. Every pipeline
  draws through that function: the preview, MP4, WebM, GIF and the headless renderer.
- **It stays on top of a transition**: every pipeline draws a transition after its track loop,
  over everything the loop drew. So during a transition each redaction on a track above either
  side of it is held back from the loop and drawn after the transition, in track order
  (`drawsOverTransition` in `core/exportTypes.ts`, used by `drawFrame.ts`, `elementFrames.ts`
  and `exportMP4.ts`); one below both sides stays in place, hidden under the media as it is
  outside the transition. No other overlay moves. A redaction is never a side of a transition
  either: `getActiveTransition` takes none as the outgoing or the incoming clip, so a
  hand-edited file whose redaction carries a transition still draws a plain redaction.
- **What the tests prove**: `canvasRenderer.redaction.test.ts`, and tests in each of
  `exportMP4.test.ts`, `exportWebM.test.ts` and `exportGIF.test.ts` (a plain frame, a frame inside
  a transition under the box, and a redaction carrying a transition), replay the frame each
  exporter hands its encoder onto pixels (`src/test/doubles/rasterise.ts`) and find every pixel
  under the box exactly the fill colour, carrying none of the media under it. That is the frame
  *before* encoding. MP4 (H.264) and WebM (VP9) are lossy and GIF is quantised to a palette, so
  the decoded file's pixels can differ slightly from the fill, and chroma subsampling can bleed a
  pixel or two across the box's edge. What cannot happen is the hidden picture coming back: the
  encoder is never given it, only a uniform box. `apps/e2e/tests/escapeartist/redact.spec.ts`
  exports in a real browser and samples the box: uniform, the fill within the codec's
  tolerance, and nothing of the text under it.
- **What it does not do**: it hides the picture in what you export. Your saved project
  (`.veditor`) still holds the original, unredacted source video, with the redaction as an
  overlay on top; share the export, not the project. Position, scale and rotation keyframes
  still move or resize the box, as on any overlay (that is how it follows what it hides): place
  it so it covers what it must for the whole clip.

#### Legacy overlay arrays
Older ARTIST versions stored overlays in `timeline.textOverlays` / `timeline.shapeOverlays`
instead of as clips. Those arrays are **input-only — write-never, read-once**: nothing in the
app creates, renders, edits or selects a legacy overlay; apart from `ensureTimelineHasTracks`
normalising a missing array to `[]` first, the only code that touches either array is
`store/legacyOverlays.ts`'s `convertLegacyOverlays(timeline)`; and the `TextOverlay` /
`ShapeOverlay` types survive in `store/types.ts` solely so an old file on disk still parses.
The conversion folds them into ordinary overlay clips and empties them. It runs on **every**
load path — both return paths of
`ensureTimelineHasTracks` (`projectMigration.ts`, so every `setProject` caller: Open Project, the
media library, session restore and the host's `LOAD_PROJECT`) and `headless/renderProject.ts`'s
`render()`, which does not go through the store. Before this, a legacy overlay drew in the
preview and was then silently missing from every export and every headless render, because the
exporters only iterate `timeline.clips`.

- **Pure and deterministic** — no store, no React, **no `uuid`**: ids derive from the legacy
  ids (`legacy-text-<id>` / `legacy-shape-<id>`), so the same file always converts to the same
  project and a headless render of it is reproducible. An entry whose derived id is already a
  clip is skipped, which makes the function idempotent and lets a half-converted file converge.
- **A window with no usable start or end is repaired first (ESCSUITE-300).** A legacy overlay's
  `startTime` / `endTime` are timeline times the conversion turns into a clip's position and
  length, and `Math.max` passes `NaN` through, so a pair that was not two finite numbers (missing,
  `null`, a string, `NaN`, `Infinity`) used to convert into a NaN-length clip that `parseProject`
  accepted and the exporter refused (`assertExportableLength`), far from the cause. `projectMigration.ts`'s
  `repairLegacyOverlayWindows` runs inside `ensureTimelineHasTracks`, before either return path's
  conversion. Two finite times whose difference overflows (`-1.7e308` / `1.7e308`) count as unusable
  too. Such an overlay starts at its `startTime` (clamped at 0, as the conversion clamps a position)
  when that alone is a finite number, else at 0, and lasts `REPAIRED_OVERLAY_DURATION`, 5 s, the length an overlay added in the editor gets
  (`overlaySlice.ts`'s `duration ?? 5`). It is repaired rather than refused, the ESCSUITE-173 / 255
  split for a shape the app once wrote, so every old file keeps loading. One `console.warn` per
  parse counts them ("Repaired the start and end times of 2 legacy overlays; each now lasts 5 s").
  Open Project parses twice (`assertProjectParses` in `loadProject`, then the hook's own
  `parseProject` on the unmigrated project), so it warns twice; the host and headless paths warn once.
  A finite pair is left to the conversion, inverted or zero-length included: it has always clamped
  that to its 0.1 s minimum, so a file that loaded before converts byte for byte as it did. A legacy
  overlay has no source, so there is no media length to take instead.
- **Identity on empty input** — with both arrays empty or absent it returns the *same*
  `Timeline` object, so a modern project (the headless kit's fixture included) is provably
  untouched.
- **Track placement is load-bearing.** The legacy preview drew all clips by ascending track
  index and then, on top of everything, all shapes followed by all text. So the conversion
  processes **shapes before texts** and puts them on tracks it creates *above every existing
  track* (`legacy-overlay-track-N`, named `Overlay`, `Overlay 2`, …), reusing one of its own
  tracks only when the windows do not overlap — and the reuse pool is **per kind**, so every
  text track is created after (and indexed above) every shape track; one shared pool would let
  a text land on a low track created for a shape while a later shape spilled above it,
  inverting the stacking. The cost is one extra track where a shape and a non-overlapping text
  could have shared one. `findEmptyTrack` — what `addTextOverlayClip`
  uses — is deliberately NOT used here: it would reuse a low-index empty track and hide the
  overlays underneath media clips, silently changing the picture of every such project.
  Converted overlays are ordinary clips, so they now take part in the normal
  clip/transition compositing order — `drawTransition` runs after the track loop — which
  differs from the old always-on-top loop only while a transition is active: a converted
  overlay is covered by a dissolve where the legacy one drew over it. (A redaction is the one
  overlay drawn over a transition; see **Redact** above.)
- **Degenerate data is clamped, not dropped**: `endTime <= startTime` becomes a 0.1 s clip,
  a negative `startTime` becomes position 0. A legacy `'blur'` shape drew **nothing at all**
  (the legacy loop passed no canvas, and `case 'blur'` draws neither fill nor stroke), so
  rather than convert it into an invisible clip the conversion gives it `blurAmount: 10` — the
  live default, so the inspector's slider agrees with the picture — while carrying its stored
  fill and stroke through unchanged (`addShapeOverlayClip`'s `#00000000` fill and
  `strokeWidth: 0` overrides are **not** applied, so they survive a later type change). The
  timeline `duration` is recomputed, so an overlay reaching past the stored duration extends
  the timeline (that is what gets it exported).
