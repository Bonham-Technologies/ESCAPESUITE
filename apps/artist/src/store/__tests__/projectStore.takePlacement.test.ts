// Putting a handed-over take on the timeline (ESCSUITE-14, decision 7).
//
// The store's other clip actions are one clip at a time; this one is a whole
// take — several clips on several tracks, in one undo step, at the end of
// whatever the timeline already holds.
import { describe, it, expect, beforeEach } from 'vitest'
import { store, resetStoreForTest, video } from '../../test/fixtures/projectStore'
import {
  maskForPlacement,
  overlayPlacementToTransform,
  strokeForPlacement,
} from '../../utils/overlayPlacement'
import { DEFAULT_TRANSFORM } from '../types'
import type { Clip, TakeClipPart } from '../types'

const screenPart: TakeClipPart = {
  sourceVideoId: 'screen-part',
  name: 'Recording 1/1/2026',
  duration: 6,
  startOffset: 0,
  width: 1920,
  height: 1080,
}

const webcamPart: TakeClipPart = {
  sourceVideoId: 'webcam-part',
  name: 'Recording 1/1/2026 — webcam',
  duration: 6,
  startOffset: 0.5,
  width: 1280,
  height: 720,
  overlayPlacement: { position: 'bottom-right', size: 0.2, shape: 'circle' },
}

/**
 * The microphone half of a separate-tracks take (ESCSUITE-14 slice 3).
 *
 * `width: 0, height: 0` is what ESCAPECRAFT stores for a part with no picture,
 * and `mediaType: 'audio'` is what says so — the dimensions are a consequence,
 * not the signal (ESCSUITE-71).
 */
const micPart: TakeClipPart = {
  sourceVideoId: 'mic-part',
  name: 'Recording 1/1/2026 — microphone',
  duration: 6,
  startOffset: 0,
  width: 0,
  height: 0,
  mediaType: 'audio',
}

/** The clips on the timeline, in the order they were placed. */
const placedClips = (): Clip[] => store().project.timeline.clips

/** The track a clip sits on. */
const trackOf = (clip: Clip) =>
  store().project.timeline.tracks.find((track) => track.id === clip.trackId)!

beforeEach(() => {
  resetStoreForTest()
  store().clearHistory()
})

describe('placeTakeOnTimeline', () => {
  it('places a single-part take exactly as dropping it from the library would', () => {
    // The media library calls addClipToTimeline; a handoff must not produce a
    // subtly different clip. Everything but the generated id and the track is
    // compared, so a future change to either path fails here.
    store().addClipToTimeline({
      id: 'from-library',
      sourceVideoId: video.id,
      name: video.name,
      startTime: 0,
      endTime: 10,
      duration: 10,
    })
    const dropped = placedClips()[0]

    resetStoreForTest()
    store().clearHistory()
    store().placeTakeOnTimeline([
      { sourceVideoId: video.id, name: video.name, duration: 10, startOffset: 0, width: 1920, height: 1080 },
    ])
    const placed = placedClips()[0]

    expect({ ...placed, id: dropped.id, trackId: dropped.trackId }).toEqual(dropped)
  })

  // ESCSUITE-148: a microphone-only take (ESCSUITE-143) hands this action a
  // single part with no companions at all — `takeImport.ts`'s audio primary,
  // not an audio part riding alongside a screen recording the way `micPart`
  // above does. ARTIST has no `Track.type` to flip: what makes a track read as
  // "audio" is the clip on it resolving to a `mediaType: 'audio'` source
  // (`TimelineTrack.tsx`'s `isAudioClip`), and the frame-finding and the
  // transform are what this pins — the same two questions `micPart` alongside
  // a screen recording already answers, asked of a take that is audio alone.
  it('places a single audio-only part exactly as dropping it from the library would, with no frame to measure', () => {
    const resolutionBefore = store().project.resolution

    store().placeTakeOnTimeline([micPart])

    expect(placedClips()).toHaveLength(1)
    const clip = placedClips()[0]
    // No picture, so the default transform — not derived from a frame that
    // does not exist — and no mask or stroke of any kind.
    expect(clip.transform).toEqual({ ...DEFAULT_TRANSFORM })
    expect(clip.mask).toBeUndefined()
    expect(clip.stroke).toBeUndefined()
    expect('mask' in clip).toBe(false)
    expect('stroke' in clip).toBe(false)
    // Takes the lowest-index empty track, the same rule a drop from the
    // library follows — audio is not routed anywhere special.
    expect(trackOf(clip).index).toBe(store().project.timeline.tracks[0].index)
    // A take with nothing to draw must not resize the canvas around it.
    expect(store().project.resolution).toEqual(resolutionBefore)
    // One undo step for the one part, same as any other take.
    expect(store().history.past).toHaveLength(1)
  })

  it('puts the webcam part on a track above the primary, at its start offset', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart])

    const [screen, webcam] = placedClips()
    expect(screen.timelinePosition).toBe(0)
    expect(webcam.timelinePosition).toBe(0.5)
    // Higher index is higher in the stack (Timeline sorts descending), so this
    // is what "the webcam over the screen" means in the model.
    expect(trackOf(webcam).index).toBeGreaterThan(trackOf(screen).index)
    expect(store().project.timeline.duration).toBe(6.5)
  })

  it('seeds the webcam clip transform from the take overlay placement', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart])

    const webcam = placedClips()[1]
    expect(webcam.transform).toEqual(
      overlayPlacementToTransform(
        webcamPart.overlayPlacement!,
        store().project.resolution,
        { width: webcamPart.width, height: webcamPart.height }
      )
    )
    // The primary is not an overlay: it fills the frame the way any imported
    // clip does.
    expect(placedClips()[0].transform.x).toBe(0.5)
    expect(placedClips()[0].transform.scaleX).toBe(1)
  })

  it('gives the webcam clip the mask and stroke it was recorded with', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart])

    const webcam = placedClips()[1]
    // ESCSUITE-65: the handoff now carries the shape *and* the border, not just
    // the corner and the size. The screen recording is 1920x1080 and the project
    // is 1920x1080, so the frame the camera sat in a corner of is the canvas.
    expect(webcam.mask).toEqual(
      maskForPlacement(webcamPart.overlayPlacement!, store().project.resolution, {
        width: webcamPart.width,
        height: webcamPart.height,
      })
    )
    expect(webcam.stroke).toEqual(
      strokeForPlacement(store().project.resolution, store().project.resolution)
    )
    expect(webcam.mask).toEqual({ kind: 'circle' })
    // 3/1280 of a 1920-wide canvas is 4.5 px, which is craft's 3 px scaled the
    // way craft itself scales it: a 1920-wide capture is previewed at the 1280
    // cap, so the border the user saw was 3/1280 of the picture.
    expect(webcam.stroke).toEqual({ color: 'rgba(255, 255, 255, 0.8)', width: 3 / 1280 })
  })

  it('weighs the border against the screen recording, not the canvas', () => {
    // The same question the transform's frame settles, asked of the border.
    // A 1000-wide window was previewed *uncapped*, so craft drew a flat 3 px on
    // it; ARTIST fits that picture to the 1080p canvas at 1080 / 800 = 1.35
    // (ESCSUITE-559), so the border it carries is 3 x 1.35 = 4.05 canvas px,
    // stored as 4.05/1920. Handing `strokeForPlacement` the project resolution
    // instead of the frame would store 3/1280 (4.5 px) here.
    const windowScreen: TakeClipPart = { ...screenPart, width: 1000, height: 800 }

    store().placeTakeOnTimeline([windowScreen, webcamPart])

    expect(placedClips()[1].stroke!.color).toBe('rgba(255, 255, 255, 0.8)')
    expect(placedClips()[1].stroke!.width).toBeCloseTo(4.05 / 1920, 15)
    expect(placedClips()[1].stroke).toEqual(
      strokeForPlacement({ width: 1350, height: 1080, scale: 1.35 }, store().project.resolution)
    )
  })

  it('gives every other part neither', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart, micPart])

    // The mask travels with the placement, which `app/takeImport.ts` puts on the
    // camera part alone — so the screen recording is an ordinary rectangular
    // clip and the microphone, which is never drawn, carries nothing derived
    // from a picture at all (ESCSUITE-71's rule, restated for two more fields).
    expect(placedClips()[0].mask).toBeUndefined()
    expect(placedClips()[0].stroke).toBeUndefined()
    expect(placedClips()[2].mask).toBeUndefined()
    expect(placedClips()[2].stroke).toBeUndefined()
    // And the keys are *absent*, not present holding `undefined` — which is the
    // half `toBeUndefined` cannot tell apart and `toEqual` ignores outright. It
    // is the conditional spread in `clipSlice.ts` that makes it true, and the
    // reason it has to be true is the first case in this file: 'places a
    // single-part take exactly as dropping it from the library would' compares
    // the whole clip object against `addClipToTimeline`'s with `toEqual`, so two
    // undefined keys would leak past it unnoticed.
    expect('mask' in placedClips()[0]).toBe(false)
    expect('stroke' in placedClips()[0]).toBe(false)
    expect('mask' in placedClips()[2]).toBe(false)
    expect('stroke' in placedClips()[2]).toBe(false)
  })

  it('never masks an audio part, even one carrying a placement', () => {
    const misfiled: TakeClipPart = { ...micPart, overlayPlacement: webcamPart.overlayPlacement }

    store().placeTakeOnTimeline([screenPart, misfiled])

    // Same question as the transform's, and the same answer: having no picture
    // wins over carrying a placement. IndexedDB is not type-checked.
    expect(placedClips()[1].mask).toBeUndefined()
    expect(placedClips()[1].stroke).toBeUndefined()
  })

  it('measures the webcam corner from the primary drawn rectangle, not the canvas', () => {
    // The primary is fitted to the canvas (ESCSUITE-559), so a 1000x800 window
    // in a 1920x1080 project is drawn at 1.35 in a rectangle 1350x1080, inset
    // (1920-1350)/2 = 285 across. The camera sat in a corner of *that*
    // rectangle while recording, so that is the frame the placement converts
    // against — measuring from the canvas would drop the camera off the edge of
    // the picture the user actually recorded.
    const windowScreen: TakeClipPart = { ...screenPart, width: 1000, height: 800 }

    store().placeTakeOnTimeline([windowScreen, webcamPart])

    const webcam = placedClips()[1]
    // 1350 x 0.2 = 270 wide (151.875 high) at craft's flat 20px inset drawn at
    // 1.35 = 27px, centred at 285 + 1350 - 27 - 135 = 1473 across and
    // 1080 - 27 - 75.9375 = 977.0625 down.
    expect(webcam.transform.x).toBeCloseTo(1473 / 1920, 10)
    expect(webcam.transform.y).toBeCloseTo(977.0625 / 1080, 10)
    expect(webcam.transform.scaleX).toBeCloseTo(270 / 1280, 10)
    expect(webcam.transform).toEqual(
      overlayPlacementToTransform(
        webcamPart.overlayPlacement!,
        store().project.resolution,
        { width: webcamPart.width, height: webcamPart.height },
        { left: 285, top: 0, width: 1350, height: 1080, scale: 1.35 }
      )
    )
  })

  it('falls back to the whole canvas when the primary has no dimensions', () => {
    // Nothing ESCAPECRAFT writes, but IndexedDB is not type-checked: with no
    // rectangle to measure from, the canvas is the only frame there is.
    const sizeless: TakeClipPart = { ...screenPart, width: 0, height: 0 }

    store().placeTakeOnTimeline([sizeless, webcamPart])

    expect(placedClips()[1].transform).toEqual(
      overlayPlacementToTransform(
        webcamPart.overlayPlacement!,
        store().project.resolution,
        { width: webcamPart.width, height: webcamPart.height }
      )
    )
  })

  // ESCSUITE-71. An audio part has no picture, and every consequence of that
  // used to be an accident: it arrives 0x0, which happened to miss the frame
  // rectangle and happened to fall through to the default transform. Both are
  // now decisions, and `mediaType` is what states them.
  it('gives an audio part the default transform and nothing derived from a picture', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart, micPart])

    // `previewGeometry` answers no bounds for an audio clip and the renderers
    // never draw one, so this transform is never read — but `Clip.transform` is
    // a required field, so the clip carries the whole default rather than
    // nothing.
    expect(placedClips()[2].transform).toEqual({ ...DEFAULT_TRANSFORM })
  })

  it('never gives an audio part a picture transform, even one carrying a placement', () => {
    // Nothing ESCAPECRAFT writes: the placement is stored on the primary and
    // `takeImport` carries it onto the webcam part alone. IndexedDB is not
    // type-checked, though, and the question this settles is which of the two
    // fields decides — the placement or the part having no picture at all.
    const misfiled: TakeClipPart = { ...micPart, overlayPlacement: webcamPart.overlayPlacement }

    store().placeTakeOnTimeline([screenPart, misfiled])

    expect(placedClips()[1].transform).toEqual({ ...DEFAULT_TRANSFORM })
  })

  it('measures the webcam corner from the take picture, not from a part that has none', () => {
    // `takeImport` hands the primary over first, and the frame is the primary's
    // drawn rectangle. Deriving it from `parts[0]` made that contract
    // load-bearing in a second place: a take whose parts arrived in any other
    // order would measure the camera's corner against a 0x0 audio part — which
    // silently means "the whole canvas" and puts the camera in the wrong place
    // on every take whose picture does not fill the project.
    const windowScreen: TakeClipPart = { ...screenPart, width: 1000, height: 800 }

    store().placeTakeOnTimeline([micPart, windowScreen, webcamPart])

    const webcam = placedClips()[2]
    expect(webcam.transform).toEqual(
      overlayPlacementToTransform(
        webcamPart.overlayPlacement!,
        store().project.resolution,
        { width: webcamPart.width, height: webcamPart.height },
        { left: 285, top: 0, width: 1350, height: 1080, scale: 1.35 }
      )
    )
    // And the picture that is fitted is the screen, not the microphone.
    expect(placedClips()[1].transform.scaleX).toBeCloseTo(1.35, 12)
    expect(placedClips()[0].transform).toEqual({ ...DEFAULT_TRANSFORM })
  })

  it('places a take with no picture in it at all', () => {
    // The action assumes nothing about what a take contains: with no part that
    // has a frame there is no rectangle to measure, and the clips are placed
    // regardless.
    store().placeTakeOnTimeline([micPart, { ...micPart, sourceVideoId: 'system-part' }])

    expect(placedClips()).toHaveLength(2)
    expect(placedClips().map((clip) => clip.transform)).toEqual([
      { ...DEFAULT_TRANSFORM },
      { ...DEFAULT_TRANSFORM },
    ])
  })

  it('gives every part its own track, in the order it was handed them', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart, micPart])

    const tracks = placedClips().map((clip) => trackOf(clip).index)
    expect(new Set(tracks).size).toBe(3)
    expect(tracks[0]).toBeLessThan(tracks[1])
    expect(tracks[1]).toBeLessThan(tracks[2])
  })

  it('never lands a part on an empty track that is locked (ESCSUITE-84)', () => {
    // The primary goes through `findEmptyTrack`, which skips a locked row: the
    // one empty track here is locked, so the take builds its own tracks rather
    // than filling a row the user froze.
    const locked = store().project.timeline.tracks[0].id
    store().updateTrack(locked, { locked: true })
    store().clearHistory()

    store().placeTakeOnTimeline([screenPart, webcamPart])

    const [primary, webcam] = placedClips()
    expect(primary.trackId).not.toBe(locked)
    expect(webcam.trackId).not.toBe(locked)
    expect(trackOf(primary).id).not.toBe(trackOf(webcam).id)
  })

  it('appends to the end of a timeline that already holds work', () => {
    store().addClipToTimeline(
      { id: 'existing', sourceVideoId: video.id, name: 'existing', startTime: 0, endTime: 4, duration: 4 },
      undefined,
      2
    )
    store().clearHistory()

    store().placeTakeOnTimeline([screenPart, webcamPart])

    // A handoff into a session that already holds work must not land on top of
    // it: the take starts where the timeline ends (2 + 4 = 6).
    const [, screen, webcam] = placedClips()
    expect(screen.timelinePosition).toBe(6)
    expect(webcam.timelinePosition).toBe(6.5)
  })

  it('is one undo step for the whole take, and undo leaves the media alone', () => {
    const before = store().history.past.length
    const tracksBefore = store().project.timeline.tracks.length

    store().placeTakeOnTimeline([screenPart, webcamPart])

    expect(store().history.past).toHaveLength(before + 1)
    expect(placedClips()).toHaveLength(2)
    expect(store().project.timeline.tracks.length).toBeGreaterThan(tracksBefore)

    store().undo()

    // One Ctrl+Z takes the whole take off the timeline — not one part of it —
    // and the parts stay in the media library, exactly as undoing a drag from
    // the library does.
    expect(placedClips()).toHaveLength(0)
    expect(store().sourceVideos.map((v) => v.id)).toContain(video.id)
    // A take brings tracks as well as clips, so undoing it must take those back
    // too. Asserting only the clips would stay green under a refactor that
    // created the companion tracks outside the action's one `set` — which would
    // leave an orphan empty track behind on every undone handoff.
    expect(store().project.timeline.tracks).toHaveLength(tracksBefore)

    // And it is one *redo* step as well: the whole take comes back, tracks
    // included, rather than being half-restored.
    expect(store().history.future).toHaveLength(1)
    store().redo()
    expect(placedClips()).toHaveLength(2)
    expect(store().project.timeline.tracks).toHaveLength(tracksBefore + 1)
  })

  it('does nothing at all when there is nothing to place', () => {
    const before = store().history.past.length

    store().placeTakeOnTimeline([])

    // A take whose every part was missing still reaches here; it must not
    // record an undo step that undoes nothing, or add an empty track.
    expect(placedClips()).toHaveLength(0)
    expect(store().project.timeline.tracks).toHaveLength(1)
    expect(store().history.past).toHaveLength(before)
  })
})

// ESCSUITE-559 (option A): a handed-over take is fitted to the canvas the way
// "Add to timeline" fits a clip (ESCSUITE-540), and the webcam's corner is
// measured from the fitted picture, so it stays in the same corner of what the
// user recorded.
describe('placeTakeOnTimeline fits the take to the canvas (ESCSUITE-559)', () => {
  it('fits a screen take larger than the canvas: fully visible, filling one axis', () => {
    store().placeTakeOnTimeline([{ ...screenPart, width: 2560, height: 1440 }, webcamPart])

    const screen = placedClips()[0]
    expect(screen.transform).toEqual({ ...DEFAULT_TRANSFORM, scaleX: 0.75, scaleY: 0.75 })
  })

  it('fits a screen take smaller than the canvas, and a window of another shape', () => {
    store().placeTakeOnTimeline([{ ...screenPart, width: 1280, height: 720 }])
    expect(placedClips()[0].transform.scaleX).toBeCloseTo(1.5, 12)

    resetStoreForTest()
    store().placeTakeOnTimeline([{ ...screenPart, width: 1000, height: 800 }])
    // 1080 / 800 = 1.35 fills the height; 1000 x 1.35 = 1350 leaves room across.
    expect(placedClips()[0].transform.scaleX).toBeCloseTo(1.35, 12)
    expect(placedClips()[0].transform.scaleY).toBeCloseTo(1.35, 12)
  })

  it('places a single-part take not the canvas size exactly as Add to timeline would', () => {
    const large = { ...video, id: 'large', width: 2560, height: 1440 }
    store().addSourceVideo(large)
    store().addClipToTimeline({
      id: 'from-library',
      sourceVideoId: large.id,
      name: large.name,
      startTime: 0,
      endTime: 10,
      duration: 10,
    })
    const dropped = placedClips()[0]

    resetStoreForTest()
    store().clearHistory()
    store().addSourceVideo(large)
    store().placeTakeOnTimeline([
      { sourceVideoId: large.id, name: large.name, duration: 10, startOffset: 0, width: 2560, height: 1440 },
    ])
    const placed = placedClips()[0]

    expect({ ...placed, id: dropped.id, trackId: dropped.trackId }).toEqual(dropped)
  })

  it('keeps the webcam in the fitted picture’s corner, at the size a 1080p take gives it', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart])
    const from1080p = placedClips()[1]

    resetStoreForTest()
    store().placeTakeOnTimeline([{ ...screenPart, width: 2560, height: 1440 }, webcamPart])
    const from1440p = placedClips()[1]

    // 2560 x 0.75 = 1920: the fitted picture is the canvas, so the corner, the
    // size, the shape and the border are the 1080p take's. At native pixels the
    // camera was 512 px wide with its centre at 1944 — off the canvas's right edge.
    expect(from1440p.transform.x).toBeCloseTo(from1080p.transform.x, 12)
    expect(from1440p.transform.y).toBeCloseTo(from1080p.transform.y, 12)
    expect(from1440p.transform.scaleX).toBeCloseTo(from1080p.transform.scaleX, 12)
    expect(from1440p.transform.scaleY).toBeCloseTo(from1080p.transform.scaleY, 12)
    expect(from1440p.mask).toEqual(from1080p.mask)
    expect(from1440p.stroke!.width).toBeCloseTo(from1080p.stroke!.width, 15)
    // 1698/1920 across and 942/1080 down, 384/1280 of the camera's pixels.
    expect(from1440p.transform.x).toBeCloseTo(1698 / 1920, 10)
    expect(from1440p.transform.y).toBeCloseTo(942 / 1080, 10)
    expect(from1440p.transform.scaleX).toBeCloseTo(0.3, 10)
  })

  it('measures the corner from a fitted picture letterboxed top and bottom', () => {
    // A 2560x1080 ultrawide fits across at 0.75: drawn 1920x810, (1080 - 810) / 2
    // = 135 down. The recorded inset is 2560 x 20/1280 = 40, 30 once drawn, and the
    // camera is 0.2 x 1920 = 384 by 216, so its centre is 1920 - 30 - 192 = 1698
    // across and 135 + 810 - 30 - 108 = 807 down — inside the picture, not on the
    // black band below it.
    store().placeTakeOnTimeline([{ ...screenPart, width: 2560, height: 1080 }, webcamPart])

    const [screen, webcam] = placedClips()
    expect(screen.transform).toEqual({ ...DEFAULT_TRANSFORM, scaleX: 0.75, scaleY: 0.75 })
    expect(webcam.transform.x).toBeCloseTo(1698 / 1920, 10)
    expect(webcam.transform.y).toBeCloseTo(807 / 1080, 10)
    expect(webcam.transform.scaleX).toBeCloseTo(384 / 1280, 10)
  })

  it('keeps every corner of a smaller take’s webcam in the fitted picture', () => {
    // A 640x360 share fitted 3x: craft's flat 20px inset on 640 is 60 canvas px.
    const small: TakeClipPart = { ...screenPart, width: 640, height: 360 }
    for (const position of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      resetStoreForTest()
      const camera = { ...webcamPart, overlayPlacement: { position, size: 0.2, shape: 'circle' as const } }
      store().placeTakeOnTimeline([small, camera])
      const { x, y, scaleX } = placedClips()[1].transform
      const halfWidth = (1280 * scaleX) / 2
      const halfHeight = (720 * scaleX) / 2
      const left = x * 1920 - halfWidth
      const top = y * 1080 - halfHeight
      expect(1280 * scaleX).toBeCloseTo(384, 6)
      expect(position.endsWith('left') ? left : 1920 - (left + 2 * halfWidth)).toBeCloseTo(60, 6)
      expect(position.startsWith('top') ? top : 1080 - (top + 2 * halfHeight)).toBeCloseTo(60, 6)
    }
  })

  it('places a 1080p take on a 1080p canvas exactly as before', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart, micPart])

    const [screen, webcam, mic] = placedClips()
    expect(screen.transform).toEqual({ ...DEFAULT_TRANSFORM })
    expect(webcam.transform).toEqual({
      ...DEFAULT_TRANSFORM,
      x: 1698 / 1920,
      y: 942 / 1080,
      scaleX: 384 / 1280,
      scaleY: 384 / 1280,
    })
    expect(webcam.stroke).toEqual({ color: 'rgba(255, 255, 255, 0.8)', width: 3 / 1280 })
    expect(mic.transform).toEqual({ ...DEFAULT_TRANSFORM })
  })
})

// ESCSUITE-567: the marks ESCAPECRAFT recorded become timeline markers, each
// at its time from the take's start, measured from where the take lands.
describe('placeTakeOnTimeline with the take’s marks', () => {
  it('adds one marker per mark at its time in the take, named in order', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart], [1.5, 4.25])

    expect(store().markers.map((m) => [m.time, m.label])).toEqual([
      [1.5, 'Mark 1'],
      [4.25, 'Mark 2'],
    ])
    expect(new Set(store().markers.map((m) => m.id)).size).toBe(2)
  })

  it('places the markers after the work already on the timeline, among the markers already there', () => {
    store().addClipToTimeline(
      { id: 'existing', sourceVideoId: video.id, name: 'existing', startTime: 0, endTime: 4, duration: 4 },
      undefined,
      2
    )
    store().addMarker(7, 'Mine')

    store().placeTakeOnTimeline([screenPart], [0.5, 2])

    // The take starts at 6 (2 + 4).
    expect(store().markers.map((m) => [m.time, m.label])).toEqual([
      [6.5, 'Mark 1'],
      [7, 'Mine'],
      [8, 'Mark 2'],
    ])
  })

  it('adds nothing for a take without marks, or one whose parts were all lost', () => {
    store().placeTakeOnTimeline([screenPart])
    store().placeTakeOnTimeline([screenPart], [])
    store().placeTakeOnTimeline([], [3])
    expect(store().markers).toEqual([])
  })
})

// ESCSUITE-577: a take added again from the library, not only on the first
// hand-off, brings its marks as markers, measured from where the clip lands.
describe('addClipToTimeline with the take’s marks', () => {
  const clip = { id: 'again', sourceVideoId: video.id, name: 'again', startTime: 0, endTime: 4, duration: 4 }

  it('adds one marker per mark at the clip’s position plus its time, named in order', () => {
    store().addMarker(3, 'Mine')
    store().addClipToTimeline(clip, undefined, 2, [0.5, 1.75])

    expect(store().markers.map((m) => [m.time, m.label])).toEqual([
      [2.5, 'Mark 1'],
      [3, 'Mine'],
      [3.75, 'Mark 2'],
    ])
  })

  it('adds no marker without marks, or when the clip is refused', () => {
    store().addClipToTimeline(clip, undefined, 0)
    store().addClipToTimeline({ ...clip, id: 'again-2' }, undefined, 0, [])
    expect(store().markers).toEqual([])

    const track = store().project.timeline.tracks[0]
    store().updateTrack(track.id, { locked: true })
    store().addClipToTimeline({ ...clip, id: 'again-3' }, track.id, 0, [1])
    expect(store().markers).toEqual([])
  })
})

// ESCSUITE-578: the take's markers come with the take, so they go with it on
// undo and come back with it on redo. Markers are otherwise not edits, so a
// marker the user adds, renames or removes along the way is left as it is.
describe('undoing and redoing a take placed with marks', () => {
  const labels = () => store().markers.map((m) => [m.time, m.label])

  it('undo takes the take’s markers off with its clips, and redo puts them back', () => {
    store().placeTakeOnTimeline([screenPart, webcamPart], [1.5, 4.25])
    const placed = store().markers.map((m) => ({ ...m }))

    store().undo()
    expect(placedClips()).toHaveLength(0)
    expect(store().markers).toEqual([])

    store().redo()
    expect(placedClips()).toHaveLength(2)
    expect(store().markers).toEqual(placed)

    // And again: the redo leaves the step undoable the same way.
    store().undo()
    expect(store().markers).toEqual([])
  })

  it('keeps the markers that were there before the take', () => {
    store().addMarker(0.5, 'Before')

    store().placeTakeOnTimeline([screenPart], [1, 2])
    store().undo()

    expect(labels()).toEqual([[0.5, 'Before']])
  })

  it('keeps a marker the user added after the take, through the undo of a later step and of the take', () => {
    store().placeTakeOnTimeline([screenPart], [1, 2])
    store().addMarker(3, 'Mine')
    store().addClipToTimeline(
      { id: 'later', sourceVideoId: video.id, name: 'later', startTime: 0, endTime: 2, duration: 2 },
      undefined,
      10
    )

    store().undo() // the later clip
    expect(labels()).toEqual([
      [1, 'Mark 1'],
      [2, 'Mark 2'],
      [3, 'Mine'],
    ])

    store().undo() // the take
    expect(labels()).toEqual([[3, 'Mine']])

    store().redo()
    expect(labels()).toEqual([
      [1, 'Mark 1'],
      [2, 'Mark 2'],
      [3, 'Mine'],
    ])
  })

  it('undoes a deleted take marker first, then the take, and redoes both, each marker as the user last left it', () => {
    store().placeTakeOnTimeline([screenPart], [1, 2])
    const [first, second] = store().markers
    store().updateMarker(first.id, { label: 'Intro' })
    store().removeMarker(second.id)

    store().undo() // the deletion, a step of its own (ESCSUITE-732)
    expect(labels()).toEqual([[1, 'Intro'], [2, 'Mark 2']])
    store().undo() // the take
    expect(store().markers).toEqual([])

    store().redo()
    expect(labels()).toEqual([[1, 'Intro'], [2, 'Mark 2']])
    store().redo()
    expect(labels()).toEqual([[1, 'Intro']])
  })

  it('redo does not bring back a take marker that went without a step of its own', () => {
    store().placeTakeOnTimeline([screenPart], [1, 2])
    store().setMarkers(store().markers.slice(0, 1))

    store().undo()
    store().redo()
    expect(labels()).toEqual([[1, 'Mark 1']])
  })

  it('redo brings back none of the take’s markers when they were all cleared', () => {
    store().placeTakeOnTimeline([screenPart], [1, 2])
    store().clearMarkers()
    store().addMarker(3, 'Mine')

    store().undo()
    store().redo()

    expect(placedClips()).toHaveLength(1)
    expect(labels()).toEqual([[3, 'Mine']])
    const { past } = store().history
    expect(past[past.length - 1].addedMarkers).toBeUndefined()
  })

  it('undoes and redoes two takes in turn, each with its own markers, a moved one where it was moved', () => {
    store().placeTakeOnTimeline([screenPart], [1, 2])
    store().placeTakeOnTimeline([screenPart], [1, 2]) // appends at 6
    const moved = store().markers.find((m) => m.time === 7)!
    store().updateMarker(moved.id, { time: 9.5 })

    store().undo() // the second take
    expect(placedClips()).toHaveLength(1)
    expect(labels()).toEqual([
      [1, 'Mark 1'],
      [2, 'Mark 2'],
    ])

    store().undo() // the first take
    expect(placedClips()).toHaveLength(0)
    expect(store().markers).toEqual([])

    store().redo()
    expect(labels()).toEqual([
      [1, 'Mark 1'],
      [2, 'Mark 2'],
    ])

    store().redo()
    expect(placedClips()).toHaveLength(2)
    expect(labels()).toEqual([
      [1, 'Mark 1'],
      [2, 'Mark 2'],
      [8, 'Mark 2'],
      [9.5, 'Mark 1'],
    ])
  })
})

// ESCSUITE-577 with ESCSUITE-578: a take added from the library brings its
// marks the same way the hand-off does, so its undo step carries them too.
describe('undoing and redoing a take added from the library with marks', () => {
  const clip = { id: 'again', sourceVideoId: video.id, name: 'again', startTime: 0, endTime: 4, duration: 4 }
  const labels = () => store().markers.map((m) => [m.time, m.label])

  it('undo takes the clip’s markers off with it, and redo puts them back', () => {
    store().addClipToTimeline(clip, undefined, 2, [0.5, 1.75])
    const added = store().markers.map((m) => ({ ...m }))

    store().undo()
    expect(placedClips()).toHaveLength(0)
    expect(store().markers).toEqual([])

    store().redo()
    expect(placedClips()).toHaveLength(1)
    expect(store().markers).toEqual(added)

    store().undo()
    expect(store().markers).toEqual([])
  })

  it('keeps markers from before the add and ones the user added after it', () => {
    store().addMarker(1, 'Before')
    store().addClipToTimeline(clip, undefined, 2, [0.5])
    store().addMarker(5, 'After')

    store().undo()
    expect(labels()).toEqual([
      [1, 'Before'],
      [5, 'After'],
    ])

    store().redo()
    expect(labels()).toEqual([
      [1, 'Before'],
      [2.5, 'Mark 1'],
      [5, 'After'],
    ])
  })

  it('undoes a library add and a hand-off in turn, each with its own markers', () => {
    store().placeTakeOnTimeline([screenPart], [1])
    store().addClipToTimeline(clip, undefined, 10, [0.5])

    store().undo() // the library add
    expect(labels()).toEqual([[1, 'Mark 1']])

    store().undo() // the hand-off
    expect(store().markers).toEqual([])

    store().redo()
    store().redo()
    expect(labels()).toEqual([
      [1, 'Mark 1'],
      [10.5, 'Mark 1'],
    ])
  })

  it('records no markers on the entry of an add without marks, and no entry for a refused one', () => {
    store().addClipToTimeline(clip, undefined, 0)
    const { past } = store().history
    expect(past).toHaveLength(1)
    expect(past[0].addedMarkers).toBeUndefined()

    const track = store().project.timeline.tracks[0]
    store().updateTrack(track.id, { locked: true })
    const before = store().history.past.length
    store().addClipToTimeline({ ...clip, id: 'again-2' }, track.id, 0, [1])
    expect(store().history.past).toHaveLength(before)
    expect(store().markers).toEqual([])
  })
})
