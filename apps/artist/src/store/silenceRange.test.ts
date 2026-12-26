// "Silence section" (ESCSUITE-612): what was said in a marked range is
// silenced on every track and taken out of the captions, as one undo step.
import { describe, it, expect, beforeEach } from 'vitest'
import { addClip, resetStoreForTest, store, video } from '../test/fixtures/projectStore'
import { audioSource } from '../test/renderPreview'
import { captionStyleFor } from '../core/captions'
import { getAnimatedVolume } from '../utils/animation'
import { silenceTimeRange, SILENCED_NAME_SUFFIX } from './silenceRange'
import { useEditorStore } from './projectStore'
import type { Clip, SourceVideo } from './types'
import { makeClip, makeTrack } from '../test/fixtures/clipFixtures'

const style = captionStyleFor({ width: 1920, height: 1080 })

/** Each clip on a row as `[timelinePosition, startTime, endTime, silent]`, in time order. */
function row(trackId: string): (number | boolean)[][] {
  return store()
    .project.timeline.clips.filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelinePosition - b.timelinePosition)
    .map((c) => [
      ...[c.timelinePosition, c.startTime, c.endTime].map((n) => Math.round(n * 1e6) / 1e6),
      isSilent(c),
    ])
}

/** Whether a clip plays at volume 0 from its start to its end. */
function isSilent(clip: Clip): boolean {
  return [0, clip.duration / 2, clip.duration].every((t) => getAnimatedVolume(t, clip.animation, 1) === 0)
}

function captionTexts(trackId: string): string[] {
  return store()
    .project.timeline.clips.filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelinePosition - b.timelinePosition)
    .map((c) => c.textData!.text)
}

/** A 10 s two-part take — screen and microphone — placed at 0. */
function placeTake() {
  store().placeTakeOnTimeline([
    { sourceVideoId: video.id, name: 'screen', duration: 10, startOffset: 0, width: 1920, height: 1080 },
    { sourceVideoId: audioSource.id, name: 'mic', duration: 10, startOffset: 0, width: 0, height: 0, mediaType: 'audio' },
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

describe('silenceRange', () => {
  it('silences every track across the range and leaves the sound either side of it', () => {
    const { screenRow, micRow } = placeTake()
    const result = store().silenceRange(2, 4)
    expect(result).toMatchObject({ kind: 'silenced', silenced: 2, removedCaptions: 0, flaggedCaptionIds: [], range: { start: 2, end: 4 } })
    const expected = [[0, 0, 2, false], [2, 2, 4, true], [4, 4, 10, false]]
    expect(row(screenRow)).toEqual(expected)
    expect(row(micRow)).toEqual(expected)
    // Nothing moved: the timeline is as long as it was.
    expect(store().project.timeline.duration).toBe(10)
    const silent = store().project.timeline.clips.filter(isSilent)
    expect(silent.map((c) => c.name).sort()).toEqual([`mic${SILENCED_NAME_SUFFIX}`, `screen${SILENCED_NAME_SUFFIX}`])
  })

  it('takes the range in either order', () => {
    const { micRow } = placeTake()
    store().silenceRange(4, 2)
    expect(row(micRow)).toEqual([[0, 0, 2, false], [2, 2, 4, true], [4, 4, 10, false]])
  })

  it('is one undo step, and redo silences again', () => {
    const { micRow } = placeTake()
    const before = row(micRow)
    store().addCaptionCues([{ start: 2.5, end: 3.5, text: 'my password is hunter2' }], style)
    const captions = store().project.timeline.tracks.find((t) => t.kind === 'captions')!.id
    store().silenceRange(2, 4)
    expect(captionTexts(captions)).toEqual([])
    store().undo()
    expect(row(micRow)).toEqual(before)
    expect(captionTexts(captions)).toEqual(['my password is hunter2'])
    store().redo()
    expect(row(micRow)).toEqual([[0, 0, 2, false], [2, 2, 4, true], [4, 4, 10, false]])
    expect(captionTexts(captions)).toEqual([])
  })

  it('clears the in and out points, undo brings them back and redo clears them again (ESCSUITE-675)', () => {
    placeTake()
    store().addMarker(1)
    store().setInPoint(2)
    store().setOutPoint(4)
    const points = () => [store().inPoint, store().outPoint]
    store().silenceRange(2, 4)
    expect(points()).toEqual([null, null])
    store().undo()
    expect(points()).toEqual([2, 4])
    expect(store().markers.map((m) => m.time)).toEqual([1])
    store().redo()
    expect(points()).toEqual([null, null])
  })

  it('leaves the points alone when no point was set, and so does its undo', () => {
    placeTake()
    store().silenceRange(2, 4)
    store().setInPoint(5)
    store().undo()
    expect(store().inPoint).toBe(5)
  })

  it('removes the captions inside the range, and keeps and selects the ones across its edges', () => {
    placeTake()
    const { trackId } = store().addCaptionCues(
      [
        { start: 0, end: 2, text: 'touches the in point' },
        { start: 1.5, end: 2.5, text: 'crosses the in point' },
        { start: 2.5, end: 3.5, text: 'my password is hunter2' },
        { start: 3.5, end: 4, text: 'ends on the out point' },
        { start: 3.8, end: 5, text: 'crosses the out point' },
        { start: 6, end: 7, text: 'after' },
      ],
      style
    )!
    const result = store().silenceRange(2, 4)
    expect(result).toMatchObject({ kind: 'silenced', removedCaptions: 2 })
    expect(captionTexts(trackId)).toEqual(['touches the in point', 'crosses the in point', 'crosses the out point', 'after'])
    const flagged = result.kind === 'silenced' ? result.flaggedCaptionIds : []
    const byText = (text: string) => store().project.timeline.clips.find((c) => c.textData?.text === text)!.id
    expect(flagged).toEqual([byText('crosses the in point'), byText('crosses the out point')])
    expect(store().selectedClipId).toBe(flagged[0])
    expect([...store().selectedClipIds]).toEqual(flagged)
  })

  it('removes the cues of every caption track, a translation included', () => {
    store().addCaptionCues([{ start: 1, end: 2, text: 'secret' }], style)
    const original = store().project.timeline.tracks.find((t) => t.kind === 'captions')!
    // A second caption track, as "Translate captions" makes one.
    useEditorStore.setState((state) => ({
      project: {
        ...state.project,
        timeline: {
          ...state.project.timeline,
          tracks: [...state.project.timeline.tracks, { ...original, id: 'translation', name: 'Captions (es)', index: -1, language: 'es' }],
          clips: [
            ...state.project.timeline.clips,
            { ...state.project.timeline.clips.find((c) => c.trackId === original.id)!, id: 'es1', trackId: 'translation', textData: { ...state.project.timeline.clips[0].textData!, text: 'secreto' } },
          ],
        },
      },
    }))
    expect(store().silenceRange(0.5, 2.5)).toMatchObject({ kind: 'silenced', silenced: 0, removedCaptions: 2 })
    expect(store().project.timeline.clips).toEqual([])
  })

  it('leaves titles and other overlays alone', () => {
    placeTake()
    const title = store().addTextOverlayClip({ text: 'Title' }, undefined, 2.5, 1)!
    store().silenceRange(2, 4)
    const kept = store().project.timeline.clips.find((c) => c.id === title.id)!
    expect([kept.timelinePosition, kept.duration, kept.textData!.text]).toEqual([2.5, 1, 'Title'])
  })

  it('silences a muted or hidden track too, so unmuting it cannot bring the words back', () => {
    const { micRow, screenRow } = placeTake()
    store().updateTrack(micRow, { muted: true })
    store().updateTrack(screenRow, { visible: false })
    store().silenceRange(2, 4)
    expect(row(micRow)[1]).toEqual([2, 2, 4, true])
    expect(row(screenRow)[1]).toEqual([2, 2, 4, true])
  })

  it('silences a clip wholly inside the range without cutting it, and replaces its volume keyframes', () => {
    const clip = addClip('a', 3, 1)
    store().updateClipAnimation(clip.id, {
      in: { type: 'none', duration: 0.5, easing: 'linear' },
      out: { type: 'none', duration: 0.5, easing: 'linear' },
      keyframes: { volume: [{ time: 0, value: 1, easing: 'linear' }, { time: 1, value: 0.5, easing: 'linear' }] },
    })
    store().silenceRange(2, 5)
    const clips = store().project.timeline.clips
    expect(clips).toHaveLength(1)
    expect(clips[0].id).toBe('a')
    expect(clips[0].animation!.keyframes.volume).toEqual([{ time: 0, value: 0, easing: 'linear' }])
  })

  it('silences a sped clip over the range\'s timeline time', () => {
    const clip = addClip('fast', 0, 8)
    store().setClipSpeed(clip.id, 2)
    // 8 s of source at 2× takes 4 s: 1–2 s of timeline is 2–4 s of source.
    store().silenceRange(1, 2)
    expect(row(clip.trackId)).toEqual([[0, 0, 2, false], [1, 2, 4, true], [2, 4, 8, false]])
  })

  it('does not name a piece "(silenced)" twice', () => {
    addClip('a', 0, 10)
    store().silenceRange(2, 6)
    store().silenceRange(3, 4)
    const names = store().project.timeline.clips.map((c) => c.name)
    expect(names.filter((n) => n.includes('(silenced) (silenced)'))).toEqual([])
  })

  it('gives each stretch of a linked take a link group of its own, as a split does', () => {
    const { screen } = placeTake()
    store().silenceRange(2, 4)
    const clips = store().project.timeline.clips
    const groupAt = (position: number) => new Set(clips.filter((c) => Math.abs(c.timelinePosition - position) < 1e-9).map((c) => c.linkGroupId))
    expect(groupAt(0)).toEqual(new Set([screen.linkGroupId]))
    for (const at of [2, 4]) {
      const group = groupAt(at)
      expect(group.size).toBe(1)
      expect(group.has(screen.linkGroupId)).toBe(false)
    }
    expect([...groupAt(2)][0]).not.toBe([...groupAt(4)][0])
  })

  it('refuses the whole range, writing nothing, when a clip it would change is on a locked track', () => {
    const { micRow } = placeTake()
    store().addCaptionCues([{ start: 2.5, end: 3, text: 'secret' }], style)
    store().updateTrack(micRow, { locked: true })
    store().setInPoint(2)
    store().setOutPoint(4)
    const before = store().project
    const pastLength = store().history.past.length
    const result = store().silenceRange(2, 4)
    expect(result.kind).toBe('locked')
    expect(result.kind === 'locked' && result.trackNames).toEqual([store().project.timeline.tracks.find((t) => t.id === micRow)!.name])
    expect(store().project).toBe(before)
    expect(store().history.past).toHaveLength(pastLength)
    // Still marked, for the next try.
    expect([store().inPoint, store().outPoint]).toEqual([2, 4])
  })

  it('does nothing, and records no step, over an empty stretch or one with nothing in it', () => {
    addClip('a', 0, 2)
    const pastLength = store().history.past.length
    expect(store().silenceRange(5, 6)).toEqual({ kind: 'nothing' })
    expect(store().silenceRange(1, 1)).toEqual({ kind: 'nothing' })
    // An image has no sound.
    store().addSourceVideo({ ...video, id: 'still', mediaType: 'image' })
    store().addClipToTimeline({ id: 'img', sourceVideoId: 'still', name: 'still', startTime: 0, endTime: 5, duration: 5 }, undefined, 4)
    const afterImage = store().history.past.length
    expect(store().silenceRange(4.5, 5.5)).toEqual({ kind: 'nothing' })
    expect(store().history.past).toHaveLength(afterImage)
    expect(afterImage).toBe(pastLength + 1)
  })
})

describe('silenceTimeRange', () => {
  const sources: SourceVideo[] = [{ ...video }]

  it('clamps the range at 0', () => {
    const result = silenceTimeRange([makeClip({ id: 'a', sourceVideoId: video.id, duration: 2, endTime: 2 })], [makeTrack()], sources, { start: -1, end: 1 })
    expect(result).toMatchObject({ kind: 'silenced', range: { start: 0, end: 1 }, silenced: 1 })
  })

  it('keeps a linked clip on a locked row out of the regrouping', () => {
    const mic = makeClip({ id: 'mic', sourceVideoId: video.id, duration: 10, endTime: 10, trackId: 'a', linkGroupId: 'g' })
    const cam = makeClip({ id: 'cam', sourceVideoId: '', overlayType: 'text', duration: 2, endTime: 2, timelinePosition: 6, trackId: 'b', linkGroupId: 'g' })
    const result = silenceTimeRange([mic, cam], [makeTrack({ id: 'a' }), makeTrack({ id: 'b', locked: true })], sources, { start: 2, end: 4 })
    expect(result.kind).toBe('silenced')
    const clips = result.kind === 'silenced' ? result.clips : []
    expect(clips.find((c) => c.id === 'cam')!.linkGroupId).toBe('g')
  })
})
