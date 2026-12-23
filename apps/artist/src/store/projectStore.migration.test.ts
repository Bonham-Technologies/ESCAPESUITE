import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useEditorStore } from './projectStore'
import { parseProject, repairEditorBlock } from './projectMigration'
import { convertLegacyOverlays } from './legacyOverlays'
import { DEFAULT_ANIMATION, RESOLUTION_PRESETS } from './types'
import type { Project } from './types'
import { buildMaskedSceneProject } from '../test/fixtures/perfScene'
import { listSessionStates, saveSessionState, type SessionState } from '../core/storage'
import { resetStoreForTest, store } from '../test/fixtures/projectStore'

/** A project as an older ARTIST version saved it: overlays in the two legacy arrays. */
const projectWithLegacyOverlays = (): Project => ({
  id: 'p',
  name: 'Has legacy overlays',
  created: 1,
  modified: 1,
  resolution: { width: 1920, height: 1080 },
  timeline: {
    tracks: [
      { id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 },
    ],
    clips: [],
    textOverlays: [
      {
        id: 'text1', text: 'Legacy', x: 0.25, y: 0.5, fontFamily: 'Arial', fontSize: 48,
        fontWeight: 'normal', fontStyle: 'normal', color: '#ffffff',
        backgroundColor: '#00000000', textAlign: 'center', startTime: 1, endTime: 3, opacity: 0.5,
      },
    ],
    shapeOverlays: [
      {
        id: 'shape1', type: 'rectangle', x: 0.5, y: 0.5, width: 0.2, height: 0.2,
        fillColor: '#ff0000ff', strokeColor: '#ffffff', strokeWidth: 2,
        startTime: 0, endTime: 2, opacity: 1, rotation: 0,
      },
    ],
    duration: 0,
  },
})

describe('projectStore remaining behaviours', () => {
  beforeEach(resetStoreForTest)

  describe('setProject migration', () => {
    it('leaves a modern project alone but fills in missing overlay arrays', () => {
      const modern = {
        id: 'p',
        name: 'Modern',
        created: 1,
        modified: 1,
        resolution: { width: 1280, height: 720 },
        timeline: {
          tracks: [
            { id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 },
          ],
          clips: [],
          duration: 0,
        },
      }

      store().setProject(modern as unknown as Project)

      expect(store().project.timeline.tracks).toHaveLength(1)
      expect(store().project.timeline.textOverlays).toEqual([])
      expect(store().project.timeline.shapeOverlays).toEqual([])
    })

    it('gives a project with no resolution the 1080p default', () => {
      const legacy = {
        id: 'p',
        name: 'Legacy',
        created: 1,
        modified: 1,
        timeline: {
          tracks: [
            { id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 },
          ],
          clips: [],
          textOverlays: [],
          shapeOverlays: [],
          duration: 0,
        },
      }

      store().setProject(legacy as unknown as Project)

      expect(store().project.resolution).toEqual({ width: 1920, height: 1080 })
    })

    it('lays trackless clips out sequentially on a new default track', () => {
      const legacy = {
        id: 'p',
        name: 'Ancient',
        created: 1,
        modified: 1,
        resolution: { width: 1920, height: 1080 },
        timeline: {
          tracks: [],
          clips: [
            { id: 'a', sourceVideoId: 'video1', name: 'a', startTime: 0, endTime: 3, duration: 3 },
            { id: 'b', sourceVideoId: 'video1', name: 'b', startTime: 0, endTime: 2, duration: 2 },
          ],
          duration: 0,
        },
      }

      store().setProject(legacy as unknown as Project)

      const timeline = store().project.timeline
      expect(timeline.tracks).toHaveLength(1)
      const trackId = timeline.tracks[0].id
      expect(timeline.clips.map((c) => [c.id, c.timelinePosition, c.trackId])).toEqual([
        ['a', 0, trackId],
        ['b', 3, trackId],
      ])
      expect(timeline.clips[0].blendMode).toBe('normal')
      expect(timeline.clips[0].transform).toBeDefined()
      expect(timeline.clips[0].effects).toBeDefined()
      expect(timeline.clips[0].transition).toBeDefined()
      expect(timeline.duration).toBe(5)
      expect(timeline.textOverlays).toEqual([])
      expect(timeline.shapeOverlays).toEqual([])
    })

    it('converts legacy overlay arrays into overlay clips and empties the arrays', () => {
      store().setProject(projectWithLegacyOverlays())

      const timeline = store().project.timeline
      expect(timeline.clips).toHaveLength(2)
      expect(timeline.clips.map((c) => [c.id, c.overlayType])).toEqual([
        ['legacy-shape-shape1', 'shape'],
        ['legacy-text-text1', 'text'],
      ])
      expect(timeline.textOverlays).toEqual([])
      expect(timeline.shapeOverlays).toEqual([])
    })

    it('converts a trackless legacy project\'s overlays too', () => {
      // The other return path of ensureTimelineHasTracks: a project old enough to
      // predate tracks carries overlays in the arrays as well.
      const ancient = projectWithLegacyOverlays()
      ancient.timeline.tracks = []
      ancient.timeline.clips = [
        { id: 'a', sourceVideoId: 'video1', name: 'a', startTime: 0, endTime: 3, duration: 3 },
      ] as unknown as Project['timeline']['clips']

      store().setProject(ancient)

      const timeline = store().project.timeline
      expect(timeline.clips.map((c) => c.id)).toEqual(['a', 'legacy-shape-shape1', 'legacy-text-text1'])
      expect(timeline.tracks).toHaveLength(3)
      expect(timeline.textOverlays).toEqual([])
      expect(timeline.shapeOverlays).toEqual([])
    })

    it('pushes exactly one history entry, so a single undo returns to the previous project', () => {
      const before = store().project
      const entriesBefore = useEditorStore.getState().history.past.length

      store().setProject(projectWithLegacyOverlays())
      expect(store().project.timeline.clips).toHaveLength(2)
      expect(useEditorStore.getState().history.past).toHaveLength(entriesBefore + 1)

      store().undo()

      // The conversion happens inside the load, not as a second undoable step.
      expect(store().project).toEqual(before)
      expect(useEditorStore.getState().history.past).toHaveLength(entriesBefore)
    })

    it('converts a session restored from storage, which comes back through setProject', () => {
      // buildSessionSnapshot persists state.project whole, so a session autosaved
      // before this change still holds the legacy arrays; it heals on restore.
      const session: SessionState = {
        tabId: 'tab-1',
        project: projectWithLegacyOverlays(),
        sourceVideos: [],
        currentTime: 0,
        selectedClipId: null,
        zoom: 1,
        timestamp: 1,
      }

      return saveSessionState(session)
        .then(listSessionStates)
        .then(([restored]) => {
          store().setProject(restored.session.project)

          const timeline = store().project.timeline
          expect(timeline.clips.map((c) => c.overlayType)).toEqual(['shape', 'text'])
          expect(timeline.textOverlays).toEqual([])
          expect(timeline.shapeOverlays).toEqual([])
        })
    })

    it('keeps positions that legacy clips already carried', () => {
      const legacy = {
        id: 'p',
        name: 'Ancient',
        created: 1,
        modified: 1,
        resolution: { width: 1920, height: 1080 },
        timeline: {
          tracks: [],
          clips: [
            { id: 'a', sourceVideoId: 'video1', name: 'a', startTime: 0, endTime: 3, duration: 3, timelinePosition: 10 },
            { id: 'b', sourceVideoId: 'video1', name: 'b', startTime: 0, endTime: 2, duration: 2 },
          ],
          duration: 0,
        },
      }

      store().setProject(legacy as unknown as Project)

      expect(store().project.timeline.clips.map((c) => c.timelinePosition)).toEqual([10, 0])
    })
  })

  describe('a mask and a stroke through storage (ESCSUITE-65)', () => {
    /** A project as every ARTIST before ESCSUITE-65 wrote it: clips with no mask field. */
    const preMaskProject = (): Project => ({
      id: 'p',
      name: 'Pre-mask',
      created: 1,
      modified: 1,
      resolution: { width: 1920, height: 1080 },
      timeline: {
        tracks: [
          { id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 },
        ],
        clips: [
          {
            id: 'old-clip',
            sourceVideoId: 'video1',
            name: 'old-clip',
            startTime: 0,
            endTime: 2,
            duration: 2,
            trackId: 't1',
            timelinePosition: 0,
            blendMode: 'normal',
            transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
            effects: { blur: 0 },
            transition: { type: 'none', duration: 0.5 },
          },
        ],
        textOverlays: [],
        shapeOverlays: [],
        duration: 2,
      },
    })

    it('loads a pre-mask project with neither field, not with a default one', () => {
      store().setProject(preMaskProject())

      const clip = store().project.timeline.clips[0]
      // Absent, not `{ kind: 'none' }`: `undefined === none` is the whole reason
      // `ensureTimelineHasTracks` needs no new line for this feature, and it is
      // what keeps a clip that has never been masked identical to one whose mask
      // was removed. The unmasked *draw* is pinned in
      // core/canvasRenderer.clips.test.ts, which asserts such a clip records
      // exactly the three calls it has always recorded.
      expect(clip.mask).toBeUndefined()
      expect(clip.stroke).toBeUndefined()
      expect('mask' in clip).toBe(false)
      expect('stroke' in clip).toBe(false)
    })

    it('carries both fields through the existing updateClip action and its undo step', () => {
      store().setProject(preMaskProject())
      store().clearHistory()

      store().updateClip('old-clip', {
        mask: { kind: 'rounded', radius: 0.1 },
        stroke: { color: 'rgba(255, 255, 255, 0.8)', width: 3 / 1280 },
      })

      const clip = store().project.timeline.clips[0]
      expect(clip.mask).toEqual({ kind: 'rounded', radius: 0.1 })
      expect(clip.stroke).toEqual({ color: 'rgba(255, 255, 255, 0.8)', width: 3 / 1280 })
      // `updateClip` already pushes history (clipSlice.ts:281), which is why this
      // feature needs no new store action and no new member in ClipSlice's Pick.
      expect(store().history.past).toHaveLength(1)

      store().undo()

      expect(store().project.timeline.clips[0].mask).toBeUndefined()
      expect(store().project.timeline.clips[0].stroke).toBeUndefined()
    })

    it('carries both fields onto a duplicated clip', () => {
      store().setProject(preMaskProject())
      store().updateClip('old-clip', {
        mask: { kind: 'circle' },
        stroke: { color: '#ff0000', width: 0.004 },
      })

      store().duplicateClip('old-clip')

      // `cloneClip` is `structuredClone` (utils/deepClone.ts), so this holds by
      // construction rather than by a field list somebody has to remember to
      // extend — which is exactly why it is worth one test.
      const copy = store().project.timeline.clips.find((c) => c.id !== 'old-clip')!
      expect(copy.mask).toEqual({ kind: 'circle' })
      expect(copy.stroke).toEqual({ color: '#ff0000', width: 0.004 })
    })

    it('loads a project written before crops existed with no crop on any clip', () => {
      // `crop` is optional with `undefined === none`, so no migration line was
      // added and DB_VERSION stayed 1. This is the proof.
      store().setProject(preMaskProject())

      expect(store().project.timeline.clips.every((c) => c.crop === undefined)).toBe(true)
    })
  })
})

describe('parseProject (ESCSUITE-102)', () => {
  /** A project that passes every check without migration doing any work. */
  const validProject = (): Project => ({
    id: 'p',
    name: 'Valid',
    created: 1,
    modified: 1,
    resolution: { width: 1920, height: 1080 },
    timeline: {
      tracks: [
        { id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 },
      ],
      clips: [
        {
          id: 'c1', sourceVideoId: 'v1', name: 'c1', startTime: 0, endTime: 2, duration: 2,
          trackId: 't1', timelinePosition: 0, blendMode: 'normal',
          transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
          effects: { blur: 0 }, transition: { type: 'none', duration: 0.5 },
        },
      ],
      textOverlays: [],
      shapeOverlays: [],
      duration: 2,
    },
  })

  it('accepts a well-formed project and returns it migrated', () => {
    const result = parseProject(validProject())

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.project.timeline.clips).toHaveLength(1)
      expect(result.project.timeline.tracks).toHaveLength(1)
    }
  })

  it('round-trips a rich, already-valid project unchanged — keyframes, mask, stroke, text and shape overlays (review round 1)', () => {
    // buildMaskedSceneProject already carries a mask and a stroke on every media
    // clip plus a text overlay clip and a shape overlay clip (perfScene.ts); the
    // only thing it has none of is keyframes, added here on one clip so this
    // fixture exercises everything the ticket named without inventing a second
    // scene builder.
    const base = buildMaskedSceneProject()
    const rich: Project = {
      ...base,
      timeline: {
        ...base.timeline,
        clips: base.timeline.clips.map((clip, index) =>
          index === 0
            ? {
                ...clip,
                animation: {
                  ...DEFAULT_ANIMATION,
                  keyframes: {
                    opacity: [
                      { time: 0, value: 0, easing: 'ease-out' },
                      { time: 1, value: 1, easing: 'linear' },
                    ],
                  },
                },
              }
            : clip
        ),
      },
    }
    // Sanity on the fixture itself, so a future change to perfScene.ts that
    // quietly drops one of these can't turn this into a test of nothing.
    expect(rich.timeline.clips.some((c) => c.mask && c.stroke)).toBe(true)
    expect(rich.timeline.clips.some((c) => c.overlayType === 'text')).toBe(true)
    expect(rich.timeline.clips.some((c) => c.overlayType === 'shape')).toBe(true)
    expect(rich.timeline.clips.some((c) => c.animation?.keyframes.opacity)).toBe(true)

    const result = parseProject(rich)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.project).toEqual(rich)
    }
  })

  it('rejects a project whose timeline has no tracks or clips arrays', () => {
    const result = parseProject({
      id: 'p', name: 'Bad', created: 1, modified: 1,
      resolution: { width: 1920, height: 1080 },
      timeline: {},
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toMatch(/clip/i)
    }
  })

  it('rejects a timeline whose tracks is present but not a list (ESCSUITE-102 review round 2)', () => {
    const result = parseProject({
      id: 'p', name: 'Bad', created: 1, modified: 1,
      resolution: { width: 1920, height: 1080 },
      timeline: { tracks: { not: 'an array' }, clips: [] },
    })

    expect(result).toEqual({ ok: false, reason: 'Timeline tracks is not a list' })
  })

  it.each([
    ['a clip with no id at all', {}],
    ['a clip whose id is not a string', { id: 42 }],
  ])('rejects %s (ESCSUITE-102 review round 2)', (_label, badClip) => {
    const result = parseProject({
      id: 'p', name: 'Bad', created: 1, modified: 1,
      resolution: { width: 1920, height: 1080 },
      timeline: { tracks: [], clips: [badClip] },
    })

    expect(result).toEqual({ ok: false, reason: 'A clip is missing an id' })
  })

  describe('tracks and legacy overlay entries are shapes, not throws (ESCSUITE-294)', () => {
    const withTimeline = (timeline: Record<string, unknown>) => {
      const legacy = projectWithLegacyOverlays()
      return { ...legacy, timeline: { ...legacy.timeline, ...timeline } }
    }
    const textOverlay = () => projectWithLegacyOverlays().timeline.textOverlays![0]
    const shapeOverlay = () => projectWithLegacyOverlays().timeline.shapeOverlays![0]

    it.each([
      ['a null track', { tracks: [null] }, 'timeline.tracks[0] must be an object'],
      ['a track that is a number', { tracks: [{ id: 't1', index: 0 }, 7] }, 'timeline.tracks[1] must be an object'],
      ['textOverlays that is not a list', { textOverlays: 5 }, 'timeline.textOverlays must be a list'],
      ['shapeOverlays that is not a list', { shapeOverlays: 'x' }, 'timeline.shapeOverlays must be a list'],
      ['a null text overlay', { textOverlays: [null] }, 'timeline.textOverlays[0] must be an object'],
      ['a shape overlay that is a list', { shapeOverlays: [shapeOverlay(), []] }, 'timeline.shapeOverlays[1] must be an object'],
      ['a text overlay with no text', { textOverlays: [{ ...textOverlay(), text: undefined }] }, 'timeline.textOverlays[0].text must be a string'],
      ['a shape overlay whose type is a number', { shapeOverlays: [{ ...shapeOverlay(), type: 5 }] }, 'timeline.shapeOverlays[0].type must be a string'],
    ])('refuses %s by name', (_label, timeline, reason) => {
      expect(parseProject(withTimeline(timeline))).toEqual({ ok: false, reason })
    })

    it('still converts well-formed legacy overlays, and treats null arrays as absent', () => {
      const converted = parseProject(projectWithLegacyOverlays())
      expect(converted.ok && converted.project.timeline.clips.map((clip) => clip.overlayType)).toEqual(['shape', 'text'])
      const nulls = parseProject(withTimeline({ textOverlays: null, shapeOverlays: null }))
      expect(nulls.ok).toBe(true)
    })

    // Review round 1: the migration reads `textOverlays || []`, so any falsy value has always
    // meant "no overlays", not only null.
    it('treats a falsy legacy array (false, 0, an empty string) as absent too, as the migration does', () => {
      expect(parseProject(withTimeline({ textOverlays: false, shapeOverlays: 0 })).ok).toBe(true)
      expect(parseProject(withTimeline({ textOverlays: '' })).ok).toBe(true)
    })
  })

  // ESCSUITE-293: `kind` marks the one caption track. Absent on every other
  // track, and on every track in every file written before it.
  describe('a track\'s kind (ESCSUITE-293)', () => {
    const withKind = (kind: unknown) => {
      const project = validProject() as unknown as { timeline: { tracks: Record<string, unknown>[] } }
      project.timeline.tracks = [
        project.timeline.tracks[0],
        { id: 't2', name: 'Captions', index: 1, visible: true, locked: false, muted: false, volume: 1, height: 60, kind },
      ]
      return project
    }

    it('keeps a captions track marked as one through the load', () => {
      const result = parseProject(withKind('captions'))
      expect(result.ok && result.project.timeline.tracks.map((track) => track.kind)).toEqual([undefined, 'captions'])
    })

    it.each([
      ['another word', 'subtitles'],
      ['the right word in another case', 'Captions'],
      ['a number', 1],
      ['null', null],
      ['an object', { kind: 'captions' }],
    ])('refuses a kind that is %s, by name', (_label, kind) => {
      expect(parseProject(withKind(kind))).toEqual({ ok: false, reason: "timeline.tracks[1].kind must be 'captions'" })
    })
  })

  // ESCSUITE-473: a caption track's language, an optional, additive field.
  // A file written before it has none and opens unchanged; a file that has it
  // keeps it through every load.
  describe('a caption track\'s language (ESCSUITE-473)', () => {
    const withTracks = (...extra: Record<string, unknown>[]) => {
      const project = validProject() as unknown as { timeline: { tracks: Record<string, unknown>[] } }
      project.timeline.tracks = [project.timeline.tracks[0], ...extra]
      return project
    }
    const captions = (id: string, index: number, more: Record<string, unknown> = {}) => ({
      id, name: 'Captions', index, visible: true, locked: false, muted: false, volume: 1, height: 60, kind: 'captions', ...more,
    })

    it('opens a file from before the field unchanged: no track gains a language', () => {
      const before = withTracks(captions('t2', 1))
      const result = parseProject(structuredClone(before))
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.project.timeline.tracks.map((track) => 'language' in track)).toEqual([false, false])
      expect(result.project.timeline.tracks[1]).toEqual(before.timeline.tracks[1])
    })

    it('keeps two caption tracks and their languages, as written, through the load', () => {
      const result = parseProject(withTracks(captions('t2', 2, { language: 'en-US' }), captions('t3', 1, { language: 'es', name: 'Captions (Spanish)' })))
      expect(result.ok && result.project.timeline.tracks.map((track) => [track.id, track.kind, track.language, track.index])).toEqual([
        ['t1', undefined, undefined, 0],
        ['t2', 'captions', 'en-US', 2],
        ['t3', 'captions', 'es', 1],
      ])
    })

    it.each(['zh-Hant-TW', 'sr-Latn-RS', 'es-419', 'yue', 'en-GB-oxendict', 'EN-us'])('accepts the well-formed tag %s, kept as written', (language) => {
      const result = parseProject(withTracks(captions('t2', 1, { language })))
      expect(result.ok && result.project.timeline.tracks[1].language).toBe(language)
    })

    it.each([
      ['a number', 1],
      ['null', null],
      ['an empty string', ''],
      ['not a tag', 'not a language!'],
      ['an object', { tag: 'en' }],
    ])('refuses a language that is %s, by name', (_label, language) => {
      expect(parseProject(withTracks(captions('t2', 1, { language })))).toEqual({
        ok: false,
        reason: 'timeline.tracks[1].language must be a BCP 47 language tag',
      })
    })
  })

  it('migrates a project with no tracks at all, rather than rejecting it', () => {
    // ensureTimelineHasTracks's own migration branch handles an absent/empty
    // `tracks` array — parseProject must let that through, not reject it.
    const result = parseProject({
      id: 'p', name: 'Trackless', created: 1, modified: 1,
      resolution: { width: 1920, height: 1080 },
      timeline: { clips: [] },
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.project.timeline.tracks).toHaveLength(1)
    }
  })

  it('rejects a clip whose trackId names a track that does not exist', () => {
    const bad = validProject()
    bad.timeline.clips[0].trackId = 'no-such-track'

    const result = parseProject(bad)

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toMatch(/track/i)
    }
  })

  it('rejects duplicate clip ids', () => {
    const bad = validProject()
    const second = { ...bad.timeline.clips[0] }
    bad.timeline.clips = [bad.timeline.clips[0], second]

    const result = parseProject(bad)

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toMatch(/duplicate/i)
    }
  })

  it('rejects input with no timeline at all', () => {
    const result = parseProject({ id: 'p', name: 'No timeline' })

    expect(result.ok).toBe(false)
  })

  it('rejects a non-object payload', () => {
    expect(parseProject(null).ok).toBe(false)
    expect(parseProject('a string').ok).toBe(false)
    expect(parseProject(42).ok).toBe(false)
  })

  it('does not reject a clip whose sourceVideoId matches nothing — media is re-linked separately', () => {
    const project = validProject()
    project.timeline.clips[0].sourceVideoId = 'not-in-any-library'

    const result = parseProject(project)

    expect(result.ok).toBe(true)
  })

  it('accepts a clip carrying a valid crop', () => {
    const good = validProject()
    good.timeline.clips[0].crop = { left: 0.25, top: 0, right: 0.1, bottom: 0 }

    const result = parseProject(good)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.project.timeline.clips[0].crop).toEqual({
        left: 0.25,
        top: 0,
        right: 0.1,
        bottom: 0,
      })
    }
  })

  it('accepts a clip with no crop at all', () => {
    // Which is every clip in every project saved before ESCSUITE-6: absent is
    // not malformed.
    expect(parseProject(validProject()).ok).toBe(true)
  })

  it.each([
    ['a crop that is not an object', 0.5],
    ['a crop that is null', null],
    ['a crop missing an edge', { left: 0.1, top: 0, right: 0 }],
    ['a crop with a non-numeric edge', { left: '0.1', top: 0, right: 0, bottom: 0 }],
    ['a crop with a NaN edge', { left: Number.NaN, top: 0, right: 0, bottom: 0 }],
    ['a crop with a negative edge', { left: -0.1, top: 0, right: 0, bottom: 0 }],
    ['a crop that leaves no picture', { left: 0.6, top: 0, right: 0.6, bottom: 0 }],
    ['a crop that over-crops vertically', { left: 0, top: 0.6, right: 0, bottom: 0.6 }],
  ])('rejects %s, naming the clip (ESCSUITE-6)', (_label, badCrop) => {
    const bad = validProject()
    // The cast is the point: this is what JSON.parse hands over, and the type
    // checker is not what stops it reaching the renderer.
    bad.timeline.clips[0].crop = badCrop as never

    expect(parseProject(bad)).toEqual({ ok: false, reason: 'Clip "c1" has an invalid crop' })
  })

  describe('transform validation (ESCSUITE-173)', () => {
    it('accepts a clip carrying a valid transform', () => {
      expect(parseProject(validProject()).ok).toBe(true)
    })

    it('accepts a clip with no transform at all', () => {
      const noTransform = validProject()
      delete (noTransform.timeline.clips[0] as Partial<typeof noTransform.timeline.clips[0]>).transform

      expect(parseProject(noTransform).ok).toBe(true)
    })

    it.each([
      ['a transform that is not an object', 0.5],
      ['a transform that is null', null],
      ['a transform missing scaleY', { x: 0.5, y: 0.5, scaleX: 1, rotation: 0, opacity: 1 }],
      ['a transform with a non-numeric scaleX', { x: 0.5, y: 0.5, scaleX: '1', scaleY: 1, rotation: 0, opacity: 1 }],
      ['a transform with a NaN scaleX', { x: 0.5, y: 0.5, scaleX: NaN, scaleY: 1, rotation: 0, opacity: 1 }],
      ['a transform with scaleX of zero', { x: 0.5, y: 0.5, scaleX: 0, scaleY: 1, rotation: 0, opacity: 1 }],
      ['a transform with a negative scaleY', { x: 0.5, y: 0.5, scaleX: 1, scaleY: -1, rotation: 0, opacity: 1 }],
      ['a transform with a non-finite rotation', { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: Infinity, opacity: 1 }],
      ['a transform with a non-numeric x', { x: '0.5', y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 }],
      ['a transform with a NaN y', { x: 0.5, y: NaN, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 }],
      ['a transform with a null rotation', { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: null, opacity: 1 }],
      ['a transform with a non-finite opacity', { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: Infinity }],
      // Rereview NIT: the earlier four rows left `Number.isFinite(x)`,
      // `typeof y === 'number'` and `Number.isFinite(scaleY)`'s false sides
      // unreached (the `scaleX: NaN` row above hits `Number.isFinite(scaleX)`
      // instead, and `scaleY: -1` fails on `> 0`, not finiteness).
      ['a transform with a non-finite x', { x: Infinity, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 }],
      ['a transform with a non-numeric y', { x: 0.5, y: 'a', scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 }],
      ['a transform with a non-finite scaleY', { x: 0.5, y: 0.5, scaleX: 1, scaleY: NaN, rotation: 0, opacity: 1 }],
    ])('rejects %s, naming the clip (ESCSUITE-173)', (_label, badTransform) => {
      const bad = validProject()
      // The cast is the point: this is what JSON.parse hands over, and the
      // type checker is not what stops a `scaleX: 0` reaching
      // `cropDrag.ts`'s `sourceDelta`, which divides by it.
      bad.timeline.clips[0].transform = badTransform as never

      expect(parseProject(bad)).toEqual({ ok: false, reason: 'Clip "c1" has an invalid transform' })
    })
  })

  describe('duration and position validation (ESCSUITE-257)', () => {
    it.each([
      ['zero', 0],
      ['negative', -1],
      ['NaN', NaN],
      ['Infinity', Infinity],
      ['a string', '2'],
      ['null', null],
    ])('rejects a clip whose duration is %s, naming the clip', (_label, badDuration) => {
      const bad = validProject()
      bad.timeline.clips[0].duration = badDuration as never

      expect(parseProject(bad)).toEqual({ ok: false, reason: 'Clip "c1" has an invalid duration' })
    })

    it('accepts a positive duration', () => {
      const good = validProject()
      good.timeline.clips[0].duration = 0.001

      expect(parseProject(good).ok).toBe(true)
    })

    it.each([
      ['NaN', NaN],
      ['a string', '1'],
      ['null', null],
      ['Infinity', Infinity],
    ])('rejects a clip whose timelinePosition is %s, naming the clip', (_label, badPosition) => {
      const bad = validProject()
      bad.timeline.clips[0].timelinePosition = badPosition as never

      expect(parseProject(bad)).toEqual({ ok: false, reason: 'Clip "c1" has an invalid timelinePosition' })
    })

    it('accepts an absent timelinePosition, which migration defaults', () => {
      const good = validProject()
      delete (good.timeline.clips[0] as Partial<typeof good.timeline.clips[0]>).timelinePosition

      expect(parseProject(good).ok).toBe(true)
    })
  })

  // ESCSUITE-302. A clip's source trim points, refused by name like duration:
  // every clip the app writes carries both, and the migration supplies neither,
  // so an absent one is refused too (it would read the source at NaN).
  describe('trim point validation (ESCSUITE-302)', () => {
    it.each([
      ['NaN', NaN],
      ['negative', -1],
      ['a string', '0'],
      ['Infinity', Infinity],
      ['null', null],
      ['absent', undefined],
    ])('rejects a clip whose startTime is %s, naming the clip', (_label, badStart) => {
      const bad = validProject()
      bad.timeline.clips[0].startTime = badStart as never

      expect(parseProject(bad)).toEqual({ ok: false, reason: 'Clip "c1" has an invalid startTime' })
    })

    it.each([
      ['NaN', NaN],
      ['equal to startTime', 1],
      ['less than startTime', 0.5],
      ['Infinity', Infinity],
      ['a string', '2'],
      ['absent', undefined],
    ])('rejects a clip whose endTime is %s, naming the clip', (_label, badEnd) => {
      const bad = validProject()
      bad.timeline.clips[0].startTime = 1
      bad.timeline.clips[0].endTime = badEnd as never

      expect(parseProject(bad)).toEqual({ ok: false, reason: 'Clip "c1" has an invalid endTime' })
    })

    it('accepts a pair whose length differs from duration: an extended image or overlay keeps its own', () => {
      const good = validProject()
      good.timeline.clips[0].startTime = 0
      good.timeline.clips[0].endTime = 0.5
      good.timeline.clips[0].duration = 7

      expect(parseProject(good).ok).toBe(true)
    })

    it('accepts a trimmed pair that starts after 0', () => {
      const good = validProject()
      good.timeline.clips[0].startTime = 3
      good.timeline.clips[0].endTime = 3.25

      expect(parseProject(good).ok).toBe(true)
    })
  })

  describe('resolution validation (ESCSUITE-152)', () => {
    it.each([
      ['null', null],
      ['a string', '1080p'],
      ['0x0', { width: 0, height: 0 }],
      ['negative dimensions', { width: -1920, height: -1080 }],
      ['NaN dimensions', { width: NaN, height: NaN }],
      ['a missing width', { height: 1080 }],
      ['one more than 8K wide', { width: 7681, height: 4320 }],
    ])('rejects a project whose resolution is %s', (_label, badResolution) => {
      const bad = { ...validProject(), resolution: badResolution }

      const result = parseProject(bad)

      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toMatch(/resolution/i)
      }
    })

    it('still accepts odd dimensions — the exporters round those to even (ESCSUITE-111)', () => {
      const odd = validProject()
      odd.resolution = { width: 1921, height: 1081 }

      const result = parseProject(odd)

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.project.resolution).toEqual({ width: 1921, height: 1081 })
      }
    })

    // ESCSUITE-535: a project file stores only the size, so every preset the
    // picker offers has to come back from a saved file unchanged.
    it.each(Object.entries(RESOLUTION_PRESETS))('loads a project saved at the %s preset back at its own size', (_key, preset) => {
      const saved = validProject()
      saved.resolution = { width: preset.width, height: preset.height }

      const result = parseProject(JSON.parse(JSON.stringify(saved)))

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.project.resolution).toEqual({ width: preset.width, height: preset.height })
      }
    })

    it('accepts the 8K ceiling exactly', () => {
      const atCeiling = validProject()
      atCeiling.resolution = { width: 7680, height: 4320 }

      const result = parseProject(atCeiling)

      expect(result.ok).toBe(true)
    })

    it('leaves a project with no resolution at all to the migration default (1920x1080)', () => {
      const noResolution: Record<string, unknown> = { ...validProject() }
      delete noResolution.resolution

      const result = parseProject(noResolution)

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.project.resolution).toEqual({ width: 1920, height: 1080 })
      }
    })
  })
})

describe('the editor block (ESCSUITE-245)', () => {
  const project = (): Project => ({
    id: 'p', name: 'Valid', created: 1, modified: 1,
    resolution: { width: 1920, height: 1080 },
    timeline: {
      tracks: [{ id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 }],
      clips: [{
        id: 'c1', sourceVideoId: 'v1', name: 'c1', startTime: 0, endTime: 10, duration: 10,
        trackId: 't1', timelinePosition: 0, blendMode: 'normal',
        transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
        effects: { blur: 0 }, transition: { type: 'none', duration: 0.5 },
      }],
      textOverlays: [], shapeOverlays: [], duration: 10,
    },
  })
  const marker = (id: string, time: number) => ({ id, time, label: id, color: '#ffcc00' })
  const block = (over: Record<string, unknown> = {}) => ({ inPoint: 1, outPoint: 4, markers: [], ...over })

  it('accepts a file with no editor block and returns none', () => {
    const result = parseProject(project())
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.editor).toBeUndefined()
  })

  it('accepts a valid block and sorts its markers by time', () => {
    const result = parseProject(project(), block({ markers: [marker('c', 9), marker('a', 2), marker('b', 5)] }))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.editor).toEqual(block({ markers: [marker('a', 2), marker('b', 5), marker('c', 9)] }))
    }
  })

  it('accepts null points and one-sided points', () => {
    for (const b of [block({ inPoint: null, outPoint: null }), block({ inPoint: 2, outPoint: null }), block({ inPoint: null, outPoint: 0 })]) {
      const result = parseProject(project(), b)
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.editor).toEqual(b)
    }
  })

  it.each([
    ['an inverted pair', block({ inPoint: 4, outPoint: 1 }), 'editor.inPoint'],
    ['an equal pair', block({ inPoint: 3, outPoint: 3 }), 'editor.inPoint'],
    ['a negative inPoint', block({ inPoint: -1, outPoint: 4 }), 'editor.inPoint'],
    ['a NaN outPoint', block({ outPoint: NaN }), 'editor.outPoint'],
    ['a string outPoint', block({ outPoint: '4' }), 'editor.outPoint'],
    ['a missing inPoint', { outPoint: 4, markers: [] }, 'editor.inPoint'],
    ['markers that are not an array', block({ markers: {} }), 'editor.markers'],
    ['a marker that is not an object', block({ markers: [marker('a', 1), 7] }), 'editor.markers[1]'],
    ['a marker with a non-string id', block({ markers: [{ ...marker('a', 1), id: 5 }] }), 'editor.markers[0].id'],
    ['a duplicate marker id', block({ markers: [marker('a', 1), marker('a', 2)] }), 'editor.markers[1].id'],
    ['a negative marker time', block({ markers: [marker('z', 0), marker('y', 0), marker('a', -1)] }), 'editor.markers[2].time'],
    ['a NaN marker time', block({ markers: [marker('a', NaN)] }), 'editor.markers[0].time'],
    ['a non-string label', block({ markers: [{ ...marker('a', 1), label: 1 }] }), 'editor.markers[0].label'],
    ['a non-string color', block({ markers: [{ ...marker('a', 1), color: null }] }), 'editor.markers[0].color'],
    ['a block that is not an object', 'nope', 'editor'],
  ])('refuses %s, naming the field', (_label, bad, field) => {
    const result = parseProject(project(), bad)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain(field)
  })

  it('clamps points past the timeline to its length and keeps a marker past the end', () => {
    const result = parseProject(project(), block({ inPoint: 3, outPoint: 99, markers: [marker('late', 50)] }))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.editor).toEqual(block({ inPoint: 3, outPoint: 10, markers: [marker('late', 50)] }))
    }
  })

  it.each([
    ['an in point past the end', block({ inPoint: 12, outPoint: null }), block({ inPoint: null, outPoint: null })],
    ['an in point exactly at the end', block({ inPoint: 10, outPoint: null }), block({ inPoint: null, outPoint: null })],
    ['an out point past the end', block({ inPoint: null, outPoint: 12 }), block({ inPoint: null, outPoint: null })],
    ['a lone in point inside the timeline', block({ inPoint: 9, outPoint: null }), block({ inPoint: 9, outPoint: null })],
    ['a lone out point exactly at the end', block({ inPoint: null, outPoint: 10 }), block({ inPoint: null, outPoint: 10 })],
  ])('one-sided: %s', (_label, given, expected) => {
    const result = parseProject(project(), given)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.editor).toEqual(expected)
  })

  it('drops a range that collapses to nothing once clamped', () => {
    const result = parseProject(project(), block({ inPoint: 20, outPoint: 30 }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.editor).toEqual(block({ inPoint: null, outPoint: null }))
  })

  it('does not touch the project it returns', () => {
    const result = parseProject(project(), block())
    expect(result.ok && 'editor' in result.project).toBe(false)
  })
})

describe('repairEditorBlock — the autosave is repaired, not refused (ESCSUITE-245)', () => {
  const marker = (id: string, time: number) => ({ id, time, label: '', color: '#fff' })
  const clips = [{ timelinePosition: 0, duration: 10 }] as never

  it('recovers markers when an old session set both points at the same time (ESCSUITE-683)', () => {
    const markers = [marker('keep', 1)]
    expect(repairEditorBlock({ inPoint: 0, outPoint: 0, markers }, clips)).toEqual({
      inPoint: null, outPoint: null, markers,
    })
  })

  it('returns defaults, silently, for an old snapshot with no block', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(repairEditorBlock(undefined, clips)).toEqual({ inPoint: null, outPoint: null, markers: [] })
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('applies a valid block, sorted and clamped', () => {
    const out = repairEditorBlock({ inPoint: 2, outPoint: 40, markers: [marker('b', 6), marker('a', 1)] }, clips)
    expect(out).toEqual({ inPoint: 2, outPoint: 10, markers: [marker('a', 1), marker('b', 6)] })
  })

  it('drops a lone point past the end on the snapshot path too', () => {
    expect(repairEditorBlock({ inPoint: 10, outPoint: null, markers: [] }, clips).inPoint).toBeNull()
    expect(repairEditorBlock({ inPoint: null, outPoint: 11, markers: [] }, clips).outPoint).toBeNull()
  })

  it('drops a malformed block to defaults with one warning naming the field', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = repairEditorBlock({ inPoint: 5, outPoint: 1, markers: [marker('a', 1)] }, clips)
    expect(out).toEqual({ inPoint: null, outPoint: null, markers: [] })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toContain('editor.inPoint')
    warn.mockRestore()
  })
})

describe('a session carrying a non-finite transform is repaired (ESCSUITE-255)', () => {
  beforeEach(resetStoreForTest)

  const sessionWith = (transform: Record<string, unknown>) => ({
    id: 'p',
    name: 'Saved before the fix',
    created: 1,
    modified: 1,
    resolution: { width: 1920, height: 1080 },
    timeline: {
      tracks: [
        { id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 },
      ],
      clips: [
        {
          id: 'c1', sourceVideoId: 'v1', name: 'c1', startTime: 0, endTime: 2, duration: 2,
          trackId: 't1', timelinePosition: 0, blendMode: 'normal',
          transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, ...transform },
          effects: { blur: 0 }, transition: { type: 'none', duration: 0.5 },
        },
      ],
      textOverlays: [],
      shapeOverlays: [],
      duration: 2,
    },
  })

  it('replaces an infinite or non-positive scale with 1 and warns once, naming the clip', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    store().setProject(sessionWith({ scaleX: Infinity, scaleY: 0 }) as unknown as Project)

    const t = store().project.timeline.clips[0].transform
    expect(t.scaleX).toBe(1)
    expect(t.scaleY).toBe(1)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toContain('c1')
    warn.mockRestore()
  })

  it('replaces a non-finite x, y, rotation and opacity with the default, keeping the rest', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    store().setProject(
      sessionWith({ x: NaN, y: Infinity, rotation: NaN, opacity: -Infinity, scaleX: 2 }) as unknown as Project
    )

    expect(store().project.timeline.clips[0].transform).toMatchObject({
      x: 0.5, y: 0.5, rotation: 0, opacity: 1, scaleX: 2,
    })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('repairs a scale the structured clone turned into null or a string', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    store().setProject(sessionWith({ scaleX: null, opacity: '1' }) as unknown as Project)

    expect(store().project.timeline.clips[0].transform).toMatchObject({ scaleX: 1, opacity: 1 })
    warn.mockRestore()
  })

  it('leaves a healthy session untouched, the clip object included, and says nothing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const healthy = sessionWith({ scaleX: 0.5 })

    store().setProject(healthy as unknown as Project)

    expect(store().project.timeline.clips[0]).toBe(healthy.timeline.clips[0])
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('repairs on the migration path (a track-less project) as well', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const legacy = sessionWith({ scaleX: Infinity })
    legacy.timeline.tracks = []

    store().setProject(legacy as unknown as Project)

    expect(store().project.timeline.clips[0].transform.scaleX).toBe(1)
    warn.mockRestore()
  })

  it('still refuses the same project as a file: scaleX null is parseProject\'s refusal', () => {
    const result = parseProject(sessionWith({ scaleX: null }))

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toMatch(/transform/)
  })
})

// ESCSUITE-300. A legacy overlay's startTime / endTime are timeline times the
// conversion turns into a clip's position and length. A pair that is not two
// finite numbers used to convert into a NaN-length clip that parsed and was
// refused only at export. It is repaired in the migration instead (the
// ESCSUITE-173 / 255 split for a shape the app once wrote): it starts where its
// startTime says when that is usable, else at 0, and lasts the 5 s an overlay
// added in the editor lasts. One warning per parse names how many were repaired.
describe('a legacy overlay with no usable start and end time is repaired (ESCSUITE-300)', () => {
  const withOverlays = (text: Record<string, unknown>[] | undefined, shape?: Record<string, unknown>[]) => {
    const legacy = projectWithLegacyOverlays()
    return { ...legacy, timeline: { ...legacy.timeline, textOverlays: text, shapeOverlays: shape ?? [] } }
  }
  const text = (window: Record<string, unknown>) => ({ ...projectWithLegacyOverlays().timeline.textOverlays![0], ...window })
  const shape = (window: Record<string, unknown>) => ({ ...projectWithLegacyOverlays().timeline.shapeOverlays![0], ...window })

  const parsed = (input: unknown) => {
    const result = parseProject(input)
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    return result.project
  }
  const clip = (project: Project, id: string) => project.timeline.clips.find((c) => c.id === id)!

  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    warn.mockRestore()
  })

  it.each([
    ['no start or end at all', { startTime: undefined, endTime: undefined }, 0],
    ['a NaN start', { startTime: NaN, endTime: 3 }, 0],
    ['a start that is a string', { startTime: '1', endTime: 3 }, 0],
    ['an end that JSON wrote as null', { startTime: 4, endTime: null }, 4],
    ['an infinite end', { startTime: 2, endTime: Infinity }, 2],
    ['a negative start and no end', { startTime: -2, endTime: undefined }, 0],
  ])('gives an overlay with %s a 5 s window and warns once', (_label, window, position) => {
    const project = parsed(withOverlays([text(window)]))

    expect(clip(project, 'legacy-text-text1')).toMatchObject({
      timelinePosition: position,
      duration: 5,
      startTime: 0,
      endTime: 5,
    })
    expect(project.timeline.duration).toBe(position + 5)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toBe('Repaired the start and end times of 1 legacy overlay; each now lasts 5 s')
  })

  // Fix round 1 (review minor 1): two finite times whose difference overflows
  // converted into an Infinity-length clip, the same failure as a NaN pair.
  it('repairs a finite pair whose length overflows, starting it at 0 rather than at its negative start', () => {
    const project = parsed(withOverlays([text({ startTime: -1.7e308, endTime: 1.7e308 })]))

    expect(clip(project, 'legacy-text-text1')).toMatchObject({ timelinePosition: 0, duration: 5, startTime: 0, endTime: 5 })
    expect(project.timeline.duration).toBe(5)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('repairs the reversed overflowing pair into a clip of finite length', () => {
    const project = parsed(withOverlays([text({ startTime: 1.7e308, endTime: -1.7e308 })]))

    const repaired = clip(project, 'legacy-text-text1')
    expect(Number.isFinite(repaired.duration) && repaired.duration > 0).toBe(true)
    expect(Number.isFinite(project.timeline.duration)).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('warns once for the whole parse, counting every overlay it repaired', () => {
    const project = parsed(withOverlays([text({ startTime: NaN })], [shape({ endTime: undefined }), shape({ id: 'ok' })]))

    expect(clip(project, 'legacy-text-text1').duration).toBe(5)
    expect(clip(project, 'legacy-shape-shape1').duration).toBe(5)
    expect(clip(project, 'legacy-shape-ok').duration).toBe(2)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toBe('Repaired the start and end times of 2 legacy overlays; each now lasts 5 s')
  })

  it('repairs a shape overlay when the project has no text overlays list at all', () => {
    const project = parsed(withOverlays(undefined, [shape({ startTime: 'x' })]))

    expect(clip(project, 'legacy-shape-shape1')).toMatchObject({ timelinePosition: 0, duration: 5 })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('converts a project whose pairs are usable exactly as before, and says nothing', () => {
    const legacy = projectWithLegacyOverlays()
    const project = parsed(legacy)

    // convertLegacyOverlays is the conversion this ticket leaves alone: the
    // repair must not change one byte of a file that loads today.
    expect(project.timeline).toEqual(convertLegacyOverlays(projectWithLegacyOverlays().timeline))
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([
    ['an inverted pair', { startTime: 4, endTime: 2 }],
    ['a zero-length pair', { startTime: 4, endTime: 4 }],
  ])('leaves %s to the conversion, which has always clamped it to 0.1 s', (_label, window) => {
    const project = parsed(withOverlays([text(window)]))

    expect(clip(project, 'legacy-text-text1')).toMatchObject({ timelinePosition: 4, duration: 0.1 })
    expect(warn).not.toHaveBeenCalled()
  })
})

// ESCSUITE-304. Before the fix, splitting an overlay gave its second half a
// non-zero `startTime`, and a trim then wrote that offset into the pair. The
// app wrote such files itself, so the pair is repaired, not refused: an
// overlay's pair is always 0 / duration. A media clip's pair is its source
// window and is never touched. One warning per parse counts the repairs.
describe('an overlay clip whose start and end times are not 0 / duration is repaired (ESCSUITE-304)', () => {
  const baseClip = {
    trackId: 't1', blendMode: 'normal',
    transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
    effects: { blur: 0 }, transition: { type: 'none', duration: 0.5 },
  }
  const overlay = (id: string, startTime: number, endTime: number, duration: number) => ({
    ...baseClip, id, sourceVideoId: '', name: id, overlayType: 'text', timelinePosition: 0,
    textData: { text: id }, startTime, endTime, duration,
  })
  const media = (id: string, startTime: number, endTime: number, duration: number) => ({
    ...baseClip, id, sourceVideoId: 'v1', name: id, timelinePosition: 0, startTime, endTime, duration,
  })
  const projectWith = (clips: Record<string, unknown>[]) => ({
    id: 'p', name: 'p', created: 1, modified: 1, resolution: { width: 1920, height: 1080 },
    timeline: {
      tracks: [{ id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 }],
      clips, textOverlays: [], shapeOverlays: [], duration: 5,
    },
  })
  const parsed = (input: unknown) => {
    const result = parseProject(input)
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    return result.project
  }
  const clip = (project: Project, id: string) => project.timeline.clips.find((c) => c.id === id)!

  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    warn.mockRestore()
  })

  it('repairs a split half that carried its split offset as startTime, and warns once', () => {
    const project = parsed(projectWith([overlay('o1', 4, 9, 5)]))

    expect(clip(project, 'o1')).toMatchObject({ startTime: 0, endTime: 5, duration: 5 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toBe('Repaired the start and end times of 1 overlay clip to 0 and its duration')
  })

  it('repairs an end time that is not the duration when the start is already 0', () => {
    const project = parsed(projectWith([overlay('o1', 0, 7, 5)]))

    expect(clip(project, 'o1')).toMatchObject({ startTime: 0, endTime: 5, duration: 5 })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('counts every overlay it repaired in the one warning', () => {
    const project = parsed(projectWith([overlay('o1', 4, 9, 5), overlay('o2', 2, 3, 1), overlay('ok', 0, 5, 5)]))

    expect(clip(project, 'o2')).toMatchObject({ startTime: 0, endTime: 1, duration: 1 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toBe('Repaired the start and end times of 2 overlay clips to 0 and their duration')
  })

  it('leaves a media clip with the same numbers alone: its pair is its source window', () => {
    const input = projectWith([media('m1', 4, 9, 5)])
    const project = parsed(input)

    expect(clip(project, 'm1')).toMatchObject({ startTime: 4, endTime: 9, duration: 5 })
    expect(warn).not.toHaveBeenCalled()
  })

  // Review round 1. The second half of a split overlay trimmed in past its
  // inherited startTime: both extendable trim arms wrote endTime = the dragged
  // length, and trimClip then stored duration = endTime - startTime <= 0. That
  // exact shape can only have come from that trim, so the dragged length is
  // endTime, and the clip is repaired before the duration / trim-point
  // refusals see it. Every other <= 0 shape is still refused.
  it('repairs a trim that drove the length to or below 0 to the length the drag asked for', () => {
    const project = parsed(projectWith([overlay('o1', 4, 2, -2), overlay('o2', 4, 4, 0)]))

    expect(clip(project, 'o1')).toMatchObject({ startTime: 0, endTime: 2, duration: 2 })
    expect(clip(project, 'o2')).toMatchObject({ startTime: 0, endTime: 4, duration: 4 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toBe('Repaired the start and end times of 2 overlay clips to 0 and their duration')
  })

  it('counts a trim-driven repair and a positive-duration repair in the one warning', () => {
    const project = parsed(projectWith([overlay('o1', 4, 2, -2), overlay('o2', 4, 9, 5)]))

    expect(clip(project, 'o1')).toMatchObject({ startTime: 0, endTime: 2, duration: 2 })
    expect(clip(project, 'o2')).toMatchObject({ startTime: 0, endTime: 5, duration: 5 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toBe('Repaired the start and end times of 2 overlay clips to 0 and their duration')
  })

  it.each([
    ['a media clip with the same numbers', media('m1', 4, 2, -2), 'invalid duration'],
    ['an overlay a trim drove to endTime 0', overlay('o1', 4, 0, -4), 'invalid duration'],
    ['an overlay with duration 0 and endTime 0', overlay('o1', 0, 0, 0), 'invalid duration'],
    ['an overlay whose end is shorter than the shortest trim', overlay('o1', 4, 0.05, 0.05 - 4), 'invalid duration'],
    ['an overlay whose duration is not its end minus its start', overlay('o1', 4, 2, -5), 'invalid duration'],
    ['an overlay whose start is not a finite number', { ...overlay('o1', 4, 2, -2), startTime: Infinity, duration: -Infinity }, 'invalid duration'],
    ['an overlay whose end is not a number', { ...overlay('o1', 4, 2, -2), endTime: '2' }, 'invalid duration'],
  ])('still refuses %s', (_label, bad, reason) => {
    const result = parseProject(projectWith([bad]))

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.reason).toContain(reason)
  })

  it('repairs the same trim-driven shape in the app\'s own session, never leaving it at or below 0', () => {
    resetStoreForTest()
    const session = projectWith([overlay('o1', 4, 2, -2)]) as unknown as Project

    store().setProject(session)

    expect(store().project.timeline.clips[0]).toMatchObject({ startTime: 0, endTime: 2, duration: 2 })
    expect(store().project.timeline.duration).toBe(2)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('says nothing and changes nothing when every overlay is already 0 / duration', () => {
    const input = projectWith([overlay('ok', 0, 5, 5), media('m1', 4, 9, 5)])
    const project = parsed(input)

    expect(project.timeline.clips).toEqual(input.timeline.clips)
    expect(warn).not.toHaveBeenCalled()
  })
})

// ESCSUITE-565 (review): the renderer already draws a redaction opaque
// whatever its clip says, but a hand-edited file that leaves one see-through
// used to open with a clip every store guard then refused to touch — the box
// could not even be moved. It is repaired on load to the redaction the store
// would allow, keeping its name, box and timing.
describe('a redaction a file left see-through is repaired on load (ESCSUITE-565)', () => {
  beforeEach(resetStoreForTest)
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const fileWith = (redaction: Record<string, unknown>) => ({
    id: 'p',
    name: 'Hand-edited',
    created: 1,
    modified: 1,
    resolution: { width: 1920, height: 1080 },
    timeline: {
      tracks: [
        { id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 },
      ],
      clips: [
        {
          id: 'r1', sourceVideoId: '', name: 'Card number', startTime: 0, endTime: 2, duration: 2,
          trackId: 't1', timelinePosition: 0, blendMode: 'normal', overlayType: 'shape',
          transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
          effects: { blur: 0 }, transition: { type: 'none', duration: 0.5 },
          shapeData: {
            type: 'rectangle', x: 0.3, y: 0.4, width: 0.2, height: 0.1, fillColor: '#000000ff',
            strokeColor: '#000000', strokeWidth: 0, rotation: 0, redact: true,
          },
          ...redaction,
        },
      ],
      textOverlays: [],
      shapeOverlays: [],
      duration: 2,
    },
  })

  it('raises its opacity and fill alpha, drops its blur and see-through animation, and lets it move', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parsed = parseProject(fileWith({
      transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 0.5 },
      effects: { blur: 4 },
      animation: {
        ...DEFAULT_ANIMATION,
        in: { type: 'scale', duration: 0.5, easing: 'linear' },
        keyframes: { opacity: [{ time: 0, value: 0, easing: 'linear' }] },
      },
    }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const clip = parsed.project.timeline.clips[0]
    expect(clip).toMatchObject({
      name: 'Card number',
      transform: { opacity: 1 },
      effects: { blur: 0 },
      shapeData: { type: 'rectangle', fillColor: '#000000ff', x: 0.3, y: 0.4, width: 0.2, redact: true },
      animation: { in: { type: 'none' } },
    })
    expect(clip.animation?.keyframes.opacity).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)

    store().setProject(parsed.project)
    expect(store().updateClipTransform('r1', { scaleX: 1.5 })).toBe(true)
    expect(store().updateShapeOverlayData('r1', { x: 0.35 })).toBe(true)
  })

  it('raises a fill below full alpha, keeping its colour', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parsed = parseProject(fileWith({
      shapeData: {
        type: 'ellipse', x: 0.3, y: 0.4, width: 0.2, height: 0.1, fillColor: '#33669980',
        strokeColor: '#000000', strokeWidth: 0, rotation: 0, redact: true,
      },
    }))
    expect(parsed.ok && parsed.project.timeline.clips[0].shapeData).toMatchObject({
      type: 'rectangle', fillColor: '#336699ff', redact: true,
    })
  })

  it('drops a transition it carries, keeping its length', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parsed = parseProject(fileWith({ transition: { type: 'fade', duration: 1 } }))
    expect(parsed.ok && parsed.project.timeline.clips[0]).toMatchObject({
      name: 'Card number',
      transition: { type: 'none', duration: 1 },
    })
  })

  it('leaves a redaction that already holds exactly as it is, and warns nothing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const input = fileWith({})
    const parsed = parseProject(input)
    expect(parsed.ok && parsed.project.timeline.clips).toEqual(input.timeline.clips)
    expect(warn).not.toHaveBeenCalled()
  })
})
