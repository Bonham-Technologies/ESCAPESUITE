/**
 * The reference Dockerfile's base image check, kept apart from assemble-kit.mjs (which runs
 * the whole assembly on import) so it can be tested.
 *
 * The FROM line must name the Playwright image tag that ships the browser build the installed
 * Playwright expects, AND pin that tag by its sha256 digest. The tag keeps the browser and the
 * driver in step; the digest makes a rebuild start from the same bytes every time (a tag can
 * be pushed again; a digest cannot change). Docker resolves `tag@digest` by the digest alone,
 * so a stale digest left behind after a Playwright bump would still pull the old image: the
 * kit-docker CI job, which renders a job inside the built image, is what catches that.
 */

const IMAGE = 'mcr.microsoft.com/playwright'
const DIGEST = /^sha256:[0-9a-f]{64}$/

/** The tag of the Playwright image that carries the browser for this Playwright version. */
export function expectedBaseTag(playwrightVersion) {
  return `${IMAGE}:v${playwrightVersion}-noble`
}

/** Where the multi-arch index digest for that tag is read from. */
function digestSource(playwrightVersion) {
  return (
    `curl -sI -H 'Accept: application/vnd.oci.image.index.v1+json' ` +
    `https://mcr.microsoft.com/v2/playwright/manifests/v${playwrightVersion}-noble ` +
    `(the docker-content-digest header)`
  )
}

/**
 * The problems with a Dockerfile's first FROM line, or an empty array when it names the
 * expected tag pinned by a sha256 digest. Pure: takes the Dockerfile's text.
 */
export function dockerfileFromProblems(dockerfileText, playwrightVersion) {
  const expected = expectedBaseTag(playwrightVersion)
  // `FROM [--platform=...] image [AS name]`; instructions are case-insensitive.
  const match = /^FROM\s+(?:--\S+\s+)*(\S+)/im.exec(dockerfileText)
  if (!match) return ['no FROM line']

  const ref = match[1]
  const at = ref.indexOf('@')
  const tag = at === -1 ? ref : ref.slice(0, at)
  const problems = []

  if (tag !== expected) {
    problems.push(`base image "${tag}" does not match the pinned Playwright ${playwrightVersion} (expected "${expected}")`)
  }
  if (at === -1) {
    problems.push(`base image "${ref}" is not pinned by digest`)
  } else if (!DIGEST.test(ref.slice(at + 1))) {
    problems.push(`"${ref.slice(at + 1)}" is not a sha256 digest (sha256: and 64 lower-case hex digits)`)
  }
  return problems
}

/** Throws, naming the expected FROM line and where its digest comes from, on any problem. */
export function assertDockerfileFrom(dockerfileText, playwrightVersion, file) {
  const problems = dockerfileFromProblems(dockerfileText, playwrightVersion)
  if (problems.length === 0) return

  throw new Error(
    `${file}: ${problems.join('; ')}.\n` +
      `The FROM line must read:\n` +
      `  FROM ${expectedBaseTag(playwrightVersion)}@sha256:<64 hex digits>\n` +
      `Read the digest of that tag's multi-arch index with:\n` +
      `  ${digestSource(playwrightVersion)}`,
  )
}
