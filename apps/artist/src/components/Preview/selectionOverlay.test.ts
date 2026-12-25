// The selection chrome, drawn straight onto a recording canvas.
//
// The expected rectangles are built out of HANDLE_SIZE and the clip's own box
// rather than pasted in, so a change to either constant shows up here as a
// deliberate edit instead of a mystery number.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  drawMultiSelectHandles,
  drawSelectionHandles,
  type MultiSelectOverlayContext,
  type SelectionOverlayContext,
} from './selectionOverlay'
import { CHROME_COLOR } from './chromeColor'
import { HANDLE_SIZE, ROTATION_HANDLE_OFFSET } from './previewGeometry'
import {
  makeAnimation,
  makeClip,
  makeSourceVideo,
  makeTrack,
  makeTransitionInfo,
} from '../../test/fixtures/clipFixtures'
import {
  failNextGetContext,
  getCanvasContext,
  installCanvasDouble,
  uninstallCanvasDouble,
  type RecordingCanvasRenderingContext2D,
} from '../../test/doubles/canvas'
import type { Clip, Keyframe, SourceVideo } from '../../store/types'

const CANVAS_W = 1920
const CANVAS_H = 1080

/** A 400x200 source centred on the canvas: local corners at (±200, ±100). */
const source: SourceVideo = makeSourceVideo({ width: 400, height: 200 })
const HALF_W = 200
const HALF_H = 100

/** Corner handles are full size; side handles are 80% of it. */
const HALF_HANDLE = HANDLE_SIZE / 2
const SIDE_HANDLE = HANDLE_SIZE * 0.8
const HALF_SIDE = SIDE_HANDLE / 2

let canvas: HTMLCanvasElement
let ctx: RecordingCanvasRenderingContext2D

beforeEach(() => {
  installCanvasDouble()
  canvas = document.createElement('canvas')
  canvas.width = CANVAS_W
  canvas.height = CANVAS_H
  canvas.getContext('2d')
  ctx = getCanvasContext(canvas)!
})

afterEach(() => {
  uninstallCanvasDouble()
})

/** A canvas whose next getContext('2d') hands back null, as a failed one does. */
function contextlessCanvas(): HTMLCanvasElement {
  const el = document.createElement('canvas')
  el.width = CANVAS_W
  el.height = CANVAS_H
  failNextGetContext()
  return el
}

const kf = (time: number, value: number): Keyframe => ({ time, value, easing: 'linear' })

const mediaClip = (overrides: Partial<Clip> = {}): Clip =>
  makeClip({ id: 'clip1', duration: 4, ...overrides })

function selection(overrides: Partial<SelectionOverlayContext> = {}): SelectionOverlayContext {
  return {
    clips: [mediaClip()],
    tracks: [makeTrack()],
    sourceVideos: [source],
    selectedClipId: 'clip1',
    isPlaying: false,
    keyframePanelOpen: false,
    ...overrides,
  }
}

function multiSelection(
  overrides: Partial<MultiSelectOverlayContext> = {}
): MultiSelectOverlayContext {
  return {
    clips: [mediaClip()],
    tracks: [makeTrack()],
    sourceVideos: [source],
    selectedClipId: null,
    selectedClipIds: new Set(['clip1', 'clip2']),
    isPlaying: false,
    ...overrides,
  }
}

describe('drawSelectionHandles', () => {
  it('draws the bounding box, eight resize handles and the rotation handle', () => {
    drawSelectionHandles(canvas, 1, selection())

    // Into the clip's frame first: its centre, then its rotation.
    expect(ctx.argsFor('translate')).toEqual([[CANVAS_W / 2, CANVAS_H / 2]])
    expect(ctx.argsFor('rotate')).toEqual([[0]])

    const strokeRects = ctx.argsFor('strokeRect')
    const fillRects = ctx.argsFor('fillRect')
    expect(strokeRects[0]).toEqual([-HALF_W, -HALF_H, HALF_W * 2, HALF_H * 2])

    // Four corners, full size, then four sides at 80% — each filled white and
    // outlined, so the same rectangle appears in both lists.
    const corners = [
      [-HALF_W, -HALF_H],
      [HALF_W, -HALF_H],
      [-HALF_W, HALF_H],
      [HALF_W, HALF_H],
    ]
    const sides = [
      [0, -HALF_H],
      [0, HALF_H],
      [-HALF_W, 0],
      [HALF_W, 0],
    ]
    const expected = [
      ...corners.map(([x, y]) => [x - HALF_HANDLE, y - HALF_HANDLE, HANDLE_SIZE, HANDLE_SIZE]),
      ...sides.map(([x, y]) => [x - HALF_SIDE, y - HALF_SIDE, SIDE_HANDLE, SIDE_HANDLE]),
    ]
    expect(fillRects).toEqual(expected)
    expect(strokeRects.slice(1)).toEqual(expected)

    // The rotation handle hangs above the top border on a dashed leader line.
    const rotationY = -HALF_H - ROTATION_HANDLE_OFFSET
    expect(ctx.argsFor('moveTo')).toEqual([[0, -HALF_H]])
    expect(ctx.argsFor('lineTo')).toEqual([[0, rotationY]])
    expect(ctx.argsFor('arc')).toEqual([[0, rotationY, HANDLE_SIZE, 0, Math.PI * 2]])
    expect(ctx.argsFor('setLineDash')).toEqual([[[]], [[4, 4]], [[]]])

    // And the whole thing is drawn inside one save/restore pair.
    expect(ctx.argsFor('save')).toHaveLength(1)
    expect(ctx.argsFor('restore')).toHaveLength(1)
  })

  it('draws in the accent on a 2px stroke', () => {
    drawSelectionHandles(canvas, 1, selection())

    const box = ctx.stateFor('strokeRect')[0]
    expect(box.strokeStyle).toBe(CHROME_COLOR)
    expect(box.lineWidth).toBe(2)
    expect(ctx.stateFor('fillRect')[0].fillStyle).toBe('#ffffff')
  })

  it('turns the whole overlay by the clip’s rotation', () => {
    const clip = mediaClip({
      transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 90, opacity: 1 },
    })

    drawSelectionHandles(canvas, 1, selection({ clips: [clip] }))

    expect(ctx.argsFor('rotate')).toEqual([[Math.PI / 2]])
  })

  it('uses the animated box at the given time', () => {
    const clip = mediaClip({
      animation: makeAnimation({ keyframes: { x: [kf(0, 0)], scaleX: [kf(0, 2)] } }),
    })

    drawSelectionHandles(canvas, 1, selection({ clips: [clip], keyframePanelOpen: true }))

    expect(ctx.argsFor('translate')).toEqual([[0, CANVAS_H / 2]])
    expect(ctx.argsFor('strokeRect')[0]).toEqual([-HALF_W * 2, -HALF_H, HALF_W * 4, HALF_H * 2])
  })

  it('draws nothing during playback', () => {
    drawSelectionHandles(canvas, 1, selection({ isPlaying: true }))

    expect(ctx.calls).toHaveLength(0)
  })

  it('draws nothing with no selection', () => {
    drawSelectionHandles(canvas, 1, selection({ selectedClipId: null }))

    expect(ctx.calls).toHaveLength(0)
  })

  it('draws nothing when the selected id matches no clip', () => {
    drawSelectionHandles(canvas, 1, selection({ selectedClipId: 'gone' }))

    expect(ctx.calls).toHaveLength(0)
  })

  it('draws nothing around an audio clip', () => {
    const audio = makeSourceVideo({ id: 'audio1', mediaType: 'audio' })

    drawSelectionHandles(
      canvas,
      1,
      selection({
        clips: [mediaClip({ sourceVideoId: 'audio1' })],
        sourceVideos: [source, audio],
      })
    )

    expect(ctx.calls).toHaveLength(0)
  })

  it('draws nothing when the clip is not on screen at that time', () => {
    drawSelectionHandles(canvas, 1, selection({ clips: [mediaClip({ timelinePosition: 10 })] }))
    drawSelectionHandles(canvas, 10, selection({ clips: [mediaClip({ duration: 4 })] }))

    expect(ctx.calls).toHaveLength(0)
  })

  it('draws nothing when the clip’s bounds cannot be worked out', () => {
    drawSelectionHandles(canvas, 1, selection({ clips: [mediaClip({ sourceVideoId: 'missing' })] }))

    expect(ctx.calls).toHaveLength(0)
  })

  // ESCSUITE-178: a clip on a hidden track takes no picture in the frame
  // either (getClipsAtTime's own `!track || !track.visible` test), so its
  // selection box and handles no longer sit over a picture nobody can see.
  it('draws nothing for a clip on a hidden track', () => {
    drawSelectionHandles(canvas, 1, selection({ tracks: [makeTrack({ visible: false })] }))

    expect(ctx.calls).toHaveLength(0)
  })

  it('draws nothing for a clip whose track is gone', () => {
    drawSelectionHandles(canvas, 1, selection({ tracks: [] }))

    expect(ctx.calls).toHaveLength(0)
  })

  // ESCSUITE-155 (the ESCSUITE-3 review's MINOR-4): this used to draw nothing
  // at all for a keyframed clip outside keyframe mode, the one asymmetry with
  // a locked track's chrome — which is drawn in full, simply inert, whether or
  // not the track is actually locked, since this function has no way to know.
  // A keyframed clip's chrome now matches: the full box and handles, at the
  // clip's **animated** position (the same `getOverlayBounds` call the hit
  // test uses), whether or not the keyframe panel is open.
  it('draws the box for a keyframed clip at its animated position with the keyframe panel closed', () => {
    const clip = mediaClip({
      animation: makeAnimation({ keyframes: { x: [kf(0, 0)], scaleX: [kf(0, 2)] } }),
    })

    drawSelectionHandles(canvas, 1, selection({ clips: [clip], keyframePanelOpen: false }))

    // Same animated box the panel-open case above asserts — the chrome no
    // longer depends on the panel being open to appear at all.
    expect(ctx.argsFor('translate')).toEqual([[0, CANVAS_H / 2]])
    expect(ctx.argsFor('strokeRect')[0]).toEqual([-HALF_W * 2, -HALF_H, HALF_W * 4, HALF_H * 2])
  })

  it('gives up on a canvas with no 2D context', () => {
    const el = contextlessCanvas()

    expect(() => drawSelectionHandles(el, 1, selection())).not.toThrow()
    expect(getCanvasContext(el)).toBeUndefined()
  })

  it('draws the box round the cropped picture (ESCSUITE-6)', () => {
    // The clip shows the right half of a 400x200 source, so its local box is
    // 200x200 rather than 400x200 — the chrome has to agree with the picture or
    // the handles sit off the edge of what the user can see.
    drawSelectionHandles(canvas, 1, selection({
      clips: [mediaClip({ crop: { left: 0.5, top: 0, right: 0, bottom: 0 } })],
    }))

    expect(ctx.argsFor('strokeRect')[0]).toEqual([-100, -100, 200, 200])
  })
})

describe('the chrome during a transition (ESCSUITE-147)', () => {
  // The clip's last second slides out to the left, so at 3.5s its own animation
  // puts it at x 0.25 while the renderer — which suppresses the preset the
  // transition owns — draws it at the base 0.5.
  const sliding = mediaClip({
    animation: makeAnimation({ out: { type: 'slide-left', duration: 1, easing: 'linear' } }),
  })
  const transition = makeTransitionInfo({
    outgoingClip: sliding,
    incomingClip: mediaClip({ id: 'next', timelinePosition: 4 }),
  })

  it('boxes the selected clip where the transition draws it', () => {
    drawSelectionHandles(canvas, 3.5, selection({ clips: [sliding], transition }))

    expect(ctx.argsFor('translate')).toEqual([[CANVAS_W / 2, CANVAS_H / 2]])
  })

  it('boxes it at the preset’s own position when no transition owns that side', () => {
    drawSelectionHandles(canvas, 3.5, selection({ clips: [sliding] }))

    expect(ctx.argsFor('translate')).toEqual([[0.25 * CANVAS_W, CANVAS_H / 2]])
  })

  it('boxes a multi-selected clip where the transition draws it too', () => {
    drawMultiSelectHandles(
      canvas,
      3.5,
      multiSelection({ clips: [sliding], selectedClipIds: new Set(['clip1', 'other']), transition })
    )

    expect(ctx.argsFor('translate')).toEqual([[CANVAS_W / 2, CANVAS_H / 2]])
  })
})

describe('drawMultiSelectHandles', () => {
  it('draws a dashed box for every multi-selected clip', () => {
    const second = mediaClip({ id: 'clip2' })

    drawMultiSelectHandles(canvas, 1, multiSelection({ clips: [mediaClip(), second] }))

    expect(ctx.argsFor('setLineDash')).toEqual([[[6, 4]], [[6, 4]]])
    expect(ctx.argsFor('strokeRect')).toEqual([
      [-HALF_W, -HALF_H, HALF_W * 2, HALF_H * 2],
      [-HALF_W, -HALF_H, HALF_W * 2, HALF_H * 2],
    ])
    expect(ctx.stateFor('strokeRect')[0].strokeStyle).toBe(CHROME_COLOR)
    // No resize handles: a multi-selection is a box and nothing else.
    expect(ctx.argsFor('fillRect')).toHaveLength(0)
    expect(ctx.argsFor('arc')).toHaveLength(0)
  })

  it('leaves the primary selection to drawSelectionHandles', () => {
    const second = mediaClip({ id: 'clip2' })

    drawMultiSelectHandles(
      canvas,
      1,
      multiSelection({ clips: [mediaClip(), second], selectedClipId: 'clip1' })
    )

    expect(ctx.argsFor('strokeRect')).toHaveLength(1)
  })

  it('draws nothing for a selection of one or none', () => {
    drawMultiSelectHandles(canvas, 1, multiSelection({ selectedClipIds: new Set(['clip1']) }))
    drawMultiSelectHandles(canvas, 1, multiSelection({ selectedClipIds: new Set<string>() }))

    expect(ctx.calls).toHaveLength(0)
  })

  it('draws nothing during playback', () => {
    drawMultiSelectHandles(canvas, 1, multiSelection({ isPlaying: true }))

    expect(ctx.calls).toHaveLength(0)
  })

  it('skips ids with no clip, audio clips, off-screen clips and unmeasurable ones', () => {
    const audio = makeSourceVideo({ id: 'audio1', mediaType: 'audio' })

    drawMultiSelectHandles(
      canvas,
      1,
      multiSelection({
        clips: [
          mediaClip({ id: 'audio', sourceVideoId: 'audio1' }),
          mediaClip({ id: 'later', timelinePosition: 10 }),
          mediaClip({ id: 'unloaded', sourceVideoId: 'missing' }),
        ],
        sourceVideos: [source, audio],
        selectedClipIds: new Set(['gone', 'audio', 'later', 'unloaded']),
      })
    )

    expect(ctx.argsFor('strokeRect')).toHaveLength(0)
  })

  it('gives up on a canvas with no 2D context', () => {
    const el = contextlessCanvas()

    expect(() => drawMultiSelectHandles(el, 1, multiSelection())).not.toThrow()
    expect(getCanvasContext(el)).toBeUndefined()
  })

  // ESCSUITE-178: the hidden clip takes no box; its visible sibling still
  // gets one, the same way a clip with no source or one that is off screen is
  // skipped while the rest of the selection draws normally.
  it('skips a clip on a hidden track but keeps drawing its visible sibling', () => {
    const second = mediaClip({ id: 'clip2', trackId: 'hidden' })

    drawMultiSelectHandles(
      canvas,
      1,
      multiSelection({
        clips: [mediaClip(), second],
        tracks: [makeTrack(), makeTrack({ id: 'hidden', visible: false })],
      })
    )

    expect(ctx.argsFor('strokeRect')).toEqual([[-HALF_W, -HALF_H, HALF_W * 2, HALF_H * 2]])
  })

  // Review round 1, NIT 4: the single-select twin of this already has a
  // "track is gone" case (`drawSelectionHandles`' `tracks: []` test above);
  // this is its multi-select pair, so the `!track` operand is reached false
  // (the visible sibling) and true (the one whose track is simply absent)
  // in both describes, not just one.
  it('skips a clip whose track is gone but keeps drawing its visible sibling', () => {
    const second = mediaClip({ id: 'clip2', trackId: 'gone' })

    drawMultiSelectHandles(
      canvas,
      1,
      multiSelection({
        clips: [mediaClip(), second],
        tracks: [makeTrack()],
      })
    )

    expect(ctx.argsFor('strokeRect')).toEqual([[-HALF_W, -HALF_H, HALF_W * 2, HALF_H * 2]])
  })
})

// ESCSUITE-90: the chrome is a constant size on screen, so every constant that
// is a *screen* size is multiplied by the project pixels per CSS pixel the
// caller passes. Positions — corners, edges, centre — are the clip's own
// geometry and do not move. The default-scale numbers are pinned by the first
// test in each describe above, which is what proves the default unchanged.
describe('selection chrome at a screen scale', () => {
  /** A 4K project shown in a quarter-width box: four project px per CSS px. */
  const SCALE = 4

  it('scales the handles, the grip, the line width and the dashes', () => {
    drawSelectionHandles(canvas, 1, selection(), canvas, SCALE)

    // The box is where it always was; only the pen that draws it is thicker.
    const strokeRects = ctx.argsFor('strokeRect')
    expect(strokeRects[0]).toEqual([-HALF_W, -HALF_H, HALF_W * 2, HALF_H * 2])
    expect(ctx.stateFor('strokeRect').map((s) => s.lineWidth)).toEqual(
      new Array(strokeRects.length).fill(2 * SCALE)
    )

    const handle = HANDLE_SIZE * SCALE
    const side = handle * 0.8
    const corners = [
      [-HALF_W, -HALF_H],
      [HALF_W, -HALF_H],
      [-HALF_W, HALF_H],
      [HALF_W, HALF_H],
    ]
    const sides = [
      [0, -HALF_H],
      [0, HALF_H],
      [-HALF_W, 0],
      [HALF_W, 0],
    ]
    const expected = [
      ...corners.map(([x, y]) => [x - handle / 2, y - handle / 2, handle, handle]),
      ...sides.map(([x, y]) => [x - side / 2, y - side / 2, side, side]),
    ]
    expect(handle).toBe(32)
    expect(side).toBe(25.6)
    expect(ctx.argsFor('fillRect')).toEqual(expected)
    expect(strokeRects.slice(1)).toEqual(expected)

    // The grip hangs a constant distance above the box on screen, so four
    // times as many project pixels above it.
    const rotationY = -HALF_H - ROTATION_HANDLE_OFFSET * SCALE
    expect(rotationY).toBe(-HALF_H - 100)
    expect(ctx.argsFor('lineTo')).toEqual([[0, rotationY]])
    expect(ctx.argsFor('arc')).toEqual([[0, rotationY, handle, 0, Math.PI * 2]])
    expect(ctx.argsFor('setLineDash')).toEqual([[[]], [[4 * SCALE, 4 * SCALE]], [[]]])
  })

  it('scales the multi-selection box dashes and line width', () => {
    drawMultiSelectHandles(canvas, 1, multiSelection(), canvas, SCALE)

    expect(ctx.argsFor('strokeRect')).toEqual([[-HALF_W, -HALF_H, HALF_W * 2, HALF_H * 2]])
    expect(ctx.stateFor('strokeRect')[0].lineWidth).toBe(2 * SCALE)
    expect(ctx.argsFor('setLineDash')).toEqual([[[6 * SCALE, 4 * SCALE]]])
  })
})
