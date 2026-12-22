/**
 * Unit tests for `howto.mjs` (ESCSUITE-596): the deterministic half of the
 * how-to video pipeline — the step offsets read from CRAFT's marks, the
 * shifted copy of the committed ARTIST project, the take checks, the anchor
 * drift report and the job the headless kit renders — plus the never-mock
 * guard on the config that records the take.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm --filter @escapesuite/e2e run test:scripts
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  HOWTO_LAUNCH_ARGS,
  HOWTO_TARGET_TITLE,
  MAX_STEP_DRIFT,
  anchorTarget,
  buildBundle,
  buildJob,
  buildManifest,
  captionsVtt,
  checkAnchors,
  checkCallouts,
  checkOneTarget,
  checkPageChanges,
  checkTake,
  checkZoomedHighlights,
  clipJob,
  clipProject,
  highlightGeometry,
  newTake,
  posterTime,
  prepareRender,
  shiftProject,
  stepOffsets,
  takeScale,
  trimTake,
  withoutCaptions,
  zoomedBox,
} from './howto.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const e2eRoot = join(here, '..')
const howtoDir = join(e2eRoot, 'howto')

/** A small project in ARTIST's format: a take, a caption track and a call-out track. */
function fixture() {
  const clip = (id, trackId, timelinePosition, duration, extra = {}) => ({
    id,
    sourceVideoId: '',
    name: id,
    startTime: 0,
    endTime: duration,
    duration,
    trackId,
    timelinePosition,
    blendMode: 'normal',
    transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, scaleLocked: true },
    effects: { blur: 0 },
    transition: { type: 'none', duration: 0.5 },
    ...extra,
  })
  const keyframes = (values) =>
    values.map(([time, value, easing]) => ({ time, value, easing }))
  const project = {
    id: 'p',
    name: 'p',
    created: 0,
    modified: 0,
    resolution: { width: 1280, height: 720 },
    timeline: {
      tracks: [
        { id: 'v', name: 'Take', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 64 },
        { id: 'c', name: 'Call-outs', index: 1, visible: true, locked: false, muted: false, volume: 1, height: 64 },
        { id: 'cap', name: 'Captions', index: 2, visible: true, locked: false, muted: false, volume: 1, height: 64, kind: 'captions' },
      ],
      clips: [
        clip('take', 'v', 0, 10, {
          sourceVideoId: 'take',
          animation: {
            in: { type: 'none', duration: 0.5, easing: 'ease-out' },
            out: { type: 'none', duration: 0.5, easing: 'ease-in' },
            keyframes: {
              x: keyframes([[5, 0.5, 'ease-in-out'], [5.5, 0.1, 'linear'], [7.5, 0.1, 'ease-in-out'], [8, 0.5, 'linear']]),
              y: keyframes([[5, 0.5, 'ease-in-out'], [5.5, 0.2, 'linear'], [7.5, 0.2, 'ease-in-out'], [8, 0.5, 'linear']]),
              scaleX: keyframes([[5, 1, 'ease-in-out'], [5.5, 3, 'linear'], [7.5, 3, 'ease-in-out'], [8, 1, 'linear']]),
              scaleY: keyframes([[5, 1, 'ease-in-out'], [5.5, 3, 'linear'], [7.5, 3, 'ease-in-out'], [8, 1, 'linear']]),
            },
          },
        }),
        clip('cap-1', 'cap', 0.2, 2, { overlayType: 'text', textData: { text: 'One' } }),
        clip('cap-2', 'cap', 2.5, 2, { overlayType: 'text', textData: { text: 'Two' } }),
        clip('label', 'c', 2, 3, { overlayType: 'text', textData: { text: 'Label' } }),
      ],
      textOverlays: [],
      shapeOverlays: [],
      duration: 10,
    },
  }
  const callouts = {
    id: 'demo',
    demoPath: '/artist/',
    viewport: { width: 1280, height: 720 },
    take: { clipId: 'take', sourceId: 'take', width: 1280, height: 720 },
    steps: [
      { id: 'one', at: 2 },
      { id: 'two', at: 5 },
    ],
    anchors: [
      { id: 'button', step: 'one', role: 'button', name: 'Go', box: { x: 100, y: 100, width: 40, height: 20 }, tolerance: 4 },
    ],
    items: { 'cap-1': 'start', 'cap-2': 'one', label: 'one' },
    highlights: {},
    zooms: [
      {
        step: 'two',
        start: 5,
        region: { x: 0, y: 0, width: 640, height: 360 },
        settings: { hold: 2, transition: 0.5, easing: 'ease-in-out' },
        anchor: 'button',
      },
    ],
    poster: { step: 'one', at: 3 },
  }
  return { project, callouts }
}

const clipById = (project, id) => project.timeline.clips.find((c) => c.id === id)

// --- Never mock a recording ------------------------------------------------

const FAKE_MEDIA = /use-fake-(ui|device)-for-media-stream/

test('the how-to config launches Chromium with exactly the tab title flag, and no fake media', async () => {
  const { default: config } = await import('../playwright.howto.config.ts')
  const configs = [config.use, ...(config.projects ?? []).map((p) => p.use ?? {})]
  for (const use of configs) {
    const args = use?.launchOptions?.args
    if (args === undefined) continue
    assert.deepEqual(args, [`--auto-select-tab-capture-source-by-title=${HOWTO_TARGET_TITLE}`])
    for (const arg of args) assert.doesNotMatch(arg, FAKE_MEDIA)
  }
  assert.deepEqual(config.use.launchOptions.args, HOWTO_LAUNCH_ARGS)
  assert.equal(config.use.launchOptions.headless, false, 'tab capture needs a headed browser')
  assert.deepEqual(config.use.viewport, { width: 1920, height: 1080 })
  assert.equal(config.use.deviceScaleFactor, 1)
  assert.equal(config.testDir, './howto')
  assert.equal(config.testMatch, '*.howto.ts')
})

// A take is faked as easily from inside the page as with a flag: a script run
// before the app loads that swaps getDisplayMedia for a canvas or a file's
// stream. No how-to source may do either.
const PAGE_MOCK = /addInitScript|captureStream|getDisplayMedia\s*=|defineProperty\([^)]*getDisplayMedia|\bmockDisplay/

const howtoSources = () => [
  join(here, 'howto.mjs'),
  join(e2eRoot, 'playwright.howto.config.ts'),
  ...readdirSync(howtoDir, { recursive: true })
    .map(String)
    .filter((name) => /\.(ts|mts|js|mjs)$/.test(name))
    .map((name) => join(howtoDir, name)),
]

test('no how-to source mentions a fake media flag', () => {
  const files = howtoSources()
  assert.ok(files.some((file) => file.endsWith('.howto.ts')), 'no how-to spec found')
  for (const file of files) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /use-fake-/, `${file} must not use a fake media flag`)
  }
})

test('no how-to source swaps the page\'s capture for a stand-in', () => {
  // The guard itself catches the usual ways of doing it.
  for (const mock of [
    "await context.addInitScript(() => {})",
    "navigator.mediaDevices.getDisplayMedia = async () => canvas.captureStream()",
    "Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: fake })",
  ]) {
    assert.match(mock, PAGE_MOCK)
  }
  for (const file of howtoSources()) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), PAGE_MOCK, `${file} must record the real tab`)
  }
})

// A video may have a clip made before it is recorded, and tests of the kit would
// happily read any file. The clip must come out of CRAFT in the same run.
test('the clip a how-to video edits is recorded by CRAFT in the run, never a committed or generated file', () => {
  const FIXTURE = /fixtures\/|\/dev\/|\bffmpeg\b|MediaRecorder|new Blob\(|\.(mp4|mov|png|jpg)['"`]/
  for (const standIn of ["join(E2E_ROOT, 'fixtures/av/clip.webm')", "'clip.mp4'", 'new MediaRecorder(stream)']) {
    assert.match(standIn, FIXTURE)
  }
  for (const file of howtoSources()) {
    // recordHowto.ts names the poster it writes, and nothing else.
    const source = readFileSync(file, 'utf8').replace(/(['`])poster\.jpg\1/g, '')
    assert.doesNotMatch(source, FIXTURE, `${file} must take its clip from CRAFT`)
    if (/setInputFiles/.test(source)) assert.match(source, /recordClip\(/, `${file} gives the page a file recordClip did not make`)
  }
  const record = readFileSync(join(howtoDir, 'recordHowto.ts'), 'utf8')
  const clip = record.slice(record.indexOf('export async function recordClip('), record.indexOf('async function writePoster('))
  assert.match(clip, /await startTake\(craft, shown\)[\s\S]*await stopTake\(craft, 0, takeFile\)[\s\S]*renderWithKit\(jobPath\)/)
})

// --- Step offsets from CRAFT's marks ----------------------------------------

test('step offsets: the first mark is the start, each step is measured from it', () => {
  const { callouts } = fixture()
  const { m0, offsets } = stepOffsets(callouts.steps, [1.25, 3.4, 6.15])
  assert.equal(m0, 1.25)
  assert.equal(offsets.start, 0)
  assert.ok(Math.abs(offsets.one - 0.15) < 1e-9)
  assert.ok(Math.abs(offsets.two - -0.1) < 1e-9)
})

test('step offsets: a missing, extra or out-of-order mark is refused', () => {
  const { callouts } = fixture()
  assert.throws(() => stepOffsets(callouts.steps, [1, 3]), /3 marks.*got 2/)
  assert.throws(() => stepOffsets(callouts.steps, [1, 3, 6, 7]), /3 marks.*got 4/)
  assert.throws(() => stepOffsets(callouts.steps, [1, 6, 3]), /out of order/)
  assert.throws(() => stepOffsets(callouts.steps, undefined), /no marks/)
})

test(`step offsets: a step more than ${MAX_STEP_DRIFT} s off its plan is refused`, () => {
  const { callouts } = fixture()
  assert.throws(() => stepOffsets(callouts.steps, [1, 4.2, 6]), /"one".*1\.20 s/)
  // Exactly at the limit is accepted.
  assert.doesNotThrow(() => stepOffsets(callouts.steps, [1, 4, 6]))
})

test('step offsets: steps must be planned in order', () => {
  assert.throws(() => stepOffsets([{ id: 'a', at: 3 }, { id: 'b', at: 2 }], [0, 3, 2]), /plan.*order/)
})

// --- The shifted copy of the project ----------------------------------------

test('shiftProject moves each clip and the zoom by its step offset, on a copy', () => {
  const { project, callouts } = fixture()
  const before = JSON.stringify(project)
  const shifted = shiftProject(project, callouts, { start: 0, one: 0.25, two: -0.4 })
  assert.equal(JSON.stringify(project), before, 'the committed project is never changed')
  assert.equal(clipById(shifted, 'cap-1').timelinePosition, 0.2)
  assert.equal(clipById(shifted, 'cap-2').timelinePosition, 2.75)
  assert.equal(clipById(shifted, 'label').timelinePosition, 2.25)
  const take = clipById(shifted, 'take')
  assert.equal(take.timelinePosition, 0)
  assert.deepEqual(
    take.animation.keyframes.x.map((k) => k.time),
    [4.6, 5.1, 7.1, 7.6]
  )
  assert.deepEqual(
    take.animation.keyframes.scaleY.map((k) => +k.value),
    [1, 3, 3, 1]
  )
})

test('shiftProject refuses clips that would overlap or swap on a track', () => {
  const { project, callouts } = fixture()
  // cap-1 ends at 2.2, cap-2 starts at 2.5: a -0.4 s shift of step one overlaps them.
  assert.throws(() => shiftProject(project, callouts, { start: 0, one: -0.4, two: 0 }), /"cap-1".*"cap-2".*overlap/)
})

test('shiftProject refuses a clip or a zoom shifted out of the take', () => {
  const { project, callouts } = fixture()
  callouts.items['cap-1'] = 'one'
  assert.throws(() => shiftProject(project, callouts, { start: 0, one: -0.3, two: 0 }), /"cap-1".*outside the take/)
  const again = fixture()
  assert.throws(() => shiftProject(again.project, again.callouts, { start: 0, one: 0, two: 2.5 }), /zoom.*outside the take/)
})

test('shiftProject refuses a clip that no step anchors', () => {
  const { project, callouts } = fixture()
  delete callouts.items.label
  assert.throws(() => shiftProject(project, callouts, { start: 0, one: 0, two: 0 }), /"label".*no step/)
})

// --- The take ---------------------------------------------------------------

test('trimTake starts the take clip at the first mark, on a copy', () => {
  const { project, callouts } = fixture()
  const trimmed = trimTake(project, callouts, 1.5, 12)
  const take = clipById(trimmed, 'take')
  assert.equal(take.startTime, 1.5)
  assert.equal(take.endTime, 11.5)
  assert.equal(take.duration, 10)
  assert.equal(clipById(project, 'take').startTime, 0)
})

test('trimTake refuses a take too short for the project', () => {
  const { project, callouts } = fixture()
  assert.throws(() => trimTake(project, callouts, 1.5, 11), /too short/)
})

test('checkTake refuses a missing, empty or wrong-size take', () => {
  const expected = { width: 1280, height: 720 }
  assert.throws(() => checkTake(undefined, expected), /no take/)
  assert.throws(() => checkTake({ size: 0, width: 1280, height: 720, duration: 5 }, expected), /empty/)
  assert.throws(() => checkTake({ size: 10, width: 1920, height: 1080, duration: 5 }, expected), /1920x1080.*1280x720/)
  assert.throws(() => checkTake({ size: 10, width: 1280, height: 720, duration: 0 }, expected), /no length/)
  assert.doesNotThrow(() => checkTake({ size: 10, width: 1280, height: 720, duration: 5 }, expected))
})

// --- Which tab is captured, and which take is the video's -------------------

test('checkOneTarget needs exactly one open tab holding the title Chromium picks by', () => {
  assert.doesNotThrow(() => checkOneTarget(['ESCAPECRAFT', HOWTO_TARGET_TITLE, 'about:blank']))
  assert.throws(() => checkOneTarget([]), /0 of 0 do/)
  assert.throws(() => checkOneTarget(['ESCAPECRAFT', 'ESCAPE Suite']), /exactly one open tab must hold the title .* 0 of 2 do/)
  // Chromium matches part of a title, so a longer one counts as well.
  assert.throws(() => checkOneTarget([HOWTO_TARGET_TITLE, `${HOWTO_TARGET_TITLE} (2)`, 'ESCAPECRAFT']), /2 of 3 do/)
})

test('newTake picks the one take saved since Stop was pressed, and no other', () => {
  const take = (id, marks) => ({ id, name: `Recording ${id}`, marks })
  const demo = take('demo', [1.2])
  const clip = { id: 'clip', name: 'Recording clip' }
  const mine = take('mine', [0.1, 1, 2, 3])
  const pick = (before, takes, marks = 4) => newTake({ before, takes, marks })
  // The right one, wherever it stands in the library and whatever was in it before.
  assert.equal(pick(['clip', 'demo'], [mine, clip, demo]), mine)
  assert.equal(pick([], [mine]), mine)
  // A take with no marks at all: a clip's.
  assert.equal(pick(['demo'], [demo, clip], 0), clip)
  // Nothing new yet: still saving.
  assert.equal(pick(['clip', 'demo'], [clip, demo]), null)
  assert.equal(pick([], []), null)
  // Two new ones: nothing says which is the video's.
  assert.throws(() => pick(['clip'], [clip, demo, mine]), /2 new takes \("Recording demo" and "Recording mine"\), expected one/)
  // The demo's own take saved late, alone: never taken for the video's.
  assert.throws(() => pick(['clip'], [clip, demo]), /"Recording demo" has 1 mark\(s\), this recording made 4/)
})

test('a take is picked against the library as it was just before Stop, and a hand-over ends with one target', () => {
  const record = readFileSync(join(howtoDir, 'recordHowto.ts'), 'utf8')
  assert.match(
    record,
    /const before = \(await libraryTakes\(craft\)\)\.map\(\(take\) => take\.id\)\n\s*await craft\.getByRole\('button', \{ name: 'Stop recording' \}\)\.click\(\)/
  )
  for (const file of howtoSources().filter((name) => name.endsWith('.howto.ts'))) {
    const source = readFileSync(file, 'utf8')
    if (!source.includes('handTitleTo(')) continue
    // Nothing between the check and the press that makes the demo ask for a tab.
    assert.match(source, /await capture\.checkOneTarget\(\)\n\s*await start\(demo\)\.click\(\)/, file)
  }
})

// --- Anchors ------------------------------------------------------------------

test('checkAnchors accepts controls within tolerance and reports moved ones with their new boxes', () => {
  const { callouts } = fixture()
  assert.doesNotThrow(() => checkAnchors(callouts, { button: { x: 103, y: 98, width: 40, height: 20 } }))
  assert.throws(
    () => checkAnchors(callouts, { button: { x: 300, y: 100, width: 40, height: 20 } }),
    /"button" moved.*"x":300/s
  )
  assert.throws(() => checkAnchors(callouts, {}), /"button" was not measured/)
})

test('checkAnchors refuses a zoom region that no longer holds its control', () => {
  const { callouts } = fixture()
  callouts.anchors[0].box = { x: 620, y: 100, width: 40, height: 20 }
  assert.throws(
    () => checkAnchors(callouts, { button: { x: 620, y: 100, width: 40, height: 20 } }),
    /zoom.*does not hold "button"/
  )
})

test('anchorTarget finds a control by role and name, or by a selector, never both or neither', () => {
  const { callouts } = fixture()
  assert.deepEqual(anchorTarget(callouts.anchors[0]), { role: 'button', name: 'Go', label: 'button "Go"' })
  const zone = { id: 'zone', step: 'one', selector: '[data-zone]', box: callouts.anchors[0].box, tolerance: 4 }
  assert.deepEqual(anchorTarget(zone), { selector: '[data-zone]', label: 'selector [data-zone]' })
  assert.throws(() => anchorTarget({ ...zone, role: 'button', name: 'Go' }), /"zone" has a selector as well as a role or name/)
  assert.throws(() => anchorTarget({ ...zone, name: 'Go' }), /"zone" has a selector as well as a role or name/)
  assert.throws(() => anchorTarget({ ...zone, selector: ' ' }), /"zone" has an empty selector/)
  assert.throws(() => anchorTarget({ ...zone, selector: undefined }), /"zone" needs a role and a name, or a selector/)
  assert.throws(() => anchorTarget({ ...zone, selector: undefined, role: 'button' }), /"zone" needs a role and a name/)
})

test('checkCallouts refuses an anchor nothing could find, and checks a selector anchor like any other', () => {
  const { project, callouts } = fixture()
  const [button] = callouts.anchors
  callouts.anchors[0] = { id: 'button', step: 'one', selector: '[data-go]', box: button.box, tolerance: 4 }
  assert.doesNotThrow(() => checkCallouts(project, callouts))
  assert.throws(() => checkAnchors(callouts, { button: { ...button.box, x: 300 } }), /"button" moved/)
  delete callouts.anchors[0].selector
  assert.throws(() => checkCallouts(project, callouts), /"button" needs a role and a name, or a selector/)
})

test('takeScale is take pixels per page pixel, and refuses an uneven scale', () => {
  const { callouts } = fixture()
  assert.equal(takeScale(callouts), 1)
  callouts.take = { ...callouts.take, width: 1920, height: 1080 }
  assert.equal(takeScale(callouts), 1.5)
  callouts.take.height = 1000
  assert.throws(() => takeScale(callouts), /not the viewport.*scaled evenly/)
})

test('checkAnchors compares a zoom region in take pixels with the control scaled from page pixels', () => {
  const { callouts } = fixture()
  callouts.take = { ...callouts.take, width: 1920, height: 1080 }
  // The button at page x 100..140 is take x 150..210: inside a region from 0 to 960.
  assert.doesNotThrow(() => checkAnchors(callouts, { button: callouts.anchors[0].box }))
  callouts.zooms[0].region = { x: 180, y: 0, width: 640, height: 360 }
  assert.throws(() => checkAnchors(callouts, { button: callouts.anchors[0].box }), /does not hold "button"/)
})

test('checkCallouts refuses a project that is not the take\'s size', () => {
  const { project, callouts } = fixture()
  project.resolution = { width: 1920, height: 1080 }
  assert.throws(() => checkCallouts(project, callouts), /project is 1920x1080, the take 1280x720/)
})

test('highlightGeometry pads the box and puts it in the frame as ARTIST shapes are: centre and size, 0 to 1', () => {
  assert.deepEqual(highlightGeometry({ x: 100, y: 200, width: 40, height: 20 }, 10, { width: 1000, height: 500 }), {
    x: 0.12,
    y: 0.42,
    width: 0.06,
    height: 0.08,
  })
})

test('checkCallouts refuses a highlight whose shape no longer frames its anchor', () => {
  const { project, callouts } = fixture()
  project.timeline.clips.push({
    ...clipById(project, 'label'),
    id: 'hl',
    trackId: 'c',
    timelinePosition: 6,
    overlayType: 'shape',
    textData: undefined,
    shapeData: { type: 'rectangle', ...highlightGeometry(callouts.anchors[0].box, 6, { width: 1280, height: 720 }) },
  })
  callouts.items.hl = 'two'
  callouts.highlights.hl = { anchor: 'button', padding: 6 }
  assert.doesNotThrow(() => checkCallouts(project, callouts))
  callouts.highlights.hl.padding = 12
  assert.throws(() => checkCallouts(project, callouts), /"hl".*does not frame "button"/)
})

// --- Highlights inside a zoom -----------------------------------------------

test('zoomedBox is where the control is while its zoom fills the frame', () => {
  const { callouts } = fixture()
  // A 640x360 region at 50, 60 fills 1280x720: twice as big.
  callouts.zooms[0].region = { x: 50, y: 60, width: 640, height: 360 }
  assert.deepEqual(zoomedBox({ x: 100, y: 100, width: 40, height: 20 }, callouts, callouts.zooms[0]), {
    x: 100,
    y: 80,
    width: 80,
    height: 40,
  })
  // The region is in take pixels, the control in page pixels.
  callouts.viewport = { width: 640, height: 360 }
  assert.equal(zoomedBox({ x: 100, y: 100, width: 40, height: 20 }, callouts, callouts.zooms[0]).x, 300)
})

test('checkCallouts holds a zoomed highlight to its zoom: the magnified control, during the hold', () => {
  const { project, callouts } = fixture()
  const frame = { width: 1280, height: 720 }
  const box = zoomedBox(callouts.anchors[0].box, callouts, callouts.zooms[0])
  const hl = {
    ...clipById(project, 'label'),
    id: 'hl',
    timelinePosition: 5.6,
    duration: 1.5,
    overlayType: 'shape',
    textData: undefined,
    shapeData: { type: 'rectangle', ...highlightGeometry(box, 6, frame) },
  }
  project.timeline.clips.push(hl)
  callouts.items.hl = 'two'
  callouts.highlights.hl = { anchor: 'button', padding: 6, zoomed: true }
  assert.doesNotThrow(() => checkCallouts(project, callouts))

  // The control's own place, which the zoom has moved it from, is refused.
  hl.shapeData = { type: 'rectangle', ...highlightGeometry(callouts.anchors[0].box, 6, frame) }
  assert.throws(() => checkCallouts(project, callouts), /"hl".*does not frame "button"/)

  hl.shapeData = { type: 'rectangle', ...highlightGeometry(box, 6, frame) }
  hl.timelinePosition = 6.5
  assert.throws(() => checkCallouts(project, callouts), /"hl" is not inside its zoom's hold \(5\.50 s to 7\.50 s\)/)

  callouts.items.hl = 'one'
  assert.throws(() => checkCallouts(project, callouts), /"hl" is zoomed, but its step has no zoom on "button"/)
})

/** The fixture with a second control, pointed at in step two inside the zoom that step one opened. */
function laterInTheZoom() {
  const { project, callouts } = fixture()
  callouts.steps[1].at = 4
  callouts.anchors.push({ id: 'next', step: 'two', role: 'button', name: 'Next', box: { x: 300, y: 200, width: 40, height: 20 }, tolerance: 4 })
  // Up from 2.5 s to 7.5 s.
  callouts.zooms = [{ step: 'one', start: 2, region: { x: 0, y: 0, width: 640, height: 360 }, settings: { hold: 5, transition: 0.5, easing: 'ease-in-out' }, anchor: 'button' }]
  const keyframes = clipById(project, 'take').animation.keyframes
  for (const track of Object.values(keyframes)) [2, 2.5, 7.5, 8].forEach((time, i) => (track[i].time = time))
  const box = zoomedBox(callouts.anchors[1].box, callouts, callouts.zooms[0])
  const hl = {
    ...clipById(project, 'label'),
    id: 'hl',
    trackId: 'c',
    timelinePosition: 6,
    duration: 1.4,
    overlayType: 'shape',
    textData: undefined,
    shapeData: { type: 'rectangle', ...highlightGeometry(box, 6, { width: 1280, height: 720 }) },
  }
  project.timeline.clips.push(hl)
  callouts.items.hl = 'two'
  callouts.highlights.hl = { anchor: 'next', padding: 6, zoomed: 'one' }
  return { project, callouts, hl }
}

test('a highlight may sit in the zoom an earlier step opened: that zoom frames it, and must still be up', () => {
  const { project, callouts, hl } = laterInTheZoom()
  assert.doesNotThrow(() => checkCallouts(project, callouts))

  hl.timelinePosition = 6.5
  assert.throws(() => checkCallouts(project, callouts), /"hl" is not inside its zoom's hold \(2\.50 s to 7\.50 s\)/)
  hl.timelinePosition = 6
  hl.shapeData.x += 0.01
  assert.throws(() => checkCallouts(project, callouts), /"hl".*does not frame "next"/)

  callouts.highlights.hl.zoomed = 'two'
  assert.throws(() => checkCallouts(project, callouts), /"hl" is zoomed by step "two", which has 0 zooms, not one/)
  callouts.highlights.hl.zoomed = 'one'
  callouts.zooms.push({ ...callouts.zooms[0], start: 9 })
  assert.throws(() => checkCallouts(project, callouts), /"hl" is zoomed by step "one", which has 2 zooms, not one/)
})

test('a run whose steps drift apart cannot leave a highlight up after its zoom, and the zoom must hold its control', () => {
  const { project, callouts } = laterInTheZoom()
  const run = (two, measured = {}) => () =>
    prepareRender({
      project,
      callouts,
      marks: [1, 3, two],
      take: { size: 100, width: 1280, height: 720, duration: 12 },
      measured: { button: callouts.anchors[0].box, next: callouts.anchors[1].box, ...measured },
      takeFile: '/out/demo/take.webm',
      outDir: '/out/demo',
    })
  assert.doesNotThrow(run(5))
  // Step two 0.2 s late: its highlight would run past the end of the hold, 7.5 s.
  assert.throws(run(5.2), /"hl" is not inside its zoom's hold/)
  // The zoom moves with its own step, not the highlight's.
  const shifted = shiftProject(project, callouts, { start: 0, one: 0.3, two: 0.3 })
  assert.doesNotThrow(() => checkZoomedHighlights(shifted, callouts, { one: 0.3, two: 0.3 }))
  callouts.anchors[1].tolerance = 1000
  assert.throws(run(5, { next: { x: 630, y: 200, width: 40, height: 20 } }), /the zoom at 2\.00 s.*does not hold "next"/)
})

// --- Page changes -------------------------------------------------------------

test('checkPageChanges refuses anything still up when a step opens another page, or up before it', () => {
  const { project, callouts } = fixture()
  const still = { start: 0, one: 0, two: 0 }
  callouts.leaves = ['two']
  // cap-1, cap-2 and the label are gone by 5 s; the zoom comes with step two.
  assert.doesNotThrow(() => checkPageChanges(project, callouts, still))

  // Step one late, step two on time: the label (2 s to 5 s) runs on.
  const offsets = { start: 0, one: 0.3, two: 0 }
  assert.throws(
    () => checkPageChanges(shiftProject(project, callouts, offsets), callouts, offsets),
    /"label" \(2\.30 s to 5\.30 s\).*wrong page.*"two".*5\.00 s/
  )

  // A zoom of an earlier step counts too, and so does a clip of the new page that comes up early.
  callouts.zooms[0] = { ...callouts.zooms[0], step: 'one', start: 3 }
  assert.throws(() => checkPageChanges(project, callouts, still), /the zoom at 3\.00 s.*wrong page/)
  callouts.zooms = []
  callouts.items['cap-2'] = 'two'
  assert.throws(() => checkPageChanges(project, callouts, still), /"cap-2".*wrong page/)

  // With no page change planned, nothing is refused.
  delete callouts.leaves
  assert.doesNotThrow(() => checkPageChanges(project, callouts, still))
})

test('checkCallouts refuses a step called start, the name of the video\'s own beginning', () => {
  const { project, callouts } = fixture()
  callouts.steps[0].id = 'start'
  assert.throws(() => checkCallouts(project, callouts), /no step may be called "start"/)
})

test('checkCallouts refuses a page change or a poster on a step that does not exist', () => {
  const { project, callouts } = fixture()
  callouts.leaves = ['three']
  assert.throws(() => checkCallouts(project, callouts), /leaves names unknown step "three"/)
  callouts.leaves = []
  callouts.poster = { step: 'three', at: 1 }
  assert.throws(() => checkCallouts(project, callouts), /poster names unknown step "three"/)
  delete callouts.poster
  assert.throws(() => checkCallouts(project, callouts), /poster names unknown step/)
})

// --- The caption file and the poster ----------------------------------------

test('captionsVtt writes the Captions track as WebVTT, in time order, at the clips\' times', () => {
  const { project } = fixture()
  clipById(project, 'cap-1').timelinePosition = 6
  clipById(project, 'cap-2').textData.text = 'Two <b> & three\nlines --> here'
  assert.equal(
    captionsVtt(project),
    'WEBVTT\n\n' +
      '00:00:02.500 --> 00:00:04.500\nTwo &lt;b&gt; &amp; three\nlines \u2192 here\n\n' +
      '00:00:06.000 --> 00:00:08.000\nOne\n'
  )
})

test('captionsVtt writes hours and minutes, and refuses a project with no words to write', () => {
  const { project } = fixture()
  clipById(project, 'cap-1').timelinePosition = 3661.0125
  assert.match(captionsVtt(project), /\n01:01:01\.013 --> 01:01:03\.013\nOne\n$/)
  clipById(project, 'cap-1').textData.text = ' \n '
  assert.throws(() => captionsVtt(project), /"cap-1" has no words/)
  project.timeline.tracks[2].kind = undefined
  assert.throws(() => captionsVtt(project), /no captions/)
})

test('withoutCaptions hides the Captions tracks and nothing else, on a copy', () => {
  const { project } = fixture()
  const before = JSON.stringify(project)
  const hidden = withoutCaptions(project)
  assert.equal(JSON.stringify(project), before)
  assert.deepEqual(hidden.timeline.tracks.map((track) => [track.id, track.visible]), [['v', true], ['c', true], ['cap', false]])
  assert.deepEqual(hidden.timeline.clips, project.timeline.clips)
})

test('posterTime moves the poster with its step and keeps it inside the video', () => {
  const { callouts } = fixture()
  assert.equal(posterTime(callouts, { start: 0, one: 0.25, two: 0 }, 10), 3.25)
  assert.throws(() => posterTime(callouts, { start: 0, one: 0.25, two: 0 }, 3.25), /poster at 3\.25 s is outside/)
  assert.throws(() => posterTime(callouts, { start: 0, one: -3.5, two: 0 }, 10), /outside/)
})

// --- The render job ---------------------------------------------------------

test('buildManifest names the take as a webm source and embeds the project', () => {
  const { project, callouts } = fixture()
  const manifest = buildManifest(project, callouts, '/out/take.webm')
  assert.equal(manifest.project, project)
  assert.deepEqual(manifest.sources, [{ id: 'take', file: '/out/take.webm', mimeType: 'video/webm', name: 'take.webm' }])
})

test('buildBundle is a version 1 .veditor ESCAPEARTIST opens: the project and the take, base64', () => {
  const { project, callouts } = fixture()
  const bundle = buildBundle(project, callouts, Buffer.from('webm bytes'))
  assert.equal(bundle.version, 1)
  assert.equal(bundle.project, project)
  assert.deepEqual(bundle.videos, [
    { id: 'take', name: 'take.webm', mimeType: 'video/webm', data: Buffer.from('webm bytes').toString('base64') },
  ])
})

test('buildJob renders webm at the project size, within the docs page budget, into the output folder', () => {
  assert.deepEqual(buildJob('demo', '/out/demo/manifest.json', '/out/demo'), {
    jobId: 'demo',
    input: { manifest: { path: '/out/demo/manifest.json' } },
    options: { format: 'webm', quality: 'high', resolution: 'project', fitUnderBytes: 8 * 1024 * 1024 },
    output: { sink: 'volume', config: { dir: '/out/demo' } },
  })
})

test('prepareRender shifts, trims and checks in one go, and never touches the committed project', () => {
  const { project, callouts } = fixture()
  const before = JSON.stringify(project)
  const result = prepareRender({
    project,
    callouts,
    marks: [1, 3.1, 6.05],
    take: { size: 100, width: 1280, height: 720, duration: 12 },
    measured: { button: { x: 100, y: 100, width: 40, height: 20 } },
    takeFile: '/out/demo/take.webm',
    outDir: '/out/demo',
  })
  assert.equal(JSON.stringify(project), before)
  assert.equal(clipById(result.project, 'take').startTime, 1)
  assert.equal(clipById(result.project, 'cap-2').timelinePosition, 2.6)
  // The kit gets the finished project with its captions hidden; the project itself keeps them.
  assert.deepEqual(result.manifest.project, withoutCaptions(result.project))
  assert.deepEqual(result.project.timeline.tracks.map((track) => track.visible), [true, true, true])
  assert.equal(result.job.jobId, 'demo')
  assert.ok(Math.abs(result.offsets.two - 0.05) < 1e-9)
  assert.match(result.captions, /^WEBVTT\n\n00:00:00\.200 --> 00:00:02\.200\nOne\n\n00:00:02\.600 --> 00:00:04\.600\nTwo\n$/)
  assert.equal(result.posterAt, 3.1)
})

test('prepareRender refuses a run whose steps left a call-out over the next page', () => {
  const { project, callouts } = fixture()
  callouts.leaves = ['two']
  const run = (marks) => () =>
    prepareRender({
      project,
      callouts,
      marks,
      take: { size: 100, width: 1280, height: 720, duration: 12 },
      measured: { button: callouts.anchors[0].box },
      takeFile: '/out/demo/take.webm',
      outDir: '/out/demo',
    })
  assert.doesNotThrow(run([1, 3, 6]))
  assert.throws(run([1, 3.4, 6]), /"label".*wrong page/)
})

// --- The clip a video edits on camera -----------------------------------------

const clipArgs = { sourceId: 'take', name: 'my-recording', startTime: 0.5, length: 8, takeDuration: 9.2, width: 1920, height: 1080 }

test('clipProject is exactly the length asked for, from the take, at the take\'s size', () => {
  const project = clipProject(clipArgs)
  assert.deepEqual(project.resolution, { width: 1920, height: 1080 })
  assert.equal(project.timeline.duration, 8)
  assert.equal(project.timeline.clips.length, 1)
  const [clip] = project.timeline.clips
  assert.deepEqual(
    [clip.sourceVideoId, clip.startTime, clip.endTime, clip.duration, clip.timelinePosition],
    ['take', 0.5, 8.5, 8, 0]
  )
  // The same clip from a take of another length.
  assert.deepEqual(clipProject({ ...clipArgs, takeDuration: 11 }), project)
})

test('clipProject refuses a take too short to cut the clip from', () => {
  assert.throws(() => clipProject({ ...clipArgs, takeDuration: 8.4 }), /too short for the clip: 8\.40 s recorded, 8\.50 s needed/)
  assert.doesNotThrow(() => clipProject({ ...clipArgs, takeDuration: 8.5 }))
})

test('clipJob names the file after the clip, as ESCAPEARTIST will show it', () => {
  assert.deepEqual(clipJob('my-recording', '/out/clip/manifest.json', '/out/clip'), {
    jobId: 'my-recording',
    input: { manifest: { path: '/out/clip/manifest.json' } },
    options: { format: 'webm', quality: 'high', resolution: 'project' },
    output: { sink: 'volume', config: { dir: '/out/clip' } },
  })
})

// --- The committed how-to videos --------------------------------------------

test('every committed how-to video is consistent: anchors, items, highlights and zooms', () => {
  const videos = readdirSync(howtoDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  assert.ok(videos.length > 0, 'no how-to video folders')
  for (const video of videos) {
    const dir = join(howtoDir, video.name)
    const { project } = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'))
    const callouts = JSON.parse(readFileSync(join(dir, 'callouts.json'), 'utf8'))
    assert.equal(callouts.id, video.name)
    assert.doesNotThrow(() => checkCallouts(project, callouts), video.name)
    // The committed project, unshifted, passes every check a run makes.
    const zero = Object.fromEntries([['start', 0], ...callouts.steps.map((s) => [s.id, 0])])
    assert.doesNotThrow(() => shiftProject(project, callouts, zero), video.name)
    assert.doesNotThrow(() => checkPageChanges(project, callouts, zero), video.name)
    assert.doesNotThrow(() => posterTime(callouts, zero, project.timeline.duration), video.name)
    assert.doesNotThrow(() => captionsVtt(project), video.name)
    const measured = Object.fromEntries(callouts.anchors.map((a) => [a.id, a.box]))
    assert.doesNotThrow(() => checkAnchors(callouts, measured), video.name)
    assert.ok(readdirSync(howtoDir).includes(`${video.name}.howto.ts`), `${video.name} has no spec`)
  }
})

test("the transcript on a docs page says everything its video's captions and labels say, in order", () => {
  const { videos } = JSON.parse(readFileSync(join(here, '../../../docs/user/videos.json'), 'utf8'))
  assert.ok(videos.length > 0)
  const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}\u2190]+/gu) ?? []
  // The words of `said`, in order, each somewhere after the one before it; the first one missing, or undefined.
  const missing = (transcript, said) => {
    let at = 0
    return said.find((word) => (at = transcript.indexOf(word, at) + 1) === 0)
  }
  for (const { id, transcript } of videos) {
    const { project } = JSON.parse(readFileSync(join(howtoDir, id, 'project.json'), 'utf8'))
    const captionTracks = project.timeline.tracks.filter((track) => track.kind === 'captions').map((track) => track.id)
    const texts = project.timeline.clips
      .filter((clip) => clip.textData)
      .sort((a, b) => a.timelinePosition - b.timelinePosition)
    const captions = texts.filter((clip) => captionTracks.includes(clip.trackId))
    const labels = texts.filter((clip) => !captionTracks.includes(clip.trackId))
    assert.ok(captions.length > 0 && labels.length > 0, id)
    const said = words(transcript.join(' '))
    assert.equal(missing(said, words(captions.map((clip) => clip.textData.text).join(' '))), undefined, `${id}: a caption's word`)
    assert.equal(missing(said, words(labels.map((clip) => clip.textData.text).join(' '))), undefined, `${id}: a label's word`)
    for (const { textData } of labels) assert.ok(transcript.join(' ').includes(textData.text), `${id}: "${textData.text}"`)
  }
})
