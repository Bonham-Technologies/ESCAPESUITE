// A take's parts stay together (ESCSUITE-355). A take recorded with CRAFT's
// separate tracks lands as one clip per part on its own row; before this
// ticket nothing tied them, so a split, a delete or a drag on the picture left
// the microphone whole and the cut speech kept playing under the wrong frames.
import { describe, it, expect, beforeEach } from 'vitest'
import { addClip, resetStoreForTest, store, video } from '../test/fixtures/projectStore'
import { captionStyleFor } from '../core/captions'
import { audioSource } from '../test/renderPreview'
import { parseProject } from './projectMigration'
import { withLinkedClips } from './linkedClips'
import type { Clip } from './types'

/** Each clip on a row as `[timelinePosition, startTime, endTime]`, in time order. */
function row(trackId: string): number[][] {
  return store()
    .project.timeline.clips.filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelinePosition - b.timelinePosition)
    .map((c) => [c.timelinePosition, c.startTime, c.endTime])
}

function clipsOn(trackId: string): Clip[] {
  return store()
    .project.timeline.clips.filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelinePosition - b.timelinePosition)
}

/** A 10 s two-part take — screen and microphone — placed at 0. */
function placeTake(micOffset = 0, micDuration = 10 - micOffset) {
  store().placeTakeOnTimeline([
    { sourceVideoId: video.id, name: 'screen', duration: 10, startOffset: 0, width: 1920, height: 1080 },
    { sourceVideoId: audioSource.id, name: 'mic', duration: micDuration, startOffset: micOffset, width: 0, height: 0, mediaType: 'audio' },
  ])
  const clips = store().project.timeline.clips
  const screen = clips.find((c) => c.name === 'screen')!
  const mic = clips.find((c) => c.name === 'mic')!
  return { screen, mic, screenRow: screen.trackId, micRow: mic.trackId }
}

beforeEach(() => {
  resetStoreForTest()
  store().addSourceVideo(audioSource)
})

describe('placing a take (ESCSUITE-355)', () => {
  it('links every part of a take to the others', () => {
    const { screen, mic } = placeTake()
    expect(screen.linkGroupId).toBeTruthy()
    expect(mic.linkGroupId).toBe(screen.linkGroupId)
  })

  it('links nothing for a take of one part', () => {
    store().placeTakeOnTimeline([
      { sourceVideoId: video.id, name: 'screen', duration: 10, startOffset: 0, width: 1920, height: 1080 },
    ])
    expect(store().project.timeline.clips[0].linkGroupId).toBeUndefined()
  })

  it('gives two takes two different links', () => {
    placeTake()
    placeTake()
    const groups = new Set(store().project.timeline.clips.map((c) => c.linkGroupId))
    expect(groups.size).toBe(2)
  })
})

describe('splitting a linked clip', () => {
  it('splits every linked clip at the same timeline time', () => {
    const { screen, screenRow, micRow } = placeTake()
    store().splitClip(screen.id, 3)
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 3, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [3, 3, 10]])
  })

  it('is one undo step', () => {
    const { screen, screenRow, micRow } = placeTake()
    store().splitClip(screen.id, 3)
    store().undo()
    expect(row(screenRow)).toEqual([[0, 0, 10]])
    expect(row(micRow)).toEqual([[0, 0, 10]])
  })

  it('links the left halves to each other and the right halves to each other', () => {
    const { screen, screenRow, micRow } = placeTake()
    store().splitClip(screen.id, 3)
    const [screenLeft, screenRight] = clipsOn(screenRow)
    const [micLeft, micRight] = clipsOn(micRow)
    expect(micLeft.linkGroupId).toBe(screenLeft.linkGroupId)
    expect(micRight.linkGroupId).toBe(screenRight.linkGroupId)
    expect(screenLeft.linkGroupId).not.toBe(screenRight.linkGroupId)
  })

  it('splits a linked clip that sits at a different offset at its own clip time', () => {
    const { screen, mic, screenRow, micRow } = placeTake()
    // The mic was captured half a second late.
    store().setClipTimelinePosition(mic.id, 0.5)
    store().splitClip(screen.id, 3)
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 3, 10]])
    expect(row(micRow)).toEqual([[0.5, 0, 2.5], [3, 2.5, 10]])
  })

  it('leaves a linked clip the cut does not cross whole, on the side it falls', () => {
    const { screen, screenRow, micRow } = placeTake()
    store().splitClip(screen.id, 3)
    const right = clipsOn(screenRow)[1]
    store().splitClip(right.id, 3) // at timeline 6
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 3, 6], [6, 6, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [3, 3, 6], [6, 6, 10]])
    const groups = clipsOn(screenRow).map((c) => c.linkGroupId)
    expect(new Set(groups).size).toBe(3)
    expect(clipsOn(micRow).map((c) => c.linkGroupId)).toEqual(groups)
  })

  it('with `alone`, splits only the clip asked for', () => {
    const { screen, screenRow, micRow } = placeTake()
    store().splitClip(screen.id, 3, true)
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 3, 10]])
    expect(row(micRow)).toEqual([[0, 0, 10]])
  })

  it('does not cut a linked clip a hair from its edge, and keeps it on its side', () => {
    store().placeTakeOnTimeline([
      { sourceVideoId: video.id, name: 'screen', duration: 10, startOffset: 0, width: 1920, height: 1080 },
      { sourceVideoId: audioSource.id, name: 'mic', duration: 6, startOffset: 2.9995, width: 0, height: 0, mediaType: 'audio' },
    ])
    const byName = (n: string) => store().project.timeline.clips.filter((c) => c.name.startsWith(n))
    store().splitClip(byName('screen')[0].id, 3)
    expect(byName('mic')).toHaveLength(1)
    const right = byName('screen').find((c) => c.timelinePosition > 0)!
    expect(byName('mic')[0].linkGroupId).toBe(right.linkGroupId)
  })

  it('leaves a linked clip on a locked track alone', () => {
    const { screen, micRow, screenRow } = placeTake()
    store().updateTrack(micRow, { locked: true })
    store().splitClip(screen.id, 3)
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 3, 10]])
    expect(row(micRow)).toEqual([[0, 0, 10]])
  })
})

describe('deleting a linked clip', () => {
  /** Split the take at 3 and 6 and return the middle screen piece. */
  function cutMiddle() {
    const take = placeTake()
    store().splitClip(take.screen.id, 3)
    store().splitClip(clipsOn(take.screenRow)[1].id, 3)
    return { ...take, middle: clipsOn(take.screenRow)[1] }
  }

  it('removes the linked segments of the other parts in one undo step', () => {
    const { middle, screenRow, micRow } = cutMiddle()
    expect(store().removeClipFromTimeline(middle.id)).toBe(true)
    expect(row(screenRow)).toEqual([[0, 0, 3], [6, 6, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [6, 6, 10]])
    store().undo()
    expect(row(micRow)).toEqual([[0, 0, 3], [3, 3, 6], [6, 6, 10]])
  })

  it('ripple deletes every linked segment and closes the gap on every row', () => {
    const { middle, screenRow, micRow } = cutMiddle()
    store().rippleDeleteClip(middle.id)
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 6, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [3, 6, 10]])
  })

  it('deletes the linked clips of a multi-selection too', () => {
    const { middle, screenRow, micRow } = cutMiddle()
    store().selectClipsInRange([middle.id])
    expect(store().deleteSelectedClips()).toBe(true)
    expect(row(screenRow)).toEqual([[0, 0, 3], [6, 6, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [6, 6, 10]])
  })

  it('with `alone`, deletes only the clip asked for', () => {
    const { middle, screenRow, micRow } = cutMiddle()
    store().removeClipFromTimeline(middle.id, true)
    expect(row(screenRow)).toEqual([[0, 0, 3], [6, 6, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [3, 3, 6], [6, 6, 10]])
  })

  it('with `alone`, ripple deletes only the clip asked for', () => {
    const { middle, screenRow, micRow } = cutMiddle()
    store().rippleDeleteClip(middle.id, true)
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 6, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [3, 3, 6], [6, 6, 10]])
  })

  it('a delete leaves a linked clip on a locked track in place', () => {
    const { middle, screenRow, micRow } = cutMiddle()
    store().updateTrack(micRow, { locked: true })
    store().removeClipFromTimeline(middle.id)
    expect(row(screenRow)).toEqual([[0, 0, 3], [6, 6, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [3, 3, 6], [6, 6, 10]])
  })

  it('a ripple delete with a linked clip on a locked track changes nothing', () => {
    // Closing the gap on one row only would put the later pieces out of step.
    const { middle, screenRow, micRow } = cutMiddle()
    store().updateTrack(micRow, { locked: true })
    store().rippleDeleteClip(middle.id)
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 3, 6], [6, 6, 10]])
    expect(row(micRow)).toEqual([[0, 0, 3], [3, 3, 6], [6, 6, 10]])
  })
})

describe('one timeline shift for a linked ripple delete (ESCSUITE-693)', () => {
  it.each([
    { part: 'screen', speed: 1 },
    { part: 'mic', speed: 1 },
    { part: 'screen', speed: 0.5 },
    { part: 'mic', speed: 2 },
  ])('deleting from the $part at $speed× keeps source offsets through undo and redo', ({ part, speed }) => {
    const { screen, screenRow, micRow } = placeTake(0.5)
    if (speed !== 1) store().setClipSpeed(screen.id, speed)
    const cut = 3 / speed
    store().splitClip(screen.id, cut)
    const before = [row(screenRow), row(micRow)]
    expect(before).toEqual([
      [[0, 0, 3], [cut, 3, 10]],
      [[0.5 / speed, 0, 2.5], [cut, 2.5, 9.5]],
    ])
    const first = clipsOn(part === 'screen' ? screenRow : micRow)[0]
    expect(store().rippleDeleteClip(first.id)).toBe(true)
    const after = [[[0, 3, 10]], [[0, 2.5, 9.5]]]
    expect([row(screenRow), row(micRow)]).toEqual(after)
    expect(store().project.timeline.duration).toBe(7 / speed)
    store().undo()
    expect([row(screenRow), row(micRow)]).toEqual(before)
    store().redo()
    expect([row(screenRow), row(micRow)]).toEqual(after)
  })

  it('moves the next take as one even when the first microphone ended early', () => {
    const { mic, screenRow, micRow } = placeTake(0.5, 6)
    const cameraRow = store().addTrack().id
    const next = { sourceVideoId: video.id, startTime: 1, endTime: 3, duration: 2, linkGroupId: 'next' }
    store().addClipToTimeline({ ...next, id: 's', name: 'screen' }, screenRow, 11)
    store().addClipToTimeline({ ...next, id: 'm', name: 'mic' }, micRow, 11.25)
    store().addClipToTimeline({ ...next, id: 'c', name: 'camera' }, cameraRow, 11.5)
    store().rippleDeleteClip(mic.id)
    expect(row(screenRow)).toEqual([[1, 1, 3]])
    expect(row(micRow)).toEqual([[1.25, 1, 3]])
    expect(row(cameraRow)).toEqual([[1.5, 1, 3]])
  })

  it('closes the picture gap even when a linked microphone runs longer', () => {
    const { mic, screenRow } = placeTake(0, 10.04)
    addClip('outro', 10, 1, screenRow)
    expect(store().rippleDeleteClip(mic.id)).toBe(true)
    expect(row(screenRow)).toEqual([[0, 0, 1]])
  })

  it('moves the right half when a split within 1 ms of the microphone end leaves it whole', () => {
    const { screen, screenRow, micRow } = placeTake(0, 3.0005)
    store().splitClip(screen.id, 3)
    expect(row(micRow)).toEqual([[0, 0, 3.0005]])
    expect(store().rippleDeleteClip(clipsOn(screenRow)[0].id)).toBe(true)
    expect(row(screenRow)).toEqual([[0, 3, 10]])
    expect(row(micRow)).toEqual([])
  })

  it.each([
    { start: 0, offset: 0.5 },
    { start: 0, offset: 0.05 },
    { start: 10, offset: 0.5 },
  ])('moves a pasted take to $start with its microphone still $offset s late', ({ start, offset }) => {
    const { screen, mic, screenRow, micRow } = placeTake(offset, 10)
    store().selectClipsInRange([screen.id, mic.id])
    if (start) store().moveSelectedClips(start, 0)
    store().copySelectedClips()
    store().setCurrentTime(start + 10)
    store().pasteClips()
    const before = [row(screenRow), row(micRow)]
    expect(before).toEqual([
      [[start, 0, 10], [start + 10, 0, 10]],
      [[start + offset, 0, 10], [start + 10 + offset, 0, 10]],
    ])
    expect(store().rippleDeleteClip(screen.id)).toBe(true)
    const after = [[[start, 0, 10]], [[expect.closeTo(start + offset, 9), 0, 10]]]
    expect([row(screenRow), row(micRow)]).toEqual(after)
    store().undo()
    expect([row(screenRow), row(micRow)]).toEqual(before)
    store().redo()
    expect([row(screenRow), row(micRow)]).toEqual(after)
  })

  it.each([10, 18])('moves both clips after a short microphone in order, with the last at %s s', (last) => {
    const { screen, micRow } = placeTake(0, 6)
    addClip('first', 7, 1, micRow)
    addClip('last', last, 1, micRow)
    expect(store().rippleDeleteClip(screen.id)).toBe(true)
    expect(row(micRow)).toEqual([[0, 0, 1], [last - 7, 0, 1]])
  })

  it('stops every mover at the tightest stationary predecessor, even between two partners on a third row', () => {
    const { screen, screenRow } = placeTake()
    const otherRow = store().addTrack().id
    for (const at of [12, 18]) {
      const part = { sourceVideoId: video.id, name: 'part', startTime: 0, endTime: 1, duration: 1, linkGroupId: String(at) }
      store().addClipToTimeline({ ...part, id: 's' + at }, screenRow, at)
      store().addClipToTimeline({ ...part, id: 'c' + at }, otherRow, at)
    }
    addClip('stationary', 15, 1, otherRow)
    expect(store().rippleDeleteClip(screen.id)).toBe(true)
    expect(row(screenRow)).toEqual([[10, 0, 1], [16, 0, 1]])
    expect(row(otherRow)).toEqual([[10, 0, 1], [15, 0, 1], [16, 0, 1]])
  })

  it('stops both halves when a linked partner on another row reaches zero first', () => {
    const { screen, screenRow, micRow } = placeTake(0.5)
    store().splitClip(screen.id, 3)
    const moved = clipsOn(micRow)[1]
    const otherRow = store().addTrack().id
    store().moveClipToTrack(moved.id, otherRow)
    store().setClipTimelinePosition(moved.id, 2.75)
    expect(store().rippleDeleteClip(clipsOn(screenRow)[0].id)).toBe(true)
    expect(row(screenRow)).toEqual([[0.25, 3, 10]])
    expect(row(otherRow)).toEqual([[0, 2.5, 9.5]])
  })

  it('stops both halves against an intro on the late microphone row', () => {
    const { screen, screenRow, micRow } = placeTake(0.5)
    store().splitClip(screen.id, 3)
    addClip('intro', 0, 0.5, micRow)
    expect(store().rippleDeleteClip(clipsOn(screenRow)[0].id)).toBe(true)
    expect(row(screenRow)).toEqual([[0.5, 3, 10]])
    expect(row(micRow)).toEqual([[0, 0, 0.5], [0.5, 2.5, 9.5]])
  })

  it('can delete an imported caption even when the preceding cue overlaps it up to the next cue', () => {
    const { trackId } = store().addCaptionCues([
      { start: 0, end: 3, text: 'earlier' },
      { start: 1, end: 3, text: 'delete' },
      { start: 3, end: 4, text: 'later' },
    ], captionStyleFor({ width: 1920, height: 1080 }))!
    expect(store().rippleDeleteClip(clipsOn(trackId)[1].id)).toBe(true)
    expect(row(trackId)).toEqual([[0, 0, 3], [3, 0, 1]])
  })

  it.each(['collision', 'locked partner', 'locked later row', 'at zero'])(
    '%s leaves the project, selection and history unchanged', (reason) => {
      const { screen, screenRow, micRow } = placeTake(0.5)
      store().splitClip(screen.id, 3)
      const first = clipsOn(screenRow)[0]
      store().setSelectedClipId(first.id)
      if (reason === 'locked partner') store().updateTrack(micRow, { locked: true })
      else {
        const moved = clipsOn(micRow)[1]
        const otherRow = store().addTrack().id
        store().moveClipToTrack(moved.id, otherRow)
        if (reason === 'collision') addClip('intro', 2, 1, otherRow)
        if (reason === 'locked later row') store().updateTrack(otherRow, { locked: true })
        if (reason === 'at zero') store().setClipTimelinePosition(moved.id, 0)
      }
      const before = store()
      expect(store().rippleDeleteClip(first.id)).toBe(false)
      expect(store().project).toBe(before.project)
      expect(store().history).toBe(before.history)
      expect(store().selectedClipId).toBe(first.id)
    }
  )

  it('Alt closes only the microphone gap, even with the picture locked', () => {
    const { screen, screenRow, micRow } = placeTake(0.5)
    store().splitClip(screen.id, 3)
    store().updateTrack(screenRow, { locked: true })
    store().rippleDeleteClip(clipsOn(micRow)[0].id, true)
    expect(row(screenRow)).toEqual([[0, 0, 3], [3, 3, 10]])
    expect(row(micRow)).toEqual([[0.5, 2.5, 9.5]])
  })
})

describe('moving a linked clip', () => {
  it('withLinkedClips adds every clip linked to one asked for', () => {
    const { screen, mic } = placeTake()
    const ids = withLinkedClips(store().project.timeline.clips, [screen.id])
    expect([...ids].sort()).toEqual([screen.id, mic.id].sort())
  })

  it('moveClips moves the clips named by one delta, as one undo step', () => {
    const { screen, mic, screenRow, micRow } = placeTake()
    store().moveClips(new Set([screen.id, mic.id]), 2, 0)
    expect(row(screenRow)).toEqual([[2, 0, 10]])
    expect(row(micRow)).toEqual([[2, 0, 10]])
    store().undo()
    expect(row(micRow)).toEqual([[0, 0, 10]])
  })
})

describe('unlinking', () => {
  it('unlinks a clip from the others, and the last one left', () => {
    const { screen, mic } = placeTake()
    expect(store().unlinkClip(screen.id)).toBe(true)
    const clips = store().project.timeline.clips
    expect(clips.find((c) => c.id === screen.id)!.linkGroupId).toBeUndefined()
    expect(clips.find((c) => c.id === mic.id)!.linkGroupId).toBeUndefined()
  })

  it('keeps the rest of a group of three linked', () => {
    store().placeTakeOnTimeline([
      { sourceVideoId: video.id, name: 'screen', duration: 10, startOffset: 0, width: 1920, height: 1080 },
      { sourceVideoId: audioSource.id, name: 'mic', duration: 10, startOffset: 0, width: 0, height: 0, mediaType: 'audio' },
      { sourceVideoId: audioSource.id, name: 'system', duration: 10, startOffset: 0, width: 0, height: 0, mediaType: 'audio' },
    ])
    const byName = (n: string) => store().project.timeline.clips.find((c) => c.name === n)!
    store().unlinkClip(byName('screen').id)
    expect(byName('screen').linkGroupId).toBeUndefined()
    expect(byName('mic').linkGroupId).toBeTruthy()
    expect(byName('mic').linkGroupId).toBe(byName('system').linkGroupId)
  })

  it('does not touch a last partner on a locked track', () => {
    const { screen, mic, micRow } = placeTake()
    store().updateTrack(micRow, { locked: true })
    expect(store().unlinkClip(screen.id)).toBe(true)
    const clips = store().project.timeline.clips
    expect(clips.find((c) => c.id === screen.id)!.linkGroupId).toBeUndefined()
    expect(clips.find((c) => c.id === mic.id)!.linkGroupId).toBe(mic.linkGroupId)
  })

  it('answers false for a clip that is not linked', () => {
    store().addClipToTimeline({ id: 'lone', sourceVideoId: video.id, name: 'lone', startTime: 0, endTime: 2, duration: 2 }, undefined, 0)
    expect(store().unlinkClip('lone')).toBe(false)
  })

  it('after unlinking, a split cuts only that clip', () => {
    const { screen, screenRow, micRow } = placeTake()
    store().unlinkClip(screen.id)
    store().splitClip(screen.id, 3)
    expect(row(screenRow)).toHaveLength(2)
    expect(row(micRow)).toEqual([[0, 0, 10]])
  })
})

describe('copies of a linked clip', () => {
  it('a duplicate is linked to nothing', () => {
    const { screen } = placeTake()
    store().duplicateClip(screen.id)
    const copy = store().project.timeline.clips.find((c) => c.name === 'screen (copy)')!
    expect(copy.linkGroupId).toBeUndefined()
  })

  it('a pasted linked pair is linked to each other, not to the originals', () => {
    const { screen, mic } = placeTake()
    store().selectClipsInRange([screen.id, mic.id])
    store().copySelectedClips()
    store().setCurrentTime(20)
    store().pasteClips()
    const pasted = store().project.timeline.clips.filter((c) => c.timelinePosition >= 20)
    expect(pasted).toHaveLength(2)
    expect(pasted[0].linkGroupId).toBeTruthy()
    expect(pasted[0].linkGroupId).toBe(pasted[1].linkGroupId)
    expect(pasted[0].linkGroupId).not.toBe(screen.linkGroupId)
  })
})

describe('saving and opening', () => {
  it('a project keeps its links through parseProject', () => {
    const { screen } = placeTake()
    const saved = JSON.parse(JSON.stringify(store().project))
    const parsed = parseProject(saved)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const groups = parsed.project.timeline.clips.map((c) => c.linkGroupId)
    expect(groups).toEqual([screen.linkGroupId, screen.linkGroupId])
  })

  it('a project with no links opens unchanged', () => {
    store().addClipToTimeline({ id: 'lone', sourceVideoId: video.id, name: 'lone', startTime: 0, endTime: 2, duration: 2 }, undefined, 0)
    const saved = JSON.parse(JSON.stringify(store().project))
    const parsed = parseProject(saved)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.project.timeline.clips[0]).not.toHaveProperty('linkGroupId')
  })

  it('refuses a link that is not a non-empty string', () => {
    const { screen } = placeTake()
    const saved = JSON.parse(JSON.stringify(store().project))
    saved.timeline.clips[0].linkGroupId = 42
    const parsed = parseProject(saved)
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.reason).toContain(saved.timeline.clips[0].id)
    expect(screen).toBeDefined()
  })
})
