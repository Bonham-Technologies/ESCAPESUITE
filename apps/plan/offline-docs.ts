/**
 * Writes the offline docs file (ESCSUITE-588): every page of `docs/user/` in
 * one HTML file, which the umbrella release carries as
 * `ESCAPESUITE-docs-<version>.html` beside the offline ESCAPECRAFT and
 * ESCAPEARTIST files. `pnpm build:standalone` runs it (as
 * `pnpm --filter=@escapesuite/plan run build:offline-docs`).
 *
 *   node apps/plan/offline-docs.ts [--out <file>]
 *
 * Default output: `apps/plan/dist-docs/docs.html`. Node runs this TypeScript
 * file directly (type stripping, Node 22.18+), so it and everything it imports
 * use erasable syntax only (`erasableSyntaxOnly` in tsconfig.node.json).
 *
 * The page is `src/lib/offlineDocs.ts`; this adds the offline
 * Content-Security-Policy from `scripts/offline-csp.mjs` with no script hashes,
 * so `script-src 'none'`: the file has no script to allow.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { offlineCsp } from '../../scripts/offline-csp.mjs'
import { renderOfflineDocs } from './src/lib/offlineDocs.ts'
import { userDocsSource } from './vite.user-docs.ts'

const DEFAULT_OUT = fileURLToPath(new URL('./dist-docs/docs.html', import.meta.url))

const args = process.argv.slice(2)
if (!(args.length === 0 || (args.length === 2 && args[0] === '--out'))) {
  console.error('usage: node apps/plan/offline-docs.ts [--out <file>]')
  process.exit(2)
}
const out = args.length === 2 ? resolve(args[1]) : DEFAULT_OUT

const html = renderOfflineDocs(userDocsSource(), { csp: offlineCsp({ scriptHashes: [] }) })
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, html)
console.log(`offline docs: wrote ${out} (${Buffer.byteLength(html)} bytes)`)
