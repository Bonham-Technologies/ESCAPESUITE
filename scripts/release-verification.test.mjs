/**
 * Weak regression guard for ESCSUITE-401: every release that carries an
 * offline build also carries a SHA256SUMS.txt over all its assets and a
 * build-provenance attestation for each, and the workflow that publishes it
 * then downloads the release and verifies both, failing on a mismatch.
 *
 * Like release-latest-guard.test.mjs, this greps the workflow YAML for the
 * tokens the feature depends on; it cannot run a release (that needs a real
 * GitHub Actions run). scripts/verify-release-assets.test.mjs tests the
 * verification itself.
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
import { pinnedUses, readActionsLock } from './actions-lock.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

const standaloneReleaseYml = read('.github/workflows/standalone-release.yml');
const releaseYml = read('.github/workflows/release.yml');

// The attestation action, pinned to a full commit SHA or locked in
// actions.lock (BORG-198): it signs with the job's OIDC token, so a moved tag
// must never change what runs.
const lock = readActionsLock(repoRoot);
const attestAction = (workflow) => pinnedUses(lock, workflow, 'actions/attest-build-provenance');
const VERIFY_DOC = 'https://github.com/${REPO}/blob/main/docs/VERIFY.md';

/** The text of one top-level job, from its key to the next job's key. */
function job(text, name) {
  const start = text.match(new RegExp(`^  ${name}:\\s*$`, 'm'));
  assert.ok(start, `expected a job named ${name}`);
  const rest = text.slice(start.index + start[0].length);
  const end = rest.match(/^ {2}\S.*:\s*$/m);
  return end ? rest.slice(0, end.index) : rest;
}

/** The text of one step in `jobText`, from its `- name:` line to the next step. */
function step(jobText, namePattern) {
  const start = jobText.match(new RegExp(`^\\s*- name:.*${namePattern.source}.*$`, 'm'));
  assert.ok(start, `expected a step matching ${namePattern}`);
  const rest = jobText.slice(start.index + start[0].length);
  const end = rest.match(/^\s*- name:/m);
  return end ? rest.slice(0, end.index) : rest;
}

function permissions(jobText) {
  const block = jobText.match(/^ {4}permissions:\s*\n((?: {6}.*\n)+)/m);
  assert.ok(block, 'expected a job-level permissions block');
  return block[1];
}

test('standalone-release.yml writes SHA256SUMS.txt over every staged asset, -latest aliases included', () => {
  const release = job(standaloneReleaseYml, 'release');
  const stage = step(release, /SHA256SUMS/);

  for (const asset of [
    'ESCAPECRAFT-${CRAFT_VERSION}.html',
    'ESCAPECRAFT-latest.html',
    'ESCAPEARTIST-${ARTIST_VERSION}.html',
    'ESCAPEARTIST-latest.html',
    'escapesuite-headless-artist-${VERSION}.tgz',
  ]) {
    assert.ok(stage.includes(asset), `expected the staging step to stage ${asset}`);
  }
  // The sums cover the whole staging directory, so nothing staged is missed.
  assert.match(stage, /sha256sum -- \*/);
  assert.match(stage, /SHA256SUMS\.txt/);
});

test('standalone-release.yml attests every staged asset before creating the release', () => {
  const release = job(standaloneReleaseYml, 'release');
  const perms = permissions(release);
  assert.match(perms, /contents:\s*write/);
  assert.match(perms, /id-token:\s*write/);
  assert.match(perms, /attestations:\s*write/);

  const attestIndex = release.search(attestAction('standalone-release.yml'));
  assert.notEqual(attestIndex, -1, 'expected a pinned actions/attest-build-provenance step');
  assert.match(release.slice(attestIndex), /subject-path:\s*release-assets\/\*/);

  const createIndex = release.search(/gh release create "v\$\{VERSION\}"/);
  assert.ok(attestIndex < createIndex, 'attestations must exist before the release is published');

  const create = step(release, /Create release/);
  assert.match(create, /release-assets\/SHA256SUMS\.txt/);
  assert.ok(create.includes(VERIFY_DOC), 'release notes must link to docs/VERIFY.md');
  assert.match(create, /created=true/);
});

test('only the release job of standalone-release.yml can mint attestations', () => {
  for (const name of ['prepare', 'comment-pr', 'verify-release']) {
    assert.doesNotMatch(job(standaloneReleaseYml, name), /id-token:\s*write|attestations:\s*write/);
  }
  // The workflow-level default is read-only (ESCSUITE-476), so no job gets a
  // write scope or OIDC token without declaring it in its own block.
  const workflowLevel = standaloneReleaseYml.match(/^permissions:[^\n]*\n((?: {2}.*\n)*)/m);
  assert.ok(workflowLevel, 'expected workflow-level permissions');
  assert.doesNotMatch(workflowLevel[0], /write/, 'workflow-level permissions must be read-only');
});

test('standalone-release.yml verifies the published release and fails on a mismatch', () => {
  const verify = job(standaloneReleaseYml, 'verify-release');
  assert.match(verify, /needs:\s*\[?[^\n]*\brelease\b/);
  // Only a release this run created has sums and attestations to check; an
  // older release reached through the skip path predates them. It must also
  // carry its provenance bundle (ESCSUITE-563).
  assert.match(verify, /needs\.release\.outputs\.created\s*==\s*'true'/);
  assert.match(
    verify,
    /bash scripts\/verify-release-assets\.sh --require-bundle "v\$\{VERSION\}" "\$REPO" "\$\{REPO\}\/\.github\/workflows\/standalone-release\.yml"/
  );
  assert.doesNotMatch(verify, /continue-on-error:\s*true/);
});

// ESCSUITE-585: immutable releases take no assets after publishing, so the
// per-package releases release.yml publishes carry only their notes. The
// sums, attestations and verify run belong to the umbrella release alone;
// release-immutable.test.mjs pins the rest.
test('release.yml attests, attaches and verifies nothing: the umbrella release carries it all', () => {
  // Its comments may still name these files; its YAML and scripts may not.
  const code = releaseYml
    .split('\n')
    .filter((line) => !/^\s*(#|\/\/)/.test(line))
    .join('\n');
  assert.doesNotMatch(code, /actions\/attest-build-provenance@/);
  assert.doesNotMatch(code, /actions\/attest-sbom@/);
  assert.doesNotMatch(code, /SHA256SUMS\.txt/);
  assert.doesNotMatch(code, /verify-release-assets\.sh/);
  assert.doesNotMatch(code, /generate-sbom\.mjs/);
});

test('docs/VERIFY.md gives both checks for the release assets', () => {
  const doc = read('docs/VERIFY.md');
  assert.match(doc, /sha256sum -c/);
  assert.match(doc, /shasum -a 256/);
  assert.match(doc, /Get-FileHash/);
  assert.match(doc, /gh attestation verify ESCAPEARTIST-[^\s]*\.html -R Bonham-Technologies\/ESCAPESUITE/);
  assert.match(doc, /-latest\.html/);
});

test('the README "Use it now" section links to the verification steps', () => {
  const readme = read('README.md');
  const useItNow = readme.slice(readme.indexOf('## Use it now'), readme.indexOf('## Features'));
  assert.match(useItNow, /\]\(docs\/VERIFY\.md\)/);
  assert.match(useItNow, /-latest\.html/);
});

// ESCSUITE-430: every build also ships an SPDX SBOM of its production
// dependency tree, attested against the build's own digest.
const attestSbomAction = (workflow) => pinnedUses(lock, workflow, 'actions/attest-sbom', 'g');
const PUSH_TO_MAIN_ONLY =
  /if:\s*steps\.check\.outputs\.is_pr == 'false' && github\.event\.workflow_run\.head_branch == 'main'/;

/**
 * Every step in `jobText` (a job of `workflow`) that uses a pinned
 * actions/attest-sbom (a commit SHA, or locked in actions.lock), as text.
 */
function sbomAttestSteps(jobText, workflow) {
  return [...jobText.matchAll(attestSbomAction(workflow))].map((match) => {
    const before = jobText.slice(0, match.index);
    const start = before.lastIndexOf('- name:');
    const rest = jobText.slice(match.index);
    const end = rest.search(/^\s*- name:/m);
    return jobText.slice(start, match.index + (end === -1 ? rest.length : end));
  });
}

test('standalone-release.yml generates an SPDX SBOM per build, only for a push to main', () => {
  const prepare = job(standaloneReleaseYml, 'prepare');
  const install = step(prepare, /Install dependencies/);
  assert.match(install, PUSH_TO_MAIN_ONLY);
  // Nothing is built here: no dependency's install script needs to run.
  assert.match(install, /pnpm install --frozen-lockfile --ignore-scripts/);

  const generate = step(prepare, /SBOM/);
  assert.match(generate, PUSH_TO_MAIN_ONLY);
  for (const line of [
    'node scripts/generate-sbom.mjs --build "dist/craft/ESCAPECRAFT-${CRAFT_VERSION}.html" --package @escapesuite/craft --output "dist/craft/ESCAPECRAFT-${CRAFT_VERSION}.spdx.json"',
    'node scripts/generate-sbom.mjs --build "dist/artist/ESCAPEARTIST-${ARTIST_VERSION}.html" --package @escapesuite/artist --output "dist/artist/ESCAPEARTIST-${ARTIST_VERSION}.spdx.json"',
    // The kit's headless.html inlines ESCAPEARTIST's render bundle.
    'node scripts/generate-sbom.mjs --build "dist/kit/escapesuite-headless-artist-${VERSION}.tgz" --package @escapesuite/headless-artist --package @escapesuite/artist --output "dist/kit/escapesuite-headless-artist-${VERSION}.spdx.json"',
  ]) {
    assert.ok(generate.includes(line), `expected the SBOM step to run: ${line}`);
  }
  // Generated before the artifact the release job downloads is uploaded.
  assert.ok(
    prepare.indexOf('generate-sbom.mjs') < prepare.indexOf('- name: Upload release artifacts'),
    'the SBOMs must be in the uploaded standalone-release artifact'
  );
});

test('standalone-release.yml publishes and attests each SBOM next to its build', () => {
  const release = job(standaloneReleaseYml, 'release');

  // Staged with the builds, so SHA256SUMS.txt and the provenance attestation cover them.
  const stage = step(release, /SHA256SUMS/);
  for (const sbom of [
    'dist/craft/ESCAPECRAFT-${CRAFT_VERSION}.spdx.json',
    'dist/artist/ESCAPEARTIST-${ARTIST_VERSION}.spdx.json',
    'dist/kit/escapesuite-headless-artist-${VERSION}.spdx.json',
  ]) {
    assert.ok(stage.includes(sbom), `expected the staging step to stage ${sbom}`);
  }

  const attests = sbomAttestSteps(release, 'standalone-release.yml');
  assert.equal(attests.length, 3, 'expected one pinned actions/attest-sbom step per build');
  for (const [build, sbom] of [
    [
      'release-assets/ESCAPECRAFT-${{ needs.prepare.outputs.craft_version }}.html',
      'release-assets/ESCAPECRAFT-${{ needs.prepare.outputs.craft_version }}.spdx.json',
    ],
    [
      'release-assets/ESCAPEARTIST-${{ needs.prepare.outputs.artist_version }}.html',
      'release-assets/ESCAPEARTIST-${{ needs.prepare.outputs.artist_version }}.spdx.json',
    ],
    [
      'release-assets/escapesuite-headless-artist-${{ needs.prepare.outputs.version }}.tgz',
      'release-assets/escapesuite-headless-artist-${{ needs.prepare.outputs.version }}.spdx.json',
    ],
  ]) {
    const attest = attests.find((text) => text.includes(`subject-path: ${build}`));
    assert.ok(attest, `expected an SBOM attestation with subject ${build}`);
    assert.ok(attest.includes(`sbom-path: ${sbom}`), `expected ${build} attested with ${sbom}`);
    assert.match(attest, /if:\s*steps\.decide\.outputs\.publish == 'true'/);
  }

  const createIndex = release.search(/gh release create "v\$\{VERSION\}"/);
  assert.ok(
    release.search(attestSbomAction('standalone-release.yml')) < createIndex,
    'SBOM attestations must exist before the release is published'
  );

  const create = step(release, /Create release/);
  for (const sbom of [
    'release-assets/ESCAPECRAFT-${CRAFT_VERSION}.spdx.json',
    'release-assets/ESCAPEARTIST-${ARTIST_VERSION}.spdx.json',
    'release-assets/escapesuite-headless-artist-${VERSION}.spdx.json',
  ]) {
    assert.ok(create.includes(sbom), `expected the release to carry ${sbom}`);
  }
  assert.match(create, /SBOM/, 'the "Verify your download" notes must mention the SBOM');
});

test('the shared verify script checks every build for an SBOM attestation', () => {
  const script = read('scripts/verify-release-assets.sh');
  assert.match(script, /--predicate-type "\$SBOM_PREDICATE"/);
  assert.match(script, /SBOM_PREDICATE=https:\/\/spdx\.dev\/Document\/v2\.3/);
});

test('docs/VERIFY.md explains the SBOM and how to verify its attestation', () => {
  const doc = read('docs/VERIFY.md');
  assert.match(doc, /\.spdx\.json/);
  assert.match(
    doc,
    /gh attestation verify ESCAPEARTIST-[^\s]*\.html -R Bonham-Technologies\/ESCAPESUITE[^\n]*\n?[^\n]*--predicate-type https:\/\/spdx\.dev\/Document\/v2\.3/
  );
});

// ESCSUITE-604: the offline docs file (ESCSUITE-588) has no SBOM, and the
// release notes and VERIFY.md name it wherever they speak of the offline files.
test('the release notes name the offline docs file and exempt it from the SBOM sentence (ESCSUITE-604)', () => {
  const create = step(job(standaloneReleaseYml, 'release'), /Create release/);
  const notes = create.match(/--notes "([^\n]*)"/);
  assert.ok(notes, 'expected the --notes string');
  assert.ok(notes[1].includes('ESCAPESUITE-docs-<version>.html'), 'notes must name the docs file');
  assert.doesNotMatch(notes[1], /Each build also has an SPDX SBOM/);
  assert.match(notes[1], /Each build except the offline docs has an SPDX SBOM/);
  assert.match(notes[1], /docs file[^.]*no SBOM/i);
});

test('the rebuild comment and verify script header name the docs exemption (ESCSUITE-604)', () => {
  assert.match(standaloneReleaseYml, /Rebuilds the two offline files and the offline docs from the release's tag/);
  assert.match(
    read('scripts/verify-release-assets.sh'),
    /4\. every build \(\*\.html, \*\.tgz\), the offline docs file \(ESCAPESUITE-docs-\*\.html\)\n#\s+excepted, has an SPDX/
  );
});

test('docs/VERIFY.md counts the offline docs among the reproducible files (ESCSUITE-604)', () => {
  const doc = read('docs/VERIFY.md');
  assert.match(doc, /The two offline files and the offline docs are also \*\*reproducible\*\*/);
  assert.match(doc, /rebuilds both offline\s+files and the offline docs from the new tag/);
  assert.match(
    doc,
    /sha256sum apps\/craft\/dist\/index\.html apps\/artist\/dist\/index\.html apps\/plan\/dist-docs\/docs\.html/
  );
});
