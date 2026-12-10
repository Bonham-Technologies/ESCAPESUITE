#!/usr/bin/env node
/**
 * Pre-renders the hub's pages into the built HTML (ESCSUITE-555). Runs after
 * `vite build` and `vite build --ssr src/entry-server.tsx` (the `build`
 * script): it imports the server bundle from `dist-ssr/`, writes each page's
 * markup into `#root` of its file in `dist/` (`index.html`,
 * `privacy/index.html`, ..., `404.html`), then deletes `dist-ssr/`. The logic
 * is in `src/entry-server.tsx` and `src/lib/prerender.ts`, which are unit
 * tested; this is only the file I/O.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dist = new URL('../dist/', import.meta.url)
const ssr = new URL('../dist-ssr/', import.meta.url)

const { prerender } = await import(new URL('entry-server.js', ssr).href)
const files = prerender({
  read: (file) => readFileSync(new URL(file, dist), 'utf8'),
  write: (file, html) => writeFileSync(new URL(file, dist), html),
})
rmSync(fileURLToPath(ssr), { recursive: true, force: true })
console.log(`prerender: wrote ${files.length} pages (${files.join(', ')})`)
