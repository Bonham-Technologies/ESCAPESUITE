/**
 * The Vite plugin that publishes `docs/user/*.md` on the hub (ESCSUITE-558).
 *
 * It serves the module `virtual:user-docs`: every user doc rendered to HTML
 * (`markdown.ts`) at build time, as `{ file, path, title, html }`, which
 * `pages/Docs/DocPage.tsx` shows. Both builds use it, the client bundle and
 * the pre-render bundle (`vite build --ssr`), so the pre-rendered page and the
 * page the client hydrates are the same HTML; `vitest.config.ts` uses it too.
 *
 * It reads the files through `UserDocsSource`, which `vite.user-docs.ts` gives
 * it from the file system, so this file has no Node imports and is tested
 * with a source in memory. It fails the build, naming the file, when a doc is
 * not one the hub can publish or links to a repo file that does not exist.
 */
import type { Plugin } from 'vite'
import { docsPathFor, renderUserDoc, type RenderOptions } from './markdown.ts'

export const USER_DOCS_MODULE = 'virtual:user-docs'
const RESOLVED_ID = `\0${USER_DOCS_MODULE}`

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

/**
 * Every user doc rendered, in `source.files()` order; throws on a doc the hub
 * cannot publish. `options` go to each page's render: the offline docs file
 * (`offlineDocs.ts`, ESCSUITE-588) passes `{ singleFile: true }`.
 */
export function loadUserDocs(source: UserDocsSource, options?: RenderOptions): UserDoc[] {
  return source.files().map((file) => {
    const path = docsPathFor(file)
    if (path === null) throw new Error(`${file}: a user doc is named in lower case, digits and hyphens, or README.md`)
    const doc = renderUserDoc(source.read(file), file, options)
    const missing = doc.repoLinks.filter((link) => !source.exists(link))
    if (missing.length > 0) throw new Error(`${file}: links to files that do not exist: ${missing.join(', ')}`)
    return { file, path, ...doc }
  })
}

export function userDocsPlugin(source: UserDocsSource): Plugin {
  return {
    name: 'escapeplan-user-docs',
    resolveId(id) {
      return id === USER_DOCS_MODULE ? RESOLVED_ID : null
    },
    load(id) {
      if (id !== RESOLVED_ID) return null
      const docs = loadUserDocs(source)
      for (const { file } of docs) this.addWatchFile(source.absolute(file))
      return `export default ${JSON.stringify(docs)}`
    },
  }
}
