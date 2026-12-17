// How-to videos (ESCSUITE-596): every ESCAPEARTIST project committed for a
// how-to video under apps/e2e/howto/<id>/ must be one ARTIST itself would
// open, render and write.
//
// - `parseProject` accepts it, so it opens in the editor and the headless kit
//   validates it the same way.
// - Its captions are on a Captions track and pass "Check captions" with no
//   finding (reading rate, line length, lines, duration, overlap).
// - Each zoom on the take clip is exactly what Zoom to region writes for the
//   region and timing named in callouts.json, so the zoom can be redone from
//   the editor and come out the same.
//
// The recording, the shift by CRAFT's marks and the render are
// apps/e2e/howto/*.howto.ts and apps/e2e/scripts/howto.mjs; see
// docs/reference/howto-videos.md.
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseProject } from '../store/projectMigration'
import type { Clip, Project } from '../store/types'
import { captionCuesOf, checkCaptions } from '../core/captionCheck'
import { ZOOM_PROPERTIES, planZoomToRegion, type ZoomRect, type ZoomSettings } from './zoomToRegion'

interface Callouts {
  id: string
  take: { clipId: string; sourceId: string; width: number; height: number }
  zooms: { step: string; start: number; region: ZoomRect; settings: ZoomSettings; anchor: string }[]
}

const HOWTO_DIR = fileURLToPath(new URL('../../../e2e/howto/', import.meta.url))

const videos = readdirSync(HOWTO_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const read = (file: string) => JSON.parse(readFileSync(`${HOWTO_DIR}${entry.name}/${file}`, 'utf8'))
    return {
      id: entry.name,
      project: read('project.json').project as Project,
      callouts: read('callouts.json') as Callouts,
    }
  })

/** The take clip with every zoom's four keyframes taken out: what Zoom to region started from. */
function withoutZooms(take: Clip, callouts: Callouts): Clip {
  const keyframes = { ...take.animation!.keyframes }
  for (const property of ZOOM_PROPERTIES) {
    const kept = (keyframes[property] ?? []).filter(
      (kf) =>
        !callouts.zooms.some(
          (z) => kf.time >= z.start - 1e-6 && kf.time <= z.start + z.settings.transition * 2 + z.settings.hold + 1e-6
        )
    )
    if (kept.length > 0) keyframes[property] = kept
    else delete keyframes[property]
  }
  return { ...take, animation: { ...take.animation!, keyframes } }
}

describe('committed how-to video projects', () => {
  it('there is at least one', () => {
    expect(videos.length).toBeGreaterThan(0)
  })

  describe.each(videos)('$id', ({ id, project, callouts }) => {
    it('names its folder', () => {
      expect(callouts.id).toBe(id)
    })

    it('opens in ESCAPEARTIST', () => {
      const parsed = parseProject(project)
      expect(parsed.ok ? 'ok' : parsed.reason).toBe('ok')
    })

    it('is the size of the take, and its take clip names the take', () => {
      expect(project.resolution).toEqual({ width: callouts.take.width, height: callouts.take.height })
      const take = project.timeline.clips.find((clip) => clip.id === callouts.take.clipId)
      expect(take?.sourceVideoId).toBe(callouts.take.sourceId)
    })

    it('has captions on a Captions track that pass Check captions', () => {
      const cues = captionCuesOf(project.timeline.clips, project.timeline.tracks)
      expect(cues.length).toBeGreaterThan(0)
      expect(checkCaptions(cues)).toEqual([])
    })

    it('zooms exactly as Zoom to region would', () => {
      const take = project.timeline.clips.find((clip) => clip.id === callouts.take.clipId)!
      expect(callouts.zooms.length).toBeGreaterThan(0)
      let clip = withoutZooms(take, callouts)
      for (const zoom of callouts.zooms) {
        const plan = planZoomToRegion({
          clip,
          source: { width: callouts.take.width, height: callouts.take.height },
          project: project.resolution,
          clipTime: zoom.start,
          region: zoom.region,
          settings: zoom.settings,
        })
        if (!plan.ok) throw new Error(plan.reason)
        expect(plan.region).toEqual(zoom.region)
        clip = { ...clip, animation: { ...clip.animation!, keyframes: plan.keyframes } }
      }
      for (const property of ZOOM_PROPERTIES) {
        expect(take.animation!.keyframes[property]).toEqual(clip.animation!.keyframes[property])
      }
    })
  })
})
