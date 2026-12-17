import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { assertDockerfileFrom, dockerfileFromProblems, expectedBaseTag } from './dockerfile-from.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SERVICE_ROOT = path.resolve(HERE, '..')

const DIGEST = `sha256:${'a'.repeat(64)}`
const TAG = 'mcr.microsoft.com/playwright:v1.66.0-noble'

function dockerfile(from) {
  return `# a header\n${from}\n\nRUN echo hi\n`
}

describe('dockerfileFromProblems', () => {
  it('accepts the exact tag for the installed Playwright followed by a sha256 digest', () => {
    expect(dockerfileFromProblems(dockerfile(`FROM ${TAG}@${DIGEST}`), '1.66.0')).toEqual([])
  })

  it('names the tag the installed Playwright version expects', () => {
    expect(expectedBaseTag('1.67.1')).toBe('mcr.microsoft.com/playwright:v1.67.1-noble')
  })

  it('refuses a tag with no digest', () => {
    const problems = dockerfileFromProblems(dockerfile(`FROM ${TAG}`), '1.66.0')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/not pinned by digest/)
  })

  it('refuses a digest on the wrong tag', () => {
    const problems = dockerfileFromProblems(
      dockerfile(`FROM mcr.microsoft.com/playwright:v1.65.0-noble@${DIGEST}`),
      '1.66.0',
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/v1\.65\.0-noble/)
    expect(problems[0]).toMatch(/Playwright 1\.66\.0/)
  })

  it('refuses a digest-only reference with no tag', () => {
    const problems = dockerfileFromProblems(dockerfile(`FROM mcr.microsoft.com/playwright@${DIGEST}`), '1.66.0')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/does not match/)
  })

  it.each([
    ['too short', `sha256:${'a'.repeat(63)}`],
    ['too long', `sha256:${'a'.repeat(65)}`],
    ['upper-case hex', `sha256:${'A'.repeat(64)}`],
    ['another algorithm', `sha512:${'a'.repeat(64)}`],
    ['empty', ''],
  ])('refuses a malformed digest (%s)', (_label, digest) => {
    const problems = dockerfileFromProblems(dockerfile(`FROM ${TAG}@${digest}`), '1.66.0')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/not a sha256 digest/)
  })

  it('reports a wrong tag and a missing digest together', () => {
    expect(dockerfileFromProblems(dockerfile('FROM node:22'), '1.66.0')).toHaveLength(2)
  })

  it('refuses a Dockerfile with no FROM line', () => {
    const problems = dockerfileFromProblems('# FROM is only a comment here\nRUN echo hi\n', '1.66.0')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/no FROM line/)
  })

  it('reads a FROM with a --platform flag and a stage name', () => {
    expect(dockerfileFromProblems(dockerfile(`FROM --platform=linux/amd64 ${TAG}@${DIGEST} AS base`), '1.66.0')).toEqual(
      [],
    )
  })
})

describe('assertDockerfileFrom', () => {
  it('passes quietly on a pinned FROM', () => {
    expect(() => assertDockerfileFrom(dockerfile(`FROM ${TAG}@${DIGEST}`), '1.66.0', 'Dockerfile')).not.toThrow()
  })

  it('throws with the expected form and where to read the digest', () => {
    let message = ''
    try {
      assertDockerfileFrom(dockerfile(`FROM ${TAG}`), '1.66.0', 'Dockerfile')
    } catch (err) {
      message = err instanceof Error ? err.message : String(err)
    }
    expect(message).toContain(`FROM ${TAG}@sha256:<64 hex digits>`)
    expect(message).toContain('https://mcr.microsoft.com/v2/playwright/manifests/v1.66.0-noble')
    expect(message).toContain('Dockerfile')
  })
})

describe('the real Dockerfile', () => {
  it('pins the base image for the installed Playwright by tag and digest', () => {
    const text = readFileSync(path.join(SERVICE_ROOT, 'Dockerfile'), 'utf8')
    const playwrightVersion = JSON.parse(readFileSync(path.join(SERVICE_ROOT, 'package.json'), 'utf8')).dependencies
      .playwright
    expect(dockerfileFromProblems(text, playwrightVersion)).toEqual([])
  })
})
