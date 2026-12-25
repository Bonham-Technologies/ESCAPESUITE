/**
 * ESCSUITE-607: the speech model files the docs name are the ones ARTIST
 * checks. `apps/artist/src/core/speechModel/manifest.json` is what the editor
 * verifies a picked folder against; the offline guide and the hub's Known
 * limitations page tell users which files to fetch and their SHA-256. A new
 * model or runtime version that changed the manifest but not the docs would
 * send users to fetch files the editor then refuses.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')
const manifest = JSON.parse(read('apps/artist/src/core/speechModel/manifest.json'))

test('the manifest names six files, each pinned by size and SHA-256 to a versioned address', () => {
  assert.deepEqual(manifest.files.map((f) => f.role), ['config', 'generation', 'vocab', 'encoder', 'decoder', 'runtime'])
  for (const file of manifest.files) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/, file.name)
    assert.ok(Number.isInteger(file.bytes) && file.bytes > 0, file.name)
    assert.ok(file.url.endsWith(`/${file.name}`), `${file.url} does not end in ${file.name}`)
  }
  for (const file of manifest.files.filter((f) => f.role !== 'runtime')) {
    assert.ok(file.url.startsWith(`https://huggingface.co/${manifest.source.model}/resolve/${manifest.source.revision}/`), file.url)
  }
  const runtime = manifest.files.find((f) => f.role === 'runtime')
  assert.ok(runtime.url.includes(`/${manifest.source.runtimePackage}@${manifest.source.runtimeVersion}/`), runtime.url)
})

test("the offline guide's table lists every file with its size, SHA-256 and address", () => {
  const guide = read('docs/user/offline.md')
  for (const file of manifest.files) {
    const row = `| \`${file.name}\` | ${file.bytes.toLocaleString('en-US')} | \`${file.sha256}\` | ${file.url} |`
    assert.ok(guide.includes(row), `docs/user/offline.md has no row:\n${row}`)
  }
  assert.ok(guide.includes(`onnxruntime-web@${manifest.source.runtimeVersion}`))
})

test('the Known limitations page names every file with its SHA-256', () => {
  const page = read('apps/plan/src/pages/Limitations/limitationsData.ts')
  for (const file of manifest.files) {
    assert.ok(page.includes(`${file.name} (SHA-256 ${file.sha256})`), `limitationsData.ts does not name ${file.name} with its SHA-256`)
  }
  assert.ok(page.includes(`onnxruntime-web ${manifest.source.runtimeVersion}`))
})

test("ARTIST's onnxruntime-web dependency is the runtime version the manifest documents", () => {
  const pkg = JSON.parse(read('apps/artist/package.json'))
  assert.equal(pkg.dependencies['onnxruntime-web'], manifest.source.runtimeVersion)
})
