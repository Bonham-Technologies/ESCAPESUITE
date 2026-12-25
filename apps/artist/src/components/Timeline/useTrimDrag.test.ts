// The trim gesture's lifecycle: what it binds, what it writes, what it ripples.
//
// A trim differs from a clip drag in that it commits continuously — every
// mousemove is a store write — so these tests watch `trimClip` rather than a
// preview, and they watch that the origin recorded on mousedown is what the
// arithmetic measures against, not the clip's live values. Since ESCSUITE-110
// review round 1, that origin travels all the way to the store on every move
// (`ORIGIN` below), not just the geometry `computeTrimUpdate` reads from it —
// see "gesture safety" further down for why.
//
// The trailing `skipHistory` those argument assertions carry is ESCSUITE-77's:
// the gesture's first write pushes the undo entry (`false`) and every write
// after it skips (`true`), so a whole trim is one undo step. The last describe
// block below is the rule itself.
//
// The scene is the real store: clip1 on track A, at 2s on the timeline, playing
// the first two seconds of a 30s source. The track container's left edge is at
// client X 100 and the scale is 50px per second, so client X 225 is 2.5s.
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type React from 'react'
import { useTrimDrag, type TrimDragDeps } from './useTrimDrag'
import { useEditorStore } from '../../store/projectStore'
import { getClipsAtTime } from '../../store/clipQueries'
import { canMoveSelectedClips, wouldOverlap } from '../../store/timelineSnapping'
import { addClip, resetStoreForTest, store, video } from '../../test/fixtures/projectStore'
import { setRect } from '../../test/doubles/layout'

/** The timeline's default scale: one second is 50px at zoom 1. */
const PPS = 50
/** Client X of the track container's left edge — the timeline's t=0. */
const LEFT = 100

let addListener: MockInstance
let removeListener: MockInstance
let containerRef: { current: HTMLDivElement | null }
let trackA: string
let gestureJustFinished: { current: boolean }
let actions: Pick<TrimDragDeps, 'setSelectedClipId' | 'trimClip' | 'shiftClipsAfter' | 'setClipTimelinePosition'>

/** clip1's trim origin at the start of every test below: no animation, so `trimClip` never rebases one. */
const ORIGIN = { startTime: 0, endTime: 2, timelinePosition: 2, animation: undefined }

beforeEach(() => {
  resetStoreForTest()
  gestureJustFinished = { current: false }
  addListener = vi.spyOn(document, 'addEventListener')
  removeListener = vi.spyOn(document, 'removeEventListener')

  trackA = useEditorStore.getState().project.timeline.tracks[0].id
  addClip('clip1', 2, 2, trackA)
  addClip('clip2', 6, 2, trackA)

  const container = document.createElement('div')
  setRect(container, { left: LEFT, top: 0, width: 800, height: 200 })
  document.body.appendChild(container)
  containerRef = { current: container }

  const state = useEditorStore.getState()
  actions = {
    setSelectedClipId: vi.fn(state.setSelectedClipId),
    trimClip: vi.fn(state.trimClip),
    shiftClipsAfter: vi.fn(state.shiftClipsAfter),
    setClipTimelinePosition: vi.fn(state.setClipTimelinePosition),
  }
})

afterEach(() => {
  addListener.mockRestore()
  removeListener.mockRestore()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

/** The hook's inputs, read fresh from the store on every render. */
const deps = (): TrimDragDeps => {
  const state = useEditorStore.getState()
  return {
    trackContainerRef: containerRef,
    pixelsPerSecond: PPS,
    clips: state.project.timeline.clips,
    sourceVideos: state.sourceVideos,
    tracks: state.project.timeline.tracks,
    activeTool: state.activeTool,
    gestureJustFinished,
    ...actions,
  }
}

/**
 * Mount the hook the way `Timeline` holds it: subscribed to the clips, so a
 * store write during a gesture re-renders and hands the effect a fresh closure
 * — which is what lets the release read what the moves wrote.
 */
const mountTrim = () =>
  renderHook(() => {
    useEditorStore((state) => state.project.timeline.clips)
    return useTrimDrag(deps())
  })

/** How many mouse listeners the hook currently holds on the document. */
const isMouse = (call: unknown[]) => call[0] === 'mousemove' || call[0] === 'mouseup'
const bound = (): number =>
  addListener.mock.calls.filter(isMouse).length - removeListener.mock.calls.filter(isMouse).length

const theClip = (id: string) =>
  useEditorStore.getState().project.timeline.clips.find((c) => c.id === id)!

/** A mousedown on a trim handle. */
function press(): { event: React.MouseEvent; stopPropagation: MockInstance; preventDefault: MockInstance } {
  const stopPropagation = vi.fn()
  const preventDefault = vi.fn()
  return {
    event: { stopPropagation, preventDefault } as unknown as React.MouseEvent,
    stopPropagation,
    preventDefault,
  }
}

/** Take hold of clip1's `edge` handle and let the effect bind. */
function grabEdge(
  result: { current: ReturnType<typeof useTrimDrag> },
  edge: 'start' | 'end',
  clipId = 'clip1'
) {
  const { event, stopPropagation, preventDefault } = press()
  act(() => {
    result.current.handleTrimMouseDown(event, theClip(clipId), edge)
  })
  return { stopPropagation, preventDefault }
}

/** Move the pointer to a time on the timeline. */
const moveTo = (seconds: number) =>
  act(() => {
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: LEFT + seconds * PPS }))
  })

const release = () =>
  act(() => {
    document.dispatchEvent(new MouseEvent('mouseup'))
  })

describe('useTrimDrag starting a trim', () => {
  it('records the clip as it stood when the edge was grabbed', () => {
    const { result } = mountTrim()

    const { stopPropagation, preventDefault } = grabEdge(result, 'start')

    expect(result.current.trimState).toEqual({
      clipId: 'clip1',
      edge: 'start',
      origin: { startTime: 0, endTime: 2, timelinePosition: 2 },
    })
    expect(stopPropagation).toHaveBeenCalled()
    expect(preventDefault).toHaveBeenCalled()
  })

  it('selects the clip being trimmed', () => {
    const { result } = mountTrim()

    grabEdge(result, 'end')

    expect(actions.setSelectedClipId).toHaveBeenCalledWith('clip1')
    expect(useEditorStore.getState().selectedClipId).toBe('clip1')
  })

  it('binds the gesture to the document and gives it back on release', () => {
    const { result } = mountTrim()

    grabEdge(result, 'start')
    expect(bound()).toBe(2)

    release()

    expect(bound()).toBe(0)
    expect(result.current.trimState).toBeNull()
  })

  it('gives the listeners back when the timeline unmounts mid-trim', () => {
    const { result, unmount } = mountTrim()
    grabEdge(result, 'start')

    unmount()

    expect(bound()).toBe(0)
  })

  it('refuses to trim a clip on a locked track', () => {
    store().updateTrack(trackA, { locked: true })
    const { result } = mountTrim()

    grabEdge(result, 'start')

    expect(result.current.trimState).toBeNull()
    expect(actions.setSelectedClipId).not.toHaveBeenCalled()
    expect(bound()).toBe(0)
  })
})

describe('useTrimDrag following the pointer', () => {
  it('takes the start edge into the source, moving the clip with it', () => {
    const { result } = mountTrim()
    grabEdge(result, 'start')

    moveTo(2.5)

    expect(actions.trimClip).toHaveBeenCalledWith('clip1', 'start', {
      startTime: 0.5,
      timelinePosition: 2.5,
    }, ORIGIN, false)
    expect(theClip('clip1').duration).toBe(1.5)
  })

  it('will not take the start edge past the beginning of the source', () => {
    const { result } = mountTrim()
    grabEdge(result, 'start')

    // Out past the source's own beginning on the opening move. The clamp holds
    // the clip exactly where it already sits, so there is nothing to write and
    // the no-op gate refuses it rather than re-rendering for an unchanged clip.
    moveTo(1)
    expect(actions.trimClip).not.toHaveBeenCalled()

    // Into the source and back out past its beginning: the clamped values now
    // differ from the clip's, so the write lands — and it is still the limit,
    // not the two seconds of source the pointer asked to reveal.
    moveTo(2.5)
    moveTo(1)

    expect(actions.trimClip).toHaveBeenLastCalledWith('clip1', 'start', {
      startTime: 0,
      timelinePosition: 2,
    }, ORIGIN, true)
    expect(theClip('clip1')).toMatchObject({ startTime: 0, timelinePosition: 2, duration: 2 })
  })

  it('takes the end edge out into the rest of the source', () => {
    const { result } = mountTrim()
    grabEdge(result, 'end')

    moveTo(5)

    expect(actions.trimClip).toHaveBeenCalledWith('clip1', 'end', { endTime: 3 }, ORIGIN, false)
    expect(theClip('clip1').duration).toBe(3)
  })

  it('measures the start edge from where the gesture began, not from the last frame', () => {
    const { result } = mountTrim()
    grabEdge(result, 'start')

    moveTo(2.5)
    moveTo(2.25)

    // The second write of the gesture, so it skips history — the first one
    // pushed the entry the whole trim undoes to.
    expect(actions.trimClip).toHaveBeenLastCalledWith('clip1', 'start', {
      startTime: 0.25,
      timelinePosition: 2.25,
    }, ORIGIN, true)
  })

  it('writes nothing when the clip has no source to trim against', () => {
    act(() => {
      store().updateClip('clip1', { sourceVideoId: 'gone' })
    })
    const { result } = mountTrim()
    grabEdge(result, 'start')

    moveTo(2.5)

    expect(actions.trimClip).not.toHaveBeenCalled()
  })

  it('writes nothing once the track area has gone', () => {
    const { result } = mountTrim()
    grabEdge(result, 'start')
    containerRef.current = null

    moveTo(2.5)

    expect(actions.trimClip).not.toHaveBeenCalled()
  })

  it('writes nothing when the clip has left the timeline mid-trim', () => {
    const { result } = mountTrim()
    grabEdge(result, 'start')
    act(() => {
      store().removeClipFromTimeline('clip1')
    })

    moveTo(2.5)

    expect(actions.trimClip).not.toHaveBeenCalled()
  })
})

// ESCSUITE-110 review round 1 (MAJOR 1): the store rebases a trimmed clip's
// animation from `origin.animation`, never from the clip's current one, so a
// whole gesture's overshoot-and-return is exact. That guarantee depends on
// this hook capturing the origin once, on mousedown, and handing the SAME
// object to every move — these tests are the hook's half of that contract,
// with the store's half (the actual rebase arithmetic) in
// `store/projectStore.timeline.test.ts`'s "gesture safety" tests.
describe("useTrimDrag's origin carries the animation the clip had at mousedown", () => {
  const animatedTrack = {
    keyframes: {
      x: [
        { time: 0, value: 0, easing: 'linear' as const },
        { time: 1.5, value: 1, easing: 'linear' as const },
      ],
    },
  }

  it('captures it at mousedown', () => {
    store().updateClipAnimation('clip1', animatedTrack)
    const startingAnimation = theClip('clip1').animation
    const { result } = mountTrim()

    grabEdge(result, 'end')

    expect(result.current.trimState?.origin.animation).toBe(startingAnimation)
  })

  it('hands the SAME origin to every move of the gesture, even after the store has rebased the live clip', () => {
    store().updateClipAnimation('clip1', animatedTrack)
    const { result } = mountTrim()
    grabEdge(result, 'end')
    const origin = result.current.trimState?.origin

    // Move 1 shrinks clip1 past its own keyframe at 1.5s, so the STORE's
    // rebase already leaves the live clip's animation different from
    // `origin.animation` by the second move — the exact condition that made
    // the pre-round-1 version compound the crop.
    moveTo(2.2)
    moveTo(2.4)

    expect(actions.trimClip).toHaveBeenNthCalledWith(1, 'clip1', 'end', expect.anything(), origin, false)
    expect(actions.trimClip).toHaveBeenNthCalledWith(2, 'clip1', 'end', expect.anything(), origin, true)
    // Sanity: the gesture really did rebase the live clip away from the
    // origin's animation, so the assertions above are not passing vacuously.
    expect(theClip('clip1').animation?.keyframes.x).not.toEqual(origin?.animation?.keyframes.x)
  })
})

describe('useTrimDrag ripple', () => {
  it('pushes the clips after a lengthened clip out of its way', () => {
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'end')
    moveTo(5)

    release()

    // The clip's end moved from 4s to 5s, so everything after 4s follows it.
    // `true`: the shift is part of the trim that produced it, whose first
    // mousemove already pushed the entry both halves undo to (ESCSUITE-77).
    expect(actions.shiftClipsAfter).toHaveBeenCalledWith(trackA, 4, 1, true)
    expect(theClip('clip2').timelinePosition).toBe(7)
  })

  it('shifts only the trimmed clip’s own row, so a locked neighbouring row is never reached (ESCSUITE-82 pin)', () => {
    // Not a fix — a pin, and of the row scope rather than of the lock: the
    // assertion would pass with track B unlocked too, because `shiftClipsAfter`
    // is asked for the trimmed clip's own row and nothing else. Together with
    // the mousedown guard (a trim cannot start on a locked row) that is why a
    // ripple never reaches a locked row's clips. ESCSUITE-82 was filed believing
    // it could; this is the evidence that corrected it.
    const trackB = store().addTrack('Track 2').id
    addClip('clip3', 6, 2, trackB)
    store().updateTrack(trackB, { locked: true })
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'end')
    moveTo(5)

    release()

    expect(actions.shiftClipsAfter).toHaveBeenCalledWith(trackA, 4, 1, true)
    expect(theClip('clip2').timelinePosition).toBe(7)
    expect(theClip('clip3')).toMatchObject({ trackId: trackB, timelinePosition: 6 })
  })

  // ESCSUITE-386: the start edge ripples too. Its trim moves the clip's front,
  // and the release puts the front back where it was and shifts the later clips
  // by what the trim took off (or added to) the head.
  it('closes the gap a ripple start trim leaves: the clip keeps its start and the clips after it move up', () => {
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'start')
    moveTo(2.5)
    expect(theClip('clip1')).toMatchObject({ timelinePosition: 2.5, startTime: 0.5 })

    release()

    // Half a second off clip1's head: it still starts at 2s, now ends at 3.5s,
    // and clip2 moves from 6s to 5.5s.
    expect(theClip('clip1')).toMatchObject({ timelinePosition: 2, startTime: 0.5, endTime: 2, duration: 1.5 })
    expect(actions.shiftClipsAfter).toHaveBeenCalledWith(trackA, 4, -0.5, true)
    expect(theClip('clip2').timelinePosition).toBe(5.5)
  })

  it('pushes the clips after a ripple start trim that lengthened the head out of its way', () => {
    act(() => {
      store().updateClip('clip1', { startTime: 1, endTime: 3 })
    })
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'start')
    moveTo(1)

    release()

    expect(theClip('clip1')).toMatchObject({ timelinePosition: 2, startTime: 0, endTime: 3, duration: 3 })
    expect(theClip('clip2').timelinePosition).toBe(7)
  })

  it('shifts nothing when the trim left the clip’s length unchanged', () => {
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'end')

    release()

    expect(actions.shiftClipsAfter).not.toHaveBeenCalled()
  })

  it('shifts nothing when the clip has left the timeline mid-trim', () => {
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'end')
    moveTo(5)
    act(() => {
      store().removeClipFromTimeline('clip1')
    })

    release()

    expect(actions.shiftClipsAfter).not.toHaveBeenCalled()
    expect(result.current.trimState).toBeNull()
  })

  it('leaves the clips after a trim alone with any other tool', () => {
    const { result } = mountTrim()
    grabEdge(result, 'end')
    moveTo(5)

    release()

    expect(actions.shiftClipsAfter).not.toHaveBeenCalled()
    expect(theClip('clip2').timelinePosition).toBe(6)
  })
})

describe('useTrimDrag and the undo stack', () => {
  /** How many undo entries the stack holds right now. */
  const past = () => useEditorStore.getState().history.past.length

  it('records one entry for a whole trim, not one per mousemove', () => {
    const { result } = mountTrim()
    grabEdge(result, 'end')
    const before = past()

    for (const seconds of [4.2, 4.4, 4.6, 4.8, 5]) moveTo(seconds)
    release()

    // The trim really ran, all five moves of it — otherwise "one entry" would
    // pass by writing nothing at all.
    expect(actions.trimClip).toHaveBeenCalledTimes(5)
    expect(theClip('clip1').endTime).toBe(3)
    expect(past() - before).toBe(1)
  })

  it('pushes on the first write of the gesture and skips every one after it', () => {
    const { result } = mountTrim()
    grabEdge(result, 'end')

    moveTo(4.5)
    moveTo(5)

    expect(actions.trimClip).toHaveBeenNthCalledWith(1, 'clip1', 'end', { endTime: 2.5 }, ORIGIN, false)
    expect(actions.trimClip).toHaveBeenNthCalledWith(2, 'clip1', 'end', { endTime: 3 }, ORIGIN, true)
  })

  it('undoes the whole trim, back to the in and out points it started at', () => {
    const { result } = mountTrim()
    grabEdge(result, 'start')

    moveTo(2.5)
    moveTo(3)
    release()
    expect(theClip('clip1')).toMatchObject({ startTime: 1, timelinePosition: 3 })

    store().undo()

    // The entry was captured before the first write, so one undo lands on the
    // clip as it was grabbed and not on the last frame the drag passed through.
    expect(theClip('clip1')).toMatchObject({ startTime: 0, endTime: 2, timelinePosition: 2 })
  })

  it('records two entries for two separate trims', () => {
    const { result } = mountTrim()
    const before = past()

    grabEdge(result, 'end')
    for (const seconds of [4.2, 4.4, 4.5]) moveTo(seconds)
    release()
    grabEdge(result, 'end')
    for (const seconds of [4.7, 4.9, 5]) moveTo(seconds)
    release()

    expect(theClip('clip1').endTime).toBe(3)
    expect(past() - before).toBe(2)
  })

  it('records one entry for a ripple trim, the downstream shift included', () => {
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'end')
    const before = past()

    for (const seconds of [4.2, 4.4, 4.6, 4.8, 5]) moveTo(seconds)
    release()

    // Both halves of the gesture really happened: the clip grew and the clip
    // behind it moved out of the way.
    expect(theClip('clip1').endTime).toBe(3)
    expect(theClip('clip2').timelinePosition).toBe(7)
    expect(past() - before).toBe(1)

    store().undo()

    // One Ctrl+Z, and neither half is left behind. The release's
    // `shiftClipsAfter` used to push an entry of its own, so the first undo slid
    // the downstream clips back and left the clip trimmed — a state the user had
    // never seen.
    expect(theClip('clip1')).toMatchObject({ endTime: 2, timelinePosition: 2 })
    expect(theClip('clip2').timelinePosition).toBe(6)
  })

  it('records one entry for a ripple start trim, the put-back and the shift included (ESCSUITE-386)', () => {
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'start')
    const before = past()

    for (const seconds of [2.1, 2.3, 2.5]) moveTo(seconds)
    release()

    expect(theClip('clip1')).toMatchObject({ timelinePosition: 2, startTime: 0.5 })
    expect(theClip('clip2').timelinePosition).toBe(5.5)
    expect(past() - before).toBe(1)

    store().undo()

    expect(theClip('clip1')).toMatchObject({ timelinePosition: 2, startTime: 0, endTime: 2 })
    expect(theClip('clip2').timelinePosition).toBe(6)
  })

  it('hands the first-write slot on when the opening move is refused', () => {
    // An image clip's end trim is refused below MIN_CLIP_DURATION, so the first
    // move of this gesture writes nothing at all. The flag is decided where the
    // write happens rather than at the move that asks for one, so the write that
    // does land is still the gesture's first and still pushes — a trim whose
    // opening move was rejected must stay undoable.
    store().addSourceVideo({ ...video, id: 'still', mediaType: 'image' })
    store().updateClip('clip1', { sourceVideoId: 'still' })
    const { result } = mountTrim()
    grabEdge(result, 'end')
    const before = past()

    moveTo(2.05)
    moveTo(5)
    release()

    expect(actions.trimClip).toHaveBeenCalledTimes(1)
    expect(actions.trimClip).toHaveBeenCalledWith('clip1', 'end', { duration: 3, startTime: 0, endTime: 3 }, ORIGIN, false)
    expect(past() - before).toBe(1)
  })

  it('hands the first-write slot on when the STORE refused the opening write (ESCSUITE-87)', () => {
    // The move was fine and the write reached the store, which refused it: the
    // clip's row is locked (ESCSUITE-84), so nothing was written and no entry
    // pushed. The gesture therefore still owes one, and the write that lands
    // after the row is unlocked is the one that pays it. A gesture that had
    // marked itself pushed on the refusal would leave the whole trim off the
    // undo stack.
    const { result } = mountTrim()
    grabEdge(result, 'end')
    act(() => store().updateTrack(trackA, { locked: true }))

    moveTo(4.5)

    expect(theClip('clip1').endTime).toBe(2)

    act(() => store().updateTrack(trackA, { locked: false }))
    const before = past()

    moveTo(5)
    release()

    expect(actions.trimClip).toHaveBeenNthCalledWith(1, 'clip1', 'end', { endTime: 2.5 }, ORIGIN, false)
    expect(actions.trimClip).toHaveBeenNthCalledWith(2, 'clip1', 'end', { endTime: 3 }, ORIGIN, false)
    expect(theClip('clip1').endTime).toBe(3)
    expect(past() - before).toBe(1)
  })
})

// ESCSUITE-161: one row never holds two overlapping clips. A drop has been
// vetoed by `wouldOverlap` since the beginning and `duplicateClip` walks past
// a collision, but the trim wrote whatever the pointer asked for — drag a
// clip's end handle out over the clip in front of it and both played at once.
// `getClipsAtTime` returns the pair, so the preview, both exporters and
// `core/audioMixer.ts` drew and mixed two clips from one row, `getActiveTransition`
// misread them, and the clip drag then refused to move either of them.
//
// The clamp is the **gesture's**, not the store's: the ripple tool is
// deliberately excepted, and only the gesture knows which tool is out. See the
// note at the top of `useTrimDrag.ts`.
describe('useTrimDrag and the clip next to it (ESCSUITE-161)', () => {
  /** The clips `getClipsAtTime` hands the renderer at one instant. */
  const drawnAt = (time: number): string[] => {
    const { clips, tracks } = useEditorStore.getState().project.timeline
    return getClipsAtTime(clips, tracks, time).map((entry) => entry.clip.id)
  }

  it('stops an end trim at the next clip’s start', () => {
    const { result } = mountTrim()
    grabEdge(result, 'end')

    // clip2 starts at 6s; the pointer is asking for 7s.
    moveTo(7)

    expect(theClip('clip1')).toMatchObject({ timelinePosition: 2, duration: 4, endTime: 4 })
    expect(drawnAt(6.5)).toEqual(['clip2'])
  })

  it('stops a start trim at the previous clip’s end', () => {
    // clip2 needs source before its in point for its start edge to have
    // anywhere to go: it now plays 4s–6s of the same 30s source.
    act(() => {
      store().updateClip('clip2', { startTime: 4, endTime: 6 })
    })
    const { result } = mountTrim()
    grabEdge(result, 'start', 'clip2')

    // clip1 ends at 4s; the pointer is asking for 3s.
    moveTo(3)

    // Stopped dead on clip1's end at 4s: two seconds of source revealed
    // instead of the three the pointer asked for.
    expect(theClip('clip2')).toMatchObject({ timelinePosition: 4, startTime: 2, duration: 4 })
    expect(drawnAt(3)).toEqual(['clip1'])
  })

  it('takes a clip with nothing in front of it as far as the pointer asks', () => {
    act(() => {
      store().removeClipFromTimeline('clip2')
    })
    const { result } = mountTrim()
    grabEdge(result, 'end')

    moveTo(7)

    expect(theClip('clip1')).toMatchObject({ duration: 5, endTime: 5 })
  })

  it('is not clamped by a clip on another row', () => {
    const trackB = store().addTrack('Track 2').id
    addClip('clip3', 5, 2, trackB)
    const { result } = mountTrim()
    grabEdge(result, 'end')

    moveTo(7)

    // Clamped at clip2's 6s on its own row, not at clip3's 5s on track B.
    expect(theClip('clip1').duration).toBe(4)
    expect(theClip('clip3')).toMatchObject({ trackId: trackB, timelinePosition: 5 })
  })

  it('does not clamp a ripple END trim, whose release shifts the neighbours out of the way', () => {
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'end')

    moveTo(7)
    expect(theClip('clip1').duration).toBe(5)

    release()

    // The overlap the drag made is transient: the release pushes clip2 by the
    // three seconds clip1's end moved, and the row is sound again.
    expect(theClip('clip2').timelinePosition).toBe(9)
    expect(drawnAt(6.5)).toEqual(['clip1'])
  })

  it('does not clamp a ripple START trim either: the release puts the clip back and shifts the row (ESCSUITE-386)', () => {
    // clip2 needs source before its in point for its start edge to have
    // anywhere to go: it plays 4s-6s of the 30s source. clip3 sits after it.
    act(() => {
      store().updateClip('clip2', { startTime: 4, endTime: 6 })
    })
    addClip('clip3', 9, 2, trackA)
    store().setActiveTool('ripple')
    const { result } = mountTrim()
    grabEdge(result, 'start', 'clip2')

    // clip1 ends at 4s; the pointer asks for 3s, and the drag follows it over clip1.
    moveTo(3)
    expect(theClip('clip2')).toMatchObject({ timelinePosition: 3, startTime: 1, duration: 5 })

    release()

    // Three seconds of head revealed: clip2 keeps its 6s start and grows to
    // 11s, clip3 moves out of its way by the same three, clip1 is untouched.
    expect(theClip('clip2')).toMatchObject({ timelinePosition: 6, startTime: 1, endTime: 6, duration: 5 })
    expect(theClip('clip3').timelinePosition).toBe(9 + 3)
    expect(theClip('clip1')).toMatchObject({ timelinePosition: 2, duration: 2 })
    expect(drawnAt(3)).toEqual(['clip1'])
  })

  it('leaves the row a group drag can still move after an end trim butts up to it', () => {
    // The clamp holds the pointer to the neighbour's exact start, but the
    // value that reaches the store is not that number: an end trim writes
    // `endTime = startTime + (mouseTime - timelinePosition)` and `trimClip`
    // then derives `duration = endTime - startTime`, so the clip's end is
    // `p + ((s + (L - p)) - s)` — and that is not `L`. Here it is 4.4e-16 past
    // it, which `wouldOverlap`'s strict `<` read as an overlap: every drag of
    // the two clips together was then refused, silently and permanently, which
    // is the very symptom ESCSUITE-161 is about.
    act(() => {
      store().updateClip('clip1', { startTime: 0.1, endTime: 1.1, timelinePosition: 0.7 })
      store().updateClip('clip2', { timelinePosition: 2.9 })
    })
    const { result } = mountTrim()
    grabEdge(result, 'end', 'clip1')

    moveTo(4)

    const clip1 = theClip('clip1')
    expect(clip1.endTime).toBeCloseTo(2.3, 10)
    // Not an assertion of what we want, but of the float arithmetic that makes
    // the epsilon necessary: without it this test would pass vacuously.
    expect(clip1.timelinePosition + clip1.duration).toBeGreaterThan(2.9)

    const { clips, tracks } = useEditorStore.getState().project.timeline
    expect(wouldOverlap(clips, trackA, 2.9, theClip('clip2').duration, 'clip2')).toBe(false)
    expect(
      canMoveSelectedClips({
        clips,
        tracks,
        selectedClipIds: new Set(['clip1', 'clip2']),
        deltaTime: 1,
        deltaTrack: 0,
      })
    ).toBe(true)
  })

  it('writes once while the pointer stays out past the neighbour', () => {
    // Clamped, every move past clip2's start computes the same update, and a
    // write of values the clip already holds is a new clips array, a new
    // `modified` and a re-render for no change — ESCSUITE-101's "a no-op edit
    // refuses", applied to the frame-by-frame writer that now meets its limit
    // on the commonest gesture there is.
    const { result } = mountTrim()
    grabEdge(result, 'end')

    moveTo(7)
    moveTo(8)
    moveTo(9)

    expect(actions.trimClip).toHaveBeenCalledTimes(1)
    expect(theClip('clip1')).toMatchObject({ duration: 4, endTime: 4 })
  })
})

// ESCSUITE-304. A split text overlay's second half, trimmed by the real
// gesture. Its second half used to keep `startTime` = the split offset, and
// `trimClip`'s `duration = endTime - startTime` then took that offset off the
// length the drag asked for: 1 s where the pointer said 5 s, or a negative
// length that `parseProject` refused on reopen.
describe('useTrimDrag on the second half of a split overlay (ESCSUITE-304)', () => {
  /** A 10 s text overlay at 10 s on track A, split at 4 s: halves at 10–14 and 14–20. */
  const splitOverlay = (): string => {
    store().addClipToTimeline(
      { id: 'ov', sourceVideoId: '', name: 'ov', overlayType: 'text', startTime: 0, endTime: 10, duration: 10 },
      trackA,
      10
    )
    store().splitClip('ov', 4)
    return useEditorStore.getState().project.timeline.clips.find((c) => c.name === 'ov (2)')!.id
  }

  it('trims the end edge in by 1 s to a 5 s clip with a 0 / 5 pair', () => {
    const id = splitOverlay()
    const { result } = mountTrim()

    grabEdge(result, 'end', id)
    moveTo(19)
    release()

    expect(theClip(id)).toMatchObject({ timelinePosition: 14, startTime: 0, endTime: 5, duration: 5 })
  })

  it('trims the start edge in by 1 s to a 5 s clip with a 0 / 5 pair', () => {
    const id = splitOverlay()
    const { result } = mountTrim()

    grabEdge(result, 'start', id)
    moveTo(15)
    release()

    expect(theClip(id)).toMatchObject({ timelinePosition: 15, startTime: 0, endTime: 5, duration: 5 })
  })

  it('leaves a media clip\'s end trim measured in its source, as before', () => {
    const { result } = mountTrim()

    grabEdge(result, 'end')
    moveTo(3.5)
    release()

    expect(theClip('clip1')).toMatchObject({ timelinePosition: 2, startTime: 0, endTime: 1.5, duration: 1.5 })
  })
})

// ESCSUITE-667: the click the browser dispatches after a trim is not a click on
// the timeline.
describe('useTrimDrag and the click that ends a trim', () => {
  /** Grab clip1's end at a client position, so travel can be measured. */
  const grabEnd = (result: { current: ReturnType<typeof useTrimDrag> }) => {
    const { event } = press()
    act(() => {
      result.current.handleTrimMouseDown(
        { ...event, clientX: LEFT + 4 * PPS, clientY: 10 },
        theClip('clip1'),
        'end'
      )
    })
  }
  const moveBy = (dx: number) =>
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: LEFT + 4 * PPS + dx, clientY: 10 }))
    })

  it('marks the gesture finished once the pointer has travelled', () => {
    const { result } = mountTrim()
    grabEnd(result)

    moveBy(-50)
    release()

    expect(gestureJustFinished.current).toBe(true)
    document.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(gestureJustFinished.current).toBe(false)
  })

  it('leaves an ordinary press and release a click', () => {
    const { result } = mountTrim()
    grabEnd(result)

    moveBy(2)
    release()

    expect(gestureJustFinished.current).toBe(false)
  })

  it('clears a leftover mark at the next press on a handle', () => {
    const { result } = mountTrim()
    gestureJustFinished.current = true

    grabEnd(result)

    expect(gestureJustFinished.current).toBe(false)
  })

  it('gives the click listener back when the timeline unmounts before the click', () => {
    const { result, unmount } = mountTrim()
    grabEnd(result)
    moveBy(-50)
    release()

    unmount()
    document.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(gestureJustFinished.current).toBe(true)
  })
})
