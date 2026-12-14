/**
 * Regression guard for ESCSUITE-585: the repository has GitHub's immutable
 * releases turned on, so a published release takes no new assets (an upload
 * answers 422). The per-package `<pkg>@<version>` releases that
 * changesets/action publishes in release.yml therefore carry only their
 * changelog notes, and nothing in release.yml tries to attach files to them
 * afterwards. Every offline build, its SBOM, SHA256SUMS.txt and their
 * attestations go on the umbrella `vX.Y.Z` release instead, which
 * standalone-release.yml creates with all of them in one `gh release create`
 * (assets uploaded before the release is published) and marks latest.
 *
 * Like release-latest-guard.test.mjs, this greps the workflow YAML; it cannot
 * run a release (that needs a real GitHub Actions run).
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

const releaseYml = read('.github/workflows/release.yml');
const standaloneReleaseYml = read('.github/workflows/standalone-release.yml');

/** Every top-level job of a workflow, as `{ name, text }`. */
function jobs(text) {
  const body = text.slice(text.search(/^jobs:\s*$/m));
  const keys = [...body.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)];
  return keys.map((match, i) => ({
    name: match[1],
    text: body.slice(match.index, i + 1 < keys.length ? keys[i + 1].index : body.length),
  }));
}

/** The text of one top-level job, from its key to the next job's key. */
function job(text, name) {
  const found = jobs(text).find((entry) => entry.name === name);
  assert.ok(found, `expected a job named ${name}`);
  return found.text;
}

/** The text of one step in `jobText`, from its `- name:` line to the next step. */
function step(jobText, namePattern) {
  const start = jobText.match(new RegExp(`^\\s*- name:.*${namePattern.source}.*$`, 'm'));
  assert.ok(start, `expected a step matching ${namePattern}`);
  const rest = jobText.slice(start.index + start[0].length);
  const end = rest.match(/^\s*- name:/m);
  return end ? rest.slice(0, end.index) : rest;
}

test('release.yml attaches nothing to a per-package release once it is published', () => {
  assert.doesNotMatch(releaseYml, /uploadReleaseAsset/, 'an asset upload to a published release fails with 422');
  assert.doesNotMatch(releaseYml, /gh release upload/, 'an asset upload to a published release fails with 422');
  assert.doesNotMatch(releaseYml, /^ {2}upload-standalone:\s*$/m, 'the "Attach Standalone Builds" job is gone');
  assert.doesNotMatch(releaseYml, /Attach Standalone Builds/);
});

test('no job in release.yml mints an OIDC token: it signs no attestations any more', () => {
  for (const { name, text } of jobs(releaseYml)) {
    assert.doesNotMatch(text, /id-token:\s*write/, `release.yml ${name} must not have id-token: write`);
  }
  assert.doesNotMatch(releaseYml, /^\s*id-token:\s*write/m, 'nor the workflow-level permissions');
});

test('release.yml still marks each per-package release not latest, gated on the release step publishing', () => {
  assert.match(job(releaseYml, 'release'), /published: \$\{\{ steps\.changesets\.outputs\.published \}\}/);
  const mark = job(releaseYml, 'mark-per-package-releases-not-latest');
  assert.match(mark, /^ {4}needs: release\s*$/m);
  assert.match(mark, /^ {4}if: needs\.release\.outputs\.published == 'true'\s*$/m);
  assert.match(mark, /make_latest:\s*'false'/);
});

test('standalone-release.yml publishes the umbrella release with every build, SBOM, SHA256SUMS.txt and the provenance bundle in one step', () => {
  const release = job(standaloneReleaseYml, 'release');
  const create = step(release, /Create release with attached builds/);
  const creates = create.match(/gh release create/g) ?? [];
  assert.equal(creates.length, 1, 'expected exactly one gh release create');
  assert.match(create, /gh release create "v\$\{VERSION\}"/);
  for (const asset of [
    'release-assets/ESCAPECRAFT-${CRAFT_VERSION}.html',
    'release-assets/ESCAPECRAFT-latest.html',
    'release-assets/ESCAPEARTIST-${ARTIST_VERSION}.html',
    'release-assets/ESCAPEARTIST-latest.html',
    'release-assets/escapesuite-headless-artist-${VERSION}.tgz',
    'release-assets/ESCAPECRAFT-${CRAFT_VERSION}.spdx.json',
    'release-assets/ESCAPEARTIST-${ARTIST_VERSION}.spdx.json',
    'release-assets/escapesuite-headless-artist-${VERSION}.spdx.json',
    'release-assets/SHA256SUMS.txt',
    // The build-provenance bundle (ESCSUITE-563), staged outside release-assets/.
    '"ESCAPESUITE-v${VERSION}.intoto.jsonl"',
  ]) {
    assert.ok(create.includes(asset), `expected gh release create to carry ${asset}`);
  }
  assert.match(create, /--latest\b/, 'the umbrella release is the one /releases/latest names');
});

test('no workflow uploads an asset to a release after creating it', () => {
  for (const [file, text] of [
    ['release.yml', releaseYml],
    ['standalone-release.yml', standaloneReleaseYml],
  ]) {
    assert.doesNotMatch(text, /gh release upload/, `${file}: assets go in gh release create, before publishing`);
    assert.doesNotMatch(text, /uploadReleaseAsset/, `${file}: assets go in gh release create, before publishing`);
  }
});

test('docs/reference/ci-cd-pipeline.md no longer describes a per-package attach job', () => {
  const doc = read('docs/reference/ci-cd-pipeline.md');
  assert.doesNotMatch(doc, /upload-standalone/);
  assert.doesNotMatch(doc, /Attach Standalone Builds/);
});
