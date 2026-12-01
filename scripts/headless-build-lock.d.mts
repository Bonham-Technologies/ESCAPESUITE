/** Types for headless-build-lock.mjs (ESCSUITE-528); see that file for the full explanation. */

export const HEADLESS_BUNDLE: string
export const DEFAULT_LOCK_DIR: string
export const DEFAULT_MARKER_FILE: string
export const RUN_ID_ENV: string

export interface LockOptions {
  lockDir?: string
  timeoutMs?: number
  pollMs?: number
}

export function withHeadlessBuildLock<T>(fn: () => T, options?: LockOptions): T

export interface BuildOnceOptions extends LockOptions {
  runId?: string
  build?: () => void
  bundle?: string
  markerFile?: string
}

export function buildHeadlessOnce(options?: BuildOnceOptions): 'built' | 'reused'

export function headlessRunId(env?: Record<string, string | undefined>): string
