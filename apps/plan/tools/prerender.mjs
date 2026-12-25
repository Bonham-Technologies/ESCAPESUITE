#!/usr/bin/env node
/**
 * Pre-renders the hub's pages into the built HTML (ESCSUITE-555). Runs after
 * `vite build` and `vite build --ssr src/entry-server.tsx` (the `build`
 * script): it imports the server bundle from `dist-ssr/`, writes each page's
 * markup into `#root` of its file in `dist/` (`index.html`,
 * `privacy/index.html`, ..., `404.html`), then deletes `dist-ssr/`. It also
 * hands over the client build's Vite manifest, which names each page's own
 * script (ESCSUITE-673), and deletes it from `dist/`: it is not part of the
 * site. The logic is in `src/entry-server.tsx`, `src/lib/prerender.ts` and
 * `src/lib/pageChunks.ts`, which are unit tested; this is only the file I/O.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dist = new URL('../dist/', import.meta.url)
const ssr = new URL('../dist-ssr/', import.meta.url)

const manifestDir = new URL('.vite/', dist)
const manifest = JSON.parse(readFileSync(new URL('manifest.json', manifestDir), 'utf8'))
rmSync(fileURLToPath(manifestDir), { recursive: true })

const { prerender } = await import(new URL('entry-server.js', ssr).href)
const files = await prerender({
  manifest,
  read: (file) => readFileSync(new URL(file, dist), 'utf8'),
  write: (file, html) => writeFileSync(new URL(file, dist), html),
})
rmSync(fileURLToPath(ssr), { recursive: true, force: true })
console.log(`prerender: wrote ${files.length} pages (${files.join(', ')})`)
