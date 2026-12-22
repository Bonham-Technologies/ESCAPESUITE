/** Types for howto.mjs (ESCSUITE-596); see that file for the full explanation. */

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface HowtoStep {
  id: string
  /** Seconds after the first mark. */
  at: number
}

export interface HowtoAnchor {
  id: string
  step: string
  role: string
  name: string
  box: Box
  tolerance: number
}

export interface HowtoZoom {
  step: string
  start: number
  region: Box
  settings: { hold: number; transition: number; easing: string }
  anchor: string
}

export interface HowtoCallouts {
  id: string
  title: string
  demoPath: string
  /** The demo tab's size in page pixels, where controls are measured. */
  viewport: { width: number; height: number }
  /** The take's size as Chromium records it, which is the project's. */
  take: { clipId: string; sourceId: string; width: number; height: number }
  steps: HowtoStep[]
  anchors: HowtoAnchor[]
  items: Record<string, string>
  /** `padding` is in the frame's pixels; `zoomed` when it frames the control inside its step's zoom. */
  highlights?: Record<string, { anchor: string; padding: number; zoomed?: boolean }>
  zooms?: HowtoZoom[]
  /** The steps whose action opens another page. */
  leaves?: string[]
  /** The moment of the finished video the poster shows, as planned, and the step it moves with. */
  poster: { step: string; at: number }
}

/** A take as CRAFT stored it, with the downloaded file's size. */
export interface HowtoTake {
  size: number
  width: number
  height: number
  duration: number
}

/** An ESCAPEARTIST project, as far as these helpers read it. */
export interface HowtoProject {
  resolution: { width: number; height: number }
  timeline: { clips: { id: string; [key: string]: unknown }[]; [key: string]: unknown }
  [key: string]: unknown
}

export const HOWTO_TARGET_TITLE: string
export const HOWTO_LAUNCH_ARGS: string[]
export const HOWTO_PORT: number
export const MAX_STEP_DRIFT: number

export function stepOffsets(
  steps: HowtoStep[],
  marks: readonly number[] | undefined,
  maxDrift?: number
): { m0: number; offsets: Record<string, number> }
export function shiftProject(project: HowtoProject, callouts: HowtoCallouts, offsets: Record<string, number>): HowtoProject
export function checkPageChanges(project: HowtoProject, callouts: HowtoCallouts, offsets: Record<string, number>): void
export function trimTake(project: HowtoProject, callouts: HowtoCallouts, m0: number, takeDuration: number): HowtoProject
export function checkTake(take: HowtoTake | undefined, expected: { width: number; height: number }): void
export function highlightGeometry(box: Box, padding: number, frame: { width: number; height: number }): Box
export function takeScale(callouts: HowtoCallouts): number
export function zoomedBox(box: Box, callouts: HowtoCallouts, zoom: HowtoZoom): Box
export function checkAnchors(callouts: HowtoCallouts, measured: Record<string, Box>): void
export function checkCallouts(project: HowtoProject, callouts: HowtoCallouts): void
export function posterTime(callouts: HowtoCallouts, offsets: Record<string, number>, length: number): number
export function captionsVtt(project: HowtoProject): string
export function withoutCaptions(project: HowtoProject): HowtoProject
export function buildManifest(
  project: HowtoProject,
  callouts: HowtoCallouts,
  takeFile: string
): { project: HowtoProject; sources: { id: string; file: string; mimeType: string; name: string }[] }
export function buildBundle(
  project: HowtoProject,
  callouts: HowtoCallouts,
  takeBytes: Uint8Array
): { version: 1; project: HowtoProject; videos: { id: string; name: string; mimeType: string; data: string }[] }
export function buildJob(
  jobId: string,
  manifestPath: string,
  outDir: string
): {
  jobId: string
  input: { manifest: { path: string } }
  options: { format: 'webm'; quality: 'high'; resolution: 'project'; fitUnderBytes: number }
  output: { sink: 'volume'; config: { dir: string } }
}
export function prepareRender(args: {
  project: HowtoProject
  callouts: HowtoCallouts
  marks: readonly number[] | undefined
  take: HowtoTake
  measured: Record<string, Box>
  takeFile: string
  outDir: string
}): {
  project: HowtoProject
  offsets: Record<string, number>
  m0: number
  manifest: ReturnType<typeof buildManifest>
  job: ReturnType<typeof buildJob>
  /** The caption file's text, at the finished video's times. */
  captions: string
  /** The poster's moment in the finished video, in seconds. */
  posterAt: number
}
