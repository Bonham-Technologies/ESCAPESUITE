/**
 * How-to videos on the /docs pages (ESCSUITE-641).
 *
 * A page declares its video in `docs/user/videos.json`: the release asset's
 * address, its size, a poster frame, a WebVTT caption file and a transcript.
 * The video itself is never in git: it is a WebM asset on one of the
 * project's `docs-videos-v<N>` GitHub releases (`scripts/release-videos.mjs`).
 * The poster and the captions are small files in the hub's own
 * `public/docs-media/<id>/`, which the offline copy does not precache
 * (`scripts/offline.mjs`).
 *
 * `readDocVideos` checks every entry and fails the build, naming the entry,
 * when anything is missing or wrong; `renderDocVideo` writes the HTML the
 * user-docs plugin (`userDocs.ts`) puts at the top of the declaring page:
 *
 * - `player` (the hosted site): a `<video>` with `controls` and
 *   `preload="none"`, never `autoplay`, so nothing of the video is fetched
 *   until the reader presses play; its poster; the captions as the default
 *   `<track kind="captions">`; a download link; then the transcript in a
 *   `<details>` disclosure, so the page still works with the video off.
 * - `transcript` (the intranet build and the offline docs file, which never
 *   reach GitHub): the transcript alone, with no video, poster or link.
 *
 * A page with no declared video gets nothing at all: its HTML is exactly what
 * it was before this file existed. Like `userDocs.ts`, this file has no Node
 * imports: it reads through the plugin's `UserDocsSource`.
 */
import { MAX_RELEASE_VIDEO_BYTES, isReleaseVideoUrl } from '../../../../scripts/release-videos.mjs'
import { docsPathFor } from './markdown.ts'

/** Where the pages declare their videos, relative to the repo root. */
export const DOC_VIDEOS_MANIFEST = 'docs/user/videos.json'

/** The hub's public folder, relative to the repo root: a poster or caption path is served from here. */
export const HUB_PUBLIC_DIR = 'apps/plan/public'

/** Whether a page shows the player, or only the transcript (`renderDocVideo`). */
export type VideoMode = 'player' | 'transcript'

export interface DocVideo {
  /** The user doc that shows it (`docs/user/editing.md`). */
  page: string
  /** Lower case, digits and hyphens; its poster and captions live in `/docs-media/<id>/`. */
  id: string
  /** What the video shows: its accessible name and its caption. */
  title: string
  /** The release asset (`https://github.com/…/releases/download/docs-videos-v1/<file>.webm`). */
  src: string
  /** The asset's size in bytes, at most `MAX_RELEASE_VIDEO_BYTES`. */
  bytes: number
  width: number
  height: number
  /** `/docs-media/<id>/<name>.webp`, `.jpg` or `.png`. */
  poster: string
  /** `/docs-media/<id>/<name>.vtt`, a WebVTT file. */
  captions: string
  /** The transcript, one paragraph per string. */
  transcript: string[]
}

/** What `readDocVideos` reads through: the user-docs plugin's source. */
export interface DocVideoSource {
  read(file: string): string
  exists(path: string): boolean
}

const KEYS = ['page', 'id', 'title', 'src', 'bytes', 'width', 'height', 'poster', 'captions', 'transcript'] as const
const ID = /^[a-z0-9][a-z0-9-]*$/
const POSTER = /^\/docs-media\/([a-z0-9][a-z0-9-]*)\/[a-z0-9][a-z0-9-]*\.(?:webp|jpg|png)$/
const CAPTIONS = /^\/docs-media\/([a-z0-9][a-z0-9-]*)\/[a-z0-9][a-z0-9-]*\.vtt$/
/** A WebVTT file's signature: `WEBVTT`, after an optional byte order mark, then a space, tab, line end or the end. */
const WEBVTT = /^\uFEFF?WEBVTT(?:[ \t\r\n]|$)/

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

const isPositiveInteger = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0

/** One manifest entry checked against the published pages in `pages`; throws, naming it, on any fault. */
function checkEntry(entry: unknown, at: number, pages: Set<string>, source: DocVideoSource): DocVideo {
  const name = isRecord(entry) && typeof entry.id === 'string' ? `"${entry.id}"` : `entry ${at}`
  const fail = (reason: string): never => {
    throw new Error(`${DOC_VIDEOS_MANIFEST}: video ${name} ${reason}`)
  }
  if (!isRecord(entry)) return fail('is not an object')
  const unknown = Object.keys(entry).filter((key) => !(KEYS as readonly string[]).includes(key))
  if (unknown.length > 0) fail(`has keys this page cannot honour: ${unknown.join(', ')}`)
  const missing = KEYS.filter((key) => !(key in entry))
  if (missing.length > 0) fail(`lacks ${missing.join(', ')}`)

  const { page, id, title, src, bytes, width, height, poster, captions, transcript } = entry
  if (typeof id !== 'string' || !ID.test(id)) fail('needs an id of lower case letters, digits and hyphens')
  if (typeof page !== 'string' || docsPathFor(page) === null || !pages.has(page)) {
    fail(`names a page that is not a published user doc: ${JSON.stringify(page)}`)
  }
  if (!isText(title)) fail('has no title')
  if (!isReleaseVideoUrl(src)) {
    fail(`is not a WebM asset on a docs-videos-v<N> release of the project (N from 1): ${JSON.stringify(src)}`)
  }
  if (!isPositiveInteger(bytes)) fail('needs its size in bytes')
  if ((bytes as number) > MAX_RELEASE_VIDEO_BYTES) {
    fail(`weighs ${bytes as number} bytes, over the ${MAX_RELEASE_VIDEO_BYTES}-byte budget`)
  }
  if (!isPositiveInteger(width) || !isPositiveInteger(height)) fail('needs its width and height in pixels')

  const posterMatch = typeof poster === 'string' ? POSTER.exec(poster) : null
  if (posterMatch === null || posterMatch[1] !== id) {
    fail(`needs a poster at /docs-media/${id as string}/<name>.webp, .jpg or .png, not ${JSON.stringify(poster)}`)
  }
  if (!source.exists(`${HUB_PUBLIC_DIR}${poster as string}`)) fail(`has no poster file at ${HUB_PUBLIC_DIR}${poster as string}`)

  const captionsMatch = typeof captions === 'string' ? CAPTIONS.exec(captions) : null
  if (captionsMatch === null || captionsMatch[1] !== id) {
    fail(`needs a caption track at /docs-media/${id as string}/<name>.vtt, not ${JSON.stringify(captions)}`)
  }
  const captionsFile = `${HUB_PUBLIC_DIR}${captions as string}`
  if (!source.exists(captionsFile)) fail(`has no caption file at ${captionsFile}`)
  if (!WEBVTT.test(source.read(captionsFile))) fail(`has a caption file that is not WebVTT: ${captionsFile}`)

  if (!Array.isArray(transcript) || transcript.length === 0 || !transcript.every(isText)) {
    fail('needs a transcript: one or more paragraphs of text')
  }
  return entry as unknown as DocVideo
}

/**
 * The declared videos by page, checked; empty when `docs/user/videos.json`
 * does not exist. `pages` are the user docs the hub publishes. Throws, naming
 * the entry, on anything a page could not show as `renderDocVideo` promises.
 */
export function readDocVideos(source: DocVideoSource, pages: readonly string[]): Map<string, DocVideo> {
  const byPage = new Map<string, DocVideo>()
  if (!source.exists(DOC_VIDEOS_MANIFEST)) return byPage
  let manifest: unknown
  try {
    manifest = JSON.parse(source.read(DOC_VIDEOS_MANIFEST))
  } catch (error) {
    throw new Error(`${DOC_VIDEOS_MANIFEST}: not JSON (${(error as Error).message})`, { cause: error })
  }
  if (!isRecord(manifest) || !Array.isArray(manifest.videos) || Object.keys(manifest).length !== 1) {
    throw new Error(`${DOC_VIDEOS_MANIFEST}: must be an object with one key, "videos", a list`)
  }
  const published = new Set(pages)
  const ids = new Set<string>()
  manifest.videos.forEach((entry, at) => {
    const video = checkEntry(entry, at, published, source)
    if (ids.has(video.id)) throw new Error(`${DOC_VIDEOS_MANIFEST}: more than one video has the id "${video.id}"`)
    if (byPage.has(video.page)) throw new Error(`${DOC_VIDEOS_MANIFEST}: ${video.page} declares more than one video`)
    ids.add(video.id)
    byPage.set(video.page, video)
  })
  return byPage
}

/** A size for people: `2.4 MB`. */
function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

/** The transcript disclosure, in both modes. */
function transcriptHtml(video: DocVideo): string {
  const paragraphs = video.transcript.map((text) => `<p>${escapeHtml(text)}</p>`).join('\n')
  return `<details>\n<summary>Transcript: ${escapeHtml(video.title)}</summary>\n${paragraphs}\n</details>\n`
}

/**
 * The HTML that goes before the page's own: the player and the transcript, or
 * in `transcript` mode the transcript alone. The player's only styling is an
 * inline size on the `<video>`, so no page without a video gains any CSS.
 */
export function renderDocVideo(video: DocVideo, mode: VideoMode): string {
  if (mode === 'transcript') return transcriptHtml(video)
  const title = escapeHtml(video.title)
  const src = escapeHtml(video.src)
  return (
    '<figure>\n' +
    `<video controls preload="none" poster="${escapeHtml(video.poster)}" width="${video.width}" height="${video.height}" ` +
    `style="max-width:100%;height:auto" aria-label="${title}" src="${src}">\n` +
    `<track kind="captions" default srclang="en" label="English" src="${escapeHtml(video.captions)}">\n` +
    '</video>\n' +
    `<figcaption>${title}. <a href="${src}">Download the video</a> (WebM, ${megabytes(video.bytes)}).</figcaption>\n` +
    '</figure>\n' +
    transcriptHtml(video)
  )
}
