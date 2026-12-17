import { readFileSync, realpathSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ORT_WASM_URL_COUNT, guardOrtWasmUrls, ortWasmUrlGuardPlugin } from '../../ortWasmUrlGuard.js'

// ESCSUITE-607: Vite must never emit or inline ONNX Runtime's binary; the
// speech worker takes it from the user's model folder. The guard lives beside
// vite.config.ts (as singleFileBuild.js does); this test is under src/build/
// because vitest only looks under src/**.
const ID = '/repo/node_modules/.pnpm/onnxruntime-web@1.31.1/node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs'
const URL_EXPR = 'new URL("ort-wasm-simd-threaded.wasm",import.meta.url)'

describe('guardOrtWasmUrls', () => {
  it('marks both of the bundle’s URL expressions for Vite to skip', () => {
    const code = `a=${URL_EXPR}.href;b={wasm:${URL_EXPR}.href}`
    const out = guardOrtWasmUrls(code, ID)
    expect(out).not.toContain(URL_EXPR)
    expect(out?.match(/new URL\(\/\* @vite-ignore \*\/ "ort-wasm-simd-threaded\.wasm",import\.meta\.url\)/g)).toHaveLength(2)
    // Query strings Vite adds to an id do not hide the bundle.
    expect(guardOrtWasmUrls(code, `${ID}?v=1`)).toBe(out)
  })

  it('fails the build when the bundle names its binary any other number of times', () => {
    expect(() => guardOrtWasmUrls(URL_EXPR, ID)).toThrow(/1 time\(s\); expected exactly 2/)
    expect(() => guardOrtWasmUrls('nothing', ID)).toThrow(/0 time\(s\)/)
    expect(() => guardOrtWasmUrls(URL_EXPR.repeat(3), ID)).toThrow(/3 time\(s\)/)
  })

  it('leaves every other module alone', () => {
    expect(guardOrtWasmUrls(URL_EXPR, '/repo/src/workers/speechWorker.ts')).toBeNull()
    expect(guardOrtWasmUrls(URL_EXPR, '/repo/node_modules/onnxruntime-web/dist/ort.bundle.min.mjs')).toBeNull()
  })

  it('matches the onnxruntime-web this app installs', () => {
    // The package's exports map hides dist/, so read it through the app's node_modules link.
    const bundle = realpathSync(new URL('../../node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs', import.meta.url))
    const code = readFileSync(bundle, 'utf8')
    expect(code.split(URL_EXPR).length - 1).toBe(ORT_WASM_URL_COUNT)
    expect(guardOrtWasmUrls(code, bundle)).not.toContain(URL_EXPR)
  })
})

describe('ortWasmUrlGuardPlugin', () => {
  it('runs before Vite’s own asset plugin, in builds only', () => {
    const plugin = ortWasmUrlGuardPlugin()
    expect(plugin).toMatchObject({ name: 'ort-wasm-url-guard', enforce: 'pre', apply: 'build' })
    expect(plugin.transform('x', '/a.ts')).toBeNull()
    expect(plugin.transform(`${URL_EXPR}${URL_EXPR}`, ID)?.code).not.toContain(URL_EXPR)
  })
})
