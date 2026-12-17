import { DEFAULT_FIXTURE_DIR, checkFixture } from './speech-model-fixture.mjs'

/**
 * ESCSUITE-607: the `@speech-model` suite's global setup. Refuse to start
 * unless the speech model folder and the speech are in place and each file
 * is the documented one (size and SHA-256), so a missing or damaged fixture
 * fails here, by name, not as a model that will not load three specs in.
 */
export default async function verifySpeechModelFixture(): Promise<void> {
  const problems = await checkFixture(DEFAULT_FIXTURE_DIR)
  if (problems.length > 0) {
    throw new Error(
      `The speech model fixture in ${DEFAULT_FIXTURE_DIR} is not complete:\n- ${problems.join('\n- ')}\n` +
        'Run `node apps/e2e/scripts/speech-model-fixture.mjs` first (it downloads the documented files, or copies them with --from <folder>).'
    )
  }
}
