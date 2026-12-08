// A software replay of a recording canvas double's call log onto real pixels
// (ESCSUITE-565).
//
// jsdom has no 2D rasteriser, and the recording double (`./canvas.ts`) keeps
// only what was called with what state. That is enough to assert *how* a frame
// was drawn, but a redaction's promise is about the *pixels*: every pixel under
// the box is the fill colour, exactly, whatever was drawn beneath it. This
// replays the calls a composited frame is made of onto an RGBA buffer, by the
// Canvas 2D rules for the subset it supports, and marks every pixel that took
// any of its value from a drawn image as `secret`.
//
// It is deliberately narrow, and conservative where it is not exact:
//
// - `fillRect` under an axis-aligned transform is rasterised exactly, by pixel
//   centre, source-over at the call's `globalAlpha` and the colour's own alpha
//   (straight alpha over an opaque destination). Under any `filter` other than
//   `none`, any other composite operation, an active `clip()`, or a rotated
//   transform it *taints* the pixels it could touch instead: they count as
//   secret, so the replay can only ever over-report a leak, never hide one.
// - `drawImage` paints its destination box with a per-pixel "secret" pattern;
//   a three-argument copy covers the whole raster.
// - Path building (`beginPath`, `rect`, `moveTo`…) paints nothing. Any other
//   painting call (`fill`, `stroke`, `fillText`, `putImageData`…) throws: a
//   scene that uses one needs this replay extended, not silently ignored.
import type { CanvasCall } from './canvas'

/** The RGBA buffer a replay produced, plus which pixels carry any of a drawn image. */
export interface Raster {
  width: number
  height: number
  /** RGBA, row-major, 0-255. */
  data: Uint8ClampedArray
  /** 1 where the pixel took any of its value from a drawn image (or a tainted draw). */
  secret: Uint8Array
}

type Matrix = [number, number, number, number, number, number]

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

/** A hex colour (`#rgb`, `#rrggbb`, `#rrggbbaa`) as straight RGBA, alpha 0-1. */
export function parseHexColour(colour: string): [number, number, number, number] {
  let hex = /^#([0-9a-f]+)$/i.exec(colour)?.[1]
  if (hex && hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
  if (!hex || (hex.length !== 6 && hex.length !== 8)) {
    throw new Error(`rasterise: unsupported fillStyle ${JSON.stringify(colour)}`)
  }
  const channel = (at: number) => parseInt(hex!.slice(at, at + 2), 16)
  return [channel(0), channel(2), channel(4), hex.length === 8 ? channel(6) / 255 : 1]
}

/** The colour a drawn image has at (x, y): any fixed, non-uniform pattern will do. */
function secretPixel(x: number, y: number): [number, number, number] {
  return [(x * 37 + y * 11) & 255, (x * 13 + y * 71) & 255, (x * 101 + y * 29) & 255]
}

const PATH_ONLY = new Set(['beginPath', 'closePath', 'moveTo', 'lineTo', 'rect', 'ellipse', 'arc', 'arcTo', 'roundRect'])
const NO_PAINT = new Set(['measureText', 'getImageData', 'setLineDash', 'clearRect'])

/** Replay `calls` onto a `width` x `height` raster that starts transparent black. */
export function rasteriseCalls(calls: readonly CanvasCall[], width: number, height: number): Raster {
  const data = new Uint8ClampedArray(width * height * 4)
  const secret = new Uint8Array(width * height)
  let matrix: Matrix = IDENTITY
  let clipped = false
  const stack: { matrix: Matrix; clipped: boolean }[] = []

  /** The device-pixel box a user-space rect covers, and whether the transform kept it axis-aligned. */
  const deviceBox = (x: number, y: number, w: number, h: number) => {
    const corners = [
      [x, y],
      [x + w, y],
      [x, y + h],
      [x + w, y + h],
    ].map(([px, py]) => [matrix[0] * px + matrix[2] * py + matrix[4], matrix[1] * px + matrix[3] * py + matrix[5]])
    const xs = corners.map((c) => c[0])
    const ys = corners.map((c) => c[1])
    return {
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      y0: Math.min(...ys),
      y1: Math.max(...ys),
      axisAligned: matrix[1] === 0 && matrix[2] === 0,
    }
  }

  /** Visit every pixel whose centre lies inside the box. */
  const eachPixel = (box: { x0: number; x1: number; y0: number; y1: number }, visit: (i: number, x: number, y: number) => void) => {
    const xStart = Math.max(0, Math.ceil(box.x0 - 0.5))
    const xEnd = Math.min(width, Math.ceil(box.x1 - 0.5))
    const yStart = Math.max(0, Math.ceil(box.y0 - 0.5))
    const yEnd = Math.min(height, Math.ceil(box.y1 - 0.5))
    for (let y = yStart; y < yEnd; y++) {
      for (let x = xStart; x < xEnd; x++) visit(y * width + x, x, y)
    }
  }

  const taint = (box: { x0: number; x1: number; y0: number; y1: number }) => {
    // Touch every pixel the call *could* reach, a pixel either side.
    eachPixel({ x0: box.x0 - 1, x1: box.x1 + 1, y0: box.y0 - 1, y1: box.y1 + 1 }, (i) => {
      secret[i] = 1
    })
  }

  for (const call of calls) {
    const { method, args, state } = call
    const exact =
      state.filter === 'none' && state.globalCompositeOperation === 'source-over' && !clipped
    switch (method) {
      case 'save':
        stack.push({ matrix, clipped })
        break
      case 'restore': {
        const previous = stack.pop()
        if (previous) ({ matrix, clipped } = previous)
        break
      }
      case 'setTransform':
        matrix = args.length >= 6 ? (args.slice(0, 6) as Matrix) : IDENTITY
        break
      case 'translate':
        matrix = multiply(matrix, [1, 0, 0, 1, args[0] as number, args[1] as number])
        break
      case 'scale':
        matrix = multiply(matrix, [args[0] as number, 0, 0, args[1] as number, 0, 0])
        break
      case 'rotate': {
        const a = args[0] as number
        matrix = multiply(matrix, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0])
        break
      }
      case 'clip':
        clipped = true
        break
      case 'fillRect': {
        const box = deviceBox(...(args as [number, number, number, number]))
        if (!exact || !box.axisAligned) {
          taint(box)
          break
        }
        const [r, g, b, a] = parseHexColour(state.fillStyle)
        const alpha = a * state.globalAlpha
        eachPixel(box, (i) => {
          const at = i * 4
          data[at] = Math.round(r * alpha + data[at] * (1 - alpha))
          data[at + 1] = Math.round(g * alpha + data[at + 1] * (1 - alpha))
          data[at + 2] = Math.round(b * alpha + data[at + 2] * (1 - alpha))
          data[at + 3] = 255
          // Only a fully opaque paint replaces what was there; anything less
          // still carries some of it.
          if (alpha >= 1) secret[i] = 0
        })
        break
      }
      case 'drawImage': {
        const box =
          args.length >= 5
            ? deviceBox(...(args.slice(-4) as [number, number, number, number]))
            : { x0: 0, x1: width, y0: 0, y1: height, axisAligned: true }
        eachPixel(box, (i, x, y) => {
          const [r, g, b] = secretPixel(x, y)
          const at = i * 4
          const alpha = state.globalAlpha
          data[at] = Math.round(r * alpha + data[at] * (1 - alpha))
          data[at + 1] = Math.round(g * alpha + data[at + 1] * (1 - alpha))
          data[at + 2] = Math.round(b * alpha + data[at + 2] * (1 - alpha))
          data[at + 3] = 255
          secret[i] = 1
        })
        if (!exact || !box.axisAligned) taint(box)
        break
      }
      default:
        if (PATH_ONLY.has(method) || NO_PAINT.has(method)) break
        throw new Error(`rasterise: unsupported call ${method}`)
    }
  }

  return { width, height, data, secret }
}

/** What the replay found inside a device-pixel box. */
export interface BoxReport {
  /** Pixels inside the box. */
  pixels: number
  /** Pixels that are not exactly `rgb` at full alpha. */
  offColour: number
  /** Pixels that carry any of a drawn image. */
  secret: number
}

/** Check every pixel whose centre lies inside `[x0, x1) x [y0, y1)` against `colour`. */
export function inspectBox(
  raster: Raster,
  box: { x0: number; x1: number; y0: number; y1: number },
  colour: string
): BoxReport {
  const [r, g, b] = parseHexColour(colour)
  const report: BoxReport = { pixels: 0, offColour: 0, secret: 0 }
  for (let y = Math.ceil(box.y0 - 0.5); y < Math.ceil(box.y1 - 0.5); y++) {
    for (let x = Math.ceil(box.x0 - 0.5); x < Math.ceil(box.x1 - 0.5); x++) {
      const i = y * raster.width + x
      const at = i * 4
      report.pixels++
      if (raster.data[at] !== r || raster.data[at + 1] !== g || raster.data[at + 2] !== b || raster.data[at + 3] !== 255) {
        report.offColour++
      }
      if (raster.secret[i]) report.secret++
    }
  }
  return report
}
