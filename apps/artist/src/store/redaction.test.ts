// ESCSUITE-565: what a redaction is, and what keeps it opaque.
import { describe, it, expect } from 'vitest'
import {
  REDACTION_FILL,
  SEE_THROUGH_PRESETS,
  isOpaqueFill,
  isRedaction,
  opaqueFill,
  presetShowsThrough,
  redactionHolds,
  redactionShapeData,
  toRedaction,
} from './redaction'
import { getAnimatedValues } from '../utils/animation'
import { ANIMATION_PRESETS } from '../components/ClipEditor/clipEditorOptions'
import { DEFAULT_ANIMATION, DEFAULT_EFFECTS, DEFAULT_TRANSFORM, type Clip } from './types'
import { makeAnimation, makeClip, makeShapeData } from '../test/fixtures/clipFixtures'

function redaction(overrides: Partial<Clip> = {}): Clip {
  return makeClip({
    sourceVideoId: '',
    overlayType: 'shape',
    shapeData: makeShapeData({ redact: true, fillColor: '#000000ff', strokeWidth: 0 }),
    ...overrides,
  })
}

describe('isRedaction', () => {
  it('is a shape overlay whose data says redact: true, and nothing else', () => {
    expect(isRedaction(redaction())).toBe(true)
    expect(isRedaction(makeClip({ overlayType: 'shape', shapeData: makeShapeData() }))).toBe(false)
    // Only `true` counts: a hand-edited file's "yes" is not a redaction.
    expect(isRedaction(makeClip({ overlayType: 'shape', shapeData: { ...makeShapeData(), redact: 'yes' as unknown as boolean } }))).toBe(false)
    // A text clip carrying stray shape data is not one either.
    expect(isRedaction(makeClip({ overlayType: 'text', shapeData: makeShapeData({ redact: true }) }))).toBe(false)
    expect(isRedaction(null)).toBe(false)
    expect(isRedaction(undefined)).toBe(false)
  })
})

describe('isOpaqueFill and opaqueFill', () => {
  it('reads #RRGGBB and #RRGGBBff as opaque, any lower alpha or other form as not', () => {
    expect(isOpaqueFill('#123456')).toBe(true)
    expect(isOpaqueFill('#123456ff')).toBe(true)
    expect(isOpaqueFill('#123456FF')).toBe(true)
    expect(isOpaqueFill('#123456fe')).toBe(false)
    expect(isOpaqueFill('#12345600')).toBe(false)
    expect(isOpaqueFill('black')).toBe(false)
    expect(isOpaqueFill(undefined)).toBe(false)
  })

  it('keeps the colour and raises its alpha, or falls back to opaque black', () => {
    expect(opaqueFill('#33669980')).toBe('#336699ff')
    expect(opaqueFill('#336699')).toBe('#336699ff')
    expect(opaqueFill('rgba(1,2,3,0.5)')).toBe(REDACTION_FILL)
    expect(opaqueFill(undefined)).toBe(REDACTION_FILL)
  })
})

describe('SEE_THROUGH_PRESETS', () => {
  // The table is a summary of `utils/animation.ts`'s preset generators. Check it
  // against them: a preset is listed exactly when, somewhere in a clip, it
  // takes opacity below 1 or blur above 0, or moves or shrinks the box off the
  // place it rests (a Scale In starts at size 0, a Slide starts half a frame
  // away), so that what the box covers shows for part of the clip.
  for (const side of ['in', 'out'] as const) {
    it(`lists exactly the Animate ${side === 'in' ? 'In' : 'Out'} presets that uncover the box`, () => {
      const seeThrough = ANIMATION_PRESETS.map((p) => p.value).filter((type) => {
        const animation = {
          ...DEFAULT_ANIMATION,
          [side]: { type, duration: 1, easing: 'linear' },
        }
        for (let t = 0; t <= 4; t += 0.05) {
          const values = getAnimatedValues(t, 4, animation, DEFAULT_TRANSFORM, DEFAULT_EFFECTS)
          if (values.opacity < 1 || values.blur > 0) return true
          if (values.x !== DEFAULT_TRANSFORM.x || values.y !== DEFAULT_TRANSFORM.y) return true
          if (values.scaleX < DEFAULT_TRANSFORM.scaleX || values.scaleY < DEFAULT_TRANSFORM.scaleY) return true
        }
        return false
      })
      expect(seeThrough).toEqual(SEE_THROUGH_PRESETS[side])
    })
  }

  it('answers per side', () => {
    expect(presetShowsThrough('out', 'scale-up')).toBe(true)
    expect(presetShowsThrough('in', 'scale-up')).toBe(true)
    // Scale Down in starts at twice the box and only ever covers more.
    expect(presetShowsThrough('in', 'scale-down')).toBe(false)
    expect(presetShowsThrough('out', 'scale-down')).toBe(true)
    expect(presetShowsThrough('in', undefined)).toBe(false)
  })
})

describe('redactionHolds', () => {
  it('holds for an opaque redaction, and trivially for any other clip', () => {
    expect(redactionHolds(redaction())).toBe(true)
    expect(redactionHolds(makeClip({ transform: { ...DEFAULT_TRANSFORM, opacity: 0.1 } }))).toBe(true)
  })

  it('fails for a fill below full alpha', () => {
    expect(redactionHolds(redaction({ shapeData: makeShapeData({ redact: true, fillColor: '#000000fe' }) }))).toBe(false)
  })

  it('fails for any shape but a rectangle', () => {
    expect(redactionHolds(redaction({ shapeData: makeShapeData({ redact: true, type: 'ellipse', fillColor: '#000000' }) }))).toBe(false)
  })

  it('fails below full opacity, and with any blur of its own', () => {
    expect(redactionHolds(redaction({ transform: { ...DEFAULT_TRANSFORM, opacity: 0.99 } }))).toBe(false)
    expect(redactionHolds(redaction({ transform: { ...DEFAULT_TRANSFORM, opacity: NaN } }))).toBe(false)
    expect(redactionHolds(redaction({ effects: { blur: 0.5 } }))).toBe(false)
  })

  it('fails for a see-through preset on either side', () => {
    expect(redactionHolds(redaction({ animation: makeAnimation({ in: { type: 'fade', duration: 1, easing: 'linear' } }) }))).toBe(false)
    expect(redactionHolds(redaction({ animation: makeAnimation({ out: { type: 'scale-up', duration: 1, easing: 'linear' } }) }))).toBe(false)
    expect(redactionHolds(redaction({ animation: makeAnimation({ in: { type: 'slide-left', duration: 1, easing: 'linear' } }) }))).toBe(false)
    expect(redactionHolds(redaction({ animation: makeAnimation({ in: { type: 'scale', duration: 1, easing: 'linear' } }) }))).toBe(false)
    expect(redactionHolds(redaction({ animation: makeAnimation({ out: { type: 'pop', duration: 1, easing: 'linear' } }) }))).toBe(false)
    expect(redactionHolds(redaction({ animation: makeAnimation({ in: { type: 'scale-down', duration: 1, easing: 'linear' } }) }))).toBe(true)
  })

  it('fails for an opacity keyframe below 1 or a blur keyframe above 0', () => {
    const kf = (value: number) => [{ time: 0, value, easing: 'linear' as const }]
    expect(redactionHolds(redaction({ animation: makeAnimation({ keyframes: { opacity: kf(1) } }) }))).toBe(true)
    expect(redactionHolds(redaction({ animation: makeAnimation({ keyframes: { opacity: kf(0.5) } }) }))).toBe(false)
    expect(redactionHolds(redaction({ animation: makeAnimation({ keyframes: { blur: kf(0) } }) }))).toBe(true)
    expect(redactionHolds(redaction({ animation: makeAnimation({ keyframes: { blur: kf(2) } }) }))).toBe(false)
    expect(redactionHolds(redaction({ animation: { ...makeAnimation(), keyframes: undefined as never } }))).toBe(true)
  })

  it('reads a missing transform or effects as full opacity and no blur', () => {
    expect(redactionHolds(redaction({ transform: undefined as never, effects: undefined as never }))).toBe(true)
  })

  it('fails for a transition of its own, and holds with none or none recorded', () => {
    expect(redactionHolds(redaction({ transition: { type: 'fade', duration: 0.5 } }))).toBe(false)
    expect(redactionHolds(redaction({ transition: { type: 'wipe-left', duration: 0 } }))).toBe(false)
    expect(redactionHolds(redaction({ transition: { type: 'none', duration: 2 } }))).toBe(true)
    expect(redactionHolds(redaction({ transition: undefined as never }))).toBe(true)
    expect(redactionHolds(makeClip({ transition: { type: 'fade', duration: 0.5 } }))).toBe(true)
  })
})

describe('redactionShapeData', () => {
  it('makes an opaque rectangle with no stroke and no blur, keeping the box', () => {
    const base = makeShapeData({ type: 'blur', fillColor: '#00000000', blurAmount: 10, x: 0.3, width: 0.4 })
    expect(redactionShapeData(base)).toEqual({
      ...base,
      type: 'rectangle',
      fillColor: '#000000ff',
      strokeWidth: 0,
      blurAmount: 0,
      redact: true,
    })
  })
})

describe('toRedaction', () => {
  it('turns a blur region into an opaque redaction of the same box', () => {
    const blur = makeClip({
      sourceVideoId: '',
      name: 'Blur Region',
      overlayType: 'shape',
      shapeData: makeShapeData({ type: 'blur', fillColor: '#00000000', strokeWidth: 0, blurAmount: 10, x: 0.2, y: 0.7 }),
      transform: { ...DEFAULT_TRANSFORM, opacity: 0.4 },
      effects: { blur: 3 },
      animation: makeAnimation({
        in: { type: 'fade', duration: 1, easing: 'linear' },
        out: { type: 'slide-left', duration: 1, easing: 'linear' },
        keyframes: {
          opacity: [{ time: 0, value: 0.2, easing: 'linear' }],
          blur: [{ time: 0, value: 4, easing: 'linear' }],
          x: [{ time: 1, value: 0.4, easing: 'linear' }],
        },
      }),
    })

    const converted = toRedaction(blur)

    expect(converted.name).toBe('Redact')
    expect(converted.shapeData).toMatchObject({ type: 'rectangle', fillColor: '#000000ff', redact: true, x: 0.2, y: 0.7 })
    expect(converted.transform.opacity).toBe(1)
    expect(converted.effects.blur).toBe(0)
    expect(converted.animation?.in.type).toBe('none')
    // A Slide out would uncover what the box hides; position keyframes are the
    // user's tracking of what it hides, and stay.
    expect(converted.animation?.out.type).toBe('none')
    expect(converted.animation?.keyframes).toEqual({ x: [{ time: 1, value: 0.4, easing: 'linear' }] })
    expect(redactionHolds(converted)).toBe(true)
  })

  it('sets a see-through Animate Out back to None and keeps a safe Animate In', () => {
    const converted = toRedaction(
      makeClip({
        overlayType: 'shape',
        shapeData: makeShapeData(),
        animation: makeAnimation({
          in: { type: 'scale-down', duration: 1, easing: 'linear' },
          out: { type: 'blur', duration: 1, easing: 'linear' },
        }),
      })
    )
    expect(converted.animation?.in.type).toBe('scale-down')
    expect(converted.animation?.out.type).toBe('none')
  })

  it('drops a transition of its own', () => {
    const converted = toRedaction(
      makeClip({ overlayType: 'shape', shapeData: makeShapeData(), transition: { type: 'dissolve', duration: 1.5 } })
    )
    expect(converted.transition).toEqual({ type: 'none', duration: 1.5 })
    expect(redactionHolds(converted)).toBe(true)
  })

  it('leaves a clip with no animation without one', () => {
    const converted = toRedaction(makeClip({ overlayType: 'shape', shapeData: makeShapeData(), animation: undefined }))
    expect(converted.animation).toBeUndefined()
    expect(redactionHolds(converted)).toBe(true)
  })
})
