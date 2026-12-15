/**
 * The ORT wasm URL guard (ESCSUITE-607): keeps Vite from emitting, or
 * inlining, a copy of ONNX Runtime's 15 MB `ort-wasm-simd-threaded.wasm`.
 *
 * `onnxruntime-web/wasm` resolves to ORT's bundle, which names its binary in
 * `new URL("ort-wasm-simd-threaded.wasm", import.meta.url)` expressions.
 * Vite's asset plugin turns each such expression into an emitted asset, and
 * this app's `assetsInlineLimit` (needed by the single-file builds) would
 * inline it as a base64 data URL into the worker and the offline HTML. The
 * runtime never reads that URL here: the speech worker hands ORT the binary
 * from the user's own model folder (`env.wasm.wasmBinary`), the owner's
 * approved scope for ESCSUITE-607 ("the wasm runtime in that folder, not
 * inside the single HTML file").
 *
 * So this marks each expression `/* @vite-ignore *\/`, which Vite's asset
 * plugin skips, and fails the build unless it marked exactly
 * {@link ORT_WASM_URL_COUNT} of them: a new ORT release that names its binary
 * another way must be looked at, not silently bundled.
 */

/** How many times ORT 1.31.1's `ort.wasm.bundle.min.mjs` names its binary. */
export const ORT_WASM_URL_COUNT = 2

const ORT_BUNDLE_RE = /[\\/]onnxruntime-web[\\/]dist[\\/]ort\.wasm\.bundle\.min\.mjs$/
const WASM_URL_RE = /new URL\("ort-wasm-simd-threaded\.wasm",import\.meta\.url\)/g

/**
 * Mark the binary's URL expressions in ORT's bundle; any other module comes
 * back null (unchanged). Throws when the bundle names its binary other than
 * {@link ORT_WASM_URL_COUNT} times.
 *
 * @param {string} code
 * @param {string} id
 * @returns {string | null}
 */
export function guardOrtWasmUrls(code, id) {
  const path = id.split('?')[0]
  if (!ORT_BUNDLE_RE.test(path)) return null
  let count = 0
  const patched = code.replace(WASM_URL_RE, () => {
    count++
    return 'new URL(/* @vite-ignore */ "ort-wasm-simd-threaded.wasm",import.meta.url)'
  })
  if (count !== ORT_WASM_URL_COUNT) {
    throw new Error(
      `[ort-wasm-url-guard] ${path} names ort-wasm-simd-threaded.wasm ${count} time(s); ` +
        `expected exactly ${ORT_WASM_URL_COUNT}. A new onnxruntime-web may load its binary ` +
        'another way: check that the build still emits no .wasm before changing the count.'
    )
  }
  return patched
}

/** The Vite plugin, for the app's and the workers' pipelines alike. */
export function ortWasmUrlGuardPlugin() {
  return {
    name: 'ort-wasm-url-guard',
    enforce: /** @type {const} */ ('pre'),
    apply: /** @type {const} */ ('build'),
    /** @param {string} code @param {string} id */
    transform(code, id) {
      const patched = guardOrtWasmUrls(code, id)
      return patched === null ? null : { code: patched, map: null }
    },
  }
}
