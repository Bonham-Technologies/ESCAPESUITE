/**
 * Which scripts each hub page's HTML preloads, read from the client build's
 * Vite manifest (ESCSUITE-673). `entry-server.tsx`'s `prerender` writes them
 * into the pages, and the build fails here when a page is not a chunk of its
 * own any more, or when the landing bundle has come to load one.
 *
 * Used at build time alone. Pure data in and out, so it is tested on its own;
 * what the manifest cannot show (a page's text moved into a shared module) is
 * `scripts/bundle-size.mjs --check`'s to find.
 */
import type { HubPath } from './routeMeta'
import { userDocModule } from './userDocs'

/** The part of a Vite manifest entry this reads. */
export interface ManifestChunk {
  file: string
  /** Manifest keys of the chunks it imports statically. */
  imports?: string[]
}
export type Manifest = Readonly<Record<string, ManifestChunk>>

const LANDING = 'index.html'

/** A hub page with a chunk of its own: every one but the landing page. */
export type ChunkedPath = Exclude<HubPath, '/'>

/**
 * The module each page's chunk is built from, as the manifest names it: the
 * file relative to `apps/plan`, or the doc's virtual module. A new page without
 * an entry does not compile.
 */
export const PAGE_MODULES: Readonly<Record<ChunkedPath, string>> = {
  '/privacy': 'src/pages/Legal/Privacy.tsx',
  '/terms': 'src/pages/Legal/Terms.tsx',
  '/limitations': 'src/pages/Limitations/Limitations.tsx',
  '/docs': userDocModule('/docs'),
  '/docs/captions': userDocModule('/docs/captions'),
  '/docs/editing': userDocModule('/docs/editing'),
  '/docs/export': userDocModule('/docs/export'),
  '/docs/faq': userDocModule('/docs/faq'),
  '/docs/getting-started': userDocModule('/docs/getting-started'),
  '/docs/offline': userDocModule('/docs/offline'),
  '/docs/privacy': userDocModule('/docs/privacy'),
  '/docs/recording': userDocModule('/docs/recording'),
  '/docs/remove-silences': userDocModule('/docs/remove-silences'),
}

/** The files of the chunk at `key` and of every chunk it imports statically, however deep, itself first. */
function filesFrom(manifest: Manifest, key: string): string[] {
  const seen = new Set<string>()
  const files: string[] = []
  const visit = (at: string) => {
    if (seen.has(at)) return
    seen.add(at)
    const chunk = manifest[at]
    if (chunk === undefined) throw new Error(`pageChunks: the build's manifest has no chunk ${at}`)
    files.push(chunk.file)
    chunk.imports?.forEach(visit)
  }
  visit(key)
  return files
}

/**
 * Each page's scripts, relative to `dist/`: its own chunk first, then any it
 * imports that the landing page does not load already. Throws when a page has
 * no chunk of its own: none in the manifest, one the landing page loads too,
 * or one another page has.
 */
export function pageChunks(
  manifest: Manifest,
  modules: Readonly<Record<string, string>> = PAGE_MODULES
): Map<string, readonly string[]> {
  const landing = new Set(filesFrom(manifest, LANDING))
  const owners = new Map<string, string>()
  const chunks = new Map<string, readonly string[]>()
  for (const [path, module] of Object.entries(modules)) {
    const files = filesFrom(manifest, module)
    const [own] = files
    if (landing.has(own)) throw new Error(`pageChunks: the landing page loads ${path}'s own script, ${own}`)
    const other = owners.get(own)
    if (other !== undefined) throw new Error(`pageChunks: ${other} and ${path} share one script, ${own}`)
    owners.set(own, path)
    chunks.set(path, files.filter((file) => !landing.has(file)))
  }
  return chunks
}

/** `html` with a `<link rel="modulepreload">` for each of `files` at the end of its head. */
export function injectPreloads(html: string, files: readonly string[]): string {
  const at = html.indexOf('</head>')
  if (at === -1) throw new Error('pageChunks: the page has no </head>')
  const links = files.map((file) => `  <link rel="modulepreload" crossorigin href="/${file}">\n  `).join('')
  return html.slice(0, at) + links + html.slice(at)
}
