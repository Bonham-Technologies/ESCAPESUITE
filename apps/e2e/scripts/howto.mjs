/**
 * The deterministic half of the how-to video pipeline (ESCSUITE-596).
 *
 * A how-to video is recorded by ESCAPECRAFT from a real tab of the app being
 * shown, finished as an ESCAPEARTIST project committed beside its spec
 * (`apps/e2e/howto/<id>/project.json`) and rendered by the headless ARTIST kit.
 * The spec (`apps/e2e/howto/<id>.howto.ts`) does the browser work; everything
 * here is plain data in, data out, so it is unit-tested in `howto.test.mjs`:
 *
 * - `stepOffsets` reads CRAFT's marks (one at the start, one per step) and
 *   says how far each step landed from its planned time;
 * - `shiftProject` moves each call-out, highlight, caption and zoom by its
 *   step's offset, on a copy, and refuses a shift that would overlap, reorder
 *   or leave the take;
 * - `trimTake` starts the take clip at the first mark;
 * - `checkOneTarget` refuses a capture Chromium could answer with the wrong tab,
 *   and `newTake` picks the recording a run just made out of CRAFT's library;
 * - `checkTake` and `checkAnchors` refuse a take that is missing, empty or the
 *   wrong size, and a control that moved since the project was authored;
 * - `checkPageChanges` refuses a call-out, caption or zoom that would still be
 *   up after the step that leaves its page;
 * - `buildManifest` and `buildJob` write the headless kit's input, and
 *   `buildBundle` a `.veditor` of the finished project to open in ARTIST;
 * - `anchorTarget` says how a control is found on the page, and `clipProject`
 *   and `clipJob` cut the clip a video edits on camera from an earlier take;
 * - `captionsVtt` writes the finished project's captions as the page's caption
 *   file, and `posterTime` says which moment of the video is its poster.
 *
 * The committed project is never written to: every function returns a copy.
 * See `docs/reference/howto-videos.md`.
 */

import { MAX_RELEASE_VIDEO_BYTES } from '../../../scripts/release-videos.mjs'

/** The title the demo tab takes just before CRAFT asks to share a tab. */
export const HOWTO_TARGET_TITLE = 'ESCAPESUITE-HOWTO-TARGET'

/**
 * Chromium's launch arguments for a how-to run: exactly one, which picks the
 * tab whose title holds HOWTO_TARGET_TITLE when CRAFT calls getDisplayMedia,
 * in place of the person who would pick it in the share dialog. The take is
 * a real capture of that tab; nothing stands in for the screen or a device.
 */
export const HOWTO_LAUNCH_ARGS = [`--auto-select-tab-capture-source-by-title=${HOWTO_TARGET_TITLE}`]

/** The port `serve-dist.mjs` serves the combined `dist/` on for a how-to run. */
export const HOWTO_PORT = 5196

/**
 * Refuses a capture Chromium could answer with the wrong tab, or with none: of
 * the titles of every open tab, exactly one must hold the word the launch
 * argument picks a tab by (it matches part of a title). None would leave the
 * share dialog waiting for a person; of two, either might be recorded.
 */
export function checkOneTarget(titles) {
  const holding = titles.filter((title) => title.includes(HOWTO_TARGET_TITLE)).length
  if (holding !== 1) {
    throw new Error(`exactly one open tab must hold the title "${HOWTO_TARGET_TITLE}", ${holding} of ${titles.length} do: ${JSON.stringify(titles)}`)
  }
}

/** The most a step may land from its planned time, in seconds. */
export const MAX_STEP_DRIFT = 1.0

/** Slack for sums of decimals, in seconds. */
const EPSILON = 1e-6

/** The four properties Zoom to region keyframes. */
const ZOOM_PROPERTIES = ['x', 'y', 'scaleX', 'scaleY']

const clone = (value) => JSON.parse(JSON.stringify(value))
const round = (value) => Math.round(value * 1e6) / 1e6
const seconds = (value) => `${value.toFixed(2)} s`

function takeClipOf(project, callouts) {
  const take = project.timeline.clips.find((clip) => clip.id === callouts.take.clipId)
  if (!take) throw new Error(`the project has no take clip "${callouts.take.clipId}"`)
  return take
}

/**
 * How far each step landed from its plan. `marks` are CRAFT's, in seconds
 * from the take's start: the first is made as the demo starts (time 0 of the
 * finished video), then one as each step begins. Returns the first mark and,
 * per step id, `(mark - first mark) - at`; the implicit step `start` is 0.
 */
export function stepOffsets(steps, marks, maxDrift = MAX_STEP_DRIFT) {
  if (!Array.isArray(marks) || marks.length === 0) {
    throw new Error('the take has no marks: CRAFT records one at the start and one per step')
  }
  for (let i = 1; i < steps.length; i++) {
    if (!(steps[i].at > steps[i - 1].at)) {
      throw new Error(`the plan's steps are out of order: "${steps[i].id}" is not after "${steps[i - 1].id}"`)
    }
  }
  if (marks.length !== steps.length + 1) {
    throw new Error(`expected ${steps.length + 1} marks (the start and one per step), got ${marks.length}`)
  }
  for (let i = 1; i < marks.length; i++) {
    if (!(marks[i] > marks[i - 1])) throw new Error(`the marks are out of order at mark ${i + 1} (${marks[i]} s)`)
  }
  const m0 = marks[0]
  const offsets = { start: 0 }
  steps.forEach((step, i) => {
    const offset = round(marks[i + 1] - m0 - step.at)
    if (Math.abs(offset) > maxDrift + EPSILON) {
      throw new Error(
        `step "${step.id}" landed ${seconds(Math.abs(offset))} ${offset > 0 ? 'late' : 'early'} (planned at ${seconds(step.at)}, more than ${maxDrift} s off)`
      )
    }
    offsets[step.id] = offset
  })
  return { m0, offsets }
}

/**
 * A copy of `project` with each anchored clip, and each zoom's keyframes on
 * the take clip, moved by its step's offset. Refuses a clip no step anchors,
 * a clip or zoom shifted outside the take, and clips on one track that would
 * overlap or change order.
 */
export function shiftProject(project, callouts, offsets) {
  const out = clone(project)
  const take = takeClipOf(out, callouts)
  const length = take.duration
  const offsetOf = (step, what) => {
    if (!(step in offsets)) throw new Error(`${what} is anchored to step "${step}", which has no offset`)
    return offsets[step]
  }

  const authored = new Map(project.timeline.clips.map((clip) => [clip.id, clip.timelinePosition]))
  for (const clip of out.timeline.clips) {
    if (clip.id === take.id) continue
    const step = callouts.items[clip.id]
    if (step === undefined) throw new Error(`clip "${clip.id}" is anchored to no step (add it to callouts.json's items)`)
    clip.timelinePosition = round(clip.timelinePosition + offsetOf(step, `clip "${clip.id}"`))
    if (clip.timelinePosition < -EPSILON || clip.timelinePosition + clip.duration > length + EPSILON) {
      throw new Error(
        `clip "${clip.id}" would sit outside the take (${seconds(clip.timelinePosition)} to ${seconds(clip.timelinePosition + clip.duration)} of ${seconds(length)})`
      )
    }
  }

  const byTrack = new Map()
  for (const clip of out.timeline.clips) {
    if (!byTrack.has(clip.trackId)) byTrack.set(clip.trackId, [])
    byTrack.get(clip.trackId).push(clip)
  }
  for (const clips of byTrack.values()) {
    clips.sort((a, b) => authored.get(a.id) - authored.get(b.id))
    for (let i = 1; i < clips.length; i++) {
      const [a, b] = [clips[i - 1], clips[i]]
      if (a.timelinePosition + a.duration > b.timelinePosition + EPSILON) {
        throw new Error(`clips "${a.id}" and "${b.id}" would overlap or swap on track "${a.trackId}"`)
      }
    }
  }

  for (const zoom of callouts.zooms ?? []) {
    const offset = offsetOf(zoom.step, 'a zoom')
    const end = zoom.start + zoom.settings.transition * 2 + zoom.settings.hold
    if (zoom.start + offset < -EPSILON || end + offset > length + EPSILON) {
      throw new Error(`the zoom at ${seconds(zoom.start)} would run outside the take`)
    }
    for (const property of ZOOM_PROPERTIES) {
      const track = take.animation?.keyframes?.[property]
      if (!track) throw new Error(`the take clip has no ${property} keyframes for the zoom at ${seconds(zoom.start)}`)
      for (const keyframe of track) {
        if (keyframe.time >= zoom.start - EPSILON && keyframe.time <= end + EPSILON) {
          keyframe.time = round(keyframe.time + offset)
        }
      }
      for (let i = 1; i < track.length; i++) {
        if (!(track[i].time > track[i - 1].time)) {
          throw new Error(`the zoom at ${seconds(zoom.start)} would reorder the take's ${property} keyframes`)
        }
      }
    }
  }
  return out
}

/**
 * Refuses a clip or a zoom that would show over the wrong page. `callouts.leaves`
 * lists the steps whose action opens another page; everything anchored to an
 * earlier step must be gone when such a step begins, and everything anchored
 * to it or a later one must not have come up yet. `project` is the shifted
 * copy, `offsets` what it was shifted by.
 */
export function checkPageChanges(project, callouts, offsets) {
  const order = new Map([['start', -1], ...callouts.steps.map((step, i) => [step.id, i])])
  const spans = Object.entries(callouts.items).map(([clipId, step]) => {
    const clip = project.timeline.clips.find((c) => c.id === clipId)
    return { what: `clip "${clipId}"`, step, start: clip.timelinePosition, end: clip.timelinePosition + clip.duration }
  })
  for (const zoom of callouts.zooms ?? []) {
    const start = zoom.start + offsets[zoom.step]
    const end = start + zoom.settings.transition * 2 + zoom.settings.hold
    spans.push({ what: `the zoom at ${seconds(zoom.start)}`, step: zoom.step, start, end })
  }
  for (const id of callouts.leaves ?? []) {
    const leaving = callouts.steps[order.get(id)]
    const at = leaving.at + offsets[id]
    for (const { what, step, start, end } of spans) {
      if (order.get(step) < order.get(id) ? end > at + EPSILON : start < at - EPSILON) {
        throw new Error(
          `${what} (${seconds(start)} to ${seconds(end)}) would show over the wrong page: step "${id}" opens another one at ${seconds(at)}`
        )
      }
    }
  }
}

/** A copy of `project` whose take clip starts at the first mark `m0`. */
export function trimTake(project, callouts, m0, takeDuration) {
  const out = clone(project)
  const take = takeClipOf(out, callouts)
  if (m0 + take.duration > takeDuration + EPSILON) {
    throw new Error(
      `the take is too short: ${seconds(takeDuration)} recorded, the video needs ${seconds(take.duration)} after the first mark at ${seconds(m0)}`
    )
  }
  take.startTime = round(m0)
  take.endTime = round(m0 + take.duration)
  return out
}

/**
 * The recording a run just stopped, out of the library every tab shares.
 * `before` holds the ids the library had as Stop was pressed, `takes` what it
 * holds now, and `marks` how many marks the run made in its own ESCAPECRAFT.
 * Null while nothing new is there. Refuses two new recordings, and a new one
 * with other marks: a video that shows ESCAPECRAFT recording saves a recording
 * of its own, which must be in `before`, and one saved late is not the video's.
 * A recording's own id is what tells them apart: its `takeId` is there only
 * when it was saved as separate tracks.
 */
export function newTake({ before, takes, marks }) {
  const known = new Set(before)
  const fresh = takes.filter((take) => !known.has(take.id))
  if (fresh.length === 0) return null
  const names = fresh.map((take) => `"${take.name}"`).join(' and ')
  if (fresh.length > 1) throw new Error(`CRAFT saved ${fresh.length} new takes (${names}), expected one`)
  const made = fresh[0].marks?.length ?? 0
  if (made !== marks) {
    throw new Error(`the new take ${names} has ${made} mark(s), this recording made ${marks}: another recording's take, or marks were lost`)
  }
  return fresh[0]
}

/** Refuses a take that is missing, empty, has no length or is not the expected size. */
export function checkTake(take, expected) {
  if (!take) throw new Error('CRAFT saved no take')
  if (!(take.size > 0)) throw new Error('the take is empty (0 bytes)')
  if (take.width !== expected.width || take.height !== expected.height) {
    throw new Error(`the take is ${take.width}x${take.height}, expected ${expected.width}x${expected.height}`)
  }
  if (!(take.duration > 0)) throw new Error('the take has no length')
}

/**
 * A control's box in page pixels, padded, as an ARTIST shape: centre and size,
 * 0 to 1 of the frame. `frame` is the viewport; a fraction of the page is the
 * same fraction of the take, whatever size Chromium records it at.
 */
export function highlightGeometry(box, padding, frame) {
  return {
    x: round((box.x + box.width / 2) / frame.width),
    y: round((box.y + box.height / 2) / frame.height),
    width: round((box.width + padding * 2) / frame.width),
    height: round((box.height + padding * 2) / frame.height),
  }
}

/**
 * Take pixels per page pixel. The demo tab is laid out at `callouts.viewport`
 * (page pixels, where Playwright measures controls); the take is recorded at
 * `callouts.take`, the project's size, which a zoom region is measured in.
 * The how-to config lays the demo out at 1920x1080, the size CRAFT asks
 * Chromium for, so this is 1: a smaller tab is recorded at 1x or scaled up to
 * the size asked for from one take to the next, and a take of a size the plan
 * does not name is refused (`checkTake`).
 */
export function takeScale(callouts) {
  const sx = callouts.take.width / callouts.viewport.width
  const sy = callouts.take.height / callouts.viewport.height
  if (!(sx > 0) || Math.abs(sx - sy) > 1e-9) {
    throw new Error(`the take (${callouts.take.width}x${callouts.take.height}) is not the viewport (${callouts.viewport.width}x${callouts.viewport.height}) scaled evenly`)
  }
  return sx
}

const scaled = (box, k) => ({ x: box.x * k, y: box.y * k, width: box.width * k, height: box.height * k })

/**
 * Where a control's box (page pixels) is in the finished frame (take pixels)
 * while `zoom` holds: the zoom fills the frame with its region.
 */
export function zoomedBox(box, callouts, zoom) {
  const { x, y, width, height } = scaled(box, takeScale(callouts))
  const k = callouts.take.width / zoom.region.width
  return scaled({ x: x - zoom.region.x, y: y - zoom.region.y, width, height }, k)
}

/**
 * How an anchor's control is found on the page: by role and accessible name,
 * as `getByRole` finds it, or by a CSS `selector` for something that has no
 * role (a drop zone, a clip on the timeline, its trim handle). Exactly one of
 * the two, so a control with a name is never pinned by its styling as well.
 * `label` is what an error message calls it.
 */
export function anchorTarget(anchor) {
  const { id, role, name, selector } = anchor
  if (selector !== undefined) {
    if (role !== undefined || name !== undefined) {
      throw new Error(`anchor "${id}" has a selector as well as a role or name: give one or the other`)
    }
    if (typeof selector !== 'string' || selector.trim() === '') throw new Error(`anchor "${id}" has an empty selector`)
    return { selector, label: `selector ${selector}` }
  }
  if (!role || !name) throw new Error(`anchor "${id}" needs a role and a name, or a selector`)
  return { role, name, label: `${role} "${name}"` }
}

const contains = (outer, inner) =>
  inner.x >= outer.x - EPSILON &&
  inner.y >= outer.y - EPSILON &&
  inner.x + inner.width <= outer.x + outer.width + EPSILON &&
  inner.y + inner.height <= outer.y + outer.height + EPSILON

/**
 * The zoom a zoomed highlight sits in: with `zoomed: true` its own step's zoom
 * on its own control, and with `zoomed: "<step>"` that step's zoom, for a
 * control pointed at later in a zoom that is already up.
 */
function zoomOf(callouts, clipId) {
  const { anchor, zoomed } = callouts.highlights[clipId]
  const step = zoomed === true ? callouts.items[clipId] : zoomed
  const found = (callouts.zooms ?? []).filter((z) => z.step === step && (zoomed !== true || z.anchor === anchor))
  if (found.length === 1) return found[0]
  throw new Error(
    zoomed === true
      ? `highlight "${clipId}" is zoomed, but its step has no zoom on "${anchor}"`
      : `highlight "${clipId}" is zoomed by step "${zoomed}", which has ${found.length} zooms, not one`
  )
}

const zoomedHighlights = (callouts) => Object.keys(callouts.highlights ?? {}).filter((id) => callouts.highlights[id].zoomed)

/**
 * Refuses a zoomed highlight that is not up only while its zoom holds: before
 * or after, the control is somewhere else in the frame. `project` is planned
 * times with no `offsets`, or the shifted copy with what it was shifted by.
 */
export function checkZoomedHighlights(project, callouts, offsets = {}) {
  for (const clipId of zoomedHighlights(callouts)) {
    const zoom = zoomOf(callouts, clipId)
    const clip = project.timeline.clips.find((c) => c.id === clipId)
    const from = zoom.start + (offsets[zoom.step] ?? 0) + zoom.settings.transition
    const to = from + zoom.settings.hold
    if (clip.timelinePosition < from - EPSILON || clip.timelinePosition + clip.duration > to + EPSILON) {
      throw new Error(`highlight "${clipId}" is not inside its zoom's hold (${seconds(from)} to ${seconds(to)})`)
    }
  }
}

/**
 * Refuses a control (an anchor) the run measured somewhere other than its
 * committed box, naming the new box so callouts.json and project.json can be
 * updated, and a zoom whose region no longer holds its control.
 */
export function checkAnchors(callouts, measured) {
  const problems = []
  for (const anchor of callouts.anchors) {
    const box = measured[anchor.id]
    if (!box) {
      problems.push(`"${anchor.id}" was not measured`)
      continue
    }
    const moved = ['x', 'y', 'width', 'height'].some((k) => Math.abs(box[k] - anchor.box[k]) > anchor.tolerance)
    if (moved) {
      problems.push(`"${anchor.id}" moved: committed ${JSON.stringify(anchor.box)}, measured ${JSON.stringify(box)}`)
    }
  }
  const k = takeScale(callouts)
  const held = (callouts.zooms ?? []).map((zoom) => [zoom, zoom.anchor])
  for (const clipId of zoomedHighlights(callouts)) held.push([zoomOf(callouts, clipId), callouts.highlights[clipId].anchor])
  for (const [zoom, anchor] of held) {
    const box = measured[anchor]
    if (box && !contains(zoom.region, scaled(box, k))) {
      problems.push(`the zoom at ${seconds(zoom.start)} (region ${JSON.stringify(zoom.region)}) does not hold "${anchor}"`)
    }
  }
  if (problems.length > 0) {
    throw new Error(`the UI changed since this video was authored:\n- ${problems.join('\n- ')}\nSee docs/reference/howto-videos.md, "When the UI changes".`)
  }
}

/** Refuses a callouts.json that does not match its project. */
export function checkCallouts(project, callouts) {
  const take = takeClipOf(project, callouts)
  takeScale(callouts)
  if (project.resolution.width !== callouts.take.width || project.resolution.height !== callouts.take.height) {
    throw new Error(`the project is ${project.resolution.width}x${project.resolution.height}, the take ${callouts.take.width}x${callouts.take.height}`)
  }
  if (take.sourceVideoId !== callouts.take.sourceId) {
    throw new Error(`the take clip uses source "${take.sourceVideoId}", callouts.json names "${callouts.take.sourceId}"`)
  }
  // `start` is the implicit step at time 0 (`stepOffsets`): a step of that name would move what is pinned to it.
  if (callouts.steps.some((s) => s.id === 'start')) throw new Error('no step may be called "start": that is the start of the video')
  const stepIds = new Set(['start', ...callouts.steps.map((s) => s.id)])
  const anchors = new Map(callouts.anchors.map((a) => [a.id, a]))
  for (const anchor of callouts.anchors) {
    if (!stepIds.has(anchor.step)) throw new Error(`anchor "${anchor.id}" names unknown step "${anchor.step}"`)
    anchorTarget(anchor)
  }
  for (const [clipId, step] of Object.entries(callouts.items)) {
    if (!project.timeline.clips.some((c) => c.id === clipId)) throw new Error(`items names unknown clip "${clipId}"`)
    if (!stepIds.has(step)) throw new Error(`clip "${clipId}" names unknown step "${step}"`)
  }
  for (const id of callouts.leaves ?? []) {
    if (id === 'start' || !stepIds.has(id)) throw new Error(`leaves names unknown step "${id}"`)
  }
  for (const [clipId, { anchor, padding, zoomed }] of Object.entries(callouts.highlights ?? {})) {
    const clip = project.timeline.clips.find((c) => c.id === clipId)
    const box = anchors.get(anchor)?.box
    if (!clip?.shapeData || !box) throw new Error(`highlight "${clipId}" names no shape clip or no anchor "${anchor}"`)
    let want = highlightGeometry(box, padding, callouts.viewport)
    if (zoomed) want = highlightGeometry(zoomedBox(box, callouts, zoomOf(callouts, clipId)), padding, callouts.take)
    const off = ['x', 'y', 'width', 'height'].some((k) => Math.abs(clip.shapeData[k] - want[k]) > 1e-4)
    if (off) {
      throw new Error(`highlight "${clipId}" does not frame "${anchor}": expected ${JSON.stringify(want)}`)
    }
  }
  checkZoomedHighlights(project, callouts)
  for (const zoom of callouts.zooms ?? []) {
    if (!stepIds.has(zoom.step)) throw new Error(`a zoom names unknown step "${zoom.step}"`)
    if (!anchors.has(zoom.anchor)) throw new Error(`a zoom names unknown anchor "${zoom.anchor}"`)
  }
  if (!stepIds.has(callouts.poster?.step)) throw new Error(`the poster names unknown step "${callouts.poster?.step}"`)
}

/** The moment of the finished video its poster shows, in seconds: `poster.at`, moved by its step's offset. */
export function posterTime(callouts, offsets, length) {
  const at = round(callouts.poster.at + offsets[callouts.poster.step])
  if (!(at >= 0 && at < length)) throw new Error(`the poster at ${seconds(at)} is outside the video (${seconds(length)})`)
  return at
}

/** `seconds` as a WebVTT time, `hh:mm:ss.mmm`. */
function vttTime(value) {
  const ms = Math.max(0, Math.round(value * 1000))
  const pad = (n, width = 2) => String(n).padStart(width, '0')
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`
}

/**
 * The project's captions (the text clips on its Captions tracks) as a WebVTT
 * file, in time order: what ESCAPEARTIST's own caption export writes for them
 * (`serializeCaptions`; `howtoProjects.test.ts` reads the committed files back
 * with ARTIST's parser). Given the shifted project, the times are the video's.
 */
export function captionsVtt(project) {
  const tracks = new Set(project.timeline.tracks.filter((track) => track.kind === 'captions').map((track) => track.id))
  const clips = project.timeline.clips
    .filter((clip) => tracks.has(clip.trackId) && clip.overlayType === 'text')
    .sort((a, b) => a.timelinePosition - b.timelinePosition)
  if (clips.length === 0) throw new Error('the project has no captions')
  const cues = clips.map((clip) => {
    const text = clip.textData.text
      .split('\n')
      .map((line) => line.replace(/-->/g, '\u2192').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').trim())
      .filter((line) => line !== '')
    if (text.length === 0) throw new Error(`caption "${clip.id}" has no words`)
    return `${vttTime(clip.timelinePosition)} --> ${vttTime(clip.timelinePosition + clip.duration)}\n${text.join('\n')}\n`
  })
  return `WEBVTT\n\n${cues.join('\n')}`
}

/** The headless kit's manifest: the project inline and the take as its one source. */
export function buildManifest(project, callouts, takeFile) {
  return {
    project,
    sources: [
      { id: callouts.take.sourceId, file: takeFile, mimeType: 'video/webm', name: takeFile.split('/').pop() },
    ],
  }
}

/**
 * A copy of `project` with its Captions tracks hidden: what the kit renders.
 * The docs page shows the captions from their own file (`captionsVtt`), as
 * captions a viewer can turn off or restyle; drawn into the picture as well,
 * every line would show twice, one over the other.
 */
export function withoutCaptions(project) {
  const out = clone(project)
  for (const track of out.timeline.tracks) if (track.kind === 'captions') track.visible = false
  return out
}

/**
 * The finished project as a version 1 `.veditor`, which ESCAPEARTIST's
 * File > Open Project reads: one JSON document, the take base64 inside it.
 * `takeBytes` is the downloaded take (a Buffer or Uint8Array).
 */
export function buildBundle(project, callouts, takeBytes) {
  return {
    version: 1,
    project,
    videos: [
      {
        id: callouts.take.sourceId,
        name: 'take.webm',
        mimeType: 'video/webm',
        data: Buffer.from(takeBytes).toString('base64'),
      },
    ],
  }
}

/**
 * The headless kit's job: WebM (Linux Chromium has no AAC encoder, and the
 * take carries an audio track), at the project's own size, into `outDir`, and
 * no bigger than a docs page may carry (`docs/user/videos.json`'s budget).
 */
export function buildJob(jobId, manifestPath, outDir) {
  return {
    jobId,
    input: { manifest: { path: manifestPath } },
    options: { format: 'webm', quality: 'high', resolution: 'project', fitUnderBytes: MAX_RELEASE_VIDEO_BYTES },
    output: { sink: 'volume', config: { dir: outDir } },
  }
}

/**
 * A project that is `length` seconds of a take from `startTime` on, and nothing else:
 * the kit renders it into the clip a how-to video edits on camera, so the clip
 * is the same length in every run however long the take came out.
 */
export function clipProject({ sourceId, name, startTime, length, takeDuration, width, height }) {
  if (startTime + length > takeDuration + EPSILON) {
    throw new Error(
      `the take is too short for the clip: ${seconds(takeDuration)} recorded, ${seconds(startTime + length)} needed`
    )
  }
  return {
    id: `howto-clip-${name}`,
    name,
    created: 0,
    modified: 0,
    resolution: { width, height },
    timeline: {
      tracks: [
        { id: 'track-take', name: 'Take', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 64 },
      ],
      clips: [
        {
          id: 'take',
          sourceVideoId: sourceId,
          name,
          startTime: round(startTime),
          endTime: round(startTime + length),
          duration: length,
          trackId: 'track-take',
          timelinePosition: 0,
          blendMode: 'normal',
          transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, scaleLocked: true },
          effects: { blur: 0 },
          transition: { type: 'none', duration: 0.5 },
        },
      ],
      textOverlays: [],
      shapeOverlays: [],
      duration: length,
    },
  }
}

/** The kit's job for that clip: WebM at the project's size. The job's id is the file's name. */
export function clipJob(name, manifestPath, outDir) {
  return {
    jobId: name,
    input: { manifest: { path: manifestPath } },
    options: { format: 'webm', quality: 'high', resolution: 'project' },
    output: { sink: 'volume', config: { dir: outDir } },
  }
}

/**
 * Every check and transform a run makes, in order: the take, the anchors, the
 * step offsets, the shift, the page changes and the trim. Returns the finished
 * project, the kit's manifest (which hides the captions) and job, the caption
 * file and the poster's moment; the caller writes them under `outDir`.
 */
export function prepareRender({ project, callouts, marks, take, measured, takeFile, outDir }) {
  checkCallouts(project, callouts)
  checkTake(take, callouts.take)
  checkAnchors(callouts, measured)
  const { m0, offsets } = stepOffsets(callouts.steps, marks)
  const shifted = shiftProject(project, callouts, offsets)
  checkZoomedHighlights(shifted, callouts, offsets)
  checkPageChanges(shifted, callouts, offsets)
  const rendered = trimTake(shifted, callouts, m0, take.duration)
  return {
    project: rendered,
    offsets,
    m0,
    manifest: buildManifest(withoutCaptions(rendered), callouts, takeFile),
    job: buildJob(callouts.id, `${outDir}/manifest.json`, outDir),
    captions: captionsVtt(rendered),
    posterAt: posterTime(callouts, offsets, takeClipOf(rendered, callouts).duration),
  }
}
