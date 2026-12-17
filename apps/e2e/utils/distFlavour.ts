import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyticsRuntimeProblems } from '../../../scripts/intranet-build.mjs'

/**
 * Which combined build the production-layout suite is running on
 * (ESCSUITE-608): `hosted` (`pnpm build:deploy`, analytics compiled in) or
 * `intranet` (`pnpm build:intranet`, built with `VITE_ANALYTICS=off`).
 *
 * Both write the same `dist/` that `scripts/serve-dist.mjs` serves, so the
 * suite runs on either. The specs that touch analytics branch on this rather
 * than skip: on the hosted build they prove the analytics runtime works, on
 * the intranet build that it is not there at all. The answer comes from the
 * same check `build:intranet` itself runs (`scripts/intranet-build.mjs`).
 *
 * PR CI builds only the hosted flavour; the Nightly workflow also builds the
 * intranet flavour and runs the suite on it (ESCSUITE-631), and so can anyone
 * locally after `pnpm build:intranet`.
 */
export type DistFlavour = 'hosted' | 'intranet'

/** The root `dist/` the production config serves. */
export const DIST_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'dist')

let cached: DistFlavour | undefined

export function distFlavour(distDir: string = DIST_DIR): DistFlavour {
  if (distDir === DIST_DIR && cached) return cached
  if (!existsSync(distDir)) throw new Error(`No combined build at ${distDir}: run pnpm build:deploy or pnpm build:intranet first`)
  const flavour: DistFlavour = analyticsRuntimeProblems(distDir).length > 0 ? 'hosted' : 'intranet'
  if (distDir === DIST_DIR) cached = flavour
  return flavour
}
