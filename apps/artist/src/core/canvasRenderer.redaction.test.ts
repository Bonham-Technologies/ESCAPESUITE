// ESCSUITE-565: a redaction is one opaque, solid box. The renderer function
// tested here is the one every pipeline draws a shape overlay through — the
// preview (`components/Preview/drawFrame.ts`), the MP4 exporter's frame loop
// (`exportMP4.ts`) and the frame pass WebM and GIF share (`elementFrames.ts`) —
// so what it paints is what each encoder is handed. The per-exporter tests
// (`exportMP4.test.ts`, `exportWebM.test.ts`, `exportGIF.test.ts`) replay each
// exporter's own frame through the same pixel check.
import { describe, it, expect, beforeEach } from 'vitest'
import { drawShapeOverlayToCanvasAnimated, shapeBlursBackground } from './canvasRenderer'
import { createRecordingContext, type RecordingCanvasRenderingContext2D } from '../test/doubles/canvas'
import { inspectBox, rasteriseCalls } from '../test/doubles/rasterise'
import { makeAnimated, makeShapeData } from '../test/fixtures/clipFixtures'

const W = 64
const H = 36

let ctx: RecordingCanvasRenderingContext2D
const draw2d = () => ctx as unknown as CanvasRenderingContext2D

beforeEach(() => {
  ctx = createRecordingContext()
})

/** A frame: something secret over the whole canvas, then the shape on top. */
function drawOverSecret(shape = makeShapeData(), animated = makeAnimated()) {
  ctx.fillStyle = '#000000'
  draw2d().fillRect(0, 0, W, H)
  draw2d().drawImage({} as CanvasImageSource, 0, 0, W, H, 0, 0, W, H)
  drawShapeOverlayToCanvasAnimated(draw2d(), shape, W, H, animated, document.createElement('canvas'))
  return rasteriseCalls(ctx.calls, W, H)
}

// The shape's box: 0.25 x 0.5 of 64 x 36, centred — x 24..40, y 9..27.
const BOX = { x0: 24, x1: 40, y0: 9, y1: 27 }

/** What every test below throws at the box: everything that would let the picture show through. */
const HOSTILE = makeAnimated({ opacity: 0.2, blur: 8 })

describe('drawShapeOverlayToCanvasAnimated with a redaction', () => {
  it('paints every pixel under the box with the fill colour, exactly, whatever the animation says', () => {
    const raster = drawOverSecret(
      makeShapeData({ redact: true, fillColor: '#33669980', strokeWidth: 6, blurAmount: 12 }),
      HOSTILE
    )

    expect(inspectBox(raster, BOX, '#336699')).toEqual({ pixels: 16 * 18, offColour: 0, secret: 0 })
  })

  it('is what a plain rectangle with the same values is not (the check can fail)', () => {
    const raster = drawOverSecret(makeShapeData({ fillColor: '#33669980', strokeWidth: 0 }), HOSTILE)

    const report = inspectBox(raster, BOX, '#336699')
    expect(report.secret).toBe(report.pixels)
  })

  it('draws one fill at full opacity, with no filter, no stroke and no capture of what is under it', () => {
    drawShapeOverlayToCanvasAnimated(
      draw2d(),
      makeShapeData({ redact: true, fillColor: '#ff000000', strokeWidth: 6, blurAmount: 12 }),
      W,
      H,
      HOSTILE,
      document.createElement('canvas')
    )

    expect(ctx.calls.map((c) => c.method)).toEqual(['save', 'fillRect', 'restore'])
    expect(ctx.stateFor('fillRect')[0]).toMatchObject({
      globalAlpha: 1,
      filter: 'none',
      globalCompositeOperation: 'source-over',
      fillStyle: '#ff0000ff',
    })
  })

  it('ignores a composite operation and a filter the caller left on the context', () => {
    ctx.globalCompositeOperation = 'difference'
    ctx.filter = 'blur(4px)'
    ctx.globalAlpha = 0.5

    drawShapeOverlayToCanvasAnimated(draw2d(), makeShapeData({ redact: true }), W, H, makeAnimated())

    expect(ctx.stateFor('fillRect')[0]).toMatchObject({
      globalAlpha: 1,
      filter: 'none',
      globalCompositeOperation: 'source-over',
    })
    // …and leaves the caller's state as it found it.
    expect(ctx.globalCompositeOperation).toBe('difference')
  })

  it('falls back to opaque black for a fill that is not a hex colour', () => {
    drawShapeOverlayToCanvasAnimated(draw2d(), makeShapeData({ redact: true, fillColor: 'rgba(0,0,0,0)' }), W, H, makeAnimated())

    expect(ctx.stateFor('fillRect')[0].fillStyle).toBe('#000000ff')
  })

  it('rotates about the box centre, still opaque', () => {
    drawShapeOverlayToCanvasAnimated(draw2d(), makeShapeData({ redact: true }), W, H, makeAnimated({ rotation: 90 }))

    expect(ctx.argsFor('translate')).toEqual([[32, 18], [-32, -18]])
    expect(ctx.argsFor('rotate')).toEqual([[Math.PI / 2]])
    expect(ctx.stateFor('fillRect')[0].globalAlpha).toBe(1)
  })

  it('asks for no background capture, whatever its blur amount', () => {
    expect(shapeBlursBackground(makeShapeData({ redact: true, blurAmount: 12 }))).toBe(false)
    expect(shapeBlursBackground(makeShapeData({ blurAmount: 12 }))).toBe(true)
  })
})
