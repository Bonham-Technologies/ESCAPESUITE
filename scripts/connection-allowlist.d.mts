/** Types for connection-allowlist.mjs (ESCSUITE-512); see that file for the full explanation. */

export type BareItem =
  | { type: 'integer' | 'decimal' | 'date'; value: number }
  | { type: 'string' | 'token' | 'bytes'; value: string }
  | { type: 'boolean'; value: boolean }

export type Parameters = Map<string, BareItem>
export type Item = BareItem & { params: Parameters }
export interface InnerList {
  type: 'inner-list'
  items: Item[]
  params: Parameters
}

export const CONNECTION_ALLOWLIST: string
export const CONNECTION_ALLOWLIST_SOURCES: readonly string[]
export class StructuredFieldError extends SyntaxError {
  constructor(message: string, input: string, at: number)
}
export function parseStructuredList(input: string): Array<Item | InnerList>
export function connectionAllowlistProblems(value: string): string[]
