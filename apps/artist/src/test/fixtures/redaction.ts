// ESCSUITE-565: one scene, replayed through each exporter's frame, that holds
// a redaction to its promise in pixels.
//
// A full-frame media clip (the "secret") on the bottom track, and on top of it
// a redaction carrying every value that would let it show through if the
// renderer honoured them: a half-alpha fill, 20% opacity, an 8px blur of its
// own and a Fade In that starts at opacity 0. The store would refuse every one
// of those (`store/redaction.ts`); a hand-edited project file would not, and
// the renderer must draw an opaque box anyway.
//
// `expectRedactedFrame` replays the exporter's canvas calls onto pixels
// (`test/doubles/rasterise.ts`) and checks the last frame the encoder was
// handed: every pixel under the box is the fill colour exactly, and none
// carries any of the media. With `redact` off the same scene is a see-through
// tint, and the same check finds the media under it — which is what shows the
// check can fail.
import { expect } from 'vitest'
import type { Clip, Track } from '../../store/types'
import { makeAnimation, makeClip, makeShapeData, makeTrack } from './clipFixtures'
import { inspectBox, rasteriseCalls, type BoxReport } from '../doubles/rasterise'
import type { CanvasCall } from '../doubles/canvas'

/** The project, and so the exported frame, size the scene is built for. */
export const REDACTION_FRAME = { width: 640, height: 360 }

/** The fill a redaction paints: the scene's `#33669980` raised to full alpha. */
export const REDACTION_COLOUR = '#336699'

// 0.25 x 0.5 of 640 x 360, centred.
const BOX = { x0: 240, x1: 400, y0: 90, y1: 270 }

export function redactionScene(duration: number, redact = true): { clips: Clip[]; tracks: Track[] } {
  return {
    clips: [
      makeClip({ id: 'secret', duration, endTime: duration }),
      makeClip({
        id: 'redaction',
        sourceVideoId: '',
        trackId: 'track2',
        overlayType: 'shape',
        shapeData: makeShapeData({ redact, fillColor: '#33669980', strokeWidth: 0, width: 0.25, height: 0.5 }),
        transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 0.2 },
        effects: { blur: 8 },
        animation: makeAnimation({ in: { type: 'fade', duration, easing: 'linear' } }),
        duration,
        endTime: duration,
      }),
    ],
    tracks: [makeTrack(), makeTrack({ id: 'track2', index: 1 })],
  }
}

/** What the box holds in the last frame the exporter drew. */
export function lastFrameBox(calls: readonly CanvasCall[]): BoxReport {
  const raster = rasteriseCalls(calls, REDACTION_FRAME.width, REDACTION_FRAME.height)
  return inspectBox(raster, BOX, REDACTION_COLOUR)
}

/** Every pixel under the box is the fill, exactly, and none carries the media. */
export function expectRedactedFrame(calls: readonly CanvasCall[]): void {
  expect(lastFrameBox(calls)).toEqual({ pixels: 160 * 180, offColour: 0, secret: 0 })
}

/** The control: with `redact` off, the media shows through every pixel of the box. */
export function expectSeeThroughFrame(calls: readonly CanvasCall[]): void {
  const report = lastFrameBox(calls)
  expect(report.secret).toBe(report.pixels)
  expect(report.offColour).toBe(report.pixels)
}
