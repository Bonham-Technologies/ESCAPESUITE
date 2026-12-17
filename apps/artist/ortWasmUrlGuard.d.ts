/** See ortWasmUrlGuard.js (ESCSUITE-607). */
export declare const ORT_WASM_URL_COUNT: number
export declare function guardOrtWasmUrls(code: string, id: string): string | null
export declare function ortWasmUrlGuardPlugin(): {
  name: string
  enforce: 'pre'
  apply: 'build'
  transform(code: string, id: string): { code: string; map: null } | null
}
