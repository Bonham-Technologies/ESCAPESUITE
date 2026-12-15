import type { Page } from '@playwright/test'

/**
 * ESCSUITE-607: whether a page's Content-Security-Policy lets it compile
 * WebAssembly.
 *
 * ARTIST's speech model engine compiles the onnxruntime-web WebAssembly
 * binary the user brings in their model folder, which needs
 * `'wasm-unsafe-eval'` in `script-src`. The hub and CRAFT policies do not
 * change, so WebAssembly stays refused there.
 *
 * The module compiled is the smallest valid one (the magic number and
 * version, no sections); it runs nothing. JavaScript `eval` is not probed
 * here: code Playwright evaluates in a page runs with the DevTools protocol's
 * allowance for `eval`, so it would pass under any policy. The specs check
 * instead that no policy lists `'unsafe-eval'`.
 */
export async function wasmCompiles(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const empty = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    return WebAssembly.compile(empty).then(
      () => 'compiled',
      (error: Error) => `refused: ${error.name}`
    )
  })
}
