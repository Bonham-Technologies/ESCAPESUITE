import { expect, type BrowserContext, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  HOWTO_TARGET_TITLE,
  anchorTarget,
  buildBundle,
  checkOneTarget,
  checkTake,
  clipJob,
  clipProject,
  newTake,
  prepareRender,
  type Box,
  type HowtoCallouts,
  type HowtoProject,
  type HowtoTake,
} from '../scripts/howto.mjs'

/**
 * Records and renders one how-to video (ESCSUITE-596). See
 * docs/reference/howto-videos.md for the whole pipeline; the checks and the
 * project shift are `scripts/howto.mjs`, unit-tested on their own.
 *
 * 0. Runs the video's `before`, if it has one: `recordClip` makes the clip a
 *    video edits on camera, a real CRAFT take cut to length by the kit.
 * 1. Opens ESCAPECRAFT, and the app the video shows in a window of its own,
 *    titled so the config's one launch argument picks it when CRAFT asks to
 *    share a tab.
 * 2. Starts a real Screen take in CRAFT; CRAFT's own getDisplayMedia call
 *    captures the demo tab.
 * 3. Marks the start with CRAFT's "Mark this moment", then at each step's
 *    planned time marks again, measures the step's controls and runs it.
 * 4. Stops, reads the take and its marks from CRAFT's library, downloads the
 *    take, and refuses it if it is missing, empty or not the project's size
 *    (1920x1080: the demo is laid out at the size CRAFT asks for).
 * 5. Writes the shifted project (also as a `.veditor` ESCAPEARTIST opens),
 *    the kit's manifest and job under `howto-out/<id>/` (git-ignored; the
 *    committed project is only read) and renders it with the headless ARTIST
 *    kit.
 * 6. Writes what a docs page shows beside the video: `captions.vtt`, from the
 *    shifted captions, and `poster.jpg`, a frame of the finished video.
 *
 * Nothing here falls back: a take that cannot be recorded fails the run.
 */

const __dirname = dirname(fileURLToPath(import.meta.url))
const E2E_ROOT = resolve(__dirname, '..')
const REPO_ROOT = resolve(E2E_ROOT, '../..')
export const HOWTO_OUT = join(E2E_ROOT, 'howto-out')
const KIT_CLI = join(REPO_ROOT, 'services/headless-artist/dist/cli.js')
/** Seconds of a clip's take left out before it starts, while the capture settles. */
const CLIP_LEAD = 0.5
/** The poster's size: a docs page shows it at well under this width. */
const POSTER_SIZE = { width: 1280, height: 720 }

export interface HowtoVideo {
  /** The folder under `apps/e2e/howto/` holding `project.json` and `callouts.json`. */
  id: string
  /**
   * What the video needs made first, such as a clip to edit (`recordClip`).
   * Runs once `outDir` is empty and before the demo opens. It closes every tab
   * it opened, so only the demo's title matches when CRAFT asks for a tab.
   */
  before?: (context: BrowserContext, outDir: string) => Promise<void>
  /**
   * Resolves once the demo tab is ready to be recorded: its script has run,
   * not only its markup shown. A pre-rendered page shows its controls before
   * they work, and may still set its own title.
   */
  ready: (demo: Page) => Promise<void>
  /** One action per step in callouts.json, run on the demo tab at the step's time. */
  actions: Record<string, (demo: Page, capture: HowtoCapture) => Promise<void>>
}

/**
 * What a video's steps may do with the title Chromium picks a tab by. Only a
 * demo that asks to share a tab itself, ESCAPECRAFT, needs it: the demo holds
 * the title when it is recorded, and ESCAPECRAFT leaves its own tab out of the
 * tabs it offers, so the title must be on another tab by the time it asks.
 */
export interface HowtoCapture {
  /**
   * Moves the title from the demo to `shown`, once the recording of the demo has
   * started and `ready` says `shown` is loaded: the demo gets its own title back.
   */
  handTitleTo: (shown: Page, ready: (page: Page) => Promise<void>) => Promise<void>
  /** Fails unless exactly one open tab holds the title. Call it last before the demo asks to share a tab. */
  checkOneTarget: () => Promise<void>
}

/** What the kit printed for a delivered render. */
export interface RenderOutcome {
  ok: true
  meta: { format: string; byteLength: number; durationSec: number; width: number; height: number }
  outputLocation: string
  manifestLocation: string
}

interface StoredTake {
  /** The take's row in the library. Every take has one; `takeId` is only on a take saved as separate tracks. */
  id: string
  name: string
  width: number
  height: number
  duration: number
  marks?: number[]
}

const sleepUntil = (when: number) => new Promise((done) => setTimeout(done, Math.max(0, when - Date.now())))

/** A source toggle's button in CRAFT's sidebar ("Screen", "Microphone", ...). */
const sourceToggle = (craft: Page, label: string) =>
  craft.locator('[class*="sourceToggle"]').filter({ hasText: label }).last().getByRole('button')

/** Every take in the library all of the suite's tabs share. */
async function libraryTakes(craft: Page): Promise<StoredTake[]> {
  return craft.evaluate(
    () =>
      new Promise<StoredTake[]>((done, fail) => {
        const open = indexedDB.open('video-editor-db')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction('videos').objectStore('videos').getAll()
          all.onerror = () => fail(all.error)
          all.onsuccess = () => {
            type Row = { metadata?: StoredTake & { source?: string } }
            db.close()
            done(
              (all.result as Row[])
                .map((row) => row.metadata)
                .filter((m): m is StoredTake & { source: string } => m?.source === 'recording')
                .map(({ id, name, width, height, duration, marks }) => ({ id, name, width, height, duration, marks }))
            )
          }
        }
      })
  )
}

/** Gives the demo tab the title the config's launch argument picks it by. */
async function titleForCapture(demo: Page): Promise<void> {
  await demo.evaluate((title) => {
    document.title = title
  }, HOWTO_TARGET_TITLE)
  await expect(demo, 'the demo tab must hold the title Chromium picks it by').toHaveTitle(HOWTO_TARGET_TITLE)
}

/** Fails unless exactly one tab of the whole browser context holds that title. */
async function checkOneTargetOpen(context: BrowserContext): Promise<void> {
  checkOneTarget(await Promise.all(context.pages().map((page) => page.title())))
}

/** Opens `path` in a window of its own, beside CRAFT, and waits for it to load. */
export async function openBeside(context: BrowserContext, craft: Page, path: string): Promise<Page> {
  const [page] = await Promise.all([
    context.waitForEvent('page'),
    craft.evaluate((url) => {
      window.open(url, '_blank', 'popup,noopener')
    }, path),
  ])
  await page.waitForLoadState()
  return page
}

/**
 * Starts a real take of the screen alone, with no camera, microphone or system
 * audio: CRAFT's own getDisplayMedia call gets the shown tab (the config's
 * flag).
 */
async function startTake(craft: Page, shown: Page): Promise<void> {
  await craft.bringToFront()
  await expect(sourceToggle(craft, 'Screen')).toBeEnabled({ timeout: 30_000 })
  await expect(sourceToggle(craft, 'Screen')).toHaveAttribute('aria-pressed', 'true')
  for (const label of ['Webcam', 'Microphone', 'System Audio']) {
    await expect(sourceToggle(craft, label), `${label} must be off for a how-to take`).toHaveAttribute('aria-pressed', 'false')
  }
  // Last thing before CRAFT asks for a tab: a title the page set again since
  // would leave Chromium's picker waiting for a person.
  await titleForCapture(shown)
  await checkOneTargetOpen(craft.context())
  await craft.getByRole('button', { name: 'Start recording' }).click()
  await expect(craft.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
  await shown.bringToFront()
}

/**
 * Stops the take, waits for CRAFT to save it and downloads it to `takeFile`. It
 * is the one take the library did not hold as Stop was pressed, with the `marks`
 * marks this recording made (`newTake`): never an earlier one, or one a video of
 * ESCAPECRAFT itself saved on camera.
 */
async function stopTake(craft: Page, marks: number, takeFile: string): Promise<{ stored: StoredTake; take: HowtoTake }> {
  const before = (await libraryTakes(craft)).map((take) => take.id)
  await craft.getByRole('button', { name: 'Stop recording' }).click()
  const saved = async () => newTake({ before, takes: await libraryTakes(craft), marks })
  let stored: StoredTake | null = null
  await expect.poll(async () => (stored = await saved()) !== null, { message: 'CRAFT saved no take', timeout: 60_000 }).toBe(true)
  const { name, width, height, duration } = stored!
  const download = craft.waitForEvent('download')
  await craft.getByRole('button', { name: `Download ${name}`, exact: true }).click()
  await (await download).saveAs(takeFile)
  // Still the only new one: no other take was saved meanwhile.
  await saved()
  return { stored: stored!, take: { size: existsSync(takeFile) ? statSync(takeFile).size : 0, width, height, duration } }
}

/** Renders `jobPath` with the headless ARTIST kit, and fails unless it delivered. */
function renderWithKit(jobPath: string): RenderOutcome {
  const render = spawnSync(process.execPath, [KIT_CLI, 'render', '--job', jobPath], {
    encoding: 'utf8',
    timeout: 4 * 60_000,
  })
  const line = (render.stdout ?? '').trim().split('\n').pop() ?? ''
  let outcome: RenderOutcome | { ok: false; error?: string } | undefined
  try {
    outcome = JSON.parse(line)
  } catch {
    outcome = undefined
  }
  if (!outcome || !outcome.ok) {
    throw new Error(
      `The headless kit did not deliver the video (exit ${render.status}): ${outcome && 'error' in outcome ? outcome.error : line}\n${(render.stderr ?? '').slice(-2000)}`
    )
  }
  return outcome
}

/** The clip a video edits on camera: what to record, and what to call it. */
export interface HowtoClip {
  /** The file's name, as ESCAPEARTIST's Media Library shows it, without `.webm`. */
  name: string
  /** The page of the suite it shows. */
  path: string
  ready: (page: Page) => Promise<void>
  /** Its exact length, in seconds. */
  length: number
  size: { width: number; height: number }
}

/**
 * Makes a clip for a video to edit on camera, for its `before`: a real CRAFT
 * take of a page of the suite, recorded as every how-to take is, then cut by
 * the headless kit to exactly `length` seconds. A take's own length varies from
 * run to run, which would move the clip's end on the timeline. Returns the file.
 */
export async function recordClip(context: BrowserContext, outDir: string, clip: HowtoClip): Promise<string> {
  const workDir = join(outDir, 'clip')
  mkdirSync(workDir, { recursive: true })
  const craft = await context.newPage()
  await craft.goto('/craft/')
  const shown = await openBeside(context, craft, clip.path)
  await clip.ready(shown)
  await startTake(craft, shown)
  await sleepUntil(Date.now() + (clip.length + CLIP_LEAD * 2) * 1000)
  const takeFile = join(workDir, 'take.webm')
  // Nothing is marked in a clip.
  const { take } = await stopTake(craft, 0, takeFile)
  // Closed before the main take: one open tab may hold the title CRAFT's share picks.
  await shown.close()
  await craft.close()

  checkTake(take, clip.size)
  const project = clipProject({
    sourceId: 'take',
    name: clip.name,
    startTime: CLIP_LEAD,
    length: clip.length,
    takeDuration: take.duration,
    ...clip.size,
  })
  const manifestPath = join(workDir, 'manifest.json')
  const jobPath = join(workDir, 'job.json')
  const sources = [{ id: 'take', file: takeFile, mimeType: 'video/webm', name: 'take.webm' }]
  writeFileSync(manifestPath, `${JSON.stringify({ project, sources }, null, 2)}\n`)
  writeFileSync(jobPath, `${JSON.stringify(clipJob(clip.name, manifestPath, workDir), null, 2)}\n`)
  const { meta } = renderWithKit(jobPath)
  expect(meta, 'the clip must be exactly the size and length asked for').toMatchObject({
    format: 'webm',
    durationSec: clip.length,
    ...clip.size,
  })
  return join(workDir, `${clip.name}.webm`)
}

/**
 * A frame of the finished video, `at` seconds in, as a small JPEG: Chromium
 * opens the file itself, seeks to it and is screenshotted.
 */
async function writePoster(context: BrowserContext, videoFile: string, at: number, posterFile: string): Promise<void> {
  const page = await context.newPage()
  await page.setViewportSize(POSTER_SIZE)
  await page.goto(pathToFileURL(videoFile).href)
  await page.locator('video').evaluate(
    (video: HTMLVideoElement, time) =>
      new Promise<void>((done, fail) => {
        video.controls = false
        video.pause()
        video.onseeked = () => requestAnimationFrame(() => requestAnimationFrame(() => done()))
        video.onerror = () => fail(new Error(`the finished video does not play: ${video.error?.message}`))
        video.currentTime = time
      }),
    at
  )
  await page.screenshot({ path: posterFile, type: 'jpeg', quality: 80 })
  await page.close()
}

export async function makeHowtoVideo(context: BrowserContext, video: HowtoVideo): Promise<RenderOutcome> {
  const dir = join(__dirname, video.id)
  const { project } = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as { project: HowtoProject }
  const callouts = JSON.parse(readFileSync(join(dir, 'callouts.json'), 'utf8')) as HowtoCallouts
  expect(Object.keys(video.actions).sort(), 'one action per step in callouts.json').toEqual(
    callouts.steps.map((step) => step.id).sort()
  )
  if (!existsSync(KIT_CLI)) {
    throw new Error(`The headless ARTIST kit is not built (${KIT_CLI}): run pnpm --filter=@escapesuite/headless-artist build`)
  }
  const takeClip = project.timeline.clips.find((clip) => clip.id === callouts.take.clipId)
  if (typeof takeClip?.duration !== 'number') throw new Error(`project.json has no take clip "${callouts.take.clipId}"`)
  const length = takeClip.duration
  const outDir = join(HOWTO_OUT, video.id)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })

  await video.before?.(context, outDir)

  // 1. CRAFT, and the demo in a window of its own. Both stay on screen for the
  //    whole take: a tab hidden behind another is not what the viewer sees,
  //    and runs no animation frames.
  const craft = await context.newPage()
  await craft.goto('/craft/')
  const demo = await openBeside(context, craft, callouts.demoPath)
  expect(demo.viewportSize(), "the demo must be laid out at callouts.json's viewport").toEqual(callouts.viewport)
  await video.ready(demo)

  // 2. A real take of the demo tab.
  const ownTitle = await demo.title()
  await startTake(craft, demo)
  const capture: HowtoCapture = {
    handTitleTo: async (shown, ready) => {
      // The demo must be on the recording before it stops being the tab to pick.
      await expect(craft.getByRole('button', { name: 'Pause recording' }), 'the demo must be recording first').toBeVisible()
      await ready(shown)
      await demo.evaluate((title) => {
        document.title = title
      }, ownTitle)
      await titleForCapture(shown)
    },
    checkOneTarget: () => checkOneTargetOpen(context),
  }

  // 3. The steps, each marked in CRAFT as it begins.
  const mark = craft.getByRole('button', { name: 'Mark this moment' })
  await expect(mark).toBeEnabled()
  // A mark is CRAFT's own click handler, dispatched straight to the button:
  // Playwright's click first waits for the button to hold still across
  // animation frames, which can put a mark hundreds of milliseconds after the
  // moment it stands for.
  const markNow = () => mark.dispatchEvent('click')
  const measured: Record<string, Box> = {}
  // A control that is gone, renamed or no longer unique stops the run here,
  // naming it, instead of leaving the step's action to wait out the timeout.
  const measure = async (stepId: string) => {
    for (const anchor of callouts.anchors.filter((a) => a.step === stepId)) {
      const target = anchorTarget(anchor)
      const control =
        target.selector === undefined
          ? demo.getByRole(target.role as Parameters<Page['getByRole']>[0], { name: target.name, exact: true })
          : demo.locator(target.selector)
      let box: Box | null
      try {
        // Throws when it matches more than one element.
        box = await control.boundingBox({ timeout: 5_000 })
      } catch (error) {
        throw new Error(
          `the UI changed since this video was authored: "${anchor.id}" (${target.label}) was not found once at step "${stepId}" (${(error as Error).message.split('\n')[0]}). See docs/reference/howto-videos.md, "When the UI changes".`,
          { cause: error }
        )
      }
      if (box) measured[anchor.id] = box
    }
  }
  const t0 = Date.now()
  await markNow()
  await measure('start')
  for (const step of callouts.steps) {
    await sleepUntil(t0 + step.at * 1000)
    await markNow()
    await measure(step.id)
    const from = new URL(demo.url()).pathname
    await video.actions[step.id](demo, capture)
    const to = new URL(demo.url()).pathname
    expect(to !== from, `callouts.json's "leaves" must list exactly the steps that open another page ("${step.id}": ${from} to ${to})`).toBe(
      callouts.leaves?.includes(step.id) ?? false
    )
  }
  await sleepUntil(t0 + (length + 0.75) * 1000)

  // 4. Stop, read the take back and download it.
  const takeFile = join(outDir, 'take.webm')
  const { stored, take } = await stopTake(craft, callouts.steps.length + 1, takeFile)

  // 5. Shift, trim, check and render.
  const prepared = prepareRender({ project, callouts, marks: stored.marks, take, measured, takeFile, outDir })
  const manifestPath = join(outDir, 'manifest.json')
  const jobPath = join(outDir, 'job.json')
  writeFileSync(join(outDir, 'project.json'), `${JSON.stringify({ project: prepared.project }, null, 2)}\n`)
  // The same project as a .veditor, for File > Open Project in ESCAPEARTIST.
  writeFileSync(
    join(outDir, `${video.id}.veditor`),
    JSON.stringify(buildBundle(prepared.project, callouts, readFileSync(takeFile)))
  )
  writeFileSync(manifestPath, `${JSON.stringify(prepared.manifest, null, 2)}\n`)
  writeFileSync(jobPath, `${JSON.stringify(prepared.job, null, 2)}\n`)
  writeFileSync(
    join(outDir, 'run.json'),
    `${JSON.stringify({ firstMark: prepared.m0, marks: stored.marks, offsets: prepared.offsets, measured, take }, null, 2)}\n`
  )

  const outcome = renderWithKit(jobPath)
  expect(outcome.meta).toMatchObject({ format: 'webm', width: callouts.take.width, height: callouts.take.height })
  expect(Math.abs(outcome.meta.durationSec - length)).toBeLessThan(0.1)

  // 6. The caption file and the poster a docs page shows with this render.
  writeFileSync(join(outDir, 'captions.vtt'), prepared.captions)
  await writePoster(context, join(outDir, `${video.id}.webm`), prepared.posterAt, join(outDir, 'poster.jpg'))
  return outcome
}
