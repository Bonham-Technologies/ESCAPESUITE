// ESCSUITE-565: the store keeps a redaction opaque. Every action that can
// change a shape overlay's fill, opacity, blur or animation refuses a write
// that would let the picture under a redaction show through, reporting `false`
// and adding no undo entry, as the store's other guards do.
import { describe, it, expect, beforeEach } from 'vitest'
import { useEditorStore } from './projectStore'
import { addClip, resetStoreForTest, store } from '../test/fixtures/projectStore'
import type { Clip } from './types'

let id: string

const clip = (): Clip => store().project.timeline.clips.find((c) => c.id === id)!
const pastLength = () => useEditorStore.getState().history.past.length

/** `write` is refused: it reports false, the clip is untouched and no undo entry is added. */
function expectRefused(write: () => boolean) {
  const before = clip()
  const past = pastLength()
  expect(write()).toBe(false)
  expect(clip()).toBe(before)
  expect(pastLength()).toBe(past)
}

beforeEach(() => {
  resetStoreForTest()
  id = store().addShapeOverlayClip({ type: 'rectangle', redact: true })!.id
})

describe('addShapeOverlayClip with redact: true', () => {
  it('adds an opaque black rectangle named Redact, on a Redact track, and selects it', () => {
    const added = clip()
    expect(added.name).toBe('Redact')
    expect(added.shapeData).toMatchObject({
      type: 'rectangle',
      fillColor: '#000000ff',
      strokeWidth: 0,
      blurAmount: 0,
      redact: true,
    })
    expect(added.transform.opacity).toBe(1)
    expect(store().selectedClipId).toBe(id)
  })

  it('names the track it has to make Redact', () => {
    const tracksBefore = store().project.timeline.tracks.length
    let added: Clip | null = null
    // Fill whatever empty tracks the fresh project has, then one more.
    while (store().project.timeline.tracks.length === tracksBefore) {
      added = store().addShapeOverlayClip({ redact: true })
    }
    expect(store().project.timeline.tracks.find((t) => t.id === added!.trackId)?.name).toBe('Redact')
  })

  // ESCSUITE-565 (QC): an empty track below the video would hide the box
  // behind it, so with no track named a redaction goes on a track above every
  // media clip — an empty one if there is one, else a new top track.
  it('goes above every media clip, never onto an empty track below one', () => {
    resetStoreForTest()
    const bottom = store().project.timeline.tracks[0].id
    const media = store().addTrack()
    addClip('video', 0, 5, media.id)
    expect(store().project.timeline.clips.some((c) => c.trackId === bottom)).toBe(false)

    const added = store().addShapeOverlayClip({ redact: true })!
    const tracks = store().project.timeline.tracks
    const indexOf = (trackId: string) => tracks.find((t) => t.id === trackId)!.index
    expect(added.trackId).not.toBe(bottom)
    expect(indexOf(added.trackId)).toBeGreaterThan(indexOf(media.id))
    expect(tracks.find((t) => t.id === added.trackId)?.name).toBe('Redact')
  })

  it('takes an empty visible track that is already above the media', () => {
    resetStoreForTest()
    const bottom = store().project.timeline.tracks[0].id
    addClip('video', 0, 5, bottom)
    const hidden = store().addTrack()
    store().updateTrack(hidden.id, { visible: false })
    const above = store().addTrack()
    const count = store().project.timeline.tracks.length

    expect(store().addShapeOverlayClip({ redact: true })!.trackId).toBe(above.id)
    expect(store().project.timeline.tracks).toHaveLength(count)
  })

  it('leaves a blur region on the lowest empty track, as before', () => {
    resetStoreForTest()
    const bottom = store().project.timeline.tracks[0].id
    const media = store().addTrack()
    addClip('video', 0, 5, media.id)
    expect(store().addShapeOverlayClip({ type: 'blur' })!.trackId).toBe(bottom)
  })

  it('stays a rectangle, at full alpha, whatever else it is asked for', () => {
    const other = store().addShapeOverlayClip({ type: 'ellipse', fillColor: '#ff000040', redact: true })!
    expect(other.shapeData).toMatchObject({ type: 'rectangle', fillColor: '#ff0000ff', redact: true })
  })
})

describe('the opacity guard', () => {
  it('refuses opacity below 100% through updateClipTransform', () => {
    expectRefused(() => useEditorStore.getState().updateClipTransform(id, { opacity: 0.5 }))
    expectRefused(() => useEditorStore.getState().updateClipTransform(id, { x: 0.2, opacity: 0.99 }))
  })

  it('refuses it through updateClip too', () => {
    expectRefused(() => useEditorStore.getState().updateClip(id, { transform: { ...clip().transform, opacity: 0 } }))
  })

  it('still lands a move, or a write of 100%', () => {
    expect(store().updateClipTransform(id, { x: 0.2, opacity: 1 })).toBe(true)
    expect(clip().transform.x).toBe(0.2)
  })

  it('refuses an opacity keyframe below 100%, and lands one at 100%', () => {
    expectRefused(() => useEditorStore.getState().setClipKeyframe(id, 'opacity', { time: 1, value: 0.4, easing: 'linear' }))
    expectRefused(() => useEditorStore.getState().setClipKeyframe(id, 'opacity', { time: 1, value: NaN, easing: 'linear' }))
    expect(store().setClipKeyframe(id, 'opacity', { time: 1, value: 1, easing: 'linear' })).toBe(true)
    expect(clip().animation?.keyframes.opacity?.every((k) => k.value === 1)).toBe(true)
  })

  it('refuses opacity keyframes written whole through updateClipAnimation', () => {
    expectRefused(() =>
      useEditorStore.getState().updateClipAnimation(id, {
        keyframes: { opacity: [{ time: 0, value: 0.3, easing: 'linear' }] },
      })
    )
  })

  it('refuses a fade or blur preset on either side, and lands Scale Down in', () => {
    expectRefused(() => useEditorStore.getState().updateClipAnimation(id, { in: { type: 'fade', duration: 0.5, easing: 'linear' } }))
    expectRefused(() => useEditorStore.getState().updateClipAnimation(id, { out: { type: 'blur', duration: 0.5, easing: 'linear' } }))
    expectRefused(() => useEditorStore.getState().updateClipAnimation(id, { out: { type: 'scale-up', duration: 0.5, easing: 'linear' } }))
    expect(store().updateClipAnimation(id, { in: { type: 'scale-down', duration: 0.5, easing: 'linear' } })).toBe(true)
  })

  // A Scale or Pop in starts the box at size 0 and a Slide starts it half a
  // frame away: for that part of the clip what it hides is on screen.
  it('refuses a preset that slides or shrinks the box off what it hides', () => {
    expectRefused(() => useEditorStore.getState().updateClipAnimation(id, { in: { type: 'scale', duration: 0.5, easing: 'linear' } }))
    expectRefused(() => useEditorStore.getState().updateClipAnimation(id, { in: { type: 'pop', duration: 0.5, easing: 'linear' } }))
    expectRefused(() => useEditorStore.getState().updateClipAnimation(id, { in: { type: 'slide-left', duration: 0.5, easing: 'linear' } }))
    expectRefused(() => useEditorStore.getState().updateClipAnimation(id, { out: { type: 'slide-down', duration: 0.5, easing: 'linear' } }))
    expectRefused(() => useEditorStore.getState().updateClipAnimation(id, { out: { type: 'scale-down', duration: 0.5, easing: 'linear' } }))
  })
})

describe('the fill guard', () => {
  it('refuses a fill below full alpha, and "no fill"', () => {
    expectRefused(() => useEditorStore.getState().updateShapeOverlayData(id, { fillColor: '#00000080' }))
    expectRefused(() => useEditorStore.getState().updateShapeOverlayData(id, { fillColor: '#00000000' }))
  })

  it('lands a new opaque colour, keeping the name', () => {
    expect(store().updateShapeOverlayData(id, { fillColor: '#336699ff' })).toBe(true)
    expect(clip().shapeData?.fillColor).toBe('#336699ff')
    expect(store().updateShapeOverlayData(id, { type: 'rectangle' })).toBe(true)
    expect(clip().name).toBe('Redact')
  })

  it('refuses turning it into another shape', () => {
    expectRefused(() => useEditorStore.getState().updateShapeOverlayData(id, { type: 'ellipse' }))
  })
})

describe('the blur guard', () => {
  it('refuses a blur of its own, static or keyframed', () => {
    expectRefused(() => useEditorStore.getState().updateClipEffects(id, { blur: 2 }))
    expectRefused(() => useEditorStore.getState().setClipKeyframe(id, 'blur', { time: 1, value: 3, easing: 'linear' }))
    expect(store().setClipKeyframe(id, 'blur', { time: 1, value: 0, easing: 'linear' })).toBe(true)
  })
})

// ESCSUITE-565 (QC): a redaction never takes part in a transition, which the
// frame loops would otherwise draw over it. The inspector shows no transition
// section for an overlay; the store holds the rule for any other caller.
describe('the transition guard', () => {
  it('refuses a transition on a redaction, through updateClipTransition or updateClip', () => {
    expectRefused(() => useEditorStore.getState().updateClipTransition(id, { type: 'fade' }))
    expectRefused(() => useEditorStore.getState().updateClip(id, { transition: { type: 'dissolve', duration: 1 } }))
  })

  it('still lands a write that keeps it at None', () => {
    expect(store().updateClipTransition(id, { duration: 1 })).toBe(true)
    expect(clip().transition).toEqual({ type: 'none', duration: 1 })
  })
})

describe('other shapes are untouched by the guards', () => {
  it('lets a plain rectangle go half transparent, blurred and faded', () => {
    id = store().addShapeOverlayClip({ type: 'rectangle' })!.id
    expect(store().updateClipTransform(id, { opacity: 0.5 })).toBe(true)
    expect(store().updateShapeOverlayData(id, { fillColor: '#00000080' })).toBe(true)
    expect(store().updateClipEffects(id, { blur: 2 })).toBe(true)
    expect(store().setClipKeyframe(id, 'opacity', { time: 1, value: 0.2, easing: 'linear' })).toBe(true)
    expect(store().updateClipAnimation(id, { in: { type: 'fade', duration: 0.5, easing: 'linear' } })).toBe(true)
    expect(store().updateClipTransition(id, { type: 'fade' })).toBe(true)
  })

  it('refuses making a see-through shape a redaction by writing the flag alone', () => {
    id = store().addShapeOverlayClip({ type: 'rectangle', fillColor: '#00000080' })!.id
    expectRefused(() => useEditorStore.getState().updateShapeOverlayData(id, { redact: true }))
  })
})

describe('convertToRedaction', () => {
  it('turns a blur region into an opaque redaction of the same box, as one undo step', () => {
    id = store().addShapeOverlayClip({ type: 'blur', x: 0.3, y: 0.6 })!.id
    store().updateClipTransform(id, { opacity: 0.5 })
    const past = pastLength()

    expect(store().convertToRedaction(id)).toBe(true)

    expect(clip()).toMatchObject({
      name: 'Redact',
      shapeData: { type: 'rectangle', fillColor: '#000000ff', redact: true, x: 0.3, y: 0.6 },
      transform: { opacity: 1 },
    })
    expect(pastLength()).toBe(past + 1)

    store().undo()
    expect(clip().shapeData?.type).toBe('blur')
  })

  it('refuses a clip that is already a redaction, is not a shape, or does not exist', () => {
    expectRefused(() => useEditorStore.getState().convertToRedaction(id))
    const text = store().addTextOverlayClip()!
    expect(store().convertToRedaction(text.id)).toBe(false)
    expect(store().convertToRedaction('nope')).toBe(false)
  })

  it('refuses a clip on a locked track', () => {
    id = store().addShapeOverlayClip({ type: 'blur' })!.id
    store().updateTrack(clip().trackId, { locked: true })
    expectRefused(() => useEditorStore.getState().convertToRedaction(id))
  })
})
