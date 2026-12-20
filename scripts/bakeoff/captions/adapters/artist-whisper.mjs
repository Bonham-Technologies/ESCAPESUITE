/**
 * The `artist-whisper` adapter (ESCSUITE-615): Whisper through ARTIST's own
 * speech engine (ESCSUITE-607), so the numbers are those of the code a user
 * runs when they bring a model folder.
 *
 * - **The engine** is `apps/artist/src/core/speechModel/speechWorkerCore.ts`,
 *   the logic of ARTIST's speech worker, bundled for Node at run time by
 *   apps/artist's own Vite (an SSR build into a scratch folder, nothing written
 *   in the repo). The runner bundles it once, in a short-lived process of its
 *   own (`node artist-whisper.mjs --bundle <dir>`), before the measuring
 *   process starts, so Vite's memory is never counted as the model's; `load`
 *   only imports the built file. It is driven by the same messages the page
 *   sends the worker: `load` with the files, then `transcribe` per clip.
 * - **The runtime** is onnxruntime-web's WebAssembly backend, the version
 *   ARTIST depends on (`onnxruntime-web/wasm`), with the
 *   `ort-wasm-simd-threaded.wasm` from that installed package handed to it as
 *   bytes, one thread, no proxy: as in the browser. Its SHA-256 must be the one
 *   ARTIST documents (`speechModel/manifest.json`).
 * - **The files** are the candidate's pinned ones (checked by
 *   `model-files.mjs`), passed as Blobs; the engine checks them again against a
 *   manifest made from the same pins.
 *
 * Not run in CI: it needs a model folder. Whisper decodes greedily with no
 * temperature fallback, at most 224 tokens a 30-second window (ARTIST's rules).
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { checkedModelFiles, fileName, pinnedBytes } from './model-files.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
export const ARTIST_DIR = join(REPO, 'apps', 'artist')
const ENGINE_ENTRY = join(ARTIST_DIR, 'src', 'core', 'speechModel', 'speechWorkerCore.ts')
export const ENGINE_FILE = 'speechWorkerCore.mjs'

/**
 * Bundle ARTIST's speech worker core for Node with apps/artist's Vite into
 * `outDir`. Run it in a process of its own (`--bundle`), never in the process
 * whose peak memory is reported.
 */
export async function buildEngine(outDir) {
  const vite = await import(pathToFileURL(join(ARTIST_DIR, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href)
  await vite.build({
    configFile: false,
    root: ARTIST_DIR,
    logLevel: 'error',
    build: {
      ssr: ENGINE_ENTRY,
      outDir,
      emptyOutDir: true,
      minify: false,
      target: 'node24',
      rollupOptions: { output: { format: 'es', entryFileNames: ENGINE_FILE } },
    },
  })
}

/** Import the engine `buildEngine` wrote to `engineDir`. */
export async function importEngine(engineDir) {
  const file = engineDir ? join(engineDir, ENGINE_FILE) : ''
  if (!file || !existsSync(file)) {
    throw new Error('no bundled ARTIST speech engine: the runner bundles it before the model process starts (artist-whisper.mjs --bundle <dir>)')
  }
  return import(pathToFileURL(file).href)
}

/** onnxruntime-web's WebAssembly build, as ARTIST imports it, and its runtime binary. */
export async function loadRuntime() {
  const pkg = join(ARTIST_DIR, 'node_modules', 'onnxruntime-web')
  const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version
  const ort = await import(pathToFileURL(join(pkg, 'dist', 'ort.wasm.bundle.min.mjs')).href)
  const wasm = new Uint8Array(readFileSync(join(pkg, 'dist', 'ort-wasm-simd-threaded.wasm')))
  const documented = JSON.parse(readFileSync(join(ARTIST_DIR, 'src', 'core', 'speechModel', 'manifest.json'), 'utf8'))
  const runtimeFile = documented.files.find((f) => f.role === 'runtime')
  const sha = createHash('sha256').update(wasm).digest('hex')
  if (version !== documented.source.runtimeVersion || sha !== runtimeFile.sha256) {
    throw new Error(`onnxruntime-web ${version} (wasm ${sha.slice(0, 12)}) is not the runtime ARTIST documents (${documented.source.runtimeVersion}, ${runtimeFile.sha256.slice(0, 12)})`)
  }
  return { ort: ort.default ?? ort, wasm, version, runtimeFile }
}

export async function load({ candidate, modelsDir, engineDir }) {
  const paths = checkedModelFiles(candidate, modelsDir)
  const engine = await importEngine(engineDir)
  const runtime = await loadRuntime()
  const manifest = {
    id: candidate.id,
    name: candidate.name,
    source: { model: candidate.weights.repo, revision: candidate.weights.revision, page: candidate.card, runtimePackage: 'onnxruntime-web', runtimeVersion: runtime.version },
    files: [
      ...candidate.weights.files.map((f) => ({ role: f.role, name: fileName(f), url: '', bytes: f.bytes, sha256: f.sha256 })),
      { ...runtime.runtimeFile },
    ],
  }
  let waiting = null
  const post = (message) => waiting?.(message)
  const core = engine.createSpeechWorkerCore({
    ort: async () => runtime.ort,
    post,
    yieldToEvents: () => new Promise((resolve) => setImmediate(resolve)),
    manifest,
  })
  const files = {}
  for (const [role, path] of Object.entries(paths)) files[role] = new Blob([readFileSync(path)])
  files.runtime = new Blob([runtime.wasm])
  await new Promise((resolve, reject) => {
    waiting = (m) => {
      if (m.type === 'loaded') resolve()
      else if (m.type === 'load-error') reject(new Error(`${m.code}: ${m.message}`))
    }
    core.handle({ type: 'load', files }).catch(reject)
  })
  let nextId = 1
  return {
    runtime: `ARTIST speech engine on onnxruntime-web ${runtime.version} (WebAssembly, Node ${process.versions.node})`,
    modelBytes: pinnedBytes(candidate),
    async transcribe(samples, { language }) {
      const id = nextId++
      const segments = []
      await new Promise((resolve, reject) => {
        waiting = (m) => {
          if (m.id !== id) return
          if (m.type === 'segment') segments.push(m.segment)
          else if (m.type === 'done') resolve()
          else if (m.type === 'error') reject(new Error(`${m.code}: ${m.message}`))
        }
        core.handle({ type: 'transcribe', id, samples, language }).catch(reject)
      })
      return { text: segments.map((s) => s.text.trim()).join(' '), segments }
    },
    async dispose() {},
  }
}

// `node artist-whisper.mjs --bundle <dir>`: the runner's short-lived bundling process.
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--bundle' && process.argv[3]) {
  await buildEngine(resolve(process.argv[3]))
}
