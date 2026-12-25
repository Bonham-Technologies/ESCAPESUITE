/**
 * The Vite plugin that publishes `docs/user/*.md` on the hub (ESCSUITE-558).
 *
 * It serves the module `virtual:user-docs`, the list of the user docs as
 * `{ path, load }`, and one module per doc, `virtual:user-docs/docs/<name>`,
 * which holds that page's `{ title, html }`, rendered (`markdown.ts`) at build
 * time, and which only its `load` imports. So each doc is a chunk of its own,
 * fetched when its page is opened, and a visit to the landing page downloads
 * none of them (ESCSUITE-673). `routes.ts` hands `pages/Docs/DocPage.tsx` what
 * `load` gives. Both builds use it, the client bundle and the pre-render bundle
 * (`vite build --ssr`), so the pre-rendered page and the page the client
 * hydrates are the same HTML; `vitest.config.ts` uses it too.
 *
 * It reads the files through `UserDocsSource`, which `vite.user-docs.ts` gives
 * it from the file system, so this file has no Node imports and is tested
 * with a source in memory. It fails the build, naming the file, when a doc is
 * not one the hub can publish or links to a repo file that does not exist.
 */
import type { Plugin } from 'vite'
import { DOC_VIDEOS_MANIFEST, readDocVideos, renderDocVideo, type VideoMode } from './docVideos.ts'
import { docsPathFor, renderUserDoc, type RenderOptions } from './markdown.ts'

export const USER_DOCS_MODULE = 'virtual:user-docs'
const RESOLVED_ID = `\0${USER_DOCS_MODULE}`

/** The module that holds the doc published at `path` (`/docs/captions`), and nothing else. */
export const userDocModule = (path: string): string => `${USER_DOCS_MODULE}${path}`

export interface UserDocsSource {
  /** The user docs, relative to the repo root (`docs/user/offline.md`, ...). */
  files(): string[]
  /** A file's text, by its path relative to the repo root. */
  read(file: string): string
  /** Whether a file or folder exists, by its path relative to the repo root. */
  exists(path: string): boolean
  /** A file's absolute path, so the dev server reloads when it changes. */
  absolute(file: string): string
}

export interface UserDoc {
  file: string
  path: string
  title: string
  html: string
  /** Repo files the page links to, each checked to exist. */
  repoLinks: string[]
}

/** What a doc's own module holds: all its page shows. */
export type UserDocContent = Pick<UserDoc, 'title' | 'html'>

/** One entry of `virtual:user-docs`. */
export interface UserDocEntry {
  path: string
  load: () => Promise<{ default: UserDocContent }>
}

export interface LoadOptions extends RenderOptions {
  /**
   * How a page that declares a how-to video shows it (ESCSUITE-641,
   * `docVideos.ts`): `player` (the default) or `transcript`. `singleFile`
   * always means `transcript`: the offline docs file reaches no network.
   */
  videos?: VideoMode
}

/**
 * Every user doc rendered, in `source.files()` order; throws on a doc the hub
 * cannot publish. `options` go to each page's render: the offline docs file
 * (`offlineDocs.ts`, ESCSUITE-588) passes `{ singleFile: true }`.
 *
 * A page that `docs/user/videos.json` gives a video has its player (or its
 * transcript alone) at the top of its `html`, and nothing else differs: a page
 * without one is the same object, key for key, as before ESCSUITE-641.
 */
export function loadUserDocs(source: UserDocsSource, options: LoadOptions = {}): UserDoc[] {
  const files = source.files()
  const mode: VideoMode = options.singleFile === true ? 'transcript' : (options.videos ?? 'player')
  const videos = readDocVideos(source, files.filter((file) => docsPathFor(file) !== null))
  return files.map((file) => {
    const path = docsPathFor(file)
    if (path === null) throw new Error(`${file}: a user doc is named in lower case, digits and hyphens, or README.md`)
    const { title, html, repoLinks } = renderUserDoc(source.read(file), file, { singleFile: options.singleFile })
    const missing = repoLinks.filter((link) => !source.exists(link))
    if (missing.length > 0) throw new Error(`${file}: links to files that do not exist: ${missing.join(', ')}`)
    const video = videos.get(file)
    return { file, path, title, html: video === undefined ? html : renderDocVideo(video, mode) + html, repoLinks }
  })
}

/** `options.videos` is how pages with a how-to video show it: `vite.user-docs.ts` passes `transcript` for the intranet build. */
export function userDocsPlugin(source: UserDocsSource, options: { videos?: VideoMode } = {}): Plugin {
  return {
    name: 'escapeplan-user-docs',
    resolveId(id) {
      return id === USER_DOCS_MODULE || id.startsWith(`${USER_DOCS_MODULE}/`) ? `\0${id}` : null
    },
    load(id) {
      if (id !== RESOLVED_ID && !id.startsWith(`${RESOLVED_ID}/`)) return null
      const docs = loadUserDocs(source, { videos: options.videos })
      if (id === RESOLVED_ID) {
        for (const { file } of docs) this.addWatchFile(source.absolute(file))
        // Safe between quotes: `docsPathFor` publishes only lower case, digits and hyphens.
        const entries = docs.map(({ path }) => `{ path: "${path}", load: () => import("${userDocModule(path)}") }`)
        return `export default [${entries.join(', ')}]`
      }
      const path = id.slice(RESOLVED_ID.length)
      const doc = docs.find((d) => d.path === path)
      if (doc === undefined) throw new Error(`No file in docs/user/ is published at ${path}`)
      this.addWatchFile(source.absolute(doc.file))
      if (source.exists(DOC_VIDEOS_MANIFEST)) this.addWatchFile(source.absolute(DOC_VIDEOS_MANIFEST))
      const content: UserDocContent = { title: doc.title, html: doc.html }
      return `export default ${JSON.stringify(content)}`
    },
  }
}
