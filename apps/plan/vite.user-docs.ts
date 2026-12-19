/**
 * The user-docs plugin (`src/lib/userDocs.ts`, ESCSUITE-558) reading the repo's
 * `docs/user/` from disk. `vite.config.ts` and `vitest.config.ts` both use it,
 * so the tests render the same files the build does.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyticsSwitch } from '../../scripts/analytics-switch.mjs'
import { userDocsPlugin, type UserDocsSource } from './src/lib/userDocs.ts'
import { USER_DOCS_DIR } from './src/lib/markdown.ts'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))

/**
 * The repo's `docs/user/*.md`, by file name in code-point order (`sort()`
 * with no comparator compares UTF-16 code units, never the locale). The
 * offline docs file (`offline-docs.ts`, ESCSUITE-588) reads the same source.
 */
export function userDocsSource(): UserDocsSource {
  return {
    files: () =>
      readdirSync(join(REPO_ROOT, USER_DOCS_DIR))
        .filter((name) => name.endsWith('.md'))
        .sort()
        .map((name) => `${USER_DOCS_DIR}${name}`),
    read: (file) => readFileSync(join(REPO_ROOT, file), 'utf8'),
    exists: (path) => existsSync(join(REPO_ROOT, path)),
    absolute: (file) => join(REPO_ROOT, file),
  }
}

/**
 * The plugin on the repo's own docs. The intranet build (`VITE_ANALYTICS=off`,
 * ESCSUITE-608) serves a network that cannot reach GitHub, so a page with a
 * how-to video shows its transcript alone there (ESCSUITE-641).
 */
export function userDocs() {
  return userDocsPlugin(userDocsSource(), { videos: analyticsSwitch() === 'off' ? 'transcript' : 'player' })
}
