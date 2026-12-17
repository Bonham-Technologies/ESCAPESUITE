/** Types for speech-model-fixture.mjs (ESCSUITE-607); see that file. */
export interface FixtureFile {
  role?: string
  name: string
  url: string
  bytes: number
  sha256: string
  dest: string
  copyFrom?: string
}
export const DEFAULT_FIXTURE_DIR: string
export function fixtureFiles(dir?: string, options?: { runtimePath?: (name: string) => string }): FixtureFile[]
export function checkFixture(dir?: string, plan?: readonly FixtureFile[]): Promise<string[]>
